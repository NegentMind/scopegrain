// SPDX-License-Identifier: Apache-2.0
// Read-only gates over current declared facts and content-bound approvals.
// This is not identity/execution authentication, a cross-file transaction,
// workflow-edge authorization or interception of native host tools.
import { err } from './errors.mjs';
import { validateMethodologyMode } from './config.mjs';
import { classifyWork, allScenarioRefs } from './methodology-data.mjs';
import { collectFormalBindings } from './formal-bindings.mjs';
import { describeApprovalTarget, getApproval } from './approvals.mjs';
import {
  canonicalDigest, canonicalJSON, taskStaticProjection,
} from './digests.mjs';
import { getArtifact } from './artifacts.mjs';
import { unresolvedQuestions } from './clarify.mjs';
import { getTask, listTasks } from './tasks.mjs';
import {
  getPlan, isFinishedPlanMember, listPlans, planBlockersForTask,
  planMembershipsForTask,
} from './plans.mjs';
import { validateReview, validateVerification, assertFormalVerificationBound } from './evidence.mjs';
import { validateVerificationRunBindings } from './verify-runs.mjs';
import { validateRegisteredReviewContexts } from './review-independence.mjs';
import { resolveInside } from './paths.mjs';
import { actionsFor, loadMethodologyPolicy } from './policy.mjs';
import { applyPreActionHooks, loadHooksPolicy } from './hooks-policy.mjs';
import { personalSandboxAllowsEdit } from './personal-policy.mjs';
import { budgetStatus } from './budgets.mjs';
import { checklistFindings } from './checklists.mjs';
import {
  MIGRATION_HISTORY_EVENT, validateTaskMigrationLineage,
} from './migrations.mjs';

const INPUT_KEYS = new Set(['taskId', 'to', 'outcomeEvidenceId']);
const FORWARD_SOURCES = new Set(['STALL', 'PLAN', 'RESEARCH']);
const PROGRESS_STATES = new Set(['VERIFY', 'EVALUATE', 'REVIEW', 'ACCEPT', 'COLLATERAL']);
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Issues carry optional identity fields (planKey/memberKey/dependencyKey)
// when the finding belongs to a concrete plan edge: readiness dedupes on them
// so one open dependency reported by two layers is one reason, not two.
const issue = (code, message, at = {}) => ({ code, message, ...at });
const sameId = (a, b) => typeof a === 'string' && typeof b === 'string'
  && a.toLowerCase() === b.toLowerCase();
const pairKey = (r) => `${r.requirementId.toLowerCase()}/${r.scenarioId.toLowerCase()}`;
const scopeKey = (s) => canonicalJSON({
  paths: [...s.paths].sort(), effects: [...s.effects].sort(),
});

function checkApproval(ctx, input, expectedDigest, issues) {
  const label = input.artifactKind ?? input.kind;
  let desc;
  try { desc = describeApprovalTarget(ctx, input); }
  catch (e) {
    issues.push(issue(e.code, `${label} approval target: ${e.message}`));
    return;
  }
  if (desc.target.digest !== expectedDigest) {
    issues.push(issue('APPROVAL_STALE',
      `${label} current target digest does not match collected bindings`));
  }
  let a;
  try { a = getApproval(ctx, desc.target.digest); }
  catch (e) {
    issues.push(issue(e.code, `${label} approval: ${e.message}`));
    return;
  }
  if (a.status !== 'approved') {
    issues.push(issue('APPROVAL_NOT_APPROVED',
      `${label} approval status is '${a.status}', not approved`));
  }
  const t = a.target;
  const current = desc.target;
  if (t.kind !== current.kind || t.artifactKind !== current.artifactKind
      || t.digest !== current.digest
      || (current.kind === 'plan'
        ? t.id !== current.id : !sameId(t.id, current.id))) {
    issues.push(issue('APPROVAL_STALE',
      `${label} approved target does not match the current target`));
  }
  if (scopeKey(a.scope) !== scopeKey(desc.scope)) {
    issues.push(issue('APPROVAL_SCOPE_CHANGED',
      `${label} approval scope differs from current exact paths/effects`));
  }
}

