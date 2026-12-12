// SPDX-License-Identifier: Apache-2.0
// Owned plans: opt-in journal-backed mutable plan documents. 2-event
// create op (plan + plan-ownership rev0), CAS update ops for membership/
// state, chain proof on read. Legacy path must stay byte-identical.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { loadLimits } from '../src/core/policy.mjs';
import {
  concludePlan, createOwnedPlanStore, getPlan, goalRollup, nextPlanTasks,
  planMembershipsForTask, preparePlan,
} from '../src/core/plans.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import {
  prepareDesign, prepareSpecification,
} from '../src/core/specifications.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  getJournalEvent, getJournalOperation, listJournalPending,
  recoverJournalOperation,
} from '../src/core/journal.mjs';
import { validateRecordTransition } from '../src/core/record-history.mjs';
import { createGoal, readWorklog } from '../src/core/worklog.mjs';
import {
  VALID_ANSWERS, cleanup, enrollVantaDBFixture, exists, makeTempDir,
  readJson, writeFile, writeJson,
} from './helpers.mjs';
import { seedState } from './methodology-fixtures.mjs';

const SHA = (content) =>
  crypto.createHash('sha256').update(content).digest('hex');

const GOOD = {
  key: 'rel-1', title: 'Release 1', authorContext: 'ctx-a',
  tasks: [
    { key: 'base', title: 'Base', contract: 'c', scope: [], dependsOn: [] },
    { key: 'api', title: 'API', contract: 'c', scope: [], dependsOn: ['base'] },
  ],
};

const SPEC = {
  originalRequest: 'Synthetic owned-plan parent',
  title: 'Owned plan parent',
  outcome: { statement: 'Scoped ownership', evidencePlan: 'Fixture checks' },
  requirements: [{ id: 'R1', statement: 'Proven bytes',
    scenarios: [{ id: 'S1', given: 'a plan', when: 'read', then: 'proof' }] }],
  scope: ['src/a'], openQuestions: [],
};

function fixture() {
  const dir = makeTempDir('owned-plans');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  enrollVantaDBFixture(dir);
  const ctx = resolveContext({ project: dir });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }, { key: 'beta', name: 'Beta' }],
  });
  applyPlan(dir, [prepared.file]);
  const [a, b] = prepared.workspace.areas.map((area) => area.id);
  return {
    dir, ctx, a, b,
    bound: bindWorkspace(ctx, { areaIds: [a, b] }),
    store: createOwnedPlanStore(ctx, { areaIds: [a, b] }),
  };
}

// V2 parents via the ordinary writers: parent ownership is NOT required.
function formalFixture(f) {
  const spec = prepareSpecification(f.ctx, structuredClone(SPEC));
  applyPlan(f.dir, [spec.file]);
  const design = prepareDesign(f.ctx, {
    specId: spec.artifact.id, title: 'Formal design', body: 'body',
  });
  applyPlan(f.dir, [design.file]);
  const input = {
    key: 'v2-plan', title: 'V2 plan', authorContext: 'ctx-a',
    specId: spec.artifact.id, designId: design.artifact.id,
    tasks: [{
      key: 't1', title: 'Formal task', contract: 'c', scope: ['src/a'],
      scenarioRefs: [{ requirementId: 'R1', scenarioId: 'S1' }],
      dependsOn: [],
    }],
  };
  return { spec, design, input };
}

test('store construction validates ctx, options, enrollment and grants', () => {
  const f = fixture();
  const bare = makeTempDir('owned-plans-bare');
  try {
    writeJson(bare, '.scopegrain/config.json',
      createConfig(bare, VALID_ANSWERS, {}));
    const bareCtx = resolveContext({ project: bare });
    for (const bad of [
      () => createOwnedPlanStore(null, { areaIds: [f.a] }),
      () => createOwnedPlanStore(f.ctx, null),
      () => createOwnedPlanStore(f.ctx, { areaIds: [] }),
      () => createOwnedPlanStore(f.ctx, { areaIds: ['nope'] }),
      () => createOwnedPlanStore(f.ctx, { areaIds: [f.a], extra: 1 }),
      () => createOwnedPlanStore(f.ctx, { areaIds: [f.a, f.a] }),
    ]) {
      assert.throws(bad, (e) => e.code === 'INVALID_OWNED_PLAN_INPUT');
    }
    assert.throws(() => createOwnedPlanStore(bareCtx, { areaIds: [f.a] }),
      (e) => e.code === 'WORKSPACE_NOT_FOUND');
    assert.throws(() => createOwnedPlanStore(f.ctx, {
      areaIds: ['01234567-89ab-4cde-8fab-0123456789ab'],
    }), (e) => e.code === 'SCOPE_DENIED');
  } finally { cleanup(f.dir); cleanup(bare); }
});

