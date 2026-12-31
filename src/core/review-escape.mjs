// SPDX-License-Identifier: Apache-2.0
// Review independence protocol and defect-escape measurement. Pure
// derivations over recorded task history; no task text, actor identity or
// free text is copied into the result.
//
// Honest scope: Scopegrain records review evidence and state transitions,
// not semantic defect labels. The recorded proxy for an escaped defect is a
// task that passed ACCEPT (review + verification) and later re-entered ACT
// (post-accept rework). That proxy is named in the output, never presented
// as a defect count. Identifiers in review evidence remain declarations, not
// authenticated identity.
import { listTasks } from './tasks.mjs';

export const REVIEW_ESCAPE_PROTOCOL = Object.freeze({
  schemaVersion: 1,
  metric: 'post-accept-rework-proxy',
  arms: Object.freeze([
    'fresh-registered', 'fresh-declared', 'waived', 'same-context', 'absent',
    'invalid',
  ]),
  independence: 'Reviewer context, session or model must differ from the '
    + 'author; schemaVersion 2 resolves distinct registered sessions, while '
    + 'declared labels and waivers remain declared attestations.',
  highRisk: 'High-risk work additionally requires an explicit human signature '
    + 'in the review (not only a second agent or label) and self-review is '
    + 'never the only gate; the record has no separate enforced human-signature '
    + 'field, so this stays a declared protocol obligation.',
  comparison: 'compareReviewArms aggregates explicitly labelled observations '
    + 'for arms such as independent and self-review; it never fills missing '
    + 'counts or invents runs.',
  offlineFixture: 'tests/fixtures/approvals-review-wave-review-escape.json '
    + 'reproduced by node --test '
    + 'tests/approvals-review-wave-review-escape.test.mjs',
  spendNetworkLimit: 'Real independent-review runs with distinct models require '
    + 'network/model spend and explicit authorization; no real model runs were '
    + 'executed for this offline evidence, so the fixture is synthetic and not '
    + 'a claim of measured efficacy.',
});

export const REVIEW_ARMS = Object.freeze([
  'fresh-registered', 'fresh-declared', 'waived', 'same-context', 'absent',
  'invalid',
]);

const ARM_LABELS = Object.freeze({
  'fresh-registered': 'schemaVersion 2 fresh review with distinct registered sessions',
  'fresh-declared': 'schemaVersion 1 fresh review with declared context labels',
  waived: 'explicit owner waiver',
  'same-context': 'declared same-context review (author and reviewer labels match)',
  absent: 'no review evidence recorded',
  invalid: 'unrecognized review shape',
});

// Classify one task's review evidence into an arm. Read-only and total.
export function reviewArmOfTask(task) {
  const review = task?.review;
  if (review === null || review === undefined) return 'absent';
  if (typeof review !== 'object' || Array.isArray(review)) return 'invalid';
  if (review.mode === 'waived') return 'waived';
  if (review.mode !== 'fresh') return 'invalid';
  if (review.schemaVersion === 2) return 'fresh-registered';
  // Legacy reviews may omit schemaVersion; treat absent/1 the same.
  if (review.schemaVersion === undefined || review.schemaVersion === 1) {
    if (typeof review.authorContext === 'string'
        && typeof review.reviewerContext === 'string'
        && review.authorContext === review.reviewerContext) {
      return 'same-context';
    }
    return 'fresh-declared';
  }
  return 'invalid';
}

function rate(escaped, accepted) {
  return accepted === 0 ? null : Number((escaped / accepted).toFixed(6));
}

function emptyArm() {
  return { accepted: 0, escaped: 0 };
}

