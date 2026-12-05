// HTTP layer for /api/v1/auth: reads input, calls the service, sets cookies, shapes
// responses. All logic lives in auth.service.ts.
import { Router, type Response } from 'express';
import type { z } from 'zod';
import {
  clearRefreshCookie,
  readCookie,
  REFRESH_COOKIE,
  setRefreshCookie,
} from '../../lib/cookies.js';
import { currentUserId } from '../../middleware/authenticate.js';
import { requireOrigin } from '../../middleware/originCheck.js';
import type { createRateLimiters } from '../../middleware/rateLimits.js';
import { validateBody } from '../../middleware/validate.js';
import { toProfileDto, toUserDto } from './auth.dto.js';
import {
  loginBody,
  registerBody,
  type accessTokenResponse,
  type authSessionResponse,
  type currentUserResponse,
  type LoginBody,
  type RegisterBody,
} from './auth.schemas.js';
import type { AuthService, Session } from './auth.service.js';

type Deps = {
  auth: AuthService;
  webOrigin: string;
  limiters: ReturnType<typeof createRateLimiters>;
};

function sendSession(res: Response, status: number, session: Session): void {
  setRefreshCookie(res, session.refreshToken, session.refreshExpiresAt);
  const body: z.infer<typeof authSessionResponse> = {
    user: toUserDto(session.user),
    accessToken: session.accessToken,
    onboardingCompleted: Boolean(session.profile?.onboardingCompletedAt),
  };
  res.status(status).json(body);
}

/** Endpoints that work without an access token. */
export function publicAuthRouter({ auth, webOrigin, limiters }: Deps): Router {
  const router = Router();

  router.post(
    '/auth/register',
    limiters.credentials,
    validateBody(registerBody),
    async (req, res) => {
      sendSession(res, 201, await auth.register(req.body as RegisterBody));
    },
  );

  router.post('/auth/login', limiters.credentials, validateBody(loginBody), async (req, res) => {
    sendSession(res, 200, await auth.login(req.body as LoginBody));
  });

  router.post('/auth/refresh', requireOrigin(webOrigin), limiters.refresh, async (req, res) => {
    try {
      const session = await auth.refresh(readCookie(req, REFRESH_COOKIE));
      setRefreshCookie(res, session.refreshToken, session.refreshExpiresAt);
      const body: z.infer<typeof accessTokenResponse> = { accessToken: session.accessToken };
      res.json(body);
    } catch (error) {
      // A cookie that didn't work is useless: tell the browser to drop it.
      clearRefreshCookie(res);
      throw error;
    }
  });

  router.post('/auth/logout', requireOrigin(webOrigin), async (req, res) => {
    await auth.logout(readCookie(req, REFRESH_COOKIE));
    clearRefreshCookie(res);
    res.status(204).end();
  });

  return router;
}

/** Endpoints mounted behind authenticate(). */
export function protectedAuthRouter({ auth }: Pick<Deps, 'auth'>): Router {
  const router = Router();
  router.get('/auth/me', async (req, res) => {
    const user = await auth.getCurrentUser(currentUserId(req));
    const body: z.infer<typeof currentUserResponse> = {
      user: toUserDto(user),
      profile: user.profile ? toProfileDto(user.profile) : null,
      onboardingCompleted: Boolean(user.profile?.onboardingCompletedAt),
    };
    res.json(body);
  });
  return router;
}
