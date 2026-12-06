// Integration tests for /api/v1/profile and onboarding completion.
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma } from '../../src/lib/prisma.js';
import {
  addCourseWithSubject,
  buildApp,
  client,
  registerUser,
  STRONG_PASSWORD,
  VALID_COURSE,
} from '../api-helpers.js';
import { resetDatabase, testConfig } from '../helpers.js';

const config = testConfig();
const prisma = createPrisma(config.databaseUrl);
const app = buildApp(config, prisma);

beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

const validProfile = {
  fullName: 'Asha Rao',
  institution: 'XYZ Institute of Technology',
  degreeProgram: 'B.Tech CSE',
  timezone: 'Asia/Kolkata',
  explanationLanguage: 'en',
  defaultExplanationLevel: 'INTERMEDIATE',
  preferredSessionMinutes: 50,
  breakMinutes: 10,
  maxDailyStudyMinutes: 180,
};

const put = (token: string, body: object) =>
  request(app).put('/api/v1/profile').auth(token, { type: 'bearer' }).send(body);

describe('GET /profile', () => {
  it('returns the documented defaults for a new student', async () => {
    const { accessToken } = await registerUser(app);
    const res = await request(app).get('/api/v1/profile').auth(accessToken, { type: 'bearer' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      fullName: 'Asha Rao',
      institution: null,
      degreeProgram: null,
      timezone: 'Asia/Kolkata',
      explanationLanguage: 'en',
      defaultExplanationLevel: 'BEGINNER',
      preferredSessionMinutes: 45,
      breakMinutes: 10,
      maxDailyStudyMinutes: 240,
      onboardingCompletedAt: null,
    });
  });
});

describe('PUT /profile', () => {
  it('replaces the editable fields', async () => {
    const { accessToken } = await registerUser(app);
    const res = await put(accessToken, validProfile);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ...validProfile, onboardingCompletedAt: null });
  });

  it('trims text and stores empty optional text as null', async () => {
    const { accessToken } = await registerUser(app);
    const res = await put(accessToken, {
      ...validProfile,
      fullName: '  Asha  ',
      institution: '  ',
    });
    expect(res.body.fullName).toBe('Asha');
    expect(res.body.institution).toBeNull();
  });

  it.each([
    ['an unknown time zone', { timezone: 'Mars/Olympus' }, 'timezone'],
    [
      'a session shorter than 15 minutes',
      { preferredSessionMinutes: 10 },
      'preferredSessionMinutes',
    ],
    ['a break longer than 60 minutes', { breakMinutes: 61 }, 'breakMinutes'],
    ['a daily limit above 720 minutes', { maxDailyStudyMinutes: 721 }, 'maxDailyStudyMinutes'],
    [
      'a daily limit shorter than one session',
      { maxDailyStudyMinutes: 40 },
      'maxDailyStudyMinutes',
    ],
    ['fractional minutes', { breakMinutes: 7.5 }, 'breakMinutes'],
    [
      'an unknown explanation level',
      { defaultExplanationLevel: 'EXPERT' },
      'defaultExplanationLevel',
    ],
    ['a malformed language code', { explanationLanguage: 'english' }, 'explanationLanguage'],
  ])('rejects %s', async (_label, change, path) => {
    const { accessToken } = await registerUser(app);
    const res = await put(accessToken, { ...validProfile, ...change });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toContain(path);
  });

  it('requires every field (full replacement)', async () => {
    const { accessToken } = await registerUser(app);
    const { timezone: _omitted, ...partial } = validProfile;
    const res = await put(accessToken, partial);
    expect(res.status).toBe(400);
  });

  it('refuses to let the client set read-only fields such as onboardingCompletedAt', async () => {
    const { accessToken } = await registerUser(app);
    const res = await put(accessToken, {
      ...validProfile,
      onboardingCompletedAt: '2026-01-01T00:00:00Z',
    });
    expect(res.status).toBe(400);
  });

  it("only ever changes the caller's own profile", async () => {
    const asha = await registerUser(app, { fullName: 'Asha' });
    const ravi = await registerUser(app, { fullName: 'Ravi' });
    await put(asha.accessToken, { ...validProfile, fullName: 'Asha Updated' });

    const raviProfile = await request(app)
      .get('/api/v1/profile')
      .auth(ravi.accessToken, { type: 'bearer' });
    expect(raviProfile.body.fullName).toBe('Ravi');
  });
});

describe('POST /profile/onboarding/complete', () => {
  const complete = (token: string) =>
    request(app).post('/api/v1/profile/onboarding/complete').auth(token, { type: 'bearer' });

  it('refuses with 422 until profile, active course and a subject exist, naming what is missing', async () => {
    const { accessToken } = await registerUser(app);
    const api = client(app, accessToken);
    const missing = async () => {
      const res = await complete(accessToken);
      expect(res.status).toBe(422);
      expect(res.body.error).toMatchObject({
        code: 'BUSINESS_RULE',
        details: { rule: 'ONBOARDING_INCOMPLETE' },
      });
      return res.body.error.details.missing;
    };
    expect(await missing()).toEqual(['degreeProgram', 'activeCourse', 'subjects']);
    await put(accessToken, validProfile);
    // An inactive course doesn't count.
    await api.post('/api/v1/courses', { ...VALID_COURSE, isActive: false });
    expect(await missing()).toEqual(['activeCourse', 'subjects']);
    const course = (await api.post('/api/v1/courses', VALID_COURSE)).body;
    expect(await missing()).toEqual(['subjects']);
    await api.post(`/api/v1/courses/${course.id}/subjects`, { name: 'DBMS' });
    expect((await complete(accessToken)).status).toBe(200);
  });

  it('completes onboarding once, and later calls change nothing', async () => {
    const { accessToken, email } = await registerUser(app);
    await put(accessToken, validProfile);
    await addCourseWithSubject(app, accessToken);

    const first = await request(app)
      .post('/api/v1/profile/onboarding/complete')
      .auth(accessToken, { type: 'bearer' });
    expect(first.status).toBe(200);
    expect(first.body.onboardingCompletedAt).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);

    const second = await request(app)
      .post('/api/v1/profile/onboarding/complete')
      .auth(accessToken, { type: 'bearer' });
    expect(second.body.onboardingCompletedAt).toBe(first.body.onboardingCompletedAt);

    // The state shows up in /auth/me and in the next login.
    const me = await request(app).get('/api/v1/auth/me').auth(accessToken, { type: 'bearer' });
    expect(me.body.onboardingCompleted).toBe(true);
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: STRONG_PASSWORD });
    expect(login.body.onboardingCompleted).toBe(true);
  });
});
