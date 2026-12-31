// SPDX-License-Identifier: Apache-2.0
// Report unification (owner decision 2026-12-31): outcome create / report V2
// is canonical; `report save` and `artifact add report` stay compatible
// deprecated aliases and declare that in their JSON result.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createConfig } from '../src/core/config.mjs';
import { run } from '../src/cli.mjs';
import {
  VALID_ANSWERS, cleanup, fakeIO, makeTempDir, writeJson,
} from './helpers.mjs';

async function cli(args) {
  const io = fakeIO();
  const code = await run(args, io);
  return { code, body: JSON.parse((code ? io.out.stderr : io.out.stdout).at(-1)) };
}

function fixture() {
  const dir = makeTempDir('product-report');
  writeJson(dir, '.scopegrain/config.json', createConfig(dir, VALID_ANSWERS, {}));
  return dir;
}

test('report save stays compatible and declares its deprecated alias role', async () => {
  const dir = fixture();
  try {
    const preview = await cli(['report', 'save', '--project', dir]);
    assert.equal(preview.code, 0);
    assert.equal(preview.body.deprecation.deprecated, true);
    assert.equal(preview.body.deprecation.canonical, 'outcome create');
    const applied = await cli(['report', 'save', '--project', dir, '--apply']);
    assert.equal(applied.code, 0);
    assert.equal(applied.body.applied, true);
    assert.equal(applied.body.deprecation.alias, 'report save');
    assert.ok(fs.existsSync(path.join(dir, applied.body.rel)));
  } finally { cleanup(dir); }
});

test('artifact add report is a compatible deprecated alias; other kinds are not flagged', async () => {
  const dir = fixture();
  const input = path.join(dir, 'artifact.json');
  fs.writeFileSync(input, JSON.stringify({ title: 'Legacy', body: 'Body' }));
  try {
    const preview = await cli(['artifact', 'add', 'report', '--input', input,
      '--project', dir]);
    assert.equal(preview.code, 0);
    assert.equal(preview.body.artifact.kind, 'report');
    assert.equal(preview.body.deprecation.deprecated, true);
    assert.equal(preview.body.deprecation.alias, 'artifact add report');
    const applied = await cli(['artifact', 'add', 'report', '--input', input,
      '--project', dir, '--apply']);
    assert.equal(applied.code, 0);
    assert.equal(applied.body.deprecation.canonical, 'outcome create');
    const decision = await cli(['artifact', 'add', 'decision', '--input', input,
      '--project', dir]);
    assert.equal(decision.code, 0);
    assert.equal(decision.body.deprecation, undefined);
  } finally { cleanup(dir); }
});
