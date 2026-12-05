// The login session on the client (phase-1-plan § 7.3).
//
// - The ACCESS TOKEN lives in this module's memory only: never localStorage or
//   sessionStorage, where any injected script could read it. A reload therefore
//   forgets it, and the app gets a new one with the refresh cookie.
// - The REFRESH TOKEN is an httpOnly cookie that JavaScript cannot see at all. The
//   browser sends it to /api/v1/auth/* by itself.
// - A refresh token works ONCE. If two refreshes ran in parallel with the same cookie,
//   the second would look like a stolen token and the server would end the login.
//   So refreshes are single-flight: within a tab, callers share one promise; across
//   tabs, the Web Locks API lets only one tab refresh at a time (the next tab then
//   sends the already-rotated cookie, which is valid).
import type { AccessToken } from '@ai-tutor/contracts';
import { networkError, toApiError } from './errors';

type Listener = (token: string | null) => void;

let accessToken: string | null = null;
let refreshInFlight: Promise<string | null> | null = null;
const listeners = new Set<Listener>();

export const REFRESH_LOCK = 'ai-tutor-auth-refresh';

export function getAccessToken(): string | null {
  return accessToken;
}

/** Call with the token from login/register/refresh, or null to end the session locally. */
export function setAccessToken(token: string | null): void {
  accessToken = token;
  for (const listener of listeners) listener(token);
}

/** Notified whenever the session starts or ends. Returns an unsubscribe function. */
export function onSessionChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Gets a new access token with the refresh cookie. Resolves to null when there is no
 * valid login (the session is then cleared); rejects with an ApiError when the server
 * can't be reached or fails.
 */
export function refreshAccessToken(): Promise<string | null> {
  refreshInFlight ??= withCrossTabLock(requestRefresh).finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

async function withCrossTabLock<T>(task: () => Promise<T>): Promise<T> {
  // Web Locks exist in every current browser; test environments (jsdom) lack them.
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(REFRESH_LOCK, task) : task();
}

async function requestRefresh(): Promise<string | null> {
  let response: Response;
  try {
    // The browser adds the Origin header (required by the server's CSRF check).
    response = await globalThis.fetch(`${window.location.origin}/api/v1/auth/refresh`, {
      method: 'POST',
      credentials: 'same-origin',
    });
  } catch (cause) {
    throw networkError(cause);
  }
  if (response.ok) {
    const body = (await response.json()) as AccessToken;
    setAccessToken(body.accessToken);
    return body.accessToken;
  }
  if (response.status === 401) {
    setAccessToken(null);
    return null;
  }
  throw toApiError(await response.json().catch(() => null), response);
}

/** Tests only: forget all state between test cases. */
export function resetSessionForTests(): void {
  accessToken = null;
  refreshInFlight = null;
  listeners.clear();
}
