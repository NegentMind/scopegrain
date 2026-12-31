// SPDX-License-Identifier: Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('public documentation version and quickstart claims stay in sync', () => {
  const r = spawnSync(process.execPath,
    [path.join(ROOT, 'scripts', 'check-doc-claims.mjs')],
    { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /docs claims ok/);
});
