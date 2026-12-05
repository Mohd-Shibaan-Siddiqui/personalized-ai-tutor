import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Tests read apps/api/.env for the TEST_* database URLs (CI sets them directly).
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    globalSetup: ['tests/globalSetup.ts'],
    // Integration tests share one test database, so test files run one after another.
    fileParallelism: false,
    env: { NODE_ENV: 'test' },
  },
});
