// Rate limits (docs/api-documentation.md § 7.8). Counters live in memory, which is
// fine for one Node process (architecture § 8). Each app instance gets its own
// counters, so tests don't affect each other.
import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { AppError } from '../lib/errors.js';

const FIFTEEN_MINUTES = 15 * 60 * 1000;

export type RateLimitSettings = {
  /** Login + register attempts per IP + email per 15 minutes. */
  credentialAttempts: number;
  /** Refresh calls per IP per 15 minutes. */
  refreshes: number;
  /** All other API requests per IP per minute. */
  general: number;
  /** Document uploads per student per hour. */
  uploads: number;
};

export const DEFAULT_RATE_LIMITS: RateLimitSettings = {
  credentialAttempts: 10,
  refreshes: 30,
  general: 300,
  uploads: 30,
};

function limiter(windowMs: number, limit: number, key: (req: Request) => string): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    keyGenerator: key,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, _res, next) => {
      // express-rate-limit attaches its counters to the request as `req.rateLimit`.
      const resetTime = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit
        ?.resetTime;
      const retryAfter = resetTime
        ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
        : Math.ceil(windowMs / 1000);
      next(
        new AppError('RATE_LIMITED', 'Too many requests. Please wait and try again.', {
          headers: { 'Retry-After': String(retryAfter) },
        }),
      );
    },
  });
}

/** ipKeyGenerator groups IPv6 addresses by network, so one machine can't dodge limits. */
const ipKey = (req: Request) => ipKeyGenerator(req.ip ?? 'unknown');

export function createRateLimiters(settings: RateLimitSettings = DEFAULT_RATE_LIMITS) {
  return {
    // Per IP + email: slows down password guessing against one account without
    // locking that account for everyone else.
    credentials: limiter(FIFTEEN_MINUTES, settings.credentialAttempts, (req) => {
      const body = req.body as { email?: unknown } | undefined;
      const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
      return `${ipKey(req)}|${email}`;
    }),
    refresh: limiter(FIFTEEN_MINUTES, settings.refreshes, ipKey),
    general: limiter(60 * 1000, settings.general, ipKey),
    // Per student (runs after authenticate()): uploads write files and later start jobs.
    uploads: limiter(
      60 * 60 * 1000,
      settings.uploads,
      (req) => `user:${req.auth?.userId ?? ipKey(req)}`,
    ),
  };
}
