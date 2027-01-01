// SPDX-License-Identifier: Apache-2.0
// Stored-plan reads: getPlan/listPlans, membership mirrors, member
// predicates/blockers and nextPlanTasks dependency readiness.
import fs from 'node:fs';
import path from 'node:path';
import { err } from '../errors.mjs';
import { decodeUtf8Strict, lstatOrNull, readFileLimited } from '../fsx.mjs';
import { loadLimits } from '../policy.mjs';
import { getTask } from '../tasks.mjs';
import { createArchivedTaskResolver, getArchivedTask } from '../archive.mjs';
import { readiness } from '../readiness.mjs';
import { planFileAbs, plansDirAbs } from './paths.mjs';
import {
  OWNER_DECISION_BLOCKING_CLASS, isUUID, requireKey, validatePlanShape,
} from './validation.mjs';

function readPlanFile(file, key, stat = null) {
  const st = stat ?? lstatOrNull(file);
  if (!st) throw err('PLAN_NOT_FOUND', `plan not found: ${key}`);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('SYMLINK_REJECTED', `plan file may not be a link: ${key}`);
  }
  const limited = readFileLimited(file, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('PLAN_MALFORMED', `plan ${key} exceeds document limit`);
  }
  const text = decodeUtf8Strict(
    limited.content, 'PLAN_MALFORMED', `plan ${key}`);
  let plan;
  try {
    plan = JSON.parse(text);
  } catch {
    throw err('PLAN_MALFORMED', `plan ${key} contains malformed JSON`);
  }
  try {
    plan = validatePlanShape(plan, `plan ${key}`);
  } catch (e) {
    if (e && e.code === 'PLAN_MALFORMED') throw e;
    throw err('PLAN_MALFORMED', `plan ${key} failed validation: ${e.message}`);
  }
  if (plan.key !== key) {
    throw err('PLAN_MALFORMED', `plan key ${plan.key} does not match filename`);
  }
  return plan;
}

export function getPlan(ctx, key) {
  requireKey(key, 'plan key');
  return readPlanFile(planFileAbs(ctx, key), key);
}

export function listPlans(ctx) {
  const dir = plansDirAbs(ctx);
  const out = { plans: [], malformed: [] };
  const st = lstatOrNull(dir);
  if (!st) return out;
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw err('INVALID_PATH', 'plans path is not a real directory');
  }
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(dir, name);
    const fst = lstatOrNull(file);
    if (!fst || fst.isSymbolicLink() || !fst.isFile()) continue;
    const key = name.slice(0, -'.json'.length);
    try {
      // P-04: reuse the listing lstat and the already-resolved directory
      // instead of re-resolving the plans path and re-lstat'ing each file.
      out.plans.push(readPlanFile(file, key, fst));
    } catch (e) {
      out.malformed.push({
        file: name,
        error: { code: e.code || 'INTERNAL', message: e.message },
      });
    }
  }
  return out;
}

