// SPDX-License-Identifier: Apache-2.0
// Stored-plan inspection: previewPlan projection and validatePlan
// deep validation against live task state.
import { decodeUtf8Strict, lstatOrNull, readFileLimited } from '../fsx.mjs';
import { loadLimits } from '../policy.mjs';
import { getTask } from '../tasks.mjs';
import { estimateJson, TOKEN_ESTIMATOR } from '../tokens.mjs';
import { planFileAbs } from './paths.mjs';
import { getPlan, nextPlanTasks } from './read.mjs';
import { planStatus } from './status.mjs';
import {
  KEY_RE, OWNER_DECISION_BLOCKING_CLASS, requireKey, validateDag, validateDeclaredWaveConsistency, validatePlanShape,
} from './validation.mjs';
import { planWaves } from './waves.mjs';

// `goal show ID` rollup: derives task linkage (task.goalIds), plan
// linkage (member planKey ∪ goal.linkedPlanKeys), per-state counts,
// percent, evaluated successMetrics and a coarse deadline health.
// Read-only — nothing persists. Lives here rather than worklog.mjs
// because it joins plans (planStatus) — worklog cannot import this
// module without a cycle.
// `plan preview KEY`: the pre-execution x-ray — members, wave schedule,
// initial readiness, ordering risks and an aggregate token estimate of
// what a host reads to run the plan. Strictly read-only: nothing is
// persisted, mirroring the recordPlanRun preview contract.
export function previewPlan(ctx, key) {
  const plan = getPlan(ctx, key);
  // planStatus tolerates unreadable member files (per-member try/catch);
  // nextPlanTasks and planWaves throw on them — so member records are
  // read first and readiness/waves degrade when any read fails.
  const status = planStatus(ctx, key);
  const records = new Map();
  const risks = [];
  for (const t of plan.tasks) {
    try {
      records.set(t.key, getTask(ctx, t.id));
    } catch (e) {
      risks.push({ kind: 'unreadable', member: t.key,
        error: e.code ?? 'ERROR' });
    }
  }
  const schedulable = !risks.some((r) => r.kind === 'unreadable');
  const next = schedulable ? nextPlanTasks(ctx, key) : [];
  const schedule = schedulable
    ? planWaves(ctx, key) : { waves: null, unscheduled: null };

  if (schedule.unscheduled?.length > 0) {
    risks.push({ kind: 'unschedulable',
      members: schedule.unscheduled.map((u) => u.key),
      note: 'wave solver left members unscheduled — inspect dependsOn '
        + 'for cycles or unsatisfiable chains' });
  }
  const triaged = new Map(plan.tasks
    // V3 descriptors carry explicit `triage: null` — truthy check, same
    // as nextPlanTasks; `!== undefined` would count nulls as triaged.
    .filter((t) => t.triage && t.triage !== 'do')
    .map((t) => [t.key, t.triage]));
  for (const n of next) {
    if (n.status !== 'blocked') continue;
    const hit = n.blockedBy.filter((d) => triaged.has(d));
    if (hit.length > 0) {
      risks.push({ kind: 'triage-block', member: n.key, blockers: hit,
        note: 'blocked by triaged member(s)' });
    }
  }
  // Task 685 (design decision (b)): dependents of an ABANDON member are
  // permanently blocked only when the ABANDON carries no workflow
  // terminal disposition — that ABANDON never transitions out and never
  // satisfies a dependent (task 256) — and the solver leaves them
  // unscheduled. ABANDON+discarded/cancelled is the bounded exception
  // (task 726): isFinishedPlanMember counts it finished, so
  // nextPlanTasks never lists it in a dependent's blockedBy and no risk
  // is emitted for it. Surface the (non-finished) abandoned blocker(s)
  // as their own risk so the x-ray states the reason instead of only
  // the generic unschedulable note. There is no waiver path in this
  // read model: the owner resolves it by disposing/abandoning the
  // dependent or by replanning, each recorded on the task/plan history.
  const abandonedMembers = new Set(next
    .filter((n) => n.status === 'abandoned').map((n) => n.key));
  for (const n of next) {
    if (n.status !== 'blocked') continue;
    const hit = n.blockedBy.filter((d) => abandonedMembers.has(d));
    if (hit.length > 0) {
      risks.push({ kind: 'abandon-block', member: n.key, blockers: hit,
        note: 'blocked by abandoned member(s) — terminal failure without '
          + 'a terminal disposition that never satisfies dependents; '
          + 'dispose or abandon the dependent, or replan' });
    }
  }
  // Owner-decision annotations are escalation points, not task dispositions.
  // Surface them in the x-ray even when the DAG would otherwise call the
  // member ready: dependency readiness and decision readiness are distinct.
  for (const t of plan.tasks) {
    if (t.blocking?.class === OWNER_DECISION_BLOCKING_CLASS
        && t.blocking.status === 'pending') {
      risks.push({ kind: 'owner-decision', member: t.key,
        reason: t.blocking.reason, since: t.blocking.since,
        decisionRef: t.blocking.decisionRef,
        note: 'member is waiting on an owner decision (plan annotation)' });
    }
  }
  // Terminal dispositions share the finished definition with
  // nextPlanTasks/planWaves (task 256): a dropped (non-ABANDON) member
  // reports status 'closed' there and is never scheduled, so there is
  // no dropped-scheduled contradiction left to flag. ABANDON+discarded/
  // cancelled is finished too (task 726) but reports 'abandoned', not
  // 'closed' — its ready dependents are the signal, not a risk.
  // Parallel wave members declaring overlapping write regions can
  // collide — same equal-or-containment rule as preAction hooks; an
  // empty scope declares no region and never overlaps.
  for (const w of schedule.waves ?? []) {
    if (!w.parallel) continue;
    const scoped = w.tasks
      .map((t) => [t.key, records.get(t.key)?.scope ?? []])
      .filter(([, s]) => s.length > 0);
    for (let i = 0; i < scoped.length; i++) {
      for (let j = i + 1; j < scoped.length; j++) {
        const [ka, sa] = scoped[i];
        const [kb, sb] = scoped[j];
        const overlaps = sa.some((a) => sb.some((b) => a === b
          || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)));
        if (overlaps) {
          risks.push({ kind: 'scope-overlap', wave: w.wave,
            members: [ka, kb],
            note: 'parallel members declare overlapping write regions' });
        }
      }
    }
  }

  const members = plan.tasks.map((t) => ({
    key: t.key, id: t.id,
    estimatedTokens: records.has(t.key)
      ? estimateJson(records.get(t.key)).estimatedTokens : null,
  }));
  const membersTokens = members
    .reduce((acc, m) => acc + (m.estimatedTokens ?? 0), 0);
  // estimateJson measures the re-serialized doc — file whitespace is
  // lost; heuristic only, not a byte count.
  const planTokens = estimateJson(plan).estimatedTokens;
  const byStatus = (s) => next.filter((n) => n.status === s);
  return {
    schemaVersion: 1,
    mode: 'preview',
    plan: { key: plan.key, title: plan.title },
    derivedStatus: status.status,
    terminalMembers: status.terminalMembers,
    done: status.done,
    total: status.total,
    percent: status.percent,
    readiness: schedulable ? {
      counts: status.counts,
      ready: byStatus('ready').map((n) => n.key),
      blocked: byStatus('blocked')
        .map((n) => ({ key: n.key, blockedBy: n.blockedBy })),
      active: byStatus('active').map((n) => n.key),
      closed: byStatus('closed').map((n) => n.key),
      triaged: byStatus('triaged')
        .map((n) => ({ key: n.key, triage: n.triage,
          reason: n.triageReason ?? null })),
      abandoned: byStatus('abandoned').map((n) => n.key),
    } : { degraded: true, counts: status.counts,
      note: 'member read failures — see orderingRisks' },
    waves: schedule.waves,
    unscheduled: schedule.unscheduled,
    waveReadiness: schedule.waveReadiness ?? null,
    governance: {
      // Plan-level declarations are constraints/evidence for hosts and
      // reviewers. They do not weaken member transition gates: budget and
      // closeContract remain policy inputs, and standingAuthorizations are
      // references to owner approval evidence rather than executable grants.
      aggregateRisk: plan.aggregateRisk ?? null,
      closeContract: plan.closeContract ?? null,
      standingAuthorizations: plan.standingAuthorizations ?? null,
      budget: plan.budget ?? null,
      enforcement: 'transition-and-approval-gates-enforce-owner-decision-and-closeContract; requirements-and-standingAuthorizations-declarative',
    },
    orderingRisks: risks,
    tokenEstimate: {
      estimator: TOKEN_ESTIMATOR,
      plan: planTokens,
      members,
      total: planTokens + membersTokens,
    },
  };
}

