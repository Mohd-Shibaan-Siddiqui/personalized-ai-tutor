// /api/v1/subjects/:id/exams and /api/v1/exams/:id (behind authenticate()).
import { Router } from 'express';
import { currentUserId } from '../../middleware/authenticate.js';
import { pathId, validateBody } from '../../middleware/validate.js';
import { toExamDto } from './exams.dto.js';
import {
  createExamBody,
  updateExamBody,
  type CreateExamBody,
  type UpdateExamBody,
} from './exams.schemas.js';
import type { ExamService } from './exams.service.js';

export function examRouter({ exams }: { exams: ExamService }): Router {
  const router = Router();

  router.get('/subjects/:id/exams', async (req, res) => {
    const items = await exams.list(currentUserId(req), pathId(req));
    res.json({ items: items.map(toExamDto) });
  });

  router.post('/subjects/:id/exams', validateBody(createExamBody), async (req, res) => {
    const exam = await exams.create(currentUserId(req), pathId(req), req.body as CreateExamBody);
    res.status(201).json(toExamDto(exam));
  });

  router.patch('/exams/:id', validateBody(updateExamBody), async (req, res) => {
    const exam = await exams.update(currentUserId(req), pathId(req), req.body as UpdateExamBody);
    res.json(toExamDto(exam));
  });

  router.delete('/exams/:id', async (req, res) => {
    await exams.remove(currentUserId(req), pathId(req));
    res.status(204).end();
  });

  return router;
}
