// SPDX-License-Identifier: Apache-2.0
// Journal retention policy + legal hold (task 444, ecosistema-orquestacion).
//
// Closed design carried from earlier waves and never loosened here:
// - the records journal is archived intact and NEVER deleted by retention
//   configuration (compaction preserves evidence; task 427);
// - retention bands purge only DERIVED telemetry (the external plugin DB),
//   never records — this file asserts that boundary for the journal side;
// - a legal hold can only harden retention: it blocks compaction,
//   retirement and deindexing of the held operation, and it can be lifted
//   only through the declared release path (digest-bound), never by a
//   retention pass, a TTL or a policy edit;
// - defaults preserve current behaviour: no journalRetention configured
//   means terminal operations archive on compaction exactly as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { canonicalDigest } from '../src/core/digests.mjs';
import { loadLimits, resetPolicyCaches } from '../src/core/policy.mjs';
import {
  ackJournalEvent, applyJournaledCreation, compactJournal, countJournalPending,
  getJournalLegalHold, getJournalOperation, listJournalLegalHolds,
  placeJournalLegalHold, previewJournalCompaction, releaseJournalLegalHold,
} from '../src/core/journal.mjs';
import {
  createJournalCheckpoint, verifyJournalIntegrity,
} from '../src/core/integrity/checkpoints.mjs';
import {
  journalOperationRetentionEligible, validateJournalRetentionPolicy,
} from '../src/core/journal/retention.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { VALID_ANSWERS, cleanup, makeTempDir, writeJson } from './helpers.mjs';

const REAL_LIMITS = fileURLToPath(
  new URL('../policy/operation-limits.json', import.meta.url));

function fixture(enrolled = true) {
  const dir = makeTempDir('journal-retention');
  writeJson(dir, '.scopegrain/config.json', createConfig(dir, VALID_ANSWERS, {}));
  if (enrolled) writeJson(dir, '.scopegrain/vantadb.json', { schemaVersion: 1 });
  const ctx = resolveContext({ project: dir, config: '.scopegrain/config.json' });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }, { key: 'beta', name: 'Beta' }],
  });
  applyPlan(dir, [prepared.file]);
  const [a, b] = prepared.workspace.areas.map((area) => area.id);
  return {
    dir, ctx, a, b,
    bound: bindWorkspace(ctx, { areaIds: [a, b] }),
    alphaBound: bindWorkspace(ctx, { areaIds: [a] }),
    journal: path.join(dir, '.scopegrain/state/journal'),
  };
}

function change(areaIds, id, content = `content-${id}`) {
  return { sourceKind: 'task', recordId: id, sourceRevision: 0,
    areaIds, file: { rel: `records/${id}`, content } };
}

function evidence(event) {
  return { backendId: 'fixture', remoteNamespace: 'fixture',
    remoteKey: event.eventId, eventDigest: canonicalDigest(event),
    sourceHash: event.sourceHash, confirmedAt: '2026-11-16T10:00:00.000Z' };
}

function ackAll(f, result) {
  for (const eventId of result.eventIds) {
    ackJournalEvent(f.bound, result.operationId, eventId,
      evidence(getJournalOperation(f.bound, result.operationId)
        .intent.events.find((e) => e.eventId === eventId)));
  }
}

function tree(dir) {
  const result = {};
  const visit = (abs, rel = '') => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        result[name] = 'directory';
        visit(path.join(abs, entry.name), name);
      } else {
        result[name] = fs.readFileSync(path.join(abs, entry.name));
      }
    }
  };
  visit(dir);
  return result;
}

function holdFile(f, operationId) {
  return path.join(f.journal, 'legal-holds', `${operationId}.json`);
}

