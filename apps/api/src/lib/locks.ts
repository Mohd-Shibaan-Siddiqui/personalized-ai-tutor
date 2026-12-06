// Serializes changes to one student's topic structure.
//
// Some rules span many rows and can't be a database constraint: "no prerequisite cycle",
// "no topic under its own subtopic". Code checks them, then writes. If two requests did
// that at the same moment (A needs B, and B needs A), each check would pass and together
// they'd create the cycle. A transaction-scoped advisory lock keyed on the student makes
// such changes run one after another; it's released automatically at COMMIT/ROLLBACK.
// Different students never wait for each other.
import type { Prisma } from '../generated/prisma/client.js';

export async function lockStudentStructure(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  // hashtextextended turns the UUID text into the 64-bit key advisory locks take.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 0))`;
}
