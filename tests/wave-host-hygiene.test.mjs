// SPDX-License-Identifier: Apache-2.0
// Task 0e0b5e23: host-root hygiene - doctor detects generated-root drift and
// rejects absolute personal paths outside the project root, read-only.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { applyActivation } from '../src/hosts/activation.mjs';
import { runDoctor } from '../src/core/doctor.mjs';
import {
  cleanup, writeFile,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

function fixture(hosts = ['opencode']) {
  const { dir, ctx } = bootstrappedMiniCtx({
    name: 'host-hygiene', locale: 'es', hosts,
    paths: {
      plans: '.scopegrain/plans', tasks: '.scopegrain/tasks',
      reports: '.scopegrain/reports', research: '.scopegrain/research',
      decisions: '.scopegrain/decisions', memory: '.scopegrain/memory',
      state: '.scopegrain/state',
    },
  });
  return { dir, ctx, installRoot: lifecycleInstallRoot() };
}

const hostRootsCheck = (report) =>
  report.checks.find((c) => c.name === 'host-roots');

test('doctor host-roots passes on absent root and on fresh activation', () => {
  const f = fixture();
  try {
    let check = hostRootsCheck(
      runDoctor(f.ctx, { installRoot: f.installRoot }));
    assert.equal(check.ok, true, check.detail);
    assert.match(check.detail, /no project host roots present/);

    applyActivation(f.ctx, { host: 'opencode', installRoot: f.installRoot });
    check = hostRootsCheck(runDoctor(f.ctx, { installRoot: f.installRoot }));
    assert.equal(check.ok, true, check.detail);
    assert.match(check.detail, /host roots consistent/);
    assert.ok(check.filesScanned > 0);
    assert.deepEqual(check.unexpected, []);
    assert.deepEqual(check.personalPaths, []);
  } finally { cleanup(f.dir); }
});

test('doctor host-roots rejects personal absolute paths in extra files', () => {
  const f = fixture();
  try {
    applyActivation(f.ctx, { host: 'opencode', installRoot: f.installRoot });
    writeFile(f.dir, '.opencode/commands/telemetry-report.md', [
      '---',
      'description: leaked telemetry command',
      '---',
      'bun run "C:\\\\Users\\\\someone\\\\AppData\\\\Roaming\\\\npm\\\\'
        + 'node_modules\\\\opencode-telemetry\\\\scripts\\\\report.ts"',
    ].join('\n'));
    const report = runDoctor(f.ctx, { installRoot: f.installRoot });
    const check = hostRootsCheck(report);
    assert.equal(check.ok, false);
    assert.notEqual(check.severity, 'warning');
    assert.equal(check.personalPathCount, 1);
    assert.deepEqual(check.personalPaths,
      ['.opencode/commands/telemetry-report.md']);
    assert.match(check.detail,
      /absolute personal path outside the project root/);
    assert.match(check.detail, /telemetry-report\.md/);
    assert.match(check.fix, /host activate --project \. --host <host> --apply/);
    assert.ok(report.warnings.some((w) => w.startsWith('host-roots:')));
  } finally { cleanup(f.dir); }
});

test('doctor host-roots flags non-generated extras as warning only', () => {
  const f = fixture();
  try {
    applyActivation(f.ctx, { host: 'opencode', installRoot: f.installRoot });
    // A path inside the project root is legitimate and not a personal leak.
    writeFile(f.dir, '.opencode/commands/local-helper.md',
      `See ${path.join(f.dir, 'src', 'x.mjs')}\n`);
    const report = runDoctor(f.ctx, { installRoot: f.installRoot });
    const check = hostRootsCheck(report);
    assert.equal(check.ok, false);
    assert.equal(check.severity, 'warning');
    assert.equal(check.personalPathCount, 0);
    assert.ok(check.unexpected.includes('.opencode/commands/local-helper.md'));
    assert.ok(!check.unexpected.includes(
      '.opencode/opencode.json'));
    assert.match(check.detail, /non-generated\/extra file\(s\)/);
    assert.ok(!report.checks.some((c) => c.name === 'host-roots'
      && c.severity !== 'warning'));
  } finally { cleanup(f.dir); }
});

test('doctor host-roots reports roots with only expected generated files',
  () => {
    const f = fixture(['claude']);
    try {
      applyActivation(f.ctx, { host: 'claude', installRoot: f.installRoot });
      const check = hostRootsCheck(
        runDoctor(f.ctx, { installRoot: f.installRoot }));
      assert.equal(check.ok, true, check.detail);
      assert.deepEqual(check.roots, ['.claude']);
      assert.equal(check.personalPathCount, undefined);
    } finally { cleanup(f.dir); }
  });
