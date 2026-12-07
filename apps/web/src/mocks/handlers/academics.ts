// Mock courses, subjects and exams (docs/api-documentation.md § 7.3). Same rules as the
// real API where the UI can see them: owner-only access (404 otherwise), one active
// course, subject names unique per course ignoring case, the subject colour palette, and
// exam units from the same subject. Field validation is left to the real API.
import type {
  Course,
  CreateCourseRequest,
  CreateExamRequest,
  CreateSubjectRequest,
  Exam,
  Subject,
  UpdateCourseRequest,
  UpdateExamRequest,
  UpdateSubjectRequest,
} from '@ai-tutor/contracts';
import { http, HttpResponse } from 'msw';
import { db, type MockTopic, type MockUser, type Owned } from '../db';
import { errorResponse, requireUser } from '../http';

/** apps/api/src/modules/subjects/subjects.service.ts SUBJECT_PALETTE */
const PALETTE = [
  '#4F46E5',
  '#0891B2',
  '#059669',
  '#D97706',
  '#DC2626',
  '#7C3AED',
  '#DB2777',
  '#2563EB',
];

/** Deleting a subject deletes its topics and every prerequisite link touching them. */
function dropTopics(s: typeof db.state, gone: (t: MockTopic) => boolean): void {
  const ids = new Set(s.topics.filter(gone).map((t) => t.id));
  s.topics = s.topics.filter((t) => !ids.has(t.id));
  s.prerequisites = s.prerequisites.filter(
    (e) => !ids.has(e.topicId) && !ids.has(e.prerequisiteTopicId),
  );
}

const notFound = (what: string) => errorResponse(404, 'NOT_FOUND', `${what} not found.`);

/** Removes the owner before sending, like the real DTOs. */
function strip<T extends { userId: string }>(row: T): Omit<T, 'userId'> {
  const { userId: _owner, ...rest } = row;
  return rest;
}

/** Applies only the fields that were sent (PATCH semantics). */
function assign<T extends object>(target: T, changes: object): void {
  for (const [key, value] of Object.entries(changes)) {
    if (value !== undefined) (target as Record<string, unknown>)[key] = value;
  }
}

const ownCourse = (user: MockUser, id: unknown) =>
  db.state.courses.find((c) => c.id === id && c.userId === user.id);
const ownSubject = (user: MockUser, id: unknown) =>
  db.state.subjects.find((s) => s.id === id && s.userId === user.id);
const ownExam = (user: MockUser, id: unknown) =>
  db.state.exams.find((e) => e.id === id && e.userId === user.id);

function sameNameExists(courseId: string, name: string, exceptId?: string) {
  const lower = name.trim().toLowerCase();
  return db.state.subjects.some(
    (s) => s.courseId === courseId && s.id !== exceptId && s.name.toLowerCase() === lower,
  );
}

const duplicateName = () =>
  errorResponse(409, 'CONFLICT', 'This course already has a subject with that name.', [
    { path: 'name', message: 'A subject with this name already exists' },
  ]);

/** The units the exam may cover, or a 422 naming the ones that aren't the subject's. */
function checkUnits(user: MockUser, subjectId: string, unitIds: string[]): string[] | Response {
  const unique = [...new Set(unitIds)];
  const missing = unique.filter(
    (id) =>
      !db.state.units.some((u) => u.id === id && u.subjectId === subjectId && u.userId === user.id),
  );
  if (missing.length > 0) {
    return errorResponse(
      422,
      'BUSINESS_RULE',
      'Some of the chosen units are not in this subject.',
      {
        rule: 'UNIT_NOT_IN_SUBJECT',
        unitIds: missing,
      },
    );
  }
  const unitNumber = (id: string) => db.state.units.find((u) => u.id === id)?.unitNumber ?? 0;
  return unique.sort((a, b) => unitNumber(a) - unitNumber(b));
}

