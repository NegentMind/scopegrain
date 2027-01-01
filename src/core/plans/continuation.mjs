// SPDX-License-Identifier: Apache-2.0
// Between-turn continuation driver for plans: `plan continue`.
//
// The harness never schedules or executes agents. A host/scheduler calls
// this verb once per turn; the verb reads the plan's run-state checkpoint
// and live member records, decides whether the campaign may advance and
// which iteration comes next, and (with --apply) records the tick durably.
// The loop stops on the kill switch (`hooks halt`), a terminal plan state,
// a Gate V / approval pending without response, a declared/default budget
// ceiling, or the no-progress stall bound. Nothing here dispatches work or
// bypasses a lifecycle gate.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { err } from '../errors.mjs';
import {
  decodeUtf8Strict, lstatOrNull, mkdirpSync, readFileLimited,
  renameSyncWithRetry,
} from '../fsx.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from '../locks.mjs';
import {
  assertOperationalWritable, resolveInside, resolveOperationalForContext,
} from '../paths.mjs';
import { BUDGET_LIMIT_KEYS, loadLimits } from '../policy.mjs';
import { policyHaltState } from '../hooks-policy.mjs';
import { workflowConstraints } from '../workflow-constraints.mjs';
import { getTask } from '../tasks.mjs';
import { getPlan, nextPlanTasks } from './read.mjs';
import { derivePlanStatus } from './status.mjs';
import { planRunState, recordPlanRun } from './plan-run.mjs';
import { KEY_RE, OWNER_DECISION_BLOCKING_CLASS } from './validation.mjs';

const STATE_KEYS = Object.freeze([
  'schemaVersion', 'planKey', 'revision', 'createdAt', 'updatedAt',
  'iterations', 'recordedOperations', 'dispatches', 'lastSignature',
  'signatureTicks', 'lastTaskKey',
]);

export function planContinuationRel(ctx, key) {
  if (typeof key !== 'string' || !KEY_RE.test(key)) {
    throw err('INVALID_VALUE', 'plan key must be a lowercase slug');
  }
  return `${ctx.config.paths.state}/plan-continuations/${key}.json`;
}

function isCanonicalTime(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(Date.parse(value)).toISOString() === value;
}

function validateState(raw, key) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(raw))) {
    throw err('PLAN_RUN_MALFORMED',
      `plan continuation record for '${key}' has invalid shape`);
  }
  for (const k of Object.keys(raw)) {
    if (!STATE_KEYS.includes(k)) {
      throw err('PLAN_RUN_MALFORMED',
        `plan continuation record for '${key}' has unknown property '${k}'`);
    }
  }
  for (const k of STATE_KEYS) {
    if (!Object.hasOwn(raw, k)) {
      throw err('PLAN_RUN_MALFORMED',
        `plan continuation record for '${key}' is missing '${k}'`);
    }
  }
  const nonNegInt = (v) => Number.isSafeInteger(v) && v >= 0;
  if (raw.schemaVersion !== 1 || raw.planKey !== key
      || !nonNegInt(raw.revision)
      || !isCanonicalTime(raw.createdAt)
      || !isCanonicalTime(raw.updatedAt)
      || !nonNegInt(raw.iterations)
      || !nonNegInt(raw.recordedOperations)
      || !nonNegInt(raw.dispatches)
      || typeof raw.lastSignature !== 'string'
      || !/^[0-9a-f]{64}$/.test(raw.lastSignature)
      || !Number.isSafeInteger(raw.signatureTicks)
      || raw.signatureTicks < 1
      || (raw.lastTaskKey !== null
        && (typeof raw.lastTaskKey !== 'string'
          || raw.lastTaskKey.length === 0))) {
    throw err('PLAN_RUN_MALFORMED',
      `plan continuation record for '${key}' has invalid fields`);
  }
  return raw;
}

