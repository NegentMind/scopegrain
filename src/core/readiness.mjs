// SPDX-License-Identifier: Apache-2.0
// The ONE readiness predicate: "would the ACT gate let this task through
// now, and if not, why". Before this module four surfaces answered that
// question differently:
//   - MCP next_task filtered PLAN + no disposition + direct dependsOn CLOSE
//     (ignoring owner decisions, transitive plan dependencies, member triage
//     and every methodology gate, while excluding an ABANDON+discarded
//     dependent the gate actually satisfies);
//   - the session packet promised "ready = the ACT gate would let it pass"
//     but only applied planMemberBlockers;
//   - plan next/waves classified readiness without owner-decision blocking;
//   - the ACT transition gate enforced all of it.
// This predicate composes the SAME building blocks the gate uses -
// planMemberBlockers, evaluateMethodology, the stall counter - and returns
// typed reasons (code + detail) instead of a bare boolean, so every
// consumer can keep its published shape while deriving it from one source.
//
// Reason sources: 'state' (selection level: not PLAN / disposed),
// 'stall' (consecutive-stall gate), 'plan' (transitive plan dependency or
// pending owner decision), 'task' (direct dependsOn), 'methodology' (formal
// or light gate issues, including spec lock and approvals), 'governance'
// (unreadable plan registry: fail closed).
import { getTask, listTasks } from './tasks.mjs';
import {
  buildPlanRegistry, isFinishedPlanMember, planMemberBlockers,
  planMembershipsForTask,
} from './plans.mjs';
import { evaluateMethodology } from './methodology.mjs';
import { consecutiveStallsFor, workflowConstraints } from './workflow-constraints.mjs';

// Typed reason codes. Codes shared with the transition gate keep the gate's
// exact names (OWNER_DECISION_REQUIRED, PLAN_DEPENDENCY_OPEN,
// STALL_GATE_BLOCKED); methodology issues keep their own issue code so a
// consumer can map a reason back to the gate finding without translation.
export const READINESS_REASON = Object.freeze({
  TASK_NOT_PLAN: 'TASK_NOT_PLAN',
  TASK_DISPOSED: 'TASK_DISPOSED',
  DEPENDENCY_OPEN: 'DEPENDENCY_OPEN',
  PLAN_DEPENDENCY_OPEN: 'PLAN_DEPENDENCY_OPEN',
  PLAN_MEMBER_TRIAGED: 'PLAN_MEMBER_TRIAGED',
  OWNER_DECISION_REQUIRED: 'OWNER_DECISION_REQUIRED',
  STALL_GATE_BLOCKED: 'STALL_GATE_BLOCKED',
  PLAN_GOVERNANCE_UNREADABLE: 'PLAN_GOVERNANCE_UNREADABLE',
  PLAN_GOVERNANCE_MISSING: 'PLAN_GOVERNANCE_MISSING',
});

// next_task contract: a claim note parks a task for the selector. It is a
// selection concern, not a gate: the ACT transition never rejected claims.
export function isClaimedTask(task) {
  return Array.isArray(task?.notes)
    && task.notes.some((n) => typeof n === 'string' && n.startsWith('claimed by '));
}

/**
 * @param {any} ctx
 * @param {string} taskId
 * @param {{task?: any, planRegistry?: any, tasksById?: Map<string, any>,
 *   previousRevision?: number, to?: string,
 *   includeMethodology?: boolean}} [options]
 * @returns {{taskId: string, state: string, disposition: any, ready: boolean,
 *   reasons: any[], methodology: any}}
 */
