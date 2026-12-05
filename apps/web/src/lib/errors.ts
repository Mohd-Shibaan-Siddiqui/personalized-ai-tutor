// One error type for everything the API can answer with (docs/api-documentation.md § 4),
// plus two client-side codes: the server could not be reached, or it answered with
// something that isn't our error body.
import type { ErrorBody, ErrorCode } from '@ai-tutor/contracts';

export type ClientErrorCode = ErrorCode | 'NETWORK_ERROR' | 'UNEXPECTED';
export type FieldIssue = { path: string; message: string };
type Details = ErrorBody['error']['details'];

export class ApiError extends Error {
  constructor(
    readonly code: ClientErrorCode,
    message: string,
    readonly status: number,
    readonly details?: Details,
    readonly requestId?: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'ApiError';
  }

  /** VALIDATION_FAILED details: one entry per invalid field (path like "email"). */
  get fieldIssues(): FieldIssue[] {
    return Array.isArray(this.details) ? this.details : [];
  }
}

function isErrorBody(value: unknown): value is ErrorBody {
  const error = (value as ErrorBody | null)?.error;
  return typeof error?.code === 'string' && typeof error.message === 'string';
}

/** Turns a non-2xx response body into an ApiError. */
export function toApiError(body: unknown, response: Response): ApiError {
  if (isErrorBody(body)) {
    const { code, message, details, requestId } = body.error;
    return new ApiError(code, message, response.status, details, requestId);
  }
  return new ApiError(
    'UNEXPECTED',
    `The server answered with an unexpected response (HTTP ${response.status}).`,
    response.status,
  );
}

export const networkError = (cause: unknown) =>
  new ApiError(
    'NETWORK_ERROR',
    'Could not reach the server. Check that it is running and try again.',
    0,
    undefined,
    undefined,
    { cause },
  );

/** A message that is safe to show for any thrown value. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return 'Something went wrong. Please try again.';
}