test('prepare is a read-only dry-run with provisional identity', () => {
  const f = fixture();
  try {
    const out = f.store.prepare({ areaIds: [f.a], plan: GOOD });
    assert.equal(out.mode, 'dry-run');
    assert.equal(out.reservesIds, false);
    assert.equal(out.record.key, 'rel-1');
    assert.equal(out.sourceRel, 'docs/agent/plans/rel-1.json');
    assert.equal(out.ownershipRel,
      '.scopegrain/state/plan-ownership/rel-1.json');
    // 2 task files + plan + sidecar + membership mirror.
    assert.equal(out.files.length, 5);
    assert.ok(out.files.every((file) => file.action === 'create'));
    assert.ok(!exists(f.dir, 'docs/agent/plans/rel-1.json'));
    assert.ok(!exists(f.dir, '.scopegrain/state/plan-ownership'));
    assert.ok(!exists(f.dir, '.scopegrain/state/journal'));
    for (const bad of [
      {}, { areaIds: [f.a] }, { plan: GOOD },
      { areaIds: [f.a], plan: GOOD, extra: true },
      { areaIds: [], plan: GOOD },
      { areaIds: [f.b, f.a], plan: GOOD, specification: {} },
    ]) {
      assert.throws(() => f.store.prepare(bad),
        (e) => e.code === 'INVALID_OWNED_PLAN_INPUT');
    }
    assert.throws(() => f.store.prepare({ areaIds: [f.a], plan: { ...GOOD,
      tasks: [{ key: 'a', title: 't', contract: 'c', dependsOn: ['a'] }] } }),
      (e) => e.code === 'INVALID_PLAN');
    const narrow = createOwnedPlanStore(f.ctx, { areaIds: [f.a] });
    assert.throws(() => narrow.prepare({ areaIds: [f.a, f.b], plan: GOOD }),
      (e) => e.code === 'SCOPE_DENIED');
  } finally { cleanup(f.dir); }
});

test('create commits a 2-event op and get proves the genesis chain', () => {
  const f = fixture();
  try {
    const created = f.store.create({ areaIds: [f.a], plan: GOOD });
    assert.equal(created.mode, 'applied');
    assert.equal(created.ownershipConfirmed, true);
    assert.equal(created.journal.status, 'committed');
    assert.equal(created.journal.journalState, 'confirmed');
    assert.equal(created.record.key, 'rel-1');
    assert.equal(created.taskFiles.length, 2);
    const op = getJournalOperation(f.bound, created.journal.operationId);
    assert.equal(op.intent.events.length, 2);
    const kinds = op.intent.events.map((e) => e.sourceKind).sort();
    assert.deepEqual(kinds, ['plan', 'plan-ownership']);
    for (const e of op.intent.events) {
      assert.equal(e.operation, 'create');
      assert.equal(e.sourceRevision, 0);
      assert.equal(e.recordId, 'rel-1');
      assert.deepEqual(e.areaIds, [f.a]);
    }
    assert.ok(exists(f.dir, 'docs/agent/plans/rel-1.json'));
    assert.ok(exists(f.dir, '.scopegrain/state/plan-ownership/rel-1.json'));
    for (const rel of created.taskFiles) assert.ok(exists(f.dir, rel));
    const got = f.store.get('rel-1');
    assert.equal(got.record.key, 'rel-1');
    assert.equal(got.sourceRevision, 0);
    assert.equal(got.isCurrentSource, true);
    assert.equal(got.memoryConsulted, false);
    assert.equal(got.ownership.operations.length, 1);
    assert.equal(got.locator.operationId, created.journal.operationId);
    // The owned doc is still a normal plan file for structural reads and
    // derived (unproven) readiness.
    assert.equal(getPlan(f.ctx, 'rel-1').key, 'rel-1');
    const next = nextPlanTasks(f.ctx, 'rel-1');
    assert.equal(next.find((t) => t.key === 'base').status, 'ready');
    assert.equal(next.find((t) => t.key === 'api').status, 'blocked');
  } finally { cleanup(f.dir); }
});

test('update chains CAS ops and get proves each revision', () => {
  const f = fixture();
  try {
    const created = f.store.create({ areaIds: [f.a], plan: GOOD });
    const doc = getPlan(f.ctx, 'rel-1');
    const api = doc.tasks.find((t) => t.key === 'api');
    const nextDoc = {
      ...doc, title: 'Release 1.1',
      tasks: doc.tasks.map((t) => t.key === 'api'
        ? { ...t, dependsOn: [] } : t),
    };
    const upd = f.store.update({
      key: 'rel-1', expectedRevision: 0, plan: nextDoc });
    assert.equal(upd.mode, 'applied');
    assert.equal(upd.sourceRevision, 1);
    assert.equal(upd.updateConfirmed, true);
    assert.equal(upd.record.title, 'Release 1.1');
    const uop = getJournalOperation(f.bound, upd.journal.operationId);
    assert.equal(uop.intent.events.length, 2);
    for (const e of uop.intent.events) {
      assert.equal(e.operation, 'update');
      assert.equal(e.sourceRevision, 0);
      assert.equal(typeof e.previousHash, 'string');
    }
    const createPlan = op_plan_event(created.journal.operationId, f.bound);
    const updatePlan = op_plan_event(upd.journal.operationId, f.bound);
    assert.equal(validateRecordTransition(createPlan, updatePlan), undefined);
    const got = f.store.get('rel-1');
    assert.equal(got.sourceRevision, 1);
    assert.equal(got.record.title, 'Release 1.1');
    assert.equal(got.ownership.operations.length, 2);
    // dependsOn removal is visible to derived readiness.
    assert.equal(nextPlanTasks(f.ctx, 'rel-1')
      .find((t) => t.key === 'api').status, 'ready');
    // Second update chains to revision 2.
    const doc2 = getPlan(f.ctx, 'rel-1');
    const upd2 = f.store.update({ key: 'rel-1', expectedRevision: 1,
      plan: { ...doc2, title: 'Release 1.2' } });
    assert.equal(upd2.sourceRevision, 2);
    const got2 = f.store.get('rel-1');
    assert.equal(got2.sourceRevision, 2);
    assert.equal(got2.record.title, 'Release 1.2');
    assert.equal(got2.ownership.operations.length, 3);
  } finally { cleanup(f.dir); }
});

