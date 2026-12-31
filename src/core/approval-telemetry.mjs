// SPDX-License-Identifier: Apache-2.0
// Read-only approval telemetry: decision-checkpoint volume and latency over
// stored approval records. Aggregate only: no actor names, comments, target
// summaries or free text are copied out. Nothing is written and no new
// telemetry is recorded; this derives bounded numbers from records that the
// approval ledger already stores.
import { listApprovals } from './approvals.mjs';

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.max(0, rank - 1)];
}

function increment(map, key) {
  map[key] = (map[key] ?? 0) + 1;
}

function targetClass(approval) {
  const target = approval?.target;
  if (!target || typeof target !== 'object') return 'unknown';
  if (target.kind === 'artifact') {
    return `artifact:${typeof target.artifactKind === 'string'
      ? target.artifactKind : 'unknown'}`;
  }
  return typeof target.kind === 'string' ? target.kind : 'unknown';
}

const DAY_MS = 86400000;

function round6(value) {
  return Number(value.toFixed(6));
}

function utcDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function parseTime(value) {
  const ms = Date.parse(typeof value === 'string' ? value : '');
  return Number.isFinite(ms) ? ms : null;
}

// Pure aggregation over already-validated approval records. `nowMs` is
// optional and only used for pending-age percentiles; without it those
// percentiles stay null instead of reading the wall clock.
export function summarizeApprovalTelemetry(approvals, {
  malformed = 0, truncated = false, nowMs = null,
} = {}) {
  if (!Array.isArray(approvals)) {
    throw new TypeError('summarizeApprovalTelemetry expects an array');
  }
  const byStatus = {};
  const byTarget = {};
  const byAnswer = {};
  const firstResponseLatencies = [];
  const pendingAges = [];
  const decisionsByDay = {};
  let answers = 0;
  let reAnswers = 0;
  let minCreatedMs = null;
  let maxEventMs = null;
  const observe = (ms) => {
    if (ms === null) return;
    if (minCreatedMs === null || ms < minCreatedMs) minCreatedMs = ms;
    if (maxEventMs === null || ms > maxEventMs) maxEventMs = ms;
  };
  const now = Number.isFinite(nowMs) ? nowMs : null;
  for (const approval of approvals) {
    increment(byStatus, typeof approval?.status === 'string'
      ? approval.status : 'unknown');
    increment(byTarget, targetClass(approval));
    const createdMs = parseTime(approval?.createdAt);
    if (createdMs !== null) observe(createdMs);
    const updatedMs = parseTime(approval?.updatedAt);
    if (updatedMs !== null) observe(updatedMs);
    const history = Array.isArray(approval?.history) ? approval.history : [];
    let firstAnswered = false;
    for (const entry of history) {
      if (!entry || entry.event !== 'answered') continue;
      answers += 1;
      increment(byAnswer, typeof entry.answer === 'string'
        ? entry.answer : 'unknown');
      const answeredMs = parseTime(entry.at);
      if (answeredMs !== null) {
        observe(answeredMs);
        increment(decisionsByDay, utcDay(answeredMs));
      }
      if (firstAnswered) {
        reAnswers += 1;
        continue;
      }
      firstAnswered = true;
      if (createdMs !== null && answeredMs !== null
          && answeredMs >= createdMs) {
        firstResponseLatencies.push(answeredMs - createdMs);
      }
    }
    if (approval?.status === 'pending' && now !== null
        && createdMs !== null) {
      pendingAges.push(Math.max(0, now - createdMs));
    }
  }
  firstResponseLatencies.sort((a, b) => a - b);
  pendingAges.sort((a, b) => a - b);
  const spanMs = minCreatedMs !== null && maxEventMs !== null
    ? Math.max(0, maxEventMs - minCreatedMs) : null;
  const spanDays = spanMs !== null && spanMs > 0
    ? round6(spanMs / DAY_MS) : null;
  let peakDayDecisions = null;
  for (const [date, count] of Object.entries(decisionsByDay)) {
    if (peakDayDecisions === null || count > peakDayDecisions.decisions) {
      peakDayDecisions = { date, decisions: count };
    }
  }
  const pendingBacklog = byStatus.pending ?? 0;
  return {
    schemaVersion: 1,
    source: 'decisions/approvals',
    privacy: {
      aggregateOnly: true,
      identitiesIncluded: false,
      commentsIncluded: false,
      targetsIncluded: false,
    },
    coverage: {
      total: approvals.length,
      malformed: Number.isSafeInteger(malformed) ? malformed : 0,
      truncated: truncated === true,
    },
    volume: {
      total: approvals.length,
      byStatus,
      byTarget,
      answers,
      reAnswers,
    },
    latencyMs: {
      firstResponseSample: firstResponseLatencies.length,
      firstResponseP50: percentile(firstResponseLatencies, 50),
      firstResponseP95: percentile(firstResponseLatencies, 95),
      firstResponseMax: percentile(firstResponseLatencies, 100),
      pendingSample: pendingAges.length,
      pendingP50: percentile(pendingAges, 50),
      pendingP95: percentile(pendingAges, 95),
      pendingMax: percentile(pendingAges, 100),
    },
    fatigue: {
      scope: 'aggregate-workload-only',
      pendingBacklog,
      reAnswers,
      reAnswerRatio: answers === 0 ? null : round6(reAnswers / answers),
      observedWindow: minCreatedMs === null || maxEventMs === null
        ? null
        : {
          from: new Date(minCreatedMs).toISOString(),
          to: new Date(maxEventMs).toISOString(),
          spanMs,
          spanDays,
        },
      approvalsPerDay: spanDays === null
        ? null : round6(approvals.length / spanDays),
      decisionsPerDay: spanDays === null
        ? null : round6(answers / spanDays),
      peakDayDecisions,
      interpretation: 'Aggregate workload and churn indicator over the '
        + 'recorded ledger; no per-person timelines, no individual fatigue '
        + 'score and no surveillance.',
    },
    bounds: {
      sourceScan: 'bounded-store-listing',
      note: 'Aggregate decision-checkpoint telemetry only; not surveillance, '
        + 'no per-actor timelines and no content fields.',
    },
  };
}

// Read-only store aggregation: one bounded listing + record read per
// approval through listApprovals. An unreadable/invalid store degrades to an
// explicit error marker so a metrics surface never aborts on it.
export function approvalTelemetry(ctx, opts = {}) {
  let listed;
  try {
    listed = listApprovals(ctx);
  } catch (e) {
    return {
      schemaVersion: 1,
      source: 'decisions/approvals',
      error: {
        code: e?.code ?? 'INTERNAL',
        message: String(e?.message ?? e),
      },
    };
  }
  return summarizeApprovalTelemetry(listed.approvals, {
    malformed: listed.malformed.length,
    truncated: listed.truncated,
    nowMs: opts.nowMs ?? Date.now(),
  });
}