// Continuing migration lineage is orthogonal to the normal content-bound
// spec/design/task approvals. The migration-specific validator already
// collapses artifact, approval, journal and digest drift into its stable
// domain error; the gate reports that code as an accumulated issue instead
// of throwing past the remaining independent checks.
function checkMigrationLineage(ctx, task, issues) {
  try {
    validateTaskMigrationLineage(ctx, task);
  } catch (e) {
    issues.push(issue('MIGRATION_LINEAGE_INVALID',
      e && e.code === 'MIGRATION_LINEAGE_INVALID'
        ? e.message
        : `migration lineage validation failed: ${e?.code ?? 'UNKNOWN'}: ${e?.message ?? e}`));
  }
}

// Contract lock (task 353, declared in policy/workflow.json
// constraints.specLockRequiredSections and pinned in transition.mjs):
// entering ACT on a formal task requires the bound specification to have
// every section populated. There is no stored `spec_locked` field and no
// second state machine: structured spec artifacts are immutable and the
// pre-existing digest-bound spec approval (checkApproval below, which must
// approve the CURRENT spec bytes) is the lock; this check only refuses to
// lock an incomplete specification. Section -> spec-data mapping:
//   purpose            outcome.statement (non-empty)
//   scope              scope[] (non-empty)
//   acceptanceCriteria requirements[].scenarios[].then (non-empty)
//   risksDependencies  constraints[] (non-empty) or a subspec link of
//                      type 'dependency'
//   verification       outcome.evidencePlan (non-empty)
// Stored-data validation already guarantees the non-empty text fields, so
// in practice scope/risksDependencies are the sections a spec author can
// still leave empty; the full check stays as defense in depth.
const SPEC_LOCK_SECTIONS = [
  ['purpose', 'outcome.statement'],
  ['scope', 'scope[]'],
  ['acceptanceCriteria', 'requirements[].scenarios[].then'],
  ['risksDependencies', 'constraints[] or dependency subspec link'],
  ['verification', 'outcome.evidencePlan'],
];
const nonEmptyText = (v) => typeof v === 'string' && v.trim() !== '';

function specLockMissingSections(data) {
  const missing = [];
  const outcome = data?.outcome;
  if (!nonEmptyText(outcome?.statement)) missing.push(SPEC_LOCK_SECTIONS[0]);
  if (!Array.isArray(data?.scope) || data.scope.length === 0) {
    missing.push(SPEC_LOCK_SECTIONS[1]);
  }
  const requirements = data?.requirements;
  if (!Array.isArray(requirements) || requirements.length === 0
      || requirements.some((r) => !Array.isArray(r?.scenarios)
        || r.scenarios.length === 0
        || r.scenarios.some((s) => !nonEmptyText(s?.then)))) {
    missing.push(SPEC_LOCK_SECTIONS[2]);
  }
  const hasDependencyLink = Array.isArray(data?.subspecs)
    && data.subspecs.some((l) => l?.type === 'dependency');
  if (!(Array.isArray(data?.constraints) && data.constraints.length > 0)
      && !hasDependencyLink) {
    missing.push(SPEC_LOCK_SECTIONS[3]);
  }
  if (!nonEmptyText(outcome?.evidencePlan)) missing.push(SPEC_LOCK_SECTIONS[4]);
  return missing;
}

function checkDependencies(task, b, issues) {
  if (!b.plan) return;
  const refs = new Map(b.plan.tasks.map((r) => [r.key, r]));
  const actual = new Map(b.planTasks.map((t) => [t.id.toLowerCase(), t]));
  const current = b.plan.tasks.find((r) => sameId(r.id, task.id));
  if (!current) return; // collector already reports invalid membership
  const seen = new Set();
  const pending = [...current.dependsOn];
  while (pending.length > 0) {
    const key = pending.pop();
    if (seen.has(key)) continue;
    seen.add(key);
    const ref = refs.get(key); // DAG and keys validated by the actual getter
    if (!ref) continue;
    const ancestor = actual.get(ref.id.toLowerCase());
    if (ancestor && !isFinishedPlanMember(ancestor)) {
      issues.push(issue('PLAN_DEPENDENCY_OPEN',
        `plan dependency '${key}' (${ref.id}) must be CLOSE, currently ${ancestor.state}`,
        { planKey: b.plan.key, memberKey: current.key, dependencyKey: key }));
    }
    // Even a closed direct dependency cannot hide an unfinished ancestor.
    pending.push(...ref.dependsOn);
  }
}

// Advisory mirror of the ACCEPT gate in evaluateTaskTransition: bound
// checklist items still pending/failed make the methodology evaluation
// report not-allowed, so converge/check surfaces see the same block the
// transition enforces.
function checkChecklist(ctx, task, issues) {
  for (const f of checklistFindings(ctx, task.id)) {
    issues.push(issue(f.code, f.detail));
  }
}