// Redirect the canonical operation-limits read to a mutated fixture copy
// (same seam as the shrunk journal-policy test in journal.test.mjs):
// production journal code reads loadLimits() with no policyDir, so the
// fixture copy must be substituted at the readFileLimited openSync seam.
function withLimitsOverride(mutate, fn) {
  const dir = makeTempDir('journal-retention-limits');
  const fixtureFile = path.join(dir, 'operation-limits.json');
  const doc = JSON.parse(fs.readFileSync(REAL_LIMITS, 'utf8'));
  mutate(doc);
  fs.writeFileSync(fixtureFile, JSON.stringify(doc));
  const open = fs.openSync;
  try {
    fs.openSync = function (file, flags, ...args) {
      return open.call(this,
        String(file).endsWith(`${path.sep}policy${path.sep}operation-limits.json`)
          ? fixtureFile : file,
        flags, ...args);
    };
    resetPolicyCaches();
    return fn();
  } finally {
    fs.openSync = open;
    resetPolicyCaches();
    cleanup(dir);
  }
}

function limitsFixture() {
  const dir = makeTempDir('journal-retention-policy');
  const policyDir = path.join(dir, 'policy');
  fs.mkdirSync(policyDir, { recursive: true });
  const doc = JSON.parse(fs.readFileSync(REAL_LIMITS, 'utf8'));
  return { dir, policyDir, doc };
}

test('canonical policy declares journalRetention defaults preserving current behaviour', () => {
  resetPolicyCaches();
  assert.deepEqual(loadLimits().journalRetention, {
    terminalOperationTtlDays: null,
    snapshotTtlDays: null,
    worklogTtlDays: null,
  });
  // Absence is the tolerated legacy shape (pinned copies authored before
  // the field): the consumer applies the same defaults, never the loader.
  assert.deepEqual(validateJournalRetentionPolicy(undefined), {
    terminalOperationTtlDays: null,
    snapshotTtlDays: null,
    worklogTtlDays: null,
  });
});

test('operation-limits journalRetention is closed and fails closed typed', () => {
  const { dir, policyDir, doc } = limitsFixture();
  const write = (mut) => {
    const d = JSON.parse(JSON.stringify(doc));
    mut(d);
    fs.writeFileSync(path.join(policyDir, 'operation-limits.json'),
      JSON.stringify(d));
    resetPolicyCaches();
  };
  try {
    write((d) => { delete d.journalRetention; });
    assert.equal(loadLimits({ policyDir }).journalRetention, undefined,
      'absent journalRetention stays a supported legacy shape');
    write((d) => {
      d.journalRetention = { terminalOperationTtlDays: 30,
        snapshotTtlDays: null, worklogTtlDays: null };
    });
    assert.equal(loadLimits({ policyDir }).journalRetention
      .terminalOperationTtlDays, 30);
    write((d) => { d.journalRetention = { terminalOperationTtlDays: 0 }; });
    assert.equal(loadLimits({ policyDir }).journalRetention
      .terminalOperationTtlDays, 0);
    for (const bad of [
      { terminalOperationTtlDays: -1 },
      { terminalOperationTtlDays: 1.5 },
      { terminalOperationTtlDays: '30' },
      { terminalOperationTtlDays: true },
      { unknownKey: 1 },
      // Snapshots and worklogs are evidence: a purge TTL for them is a
      // typed refusal, never a silent no-op declaration.
      { snapshotTtlDays: 30 },
      { worklogTtlDays: 7 },
      [],
      'retain-forever',
      null,
    ]) {
      write((d) => { d.journalRetention = bad; });
      assert.throws(() => loadLimits({ policyDir }),
        (e) => e.code === 'POLICY_MALFORMED',
        `journalRetention ${JSON.stringify(bad)} must fail closed`);
    }
    // A failed load never poisons the canonical cache.
    resetPolicyCaches();
    assert.equal(loadLimits().journalRetention.terminalOperationTtlDays, null);
  } finally {
    resetPolicyCaches();
    cleanup(dir);
  }
});

