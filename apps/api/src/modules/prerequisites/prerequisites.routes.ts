// /api/v1 prerequisite routes (behind authenticate()).
import { Router } from 'express';
import { currentUserId } from '../../middleware/authenticate.js';
import { pathId, validateBody } from '../../middleware/validate.js';
import {
  addPrerequisiteBody,
  updatePrerequisiteBody,
  type AddPrerequisiteBody,
  type UpdatePrerequisiteBody,
} from './prerequisites.schemas.js';
import { toPrerequisiteDto, type PrerequisiteService } from './prerequisites.service.js';

export function prerequisiteRouter({
  prerequisites,
}: {
  prerequisites: PrerequisiteService;
}): Router {
  const router = Router();

  router.get('/subjects/:id/prerequisite-graph', async (req, res) => {
    res.json(await prerequisites.graph(currentUserId(req), pathId(req)));
  });

  router.post('/topics/:id/prerequisites', validateBody(addPrerequisiteBody), async (req, res) => {
    const edge = await prerequisites.add(
      currentUserId(req),
      pathId(req),
      req.body as AddPrerequisiteBody,
    );
    res.status(201).json(toPrerequisiteDto(edge));
  });

  router.patch(
    '/topics/:id/prerequisites/:prerequisiteTopicId',
    validateBody(updatePrerequisiteBody),
    async (req, res) => {
      const edge = await prerequisites.update(
        currentUserId(req),
        pathId(req),
        pathId(req, 'prerequisiteTopicId'),
        req.body as UpdatePrerequisiteBody,
      );
      res.json(toPrerequisiteDto(edge));
    },
  );

  router.delete('/topics/:id/prerequisites/:prerequisiteTopicId', async (req, res) => {
    await prerequisites.remove(currentUserId(req), pathId(req), pathId(req, 'prerequisiteTopicId'));
    res.status(204).end();
  });

  return router;
}
