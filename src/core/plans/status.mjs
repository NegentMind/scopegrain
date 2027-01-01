// SPDX-License-Identifier: Apache-2.0
// Derived plan-status read surfaces (derivePlanStatus/planStatus and
// friends) plus goalRollup. Computed at read time, never stored.
import { err } from '../errors.mjs';
import { createArchivedTaskResolver } from '../archive.mjs';
import { listTasks } from '../tasks.mjs';
import { listGoals } from '../worklog.mjs';
import {
  getPlan, isDroppedPlanMember, isFinishedPlanMember, isTerminalPlanMember,
  listPlans, resolvePlanMemberTask,
} from './read.mjs';
import { isUUID } from './validation.mjs';

// Derived plan status — computed from member task states, never
// persisted. Done = the shared finished definition (isFinishedPlanMember
// in read.mjs): CLOSE; a terminal disposition on a non-ABANDON member;
// or, on ABANDON, only a workflow terminal disposition
// (discarded/cancelled — task 726). ABANDON with any other/no
// disposition is terminal-but-not-finished: never done, never
// satisfying. Finished (done/percent, dependency axis) is not the same
// as successful: derivePlanStatus below still fails the plan on ANY
// ABANDON member, terminal disposition or not (outcome axis).
const PLAN_STATUS_ACTIVE = new Set(
  ['RESEARCH', 'ACT', 'VERIFY', 'COLLATERAL', 'EVALUATE', 'REVIEW',
    'ACCEPT']);

export function derivePlanStatus(members) {
  if (members.length === 0) return 'empty';
  const isDone = (m) => isFinishedPlanMember(m);
  // An ABANDONed member is a terminal failure of the plan as declared:
  // nothing models a replacement member, so it fails loudly regardless
  // of remaining work. This holds even for ABANDON+discarded/cancelled:
  // that member counts as done (above) and satisfies dependents, but
  // the outcome still reads 'failed'.
  if (members.some((m) => m.state === 'ABANDON')) return 'failed';
  if (members.every(isDone)) return 'completed';
  if (members.some((m) => m.state === 'STALL')) return 'blocked';
  if (members.some((m) => PLAN_STATUS_ACTIVE.has(m.state))) return 'active';
  if (members.some(isDone)) return 'partial';
  return 'draft';
}

// Shared member scan for the derived-status read surfaces (planStatus and
// listPlansWithDerivedStatus). Per-member reads tolerate unreadable files:
// they fold into the `unreadable` bucket and count as neither done nor
// terminal. `terminalMembers` counts provably terminal members — CLOSE,
// ABANDON or a terminal disposition. Purely computed at read time: callers
// expose it, nothing persists it on the stored plan record.
//
// Done/percent criterion (residual 726, decided): `done` counts exactly
// isFinishedPlanMember members — including ABANDON+discarded/cancelled —
// and percent is that share of total. It measures FINISHED share (work
// no longer blocking dependents), not success: a plan whose members are
// all ABANDON+terminal-disposition reads percent 100 with
// derivedStatus 'failed'. That is deliberate, not drift: excluding
// ABANDON here would reintroduce a per-surface finished variant (the
// task-256 bug next/run/status once had), and no gate consumes
// done/percent — the ACT gate reads isFinishedPlanMember via
// planMemberBlockers. Pinned by the 726-residual test in
// tests/plans.test.mjs.
function scanPlanMembers(ctx, plan, archivedResolver = null) {
  const counts = {};
  const activeTasks = [];
  let done = 0;
  let terminalMembers = 0;
  const resolver = archivedResolver ?? createArchivedTaskResolver(ctx);
  const members = plan.tasks.map((t) => {
    let state = null;
    let disposition = null;
    let error = null;
    let archived = false;
    try {
      const resolved = resolvePlanMemberTask(ctx, t.id, resolver);
      state = resolved.task.state;
      disposition = resolved.task.disposition ?? null;
      archived = resolved.archived;
    } catch (e) { error = e.code ?? 'ERROR'; }
    const dropped = isDroppedPlanMember({ state, disposition });
    const bucket = error !== null ? 'unreadable'
      : dropped ? 'dropped' : state;
    counts[bucket] = (counts[bucket] ?? 0) + 1;
    if (isFinishedPlanMember({ state, disposition })) done += 1;
    if (isTerminalPlanMember({ state, disposition })) {
      terminalMembers += 1;
    }
    if (PLAN_STATUS_ACTIVE.has(state)) {
      activeTasks.push({ key: t.key, id: t.id, state });
    }
    return {
      key: t.key, id: t.id, state, disposition, error,
      ...(archived ? { archived: true } : {}),
    };
  });
  return { members, counts, activeTasks, done, terminalMembers };
}

