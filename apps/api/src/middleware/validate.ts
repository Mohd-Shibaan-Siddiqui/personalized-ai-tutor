// Input validation with Zod. Invalid input becomes a 400 VALIDATION_FAILED error whose
// `details` lists every problem by field path, so the UI can show it next to the field.
import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { AppError, type FieldIssue } from '../lib/errors.js';

export function toFieldIssues(error: z.ZodError): FieldIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
}

/** Parses `value` with `schema`, or throws VALIDATION_FAILED. */
export function parseInput<S extends z.ZodType>(
  schema: S,
  value: unknown,
  message = 'Request is invalid.',
): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError('VALIDATION_FAILED', message, { details: toFieldIssues(result.error) });
  }
  return result.data;
}

/**
 * Middleware: validates the JSON body and replaces it with the parsed value
 * (unknown fields removed, defaults applied, strings trimmed if the schema says so).
 */
export function validateBody<S extends z.ZodType>(schema: S): RequestHandler {
  return (req, _res, next) => {
    req.body = parseInput(schema, req.body ?? {}, 'Request body is invalid.');
    next();
  };
}

const uuid = z.uuid();

/**
 * The UUID in a route parameter (e.g. `/courses/:id`), or VALIDATION_FAILED. Checked
 * before any query: Postgres would reject a malformed UUID with an error (a 500).
 */
export function pathId(req: Request, name = 'id'): string {
  const result = uuid.safeParse(req.params[name]);
  if (!result.success) {
    throw new AppError('VALIDATION_FAILED', 'The ID in the URL is not valid.', {
      details: [{ path: name, message: 'Must be a UUID' }],
    });
  }
  return result.data;
}