test('stale expectedRevision and byte drift both fail closed', () => {
  const f = fixture();
  try {
    f.store.create({ areaIds: [f.a], plan: GOOD });
    const doc = getPlan(f.ctx, 'rel-1');
    f.store.update({ key: 'rel-1', expectedRevision: 0,
      plan: { ...doc, title: 'Newer' } });
    assert.throws(() => f.store.update({ key: 'rel-1', expectedRevision: 0,
      plan: { ...doc, title: 'Stale write' } }),
      (e) => e.code === 'REVISION_MISMATCH');
    assert.throws(() => f.store.update({ key: 'rel-1',
      expectedRevision: '0', plan: doc }),
      (e) => e.code === 'INVALID_OWNED_PLAN_INPUT');
    // Byte drift between proof and CAS: inject a foreign write under the
    // journal lock acquisition.
    const planAbs = path.join(f.dir, 'docs', 'agent', 'plans', 'rel-1.json');
    const open = fs.openSync;
    fs.openSync = function (file, flags, ...args) {
      const fd = open.call(this, file, flags, ...args);
      if (String(file).endsWith('.lock') && flags === 'wx') {
        fs.writeFileSync(planAbs, JSON.stringify({ ...doc, title: 'Raced' },
          null, 2) + '\n');
      }
      return fd;
    };
    try {
      assert.throws(() => f.store.update({ key: 'rel-1',
        expectedRevision: 1, plan: { ...doc, title: 'CAS loser' } }),
        (e) => e.code === 'JOURNAL_SOURCE_CONFLICT'
          || e.code === 'OWNED_PLAN_SOURCE_CHANGED');
    } finally { fs.openSync = open; }
  } finally { cleanup(f.dir); }
});

test('DAG violations are rejected through the journalized path', () => {
  const f = fixture();
  try {
    assert.throws(() => f.store.create({ areaIds: [f.a], plan: { ...GOOD,
      key: 'cyc', tasks: [
        { key: 'a', title: 't', contract: 'c', dependsOn: ['b'] },
        { key: 'b', title: 't', contract: 'c', dependsOn: ['a'] },
      ] } }), (e) => e.code === 'INVALID_PLAN');
    assert.ok(!exists(f.dir, '.scopegrain/state/journal'));
    f.store.create({ areaIds: [f.a], plan: GOOD });
    const doc = getPlan(f.ctx, 'rel-1');
    const cyclic = { ...doc,
      tasks: doc.tasks.map((t) => t.key === 'base'
        ? { ...t, dependsOn: ['api'] } : t) };
    assert.throws(() => f.store.update({ key: 'rel-1',
      expectedRevision: 0, plan: cyclic }),
      (e) => e.code === 'PLAN_MALFORMED');
    const selfDep = { ...doc,
      tasks: doc.tasks.map((t) => t.key === 'base'
        ? { ...t, dependsOn: ['base'] } : t) };
    assert.throws(() => f.store.update({ key: 'rel-1',
      expectedRevision: 0, plan: selfDep }),
      (e) => e.code === 'PLAN_MALFORMED');
    const ghostDep = { ...doc,
      tasks: doc.tasks.map((t) => t.key === 'api'
        ? { ...t, dependsOn: ['ghost'] } : t) };
    assert.throws(() => f.store.update({ key: 'rel-1',
      expectedRevision: 0, plan: ghostDep }),
      (e) => e.code === 'PLAN_MALFORMED');
    // The failed updates wrote no journal state and changed no bytes.
    const got = f.store.get('rel-1');
    assert.equal(got.sourceRevision, 0);
    const pending = listJournalPending(f.bound);
    assert.equal(
      new Set(pending.items.map((item) => item.operationId)).size, 1);
  } finally { cleanup(f.dir); }
});

