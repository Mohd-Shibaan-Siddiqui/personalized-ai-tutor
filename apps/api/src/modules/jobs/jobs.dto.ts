// Job → API shape. links.resource is derived from the job type: the client never needs
// the payload to know where the result lives.
import { z } from 'zod';
import type { ProcessingJob } from '../../generated/prisma/client.js';
import type { JobResponse } from './jobs.schemas.js';

const syllabusPayload = z.object({ subjectId: z.uuid() });

export function resourceOf(job: ProcessingJob): string | null {
  if (job.jobType === 'SYLLABUS_EXTRACTION') {
    const payload = syllabusPayload.safeParse(job.payload);
    return payload.success
      ? `/api/v1/subjects/${payload.data.subjectId}/syllabus/draft?jobId=${job.id}`
      : null;
  }
  return job.documentId ? `/api/v1/documents/${job.documentId}` : null;
}

export function toJobDto(job: ProcessingJob): JobResponse {
  return {
    id: job.id,
    type: job.jobType,
    status: job.status,
    progress: job.progress,
    errorMessage: job.errorMessage,
    createdAt: job.createdAt.toISOString(),
    finishedAt: job.finishedAt?.toISOString() ?? null,
    links: { resource: resourceOf(job) },
  };
}
