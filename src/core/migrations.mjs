// SPDX-License-Identifier: Apache-2.0
// Factory and governed lifecycle for immutable migration artifacts. Static
// preparation remains deliberately separate from the stateful create/apply
// boundaries below: create validates current foreign state and writes only a
// create-only artifact; apply re-proves that state and journals the task CAS.
import crypto from 'node:crypto';
import { err, toErrorPayload } from './errors.mjs';
import {
  artifactDirRel, getArtifact, listArtifacts, prepareArtifact,
} from './artifacts.mjs';
import { applyPlan, preflightPlan } from './bootstrap.mjs';
import {
  describeApprovalTarget, getApproval,
} from './approvals.mjs';
import { canonicalDigest, canonicalJSON, taskStaticProjection } from './digests.mjs';
import {
  decodeUtf8Strict, lstatOrNull, readFileLimited,
} from './fsx.mjs';
import {
  applyJournaledRecordUpdate, getJournalOperation, readJournalSnapshot,
  readJournalUpdatePreimage,
} from './journal.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from './locks.mjs';
import { unresolvedQuestions } from './clarify.mjs';
import {
  normalizeScenarioRefs, validateMethodologyData,
} from './methodology-data.mjs';
import { authorizeScope, bindWorkspace } from './workspaces.mjs';
import { buildMigrationData, renderMigration } from './migration-data.mjs';
import { listPlans } from './plans.mjs';
import { isSameOrAncestor, resolveInside, assertDestination } from './paths.mjs';
import { loadLimits } from './policy.mjs';
import { getSpecification } from './specifications.mjs';
import { taskFilePath, validateTaskShape } from './tasks.mjs';

const INPUT_KEYS = new Set([
  'title', 'references', 'operation', 'task', 'binding', 'methodology',
  'areaIds', 'reason',
]);

// Read-only preparation of a schemaVersion-2 migration artifact. The input
// is the reviewed semantic payload plus artifact presentation metadata;
// migrationKey and before/after static digests are derived, never accepted.
// Foreign existence/current-state validation is deliberately minimal here:
// shape and internal consistency are enforced, while task/spec/design live
// validation belongs to the dedicated create/apply implementation.
export function prepareMigrationArtifact(ctx, input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw err('INVALID_ARTIFACT', 'migration input must be an object');
  }
  for (const key of Object.keys(input)) {
    if (!INPUT_KEYS.has(key)) {
      throw err('UNKNOWN_KEY', `migration input has unknown key '${key}'`);
    }
  }
  const data = buildMigrationData({
    operation: input.operation,
    task: input.task,
    binding: input.binding,
    methodology: input.methodology,
    areaIds: input.areaIds,
    reason: input.reason,
  }, 'migration input');
  const body = renderMigration(input.title, data);
  return prepareArtifact(ctx, 'migration', {
    title: input.title,
    body,
    references: input.references,
  }, { data });
}

// ---------------------------------------------------------------------------
// Governed bind-formal-task creation
//
// `prepareMigrationArtifact` intentionally accepts an already materialized
// payload. Creation is the stateful boundary that derives that payload from
// the CURRENT task/spec/design, proves pristine-ness and content-bound spec/
// design approval before any write, and then reuses an existing semantically
// identical artifact when possible. Reuse is byte-content reuse of the typed
// artifact semantics, not overwrite: a divergent artifact is never repaired
// or replaced. Because artifact ids/timestamps are part of the approved
// artifact identity, exact reuse necessarily requires the original artifact
// to still exist.
// ---------------------------------------------------------------------------

const CREATE_INPUT_KEYS = new Set([
  'taskId', 'expectedTaskRevision', 'specId', 'designId', 'scenarioRefs',
  'methodology', 'areaIds', 'reason', 'references',
]);
const CREATE_REQUIRED_KEYS = [
  'taskId', 'expectedTaskRevision', 'specId', 'designId', 'scenarioRefs',
  'areaIds', 'reason',
];
const CREATE_LOCK_NAME = 'migration-create.lock';

function validateCreateInput(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw err('INVALID_MIGRATION_INPUT', 'migration create input must be an object');
  }
  for (const key of Object.keys(input)) {
    if (!CREATE_INPUT_KEYS.has(key)) {
      throw err('UNKNOWN_KEY', `migration create input has unknown key '${key}'`);
    }
  }
  for (const key of CREATE_REQUIRED_KEYS) {
    if (!Object.hasOwn(input, key)) {
      throw err('INVALID_MIGRATION_INPUT',
        `migration create input is missing '${key}'`);
    }
  }
  for (const key of ['taskId', 'specId', 'designId']) {
    if (typeof input[key] !== 'string' || !UUID_RE.test(input[key])) {
      throw err('INVALID_ID', `migration create ${key} must be a UUID`);
    }
  }
  if (!Number.isSafeInteger(input.expectedTaskRevision)
      || input.expectedTaskRevision < 0) {
    throw err('REVISION_MISMATCH',
      'expectedTaskRevision must be a non-negative safe integer');
  }
  if (!Array.isArray(input.scenarioRefs) || input.scenarioRefs.length === 0) {
    throw err('INVALID_SCENARIO_REFS',
      'migration create scenarioRefs must be explicit and non-empty');
  }
  if (!Array.isArray(input.areaIds) || input.areaIds.length === 0
      || !input.areaIds.every((id) => typeof id === 'string' && UUID_RE.test(id))) {
    throw err('INVALID_MIGRATION_INPUT',
      'migration create areaIds must be a non-empty UUID array');
  }
  if (Object.hasOwn(input, 'methodology')
      && (input.methodology === null || typeof input.methodology !== 'object'
        || Array.isArray(input.methodology))) {
    throw err('INVALID_MIGRATION_INPUT',
      'migration create methodology replacement must be an object');
  }
}

