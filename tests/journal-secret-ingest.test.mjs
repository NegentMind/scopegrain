// SPDX-License-Identifier: Apache-2.0
// Task 446: secret scan at ingestion (journal persist, VantaDB egress
// second line, hooks-policy halt proposal). All credential-shaped
// strings below are SYNTHETIC fakes, never real secrets. Contract:
// reject typed (SECRET_INGEST_BLOCKED) with pattern tag only — never
// the value — and persist nothing; clean content (including the hex
// digests / UUIDs the journal lives on) passes byte-for-byte.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import {
  applyJournaledCreation, applyJournaledRecordCreation,
  applyJournaledRecordUpdate, countJournalPending, listJournalPending,
  readJournalSnapshot,
} from '../src/core/journal.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { setPolicyHalt } from '../src/core/hooks-policy.mjs';
import {
  createVantaDBProjector, secretEgressCheck,
} from '../src/integrations/vantadb.mjs';
import {
  VALID_ANSWERS, cleanup, enrollVantaDBFixture, makeTempDir, writeFile,
  writeJson,
} from './helpers.mjs';

const SHA = (content) =>
  crypto.createHash('sha256').update(content).digest('hex');

// One synthetic specimen per catalog family (indices follow the
// existing SECRET_CONTENT_RES order in the shared catalog).
const FAMILIES = [
  ['private-key', '-----BEGIN RSA PRIVATE KEY-----\nMIIfake\n-----END RSA PRIVATE KEY-----', 'secret-pattern-0'],
  ['aws-access-key', `aws AKIA${'IOSFODNN7EXAMPLE'}`, 'secret-pattern-1'],
  ['github-classic', `ghp_${'A'.repeat(36)}`, 'secret-pattern-2'],
  ['github-fine', `github_pat_${'A'.repeat(22)}`, 'secret-pattern-3'],
  ['slack-token', `xoxb-${'1'.repeat(12)}`, 'secret-pattern-4'],
  ['openai-style', `sk-${'a'.repeat(20)}`, 'secret-pattern-5'],
  ['google-api', `AIza${'A'.repeat(35)}`, 'secret-pattern-6'],
  ['bearer', `Bearer ${'A'.repeat(20)}`, 'secret-pattern-7'],
  ['json-assignment', '{"api_key":"0123456789abcdef"}', 'secret-pattern-8'],
  ['shell-assignment', 'password=supersecretvalue123', 'secret-pattern-9'],
  ['jwt', `eyJ${'a'.repeat(8)}.${'b'.repeat(8)}.${'c'.repeat(8)}`, 'secret-pattern-10'],
  ['azure-endpoint', 'DefaultEndpointsProtocol=https://fake.invalid', 'secret-pattern-11'],
  ['azure-account-key', `AccountKey=${'A'.repeat(20)}==`, 'secret-pattern-12'],
  ['stripe-live', `sk_live_${'a'.repeat(16)}`, 'secret-pattern-13'],
  ['slack-app', `xapp-1-${'A'.repeat(10)}`, 'secret-pattern-14'],
];

function fixture() {
  const dir = makeTempDir('secret-ingest');
  writeJson(dir, '.scopegrain/config.json', createConfig(dir, VALID_ANSWERS, {}));
  enrollVantaDBFixture(dir, '.scopegrain/config.json');
  const ctx = resolveContext({ project: dir, config: '.scopegrain/config.json' });
  const prepared = prepareWorkspace(ctx, { areas: [{ key: 'alpha', name: 'Alpha' }] });
  applyPlan(dir, [prepared.file]);
  const [a] = prepared.workspace.areas.map((area) => area.id);
  return {
    dir, ctx, a, bound: bindWorkspace(ctx, { areaIds: [a] }),
    journal: path.join(dir, '.scopegrain/state/journal'),
  };
}

function change(areaIds, rel, content, recordId) {
  return { sourceKind: 'task', recordId, sourceRevision: 0, areaIds,
    file: { rel, content } };
}

const WAIVER = { owner: 'owner-fixture', reference: 'waiver-ref-446',
  reason: 'synthetic fixture specimen, known fake' };

test('shared catalog tags every family and stays quiet on digests/UUIDs', () => {
  for (const [name, specimen, tag] of FAMILIES) {
    assert.equal(secretEgressCheck(specimen), tag, name);
  }
  assert.equal(secretEgressCheck('fine', 'records/.env'), 'secret-filename');
  assert.equal(secretEgressCheck('fine', 'records/id_rsa'), 'secret-filename');
  // The journal lives on hex digests and UUIDs: never credentials.
  const clean = JSON.stringify({
    sourceHash: SHA('clean'), previousHash: SHA('prior'),
    chainHead: SHA('head'), eventId: crypto.randomUUID(),
    title: 'rotate the api keys; password rotation policy',
  });
  assert.equal(secretEgressCheck(clean), null);
  assert.equal(secretEgressCheck('plain note about deploys'), null);
});

