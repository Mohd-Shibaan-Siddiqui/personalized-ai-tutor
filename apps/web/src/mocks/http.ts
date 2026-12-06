// Small helpers shared by the mock handlers: standard error bodies and fake tokens.
import type { ErrorBody, ErrorCode } from '@ai-tutor/contracts';
import { HttpResponse } from 'msw';
import { db, type MockUser } from './db';

export function errorResponse(
  status: number,
  code: ErrorCode,
  message: string,
  details?: ErrorBody['error']['details'],
) {
  const body: ErrorBody = {
    error: { code, message, requestId: `mock-${crypto.randomUUID()}`, ...(details && { details }) },
  };
  return HttpResponse.json(body, { status });
}

/** Fake access tokens look like "mock.<userId>.<n>": enough to know who is calling. */
export function issueToken(user: MockUser): string {
  let counter = 0;
  db.update((s) => {
    s.tokenCounter += 1;
    counter = s.tokenCounter;
  });
  return `mock.${user.id}.${counter}`;
}

/** The user for a request's Bearer token, or a 401 response to return. */
export function requireUser(request: Request): MockUser | Response {
  const token = request.headers.get('Authorization')?.replace(/^Bearer /, '');
  const userId = token?.startsWith('mock.') ? token.split('.')[1] : undefined;
  const user = userId ? db.findById(userId) : undefined;
  // Tokens from an ended session are rejected, like an expired real token.
  if (!user || db.state.sessionUserId !== user.id) {
    return errorResponse(401, 'UNAUTHENTICATED', 'Please log in.');
  }
  return user;
}
