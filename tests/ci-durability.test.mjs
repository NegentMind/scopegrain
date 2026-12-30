// SPDX-License-Identifier: Apache-2.0
// Durability without FAST_IO: only fsx.mjs may read the test shortcut, and
// the CI subset pins SCOPEGRAIN_TEST_FAST_IO=0 so fsync stays real.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DURABILITY_FILES, durabilityEnv,
} from '../scripts/run-durability.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function srcFiles(dir, rel = 'src') {
  const base = path.join(dir, ...rel.split('/'));
  const out = [];
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    const child = `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...srcFiles(dir, child));
    else if (entry.name.endsWith('.mjs')) out.push(child);
  }
  return out;
}

test('only src/core/fsx.mjs reads SCOPEGRAIN_TEST_FAST_IO', () => {
  const readers = srcFiles(ROOT).filter((rel) =>
    fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8')
      .includes('SCOPEGRAIN_TEST_FAST_IO'));
  assert.deepEqual(readers, ['src/core/fsx.mjs']);
});

test('durability runner pins the env off and targets fsx + journal recovery', () => {
  const env = durabilityEnv({ SCOPEGRAIN_TEST_FAST_IO: '1', KEEP: 'x' });
  assert.equal(env.SCOPEGRAIN_TEST_FAST_IO, '0');
  assert.equal(env.KEEP, 'x');
  assert.ok(DURABILITY_FILES.includes('tests/fsx-write-exclusive.test.mjs'));
  assert.ok(DURABILITY_FILES.includes('tests/journal-recovery.test.mjs'));
  for (const rel of DURABILITY_FILES) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `missing ${rel}`);
  }
});

test('fsx exclusive write test passes with FAST_IO pinned off', () => {
  const result = spawnSync(process.execPath, [
    '--test', '--test-concurrency=1', 'tests/fsx-write-exclusive.test.mjs',
  ], {
    cwd: ROOT, env: durabilityEnv(), encoding: 'utf8', timeout: 60000,
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});