// Reverse membership lookup used by transition/methodology integration
// gates. Formal tasks normally name their plan through planKey, but plan
// membership itself lives in the plan document and informal members have no
// back-reference; the valid plan set is therefore the authoritative source.
// A malformed plan file is not ignored here: because membership cannot be
// disproven, treating it as absent would silently disable a governance gate.
// The workflow gate fails closed until the registry entry is repaired. Read
// surfaces still use listPlans().malformed without making that transition
// decision.
// ---------------------------------------------------------------------------
// Plan registry: ONE pass over the plan directory per operation.
//
// Every per-task membership query used to re-read and re-validate every plan
// file, so assembling the session packet was O(tasks x plans). The registry
// reads the live plans once and indexes memberships by task id; the
// fail-closed rules of planMembershipsForTask are preserved: a malformed plan
// document is never ignored (membership cannot be disproven), and a
// membership mirror whose source plan vanished still blocks exactly the
// members it names. The registry is derived from the current files - passing
// a stale one across a write would be the caller's bug - and dropping it
// costs work, never correctness.
// ---------------------------------------------------------------------------
export function buildPlanRegistry(ctx) {
  const listed = listPlans(ctx);
  const planKeys = new Set(listed.plans.map((p) => p.key));
  const byTask = new Map(); // lower task id -> [{ plan, member }]
  for (const plan of listed.plans) {
    for (const member of plan.tasks) {
      const id = member.id.toLowerCase();
      const entries = byTask.get(id);
      if (entries === undefined) byTask.set(id, [{ plan, member }]);
      else entries.push({ plan, member });
    }
  }
  // Membership mirrors: a plan that once governed members must never vanish
  // silently. A mirror without its source plan means the document was
  // deleted or renamed under the members' feet, so the governance gate fails
  // closed for the tasks the mirror lists. Blocking every task would let one
  // stray file stop the whole project; the mirror names its members, so the
  // block is exact and stays a per-task lookup in the registry.
  const mirrors = [];
  const mirrorDir = path.join(plansDirAbs(ctx), '.members');
  const mst = lstatOrNull(mirrorDir);
  if (mst) {
    if (mst.isSymbolicLink() || !mst.isDirectory()) {
      throw err('PLAN_GOVERNANCE_UNREADABLE',
        `plan membership mirror path '${mirrorDir}' is not a real directory`);
    }
    let mirrorNames;
    try {
      mirrorNames = fs.readdirSync(mirrorDir);
    } catch (e) {
      throw err('PLAN_GOVERNANCE_UNREADABLE',
        `cannot list plan membership mirrors in '${mirrorDir}': `
        + `${e.code ?? 'READ_FAILED'}: ${e.message}`);
    }
    for (const name of mirrorNames.sort()) {
      if (!name.endsWith('.json')) continue;
      const abs = path.join(mirrorDir, name);
      const st = lstatOrNull(abs);
      if (!st || st.isSymbolicLink() || !st.isFile()) {
        throw err('PLAN_GOVERNANCE_UNREADABLE',
          `plan membership mirror '${name}' is not a regular file; `
          + 'repair or remove it before lifecycle transitions');
      }
      const key = name.slice(0, -'.json'.length);
      let mirror;
      try {
        const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
        if (limited.exceeded) throw err('DOCUMENT_TOO_LARGE', name);
        mirror = JSON.parse(decodeUtf8Strict(limited.content, 'MALFORMED', name));
      } catch (e) {
        throw err('PLAN_GOVERNANCE_UNREADABLE',
          `cannot read plan membership mirror '${name}': `
          + `${e.code ?? 'MALFORMED'}: ${e.message}`);
      }
      if (mirror === null || typeof mirror !== 'object'
          || mirror.planKey !== key || !Array.isArray(mirror.members)
          || mirror.members.length === 0
          || !mirror.members.every((m) => m !== null && typeof m === 'object'
            && isUUID(m.id))) {
        throw err('PLAN_GOVERNANCE_UNREADABLE',
          `plan membership mirror '${name}' is malformed; `
          + 'repair or remove it before lifecycle transitions');
      }
      mirrors.push({ name, key,
        members: mirror.members.map((m) => m.id.toLowerCase()) });
    }
  }
  return { plans: listed.plans, malformed: listed.malformed, planKeys,
    byTask, mirrors };
}

export function planMembershipsForTask(ctx, taskId, options = {}) {
  if (!isUUID(taskId)) {
    throw err('INVALID_ID', `task id must be a UUID, got: ${String(taskId)}`);
  }
  const registry = options.registry ?? buildPlanRegistry(ctx);
  if (registry.malformed.length > 0) {
    const first = registry.malformed[0];
    const e = err('PLAN_GOVERNANCE_UNREADABLE',
      `cannot prove plan-member governance while plan file '${first.file}' is malformed `
      + `(${first.error.code}: ${first.error.message}); repair or remove it before lifecycle transitions`);
    /** @type {any} */ (e).malformed = registry.malformed;
    throw e;
  }
  const needle = taskId.toLowerCase();
  for (const mirror of registry.mirrors) {
    if (!registry.planKeys.has(mirror.key) && mirror.members.includes(needle)) {
      throw err('PLAN_GOVERNANCE_MISSING',
        `plan '${mirror.key}' governed this task but its source file is gone; `
        + `restore ${mirror.key}.json or retire ${path.join('.members', mirror.name)} deliberately`);
    }
  }
  // A task naming a plan that does not exist is the same silent relaxation:
  // the plan's gates would apply to nobody.
  const task = options.task ?? getTask(ctx, taskId);
  if (typeof task.planKey === 'string' && !registry.planKeys.has(task.planKey)) {
    throw err('PLAN_GOVERNANCE_MISSING',
      `task ${taskId} declares planKey '${task.planKey}' but that plan does not exist; `
      + 'restore the plan file before transitions');
  }
  return registry.byTask.get(needle) ?? [];
}

