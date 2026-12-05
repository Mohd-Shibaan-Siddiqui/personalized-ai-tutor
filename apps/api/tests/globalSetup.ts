// Runs once before all tests: brings the TEST database up to the latest migration,
// so tests always run against the same schema as the code.
import { execSync } from 'node:child_process';

export default function setup(): void {
  const url = process.env.TEST_MIGRATION_DATABASE_URL;
  if (!url) {
    throw new Error(
      'TEST_MIGRATION_DATABASE_URL is not set (run `npm run setup:env` in the repo root).',
    );
  }
  try {
    execSync('npx prisma migrate deploy', {
      env: { ...process.env, MIGRATION_DATABASE_URL: url },
      stdio: 'pipe',
    });
  } catch (error) {
    const output = (error as { stdout?: Buffer; stderr?: Buffer }).stdout?.toString() ?? '';
    const errors = (error as { stderr?: Buffer }).stderr?.toString() ?? '';
    throw new Error(`Migrating the test database failed:\n${output}\n${errors}`, {
      cause: error,
    });
  }
}