// `plan validate KEY` (task 358): collect-mode structural report over the
// STORED plan document — unique member keys/ids, plan-internal dependsOn
// resolvability, acyclicity and declared-wave coherence with the
// topological order. Read-only: nothing is persisted and no execution is
// scheduled. Unlike getPlan (which throws PLAN_MALFORMED on the first
// defect), this never throws on a plan defect: every defect becomes an
// issue entry so an external runner can consume {valid, issues} on
// stdout. Only a malformed plan KEY (INVALID_VALUE from requireKey, same
// as every other plan verb) still throws.
//
// Reuse, not reimplementation: cycle detection is delegated to the shared
// validateDag and wave coherence to validateDeclaredWaveConsistency (the
// same checks validatePlanShape/getPlan run at load); this function only
// enumerates the simple set defects (duplicates, unknown/self deps) that
// those throw-first validators cannot report exhaustively, and only
// consults validatePlanShape when enumeration found nothing, to surface
// residual shape defects (title, schemaVersion, unknown keys...).
// Readiness/derived status reuse nextPlanTasks (ready/blockedBy) and
// planStatus (derivePlanStatus) unchanged.
//
// Delegated, deliberately NOT duplicated here (triage 399 precedence):
// referential existence for task-record links — a member's relations /
// goalIds naming records that may not exist — belongs to audit task
// 289-datos-integridad-referencial-de-enlaces (still PLAN when 358 was
// implemented). Plan-internal dependsOn resolvability above is 358's own
// contract and is fully checked. Member task files that cannot be read
// are surfaced as unreadableMembers (previewPlan degradation semantics),
// not as a structural invalidity.
export function validatePlan(ctx, key) {
  requireKey(key, 'plan key');
  const delegatedChecks = [{
    check: 'referential-existence',
    fields: ['relations', 'goalIds'],
    delegatedTo: '289-datos-integridad-referencial-de-enlaces',
    note: 'existence of task-record links is owned by task 289 '
      + '(triage 399: 289 before 358 in overlaps); plan-internal '
      + 'dependsOn resolvability is checked above via validateDag',
  }];
  const report = (issues) => ({
    schemaVersion: 1,
    plan: key,
    valid: issues.length === 0,
    issues,
    checks: {
      uniqueKeys: !issues.some((i) => i.code === 'DUPLICATE_TASK_KEY'),
      uniqueTaskIds: !issues.some((i) => i.code === 'DUPLICATE_TASK_ID'),
      dependsOnResolvable: !issues.some(
        (i) => i.code === 'UNKNOWN_DEPENDENCY'
          || i.code === 'SELF_DEPENDENCY'),
      acyclic: !issues.some((i) => i.code === 'DEPENDENCY_CYCLE'),
      wavesCoherent: !issues.some(
        (i) => i.code === 'WAVE_INCOHERENT' || i.code === 'DUPLICATE_WAVE'),
    },
    topologicalOrder: null,
    derivedWaves: null,
    declaredWaveOrder: null,
    derivedStatus: null,
    readiness: null,
    unreadableMembers: [],
    delegatedChecks,
  });

  const file = planFileAbs(ctx, key);
  const st = lstatOrNull(file);
  if (!st) {
    return report([{
      code: 'PLAN_NOT_FOUND', message: `plan not found: ${key}`,
    }]);
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    return report([{
      code: 'SYMLINK_REJECTED',
      message: `plan file may not be a link: ${key}`,
    }]);
  }
  let plan;
  try {
    const limited = readFileLimited(file, loadLimits().maxDocumentBytes);
    if (limited.exceeded) {
      return report([{
        code: 'DOCUMENT_TOO_LARGE',
        message: `plan ${key} exceeds document limit`,
      }]);
    }
    const text = decodeUtf8Strict(
      limited.content, 'PLAN_MALFORMED', `plan ${key}`);
    try {
      plan = JSON.parse(text);
    } catch {
      return report([{
        code: 'PLAN_MALFORMED',
        message: `plan ${key} contains malformed JSON`,
      }]);
    }
  } catch (e) {
    return report([{
      code: e.code || 'PLAN_MALFORMED', message: e.message,
    }]);
  }
  if (plan === null || typeof plan !== 'object' || Array.isArray(plan)) {
    return report([{
      code: 'PLAN_MALFORMED', message: `plan ${key} is not an object`,
    }]);
  }

  const issues = [];
  if (typeof plan.key === 'string' && plan.key !== key) {
    issues.push({
      code: 'PLAN_KEY_MISMATCH',
      message: `plan key ${plan.key} does not match filename ${key}`,
    });
  }
  if (!Array.isArray(plan.tasks) || plan.tasks.length === 0) {
    issues.push({
      code: 'EMPTY_PLAN',
      message: Array.isArray(plan.tasks)
        ? `plan ${key} declares no tasks`
        : `plan ${key} has no tasks array`,
    });
    return report(issues);
  }

  // Enumerate set defects exhaustively (validateDag/validatePlanShape
  // stop at the first one). Malformed entries are skipped for graph
  // purposes and reported once each.
  const allKeys = new Set(plan.tasks
    .filter((t) => t !== null && typeof t === 'object'
      && typeof t.key === 'string')
    .map((t) => t.key));
  const keySet = new Set();
  const idSet = new Map();
  const entries = []; // {key, dependsOn<string[]>, wave} — first occurrence
  for (const [i, t] of plan.tasks.entries()) {
    if (t === null || typeof t !== 'object' || Array.isArray(t)
        || typeof t.key !== 'string' || !KEY_RE.test(t.key)) {
      issues.push({
        code: 'MALFORMED_TASK',
        message: `plan ${key}.tasks[${i}] has no usable key`,
      });
      continue;
    }
    let deps = [];
    if (t.dependsOn !== undefined) {
      if (!Array.isArray(t.dependsOn)
          || !t.dependsOn.every((d) => typeof d === 'string')) {
        issues.push({
          code: 'MALFORMED_DEPENDENCY', task: t.key,
          message: `plan ${key} task '${t.key}'.dependsOn must be an `
            + 'array of task keys',
        });
      } else {
        deps = [...new Set(t.dependsOn)];
      }
    }
    const dupKey = keySet.has(t.key);
    if (dupKey) {
      issues.push({
        code: 'DUPLICATE_TASK_KEY', task: t.key,
        message: `plan ${key} duplicates task key '${t.key}'`,
      });
    } else {
      keySet.add(t.key);
    }
    if (typeof t.id === 'string' && t.id !== '') {
      const lid = t.id.toLowerCase();
      if (idSet.has(lid)) {
        issues.push({
          code: 'DUPLICATE_TASK_ID', task: t.key, id: t.id,
          message: `plan ${key} duplicates task id ${t.id} `
            + `(first on '${idSet.get(lid)}')`,
        });
      } else {
        idSet.set(lid, t.key);
      }
    }
    if (dupKey) continue;
    entries.push({ key: t.key, dependsOn: deps, wave: t.wave });
    for (const dep of deps) {
      if (dep === t.key) {
        issues.push({
          code: 'SELF_DEPENDENCY', task: t.key, dependency: dep,
          message: `plan ${key}: task '${t.key}' depends on itself`,
        });
      } else if (!allKeys.has(dep)) {
        issues.push({
          code: 'UNKNOWN_DEPENDENCY', task: t.key, dependency: dep,
          message: `plan ${key}: task '${t.key}' depends on unknown `
            + `key '${dep}'`,
        });
      }
    }
  }

  // Cycles: delegate to the shared DAG validator over the resolvable
  // subgraph (unknown/self edges already reported above), so cycle
  // semantics stay single-sourced in validateDag.
  try {
    validateDag(entries.map((e) => ({
      key: e.key,
      dependsOn: e.dependsOn.filter((d) => d !== e.key && keySet.has(d)),
    })), `plan ${key}`, keySet);
  } catch (e) {
    const chain = /through '([^']+)'/.exec(e.message || '')?.[1]
      ?.split('->') ?? null;
    issues.push({
      code: 'DEPENDENCY_CYCLE',
      ...(chain ? { cycle: chain } : {}),
      message: e.message,
    });
  }

  // Declared waves: duplicate waveOrder entries are a set defect;
  // coherence itself is delegated to validateDeclaredWaveConsistency.
  if (Array.isArray(plan.waveOrder)) {
    const seenWaves = new Set();
    for (const wave of plan.waveOrder) {
      if (typeof wave !== 'string') continue;
      if (seenWaves.has(wave)) {
        issues.push({
          code: 'DUPLICATE_WAVE', wave,
          message: `plan ${key} duplicates declared wave '${wave}'`,
        });
      }
      seenWaves.add(wave);
    }
  }
  try {
    validateDeclaredWaveConsistency(entries,
      plan.waveOrder ?? null, `plan ${key}`, 'PLAN_INVALID_WAVE');
  } catch (e) {
    issues.push({ code: 'WAVE_INCOHERENT', message: e.message });
  }

  // Residual shape defects (everything validatePlanShape checks beyond
  // the graph): surface its first error only when enumeration found
  // nothing more specific to report.
  let shapeOk = issues.length === 0;
  if (shapeOk) {
    try {
      validatePlanShape(plan, `plan ${key}`);
    } catch (e) {
      shapeOk = false;
      issues.push({
        code: e.code || 'PLAN_MALFORMED', message: e.message,
      });
    }
  }

  const out = report(issues);
  out.declaredWaveOrder = Array.isArray(plan.waveOrder)
    ? [...plan.waveOrder] : null;
  if (!shapeOk || issues.length > 0) return out;

  // Valid: topological order by Kahn levels over the stored order (the
  // DAG is proven acyclic by validateDag above), then readiness/status
  // through the existing derived machinery.
  const done = new Set();
  const levels = [];
  const order = [];
  while (done.size < entries.length) {
    const level = entries.filter((e) => !done.has(e.key)
      && e.dependsOn.every((d) => done.has(d))).map((e) => e.key);
    if (level.length === 0) break; // unreachable for a validated DAG
    levels.push(level);
    for (const k of level) { done.add(k); order.push(k); }
  }
  out.topologicalOrder = order;
  out.derivedWaves = levels;
  try {
    out.derivedStatus = planStatus(ctx, key).derivedStatus;
  } catch { out.derivedStatus = null; }
  try {
    const next = nextPlanTasks(ctx, key);
    out.readiness = {
      ready: next.filter((n) => n.status === 'ready').map((n) => n.key),
      blocked: next.filter((n) => n.status === 'blocked')
        .map((n) => ({ key: n.key, blockedBy: n.blockedBy })),
    };
  } catch {
    // nextPlanTasks fails closed on the first unreadable member; mirror
    // previewPlan and enumerate them instead of failing the report.
    for (const t of plan.tasks) {
      try { getTask(ctx, t.id); } catch { out.unreadableMembers.push(t.key); }
    }
  }
  return out;
}