test('journal creation rejects every family without persisting anything', () => {
  const f = fixture();
  try {
    FAMILIES.forEach(([name, specimen, tag], i) => {
      const rel = `records/fam-${i}`;
      assert.throws(
        () => applyJournaledCreation(f.bound,
          [change([f.a], rel, specimen, `fam-${i}`)]),
        (e) => e.code === 'SECRET_INGEST_BLOCKED'
          && e.message.includes(tag)
          && !e.message.includes(specimen),
        `${name} must be rejected typed, tag only`);
      assert.equal(fs.existsSync(path.join(f.dir, rel)), false,
        `${name}: source file must not be created`);
    });
    // Credential-shaped filenames are ingestion too.
    for (const [rel, recordId] of [
      ['records/.env', 'env-file'], ['records/id_rsa', 'rsa-file']]) {
      assert.throws(
        () => applyJournaledCreation(f.bound,
          [change([f.a], rel, 'fine', recordId)]),
        (e) => e.code === 'SECRET_INGEST_BLOCKED'
          && e.message.includes('secret-filename'), rel);
      assert.equal(fs.existsSync(path.join(f.dir, rel)), false, rel);
    }
    assert.equal(countJournalPending(f.bound), 0);
    assert.deepEqual(listJournalPending(f.bound).items, []);
  } finally { cleanup(f.dir); }
});

test('journal record-creation seam rejects a secret in a free body', () => {
  const f = fixture();
  try {
    assert.throws(
      () => applyJournaledRecordCreation(f.bound, () => [
        change([f.a], 'records/free-body',
          '{"contract":"pasted sk_live_aaaaaaaaaaaaaaaa note"}', 'free-body')]),
      (e) => e.code === 'SECRET_INGEST_BLOCKED'
        && e.message.includes('secret-pattern-13'));
    assert.equal(fs.existsSync(path.join(f.dir, 'records/free-body')), false);
  } finally { cleanup(f.dir); }
});

test('clean hash/UUID-bearing content persists byte-for-byte', () => {
  const f = fixture();
  try {
    const content = JSON.stringify({
      sourceHash: SHA('clean'), previousHash: SHA('prior'),
      eventId: crypto.randomUUID(), note: 'rotate the api keys',
    });
    const result = applyJournaledCreation(f.bound,
      [change([f.a], 'records/clean-1', content, 'clean-1')]);
    assert.equal(result.status, 'committed');
    assert.deepEqual(
      readJournalSnapshot(f.bound, result.operationId, result.eventIds[0]),
      Buffer.from(content));
    assert.equal(
      fs.readFileSync(path.join(f.dir, 'records/clean-1'), 'utf8'), content);
  } finally { cleanup(f.dir); }
});

test('journal update rejects secret postimage and secret preimage', () => {
  const f = fixture();
  try {
    applyJournaledRecordCreation(f.bound, () => [
      change([f.a], 'records/upd-1', 'v0-clean', 'upd-1')]);
    const secretPost = `Bearer ${'B'.repeat(20)}`;
    assert.throws(
      () => applyJournaledRecordUpdate(f.bound, () => [{
        sourceKind: 'task', recordId: 'upd-1', sourceRevision: 0,
        previousHash: SHA('v0-clean'), areaIds: [f.a],
        file: { rel: 'records/upd-1', content: secretPost },
      }]),
      (e) => e.code === 'SECRET_INGEST_BLOCKED'
        && e.message.includes('secret-pattern-7'));
    assert.equal(
      fs.readFileSync(path.join(f.dir, 'records/upd-1'), 'utf8'), 'v0-clean');

    // Preimage: previous bytes (never journaled) carry the specimen;
    // persisting the update would archive them as a snapshot blob.
    writeFile(f.dir, 'records/pre-1', 'password=supersecretvalue123');
    assert.throws(
      () => applyJournaledRecordUpdate(f.bound, () => [{
        sourceKind: 'task', recordId: 'pre-1', sourceRevision: 0,
        previousHash: SHA('password=supersecretvalue123'), areaIds: [f.a],
        file: { rel: 'records/pre-1', content: 'v1-clean-bytes' },
      }]),
      (e) => e.code === 'SECRET_INGEST_BLOCKED'
        && e.message.includes('secret-pattern-9'));
    assert.equal(
      fs.readFileSync(path.join(f.dir, 'records/pre-1'), 'utf8'),
      'password=supersecretvalue123');
    assert.equal(
      fs.existsSync(path.join(f.journal, 'snapshots',
        `${SHA('password=supersecretvalue123')}.blob`)), false);
  } finally { cleanup(f.dir); }
});

