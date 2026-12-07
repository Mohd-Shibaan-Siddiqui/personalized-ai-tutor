// Recognizes database errors that are the client's fault rather than a bug.
import { Prisma } from '../generated/prisma/client.js';

/**
 * A unique constraint or unique index refused the row (Prisma code P2002). This includes
 * the hand-written ones (one active course, case-insensitive subject names).
 */
export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
