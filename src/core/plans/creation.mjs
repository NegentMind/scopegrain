// SPDX-License-Identifier: Apache-2.0
// Plan creation preparation: validatePlanInput + preparePlan (read-only;
// bootstrap applyPlan performs the exclusive writes).
import crypto from 'node:crypto';
import { err } from '../errors.mjs';
import { lstatOrNull } from '../fsx.mjs';
import { resolveInside } from '../paths.mjs';
import { loadPolicy, loadLimits } from '../policy.mjs';
import {
  buildTaskRecord, DATA_CLASSIFICATIONS, nextTaskSlug, normalizeTaskInput, validateBlastRadiusShape, validateSharedContext, validateTagsShape, validateTaskShape,
} from '../tasks.mjs';
import { canonicalDigest } from '../digests.mjs';
import { getArtifact } from '../artifacts.mjs';
import { getSpecification } from '../specifications.mjs';
import { allScenarioRefs } from '../methodology-data.mjs';
import { planFileAbs } from './paths.mjs';
import { listPlans } from './read.mjs';
import {
  EFFORT_ORDER, PLAN_INPUT_KEYS, PLAN_TASK_KEYS, TASK_V3_FORWARD, TRIAGE_DECISIONS, completePlanV3, isUUID, normalizePlanV3, requireKey, validateDag, validateDeclaredWaveConsistency, validatePlanMemberBrief, validatePlanMemberExt, validatePlanShape,
} from './validation.mjs';

