// Mock /profile endpoints (docs/api-documentation.md § 7.2).
import type { Profile, UpdateProfileRequest } from '@ai-tutor/contracts';
import { http, HttpResponse } from 'msw';
import { db } from '../db';
import { errorResponse, requireUser } from '../http';

export const profileHandlers = [
  http.get('*/api/v1/profile', ({ request }) => {
    const user = requireUser(request);
    return user instanceof Response ? user : HttpResponse.json(user.profile);
  }),

  http.put('*/api/v1/profile', async ({ request }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const body = (await request.json()) as UpdateProfileRequest;
    // The one cross-field rule, so the UI's error mapping can be tried in mock mode.
    if (body.maxDailyStudyMinutes < body.preferredSessionMinutes) {
      return errorResponse(400, 'VALIDATION_FAILED', 'Some fields are invalid.', [
        {
          path: 'maxDailyStudyMinutes',
          message: 'The daily limit must be at least one study session long',
        },
      ]);
    }
    const profile: Profile = {
      ...body,
      institution: body.institution || null,
      degreeProgram: body.degreeProgram || null,
      onboardingCompletedAt: user.profile.onboardingCompletedAt,
    };
    db.update(() => {
      user.profile = profile;
    });
    return HttpResponse.json(profile);
  }),

  http.post('*/api/v1/profile/onboarding/complete', ({ request }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    if (!user.profile.onboardingCompletedAt) {
      // Same rule as the API: profile basics + an active course with at least one subject.
      const active = db.state.courses.find((c) => c.userId === user.id && c.isActive);
      const missing = [
        ...(user.profile.degreeProgram ? [] : ['degreeProgram']),
        ...(active ? [] : ['activeCourse']),
        ...(active && db.state.subjects.some((s) => s.courseId === active.id) ? [] : ['subjects']),
      ];
      if (missing.length > 0) {
        return errorResponse(422, 'BUSINESS_RULE', 'Please finish the setup first.', {
          rule: 'ONBOARDING_INCOMPLETE',
          missing,
        });
      }
    }
    db.update(() => {
      user.profile.onboardingCompletedAt ??= new Date().toISOString();
    });
    return HttpResponse.json(user.profile);
  }),
];