function authorizedCreateAreaIds(bound, areaIds) {
  const canonical = areaIds.map((id) => id.toLowerCase());
  try {
    // Do not trust the enumerable properties alone: authorizeScope re-proves
    // the opaque binding in the workspace WeakMap and rejects stale workspace
    // metadata before the artifact can claim those areas.
    authorizeScope(bound, {
      workspaceId: bound?.workspaceId,
      projectId: bound?.projectId,
      repositoryId: bound?.repositoryId,
      areaIds: canonical,
    });
  } catch (e) {
    if (e && typeof e.code === 'string') throw e;
    throw err('SCOPE_DENIED',
      'migration create requires an authentic enrolled workspace binding');
  }
  return canonical;
}

function migrationCreateTitle(task) {
  return `Bind pristine legacy task ${task.id}`;
}

function createLockAbs(ctx) {
  const stateRel = assertDestination(ctx.config.paths.state, 'paths.state');
  return resolveInside(ctx.projectRoot, `${stateRel}/${CREATE_LOCK_NAME}`,
    'migration create lock');
}

function existingArtifactRel(ctx, id) {
  return `${artifactDirRel(ctx, 'migration')}/${id.toLowerCase()}.json`;
}

function sameMigrationArtifact(candidate, prepared) {
  return candidate.schemaVersion === prepared.artifact.schemaVersion
    && candidate.kind === prepared.artifact.kind
    && candidate.title === prepared.artifact.title
    && candidate.body === prepared.artifact.body
    && canonicalJSON(candidate.references) === canonicalJSON(prepared.artifact.references)
    && canonicalJSON(candidate.data) === canonicalJSON(prepared.artifact.data);
}

function reusableMigrationArtifact(ctx, prepared) {
  // Malformed files are not guesses about semantic equality; valid artifacts
  // remain inspectable, and creating a valid artifact never mutates them.
  const existing = listArtifacts(ctx, 'migration').artifacts.find((artifact) =>
    sameMigrationArtifact(artifact, prepared));
  if (!existing) return null;
  return { artifact: existing, rel: existingArtifactRel(ctx, existing.id) };
}

function deriveMigrationCreate(ctx, bound, input) {
  validateCreateInput(input);
  const areaIds = authorizedCreateAreaIds(bound, input.areaIds);
  const current = readMigrationTask(ctx, input.taskId);
  if (current.task.revision !== input.expectedTaskRevision) {
    throw err('REVISION_MISMATCH',
      `task revision is ${current.task.revision}, expected `
      + `${input.expectedTaskRevision}`);
  }
  assertNoOwnedTaskSidecar(ctx, input.taskId);
  const warnings = [];
  assertPristineTask(ctx, null, current, warnings);
  if (current.task.methodology === null) {
    throw err('MIGRATION_METHODOLOGY_REQUIRED',
      'migration create requires a stored methodology assessment; '
      + 'run task reassess before creating the migration');
  }

  const spec = getSpecification(ctx, input.specId);
  const specDigest = canonicalDigest(spec);
  const design = getArtifact(ctx, 'design', input.designId);
  const designDigest = canonicalDigest(design);
  if (design.schemaVersion !== 2 || design.data === undefined
      || design.data.specId.toLowerCase() !== spec.id.toLowerCase()
      || design.data.specDigest !== specDigest) {
    throw err('MIGRATION_BINDING_DRIFT',
      `design ${input.designId} is not bound to the current spec digest`);
  }
  const open = unresolvedQuestions(ctx, spec);
  if (open.length > 0) {
    throw err('APPROVAL_OPEN_QUESTIONS',
      `spec ${spec.id} has ${open.length} unresolved open question(s)`);
  }
  const scenarioRefs = normalizeScenarioRefs(
    spec, input.scenarioRefs, { stored: false });
  for (const scopePath of current.task.scope) {
    const contained = spec.data.scope.some((specScope) =>
      isSameOrAncestor(specScope, scopePath, { caseSensitive: true }));
    if (!contained) {
      throw err('MIGRATION_SCOPE_OUTSIDE_SPEC',
        `task scope '${scopePath}' is outside the approved spec scope`);
    }
  }
  // Spec/design approvals are required at creation: an artifact that is
  // impossible to apply because its foreign targets were never approved is
  // not a useful approval draft. Their digest binding is re-proven at apply.
  requireApprovedTarget(ctx, {
    kind: 'artifact', artifactKind: 'spec', id: spec.id,
  }, specDigest, 'spec');
  requireApprovedTarget(ctx, {
    kind: 'artifact', artifactKind: 'design', id: design.id,
  }, designDigest, 'design');

  const before = validateMethodologyData(
    current.task.methodology, 'current task methodology', { stored: true });
  const replacing = Object.hasOwn(input, 'methodology');
  const after = replacing
    ? validateMethodologyData(
      input.methodology, 'migration methodology replacement')
    : before;
  const title = migrationCreateTitle(current.task);
  const artifactInput = {
    title,
    references: input.references,
    operation: 'bind-formal-task',
    task: {
      id: current.task.id,
      title: current.task.title,
      contract: current.task.contract,
      authorContext: current.task.authorContext,
      scope: current.task.scope,
      createdAt: current.task.createdAt,
      observedRevision: current.task.revision,
    },
    binding: {
      specId: spec.id,
      specDigest,
      designId: design.id,
      designDigest,
      planKey: null,
      scenarioRefs,
    },
    methodology: {
      change: replacing ? 'replace' : 'preserve',
      before,
      after,
    },
    areaIds,
    reason: input.reason,
  };
  const prepared = prepareMigrationArtifact(ctx, artifactInput);
  return { prepared, warnings };
}

