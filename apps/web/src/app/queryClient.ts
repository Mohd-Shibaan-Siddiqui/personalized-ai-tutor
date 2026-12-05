import { QueryClient } from '@tanstack/react-query';
import { ApiError } from '../lib/errors';

/** Query keys in one place, so invalidation can't miss a typo'd key. */
export const queryKeys = {
  me: ['auth', 'me'] as const,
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
