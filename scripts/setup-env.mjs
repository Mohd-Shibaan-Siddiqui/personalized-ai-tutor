#!/usr/bin/env node
// Creates the local .env files with generated secrets: `npm run setup:env`.
//
// - Never overwrites an existing file (delete it first if you really want a new one;
//   for the root .env that also means `npm run db:reset`, because the database
//   container keeps the passwords it was first created with).
// - Database passwords are generated once (root .env) and copied into the
//   connection URLs of the apps, so they always match.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const secret = () => randomBytes(24).toString('base64url');

function parseEnv(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match) values[match[1]] = match[2];
  }
  return values;
}

/** Copies an .env.example, replacing values via `replace(key, value)`. */
function createFromExample(relDir, replace) {
  const target = join(root, relDir, '.env');
  if (existsSync(target)) {
    console.log(`skip    ${join(relDir, '.env')} (already exists)`);
    return;
  }
  const example = readFileSync(join(root, relDir, '.env.example'), 'utf8');
  const output = example
    .split(/\r?\n/)
    .map((line) => {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
      return match ? `${match[1]}=${replace(match[1], match[2])}` : line;
    })
    .join('\n');
  writeFileSync(target, output);
  console.log(`created ${join(relDir, '.env')}`);
}

// 1. Root .env: database passwords for Docker Compose.
createFromExample('.', (_key, value) => (value === 'change-me' ? secret() : value));
const rootEnv = parseEnv(readFileSync(join(root, '.env'), 'utf8'));
const port = rootEnv.DB_PORT || '5433';

// 2. apps/api/.env: connection URLs built from those passwords.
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
};
createFromExample('apps/api', (key, value) => apiUrls[key] ?? value);
