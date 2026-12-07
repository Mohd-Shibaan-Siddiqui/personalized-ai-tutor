// End-to-end (E2E) tests: a real browser drives the real app (phase-1-plan P1-9).
//
// `npm run test:e2e` starts its OWN production-like stack, on ports that don't clash
// with the dev servers, so it also works while `dev:api` / `dev:web` are running:
//
//   browser ──► web   http://localhost:5174   `vite build` + `vite preview` (the real bundle;
//                │                            /api and /health are proxied, as in dev)
//                ▼
//              API   http://localhost:4100   compiled (`node dist/server.js`), NODE_ENV=production
//                │                            database: ai_tutor_test (never your dev data)
//                ▼
//              AI    http://127.0.0.1:8100   Python service in mock mode (no model needed);
//                                            its job worker uses ai_tutor_test as tutor_ai
//
// Uploads go to storage/e2e/ (both API and AI get it as STORAGE_DIR).
//
// Secrets and database URLs come from apps/api/.env (created by `npm run setup:env`;
// CI runs the same script). Needs the database running: `npm run db:up`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { defineConfig, devices } from '@playwright/test';

const ports = { web: 5174, api: 4100, ai: 8100 };
const webOrigin = `http://localhost:${ports.web}`;
const repo = join(import.meta.dirname, '..', '..');

function readApiEnv(): Record<string, string | undefined> {
  try {
    return parseEnv(readFileSync(join(repo, 'apps', 'api', '.env'), 'utf8'));
  } catch {
    throw new Error('apps/api/.env is missing: run `npm run setup:env` in the repository root.');
  }
}
const apiEnv = readApiEnv();
const required = (name: string): string => {
  const value = apiEnv[name];
  if (!value) throw new Error(`${name} is missing from apps/api/.env (run npm run setup:env).`);
  return value;
};
const aiToken = required('AI_INTERNAL_TOKEN');
// Uploaded files: Node writes them and the AI worker reads them, so both servers must get
// the SAME folder. Set explicitly for both (a STORAGE_DIR in apps/api/.env or
// services/ai/.env would otherwise send them to different places), and kept apart from
// the dev uploads in storage/. Git-ignored like the rest of storage/.
const storageDir = join(repo, 'storage', 'e2e');

export default defineConfig({
  testDir: 'e2e',
  // One worker, in order: the tests share one database and one stack.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI, // a forgotten test.only must not silently skip the rest in CI
  retries: 0, // a smoke test that needs retries is broken; fix it rather than hide it
  timeout: 60_000,
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never' }], ['github']]
    : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: webOrigin,
    // Fixed so the onboarding form's detected time zone is the same on every machine
    // (CI runners use UTC).
    timezoneId: 'Asia/Kolkata',
    locale: 'en-IN',
    trace: 'retain-on-failure', // on failure: a step-by-step replay in playwright-report/
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // Optional: PLAYWRIGHT_CHANNEL=msedge (or chrome) uses that installed browser
        // instead of Playwright's own Chromium download (~200 MB). Handy on slow
        // networks: every Windows 11 machine has Edge. CI uses the bundled Chromium.
        ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}),
      },
    },
  ],

  webServer: [
    {
      name: 'AI (mock)',
      cwd: join(repo, 'services', 'ai'),
      command: `uv run uvicorn app.main:create_app --factory --loop asyncio:SelectorEventLoop --host 127.0.0.1 --port ${ports.ai}`,
      // Every route needs the token, so "ready" here is the 401 for the anonymous probe.
      url: `http://127.0.0.1:${ports.ai}/health`,
      env: {
        AI_MODE: 'mock',
        AI_INTERNAL_TOKEN: aiToken,
        LOG_LEVEL: 'warning',
        // IPv4: psycopg's async connect to "localhost" tries ::1 first and hangs on Windows
        // (the database container listens on 127.0.0.1 only).
        DATABASE_URL: required('TEST_AI_DATABASE_URL').replace('@localhost:', '@127.0.0.1:'),
        STORAGE_DIR: storageDir,
      },
      timeout: 120_000,
      reuseExistingServer: false,
    },
    {
      name: 'API',
      cwd: join(repo, 'apps', 'api'),
      // Bring the test database up to date, compile, run the compiled server.
      command: 'npx prisma migrate deploy && npm run build && node dist/server.js',
      url: `http://localhost:${ports.api}/health`, // 503 (not ready) until the DB answers
      env: {
        NODE_ENV: 'production',
        PORT: String(ports.api),
        LOG_LEVEL: 'warn',
        BCRYPT_COST: '12', // production refuses less
        WEB_ORIGIN: webOrigin,
        DATABASE_URL: required('TEST_DATABASE_URL'),
        MIGRATION_DATABASE_URL: required('TEST_MIGRATION_DATABASE_URL'),
        AI_SERVICE_URL: `http://127.0.0.1:${ports.ai}`,
        AI_INTERNAL_TOKEN: aiToken,
        STORAGE_DIR: storageDir,
      },
      timeout: 120_000,
      reuseExistingServer: false,
    },
    {
      name: 'web',
      cwd: import.meta.dirname,
      command: `npx vite build && npx vite preview --port ${ports.web} --strictPort`,
      url: `${webOrigin}/login`,
      env: { API_PROXY_TARGET: `http://localhost:${ports.api}` },
      timeout: 120_000,
      reuseExistingServer: false,
    },
  ],
});
