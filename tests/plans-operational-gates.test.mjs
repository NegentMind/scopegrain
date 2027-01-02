// SPDX-License-Identifier: Apache-2.0
// Operational integration of plan direction metadata: owner-decision hard
// gates, uniform close contracts, and task-field projection from member specs.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { canonicalDigest, taskStaticProjection } from '../src/core/digests.mjs';
import { prepareArtifact } from '../src/core/artifacts.mjs';
import { prepareOutcomeEvidence } from '../src/core/outcomes.mjs';
import {
  createOwnedPlanStore, getPlan, preparePlan,
} from '../src/core/plans.mjs';
import { getTask } from '../src/core/tasks.mjs';
import { checkMethodology } from '../src/core/methodology.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeJson,
} from './helpers.mjs';
import { approve, assessment } from './methodology-fixtures.mjs';

function fixture(name = 'plans-operational-gates') {
  const dir = makeTempDir(name);
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  return { dir, ctx: resolveContext({ project: dir }) };
}

function applyFixture(dir, ctx, input) {
  const prepared = preparePlan(ctx, input);
  applyPlan(dir, preflightPlan(dir, prepared.files));
  return prepared;
}

function move(ctx, id, to, extra = {}) {
  return transitionTask(ctx, {
    id, to, expectedRevision: getTask(ctx, id).revision, ...extra,
  });
}

function verification() {
  return {
    checks: [{
      command: 'declared-test-command', cwd: '.', status: 'pass',
      evidence: 'synthetic passing attestation for gate tests',
    }],
  };
}

function fresh(task) {
  return {
    mode: 'fresh', reviewer: 'declared-reviewer',
    authorContext: task.authorContext, reviewerContext: 'independent-context',
    verdict: 'approve',
  };
}

function waiver() {
  return {
    mode: 'waived', owner: 'owner', reference: 'waiver-ref',
    reason: 'owner waived review', verdict: 'approve',
  };
}

function oneMemberPlan(key, extra = {}) {
  return {
    key, title: `Plan ${key}`, authorContext: 'gate-tests',
    tasks: [{ key: 'member', title: 'Member', contract: 'C', scope: [] }],
    ...extra,
  };
}

const OWNER_INPUT = {
  key: 'owner-gate', title: 'Owner gate', authorContext: 'gate-tests',
  tasks: [
    { key: 'blocked', title: 'Blocked member', contract: 'C', scope: [],
      blocking: {
        class: 'owner-decision', reason: 'choose the persistence design',
        decisionRef: 'decision-persistence', since: '2026-12-05',
      } },
    { key: 'free', title: 'Free member', contract: 'C', scope: [] },
  ],
};

test('owner-decision blocks every entry into ACT while unannotated members stay unaffected', () => {
  const { dir, ctx } = fixture();
  try {
    const prepared = applyFixture(dir, ctx, OWNER_INPUT);
    const byKey = Object.fromEntries(
      prepared.plan.tasks.map((t) => [t.key, t]));
    assert.throws(() => move(ctx, byKey.blocked.id, 'ACT'), (e) => {
      assert.equal(e.code, 'OWNER_DECISION_REQUIRED');
      assert.equal(e.planKey, 'owner-gate');
      assert.equal(e.memberKey, 'blocked');
      assert.equal(e.decisionRef, 'decision-persistence');
      assert.match(e.message, /owner-gate.*blocked.*decision-persistence/);
      assert.match(e.message, /choose the persistence design/);
      return true;
    });
    assert.equal(getTask(ctx, byKey.blocked.id).state, 'PLAN');
    // Research remains allowed, but it is not a bypass into implementation.
    assert.equal(move(ctx, byKey.blocked.id, 'RESEARCH').state, 'RESEARCH');
    assert.throws(() => move(ctx, byKey.blocked.id, 'ACT'),
      (e) => e.code === 'OWNER_DECISION_REQUIRED');
    assert.equal(move(ctx, byKey.free.id, 'ACT').state, 'ACT');
  } finally { cleanup(dir); }
});

