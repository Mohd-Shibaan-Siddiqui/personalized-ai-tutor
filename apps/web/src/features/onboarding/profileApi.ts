// Profile mutations. On success they write the server's answer into the cached
// GET /auth/me result, so every screen shows the saved values without refetching.
import type { CurrentUser, Profile, UpdateProfileRequest } from '@ai-tutor/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../app/queryClient';
import { api, unwrap } from '../../lib/apiClient';

function useUpdateCachedUser() {
  const queryClient = useQueryClient();
  return (profile: Profile) =>
    queryClient.setQueryData<CurrentUser>(queryKeys.me, (old) =>
      old ? { ...old, profile, onboardingCompleted: profile.onboardingCompletedAt !== null } : old,
    );
}

export function useSaveProfile() {
  const updateCache = useUpdateCachedUser();
  return useMutation({
    mutationFn: (body: UpdateProfileRequest) => unwrap(api.PUT('/api/v1/profile', { body })),
    onSuccess: updateCache,
  });
}

export function useCompleteOnboarding() {
  const updateCache = useUpdateCachedUser();
  return useMutation({
    mutationFn: () => unwrap(api.POST('/api/v1/profile/onboarding/complete')),
    onSuccess: updateCache,
  });
}