test('retention eligibility: null TTL is immediate, day boundary is exact', () => {
  const created = '2026-01-01T00:00:00.000Z';
  assert.equal(journalOperationRetentionEligible(created, null, created), true);
  assert.equal(journalOperationRetentionEligible(created, 0, created), true);
  assert.equal(journalOperationRetentionEligible(
    created, 30, '2026-01-30T23:59:59.999Z'), false);
  assert.equal(journalOperationRetentionEligible(
    created, 30, '2026-01-31T00:00:00.000Z'), true);
  // A future-dated operation is never made eligible by clock skew.
  assert.equal(journalOperationRetentionEligible(
    '2027-01-01T00:00:00.000Z', 30, created), false);
  assert.throws(() => journalOperationRetentionEligible(
    'not-a-date', null, created), (e) => e.code === 'INVALID_JOURNAL_INPUT');
  assert.throws(() => journalOperationRetentionEligible(
    created, null, 'not-a-date'), (e) => e.code === 'INVALID_JOURNAL_INPUT');
});

test('default without configuration: compaction archives acked ops intact, verify stays 9/9', () => {
  const f = fixture();
  try {
    const r = applyJournaledCreation(f.bound, [change([f.a], 'item')]);
    assert.equal(r.status, 'committed');
    createJournalCheckpoint(f.bound);
    ackAll(f, r);
    const before = verifyJournalIntegrity(f.bound);
    assert.equal(before.ok, true);
    assert.equal(before.checks.length, 9);
    assert.ok(before.checks.every((check) => check.ok));
    const out = compactJournal(f.bound);
    assert.deepEqual(out.archived, [r.operationId]);
    assert.deepEqual(out.held, []);
    assert.deepEqual(out.kept, []);
    // Archived intact: readable, state preserved, snapshot blob retained.
    assert.equal(getJournalOperation(f.bound, r.operationId).state, 'committed');
    const archivedIntent = path.join(f.journal, 'archive/operations',
      r.operationId, 'intent.json');
    assert.ok(fs.existsSync(archivedIntent));
    const after = verifyJournalIntegrity(f.bound);
    assert.equal(after.ok, true);
    assert.equal(after.checks.length, 9);
    assert.ok(after.checks.every((check) => check.ok),
      'verify stays green over the retained (archived) history');
  } finally { cleanup(f.dir); }
});