function readState(ctx, key) {
  const rel = planContinuationRel(ctx, key);
  const abs = resolveInside(resolveOperationalForContext(ctx).rootAbs, rel,
    'plan continuation');
  const st = lstatOrNull(abs);
  if (!st) return { abs, rel, state: null };
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('PLAN_RUN_MALFORMED',
      `plan continuation path is not a regular file: ${rel}`);
  }
  const limits = loadLimits();
  let parsed;
  try {
    const limited = readFileLimited(abs, limits.maxDocumentBytes);
    if (limited.exceeded) {
      throw err('DOCUMENT_TOO_LARGE',
        `plan continuation '${key}' exceeds ${limits.maxDocumentBytes} bytes`);
    }
    const text = decodeUtf8Strict(limited.content, 'PLAN_RUN_MALFORMED', rel);
    parsed = JSON.parse(text);
  } catch (e) {
    if (e && e.code) throw e;
    throw err('PLAN_RUN_MALFORMED',
      `plan continuation '${key}' is not valid JSON`);
  }
  return { abs, rel, state: validateState(parsed, key) };
}

function writeState(ctx, key, next, expectedRevision) {
  const op = resolveOperationalForContext(ctx);
  assertOperationalWritable(op, 'plan continuation record');
  const rel = planContinuationRel(ctx, key);
  const abs = resolveInside(op.rootAbs, rel, 'plan continuation');
  mkdirpSync(path.dirname(abs));
  const lock = acquireVerifiedLock(
    `${abs}.lock`, 'PLAN_RUN_LOCKED',
    `plan continuation for '${key}' is locked by another writer`);
  const tmpAbs = `${abs}.tmp.${crypto.randomBytes(8).toString('hex')}`;
  try {
    const { state: current } = readState(ctx, key);
    if ((current?.revision ?? -1) !== (expectedRevision ?? -1)) {
      throw err('PLAN_CONFLICT',
        `plan continuation state for '${key}' changed concurrently; retry`);
    }
    const payload = JSON.stringify(next, null, 2) + '\n';
    const limits = loadLimits();
    if (Buffer.byteLength(payload, 'utf8') > limits.maxDocumentBytes) {
      throw err('DOCUMENT_TOO_LARGE',
        `plan continuation record for '${key}' exceeds ${limits.maxDocumentBytes} bytes`);
    }
    fs.writeFileSync(tmpAbs, payload, { flag: 'wx' });
    renameSyncWithRetry(tmpAbs, abs);
  } finally {
    try { if (lstatOrNull(tmpAbs)) fs.unlinkSync(tmpAbs); } catch { /* noop */ }
    releaseVerifiedLock(lock);
  }
}

function stateSummary(state, rel) {
  return {
    path: rel,
    persisted: state !== null,
    revision: state?.revision ?? null,
    createdAt: state?.createdAt ?? null,
    updatedAt: state?.updatedAt ?? null,
    iterations: state?.iterations ?? 0,
    recordedOperations: state?.recordedOperations ?? 0,
    dispatches: state?.dispatches ?? 0,
    signatureTicks: state?.signatureTicks ?? 0,
    lastSignature: state?.lastSignature ?? null,
    lastTaskKey: state?.lastTaskKey ?? null,
  };
}

function checkpointSummary(runState) {
  return {
    path: runState.path,
    persisted: runState.persisted,
    revision: runState.run?.revision ?? null,
    latestAt: runState.run?.latest?.at ?? null,
    completedTasks: runState.resume.completedTasks,
    totalTasks: runState.resume.totalTasks,
    percent: runState.resume.percent,
    remainingTasks: runState.resume.remainingTasks,
    remainingWaves: runState.resume.remainingWaves,
    complete: runState.resume.complete,
    completedSinceLastCheckpoint: runState.resume.completedSinceLastCheckpoint,
  };
}

function usageFor(state, nowMs) {
  const elapsed = state === null
    ? 0
    : Math.max(0, (nowMs - Date.parse(state.createdAt)) / 60000);
  return {
    maxIterations: state?.iterations ?? 0,
    maxRecordedOperations: state?.recordedOperations ?? 0,
    maxSubAgentDispatches: state?.dispatches ?? 0,
    maxConsecutiveFails: state === null
      ? 0 : Math.max(0, state.signatureTicks - 1),
    maxDurationMinutes: Math.round(elapsed * 1000) / 1000,
  };
}

