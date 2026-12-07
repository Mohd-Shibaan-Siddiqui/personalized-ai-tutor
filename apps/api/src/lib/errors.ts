// Application errors with a stable machine-readable code (docs/api-documentation.md § 4.2).
// Code throws AppError; the error handler turns it into the standard error body.
import { z } from 'zod';

export const ERROR_STATUS = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  TOKEN_EXPIRED: 401,
  INVALID_CREDENTIALS: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  EMAIL_TAKEN: 409,
  DUPLICATE_DOCUMENT: 409,
  INVALID_STATE: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  BUSINESS_RULE: 422,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  /** A background job produced output that fails validation (the worker failed, not the caller). */
  JOB_RESULT_INVALID: 502,
  AI_UNAVAILABLE: 503,
  AI_BUSY: 503,
  AI_TIMEOUT: 504,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

/** One problem with one input field, e.g. { path: "email", message: "Invalid email address" }. */
export type FieldIssue = { path: string; message: string };

export type ErrorDetails = FieldIssue[] | Record<string, unknown>;

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: ErrorDetails | undefined;
  /** Extra response headers, e.g. Retry-After for RATE_LIMITED. */
  readonly headers: Record<string, string>;

  constructor(
    code: ErrorCode,
    message: string,
    options: { details?: ErrorDetails; headers?: Record<string, string>; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = 'AppError';
    this.code = code;
    this.status = ERROR_STATUS[code];
    this.details = options.details;
    this.headers = options.headers ?? {};
  }
}

/** The response body shape shared by Node and Python. */
export type ErrorBody = {
  error: { code: ErrorCode; message: string; details?: ErrorDetails; requestId: string };
};

/** The same shape as a schema, for the OpenAPI document and contract tests. */
export const errorBodySchema = z
  .strictObject({
    error: z.strictObject({
      code: z
        .enum(Object.keys(ERROR_STATUS) as [ErrorCode, ...ErrorCode[]])
        .meta({ id: 'ErrorCode' }),
      message: z.string().meta({ description: 'Safe to show to the user.' }),
      details: z
        .union([
          z.array(z.strictObject({ path: z.string(), message: z.string() })),
          z.record(z.string(), z.unknown()),
        ])
        .optional()
        .meta({
          description:
            'VALIDATION_FAILED: one entry per invalid field. BUSINESS_RULE: { rule, ... }.',
        }),
      requestId: z.string(),
    }),
  })
  .meta({ id: 'ErrorBody' });
