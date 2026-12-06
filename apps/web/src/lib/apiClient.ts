// Typed API client. `paths` is generated from the backend's Zod schemas
// (packages/contracts), so a wrong URL, method, body field or response field is a
// compile error here instead of a bug at runtime.
//
// Every request goes through `authFetch`, which adds the access token and, if the API
// answers 401 (token expired), refreshes the session ONCE and retries the request ONCE.
import type { paths } from '@ai-tutor/contracts';
import createClient from 'openapi-fetch';
import { getAccessToken, refreshAccessToken } from './authSession';
import { ApiError, networkError, toApiError } from './errors';

// These endpoints authenticate with the body or the cookie; a 401 from them is a real
// answer ("wrong password", "not logged in"), never a reason to refresh and retry.
const NO_REFRESH = /\/api\/v1\/auth\/(login|register|refresh|logout)$/;

function withToken(request: Request, token: string | null): Request {
  if (token) request.headers.set('Authorization', `Bearer ${token}`);
  return request;
}

export async function authFetch(request: Request): Promise<Response> {
  const retry = request.clone(); // a request body can only be sent once
  const tokenUsed = getAccessToken();
  // globalThis.fetch is looked up on every call so test mocks (MSW) can intercept it.
  const response = await globalThis.fetch(withToken(request, tokenUsed));
  if (response.status !== 401 || NO_REFRESH.test(new URL(request.url).pathname)) {
    return response;
  }
  // Another request may already have refreshed while this one was in flight.
  const current = getAccessToken();
  const token = current && current !== tokenUsed ? current : await refreshAccessToken();
  if (!token) return response; // not logged in any more; the session is now cleared
  return globalThis.fetch(withToken(retry, token));
}

export const api = createClient<paths>({
  baseUrl: typeof window === 'undefined' ? '' : window.location.origin,
  fetch: authFetch,
});

type Result<T> = { data?: T; error?: unknown; response: Response };

/** Awaits an `api.GET/POST/...` call: returns the data, or throws an ApiError. */
export async function unwrap<T>(call: Promise<Result<T>>): Promise<T> {
  let result: Result<T>;
  try {
    result = await call;
  } catch (cause) {
    throw cause instanceof ApiError ? cause : networkError(cause);
  }
  if (result.response.ok) return result.data as T;
  throw toApiError(result.error, result.response);
}
