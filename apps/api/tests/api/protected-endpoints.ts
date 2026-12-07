/**
 * Every endpoint that requires login. Add new ones here as they are built: the
 * security test checks each returns 401 without a valid token, and the contract test
 * checks each is documented as requiring the bearer token.
 */
export const PROTECTED: {
  method: 'get' | 'put' | 'post' | 'patch' | 'delete';
  path: string;
}[] = [
  { method: 'get', path: '/api/v1/auth/me' },
  { method: 'get', path: '/api/v1/profile' },
  { method: 'put', path: '/api/v1/profile' },
  { method: 'post', path: '/api/v1/profile/onboarding/complete' },
  // Academic structure (Phase 2). Paths are written as in the OpenAPI document.
  { method: 'get', path: '/api/v1/courses' },
  { method: 'post', path: '/api/v1/courses' },
  { method: 'patch', path: '/api/v1/courses/{id}' },
  { method: 'delete', path: '/api/v1/courses/{id}' },
  { method: 'get', path: '/api/v1/courses/{courseId}/subjects' },
  { method: 'post', path: '/api/v1/courses/{courseId}/subjects' },
  { method: 'get', path: '/api/v1/subjects/{id}' },
  { method: 'patch', path: '/api/v1/subjects/{id}' },
  { method: 'delete', path: '/api/v1/subjects/{id}' },
  { method: 'get', path: '/api/v1/subjects/{id}/exams' },
  { method: 'post', path: '/api/v1/subjects/{id}/exams' },
  { method: 'patch', path: '/api/v1/exams/{id}' },
  { method: 'delete', path: '/api/v1/exams/{id}' },
  { method: 'get', path: '/api/v1/subjects/{id}/syllabus' },
  { method: 'post', path: '/api/v1/subjects/{id}/syllabus/extract' },
  { method: 'get', path: '/api/v1/subjects/{id}/syllabus/draft' },
  { method: 'post', path: '/api/v1/subjects/{id}/syllabus/confirm' },
  { method: 'post', path: '/api/v1/subjects/{id}/units' },
  { method: 'patch', path: '/api/v1/units/{id}' },
  { method: 'delete', path: '/api/v1/units/{id}' },
  { method: 'post', path: '/api/v1/subjects/{id}/topics' },
  { method: 'post', path: '/api/v1/topics/reorder' },
  { method: 'patch', path: '/api/v1/topics/{id}' },
  { method: 'delete', path: '/api/v1/topics/{id}' },
  { method: 'get', path: '/api/v1/subjects/{id}/prerequisite-graph' },
  { method: 'post', path: '/api/v1/topics/{id}/prerequisites' },
  { method: 'patch', path: '/api/v1/topics/{id}/prerequisites/{prerequisiteTopicId}' },
  { method: 'delete', path: '/api/v1/topics/{id}/prerequisites/{prerequisiteTopicId}' },
  { method: 'post', path: '/api/v1/documents' },
  { method: 'get', path: '/api/v1/documents/{id}' },
  { method: 'get', path: '/api/v1/documents/{id}/file' },
  { method: 'delete', path: '/api/v1/documents/{id}' },
  { method: 'get', path: '/api/v1/jobs/{id}' },
  { method: 'post', path: '/api/v1/jobs/{id}/cancel' },
];
