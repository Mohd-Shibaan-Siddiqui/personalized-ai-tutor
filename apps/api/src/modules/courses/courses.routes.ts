// /api/v1/courses (mounted behind authenticate()).
import { Router } from 'express';
import { currentUserId } from '../../middleware/authenticate.js';
import { pathId, validateBody } from '../../middleware/validate.js';
import { toCourseDto } from './courses.dto.js';
import {
  createCourseBody,
  updateCourseBody,
  type CreateCourseBody,
  type UpdateCourseBody,
} from './courses.schemas.js';
import type { CourseService } from './courses.service.js';

export function courseRouter({ courses }: { courses: CourseService }): Router {
  const router = Router();

  router.get('/courses', async (req, res) => {
    const items = await courses.list(currentUserId(req));
    res.json({ items: items.map(toCourseDto) });
  });

  router.post('/courses', validateBody(createCourseBody), async (req, res) => {
    const course = await courses.create(currentUserId(req), req.body as CreateCourseBody);
    res.status(201).json(toCourseDto(course));
  });

  router.patch('/courses/:id', validateBody(updateCourseBody), async (req, res) => {
    const course = await courses.update(
      currentUserId(req),
      pathId(req),
      req.body as UpdateCourseBody,
    );
    res.json(toCourseDto(course));
  });

  router.delete('/courses/:id', async (req, res) => {
    await courses.remove(currentUserId(req), pathId(req));
    res.status(204).end();
  });

  return router;
}