// Read-only creation preparation. The result is suitable for a CLI/MCP dry
// run. `file` is null when an existing migration already carries the same
// typed semantic payload and deterministic rendered body.
export function prepareMigrationCreate(ctx, bound, input) {
  const { prepared, warnings } = deriveMigrationCreate(ctx, bound, input);
  const existing = reusableMigrationArtifact(ctx, prepared);
  return {
    artifact: existing ? existing.artifact : prepared.artifact,
    file: existing ? null : prepared.file,
    existing,
    reused: existing !== null,
    warnings,
    validation: {
      artifactContract: 'validated-before-write',
      taskPristine: true,
      specDesignApproved: true,
      currentState: true,
    },
  };
}

function migrationCreateResult(prepared, applyResult) {
  return {
    mode: 'applied',
    applied: true,
    artifact: prepared.artifact,
    created: applyResult?.created ?? 0,
    files: applyResult?.files ?? [],
    noop: applyResult?.noop
      ?? (prepared.existing ? [prepared.existing.rel] : []),
    reused: prepared.reused,
    path: prepared.existing?.rel ?? prepared.file?.rel ?? null,
    warnings: prepared.warnings,
    validation: prepared.validation,
  };
}

// Create-only application. The lock serializes scan+write so two concurrent
// identical creations cannot both mint distinct artifacts. Validation is
// repeated inside the lock: passing dry-run bytes must never become a stale
// write authorization. A semantically identical existing artifact is a no-op;
// a divergent artifact is neither overwritten nor merged.
export function createMigration(ctx, bound, input) {
  // Cheap fail-fast pre-validation before taking the lock. The authoritative
  // validation below runs after lock acquisition.
  prepareMigrationCreate(ctx, bound, input);
  const lock = acquireVerifiedLock(createLockAbs(ctx), 'CONFLICT',
    'another migration creation is in progress');
  try {
    const prepared = prepareMigrationCreate(ctx, bound, input);
    if (prepared.reused) return migrationCreateResult(prepared, null);
    const planned = preflightPlan(ctx.projectRoot, [prepared.file]);
    const applied = applyPlan(ctx.projectRoot, planned);
    return migrationCreateResult(prepared, applied);
  } finally {
    releaseVerifiedLock(lock);
  }
}

// ---------------------------------------------------------------------------
// Governed bind-formal-task application
//
// The artifact contract is intentionally static. This slice re-proves the
// current foreign bindings, task pristine-ness and byte-level CAS inputs
// before proposing exactly one journaled update event. The journal kernel
// remains the only writer of the postimage; dry-run inspection never takes
// the task lock because even a transient lock file would violate byte-level
// read-only behavior.
// ---------------------------------------------------------------------------

const APPLY_INPUT_KEYS = new Set(['expectedRevision']);
export const MIGRATION_HISTORY_EVENT = 'formal-binding-migration';
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function digestBytes(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function migrationError(code, message) {
  throw err(code, message);
}

function validateApplyInput(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw err('INVALID_MIGRATION_INPUT', 'migration apply input must be an object');
  }
  for (const key of Object.keys(input)) {
    if (!APPLY_INPUT_KEYS.has(key)) {
      throw err('UNKNOWN_KEY', `migration apply input has unknown key '${key}'`);
    }
  }
  if (!Number.isSafeInteger(input.expectedRevision)
      || input.expectedRevision < 0) {
    throw err('REVISION_MISMATCH',
      'expectedRevision must be a non-negative safe integer');
  }
}

function taskRel(ctx, taskId) {
  const tasksRel = assertDestination(ctx.config.paths.tasks, 'paths.tasks');
  return `${tasksRel}/${taskId.toLowerCase()}.json`;
}

function parseTaskBytes(bytes, taskId, label = 'task source') {
  const text = decodeUtf8Strict(bytes, 'TASK_MALFORMED', `task ${taskId}`);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw err('TASK_MALFORMED', `${label} contains malformed JSON`);
  }
  try {
    validateTaskShape(parsed, `task ${taskId}`);
  } catch (e) {
    if (e && e.code === 'TASK_MALFORMED') throw e;
    throw err('TASK_MALFORMED',
      `${label} failed structural validation: ${e.message}`);
  }
  if (parsed.id.toLowerCase() !== taskId.toLowerCase()) {
    throw err('TASK_MALFORMED', `${label} id does not match the migration target`);
  }
  return parsed;
}

function readMigrationTask(ctx, taskId) {
  const rel = taskRel(ctx, taskId);
  const abs = resolveInside(ctx.projectRoot, rel, 'migration task');
  const stat = lstatOrNull(abs);
  if (!stat) throw err('TASK_NOT_FOUND', `task not found: ${taskId}`);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw err('SYMLINK_REJECTED', `migration task is not a regular file: ${taskId}`);
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('TASK_MALFORMED', `task ${taskId} exceeds document limit`);
  }
  return {
    rel,
    bytes: limited.content,
    task: parseTaskBytes(limited.content, taskId),
  };
}

