// Contract tests: real responses must match the documented (generated) contract.
// If an endpoint returns a field the schema doesn't list, or a different type, this
// fails, so packages/contracts can't silently drift from what the server sends.
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import { errorBodySchema } from '../../src/lib/errors.js';
import { createPrisma } from '../../src/lib/prisma.js';
import {
  accessTokenResponse,
  authSessionResponse,
  currentUserResponse,
} from '../../src/modules/auth/auth.schemas.js';
import { courseListResponse, courseResponse } from '../../src/modules/courses/courses.schemas.js';
import {
  documentResponse,
  MAX_UPLOAD_BYTES,
  uploadResponse,
} from '../../src/modules/documents/documents.schemas.js';
import { examListResponse, examResponse } from '../../src/modules/exams/exams.schemas.js';
import { healthResponse } from '../../src/modules/health/health.routes.js';
import { jobResponse } from '../../src/modules/jobs/jobs.schemas.js';
import {
  prerequisiteGraphResponse,
  prerequisiteResponse,
} from '../../src/modules/prerequisites/prerequisites.schemas.js';
import { profileResponse } from '../../src/modules/profile/profile.schemas.js';
import {
  subjectListResponse,
  subjectResponse,
} from '../../src/modules/subjects/subjects.schemas.js';
import {
  syllabusResponse,
  topicListResponse,
  topicResponse,
  unitResponse,
} from '../../src/modules/syllabus/syllabus.schemas.js';
import { buildOpenApiDocument } from '../../src/openapi/document.js';
import {
  addCourseWithSubject,
  buildApp,
  refreshTokenFrom,
  refreshWith,
  registerUser,
  student,
  studentWithSubject,
  VALID_COURSE,
} from '../api-helpers.js';
import { resetDatabase, testConfig } from '../helpers.js';
import { PROTECTED } from './protected-endpoints.js';

const config = testConfig();
const prisma = createPrisma(config.databaseUrl);
const app = buildApp(config, prisma);
const bearer = { type: 'bearer' as const };

beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

function expectMatches(schema: ZodType, body: unknown): void {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new Error(
      `Response does not match the contract:\n${JSON.stringify(result.error.issues, null, 2)}\n` +
        `Body: ${JSON.stringify(body)}`,
    );
  }
}

describe('success responses match their documented schemas', () => {
  it('health, register, login, refresh, me, profile get/put, onboarding', async () => {
    expectMatches(healthResponse, (await request(app).get('/health')).body);

    const reg = await registerUser(app);
    expectMatches(authSessionResponse, reg.res.body);

    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: reg.email, password: reg.password });
    expectMatches(authSessionResponse, login.body);

    const refreshed = await refreshWith(app, refreshTokenFrom(login), config.webOrigin);
    expectMatches(accessTokenResponse, refreshed.body);

    expectMatches(
      currentUserResponse,
      (await request(app).get('/api/v1/auth/me').auth(reg.accessToken, bearer)).body,
    );
    expectMatches(
      profileResponse,
      (await request(app).get('/api/v1/profile').auth(reg.accessToken, bearer)).body,
    );

    const put = await request(app).put('/api/v1/profile').auth(reg.accessToken, bearer).send({
      fullName: 'Asha Rao',
      institution: null,
      degreeProgram: 'B.Tech CSE',
      timezone: 'Asia/Kolkata',
      explanationLanguage: 'en',
      defaultExplanationLevel: 'BEGINNER',
      preferredSessionMinutes: 45,
      breakMinutes: 10,
      maxDailyStudyMinutes: 240,
    });
    expectMatches(profileResponse, put.body);

    await addCourseWithSubject(app, reg.accessToken);
    const done = await request(app)
      .post('/api/v1/profile/onboarding/complete')
      .auth(reg.accessToken, bearer);
    expectMatches(profileResponse, done.body);
  });
});

