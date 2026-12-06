// Integration tests for /api/v1/subjects/{id}/exams and /api/v1/exams/{id}.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma } from '../../src/lib/prisma.js';
import { buildApp, student, VALID_COURSE } from '../api-helpers.js';
import { resetDatabase, testConfig } from '../helpers.js';

const config = testConfig();
const prisma = createPrisma(config.databaseUrl);
const app = buildApp(config, prisma);

beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

const END_SEM = {
  title: 'DBMS End-Semester',
  examType: 'END_SEMESTER',
  startsAt: '2026-12-01T04:30:00Z',
};

/** A student with a subject and units 1–3 (units get their own API in step 3). */
async function studentWithSubject(name = 'Asha') {
  const s = await student(app, name);
  const course = (await s.api.post('/api/v1/courses', VALID_COURSE)).body as { id: string };
  const subject = (await s.api.post(`/api/v1/courses/${course.id}/subjects`, { name: 'DBMS' }))
    .body as { id: string };
  const units = [];
  for (const unitNumber of [1, 2, 3]) {
    units.push(
      await prisma.syllabusUnit.create({
        data: { userId: s.userId, subjectId: subject.id, unitNumber, title: `Unit ${unitNumber}` },
      }),
    );
  }
  return { ...s, subject, units, examsPath: `/api/v1/subjects/${subject.id}/exams` };
}

describe('POST /subjects/{id}/exams', () => {
  it('creates an exam with the documented shape, units in syllabus order', async () => {
    const { api, subject, units, examsPath } = await studentWithSubject();
    const res = await api.post(examsPath, {
      ...END_SEM,
      durationMinutes: 180,
      totalMarks: 37.5,
      unitIds: [units[2]!.id, units[0]!.id, units[2]!.id],
    });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      subjectId: subject.id,
      title: 'DBMS End-Semester',
      examType: 'END_SEMESTER',
      startsAt: '2026-12-01T04:30:00.000Z',
      durationMinutes: 180,
      totalMarks: 37.5,
      unitIds: [units[0]!.id, units[2]!.id],
      createdAt: expect.stringMatching(/Z$/),
    });
  });

  it('treats no units as the whole subject', async () => {
    const { api, examsPath } = await studentWithSubject();
    const res = await api.post(examsPath, END_SEM);
    expect(res.body).toMatchObject({ unitIds: [], durationMinutes: null, totalMarks: null });
  });

  it("refuses units that aren't this subject's (422), naming them", async () => {
    const asha = await studentWithSubject('Asha');
    const ravi = await studentWithSubject('Ravi');
    const res = await asha.api.post(asha.examsPath, {
      ...END_SEM,
      unitIds: [asha.units[0]!.id, ravi.units[0]!.id],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.details).toEqual({
      rule: 'UNIT_NOT_IN_SUBJECT',
      unitIds: [ravi.units[0]!.id],
    });
    expect(await prisma.scheduledExam.count()).toBe(0);
  });

  it.each([
    ['a start time that is not UTC', { startsAt: '2026-12-01T10:00:00' }, 'startsAt'],
    ['an unknown exam type', { examType: 'VIVA' }, 'examType'],
    ['marks with three decimals', { totalMarks: 10.555 }, 'totalMarks'],
    ['zero marks', { totalMarks: 0 }, 'totalMarks'],
    ['a zero-minute exam', { durationMinutes: 0 }, 'durationMinutes'],
    ['a unit id that is not a UUID', { unitIds: ['unit-1'] }, 'unitIds.0'],
  ])('rejects %s with 400', async (_label, change, path) => {
    const { api, examsPath } = await studentWithSubject();
    const res = await api.post(examsPath, { ...END_SEM, ...change });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toContain(path);
  });
});

describe('GET /subjects/{id}/exams', () => {
  it('lists exams soonest first', async () => {
    const { api, examsPath } = await studentWithSubject();
    const late = (await api.post(examsPath, END_SEM)).body;
    const early = (
      await api.post(examsPath, {
        title: 'Class test 1',
        examType: 'CLASS_TEST',
        startsAt: '2026-08-10T05:00:00Z',
      })
    ).body;
    expect((await api.get(examsPath)).body).toEqual({ items: [early, late] });
  });
});

describe('PATCH /exams/{id}', () => {
  it('replaces the units only when unitIds is sent', async () => {
    const { api, units, examsPath } = await studentWithSubject();
    const exam = (await api.post(examsPath, { ...END_SEM, unitIds: [units[0]!.id] })).body;
    const path = `/api/v1/exams/${exam.id}`;

    const renamed = await api.patch(path, { title: 'Renamed' });
    expect(renamed.body).toEqual({ ...exam, title: 'Renamed' });

    const moved = await api.patch(path, { unitIds: [units[1]!.id, units[2]!.id] });
    expect(moved.body.unitIds).toEqual([units[1]!.id, units[2]!.id]);

    const whole = await api.patch(path, { unitIds: [], totalMarks: null });
    expect(whole.body).toMatchObject({ unitIds: [], totalMarks: null });
  });

  it("refuses another subject's unit without changing anything", async () => {
    const asha = await studentWithSubject('Asha');
    const ravi = await studentWithSubject('Ravi');
    const exam = (await asha.api.post(asha.examsPath, { ...END_SEM, unitIds: [asha.units[0]!.id] }))
      .body;
    const res = await asha.api.patch(`/api/v1/exams/${exam.id}`, { unitIds: [ravi.units[0]!.id] });
    expect(res.status).toBe(422);
    expect((await asha.api.get(asha.examsPath)).body.items[0].unitIds).toEqual([asha.units[0]!.id]);
  });
});

describe('deleting', () => {
  it('DELETE /exams/{id} removes the exam; deleting a unit removes it from exams', async () => {
    const { api, units, examsPath } = await studentWithSubject();
    const exam = (await api.post(examsPath, { ...END_SEM, unitIds: [units[0]!.id, units[1]!.id] }))
      .body;
    await prisma.syllabusUnit.delete({ where: { id: units[0]!.id } });
    expect((await api.get(examsPath)).body.items[0].unitIds).toEqual([units[1]!.id]);

    expect((await api.delete(`/api/v1/exams/${exam.id}`)).status).toBe(204);
    expect((await api.get(examsPath)).body.items).toEqual([]);
  });
});

describe("another student's exams", () => {
  it('are not found, and stay unchanged', async () => {
    const asha = await studentWithSubject('Asha');
    const ravi = await studentWithSubject('Ravi');
    const exam = (await asha.api.post(asha.examsPath, END_SEM)).body;

    expect((await ravi.api.get(asha.examsPath)).status).toBe(404);
    expect((await ravi.api.post(asha.examsPath, END_SEM)).status).toBe(404);
    expect((await ravi.api.patch(`/api/v1/exams/${exam.id}`, { title: 'X' })).status).toBe(404);
    expect((await ravi.api.delete(`/api/v1/exams/${exam.id}`)).status).toBe(404);
    expect((await asha.api.get(asha.examsPath)).body.items).toEqual([exam]);
  });
});
