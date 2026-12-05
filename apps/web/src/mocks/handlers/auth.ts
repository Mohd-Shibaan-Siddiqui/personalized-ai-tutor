// Mock /auth endpoints (docs/api-documentation.md § 7.1). The response types come from
// packages/contracts, so the mocks can't drift from the real API's shapes.
import type {
  AccessToken,
  AuthSession,
  CurrentUser,
  LoginRequest,
  RegisterRequest,
} from '@ai-tutor/contracts';
import { http, HttpResponse } from 'msw';
import { db, newProfile, type MockUser } from '../db';
import { errorResponse, issueToken, requireUser } from '../http';

function session(user: MockUser): AuthSession {
  db.update((s) => {
    s.sessionUserId = user.id;
  });
  return {
    user: { id: user.id, email: user.email, role: user.role },
    accessToken: issueToken(user),
    onboardingCompleted: user.profile.onboardingCompletedAt !== null,
  };
}

export const authHandlers = [
  http.post('*/api/v1/auth/register', async ({ request }) => {
    const body = (await request.json()) as RegisterRequest;
    if (db.findByEmail(body.email)) {
      return errorResponse(409, 'EMAIL_TAKEN', 'An account with this email already exists.');
    }
    const user: MockUser = {
      id: crypto.randomUUID(),
      email: body.email.trim().toLowerCase(),
      password: body.password,
      role: 'STUDENT',
      profile: newProfile(body.fullName.trim()),
    };
    db.update((s) => {
      s.users.push(user);
    });
    return HttpResponse.json(session(user), { status: 201 });
  }),

  http.post('*/api/v1/auth/login', async ({ request }) => {
    const body = (await request.json()) as LoginRequest;
    const user = db.findByEmail(body.email);
    if (!user || user.password !== body.password) {
      return errorResponse(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
    }
    return HttpResponse.json(session(user));
  }),

  http.post('*/api/v1/auth/refresh', () => {
    const user = db.state.sessionUserId ? db.findById(db.state.sessionUserId) : undefined;
    if (!user) return errorResponse(401, 'UNAUTHENTICATED', 'Please log in.');
    const body: AccessToken = { accessToken: issueToken(user) };
    return HttpResponse.json(body);
  }),

  http.post('*/api/v1/auth/logout', () => {
    db.update((s) => {
      s.sessionUserId = null;
    });
    return new HttpResponse(null, { status: 204 });
  }),

  http.get('*/api/v1/auth/me', ({ request }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const body: CurrentUser = {
      user: { id: user.id, email: user.email, role: user.role },
      profile: user.profile,
      onboardingCompleted: user.profile.onboardingCompletedAt !== null,
    };
    return HttpResponse.json(body);
  }),
];
