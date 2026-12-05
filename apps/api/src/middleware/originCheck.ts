// CSRF protection for the two endpoints that act on the refresh cookie
// (docs/api-documentation.md § 3.3). Browsers always send an Origin header with POST
// requests, and a page on another site can't fake it. Anything other than our own
// frontend origin is refused.
import type { RequestHandler } from 'express';
import { AppError } from '../lib/errors.js';

export function requireOrigin(allowedOrigin: string): RequestHandler {
  return (req, _res, next) => {
    if (req.get('Origin') !== allowedOrigin) {
      throw new AppError('FORBIDDEN', 'This request is not allowed from this origin.');
    }
    next();
  };
}