function assertNoOwnedTaskSidecar(ctx, taskId) {
  const stateRel = assertDestination(ctx.config.paths.state, 'paths.state');
  const rel = `${stateRel}/record-ownership/task/${taskId.toLowerCase()}.json`;
  const abs = resolveInside(ctx.projectRoot, rel, 'task ownership sidecar');
  if (lstatOrNull(abs)) {
    throw err('MIGRATION_OWNED_TASK_UNSUPPORTED',
      'owned task records are outside the legacy migration writer; '
      + `refusing to write ${rel}`);
  }
}

function scopeKey(scope) {
  return canonicalJSON({
    paths: [...scope.paths].sort(), effects: [...scope.effects].sort(),
  });
}

// The migration artifact, its spec and its design all require a current
// individual approved content-bound approval. The check mirrors the
// methodology gate, but failures are migration-specific so operators can
// distinguish repair-authorization problems from normal SDD gate state.
function requireApprovedTarget(ctx, input, expectedDigest, label) {
  const desc = describeApprovalTarget(ctx, input);
  if (desc.target.digest !== expectedDigest) {
    throw err('MIGRATION_BINDING_DRIFT',
      `${label} current digest ${desc.target.digest} does not match `
      + `the migration digest ${expectedDigest}`);
  }
  let approval;
  try {
    approval = getApproval(ctx, desc.target.digest);
  } catch (e) {
    throw err('MIGRATION_APPROVAL_REQUIRED',
      `${label} approval is unavailable: ${e.code}: ${e.message}`);
  }
  if (approval.status !== 'approved') {
    throw err('MIGRATION_APPROVAL_REQUIRED',
      `${label} approval status is '${approval.status}', not approved`);
  }
  const current = desc.target;
  const target = approval.target;
  const currentArtifactKind = current.kind === 'artifact'
    ? current.artifactKind : undefined;
  const targetArtifactKind = target.kind === 'artifact'
    ? target.artifactKind : undefined;
  if (target.kind !== current.kind || targetArtifactKind !== currentArtifactKind
      || target.digest !== current.digest
      || target.id.toLowerCase() !== current.id.toLowerCase()) {
    throw err('MIGRATION_APPROVAL_REQUIRED',
      `${label} approved target does not match the current target`);
  }
  if (scopeKey(approval.scope) !== scopeKey(desc.scope)) {
    throw err('MIGRATION_APPROVAL_REQUIRED',
      `${label} approval scope differs from the current exact scope`);
  }
  return { approval, description: desc };
}

function loadMigrationBinding(ctx, artifact) {
  const data = artifact.data;
  const artifactDigest = canonicalDigest(artifact);
  const migrationApproval = requireApprovedTarget(ctx, {
    kind: 'artifact', artifactKind: 'migration', id: artifact.id,
  }, artifactDigest, 'migration artifact');

  const spec = getSpecification(ctx, data.binding.specId);
  const specDigest = canonicalDigest(spec);
  if (specDigest !== data.binding.specDigest) {
    throw err('MIGRATION_BINDING_DRIFT',
      `spec ${data.binding.specId} digest no longer matches the migration`);
  }
  const design = getArtifact(ctx, 'design', data.binding.designId);
  const designDigest = canonicalDigest(design);
  if (design.schemaVersion !== 2 || design.data === undefined
      || design.data.specId.toLowerCase() !== spec.id.toLowerCase()
      || design.data.specDigest !== specDigest) {
    throw err('MIGRATION_BINDING_DRIFT',
      `design ${data.binding.designId} is not bound to the current spec digest`);
  }
  if (designDigest !== data.binding.designDigest) {
    throw err('MIGRATION_BINDING_DRIFT',
      `design ${data.binding.designId} digest no longer matches the migration`);
  }
  const open = unresolvedQuestions(ctx, spec);
  if (open.length > 0) {
    throw err('APPROVAL_OPEN_QUESTIONS',
      `spec ${spec.id} has ${open.length} unresolved open question(s)`);
  }

  let scenarioRefs;
  try {
    scenarioRefs = normalizeScenarioRefs(
      spec, data.binding.scenarioRefs, { stored: true });
  } catch (e) {
    throw err('MIGRATION_DATA_INCONSISTENT',
      `migration scenarioRefs are not present canonically in the spec: ${e.message}`);
  }
  if (canonicalJSON(scenarioRefs) !== canonicalJSON(data.binding.scenarioRefs)) {
    throw err('MIGRATION_DATA_INCONSISTENT',
      'migration scenarioRefs are not the canonical spec spellings');
  }
  for (const scopePath of data.task.scope) {
    const contained = spec.data.scope.some((specScope) =>
      isSameOrAncestor(specScope, scopePath, { caseSensitive: true }));
    if (!contained) {
      throw err('MIGRATION_SCOPE_OUTSIDE_SPEC',
        `task scope '${scopePath}' is outside the approved spec scope`);
    }
  }

  const specApproval = requireApprovedTarget(ctx, {
    kind: 'artifact', artifactKind: 'spec', id: spec.id,
  }, specDigest, 'spec');
  const designApproval = requireApprovedTarget(ctx, {
    kind: 'artifact', artifactKind: 'design', id: design.id,
  }, designDigest, 'design');
  return {
    artifactDigest, spec, design, scenarioRefs,
    migrationApproval: migrationApproval.approval,
    specApproval: specApproval.approval,
    designApproval: designApproval.approval,
  };
}

function parseLineageSnapshot(bytes, taskId) {
  return parseTaskBytes(bytes, taskId, 'migration journal snapshot');
}

function lineageFailure(message, cause = null) {
  const suffix = cause ? ` (${cause.code}: ${cause.message})` : '';
  migrationError('MIGRATION_LINEAGE_INVALID', `${message}${suffix}`);
}