// Strict input validation + DAG check. Pure: no file access beyond scope
// resolution inside the project root.
export function validatePlanInput(ctx, input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw err('INVALID_PLAN', 'plan input must be an object');
  }
  for (const k of Object.keys(input)) {
    if (!PLAN_INPUT_KEYS.has(k)) {
      throw err('UNKNOWN_KEY', `plan input has unknown key '${k}'`);
    }
  }
  const key = requireKey(input.key, 'plan.key');
  const title = typeof input.title === 'string' && input.title.trim() !== ''
    ? input.title
    : (() => { throw err('INVALID_VALUE', 'plan.title must be non-empty'); })();
  const authorContext =
    typeof input.authorContext === 'string' && input.authorContext.trim() !== ''
      ? input.authorContext
      : (() => { throw err('INVALID_VALUE', 'plan.authorContext must be non-empty'); })();
  // Fail fast on plan-level shared fields: the member loop below forwards
  // them into task records before normalizePlanV3 runs, so invalid input
  // must surface here as INVALID_PLAN, not as a task-level error.
  if (input.directives !== undefined && input.directives !== null
      && (!Array.isArray(input.directives)
        || !input.directives.every(
          (s) => typeof s === 'string' && s.trim() !== ''))) {
    throw err('INVALID_PLAN',
      'plan input directives must be an array of non-empty strings or null');
  }
  if (input.sharedContext !== undefined && input.sharedContext !== null) {
    validateSharedContext(input.sharedContext,
      'plan input sharedContext', 'INVALID_PLAN');
  }
  if (input.dataClassification !== undefined
      && input.dataClassification !== null
      && !DATA_CLASSIFICATIONS.has(input.dataClassification)) {
    throw err('INVALID_PLAN',
      'plan input dataClassification must be public|internal|confidential|pii or null');
  }
  // Optional formal pair: both UUIDs together, design bound to the spec at
  // its current digest — resolved at prepare, stored at V2.
  const hasPair = input.specId !== undefined || input.designId !== undefined;
  let spec = null;
  let design = null;
  if (hasPair) {
    if (!isUUID(input.specId) || !isUUID(input.designId)) {
      throw err('INVALID_ID', 'plan specId and designId must both be UUIDs');
    }
    spec = getSpecification(ctx, input.specId);
    design = getArtifact(ctx, 'design', input.designId);
    if (design.schemaVersion !== 2 || design.data === undefined
        || design.data.specId.toLowerCase() !== spec.id.toLowerCase()
        || design.data.specDigest !== canonicalDigest(spec)) {
      throw err('INVALID_PLAN',
        'design must belong to the referenced spec at its current digest');
    }
  }
  const maxTasks = loadLimits().maxPlanTasks;
  if (!Array.isArray(input.tasks)
      || input.tasks.length === 0 || input.tasks.length > maxTasks) {
    throw err('INVALID_PLAN', `plan.tasks must contain 1..${maxTasks} tasks`);
  }

  const seen = new Set();
  const tasks = input.tasks.map((t, i) => {
    if (t === null || typeof t !== 'object' || Array.isArray(t)) {
      throw err('INVALID_PLAN', `tasks[${i}] is not an object`);
    }
    for (const k of Object.keys(t)) {
      if (!PLAN_TASK_KEYS.has(k)) {
        throw err('UNKNOWN_KEY', `tasks[${i}] has unknown key '${k}'`);
      }
    }
    const tkey = requireKey(t.key, `tasks[${i}].key`);
    if (seen.has(tkey)) {
      throw err('INVALID_PLAN', `duplicate task key '${tkey}'`);
    }
    seen.add(tkey);
    // scenarioRefs requires the plan pair — reject before normalization.
    if (!hasPair && t.scenarioRefs !== undefined) {
      throw err('METHODOLOGY_REQUIRED',
        `tasks[${i}].scenarioRefs requires plan specId+designId`);
    }
    if (t.triage !== undefined && !TRIAGE_DECISIONS.has(t.triage)) {
      throw err('INVALID_PLAN',
        `tasks[${i}].triage must be do|defer|skip|blocked`);
    }
    if (t.triageReason !== undefined
        && typeof t.triageReason !== 'string') {
      throw err('INVALID_PLAN', `tasks[${i}].triageReason must be a string`);
    }
    const memberExt = {
      ...validatePlanMemberExt(t, `tasks[${i}]`, 'INVALID_PLAN'),
      ...validatePlanMemberBrief(t, `tasks[${i}]`, 'INVALID_PLAN'),
    };
    // tags/blastRadius are task-record fields projected through the embedded
    // member spec. Validate them against the canonical task validators here
    // as well, so malformed plan input names the member spec instead of
    // surfacing as an anonymous nested task normalization failure.
    if (t.tags !== undefined && t.tags !== null) {
      validateTagsShape(t.tags, `tasks[${i}].tags`, 'INVALID_PLAN');
    }
    if (t.blastRadius !== undefined && t.blastRadius !== null) {
      validateBlastRadiusShape(t.blastRadius,
        `tasks[${i}].blastRadius`, 'INVALID_PLAN');
    }
    const v3Forward = {};
    for (const k of TASK_V3_FORWARD) {
      if (t[k] !== undefined) v3Forward[k] = t[k];
    }
    // Plan-level shared fields flow to members: directives inherit
    // whole-field when the member doesn't declare its own; sharedContext
    // merges plan keys under member keys (member wins per key), and an
    // explicit member null clears the plan map for that member. Member
    // records still validate the forwarded value through
    // normalizeTaskInput, so invalid plan-level input cannot slip through.
    if (v3Forward.directives === undefined
        && input.directives !== undefined) {
      v3Forward.directives = input.directives;
    }
    if (t.sharedContext === null) {
      v3Forward.sharedContext = null;
    } else if (input.sharedContext !== undefined
        || t.sharedContext !== undefined) {
      v3Forward.sharedContext = {
        ...(input.sharedContext ?? {}), ...(t.sharedContext ?? {}),
      };
    }
    if (v3Forward.dataClassification === undefined
        && input.dataClassification !== undefined) {
      v3Forward.dataClassification = input.dataClassification;
    }
    const clean = normalizeTaskInput(ctx, {
      title: t.title, contract: t.contract,
      authorContext, scope: t.scope === undefined ? [] : t.scope,
      methodology: t.methodology,
      ...v3Forward,
      ...(hasPair ? {
        specId: input.specId, designId: input.designId,
        planKey: key, scenarioRefs: t.scenarioRefs,
      } : {}),
    });
    const effortRank = EFFORT_ORDER.get(clean.v3?.effort);
    const appetiteRank = EFFORT_ORDER.get(clean.v3?.estimate?.appetite);
    if (effortRank !== undefined && appetiteRank !== undefined
        && appetiteRank < effortRank) {
      throw err('INVALID_PLAN',
        `tasks[${i}].estimate.appetite must be greater than or equal to effort`);
    }
    const dependsOn = t.dependsOn === undefined ? [] : t.dependsOn;
    if (!Array.isArray(dependsOn)) {
      throw err('INVALID_PLAN', `tasks[${i}].dependsOn must be an array`);
    }
    const deps = dependsOn.map((d) => requireKey(d, `tasks[${i}].dependsOn`));
    return {
      key: tkey, ...clean, dependsOn: deps, ...memberExt,
      ...(t.triage !== undefined || t.triageReason !== undefined
        ? { triage: t.triage ?? null, triageReason: t.triageReason ?? null }
        : {}),
    };
  });

  let v3 = normalizePlanV3(input, seen,
    (msg) => err('INVALID_PLAN', `plan input: ${msg}`));
  // New direction-only member annotations are V3 data. Unlike legacy member
  // triage (which predates the versioned member extension contract and is
  // still ignored on V1 for compatibility), these keys did not exist before
  // this layer, so using one unambiguously upgrades the plan instead of
  // silently dropping the declaration.
  const hasDirectionMember = input.tasks.some((t) => t !== null
    && typeof t === 'object' && !Array.isArray(t)
    && ['wave', 'lane', 'origin', 'blocking'].some((k) => t[k] !== undefined));
  if (v3 === null && hasDirectionMember) v3 = completePlanV3({});
  validateDeclaredWaveConsistency(tasks, v3?.waveOrder ?? null,
    'plan input', 'INVALID_PLAN');
  if (v3?.supersedes != null
      && !lstatOrNull(planFileAbs(ctx, v3.supersedes))) {
    throw err('PLAN_NOT_FOUND',
      `supersedes references unknown plan '${v3.supersedes}'`);
  }
  // Idempotent creation: plans have no terminal state, so a createKey is
  // held for as long as the plan exists — always a hard conflict, never a
  // silent return of the original (same contract as task createKey).
  if (v3?.createKey != null) {
    const dup = listPlans(ctx).plans.find(
      (p) => p.createKey === v3.createKey);
    if (dup) {
      throw err('PLAN_CONFLICT',
        `createKey '${v3.createKey}' already held by plan '${dup.key}'`);
    }
  }
  validateDag(tasks.map((t) => ({ key: t.key, dependsOn: t.dependsOn })),
    'plan input', seen);
  // Formal coverage: union of task assignments must cover the whole spec —
  // overlaps allowed, no holes. (Membership/live-union re-check is a gate.)
  if (hasPair) {
    const all = allScenarioRefs(spec);
    const union = new Set();
    for (const t of tasks) {
      for (const r of t.scenarioRefs) {
        union.add(`${r.requirementId}/${r.scenarioId}`);
      }
    }
    for (const { requirementId, scenarioId } of all) {
      if (!union.has(`${requirementId}/${scenarioId}`)) {
        throw err('INVALID_PLAN',
          `plan leaves scenario ${requirementId}/${scenarioId} uncovered`);
      }
    }
  }
  return { key, title, authorContext, tasks, v3,
    specId: spec?.id, designId: design?.id };
}

