// /api/v1/jobs/:id (behind authenticate()).
import { Router } from 'express';
import { currentUserId } from '../../middleware/authenticate.js';
import { pathId } from '../../middleware/validate.js';
import { toJobDto } from './jobs.dto.js';
import type { JobService } from './jobs.service.js';

export function jobRouter({ jobs }: { jobs: JobService }): Router {
  const router = Router();

  router.get('/jobs/:id', async (req, res) => {
    res.json(toJobDto(await jobs.get(currentUserId(req), pathId(req))));
  });

  // 202: a running job stops at the worker's next step boundary, not instantly.
  router.post('/jobs/:id/cancel', async (req, res) => {
    res.status(202).json(toJobDto(await jobs.cancel(currentUserId(req), pathId(req))));
  });

  return router;
}