// defectEscapeReport(tasks): post-ACCEPT rework proxy grouped by review arm.
// A task counts as accepted when its history records a transition to ACCEPT;
// it counts as escaped when the same history later records ACCEPT -> ACT.
// Tasks without an ACCEPT transition are ignored (not a review population).
export function defectEscapeReport(tasks) {
  if (!Array.isArray(tasks)) {
    throw new TypeError('defectEscapeReport expects an array of tasks');
  }
  const byArm = {};
  for (const arm of REVIEW_ARMS) byArm[arm] = emptyArm();
  let accepted = 0;
  let escaped = 0;
  let scanned = 0;
  for (const task of tasks) {
    if (!task || typeof task !== 'object') continue;
    scanned += 1;
    const history = Array.isArray(task.history) ? task.history : [];
    let reachedAccept = false;
    let escapedTask = false;
    for (const h of history) {
      if (!h || h.event !== 'transition') continue;
      if (h.to === 'ACCEPT') reachedAccept = true;
      if (reachedAccept && h.from === 'ACCEPT' && h.to === 'ACT') {
        escapedTask = true;
      }
    }
    if (!reachedAccept) continue;
    accepted += 1;
    const arm = reviewArmOfTask(task);
    byArm[arm].accepted += 1;
    if (escapedTask) {
      escaped += 1;
      byArm[arm].escaped += 1;
    }
  }
  const arms = {};
  for (const arm of REVIEW_ARMS) {
    arms[arm] = {
      ...byArm[arm],
      escapeRate: rate(byArm[arm].escaped, byArm[arm].accepted),
      label: ARM_LABELS[arm],
    };
  }
  return {
    schemaVersion: 1,
    basis: 'post-accept-rework-proxy',
    limitation: 'No semantic defect labels exist in the record; ACCEPT -> ACT '
      + 'rework is a proxy for a defect that escaped review, not a defect count.',
    scanner: { tasksScanned: scanned, accepted },
    accepted,
    escaped,
    escapeRate: rate(escaped, accepted),
    byArm: arms,
  };
}

// Seeded/fixture comparison helper for the protocol: aggregate explicit
// labelled outcomes per arm. Callers must pass real observations or a
// clearly labelled fixture; the helper never fills missing counts.
export function compareReviewArms(samples) {
  if (!Array.isArray(samples)) {
    throw new TypeError('compareReviewArms expects an array of samples');
  }
  const arms = {};
  for (const sample of samples) {
    if (!sample || typeof sample !== 'object') continue;
    const arm = typeof sample.arm === 'string' && sample.arm !== ''
      ? sample.arm : 'unlabelled';
    if (!Number.isSafeInteger(sample.accepted) || sample.accepted < 0
        || !Number.isSafeInteger(sample.escaped) || sample.escaped < 0
        || sample.escaped > sample.accepted) {
      throw new TypeError(
        'compareReviewArms samples require integer 0 <= escaped <= accepted');
    }
    const row = arms[arm] ?? (arms[arm] = { accepted: 0, escaped: 0 });
    row.accepted += sample.accepted;
    row.escaped += sample.escaped;
  }
  const rows = {};
  for (const arm of Object.keys(arms).sort()) {
    rows[arm] = {
      ...arms[arm],
      escapeRate: rate(arms[arm].escaped, arms[arm].accepted),
    };
  }
  const independent = rows.independent ?? null;
  const selfReview = rows['self-review'] ?? null;
  const delta = independent !== null && selfReview !== null
    && independent.escapeRate !== null && selfReview.escapeRate !== null
    ? Number((selfReview.escapeRate - independent.escapeRate).toFixed(6))
    : null;
  return {
    schemaVersion: 1,
    arms: rows,
    comparison: {
      independentEscapeRate: independent?.escapeRate ?? null,
      selfReviewEscapeRate: selfReview?.escapeRate ?? null,
      selfMinusIndependent: delta,
    },
  };
}

// Read-only store wrapper for reports/tools: one listTasks scan over the
// recorded task store. An unreadable store degrades to an explicit error
// marker instead of aborting a metrics surface.
export function reviewEscapeReport(ctx) {
  try {
    return defectEscapeReport(listTasks(ctx).tasks);
  } catch (e) {
    return {
      schemaVersion: 1,
      basis: 'post-accept-rework-proxy',
      error: {
        code: e?.code ?? 'INTERNAL',
        message: String(e?.message ?? e),
      },
    };
  }
}