test('membership rules: existing task required, ids stable, fields locked', () => {
  const f = fixture();
  try {
    f.store.create({ areaIds: [f.a], plan: GOOD });
    const doc = getPlan(f.ctx, 'rel-1');
    // Add a member bound to an existing task file.
    const extra = createTask(f.ctx, {
      title: 'Extra', contract: 'c', authorContext: 'ctx-a', scope: [] });
    const grown = { ...doc,
      tasks: [...doc.tasks,
        { key: 'extra', id: extra.id, dependsOn: ['base'] }] };
    const upd = f.store.update({
      key: 'rel-1', expectedRevision: 0, plan: grown });
    assert.equal(upd.mode, 'applied');
    assert.equal(f.store.get('rel-1').record.tasks.length, 3);
    // New member must reference a real task file.
    const ghosted = { ...doc,
      tasks: [...doc.tasks,
        { key: 'ghost', id: crypto.randomUUID(), dependsOn: [] }] };
    assert.throws(() => f.store.update({ key: 'rel-1',
      expectedRevision: 1, plan: ghosted }),
      (e) => e.code === 'TASK_NOT_FOUND');
    // A surviving key cannot be rebound to a different task id.
    const rebound = { ...doc,
      tasks: doc.tasks.map((t) => t.key === 'base'
        ? { ...t, id: extra.id } : t) };
    assert.throws(() => f.store.update({ key: 'rel-1',
      expectedRevision: 1, plan: rebound }),
      (e) => e.code === 'INVALID_OWNED_PLAN_INPUT');
    // Immutable provenance fields.
    for (const mutated of [
      { ...doc, createdAt: '2099-01-01T00:00:00.000Z' },
      { ...doc, key: 'other-key' },
      { ...doc, inputDigest: 'f'.repeat(64) },
      { ...doc, schemaVersion: 2 },
      { ...doc, authorContext: 'other-author' },
      { ...doc, specId: crypto.randomUUID() },
      { ...doc, designId: crypto.randomUUID() },
    ]) {
      assert.throws(() => f.store.update({ key: 'rel-1',
        expectedRevision: 1, plan: mutated }),
        (e) => e.code === 'INVALID_OWNED_PLAN_INPUT'
          || e.code === 'PLAN_MALFORMED');
    }
    // Byte-identical update is an unchanged no-op: no journal op.
    const before = f.store.get('rel-1');
    const noop = f.store.update({ key: 'rel-1',
      expectedRevision: 1, plan: getPlan(f.ctx, 'rel-1') });
    assert.equal(noop.mode, 'unchanged');
    assert.equal(f.store.get('rel-1').sourceRevision,
      before.sourceRevision);
  } finally { cleanup(f.dir); }
});

test('unowned and forged records are never adopted', () => {
  const f = fixture();
  try {
    // Legacy plan without sidecar: never adopted.
    applyPlan(f.dir, preflightPlan(f.dir, preparePlan(f.ctx,
      { ...GOOD, key: 'legacy' }).files));
    assert.throws(() => f.store.get('legacy'),
      (e) => e.code === 'OWNED_PLAN_NOT_FOUND');
    // Sidecar copied from a real owned plan still names the wrong record.
    f.store.create({ areaIds: [f.a], plan: GOOD });
    applyPlan(f.dir, preflightPlan(f.dir, preparePlan(f.ctx,
      { ...GOOD, key: 'forged' }).files));
    fs.copyFileSync(
      path.join(f.dir, '.scopegrain/state/plan-ownership/rel-1.json'),
      path.join(f.dir, '.scopegrain/state/plan-ownership/forged.json'));
    assert.throws(() => f.store.get('forged'),
      (e) => e.code === 'OWNED_PLAN_MALFORMED');
    // Sidecar naming a nonexistent operation: fail closed.
    const fake = readJson(f.dir,
      '.scopegrain/state/plan-ownership/rel-1.json');
    fake.recordId = 'forged';
    fake.operations = [crypto.randomUUID()];
    fake.operationId = fake.operations[0];
    writeJson(f.dir, '.scopegrain/state/plan-ownership/forged.json', fake);
    assert.throws(() => f.store.get('forged'),
      (e) => ['JOURNAL_NOT_FOUND', 'OWNED_PLAN_MALFORMED',
        'OWNED_PLAN_NOT_COMMITTED'].includes(e.code));
    // Raw non-journal edit of the plan doc: detected as changed source.
    const doc = getPlan(f.ctx, 'rel-1');
    writeJson(f.dir, 'docs/agent/plans/rel-1.json',
      { ...doc, title: 'Foreign write' });
    assert.throws(() => f.store.get('rel-1'),
      (e) => e.code === 'OWNED_PLAN_SOURCE_CHANGED');
    // A stale sidecar file (rolled back bytes) is equally detected.
    writeJson(f.dir, 'docs/agent/plans/rel-1.json', doc);
    const sidecar = readJson(f.dir,
      '.scopegrain/state/plan-ownership/rel-1.json');
    writeJson(f.dir, '.scopegrain/state/plan-ownership/rel-1.json',
      { ...sidecar, sourceRevision: 9 });
    assert.throws(() => f.store.get('rel-1'),
      (e) => ['OWNED_PLAN_MALFORMED', 'JOURNAL_NOT_FOUND',
        'OWNED_PLAN_NOT_COMMITTED'].includes(e.code));
  } finally { cleanup(f.dir); }
});

test('scope is all-of and immutable: narrow grants cannot read or update', () => {
  const f = fixture();
  try {
    const narrow = createOwnedPlanStore(f.ctx, { areaIds: [f.a] });
    assert.throws(() => narrow.create({ areaIds: [f.a, f.b], plan: GOOD }),
      (e) => e.code === 'SCOPE_DENIED');
    f.store.create({ areaIds: [f.a, f.b], plan: GOOD });
    assert.throws(() => narrow.get('rel-1'),
      (e) => e.code === 'SCOPE_DENIED');
    const doc = getPlan(f.ctx, 'rel-1');
    assert.throws(() => narrow.update({ key: 'rel-1', expectedRevision: 0,
      plan: { ...doc, title: 'denied' } }),
      (e) => e.code === 'SCOPE_DENIED');
  } finally { cleanup(f.dir); }
});

