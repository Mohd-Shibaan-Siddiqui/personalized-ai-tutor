// Puts API errors where the user will see them: errors that name fields (VALIDATION_FAILED,
// and e.g. CONFLICT for a duplicate subject name) go next to the matching field;
// everything else becomes a form-level message (errors.root.server).
import type { FieldPath, FieldValues, UseFormSetError } from 'react-hook-form';
import { ApiError, errorMessage } from './errors';

export function showServerErrors<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  fields: readonly FieldPath<T>[],
): void {
  if (error instanceof ApiError && error.fieldIssues.length > 0) {
    const unmatched: string[] = [];
    for (const issue of error.fieldIssues) {
      const field = fields.find((name) => name === issue.path);
      if (field) setError(field, { type: 'server', message: issue.message });
      else unmatched.push(issue.message);
    }
    if (unmatched.length === 0) return;
    setError('root.server', { type: 'server', message: unmatched.join(' ') });
    return;
  }
  setError('root.server', { type: 'server', message: errorMessage(error) });
}