test('legal hold blocks retirement and compaction; only the declared release lifts it', () => {
  const f = fixture();
  try {
    const r = applyJournaledCreation(f.bound, [change([f.a], 'held')]);
    const held = placeJournalLegalHold(f.bound, r.operationId, {
      owner: 'owner', reference: 'case-444', reason: 'litigation preservation' });
    assert.match(held.holdDigest, /^[0-9a-f]{64}$/);
    assert.equal(held.intentDigest,
      getJournalOperation(f.bound, r.operationId).intentDigest);
    const consulted = getJournalLegalHold(f.bound, r.operationId);
    assert.equal(consulted.holdDigest, held.holdDigest);
    assert.equal(consulted.record.reason, 'litigation preservation');
    assert.equal(consulted.record.reference, 'case-444');
    assert.deepEqual(listJournalLegalHolds(f.bound).map((h) => h.record.operationId),
      [r.operationId]);
    // A second hold over the same operation is a typed conflict.
    assert.throws(() => placeJournalLegalHold(f.bound, r.operationId, {
      owner: 'owner', reference: 'case-444', reason: 'again' }),
      (e) => e.code === 'JOURNAL_LEGAL_HOLD_EXISTS');
    const holdBytes = fs.readFileSync(holdFile(f, r.operationId));

    const preview = previewJournalCompaction(f.bound, { retirePending: true });
    assert.equal(preview.eligiblePending, 0);
    assert.equal(preview.held, 1);
    const blocked = compactJournal(f.bound,
      { retirePending: true, reason: 'drain outbox' });
    assert.deepEqual(blocked.retired, []);
    assert.deepEqual(blocked.archived, []);
    assert.deepEqual(blocked.held, [r.operationId]);
    assert.ok(blocked.kept.includes(r.operationId));
    assert.equal(countJournalPending(f.bound), 1);
    assert.ok(fs.existsSync(path.join(f.journal, 'outbox', `${r.operationId}.json`)));
    assert.ok(fs.existsSync(path.join(f.journal, 'operations', r.operationId)));
    // The blocked pass neither archives nor deletes the hold mark itself.
    assert.deepEqual(fs.readFileSync(holdFile(f, r.operationId)), holdBytes);

    // The retention path cannot lift a hold: wrong-digest release refuses.
    assert.throws(() => releaseJournalLegalHold(f.bound, r.operationId, {
      owner: 'owner', reference: 'case-444', reason: 'case closed',
      expectedHoldDigest: '0'.repeat(64) }),
      (e) => e.code === 'JOURNAL_LEGAL_HOLD_CONFLICT');
    assert.deepEqual(compactJournal(f.bound,
      { retirePending: true, reason: 'drain outbox' }).retired, []);
    assert.deepEqual(fs.readFileSync(holdFile(f, r.operationId)), holdBytes);

    // The declared path: digest-bound release with its own audit receipt.
    const released = releaseJournalLegalHold(f.bound, r.operationId, {
      owner: 'owner', reference: 'case-444', reason: 'case closed',
      expectedHoldDigest: held.holdDigest });
    assert.equal(released.holdDigest, held.holdDigest);
    assert.equal(getJournalLegalHold(f.bound, r.operationId), null);
    assert.deepEqual(listJournalLegalHolds(f.bound), []);
    const receipts = fs.readdirSync(path.join(f.journal, 'legal-hold-releases'));
    assert.equal(receipts.length, 1);
    const receipt = JSON.parse(fs.readFileSync(
      path.join(f.journal, 'legal-hold-releases', receipts[0]), 'utf8'));
    assert.equal(receipt.operationId, r.operationId);
    assert.equal(receipt.holdDigest, held.holdDigest);
    assert.equal(receipt.reason, 'case closed');

    // After release, retirement proceeds and evidence stays archived whole.
    const out = compactJournal(f.bound,
      { retirePending: true, reason: 'drain outbox' });
    assert.deepEqual(out.retired, [r.operationId]);
    assert.deepEqual(out.held, []);
    assert.ok(fs.existsSync(path.join(f.journal, 'archive/operations', r.operationId)));
    assert.equal(getJournalOperation(f.bound, r.operationId).state, 'committed');
  } finally { cleanup(f.dir); }
});

test('legal hold blocks plain archival of a fully acked terminal operation', () => {
  const f = fixture();
  try {
    const r = applyJournaledCreation(f.bound, [change([f.a], 'acked-held')]);
    ackAll(f, r);
    placeJournalLegalHold(f.bound, r.operationId, {
      owner: 'owner', reference: 'case-444', reason: 'preserve evidence' });
    const blocked = compactJournal(f.bound);
    assert.deepEqual(blocked.archived, []);
    assert.deepEqual(blocked.held, [r.operationId]);
    assert.ok(fs.existsSync(path.join(f.journal, 'operations', r.operationId)));
    assert.equal(fs.existsSync(path.join(f.journal, 'archive/operations',
      r.operationId)), false);
    const hold = getJournalLegalHold(f.bound, r.operationId);
    releaseJournalLegalHold(f.bound, r.operationId, {
      owner: 'owner', reference: 'case-444', reason: 'released',
      expectedHoldDigest: hold.holdDigest });
    assert.deepEqual(compactJournal(f.bound).archived, [r.operationId]);
  } finally { cleanup(f.dir); }
});