test('uncertain receipt: apply failure preserves the prepared operation', () => {
  const f = fixture();
  const open = fs.openSync;
  const planAbs = path.join(f.dir, 'docs', 'agent', 'plans', 'rel-1.json');
  try {
    fs.openSync = function (file, flags, ...args) {
      // applyPlan stages via an exclusive `<dest>.*` temp; both paths fail.
      if ((String(file) === planAbs
          || String(file).startsWith(`${planAbs}.`)) && flags === 'wx') {
        const error = new Error('fixture apply failure');
        error.code = 'EIO';
        throw error;
      }
      return open.call(this, file, flags, ...args);
    };
    const created = f.store.create({ areaIds: [f.a], plan: GOOD });
    fs.openSync = open;
    assert.equal(created.mode, 'applied');
    assert.equal(created.ownershipConfirmed, false);
    assert.equal(created.journal.status, 'unconfirmed');
    assert.equal(created.journal.journalState, 'prepared');
    assert.equal(created.journal.pendingMemory, true);
    assert.ok(created.journal.cause);
    const loaded = getJournalOperation(f.bound, created.journal.operationId);
    assert.equal(loaded.state, 'prepared');
    // No sidecar was applied: the record cannot be proven.
    assert.throws(() => f.store.get('rel-1'),
      (e) => e.code === 'OWNED_PLAN_NOT_FOUND');
    // The journal blocks further writes until explicit recovery.
    assert.throws(() => f.store.create({ areaIds: [f.a],
      plan: { ...GOOD, key: 'rel-2' } }),
      (e) => e.code === 'JOURNAL_RECOVERY_REQUIRED');
    const done = recoverJournalOperation(f.bound, created.journal.operationId, {
      action: 'abandon-prepared',
      expectedIntentDigest: loaded.intentDigest,
      reason: 'fixture cleanup decision',
    });
    assert.equal(done.state, 'abandoned');
    const retry = f.store.create({ areaIds: [f.a],
      plan: { ...GOOD, key: 'rel-2' } });
    assert.equal(retry.ownershipConfirmed, true);
  } finally { fs.openSync = open; cleanup(f.dir); }
});

const MIRROR_REL = 'docs/agent/plans/.members/rel-1.json';

// Task 324 (1)/(6): an uncertain create receipt (apply failure, journal
// left prepared) must retire the membership mirror WITH the attempt: after
// abandon-prepared no orphan mirror may keep blocking the member tasks.
test('uncertain create cleans the mirror; abandon unblocks its members', () => {
  const f = fixture();
  const open = fs.openSync;
  const planAbs = path.join(f.dir, 'docs', 'agent', 'plans', 'rel-1.json');
  try {
    fs.openSync = function (file, flags, ...args) {
      if ((String(file) === planAbs
          || String(file).startsWith(`${planAbs}.`)) && flags === 'wx') {
        const error = new Error('fixture apply failure');
        error.code = 'EIO';
        throw error;
      }
      return open.call(this, file, flags, ...args);
    };
    const created = f.store.create({ areaIds: [f.a], plan: GOOD });
    fs.openSync = open;
    assert.equal(created.ownershipConfirmed, false);
    assert.equal(created.journal.journalState, 'prepared');
    // The mirror is bound to the confirmed state: unconfirmed receipt,
    // no mirror left behind.
    assert.ok(!exists(f.dir, MIRROR_REL));
    const loaded = getJournalOperation(f.bound, created.journal.operationId);
    const done = recoverJournalOperation(f.bound, created.journal.operationId, {
      action: 'abandon-prepared',
      expectedIntentDigest: loaded.intentDigest,
      reason: 'fixture cleanup decision',
    });
    assert.equal(done.state, 'abandoned');
    // No plan, no mirror: the would-be members resolve to no membership
    // instead of a permanent PLAN_GOVERNANCE_MISSING block.
    const memberId = created.record.tasks[0].id;
    assert.deepEqual(planMembershipsForTask(f.ctx, memberId), []);
  } finally { fs.openSync = open; cleanup(f.dir); }
});

// Task 324 (5): if retiring the mirror on an uncertain receipt fails, the
// degradation is declared on the result instead of swallowed silently.
test('failed mirror cleanup on uncertain create is declared', () => {
  const f = fixture();
  const open = fs.openSync;
  const rmSync = fs.rmSync;
  const planAbs = path.join(f.dir, 'docs', 'agent', 'plans', 'rel-1.json');
  try {
    fs.openSync = function (file, flags, ...args) {
      if ((String(file) === planAbs
          || String(file).startsWith(`${planAbs}.`)) && flags === 'wx') {
        const error = new Error('fixture apply failure');
        error.code = 'EIO';
        throw error;
      }
      return open.call(this, file, flags, ...args);
    };
    fs.rmSync = function (file, ...args) {
      if (String(file).includes('.members')) {
        const error = new Error('fixture mirror rm failure');
        error.code = 'EIO';
        throw error;
      }
      return rmSync.call(this, file, ...args);
    };
    const created = f.store.create({ areaIds: [f.a], plan: GOOD });
    fs.openSync = open;
    fs.rmSync = rmSync;
    assert.equal(created.ownershipConfirmed, false);
    assert.equal(created.mirrorCleanupFailed, true);
    assert.ok(created.journal.warnings.some(
      (w) => w.code === 'PLAN_MIRROR_CLEANUP_FAILED'));
    // The orphan mirror is still there: the declaration is the signal,
    // the operator retires it deliberately.
    assert.ok(exists(f.dir, MIRROR_REL));
  } finally {
    fs.openSync = open; fs.rmSync = rmSync; cleanup(f.dir);
  }
});

