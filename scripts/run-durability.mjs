// SPDX-License-Identifier: Apache-2.0
// Durability subset without the test-only FAST_IO shortcut. helpers.mjs
// defaults SCOPEGRAIN_TEST_FAST_IO=1 for fixture speed; this runner pins
// it to '0' (present, not '1') so helpers cannot overwrite it and
// src/core/fsx.mjs takes the real fsync branch.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DURABILITY_FILES = Object.freeze([
  'tests/fsx-write-exclusive.test.mjs',
  'tests/fsx-rename-retry.test.mjs',
  'tests/journal-recovery.test.mjs',
]);

export function durabilityEnv(base = process.env) {
  return { ...base, SCOPEGRAIN_TEST_FAST_IO: '0' };
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const result = spawnSync(process.execPath, [
    '--test', '--test-concurrency=1', ...DURABILITY_FILES,
  ], {
    cwd: root,
    env: durabilityEnv(),
    stdio: 'inherit',
  });
  if (result.error) {
    console.error(`durability runner failed to start: ${result.error.message}`);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
