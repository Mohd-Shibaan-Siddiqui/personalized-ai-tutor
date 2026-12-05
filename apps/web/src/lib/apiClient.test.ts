import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { db, DEMO_STUDENT } from '../mocks/db';
import { server } from '../test/server';
import { api, unwrap } from './apiClient';
import { getAccessToken, setAccessToken } from './authSession';
import { ApiError } from './errors';

const expired = () =>
  HttpResponse.json(
    { error: { code: 'TOKEN_EXPIRED', message: 'Session expired.', requestId: 'r' } },
    { status: 401 },
  );

/** Logs the demo user in on the mock server and gives the client a stale token. */
function staleSession() {
  const user = db.findByEmail(DEMO_STUDENT.email);
  db.update((s) => {
    s.sessionUserId = user?.id ?? null;
  });
  setAccessToken('stale-token');
}

function track() {
  const seen: string[] = [];
  server.events.on('request:start', ({ request }) => {
    seen.push(`${request.method} ${new URL(request.url).pathname}`);
  });
  return seen;
}

describe('api client with automatic refresh', () => {
  it('sends the access token as a Bearer header', async () => {
    staleSession();
    let header: string | null = null;
    server.use(
      http.get('*/api/v1/profile', ({ request }) => {
        header = request.headers.get('Authorization');
        return HttpResponse.json({});
      }),
    );
    await unwrap(api.GET('/api/v1/profile'));
    expect(header).toBe('Bearer stale-token');
  });

  it('two parallel requests that get 401 cause ONE refresh, then both succeed', async () => {
    staleSession();
    server.use(
      http.get('*/api/v1/auth/me', ({ request }) =>
        request.headers.get('Authorization') === 'Bearer stale-token' ? expired() : undefined,
      ),
    );
    const seen = track();
    const [a, b] = await Promise.all([
      unwrap(api.GET('/api/v1/auth/me')),
      unwrap(api.GET('/api/v1/auth/me')),
    ]);
    expect(a.user.email).toBe(DEMO_STUDENT.email);
    expect(b.user.email).toBe(DEMO_STUDENT.email);
    expect(seen.filter((r) => r === 'POST /api/v1/auth/refresh')).toHaveLength(1);
    expect(getAccessToken()).not.toBe('stale-token');
    server.events.removeAllListeners();
  });

  it('retries a request with a body correctly (the body is sent again)', async () => {
    staleSession();
    const bodies: unknown[] = [];
    server.use(
      http.put('*/api/v1/profile', async ({ request }) => {
        bodies.push(await request.clone().json());
        return request.headers.get('Authorization') === 'Bearer stale-token'
          ? expired()
          : undefined;
      }),
    );
    const user = db.findByEmail(DEMO_STUDENT.email);
    const body = { ...user!.profile, fullName: 'Renamed' };
    const { onboardingCompletedAt: _ignored, ...update } = body;
    const saved = await unwrap(api.PUT('/api/v1/profile', { body: update }));
    expect(saved.fullName).toBe('Renamed');
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toEqual(bodies[0]);
  });

  it('retries only once: a second 401 is returned as an error', async () => {
    staleSession();
    server.use(http.get('*/api/v1/auth/me', expired));
    const seen = track();
    await expect(unwrap(api.GET('/api/v1/auth/me'))).rejects.toMatchObject({
      code: 'TOKEN_EXPIRED',
    });
    expect(seen.filter((r) => r === 'GET /api/v1/auth/me')).toHaveLength(2);
    server.events.removeAllListeners();
  });

  it('a 401 after the login has ended clears the session (no retry)', async () => {
    setAccessToken('stale-token'); // but the mock server has no session
    await expect(unwrap(api.GET('/api/v1/auth/me'))).rejects.toBeInstanceOf(ApiError);
    expect(getAccessToken()).toBeNull();
  });

  it('never refreshes on a failed login (401 there means wrong password)', async () => {
    const seen = track();
    await expect(
      unwrap(
        api.POST('/api/v1/auth/login', { body: { email: DEMO_STUDENT.email, password: 'nope' } }),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(seen).toEqual(['POST /api/v1/auth/login']);
    server.events.removeAllListeners();
  });

  it('turns a network failure into NETWORK_ERROR', async () => {
    server.use(http.get('*/health', () => HttpResponse.error()));
    await expect(unwrap(api.GET('/health'))).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });
});
