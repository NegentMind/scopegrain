// SPDX-License-Identifier: Apache-2.0
// Shared readiness case table: the ONE predicate (readiness.mjs) must agree
// with every consumer it feeds - MCP next_task selection, the session context
// packet, plan next and the ACT transition gate - for the same cases:
// ready, blocked by dependency, blocked by plan, blocked by owner decision,
// available through ABANDON + terminal disposition, unresolved methodology
// gates and spec mismatch.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { assembleContextPacket } from '../src/core/context-packet.mjs';
import { getPlan, nextPlanTasks, preparePlan } from '../src/core/plans.mjs';
import { readiness, selectNextTask } from '../src/core/readiness.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { transitionTask, updateTaskMeta } from '../src/core/transition.mjs';
import { prepareDesign, prepareSpecification }
  from '../src/core/specifications.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';
import { assessment, refs, saveTask } from './methodology-fixtures.mjs';

const BASE = { contract: 'C', authorContext: 'a', scope: ['src/x'] };

const codes = (result) => result.reasons.map((r) => r.code);

// ---------------------------------------------------------------------------
// Plan-governed cases: one plan carries every membership shape, each task in
// its own backlog so the selector can be asked per case.
// ---------------------------------------------------------------------------
test('shared table: plan-governed cases agree across predicate, selector, packet and plan next', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const prepared = preparePlan(ctx, {
      key: 'table-1', title: 'Readiness table', authorContext: 'table',
      tasks: [
        { key: 'root', title: 'Root', contract: 'c', scope: [],
          backlog: 't-ready' },
        { key: 'plandep', title: 'Plan dep', contract: 'c', scope: [],
          dependsOn: ['root'], backlog: 't-plan',
          methodology: assessment() },
        { key: 'owner', title: 'Owner', contract: 'c', scope: [],
          backlog: 't-owner',
          blocking: { class: 'owner-decision', reason: 'choose the shape',
            decisionRef: 'dec-1', since: '2026-12-01' } },
        { key: 'dropped', title: 'Dropped', contract: 'c', scope: [],
          backlog: 't-dropped' },
        { key: 'afterdropped', title: 'After dropped', contract: 'c', scope: [],
          dependsOn: ['dropped'], backlog: 't-abandon-ok',
          methodology: assessment() },
        { key: 'triaged', title: 'Triaged', contract: 'c', scope: [],
          backlog: 't-triage', triage: 'defer', triageReason: 'post-release' },
        // Manual-mode member with an open plan DAG dependency: the readiness
        // predicate blocks it; the ACT gate has no methodology layer here
        // (pinned below as a documented residual).
        { key: 'manualdep', title: 'Manual dep', contract: 'c', scope: [],
          dependsOn: ['root'], backlog: 't-manual-plan' },
      ],
    });
    applyPlan(dir, preflightPlan(dir, prepared.files));
    const plan = getPlan(ctx, 'table-1');
    const ids = Object.fromEntries(plan.tasks.map((t) => [t.key, t.id]));
    // ABANDON + workflow-terminal disposition: finished for dependents even
    // though the member itself is never scheduled.
    let dropped = getTask(ctx, ids.dropped);
    dropped = updateTaskMeta(ctx, {
      id: dropped.id, expectedRevision: dropped.revision,
      disposition: { kind: 'discarded', reason: 'superseded by its dependent',
        by: 'fixture' },
    });
    transitionTask(ctx, {
      id: dropped.id, to: 'ABANDON', expectedRevision: dropped.revision,
    });
    // Standalone direct dependency on a task id that does not exist.
    const directDep = createTask(ctx, {
      ...BASE, title: 'Direct dep', backlog: 't-missing',
      dependsOn: [crypto.randomUUID()],
    });

    // 1. Predicate reasons per case.
    const r = {
      root: readiness(ctx, ids.root),
      plandep: readiness(ctx, ids.plandep),
      owner: readiness(ctx, ids.owner),
      afterdropped: readiness(ctx, ids.afterdropped),
      directDep: readiness(ctx, directDep.id),
      triaged: readiness(ctx, ids.triaged),
      manualdep: readiness(ctx, ids.manualdep),
    };
    assert.equal(r.root.ready, true);
    assert.equal(r.afterdropped.ready, true,
      'ABANDON+discarded dependency must satisfy readiness');
    assert.ok(codes(r.plandep).includes('PLAN_DEPENDENCY_OPEN'));
    // One reason per (code, identity): the membership layer and the light
    // methodology layer report the same open dependency exactly once.
    assert.equal(codes(r.plandep).filter(
      (c) => c === 'PLAN_DEPENDENCY_OPEN').length, 1,
      JSON.stringify(codes(r.plandep)));
    assert.ok(codes(r.owner).includes('OWNER_DECISION_REQUIRED'));
    assert.equal(r.owner.reasons.find(
      (x) => x.code === 'OWNER_DECISION_REQUIRED').decisionRef, 'dec-1');
    assert.ok(codes(r.directDep).includes('DEPENDENCY_OPEN'));
    assert.ok(codes(r.triaged).includes('PLAN_MEMBER_TRIAGED'));
    assert.ok(codes(r.manualdep).includes('PLAN_DEPENDENCY_OPEN'));

    // 2. Selector (MCP next_task source) agrees per backlog.
    const picked = (backlog) => selectNextTask(ctx, { backlog }).next?.id ?? null;
    assert.equal(picked('t-ready'), ids.root);
    assert.equal(picked('t-abandon-ok'), ids.afterdropped);
    assert.equal(picked('t-plan'), null);
    assert.equal(picked('t-owner'), null);
    assert.equal(picked('t-missing'), null);
    assert.equal(picked('t-dropped'), null);
    assert.equal(picked('t-triage'), null);
    assert.equal(picked('t-manual-plan'), null);

    // 3. Plan next reports the same statuses and carries the reasons.
    const next = Object.fromEntries(
      nextPlanTasks(ctx, 'table-1').map((t) => [t.key, t]));
    assert.equal(next.root.status, 'ready');
    assert.equal(next.afterdropped.status, 'ready');
    assert.equal(next.plandep.status, 'blocked');
    assert.equal(next.owner.status, 'blocked');
    assert.equal(next.triaged.status, 'triaged');
    assert.equal(next.manualdep.status, 'blocked');
    assert.ok(next.owner.reasons.some(
      (x) => x.code === 'OWNER_DECISION_REQUIRED'));
    assert.equal(next.plandep.reasons.filter(
      (x) => x.code === 'PLAN_DEPENDENCY_OPEN').length, 1);
    assert.equal(next.dropped.status, 'abandoned');

    // 4. Session packet: ready list and blocked rows from the same reasons.
    const packet = await assembleContextPacket(ctx, { noVantadb: true });
    assert.equal(packet.tasks.planGovernanceError, undefined);
    const readyIds = packet.tasks.ready.map((t) => t.id);
    assert.ok(readyIds.includes(ids.root));
    assert.ok(readyIds.includes(ids.afterdropped));
    for (const blockedId of [ids.plandep, ids.owner, directDep.id,
      ids.triaged, ids.manualdep]) {
      assert.ok(!readyIds.includes(blockedId),
        `${blockedId} must not be claimed ready`);
    }
    const rowsFor = (id) => packet.tasks.blocked.filter((b) => b.id === id);
    assert.equal(rowsFor(ids.plandep).filter(
      (b) => b.code === 'PLAN_DEPENDENCY_OPEN').length, 1,
      'packet rows are deduped by (code, identity)');
    assert.ok(rowsFor(ids.owner).some(
      (b) => b.code === 'OWNER_DECISION_REQUIRED'
        && b.decisionRef === 'dec-1'));
    assert.ok(rowsFor(directDep.id).some((b) => b.code === 'DEPENDENCY_OPEN'));
    assert.ok(rowsFor(ids.triaged).some(
      (b) => b.code === 'PLAN_MEMBER_TRIAGED' && b.triage === 'defer'));
    assert.ok(rowsFor(ids.manualdep).some(
      (b) => b.code === 'PLAN_DEPENDENCY_OPEN'));

    // 5. ACT gate: owner decision and light plan DAG deny with their exact
    //    codes; finished dependents and plain manual tasks pass.
    const move = (id) => transitionTask(ctx, {
      id, to: 'ACT', expectedRevision: getTask(ctx, id).revision,
    });
    assert.throws(() => move(ids.owner),
      (e) => e.code === 'OWNER_DECISION_REQUIRED');
    assert.throws(() => move(ids.plandep), (e) => {
      assert.equal(e.code, 'METHODOLOGY_BLOCKED');
      assert.ok(e.issues.some((i) => i.code === 'PLAN_DEPENDENCY_OPEN'));
      return true;
    });
    assert.equal(move(ids.root).state, 'ACT');
    assert.equal(move(ids.afterdropped).state, 'ACT');
    // Declared residual (same class, pinned not hidden): the manual-mode ACT
    // gate has no methodology layer, so neither a plan DAG dependency nor a
    // member triage denies ACT - only owner decisions and the stall gate do.
    // The selector and packet stay stricter; the gate semantics are
    // intentionally unchanged.
    assert.equal(move(ids.manualdep).state, 'ACT');
    assert.equal(move(ids.triaged).state, 'ACT');
    // Direct task dependsOn is likewise selection-level, not an ACT input.
    assert.equal(move(directDep.id).state, 'ACT');
  } finally { cleanup(dir); }
});