function checkAcceptance(ctx, task, issues, { formal = false } = {}) {
  let verification = null;
  try {
    verification = validateVerification(task.verification);
    if (formal) assertFormalVerificationBound(verification);
    if (verification.schemaVersion === 2) {
      validateVerificationRunBindings(ctx, verification);
    }
  } catch (e) {
    issues.push(issue(e.code, `verification: ${e.message}`));
  }
  try {
    const review = validateReview(task.review, task);
    if (review.mode === 'fresh'
        && /** @type {any} */ (review).schemaVersion === 2) {
      validateRegisteredReviewContexts(ctx, task, review);
    }
  } catch (e) {
    issues.push(issue(e.code, `review: ${e.message}`));
  }
  return verification;
}

function checkOutcome(ctx, task, b, verification, previousRevision, issues) {
  if (verification && b.spec) {
    const known = new Set(allScenarioRefs(b.spec).map(pairKey));
    const expected = new Set(b.scenarioRefs.map(pairKey));
    const actual = new Set((verification.coverage ?? []).map(pairKey));
    if ([...actual].some((k) => !known.has(k))
        || actual.size !== expected.size
        || [...expected].some((k) => !actual.has(k))) {
      issues.push(issue('SCENARIO_COVERAGE_MISMATCH',
        'verification coverage must exactly match this task assigned scenarios in the current spec'));
    }
  }
  const id = verification?.outcomeEvidenceId;
  if (!id) {
    issues.push(issue('OUTCOME_REQUIRED',
      'formal ACCEPT requires verification.outcomeEvidenceId'));
    return;
  }
  let report;
  try { report = getArtifact(ctx, 'report', id); }
  catch (e) {
    issues.push(issue(e.code, `outcome report ${id}: ${e.message}`));
    return;
  }
  if (report.schemaVersion !== 2 || !report.data) {
    issues.push(issue('OUTCOME_BINDING_MISMATCH',
      `outcome report ${id} must be a typed V2 report`));
  } else {
    // Nine existing typed fields; the verification projection deliberately
    // excludes the locator so report identity cannot hash itself.
    const expected = {
      schemaVersion: 1, taskId: task.id, taskRevision: previousRevision,
      taskDigest: b.taskDigest, specId: b.spec?.id ?? task.specId,
      specDigest: b.specDigest, designDigest: b.designDigest,
      planDigest: b.planDigest,
      verificationDigest: canonicalDigest({
        checks: verification.checks, coverage: verification.coverage ?? [],
      }),
    };
    for (const [key, value] of Object.entries(expected)) {
      const equal = key === 'taskId' || key === 'specId'
        ? sameId(report.data[key], value) : report.data[key] === value;
      if (!equal) {
        issues.push(issue('OUTCOME_BINDING_MISMATCH',
          `outcome report ${id} ${key} does not match current task/bindings`));
      }
    }
  }
  checkApproval(ctx, { kind: 'artifact', artifactKind: 'report', id },
    canonicalDigest(report), issues);
}

// Task-bound subset of checkOutcome shared by the plan closeContract
// layer and the light ACCEPT route (task 260, H-12). The formal ACCEPT
// route keeps the full checkOutcome above untouched (spec/design/plan
// digests and scenario coverage). Light tasks have no spec/design
// bindings and typed outcome data always carries non-null spec fields
// (outcome-data.mjs), so specDigest/designDigest/planDigest and
// scenario coverage CANNOT be validated for light members: they are
// deliberately not evaluated here, and callers must declare them not
// validated rather than report this subset as the full formal check.
// `report` is already loaded by the caller, so resolution failures keep
// the caller's own wording/code.
function checkOutcomeTaskBinding(ctx, task, report, verification,
    expectedRevision, { checkRevision = true } = {}) {
  const issues = [];
  const id = report.id;
  if (report.schemaVersion !== 2 || !report.data) {
    issues.push(issue('OUTCOME_BINDING_MISMATCH',
      `outcome report ${id} must be a typed V2 report bound to this task; `
      + 'existence alone is not outcome evidence'));
  } else {
    const expected = {
      taskId: task.id,
      taskDigest: canonicalDigest(taskStaticProjection(task)),
      verificationDigest: Array.isArray(verification?.checks)
        ? canonicalDigest({
          checks: verification.checks, coverage: verification.coverage ?? [],
        })
        : null,
    };
    if (checkRevision) expected.taskRevision = expectedRevision;
    const absent = (v) => v === null || v === undefined;
    const lightTask = absent(task.specId) && absent(task.designId);
    if (lightTask) {
      // Light outcomes carry no formal bindings: the typed data must state
      // that explicitly as null instead of accepting forged spec/design/plan
      // digests that no light gate could ever validate.
      expected.specId = null;
      expected.specDigest = null;
      expected.designDigest = null;
      expected.planDigest = null;
    } else if (typeof task.specId === 'string') {
      expected.specId = task.specId;
    }
    for (const [key, value] of Object.entries(expected)) {
      let equal;
      if (value === null) equal = report.data[key] === null;
      else if (key === 'taskId' || key === 'specId') {
        equal = sameId(report.data[key], value);
      } else equal = report.data[key] === value;
      if (!equal) {
        issues.push(issue('OUTCOME_BINDING_MISMATCH',
          `outcome report ${id} ${key} does not match current task/bindings`));
      }
    }
  }
  checkApproval(ctx, { kind: 'artifact', artifactKind: 'report', id },
    canonicalDigest(report), issues);
  return issues;
}

