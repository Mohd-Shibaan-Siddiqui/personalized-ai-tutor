#!/usr/bin/env node
// Creates or completes the local .env files: `npm run setup:env`.
//
// - A missing .env is created from its .env.example.
// - An existing .env is never changed, except that variables added to .env.example
//   since then are APPENDED (so teammates pick up new settings without losing theirs).
// - Values "change-me" are replaced with generated secrets.
// - Database passwords are generated once (root .env) and copied into the connection
//   URLs of the apps, so they always match. If you change a root password after the
//   database container was created, you must also `npm run db:reset`.
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const secret = () => randomBytes(32).toString('base64url');
const LINE = /^([A-Z0-9_]+)=(.*)$/;

function parseEnv(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = LINE.exec(line.trim());
    if (match) values[match[1]] = match[2];
  }
  return values;
}

/** Creates `<relDir>/.env` or appends variables it is missing. `value(key, exampleValue)`. */
function syncFromExample(relDir, value) {
  const target = join(root, relDir, '.env');
  const name = join(relDir, '.env');
  const exampleLines = readFileSync(join(root, relDir, '.env.example'), 'utf8').split(/\r?\n/);

  if (!existsSync(target)) {
    const output = exampleLines.map((line) => {
      const match = LINE.exec(line);
      return match ? `${match[1]}=${value(match[1], match[2])}` : line;
    });
    writeFileSync(target, output.join('\n'));
    console.log(`created ${name}`);
    return;
  }

  const existing = parseEnv(readFileSync(target, 'utf8'));
  const missing = exampleLines
    .map((line) => LINE.exec(line))
    .filter((match) => match && !(match[1] in existing))
    .map((match) => `${match[1]}=${value(match[1], match[2])}`);
  if (missing.length === 0) {
    console.log(`ok      ${name} (complete)`);
    return;
  }
  const current = readFileSync(target, 'utf8');
  const separator = current.endsWith('\n') ? '' : '\n';
  appendFileSync(target, `${separator}\n# Added by setup:env\n${missing.join('\n')}\n`);
  console.log(`updated ${name}: added ${missing.map((l) => l.split('=')[0]).join(', ')}`);
}

const generateSecrets = (_key, example) => (example === 'change-me' ? secret() : example);

// 1. Root .env: database passwords for Docker Compose.
syncFromExample('.', generateSecrets);
const rootEnv = parseEnv(readFileSync(join(root, '.env'), 'utf8'));
const port = rootEnv.DB_PORT || '5433';

// 2. apps/api/.env: connection URLs built from those passwords, other secrets generated.
const url = (role, password, db) =>
  `postgresql://${role}:${encodeURIComponent(password)}@localhost:${port}/${db}`;
const apiUrls = {
  DATABASE_URL: url('tutor_app', rootEnv.TUTOR_APP_PASSWORD, 'ai_tutor'),
  MIGRATION_DATABASE_URL: url('tutor_migrator', rootEnv.TUTOR_MIGRATOR_PASSWORD, 'ai_tutor'),
  TEST_DATABASE_URL: url('tutor_app', rootEnv.TUTOR_APP_PASSWORD, 'ai_tutor_test'),
  TEST_MIGRATION_DATABASE_URL: url(
    'tutor_migrator',
    rootEnv.TUTOR_MIGRATOR_PASSWORD,
    'ai_tutor_test',
  ),
  TEST_AI_DATABASE_URL: url('tutor_ai', rootEnv.TUTOR_AI_PASSWORD, 'ai_tutor_test'),
};
syncFromExample('apps/api', (key, example) => apiUrls[key] ?? generateSecrets(key, example));

// 3. services/ai/.env: the internal token must be the SAME as the API's, or every
//    Node -> Python call fails with 401.
//    Python connects as tutor_ai (its job worker); its tests also get a tutor_app URL to
//    create the users, documents and jobs that tutor_ai is not allowed to insert.
const apiEnv = parseEnv(readFileSync(join(root, 'apps/api/.env'), 'utf8'));
//    127.0.0.1, not localhost: the container listens on IPv4 only, and psycopg's async
//    connect tries IPv6 (::1) first for "localhost", which hangs on Windows.
const ipv4 = (connectionUrl) => connectionUrl.replace('@localhost:', '@127.0.0.1:');
const aiValues = {
  AI_INTERNAL_TOKEN: apiEnv.AI_INTERNAL_TOKEN,
  DATABASE_URL: ipv4(url('tutor_ai', rootEnv.TUTOR_AI_PASSWORD, 'ai_tutor')),
  TEST_DATABASE_URL: ipv4(url('tutor_ai', rootEnv.TUTOR_AI_PASSWORD, 'ai_tutor_test')),
  TEST_SETUP_DATABASE_URL: ipv4(url('tutor_app', rootEnv.TUTOR_APP_PASSWORD, 'ai_tutor_test')),
};
syncFromExample('services/ai', (key, example) => aiValues[key] ?? generateSecrets(key, example));