function rethrowLineageFailure(message, cause) {
  if (cause && cause.code === 'MIGRATION_LINEAGE_INVALID') throw cause;
  lineageFailure(message, cause);
}

function migrationEvents(task) {
  return (Array.isArray(task.history) ? task.history : [])
    .filter((h) => h?.event === MIGRATION_HISTORY_EVENT);
}

function assertMigrationHistoryEvent(event, data, artifact,
    artifactDigest, approvalId) {
  const required = {
    revision: data.task.observedRevision + 1,
    migrationKey: data.migrationKey,
    artifactId: artifact.id,
    artifactDigest,
    approvalId,
    methodologyChange: data.methodology.change,
    beforeStaticDigest: data.task.beforeStaticDigest,
    afterStaticDigest: data.afterStaticDigest,
  };
  for (const [key, expected] of Object.entries(required)) {
    const actual = event[key];
    const equal = typeof expected === 'string' && UUID_RE.test(expected)
      ? String(actual).toLowerCase() === expected.toLowerCase()
      : actual === expected;
    if (!equal) {
      lineageFailure(`migration history event ${key} does not match the approved artifact`);
    }
  }
  if (typeof event.journalOperationId !== 'string'
      || !UUID_RE.test(event.journalOperationId)
      || event.runId !== event.journalOperationId) {
    lineageFailure('migration history event lacks a coherent journal operation id');
  }
}

// Prove both sides of the journaled CAS amendment. The post-image snapshot is
// the normal event snapshot; update operations also persist the CAS pre-image
// under previousHash. A valid migration therefore proves the approved before
// and after static projections, not merely the existence of a commit marker.
function assertMigrationJournalChain(bound, event, data, taskId, sourceRel) {
  let loaded;
  try {
    loaded = getJournalOperation(bound, event.journalOperationId);
  } catch (e) {
    lineageFailure('migration journal operation is unreadable', e);
  }
  if (loaded.state !== 'committed') {
    lineageFailure(`migration journal operation is '${loaded.state}', not committed`);
  }
  if (loaded.intent.events.length !== 1) {
    lineageFailure('migration journal operation does not contain exactly one event');
  }
  const journalEvent = loaded.intent.events[0];
  if (journalEvent.sourceKind !== 'task-migration'
      || journalEvent.recordId !== taskId.toLowerCase()
      || journalEvent.sourceRevision !== data.task.observedRevision
      || journalEvent.sourceRel !== sourceRel
      || journalEvent.operation !== 'update'
      || journalEvent.previousHash === null
      || journalEvent.createdAt !== event.at
      || canonicalJSON(journalEvent.areaIds) !== canonicalJSON(data.areaIds)) {
    lineageFailure('migration journal event does not describe the expected task CAS update');
  }

  let preimage;
  try {
    preimage = readJournalUpdatePreimage(
      bound, event.journalOperationId, journalEvent.eventId);
  } catch (e) {
    lineageFailure('migration journal preimage is unreadable', e);
  }
  let preimageTask;
  try {
    preimageTask = parseLineageSnapshot(preimage, taskId);
  } catch (e) {
    rethrowLineageFailure('migration journal preimage is not the approved task', e);
  }
  if (preimageTask.revision !== data.task.observedRevision
      || canonicalDigest(taskStaticProjection(preimageTask))
        !== data.task.beforeStaticDigest) {
    lineageFailure('migration journal preimage is not the approved pre-binding task');
  }

  let snapshot;
  try {
    snapshot = readJournalSnapshot(
      bound, event.journalOperationId, journalEvent.eventId);
  } catch (e) {
    lineageFailure('migration journal snapshot is unreadable', e);
  }
  let snapshotTask;
  try {
    snapshotTask = parseLineageSnapshot(snapshot, taskId);
  } catch (e) {
    rethrowLineageFailure('migration journal snapshot is not the approved task', e);
  }
  const snapshotEvents = migrationEvents(snapshotTask);
  if (snapshotTask.revision !== data.task.observedRevision + 1
      || canonicalDigest(taskStaticProjection(snapshotTask)) !== data.afterStaticDigest
      || snapshotEvents.length !== 1
      || canonicalJSON(snapshotEvents[0]) !== canonicalJSON(event)) {
    lineageFailure('migration journal snapshot is not the approved post-binding task');
  }
  return {
    operation: loaded, journalEvent, preimageTask, snapshotTask,
  };
}

// Prove that the post-migration shape came from THIS approved artifact and
// a committed journal operation. A matching post-binding projection without
// that chain is corruption evidence, never adoption of plausible bytes.
function proveMigrationLineage(ctx, bound, artifact, binding, current) {
  const data = artifact.data;
  const events = migrationEvents(current.task);
  if (events.length === 0) return null;
  if (events.length !== 1) {
    lineageFailure(`task ${current.task.id} carries ${events.length} migration events`);
  }
  const event = events[0];
  assertMigrationHistoryEvent(event, data, artifact,
    binding.artifactDigest, binding.migrationApproval.id);
  const chain = assertMigrationJournalChain(
    bound, event, data, current.task.id, current.rel);
  return { historyEvent: event, ...chain };
}

