// Prisma 7 configuration for the CLI (migrate, generate, seed).
// Prisma 7 no longer reads .env files by itself, so we load apps/api/.env here.
// Variables that are already set (for example in CI or by the test setup) win.
import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    // Migrations run as tutor_migrator, the only role allowed to change the schema.
    // The running API uses DATABASE_URL (tutor_app) instead; see src/lib/prisma.ts.
    url: process.env.MIGRATION_DATABASE_URL ?? '',
  },
});
