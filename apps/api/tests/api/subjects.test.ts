// Integration tests for /api/v1/courses/{courseId}/subjects and /api/v1/subjects/{id}.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma } from '../../src/lib/prisma.js';
import { SUBJECT_PALETTE } from '../../src/modules/subjects/subjects.service.js';
import { buildApp, student, VALID_COURSE } from '../api-helpers.js';
import { resetDatabase, testConfig } from '../helpers.js';

const config = testConfig();
const prisma = createPrisma(config.databaseUrl);
const app = buildApp(config, prisma);

beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

/** A student with one course: `subjectsPath` is where its subjects live. */
async function studentWithCourse(name = 'Asha') {
  const s = await student(app, name);
  const course = (await s.api.post('/api/v1/courses', VALID_COURSE)).body as { id: string };
  return { ...s, course, subjectsPath: `/api/v1/courses/${course.id}/subjects` };
}

describe('POST /courses/{courseId}/subjects', () => {
  it('creates a subject with the documented shape', async () => {
    const { api, course, subjectsPath } = await studentWithCourse();
    const res = await api.post(subjectsPath, {
      name: ' Database Management Systems ',
      code: 'CS501',
      selfRatedFamiliarity: 1,
    });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      courseId: course.id,
      name: 'Database Management Systems',
      code: 'CS501',
      selfRatedFamiliarity: 1,
      color: SUBJECT_PALETTE[0],
      createdAt: expect.stringMatching(/Z$/),
    });
  });

  it('gives each new subject the next palette colour unless one is chosen', async () => {
    const { api, subjectsPath } = await studentWithCourse();
    const a = (await api.post(subjectsPath, { name: 'A' })).body;
    const b = (await api.post(subjectsPath, { name: 'B', color: '#123abc' })).body;
    const c = (await api.post(subjectsPath, { name: 'C', code: '' })).body;
    expect([a.color, b.color, c.color]).toEqual([
      SUBJECT_PALETTE[0],
      '#123abc',
      SUBJECT_PALETTE[2],
    ]);
    expect(c.code).toBeNull();
    expect(c.selfRatedFamiliarity).toBeNull();
  });

  it('refuses a name already used in the course, ignoring case (409)', async () => {
    const { api, subjectsPath } = await studentWithCourse();
    await api.post(subjectsPath, { name: 'Computer Networks' });
    const res = await api.post(subjectsPath, { name: 'computer NETWORKS' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'CONFLICT',
      details: [{ path: 'name', message: expect.any(String) }],
    });
    // The same name in another course is fine.
    const other = (await api.post('/api/v1/courses', { ...VALID_COURSE, name: 'Other' })).body;
    expect(
      (await api.post(`/api/v1/courses/${other.id}/subjects`, { name: 'Computer Networks' }))
        .status,
    ).toBe(201);
  });

  it.each([
    ['familiarity above 4', { selfRatedFamiliarity: 5 }, 'selfRatedFamiliarity'],
    ['a colour that is not #RRGGBB', { color: 'blue' }, 'color'],
    ['a code longer than 20 characters', { code: 'X'.repeat(21) }, 'code'],
    ['a missing name', { name: undefined }, 'name'],
  ])('rejects %s with 400', async (_label, change, path) => {
    const { api, subjectsPath } = await studentWithCourse();
    const res = await api.post(subjectsPath, { name: 'DBMS', ...change });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toContain(path);
  });
});

describe('GET /courses/{courseId}/subjects and /subjects/{id}', () => {
  it('lists subjects in the order they were added', async () => {
    const { api, subjectsPath } = await studentWithCourse();
    const dbms = (await api.post(subjectsPath, { name: 'DBMS' })).body;
    const cn = (await api.post(subjectsPath, { name: 'CN' })).body;
    expect((await api.get(subjectsPath)).body).toEqual({ items: [dbms, cn] });
    expect((await api.get(`/api/v1/subjects/${cn.id}`)).body).toEqual(cn);
  });
});

describe('PATCH /subjects/{id}', () => {
  it('changes only the fields sent, and null clears an optional field', async () => {
    const { api, subjectsPath } = await studentWithCourse();
    const subject = (await api.post(subjectsPath, { name: 'DBMS', code: 'CS501' })).body;
    const res = await api.patch(`/api/v1/subjects/${subject.id}`, {
      code: null,
      selfRatedFamiliarity: 3,
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ...subject, code: null, selfRatedFamiliarity: 3 });
  });

  it('refuses renaming to the name of another subject in the course', async () => {
    const { api, subjectsPath } = await studentWithCourse();
    await api.post(subjectsPath, { name: 'DBMS' });
    const cn = (await api.post(subjectsPath, { name: 'CN' })).body;
    expect((await api.patch(`/api/v1/subjects/${cn.id}`, { name: 'dbms' })).status).toBe(409);
    // Changing only the case of its own name is allowed.
    expect((await api.patch(`/api/v1/subjects/${cn.id}`, { name: 'cn' })).status).toBe(200);
  });

  it('refuses an empty body', async () => {
    const { api, subjectsPath } = await studentWithCourse();
    const subject = (await api.post(subjectsPath, { name: 'DBMS' })).body;
    expect((await api.patch(`/api/v1/subjects/${subject.id}`, {})).status).toBe(400);
  });
});

describe('DELETE /subjects/{id}', () => {
  it('deletes the subject and its exams', async () => {
    const { api, subjectsPath } = await studentWithCourse();
    const subject = (await api.post(subjectsPath, { name: 'DBMS' })).body;
    await api.post(`/api/v1/subjects/${subject.id}/exams`, {
      title: 'Mid-sem',
      examType: 'MID_SEMESTER',
      startsAt: '2026-09-20T04:30:00Z',
    });
    expect((await api.delete(`/api/v1/subjects/${subject.id}`)).status).toBe(204);
    expect(await prisma.scheduledExam.count()).toBe(0);
    expect((await api.get(`/api/v1/subjects/${subject.id}`)).status).toBe(404);
  });
});

describe("another student's subject", () => {
  it('is not found, and stays unchanged', async () => {
    const asha = await studentWithCourse('Asha');
    const ravi = await studentWithCourse('Ravi');
    const subject = (await asha.api.post(asha.subjectsPath, { name: 'DBMS' })).body;
    const path = `/api/v1/subjects/${subject.id}`;

    expect((await ravi.api.get(path)).status).toBe(404);
    expect((await ravi.api.patch(path, { name: 'Hijacked' })).status).toBe(404);
    expect((await ravi.api.delete(path)).status).toBe(404);
    expect((await asha.api.get(path)).body).toEqual(subject);
  });
});