// Task 324 (2): update refreshes the mirror, so a member added after
// creation stays protected if the plan document later disappears.
test('update refreshes the mirror: added member stays protected', () => {
  const f = fixture();
  try {
    f.store.create({ areaIds: [f.a], plan: GOOD });
    const extra = createTask(f.ctx, {
      title: 'Extra', contract: 'c', authorContext: 'ctx-a', scope: [] });
    const doc = getPlan(f.ctx, 'rel-1');
    const grown = { ...doc, title: 'Release 1.1',
      tasks: [...doc.tasks.map((t) => t.key === 'api'
        ? { ...t, dependsOn: [] } : t),
        { key: 'extra', id: extra.id, dependsOn: ['base'] }] };
    const upd = f.store.update({
      key: 'rel-1', expectedRevision: 0, plan: grown });
    assert.equal(upd.mode, 'applied');
    assert.equal(upd.updateConfirmed, true);
    const mirror = readJson(f.dir, MIRROR_REL);
    assert.deepEqual(mirror.members.map((m) => m.key),
      ['base', 'api', 'extra']);
    assert.equal(mirror.members.find((m) => m.key === 'extra').id, extra.id);
    assert.deepEqual(mirror.members.find((m) => m.key === 'api').dependsOn,
      []);
    // Deleting the plan document now fails closed for the LATE member too.
    fs.rmSync(path.join(f.dir, 'docs/agent/plans/rel-1.json'));
    assert.throws(() => planMembershipsForTask(f.ctx, extra.id),
      (e) => e.code === 'PLAN_GOVERNANCE_MISSING');
  } finally { cleanup(f.dir); }
});

// Task 324 (2)/(5): a failed mirror refresh after a confirmed update does
// not fail the committed update; it is declared as degradation.
test('failed mirror refresh on confirmed update is declared, update stands', () => {
  const f = fixture();
  const writeFileSync = fs.writeFileSync;
  try {
    f.store.create({ areaIds: [f.a], plan: GOOD });
    const doc = getPlan(f.ctx, 'rel-1');
    fs.writeFileSync = function (file, ...args) {
      if (String(file).includes('.members')) {
        const error = new Error('fixture mirror write failure');
        error.code = 'EIO';
        throw error;
      }
      return writeFileSync.call(this, file, ...args);
    };
    let upd;
    try {
      upd = f.store.update({ key: 'rel-1', expectedRevision: 0,
        plan: { ...doc, title: 'Release 1.1' } });
    } finally { fs.writeFileSync = writeFileSync; }
    assert.equal(upd.mode, 'applied');
    assert.equal(upd.updateConfirmed, true);
    assert.equal(upd.mirrorRefreshFailed, true);
    assert.ok(upd.journal.warnings.some(
      (w) => w.code === 'PLAN_MIRROR_REFRESH_FAILED'));
    // The committed update stands; the mirror keeps its previous content.
    assert.equal(f.store.get('rel-1').record.title, 'Release 1.1');
    const mirror = readJson(f.dir, MIRROR_REL);
    assert.deepEqual(mirror.members.map((m) => m.key), ['base', 'api']);
  } finally { fs.writeFileSync = writeFileSync; cleanup(f.dir); }
});

test('V2 formal plan: coverage and member refs enforced on update', () => {
  const f = fixture();
  try {
    const { input } = formalFixture(f);
    const created = f.store.create({ areaIds: [f.a], plan: input });
    assert.equal(created.ownershipConfirmed, true);
    const doc = getPlan(f.ctx, 'v2-plan');
    // Removing the only member breaks scenario coverage: rejected.
    const hollow = { ...doc, tasks: [] };
    assert.throws(() => f.store.update({ key: 'v2-plan',
      expectedRevision: 0, plan: hollow }),
      (e) => ['PLAN_MALFORMED', 'INVALID_PLAN',
        'INVALID_OWNED_PLAN_INPUT'].includes(e.code));
    // A member without matching formal refs is rejected.
    const light = createTask(f.ctx, {
      title: 'Light task', contract: 'c', authorContext: 'ctx-a', scope: [] });
    const alien = { ...doc,
      tasks: [...doc.tasks,
        { key: 'alien', id: light.id, dependsOn: [] }] };
    assert.throws(() => f.store.update({ key: 'v2-plan',
      expectedRevision: 0, plan: alien }),
      (e) => e.code === 'PLAN_MEMBERSHIP_INVALID');
    // A member that exists but was not created for this plan key fails too.
    const t2 = createTask(f.ctx, {
      title: 'Other formal', contract: 'c', authorContext: 'ctx-a',
      scope: ['src/a'], specId: input.specId, designId: input.designId,
      scenarioRefs: [{ requirementId: 'R1', scenarioId: 'S1' }] });
    const wrongPlan = { ...doc,
      tasks: [...doc.tasks, { key: 't2', id: t2.id, dependsOn: [] }] };
    assert.throws(() => f.store.update({ key: 'v2-plan',
      expectedRevision: 0, plan: wrongPlan }),
      (e) => e.code === 'PLAN_MEMBERSHIP_INVALID');
  } finally { cleanup(f.dir); }
});

