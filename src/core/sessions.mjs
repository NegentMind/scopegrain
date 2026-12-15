// SPDX-License-Identifier: Apache-2.0
// Bounded sessions: an explicit operation budget recorded against a task.
// One exclusive lock, compare-and-swap revision, atomic temp+rename; the
// verified-lock layer reclaims locks whose writer pid is provably dead.
// Policy or budget failure leaves bytes unchanged.
// The opt-in owned store at the bottom journals the same invariants:
// open is one two-event create op (source + session-ownership sidecar at
// rev0) and each recorded operation is one two-event CAS update op; the
// sidecar is the mutable chain head, never a fake create. The legacy
// path above is byte-identical and unchanged.
import path from 'node:path';
import crypto from 'node:crypto';
import { err } from './errors.mjs';
import { decodeUtf8Strict, lstatOrNull, mkdirpSync, readFileLimited, removeIfExists, writeFileExclusive, renameSyncWithRetry } from './fsx.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from './locks.mjs';
import {
  assertDestination, assertOperationalWritable, resolveInside,
  resolveOperationalForContext, toCanonicalRelative,
} from './paths.mjs';
import { canonicalJSON } from './digests.mjs';
import { loadLimits, knownActions } from './policy.mjs';
import { getTask } from './tasks.mjs';
import { checkAction } from './transition.mjs';
import {
  applyJournaledRecordCreation, applyJournaledRecordUpdate,
  getJournalOperation, readJournalSnapshot,
} from './journal.mjs';
import {
  assertGenesisPair, authorizeScope, bindOwnedStore, boundedOwnedBytes,
  normalizeOwnedInput, ownedDocumentBytes, ownedScope, parseOwnedJson,
  readOwnedCurrent, resolveWorkspaceState, resultingSourceRevision,
  sha256Hex, walkOwnedLinked,
} from './owned-chain.mjs';
import {
  assertRecordObject, cloneRecordJSON, isRecordTime, isRecordUUID,
  validateRecordScope,
} from './record-ownership-data.mjs';
import {
  rejectSecretMaterial, secretPatternTag,
} from './secret-patterns.mjs';
import {
  assertEccDeclarativeKeys, eccDeclarativeValues, validateEccMemoryRecord,
} from './worklog.mjs';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_KEYS = new Set([
  'schemaVersion', 'id', 'taskId', 'limit', 'used', 'revision',
  'events', 'createdAt', 'updatedAt', 'tokenLimit',
]);
const EVENT_KEYS = new Set(['action', 'evidence', 'context', 'at', 'tokens',
  'tokenPosture']);
// Writer schema version: v1 documents (no tokenLimit, no event tokens) and
// v2 documents (event tokens with an implied declared posture) stay
// readable; every write emits v3, where each event states its token
// posture explicitly ('declared' | 'estimated' with tokens, 'unavailable'
// without). Session tokens are caller-reported, never observed metering,
// so 'real' is not a registrable session posture.
const SESSION_SCHEMA_VERSION = 3;
const TOKEN_KEY_SET = ['prompt', 'completion', 'total'];
const TOKEN_POSTURES_WITH_TOKENS = new Set(['declared', 'estimated']);

export function sessionsDirAbs(ctx) {
  // Operational root (724): session records live under paths.state.
  return resolveInside(resolveOperationalForContext(ctx).rootAbs,
    `${ctx.config.paths.state}/sessions`, 'paths.state');
}

export function sessionFileAbs(ctx, id) {
  if (typeof id !== 'string' || !UUID_RE.test(id)) {
    throw err('INVALID_ID', `session id must be a UUID, got: ${String(id)}`);
  }
  return path.join(sessionsDirAbs(ctx), `${id.toLowerCase()}.json`);
}

export function validateSessionShape(s, label = 'session') {
  if (s === null || typeof s !== 'object' || Array.isArray(s)) {
    throw err('SESSION_MALFORMED', `${label} is not an object`);
  }
  for (const k of Object.keys(s)) {
    if (!SESSION_KEYS.has(k)) {
      throw err('SESSION_MALFORMED', `${label} has unknown key '${k}'`);
    }
  }
  const max = loadLimits().maxSessionEvents;
  const actions = knownActions(); // loaded once, not per event
  if ((s.schemaVersion !== 1 && s.schemaVersion !== 2
        && s.schemaVersion !== SESSION_SCHEMA_VERSION)
      || !UUID_RE.test(s.id || '')
      || !UUID_RE.test(s.taskId || '')
      || !Number.isInteger(s.limit) || s.limit <= 0 || s.limit > max
      || !Number.isInteger(s.used) || s.used < 0 || s.used > s.limit
      || !Number.isInteger(s.revision) || s.revision < 0
      || typeof s.createdAt !== 'string' || s.createdAt === ''
      || typeof s.updatedAt !== 'string' || s.updatedAt === ''
      || !Array.isArray(s.events)
      || s.events.length > max
      || !s.events.every((ev) => ev !== null && typeof ev === 'object'
        && Object.keys(ev).every((k) => EVENT_KEYS.has(k))
        && typeof ev.action === 'string' && actions.has(ev.action)
        && typeof ev.evidence === 'string' && ev.evidence !== ''
        && typeof ev.context === 'string'
        && typeof ev.at === 'string' && isCanon(ev.at)
        // ev.tokens/tokenPosture are post-v1 keys; in v1 their mere
        // presence is malformed. v2 events carry tokens only (posture
        // implied declared); v3 events must state a coherent posture.
        && isCoherentTokenEvent(ev, s.schemaVersion))) {
    throw err('SESSION_MALFORMED', `${label} has invalid fields`);
  }
  // tokenLimit: required on v2+ (null or integer >= 1); on v1 the key is
  // optional but validated identically when present.
  const tokenLimitValid = s.tokenLimit === null
    || (Number.isInteger(s.tokenLimit) && s.tokenLimit >= 1);
  if ((s.schemaVersion >= 2 && !tokenLimitValid)
      || (s.schemaVersion === 1 && s.tokenLimit !== undefined
        && !tokenLimitValid)) {
    throw err('SESSION_MALFORMED', `${label} has invalid tokenLimit`);
  }
  // Append-only invariants: usage and revision track recorded events.
  if (s.used !== s.events.length || s.revision !== s.events.length) {
    throw err('SESSION_MALFORMED',
      `${label}: used/revision do not match events.length`);
  }
  // Declared-posture tokens are caller-declared, never observed; the
  // stored invariant is that their sum stays within the declared budget.
  // Estimated tokens are recorded alongside with their own posture and
  // never charged to (or merged into) the declared budget.
  if (Number.isInteger(s.tokenLimit)
      && declaredTokensUsed(s) > s.tokenLimit) {
    throw err('SESSION_MALFORMED',
      `${label}: reported tokens exceed tokenLimit`);
  }
  const isoOk = typeof s.createdAt === 'string' && isCanon(s.createdAt)
    && typeof s.updatedAt === 'string' && isCanon(s.updatedAt);
  if (!isoOk) {
    throw err('SESSION_MALFORMED', `${label} has invalid timestamps`);
  }
  // Chronology: events nondecreasing within [createdAt, updatedAt], and
  // updatedAt equals the last event time (empty session: == createdAt).
  const created = Date.parse(s.createdAt);
  const updated = Date.parse(s.updatedAt);
  const lastAt = s.events.length
    ? s.events[s.events.length - 1].at : s.createdAt;
  let prev = created;
  for (const ev of s.events) {
    const t = Date.parse(ev.at);
    if (t < prev || t > updated) {
      throw err('SESSION_MALFORMED', `${label} has non-monotonic event times`);
    }
    prev = t;
  }
  if (updated !== Date.parse(lastAt) || updated < created) {
    throw err('SESSION_MALFORMED', `${label} updatedAt is inconsistent`);
  }
  return s;
}

