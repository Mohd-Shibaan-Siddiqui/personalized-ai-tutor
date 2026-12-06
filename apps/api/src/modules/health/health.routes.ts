// GET /health: is the API up, and can it reach the database and the AI service?
// - 503 only when the DATABASE is down: then nothing works.
// - AI service down: status "degraded" but HTTP 200, because login, profile and every
//   non-AI screen still work (the UI shows "Tutor is offline" for AI features).
import { Router } from 'express';
import { z } from 'zod';
import type { AiClient } from '../../integrations/ai/aiClient.js';
import type { PrismaClient } from '../../lib/prisma.js';

const DB_CHECK_TIMEOUT_MS = 2000;

const dependencyStatus = z.enum(['ok', 'unavailable']);
type DependencyStatus = z.infer<typeof dependencyStatus>;

export const healthResponse = z
  .strictObject({
    status: z.enum(['ok', 'degraded']),
    db: dependencyStatus,
    ai: dependencyStatus,
    uptimeSeconds: z.number().int(),
  })
  .meta({ id: 'Health' });

async function checkDatabase(prisma: PrismaClient): Promise<DependencyStatus> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('database check timed out')), DB_CHECK_TIMEOUT_MS);
  });
  try {
    await Promise.race([prisma.$queryRaw`SELECT 1`, timeout]);
    return 'ok';
  } catch {
    return 'unavailable';
  } finally {
    clearTimeout(timer);
  }
}

export function healthRouter(deps: { prisma: PrismaClient; ai: AiClient }): Router {
  const router = Router();
  router.get('/health', async (req, res) => {
    const [db, ai] = await Promise.all([
      checkDatabase(deps.prisma),
      deps.ai.health(req.requestId).then((result) => result.status),
    ]);
    const body: z.infer<typeof healthResponse> = {
      status: db === 'ok' && ai === 'ok' ? 'ok' : 'degraded',
      db,
      ai,
      uptimeSeconds: Math.round(process.uptime()),
    };
    res.status(db === 'ok' ? 200 : 503).json(body);
  });
  return router;
}