// Declared remainder of the closeContract outcome bar (task 260): this
// layer enforces typed form plus task/verification binding for every
// member alike, but never the spec-level digests or scenario coverage.
// Formal ACCEPT enforces those via checkOutcome; light members have no
// such bindings to validate against, and since 2027-01-01 a light outcome
// must carry null specId/specDigest/designDigest/planDigest (enforced, not
// merely ignored) while the closeContract gate still never compares them
// against a real spec/design/plan or checks scenario coverage.
const OUTCOME_NOT_ENFORCED_BY_CLOSE_CONTRACT = [
  'specDigest', 'designDigest', 'planDigest', 'scenarioCoverage',
];

const CLOSE_CONTRACT_VERIFICATION_TARGETS = new Set(
  ['EVALUATE', 'REVIEW', 'ACCEPT', 'CLOSE']);
const CLOSE_CONTRACT_ACCEPTANCE_TARGETS = new Set(['ACCEPT', 'CLOSE']);
const CLOSE_CONTRACT_ANY_TARGETS = new Set([
  ...CLOSE_CONTRACT_VERIFICATION_TARGETS,
  ...CLOSE_CONTRACT_ACCEPTANCE_TARGETS,
]);

// Plan closeContract evaluation over the effective post-transition evidence.
// This layer is deliberately independent of methodology mode: a uniform close
// bar declared by a plan applies to manual, light and formal members alike.
// Only machine-checkable postures are enforced here. `requirements` remains
// free-text host/reviewer guidance and is copied into issue text as such.
/**
 * @param {any} ctx
 * @param {any} task
 * @param {{to?: string, verification?: any, review?: any,
 *   previousRevision?: number, planRegistry?: any}} [options]
 */
