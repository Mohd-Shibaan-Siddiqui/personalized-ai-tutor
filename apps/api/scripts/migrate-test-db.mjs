// Brings the TEST database (ai_tutor_test) up to the latest migration:
// `npm run db:migrate:test` in the repo root.
//
// The API's own tests do this automatically (tests/globalSetup.ts). The AI service's
// tests (`npm run test:ai`) read and write the same test database but can't run Prisma,
// so run this once after pulling new migrations, before `npm run test:ai`. CI runs it too.
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');
const url = process.env.TEST_MIGRATION_DATABASE_URL;
if (!url) {
  console.error('TEST_MIGRATION_DATABASE_URL is not set (run `npm run setup:env` in the root).');
  process.exit(1);
}
execSync('npx prisma migrate deploy', {
  env: { ...process.env, MIGRATION_DATABASE_URL: url },
  stdio: 'inherit',
});