const isCanon = (v) => {
  const t = Date.parse(v);
  return !Number.isNaN(t) && new Date(t).toISOString() === v;
};

// Closed self-reported token shape: exactly {prompt, completion, total},
// integers >= 0, with total === prompt + completion.
function isTokenReport(t) {
  return t !== null && typeof t === 'object' && !Array.isArray(t)
    && Object.keys(t).length === TOKEN_KEY_SET.length
    && TOKEN_KEY_SET.every((k) => Number.isInteger(t[k]) && t[k] >= 0)
    && t.total === t.prompt + t.completion;
}

// Posture coherence per schema version: v1 carries neither key; v2 carries
// tokens only (posture implied declared); v3 requires an explicit posture
// on every event — 'declared'/'estimated' exactly when tokens are present,
// 'unavailable' exactly when they are absent. 'real' is never coherent in a
// session record: its tokens are self-reported, not observed metering, and
// claiming otherwise would fabricate a measurement.
function isCoherentTokenEvent(ev, schemaVersion) {
  if (schemaVersion === 1) {
    return ev.tokens === undefined && ev.tokenPosture === undefined;
  }
  if (schemaVersion === 2) {
    return ev.tokenPosture === undefined
      && (ev.tokens === undefined || isTokenReport(ev.tokens));
  }
  if (TOKEN_POSTURES_WITH_TOKENS.has(ev.tokenPosture)) {
    return isTokenReport(ev.tokens);
  }
  return ev.tokenPosture === 'unavailable' && ev.tokens === undefined;
}

// Effective posture of a stored event: the stated v3 posture, or the legacy
// implication for v2 tokens (declared) and tokenless events (unavailable).
function eventTokenPosture(ev) {
  if (ev.tokenPosture !== undefined) return ev.tokenPosture;
  return ev.tokens ? 'declared' : 'unavailable';
}

function emptyTokenTotals() {
  return { prompt: 0, completion: 0, total: 0, events: 0 };
}

// Per-posture token totals across recorded events. Declared and estimated
// figures are summed separately and never blended: an estimate must not be
// read back as declared consumption, nor declared consumption as an estimate.
function tokenTotalsByPosture(session) {
  const declared = emptyTokenTotals();
  const estimated = emptyTokenTotals();
  let unavailableEvents = 0;
  for (const ev of session.events) {
    const posture = eventTokenPosture(ev);
    if (posture === 'unavailable' || !ev.tokens) {
      unavailableEvents += 1;
      continue;
    }
    const bucket = posture === 'estimated' ? estimated : declared;
    bucket.prompt += ev.tokens.prompt;
    bucket.completion += ev.tokens.completion;
    bucket.total += ev.tokens.total;
    bucket.events += 1;
  }
  return { declared, estimated, unavailableEvents };
}

// Sum of declared-posture token totals (the only figures charged to the
// declared token budget).
function declaredTokensUsed(session) {
  return tokenTotalsByPosture(session).declared.total;
}

// Posture a record input carries: the stated posture, or the legacy default
// (tokens present -> caller-declared; absent -> unavailable).
function inputTokenPosture(input) {
  if (input && input.tokenPosture !== undefined) return input.tokenPosture;
  return input && input.tokens ? 'declared' : 'unavailable';
}

// Token gate: the event that REACHES the declared budget is accepted —
// the consumption it reports already happened; what the gate blocks is
// the NEXT append (stored sum >= limit) and any event that would push
// the stored sum PAST the limit, so a stored document never records a
// state exceeding its own declared budget. Estimated appends are exempt:
// an estimate is advisory recorded data, never declared consumption, so it
// neither exhausts the budget nor is relabeled by it.
function assertTokenBudgetAvailable(session, input) {
  if (!Number.isInteger(session.tokenLimit)) return;
  if (inputTokenPosture(input) === 'estimated') return;
  const stored = declaredTokensUsed(session);
  const incoming = input && input.tokens ? input.tokens.total : 0;
  if (stored >= session.tokenLimit
      || stored + incoming > session.tokenLimit) {
    throw err('SESSION_TOKEN_BUDGET_EXHAUSTED',
      `reported token budget ${session.tokenLimit} reached`);
  }
}

// Self-reported token accounting surfaced to resumes and dry-runs, typed by
// posture: `reported` (legacy alias) is the declared-posture total only,
// `declared`/`estimated` break both postures down, and `unavailableEvents`
// counts events that recorded no tokens. No figure here is observed
// metering: every token number is caller-reported or caller-estimated and
// stays labeled as such, so absence reads as 'unavailable', never as a
// declared zero. remaining/percent track the declared budget only.
function tokenUsageSummary(session) {
  const { declared, estimated, unavailableEvents } =
    tokenTotalsByPosture(session);
  const reported = declared.total;
  const limit = session.tokenLimit ?? null;
  const posture = declared.events > 0 && estimated.events > 0 ? 'mixed'
    : declared.events > 0 ? 'declared'
    : estimated.events > 0 ? 'estimated'
    : 'unavailable';
  return {
    reported,
    declared,
    estimated,
    unavailableEvents,
    posture,
    limit,
    remaining: limit === null ? null : Math.max(0, limit - reported),
    percent: limit === null ? null
      : Math.min(100, Math.round((reported / limit) * 100)),
    measures: loadLimits().tokenMeasures,
  };
}

function readSessionFile(file, id) {
  const st = lstatOrNull(file);
  if (!st) throw err('SESSION_NOT_FOUND', `session not found: ${id}`);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('SYMLINK_REJECTED', `session may not be a link: ${id}`);
  }
  const limited = readFileLimited(file, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('SESSION_MALFORMED', `session ${id} exceeds document limit`);
  }
  const text = decodeUtf8Strict(
    limited.content, 'SESSION_MALFORMED', `session ${id}`);
  let s;
  try {
    s = JSON.parse(text);
  } catch {
    throw err('SESSION_MALFORMED', `session ${id} contains malformed JSON`);
  }
  try {
    s = validateSessionShape(s, `session ${id}`);
  } catch (e) {
    if (e && e.code === 'SESSION_MALFORMED') throw e;
    throw err('SESSION_MALFORMED', `session ${id} failed validation: ${e.message}`);
  }
  if (s.id.toLowerCase() !== id.toLowerCase()) {
    throw err('SESSION_MALFORMED', `session id does not match filename`);
  }
  return s;
}

export function getSession(ctx, id) {
  return readSessionFile(sessionFileAbs(ctx, id), id);
}

