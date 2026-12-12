// SPDX-License-Identifier: Apache-2.0
// Plan direction layer: declared waves/lanes, residual provenance,
// owner-decision escalation annotations and plan-level governance contracts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import {
  concludePlan, createOwnedPlanStore, getPlan, nextPlanTasks,
  planWaveReadiness, preparePlan, previewPlan,
} from '../src/core/plans.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { run } from '../src/cli.mjs';
import {
  VALID_ANSWERS, cleanup, fakeIO, makeTempDir, readJson, writeJson,
} from './helpers.mjs';

const AUTH_ID = 'a'.repeat(64);

function fixture() {
  const dir = makeTempDir('plans-direction');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  return { dir, ctx: resolveContext({ project: dir }) };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function applyFixture(dir, ctx, input) {
  const prepared = preparePlan(ctx, input);
  applyPlan(dir, preflightPlan(dir, prepared.files));
  return prepared;
}

const DIRECTION_PLAN = {
  key: 'dir-1',
  title: 'Directional release',
  authorContext: 'direction-tests',
  waveOrder: ['W15', 'W16', 'W17'],
  aggregateRisk: {
    level: 'high',
    rationale: 'interacting migration and rollback risks compound',
    assessedAt: '2026-11-26',
    assessedBy: 'owner',
  },
  closeContract: {
    appliesTo: 'all-members',
    verification: 'required',
    review: 'owner-waiver-allowed',
    outcome: 'required',
    requirements: ['verification evidence linked', 'rollback note recorded'],
    notes: 'same close bar for every member',
  },
  standingAuthorizations: [{
    id: 'auth-main',
    actor: 'owner',
    reference: 'owner session 2026-11-26',
    approvalId: AUTH_ID.toUpperCase(),
    scope: 'plan',
    issuedAt: '2026-11-26',
    expiresAt: '2026-12-31',
    note: 'standing authorization for bounded release work',
  }],
  tasks: [
    { key: 'base', title: 'Base schema', contract: 'c', scope: [],
      dependsOn: [], wave: 'W15', lane: 'backend',
      origin: { kind: 'original' } },
    { key: 'api', title: 'API migration', contract: 'c', scope: [],
      dependsOn: ['base'], wave: 'W16', lane: 'backend',
      origin: { kind: 'original' },
      blocking: {
        class: 'owner-decision',
        reason: 'Gate D design decision required',
        since: '2026-11-26',
        decisionRef: 'decision-gate-d',
      } },
    { key: 'docs', title: 'Operator docs', contract: 'c', scope: [],
      dependsOn: ['base'], wave: 'W16', lane: 'docs',
      origin: { kind: 'original' } },
    { key: 'residual', title: 'Residual index repair', contract: 'c',
      scope: [], dependsOn: ['api'], wave: 'W17', lane: 'backend',
      origin: {
        kind: 'residual',
        cause: 'corrupt legacy index discovered during execution',
        discoveredAt: '2026-11-26',
      } },
    { key: 'misc', title: 'Unassigned cleanup', contract: 'c', scope: [],
      dependsOn: [] },
  ],
};

test('direction metadata persists as additive V3 plan/member fields', () => {
  const { dir, ctx } = fixture();
  try {
    const prepared = applyFixture(dir, ctx, DIRECTION_PLAN);
    assert.equal(prepared.plan.schemaVersion, 3);
    const plan = getPlan(ctx, 'dir-1');
    assert.deepEqual(plan.waveOrder, ['W15', 'W16', 'W17']);
    assert.equal(plan.aggregateRisk.level, 'high');
    assert.equal(plan.closeContract.verification, 'required');
    assert.equal(plan.standingAuthorizations[0].approvalId, AUTH_ID);
    assert.equal(plan.standingAuthorizations[0].scope, 'plan');
    const byKey = Object.fromEntries(plan.tasks.map((t) => [t.key, t]));
    assert.equal(byKey.base.wave, 'W15');
    assert.equal(byKey.base.origin.kind, 'original');
    assert.equal(byKey.api.blocking.class, 'owner-decision');
    assert.equal(byKey.api.blocking.status, 'pending');
    assert.equal(byKey.residual.origin.kind, 'residual');
    assert.equal(byKey.residual.origin.cause,
      'corrupt legacy index discovered during execution');
    // V3 member entries emit explicit null defaults for undeclared fields.
    assert.equal(byKey.misc.wave, null);
    assert.equal(byKey.misc.lane, null);
    assert.equal(byKey.misc.origin, null);
    assert.equal(byKey.misc.blocking, null);
  } finally { cleanup(dir); }
});

test('declared-wave readiness complements the derived DAG schedule', async () => {
  const { dir, ctx } = fixture();
  try {
    applyFixture(dir, ctx, DIRECTION_PLAN);
    const view = planWaveReadiness(ctx, 'dir-1');
    assert.equal(view.schemaVersion, 1);
    assert.equal(view.declared.semantics,
      'declared-cohorts-complement-derived-dag-waves');
    assert.deepEqual(view.declared.ordering, ['W15', 'W16', 'W17']);
    const waves = Object.fromEntries(
      view.declared.waves.map((w) => [w.wave, w]));
    assert.deepEqual(waves.W15.counts, {
      total: 1, ready: 1, blocked: 0, active: 0, closed: 0, triaged: 0,
      abandoned: 0, residual: 0, ownerDecision: 0,
    });
    assert.equal(waves.W16.counts.total, 2);
    assert.equal(waves.W16.counts.blocked, 2);
    assert.equal(waves.W16.counts.ownerDecision, 1);
    assert.equal(waves.W17.counts.residual, 1);
    assert.deepEqual(view.declared.unassigned.tasks.map((t) => t.key), ['misc']);
    const w16lanes = Object.fromEntries(
      waves.W16.lanes.map((lane) => [lane.lane, lane]));
    assert.equal(w16lanes.backend.laneMode, 'serial-within-lane');
    assert.deepEqual(w16lanes.backend.tasks, ['api']);
    assert.deepEqual(w16lanes.docs.tasks, ['docs']);
    // Derived waves remain dependency-depth waves even when declared cohorts
    // group the work differently.
    assert.deepEqual(view.derived.waves.map((w) => w.tasks.map((t) => t.key)), [
      ['base', 'misc'], ['api', 'docs'], ['residual'],
    ]);
    const derivedLane = view.derived.waves[1].lanes.find(
      (lane) => lane.lane === 'backend');
    assert.equal(derivedLane.laneMode, 'serial-within-lane');
    assert.equal(view.derived.waves[1].laneParallelWidth, 2);
    const sameLane = clone(DIRECTION_PLAN);
    sameLane.key = 'dir-same-lane';
    sameLane.tasks[2].lane = 'backend';
    applyFixture(dir, ctx, sameLane);
    const narrowed = planWaveReadiness(ctx, 'dir-same-lane');
    assert.equal(narrowed.derived.waves[1].parallel, true); // DAG-free members
    assert.equal(narrowed.derived.waves[1].laneParallelWidth, 1); // lane cap
    // Existing read surfaces carry the annotations without changing status.
    const next = Object.fromEntries(
      nextPlanTasks(ctx, 'dir-1').map((t) => [t.key, t]));
    assert.equal(next.api.status, 'blocked');
    assert.equal(next.api.blocking.class, 'owner-decision');
    assert.equal(next.residual.origin.kind, 'residual');
    const wavesIO = fakeIO();
    const wavesCode = await run(
      ['plan', 'next', 'dir-1', '--waves', '--project', dir], wavesIO);
    assert.equal(wavesCode, 0);
    const cli = JSON.parse(wavesIO.out.stdout[0]);
    assert.equal(cli.declared.ordering[0], 'W15');
    assert.equal(cli.derived.waves.length, 3);
    const legacyIO = fakeIO();
    const legacyCode = await run(
      ['plan', 'next', 'dir-1', '--project', dir], legacyIO);
    assert.equal(legacyCode, 0);
    const legacy = JSON.parse(legacyIO.out.stdout[0]);
    assert.ok(Array.isArray(legacy.tasks));
    assert.equal(legacy.declared, undefined);
  } finally { cleanup(dir); }
});

test('owner-decision escalation is visible in preview without task dispositions', () => {
  const { dir, ctx } = fixture();
  try {
    applyFixture(dir, ctx, DIRECTION_PLAN);
    const preview = previewPlan(ctx, 'dir-1');
    const escalation = preview.orderingRisks.find(
      (r) => r.kind === 'owner-decision' && r.member === 'api');
    assert.equal(escalation.reason, 'Gate D design decision required');
    assert.equal(escalation.decisionRef, 'decision-gate-d');
    assert.equal(preview.waveReadiness.counts.ownerDecision, 1);
    assert.equal(preview.governance.aggregateRisk.level, 'high');
    assert.equal(preview.governance.closeContract.review,
      'owner-waiver-allowed');
    assert.equal(preview.governance.standingAuthorizations[0].id, 'auth-main');
    assert.match(preview.governance.enforcement, /transition-and-approval/);
    // Resolved owner decisions remain auditable but leave the pending-risk view.
    const resolved = clone(DIRECTION_PLAN);
    resolved.key = 'dir-resolved';
    resolved.tasks[1].blocking.status = 'resolved';
    resolved.tasks[1].blocking.resolution = 'owner chose design option B';
    applyFixture(dir, ctx, resolved);
    assert.equal(previewPlan(ctx, 'dir-resolved').orderingRisks.some(
      (r) => r.kind === 'owner-decision'), false);
  } finally { cleanup(dir); }
});

test('wave input validation enforces declared order and DAG consistency', () => {
  const { dir, ctx } = fixture();
  try {
    const bad = (mut, code = 'INVALID_PLAN') => {
      const p = clone(DIRECTION_PLAN);
      mut(p);
      assert.throws(() => preparePlan(ctx, p), (e) => e.code === code);
    };
    bad((p) => { delete p.waveOrder; });
    bad((p) => { p.waveOrder = ['W15', 'W15', 'W17']; });
    bad((p) => { p.waveOrder = []; });
    bad((p) => { p.waveOrder = ['bad wave', 'W16', 'W17']; });
    bad((p) => { p.tasks[0].wave = 'W99'; });
    // A dependency may not sit in the same or a later declared cohort.
    bad((p) => { p.tasks[1].wave = 'W15'; });
    bad((p) => { p.tasks[0].wave = 'W16'; });
    // Transitive dependencies count even when the intermediate member is
    // unassigned: otherwise two endpoints could share a cohort while the
    // DAG still forces one to finish before the other.
    bad((p) => {
      p.tasks[4].dependsOn = ['base']; // misc becomes the unassigned middle
      p.tasks[1].dependsOn = ['misc'];
      p.tasks[1].wave = 'W15';
    });
    bad((p) => { p.tasks[0].lane = 'bad lane'; });
    bad((p) => { p.tasks[0].wave = ''; });
    // Direction-only member annotations unambiguously upgrade a plan to V3;
    // wave assignments still require waveOrder, but origin-only input does not.
    const originOnly = {
      key: 'origin-only', title: 'Origin only', authorContext: 'ctx',
      tasks: [{ key: 'a', title: 'A', contract: 'c', dependsOn: [],
        origin: { kind: 'original' } }],
    };
    const prepared = preparePlan(ctx, originOnly);
    assert.equal(prepared.plan.schemaVersion, 3);
    assert.equal(prepared.plan.waveOrder, null);
    assert.equal(prepared.plan.aggregateRisk, null);
    assert.equal(prepared.plan.closeContract, null);
    assert.equal(prepared.plan.standingAuthorizations, null);
    assert.equal(prepared.plan.tasks[0].origin.kind, 'original');
  } finally { cleanup(dir); }
});

test('residual and owner-decision validators reject ambiguous shapes', () => {
  const { dir, ctx } = fixture();
  try {
    const bad = (mut, code = 'INVALID_PLAN') => {
      const p = clone(DIRECTION_PLAN);
      mut(p);
      assert.throws(() => preparePlan(ctx, p), (e) => e.code === code);
    };
    bad((p) => { p.tasks[3].origin.cause = ''; });
    bad((p) => { delete p.tasks[3].origin.discoveredAt; });
    bad((p) => { p.tasks[3].origin.discoveredAt = '26/11/2026'; });
    bad((p) => { p.tasks[0].origin = { kind: 'original', cause: 'late' }; });
    bad((p) => { p.tasks[0].origin = { kind: 'unknown' }; });
    bad((p) => { p.tasks[0].origin = { kind: 'residual', extra: true }; },
      'UNKNOWN_KEY');
    bad((p) => { p.tasks[1].blocking.class = 'technical'; });
    bad((p) => { p.tasks[1].blocking.reason = ''; });
    bad((p) => { p.tasks[1].blocking.status = 'waiting'; });
    bad((p) => { p.tasks[1].blocking.resolution = 'premature'; });
    bad((p) => {
      p.tasks[1].blocking.status = 'resolved';
      delete p.tasks[1].blocking.resolution;
    });
    bad((p) => { p.tasks[1].blocking.since = 'yesterday'; });
    bad((p) => { p.tasks[1].blocking = { class: 'owner-decision', reason: 'x', extra: 1 }; },
      'UNKNOWN_KEY');
  } finally { cleanup(dir); }
});

test('plan governance validators reject malformed risk, close and auth shapes', () => {
  const { dir, ctx } = fixture();
  try {
    const bad = (mut, code = 'INVALID_PLAN') => {
      const p = clone(DIRECTION_PLAN);
      mut(p);
      assert.throws(() => preparePlan(ctx, p), (e) => e.code === code);
    };
    bad((p) => { p.aggregateRisk.level = 'extreme'; });
    bad((p) => { p.aggregateRisk.rationale = ''; });
    bad((p) => { p.aggregateRisk.assessedAt = '11/26/2026'; });
    bad((p) => { p.aggregateRisk.extra = true; }, 'UNKNOWN_KEY');
    bad((p) => { p.closeContract = { appliesTo: 'all-members' }; });
    bad((p) => { p.closeContract.verification = 'mandatory'; });
    bad((p) => { p.closeContract.review = 'self-review'; });
    bad((p) => { p.closeContract.requirements = ['']; });
    bad((p) => { p.closeContract.appliesTo = 'critical-only'; });
    bad((p) => { p.closeContract.extra = true; }, 'UNKNOWN_KEY');
    bad((p) => { p.standingAuthorizations[0].approvalId = 'not-a-digest'; });
    bad((p) => { p.standingAuthorizations[0].scope = 'task'; });
    bad((p) => { p.standingAuthorizations[0].expiresAt = '2026-11-25'; });
    bad((p) => { delete p.standingAuthorizations[0].issuedAt; });
    bad((p) => {
      p.standingAuthorizations.push({ ...p.standingAuthorizations[0] });
    });
    bad((p) => { p.standingAuthorizations[0].extra = true; }, 'UNKNOWN_KEY');
  } finally { cleanup(dir); }
});

test('stored shape revalidates direction metadata instead of trusting disk', () => {
  const { dir, ctx } = fixture();
  try {
    applyFixture(dir, ctx, DIRECTION_PLAN);
    const rel = 'docs/agent/plans/dir-1.json';
    const valid = readJson(dir, rel);
    const badWave = clone(valid);
    badWave.tasks[0].wave = 'W99';
    writeJson(dir, rel, badWave);
    assert.throws(() => getPlan(ctx, 'dir-1'),
      (e) => e.code === 'PLAN_MALFORMED' && /undeclared wave/.test(e.message));
    const badBlocking = clone(valid);
    badBlocking.tasks[1].blocking.status = 'waiting';
    writeJson(dir, rel, badBlocking);
    assert.throws(() => getPlan(ctx, 'dir-1'),
      (e) => e.code === 'PLAN_MALFORMED' && /pending\|resolved/.test(e.message));
    writeJson(dir, rel, valid);
    assert.equal(getPlan(ctx, 'dir-1').key, 'dir-1');
  } finally { cleanup(dir); }
});

test('conclusion preview carries the uniform close contract without enforcing it', () => {
  const { dir, ctx } = fixture();
  try {
    applyFixture(dir, ctx, DIRECTION_PLAN);
    const out = concludePlan(ctx, 'dir-1', { partial: true });
    assert.equal(out.mode, 'preview');
    assert.equal(out.summary.closeContract.verification, 'required');
    assert.deepEqual(out.summary.closeContract.requirements,
      ['verification evidence linked', 'rollback note recorded']);
  } finally { cleanup(dir); }
});

test('owned-plan update round-trips all direction and governance fields', () => {
  const { dir, ctx } = fixture();
  try {
    const ws = prepareWorkspace(ctx, {
      areas: [{ key: 'alpha', name: 'Alpha' }],
    });
    applyPlan(dir, [ws.file]);
    const areaId = ws.workspace.areas[0].id;
    const store = createOwnedPlanStore(ctx, { areaIds: [areaId] });
    const created = store.create({ areaIds: [areaId], plan: DIRECTION_PLAN });
    assert.equal(created.journal.status, 'committed');
    const doc = getPlan(ctx, 'dir-1');
    const updated = store.update({
      key: 'dir-1', expectedRevision: 0,
      plan: { ...doc, title: 'Directional release updated' },
    });
    assert.equal(updated.sourceRevision, 1);
    const got = store.get('dir-1');
    assert.equal(got.record.title, 'Directional release updated');
    assert.deepEqual(got.record.waveOrder, ['W15', 'W16', 'W17']);
    assert.equal(got.record.aggregateRisk.level, 'high');
    assert.equal(got.record.closeContract.outcome, 'required');
    assert.equal(got.record.standingAuthorizations[0].approvalId, AUTH_ID);
    const api = got.record.tasks.find((t) => t.key === 'api');
    assert.equal(api.wave, 'W16');
    assert.equal(api.lane, 'backend');
    assert.equal(api.blocking.decisionRef, 'decision-gate-d');
    const residual = got.record.tasks.find((t) => t.key === 'residual');
    assert.equal(residual.origin.kind, 'residual');
    assert.equal(residual.origin.discoveredAt, '2026-11-26');
  } finally { cleanup(dir); }
});
