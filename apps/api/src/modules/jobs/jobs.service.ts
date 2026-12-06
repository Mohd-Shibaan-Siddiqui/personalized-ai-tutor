// Reading and cancelling a student's jobs. Jobs are created by the features that need
// them (syllabus extraction in step 7) and run by the Python worker (step 6).
//
// Cancelling, and how it meets the worker:
//   PENDING  → CANCELLED at once; the worker only claims PENDING jobs, so it never runs.
//   RUNNING  → CANCELLED as well. The worker checks the status between steps and stops;
//              its final update is "WHERE status = 'RUNNING'", so a result that arrives
//              after the cancel is dropped instead of overwriting CANCELLED.
//   CANCELLED → unchanged (cancelling twice is harmless).
//   SUCCEEDED / FAILED → 409 INVALID_STATE: there is nothing left to stop.
import type { PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';

type Deps = { prisma: PrismaClient; now?: () => Date };

const notFound = () => new AppError('NOT_FOUND', 'Job not found.');

export function createJobService({ prisma, now = () => new Date() }: Deps) {
  async function get(userId: string, id: string) {
    const job = await prisma.processingJob.findFirst({ where: { id, userId } });
    if (!job) throw notFound();
    return job;
  }

  async function cancel(userId: string, id: string) {
    const job = await get(userId, id);
    if (job.status === 'CANCELLED') return job;
    // Conditional update: only if it is still unfinished at this moment. If the worker
    // finished it in between, nothing changes and the answer reflects the new state.
    await prisma.processingJob.updateMany({
      where: { id, userId, status: { in: ['PENDING', 'RUNNING'] } },
      data: { status: 'CANCELLED', finishedAt: now() },
    });
    const latest = await get(userId, id);
    if (latest.status !== 'CANCELLED') {
      throw new AppError('INVALID_STATE', 'This job has already finished.', {
        details: { status: latest.status },
      });
    }
    return latest;
  }

  return { get, cancel };
}

export type JobService = ReturnType<typeof createJobService>;