function planDigest(input) {
  return crypto.createHash('sha256')
    .update(JSON.stringify(input)).digest('hex');
}

// Read-only plan build: returns {plan, files} where files covers the plan
// document plus every task document, each preflighted by the caller.
// File order is the apply order (task 261): the plan document and its
// membership mirror come FIRST, member task files after. A kill
// mid-apply then leaves at most an incomplete plan whose missing
// members are named by the plan itself — never member tasks orphaned
// without any plan referencing them (the previous tasks-first order).
export function preparePlan(ctx, input) {
  const clean = validatePlanInput(ctx, input);
  const policy = loadPolicy();
  const at = new Date().toISOString();
  const tasks = [];
  const files = [];
  const maxBytes = loadLimits().maxDocumentBytes;
  const assertDoc = (content, label) => {
    if (Buffer.byteLength(content, 'utf8') > maxBytes) {
      throw err('DOCUMENT_TOO_LARGE',
        `${label} would exceed ${maxBytes} bytes`);
    }
    return content;
  };
  const plannedSlugs = [];
  const prepared = [];
  for (const t of clean.tasks) {
    const id = crypto.randomUUID();
    const slug = nextTaskSlug(ctx, t.title, plannedSlugs);
    const record = buildTaskRecord(t, {
      id, at, initial: policy.initial, slug });
    // nextTaskSlug scans stored tasks only; in-plan records reserve their
    // slug so two plan tasks with equal titles never share one.
    plannedSlugs.push(slug);
    prepared.push({ key: t.key, id, record, deps: t.dependsOn, t });
  }
  // Propagate the plan DAG into the record layer: plan dependsOn names
  // plan keys, but once every member id is known the record can store the
  // resolved UUIDs. Records without V3 fields (V1/V2 plan tasks) cannot
  // hold dependsOn and are left untouched.
  const idByKey = new Map(prepared.map((p) => [p.key, p.id]));
  for (const p of prepared) {
    if (p.record.dependsOn !== undefined && p.deps.length > 0) {
      p.record.dependsOn = p.deps.map((k) => idByKey.get(k));
    }
    validateTaskShape(p.record, `plan task '${p.key}'`);
    tasks.push({
      key: p.key, id: p.id, dependsOn: p.deps,
      ...(clean.v3
        ? { triage: p.t.triage ?? null,
          triageReason: p.t.triageReason ?? null,
          rationale: p.t.rationale ?? null,
          parameterOverrides: p.t.parameterOverrides ?? null,
          instructionPatches: p.t.instructionPatches ?? null,
          wave: p.t.wave ?? null,
          lane: p.t.lane ?? null,
          origin: p.t.origin ?? null,
          blocking: p.t.blocking ?? null,
          premortem: p.t.premortem ?? null,
          stopConditions: p.t.stopConditions ?? null,
          cynefin: p.t.cynefin ?? null,
          riskRegister: p.t.riskRegister ?? null,
          gateJustification: p.t.gateJustification ?? null,
          verifiedEvidence: p.t.verifiedEvidence ?? null,
          isItNow: p.t.isItNow ?? null }
        : {}),
    });
    const rel = `${ctx.config.paths.tasks}/${p.id}.json`;
    files.push({
      rel,
      abs: resolveInside(ctx.projectRoot, rel, 'task file'),
      content: assertDoc(JSON.stringify(p.record, null, 2) + '\n', 'task'),
    });
  }
  const plan = {
    schemaVersion: clean.v3 ? 3 : (clean.specId !== undefined ? 2 : 1),
    key: clean.key,
    title: clean.title,
    authorContext: clean.authorContext,
    inputDigest: planDigest(input),
    tasks,
    createdAt: at,
    ...(clean.v3
      ? {
        specId: clean.specId ?? null, designId: clean.designId ?? null,
        ...clean.v3,
      }
      : clean.specId !== undefined
        ? { specId: clean.specId, designId: clean.designId } : {}),
  };
  validatePlanShape(plan, 'prepared plan');
  const planRel = `${ctx.config.paths.plans}/${clean.key}.json`;
  const planContent = assertDoc(JSON.stringify(plan, null, 2) + '\n', 'plan');
  const planFileEntry = {
    rel: planRel,
    abs: planFileAbs(ctx, clean.key),
    content: planContent,
  };
  // Membership mirror: the plan document is the only source of plan
  // governance (DAG, owner-decision, closeContract). If it is deleted or
  // renamed, planMembershipsForTask must fail closed instead of silently
  // returning no memberships; the mirror proves a plan once governed this
  // key. It lives in a subdirectory so plan listings never see it, and it
  // is retired by hand (documented) when a plan is decommissioned.
  const mirrorRel = `${ctx.config.paths.plans}/.members/${clean.key}.json`;
  const mirrorFileEntry = {
    rel: mirrorRel,
    abs: resolveInside(ctx.projectRoot, mirrorRel, 'plan mirror'),
    content: assertDoc(JSON.stringify({
      schemaVersion: 1,
      planKey: clean.key,
      members: tasks.map((t) => ({
        key: t.key, id: t.id, dependsOn: t.dependsOn,
      })),
      writtenAt: at,
    }, null, 2) + '\n', 'plan mirror'),
  };
  // Apply order (task 261): plan root, mirror, then member tasks.
  return { plan, files: [planFileEntry, mirrorFileEntry, ...files] };
}