export function evaluateCloseContract(ctx, task, options = {}) {
  const {
    to = 'ACT',
    verification = task.verification,
    review = task.review,
    previousRevision = task.revision,
    planRegistry,
  } = options;
  const issues = [];
  const applicable = [];
  if (!CLOSE_CONTRACT_ANY_TARGETS.has(to)) {
    return {
      allowed: true, issues, appliesTo: 'all-members',
      contracts: applicable, requirementsEnforced: false,
      outcomeEnforced: 'typed-task-binding',
      outcomeNotEnforced: OUTCOME_NOT_ENFORCED_BY_CLOSE_CONTRACT,
    };
  }
  for (const { plan, member } of planMembershipsForTask(ctx, task.id,
    { ...(planRegistry === undefined ? {} : { registry: planRegistry }),
      task })) {
    const contract = plan.closeContract ?? null;
    if (contract === null || contract.appliesTo !== 'all-members') continue;
    applicable.push({
      planKey: plan.key, memberKey: member.key,
      verification: contract.verification, review: contract.review,
      outcome: contract.outcome,
      requirements: contract.requirements ?? [],
    });
    const subject = `plan '${plan.key}' member '${member.key}' closeContract`;
    const freeText = (contract.requirements ?? []).length > 0
      ? `; requirements are declarative and were not evaluated: `
        + contract.requirements.join('; ')
      : '';
    if (contract.verification === 'required'
        && CLOSE_CONTRACT_VERIFICATION_TARGETS.has(to)
        && !verification) {
      const advice = to === 'EVALUATE'
        ? 'before leaving VERIFY/COLLATERAL for EVALUATE'
        : `before entering ${to}`;
      issues.push(issue('CLOSE_CONTRACT_VERIFICATION_REQUIRED',
        `${subject} requires verification evidence ${advice}${freeText}`));
    }
    if (contract.outcome === 'required'
        && CLOSE_CONTRACT_ACCEPTANCE_TARGETS.has(to)) {
      const outcomeId = verification?.outcomeEvidenceId;
      if (!outcomeId) {
        issues.push(issue('CLOSE_CONTRACT_OUTCOME_REQUIRED',
          `${subject} requires verification.outcomeEvidenceId before ${to}${freeText}`));
      } else {
        let report;
        try { report = getArtifact(ctx, 'report', outcomeId); }
        catch (e) {
          issues.push(issue('CLOSE_CONTRACT_OUTCOME_INVALID',
            `${subject} outcomeEvidenceId ${outcomeId} does not resolve to a current report artifact: ${e.message}${freeText}`));
        }
        if (report) {
          // Same task-bound bar for every member (task 260, H-12): mere
          // resolution no longer satisfies outcome=required. taskRevision
          // is bound at REVIEW -> ACCEPT, so only ACCEPT re-checks it;
          // by CLOSE the stored revision has already advanced past it
          // (the same boundary checkOutcome uses).
          for (const found of checkOutcomeTaskBinding(ctx, task, report,
              verification, previousRevision,
              { checkRevision: to === 'ACCEPT' })) {
            issues.push(issue('CLOSE_CONTRACT_OUTCOME_INVALID',
              `${subject} outcomeEvidenceId ${outcomeId}: ${found.message}${freeText}`));
          }
        }
      }
    }
    if (contract.review === 'independent-required'
        && CLOSE_CONTRACT_ACCEPTANCE_TARGETS.has(to)
        && review?.mode !== 'fresh') {
      issues.push(issue('CLOSE_CONTRACT_INDEPENDENT_REVIEW_REQUIRED',
        `${subject} requires a fresh independent review before ${to}; owner waivers do not satisfy it${freeText}`));
    }
  }
  return {
    allowed: issues.length === 0,
    issues,
    appliesTo: 'all-members',
    contracts: applicable,
    requirementsEnforced: false,
    outcomeEnforced: 'typed-task-binding',
    outcomeNotEnforced: OUTCOME_NOT_ENFORCED_BY_CLOSE_CONTRACT,
  };
}

// V3 records preserve the methodology metadata and formal refs that V2
// carries (transition.mjs keeps them through meta updates). A task
// "carries" methodology metadata when it is V2, or V3 with an assessment
// or the formal specId+designId pair — metadata-less V3 records (e.g.
// V1-upgraded) stay on the manual route in manual mode.
function carriesMethodologyMetadata(task) {
  return task.schemaVersion === 2
    || (task.schemaVersion === 3
        && (task.methodology !== null
            || (typeof task.specId === 'string'
                && typeof task.designId === 'string')
            // A migration event is itself formal-binding evidence. If later
            // corruption strips the metadata fields, the task must not drop
            // back to the manual route and thereby bypass the lineage gate.
            || task.history.some((h) => h?.event === MIGRATION_HISTORY_EVENT)));
}

// Internal seam: supplied task is already validated (stored or prospective).
// Static fields of a prospective transition have not changed.
// planRegistry (optional) is one already-read plan pass shared by the caller:
// membership lookups and plan DAG blockers then stop re-reading every plan
// per task, with the same fail-closed results.
/**
 * @param {any} ctx
 * @param {any} task
 * @param {{to?: string, previousRevision?: number,
 *   planRegistry?: any}} [options]
 */
