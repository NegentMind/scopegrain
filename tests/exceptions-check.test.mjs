// SPDX-License-Identifier: Apache-2.0
// Expiring exceptions gate: required owner/reason/expiry, expiry failure,
// inventory observations never fabricated into approved exceptions.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  EXCEPTION_KINDS, collectInventory, evaluateExceptions, formatReport, isIsoDate,
} from '../scripts/check-exceptions.mjs';
import { cleanup, makeTempDir } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts', 'check-exceptions.mjs');

function exception(overrides = {}) {
  return {
    id: 'exc-001',
    kind: 'coverage-threshold',
    scope: 'src/core lines floor 70',
    approvedBy: 'owner',
    until: '2027-01-31',
    reason: 'temporary floor while module split lands',
    removalCondition: 'raise floor after split PR merges',
    ...overrides,
  };
}

function doc(exceptions = [], inventory = []) {
  return { schemaVersion: 1, exceptions, inventory };
}

test('active exception with all fields passes and reports its listing', () => {
  const result = evaluateExceptions(doc([exception()]), { now: '2026-12-30' });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.active.length, 1);
  assert.equal(result.expired.length, 0);
  assert.match(formatReport(result), /active exc-001 \[coverage-threshold\] until 2027-01-31/);
  for (const kind of EXCEPTION_KINDS) {
    const r = evaluateExceptions(doc([exception({ kind })]), { now: '2026-12-30' });
    assert.equal(r.ok, true, kind);
  }
});

test('expired exceptions fail closed on the day after until', () => {
  const expired = evaluateExceptions(doc([exception({ until: '2026-12-29' })]),
    { now: '2026-12-30' });
  assert.equal(expired.ok, false);
  assert.ok(expired.errors.some((e) => e.includes('expired on 2026-12-29')));
  const stillValid = evaluateExceptions(doc([exception({ until: '2026-12-30' })]),
    { now: '2026-12-30' });
  assert.equal(stillValid.ok, true);
});

test('missing owner, reason, expiry, scope or removal condition fails', () => {
  for (const field of ['id', 'kind', 'scope', 'approvedBy', 'until', 'reason',
    'removalCondition']) {
    const broken = exception();
    delete broken[field];
    const result = evaluateExceptions(doc([broken]), { now: '2026-12-30' });
    assert.equal(result.ok, false, `missing ${field} must fail`);
    assert.ok(result.invalid.length === 1, field);
    assert.ok(result.invalid[0].problems.some((p) => p.includes(field)), field);
  }
  for (const field of ['approvedBy', 'until', 'reason', 'removalCondition']) {
    const blank = evaluateExceptions(doc([exception({ [field]: '  ' })]),
      { now: '2026-12-30' });
    assert.equal(blank.ok, false, `blank ${field} must fail`);
  }
});

test('invalid dates, unknown kinds, duplicates and non-arrays fail', () => {
  assert.equal(isIsoDate('2026-02-29'), false);
  assert.equal(isIsoDate('2027-02-29'), false);
  assert.equal(isIsoDate('2026-13-01'), false);
  assert.equal(isIsoDate('2027-02-28'), true);
  const badDate = evaluateExceptions(doc([exception({ until: '2027-02-30' })]),
    { now: '2026-12-30' });
  assert.equal(badDate.ok, false);
  assert.ok(badDate.invalid[0].problems.some((p) => p.includes('YYYY-MM-DD')));
  const badKind = evaluateExceptions(doc([exception({ kind: 'anything' })]),
    { now: '2026-12-30' });
  assert.equal(badKind.ok, false);
  const dup = evaluateExceptions(doc([exception(), exception()]),
    { now: '2026-12-30' });
  assert.equal(dup.ok, false);
  assert.ok(dup.errors.some((e) => e.includes('duplicate id')));
  const badDoc = evaluateExceptions({ schemaVersion: 2, exceptions: {} });
  assert.equal(badDoc.ok, false);
});

test('inventory observations are listed but never treated as approved exceptions', () => {
  const result = evaluateExceptions(doc([], [{
    id: 'inv-1', kind: 'test-skip', scope: 'tests/x.test.mjs:10',
    approvedBy: null, until: null, reason: 'observed baseline',
    removalCondition: 'replace with seam', status: 'unapproved',
  }]), { now: '2026-12-30' });
  assert.equal(result.ok, true);
  assert.equal(collectInventory(doc([], [])).length, 0);
  assert.equal(result.inventory.length, 1);
  const report = formatReport(result);
  assert.match(report, /inventory inv-1 \[test-skip\] approvedBy unassigned until unassigned/);
});

test('repository policy/exceptions.json passes with an honest unapproved inventory', () => {
  const doc = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'policy', 'exceptions.json'), 'utf8'));
  const result = evaluateExceptions(doc, { now: '2026-12-30' });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.active.length, 0);
  assert.ok(result.inventory.length >= 17);
  for (const item of result.inventory) {
    assert.equal(item.approvedBy, null, 'inventory must not invent an approver');
    assert.equal(item.until, null, 'inventory must not invent an expiry');
  }
  const kinds = new Set(result.inventory.map((item) => item.kind));
  assert.ok(kinds.has('eslint-disable'));
  assert.ok(kinds.has('test-skip'));
});

test('CLI exits non-zero on expiry and prints the active listing otherwise', () => {
  const dir = makeTempDir('exceptions-cli');
  try {
    const badFile = path.join(dir, 'bad.json');
    fs.writeFileSync(badFile, JSON.stringify(doc([exception({ until: '2020-01-01' })])));
    const failed = spawnSync(process.execPath, [
      SCRIPT, '--file', badFile, '--now', '2026-12-30',
    ], { encoding: 'utf8' });
    assert.equal(failed.status, 1);
    assert.match(failed.stdout + failed.stderr, /expired/);

    const jsonFile = path.join(dir, 'ok.json');
    fs.writeFileSync(jsonFile, JSON.stringify(doc([exception()])));
    const ok = spawnSync(process.execPath, [
      SCRIPT, '--file', jsonFile, '--now', '2026-12-30', '--json',
    ], { encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
    const parsed = JSON.parse(ok.stdout);
    assert.equal(parsed.active.length, 1);
  } finally { cleanup(dir); }
});
