// Shared test setup: configuration pointing at the TEST database and a silent logger.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AiClient } from '../src/integrations/ai/aiClient.js';
import { loadConfig, type Config } from '../src/config/env.js';
import { createLogger } from '../src/lib/logger.js';
import type { PrismaClient } from '../src/lib/prisma.js';

export const TEST_STORAGE_DIR = join(tmpdir(), 'ai-tutor-test-storage');

export function testConfig(overrides: Partial<Config> = {}): Config {
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) {
    throw new Error('TEST_DATABASE_URL is not set (run `npm run setup:env` in the repo root).');
  }
  const config = loadConfig({
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: testUrl,
    // Same algorithm, much faster: keeps the test suite quick.
    BCRYPT_COST: '4',
  });
  // Uploads go to a temporary folder, never into the repository's storage/.
  return { ...config, storageDir: TEST_STORAGE_DIR, ...overrides };
}

export const silentLogger = createLogger({ logLevel: 'silent', nodeEnv: 'test' });

/** A fake AI service for tests that don't test the AI integration itself. */
export function stubAiClient(status: 'ok' | 'unavailable' = 'ok'): AiClient {
  return {
    health: () =>
      Promise.resolve(
        status === 'ok'
          ? {
              status,
              health: {
                status: 'ok',
                mode: 'mock',
                model: { name: 'mock', available: true, loaded: true },
                embeddings: { loaded: true },
                database: 'skipped',
                queue: { interactive: 0, background: 0 },
              },
            }
          : { status, reason: 'stubbed' },
      ),
  };
}

/**
 * Empties the test database between tests. Deleting users is enough: every user-owned
 * table cascades from users (database-schema § 2). Extend this if a table without a
 * user_id is ever added.
 */
export async function resetDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRaw`DELETE FROM users`;
}
