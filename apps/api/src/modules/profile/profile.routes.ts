// /api/v1/profile (mounted behind authenticate()).
import { Router } from 'express';
import { currentUserId } from '../../middleware/authenticate.js';
import { validateBody } from '../../middleware/validate.js';
import { toProfileDto } from '../auth/auth.dto.js';
import { updateProfileBody, type UpdateProfileBody } from './profile.schemas.js';
import type { ProfileService } from './profile.service.js';

export function profileRouter({ profiles }: { profiles: ProfileService }): Router {
  const router = Router();

  router.get('/profile', async (req, res) => {
    res.json(toProfileDto(await profiles.get(currentUserId(req))));
  });

  router.put('/profile', validateBody(updateProfileBody), async (req, res) => {
    const profile = await profiles.update(currentUserId(req), req.body as UpdateProfileBody);
    res.json(toProfileDto(profile));
  });

  router.post('/profile/onboarding/complete', async (req, res) => {
    res.json(toProfileDto(await profiles.completeOnboarding(currentUserId(req))));
  });

  return router;
}