export function evaluateMethodology(ctx, task,
    { to = 'ACT', previousRevision = task.revision, planRegistry } = {}) {
  const mode = validateMethodologyMode(ctx.config.methodology, 'config.methodology');
  const enforced = mode !== 'manual' || carriesMethodologyMetadata(task);
  const issues = [];
  // A plan closeContract is not a methodology mode and never depends on the
  // manual/light/formal route. Surface the same machine-checkable issues in
  // methodology probes that transition.mjs enforces for the prospective move.
  const closeResult = evaluateCloseContract(ctx, task,
    { to, previousRevision, planRegistry });
  issues.push(...closeResult.issues);
  const closeOutcomeChecked = closeResult.contracts
    .some((c) => c.outcome === 'required');
  const closeClaims = closeResult.contracts.length > 0
    ? {
      closeContract: {
        contracts: closeResult.contracts,
        requirementsEnforced: closeResult.requirementsEnforced,
        outcomeEnforced: closeResult.outcomeEnforced,
        outcomeNotEnforced: closeResult.outcomeNotEnforced,
      },
    }
    : {};
  const result = (route) => ({
    mode, enforced, allowed: issues.length === 0, route,
    classificationBasis: 'operator-attestation', issues,
    authenticatesEvidence: false, interceptsNativeTools: false,
    ...closeClaims,
  });
  if (!enforced) return result('manual');
  // Range admission is fail-closed: versions below 2 lack the metadata
  // shape entirely; versions above 3 are unknown and must not be silently
  // evaluated as if they were V2.
  if (task.schemaVersion < 2 || task.schemaVersion > 3) {
    issues.push(issue('METHODOLOGY_REQUIRED',
      'selected methodology mode requires V2 or V3 task metadata'));
    return result('blocked');
  }
  // Migration lineage is evaluated for every gated target, including the
  // CLOSE revalidation path. It supplements the ordinary formal approvals
  // below; a valid migration never satisfies those approvals by itself.
  checkMigrationLineage(ctx, task, issues);
  let classification = null;
  if (task.methodology !== null) {
    classification = classifyWork(task.methodology);
    if (classification.route === 'read-only') {
      issues.push(issue('READ_ONLY_INTENT',
        'read-only intent cannot enter product ACT, ACCEPT or CLOSE'));
      return result('read-only');
    }
    if (classification.route === 'blocked') {
      issues.push(...classification.issues);
      return result('blocked');
    }
  }
  const formal = typeof task.specId === 'string' && typeof task.designId === 'string';
  const route = formal || mode === 'sdd' ? 'sdd' : classification?.route;
  if (!route || (route === 'sdd' && !formal)) {
    issues.push(issue('METHODOLOGY_REQUIRED',
      'methodology requires a current assessment or the formal specId+designId pair'));
    return result(route ?? 'blocked');
  }
  // researchEscalation enforcement (policy/methodology.json): returning
  // to ACT from any downstream gate (VERIFY, COLLATERAL, EVALUATE,
  // REVIEW, ACCEPT) is a recorded rework cycle — an attempt that went
  // back to implementation without closing. Entries from RESEARCH or
  // STALL are the sanctioned research escape or a stall hand-back, and
  // never rework. PLAN is forward progress only while the task has not
  // reached a downstream gate yet: a PLAN -> ACT that follows recorded
  // progress is the STALL -> PLAN -> ACT re-entry, i.e. rework. At the
  // authored
  // revisitDesignAfterAttemptsWithoutProgress threshold (3 reworks),
  // further ->ACT requires a RESEARCH visit after the last rework. Only
  // recorded transitions count: investigateAfterSimilarFailures (2) is
  // declared but NOT mechanized — the policy's causalGrouping states
  // hypothesis-grouped "similar failures" are never inferred from counts,
  // failure hypotheses are not yet a record field, and judging causal
  // similarity stays the agent's obligation per rules/research-escalation.md.
  if (to === 'ACT') {
    const esc = loadMethodologyPolicy().researchEscalation;
    const history = Array.isArray(task.history) ? task.history : [];
    let reworks = 0;
    let lastRework = -1;
    let progressed = false;
    history.forEach((h, i) => {
      const transition = h?.event === 'transition';
      if (transition && h.to === 'ACT'
          && (!FORWARD_SOURCES.has(h.from)
            // PLAN -> ACT is rework only once this task already progressed.
            || (h.from === 'PLAN' && progressed))) {
        reworks += 1;
        lastRework = i;
      }
      if (transition && PROGRESS_STATES.has(h.to)) progressed = true;
    });
    const researchedSince = history.slice(lastRework + 1).some(
      (h) => h?.event === 'transition' && h.to === 'RESEARCH');
    if (reworks >= esc.revisitDesignAfterAttemptsWithoutProgress
        && !researchedSince) {
      issues.push(issue('RESEARCH_ESCALATION_REQUIRED',
        `${reworks} rework cycle(s) into ACT without a RESEARCH visit; `
        + 'researchEscalation requires investigation'
        + (formal ? ' and design revisit' : '')
        + ' before re-implementing (escape: RESEARCH via COLLATERAL, or '
        + 'STALL -> PLAN -> RESEARCH)'));
    }
  }
  if (route === 'light') {
    for (const s of task.scope) {
      try { resolveInside(ctx.projectRoot, s, 'task.scope'); }
      catch (e) { issues.push(issue(e.code, `task scope '${s}': ${e.message}`)); }
    }
    // Plan DAG order is a governance constraint for every member, not only
    // formal ones. Informal members carry no planKey back-reference, so the
    // membership registry is the authoritative source here; owner-decision
    // blocking stays in transition.mjs (it is not part of this DAG gate).
    // Pass the already-loaded record: planMembershipsForTask would
    // otherwise re-open and re-validate the same task JSON for every
    // candidate (12 duplicate reads in a measured session-start packet).
    for (const blocker of planBlockersForTask(ctx, task.id,
      { ...(planRegistry === undefined ? {} : { registry: planRegistry }),
        task })) {
      if (blocker.code === 'PLAN_DEPENDENCY_OPEN') {
        issues.push(issue(blocker.code, blocker.detail,
          { planKey: blocker.planKey, memberKey: blocker.memberKey,
            dependencyKey: blocker.dependencyKey }));
      }
    }
    if (to === 'ACCEPT') {
      const verification = checkAcceptance(ctx, task, issues);
      // Light ACCEPT without a closeContract requirement does not require
      // outcome evidence, but a present locator gets the same task-bound
      // checks as the closeContract layer (task 260, H-12; owner decision
      // 2027-01-01 for closeContract outcome=required) instead of passing on
      // mere existence. For light tasks the typed data must declare null
      // spec/design/plan bindings. Spec-level bindings stay formal-only and
      // are not claimed here (see checkOutcomeTaskBinding). Skipped when a
      // closeContract already validated this locator above, so probes do
      // not double-report the same failure.
      if (verification?.outcomeEvidenceId && !closeOutcomeChecked) {
        let report;
        try {
          report = getArtifact(ctx, 'report', verification.outcomeEvidenceId);
        } catch (e) {
          issues.push(issue(e.code,
            `outcome report ${verification.outcomeEvidenceId}: ${e.message}`));
        }
        if (report) {
          issues.push(...checkOutcomeTaskBinding(ctx, task, report,
            verification, previousRevision));
        }
      }
      checkChecklist(ctx, task, issues);
    }
    return result(route);
  }
  const b = collectFormalBindings(ctx, task);
  issues.push(...b.issues);
  if (b.spec) {
    const unresolved = unresolvedQuestions(ctx, b.spec);
    if (unresolved.length > 0) {
      issues.push(issue('APPROVAL_OPEN_QUESTIONS',
        `spec ${b.spec.id} has ${unresolved.length} unresolved open question(s)`));
    }
    // Entry-to-ACT contract lock: PLAN -> ACT (and any re-entry to ACT,
    // mirroring the owner-decision gate in transition.mjs) refuses an
    // incomplete spec even when its approval is current. ACCEPT/CLOSE
    // keep the approval revalidation below instead of re-running this
    // section check. Light tasks never reach this formal branch.
    if (to === 'ACT') {
      const missing = specLockMissingSections(b.spec.data);
      if (missing.length > 0) {
        issues.push(issue('SPEC_LOCK_INCOMPLETE',
          `spec ${b.spec.id} is not contract-locked for ACT: missing `
          + `populated section(s) ${
            missing.map(([section, field]) => `${section} (${field})`).join(', ')
          }; complete the specification via specify-change and get its `
          + 'current digest approved, or amend it via amend-spec, before '
          + 'entering ACT'));
      }
    }
  }
  checkApproval(ctx, { kind: 'artifact', artifactKind: 'spec', id: task.specId },
    b.specDigest, issues);
  checkApproval(ctx, { kind: 'artifact', artifactKind: 'design', id: task.designId },
    b.designDigest, issues);
  checkApproval(ctx, task.planKey !== null
    ? { kind: 'plan', id: task.planKey } : { kind: 'task', id: task.id },
  task.planKey !== null ? b.planDigest : b.taskDigest, issues);
  checkDependencies(task, b, issues);
  if (to === 'ACCEPT') {
    const verification = checkAcceptance(ctx, task, issues, { formal: true });
    checkOutcome(ctx, task, b, verification, previousRevision, issues);
    checkChecklist(ctx, task, issues);
  }
  return result(route);
}