// ---------------------------------------------------------------------------
// Methodology-governed cases: real spec/design artifacts through the real
// factories. An approved formal task is ready; an unapproved one and a task
// whose design belongs to another spec are blocked with typed reasons.
// ---------------------------------------------------------------------------
test('shared table: methodology and spec mismatch cases agree across predicate, gate and packet', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const s1 = prepareSpecification(ctx, {
      originalRequest: 'readiness table spec', title: 'Table spec',
      outcome: { statement: 'assigned outcome', evidencePlan: 'declared checks' },
      requirements: [{ id: 'R1', statement: 'requirement',
        scenarios: ['S1'].map((id) => ({
          id, given: 'fixture', when: 'declared check', then: 'assigned result',
        })) }],
      scope: ['src/x'], openQuestions: [],
      constraints: ['fixture declared risk/dependency'],
    });
    applyPlan(dir, [s1.file]);
    const d1 = prepareDesign(ctx, { specId: s1.artifact.id,
      title: 'Table design', body: 'declared design' });
    applyPlan(dir, [d1.file]);
    const approved = createTask(ctx, {
      ...BASE, title: 'Approved formal', specId: s1.artifact.id,
      designId: d1.artifact.id, scenarioRefs: refs('S1'),
    });
    const gated = createTask(ctx, {
      ...BASE, title: 'Unapproved formal', specId: s1.artifact.id,
      designId: d1.artifact.id, scenarioRefs: refs('S1'),
    });
    const s2 = prepareSpecification(ctx, {
      originalRequest: 'second spec', title: 'Second spec',
      outcome: { statement: 'other outcome', evidencePlan: 'declared checks' },
      requirements: [{ id: 'R1', statement: 'requirement',
        scenarios: ['S1'].map((id) => ({
          id, given: 'fixture', when: 'declared check', then: 'assigned result',
        })) }],
      scope: ['src/x'], openQuestions: [],
      constraints: ['fixture declared risk/dependency'],
    });
    applyPlan(dir, [s2.file]);
    // The creation path refuses a design bound to another spec, so the
    // mismatch is seeded at the stored-record layer (a corrupted/edited
    // record is exactly the case the formal binding check must catch).
    const seed = createTask(ctx, {
      ...BASE, title: 'Spec mismatch', specId: s1.artifact.id,
      designId: d1.artifact.id, scenarioRefs: refs('S1'),
    });
    const mismatched = saveTask({ ctx },
      { ...seed, specId: s2.artifact.id });
    // Approved task through the real approval factories.
    const { approve } = await import('./methodology-fixtures.mjs');
    approve({ dir, ctx }, 'spec', s1.artifact.id);
    approve({ dir, ctx }, 'design', d1.artifact.id);
    approve({ dir, ctx }, 'task', approved.id);

    const rApproved = readiness(ctx, approved.id);
    const rGated = readiness(ctx, gated.id);
    const rMismatch = readiness(ctx, mismatched.id);
    assert.equal(rApproved.ready, true, JSON.stringify(rApproved.reasons));
    assert.ok(codes(rGated).some((c) => c.startsWith('APPROVAL_')),
      JSON.stringify(codes(rGated)));
    assert.ok(codes(rMismatch).includes('FORMAL_BINDING_MISMATCH'),
      JSON.stringify(codes(rMismatch)));

    const packet = await assembleContextPacket(ctx, { noVantadb: true });
    const readyIds = packet.tasks.ready.map((t) => t.id);
    assert.ok(readyIds.includes(approved.id));
    assert.ok(!readyIds.includes(gated.id));
    assert.ok(!readyIds.includes(mismatched.id));
    const rowsFor = (id) => packet.tasks.blocked.filter((b) => b.id === id);
    assert.ok(rowsFor(gated.id).some(
      (b) => b.code.startsWith('APPROVAL_')));
    assert.ok(rowsFor(mismatched.id).some(
      (b) => b.code === 'FORMAL_BINDING_MISMATCH'));

    const move = (id) => transitionTask(ctx, {
      id, to: 'ACT', expectedRevision: getTask(ctx, id).revision,
    });
    assert.equal(move(approved.id).state, 'ACT');
    assert.throws(() => move(gated.id), (e) => e.code === 'METHODOLOGY_BLOCKED');
    assert.throws(() => move(mismatched.id), (e) => {
      assert.equal(e.code, 'METHODOLOGY_BLOCKED');
      assert.ok(e.issues.some((i) => i.code === 'FORMAL_BINDING_MISMATCH'));
      return true;
    });
  } finally { cleanup(dir); }
});