function matchingPostBindingArtifacts(ctx, task) {
  // A post-binding projection is necessarily formal. Restricting the reverse
  // lookup to that shape avoids scanning the migration catalog for ordinary
  // manual/light tasks while still catching deletion of the history event:
  // history is outside the static digest, so digest equality alone would
  // otherwise leave no trigger for the continuing gate.
  if (typeof task.specId !== 'string' || typeof task.designId !== 'string') {
    return [];
  }
  const digest = canonicalDigest(taskStaticProjection(task));
  return listArtifacts(ctx, 'migration').artifacts.filter((artifact) =>
    artifact.data.task.id.toLowerCase() === task.id.toLowerCase()
    && artifact.data.afterStaticDigest === digest);
}

function bindLineageWorkspace(ctx, data) {
  // Least privilege for a read-only proof: only the areas recorded in the
  // approved migration artifact are needed to authorize its journal event.
  // If one of those areas no longer belongs to the workspace the binding is
  // stale and the continuing gate fails closed.
  return bindWorkspace(ctx, { areaIds: data.areaIds });
}

// Continuing read model used by later methodology gates. It deliberately
// validates only migration lineage: spec/design/task approvals remain the
// normal SDD checks in methodology.mjs and are never replaced by this proof.
// Any artifact, approval, history, journal, pre-image, post-image or static
// digest inconsistency is collapsed to the stable fail-closed lineage code.
export function validateTaskMigrationLineage(ctx, task) {
  const events = migrationEvents(task);
  if (events.length === 0) {
    if (matchingPostBindingArtifacts(ctx, task).length > 0) {
      lineageFailure(`task ${task.id} matches a migration post-binding digest without its history event`);
    }
    return null;
  }
  if (events.length !== 1) {
    lineageFailure(`task ${task.id} carries ${events.length} migration events`);
  }
  const event = events[0];
  let artifact;
  try {
    if (typeof event.artifactId !== 'string' || !UUID_RE.test(event.artifactId)) {
      lineageFailure('migration history event lacks a valid artifact id');
    }
    artifact = getArtifact(ctx, 'migration', event.artifactId);
  } catch (e) {
    rethrowLineageFailure('migration artifact is unavailable or malformed', e);
  }
  const data = artifact.data;
  if (data.task.id.toLowerCase() !== task.id.toLowerCase()) {
    lineageFailure('migration artifact belongs to a different task');
  }
  const artifactDigest = canonicalDigest(artifact);
  if (event.artifactDigest !== artifactDigest
      || event.migrationKey !== data.migrationKey) {
    lineageFailure('migration history event does not match the current artifact digest/key');
  }

  let migrationApproval;
  try {
    ({ approval: migrationApproval } = requireApprovedTarget(ctx, {
      kind: 'artifact', artifactKind: 'migration', id: artifact.id,
    }, artifactDigest, 'migration artifact'));
  } catch (e) {
    rethrowLineageFailure('migration artifact approval is not currently approved', e);
  }
  try {
    assertMigrationHistoryEvent(
      event, data, artifact, artifactDigest, migrationApproval.id);
  } catch (e) {
    rethrowLineageFailure('migration history lineage is inconsistent', e);
  }
  if (canonicalDigest(taskStaticProjection(task)) !== data.afterStaticDigest) {
    lineageFailure('current task static projection does not match the approved post-binding digest');
  }

  let bound;
  try {
    bound = bindLineageWorkspace(ctx, data);
  } catch (e) {
    rethrowLineageFailure('migration lineage workspace is unavailable or stale', e);
  }
  const chain = assertMigrationJournalChain(
    bound, event, data, task.id, taskRel(ctx, task.id));
  return {
    artifact, artifactDigest, migrationApproval,
    historyEvent: event, ...chain,
  };
}

const PRISTINE_BOOKKEEPING_EVENTS = new Set([
  'created', 'meta-update', 'authorized', 'reassessed',
]);

function assertPristineTask(ctx, data, current, warnings) {
  const task = current.task;
  const bad = (reason) => migrationError('MIGRATION_TASK_NOT_PRISTINE', reason);
  if (task.schemaVersion !== 3) {
    bad(`task schemaVersion must be 3, got ${task.schemaVersion}`);
  }
  if (task.state !== 'PLAN') bad(`task state must be PLAN, got ${task.state}`);
  // Pristine means no lifecycle transition/evidence lineage, not "bytes never
  // edited". Reassessment/authorization are the legal repairs that make some
  // legacy light records migratable at all; orthogonal metadata is preserved
  // by the postimage and ordinary drift is caught by revision/CAS. Unknown or
  // lifecycle events remain fail-closed.
  if (task.history[0]?.event !== 'created'
      || task.history.some((event) =>
        !PRISTINE_BOOKKEEPING_EVENTS.has(event.event))) {
    bad('task history contains a lifecycle transition or unknown event');
  }
  if (task.verification !== null || task.review !== null) {
    bad('task carries verification or review evidence');
  }
  if ((task.disposition ?? null) !== null) {
    bad('task carries a terminal or triage disposition');
  }
  if (task.specId !== null || task.designId !== null || task.planKey !== null
      || !Array.isArray(task.scenarioRefs) || task.scenarioRefs.length !== 0) {
    bad('task already carries formal references or scenarioRefs');
  }
  const plans = listPlans(ctx);
  if (plans.malformed.length > 0) {
    throw err('MIGRATION_PLAN_MEMBERSHIP_UNKNOWN',
      `cannot prove plan membership absence: ${plans.malformed[0].error.code}: `
      + plans.malformed[0].error.message);
  }
  const member = plans.plans.find((plan) => plan.tasks.some((ref) =>
    ref.id.toLowerCase() === task.id.toLowerCase()));
  if (member) {
    throw err('MIGRATION_PLAN_MEMBERSHIP',
      `task ${task.id} is already a member of plan '${member.key}'`);
  }
  if (Array.isArray(task.dependsOn) && task.dependsOn.length > 0) {
    warnings.push('dependsOn is preserved as informational metadata only; '
      + 'standalone dependsOn is not a formal dependency gate');
  }
}

