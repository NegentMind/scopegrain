// SPDX-License-Identifier: Apache-2.0
// Structured context save points: one versioned-mutable journaled chain
// per project at <paths.state>/savepoint.json capturing the working state
// a session ended on — active task, open hypotheses, pending decisions and
// the next step — so the next session-start context packet can resume from
// evidence instead of prose recollection.
//
// Supersession model: every save replaces the whole snapshot (revision+1).
// Nothing is ever lost to a rewrite because each supersede is one committed
// journal operation whose pre-image/post-image pair stays auditable — the
// journal IS the history; the file is only its tip. This mirrors the
// budget-ledger conventions: the stored document is trusted only when its
// tipOperationId names a committed journal operation whose post-image
// snapshot is byte-identical, so a manual edit fails closed instead of
// being silently adopted.
//
// Referential ties are write-time validated, never revalidated on read:
// sessionId and activeTask must exist when the save is written, but a
// stored savepoint stays readable after those records age out (a save
// point's whole purpose is outliving the session that produced it).
import crypto from 'node:crypto';
import { err } from './errors.mjs';
import { decodeUtf8Strict, lstatOrNull, readFileLimited } from './fsx.mjs';
import { resolveInside, resolveOperationalForContext } from './paths.mjs';
import { loadLimits } from './policy.mjs';
import { getTask } from './tasks.mjs';
import { getSession } from './sessions.mjs';
import {
  applyJournaledRecordCreation, applyJournaledRecordUpdate,
  getJournalOperation, readJournalSnapshot,
} from './journal.mjs';
import { bindWorkspace, getWorkspace } from './workspaces.mjs';

export const SAVEPOINT_SOURCE_KIND = 'savepoint';
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAVEPOINT_KEYS = new Set([
  'schemaVersion', 'id', 'revision', 'tipOperationId',
  'sessionId', 'activeTask', 'hypotheses', 'pendingDecisions', 'nextStep',
  'createdAt', 'updatedAt',
]);
const INPUT_KEYS = new Set([
  'sessionId', 'activeTask', 'hypotheses', 'pendingDecisions', 'nextStep',
]);
// Bounded arrays: the overall document stays under maxDocumentBytes, but
// an unbounded list would let one save crowd out every future revision's
// headroom. 100 entries per list is far past any honest working memory.
const MAX_LIST_ENTRIES = 100;

const isCanon = (v) => typeof v === 'string'
  && Number.isFinite(Date.parse(v))
  && new Date(Date.parse(v)).toISOString() === v;
const sha256 = (bytes) =>
  crypto.createHash('sha256').update(bytes).digest('hex');

export function savepointRel(ctx) {
  return `${ctx.config.paths.state}/savepoint.json`;
}

function isNullableUuid(value) {
  return value === null
    || (typeof value === 'string' && UUID_RE.test(value));
}

function isStatementList(value) {
  return Array.isArray(value) && value.length <= MAX_LIST_ENTRIES
    && value.every((entry) =>
      typeof entry === 'string' && entry.trim() !== '');
}

export function validateSavepointShape(value, label = 'savepoint') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err('SAVEPOINT_MALFORMED', `${label} is not an object`);
  }
  for (const k of Object.keys(value)) {
    if (!SAVEPOINT_KEYS.has(k)) {
      throw err('SAVEPOINT_MALFORMED', `${label} has unknown key '${k}'`);
    }
  }
  if (value.schemaVersion !== 1
      || !UUID_RE.test(value.id || '')
      || !Number.isSafeInteger(value.revision) || value.revision < 1
      || !UUID_RE.test(value.tipOperationId || '')
      || !isNullableUuid(value.sessionId)
      || !isNullableUuid(value.activeTask)
      || !isStatementList(value.hypotheses)
      || !isStatementList(value.pendingDecisions)
      || typeof value.nextStep !== 'string' || value.nextStep.trim() === ''
      || !isCanon(value.createdAt) || !isCanon(value.updatedAt)
      || Date.parse(value.createdAt) > Date.parse(value.updatedAt)) {
    throw err('SAVEPOINT_MALFORMED', `${label} has invalid fields`);
  }
  return value;
}