test('resolving the plan blocking record through owned plan metadata update unblocks ACT', () => {
  const { dir, ctx } = fixture();
  try {
    const ws = prepareWorkspace(ctx, {
      areas: [{ key: 'alpha', name: 'Alpha' }],
    });
    applyPlan(dir, [ws.file]);
    const areaId = ws.workspace.areas[0].id;
    const store = createOwnedPlanStore(ctx, { areaIds: [areaId] });
    const input = oneMemberPlan('owner-resolution', {
      tasks: [{ key: 'member', title: 'Member', contract: 'C', scope: [],
        blocking: {
          class: 'owner-decision', reason: 'owner must choose an API shape',
          decisionRef: 'decision-api',
        } }],
    });
    const created = store.create({ areaIds: [areaId], plan: input });
    assert.equal(created.journal.status, 'committed');
    const memberRef = created.record.tasks[0];
    assert.throws(() => move(ctx, memberRef.id, 'ACT'),
      (e) => e.code === 'OWNER_DECISION_REQUIRED');

    const doc = structuredClone(store.get('owner-resolution').record);
    const member = doc.tasks.find((t) => t.key === 'member');
    member.blocking = {
      ...member.blocking,
      status: 'resolved',
      resolution: 'owner selected API option B',
    };
    const updated = store.update({
      key: 'owner-resolution', expectedRevision: 0, plan: doc,
    });
    assert.equal(updated.mode, 'applied');
    assert.equal(move(ctx, memberRef.id, 'ACT').state, 'ACT');
  } finally { cleanup(dir); }
});

test('unreadable plan governance fails closed instead of silently dropping member annotations', () => {
  const { dir, ctx } = fixture();
  try {
    const prepared = applyFixture(dir, ctx, OWNER_INPUT);
    const free = prepared.plan.tasks.find((t) => t.key === 'free');
    fs.mkdirSync(`${dir}/${ctx.config.paths.plans}`, { recursive: true });
    fs.writeFileSync(
      `${dir}/${ctx.config.paths.plans}/corrupt.json`, '{not-json');
    assert.throws(() => move(ctx, free.id, 'ACT'), (e) => {
      assert.equal(e.code, 'PLAN_GOVERNANCE_UNREADABLE');
      assert.match(e.message, /corrupt\.json/);
      assert.ok(Array.isArray(e.malformed));
      return true;
    });
    assert.equal(getTask(ctx, free.id).state, 'PLAN');
  } finally { cleanup(dir); }
});

test('closeContract verification=required blocks forward evaluation until effective verification exists', () => {
  const { dir, ctx } = fixture();
  try {
    const input = oneMemberPlan('close-verification', {
      closeContract: {
        appliesTo: 'all-members', verification: 'required',
        requirements: ['rollback note recorded'],
      },
    });
    const prepared = applyFixture(dir, ctx, input);
    const id = prepared.plan.tasks[0].id;
    move(ctx, id, 'ACT');
    move(ctx, id, 'VERIFY');
    const before = getTask(ctx, id);
    assert.throws(() => move(ctx, id, 'EVALUATE'), (e) => {
      assert.equal(e.code, 'CLOSE_CONTRACT_BLOCKED');
      assert.ok(e.issues.some(
        (i) => i.code === 'CLOSE_CONTRACT_VERIFICATION_REQUIRED'));
      assert.match(e.message, /requirements are declarative/);
      assert.match(e.message, /rollback note recorded/);
      return true;
    });
    assert.equal(getTask(ctx, id).revision, before.revision);
    const evaluated = move(ctx, id, 'EVALUATE', {
      verification: verification(),
    });
    assert.equal(evaluated.state, 'EVALUATE');
    assert.equal(evaluated.verification.checks.length, 1);
  } finally { cleanup(dir); }
});

test('closeContract review=independent-required rejects owner waiver at ACCEPT but accepts fresh review', () => {
  const { dir, ctx } = fixture();
  try {
    const input = oneMemberPlan('close-review', {
      closeContract: {
        appliesTo: 'all-members', review: 'independent-required',
      },
    });
    const prepared = applyFixture(dir, ctx, input);
    const id = prepared.plan.tasks[0].id;
    move(ctx, id, 'ACT');
    move(ctx, id, 'VERIFY');
    move(ctx, id, 'EVALUATE', { verification: verification() });
    move(ctx, id, 'REVIEW');
    assert.throws(() => move(ctx, id, 'ACCEPT', { review: waiver() }), (e) => {
      assert.equal(e.code, 'CLOSE_CONTRACT_BLOCKED');
      assert.ok(e.issues.some(
        (i) => i.code === 'CLOSE_CONTRACT_INDEPENDENT_REVIEW_REQUIRED'));
      assert.match(e.message, /owner waivers do not satisfy/);
      return true;
    });
    const accepted = move(ctx, id, 'ACCEPT', {
      review: fresh(getTask(ctx, id)),
    });
    assert.equal(accepted.state, 'ACCEPT');
    assert.equal(accepted.review.mode, 'fresh');
  } finally { cleanup(dir); }
});

