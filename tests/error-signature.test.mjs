// SPDX-License-Identifier: Apache-2.0
// Error-signature extraction + doctor escalation check.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  diffSignatureBaseline, errorSignature, failureSignatures,
  mergeSignatureRecords, signatureIndexFromEntries, validateSignatureRecord,
} from '../src/core/error-signature.mjs';
import {
  appendFailureSignatureIndex, appendWorklog, readFailureSignatureIndex,
} from '../src/core/worklog.mjs';
import { runDoctor } from '../src/core/doctor.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

test('errorSignature normalizes volatile parts to placeholders', () => {
  const a = errorSignature(
    'Task 550e8400-e29b-41d4-a716-446655440000 failed in /tmp/x/file.mjs at 2026-11-23: timeout after 30s');
  const b = errorSignature(
    'Task 7c9e6679-7425-40de-944b-e07fc1f90ae7 failed in /home/u/file.mjs at 2026-11-24: timeout after 12s');
  assert.equal(a, b);
  assert.ok(!a.match(/\d{4}-\d{2}-\d{2}/));
});

test('failureSignatures counts only failure-looking text', () => {
  const map = failureSignatures([
    { summary: 'apply failed: EACCES on file one.ts' },
    { summary: 'apply failed: EACCES on file two.ts' },
    { summary: 'all good' },
    { outcome: 'fail' }, // no text — skipped
    null,
  ]);
  assert.equal(map.size, 1);
  assert.equal([...map.values()][0].count, 2);
});

test('failureSignatures skips approved/ok progress entries mentioning failure words', () => {
  const map = failureSignatures([
    {
      result: 'approve',
      outcome: 'ok',
      title: 'Fix hook error',
      summary: '\n# FIND-718: pre-commit failed before fix; fail-closed now',
    },
    {
      result: 'approve',
      title: 'Blocked path hardened',
      summary: '\n# Another resolved issue',
    },
    {
      outcome: 'ok',
      error: 'explicit runtime error persisted',
      summary: 'explicit error still counts',
    },
  ]);
  assert.equal(map.size, 1);
  assert.equal([...map.values()][0].count, 1);
  assert.match([...map.keys()][0], /explicit error still counts/);
});

const FAIL_A = (at) => ({
  at, summary: 'verify failed on alpha.ts: check suite exited 2',
});
const FAIL_B = (at) => ({
  at, summary: 'verify failed on beta.ts: check suite exited 3',
});

test('failureSignatures records first/last seen from entry timestamps (286)', () => {
  const map = failureSignatures([
    FAIL_A('2026-12-01T10:00:00.000Z'),
    FAIL_B('2026-12-03T10:00:00.000Z'),
    { summary: 'all good' },
  ]);
  const [rec] = [...map.values()];
  assert.equal(rec.count, 2);
  assert.equal(rec.firstSeen, '2026-12-01T10:00:00.000Z');
  assert.equal(rec.lastSeen, '2026-12-03T10:00:00.000Z');
});

test('signature index merges accumulated counts and diffs against a baseline (286)', () => {
  const baseline = signatureIndexFromEntries([
    FAIL_A('2026-12-01T10:00:00.000Z'),
    FAIL_A('2026-12-02T10:00:00.000Z'),
  ]);
  assert.equal(baseline.length, 1);
  assert.equal(baseline[0].count, 2);

  const current = mergeSignatureRecords(baseline, failureSignatures([
    FAIL_B('2026-12-05T10:00:00.000Z'),
    { at: '2026-12-06T10:00:00.000Z', summary: 'timeout while loading config' },
  ]));
  assert.equal(current.length, 2);
  const bySig = new Map(current.map((r) => [r.signature, r]));
  const known = baseline[0].signature;
  assert.equal(bySig.get(known).count, 3);
  assert.equal(bySig.get(known).firstSeen, '2026-12-01T10:00:00.000Z');
  assert.equal(bySig.get(known).lastSeen, '2026-12-05T10:00:00.000Z');

  const diff = diffSignatureBaseline(baseline, current);
  assert.deepEqual(diff.added, [...bySig.keys()].filter((s) => s !== known));
  assert.deepEqual(diff.increased, [{ signature: known, before: 2, after: 3 }]);
  assert.deepEqual(diff.removed, []);
  // Identical inputs: no drift.
  assert.deepEqual(diffSignatureBaseline(current, current),
    { added: [], increased: [], removed: [] });

  assert.throws(() => validateSignatureRecord(
    { signature: 'x', count: 0, sample: null, firstSeen: null, lastSeen: null }),
  { code: 'INVALID_ARGS' });
  assert.throws(() => validateSignatureRecord(
    { signature: ' ', count: 1, sample: null, firstSeen: null, lastSeen: null }),
  { code: 'INVALID_ARGS' });
  assert.throws(() => validateSignatureRecord(
    { signature: 'x', count: 1, sample: null, firstSeen: 'yesterday', lastSeen: null }),
  { code: 'INVALID_ARGS' });
  assert.throws(() => mergeSignatureRecords([{ signature: 'x' }], new Map()),
    { code: 'INVALID_ARGS' });
});

test('persisted signature index survives rotation as accumulated baseline (286)', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const first = signatureIndexFromEntries([
      FAIL_A('2026-12-01T10:00:00.000Z'),
      FAIL_A('2026-12-02T10:00:00.000Z'),
    ]);
    appendFailureSignatureIndex(ctx, first);
    let read = readFailureSignatureIndex(ctx);
    assert.equal(read.truncated, false);
    assert.deepEqual(read.records, first);

    // Simulate worklog rotation: the active segment moves, whole, into
    // archive/ (the mechanics rotateIfNeeded itself uses).
    const memDir = path.join(dir, '.scopegrain', 'memory');
    fs.mkdirSync(path.join(memDir, 'archive'), { recursive: true });
    fs.renameSync(
      path.join(memDir, 'error-signatures.jsonl'),
      path.join(memDir, 'archive',
        'error-signatures-2026-01-01T00-00-00-000-000001.jsonl'));
    // The archived index is still the readable baseline — not amnesia.
    read = readFailureSignatureIndex(ctx);
    assert.deepEqual(read.records, first);

    // A later observation merges into the baseline instead of restarting it.
    const merged = mergeSignatureRecords(read.records, failureSignatures([
      FAIL_B('2026-12-05T10:00:00.000Z'),
    ]));
    appendFailureSignatureIndex(ctx, merged);
    read = readFailureSignatureIndex(ctx);
    assert.equal(read.records.length, 1);
    assert.equal(read.records[0].count, 3);
    assert.equal(read.records[0].lastSeen, '2026-12-05T10:00:00.000Z');

    // The worklog store itself refuses malformed index records.
    assert.throws(() => appendWorklog(ctx, 'error-signatures', {
      signature: 'x', count: 0, sample: null, firstSeen: null, lastSeen: null,
    }), { code: 'INVALID_ARGS' });
  } finally { cleanup(dir); }
});

test('doctor escalates a repeated error signature', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const r0 = runDoctor(ctx);
    const check0 = r0.checks.find((c) => c.name === 'error-signatures');
    assert.equal(check0.ok, true);
    for (const f of ['alpha.ts', 'beta.ts']) {
      appendWorklog(ctx, 'activity', {
        title: `verify failed on ${f}`,
        summary: `verify failed on ${f}: check suite exited 2`,
      });
    }
    const r1 = runDoctor(ctx);
    const check1 = r1.checks.find((c) => c.name === 'error-signatures');
    assert.equal(check1.ok, false);
    assert.match(check1.detail, /x2/);
  } finally { cleanup(dir); }
});