// Closed input shape. A save is a FULL snapshot of the current working
// state, never a patch: the writer composes the whole picture each time,
// which keeps supersession semantics trivially correct.
export function validateSavepointInput(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw err('INVALID_SAVEPOINT_INPUT', 'savepoint input must be an object');
  }
  for (const k of Object.keys(input)) {
    if (!INPUT_KEYS.has(k)) {
      throw err('UNKNOWN_KEY', `savepoint input has unknown key '${k}'`);
    }
  }
  if (input.sessionId !== undefined && !isNullableUuid(input.sessionId)) {
    throw err('INVALID_VALUE', 'sessionId must be null or a UUID');
  }
  if (input.activeTask !== undefined && !isNullableUuid(input.activeTask)) {
    throw err('INVALID_VALUE', 'activeTask must be null or a UUID');
  }
  for (const key of ['hypotheses', 'pendingDecisions']) {
    if (input[key] !== undefined && !isStatementList(input[key])) {
      throw err('INVALID_VALUE',
        `${key} must be an array of at most ${MAX_LIST_ENTRIES} `
          + 'non-empty strings');
    }
  }
  if (typeof input.nextStep !== 'string' || input.nextStep.trim() === '') {
    throw err('INVALID_VALUE', 'nextStep must be a non-empty string');
  }
  return input;
}

function readSavepointBytes(ctx, rel) {
  // Operational root (724): the savepoint lives under paths.state; its
  // journal snapshot (the verified-read proof) resolves there too.
  const abs = resolveInside(resolveOperationalForContext(ctx).rootAbs, rel,
    'savepoint');
  const st = lstatOrNull(abs);
  if (!st) return null;
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('SAVEPOINT_MALFORMED', 'savepoint is not a regular file');
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE', 'savepoint exceeds document limit');
  }
  return limited.content;
}

function parseSavepoint(bytes) {
  let parsed;
  try {
    parsed = JSON.parse(decodeUtf8Strict(
      bytes, 'SAVEPOINT_MALFORMED', 'savepoint'));
  } catch (e) {
    if (e && e.code === 'SAVEPOINT_MALFORMED') throw e;
    throw err('SAVEPOINT_MALFORMED', 'savepoint is not valid JSON');
  }
  return validateSavepointShape(parsed);
}

// Fail-closed verified read: the current bytes are trusted only when the
// stored tip names a committed journal operation whose post-image snapshot
// is byte-identical. Returns null when no save point exists at all.
export function readVerifiedSavepoint(ctx, bound) {
  const rel = savepointRel(ctx);
  const bytes = readSavepointBytes(ctx, rel);
  if (bytes === null) return null;
  const savepoint = parseSavepoint(bytes);
  const op = getJournalOperation(bound, savepoint.tipOperationId);
  if (op.state !== 'committed') {
    throw err('SAVEPOINT_MALFORMED', 'savepoint tip is not committed');
  }
  const event = op.intent.events.find((item) =>
    item.sourceKind === SAVEPOINT_SOURCE_KIND
      && item.recordId.toLowerCase() === savepoint.id.toLowerCase());
  if (!event) {
    throw err('SAVEPOINT_MALFORMED',
      'savepoint tip does not prove the record');
  }
  const snapshot = readJournalSnapshot(
    bound, savepoint.tipOperationId, event.eventId);
  if (!snapshot.equals(bytes)) {
    throw err('SAVEPOINT_MALFORMED',
      'savepoint differs from its journal tip');
  }
  return { savepoint, bytes, rel };
}

function bindAllAreas(ctx) {
  const workspace = getWorkspace(ctx);
  const areaIds = workspace.areas.map((area) => area.id);
  return { bound: bindWorkspace(ctx, { areaIds }), areaIds };
}

// Write-time referential integrity: declared ties must name real records.
// Read path never revalidates these — the save point outlives its session.
function assertReferencesExist(ctx, input) {
  if (typeof input.sessionId === 'string') {
    getSession(ctx, input.sessionId); // throws SESSION_NOT_FOUND otherwise
  }
  if (typeof input.activeTask === 'string') {
    getTask(ctx, input.activeTask); // throws when the task is absent
  }
}

