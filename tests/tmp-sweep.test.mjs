// SPDX-License-Identifier: Apache-2.0
// tests/.tmp accumulation control: mkdtemp-shape ownership test, 24h age
// gate, parallel-safety invariants and the throttled auto-sweep.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_MAX_AGE_MS, DISABLE_ENV, SWEEP_STAMP_NAME, autoSweepTmpRoot,
  isTmpFixtureName, sweepTmpRoot,
} from './tmp-sweep.mjs';
import {
  cleanup, makeTempDir, trySymlink, withEnv, writeFile,
} from './helpers.mjs';

const HOUR = 60 * 60 * 1000;

// Builds an isolated fake fixture root inside a real (young) fixture dir.
function fakeRoot() {
  const dir = makeTempDir('sweep');
  const root = path.join(dir, 'fake-tmp-root');
  fs.mkdirSync(root, { recursive: true });
  return { dir, root };
}

function plant(root, name, { file = null } = {}) {
  const abs = path.join(root, name);
  fs.mkdirSync(abs, { recursive: true });
  if (file !== null) fs.writeFileSync(path.join(abs, 'payload.txt'), file);
  return abs;
}

test('isTmpFixtureName accepts only the mkdtemp signature', () => {
  assert.equal(isTmpFixtureName('x-Ab3xY9'), true);
  assert.equal(isTmpFixtureName('locks-a1B2c3'), true);
  assert.equal(isTmpFixtureName('my proj-Ab3xY9'), true);
  assert.equal(isTmpFixtureName('cm-tty--Xq2Ab9'), true);
  assert.equal(isTmpFixtureName('humo-proyecto'), false);
  assert.equal(isTmpFixtureName('boot-AB123'), false); // 5 chars, not 6
  assert.equal(isTmpFixtureName('boot-AB12345'), false); // 7 chars, not 6
  assert.equal(isTmpFixtureName('boot-AB123-'), false); // trailing dash
  assert.equal(isTmpFixtureName('boot-AB12+3'), false); // outside alphabet
  assert.equal(isTmpFixtureName('-Ab3xY9'), false); // no name before the dash
  assert.equal(isTmpFixtureName(''), false);
  assert.equal(isTmpFixtureName('foo-extra'), false); // 'extra' is 5 chars
  // Documented shape caveat: a hand-made name that coincidentally ends in
  // dash + six alphanumerics is indistinguishable from a fixture; inside the
  // dedicated, gitignored scratch roots this is accepted by contract, and
  // the age gate still protects anything recent.
  assert.equal(isTmpFixtureName('backup-a1b2c3'), true);
});

test('sweep deletes old mkdtemp-shaped directories with their content', () => {
  const { dir, root } = fakeRoot();
  try {
    plant(root, 'locks-a1B2c3', { file: 'x'.repeat(100) });
    const report = sweepTmpRoot(root, { now: Date.now() + 48 * HOUR });
    assert.deepEqual(report.deleted, ['locks-a1B2c3']);
    assert.deepEqual(report.errors, []);
    assert.equal(fs.existsSync(path.join(root, 'locks-a1B2c3')), false);
  } finally { cleanup(dir); }
});

test('sweep keeps young directories — never deletes active fixtures', () => {
  const { dir, root } = fakeRoot();
  try {
    plant(root, 'locks-a1B2c3');
    const report = sweepTmpRoot(root, { now: Date.now() });
    assert.deepEqual(report.deleted, []);
    assert.deepEqual(report.candidates, []);
    assert.equal(report.young, 1);
    assert.equal(fs.existsSync(path.join(root, 'locks-a1B2c3')), true);
  } finally { cleanup(dir); }
});

test('sweep never touches non-conforming names, even when old', () => {
  const { dir, root } = fakeRoot();
  try {
    plant(root, 'humo-proyecto');
    plant(root, 'manual-inspection');
    const report = sweepTmpRoot(root, { now: Date.now() + 48 * HOUR });
    assert.equal(report.scanned, 0);
    assert.deepEqual(report.deleted, []);
    assert.equal(fs.existsSync(path.join(root, 'humo-proyecto')), true);
    assert.equal(fs.existsSync(path.join(root, 'manual-inspection')), true);
  } finally { cleanup(dir); }
});

test('sweep never touches plain files, even shape-conforming and old', () => {
  const { dir, root } = fakeRoot();
  try {
    fs.writeFileSync(path.join(root, 'notes-a1B2c3'), 'not a fixture');
    const report = sweepTmpRoot(root, { now: Date.now() + 48 * HOUR });
    assert.equal(report.scanned, 0);
    assert.deepEqual(report.deleted, []);
    assert.equal(fs.existsSync(path.join(root, 'notes-a1B2c3')), true);
  } finally { cleanup(dir); }
});