function assertCurrentSnapshot(data, current) {
  const task = current.task;
  if (task.revision !== data.task.observedRevision) {
    throw err('MIGRATION_TASK_DRIFT',
      `task revision is ${task.revision}, but the migration observed `
      + `${data.task.observedRevision}`);
  }
  const staticDigest = canonicalDigest(taskStaticProjection(task));
  if (staticDigest !== data.task.beforeStaticDigest) {
    throw err('MIGRATION_TASK_DRIFT',
      'current task static projection does not match the approved before digest');
  }
  if (canonicalJSON(task.methodology) !== canonicalJSON(data.methodology.before)) {
    throw err('MIGRATION_TASK_DRIFT',
      'current task methodology does not match the approved before assessment');
  }
}

function buildPostimage(artifact, binding, current, at, operationId) {
  const data = artifact.data;
  const next = {
    ...current.task,
    specId: data.binding.specId,
    designId: data.binding.designId,
    planKey: null,
    scenarioRefs: binding.scenarioRefs,
    methodology: data.methodology.after,
    revision: current.task.revision + 1,
    updatedAt: at,
    history: [...current.task.history, {
      at,
      event: MIGRATION_HISTORY_EVENT,
      revision: current.task.revision + 1,
      runId: operationId,
      journalOperationId: operationId,
      migrationKey: data.migrationKey,
      artifactId: artifact.id,
      artifactDigest: binding.artifactDigest,
      approvalId: binding.migrationApproval.id,
      methodologyChange: data.methodology.change,
      beforeStaticDigest: data.task.beforeStaticDigest,
      afterStaticDigest: data.afterStaticDigest,
    }],
  };
  validateTaskShape(next, `task ${current.task.id}`);
  const afterDigest = canonicalDigest(taskStaticProjection(next));
  if (afterDigest !== data.afterStaticDigest) {
    throw err('MIGRATION_DATA_INCONSISTENT',
      'the approved post-binding projection cannot be reproduced from current inputs');
  }
  const serialized = JSON.stringify(next, null, 2) + '\n';
  if (Buffer.byteLength(serialized, 'utf8') > loadLimits().maxDocumentBytes) {
    throw err('DOCUMENT_TOO_LARGE', 'migrated task record exceeds document limit');
  }
  return { next, serialized, afterDigest };
}

// Shared read-only evaluation. expectedRevision may be null for inspection;
// apply input validation always requires the exact integer before calling it.
function evaluateMigration(ctx, bound, artifact, input, {
  at = new Date().toISOString(), operationId = crypto.randomUUID(),
} = {}) {
  const data = artifact.data;
  const binding = loadMigrationBinding(ctx, artifact);
  const current = readMigrationTask(ctx, data.task.id);
  assertNoOwnedTaskSidecar(ctx, data.task.id);
  const lineage = proveMigrationLineage(ctx, bound, artifact, binding, current);
  const currentStaticDigest = canonicalDigest(taskStaticProjection(current.task));
  const warnings = [];
  if (currentStaticDigest === data.afterStaticDigest) {
    if (!lineage) {
      lineageFailure(
        'task matches the post-binding projection but lacks committed migration lineage');
    }
    return {
      alreadyApplied: true, artifact, binding, current, lineage,
      previousHash: digestBytes(current.bytes), warnings,
    };
  }
  if (lineage) {
    lineageFailure('migration lineage exists but current static projection drifted');
  }
  assertPristineTask(ctx, data, current, warnings);
  if (input.expectedRevision !== null
      && input.expectedRevision !== current.task.revision) {
    throw err('REVISION_MISMATCH',
      `expected revision ${input.expectedRevision} but stored ${current.task.revision}`);
  }
  assertCurrentSnapshot(data, current);
  const previousHash = digestBytes(current.bytes);
  const post = buildPostimage(artifact, binding, current, at, operationId);
  return {
    alreadyApplied: false, artifact, binding, current, lineage: null,
    previousHash, warnings, ...post,
  };
}

function migrationResultBase(evaluated) {
  const data = evaluated.artifact.data;
  return {
    taskId: data.task.id,
    migrationId: evaluated.artifact.id,
    migrationKey: data.migrationKey,
    operation: data.operation,
    artifactDigest: evaluated.binding.artifactDigest,
    approvalId: evaluated.binding.migrationApproval.id,
    methodologyChange: data.methodology.change,
    beforeStaticDigest: data.task.beforeStaticDigest,
    afterStaticDigest: data.afterStaticDigest,
  };
}

function alreadyAppliedResult(evaluated) {
  return {
    status: 'unchanged',
    alreadyApplied: true,
    operationId: evaluated.lineage.historyEvent.journalOperationId,
    eventIds: [evaluated.lineage.journalEvent.eventId],
    journalState: 'confirmed',
    pendingMemory: false,
    result: { updated: 0, files: [evaluated.current.rel] },
    cause: null,
    warnings: [...evaluated.warnings],
    taskRevision: evaluated.current.task.revision,
    ...migrationResultBase(evaluated),
  };
}