describe('academic structure responses match their documented schemas', () => {
  it('courses, subjects and exams: create, list, get, update', async () => {
    const { api, userId } = await student(app);
    const course = await api.post('/api/v1/courses', { ...VALID_COURSE, startsOn: '2026-07-15' });
    expectMatches(courseResponse, course.body);
    expectMatches(courseListResponse, (await api.get('/api/v1/courses')).body);
    expectMatches(
      courseResponse,
      (await api.patch(`/api/v1/courses/${course.body.id}`, { name: 'Renamed' })).body,
    );

    const subjectsPath = `/api/v1/courses/${course.body.id}/subjects`;
    const subject = await api.post(subjectsPath, { name: 'DBMS', selfRatedFamiliarity: 2 });
    expectMatches(subjectResponse, subject.body);
    expectMatches(subjectListResponse, (await api.get(subjectsPath)).body);
    expectMatches(subjectResponse, (await api.get(`/api/v1/subjects/${subject.body.id}`)).body);
    expectMatches(
      subjectResponse,
      (await api.patch(`/api/v1/subjects/${subject.body.id}`, { code: 'CS501' })).body,
    );

    const unit = await prisma.syllabusUnit.create({
      data: { userId, subjectId: subject.body.id, unitNumber: 1, title: 'Unit I' },
    });
    const examsPath = `/api/v1/subjects/${subject.body.id}/exams`;
    const exam = await api.post(examsPath, {
      title: 'End-sem',
      examType: 'END_SEMESTER',
      startsAt: '2026-12-01T04:30:00Z',
      totalMarks: 70,
      unitIds: [unit.id],
    });
    expectMatches(examResponse, exam.body);
    expectMatches(examListResponse, (await api.get(examsPath)).body);
    expectMatches(
      examResponse,
      (await api.patch(`/api/v1/exams/${exam.body.id}`, { durationMinutes: 180 })).body,
    );
  });
});

describe('syllabus and prerequisite responses match their documented schemas', () => {
  it('units, topics, tree, reorder, links and graph', async () => {
    const { api, subject, topic, addSubject } = await studentWithSubject(app);
    const unit = await api.post(`/api/v1/subjects/${subject.id}/units`, { title: 'Unit I' });
    expectMatches(unitResponse, unit.body);
    expectMatches(
      unitResponse,
      (await api.patch(`/api/v1/units/${unit.body.id}`, { title: 'U1' })).body,
    );

    const created = await api.post(`/api/v1/subjects/${subject.id}/topics`, {
      title: 'Normalization',
      unitId: unit.body.id,
      learningObjectives: ['Explain 3NF'],
      syllabusWeight: 1.5,
    });
    expectMatches(topicResponse, created.body);
    const child = await topic('3NF', { parentTopicId: created.body.id });
    await topic('BCNF', { parentTopicId: created.body.id });
    expectMatches(
      topicResponse,
      (await api.patch(`/api/v1/topics/${child.id}`, { difficulty: 3 })).body,
    );
    expectMatches(
      syllabusResponse,
      (await api.get(`/api/v1/subjects/${subject.id}/syllabus`)).body,
    );
    const siblings = (
      await prisma.topic.findMany({ where: { parentTopicId: created.body.id } })
    ).map((t) => t.id);
    expectMatches(
      topicListResponse,
      (await api.post('/api/v1/topics/reorder', { orderedIds: siblings.reverse() })).body,
    );

    const maths = await addSubject('Maths');
    const sets = await topic('Sets', {}, maths.id);
    const link = await api.post(`/api/v1/topics/${created.body.id}/prerequisites`, {
      prerequisiteTopicId: sets.id,
    });
    expectMatches(prerequisiteResponse, link.body);
    expectMatches(
      prerequisiteResponse,
      (
        await api.patch(`/api/v1/topics/${created.body.id}/prerequisites/${sets.id}`, {
          strength: 'HELPFUL',
        })
      ).body,
    );
    expectMatches(
      prerequisiteGraphResponse,
      (await api.get(`/api/v1/subjects/${subject.id}/prerequisite-graph`)).body,
    );
  });
});

