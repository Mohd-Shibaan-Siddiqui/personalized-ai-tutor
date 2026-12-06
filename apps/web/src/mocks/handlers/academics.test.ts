// The mock courses/subjects/exams API (used by `dev:web:mock` and the UI tests) follows
// the real API's rules that the UI relies on. Calls go through the real typed client.
import { describe, expect, it } from 'vitest';
import { api, unwrap } from '../../lib/apiClient';
import { setAccessToken } from '../../lib/authSession';
import { ApiError } from '../../lib/errors';
import { db, DEMO_STUDENT } from '../db';

async function loginAsDemo() {
  const session = await unwrap(api.POST('/api/v1/auth/login', { body: DEMO_STUDENT }));
  setAccessToken(session.accessToken);
}

async function failure(call: Promise<unknown>): Promise<ApiError> {
  const error = await call.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

describe('mock academic structure API', () => {
  it('starts with the same demo course and subjects as the real seed', async () => {
    await loginAsDemo();
    const courses = await unwrap(api.GET('/api/v1/courses'));
    expect(courses.items).toHaveLength(1);
    const subjects = await unwrap(
      api.GET('/api/v1/courses/{courseId}/subjects', {
        params: { path: { courseId: courses.items[0]!.id } },
      }),
    );
    expect(subjects.items.map((s) => s.name)).toEqual([
      'Database Management Systems',
      'Computer Networks',
    ]);
    // Responses never include the owner.
    expect(subjects.items[0]).not.toHaveProperty('userId');
  });

  it('keeps one active course, and refuses duplicate subject names ignoring case', async () => {
    await loginAsDemo();
    const course = await unwrap(
      api.POST('/api/v1/courses', {
        body: { name: 'Semester 6', semesterNumber: 6, academicYear: '2026-27' },
      }),
    );
    const courses = await unwrap(api.GET('/api/v1/courses'));
    expect(courses.items.filter((c) => c.isActive).map((c) => c.id)).toEqual([course.id]);

    const path = { params: { path: { courseId: course.id } } };
    const first = await unwrap(
      api.POST('/api/v1/courses/{courseId}/subjects', { ...path, body: { name: 'Compilers' } }),
    );
    expect(first.color).toBe('#4F46E5');
    const error = await failure(
      unwrap(
        api.POST('/api/v1/courses/{courseId}/subjects', { ...path, body: { name: 'COMPILERS' } }),
      ),
    );
    expect(error.status).toBe(409);
  });

  it("refuses exam units that aren't the subject's, and another student's data", async () => {
    await loginAsDemo();
    const subjectId = db.state.subjects[0]!.id;
    const error = await failure(
      unwrap(
        api.POST('/api/v1/subjects/{id}/exams', {
          params: { path: { id: subjectId } },
          body: {
            title: 'Mid-sem',
            examType: 'MID_SEMESTER',
            startsAt: '2026-09-20T04:30:00Z',
            unitIds: [crypto.randomUUID()],
          },
        }),
      ),
    );
    expect(error.status).toBe(422);

    // Same subject, now owned by someone else → 404.
    db.update((s) => {
      s.subjects[0]!.userId = crypto.randomUUID();
    });
    const hidden = await failure(
      unwrap(api.GET('/api/v1/subjects/{id}', { params: { path: { id: subjectId } } })),
    );
    expect(hidden.status).toBe(404);
  });
});