// Read-only session plan: {session, file} for exclusive apply.
export function prepareSession(ctx, input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw err('INVALID_SESSION', 'session input must be an object');
  }
  for (const k of Object.keys(input)) {
    if (!['taskId', 'limit', 'tokenLimit'].includes(k)) {
      throw err('UNKNOWN_KEY', `session input has unknown key '${k}'`);
    }
  }
  const max = loadLimits().maxSessionEvents;
  if (!Number.isInteger(input.limit) || input.limit <= 0 || input.limit > max) {
    throw err('INVALID_VALUE', `limit must be an integer in 1..${max}`);
  }
  if (input.tokenLimit !== undefined && input.tokenLimit !== null
      && (!Number.isInteger(input.tokenLimit) || input.tokenLimit < 1)) {
    throw err('INVALID_VALUE',
      'tokenLimit must be null or an integer >= 1');
  }
  const task = getTask(ctx, input.taskId); // must exist (throws otherwise)
  const at = new Date().toISOString();
  const session = {
    schemaVersion: SESSION_SCHEMA_VERSION,
    id: crypto.randomUUID(),
    taskId: task.id,
    limit: input.limit,
    used: 0,
    revision: 0,
    events: [],
    createdAt: at,
    updatedAt: at,
    tokenLimit: input.tokenLimit ?? null,
  };
  const rel = `${ctx.config.paths.state}/sessions/${session.id}.json`;
  return {
    session,
    file: {
      rel,
      abs: resolveInside(resolveOperationalForContext(ctx).rootAbs, rel,
        'session file'),
      content: JSON.stringify(session, null, 2) + '\n',
    },
  };
}

function validateRecordInput(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw err('INVALID_SESSION', 'record input must be an object');
  }
  for (const k of Object.keys(input)) {
    if (!['id', 'expectedRevision', 'action', 'evidence', 'context',
      'tokens', 'tokenPosture'].includes(k)) {
      throw err('UNKNOWN_KEY', `record input has unknown key '${k}'`);
    }
  }
  if (typeof input.action !== 'string' || input.action === ''
      || !knownActions().has(input.action)) {
    throw err('INVALID_ACTION', `unknown action '${input.action}'`);
  }
  if (typeof input.evidence !== 'string' || input.evidence === '') {
    throw err('INVALID_VALUE', 'evidence must be a non-empty string');
  }
  if (input.context !== undefined && typeof input.context !== 'string') {
    throw err('INVALID_VALUE', 'context must be a string');
  }
  if (input.tokens !== undefined && !isTokenReport(input.tokens)) {
    throw err('INVALID_VALUE',
      'tokens must be {prompt, completion, total} integers >= 0 '
      + 'with total === prompt + completion');
  }
  // Posture must cohere with the tokens (or their absence) and can never
  // claim observed metering: with tokens it is 'declared' (the default for
  // caller-reported figures) or 'estimated' (estimator-derived, kept
  // separate forever); without tokens it is 'unavailable' (the default).
  if (input.tokens !== undefined) {
    if (input.tokenPosture !== undefined
        && !TOKEN_POSTURES_WITH_TOKENS.has(input.tokenPosture)) {
      throw err('INVALID_VALUE',
        'tokenPosture with tokens must be declared or estimated');
    }
  } else if (input.tokenPosture !== undefined
      && input.tokenPosture !== 'unavailable') {
    throw err('INVALID_VALUE',
      'tokenPosture without tokens must be unavailable');
  }
  if (!Number.isInteger(input.expectedRevision)
      || input.expectedRevision < 0) {
    throw err('INVALID_VALUE', 'expectedRevision must be a non-negative integer');
  }
}

// Read-only record preparation: exact input validation plus CURRENT state
// checks (id resolution, revision match, policy, budget) without mutation.
// Used by CLI dry-run; apply re-validates everything under the lock.
export function prepareSessionRecord(ctx, input) {
  validateRecordInput(input);
  const file = sessionFileAbs(ctx, input.id);
  const session = readSessionFile(file, input.id);
  if (session.revision !== input.expectedRevision) {
    throw err('REVISION_MISMATCH',
      `expected revision ${input.expectedRevision} but stored ${session.revision}`);
  }
  const check = checkAction(ctx, session.taskId, input.action);
  if (!check.allowed) {
    throw err('SESSION_ACTION_DENIED',
      `action '${input.action}' is not allowed in task state ${check.state}`);
  }
  if (session.used >= session.limit) {
    throw err('SESSION_LIMIT_EXHAUSTED',
      `operation limit ${session.limit} reached`);
  }
  assertTokenBudgetAvailable(session, input);
  // Prospective append is built+serialized exactly as apply would: dry-run
  // sees the same DOCUMENT_TOO_LARGE/clock failures with no writes.
  const prospective = buildNextSession(session, input, new Date().toISOString());
  assertSessionFits(prospective);
  return { session, check, prospective, tokenUsage: tokenUsageSummary(session) };
}

// The prospective is always the writer version: a stored v1/v2 record
// promotes to v3 here, gaining tokenLimit (null when never declared). The
// appended event always states its token posture explicitly: the input's
// posture, or the legacy default (tokens -> declared, none -> unavailable).
// On promotion, prior events gain the posture their legacy shape implied
// (v2 tokens -> declared; tokenless -> unavailable) so the v3 document is
// fully typed; journal snapshots of prior operations keep the original
// bytes, only the new prospective source spells the implication out.
function buildNextSession(session, input, at) {
  const prior = session.schemaVersion === SESSION_SCHEMA_VERSION
    ? session.events
    : session.events.map((ev) => ({
      ...ev, tokenPosture: eventTokenPosture(ev),
    }));
  return {
    ...session,
    schemaVersion: SESSION_SCHEMA_VERSION,
    tokenLimit: session.tokenLimit ?? null,
    used: session.used + 1,
    revision: session.revision + 1,
    updatedAt: at,
    events: [...prior, {
      action: input.action,
      evidence: input.evidence,
      context: input.context || '',
      at,
      ...(input.tokens !== undefined && { tokens: { ...input.tokens } }),
      tokenPosture: inputTokenPosture(input),
    }],
  };
}

function assertSessionFits(next) {
  const serialized = Buffer.from(JSON.stringify(next, null, 2) + '\n');
  if (serialized.length > loadLimits().maxDocumentBytes) {
    throw err('DOCUMENT_TOO_LARGE',
      'appended session would exceed document limit');
  }
  // The prospective record must satisfy EVERY stored invariant — including
  // chronology against the previous last event, not just createdAt.
  validateSessionShape(next, 'prospective session');
  return serialized;
}