test('closeContract outcome=required requires a typed task-bound report at ACCEPT (not mere existence)', () => {
  const { dir, ctx } = fixture();
  try {
    const input = oneMemberPlan('close-outcome', {
      closeContract: { appliesTo: 'all-members', outcome: 'required' },
      tasks: [{ key: 'member', title: 'Member', contract: 'C', scope: [],
        methodology: assessment() }],
    });
    const prepared = applyFixture(dir, ctx, input);
    const id = prepared.plan.tasks[0].id;
    move(ctx, id, 'ACT');
    move(ctx, id, 'VERIFY');
    move(ctx, id, 'EVALUATE', { verification: verification() });
    move(ctx, id, 'REVIEW');
    const current = getTask(ctx, id);
    assert.throws(() => move(ctx, id, 'ACCEPT', {
      review: fresh(current),
    }), (e) => {
      assert.equal(e.code, 'CLOSE_CONTRACT_BLOCKED');
      assert.ok(e.issues.some(
        (i) => i.code === 'CLOSE_CONTRACT_OUTCOME_REQUIRED'));
      return true;
    });
    const dangling = crypto.randomUUID();
    assert.throws(() => move(ctx, id, 'ACCEPT', {
      verification: { ...current.verification, outcomeEvidenceId: dangling },
      review: fresh(current),
    }), (e) => {
      assert.equal(e.code, 'CLOSE_CONTRACT_BLOCKED');
      assert.ok(e.issues.some(
        (i) => i.code === 'CLOSE_CONTRACT_OUTCOME_INVALID'));
      return true;
    });
    // H-12 red case: a resolvable documentary (V1, untyped, unapproved)
    // report must no longer satisfy outcome=required by mere existence.
    const documentary = prepareArtifact(ctx, 'report', {
      title: 'Documentary outcome', body: 'exists but is not typed outcome evidence',
    });
    applyPlan(dir, [documentary.file]);
    assert.throws(() => move(ctx, id, 'ACCEPT', {
      verification: {
        ...current.verification, outcomeEvidenceId: documentary.artifact.id,
      },
      review: fresh(current),
    }), (e) => {
      assert.equal(e.code, 'CLOSE_CONTRACT_BLOCKED');
      assert.ok(e.issues.some(
        (i) => i.code === 'CLOSE_CONTRACT_OUTCOME_INVALID'));
      assert.match(e.message, /typed V2/);
      return true;
    });
    assert.equal(getTask(ctx, id).state, 'REVIEW');
    // Owner decision 2027-01-01: light outcomes carry explicit null formal
    // bindings. A forged specId/specDigest/designDigest on a light report
    // must still be rejected by the closeContract gate.
    const base = getTask(ctx, id);
    const forged = prepareArtifact(ctx, 'report', {
      title: 'Forged light outcome', body: 'claims formal bindings it cannot have',
    }, { data: {
      schemaVersion: 1, taskId: base.id, taskRevision: base.revision,
      taskDigest: canonicalDigest(taskStaticProjection(base)),
      specId: crypto.randomUUID(),
      specDigest: 'a'.repeat(64), designDigest: 'b'.repeat(64),
      planDigest: null,
      verificationDigest: canonicalDigest({
        checks: base.verification.checks,
        coverage: base.verification.coverage ?? [],
      }),
    } });
    applyPlan(dir, [forged.file]);
    assert.throws(() => move(ctx, id, 'ACCEPT', {
      verification: {
        ...current.verification, outcomeEvidenceId: forged.artifact.id,
      },
      review: fresh(current),
    }), (e) => {
      assert.equal(e.code, 'CLOSE_CONTRACT_BLOCKED');
      assert.ok(e.issues.some(
        (i) => i.code === 'CLOSE_CONTRACT_OUTCOME_INVALID'
          && /specId/.test(i.message)));
      return true;
    });
    // Legitimate light outcome V2 produced by the real factory under the
    // governing closeContract: nine fields, null spec/design/plan bindings.
    const preparedOutcome = prepareOutcomeEvidence(ctx, {
      taskId: base.id, title: 'Member outcome',
      body: 'typed task-bound close outcome',
    });
    assert.equal(preparedOutcome.artifact.data.schemaVersion, 1);
    assert.equal(preparedOutcome.artifact.data.specId, null);
    assert.equal(preparedOutcome.artifact.data.specDigest, null);
    assert.equal(preparedOutcome.artifact.data.designDigest, null);
    assert.equal(preparedOutcome.artifact.data.planDigest, null);
    applyPlan(dir, [preparedOutcome.file]);
    approve({ dir, ctx }, 'report', preparedOutcome.artifact.id);
    const accepted = move(ctx, id, 'ACCEPT', {
      verification: {
        ...current.verification,
        outcomeEvidenceId: preparedOutcome.artifact.id,
      },
      review: fresh(current),
    });
    assert.equal(accepted.state, 'ACCEPT');
    // CLOSE re-validates the same outcome through the closeContract layer
    // (taskRevision is only bound at ACCEPT, never re-checked at CLOSE).
    assert.equal(move(ctx, id, 'CLOSE').state, 'CLOSE');
  } finally { cleanup(dir); }
});

