// Server state for courses, subjects, exams, the syllabus tree and prerequisites
// (docs/api-documentation.md § 7.3). Queries cache the server's answers; every mutation
// then refreshes the cached lists it can have changed (invalidateQueries), so screens
// never show stale data and no screen keeps its own copy.
import type {
  AddPrerequisiteRequest,
  ConfirmSyllabusRequest,
  Job,
  CreateCourseRequest,
  CreateExamRequest,
  CreateSubjectRequest,
  CreateTopicRequest,
  CreateUnitRequest,
  UpdateCourseRequest,
  UpdateExamRequest,
  UpdatePrerequisiteRequest,
  UpdateSubjectRequest,
  UpdateTopicRequest,
  UpdateUnitRequest,
} from '@ai-tutor/contracts';
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { ApiError } from '../../lib/errors';
import { queryKeys } from '../../app/queryClient';
import { api, unwrap } from '../../lib/apiClient';

const path = (id: string) => ({ params: { path: { id } } });

/** A mutation that refreshes the given cached queries (and everything below them) after it succeeds. */
function useRefreshingMutation<TVars, TResult>(
  mutationFn: (vars: TVars) => Promise<TResult>,
  keys: (vars: TVars) => QueryKey[],
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (_result, vars) =>
      Promise.all(keys(vars).map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
}

// ── Courses and subjects ─────────────────────────────────────────────────────

export function useCourses() {
  return useQuery({
    queryKey: queryKeys.courses,
    queryFn: () => unwrap(api.GET('/api/v1/courses')),
  });
}

/** The active course (at most one), or null once the list is loaded. */
export function useActiveCourse() {
  const courses = useCourses();
  return { ...courses, course: courses.data?.items.find((c) => c.isActive) ?? null };
}

const coursesChanged = () => [queryKeys.courses];

export const useCreateCourse = () =>
  useRefreshingMutation(
    (body: CreateCourseRequest) => unwrap(api.POST('/api/v1/courses', { body })),
    coursesChanged,
  );

export const useUpdateCourse = () =>
  useRefreshingMutation(
    ({ id, body }: { id: string; body: UpdateCourseRequest }) =>
      unwrap(api.PATCH('/api/v1/courses/{id}', { ...path(id), body })),
    coursesChanged,
  );

export const useDeleteCourse = () =>
  useRefreshingMutation(
    (id: string) => unwrap(api.DELETE('/api/v1/courses/{id}', path(id))),
    coursesChanged,
  );

export function useSubjects(courseId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.subjects(courseId ?? ''),
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/courses/{courseId}/subjects', {
          params: { path: { courseId: courseId! } },
        }),
      ),
    enabled: Boolean(courseId),
  });
}

export function useSubject(id: string) {
  return useQuery({
    queryKey: [...queryKeys.subject(id), 'detail'],
    queryFn: () => unwrap(api.GET('/api/v1/subjects/{id}', path(id))),
  });
}

export const useCreateSubject = (courseId: string) =>
  useRefreshingMutation(
    (body: CreateSubjectRequest) =>
      unwrap(
        api.POST('/api/v1/courses/{courseId}/subjects', { params: { path: { courseId } }, body }),
      ),
    () => [queryKeys.subjects(courseId)],
  );

export const useUpdateSubject = () =>
  useRefreshingMutation(
    ({ id, body }: { id: string; body: UpdateSubjectRequest }) =>
      unwrap(api.PATCH('/api/v1/subjects/{id}', { ...path(id), body })),
    ({ id }) => [queryKeys.courses, queryKeys.subject(id)],
  );

export const useDeleteSubject = () =>
  useRefreshingMutation(
    (id: string) => unwrap(api.DELETE('/api/v1/subjects/{id}', path(id))),
    () => [queryKeys.courses],
  );

// ── Exams ────────────────────────────────────────────────────────────────────

export function useExams(subjectId: string) {
  return useQuery({
    queryKey: queryKeys.exams(subjectId),
    queryFn: () => unwrap(api.GET('/api/v1/subjects/{id}/exams', path(subjectId))),
  });
}

export const useCreateExam = (subjectId: string) =>
  useRefreshingMutation(
    (body: CreateExamRequest) =>
      unwrap(api.POST('/api/v1/subjects/{id}/exams', { ...path(subjectId), body })),
    () => [queryKeys.exams(subjectId)],
  );

export const useUpdateExam = (subjectId: string) =>
  useRefreshingMutation(
    ({ id, body }: { id: string; body: UpdateExamRequest }) =>
      unwrap(api.PATCH('/api/v1/exams/{id}', { ...path(id), body })),
    () => [queryKeys.exams(subjectId)],
  );

export const useDeleteExam = (subjectId: string) =>
  useRefreshingMutation(
    (id: string) => unwrap(api.DELETE('/api/v1/exams/{id}', path(id))),
    () => [queryKeys.exams(subjectId)],
  );

// ── Syllabus tree ────────────────────────────────────────────────────────────

export function useSyllabus(subjectId: string) {
  return useQuery({
    queryKey: queryKeys.syllabus(subjectId),
    queryFn: () => unwrap(api.GET('/api/v1/subjects/{id}/syllabus', path(subjectId))),
  });
}

/**
 * Any change to units or topics can change the tree, the graph (nodes) and the exams
 * (deleted units), so all of the subject's cached data is refreshed.
 */
