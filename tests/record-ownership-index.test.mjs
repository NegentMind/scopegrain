// SPDX-License-Identifier: Apache-2.0
// Derived reverse index over record-ownership sidecars: never a second
// source of truth. Built only from the sidecar bytes on disk, published
// with a compare-and-swap on the previous index bytes, verified on read
// against the live sidecars (divergence fails closed, reads never write),
// and byte-deterministically reconstructible after deletion.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { createOwnedSpecificationStore }
  from '../src/core/owned-specifications.mjs';
import {
  buildRecordOwnershipIndex, rebuildRecordOwnershipIndex,
  readRecordOwnershipIndex, findOwnershipByRecordId,
  findOwnershipByOperationId, findOwnershipBySourceRel,
} from '../src/core/record-ownership.mjs';
import { VALID_ANSWERS, cleanup, makeTempDir, writeJson }
  from './helpers.mjs';

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const json = (value) => JSON.stringify(value, null, 2) + '\n';
const UUID_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const UUID_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const UUID_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SHA_A = 'd'.repeat(64);
const TIME = '2026-12-12T10:00:00.000Z';

const SPEC = {
  originalRequest: 'Add a dark-mode toggle to settings, verbatim request.',
  title: 'Dark mode toggle',
  outcome: { statement: 'users can toggle dark mode',
    evidencePlan: 'screenshot plus e2e run' },
  requirements: [{
    id: 'REQ-1',
    statement: 'Toggle persists across sessions',
    scenarios: [{ id: 'SC-1', given: 'a stored preference',
      when: 'the app restarts', then: 'dark mode applies immediately' }],
  }],
  scope: ['src/settings'],
  constraints: [], nonGoals: [], openQuestions: [], references: [],
};

function fixture() {
  const dir = makeTempDir('ownidx');
  const state = '.scopegrain/state';
  writeJson(dir, '.scopegrain/config.json', createConfig(dir,
    { ...VALID_ANSWERS, paths: { ...VALID_ANSWERS.paths, state } }, {}));
  const ctx = resolveContext({ project: dir, config: '.scopegrain/config.json' });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }, { key: 'beta', name: 'Beta' }],
  });
  applyPlan(dir, [prepared.file]);
  const [a, b] = prepared.workspace.areas.map((area) => area.id);
  const bound = bindWorkspace(ctx, { areaIds: [a, b] });
  const store = createOwnedSpecificationStore(ctx, { areaIds: [a, b] });
  const scope = { workspaceId: bound.workspaceId, projectId: bound.projectId,
    repositoryId: bound.repositoryId, areaIds: [a, b] };
  const rootRel = `${state}/record-ownership`;
  const rootAbs = path.join(dir, ...rootRel.split('/'));
  const indexAbs = path.join(rootAbs, '.index.json');
  return { dir, ctx, a, b, bound, store, scope, state, rootAbs, indexAbs };
}

// One real rev0 sidecar pair per spec, created through the owned store.
function createSpecs(f, count = 2) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const created = f.store.create({ areaIds: [f.a, f.b],
      specification: { ...SPEC, title: `Spec ${i}` } });
    const sidecarRel = `${f.state}/record-ownership/spec/${created.record.id}.json`;
    const sidecarAbs = path.join(f.dir, ...sidecarRel.split('/'));
    const sidecar = JSON.parse(fs.readFileSync(sidecarAbs, 'utf8'));
    out.push({ record: created.record, sourceRel: created.sourceRel,
      sidecarRel, sidecarAbs, sidecar });
  }
  return out;
}

function writeSidecar(f, kind, recordId, value) {
  const rel = `${f.state}/record-ownership/${kind}/${recordId}.json`;
  const abs = path.join(f.dir, ...rel.split('/'));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, json(value));
  return { rel, abs };
}

// Hand-written sidecars for the non-spec domains present in the same tree:
// capture (closed rev0 nine-field) and approval (sha256 recordId + chain).
function seedHandSidecars(f) {
  const capture = writeSidecar(f, 'capture', UUID_A, {
    schemaVersion: 1, sourceKind: 'capture', recordId: UUID_A,
    sourceRevision: 0, sourceRel: `mem/captures/${UUID_A}.json`,
    sourceHash: 'a'.repeat(64), operationId: UUID_B, scope: f.scope,
    createdAt: TIME,
  });
  const approval = writeSidecar(f, 'approval', SHA_A, {
    schemaVersion: 1, sourceKind: 'approval', recordId: SHA_A,
    sourceRevision: 0, sourceRel: `decisions/approvals/${SHA_A}.json`,
    sourceHash: 'b'.repeat(64), operationId: UUID_C, scope: f.scope,
    createdAt: TIME, chain: [UUID_C],
  });
  return { capture, approval };
}