test('closeContract without outcome posture does not force outcome evidence on light members', () => {
  const { dir, ctx } = fixture();
  try {
    const prepared = applyFixture(dir, ctx, oneMemberPlan('close-verify-only', {
      closeContract: { appliesTo: 'all-members', verification: 'required' },
      tasks: [{ key: 'member', title: 'Member', contract: 'C', scope: [],
        methodology: assessment() }],
    }));
    const id = prepared.plan.tasks[0].id;
    move(ctx, id, 'ACT');
    move(ctx, id, 'VERIFY');
    move(ctx, id, 'EVALUATE', { verification: verification() });
    move(ctx, id, 'REVIEW');
    assert.throws(() => prepareOutcomeEvidence(ctx, {
      taskId: id, title: 'Not permitted', body: 'no outcome posture',
    }), (e) => e.code === 'OUTCOME_INVALID' && /not a formal/.test(e.message));
    const accepted = move(ctx, id, 'ACCEPT', {
      review: fresh(getTask(ctx, id)),
    });
    assert.equal(accepted.state, 'ACCEPT');
    assert.equal(accepted.verification.outcomeEvidenceId, undefined);
  } finally { cleanup(dir); }
});

test('methodology probe exposes closeContract outcome claims and the typed requirement', () => {
  const { dir, ctx } = fixture();
  try {
    const prepared = applyFixture(dir, ctx, oneMemberPlan('close-claims', {
      closeContract: { appliesTo: 'all-members', outcome: 'required' },
      tasks: [{ key: 'member', title: 'Member', contract: 'C', scope: [],
        methodology: assessment() }],
    }));
    const id = prepared.plan.tasks[0].id;
    move(ctx, id, 'ACT');
    move(ctx, id, 'VERIFY');
    move(ctx, id, 'EVALUATE', { verification: verification() });
    move(ctx, id, 'REVIEW');
    const result = checkMethodology(ctx, { taskId: id, to: 'ACCEPT' });
    assert.equal(result.allowed, false);
    assert.ok(result.issues.some(
      (i) => i.code === 'CLOSE_CONTRACT_OUTCOME_REQUIRED'));
    assert.equal(result.closeContract.contracts[0].outcome, 'required');
    assert.equal(result.closeContract.requirementsEnforced, false);
    assert.equal(result.closeContract.outcomeEnforced, 'typed-task-binding');
    assert.deepEqual(result.closeContract.outcomeNotEnforced,
      ['specDigest', 'designDigest', 'planDigest', 'scenarioCoverage']);
  } finally { cleanup(dir); }
});

test('members without closeContract keep the prior VERIFY to EVALUATE behavior', () => {
  const { dir, ctx } = fixture();
  try {
    const prepared = applyFixture(dir, ctx, oneMemberPlan('no-contract'));
    const id = prepared.plan.tasks[0].id;
    move(ctx, id, 'ACT');
    move(ctx, id, 'VERIFY');
    assert.equal(move(ctx, id, 'EVALUATE').state, 'EVALUATE');
    assert.equal(getTask(ctx, id).verification, null);
  } finally { cleanup(dir); }
});

