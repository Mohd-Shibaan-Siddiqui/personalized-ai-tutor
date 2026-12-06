// /api/v1 syllabus routes: the tree, units and topics (behind authenticate()).
import { Router } from 'express';
import { currentUserId } from '../../middleware/authenticate.js';
import { pathId, validateBody } from '../../middleware/validate.js';
import {
  createTopicBody,
  createUnitBody,
  reorderTopicsBody,
  updateTopicBody,
  updateUnitBody,
  type CreateTopicBody,
  type CreateUnitBody,
  type ReorderTopicsBody,
  type UpdateTopicBody,
  type UpdateUnitBody,
} from './syllabus.schemas.js';
import type { SyllabusService } from './syllabus.service.js';
import { toTopicDto, toUnitDto } from './tree.js';

export function syllabusRouter({ syllabus }: { syllabus: SyllabusService }): Router {
  const router = Router();

  router.get('/subjects/:id/syllabus', async (req, res) => {
    res.json(await syllabus.getTree(currentUserId(req), pathId(req)));
  });

  router.post('/subjects/:id/units', validateBody(createUnitBody), async (req, res) => {
    const unit = await syllabus.createUnit(
      currentUserId(req),
      pathId(req),
      req.body as CreateUnitBody,
    );
    res.status(201).json(toUnitDto(unit));
  });

  router.patch('/units/:id', validateBody(updateUnitBody), async (req, res) => {
    const unit = await syllabus.updateUnit(
      currentUserId(req),
      pathId(req),
      req.body as UpdateUnitBody,
    );
    res.json(toUnitDto(unit));
  });

  router.delete('/units/:id', async (req, res) => {
    await syllabus.deleteUnit(currentUserId(req), pathId(req));
    res.status(204).end();
  });

  router.post('/subjects/:id/topics', validateBody(createTopicBody), async (req, res) => {
    const topic = await syllabus.createTopic(
      currentUserId(req),
      pathId(req),
      req.body as CreateTopicBody,
    );
    res.status(201).json(toTopicDto(topic));
  });

  // Registered before '/topics/:id' routes; different method anyway, but clearer.
  router.post('/topics/reorder', validateBody(reorderTopicsBody), async (req, res) => {
    const topics = await syllabus.reorderTopics(currentUserId(req), req.body as ReorderTopicsBody);
    res.json({ items: topics.map(toTopicDto) });
  });

  router.patch('/topics/:id', validateBody(updateTopicBody), async (req, res) => {
    const topic = await syllabus.updateTopic(
      currentUserId(req),
      pathId(req),
      req.body as UpdateTopicBody,
    );
    res.json(toTopicDto(topic));
  });

  router.delete('/topics/:id', async (req, res) => {
    await syllabus.deleteTopic(currentUserId(req), pathId(req));
    res.status(204).end();
  });

  return router;
}