// Deterministic projection of everything a host iteration can change:
// member identity/scheduling inputs plus each live task record's state and
// revision. Any recorded progress (state transition, step/note update)
// changes the signature; calling the driver twice with no recorded progress
// repeats the same signature and trips the no-progress stall bound.
function progressSignature(plan, records) {
  const members = plan.tasks.map((t) => {
    const rec = records.get(t.key);
    return {
      key: t.key,
      id: t.id,
      triage: t.triage ?? null,
      dependsOn: t.dependsOn,
      blocking: t.blocking === undefined ? null : {
        class: t.blocking?.class ?? null,
        status: t.blocking?.status ?? null,
      },
      state: rec?.state ?? null,
      revision: rec?.revision ?? null,
      disposition: rec?.disposition?.kind ?? null,
    };
  });
  return crypto.createHash('sha256')
    .update(JSON.stringify({ planKey: plan.key, members }))
    .digest('hex');
}

function memberSummary(m) {
  return { key: m.key, id: m.id, state: m.state, status: m.status };
}

function stop(reason, detail, extra = {}) {
  return { decision: 'stop', reason, detail, ...extra };
}

function gateBlockers(members) {
  const codes = [];
  const memberReasons = [];
  for (const m of members) {
    if (m.status !== 'blocked' || !Array.isArray(m.reasons)) continue;
    for (const r of m.reasons) {
      if (typeof r?.code !== 'string') continue;
      codes.push(r.code);
      memberReasons.push({ taskKey: m.key, taskId: m.id, code: r.code });
    }
  }
  return { codes, memberReasons };
}

async function loadDriverDeps() {
  // Dynamic imports keep the plans package acyclic: budgets.mjs and
  // approvals.mjs import plans.mjs, which is already evaluated here.
  const [budgets, approvals] = await Promise.all([
    import('../budgets.mjs'),
    import('../approvals.mjs'),
  ]);
  return {
    effectiveBudgetLimits: budgets.effectiveBudgetLimits,
    listApprovals: approvals.listApprovals,
  };
}

/**
 * Between-turn plan continuation decision.
 *
 * @param {any} ctx
 * @param {string} key
 * @param {{apply?: boolean, now?: string, installRoot?: string}} [options]
 */