export function useSyllabusActions(subjectId: string) {
  const changed = () => [queryKeys.subject(subjectId)];
  return {
    createUnit: useRefreshingMutation(
      (body: CreateUnitRequest) =>
        unwrap(api.POST('/api/v1/subjects/{id}/units', { ...path(subjectId), body })),
      changed,
    ),
    updateUnit: useRefreshingMutation(
      ({ id, body }: { id: string; body: UpdateUnitRequest }) =>
        unwrap(api.PATCH('/api/v1/units/{id}', { ...path(id), body })),
      changed,
    ),
    deleteUnit: useRefreshingMutation(
      (id: string) => unwrap(api.DELETE('/api/v1/units/{id}', path(id))),
      changed,
    ),
    createTopic: useRefreshingMutation(
      (body: CreateTopicRequest) =>
        unwrap(api.POST('/api/v1/subjects/{id}/topics', { ...path(subjectId), body })),
      changed,
    ),
    updateTopic: useRefreshingMutation(
      ({ id, body }: { id: string; body: UpdateTopicRequest }) =>
        unwrap(api.PATCH('/api/v1/topics/{id}', { ...path(id), body })),
      changed,
    ),
    deleteTopic: useRefreshingMutation(
      (id: string) => unwrap(api.DELETE('/api/v1/topics/{id}', path(id))),
      changed,
    ),
    reorder: useRefreshingMutation(
      (orderedIds: string[]) =>
        unwrap(api.POST('/api/v1/topics/reorder', { body: { orderedIds } })),
      changed,
    ),
  };
}

// ── Prerequisites ────────────────────────────────────────────────────────────

export function usePrerequisiteGraph(subjectId: string) {
  return useQuery({
    queryKey: queryKeys.graph(subjectId),
    queryFn: () => unwrap(api.GET('/api/v1/subjects/{id}/prerequisite-graph', path(subjectId))),
  });
}

const edgePath = (topicId: string, prerequisiteTopicId: string) => ({
  params: { path: { id: topicId, prerequisiteTopicId } },
});

export function usePrerequisiteActions(subjectId: string) {
  const changed = () => [queryKeys.graph(subjectId)];
  return {
    add: useRefreshingMutation(
      ({ topicId, body }: { topicId: string; body: AddPrerequisiteRequest }) =>
        unwrap(api.POST('/api/v1/topics/{id}/prerequisites', { ...path(topicId), body })),
      changed,
    ),
    update: useRefreshingMutation(
      (vars: { topicId: string; prerequisiteTopicId: string; body: UpdatePrerequisiteRequest }) =>
        unwrap(
          api.PATCH('/api/v1/topics/{id}/prerequisites/{prerequisiteTopicId}', {
            ...edgePath(vars.topicId, vars.prerequisiteTopicId),
            body: vars.body,
          }),
        ),
      changed,
    ),
    remove: useRefreshingMutation(
      ({ topicId, prerequisiteTopicId }: { topicId: string; prerequisiteTopicId: string }) =>
        unwrap(
          api.DELETE(
            '/api/v1/topics/{id}/prerequisites/{prerequisiteTopicId}',
            edgePath(topicId, prerequisiteTopicId),
          ),
        ),
      changed,
    ),
  };
}

// ── Syllabus import: upload → extract (job) → draft → confirm ───────────────

/**
 * Uploads a syllabus file and starts reading it; resolves to the extraction job.
 * The same file uploaded before (409 DUPLICATE_DOCUMENT) is simply read again.
 */
export function useStartSyllabusImport(subjectId: string) {
  return useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.set('file', file);
      form.set('docType', 'SYLLABUS');
      form.set('subjectId', subjectId);
      let documentId: string;
      try {
        const upload = await unwrap(
          // openapi-fetch sends FormData as multipart/form-data (the browser sets the boundary).
          api.POST('/api/v1/documents', { body: form as never }),
        );
        documentId = upload.document.id;
      } catch (error) {
        const existing =
          error instanceof ApiError &&
          error.code === 'DUPLICATE_DOCUMENT' &&
          !Array.isArray(error.details)
            ? (error.details as { existingDocumentId?: unknown } | undefined)?.existingDocumentId
            : undefined;
        if (typeof existing !== 'string') throw error;
        documentId = existing;
      }
      return unwrap(
        api.POST('/api/v1/subjects/{id}/syllabus/extract', {
          ...path(subjectId),
          body: { documentId },
        }),
      );
    },
  });
}

const FINISHED: Job['status'][] = ['SUCCEEDED', 'FAILED', 'CANCELLED'];

/** A job, polled every 2 s for the first 20 s, then every 5 s, until it has finished. */
export function useJob(jobId: string) {
  return useQuery({
    queryKey: queryKeys.job(jobId),
    queryFn: () => unwrap(api.GET('/api/v1/jobs/{id}', path(jobId))),
    refetchInterval: (query) => {
      const job = query.state.data;
      if (job && FINISHED.includes(job.status)) return false;
      return query.state.dataUpdateCount < 10 ? 2000 : 5000;
    },
  });
}

export function useCancelJob(jobId: string) {
  return useRefreshingMutation(
    () => unwrap(api.POST('/api/v1/jobs/{id}/cancel', path(jobId))),
    () => [queryKeys.job(jobId)],
  );
}

/** The draft of a finished extraction (fetched once; the review edits a local copy). */
export function useSyllabusDraft(subjectId: string, jobId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.draft(subjectId, jobId),
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/subjects/{id}/syllabus/draft', {
          params: { path: { id: subjectId }, query: { jobId } },
        }),
      ),
    enabled,
    staleTime: Infinity,
  });
}

/** Saves the reviewed tree; then everything about the subject is reloaded. */
export function useConfirmSyllabus(subjectId: string) {
  return useRefreshingMutation(
    (body: ConfirmSyllabusRequest) =>
      unwrap(api.POST('/api/v1/subjects/{id}/syllabus/confirm', { ...path(subjectId), body })),
    () => [queryKeys.subject(subjectId)],
  );
}