// ---------------------------------------------------------------------------
// The ONE definition of a finished plan member (task 256 / H-07), shared by
// every derived surface in this module: planStatus/derivePlanStatus,
// nextPlanTasks, planWaves/planRunState, previewPlan, goalRollup,
// concludePlan outcomes and the planMemberBlockers ACT gate. Before 256
// each surface derived its own variant: status counted terminal
// dispositions as done while next/run kept scheduling those members, so a
// plan could read completed and blocked at the same time.
//
// finished  = CLOSE; or, in any non-ABANDON state, a terminal
//             disposition (discarded, cancelled, icebox, future,
//             deferred — the task-256 dropped semantics, unchanged);
//             or, on ABANDON, only a workflow terminal disposition
//             (discarded or cancelled — policy/workflow.json
//             terminalDispositions; task 726 as corrected): a member
//             abandoned *because* it was discarded/cancelled (e.g.
//             superseded by its own dependent) satisfies its
//             dependents. ABANDON + icebox/future/deferred does not:
//             those are dropped labels, not closure terminals.
// terminal  = finished, or ABANDON. ABANDON without a discarded/
//             cancelled disposition is a terminal failure: never
//             finished, never scheduled, never satisfies a dependent.
//             Outcome bucketing is unchanged (derivePlanStatus/
//             memberOutcome still let any ABANDON outrank a dropped
//             disposition); only dependency satisfaction narrows the
//             ABANDON case to discarded/cancelled.
// Purely computed at read time from the live task record; nothing here
// persists a new state or reads one the record does not declare.
// ---------------------------------------------------------------------------
const PLAN_MEMBER_DROPPED_KINDS = new Set(
  ['discarded', 'cancelled', 'icebox', 'future', 'deferred']);

// ABANDON satisfies a dependent only under a workflow terminal
// disposition (policy/workflow.json terminalDispositions). The other
// dropped kinds keep their task-256 meaning on non-ABANDON members.
const PLAN_MEMBER_ABANDON_FINISHED_KINDS = new Set(
  ['discarded', 'cancelled']);

export function hasTerminalDisposition(member) {
  return PLAN_MEMBER_DROPPED_KINDS.has(member?.disposition?.kind);
}

export function isFinishedPlanMember(member) {
  if (member == null) return false;
  if (member.state === 'CLOSE') return true;
  if (member.state === 'ABANDON') {
    return PLAN_MEMBER_ABANDON_FINISHED_KINDS.has(member.disposition?.kind);
  }
  return hasTerminalDisposition(member);
}

export function isTerminalPlanMember(member) {
  return isFinishedPlanMember(member) || member?.state === 'ABANDON';
}

// Dropped-bucket label: a terminal disposition on a member that is not
// ABANDON (ABANDON keeps its own bucket/outcome; see precedence above).
export function isDroppedPlanMember(member) {
  return member?.state !== 'ABANDON' && hasTerminalDisposition(member);
}

// Resolve one plan member record from the live store first, then the
// archive store: terminal task records are moved to archive/tasks and stay
// authoritative there (see archive.mjs). Returns { task, archived } so
// derived reads (plan status, readiness, DAGs) keep counting archived
// member progress instead of folding them into `unreadable`. A live record
// that is malformed still throws its own error; only TASK_NOT_FOUND falls
// back to the archive (a genuinely missing id keeps failing closed).
export function resolvePlanMemberTask(ctx, id, archivedResolver = null) {
  try {
    return { task: getTask(ctx, id), archived: false };
  } catch (e) {
    if (!e || e.code !== 'TASK_NOT_FOUND') throw e;
    if (archivedResolver !== null) {
      return { task: archivedResolver.resolve(id).task, archived: true };
    }
    return { task: getArchivedTask(ctx, id), archived: true };
  }
}