// B2: a formal plan that also carries V3 keys stores schemaVersion 3.
// Before the fix, validateNextPlanDoc gated member-refs revalidation and
// scenario coverage on schemaVersion === 2 — a V3 formal plan skipped the
// entire block and accepted corrupting updates a V2 twin would reject.
test('V3 formal plan: same coverage and member refs enforced on update', () => {
  const f = fixture();
  try {
    const { input } = formalFixture(f);
    const created = f.store.create({ areaIds: [f.a],
      plan: { ...input, triage: null, appetite: null, cynefin: 'clear',
        riskRegister: null, premortem: null, stopConditions: null,
        budget: null } });
    assert.equal(created.ownershipConfirmed, true);
    const doc = getPlan(f.ctx, 'v2-plan');
    assert.equal(doc.schemaVersion, 3);
    // Success vertex first: a legit update (title, members intact) must
    // apply — re-emission preserves per-member triage/triageReason.
    const titled = f.store.update({ key: 'v2-plan',
      expectedRevision: 0, plan: { ...doc, title: 'V3 plan v2' } });
    assert.equal(titled.mode, 'applied');
    assert.equal(titled.sourceRevision, 1);
    assert.equal(getPlan(f.ctx, 'v2-plan').tasks[0].triage, null);
    // Removing the only member breaks scenario coverage: rejected.
    const hollow = { ...doc, tasks: [] };
    assert.throws(() => f.store.update({ key: 'v2-plan',
      expectedRevision: 1, plan: hollow }),
      (e) => ['PLAN_MALFORMED', 'INVALID_PLAN',
        'INVALID_OWNED_PLAN_INPUT'].includes(e.code));
    // A member without matching formal refs is rejected.
    const light = createTask(f.ctx, {
      title: 'Light task', contract: 'c', authorContext: 'ctx-a', scope: [] });
    const alien = { ...doc,
      tasks: [...doc.tasks,
        { key: 'alien', id: light.id, dependsOn: [],
          triage: null, triageReason: null }] };
    assert.throws(() => f.store.update({ key: 'v2-plan',
      expectedRevision: 1, plan: alien }),
      (e) => e.code === 'PLAN_MEMBERSHIP_INVALID');
    // A member that exists but was not created for this plan key fails too.
    const t2 = createTask(f.ctx, {
      title: 'Other formal', contract: 'c', authorContext: 'ctx-a',
      scope: ['src/a'], specId: input.specId, designId: input.designId,
      scenarioRefs: [{ requirementId: 'R1', scenarioId: 'S1' }] });
    const wrongPlan = { ...doc,
      tasks: [...doc.tasks, { key: 't2', id: t2.id, dependsOn: [],
        triage: null, triageReason: null }] };
    assert.throws(() => f.store.update({ key: 'v2-plan',
      expectedRevision: 1, plan: wrongPlan }),
      (e) => e.code === 'PLAN_MEMBERSHIP_INVALID');
  } finally { cleanup(f.dir); }
});

// Same re-emission bug hit informal V3 plans (no formal pair): any
// update died in validatePlanShape before the CAS write.
test('informal V3 plan update applies and preserves member triage', () => {
  const f = fixture();
  try {
    f.store.create({ areaIds: [f.a], plan: { ...GOOD,
      triage: { base: { decision: 'do', reason: 'seeded' } },
      appetite: null, cynefin: null, riskRegister: null, premortem: null,
      stopConditions: null, budget: null } });
    const doc = getPlan(f.ctx, 'rel-1');
    assert.equal(doc.schemaVersion, 3);
    const upd = f.store.update({ key: 'rel-1', expectedRevision: 0,
      plan: { ...doc, title: 'Release 1.1' } });
    assert.equal(upd.mode, 'applied');
    assert.equal(upd.sourceRevision, 1);
    const after = getPlan(f.ctx, 'rel-1');
    assert.equal(after.title, 'Release 1.1');
    assert.equal(after.triage.base.decision, 'do');
    assert.equal(after.tasks[0].triage, null);
  } finally { cleanup(f.dir); }
});

test('get validates ids and stays structural-only for readiness', () => {
  const f = fixture();
  try {
    for (const bad of ['', 'Bad Key', 'a/b', null, 7]) {
      assert.throws(() => f.store.get(bad),
        (e) => e.code === 'INVALID_OWNED_PLAN_INPUT');
    }
    assert.throws(() => f.store.get('missing'),
      (e) => e.code === 'OWNED_PLAN_NOT_FOUND');
    for (const bad of [
      {}, { key: 'rel-1' },
      { key: 'rel-1', expectedRevision: 0 },
      { key: 'rel-1', expectedRevision: 0, plan: {}, extra: 1 },
    ]) {
      assert.throws(() => f.store.update(bad),
        (e) => e.code === 'INVALID_OWNED_PLAN_INPUT');
    }
  } finally { cleanup(f.dir); }
});

function op_plan_event(operationId, bound) {
  const op = getJournalOperation(bound, operationId);
  return op.intent.events.find((e) => e.sourceKind === 'plan');
}

test('update events carry CAS fields and chain to the create op', () => {
  const f = fixture();
  try {
    const created = f.store.create({ areaIds: [f.a], plan: GOOD });
    const doc = getPlan(f.ctx, 'rel-1');
    const upd = f.store.update({ key: 'rel-1', expectedRevision: 0,
      plan: { ...doc, title: 'v1' } });
    const createdOp = getJournalOperation(f.bound, created.journal.operationId);
    const updateOp = getJournalOperation(f.bound, upd.journal.operationId);
    assert.equal(updateOp.intent.events[0].journalSequence, 3);
    assert.equal(updateOp.intent.events[1].journalSequence, 4);
    const planUpdate = updateOp.intent.events
      .find((e) => e.sourceKind === 'plan');
    const createEvent = createdOp.intent.events
      .find((e) => e.sourceKind === 'plan');
    assert.equal(planUpdate.previousHash, createEvent.sourceHash);
    const { event } = getJournalEvent(f.bound, upd.journal.operationId,
      planUpdate.eventId);
    assert.equal(event.operation, 'update');
  } finally { cleanup(f.dir); }
});

