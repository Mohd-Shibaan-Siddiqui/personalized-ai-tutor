// Background jobs as the browser sees them (api-documentation § 6.1). The job's payload
// and raw result are internal: results reach the client only through the resource the
// job produced (links.resource), after Node has validated them.
import { z } from 'zod';
import { JobStatus, JobType } from '../../generated/prisma/enums.js';

export const jobType = z.enum(JobType).meta({ id: 'JobType' });
export const jobStatus = z.enum(JobStatus).meta({ id: 'JobStatus' });

export const jobResponse = z
  .strictObject({
    id: z.uuid(),
    type: jobType,
    status: jobStatus,
    progress: z.number().int().min(0).max(100).nullable(),
    errorMessage: z.string().nullable().meta({ description: 'Safe to show to the student' }),
    createdAt: z.iso.datetime(),
    finishedAt: z.iso.datetime().nullable(),
    links: z.strictObject({
      resource: z.string().nullable().meta({
        description: 'What the job produces, to fetch after SUCCEEDED (e.g. the syllabus draft)',
      }),
    }),
  })
  .meta({ id: 'Job' });
export type JobResponse = z.infer<typeof jobResponse>;
