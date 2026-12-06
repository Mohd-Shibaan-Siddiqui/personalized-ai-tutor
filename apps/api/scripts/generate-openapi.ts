// Writes packages/contracts/api.openapi.yaml from the Zod schemas.
// Run via the repo root: npm run contracts:generate
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';
import { buildOpenApiDocument } from '../src/openapi/document.js';

const target = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../packages/contracts/api.openapi.yaml',
);

const header =
  '# GENERATED FILE: do not edit. Source: apps/api/src/openapi/document.ts\n' +
  '# Regenerate with: npm run contracts:generate\n';

writeFileSync(target, header + stringify(buildOpenApiDocument(), { lineWidth: 0 }));
console.log(`wrote ${target}`);
