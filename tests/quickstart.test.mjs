// SPDX-License-Identifier: Apache-2.0
// Quickstart contract: init --install-hooks is explicit consent, previews
// without --apply, and installs gate-only artifacts with --apply.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import {
  DEFAULT_ANSWERS, cleanup, exists, fakeIO, makeTempDir, writeJson,
} from './helpers.mjs';

function fixture(hosts = ['devin']) {
  const dir = makeTempDir('quickstart');
  writeJson(dir, 'answers.json', { ...DEFAULT_ANSWERS, hosts });
  return dir;
}

test('init --install-hooks previews gate artifacts without --apply', async () => {
  const dir = fixture();
  try {
    const io = fakeIO();
    const code = await run(['init', '--project', dir, '--answers',
      path.join(dir, 'answers.json'), '--install-hooks'], io);
    assert.equal(code, 0, JSON.stringify(io.out.stderr));
    const out = JSON.parse(io.out.stdout.at(-1));
    assert.equal(out.mode, 'dry-run');
    assert.equal(out.nativeGateInstall.mode, 'dry-run');
    assert.ok(out.nativeGateInstall.hosts.length > 0);
    assert.ok(out.nativeGateInstall.hosts.every((h) => !h.error),
      JSON.stringify(out.nativeGateInstall.hosts));
    assert.ok(out.nativeGateInstall.hosts.every((h) => h.files.length > 0));
    assert.ok(out.nativeGateInstall.hosts.every((h) =>
      h.files.every((f) => f.action === 'create' || f.action === 'noop')));
    assert.equal(exists(dir, '.devin/hooks.v1.json'), false);
  } finally { cleanup(dir); }
});

test('init --install-hooks reports hosts without installable gate artifacts', async () => {
  const dir = fixture(['devin', 'claude']);
  try {
    const io = fakeIO();
    const code = await run(['init', '--project', dir, '--answers',
      path.join(dir, 'answers.json'), '--install-hooks'], io);
    assert.equal(code, 0, JSON.stringify(io.out.stderr));
    const out = JSON.parse(io.out.stdout.at(-1));
    const devin = out.nativeGateInstall.hosts.find((h) => h.host === 'devin');
    const claude = out.nativeGateInstall.hosts.find((h) => h.host === 'claude');
    assert.ok(devin.files.length > 0);
    assert.equal(claude.status, 'unsupported');
    assert.equal(claude.reason, 'host has no installable hook-gate artifacts');
    assert.equal(claude.files.length, 0);
    assert.equal(claude.skipped.length, 0);
  } finally { cleanup(dir); }
});

test('init --install-hooks applies gate-only artifacts with consent', async () => {
  const dir = fixture(['devin']);
  try {
    const io = fakeIO();
    const code = await run(['init', '--project', dir, '--answers',
      path.join(dir, 'answers.json'), '--install-hooks', '--apply'], io);
    assert.equal(code, 0, JSON.stringify(io.out.stderr));
    const out = JSON.parse(io.out.stdout.at(-1));
    assert.equal(out.mode, 'applied');
    const devin = out.nativeGateInstall.hosts.find((h) => h.host === 'devin');
    assert.ok(devin, 'devin gate result');
    assert.equal(devin.files.length, 2);
    assert.ok(fs.existsSync(path.join(dir, '.devin/hooks.v1.json')));
    assert.ok(fs.existsSync(path.join(dir, '.devin/scopegrain-gate-bridge.mjs')));
    // Gate-only consent must not install the full host surface.
    assert.equal(exists(dir, '.devin/skills'), false);
  } finally { cleanup(dir); }
});
