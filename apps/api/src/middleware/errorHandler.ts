// Turns every error into the standard error body (docs/api-documentation.md § 4.1).
// Expected errors (AppError) keep their code and message. Anything unexpected is logged
// with the request ID and answered with a generic 500: internal details and stack
// traces never reach the client.
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError, type ErrorBody } from '../lib/errors.js';
import { isUniqueViolation } from '../lib/prismaErrors.js';
import { toFieldIssues } from './validate.js';

/** Unknown route → 404 in the standard format (Express's default is an HTML page). */
export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new AppError('NOT_FOUND', 'The requested resource was not found.'));
};

/** Errors raised by express.json() (body-parser) carry a `type` field. */
function fromBodyParser(err: unknown): AppError | undefined {
  const type = (err as { type?: unknown } | null)?.type;
  if (type === 'entity.parse.failed') {
    return new AppError('VALIDATION_FAILED', 'Request body is not valid JSON.');
  }
  if (type === 'entity.too.large') {
    return new AppError('PAYLOAD_TOO_LARGE', 'Request body is too large.');
  }
  if (type === 'charset.unsupported' || type === 'encoding.unsupported') {
    return new AppError('UNSUPPORTED_MEDIA_TYPE', 'Unsupported request encoding.');
  }
  return undefined;
}

function normalize(err: unknown): { error: AppError; unexpected: boolean } {
  if (err instanceof AppError) return { error: err, unexpected: false };
  if (err instanceof ZodError) {
    const error = new AppError('VALIDATION_FAILED', 'Request is invalid.', {
      details: toFieldIssues(err),
    });
    return { error, unexpected: false };
  }
  const parserError = fromBodyParser(err);
  if (parserError) return { error: parserError, unexpected: false };
  // Safety net: services turn the uniqueness conflicts they expect into specific messages,
  // but a race between two requests can still reach the database's unique index.
  if (isUniqueViolation(err)) {
    const error = new AppError('CONFLICT', 'This conflicts with existing data. Please reload.');
    return { error, unexpected: false };
  }
  return {
    error: new AppError('INTERNAL', 'Something went wrong. Please try again.', { cause: err }),
    unexpected: true,
  };
}

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  // If the response is already streaming, Express must close the connection itself.
  if (res.headersSent) {
    next(err);
    return;
  }
  const { error, unexpected } = normalize(err);
  if (unexpected) {
    req.log.error({ err }, 'unhandled error');
  } else if (error.status >= 500) {
    req.log.warn({ code: error.code }, error.message);
  }

  const body: ErrorBody = {
    error: {
      code: error.code,
      message: error.message,
      ...(error.details !== undefined && { details: error.details }),
      requestId: req.requestId,
    },
  };
  res.status(error.status).set(error.headers).json(body);
};
