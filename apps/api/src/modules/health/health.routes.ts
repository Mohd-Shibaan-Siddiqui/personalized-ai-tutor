// GET /health: is the API up, and can it reach the database?
// 200 when everything is reachable, 503 when a dependency is down (so monitoring and
// the setup check see the difference). The Python AI service is added in Phase 1 step 7.
import { Router } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '../../lib/prisma.js';

const DB_CHECK_TIMEOUT_MS = 2000;

const dependencyStatus = z.enum(['ok', 'unavailable']);
type DependencyStatus = z.infer<typeof dependencyStatus>;

export const healthResponse = z
  .strictObject({
    status: z.enum(['ok', 'degraded']),
    db: dependencyStatus,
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

export function healthRouter(deps: { prisma: PrismaClient }): Router {
  const router = Router();
  router.get('/health', async (_req, res) => {
    const db = await checkDatabase(deps.prisma);
    const healthy = db === 'ok';
    const body: z.infer<typeof healthResponse> = {
      status: healthy ? 'ok' : 'degraded',
      db,
      uptimeSeconds: Math.round(process.uptime()),
    };
    res.status(healthy ? 200 : 503).json(body);
  });
  return router;
}