export const academicsHandlers = [
  // ── Courses ────────────────────────────────────────────────────────────────
  http.get('*/api/v1/courses', ({ request }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const items = db.state.courses
      .filter((c) => c.userId === user.id)
      .sort(
        (a, b) => Number(b.isActive) - Number(a.isActive) || b.createdAt.localeCompare(a.createdAt),
      )
      .map(strip);
    return HttpResponse.json({ items });
  }),

  http.post('*/api/v1/courses', async ({ request }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const body = (await request.json()) as CreateCourseRequest;
    const course: Owned<Course> = {
      id: crypto.randomUUID(),
      userId: user.id,
      name: body.name.trim(),
      semesterNumber: body.semesterNumber,
      academicYear: body.academicYear,
      startsOn: body.startsOn ?? null,
      endsOn: body.endsOn ?? null,
      isActive: body.isActive ?? true,
      createdAt: new Date().toISOString(),
    };
    db.update((s) => {
      if (course.isActive) {
        for (const c of s.courses) if (c.userId === user.id) c.isActive = false;
      }
      s.courses.push(course);
    });
    return HttpResponse.json(strip(course), { status: 201 });
  }),

  http.patch('*/api/v1/courses/:id', async ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const course = ownCourse(user, params.id);
    if (!course) return notFound('Course');
    const body = (await request.json()) as UpdateCourseRequest;
    db.update((s) => {
      if (body.isActive) {
        for (const c of s.courses) if (c.userId === user.id) c.isActive = false;
      }
      assign(course, body);
    });
    return HttpResponse.json(strip(course));
  }),

  http.delete('*/api/v1/courses/:id', ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    if (!ownCourse(user, params.id)) return notFound('Course');
    db.update((s) => {
      const subjectIds = new Set(
        s.subjects.filter((x) => x.courseId === params.id).map((x) => x.id),
      );
      s.exams = s.exams.filter((e) => !subjectIds.has(e.subjectId));
      s.units = s.units.filter((u) => !subjectIds.has(u.subjectId));
      dropTopics(s, (t) => subjectIds.has(t.subjectId));
      s.subjects = s.subjects.filter((x) => x.courseId !== params.id);
      s.courses = s.courses.filter((c) => c.id !== params.id);
    });
    return new HttpResponse(null, { status: 204 });
  }),

  // ── Subjects ───────────────────────────────────────────────────────────────
  http.get('*/api/v1/courses/:courseId/subjects', ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    if (!ownCourse(user, params.courseId)) return notFound('Course');
    const items = db.state.subjects.filter((s) => s.courseId === params.courseId).map(strip);
    return HttpResponse.json({ items });
  }),

  http.post('*/api/v1/courses/:courseId/subjects', async ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const course = ownCourse(user, params.courseId);
    if (!course) return notFound('Course');
    const body = (await request.json()) as CreateSubjectRequest;
    if (sameNameExists(course.id, body.name)) return duplicateName();
    const existing = db.state.subjects.filter((s) => s.courseId === course.id).length;
    const subject: Owned<Subject> = {
      id: crypto.randomUUID(),
      userId: user.id,
      courseId: course.id,
      name: body.name.trim(),
      code: body.code?.trim() || null,
      selfRatedFamiliarity: body.selfRatedFamiliarity ?? null,
      color: body.color ?? PALETTE[existing % PALETTE.length]!,
      createdAt: new Date().toISOString(),
    };
    db.update((s) => {
      s.subjects.push(subject);
    });
    return HttpResponse.json(strip(subject), { status: 201 });
  }),

  http.get('*/api/v1/subjects/:id', ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const subject = ownSubject(user, params.id);
    return subject ? HttpResponse.json(strip(subject)) : notFound('Subject');
  }),

  http.patch('*/api/v1/subjects/:id', async ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const subject = ownSubject(user, params.id);
    if (!subject) return notFound('Subject');
    const body = (await request.json()) as UpdateSubjectRequest;
    if (body.name && sameNameExists(subject.courseId, body.name, subject.id))
      return duplicateName();
    db.update(() => {
      assign(subject, {
        ...body,
        ...(body.code !== undefined && { code: body.code?.trim() || null }),
      });
    });
    return HttpResponse.json(strip(subject));
  }),

  http.delete('*/api/v1/subjects/:id', ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    if (!ownSubject(user, params.id)) return notFound('Subject');
    db.update((s) => {
      s.exams = s.exams.filter((e) => e.subjectId !== params.id);
      s.units = s.units.filter((u) => u.subjectId !== params.id);
      dropTopics(s, (t) => t.subjectId === params.id);
      s.subjects = s.subjects.filter((x) => x.id !== params.id);
    });
    return new HttpResponse(null, { status: 204 });
  }),

  // ── Exams ──────────────────────────────────────────────────────────────────
  http.get('*/api/v1/subjects/:id/exams', ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    if (!ownSubject(user, params.id)) return notFound('Subject');
    const items = db.state.exams
      .filter((e) => e.subjectId === params.id)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .map(strip);
    return HttpResponse.json({ items });
  }),

  http.post('*/api/v1/subjects/:id/exams', async ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const subject = ownSubject(user, params.id);
    if (!subject) return notFound('Subject');
    const body = (await request.json()) as CreateExamRequest;
    const unitIds = checkUnits(user, subject.id, body.unitIds ?? []);
    if (unitIds instanceof Response) return unitIds;
    const exam: Owned<Exam> = {
      id: crypto.randomUUID(),
      userId: user.id,
      subjectId: subject.id,
      title: body.title.trim(),
      examType: body.examType,
      startsAt: new Date(body.startsAt).toISOString(),
      durationMinutes: body.durationMinutes ?? null,
      totalMarks: body.totalMarks ?? null,
      unitIds,
      createdAt: new Date().toISOString(),
    };
    db.update((s) => {
      s.exams.push(exam);
    });
    return HttpResponse.json(strip(exam), { status: 201 });
  }),

  http.patch('*/api/v1/exams/:id', async ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const exam = ownExam(user, params.id);
    if (!exam) return notFound('Exam');
    const body = (await request.json()) as UpdateExamRequest;
    const unitIds =
      body.unitIds === undefined ? exam.unitIds : checkUnits(user, exam.subjectId, body.unitIds);
    if (unitIds instanceof Response) return unitIds;
    db.update(() => {
      assign(exam, {
        ...body,
        unitIds,
        ...(body.startsAt && { startsAt: new Date(body.startsAt).toISOString() }),
      });
    });
    return HttpResponse.json(strip(exam));
  }),

  http.delete('*/api/v1/exams/:id', ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    if (!ownExam(user, params.id)) return notFound('Exam');
    db.update((s) => {
      s.exams = s.exams.filter((e) => e.id !== params.id);
    });
    return new HttpResponse(null, { status: 204 });
  }),
];
