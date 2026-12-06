import { QueryClient } from '@tanstack/react-query';
import { ApiError } from '../lib/errors';

/** Query keys in one place, so invalidation can't miss a typo'd key. */
export const queryKeys = {
  me: ['auth', 'me'] as const,
  courses: ['courses'] as const,
  subjects: (courseId: string) => ['courses', courseId, 'subjects'] as const,
  /** Everything about one subject: detail, syllabus, graph, exams (prefix for invalidation). */
  subject: (subjectId: string) => ['subjects', subjectId] as const,
  syllabus: (subjectId: string) => ['subjects', subjectId, 'syllabus'] as const,
  graph: (subjectId: string) => ['subjects', subjectId, 'graph'] as const,
  exams: (subjectId: string) => ['subjects', subjectId, 'exams'] as const,
  /** Not under `subject`: saving the syllabus must not refetch a draft that is now saved. */
  draft: (subjectId: string, jobId: string) => ['drafts', subjectId, jobId] as const,
  job: (jobId: string) => ['jobs', jobId] as const,
};

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // 4xx answers won't change by asking again; retry only network/5xx problems.
        retry: (failures, error) =>
          !(error instanceof ApiError && error.status >= 400 && error.status < 500) && failures < 2,
        refetchOnWindowFocus: false,
      },
      mutations: { retry: false },
    },
  });
}
