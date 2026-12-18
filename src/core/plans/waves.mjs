// SPDX-License-Identifier: Apache-2.0
// Declared-wave scheduling derived from stored tasks and dependency
// readiness: planWaves / planWaveReadiness.
import { getPlan, nextPlanTasks } from './read.mjs';
import { OWNER_DECISION_BLOCKING_CLASS } from './validation.mjs';

function emptyWaveCounts() {
  return {
    total: 0, ready: 0, blocked: 0, active: 0, closed: 0, triaged: 0,
    abandoned: 0,
    residual: 0, ownerDecision: 0,
  };
}

function countWaveMembers(members) {
  const counts = emptyWaveCounts();
  for (const m of members) {
    counts.total += 1;
    if (Object.hasOwn(counts, m.status)) counts[m.status] += 1;
    if (m.origin?.kind === 'residual') counts.residual += 1;
    if (m.blocking?.class === OWNER_DECISION_BLOCKING_CLASS
        && m.blocking.status === 'pending') {
      counts.ownerDecision += 1;
    }
  }
  return counts;
}

function summarizeWaveMembers(members) {
  const lanes = new Map();
  for (const m of members) {
    const lane = m.lane ?? null;
    if (!lanes.has(lane)) lanes.set(lane, []);
    lanes.get(lane).push(m);
  }
  return {
    counts: countWaveMembers(members),
    lanes: [...lanes.entries()].map(([lane, laneMembers]) => ({
      lane,
      laneMode: lane === null ? 'not-lane-constrained' : 'serial-within-lane',
      tasks: laneMembers.map((m) => m.key),
      counts: countWaveMembers(laneMembers),
    })),
    tasks: members,
  };
}

// Declared-wave readiness is an overlay on live readiness. It deliberately
// complements rather than replaces the derived DAG schedule: waveOrder
// coordinates human/host cohorts and lanes, while dependency depth remains
// the machine authority for what may start. All plan members are counted,
// including closed and triaged members, so a wave retrospective does not
// lose work already done or intentionally dropped.
function buildDeclaredWaveReadiness(plan, readiness) {
  if (plan.schemaVersion !== 3 || !Array.isArray(plan.waveOrder)) return null;
  const live = new Map(readiness.map((t) => [t.key, t]));
  const members = plan.tasks.map((t) => {
    const r = live.get(t.key) ?? {};
    return {
      key: t.key,
      id: r.id ?? t.id,
      state: r.state ?? null,
      status: r.status ?? 'unknown',
      blockedBy: r.blockedBy ?? [],
      wave: t.wave ?? null,
      lane: t.lane ?? null,
      origin: t.origin ?? null,
      blocking: t.blocking ?? null,
      triage: t.triage ?? null,
      triageReason: t.triageReason ?? null,
    };
  });
  const grouped = new Map(plan.waveOrder.map((wave) => [wave, []]));
  const unassigned = [];
  for (const m of members) {
    if (m.wave !== null && grouped.has(m.wave)) grouped.get(m.wave).push(m);
    else unassigned.push(m);
  }
  return {
    semantics: 'declared-cohorts-complement-derived-dag-waves',
    ordering: [...plan.waveOrder],
    waves: plan.waveOrder.map((wave) => ({
      wave,
      ...summarizeWaveMembers(grouped.get(wave)),
    })),
    unassigned: { wave: null, ...summarizeWaveMembers(unassigned) },
    counts: countWaveMembers(members),
  };
}