export function checkMethodology(ctx, input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw err('INVALID_ARGS', 'methodology options must be an object');
  }
  for (const key of Object.keys(input)) {
    if (!INPUT_KEYS.has(key)) {
      throw err('UNKNOWN_KEY', `unknown methodology option '${key}'`);
    }
  }
  const to = input.to === undefined ? 'ACT' : input.to;
  const gated = loadMethodologyPolicy().gatedTaskStates;
  if (!gated.includes(to)) {
    throw err('INVALID_STATE',
      `methodology target must be one of ${gated.join(', ')}`);
  }
  if (input.outcomeEvidenceId !== undefined
      && (to !== 'ACCEPT' || typeof input.outcomeEvidenceId !== 'string'
        || !UUID_RE.test(input.outcomeEvidenceId))) {
    throw err('INVALID_ARGS', 'outcomeEvidenceId must be a UUID string only for ACCEPT');
  }
  const task = getTask(ctx, input.taskId);
  const candidate = input.outcomeEvidenceId !== undefined && task.verification
    ? { ...task, verification: {
      ...task.verification, outcomeEvidenceId: input.outcomeEvidenceId,
    } } : task;
  return evaluateMethodology(ctx, candidate, { to, previousRevision: task.revision });
}

/**
 * Effective data classification of a task: its own declared value, else the
 * one its parent plan declares (plan members already inherit it at
 * materialization; the fallback covers members written before the plan
 * declared one). Formal members carry `planKey`; informal membership lives
 * only in plan.tasks[].id, so the plan scan is the reverse lookup.
 * `when.dataClassificationIn` and the monotonic task-meta guard both rank
 * exactly this value, so they can never disagree about what "effective"
 * means. An unreadable plan yields no inherited classification (the caller
 * that needs fail-closed governance reads it elsewhere).
 * @param {any} ctx
 * @param {any} task
 * @returns {string | undefined}
 */