// Read-only application preview. This deliberately does not acquire the
// task lock: even transient lock creation would make the dry-run non-clean.
export function prepareMigrationApply(ctx, bound, migrationId, input) {
  validateApplyInput(input);
  const artifact = getArtifact(ctx, 'migration', migrationId);
  const evaluated = evaluateMigration(ctx, bound, artifact, input);
  if (evaluated.alreadyApplied) {
    return {
      mode: 'dry-run', applied: false,
      ...alreadyAppliedResult(evaluated),
    };
  }
  const data = artifact.data;
  return {
    mode: 'dry-run', applied: false, alreadyApplied: false,
    plan: {
      verb: 'migration apply',
      sourceKind: 'task-migration',
      recordId: data.task.id,
      sourceRel: evaluated.current.rel,
      operation: 'update',
      fromRevision: evaluated.current.task.revision,
      toRevision: evaluated.current.task.revision + 1,
      previousHash: evaluated.previousHash,
      postimageBytes: Buffer.byteLength(
        /** @type {any} */ (evaluated).serialized, 'utf8'),
      journalEvents: 1,
      validation: {
        migrationContract: 'valid',
        taskPristine: true,
        foreignBindingsCurrent: true,
        approvalsApproved: true,
      },
    },
    warnings: [...evaluated.warnings],
    ...migrationResultBase(evaluated),
  };
}

// Locked, journaled application. Validation runs once before acquiring the
// task lock (so invalid input leaves no lock artifact) and again inside the
// journal callback with the kernel operation identity. The kernel performs
// byte-CAS before reserving sequences, under the journal lock and after
// staging; apply-phase failures remain explicit unconfirmed operations for
// the existing recovery verbs.
export function applyMigration(ctx, bound, migrationId, input) {
  validateApplyInput(input);
  const artifact = getArtifact(ctx, 'migration', migrationId);
  const initial = evaluateMigration(ctx, bound, artifact, input);
  if (initial.alreadyApplied) return alreadyAppliedResult(initial);

  const file = taskFilePath(ctx, artifact.data.task.id);
  const lock = acquireVerifiedLock(`${file}.lock`, 'TASK_LOCKED',
    'task lock is held by another live operation');
  let failure;
  let result;
  try {
    let evaluated = null;
    const journal = applyJournaledRecordUpdate(bound, (identity) => {
      evaluated = evaluateMigration(ctx, bound, artifact, input, {
        at: identity.createdAt, operationId: identity.operationId,
      });
      if (evaluated.alreadyApplied) {
        // A retry raced the first validation and committed before this
        // operation was proposed. Returning no changes is not a legal
        // journal operation, so fail closed; the next read/apply is the
        // idempotent alreadyApplied result.
        throw err('MIGRATION_COMMITTED_RACE',
          'migration committed while the task lock was being acquired; retry to read lineage');
      }
      return [{
        sourceKind: 'task-migration',
        recordId: artifact.data.task.id.toLowerCase(),
        sourceRevision: evaluated.current.task.revision,
        previousHash: evaluated.previousHash,
        areaIds: [...artifact.data.areaIds],
        file: { rel: evaluated.current.rel, content: evaluated.serialized },
      }];
    });
    const warnings = [
      ...(evaluated?.warnings ?? initial.warnings),
      ...journal.warnings,
    ];
    result = {
      status: journal.status,
      alreadyApplied: false,
      operationId: journal.operationId,
      eventIds: journal.eventIds,
      journalState: journal.journalState,
      pendingMemory: journal.pendingMemory,
      result: journal.result,
      cause: journal.cause,
      warnings,
      taskRevision: journal.status === 'committed'
        ? evaluated.current.task.revision + 1
        : evaluated.current.task.revision,
      ...migrationResultBase(evaluated),
    };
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

function inspectionError(error) {
  const payload = toErrorPayload(error);
  return { code: payload.code, message: payload.message };
}

function inspectOneMigration(ctx, bound, artifact) {
  const base = {
    id: artifact.id,
    title: artifact.title,
    artifactDigest: canonicalDigest(artifact),
    operation: artifact.data.operation,
    migrationKey: artifact.data.migrationKey,
    taskId: artifact.data.task.id,
    observedRevision: artifact.data.task.observedRevision,
    contract: { valid: true },
  };
  try {
    const evaluated = evaluateMigration(ctx, bound, artifact, {
      expectedRevision: null,
    });
    if (evaluated.alreadyApplied) {
      return {
        ...base,
        application: {
          status: 'applied', eligible: false, alreadyApplied: true,
          currentRevision: evaluated.current.task.revision,
          journalOperationId: evaluated.lineage.historyEvent.journalOperationId,
          issues: [],
        },
        warnings: [...evaluated.warnings],
      };
    }
    return {
      ...base,
      application: {
        status: 'pending', eligible: true, alreadyApplied: false,
        currentRevision: evaluated.current.task.revision,
        targetRevision: evaluated.current.task.revision + 1,
        issues: [],
      },
      warnings: [...evaluated.warnings],
    };
  } catch (e) {
    return {
      ...base,
      application: {
        status: 'blocked', eligible: false, alreadyApplied: false,
        issues: [inspectionError(e)],
      },
      warnings: [],
    };
  }
}

export function inspectMigration(ctx, bound, migrationId) {
  const artifact = getArtifact(ctx, 'migration', migrationId);
  return { ...inspectOneMigration(ctx, bound, artifact), artifact };
}

// Bounded read model for the CLI: artifact contract status is separated
// from current applicability, so a valid stored migration remains auditable
// even after its one-shot application has committed.
export function inspectMigrations(ctx, bound) {
  const listed = listArtifacts(ctx, 'migration');
  return {
    migrations: listed.artifacts.map((artifact) =>
      inspectOneMigration(ctx, bound, artifact)),
    malformed: listed.malformed,
  };
}
