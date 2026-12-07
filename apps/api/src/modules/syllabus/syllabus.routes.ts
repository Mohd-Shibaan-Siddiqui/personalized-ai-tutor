// /api/v1 syllabus routes: the tree, units and topics (behind authenticate()).
import { Router } from 'express';
import { currentUserId } from '../../middleware/authenticate.js';
import { parseInput, pathId, validateBody } from '../../middleware/validate.js';
import { toJobDto } from '../jobs/jobs.dto.js';
import {
  confirmSyllabusBody,
  draftQuery,
  extractSyllabusBody,
  type ConfirmSyllabusBody,
  type ExtractSyllabusBody,
} from './import.schemas.js';
import type { SyllabusImportService } from './import.service.js';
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

export function syllabusRouter({
  syllabus,
  syllabusImport,
}: {
  syllabus: SyllabusService;
  syllabusImport: SyllabusImportService;
}): Router {
  const router = Router();

  router.get('/subjects/:id/syllabus', async (req, res) => {
    res.json(await syllabus.getTree(currentUserId(req), pathId(req)));
  });

  // ── Import: extract → draft → confirm ──
  router.post(
    '/subjects/:id/syllabus/extract',
    validateBody(extractSyllabusBody),
    async (req, res) => {
      const job = await syllabusImport.extract(
        currentUserId(req),
        pathId(req),
        req.body as ExtractSyllabusBody,
      );
      res.status(202).location(`/api/v1/jobs/${job.id}`).json(toJobDto(job));
    },
  );

  router.get('/subjects/:id/syllabus/draft', async (req, res) => {
    const { jobId } = parseInput(draftQuery, req.query, 'Query is invalid.');
    res.json(await syllabusImport.draft(currentUserId(req), pathId(req), jobId));
  });

  router.post(
    '/subjects/:id/syllabus/confirm',
    validateBody(confirmSyllabusBody),
    async (req, res) => {
      res.json(
        await syllabusImport.confirm(
          currentUserId(req),
          pathId(req),
          req.body as ConfirmSyllabusBody,
        ),
      );
    },
  );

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
