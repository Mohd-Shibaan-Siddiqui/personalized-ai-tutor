// Input validation with Zod. Invalid input becomes a 400 VALIDATION_FAILED error whose
// `details` lists every problem by field path, so the UI can show it next to the field.
import type { RequestHandler } from 'express';
import type { z } from 'zod';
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