// Governance blockers one plan membership imposes on a member, derived
// from ACTUAL stored task state: transitive open dependencies plus a
// pending owner-decision annotation. Shared by the ACT methodology gate
// (checkDependencies/transition) and the session-start context packet, so
// "ready" is the same predicate everywhere instead of three drifting
// definitions. A dependency record that cannot be read is reported as
// missing, never silently treated as closed.
// tasksById (optional) is a lowercased-id map of already-read records from
// one listTasks pass: callers that just enumerated the registry avoid
// re-opening each dependency per candidate. Absent ids still read as missing.
export function planMemberBlockers(ctx, plan, member, options = {}) {
  const out = [];
  const liveLookup = options.tasksById === undefined
    ? (id) => {
      try { return getTask(ctx, id); } catch { return null; }
    }
    : (id) => options.tasksById.get(String(id).toLowerCase()) ?? null;
  // Archived terminal dependencies were closed earlier and moved to the
  // archive store; they still satisfy the dependency gate.
  const lookup = (id) => {
    const live = liveLookup(id);
    if (live !== null) return live;
    try { return getArchivedTask(ctx, id); } catch { return null; }
  };
  if (member.blocking?.class === OWNER_DECISION_BLOCKING_CLASS
      && member.blocking.status === 'pending') {
    out.push({
      code: 'OWNER_DECISION_REQUIRED',
      planKey: plan.key,
      memberKey: member.key,
      decisionRef: member.blocking.decisionRef ?? null,
      blocking: { ...member.blocking },
      detail: `plan '${plan.key}' member '${member.key}' has a pending `
        + 'owner-decision'
        + (member.blocking.decisionRef
          ? ` (${member.blocking.decisionRef})` : '')
        + `: ${member.blocking.reason ?? 'decision required'}`,
    });
  }
  const refs = new Map(plan.tasks.map((r) => [r.key, r]));
  const seen = new Set();
  const pending = [...member.dependsOn];
  while (pending.length > 0) {
    const key = pending.pop();
    if (seen.has(key)) continue;
    seen.add(key);
    const ref = refs.get(key); // DAG and keys validated by the actual getter
    if (!ref) continue;
    const ancestor = lookup(ref.id);
    if (ancestor === null || !isFinishedPlanMember(ancestor)) {
      out.push({
        code: 'PLAN_DEPENDENCY_OPEN',
        planKey: plan.key,
        memberKey: member.key,
        dependencyKey: key,
        dependencyId: ref.id,
        state: ancestor === null ? null : ancestor.state,
        detail: `plan dependency '${key}' (${ref.id}) must be finished `
          + `(CLOSE or terminal disposition), currently `
          + (ancestor === null ? 'missing' : ancestor.state),
      });
    }
    // Even a finished direct dependency cannot hide an unfinished ancestor.
    pending.push(...ref.dependsOn);
  }
  return out;
}

// All blockers across every plan containing the task. Fail-closed on an
// unreadable plan registry: membership cannot be disproven, so silence
// would disable the gate (see planMembershipsForTask). `registry` lets one
// operation reuse a single plan pass across many tasks.
export function planBlockersForTask(ctx, taskId, options = {}) {
  const out = [];
  for (const { plan, member } of planMembershipsForTask(ctx, taskId, options)) {
    out.push(...planMemberBlockers(ctx, plan, member, options));
  }
  return out;
}

