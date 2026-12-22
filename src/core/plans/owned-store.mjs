// SPDX-License-Identifier: Apache-2.0
// Owned plan store: journaled create/update of plan records with
// ownership/governance checks (createOwnedPlanStore).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { err, toErrorPayload } from '../errors.mjs';
import { lstatOrNull, mkdirpSync, renameSyncWithRetry } from '../fsx.mjs';
import { releaseVerifiedLock } from '../locks.mjs';
import { assertDestination, resolveInside } from '../paths.mjs';
import { loadLimits } from '../policy.mjs';
import { getTask } from '../tasks.mjs';
import { canonicalJSON } from '../digests.mjs';
import { getSpecification } from '../specifications.mjs';
import { allScenarioRefs, planCarriesFormalPair } from '../methodology-data.mjs';
import { applyPlan as applyExclusiveFiles, preflightPlan } from '../bootstrap.mjs';
import {
  applyJournaledRecordCreation, applyJournaledRecordUpdate,
} from '../journal.mjs';
import {
  assertRecordObject, authorizeScope, bindOwnedStore, cloneRecordJSON, normalizeOwnedInput, ownedDocumentBytes, ownedScope, parseOwnedJson, readOwnedCurrent, resolveWorkspaceState, sha256Hex, validateChainOwnership, walkOwnedIndex,
} from '../owned-chain.mjs';
import { preparePlan } from './creation.mjs';
import { acquirePlanCreationLock } from './paths.mjs';
import {
  KEY_RE, OWNER_DECISION_BLOCKING_CLASS, PLAN_V3_EXT_KEYS, PLAN_V3_KEYS, completePlanV3, validateCloseContract, validateMemberBlocking, validatePlanShape,
} from './validation.mjs';

const OWNED_PLAN_INPUT = 'INVALID_OWNED_PLAN_INPUT';

const OWNED_PLAN_UPDATE_KEYS = ['key', 'expectedRevision', 'plan'];

const GOVERNANCE_UPDATE_KEYS = ['key', 'expectedRevision',
  'resolveBlocking', 'declareBlocking', 'closeContract'];

const OWNED_PLAN_KIND = 'plan-ownership';

function ownedPlanMalformed(message) {
  throw err('OWNED_PLAN_MALFORMED', message);
}

const ownedPlanBytes = ownedDocumentBytes;

const ownedPlanSha = sha256Hex;

// Closed 11-field mutable ownership sidecar. sourceRevision tracks the
// plan document revision (0 at create, +1 per committed update op) and
// operations lists every op that produced a revision, in order.
function validatePlanOwnership(value, label = 'plan ownership') {
  return validateChainOwnership(value, {
    sourceKind: OWNED_PLAN_KIND,
    recordIdOk: (id) => typeof id === 'string' && KEY_RE.test(id),
    indexKey: 'operations', updatedAt: true, indexUnique: false,
    code: 'OWNED_PLAN_MALFORMED', label });
}

// Single serializer for the sidecar: fixed key order so the proof can
// byte-rebuild the expected document for any chain prefix.
function buildPlanOwnership(fields) {
  const scope = fields.scope;
  return {
    schemaVersion: 1, sourceKind: OWNED_PLAN_KIND,
    recordId: fields.recordId, sourceRevision: fields.sourceRevision,
    sourceRel: fields.sourceRel, sourceHash: fields.sourceHash,
    operationId: fields.operationId, operations: [...fields.operations],
    scope: {
      workspaceId: scope.workspaceId, projectId: scope.projectId,
      repositoryId: scope.repositoryId, areaIds: [...scope.areaIds],
    },
    createdAt: fields.createdAt, updatedAt: fields.updatedAt,
  };
}

