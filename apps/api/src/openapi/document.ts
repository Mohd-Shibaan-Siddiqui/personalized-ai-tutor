// Builds the OpenAPI 3.1 description of the public API from the Zod schemas
// (docs/api-documentation.md § 9). Generated into packages/contracts/api.openapi.yaml
// by `npm run contracts:generate`. Not part of the running server.
//
// When you add an endpoint: register it here, then regenerate the contracts.
import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { z, type ZodType } from 'zod';
import { ERROR_STATUS, errorBodySchema, type ErrorCode } from '../lib/errors.js';
import {
  accessTokenResponse,
  authSessionResponse,
  currentUserResponse,
  loginBody,
  registerBody,
} from '../modules/auth/auth.schemas.js';
import {
  courseListResponse,
  courseResponse,
  createCourseBody,
  updateCourseBody,
} from '../modules/courses/courses.schemas.js';
import {
  documentResponse,
  uploadRequest,
  uploadResponse,
} from '../modules/documents/documents.schemas.js';
import {
  createExamBody,
  examListResponse,
  examResponse,
  updateExamBody,
} from '../modules/exams/exams.schemas.js';
import { healthResponse } from '../modules/health/health.routes.js';
import { jobResponse } from '../modules/jobs/jobs.schemas.js';
import {
  addPrerequisiteBody,
  prerequisiteGraphResponse,
  prerequisiteResponse,
  updatePrerequisiteBody,
} from '../modules/prerequisites/prerequisites.schemas.js';
import { profileResponse, updateProfileBody } from '../modules/profile/profile.schemas.js';
import {
  createSubjectBody,
  subjectListResponse,
  subjectResponse,
  updateSubjectBody,
} from '../modules/subjects/subjects.schemas.js';
import {
  createTopicBody,
  createUnitBody,
  reorderTopicsBody,
  syllabusResponse,
  topicListResponse,
  topicResponse,
  unitResponse,
  updateTopicBody,
  updateUnitBody,
} from '../modules/syllabus/syllabus.schemas.js';
import {
  confirmSyllabusBody,
  confirmSyllabusResponse,
  draftQuery,
  extractSyllabusBody,
  syllabusDraftResponse,
} from '../modules/syllabus/import.schemas.js';

const json = (schema: ZodType) => ({ 'application/json': { schema } });

/** Error responses, grouped by HTTP status, listing which codes can occur. */
function errors(...codes: ErrorCode[]) {
  const byStatus = new Map<number, ErrorCode[]>();
  for (const code of codes) {
    const status = ERROR_STATUS[code];
    byStatus.set(status, [...(byStatus.get(status) ?? []), code]);
  }
  return Object.fromEntries(
    [...byStatus.entries()]
      .sort(([a], [b]) => a - b)
      .map(([status, list]) => [
        String(status),
        { description: list.join(' | '), content: json(errorBodySchema) },
      ]),
  );
}

/** Every protected endpoint can answer these. */
const AUTH_ERRORS: ErrorCode[] = ['UNAUTHENTICATED', 'TOKEN_EXPIRED', 'RATE_LIMITED'];

/** Path parameters: `{id}` or `{courseId}`. A malformed UUID → 400 VALIDATION_FAILED. */
const idParams = z.strictObject({ id: z.uuid() });
const courseIdParams = z.strictObject({ courseId: z.uuid() });
const edgeParams = z.strictObject({ id: z.uuid(), prerequisiteTopicId: z.uuid() });

/** 422 BUSINESS_RULE sub-codes (details.rule), listed in the operation description. */
const rules = (...names: string[]) => `422 BUSINESS_RULE details.rule: ${names.join(', ')}.`;

