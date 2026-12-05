import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { db, DEMO_STUDENT } from '../mocks/db';
import { server } from '../test/server';
import {
  getAccessToken,
  onSessionChange,
  REFRESH_LOCK,
  refreshAccessToken,
  setAccessToken,
} from './authSession';
import { ApiError } from './errors';

function logInMockUser() {
  const user = db.findByEmail(DEMO_STUDENT.email);
  db.update((s) => {
    s.sessionUserId = user?.id ?? null;
  });
}

function countRefreshCalls() {
  const calls = { count: 0 };
  server.events.on('request:start', ({ request }) => {
    if (new URL(request.url).pathname === '/api/v1/auth/refresh') calls.count += 1;
  });
  return calls;
}

describe('refreshAccessToken', () => {
  it('stores the new token in memory and notifies listeners', async () => {
    logInMockUser();
    const listener = vi.fn();
    onSessionChange(listener);
    const token = await refreshAccessToken();
    expect(token).toMatch(/^mock\./);
    expect(getAccessToken()).toBe(token);
    expect(listener).toHaveBeenCalledWith(token);
  });

  it('is single-flight: parallel callers share ONE refresh request', async () => {
    logInMockUser();
    const calls = countRefreshCalls();
    const results = await Promise.all([
      refreshAccessToken(),
      refreshAccessToken(),
      refreshAccessToken(),
    ]);
    expect(calls.count).toBe(1);
    expect(new Set(results).size).toBe(1);
    server.events.removeAllListeners();
  });

  it('a later refresh (after the first finished) makes a new request', async () => {
    logInMockUser();
    const calls = countRefreshCalls();
    await refreshAccessToken();
    await refreshAccessToken();
    expect(calls.count).toBe(2);
    server.events.removeAllListeners();
  });

  it('resolves null and clears the session when the refresh cookie is not valid', async () => {
    setAccessToken('old-token');
    expect(await refreshAccessToken()).toBeNull();
    expect(getAccessToken()).toBeNull();
  });

  it('rejects with NETWORK_ERROR when the server cannot be reached', async () => {
    server.use(http.post('*/api/v1/auth/refresh', () => HttpResponse.error()));
    await expect(refreshAccessToken()).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });

  it('rejects with the server error for other failures (and keeps the session)', async () => {
    setAccessToken('current');
    server.use(
      http.post('*/api/v1/auth/refresh', () =>
        HttpResponse.json(
          { error: { code: 'RATE_LIMITED', message: 'Slow down.', requestId: 'r1' } },
          { status: 429 },
        ),
      ),
    );
    const error = await refreshAccessToken().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: 'RATE_LIMITED', status: 429 });
    expect(getAccessToken()).toBe('current');
  });

  it('holds the cross-tab Web Lock while refreshing, when the browser has one', async () => {
    logInMockUser();
    const request = vi.fn((_name: string, task: () => Promise<unknown>) => task());
    vi.stubGlobal('navigator', { ...navigator, locks: { request } });
    await refreshAccessToken();
    expect(request).toHaveBeenCalledWith(REFRESH_LOCK, expect.any(Function));
    vi.unstubAllGlobals();
  });
});