export function readiness(ctx, taskId, options = {}) {
  const task = options.task ?? getTask(ctx, taskId);
  const to = options.to ?? 'ACT';
  const reasons = [];
  // One reason per (code, identity). The same open plan dependency is
  // reported by the membership layer and again by the methodology layer;
  // with identity fields (planKey/memberKey/dependencyKey) that is ONE
  // reason. Identity-less reasons fall back to their detail so distinct
  // findings with a shared code are never collapsed.
  const seenReasons = new Set();
  const pushReason = (reason) => {
    const identity = reason.dependencyKey
      ?? [reason.planKey, reason.memberKey].filter(Boolean).join('/');
    const key = `${reason.code}|${identity}|${identity === ''
      ? String(reason.detail ?? '') : ''}`;
    if (seenReasons.has(key)) return;
    seenReasons.add(key);
    reasons.push(reason);
  };

  // Selection level: readiness only means something for a live PLAN record.
  if (task.state !== 'PLAN') {
    pushReason({
      code: READINESS_REASON.TASK_NOT_PLAN, source: 'state',
      detail: `task ${task.id} is ${task.state}, not PLAN`,
    });
  }
  if (task.disposition != null) {
    pushReason({
      code: READINESS_REASON.TASK_DISPOSED, source: 'state',
      disposition: task.disposition.kind ?? null,
      detail: `task ${task.id} carries disposition `
        + `'${task.disposition.kind ?? 'unknown'}'`,
    });
  }

  // Stall gate: the same threshold the transition gate enforces for ACT.
  if (to === 'ACT') {
    const stalls = consecutiveStallsFor(task);
    const threshold = workflowConstraints().consecutiveStallThreshold;
    if (stalls >= threshold) {
      pushReason({
        code: READINESS_REASON.STALL_GATE_BLOCKED, source: 'stall',
        stalls, threshold,
        detail: `consecutive stall threshold ${threshold} reached (${stalls}); `
          + 'requires recorded progress or a terminal disposition',
      });
    }
  }

  // Plan governance: membership cannot be disproven when the registry is
  // unreadable, so it is a typed fail-closed reason here (the ACT gate
  // rethrows the original error; read surfaces declare it).
  let memberships = null;
  try {
    memberships = planMembershipsForTask(ctx, task.id, {
      registry: options.planRegistry, task,
    });
  } catch (e) {
    pushReason({
      code: e.code ?? READINESS_REASON.PLAN_GOVERNANCE_UNREADABLE,
      source: 'governance', detail: e.message, error: e,
    });
  }

  const planDependencyIds = new Set();
  if (memberships !== null) {
    for (const { plan, member } of memberships) {
      // Member triage is a scheduling bucket of its own in plan reads and
      // waves; a deferred/skipped/blocked member is never "ready" for ACT
      // either, so the predicate reports it instead of letting the selector
      // and the packet offer it.
      if (member.triage && member.triage !== 'do') {
        pushReason({
          code: READINESS_REASON.PLAN_MEMBER_TRIAGED, source: 'plan',
          planKey: plan.key, memberKey: member.key,
          triage: member.triage,
          detail: `plan '${plan.key}' member '${member.key}' is triaged `
            + `'${member.triage}'`
            + (member.triageReason ? `: ${member.triageReason}` : ''),
        });
      }
      for (const b of planMemberBlockers(ctx, plan, member,
        { tasksById: options.tasksById })) {
        if (b.dependencyId !== undefined) {
          planDependencyIds.add(String(b.dependencyId).toLowerCase());
        }
        pushReason({
          code: b.code, source: 'plan', detail: b.detail,
          planKey: b.planKey, memberKey: b.memberKey,
          ...(b.dependencyKey !== undefined
            ? { dependencyKey: b.dependencyKey, dependencyId: b.dependencyId,
              state: b.state } : {}),
          ...(b.decisionRef !== undefined
            ? { decisionRef: b.decisionRef } : {}),
          ...(b.blocking !== undefined ? { blocking: b.blocking } : {}),
        });
      }
    }
  }

  // Direct task-level dependsOn. A dependency the plan DAG already reported
  // is not repeated; satisfaction uses the same finished definition as the
  // plan gate (CLOSE or a terminal disposition, ABANDON+discarded included),
  // so next_task stops disagreeing with the gate about dropped dependents.
  // Missing or unreadable dependencies are open, never silently satisfied.
  const direct = Array.isArray(task.dependsOn) ? task.dependsOn : [];
  const seenDirect = new Set();
  for (const id of direct) {
    const key = String(id).toLowerCase();
    if (seenDirect.has(key) || planDependencyIds.has(key)) continue;
    seenDirect.add(key);
    let dep = null;
    let depError = null;
    try {
      dep = options.tasksById !== undefined
        ? (options.tasksById.get(key) ?? null)
        : getTask(ctx, id);
    } catch (e) { depError = e; }
    if (depError !== null || dep === null || !isFinishedPlanMember(dep)) {
      pushReason({
        code: READINESS_REASON.DEPENDENCY_OPEN, source: 'task',
        dependencyId: id, state: dep?.state ?? null,
        ...(depError !== null
          ? { error: { code: depError.code, message: depError.message } } : {}),
        detail: `task dependency ${id} must be finished `
          + '(CLOSE or a terminal disposition), currently '
          + (depError !== null ? depError.code : dep?.state ?? 'missing'),
      });
    }
  }

  // Methodology gate: the exact evaluator the transition uses, including
  // close contracts, spec lock, approvals, formal bindings and plan DAG
  // order. Issues become typed reasons; a throwing evaluator is a reason,
  // never a packet abort.
  let methodology = null;
  if (memberships !== null && options.includeMethodology !== false) {
    try {
      methodology = evaluateMethodology(ctx, task, {
        to, previousRevision: options.previousRevision ?? task.revision,
        planRegistry: options.planRegistry,
      });
      for (const issueEntry of methodology.issues) {
        pushReason({
          code: issueEntry.code, source: 'methodology',
          detail: issueEntry.message,
          ...(issueEntry.planKey !== undefined
            ? { planKey: issueEntry.planKey } : {}),
          ...(issueEntry.memberKey !== undefined
            ? { memberKey: issueEntry.memberKey } : {}),
          ...(issueEntry.dependencyKey !== undefined
            ? { dependencyKey: issueEntry.dependencyKey } : {}),
          issue: { code: issueEntry.code, message: issueEntry.message },
        });
      }
    } catch (e) {
      pushReason({
        code: e.code ?? 'METHODOLOGY_BLOCKED', source: 'methodology',
        detail: e.message, error: e,
      });
    }
  }

  return {
    taskId: task.id,
    state: task.state,
    disposition: task.disposition ?? null,
    ready: reasons.length === 0,
    reasons,
    methodology,
  };
}