test('registered waiver persists audit receipt without the secret value', () => {
  const f = fixture();
  try {
    const specimen = `sk_live_${'a'.repeat(16)}`;
    const result = applyJournaledCreation(f.bound,
      [change([f.a], 'records/waived-1', specimen, 'waived-1')],
      { secretWaiver: WAIVER });
    assert.equal(result.status, 'committed');
    assert.deepEqual(
      readJournalSnapshot(f.bound, result.operationId, result.eventIds[0]),
      Buffer.from(specimen));
    const receiptRel = path.join(f.journal, 'secret-waivers',
      `${result.operationId}.json`);
    const receipt = JSON.parse(fs.readFileSync(receiptRel, 'utf8'));
    assert.equal(receipt.owner, WAIVER.owner);
    assert.equal(receipt.reference, WAIVER.reference);
    assert.equal(receipt.events.length, 1);
    assert.equal(receipt.events[0].pattern, 'secret-pattern-13');
    assert.equal(receipt.events[0].eventId, result.eventIds[0]);
    assert.equal(receipt.events[0].sourceHash, SHA(specimen));
    assert.ok(!JSON.stringify(receipt).includes(specimen),
      'receipt must never carry the credential value');
    // A waiver whose own fields embed a credential is itself rejected.
    assert.throws(
      () => applyJournaledCreation(f.bound,
        [change([f.a], 'records/waived-2', specimen, 'waived-2')],
        { secretWaiver: { ...WAIVER, reason: 'password=supersecretvalue123' } }),
      (e) => e.code === 'SECRET_INGEST_BLOCKED');
    assert.equal(fs.existsSync(path.join(f.dir, 'records/waived-2')), false);
  } finally { cleanup(f.dir); }
});

function fakeInvoke(calls, store) {
  return async ({ name, arguments: args }) => {
    calls.push({ name, args });
    const id = `${args.namespace}/${args.key}`;
    if (name === 'memory_get') {
      return store.has(id)
        ? { structuredContent: { namespace: args.namespace, key: args.key,
            payload: store.get(id) } }
        : { isError: true, content: [{ type: 'text', text: JSON.stringify({
            code: -32004, message: 'not found',
            data: { code: 'VANTADB_NOT_FOUND', retriable: false },
          }) }] };
    }
    assert.equal(name, 'memory_put');
    store.set(id, args.payload);
    return { structuredContent: { namespace: args.namespace,
      key: args.key, payload: args.payload } };
  };
}

test('projector honors a registered waiver; legacy unwaived event still blocked', async () => {
  const f = fixture();
  try {
    const specimen = `sk_live_${'b'.repeat(16)}`;
    const waived = applyJournaledCreation(f.bound,
      [change([f.a], 'records/proj-waived', specimen, 'proj-waived')],
      { secretWaiver: WAIVER });
    const calls = [];
    const store = new Map();
    const projector = createVantaDBProjector(f.bound,
      { backendId: 'fixture', invoke: fakeInvoke(calls, store) });
    const ok = await projector.project(waived.operationId, waived.eventIds[0]);
    assert.equal(ok.failure, null);
    assert.deepEqual(ok.acknowledgedEventIds, waived.eventIds);
    assert.deepEqual(ok.blockedEventIds, []);

    // Legacy shape: same bytes in the journal, no waiver receipt —
    // the egress second line blocks before any backend call.
    const f2 = fixture();
    try {
      const legacy = applyJournaledCreation(f2.bound,
        [change([f2.a], 'records/proj-legacy', specimen, 'proj-legacy')],
        { secretWaiver: WAIVER });
      fs.unlinkSync(path.join(f2.journal, 'secret-waivers',
        `${legacy.operationId}.json`));
      const calls2 = [];
      const store2 = new Map();
      const projector2 = createVantaDBProjector(f2.bound,
        { backendId: 'fixture', invoke: fakeInvoke(calls2, store2) });
      const blocked = await projector2
        .project(legacy.operationId, legacy.eventIds[0]);
      assert.deepEqual(blocked.blockedEventIds, legacy.eventIds);
      assert.deepEqual(blocked.acknowledgedEventIds, []);
      assert.equal(calls2.filter((c) => c.name === 'memory_put').length, 0);
      assert.ok(blocked.warnings
        .some((w) => w.code === 'BRAIN_SECRET_EGRESS_BLOCKED'));
      for (const payload of store2.values()) {
        assert.ok(!payload.includes(specimen));
      }
    } finally { cleanup(f2.dir); }
  } finally { cleanup(f.dir); }
});

test('hooks-policy halt proposal rejects a credential-shaped reason', () => {
  const root = makeTempDir('secret-ingest-hooks');
  try {
    assert.throws(
      () => setPolicyHalt({ installRoot: root, apply: true,
        reason: 'halt password=supersecretvalue123' }),
      (e) => e.code === 'SECRET_INGEST_BLOCKED'
        && e.message.includes('secret-pattern-9')
        && !e.message.includes('supersecretvalue123'));
    assert.equal(fs.existsSync(path.join(root, 'policy/hooks.json')), false);
    // Preview (proposal) fails visible too; clean reason applies.
    assert.throws(
      () => setPolicyHalt({ installRoot: root,
        reason: `halt sk_live_${'a'.repeat(16)}` }),
      (e) => e.code === 'SECRET_INGEST_BLOCKED');
    const ok = setPolicyHalt({ installRoot: root, apply: true,
      reason: 'maintenance window' });
    assert.equal(ok.mode, 'applied');
    assert.equal(ok.entry.reason, 'maintenance window');
  } finally { cleanup(root); }
});