export async function planContinue(ctx, key,
    { apply = false, now, installRoot } = {}) {
  if (now !== undefined && !isCanonicalTime(now)) {
    throw err('INVALID_VALUE',
      'plan continue now must be a canonical ISO timestamp');
  }
  const ts = now ?? new Date().toISOString();
  const plan = getPlan(ctx, key);
  const runState = planRunState(ctx, key);
  const records = new Map();
  for (const t of plan.tasks) records.set(t.key, getTask(ctx, t.id));
  const members = nextPlanTasks(ctx, key);
  const derivedStatus = derivePlanStatus(
    plan.tasks.map((t) => records.get(t.key)));
  const signature = progressSignature(plan, records);
  const { rel: stateRel, state } = readState(ctx, key);

  const { effectiveBudgetLimits, listApprovals } = await loadDriverDeps();
  const limits = effectiveBudgetLimits({}, { plan, ctx });
  const usage = usageFor(state, Date.parse(ts));
  const exhausted = BUDGET_LIMIT_KEYS.filter((k) =>
    Number.isSafeInteger(limits[k]) && usage[k] >= limits[k]);
  const stallThreshold = workflowConstraints().consecutiveStallThreshold;
  const declaredFails = limits.maxConsecutiveFails;
  const stallLimit = Number.isSafeInteger(declaredFails)
    ? Math.min(declaredFails, stallThreshold) : stallThreshold;
  const signatureRepeats = state !== null && state.lastSignature === signature
    ? state.signatureTicks + 1 : 1;

  let halt;
  try {
    halt = policyHaltState(
      installRoot === undefined ? {} : { installRoot });
  } catch (e) {
    halt = {
      halted: true,
      effect: null,
      reason: `halt policy unreadable: ${e.message}`,
      error: { code: e.code ?? 'POLICY_MALFORMED', message: e.message },
    };
  }

  let outcome = null;
  if (halt.halted) {
    outcome = stop('halted',
      `hooks halt active (${halt.effect ?? 'unreadable'}): ${halt.reason ?? 'kill switch set'}`,
      { gate: null });
  } else if (derivedStatus === 'empty') {
    outcome = stop('plan-empty', 'plan has no members; nothing to continue');
  } else if (derivedStatus === 'completed') {
    outcome = stop('plan-completed', 'plan is terminal (all members closed)');
  } else if (derivedStatus === 'failed') {
    const abandoned = members.filter((m) => m.state === 'ABANDON');
    outcome = stop('plan-failed',
      'plan is terminal (ABANDON member is a terminal failure)',
      { members: abandoned.map(memberSummary) });
  } else if (runState.resume.complete) {
    outcome = stop('plan-complete',
      'no ready, active or unscheduled members remain');
  }

  const stalled = members.filter((m) => m.state === 'STALL');
  if (outcome === null && stalled.length > 0) {
    const primary = stalled[0];
    const failMode = records.get(primary.key)?.fallback?.onFail ?? 'stall';
    const reason = failMode === 'needs-human' ? 'needs-human'
      : failMode === 'abandon' ? 'abandon' : 'stalled';
    outcome = stop(reason,
      `member '${primary.key}' is in STALL (fail mode '${failMode}'); `
      + 'owner Gate V decision required before any resume',
      {
        gate: {
          kind: 'V', taskKey: primary.key, taskId: primary.id,
          failMode, members: stalled.map(memberSummary),
        },
      });
  }

  if (outcome === null) {
    const pendingDecisions = plan.tasks.filter((t) =>
      t.blocking?.class === OWNER_DECISION_BLOCKING_CLASS
      && t.blocking?.status === 'pending');
    if (pendingDecisions.length > 0) {
      outcome = stop('gate-v-pending',
        `pending owner-decision blocking on member(s): `
        + pendingDecisions.map((t) => t.key).join(', '),
        {
          gate: {
            kind: 'owner-decision',
            members: pendingDecisions.map((t) => ({
              key: t.key, id: t.id,
              decisionRef: t.blocking?.decisionRef ?? null,
              reason: t.blocking?.reason ?? null,
            })),
          },
        });
    }
  }

  if (outcome === null) {
    let approvals = null;
    let approvalError = null;
    try {
      approvals = listApprovals(ctx);
    } catch (e) {
      approvalError = { code: e.code ?? 'ERROR', message: e.message };
    }
    if (approvalError !== null) {
      outcome = stop('gate-check-failed',
        `approval store unreadable: ${approvalError.code}: ${approvalError.message}`,
        { gate: { kind: 'approval', error: approvalError } });
    } else {
      const memberIds = new Set(
        plan.tasks.map((t) => String(t.id).toLowerCase()));
      const artifactIds = new Set();
      for (const rec of records.values()) {
        if (typeof rec.specId === 'string') {
          artifactIds.add(rec.specId.toLowerCase());
        }
        if (typeof rec.designId === 'string') {
          artifactIds.add(rec.designId.toLowerCase());
        }
      }
      const pending = approvals.approvals.filter((a) => {
        if (a.status !== 'pending') return false;
        const target = a.target ?? {};
        if (target.kind === 'plan') return target.id === key;
        if (target.kind === 'task') {
          return memberIds.has(String(target.id).toLowerCase());
        }
        if (target.kind === 'artifact') {
          return artifactIds.has(String(target.id).toLowerCase());
        }
        return false;
      }).map((a) => ({
        id: a.id, kind: a.target.kind, targetId: a.target.id,
      }));
      if (pending.length > 0) {
        outcome = stop('approval-pending',
          `${pending.length} approval(s) await owner response`,
          { gate: { kind: 'approval', pendingApprovals: pending } });
      } else if (approvals.malformed.length > 0 || approvals.truncated) {
        // A malformed or truncated approval store cannot prove no gate is
        // waiting: pause instead of silently continuing past it.
        outcome = stop('gate-check-failed',
          'approval store has malformed or unread entries',
          {
            gate: {
              kind: 'approval',
              malformed: approvals.malformed.length,
              truncated: approvals.truncated,
            },
          });
      }
    }
  }

  if (outcome === null) {
    const { codes, memberReasons } = gateBlockers(members);
    const approvalCode = memberReasons.find((r) =>
      r.code.startsWith('APPROVAL_'));
    if (approvalCode !== undefined) {
      outcome = stop('approval-pending',
        `member '${approvalCode.taskKey}' is blocked by ${approvalCode.code}`,
        { gate: { kind: 'approval', blockers: memberReasons } });
    } else if (codes.includes('OWNER_DECISION_REQUIRED')) {
      outcome = stop('gate-v-pending',
        'member readiness is blocked by a pending owner decision',
        { gate: { kind: 'owner-decision', blockers: memberReasons } });
    } else if (codes.includes('STALL_GATE_BLOCKED')) {
      outcome = stop('stalled',
        'member readiness is blocked by the consecutive-stall gate',
        { gate: { kind: 'V', blockers: memberReasons } });
    }
  }

  if (outcome === null && exhausted.length > 0) {
    outcome = stop('budget-exhausted',
      `plan budget exhausted: ${exhausted.join(', ')}`,
      { exhausted });
  }

  let next = null;
  if (outcome === null) {
    const active = members.filter((m) => m.status === 'active');
    const ready = members.filter((m) => m.status === 'ready');
    if (signatureRepeats > stallLimit) {
      outcome = stop('no-progress',
        `no recorded progress for ${signatureRepeats - 1} consecutive `
        + `iteration(s) (stall bound ${stallLimit})`,
        {
          gate: {
            kind: 'V',
            signatureRepeats,
            stallLimit,
          },
        });
    } else if (active.length > 0) {
      next = {
        kind: 'iteration',
        prompt: 'iteration-loop',
        task: memberSummary(active[0]),
        tasks: active.map(memberSummary),
      };
    } else if (ready.length > 0) {
      next = {
        kind: 'iteration',
        prompt: 'iteration-loop',
        task: memberSummary(ready[0]),
        tasks: ready.map(memberSummary),
      };
    } else {
      const blocked = members.filter((m) => m.status === 'blocked');
      if (blocked.length > 0) {
        const { memberReasons } = gateBlockers(blocked);
        outcome = stop('blocked',
          `no ready or active member; ${blocked.length} member(s) blocked`,
          { members: blocked.map(memberSummary), blockers: memberReasons });
      } else {
        outcome = stop('plan-complete',
          'no ready, active or blocked members remain');
      }
    }
  }

  if (outcome === null) {
    outcome = {
      decision: 'continue',
      reason: next.task.state === 'PLAN' ? 'ready-task' : 'active-task',
      detail: `next iteration: member '${next.task.key}' (${next.task.state})`,
      next,
    };
  }

  const result = {
    schemaVersion: 1,
    plan: {
      key: plan.key,
      title: plan.title,
      derivedStatus,
    },
    evaluatedAt: ts,
    mode: apply ? 'applied' : 'preview',
    applied: false,
    decision: outcome.decision,
    reason: outcome.reason,
    detail: outcome.detail,
    next: outcome.next ?? null,
    gate: outcome.gate ?? null,
    halt,
    budgets: {
      limits,
      usage,
      exhausted,
      stallLimit,
      measures: loadLimits().budgetMeasures,
    },
    checkpoint: checkpointSummary(runState),
    continuation: stateSummary(state, stateRel),
  };
  if (Array.isArray(outcome.members)) result.members = outcome.members;
  if (Array.isArray(outcome.blockers)) result.blockers = outcome.blockers;

  if (!apply || outcome.decision !== 'continue') return result;

  // Persist the run-state checkpoint first, then advance the bounded
  // continuation record. A failure before the continuation write leaves
  // the tick unapplied (retryable, idempotent by signature).
  const checkpointRun = recordPlanRun(ctx, key, { apply: true, now: ts });
  const nextState = validateState({
    schemaVersion: 1,
    planKey: key,
    revision: state === null ? 0 : state.revision + 1,
    createdAt: state === null ? ts : state.createdAt,
    updatedAt: ts,
    iterations: (state?.iterations ?? 0) + 1,
    recordedOperations: (state?.recordedOperations ?? 0) + 1,
    dispatches: (state?.dispatches ?? 0) + 1,
    lastSignature: signature,
    signatureTicks: signatureRepeats,
    lastTaskKey: next.task.key,
  }, key);
  writeState(ctx, key, nextState, state?.revision ?? null);

  result.applied = true;
  const usageAfter = usageFor(nextState, Date.parse(ts));
  result.budgets = {
    ...result.budgets,
    usage: usageAfter,
    exhausted: BUDGET_LIMIT_KEYS.filter((k) =>
      Number.isSafeInteger(limits[k]) && usageAfter[k] >= limits[k]),
  };
  result.checkpoint = checkpointSummary(checkpointRun);
  result.continuation = stateSummary(nextState, stateRel);
  return result;
}
