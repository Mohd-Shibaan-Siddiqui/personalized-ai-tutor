#!/usr/bin/env node
// CI check (npm run contracts:check): regenerates the contracts and fails if that
// changes anything, i.e. someone changed a schema but forgot `npm run contracts:generate`.
import { execSync } from 'node:child_process';

const run = (command) => execSync(command, { stdio: 'inherit' });

run('npm run contracts:generate');
const changed = execSync('git status --porcelain -- packages/contracts', { encoding: 'utf8' });
if (changed.trim()) {
  console.error('\nContracts are out of date. Changed files:\n' + changed);
  console.error('Run `npm run contracts:generate` and commit the result.');
  process.exit(1);
}
console.log('\nContracts are up to date.');