function normalizeInput(input) {
  return {
    sessionId: input.sessionId ?? null,
    activeTask: input.activeTask ?? null,
    hypotheses: input.hypotheses ?? [],
    pendingDecisions: input.pendingDecisions ?? [],
    nextStep: input.nextStep,
  };
}

function serializeSavepoint(savepoint) {
  const bytes = Buffer.from(
    JSON.stringify(savepoint, null, 2) + '\n', 'utf8');
  if (bytes.length > loadLimits().maxDocumentBytes) {
    throw err('DOCUMENT_TOO_LARGE', 'savepoint exceeds document limit');
  }
  return bytes;
}

function buildSavepoint(current, input, identity, id) {
  const base = normalizeInput(input);
  return validateSavepointShape({
    schemaVersion: 1,
    id,
    revision: current === null ? 1 : current.savepoint.revision + 1,
    tipOperationId: identity.operationId,
    sessionId: base.sessionId,
    activeTask: base.activeTask,
    hypotheses: base.hypotheses,
    pendingDecisions: base.pendingDecisions,
    nextStep: base.nextStep,
    createdAt: current === null
      ? identity.createdAt : current.savepoint.createdAt,
    updatedAt: identity.createdAt,
  });
}

// Read-only preparation: exact input validation plus current-state checks
// (reference existence, verified tip) without mutation. The CLI dry-run
// surfaces this prospective; apply re-validates everything inside the
// journal flow, where a stale previousHash fails closed as a CAS conflict.
export function prepareSavepointSave(ctx, input) {
  validateSavepointInput(input);
  assertReferencesExist(ctx, input);
  const { bound } = bindAllAreas(ctx);
  const current = readVerifiedSavepoint(ctx, bound);
  const probeIdentity = {
    operationId: '00000000-0000-0000-0000-000000000000',
    createdAt: new Date().toISOString(),
  };
  const id = current === null ? crypto.randomUUID() : current.savepoint.id;
  const prospective = buildSavepoint(current, input, probeIdentity, id);
  return {
    mode: current === null ? 'create' : 'supersede',
    current: current?.savepoint ?? null,
    prospective,
  };
}

// Create-or-supersede as ONE committed journal operation. Creation writes
// the chain tip at revision 1; each later save is a CAS update chained on
// the current bytes' hash, so a concurrent or manual edit conflicts instead
// of being silently overwritten. The journal retains every superseded
// pre-image — history is never in the mutable file, by design.
export function saveSavepoint(ctx, input) {
  validateSavepointInput(input);
  assertReferencesExist(ctx, input);
  const { bound, areaIds } = bindAllAreas(ctx);
  const current = readVerifiedSavepoint(ctx, bound);
  let built = null;
  let journal;
  if (current === null) {
    const id = crypto.randomUUID();
    journal = applyJournaledRecordCreation(bound, (identity) => {
      const savepoint = buildSavepoint(null, input, identity, id);
      const content = serializeSavepoint(savepoint);
      built = savepoint;
      return [{
        sourceKind: SAVEPOINT_SOURCE_KIND, recordId: id, sourceRevision: 0,
        areaIds: [...areaIds],
        file: { rel: savepointRel(ctx), content },
      }];
    });
  } else {
    journal = applyJournaledRecordUpdate(bound, (identity) => {
      const savepoint = buildSavepoint(current, input, identity,
        current.savepoint.id);
      const content = serializeSavepoint(savepoint);
      built = savepoint;
      return [{
        sourceKind: SAVEPOINT_SOURCE_KIND,
        recordId: current.savepoint.id,
        sourceRevision: current.savepoint.revision,
        previousHash: sha256(current.bytes),
        areaIds: [...areaIds],
        file: { rel: current.rel, content },
      }];
    });
  }
  if (journal.status === 'unconfirmed') {
    return { mode: 'unconfirmed', savepoint: null, journal,
      cause: journal.cause ?? null };
  }
  return { mode: 'applied', savepoint: built, journal };
}