// Regression: concludePlan used to read the conclusion record before
// acquiring the lock, so a writer that landed in that window was
// overwritten and its revision was reused. The read now happens inside
// the lock; both conclusions must survive and the revision must advance.
test('concludePlan re-reads under the lock: no lost conclusion', () => {
  const f = fixture();
  const open = fs.openSync;
  try {
    f.store.create({ areaIds: [f.a], plan: GOOD });
    const [base, api] = getPlan(f.ctx, 'rel-1').tasks.map((t) => t.id);
    seedState(f, getTask(f.ctx, base), 'CLOSE', null);
    let inner = null;
    let armed = true;
    fs.openSync = function (file, flags, ...args) {
      const target = String(file);
      if (armed && flags === 'wx' && target.endsWith('.lock')
          && target.includes('plan-conclusions')) {
        armed = false;
        // A second writer completes between the outer snapshot and the
        // outer lock acquisition.
        seedState(f, getTask(f.ctx, api), 'CLOSE', null);
        inner = concludePlan(f.ctx, 'rel-1', { apply: true });
      }
      return open.call(this, file, flags, ...args);
    };
    let outer;
    try {
      // api was still PLAN in the outer snapshot, hence --partial.
      outer = concludePlan(f.ctx, 'rel-1', { apply: true, partial: true });
    } finally { fs.openSync = open; }
    assert.equal(inner.mode, 'applied');
    assert.equal(inner.wrote.outcomes, 2);
    assert.equal(outer.mode, 'applied');
    // The outer writer must see the members already logged by the inner.
    assert.equal(outer.wrote.outcomes, 0);
    assert.notEqual(outer.digest, inner.digest);
    const rec = readJson(f.dir,
      '.scopegrain/state/plan-conclusions/rel-1.json');
    assert.equal(rec.revision, 1);
    assert.equal(rec.conclusions.length, 2);
    assert.deepEqual(rec.conclusions.map((c) => c.digest),
      [inner.digest, outer.digest]);
    assert.equal(rec.conclusions[0].partial, false);
    assert.equal(rec.conclusions[1].partial, true);
    const outs = readWorklog(f.ctx, 'outcomes', { tail: 20 }).entries;
    assert.equal(outs.length, 2);
    assert.deepEqual(outs.map((o) => o.taskId).sort(), [api, base].sort());
  } finally { cleanup(f.dir); }
});

// The idempotency check moved under the lock; same digest must stay a
// noop and must not bump the revision.
test('concludePlan stays idempotent through the lock re-read', () => {
  const f = fixture();
  try {
    f.store.create({ areaIds: [f.a], plan: GOOD });
    const [base, api] = getPlan(f.ctx, 'rel-1').tasks.map((t) => t.id);
    seedState(f, getTask(f.ctx, base), 'CLOSE', null);
    seedState(f, getTask(f.ctx, api), 'CLOSE', null);
    const first = concludePlan(f.ctx, 'rel-1', { apply: true });
    assert.equal(first.mode, 'applied');
    assert.equal(first.wrote.outcomes, 2);
    const second = concludePlan(f.ctx, 'rel-1', { apply: true });
    assert.equal(second.mode, 'noop');
    assert.equal(second.wrote.outcomes, 0);
    assert.equal(second.summary.status, 'completed');
    const rec = readJson(f.dir,
      '.scopegrain/state/plan-conclusions/rel-1.json');
    assert.equal(rec.revision, 0);
    assert.equal(rec.conclusions.length, 1);
    assert.equal(readWorklog(f.ctx, 'outcomes', { tail: 20 }).entries.length,
      2);
  } finally { cleanup(f.dir); }
});

// A truncated goals window cannot prove absence: resolving a goal id
// against it would answer INVALID_ID for a goal that is right there in
// the window, so the rollup fails closed instead.
test('goalRollup fails closed on a truncated goals window', () => {
  const f = fixture();
  try {
    const goal = createGoal(f.ctx, { title: 'Objective' });
    const mem = f.ctx.config.paths.memory;
    // Goals are latest-per-id: the 1000-line cap no longer amputates them
    // (BC-CORE-005) and a normally rotated archive segment does not either
    // (BC-CORE-004); only a foreign file past cap + one maximum line
    // truncates. The goal goes first so the padding pushes it out.
    const padLine = JSON.stringify({ note: 'x'.repeat(1024) });
    const pad = Array.from(
      { length: Math.ceil(
        (loadLimits().maxDocumentBytes + 16 * 1024) / padLine.length) + 5 },
      () => padLine);
    writeFile(f.dir, `${mem}/goals.jsonl`,
      `${[JSON.stringify(goal), ...pad].join('\n')}\n`);
    assert.throws(() => goalRollup(f.ctx, goal.id),
      (e) => e.code === 'GOAL_LOG_TRUNCATED');
  } finally { cleanup(f.dir); }
});