// Execution schedule: groups a plan's open, non-triaged tasks into waves
// by dependency depth. A task enters wave W once every unfinished
// dependency sits in an earlier wave; finished deps (CLOSE or terminal
// disposition) are already satisfied. Abandoned members are terminal
// failures: never scheduled, reported under `abandoned`.
// Tasks in the same wave are dependency-free among themselves and safe
// to run in parallel — the host executes; the harness only schedules.
export function planWaves(ctx, key) {
  const plan = getPlan(ctx, key);
  const statuses = new Map(nextPlanTasks(ctx, key).map((t) => [t.key, t]));
  const depth = new Map();
  const waves = [];
  const depsOf = new Map(plan.tasks.map((t) => [t.key, t.dependsOn ?? []]));
  // Task 685 (design decision (b)): a blocked member whose transitive
  // unfinished set intersects an ABANDON member WITHOUT a workflow
  // terminal disposition (discarded/cancelled) is permanently blocked —
  // that ABANDON is absorbing (policy/workflow.json) and never satisfies
  // a dependent (task 256) — so it must never enter a wave; it remains in
  // `unscheduled` carrying its blockedBy reason. The bounded exception
  // is ABANDON+discarded/cancelled (task 726): isFinishedPlanMember
  // counts it as finished, nextPlanTasks leaves it out of `unfinished`,
  // so its dependents are never blocked by it and never reach this set
  // via it (the member itself still reports status 'abandoned' and is
  // never scheduled). This deliberately diverges from the triage-block
  // precedent: a triaged dependency can still finish (the annotation is
  // reversible), so dependency-depth grouping stays informative there,
  // while an ABANDON without a terminal disposition never can.
  const abandonedKeys = new Set([...statuses.values()]
    .filter((t) => t.status === 'abandoned').map((t) => t.key));
  const neverSchedulable = new Set([...statuses.values()]
    .filter((t) => t.status === 'blocked'
      && (t.blockedBy ?? []).some((d) => abandonedKeys.has(d)))
    .map((t) => t.key));
  const pending = new Set([...statuses.entries()]
    .filter(([, t]) => t.status === 'ready' || t.status === 'blocked'
      || t.status === 'active')
    .map(([k]) => k));
  let safety = pending.size + 1;
  while (pending.size > 0 && safety-- > 0) {
    const wave = [];
    for (const k of pending) {
      if (neverSchedulable.has(k)) continue; // task 685: abandon-blocked
      const unsatisfied = (depsOf.get(k) ?? [])
        .filter((d) => pending.has(d));
      if (unsatisfied.length === 0) wave.push(k);
    }
    if (wave.length === 0) break; // cyclic/unsatisfiable remainder
    for (const k of wave) {
      pending.delete(k);
      depth.set(k, waves.length);
    }
    waves.push(wave.map((k) => {
      const t = statuses.get(k);
      return { key: k, id: t.id, state: t.state, status: t.status,
        ...(t.reasons !== undefined ? { reasons: t.reasons } : {}),
        ...(t.triage !== undefined ? { triage: t.triage } : {}),
        ...(t.wave !== undefined ? { wave: t.wave } : {}),
        ...(t.lane !== undefined ? { lane: t.lane } : {}),
        ...(t.origin !== undefined ? { origin: t.origin } : {}),
        ...(t.blocking !== undefined ? { blocking: t.blocking } : {}) };
    }));
  }
  const readiness = [...statuses.values()];
  return {
    plan: { key: plan.key, title: plan.title },
    waves: waves.map((tasks, i) => {
      const laneGroups = [...tasks.reduce((lanes, t) => {
        const lane = t.lane ?? null;
        if (!lanes.has(lane)) lanes.set(lane, []);
        lanes.get(lane).push(t.key);
        return lanes;
      }, new Map()).entries()].map(([lane, keys]) => ({
        lane,
        laneMode: lane === null ? 'not-lane-constrained' : 'serial-within-lane',
        tasks: keys,
      }));
      return {
        wave: i,
        // Dependency-parallel remains the legacy meaning of `parallel`; lanes
        // are a coordination protocol layered on top. A host that honors lanes
        // treats entries in one lane as a serial channel and may parallelize
        // across distinct lanes only when scope/policy allow it.
        parallel: tasks.length > 1,
        lanes: laneGroups,
        laneParallelWidth: laneGroups.reduce((width, group) => width
          + (group.lane === null ? group.tasks.length : 1), 0),
        tasks,
      };
    }),
    waveReadiness: buildDeclaredWaveReadiness(plan, readiness),
    unscheduled: [...pending].map((k) => ({ key: k,
      ...(statuses.get(k) ?? {}) })),
    // `closed` = members nextPlanTasks reports closed (CLOSE or a
    // terminal disposition on a non-ABANDON member). ABANDON members
    // report `abandoned` even when ABANDON+discarded/cancelled counts
    // as finished/done in planStatus (task 726): `closed` here is the
    // scheduling-status bucket, not exactly planStatus's done set.
    closed: [...statuses.values()].filter((t) => t.status === 'closed')
      .map((t) => t.key),
    abandoned: [...statuses.values()].filter((t) => t.status === 'abandoned')
      .map((t) => t.key),
    triaged: [...statuses.values()].filter((t) => t.status === 'triaged')
      .map((t) => ({ key: t.key, triage: t.triage, reason: t.triageReason })),
  };
}

// Read model used by the CLI: the derived DAG schedule plus the declared
// cohort overlay in one bounded payload. `declared` is null for plans that
// do not opt into waveOrder; `derived` remains populated either way.
export function planWaveReadiness(ctx, key) {
  const schedule = planWaves(ctx, key);
  return {
    schemaVersion: 1,
    plan: schedule.plan,
    declared: schedule.waveReadiness,
    derived: {
      waves: schedule.waves,
      unscheduled: schedule.unscheduled,
      closed: schedule.closed,
      abandoned: schedule.abandoned,
      triaged: schedule.triaged,
    },
  };
}