export function buildOpenApiDocument() {
  const registry = new OpenAPIRegistry();

  const bearer = registry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
    description: 'Access token from register/login/refresh (15 minutes). Memory only.',
  });
  const cookie = registry.registerComponent('securitySchemes', 'refreshCookie', {
    type: 'apiKey',
    in: 'cookie',
    name: 'tutor_rt',
    description:
      'httpOnly refresh-token cookie set by the server (Path=/api/v1/auth). ' +
      'Requests that use it must also send an Origin header equal to the web app origin.',
  });
  const authenticated = [{ [bearer.name]: [] }];

  // ── Operations ──────────────────────────────────────────────────────────────
  registry.registerPath({
    method: 'get',
    path: '/health',
    tags: ['Operations'],
    summary: 'Is the API up, and can it reach its dependencies?',
    responses: {
      200: { description: 'Everything reachable', content: json(healthResponse) },
      503: { description: 'A dependency is down', content: json(healthResponse) },
    },
  });

  // ── Auth ────────────────────────────────────────────────────────────────────
  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/register',
    tags: ['Auth'],
    summary: 'Create an account and profile, and log in',
    request: { body: { content: json(registerBody), required: true } },
    responses: {
      201: {
        description: 'Account created. Sets the refresh cookie.',
        content: json(authSessionResponse),
      },
      ...errors('VALIDATION_FAILED', 'EMAIL_TAKEN', 'RATE_LIMITED'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/login',
    tags: ['Auth'],
    summary: 'Log in',
    request: { body: { content: json(loginBody), required: true } },
    responses: {
      200: {
        description: 'Logged in. Sets the refresh cookie.',
        content: json(authSessionResponse),
      },
      ...errors('VALIDATION_FAILED', 'INVALID_CREDENTIALS', 'RATE_LIMITED'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/refresh',
    tags: ['Auth'],
    summary: 'Exchange the refresh cookie for a new access token (rotates the cookie)',
    description:
      'Call once when the app loads and after a 401 TOKEN_EXPIRED. Never call it twice in ' +
      'parallel: reusing a refresh token ends the whole login (theft detection).',
    security: [{ [cookie.name]: [] }],
    responses: {
      200: {
        description: 'New access token. Sets a new refresh cookie.',
        content: json(accessTokenResponse),
      },
      ...errors('UNAUTHENTICATED', 'FORBIDDEN', 'RATE_LIMITED'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/logout',
    tags: ['Auth'],
    summary: 'End this login and clear the refresh cookie',
    security: [{ [cookie.name]: [] }],
    responses: {
      204: { description: 'Logged out (also when there was no session).' },
      ...errors('FORBIDDEN', 'RATE_LIMITED'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/auth/me',
    tags: ['Auth'],
    summary: 'The current user, profile and onboarding state',
    security: authenticated,
    responses: {
      200: { description: 'Current user', content: json(currentUserResponse) },
      ...errors(...AUTH_ERRORS),
    },
  });

  // ── Profile ─────────────────────────────────────────────────────────────────
  registry.registerPath({
    method: 'get',
    path: '/api/v1/profile',
    tags: ['Profile'],
    summary: "The current student's profile",
    security: authenticated,
    responses: {
      200: { description: 'Profile', content: json(profileResponse) },
      ...errors(...AUTH_ERRORS, 'NOT_FOUND'),
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/v1/profile',
    tags: ['Profile'],
    summary: 'Replace the editable profile fields (all fields required)',
    security: authenticated,
    request: { body: { content: json(updateProfileBody), required: true } },
    responses: {
      200: { description: 'Updated profile', content: json(profileResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/profile/onboarding/complete',
    tags: ['Profile'],
    summary: 'Mark onboarding finished once the minimum setup exists',
    description:
      '422 BUSINESS_RULE with details { rule: "ONBOARDING_INCOMPLETE", missing: [...] } ' +
      'until the required pieces exist. Calling it again returns the profile unchanged.',
    security: authenticated,
    responses: {
      200: {
        description: 'Profile with onboardingCompletedAt set',
        content: json(profileResponse),
      },
      ...errors(...AUTH_ERRORS, 'NOT_FOUND', 'BUSINESS_RULE'),
    },
  });

  // ── Academic structure (api-documentation § 7.3) ───────────────────────────
  // Another student's resource answers 404 NOT_FOUND, exactly like a missing one.
  registry.registerPath({
    method: 'get',
    path: '/api/v1/courses',
    tags: ['Courses'],
    summary: "The student's courses (terms), active first",
    security: authenticated,
    responses: {
      200: { description: 'Courses', content: json(courseListResponse) },
      ...errors(...AUTH_ERRORS),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/courses',
    tags: ['Courses'],
    summary: 'Create a course; by default it becomes the active one',
    security: authenticated,
    request: { body: { content: json(createCourseBody), required: true } },
    responses: {
      201: { description: 'Created course', content: json(courseResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'CONFLICT'),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/courses/{id}',
    tags: ['Courses'],
    summary: 'Change some fields of a course (isActive: true deactivates the others)',
    security: authenticated,
    request: { params: idParams, body: { content: json(updateCourseBody), required: true } },
    responses: {
      200: { description: 'Updated course', content: json(courseResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND', 'CONFLICT'),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/courses/{id}',
    tags: ['Courses'],
    summary: 'Delete a course with its subjects and everything under them',
    security: authenticated,
    request: { params: idParams },
    responses: {
      204: { description: 'Deleted' },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/courses/{courseId}/subjects',
    tags: ['Subjects'],
    summary: 'Subjects of a course, in the order they were added',
    security: authenticated,
    request: { params: courseIdParams },
    responses: {
      200: { description: 'Subjects', content: json(subjectListResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/courses/{courseId}/subjects',
    tags: ['Subjects'],
    summary: 'Add a subject to a course (names are unique per course, ignoring case)',
    security: authenticated,
    request: {
      params: courseIdParams,
      body: { content: json(createSubjectBody), required: true },
    },
    responses: {
      201: { description: 'Created subject', content: json(subjectResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND', 'CONFLICT'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/subjects/{id}',
    tags: ['Subjects'],
    summary: 'One subject',
    security: authenticated,
    request: { params: idParams },
    responses: {
      200: { description: 'Subject', content: json(subjectResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND'),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/subjects/{id}',
    tags: ['Subjects'],
    summary: 'Change some fields of a subject',
    security: authenticated,
    request: { params: idParams, body: { content: json(updateSubjectBody), required: true } },
    responses: {
      200: { description: 'Updated subject', content: json(subjectResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND', 'CONFLICT'),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/subjects/{id}',
    tags: ['Subjects'],
    summary: 'Delete a subject with its units, topics and exams',
    security: authenticated,
    request: { params: idParams },
    responses: {
      204: { description: 'Deleted' },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/subjects/{id}/exams',
    tags: ['Exams'],
    summary: 'Upcoming exams of a subject, soonest first',
    security: authenticated,
    request: { params: idParams },
    responses: {
      200: { description: 'Exams', content: json(examListResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/subjects/{id}/exams',
    tags: ['Exams'],
    summary: 'Add an upcoming exam',
    description:
      '422 BUSINESS_RULE with details { rule: "UNIT_NOT_IN_SUBJECT", unitIds: [...] } when a ' +
      "unit is not one of this subject's units.",
    security: authenticated,
    request: { params: idParams, body: { content: json(createExamBody), required: true } },
    responses: {
      201: { description: 'Created exam', content: json(examResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND', 'BUSINESS_RULE'),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/exams/{id}',
    tags: ['Exams'],
    summary: 'Change some fields of an exam (unitIds, when sent, replaces the whole set)',
    security: authenticated,
    request: { params: idParams, body: { content: json(updateExamBody), required: true } },
    responses: {
      200: { description: 'Updated exam', content: json(examResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND', 'BUSINESS_RULE'),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/exams/{id}',
    tags: ['Exams'],
    summary: 'Delete an exam',
    security: authenticated,
    request: { params: idParams },
    responses: {
      204: { description: 'Deleted' },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND'),
    },
  });

  // ── Syllabus: tree, units, topics (api-documentation § 7.3) ────────────────
  registry.registerPath({
    method: 'get',
    path: '/api/v1/subjects/{id}/syllabus',
    tags: ['Syllabus'],
    summary: 'The full topic tree: units → topics → subtopics, plus topics without a unit',
    security: authenticated,
    request: { params: idParams },
    responses: {
      200: { description: 'Syllabus tree', content: json(syllabusResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND'),
    },
  });

  // ── Syllabus import: extract → draft → confirm (phase-2-plan § 6) ─────────
  registry.registerPath({
    method: 'post',
    path: '/api/v1/subjects/{id}/syllabus/extract',
    tags: ['Syllabus'],
    summary: 'Read an uploaded syllabus into a draft topic tree (a background job)',
    description:
      'Poll the job, then fetch links.resource (the draft). If a job for the same document is ' +
      'still waiting or running, that job is returned. ' +
      rules('NOT_A_SYLLABUS', 'DOCUMENT_IN_OTHER_SUBJECT'),
    security: authenticated,
    request: { params: idParams, body: { content: json(extractSyllabusBody), required: true } },
    responses: {
      202: { description: 'The extraction job', content: json(jobResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND', 'BUSINESS_RULE'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/subjects/{id}/syllabus/draft',
    tags: ['Syllabus'],
    summary: 'The draft tree of a finished extraction, for review',
    description:
      'Temporary IDs ("tmp-N"); fromTempId must be learned before toTempId. 409 INVALID_STATE ' +
      'while the job is unfinished, failed or cancelled (details.status), or once the draft ' +
      'was saved. 502 JOB_RESULT_INVALID if the stored draft fails validation.',
    security: authenticated,
    request: { params: idParams, query: draftQuery },
    responses: {
      200: { description: 'Draft', content: json(syllabusDraftResponse) },
      ...errors(
        ...AUTH_ERRORS,
        'VALIDATION_FAILED',
        'NOT_FOUND',
        'INVALID_STATE',
        'JOB_RESULT_INVALID',
      ),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/subjects/{id}/syllabus/confirm',
    tags: ['Syllabus'],
    summary: 'Save the reviewed tree (REPLACE into an empty subject, or MERGE)',
    description:
      'The tree is the complete result: omitted topic fields mean empty. Body limit 1 MB. ' +
      'A draft can be saved once (then 409 INVALID_STATE). ' +
      rules(
        'TOO_MANY_TOPICS',
        'DUPLICATE_TEMP_ID',
        'DUPLICATE_UNIT_NUMBER',
        'DUPLICATE_SIBLING_TITLE',
        'UNKNOWN_TEMP_ID',
        'PREREQUISITE_ANCESTOR',
        'PREREQUISITE_CYCLE',
        'SYLLABUS_NOT_EMPTY',
      ),
    security: authenticated,
    request: { params: idParams, body: { content: json(confirmSyllabusBody), required: true } },
    responses: {
      200: { description: 'The saved syllabus', content: json(confirmSyllabusResponse) },
      ...errors(
        ...AUTH_ERRORS,
        'VALIDATION_FAILED',
        'NOT_FOUND',
        'INVALID_STATE',
        'PAYLOAD_TOO_LARGE',
        'BUSINESS_RULE',
        'JOB_RESULT_INVALID',
      ),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/subjects/{id}/units',
    tags: ['Syllabus'],
    summary: 'Add a unit (unitNumber defaults to the next free number)',
    security: authenticated,
    request: { params: idParams, body: { content: json(createUnitBody), required: true } },
    responses: {
      201: { description: 'Created unit', content: json(unitResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND', 'CONFLICT'),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/units/{id}',
    tags: ['Syllabus'],
    summary: 'Change some fields of a unit',
    security: authenticated,
    request: { params: idParams, body: { content: json(updateUnitBody), required: true } },
    responses: {
      200: { description: 'Updated unit', content: json(unitResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND', 'CONFLICT'),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/units/{id}',
    tags: ['Syllabus'],
    summary: 'Delete a unit; its topics are kept and move to "without unit"',
    security: authenticated,
    request: { params: idParams },
    responses: {
      204: { description: 'Deleted' },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/subjects/{id}/topics',
    tags: ['Syllabus'],
    summary: 'Add a topic or subtopic (appended at the end of its siblings)',
    description: rules(
      'PARENT_IN_OTHER_SUBJECT',
      'UNIT_NOT_IN_SUBJECT',
      'TOPIC_DEPTH_EXCEEDED',
      'DUPLICATE_SIBLING_TITLE',
    ),
    security: authenticated,
    request: { params: idParams, body: { content: json(createTopicBody), required: true } },
    responses: {
      201: { description: 'Created topic', content: json(topicResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND', 'BUSINESS_RULE'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/topics/reorder',
    tags: ['Syllabus'],
    summary: 'Reorder one complete sibling group',
    description: rules('NOT_ONE_SIBLING_GROUP'),
    security: authenticated,
    request: { body: { content: json(reorderTopicsBody), required: true } },
    responses: {
      200: { description: 'The group in its new order', content: json(topicListResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND', 'BUSINESS_RULE'),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/topics/{id}',
    tags: ['Syllabus'],
    summary: 'Edit a topic, or move it with its subtopics (parentTopicId / unitId)',
    description: rules(
      'PARENT_IN_OTHER_SUBJECT',
      'PARENT_IS_DESCENDANT',
      'UNIT_NOT_IN_SUBJECT',
      'TOPIC_DEPTH_EXCEEDED',
      'DUPLICATE_SIBLING_TITLE',
    ),
    security: authenticated,
    request: { params: idParams, body: { content: json(updateTopicBody), required: true } },
    responses: {
      200: { description: 'Updated topic', content: json(topicResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND', 'BUSINESS_RULE'),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/topics/{id}',
    tags: ['Syllabus'],
    summary: 'Delete a topic with its subtopics and their prerequisite links',
    security: authenticated,
    request: { params: idParams },
    responses: {
      204: { description: 'Deleted' },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND'),
    },
  });

  // ── Prerequisites ──────────────────────────────────────────────────────────
  registry.registerPath({
    method: 'get',
    path: '/api/v1/subjects/{id}/prerequisite-graph',
    tags: ['Prerequisites'],
    summary: "Nodes and edges for the subject's prerequisite graph (React Flow)",
    security: authenticated,
    request: { params: idParams },
    responses: {
      200: { description: 'Graph', content: json(prerequisiteGraphResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/topics/{id}/prerequisites',
    tags: ['Prerequisites'],
    summary: 'Add "topic {id} needs prerequisiteTopicId"',
    description:
      rules(
        'PREREQUISITE_CYCLE (details.path: the loop as [{ id, title }])',
        'PREREQUISITE_ANCESTOR',
      ) + ' 409 CONFLICT if the link already exists.',
    security: authenticated,
    request: { params: idParams, body: { content: json(addPrerequisiteBody), required: true } },
    responses: {
      201: { description: 'Created link', content: json(prerequisiteResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND', 'CONFLICT', 'BUSINESS_RULE'),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/topics/{id}/prerequisites/{prerequisiteTopicId}',
    tags: ['Prerequisites'],
    summary: 'Change the strength, or confirm an AI suggestion',
    security: authenticated,
    request: {
      params: edgeParams,
      body: { content: json(updatePrerequisiteBody), required: true },
    },
    responses: {
      200: { description: 'Updated link', content: json(prerequisiteResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND'),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/topics/{id}/prerequisites/{prerequisiteTopicId}',
    tags: ['Prerequisites'],
    summary: 'Remove a prerequisite link',
    security: authenticated,
    request: { params: edgeParams },
    responses: {
      204: { description: 'Deleted' },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/documents',
    tags: ['Documents'],
    summary: 'Upload a syllabus (PDF, TXT or MD, at most 25 MB)',
    description:
      'multipart/form-data. The type is decided from the content (PDF header; UTF-8 text). ' +
      'Phase 2: SYLLABUS only, answers 201 with jobId null. Limit: 30 uploads per hour.',
    security: authenticated,
    request: {
      body: { content: { 'multipart/form-data': { schema: uploadRequest } }, required: true },
    },
    responses: {
      201: { description: 'Stored', content: json(uploadResponse) },
      ...errors(
        ...AUTH_ERRORS,
        'VALIDATION_FAILED',
        'NOT_FOUND',
        'DUPLICATE_DOCUMENT',
        'PAYLOAD_TOO_LARGE',
        'UNSUPPORTED_MEDIA_TYPE',
      ),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/documents/{id}',
    tags: ['Documents'],
    summary: 'A document with its processing status',
    security: authenticated,
    request: { params: idParams },
    responses: {
      200: { description: 'Document', content: json(documentResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND'),
    },
  });

  const binary = { schema: z.string().meta({ format: 'binary' }) };
  registry.registerPath({
    method: 'get',
    path: '/api/v1/documents/{id}/file',
    tags: ['Documents'],
    summary: 'The original file (inline; Content-Security-Policy: sandbox)',
    security: authenticated,
    request: { params: idParams },
    responses: {
      200: {
        description: 'The stored bytes, with the verified Content-Type',
        content: {
          'application/pdf': binary,
          'text/plain': binary,
          'text/markdown': binary,
        },
      },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND', 'INTERNAL'),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/documents/{id}',
    tags: ['Documents'],
    summary: 'Delete a document, its jobs and its file',
    security: authenticated,
    request: { params: idParams },
    responses: {
      204: { description: 'Deleted' },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/jobs/{id}',
    tags: ['Jobs'],
    summary: 'Job status for polling (every 2 s for 20 s, then every 5 s)',
    security: authenticated,
    request: { params: idParams },
    responses: {
      200: { description: 'Job', content: json(jobResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/jobs/{id}/cancel',
    tags: ['Jobs'],
    summary: 'Cancel a pending or running job (a running one stops at its next step)',
    description: 'Cancelling a cancelled job changes nothing. A finished job: 409 INVALID_STATE.',
    security: authenticated,
    request: { params: idParams },
    responses: {
      202: { description: 'Cancelled', content: json(jobResponse) },
      ...errors(...AUTH_ERRORS, 'VALIDATION_FAILED', 'NOT_FOUND', 'INVALID_STATE'),
    },
  });

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'AI Tutor public API',
      version: '0.1.0',
      description:
        'Generated from the Zod schemas in apps/api. Do not edit by hand: run ' +
        '`npm run contracts:generate`. Conventions: docs/api-documentation.md.',
    },
    servers: [{ url: '/' }],
  });
}