test('embedded member specs project tags and blastRadius through canonical task validation', () => {
  const { dir, ctx } = fixture();
  try {
    const input = oneMemberPlan('projection', {
      tasks: [{
        key: 'member', title: 'Member', contract: 'C', scope: [],
        tags: ['backend', 'viewer'],
        blastRadius: {
          summary: 'Failure affects task persistence and the viewer.',
          affectedPaths: ['src\\core\\tasks.mjs', 'viewer/src'],
          riskNote: 'Rollback must preserve task JSON bytes.',
        },
      }],
    });
    const prepared = applyFixture(dir, ctx, input);
    const id = prepared.plan.tasks[0].id;
    const stored = getTask(ctx, id);
    assert.equal(stored.schemaVersion, 3);
    assert.deepEqual(stored.tags, ['backend', 'viewer']);
    assert.deepEqual(stored.blastRadius, {
      summary: 'Failure affects task persistence and the viewer.',
      affectedPaths: ['src/core/tasks.mjs', 'viewer/src'],
      riskNote: 'Rollback must preserve task JSON bytes.',
    });
    assert.equal(getPlan(ctx, 'projection').tasks[0].tags, undefined);

    const badTags = oneMemberPlan('bad-tags', {
      tasks: [{ key: 'member', title: 'Member', contract: 'C', tags: [''] }],
    });
    assert.throws(() => preparePlan(ctx, badTags),
      (e) => e.code === 'INVALID_PLAN' && /tasks\[0\]\.tags/.test(e.message));
    const badBlast = oneMemberPlan('bad-blast', {
      tasks: [{
        key: 'member', title: 'Member', contract: 'C',
        blastRadius: { summary: 'x', affectedPaths: [], consumers: ['api'] },
      }],
    });
    assert.throws(() => preparePlan(ctx, badBlast),
      (e) => e.code === 'UNKNOWN_KEY');
  } finally { cleanup(dir); }
});

test('a light plan member cannot enter ACT while a transitive dependency is open', () => {
  const { dir, ctx } = fixture('light-dag-gate');
  try {
    const light = {
      schemaVersion: 1, request: 'light member', intent: 'change',
      authorization: { status: 'authorized', actor: 'owner', reference: 'test' },
      understanding: 'sufficient', uncertainty: 'resolved', risk: 'contained',
      riskCategories: [], continuity: 'diff-sufficient',
      evidence: ['fixture'], preferredRoute: 'auto',
    };
    const prepared = applyFixture(dir, ctx, {
      key: 'light-dag', title: 'Light DAG', authorContext: 'gate-tests',
      tasks: [
        { key: 'a', title: 'A', contract: 'C', scope: [] },
        { key: 'b', title: 'B', contract: 'C', scope: [], dependsOn: ['a'],
          methodology: light },
      ],
    });
    const byKey = Object.fromEntries(
      prepared.plan.tasks.map((t) => [t.key, t.id]));
    // Informal member: membership lives in the plan document, no planKey.
    assert.equal(getTask(ctx, byKey.b).planKey, null);
    assert.throws(() => move(ctx, byKey.b, 'ACT'), (e) => {
      assert.equal(e.code, 'METHODOLOGY_BLOCKED');
      assert.equal(e.issues[0].code, 'PLAN_DEPENDENCY_OPEN');
      assert.match(e.issues[0].message, /dependency 'a' .* currently PLAN/);
      return true;
    });
    assert.equal(getTask(ctx, byKey.b).state, 'PLAN');
    // Close the dependency through the real lifecycle: the gate releases
    // only on CLOSE, not on ACT or a terminal disposition.
    move(ctx, byKey.a, 'ACT');
    move(ctx, byKey.a, 'VERIFY');
    move(ctx, byKey.a, 'EVALUATE');
    move(ctx, byKey.a, 'REVIEW');
    move(ctx, byKey.a, 'ACCEPT', {
      verification: verification(),
      review: fresh(getTask(ctx, byKey.a)),
    });
    move(ctx, byKey.a, 'CLOSE');
    assert.equal(move(ctx, byKey.b, 'ACT').state, 'ACT');
  } finally { cleanup(dir); }
});
