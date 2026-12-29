// SPDX-License-Identifier: Apache-2.0
// Domain package boundary: legacy .mjs paths are pure re-export shims and
// the public index.mjs surface is export-identical.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runDoctor } from '../src/core/doctor.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

const ROOT = process.cwd();
const PAIRS = [
  ['src/core/plans.mjs', 'src/core/plans/index.mjs', './plans/index.mjs'],
  ['src/core/journal.mjs', 'src/core/journal/index.mjs', './journal/index.mjs'],
  ['src/api/queries.mjs', 'src/api/queries/index.mjs', './queries/index.mjs'],
];

test('legacy domain files are pure re-export shims', () => {
  for (const [shim, , target] of PAIRS) {
    const code = fs.readFileSync(path.join(ROOT, shim), 'utf8')
      .split('\n').map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('//'))
      .join('\n').trim();
    assert.equal(code, `export * from '${target}';`, shim);
  }
});

test('shim and public index expose identical bindings', async () => {
  for (const [shim, index] of PAIRS) {
    const legacy = await import(pathToFileURL(path.join(ROOT, shim)).href);
    const publicApi = await import(pathToFileURL(path.join(ROOT, index)).href);
    assert.deepEqual(Object.keys(legacy).sort(), Object.keys(publicApi).sort(),
      `${shim} != ${index}`);
    for (const key of Object.keys(legacy)) {
      assert.equal(legacy[key], publicApi[key], `${shim}:${key}`);
    }
  }
});

test('doctor reports the domain-package boundary as healthy', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const report = runDoctor(ctx);
    const check = report.checks.find((c) => c.name === 'domain-packages');
    assert.ok(check, 'domain-packages check is missing');
    assert.equal(check.ok, true, check.detail);
  } finally { cleanup(dir); }
});