export function effectiveTaskDataClassification(ctx, task) {
  const own = task?.dataClassification;
  if (own !== null && own !== undefined) return own;
  try {
    const plan = typeof task?.planKey === 'string' && task.planKey !== ''
      ? getPlan(ctx, task.planKey)
      : listPlans(ctx).plans.find((p) => p.tasks.some((m) => m.id === task?.id));
    return plan?.dataClassification ?? undefined;
  } catch { return undefined; } // unreadable plan: no inherited classification
}

/**
 * @param {any} ctx
 * @param {any} task
 * @param {{installRoot?: string}} [options]
 */
export function evaluateTaskActions(ctx, task, { installRoot } = {}) {
  const methodology = evaluateMethodology(ctx, task);
  const statePermitted = actionsFor(task.state).filter((action) =>
    action !== 'edit' || (methodology.allowed
      && personalSandboxAllowsEdit(ctx, task)
      && !(carriesMethodologyMetadata(task) && task.scope.length === 0)));
  // Bounded declarative pre-action hooks (policy/hooks.json `preAction`):
  // `block` prunes, `require-gate` flags, `record` annotates — applied
  // AFTER the state/methodology floor, never a bypass of it. Cross-task
  // `when.scopeOverlapIn` conditions resolve their peer view here (the
  // layer that owns ctx); the full task scan only runs when the policy
  // actually declares the key.
  const policy = loadHooksPolicy(
    installRoot ? { installRoot } : {});
  const peers = policy.preAction.some((h) => h.when.scopeOverlapIn)
    ? listTasks(ctx).tasks.map((t) =>
        ({ id: t.id, state: t.state, scope: t.scope ?? [] }))
    : undefined;
  // `when.dataClassificationIn` resolves the effective classification
  // lazily, only when a policy rule declares the condition.
  let classification;
  if (policy.preAction.some((h) => h.when.dataClassificationIn)) {
    classification = effectiveTaskDataClassification(ctx, task);
  }
  // `when.budgetExhausted` reads the journaled ledger lazily and only when
  // a policy rule declares the condition. Legacy unenrolled projects report
  // a zero unjournaled budget, so the hook layer never rewrites their
  // read-only/check-action contract retroactively.
  const budget = policy.preAction.some((h) => h.when.budgetExhausted !== undefined)
    ? budgetStatus(ctx, task.id)
    : undefined;
  const hooks = applyPreActionHooks(task, statePermitted,
    { ...(installRoot ? { installRoot } : {}), peers, classification, budget });
  return { permitted: hooks.permitted, methodology,
    actionHooks: { applied: hooks.applied, gated: hooks.gated },
    ...(budget ? { budget } : {}) };
}