// `plan status KEY`: the derived view — status plus a per-state count
// histogram, the in-flight members and a percent over done work.
// Disposition-dropped members fold into `dropped`; unreadable members
// fold into `unreadable` (they count as neither done nor active).
// Percent is the finished share per the scanPlanMembers criterion
// above (ABANDON+discarded/cancelled included); derivedStatus carries
// the failed outcome.
export function planStatus(ctx, key) {
  const plan = getPlan(ctx, key);
  const { members, counts, activeTasks, done, terminalMembers } =
    scanPlanMembers(ctx, plan);
  const total = members.length;
  const status = derivePlanStatus(members);
  return {
    plan: key,
    status,
    // Canonical derived name (the field `plan preview` and the API already
    // use): a plan whose members are all terminal reads `completed` here
    // with terminalMembers === total, never an unexplained live plan.
    derivedStatus: status,
    terminalMembers,
    percent: total === 0 ? null : Math.round((done / total) * 100),
    done, total, counts, activeTasks, members,
  };
}

// `plan list` view: the stored plan documents enriched with their derived
// status and terminal-member count, computed at read time. Raw listPlans()
// stays untouched for governance/internal consumers and no plan record
// gains a persisted status field. Malformed entries pass through as-is.
export function listPlansWithDerivedStatus(ctx) {
  const { plans, malformed } = listPlans(ctx);
  const archivedResolver = createArchivedTaskResolver(ctx);
  return {
    plans: plans.map((plan) => {
      const { members, done, terminalMembers } =
        scanPlanMembers(ctx, plan, archivedResolver);
      const total = members.length;
      return {
        ...plan,
        derivedStatus: derivePlanStatus(members),
        terminalMembers,
        done,
        total,
        percent: total === 0 ? null : Math.round((done / total) * 100),
      };
    }),
    malformed,
  };
}

function evaluateGoalMetric(m) {
  const out = { ...m, met: null };
  if (m.current === null || m.current === undefined) return out;
  const num = typeof m.target === 'number' && typeof m.current === 'number';
  const cmp = num ? (a, b) => a - b
    : typeof m.target === 'string' && typeof m.current === 'string'
      ? (a, b) => (a < b ? -1 : a > b ? 1 : 0) : null;
  if (cmp === null) return out; // mixed types: unevaluable, not failed
  const d = cmp(m.current, m.target);
  out.met = m.operator === 'eq' ? d === 0
    : m.operator === 'lt' ? d < 0
    : m.operator === 'lte' ? d <= 0
    : m.operator === 'gte' ? d >= 0
    : d > 0;
  return out;
}

export function goalRollup(ctx, goalId) {
  if (!isUUID(goalId)) {
    throw err('INVALID_ID', 'goal id must be a UUID');
  }
  // Resolving against a truncated window would answer INVALID_ID for a
  // goal that exists: fail closed like every other goal-id resolution.
  const listed = listGoals(ctx);
  if (listed.truncated) {
    throw err('GOAL_LOG_TRUNCATED',
      'goals log exceeds the readable window; '
      + 'goal rollup cannot resolve goal ids — compact the goals log below the byte window and retry');
  }
  const goal = listed.goals.find(
    (g) => g.id.toLowerCase() === goalId.toLowerCase());
  if (!goal) {
    throw err('INVALID_ID', `goal ${goalId} not found`);
  }
  const gid = goal.id.toLowerCase();
  const linked = listTasks(ctx).tasks.filter(
    (t) => (t.goalIds ?? []).some((id) =>
      typeof id === 'string' && id.toLowerCase() === gid));
  const counts = {};
  let done = 0;
  for (const t of linked) {
    const dropped = isDroppedPlanMember(t);
    counts[dropped ? 'dropped' : t.state] =
      (counts[dropped ? 'dropped' : t.state] ?? 0) + 1;
    if (isFinishedPlanMember(t)) done += 1;
  }
  // Same done criterion as scanPlanMembers (shared
  // isFinishedPlanMember): ABANDON+discarded/cancelled counts as done
  // here too, so percent is finished share over linked tasks — health's
  // percent===100 'on-track' below is a finished-share signal, while
  // each plan's outcome stays on its planStatus derivedStatus.
  const percent = linked.length === 0 ? null
    : Math.round((done / linked.length) * 100);
  const planKeys = new Set(
    linked.map((t) => t.planKey).filter((k) => typeof k === 'string'));
  for (const k of goal.linkedPlanKeys ?? []) planKeys.add(k);
  const plans = [...planKeys].sort().map((k) => {
    try {
      const st = planStatus(ctx, k);
      return { key: k, status: st.status, percent: st.percent };
    } catch (e) {
      return { key: k, status: null, error: e.code ?? 'ERROR' };
    }
  });
  const deadline = typeof goal.deadline === 'string'
    ? Date.parse(goal.deadline) : NaN;
  const health = !Number.isFinite(deadline) ? null
    : percent === 100 ? 'on-track'
    : Date.now() > deadline ? 'at-risk' : 'on-track';
  return {
    goal,
    tasks: linked.map((t) => ({
      id: t.id, title: t.title ?? null, state: t.state,
      disposition: t.disposition ?? null, planKey: t.planKey ?? null,
    })),
    taskCount: linked.length,
    counts,
    percent,
    plans,
    successMetrics: (goal.successMetrics ?? []).map(evaluateGoalMetric),
    health,
  };
}
