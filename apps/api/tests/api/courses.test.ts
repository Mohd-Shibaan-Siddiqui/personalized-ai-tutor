// Integration tests for /api/v1/courses.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma } from '../../src/lib/prisma.js';
import { buildApp, student, VALID_COURSE } from '../api-helpers.js';
import { resetDatabase, testConfig } from '../helpers.js';

const config = testConfig();
const prisma = createPrisma(config.databaseUrl);
const app = buildApp(config, prisma);

beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

describe('POST /courses', () => {
  it('creates an active course with the documented shape', async () => {
    const { api } = await student(app);
    const res = await api.post('/api/v1/courses', {
      ...VALID_COURSE,
      name: '  B.Tech CSE, Semester 5 ',
      startsOn: '2026-07-15',
      endsOn: '2026-12-10',
    });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      name: 'B.Tech CSE, Semester 5',
      semesterNumber: 5,
      academicYear: '2026-27',
      startsOn: '2026-07-15',
      endsOn: '2026-12-10',
      isActive: true,
      createdAt: expect.stringMatching(/Z$/),
    });
  });

  it('makes a new course the only active one, unless created inactive', async () => {
    const { api } = await student(app);
    const first = (await api.post('/api/v1/courses', VALID_COURSE)).body;
    const second = (
      await api.post('/api/v1/courses', { ...VALID_COURSE, name: 'Semester 6', semesterNumber: 6 })
    ).body;
    await api.post('/api/v1/courses', { ...VALID_COURSE, name: 'Old term', isActive: false });

    const list = (await api.get('/api/v1/courses')).body.items as {
      id: string;
      isActive: boolean;
    }[];
    expect(list).toHaveLength(3);
    expect(list[0]).toMatchObject({ id: second.id, isActive: true });
    expect(list.filter((c) => c.isActive)).toHaveLength(1);
    expect(list.find((c) => c.id === first.id)?.isActive).toBe(false);
  });

  it.each([
    ['a semester above 12', { semesterNumber: 13 }, 'semesterNumber'],
    ['a malformed academic year', { academicYear: '2026/27' }, 'academicYear'],
    ['years that do not follow each other', { academicYear: '2026-28' }, 'academicYear'],
    ['an end before the start', { startsOn: '2026-07-15', endsOn: '2026-07-01' }, 'endsOn'],
    ['an impossible date', { startsOn: '2026-02-30' }, 'startsOn'],
    ['a blank name', { name: '   ' }, 'name'],
    ['an unknown field', { teacher: 'X' }, ''],
  ])('rejects %s with 400', async (_label, change, path) => {
    const { api } = await student(app);
    const res = await api.post('/api/v1/courses', { ...VALID_COURSE, ...change });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toContain(path);
  });
});

describe('PATCH /courses/{id}', () => {
  it('changes only the fields sent', async () => {
    const { api } = await student(app);
    const course = (await api.post('/api/v1/courses', VALID_COURSE)).body;
    const res = await api.patch(`/api/v1/courses/${course.id}`, { name: 'Renamed' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ...course, name: 'Renamed' });
  });

  it('activating a course deactivates the others', async () => {
    const { api } = await student(app);
    const old = (await api.post('/api/v1/courses', { ...VALID_COURSE, isActive: false })).body;
    await api.post('/api/v1/courses', { ...VALID_COURSE, name: 'Current' });
    await api.patch(`/api/v1/courses/${old.id}`, { isActive: true });
    const list = (await api.get('/api/v1/courses')).body.items as {
      id: string;
      isActive: boolean;
    }[];
    expect(list.filter((c) => c.isActive).map((c) => c.id)).toEqual([old.id]);
  });

  it('checks a single changed date against the stored one', async () => {
    const { api } = await student(app);
    const course = (await api.post('/api/v1/courses', { ...VALID_COURSE, startsOn: '2026-07-15' }))
      .body;
    const res = await api.patch(`/api/v1/courses/${course.id}`, { endsOn: '2026-07-01' });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([{ path: 'endsOn', message: expect.any(String) }]);
    // Clearing a date is allowed.
    const cleared = await api.patch(`/api/v1/courses/${course.id}`, { startsOn: null });
    expect(cleared.body.startsOn).toBeNull();
  });

  it('refuses an empty body and a malformed id', async () => {
    const { api } = await student(app);
    const course = (await api.post('/api/v1/courses', VALID_COURSE)).body;
    expect((await api.patch(`/api/v1/courses/${course.id}`, {})).status).toBe(400);
    const bad = await api.patch('/api/v1/courses/not-a-uuid', { name: 'X' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details).toEqual([{ path: 'id', message: 'Must be a UUID' }]);
  });
});

describe('DELETE /courses/{id}', () => {
  it('deletes the course and its subjects', async () => {
    const { api } = await student(app);
    const course = (await api.post('/api/v1/courses', VALID_COURSE)).body;
    await api.post(`/api/v1/courses/${course.id}/subjects`, { name: 'DBMS' });

    expect((await api.delete(`/api/v1/courses/${course.id}`)).status).toBe(204);
    expect(await prisma.subject.count()).toBe(0);
    expect((await api.delete(`/api/v1/courses/${course.id}`)).status).toBe(404);
  });
});

describe("another student's course", () => {
  it('is not found, and stays unchanged', async () => {
    const asha = await student(app, 'Asha');
    const ravi = await student(app, 'Ravi');
    const course = (await asha.api.post('/api/v1/courses', VALID_COURSE)).body;
    const path = `/api/v1/courses/${course.id}`;

    expect((await ravi.api.get('/api/v1/courses')).body).toEqual({ items: [] });
    expect((await ravi.api.patch(path, { name: 'Hijacked' })).status).toBe(404);
    expect((await ravi.api.delete(path)).status).toBe(404);
    expect((await ravi.api.get(`${path}/subjects`)).status).toBe(404);
    expect((await ravi.api.post(`${path}/subjects`, { name: 'X' })).status).toBe(404);

    expect((await asha.api.get('/api/v1/courses')).body.items).toEqual([course]);
  });

  it("creating a course doesn't deactivate another student's", async () => {
    const asha = await student(app, 'Asha');
    const ravi = await student(app, 'Ravi');
    await asha.api.post('/api/v1/courses', VALID_COURSE);
    await ravi.api.post('/api/v1/courses', VALID_COURSE);
    expect((await asha.api.get('/api/v1/courses')).body.items[0].isActive).toBe(true);
  });
});