// The MCP next_task selection, extracted so the predicate and the ordering
// live beside it instead of being re-implemented in the server: PLAN, no
// disposition, unclaimed, optional backlog filter, fully ready. Ordering is
// priority rank then oldest first (unknown priority sorts last).
const PRIORITY_RANK = { p0: 0, p1: 1, p2: 2, p3: 3, backlog: 4 };
// Shared selection order: priority rank (unknown sorts last, so a declared
// priority always wins), then oldest first.
export function compareTaskOrder(a, b) {
  return (PRIORITY_RANK[a.priority] ?? 5) - (PRIORITY_RANK[b.priority] ?? 5)
    || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''));
}

/**
 * @param {any} ctx
 * @param {{backlog?: string, excludeClaimed?: boolean}} [options]
 */
export function selectNextTask(ctx, { backlog, excludeClaimed = true } = {}) {
  const { tasks } = listTasks(ctx);
  let registry = null;
  const ready = [];
  for (const t of tasks) {
    if (t.state !== 'PLAN' || (t.disposition ?? null) !== null) continue;
    if (excludeClaimed && isClaimedTask(t)) continue;
    if (backlog !== undefined && (t.backlog ?? 'default') !== backlog) continue;
    // The registry is derived once per selection and shared by every
    // candidate: one plan pass instead of one per task.
    registry ??= buildPlanRegistry(ctx);
    const r = readiness(ctx, t.id, { task: t, planRegistry: registry });
    // Membership that cannot be proven is a registry error, not a silently
    // skipped candidate (same posture as the transition gate and packet).
    const governance = r.reasons.find((x) => x.source === 'governance');
    if (governance !== undefined) throw governance.error;
    if (r.ready) ready.push({ task: t, readiness: r });
  }
  ready.sort((a, b) => compareTaskOrder(a.task, b.task));
  return {
    next: ready[0]?.task ?? null,
    candidates: ready.length,
    readiness: ready[0]?.readiness ?? null,
  };
}