// Append one event under lock + CAS after policy check and budget check.
export function recordSession(ctx, input) {
  validateRecordInput(input);
  // Write guard (724): recording rewrites the session file under
  // paths.state, so diverged/malformed arbitration fails closed typed
  // before the lock file is even touched.
  assertOperationalWritable(resolveOperationalForContext(ctx),
    'session record');
  const file = sessionFileAbs(ctx, input.id);
  const lock = acquireVerifiedLock(`${file}.lock`, 'SESSION_LOCKED',
    'session is locked by another operation');
  let tmpPath = null;
  let tmpOwned = false;
  let next;
  let failure;
  try {
    const session = readSessionFile(file, input.id);
    if (session.revision !== input.expectedRevision) {
      throw err('REVISION_MISMATCH',
        `expected revision ${input.expectedRevision} but stored ${session.revision}`);
    }
    // Policy first: the action must be allowed for the CURRENT task state.
    const check = checkAction(ctx, session.taskId, input.action);
    if (!check.allowed) {
      throw err('SESSION_ACTION_DENIED',
        `action '${input.action}' is not allowed in task state ${check.state}`);
    }
    if (session.used >= session.limit) {
      throw err('SESSION_LIMIT_EXHAUSTED',
        `operation limit ${session.limit} reached`);
    }
    assertTokenBudgetAvailable(session, input);
    const at = new Date().toISOString();
    next = buildNextSession(session, input, at);
    const serialized = assertSessionFits(next);
    tmpPath = `${file}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    writeFileExclusive(tmpPath, serialized); // cleans itself on write failure
    tmpOwned = true;
    renameSyncWithRetry(tmpPath, file);
    tmpOwned = false;
  } catch (e) {
    failure = e;
  } finally {
    if (tmpOwned) removeIfExists(tmpPath);
    try {
      releaseVerifiedLock(lock); // unlinks only the lock proven ours
    } catch (e) {
      if (!failure) failure = e; // a domain failure is never masked
    }
  }
  if (failure) throw failure;
  return next;
}

// Resume: actual task state, current evidence, usage and remaining budget.
// Adds a recovery guidance REFERENCE (catalog path), never a prompt.
export function resumeSession(ctx, id) {
  const session = getSession(ctx, id);
  const task = getTask(ctx, session.taskId);
  return {
    session,
    task: {
      id: task.id,
      state: task.state,
      revision: task.revision,
      verification: task.verification,
      review: task.review,
    },
    usage: {
      used: session.used,
      limit: session.limit,
      remaining: session.limit - session.used,
      measures: loadLimits().budgetMeasures,
      tokenUsage: tokenUsageSummary(session),
    },
    resourceRoot: ctx.configDir,
    recovery: { reference: 'references/task-domain.md' },
  };
}

export function ensureSessionsDir(ctx) {
  assertOperationalWritable(resolveOperationalForContext(ctx),
    'sessions directory');
  mkdirpSync(sessionsDirAbs(ctx));
}

// ---------------------------------------------------------------------------
// Owned sessions: opt-in journal-backed mutable ownership (Block A5).
//
// Open is ONE journal operation with TWO create/rev0 events: the session
// source (byte-identical legacy document at <paths.state>/sessions/<id>.json)
// and a session-ownership sidecar at <paths.state>/session-ownership/<id>.json.
// Each recorded operation is ONE two-event CAS update op over both files:
// the sidecar is the mutable chain head carrying previousOperationId links,
// never a fake create. get()/resume() prove the sidecar, the whole
// create/update chain and the current bytes; record()/prepareRecord()
// re-check only the proven tip (O(1) writes, O(used) reads — deliberate).
//
// The sidecar is NOT under record-ownership/: that tree is reserved for
// rev0-immutable companions (capture/spec/design/report). Event kind is
// 'session-ownership' for the companion and 'session' for the source.
// ---------------------------------------------------------------------------

const OWNED_INPUT = 'INVALID_OWNED_SESSION_INPUT';
const OWNED_CODES = {
  missing: 'OWNED_SESSION_NOT_FOUND',
  malformed: 'OWNED_SESSION_MALFORMED',
  notCommitted: 'OWNED_SESSION_NOT_COMMITTED',
  sourceChanged: 'OWNED_SESSION_SOURCE_CHANGED',
};
const OWNERSHIP_DOC_KEYS = [
  'schemaVersion', 'sourceKind', 'recordId', 'sourceRevision', 'sourceRel',
  'sourceHash', 'operationId', 'previousOperationId', 'createOperationId',
  'scope', 'createdAt', 'updatedAt',
];
const HASH_RE = /^[0-9a-f]{64}$/;
const ZERO_UUID = '00000000-0000-0000-0000-000000000000';

function ownedMalformed(message) {
  throw err(OWNED_CODES.malformed, message);
}

// Closed 12-key mutable chain-head sidecar. rev0 coherence is enforced at
// shape level: a revision-0 sidecar must be the create op itself.
function validateSessionOwnership(value,
    code = OWNED_CODES.malformed, label = 'session ownership') {
  assertRecordObject(value, OWNERSHIP_DOC_KEYS, OWNERSHIP_DOC_KEYS, code, label);
  if (value.schemaVersion !== 1 || value.sourceKind !== 'session'
      || !isRecordUUID(value.recordId)
      || !Number.isSafeInteger(value.sourceRevision) || value.sourceRevision < 0
      || typeof value.sourceHash !== 'string' || !HASH_RE.test(value.sourceHash)
      || !isRecordUUID(value.operationId)
      || (value.previousOperationId !== null
        && !isRecordUUID(value.previousOperationId))
      || !isRecordUUID(value.createOperationId)
      || !isRecordTime(value.createdAt) || !isRecordTime(value.updatedAt)) {
    throw err(code, `${label} has invalid fields`);
  }
  let rel;
  try {
    if (typeof value.sourceRel !== 'string' || value.sourceRel.includes('\\')) {
      throw err(code, `${label} sourceRel must be canonical POSIX`);
    }
    rel = toCanonicalRelative(value.sourceRel, `${label} sourceRel`);
  } catch (e) {
    if (e && e.code === code) throw e;
    throw err(code, `${label} sourceRel is not a canonical relative path`);
  }
  if (rel !== value.sourceRel) {
    throw err(code, `${label} sourceRel is not canonical`);
  }
  validateRecordScope(value.scope, code, `${label} scope`);
  if (value.sourceRevision === 0) {
    if (value.previousOperationId !== null
        || value.operationId !== value.createOperationId
        || value.createdAt !== value.updatedAt) {
      throw err(code, `${label} revision-0 fields are incoherent`);
    }
  } else if (value.previousOperationId === null) {
    throw err(code, `${label} lacks a previous operation`);
  }
  return cloneRecordJSON(value);
}

function parseSidecar(bytes) {
  return validateSessionOwnership(
    parseOwnedJson(bytes, OWNED_CODES.malformed,
      'stored session ownership'));
}

export function createOwnedSessionStore(ctx, options) {
  // Options and config are validated/cloned once; the store never consults
  // mutable caller state again.
  const { privateCtx, bound } = bindOwnedStore(ctx, options, OWNED_INPUT,
    'owned session store');
  const resourceRoot = typeof ctx.configDir === 'string' ? ctx.configDir : null;
  const stateRel = assertDestination(privateCtx.config.paths.state,
    'paths.state');
  const sourceRelFor = (recordId) => `${stateRel}/sessions/${recordId}.json`;
  const ownershipRelFor = (recordId) =>
    `${stateRel}/session-ownership/${recordId}.json`;

  function scopeOf(areaIds) {
    return ownedScope(bound, areaIds);
  }

  function sidecarDocument(fields) {
    return validateSessionOwnership({
      schemaVersion: 1, sourceKind: 'session',
      recordId: fields.recordId, sourceRevision: fields.sourceRevision,
      sourceRel: fields.sourceRel, sourceHash: fields.sourceHash,
      operationId: fields.operationId,
      previousOperationId: fields.previousOperationId,
      createOperationId: fields.createOperationId,
      scope: fields.scope,
      createdAt: fields.createdAt, updatedAt: fields.updatedAt,
    });
  }

  function requireId(id) {
    if (!isRecordUUID(id)) {
      throw err(OWNED_INPUT, 'owned session id must be a canonical UUID');
    }
    return id;
  }

  function normalizeOpen(input) {
    return normalizeOwnedInput(input, 'session', OWNED_INPUT,
      'owned session input');
  }

  function normalizeRecord(input) {
    const normalized = normalizeOwnedInput(input, 'record', OWNED_INPUT,
      'owned session record input');
    const inputRecord = normalized.record;
    if (!isRecordUUID(inputRecord.id)) {
      throw err(OWNED_INPUT,
        'owned session record id must be a canonical UUID');
    }
    validateRecordInput(inputRecord); // legacy domain codes preserved
    return normalized;
  }

  // The recorded scope must equal the enrolled scope: chain scope is
  // constant by construction and get() re-verifies canonical equality.
  function expectRecordScope(areaIds, sidecar) {
    if (canonicalJSON(areaIds)
        !== canonicalJSON([...sidecar.scope.areaIds].sort())) {
      throw err(OWNED_INPUT,
        'record areas must equal the enrolled session scope');
    }
  }

  // Bounded TIP proof for the write path and dry-runs: canonical sidecar,
  // authorized stored scope, named tip op committed, the tip sidecar
  // snapshot equal to the current sidecar bytes, and hash/revision
  // coherence with the CURRENT source bytes. The full create/update chain
  // proof is get()'s job, not repeated per write.
  function loadProvenTip(recordId) {
    const sourceRel = sourceRelFor(recordId);
    const ownershipRel = ownershipRelFor(recordId);
    const sidecarBytes = readOwnedCurrent(bound, ownershipRel, {
      missingCode: OWNED_CODES.missing,
      nonRegularCode: OWNED_CODES.malformed, label: 'session ownership' });
    const sidecar = parseSidecar(sidecarBytes);
    if (sidecar.recordId !== recordId || sidecar.sourceRel !== sourceRel) {
      ownedMalformed('session ownership does not name this record');
    }
    authorizeScope(bound, sidecar.scope);
    const loaded = getJournalOperation(bound, sidecar.operationId);
    if (loaded.state !== 'committed') {
      throw err(OWNED_CODES.notCommitted,
        'session tip operation is not committed');
    }
    const sideEvent = loaded.intent.events.find((e) =>
      e.sourceKind === 'session-ownership' && e.recordId === recordId);
    if (!sideEvent) {
      ownedMalformed('session tip operation does not own this record');
    }
    const tipSnapshot = readJournalSnapshot(bound, sidecar.operationId,
      sideEvent.eventId);
    if (!tipSnapshot.equals(sidecarBytes)) {
      ownedMalformed('current session ownership differs from its snapshot');
    }
    const sourceBytes = readOwnedCurrent(bound, sourceRel, {
      missingCode: OWNED_CODES.missing,
      nonRegularCode: OWNED_CODES.sourceChanged, label: 'session source' });
    if (sha256Hex(sourceBytes) !== sidecar.sourceHash) {
      throw err(OWNED_CODES.sourceChanged,
        'current session source differs from its proven tip');
    }
    let session;
    try {
      session = JSON.parse(sourceBytes.toString('utf8'));
      session = validateSessionShape(session, `session ${recordId}`);
    } catch (e) {
      ownedMalformed(`proven session ${recordId} failed validation: ${e.message}`);
    }
    if (session.id.toLowerCase() !== recordId
        || session.revision !== sidecar.sourceRevision) {
      ownedMalformed('proven session does not match its ownership');
    }
    return { sidecar, sidecarBytes, sourceBytes, session,
      sourceRel, ownershipRel };
  }

  // Build the two update changes inside the kernel callback: every domain
  // gate (revision CAS, policy, budget, full prospective shape) throws
  // BEFORE any journal state is reserved. Byte-CAS is re-verified by the
  // kernel under the lock.
  function buildRecordUpdate(proven, recordInput, identity) {
    const { session, sidecar, sourceBytes, sidecarBytes,
      sourceRel, ownershipRel } = proven;
    if (session.revision !== recordInput.expectedRevision) {
      throw err('REVISION_MISMATCH',
        `expected revision ${recordInput.expectedRevision} but stored ${session.revision}`);
    }
    const check = checkAction(privateCtx, session.taskId, recordInput.action);
    if (!check.allowed) {
      throw err('SESSION_ACTION_DENIED',
        `action '${recordInput.action}' is not allowed in task state ${check.state}`);
    }
    if (session.used >= session.limit) {
      throw err('SESSION_LIMIT_EXHAUSTED',
        `operation limit ${session.limit} reached`);
    }
    assertTokenBudgetAvailable(session, recordInput);
    const next = buildNextSession(session, recordInput, identity.createdAt);
    const nextBytes = assertSessionFits(next);
    const nextSidecar = sidecarDocument({
      recordId: recordInput.id, sourceRel,
      sourceHash: sha256Hex(nextBytes), sourceRevision: next.revision,
      operationId: identity.operationId,
      previousOperationId: sidecar.operationId,
      createOperationId: sidecar.createOperationId,
      scope: sidecar.scope,
      createdAt: sidecar.createdAt, updatedAt: identity.createdAt,
    });
    const nextSidecarBytes = ownedDocumentBytes(nextSidecar, 'session ownership');
    const areas = [...sidecar.scope.areaIds];
    return {
      next, check, sourceRel, ownershipRel,
      changes: [
        { sourceKind: 'session', recordId: recordInput.id,
          sourceRevision: session.revision,
          previousHash: sha256Hex(sourceBytes), areaIds: areas,
          file: { rel: sourceRel, content: nextBytes } },
        { sourceKind: 'session-ownership', recordId: recordInput.id,
          sourceRevision: sidecar.sourceRevision,
          previousHash: sha256Hex(sidecarBytes), areaIds: areas,
          file: { rel: ownershipRel, content: nextSidecarBytes } },
      ],
    };
  }

  function prepare(input) {
    const normalized = normalizeOpen(input);
    authorizeScope(bound, scopeOf(normalized.areaIds));
    const prepared = prepareSession(privateCtx, normalized.session);
    const sessionRecord = prepared.session;
    const sourceRel = `${stateRel}/sessions/${sessionRecord.id}.json`;
    const ownershipRel = ownershipRelFor(sessionRecord.id);
    // Split containment (724, journal rootFor rule): BOTH the session
    // source and its sidecar live under paths.state, so both resolve
    // under the operational root the journal writes them to.
    const { operationalRootAbs } = resolveWorkspaceState(bound);
    resolveInside(operationalRootAbs, sourceRel, 'session source');
    resolveInside(operationalRootAbs, ownershipRel, 'session ownership');
    const sourceBytes = boundedOwnedBytes(
      Buffer.from(prepared.file.content, 'utf8'), 'session source');
    ownedDocumentBytes(sidecarDocument({
      recordId: sessionRecord.id, sourceRel,
      sourceHash: sha256Hex(sourceBytes), sourceRevision: 0,
      operationId: ZERO_UUID, previousOperationId: null,
      createOperationId: ZERO_UUID, scope: scopeOf(normalized.areaIds),
      createdAt: sessionRecord.createdAt, updatedAt: sessionRecord.createdAt,
    }), 'session ownership');
    return { mode: 'dry-run', record: sessionRecord, sourceRel, ownershipRel,
      reservesIds: false };
  }

  function create(input) {
    const normalized = normalizeOpen(input);
    authorizeScope(bound, scopeOf(normalized.areaIds));
    let built = null;
    const journal = applyJournaledRecordCreation(bound, (identity) => {
      // prepareSession generates the session ID once inside the strict
      // callback; only createdAt/updatedAt align to the kernel identity.
      const prepared = prepareSession(privateCtx, normalized.session);
      const sessionRecord = validateSessionShape({
        ...prepared.session,
        createdAt: identity.createdAt, updatedAt: identity.createdAt,
      }, 'owned session');
      const recordId = sessionRecord.id;
      const sourceRel = `${stateRel}/sessions/${recordId}.json`;
      const ownershipRel = ownershipRelFor(recordId);
      const sourceBytes = ownedDocumentBytes(sessionRecord, 'session source');
      const owned = sidecarDocument({
        recordId, sourceRel, sourceHash: sha256Hex(sourceBytes),
        sourceRevision: 0, operationId: identity.operationId,
        previousOperationId: null, createOperationId: identity.operationId,
        scope: scopeOf(normalized.areaIds),
        createdAt: identity.createdAt, updatedAt: identity.createdAt,
      });
      const sidecarBytes = ownedDocumentBytes(owned, 'session ownership');
      built = { record: sessionRecord, sourceRel, ownershipRel };
      return [
        { sourceKind: 'session', recordId, sourceRevision: 0,
          areaIds: [...normalized.areaIds],
          file: { rel: sourceRel, content: sourceBytes } },
        { sourceKind: 'session-ownership', recordId, sourceRevision: 0,
          areaIds: [...normalized.areaIds],
          file: { rel: ownershipRel, content: sidecarBytes } },
      ];
    });
    return {
      mode: 'applied', record: built.record, sourceRel: built.sourceRel,
      ownershipRel: built.ownershipRel,
      ownershipConfirmed: journal.status === 'committed'
        && journal.journalState === 'confirmed',
      journal,
    };
  }

  function prepareRecord(input) {
    const normalized = normalizeRecord(input);
    const proven = loadProvenTip(normalized.record.id);
    expectRecordScope(normalized.areaIds, proven.sidecar);
    const { operationalRootAbs } = resolveWorkspaceState(bound);
    resolveInside(operationalRootAbs, proven.sourceRel, 'session source');
    resolveInside(operationalRootAbs, proven.ownershipRel,
      'session ownership');
    const built = buildRecordUpdate(proven, normalized.record, {
      operationId: ZERO_UUID, createdAt: new Date().toISOString(),
    });
    return { mode: 'dry-run', record: built.next, check: built.check,
      sourceRel: proven.sourceRel, ownershipRel: proven.ownershipRel,
      reservesIds: false };
  }

  function record(input) {
    const normalized = normalizeRecord(input);
    let built = null;
    const journal = applyJournaledRecordUpdate(bound, (identity) => {
      const proven = loadProvenTip(normalized.record.id);
      expectRecordScope(normalized.areaIds, proven.sidecar);
      built = buildRecordUpdate(proven, normalized.record, identity);
      return built.changes;
    });
    return {
      mode: 'applied', record: built.next,
      sourceRel: built.sourceRel, ownershipRel: built.ownershipRel,
      journal,
    };
  }

  // Full read-side proof: canonical tip sidecar -> authorized scope ->
  // backward walk of previousOperationId links where EVERY op is committed
  // with exactly the two events for this record, its sidecar snapshot
  // reproduces the linked document, and both event streams satisfy
  // validateRecordTransition down to the rev0 create op. Then the tip
  // source snapshot yields the record and current bytes must equal it.
  function get(recordId) {
    requireId(recordId);
    const sourceRel = sourceRelFor(recordId);
    const ownershipRel = ownershipRelFor(recordId);
    const tipBytes = readOwnedCurrent(bound, ownershipRel, {
      missingCode: OWNED_CODES.missing,
      nonRegularCode: OWNED_CODES.malformed, label: 'session ownership' });
    const tip = parseSidecar(tipBytes);
    if (tip.recordId !== recordId || tip.sourceRel !== sourceRel) {
      ownedMalformed('session ownership does not name this record');
    }
    authorizeScope(bound, tip.scope);
    const scopeJson = canonicalJSON(tip.scope);
    let tipSourceEvent = null;
    let tipOperationId = null;
    for (const hop of walkOwnedLinked(bound, tip, tipBytes, {
      sourceKind: 'session', sidecarKind: 'session-ownership',
      recordId, sourceRel, sidecarRel: ownershipRel, scopeJson,
      checkTimes: false,
      code: OWNED_CODES.malformed,
      notCommittedCode: OWNED_CODES.notCommitted,
      label: 'session',
      maxOps: loadLimits().maxSessionEvents + 1,
      parseLink: parseSidecar,
      previousIdOf: (doc) => doc.previousOperationId,
      checkLink: (next) => {
        if (next.recordId !== recordId || next.sourceRel !== sourceRel
            || next.createOperationId !== tip.createOperationId
            || next.createdAt !== tip.createdAt
            || canonicalJSON(next.scope) !== scopeJson) {
          ownedMalformed('session ownership link does not match this record');
        }
      },
    })) {
      const { cursor, loaded, source, sidecar, isGenesis } = hop;
      if (cursor.sourceHash !== source.sourceHash
          || cursor.sourceRevision
            !== resultingSourceRevision(source, OWNED_CODES.malformed)
          || cursor.sourceRevision
            !== resultingSourceRevision(sidecar, OWNED_CODES.malformed)
          || cursor.updatedAt !== loaded.intent.createdAt) {
        ownedMalformed('session ownership does not match its operation');
      }
      if (hop.depth === 0) {
        tipSourceEvent = source;
        tipOperationId = cursor.operationId;
      }
      if (isGenesis) {
        // Must be the rev0 create op: two create events, coherent anchors.
        assertGenesisPair(source, sidecar, OWNED_CODES.malformed,
          'session');
        if (cursor.sourceRevision !== 0
            || cursor.operationId !== cursor.createOperationId
            || tip.createOperationId !== cursor.createOperationId
            || cursor.createdAt !== loaded.intent.createdAt) {
          ownedMalformed('session chain does not end at its create op');
        }
      }
    }
    const sourceSnapshot = readJournalSnapshot(bound, tipOperationId,
      tipSourceEvent.eventId);
    let sessionRecord;
    try {
      const text = sourceSnapshot.toString('utf8');
      if (!Buffer.from(text, 'utf8').equals(sourceSnapshot)) {
        ownedMalformed('session snapshot is not roundtrippable UTF-8');
      }
      sessionRecord = validateSessionShape(
        JSON.parse(text), `session ${recordId}`);
    } catch (e) {
      if (e && e.code === OWNED_CODES.malformed) throw e;
      ownedMalformed(`proven session ${recordId} failed validation: ${e.message}`);
    }
    if (sessionRecord.id.toLowerCase() !== recordId
        || sessionRecord.revision !== tip.sourceRevision
        || sessionRecord.createdAt !== tip.createdAt) {
      ownedMalformed('proven session does not match its ownership');
    }
    const current = readOwnedCurrent(bound, sourceRel, {
      missingCode: OWNED_CODES.missing,
      nonRegularCode: OWNED_CODES.sourceChanged,
      label: 'session source',
    });
    if (!current.equals(sourceSnapshot)) {
      throw err(OWNED_CODES.sourceChanged,
        'current session source differs from its snapshot');
    }
    return {
      record: sessionRecord, ownership: tip,
      locator: { operationId: tipOperationId,
        eventId: tipSourceEvent.eventId },
      isCurrentSource: true, memoryConsulted: false,
    };
  }

  // Resume over the PROVEN record plus live task state: same fields as the
  // legacy resume plus the ownership proof locator.
  function resume(id) {
    const proven = get(requireId(id));
    const session = proven.record;
    const task = getTask(privateCtx, session.taskId);
    return {
      session,
      task: {
        id: task.id, state: task.state, revision: task.revision,
        verification: task.verification, review: task.review,
      },
      usage: {
        used: session.used, limit: session.limit,
        remaining: session.limit - session.used,
        measures: loadLimits().budgetMeasures,
        tokenUsage: tokenUsageSummary(session),
      },
      resourceRoot,
      recovery: { reference: 'references/task-domain.md' },
      ownership: proven.ownership,
      locator: proven.locator,
    };
  }

  return Object.freeze({ prepare, create, prepareRecord, record, get, resume });
}

// ---------------------------------------------------------------------------
// ECC session bridge (task 608): ECC save-session/resume-session/learn-eval
// and context-budget documents are DECLARED data. This layer validates them
// against a closed declarative subset and maps them onto the Scopegrain
// surfaces that already own the invariants: a savepoint input (hypotheses,
// pending decisions, next step), a resume summary, the session token budget
// and declared ECC memory records for learnings. It never executes ECC,
// never contacts a harness and never promotes anything: writing the savepoint
// stays an explicit saveSavepoint call by the owner, and the token figure is
// mapped as 'estimated' (a session can never register 'real' metering).
// ---------------------------------------------------------------------------

export const ECC_SESSION_SCHEMA = 1;
const ECC_SESSION_KEYS = new Set(['schemaVersion', 'kind', 'id', 'title',
  'summary', 'hypotheses', 'decisions', 'nextStep', 'learnings',
  'contextBudget', 'createdAt', 'harness']);
const ECC_LEARNING_KEYS = new Set(['topic', 'text']);
const ECC_CONTEXT_BUDGET_KEYS = new Set(['tokenLimit', 'used']);
const ECC_SESSION_MAX_LIST = 100;
const ECC_SESSION_TEXT_MAX = 2 * 1024;
const ECC_SESSION_SUMMARY_MAX = 8 * 1024;
const ECC_SESSION_LIST_BYTES_MAX = 8 * 1024;
const ECC_HARNESS_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

function assertNoEccSecret(value, label) {
  const tag = secretPatternTag(String(value ?? ''), 'ecc-session');
  if (tag !== null) rejectSecretMaterial(tag, label);
}

function eccSessionText(value, label, max = ECC_SESSION_TEXT_MAX) {
  if (typeof value !== 'string' || value.trim() === ''
      || value.length > max) {
    throw err('INVALID_VALUE',
      `${label} must be a non-empty string of at most ${max} chars`);
  }
  assertNoEccSecret(value, label);
  return value;
}

function eccSessionList(value, label) {
  const items = eccDeclarativeValues(value, label);
  if (items.length > ECC_SESSION_MAX_LIST) {
    throw err('INVALID_VALUE',
      `${label} must hold at most ${ECC_SESSION_MAX_LIST} entries`);
  }
  const out = items.map((item, i) =>
    eccSessionText(item, `${label}[${i}]`));
  if (Buffer.byteLength(out.join('\n'), 'utf8') > ECC_SESSION_LIST_BYTES_MAX) {
    throw err('INVALID_VALUE',
      `${label} exceeds ${ECC_SESSION_LIST_BYTES_MAX} bytes`);
  }
  return out;
}

// Closed declarative subset of an ECC session document. Executable surfaces
// (hooks, commands, tool calls, env, urls, ...) are rejected by the shared key
// classifier; unknown keys fail closed; every retained string is secret-
// screened and bounded.
export function validateEccSessionDocument(value,
    { label = 'ECC session document' } = {}) {
  assertEccDeclarativeKeys(value, ECC_SESSION_KEYS, label);
  for (const key of ECC_SESSION_KEYS) {
    if (!['hypotheses', 'decisions', 'learnings', 'contextBudget', 'harness']
      .includes(key) && !Object.hasOwn(value, key)) {
      throw err('INVALID_VALUE', `${label} is missing '${key}'`);
    }
  }
  if (value.schemaVersion !== ECC_SESSION_SCHEMA) {
    throw err('INVALID_VALUE',
      `${label} schemaVersion must be ${ECC_SESSION_SCHEMA}`);
  }
  if (value.kind !== 'session') {
    throw err('INVALID_VALUE', `${label} kind must be 'session'`);
  }
  if (!isRecordUUID(value.id)) {
    throw err('INVALID_ID', `${label} id must be a canonical UUID`);
  }
  if (!isCanon(value.createdAt)) {
    throw err('INVALID_VALUE', `${label} createdAt must be canonical ISO-8601`);
  }
  let harness = null;
  if (value.harness !== undefined && value.harness !== null) {
    if (typeof value.harness !== 'string'
        || !ECC_HARNESS_RE.test(value.harness)) {
      throw err('INVALID_VALUE',
        `${label} harness must be a lowercase identity slug`);
    }
    harness = value.harness;
  }
  const title = eccSessionText(value.title, `${label} title`, 200);
  const summary = eccSessionText(value.summary, `${label} summary`,
    ECC_SESSION_SUMMARY_MAX);
  const nextStep = eccSessionText(value.nextStep, `${label} nextStep`);
  const hypotheses = value.hypotheses === undefined ? []
    : eccSessionList(value.hypotheses, `${label} hypotheses`);
  const decisions = value.decisions === undefined ? []
    : eccSessionList(value.decisions, `${label} decisions`);
  const rawLearnings = value.learnings === undefined ? []
    : eccDeclarativeValues(value.learnings, `${label} learnings`);
  if (rawLearnings.length > ECC_SESSION_MAX_LIST) {
    throw err('INVALID_VALUE',
      `${label} learnings must hold at most ${ECC_SESSION_MAX_LIST} entries`);
  }
  const learnings = rawLearnings.map((entry, i) => {
    const entryLabel = `${label} learnings[${i}]`;
    assertEccDeclarativeKeys(entry, ECC_LEARNING_KEYS, entryLabel);
    if (!Object.hasOwn(entry, 'text')) {
      throw err('INVALID_VALUE', `${entryLabel} is missing 'text'`);
    }
    const topic = entry.topic === undefined ? null
      : eccSessionText(entry.topic, `${entryLabel}.topic`, 200);
    return { topic, text: eccSessionText(entry.text, `${entryLabel}.text`) };
  });
  const contextBudget = value.contextBudget === undefined
    || value.contextBudget === null
    ? null
    : validateEccContextBudget(value.contextBudget, `${label} contextBudget`);
  return {
    schemaVersion: ECC_SESSION_SCHEMA, kind: 'session', id: value.id,
    title, summary, hypotheses, decisions, nextStep, learnings,
    contextBudget, createdAt: value.createdAt, harness,
  };
}

function validateEccContextBudget(value, label) {
  assertEccDeclarativeKeys(value, ECC_CONTEXT_BUDGET_KEYS, label);
  for (const key of ECC_CONTEXT_BUDGET_KEYS) {
    if (!Object.hasOwn(value, key)) {
      throw err('INVALID_VALUE', `${label} is missing '${key}'`);
    }
  }
  const tokenLimit = value.tokenLimit;
  if (tokenLimit !== null
      && (!Number.isSafeInteger(tokenLimit) || tokenLimit < 1)) {
    throw err('INVALID_VALUE', `${label} tokenLimit must be null or >= 1`);
  }
  if (!Number.isSafeInteger(value.used) || value.used < 0) {
    throw err('INVALID_VALUE', `${label} used must be a non-negative integer`);
  }
  if (tokenLimit !== null && value.used > tokenLimit) {
    throw err('INVALID_VALUE', `${label} used exceeds tokenLimit`);
  }
  return { tokenLimit, used: value.used };
}

// ECC context-budget -> Scopegrain budget reading. Always 'estimated': ECC's
// figure is another harness's self-report, never observed metering, and
// estimated tokens are never charged to a declared session budget.
export function eccContextBudget(value = null) {
  const budget = value === null
    ? null : validateEccContextBudget(value, 'ECC context budget');
  const measures = loadLimits().tokenMeasures;
  if (budget === null) {
    return { tokenLimit: null, reported: null, posture: 'estimated',
      remaining: null, percent: null, measures };
  }
  const { tokenLimit, used } = budget;
  return {
    tokenLimit, reported: used, posture: 'estimated',
    remaining: tokenLimit === null ? null
      : Math.max(0, tokenLimit - used),
    percent: tokenLimit === null ? null
      : Math.min(100, Math.round((used / tokenLimit) * 100)),
    measures,
  };
}

// Map one ECC session document onto the SG surfaces it belongs to. Pure and
// deterministic: no writes, no clock, no randomness. `savepoint` is exactly a
// saveSavepoint input; `memory` are declared ECC memory records (validated by
// worklog's closed contract) for the session's learnings; `promotion` states
// that nothing here becomes a rule, goal, capture or session event by itself.
export function mapEccSession(value, { sessionId = null } = {}) {
  const doc = validateEccSessionDocument(value);
  if (sessionId !== null && !isRecordUUID(sessionId)) {
    throw err('INVALID_ID', 'sessionId must be null or a canonical UUID');
  }
  const memory = doc.learnings.map((learning, index) => {
    const seed = `${doc.id}:${index}:${learning.topic ?? ''}:${learning.text}`;
    const eccId = `ecc-learn-${
      crypto.createHash('sha256').update(seed, 'utf8').digest('hex').slice(0, 24)}`;
    return validateEccMemoryRecord({
      schemaVersion: 1, kind: 'learning', id: eccId, scope: 'project',
      title: learning.topic ?? 'session learning', text: learning.text,
      tags: [], createdAt: doc.createdAt, harness: doc.harness,
    });
  });
  return {
    schemaVersion: 1,
    kind: 'scopegrain.ecc-session-map',
    mode: 'declared',
    promotion: 'none',
    ecc: { id: doc.id, createdAt: doc.createdAt, harness: doc.harness },
    savepoint: {
      sessionId,
      activeTask: null,
      hypotheses: [...doc.hypotheses],
      pendingDecisions: [...doc.decisions],
      nextStep: doc.nextStep,
    },
    summary: {
      title: doc.title,
      summary: doc.summary,
      learnings: doc.learnings.map((l) => ({ topic: l.topic, text: l.text })),
      budget: eccContextBudget(doc.contextBudget),
    },
    memory,
  };
}

// Render the resumable session summary from a mapped document plus, when
// available, the SAVEPOINT read back from disk and the live resumeSession
// output. With a savepoint the summary is built from the persisted record
// (proving the round-trip), never from the import DTO alone.
export function renderEccResumeSummary(mapped, { savepoint = null,
  resume = null } = {}) {
  if (mapped === null || typeof mapped !== 'object'
      || mapped.kind !== 'scopegrain.ecc-session-map') {
    throw err('INVALID_VALUE',
      'mapped session must come from mapEccSession');
  }
  let hypotheses = mapped.savepoint.hypotheses;
  let pendingDecisions = mapped.savepoint.pendingDecisions;
  let nextStep = mapped.savepoint.nextStep;
  let source = 'import';
  if (savepoint !== null) {
    const valid = typeof savepoint === 'object' && !Array.isArray(savepoint)
      && Array.isArray(savepoint.hypotheses)
      && savepoint.hypotheses.every((s) => typeof s === 'string')
      && Array.isArray(savepoint.pendingDecisions)
      && savepoint.pendingDecisions.every((s) => typeof s === 'string')
      && typeof savepoint.nextStep === 'string'
      && savepoint.nextStep.trim() !== '';
    if (!valid) {
      throw err('INVALID_VALUE',
        'savepoint does not carry a resumable summary');
    }
    hypotheses = savepoint.hypotheses;
    pendingDecisions = savepoint.pendingDecisions;
    nextStep = savepoint.nextStep;
    source = 'savepoint';
  }
  let usage = null;
  if (resume !== null) {
    const ok = resume !== null && typeof resume === 'object'
      && resume.session !== null && typeof resume.session === 'object'
      && isRecordUUID(resume.session.id)
      && resume.usage !== null && typeof resume.usage === 'object'
      && Number.isInteger(resume.usage.used)
      && Number.isInteger(resume.usage.limit);
    if (!ok) {
      throw err('INVALID_VALUE',
        'resume must be the output of resumeSession');
    }
    usage = {
      sessionId: resume.session.id,
      used: resume.usage.used,
      limit: resume.usage.limit,
      remaining: resume.usage.remaining,
      tokenUsage: resume.usage.tokenUsage ?? null,
    };
    source = source === 'savepoint' ? 'savepoint+session' : 'session';
  }
  return {
    schemaVersion: 1,
    source,
    title: mapped.summary.title,
    summary: mapped.summary.summary,
    hypotheses: [...hypotheses],
    pendingDecisions: [...pendingDecisions],
    nextStep,
    learnings: mapped.summary.learnings.map((l) => ({ ...l })),
    budget: { ...mapped.summary.budget },
    usage,
    ecc: { ...mapped.ecc },
  };
}