test('builds the index from existing sidecars without writing anything', () => {
  const f = fixture();
  try {
    const specs = createSpecs(f);
    seedHandSidecars(f);
    const built = buildRecordOwnershipIndex(f.bound);
    assert.equal(fs.existsSync(f.indexAbs), false);
    assert.equal(built.members.length, 4);
    const order = built.members.map((m) => `${m.sourceKind}/${m.recordId}`);
    assert.deepEqual(order, [...order].sort());
    const kinds = built.members.map((m) => m.sourceKind);
    assert.deepEqual(kinds, ['approval', 'capture', 'spec', 'spec']);
    for (const spec of specs) {
      const member = built.members.find((m) => m.recordId === spec.record.id);
      assert.ok(member, `member for ${spec.record.id}`);
      assert.equal(member.sourceKind, 'spec');
      assert.equal(member.sourceRel, spec.sourceRel);
      assert.equal(member.sourceHash, spec.sidecar.sourceHash);
      assert.equal(member.operationId, spec.sidecar.operationId);
      assert.equal(member.sidecarRel, spec.sidecarRel);
      assert.equal(member.sidecarHash,
        sha256(fs.readFileSync(spec.sidecarAbs)));
    }
    const approval = built.members.find((m) => m.sourceKind === 'approval');
    assert.equal(approval.recordId, SHA_A);
    assert.match(built.indexHash, /^[0-9a-f]{64}$/);
    assert.equal(built.indexHash, sha256(built.bytes));
  } finally { cleanup(f.dir); }
});

test('rebuild publishes and read verifies; reverse lookups answer without a scan', () => {
  const f = fixture();
  try {
    const specs = createSpecs(f);
    seedHandSidecars(f);
    const rebuilt = rebuildRecordOwnershipIndex(f.bound);
    assert.equal(fs.existsSync(f.indexAbs), true);
    const onDisk = fs.readFileSync(f.indexAbs);
    assert.equal(sha256(onDisk), rebuilt.indexHash);
    const read = readRecordOwnershipIndex(f.bound);
    assert.equal(read.indexHash, rebuilt.indexHash);
    assert.deepEqual(read.members, rebuilt.members);
    // owner of a record, by bare recordId (any kind) and by operation
    assert.equal(findOwnershipByRecordId(read, specs[0].record.id).sourceRel,
      specs[0].sourceRel);
    assert.equal(findOwnershipByRecordId(read, SHA_A).sourceKind, 'approval');
    assert.equal(
      findOwnershipByOperationId(read, specs[1].sidecar.operationId).recordId,
      specs[1].record.id);
    assert.equal(findOwnershipByOperationId(read, UUID_C).sourceKind,
      'approval');
    // records referencing an artifact path
    assert.equal(
      findOwnershipBySourceRel(read, `mem/captures/${UUID_A}.json`).recordId,
      UUID_A);
    assert.equal(findOwnershipByRecordId(read, UUID_B),
      builtMemberOrNull(read, UUID_B));
    assert.equal(findOwnershipByRecordId(read,
      '99999999-9999-4999-8999-999999999999'), null);
    assert.throws(() => findOwnershipByRecordId(read, 'not-an-id'),
      (e) => e.code === 'INVALID_RECORD_ID');
    assert.throws(() => findOwnershipByOperationId(read, SHA_A),
      (e) => e.code === 'INVALID_OPERATION_ID');
  } finally { cleanup(f.dir); }
});

function builtMemberOrNull(read, recordId) {
  return read.members.find((m) => m.recordId === recordId) ?? null;
}

test('divergence between index and sidecars is detected on read, without effects', () => {
  const f = fixture();
  try {
    const specs = createSpecs(f);
    rebuildRecordOwnershipIndex(f.bound);
    // Tamper the index only: a valid-shaped but wrong member hash.
    const doc = JSON.parse(fs.readFileSync(f.indexAbs, 'utf8'));
    doc.members[0].sourceHash = 'e'.repeat(64);
    fs.writeFileSync(f.indexAbs, json(doc));
    const tamperedBytes = fs.readFileSync(f.indexAbs);
    assert.throws(() => readRecordOwnershipIndex(f.bound),
      (e) => e.code === 'RECORD_OWNERSHIP_INDEX_DIVERGED');
    assert.ok(fs.readFileSync(f.indexAbs).equals(tamperedBytes),
      'a failed read must not write');
    // Restore, then diverge from the sidecar side instead.
    rebuildRecordOwnershipIndex(f.bound);
    fs.appendFileSync(specs[0].sidecarAbs, '\n');
    assert.throws(() => readRecordOwnershipIndex(f.bound),
      (e) => e.code === 'RECORD_OWNERSHIP_INDEX_DIVERGED');
  } finally { cleanup(f.dir); }
});