export function createOwnedPlanStore(ctx, options) {
  const { privateCtx, bound } = bindOwnedStore(ctx, options,
    OWNED_PLAN_INPUT, 'owned plan store');
  const plansRel = assertDestination(privateCtx.config.paths.plans,
    'paths.plans');
  const stateRel = assertDestination(privateCtx.config.paths.state,
    'paths.state');
  const planRelFor = (key) => `${plansRel}/${key}.json`;
  const ownershipRelFor = (key) =>
    `${stateRel}/plan-ownership/${key}.json`;
  const mirrorRelFor = (key) => `${plansRel}/.members/${key}.json`;

  // Retire a membership mirror and REPORT failure instead of swallowing
  // it (removeIfExists is best-effort): a stranded mirror keeps blocking
  // its members, so callers declare the degradation on their result.
  // Returns null when the mirror is gone, the cause error otherwise.
  function tryRetireMirror(abs) {
    try {
      fs.rmSync(abs, { force: true });
    } catch (e) {
      return e;
    }
    return lstatOrNull(abs)
      ? err('PLAN_MIRROR_CLEANUP_FAILED',
        `membership mirror still present after removal: ${abs}`)
      : null;
  }

  function mirrorCleanupWarning(rel, cause) {
    return toErrorPayload(err('PLAN_MIRROR_CLEANUP_FAILED',
      `could not retire membership mirror '${rel}': `
      + `${cause.code ?? 'REMOVE_FAILED'}: ${cause.message}; `
      + `retire ${rel} deliberately`));
  }

  // Rewrite the membership mirror from a confirmed plan document, in the
  // exact shape preparePlan writes at create. Published via an exclusive
  // temp + rename in the same directory (create-or-overwrite; a rename
  // over a symlink replaces the link, never its target). Only ever
  // called after a confirmed journal update, so the mirror always
  // reflects the last CONFIRMED membership, never a prepared one.
  function refreshMirror(key, doc) {
    const { projectRoot } = resolveWorkspaceState(bound);
    const rel = mirrorRelFor(key);
    const abs = resolveInside(projectRoot, rel, 'plan mirror');
    const content = JSON.stringify({
      schemaVersion: 1,
      planKey: key,
      members: doc.tasks.map((t) => ({
        key: t.key, id: t.id, dependsOn: [...t.dependsOn],
      })),
      writtenAt: new Date().toISOString(),
    }, null, 2) + '\n';
    if (Buffer.byteLength(content, 'utf8')
        > loadLimits().maxDocumentBytes) {
      throw err('DOCUMENT_TOO_LARGE',
        `plan mirror for '${key}' exceeds document limit`);
    }
    mkdirpSync(path.dirname(abs));
    const tmpAbs = `${abs}.tmp.${crypto.randomBytes(8).toString('hex')}`;
    try {
      fs.writeFileSync(tmpAbs, content, { flag: 'wx' });
      renameSyncWithRetry(tmpAbs, abs);
    } catch (e) {
      try { fs.rmSync(tmpAbs, { force: true }); } catch { /* tmp is ours; best-effort */ }
      throw e;
    }
  }

  function scope(areaIds) {
    return ownedScope(bound, areaIds);
  }

  function requirePlanKey(value, label) {
    if (typeof value !== 'string' || !KEY_RE.test(value)) {
      throw err(OWNED_PLAN_INPUT,
        `${label} must match ${KEY_RE}`);
    }
    return value;
  }

  function parseStoredPlan(bytes, key) {
    const parsed = parseOwnedJson(bytes, 'OWNED_PLAN_MALFORMED',
      'plan source');
    let record;
    try {
      record = validatePlanShape(parsed, `owned plan ${key}`);
    } catch (e) {
      ownedPlanMalformed(
        `stored plan failed validation: ${e.message}`);
    }
    if (record.key !== key) {
      ownedPlanMalformed('plan document key does not match its proof');
    }
    return record;
  }

  // Full chain proof shared by get and update: sidecar first, scope
  // authorization before any content, then every claimed operation must
  // be committed, shaped and chained, with each op's sidecar snapshot
  // byte-equal to the expected document for its prefix. Tip post-images
  // must equal the current bytes. No listing, adoption or fallback.
  function proveOwnership(key) {
    const planRel = planRelFor(key);
    const ownershipRel = ownershipRelFor(key);
    const sidecarBytes = readOwnedCurrent(bound, ownershipRel, {
      missingCode: 'OWNED_PLAN_NOT_FOUND',
      nonRegularCode: 'OWNED_PLAN_MALFORMED', label: 'plan ownership' });
    const owned = validatePlanOwnership(
      parseOwnedJson(sidecarBytes, 'OWNED_PLAN_MALFORMED',
        'plan ownership'));
    if (owned.recordId !== key || owned.sourceRel !== planRel) {
      ownedPlanMalformed('plan ownership does not name this record');
    }
    authorizeScope(bound, owned.scope);
    const scopeJson = canonicalJSON(owned.scope);
    let genesisAt = null;
    let tipPlanEvent = null;
    let tipPlanSnapshot = null;
    let tipSidecarSnapshot = null;
    for (const hop of walkOwnedIndex(bound, owned.operations, {
      sourceKind: 'plan', sidecarKind: OWNED_PLAN_KIND,
      recordId: key, sourceRel: planRel, sidecarRel: ownershipRel,
      scopeJson, code: 'OWNED_PLAN_MALFORMED',
      notCommittedCode: 'OWNED_PLAN_NOT_COMMITTED',
      label: 'plan' })) {
      if (hop.index === 0) genesisAt = hop.loaded.intent.createdAt;
      const expected = ownedPlanBytes(validatePlanOwnership(
        buildPlanOwnership({
          recordId: key, sourceRevision: hop.index, sourceRel: planRel,
          sourceHash: hop.source.sourceHash,
          operationId: hop.operationId,
          operations: owned.operations.slice(0, hop.index + 1),
          scope: owned.scope, createdAt: genesisAt,
          updatedAt: hop.loaded.intent.createdAt }),
        'plan ownership'), 'plan ownership');
      if (!hop.sidecarSnapshot.equals(expected)) {
        ownedPlanMalformed(
          'plan ownership chain does not match its operations');
      }
      tipPlanEvent = hop.source;
      tipPlanSnapshot = hop.sourceSnapshot;
      tipSidecarSnapshot = hop.sidecarSnapshot;
    }
    if (!tipSidecarSnapshot.equals(sidecarBytes)) {
      throw err('OWNED_PLAN_SOURCE_CHANGED',
        'current plan ownership differs from its snapshot');
    }
    const currentPlan = readOwnedCurrent(bound, planRel, {
      missingCode: 'OWNED_PLAN_NOT_FOUND',
      nonRegularCode: 'OWNED_PLAN_SOURCE_CHANGED', label: 'owned plan' });
    if (!currentPlan.equals(tipPlanSnapshot)) {
      throw err('OWNED_PLAN_SOURCE_CHANGED',
        'current plan source differs from its snapshot');
    }
    return {
      record: parseStoredPlan(Buffer.from(tipPlanSnapshot), key),
      ownership: owned, tipPlanEvent, tipPlanSnapshot,
      currentPlanBytes: currentPlan, currentSidecarBytes: sidecarBytes,
    };
  }

  function normalizeCreateInput(input) {
    return normalizeOwnedInput(input, 'plan', OWNED_PLAN_INPUT,
      'owned plan input');
  }

  // Update-time domain rules on the caller's next document: stored shape
  // + DAG (validatePlanShape), immutable provenance fields, stable member
  // ids for surviving keys, existing files for new member ids and, for
  // V2 plans, formal member refs plus full scenario coverage.
  function validateNextPlanDoc(key, doc, current) {
    validatePlanShape(doc, 'owned plan update');
    if (doc.key !== key) {
      throw err(OWNED_PLAN_INPUT,
        'plan update key does not match the record');
    }
    if (doc.schemaVersion !== current.schemaVersion
        || doc.authorContext !== current.authorContext
        || doc.inputDigest !== current.inputDigest
        || doc.createdAt !== current.createdAt
        || (doc.specId ?? null) !== (current.specId ?? null)
        || (doc.designId ?? null) !== (current.designId ?? null)) {
      throw err(OWNED_PLAN_INPUT,
        'plan update cannot change immutable provenance fields');
    }
    const oldByKey = new Map(current.tasks.map((t) => [t.key, t]));
    for (const t of doc.tasks) {
      const prev = oldByKey.get(t.key);
      if (prev && prev.id.toLowerCase() !== t.id.toLowerCase()) {
        throw err(OWNED_PLAN_INPUT,
          `member '${t.key}' cannot be rebound to another task id`);
      }
    }
    const oldIds = new Set(current.tasks.map((t) => t.id.toLowerCase()));
    for (const t of doc.tasks) {
      if (!oldIds.has(t.id.toLowerCase())) {
        getTask(privateCtx, t.id); // TASK_NOT_FOUND/TASK_MALFORMED propagate
      }
    }
    if (planCarriesFormalPair(current)) {
      const spec = getSpecification(privateCtx, current.specId);
      const union = new Set();
      for (const t of doc.tasks) {
        const member = getTask(privateCtx, t.id);
        if ((member.schemaVersion !== 2 && member.schemaVersion !== 3)
            || typeof member.specId !== 'string'
            || typeof member.designId !== 'string'
            || member.specId.toLowerCase() !== current.specId.toLowerCase()
            || member.designId.toLowerCase() !== current.designId.toLowerCase()
            || member.planKey !== key) {
          throw err('PLAN_MEMBERSHIP_INVALID',
            `member '${t.key}' lacks matching V2/V3 formal refs`);
        }
        for (const r of member.scenarioRefs) {
          union.add(`${r.requirementId}/${r.scenarioId}`);
        }
      }
      for (const { requirementId, scenarioId } of allScenarioRefs(spec)) {
        if (!union.has(`${requirementId}/${scenarioId}`)) {
          throw err('INVALID_PLAN',
            `plan leaves scenario ${requirementId}/${scenarioId} uncovered`);
        }
      }
    }
    // Governance monotonicity (task 254): an owned update may declare a
    // blocking, resolve a pending one, edit a still-pending record, or
    // tighten closeContract — but it may never erase a blocking record,
    // reopen or rewrite a resolved one, or weaken a machine-checkable
    // closeContract posture. Without this the generic full-document
    // update could dodge the very owner-decision/close gates the plan
    // declares (ACT entry and ACCEPT/CLOSE evidence), and the targeted
    // governance surface below inherits the same rule for free. The rule
    // binds the PREVIOUS document's members too: a key that disappears
    // from the next document — the member deleted, or renamed away —
    // may not carry a blocking record, or the erasure above would be
    // dodged by removing the member instead of nulling its blocking.
    const normalizeBlocking = (value) => (value == null ? null
      : validateMemberBlocking(structuredClone(value),
        'member blocking', 'PLAN_MALFORMED'));
    const newKeys = new Set(doc.tasks.map((t) => t.key));
    for (const t of current.tasks) {
      if (!newKeys.has(t.key)
          && normalizeBlocking(t.blocking ?? null) !== null) {
        throw err(OWNED_PLAN_INPUT,
          `member '${t.key}' blocking record may not be erased `
          + 'by removing the member');
      }
    }
    for (const t of doc.tasks) {
      const prev = oldByKey.get(t.key);
      if (!prev) continue;
      const prevBlocking = normalizeBlocking(prev.blocking ?? null);
      const nextBlocking = normalizeBlocking(t.blocking ?? null);
      if (prevBlocking !== null && nextBlocking === null) {
        throw err(OWNED_PLAN_INPUT,
          `member '${t.key}' blocking record may not be erased; `
          + 'resolve it with a resolution instead');
      }
      if (prevBlocking?.status === 'resolved'
          && (nextBlocking?.status !== 'resolved'
            || canonicalJSON(nextBlocking) !== canonicalJSON(prevBlocking))) {
        throw err(OWNED_PLAN_INPUT,
          `member '${t.key}' resolved blocking may not be reopened `
          + 'or rewritten');
      }
    }
    const prevContract = current.closeContract ?? null;
    const nextContract = doc.closeContract ?? null;
    if (prevContract !== null) {
      const weakened = (dim, strong) => prevContract[dim] === strong
        && nextContract?.[dim] !== strong;
      if (weakened('verification', 'required')
          || weakened('outcome', 'required')
          || weakened('review', 'independent-required')) {
        throw err(OWNED_PLAN_INPUT,
          'plan update may not weaken closeContract '
          + 'machine-checkable postures');
      }
    }
    // Re-emit in the canonical stored field order (same shape the create
    // serializer produces) so byte identity is stable across updates.
    // V3 documents keep their plan-level keys AND per-member triage keys —
    // dropping either would emit a document every subsequent reader
    // rejects as malformed.
    const next = {
      schemaVersion: doc.schemaVersion, key: doc.key, title: doc.title,
      authorContext: doc.authorContext, inputDigest: doc.inputDigest,
      tasks: doc.tasks.map((t) => ({ key: t.key, id: t.id,
        dependsOn: [...t.dependsOn],
        ...(doc.schemaVersion === 3
          ? { triage: t.triage, triageReason: t.triageReason,
            rationale: t.rationale ?? null,
            parameterOverrides: t.parameterOverrides ?? null,
            instructionPatches: t.instructionPatches ?? null,
            wave: t.wave ?? null,
            lane: t.lane ?? null,
            origin: t.origin ?? null,
            blocking: t.blocking ?? null,
            premortem: t.premortem ?? null,
            stopConditions: t.stopConditions ?? null,
            cynefin: t.cynefin ?? null,
            riskRegister: t.riskRegister ?? null,
            gateJustification: t.gateJustification ?? null,
            verifiedEvidence: t.verifiedEvidence ?? null,
            isItNow: t.isItNow ?? null }
          : {}) })),
      createdAt: doc.createdAt,
      ...(doc.schemaVersion >= 2
        ? { specId: doc.specId, designId: doc.designId } : {}),
      ...(doc.schemaVersion === 3
        ? completePlanV3(Object.fromEntries(
          [...PLAN_V3_KEYS, ...PLAN_V3_EXT_KEYS].map((k) => [k, doc[k]])))
        : {}),
    };
    // Revalidate the emitted shape before the CAS write: a malformed
    // re-emission must fail the update, never persist an unreadable tip.
    validatePlanShape(next, `update ${doc.key}`);
    return next;
  }

  function prepare(input) {
    const normalized = normalizeCreateInput(input);
    authorizeScope(bound, scope(normalized.areaIds));
    const prepared = preparePlan(privateCtx, normalized.plan);
    const record = prepared.plan;
    const planRel = planRelFor(record.key);
    const ownershipRel = ownershipRelFor(record.key);
    // Split containment (724, journal rootFor rule): plan source in
    // the project plans tree, ownership sidecar under paths.state.
    const { projectRoot, operationalRootAbs } = resolveWorkspaceState(bound);
    resolveInside(projectRoot, planRel, 'plan source');
    resolveInside(operationalRootAbs, ownershipRel, 'plan ownership');
    const planFile = prepared.files.find((f) => f.rel === planRel);
    if (!planFile) {
      throw err('INTERNAL', 'prepared plan file does not match its path');
    }
    const planBytes = Buffer.from(planFile.content, 'utf8');
    ownedPlanBytes(record, 'plan source');
    const probeOwnership = ownedPlanBytes(validatePlanOwnership(
      buildPlanOwnership({
        recordId: record.key, sourceRevision: 0, sourceRel: planRel,
        sourceHash: ownedPlanSha(planBytes),
        operationId: '00000000-0000-0000-0000-000000000000',
        operations: ['00000000-0000-0000-0000-000000000000'],
        scope: scope(normalized.areaIds),
        createdAt: record.createdAt, updatedAt: record.createdAt }),
      'plan ownership'), 'plan ownership');
    // Split preflight (724): project files preflight under the project
    // root, the ownership sidecar under the operational root — the
    // reported action must describe the tree the journal will write.
    const planned = [
      ...preflightPlan(projectRoot,
        prepared.files.map((f) => ({ rel: f.rel, content: f.content }))),
      ...preflightPlan(operationalRootAbs,
        [{ rel: ownershipRel, content: probeOwnership }]),
    ];
    return { mode: 'dry-run', record, sourceRel: planRel, ownershipRel,
      files: planned.map((f) => ({ path: f.rel, action: f.action })),
      reservesIds: false };
  }

  function create(input) {
    const normalized = normalizeCreateInput(input);
    authorizeScope(bound, scope(normalized.areaIds));
    // Task 261: the plan creation lock serializes prepare (createKey
    // check) + task writes + journaled plan commit against concurrent
    // creators. Read-only validation runs first (approvals pattern), so
    // basic input failures surface before contention or any write.
    preparePlan(privateCtx, normalized.plan);
    const lock = acquirePlanCreationLock(privateCtx);
    let result;
    let failure;
    try {
      result = createLocked(normalized);
    } catch (e) {
      failure = e;
    } finally {
      try {
        releaseVerifiedLock(lock);
      } catch (e) {
        if (!failure) failure = e;
      }
    }
    if (failure) throw failure;
    return result;
  }

  function createLocked(normalized) {
    const { projectRoot, operationalRootAbs } = resolveWorkspaceState(bound);
    const prepared = preparePlan(privateCtx, normalized.plan);
    const record = prepared.plan;
    const planRel = planRelFor(record.key);
    const ownershipRel = ownershipRelFor(record.key);
    // Fail before the task leg when either owned destination exists.
    // Split roots (724): the plan source is project-tree, the sidecar
    // lives under the operational root where the journal will write it.
    for (const [rel, rootAbs] of [[planRel, projectRoot],
      [ownershipRel, operationalRootAbs]]) {
      const abs = resolveInside(rootAbs, rel, 'owned plan destination');
      if (lstatOrNull(abs)) {
        throw err('OWNED_PLAN_CONFLICT',
          `owned plan destination exists: ${rel}`);
      }
    }
    // Member task files stay in the task domain: legacy all-or-nothing
    // writer, byte-identical. (The legacy applyPlan order is plan-first
    // since task 261; here the journaled commit is the plan's existence
    // point, so member files precede that commit by design — a failed
    // journal op leaves inert unreferenced tasks, never a committed
    // plan missing its members.) The membership mirror is not a task file: it
    // is written around the journaled plan create so a failed create never
    // leaves an orphan mirror. The mirror is bound to the CONFIRMED
    // receipt: a create that throws OR returns unconfirmed (journal left
    // prepared, ownershipConfirmed:false) retires it, so an
    // abandon-prepared recovery can never strand a mirror blocking its
    // members. A later finalize-committed recovery therefore leaves the
    // plan without a mirror until the next confirmed update refreshes it
    // — degraded protection, never a false block. A failed journal op
    // afterwards can leave inert unreferenced task files - never a
    // committed plan missing them (the reverse ordering is worse).
    const mirrorPrefix = `${privateCtx.config.paths.plans}/.members/`;
    const mirrorFile = prepared.files.find(
      (f) => f.rel.startsWith(mirrorPrefix));
    const taskFiles = prepared.files.filter((f) =>
      f.rel !== planRel && !f.rel.startsWith(mirrorPrefix));
    const appliedTasks = applyExclusiveFiles(projectRoot, taskFiles);
    let built = null;
    if (mirrorFile) {
      applyExclusiveFiles(projectRoot, [mirrorFile]);
    }
    let journal;
    try {
      journal = applyJournaledRecordCreation(bound, (identity) => {
        const planFile = prepared.files.find((f) => f.rel === planRel);
        if (!planFile) {
          throw err('INTERNAL', 'prepared plan file does not match its path');
        }
        const sourceBytes = Buffer.from(planFile.content, 'utf8');
      const owned = validatePlanOwnership(buildPlanOwnership({
        recordId: record.key, sourceRevision: 0, sourceRel: planRel,
        sourceHash: ownedPlanSha(sourceBytes),
        operationId: identity.operationId,
        operations: [identity.operationId],
        scope: scope(normalized.areaIds),
        createdAt: identity.createdAt, updatedAt: identity.createdAt }),
        'plan ownership');
      const sidecarBytes = ownedPlanBytes(owned, 'plan ownership');
      built = { record, sourceRel: planRel, ownershipRel };
      return [
        { sourceKind: 'plan', recordId: record.key, sourceRevision: 0,
          areaIds: [...normalized.areaIds],
          file: { rel: planRel, content: sourceBytes } },
        { sourceKind: OWNED_PLAN_KIND, recordId: record.key,
          sourceRevision: 0, areaIds: [...normalized.areaIds],
          file: { rel: ownershipRel, content: sidecarBytes } },
      ];
    });
    } catch (e) {
      if (mirrorFile) {
        const cause = tryRetireMirror(
          resolveInside(projectRoot, mirrorFile.rel, 'plan mirror'));
        if (cause) {
          // Declared, not swallowed: the stranded mirror keeps blocking
          // its members until it is retired deliberately.
          e.mirrorCleanupFailed = true;
          e.mirrorCleanupWarning = mirrorCleanupWarning(mirrorFile.rel, cause);
        }
      }
      throw e;
    }
    const confirmed = journal.status === 'committed'
      && journal.journalState === 'confirmed';
    let mirrorCleanupFailed = false;
    if (!confirmed && mirrorFile) {
      const cause = tryRetireMirror(
        resolveInside(projectRoot, mirrorFile.rel, 'plan mirror'));
      if (cause) {
        mirrorCleanupFailed = true;
        journal.warnings.push(mirrorCleanupWarning(mirrorFile.rel, cause));
      }
    }
    return { mode: 'applied', record: built.record,
      sourceRel: built.sourceRel, ownershipRel: built.ownershipRel,
      taskFiles: appliedTasks.files,
      ownershipConfirmed: confirmed,
      ...(mirrorCleanupFailed ? { mirrorCleanupFailed: true } : {}),
      journal };
  }

  function update(input) {
    assertRecordObject(input, OWNED_PLAN_UPDATE_KEYS,
      OWNED_PLAN_UPDATE_KEYS, OWNED_PLAN_INPUT, 'owned plan update input');
    const key = requirePlanKey(input.key, 'owned plan update key');
    if (!Number.isSafeInteger(input.expectedRevision)
        || input.expectedRevision < 0) {
      throw err(OWNED_PLAN_INPUT,
        'owned plan update expectedRevision must be an integer >= 0');
    }
    const next = cloneRecordJSON(input.plan);
    // Prove the current chain first: a forged or lagging sidecar is
    // rejected before any new op, never adopted into the history.
    const proven = proveOwnership(key);
    if (input.expectedRevision !== proven.ownership.sourceRevision) {
      throw err('REVISION_MISMATCH',
        `expected revision ${input.expectedRevision} but stored `
        + proven.ownership.sourceRevision);
    }
    const planRel = planRelFor(key);
    const ownershipRel = ownershipRelFor(key);
    const doc = validateNextPlanDoc(key, next, proven.record);
    const nextBytes = ownedPlanBytes(doc, 'plan source');
    const currentBytes = proven.currentPlanBytes;
    if (nextBytes.equals(currentBytes)) {
      return { mode: 'unchanged', record: proven.record,
        sourceRel: planRel, ownershipRel,
        sourceRevision: proven.ownership.sourceRevision };
    }
    const areaIds = [...proven.ownership.scope.areaIds];
    const previousRevision = proven.ownership.sourceRevision;
    let built = null;
    const journal = applyJournaledRecordUpdate(bound, (identity) => {
      const owned = validatePlanOwnership(buildPlanOwnership({
        recordId: key, sourceRevision: previousRevision + 1,
        sourceRel: planRel, sourceHash: ownedPlanSha(nextBytes),
        operationId: identity.operationId,
        operations: [...proven.ownership.operations,
          identity.operationId],
        scope: proven.ownership.scope,
        createdAt: proven.ownership.createdAt,
        updatedAt: identity.createdAt }), 'plan ownership');
      const sidecarBytes = ownedPlanBytes(owned, 'plan ownership');
      built = { record: doc };
      return [
        { sourceKind: 'plan', recordId: key,
          sourceRevision: previousRevision,
          previousHash: ownedPlanSha(currentBytes), areaIds: [...areaIds],
          file: { rel: planRel, content: nextBytes } },
        { sourceKind: OWNED_PLAN_KIND, recordId: key,
          sourceRevision: previousRevision,
          previousHash: ownedPlanSha(proven.currentSidecarBytes),
          areaIds: [...areaIds],
          file: { rel: ownershipRel, content: sidecarBytes } },
      ];
    });
    const confirmed = journal.status === 'committed'
      && journal.journalState === 'confirmed';
    // Refresh the membership mirror from the confirmed document, so a
    // member added (or a dependency changed) by this update stays
    // protected if the plan document later disappears. An unconfirmed
    // receipt leaves the mirror at the last confirmed membership. A
    // refresh failure never fails the committed update: it is declared
    // on the result and in the journal warnings instead.
    let mirrorRefreshFailed = false;
    if (confirmed) {
      try {
        refreshMirror(key, doc);
      } catch (e) {
        mirrorRefreshFailed = true;
        journal.warnings.push(toErrorPayload(
          err('PLAN_MIRROR_REFRESH_FAILED',
            `confirmed plan update for '${key}' did not refresh its `
            + `membership mirror '${mirrorRelFor(key)}': `
            + `${e.code ?? 'WRITE_FAILED'}: ${e.message}`)));
      }
    }
    return { mode: 'applied', record: built.record,
      sourceRel: planRel, ownershipRel,
      sourceRevision: previousRevision + 1,
      updateConfirmed: confirmed,
      ...(mirrorRefreshFailed ? { mirrorRefreshFailed: true } : {}),
      journal };
  }

  // Targeted governance patch (task 254): resolve or declare
  // owner-decision blockings and/or replace closeContract on a proven
  // owned plan — the minimum surface the hard ACT/close gates need to
  // unblock, without exposing arbitrary full-document edits. The patch
  // is built on the proven current document and committed through the
  // same CAS update() path, so validateNextPlanDoc's governance
  // monotonicity (no erased/reopened blockings, no weakened
  // closeContract postures), immutable provenance, member-id stability
  // and formal coverage all apply unchanged. Every rejection happens
  // before the journal write: the stored plan stays byte-identical.
  // Legacy (unproven) plans are never adopted here.
  function updateGovernance(input, govOptions = {}) {
    assertRecordObject(input, GOVERNANCE_UPDATE_KEYS,
      ['key', 'expectedRevision'], OWNED_PLAN_INPUT,
      'owned plan governance update input');
    assertRecordObject(govOptions, ['dryRun'], [], OWNED_PLAN_INPUT,
      'owned plan governance update options');
    if (govOptions.dryRun !== undefined && typeof govOptions.dryRun !== 'boolean') {
      throw err(OWNED_PLAN_INPUT,
        'owned plan governance update options.dryRun must be a boolean');
    }
    const key = requirePlanKey(input.key,
      'owned plan governance update key');
    if (!Number.isSafeInteger(input.expectedRevision)
        || input.expectedRevision < 0) {
      throw err(OWNED_PLAN_INPUT,
        'owned plan governance update expectedRevision '
        + 'must be an integer >= 0');
    }
    const hasResolve = input.resolveBlocking !== undefined;
    const hasDeclare = input.declareBlocking !== undefined;
    const hasContract = Object.hasOwn(input, 'closeContract');
    if (!hasResolve && !hasDeclare && !hasContract) {
      throw err(OWNED_PLAN_INPUT,
        'owned plan governance update requires at least one of '
        + 'resolveBlocking, declareBlocking, closeContract');
    }
    const entries = (value, allowed, required, label) => {
      if (!Array.isArray(value) || value.length === 0) {
        throw err(OWNED_PLAN_INPUT, `${label} must be a non-empty array`);
      }
      for (const [i, entry] of value.entries()) {
        assertRecordObject(entry, allowed, required, OWNED_PLAN_INPUT,
          `${label}[${i}]`);
      }
      return value;
    };
    const claimed = new Set();
    const claimMember = (memberKey, label) => {
      const mk = requirePlanKey(memberKey, `${label} memberKey`);
      if (claimed.has(mk)) {
        throw err(OWNED_PLAN_INPUT,
          `${label} duplicates member '${mk}'`);
      }
      claimed.add(mk);
      return mk;
    };
    if (hasResolve) {
      for (const e of entries(input.resolveBlocking,
        ['memberKey', 'resolution'], ['memberKey', 'resolution'],
        'resolveBlocking')) {
        claimMember(e.memberKey, 'resolveBlocking');
        if (typeof e.resolution !== 'string' || e.resolution.trim() === '') {
          throw err(OWNED_PLAN_INPUT,
            `resolveBlocking member '${e.memberKey}' resolution `
            + 'must be a non-empty string');
        }
      }
    }
    if (hasDeclare) {
      for (const e of entries(input.declareBlocking,
        ['memberKey', 'blocking'], ['memberKey', 'blocking'],
        'declareBlocking')) {
        claimMember(e.memberKey, 'declareBlocking');
        assertRecordObject(e.blocking, ['reason', 'decisionRef', 'since'],
          ['reason'], OWNED_PLAN_INPUT,
          `declareBlocking member '${e.memberKey}'.blocking`);
      }
    }
    let nextContract;
    if (hasContract) {
      if (input.closeContract === undefined) {
        throw err(OWNED_PLAN_INPUT,
          'closeContract must be an object or null');
      }
      nextContract = input.closeContract === null ? null
        : validateCloseContract(cloneRecordJSON(input.closeContract),
          'closeContract', OWNED_PLAN_INPUT);
    }
    // Prove the current chain first (same as update): only a proven
    // owned document is ever patched.
    const proven = proveOwnership(key);
    if (input.expectedRevision !== proven.ownership.sourceRevision) {
      throw err('REVISION_MISMATCH',
        `expected revision ${input.expectedRevision} but stored `
        + proven.ownership.sourceRevision);
    }
    if (proven.record.schemaVersion !== 3) {
      throw err(OWNED_PLAN_INPUT,
        'plan governance update requires a schemaVersion 3 plan '
        + 'document (blocking and closeContract are V3 data)');
    }
    const doc = structuredClone(proven.record);
    const byKey = new Map(doc.tasks.map((t) => [t.key, t]));
    const memberOf = (memberKey, label) => {
      const member = byKey.get(memberKey);
      if (!member) {
        throw err(OWNED_PLAN_INPUT,
          `${label} references unknown member '${memberKey}'`);
      }
      return member;
    };
    if (hasResolve) {
      for (const e of input.resolveBlocking) {
        const member = memberOf(e.memberKey, 'resolveBlocking');
        const currentBlocking = member.blocking == null ? null
          : validateMemberBlocking(member.blocking,
            `tasks.${e.memberKey}.blocking`, OWNED_PLAN_INPUT);
        if (currentBlocking?.status !== 'pending') {
          throw err(OWNED_PLAN_INPUT,
            `member '${e.memberKey}' has no pending blocking to resolve`);
        }
        member.blocking = {
          ...currentBlocking, status: 'resolved',
          resolution: e.resolution,
        };
      }
    }
    if (hasDeclare) {
      for (const e of input.declareBlocking) {
        const member = memberOf(e.memberKey, 'declareBlocking');
        if (member.blocking != null) {
          throw err(OWNED_PLAN_INPUT,
            `member '${e.memberKey}' already carries a blocking record`);
        }
        member.blocking = validateMemberBlocking({
          class: OWNER_DECISION_BLOCKING_CLASS,
          reason: e.blocking.reason,
          since: e.blocking.since ?? null,
          decisionRef: e.blocking.decisionRef ?? null,
          status: 'pending', resolution: null,
        }, `tasks.${e.memberKey}.blocking`, OWNED_PLAN_INPUT);
      }
    }
    if (hasContract) doc.closeContract = nextContract;
    // Full next-document validation (shape, DAG, provenance, membership,
    // formal coverage, governance monotonicity) before any write.
    const validated = validateNextPlanDoc(key, doc, proven.record);
    if (govOptions.dryRun === true) {
      return { mode: 'dry-run', applied: false, record: validated,
        sourceRel: planRelFor(key), ownershipRel: ownershipRelFor(key),
        sourceRevision: input.expectedRevision };
    }
    // Committed through the ordinary CAS update, which re-proves the
    // chain and re-validates: a concurrent write since the prove above
    // surfaces as REVISION_MISMATCH / source-changed, never a lost update.
    return update({ key, expectedRevision: input.expectedRevision,
      plan: validated });
  }

  function get(key) {
    requirePlanKey(key, 'owned plan key');
    const proven = proveOwnership(key);
    return { record: proven.record, ownership: proven.ownership,
      locator: { operationId: proven.ownership.operationId,
        eventId: proven.tipPlanEvent.eventId },
      sourceRevision: proven.ownership.sourceRevision,
      isCurrentSource: true, memoryConsulted: false };
  }

  return Object.freeze({ prepare, create, get, update, updateGovernance });
}
