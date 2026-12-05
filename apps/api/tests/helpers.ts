// Shared test setup: configuration pointing at the TEST database and a silent logger.
import { loadConfig, type Config } from '../src/config/env.js';
import { createLogger } from '../src/lib/logger.js';
import type { PrismaClient } from '../src/lib/prisma.js';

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
  return { ...config, ...overrides };
}

export const silentLogger = createLogger({ logLevel: 'silent', nodeEnv: 'test' });

/**
 * Empties the test database between tests. Deleting users is enough: every user-owned
 * table cascades from users (database-schema § 2). Extend this if a table without a
 * user_id is ever added.
 */
export async function resetDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRaw`DELETE FROM users`;
}