test('deleting the index loses nothing: rebuild reproduces identical bytes', () => {
  const f = fixture();
  try {
    createSpecs(f);
    seedHandSidecars(f);
    const first = rebuildRecordOwnershipIndex(f.bound);
    const firstBytes = fs.readFileSync(f.indexAbs);
    fs.rmSync(f.indexAbs);
    assert.throws(() => readRecordOwnershipIndex(f.bound),
      (e) => e.code === 'RECORD_OWNERSHIP_INDEX_MISSING');
    const second = rebuildRecordOwnershipIndex(f.bound);
    assert.equal(second.indexHash, first.indexHash);
    assert.ok(fs.readFileSync(f.indexAbs).equals(firstBytes));
    assert.deepEqual(readRecordOwnershipIndex(f.bound).members, first.members);
  } finally { cleanup(f.dir); }
});

test('publish is CAS-guarded: a stale expected hash fails with no effects', () => {
  const f = fixture();
  try {
    createSpecs(f, 1);
    const first = rebuildRecordOwnershipIndex(f.bound);
    const before = fs.readFileSync(f.indexAbs);
    assert.throws(() => rebuildRecordOwnershipIndex(f.bound,
      { expectedIndexHash: '0'.repeat(64) }),
      (e) => e.code === 'RECORD_OWNERSHIP_INDEX_STALE');
    assert.ok(fs.readFileSync(f.indexAbs).equals(before));
    const names = fs.readdirSync(f.rootAbs).sort();
    assert.deepEqual(names.filter((n) => n.includes('.tmp')), [],
      'no publish leftovers after a CAS refusal');
    // The current hash is accepted and republishes identical bytes.
    const again = rebuildRecordOwnershipIndex(f.bound,
      { expectedIndexHash: first.indexHash });
    assert.equal(again.indexHash, first.indexHash);
  } finally { cleanup(f.dir); }
});

test('strict reader: extra keys, non-canonical ids and unsorted members are malformed', () => {
  const f = fixture();
  try {
    createSpecs(f);
    rebuildRecordOwnershipIndex(f.bound);
    const good = JSON.parse(fs.readFileSync(f.indexAbs, 'utf8'));
    const mutations = [
      (doc) => { doc.extra = 1; },
      (doc) => { doc.members[0].extra = 1; },
      (doc) => { doc.members[0].recordId = doc.members[0].recordId.toUpperCase(); },
      (doc) => { doc.members[0].operationId = 'x'; },
      (doc) => { doc.members[0].sourceHash = 'A'.repeat(64); },
      (doc) => { doc.members[0].sidecarHash = 'z'.repeat(64); },
      (doc) => { doc.members.reverse(); },
      (doc) => { doc.members.push(doc.members[0]); },
      (doc) => { doc.schemaVersion = 2; },
    ];
    for (const mutate of mutations) {
      const doc = JSON.parse(JSON.stringify(good));
      mutate(doc);
      fs.writeFileSync(f.indexAbs, json(doc));
      assert.throws(() => readRecordOwnershipIndex(f.bound),
        (e) => e.code === 'RECORD_OWNERSHIP_INDEX_MALFORMED');
    }
  } finally { cleanup(f.dir); }
});

test('a malformed sidecar fails the build closed and publishes nothing', () => {
  const f = fixture();
  try {
    createSpecs(f, 1);
    // Filename/content recordId disagreement inside a kind directory.
    writeSidecar(f, 'spec', UUID_A, {
      schemaVersion: 1, sourceKind: 'spec', recordId: UUID_B,
      sourceRevision: 0, sourceRel: `docs/specs/${UUID_B}.json`,
      sourceHash: 'a'.repeat(64), operationId: UUID_C, scope: f.scope,
      createdAt: TIME,
    });
    assert.throws(() => buildRecordOwnershipIndex(f.bound),
      (e) => e.code === 'RECORD_OWNERSHIP_INDEX_MALFORMED');
    assert.throws(() => rebuildRecordOwnershipIndex(f.bound),
      (e) => e.code === 'RECORD_OWNERSHIP_INDEX_MALFORMED');
    assert.equal(fs.existsSync(f.indexAbs), false);
  } finally { cleanup(f.dir); }
});
