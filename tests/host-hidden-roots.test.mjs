// SPDX-License-Identifier: Apache-2.0
// Host-hidden root verdicts (task 597): the directory-to-directory
// reconciliation against the 556 inventory. The census below is EVIDENCE
// copied from the 556 aggregates (24 dotted roots, 529 files, 48
// executables, 8 NOTICE-conditioned copies, 1 license-excluded file - the
// same numbers the 563 §5.2/§7.3 matrix quotes); the verdict table is the
// DECISION. They are maintained separately so a table edit alone cannot
// satisfy the check.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HOST_HIDDEN_ROOT_VERDICTS, HOST_HIDDEN_VERDICTS, hostHiddenTotals,
  hostHiddenVerdict, reconcileHostHiddenRoots,
} from '../src/hosts/host-hidden-roots.mjs';
import * as hostHiddenModule from '../src/hosts/host-hidden-roots.mjs';
import { KNOWN_HOSTS } from '../src/core/config.mjs';

// 556 §4: root -> files. Sum 529.
const CENSUS_556 = [
  ['.adal', 1], ['.agents', 121], ['.antigravity-plugin', 2],
  ['.claude', 13], ['.claude-plugin', 4], ['.codebuddy', 6],
  ['.codex', 8], ['.codex-plugin', 2], ['.cursor', 73], ['.gemini', 1],
  ['.github', 35], ['.grok-plugin', 3], ['.hermes', 1], ['.kimi', 1],
  ['.kiro', 155], ['.openclaw', 1], ['.opencode', 85], ['.pi', 4],
  ['.pr', 4], ['.qoder-plugin', 2], ['.qwen', 1], ['.trae', 4],
  ['.vscode', 1], ['.zed', 1],
].map(([root, files]) => ({ root, files }));

const VERDICT_DOMAIN = new Set(Object.values(HOST_HIDDEN_VERDICTS));

test('597 census: 24 roots, 529 files, 48 executables, 8 conditioned, ' +
  '1 license-excluded', () => {
  assert.equal(CENSUS_556.length, 24);
  assert.equal(CENSUS_556.reduce((n, e) => n + e.files, 0), 529);
  const totals = hostHiddenTotals();
  assert.equal(totals.roots, 24);
  assert.equal(totals.files, 529);
  assert.equal(totals.executables, 48);
  assert.equal(totals.conditioned, 8);
  assert.equal(totals.excluded, 1);
});

test('597 verdicts: one per root, 11 host / 7 renderer / 6 exclusion, ' +
  'every root accounted', () => {
  const totals = hostHiddenTotals();
  assert.deepEqual({ ...totals.byVerdict },
    { host: 11, renderer: 7, exclusion: 6 });
  const roots = HOST_HIDDEN_ROOT_VERDICTS.map((v) => v.root);
  assert.equal(new Set(roots).size, 24);
  assert.deepEqual(roots, [...roots].sort());
  for (const root of roots) assert.match(root, /^\.[a-z0-9-]+$/);
  // Files per verdict class: 345 host + 13 renderer + 171 exclusion.
  const filesBy = (verdict) => HOST_HIDDEN_ROOT_VERDICTS
    .filter((v) => v.verdict === verdict)
    .reduce((n, v) => n + v.files, 0);
  assert.equal(filesBy('host'), 345);
  assert.equal(filesBy('renderer'), 13);
  assert.equal(filesBy('exclusion'), 171);
});

test('597 invariants: no mass copy, host slots are real, renderer and ' +
  'exclusion carry no host', () => {
  for (const entry of HOST_HIDDEN_ROOT_VERDICTS) {
    assert.ok(VERDICT_DOMAIN.has(entry.verdict), entry.root);
    assert.ok(Number.isInteger(entry.files) && entry.files > 0);
    assert.ok(entry.executables >= 0 && entry.executables <= entry.files);
    assert.ok(entry.conditioned >= 0 && entry.excluded >= 0);
    assert.ok(entry.conditioned + entry.excluded
      <= entry.files - entry.executables, entry.root);
    assert.equal(typeof entry.reason, 'string');
    assert.ok(entry.reason.length > 0);
    for (const n of entry.adapters) {
      assert.match(n, /^\d{3}$/);
      const task = Number(n);
      assert.ok(task >= 585 && task <= 598, entry.root);
    }
    if (entry.verdict === 'host') {
      assert.ok(entry.hosts.length > 0, entry.root);
      for (const h of entry.hosts) assert.ok(KNOWN_HOSTS.includes(h), h);
      assert.ok(entry.adapters.length > 0, entry.root);
    } else {
      assert.deepEqual([...entry.hosts], [], entry.root);
    }
    if (entry.verdict === 'renderer') {
      assert.ok(entry.adapters.length > 0, entry.root);
    }
    if (entry.verdict === 'exclusion') {
      assert.deepEqual([...entry.adapters], [], entry.root);
    }
  }
});

test('597 reconciliation: the 556 census matches the verdict table', () => {
  const report = reconcileHostHiddenRoots(CENSUS_556);
  assert.equal(report.ok, true);
  assert.equal(report.declaredRoots, 24);
  assert.equal(report.measuredRoots, 24);
  assert.deepEqual(report.missing, []);
  assert.deepEqual(report.extras, []);
  assert.deepEqual(report.mismatched, []);
  assert.deepEqual(report.duplicates, []);
});

test('597 reconciliation is not vacuous: orphans, extras, count drift ' +
  'and duplicates are reported', () => {
  const tampered = CENSUS_556
    .filter((e) => e.root !== '.kiro')
    .map((e) => (e.root === '.agents' ? { ...e, files: e.files - 1 } : e))
    .concat([{ root: '.new-host', files: 2 }, { root: '.pr', files: 4 }]);
  const report = reconcileHostHiddenRoots(tampered);
  assert.equal(report.ok, false);
  assert.deepEqual(report.missing, ['.kiro']);
  assert.deepEqual(report.extras, ['.new-host']);
  assert.deepEqual(report.mismatched,
    [{ root: '.agents', declared: 121, measured: 120 }]);
  assert.deepEqual(report.duplicates, ['.pr']);
  assert.throws(() => reconcileHostHiddenRoots('not-a-census'),
    (e) => e.code === 'INVALID_VALUE');
  assert.throws(() => reconcileHostHiddenRoots([{ root: '.x', files: -1 }]),
    (e) => e.code === 'INVALID_VALUE');
});

test('597 lookup and closed API: a root resolves once, unknown is null, ' +
  'the module exports no copy/write operation', () => {
  assert.equal(hostHiddenVerdict('.kiro').verdict, 'exclusion');
  assert.equal(hostHiddenVerdict('.opencode').hosts.join(','), 'opencode');
  assert.equal(hostHiddenVerdict('.missing'), null);
  assert.deepEqual(Object.keys(hostHiddenModule).sort(), [
    'HOST_HIDDEN_ROOT_VERDICTS', 'HOST_HIDDEN_VERDICTS',
    'hostHiddenTotals', 'hostHiddenVerdict', 'reconcileHostHiddenRoots',
  ]);
  const entries = HOST_HIDDEN_ROOT_VERDICTS;
  assert.ok(Object.isFrozen(entries));
  assert.ok(Object.isFrozen(entries[0]));
  assert.ok(Object.isFrozen(entries[0].hosts));
  assert.ok(Object.isFrozen(entries[0].adapters));
  assert.throws(() => { entries[0].verdict = 'host'; });
});