describe('document and job responses match their documented schemas', () => {
  it('upload, get, job, cancel; 409 duplicate, 413 and 415 errors', async () => {
    const { api, accessToken, userId, subject } = await studentWithSubject(app);
    const send = (content: Buffer, filename: string) =>
      request(app)
        .post('/api/v1/documents')
        .auth(accessToken, bearer)
        .attach('file', content, filename)
        .field('docType', 'SYLLABUS')
        .field('subjectId', subject.id);
    const pdf = Buffer.from(`%PDF-1.7 contract ${crypto.randomUUID()}`);

    const uploaded = await send(pdf, 'syllabus.pdf');
    expect(uploaded.status).toBe(201);
    expectMatches(uploadResponse, uploaded.body);
    const id = uploaded.body.document.id as string;
    expectMatches(documentResponse, (await api.get(`/api/v1/documents/${id}`)).body);

    for (const res of [
      await send(pdf, 'again.pdf'),
      await send(Buffer.from('not a pdf'), 'fake.pdf'),
      await send(Buffer.alloc(MAX_UPLOAD_BYTES + 1, 0x41), 'big.txt'),
    ]) {
      expect([409, 415, 413]).toContain(res.status);
      expectMatches(errorBodySchema, res.body);
    }

    const job = await prisma.processingJob.create({
      data: { userId, jobType: 'SYLLABUS_EXTRACTION', payload: { subjectId: subject.id } },
    });
    expectMatches(jobResponse, (await api.get(`/api/v1/jobs/${job.id}`)).body);
    expectMatches(jobResponse, (await api.post(`/api/v1/jobs/${job.id}/cancel`)).body);
  });
});

describe('error responses match the ErrorBody schema', () => {
  it.each([
    ['400 validation', () => request(app).post('/api/v1/auth/register').send({ email: 'x' })],
    ['401 unauthenticated', () => request(app).get('/api/v1/profile')],
    ['403 origin', () => request(app).post('/api/v1/auth/refresh')],
    ['404 not found', () => request(app).get('/nowhere')],
  ])('%s', async (_label, send) => {
    expectMatches(errorBodySchema, (await send()).body);
  });

  it('409 conflict and 422 unit rule', async () => {
    const { api } = await student(app);
    const course = (await api.post('/api/v1/courses', VALID_COURSE)).body;
    const subjectsPath = `/api/v1/courses/${course.id}/subjects`;
    const subject = (await api.post(subjectsPath, { name: 'DBMS' })).body;
    const conflict = await api.post(subjectsPath, { name: 'dbms' });
    expect(conflict.status).toBe(409);
    expectMatches(errorBodySchema, conflict.body);

    const rule = await api.post(`/api/v1/subjects/${subject.id}/exams`, {
      title: 'X',
      examType: 'QUIZ',
      startsAt: '2026-12-01T04:30:00Z',
      unitIds: [crypto.randomUUID()],
    });
    expect(rule.status).toBe(422);
    expectMatches(errorBodySchema, rule.body);
  });

  it('422 business rule', async () => {
    const { accessToken } = await registerUser(app);
    const res = await request(app)
      .post('/api/v1/profile/onboarding/complete')
      .auth(accessToken, bearer);
    expect(res.status).toBe(422);
    expectMatches(errorBodySchema, res.body);
  });
});

describe('the OpenAPI document', () => {
  const document = buildOpenApiDocument();
  const operations = Object.entries(document.paths ?? {}).flatMap(([path, item]) =>
    Object.keys(item as object).map((method) => `${method.toUpperCase()} ${path}`),
  );

  it('documents exactly the endpoints the app serves', () => {
    expect(operations.sort()).toEqual(
      [
        'GET /health',
        'POST /api/v1/auth/register',
        'POST /api/v1/auth/login',
        'POST /api/v1/auth/refresh',
        'POST /api/v1/auth/logout',
        ...PROTECTED.map(({ method, path }) => `${method.toUpperCase()} ${path}`),
      ].sort(),
    );
  });

  it('no named schema is nullable as a whole (nullability belongs where it is used)', () => {
    const schemas = document.components?.schemas ?? {};
    const nullable = Object.entries(schemas)
      .filter(([, schema]) => {
        const type = (schema as { type?: unknown }).type;
        return Array.isArray(type) && type.includes('null');
      })
      .map(([name]) => name);
    expect(nullable).toEqual([]);
  });

  it('marks every protected endpoint as requiring the bearer token', () => {
    for (const { method, path } of PROTECTED) {
      const operation = (document.paths?.[path] as Record<string, { security?: unknown }>)[method];
      expect(operation?.security, `${method} ${path}`).toEqual([{ bearerAuth: [] }]);
    }
  });
});