test('hold placement is scope-authorised and its fields never embed secrets', () => {
  const f = fixture();
  try {
    const r = applyJournaledCreation(f.bound, [change([f.b], 'beta-item')]);
    assert.throws(() => placeJournalLegalHold(f.alphaBound, r.operationId, {
      owner: 'owner', reference: 'case-444', reason: 'out of scope' }),
      (e) => e.code === 'SCOPE_DENIED');
    assert.throws(() => placeJournalLegalHold(f.bound, r.operationId, {
      owner: 'owner', reference: 'case-444',
      reason: `found ${'AKIAIOSFODNN7EXAMPLE'}` }),
      (e) => e.code === 'SECRET_INGEST_BLOCKED');
    assert.throws(() => placeJournalLegalHold(f.bound, r.operationId, {
      owner: 'owner', reference: 'case-444' }),
      (e) => e.code === 'INVALID_JOURNAL_INPUT');
    assert.equal(fs.existsSync(holdFile(f, r.operationId)), false);
  } finally { cleanup(f.dir); }
});

test('terminalOperationTtlDays delays archival until the operation ages past the TTL', () => {
  const f = fixture();
  try {
    const r = applyJournaledCreation(f.bound, [change([f.a], 'aged')]);
    createJournalCheckpoint(f.bound);
    ackAll(f, r);
    const createdMs = Date.parse(
      getJournalOperation(f.bound, r.operationId).intent.createdAt);
    const day1 = new Date(createdMs + 86400000).toISOString();
    const day31 = new Date(createdMs + 31 * 86400000).toISOString();
    withLimitsOverride((doc) => {
      doc.journalRetention = { terminalOperationTtlDays: 30,
        snapshotTtlDays: null, worklogTtlDays: null };
    }, () => {
      const preview = previewJournalCompaction(f.bound, { now: day1 });
      assert.equal(preview.archivable, 0);
      const young = compactJournal(f.bound, { now: day1 });
      assert.deepEqual(young.archived, []);
      assert.ok(young.kept.includes(r.operationId));
      assert.ok(fs.existsSync(path.join(f.journal, 'operations', r.operationId)));
      const old = compactJournal(f.bound, { now: day31 });
      assert.deepEqual(old.archived, [r.operationId]);
    });
    assert.ok(fs.existsSync(path.join(f.journal, 'archive/operations', r.operationId)));
    assert.equal(verifyJournalIntegrity(f.bound).ok, true);
  } finally { cleanup(f.dir); }
});

test('invalid retention config fails typed on compaction with zero journal effects', () => {
  const f = fixture();
  try {
    const r = applyJournaledCreation(f.bound, [change([f.a], 'guarded')]);
    ackAll(f, r);
    const before = tree(f.dir);
    withLimitsOverride((doc) => {
      doc.journalRetention = { terminalOperationTtlDays: -1 };
    }, () => {
      assert.throws(() => compactJournal(f.bound),
        (e) => e.code === 'POLICY_MALFORMED');
      assert.throws(() => previewJournalCompaction(f.bound),
        (e) => e.code === 'POLICY_MALFORMED');
    });
    assert.deepEqual(tree(f.dir), before,
      'a malformed retention policy mutates nothing');
    // Canonical policy is unpoisoned afterwards: ordinary compaction works.
    assert.deepEqual(compactJournal(f.bound).archived, [r.operationId]);
  } finally { cleanup(f.dir); }
});

test('a malformed legal-hold record fails closed: compaction archives nothing', () => {
  const f = fixture();
  try {
    const r = applyJournaledCreation(f.bound, [change([f.a], 'corrupt-hold')]);
    ackAll(f, r);
    placeJournalLegalHold(f.bound, r.operationId, {
      owner: 'owner', reference: 'case-444', reason: 'preserve' });
    fs.writeFileSync(holdFile(f, r.operationId), '{bad json');
    assert.throws(() => getJournalLegalHold(f.bound, r.operationId),
      (e) => e.code === 'JOURNAL_MALFORMED');
    assert.throws(() => compactJournal(f.bound),
      (e) => e.code === 'JOURNAL_MALFORMED');
    assert.ok(fs.existsSync(path.join(f.journal, 'operations', r.operationId)));
    assert.equal(fs.existsSync(path.join(f.journal, 'archive/operations',
      r.operationId)), false);
  } finally { cleanup(f.dir); }
});