test('sweep never follows or removes junctions/symlinks', () => {
  const { dir, root } = fakeRoot();
  const target = makeTempDir('sweep-link-target');
  try {
    const link = path.join(root, 'linked-a1B2c3');
    if (!trySymlink(target, link)) {
      // Windows may deny symlink creation without privilege: nothing to assert.
      return;
    }
    const report = sweepTmpRoot(root, { now: Date.now() + 48 * HOUR });
    assert.deepEqual(report.deleted, []);
    assert.equal(report.scanned, 0);
    assert.equal(fs.existsSync(link), true);
    assert.equal(fs.existsSync(target), true);
  } finally { cleanup(dir); cleanup(target); }
});

test('dry-run reports candidates without deleting', () => {
  const { dir, root } = fakeRoot();
  try {
    plant(root, 'locks-a1B2c3');
    const report = sweepTmpRoot(root, {
      now: Date.now() + 48 * HOUR, apply: false,
    });
    assert.deepEqual(report.candidates, ['locks-a1B2c3']);
    assert.deepEqual(report.deleted, []);
    assert.equal(fs.existsSync(path.join(root, 'locks-a1B2c3')), true);
  } finally { cleanup(dir); }
});

test('absent root is not an error', () => {
  const dir = makeTempDir('sweep-absent');
  try {
    const report = sweepTmpRoot(path.join(dir, 'nope'));
    assert.equal(report.scanned, 0);
    assert.deepEqual(report.errors, []);
  } finally { cleanup(dir); }
});

test('the age gate boundary is exactly maxAgeMs', () => {
  const { dir, root } = fakeRoot();
  try {
    plant(root, 'young-a1B2c3');
    plant(root, 'old-a1B2c3');
    // One injected "now" for both: the boundary itself is governed by the
    // real age of the dirs (~0), so both stay young at real now and both
    // turn old together once now passes maxAgeMs — the assertion is the
    // before/after flip, not a race on milliseconds.
    const before = sweepTmpRoot(root, {
      now: Date.now() + (DEFAULT_MAX_AGE_MS - HOUR),
    });
    assert.deepEqual(before.deleted, []);
    const after = sweepTmpRoot(root, {
      now: Date.now() + (DEFAULT_MAX_AGE_MS + HOUR),
    });
    assert.deepEqual(after.deleted.sort(), ['old-a1B2c3', 'young-a1B2c3']);
  } finally { cleanup(dir); }
});

test('auto-sweep is throttled through the stamp file', () => {
  const { dir, root } = fakeRoot();
  try {
    plant(root, 'locks-a1B2c3');
    const first = autoSweepTmpRoot(root);
    assert.equal(first.swept, true);
    assert.deepEqual(first.report.deleted, []); // young: nothing to delete
    assert.equal(fs.existsSync(path.join(root, SWEEP_STAMP_NAME)), true);
    const second = autoSweepTmpRoot(root);
    assert.equal(second.swept, false);
    assert.equal(second.reason, 'throttled');
  } finally { cleanup(dir); }
});

test('auto-sweep deletes aged leaks and records the run in the stamp', () => {
  const { dir, root } = fakeRoot();
  try {
    plant(root, 'locks-a1B2c3', { file: 'leak' });
    // Simulate the leak ageing out by lying about the clock: the stamp write
    // uses the same injected now, so the second call stays throttled.
    const future = Date.now() + 48 * HOUR;
    const run = autoSweepTmpRoot(root, { now: future });
    assert.equal(run.swept, true);
    assert.deepEqual(run.report.deleted, ['locks-a1B2c3']);
    const stamp = JSON.parse(
      fs.readFileSync(path.join(root, SWEEP_STAMP_NAME), 'utf8'));
    assert.equal(stamp.deleted, 1);
    assert.equal(stamp.at, new Date(future).toISOString());
  } finally { cleanup(dir); }
});

test('auto-sweep honors the SCOPEGRAIN_TEST_TMP_SWEEP=off kill switch', () => {
  const { dir, root } = fakeRoot();
  try {
    const result = withEnv({ [DISABLE_ENV]: 'off' }, () => autoSweepTmpRoot(root));
    assert.equal(result.swept, false);
    assert.equal(result.reason, 'disabled-env');
    assert.equal(fs.existsSync(path.join(root, SWEEP_STAMP_NAME)), false);
  } finally { cleanup(dir); }
});

test('auto-sweep never throws on an absent root', () => {
  const dir = makeTempDir('sweep-absent-auto');
  try {
    const result = autoSweepTmpRoot(path.join(dir, 'nope'));
    assert.equal(result.swept, false);
    assert.equal(result.reason, 'absent-root');
  } finally { cleanup(dir); }
});

test('the stamp file itself is never a sweep candidate', () => {
  const { dir, root } = fakeRoot();
  try {
    writeFile(root, SWEEP_STAMP_NAME, '{}');
    const report = sweepTmpRoot(root, { now: Date.now() + 48 * HOUR });
    assert.deepEqual(report.deleted, []);
    assert.equal(fs.existsSync(path.join(root, SWEEP_STAMP_NAME)), true);
  } finally { cleanup(dir); }
});
