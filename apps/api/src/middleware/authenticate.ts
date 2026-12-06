// Protects routes: requires "Authorization: Bearer <access token>".
// Sets req.auth = { userId, role }. No database lookup (the token is signed and expires
// after 15 minutes); endpoints that need the user row load it themselves.
import type { RequestHandler } from 'express';
import { AppError } from '../lib/errors.js';
import type { TokenService } from '../modules/auth/token.service.js';

export function authenticate(tokens: TokenService): RequestHandler {
  return async (req, _res, next) => {
    const header = req.get('Authorization') ?? '';
    const match = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/.exec(header);
    if (!match?.[1]) {
      throw new AppError('UNAUTHENTICATED', 'Please log in to continue.');
    }
    req.auth = await tokens.verifyAccessToken(match[1]);
    next();
  };
}

/** For handlers behind authenticate(): the current user's ID. */
export function currentUserId(req: { auth?: { userId: string } }): string {
  if (!req.auth) throw new AppError('UNAUTHENTICATED', 'Please log in to continue.');
  return req.auth.userId;
}
