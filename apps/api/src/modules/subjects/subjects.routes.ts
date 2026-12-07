// /api/v1/courses/:courseId/subjects and /api/v1/subjects/:id (behind authenticate()).
import { Router } from 'express';
import { currentUserId } from '../../middleware/authenticate.js';
import { pathId, validateBody } from '../../middleware/validate.js';
import { toSubjectDto } from './subjects.dto.js';
import {
  createSubjectBody,
  updateSubjectBody,
  type CreateSubjectBody,
  type UpdateSubjectBody,
} from './subjects.schemas.js';
import type { SubjectService } from './subjects.service.js';

export function subjectRouter({ subjects }: { subjects: SubjectService }): Router {
  const router = Router();

  router.get('/courses/:courseId/subjects', async (req, res) => {
    const items = await subjects.list(currentUserId(req), pathId(req, 'courseId'));
    res.json({ items: items.map(toSubjectDto) });
  });

  router.post('/courses/:courseId/subjects', validateBody(createSubjectBody), async (req, res) => {
    const subject = await subjects.create(
      currentUserId(req),
      pathId(req, 'courseId'),
      req.body as CreateSubjectBody,
    );
    res.status(201).json(toSubjectDto(subject));
  });

  router.get('/subjects/:id', async (req, res) => {
    res.json(toSubjectDto(await subjects.get(currentUserId(req), pathId(req))));
  });

  router.patch('/subjects/:id', validateBody(updateSubjectBody), async (req, res) => {
    const subject = await subjects.update(
      currentUserId(req),
      pathId(req),
      req.body as UpdateSubjectBody,
    );
    res.json(toSubjectDto(subject));
  });

  router.delete('/subjects/:id', async (req, res) => {
    await subjects.remove(currentUserId(req), pathId(req));
    res.status(204).end();
  });

  return router;
}
