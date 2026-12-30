// SPDX-License-Identifier: Apache-2.0
// Verification timing baseline + regression comparator.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  evaluateTiming, formatTiming, loadBaseline, readVerifyRunArtifacts,
  summarizeVerifyRuns, thresholdMs,
} from '../scripts/verify-timing.mjs';
import { cleanup, makeTempDir } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts', 'verify-timing.mjs');

const BASELINE = {
  schemaVersion: 1,
  threshold: { multiplier: 1.5, minSlackMs: 750 },
  commands: {
    'npm test': { durationMs: 565900 },
    'lint:core': { durationMs: 3170 },
    small: { durationMs: 100 },
  },
};

test('threshold is the larger of multiplier and absolute slack', () => {
  assert.equal(thresholdMs(1000, { multiplier: 1.5, minSlackMs: 750 }), 1750);
  assert.equal(thresholdMs(100, { multiplier: 1.5, minSlackMs: 750 }), 850);
});

test('evaluateTiming classifies ok, regression and unknown commands', () => {
  const ok = evaluateTiming({
    command: 'lint:core', currentMs: 3000, baseline: BASELINE,
  });
  assert.equal(ok.status, 'ok');
  assert.equal(ok.regressed, false);
  const slow = evaluateTiming({
    command: 'lint:core', currentMs: 5000, baseline: BASELINE,
  });
  assert.equal(slow.status, 'regression');
  assert.equal(slow.regressed, true);
  assert.equal(slow.thresholdMs, Math.round(3170 * 1.5));
  const unknown = evaluateTiming({
    command: 'unknown', currentMs: 1, baseline: BASELINE,
  });
  assert.equal(unknown.known, false);
  assert.equal(unknown.regressed, false);
  assert.match(formatTiming(slow), /REGRESSION/);
  assert.match(formatTiming(ok), /-> ok/);
});

test('summarizeVerifyRuns uses the latest artifact per command', () => {
  const rows = summarizeVerifyRuns([
    { command: 'lint:core', durationMs: 1000, finishedAt: '2026-12-30T01:00:00Z' },
    { command: 'lint:core', durationMs: 9000, finishedAt: '2026-12-30T02:00:00Z' },
    { command: 'npm test', durationMs: 500000, finishedAt: '2026-12-30T03:00:00Z' },
    { command: 'other', durationMs: 500000 },
    { command: '', durationMs: 1 },
  ], BASELINE);
  assert.deepEqual(rows.map((r) => r.command), ['lint:core', 'npm test']);
  const lint = rows.find((r) => r.command === 'lint:core');
  assert.equal(lint.currentMs, 9000);
  assert.equal(lint.regressed, true);
  const npm = rows.find((r) => r.command === 'npm test');
  assert.equal(npm.regressed, false);
});

test('versioned baseline covers the required verification commands', () => {
  const baseline = loadBaseline();
  for (const command of ['npm test', 'lint:core', 'typecheck:core',
    'docs:generate --check', 'viewer test']) {
    assert.ok(baseline.commands[command], `missing baseline: ${command}`);
    assert.ok(baseline.commands[command].durationMs > 0);
  }
  assert.ok(baseline.threshold.multiplier > 1);
  assert.ok(baseline.threshold.minSlackMs > 0);
  assert.match(baseline.methodology, /advisory/i);
});

test('verify-run artifacts are read from a file or directory', () => {
  const dir = makeTempDir('verify-timing-artifacts');
  try {
    fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify(
      { command: 'lint:core', durationMs: 9000, finishedAt: '2026-12-30T01:00:00Z' }));
    fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify(
      [{ command: 'npm test', durationMs: 100, finishedAt: '2026-12-30T01:00:00Z' }]));
    fs.writeFileSync(path.join(dir, 'broken.json'), '{not json');
    const artifacts = readVerifyRunArtifacts(dir);
    assert.equal(artifacts.length, 2);
    const rows = summarizeVerifyRuns(artifacts, BASELINE);
    assert.equal(rows.length, 2);
    assert.equal(rows.find((r) => r.command === 'lint:core').regressed, true);
  } finally { cleanup(dir); }
});

test('CLI compare is advisory by default and strict on request', () => {
  const advisory = spawnSync(process.execPath, [
    SCRIPT, 'compare', '--name', 'lint:core', '--ms', '999999',
  ], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(advisory.status, 0, advisory.stderr);
  assert.match(advisory.stdout, /REGRESSION/);
  const strict = spawnSync(process.execPath, [
    SCRIPT, 'compare', '--name', 'lint:core', '--ms', '999999', '--strict',
  ], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(strict.status, 1);
  const ok = spawnSync(process.execPath, [
    SCRIPT, 'compare', '--name', 'lint:core', '--ms', '100', '--strict',
  ], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
});

test('CLI run measures a command and propagates its exit status', () => {
  const ok = spawnSync(process.execPath, [
    SCRIPT, 'run', '--name', 'lint:core', '--',
    process.execPath, '-e', '0',
  ], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /timing: lint:core:/);
  const failed = spawnSync(process.execPath, [
    SCRIPT, 'run', '--name', 'lint:core', '--',
    process.execPath, '-e', 'process.exit(7)',
  ], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(failed.status, 7);
});