// Dependency readiness from ACTUAL stored task state, over the shared
// finished definition above: ready = PLAN with every dependency finished AND
// the unified readiness predicate (readiness.mjs) raising no gate reason;
// closed = finished member (CLOSE or terminal disposition); abandoned =
// ABANDON (terminal failure, never scheduled); blocked = PLAN with
// unfinished deps or an unresolved gate; triaged = non-'do' triage;
// anything else = active. Missing/malformed tasks are errors.
// The ancestor walk mirrors the ACT gate (checkDependencies in
// methodology.mjs): transitive, so a closed direct dependency cannot hide
// an unfinished ancestor and 'ready' is exactly 'would pass the gate now'.
// getPlan re-validates the stored DAG, so `seen` only bounds each walk to
// the plan's own task count (maxPlanTasks) as a defensive measure.
export function nextPlanTasks(ctx, key) {
  const plan = getPlan(ctx, key);
  const archivedResolver = createArchivedTaskResolver(ctx);
  const states = new Map();
  for (const t of plan.tasks) {
    // Archived terminal members resolve from archive/tasks so a closed or
    // abandoned member stays visible as closed/abandoned readiness instead
    // of failing the whole plan derivation with TASK_NOT_FOUND.
    const { task } = resolvePlanMemberTask(ctx, t.id, archivedResolver);
    states.set(t.key, task);
  }
  const depsOf = new Map(plan.tasks.map((t) => [t.key, t.dependsOn]));
  // One plan pass for the whole operation: the readiness predicate reuses
  // this registry for every member instead of re-reading every plan per
  // task (the O(tasks x plans) session-start cost).
  let registry = null;
  const planRegistry = () => (registry ??= buildPlanRegistry(ctx));
  return plan.tasks.map((t) => {
    const task = states.get(t.key);
    const unfinished = [];
    const seen = new Set();
    const pending = [...t.dependsOn];
    while (pending.length > 0) {
      const d = pending.pop();
      if (seen.has(d)) continue;
      seen.add(d);
      if (!isFinishedPlanMember(states.get(d))) unfinished.push(d);
      const deps = depsOf.get(d); // keys/DAG re-validated by getPlan
      if (deps) pending.push(...deps);
    }
    let status;
    if (task.state === 'ABANDON') status = 'abandoned';
    else if (isFinishedPlanMember(task)) status = 'closed';
    else if (t.triage && t.triage !== 'do') status = 'triaged';
    else if (task.state === 'PLAN' && unfinished.length === 0) status = 'ready';
    else if (task.state === 'PLAN') status = 'blocked';
    else status = 'active';
    // Gate reasons from the ONE predicate. A member scheduled as ready by
    // the DAG alone but denied by an owner decision, a pending spec/approval
    // or the stall gate is demoted to blocked and carries the reasons.
    let reasons = [];
    if (task.state === 'PLAN' && !isFinishedPlanMember(task)
        && !(t.triage && t.triage !== 'do')) {
      const gate = readiness(ctx, task.id,
        { task, planRegistry: planRegistry() });
      reasons = gate.reasons.filter((r) => r.source !== 'state');
      if (reasons.length > 0 && status === 'ready') status = 'blocked';
    }
    return {
      key: t.key, id: task.id, state: task.state, status,
      blockedBy: unfinished,
      ...(reasons.length > 0
        ? { reasons: reasons.map((r) => ({
          code: r.code,
          ...(r.planKey !== undefined ? { planKey: r.planKey } : {}),
          ...(r.memberKey !== undefined ? { memberKey: r.memberKey } : {}),
          ...(r.dependencyKey !== undefined
            ? { dependencyKey: r.dependencyKey } : {}),
          ...(r.decisionRef !== undefined ? { decisionRef: r.decisionRef } : {}),
        })) }
        : {}),
      ...(task.disposition ? { disposition: task.disposition } : {}),
      ...(t.triage !== undefined
        ? { triage: t.triage, triageReason: t.triageReason } : {}),
      ...(t.wave !== undefined ? { wave: t.wave } : {}),
      ...(t.lane !== undefined ? { lane: t.lane } : {}),
      ...(t.origin !== undefined ? { origin: t.origin } : {}),
      ...(t.blocking !== undefined ? { blocking: t.blocking } : {}),
    };
  });
}

// ---------------------------------------------------------------------------
// Owned plans: opt-in journal-backed mutable plan documents.
//
// The owned record is the plan DOCUMENT plus a mutable 'plan-ownership'
// sidecar. Creation commits a two-event create op (plan + sidecar rev0);
// membership/state evolution commits two-event update ops (CAS on both
// files) through applyJournaledRecordUpdate. The sidecar carries the
// append-only operations list the kernel does not index, so reads can
// rebuild and verify the whole chain. Member task files stay in the task
// domain: they are created by the legacy all-or-nothing writer and are
// never adopted, deleted or rewritten by this store. Readiness
// (nextPlanTasks) is a derived read over live task files and is
// deliberately NOT part of the proof. The legacy writers above are
// byte-identical and unchanged.
// ---------------------------------------------------------------------------
