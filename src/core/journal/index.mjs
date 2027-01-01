// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { preflightPlan, applyPlan } from '../bootstrap.mjs';
import { canonicalDigest } from '../digests.mjs';
import { err, toErrorPayload } from '../errors.mjs';
import { decodeUtf8Strict, lstatOrNull, readDirBounded, readFileLimited,
  removeIfExists } from '../fsx.mjs';
import { journalChainFold, maybeEmitCheckpoint, recomputeChainHead }
  from '../integrity/checkpoints.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from '../locks.mjs';
import { assertDestination, isSameOrAncestor, mkdirpVerified,
  renameInsideVerified, resolveInside } from '../paths.mjs';
import { loadJournalPolicy, loadLimits } from '../policy.mjs';
import {
  journalOperationRetentionEligible, validateDerivedGcPolicy,
  validateJournalRetentionPolicy,
} from './retention.mjs';
import { isJournalOperation, validateUpdateChange } from '../record-history.mjs';
import { SECRET_INGEST_CODE, secretPatternTag } from '../secret-patterns.mjs';
import {
  authorizeScope, createScopeAuthorizer, resolveWorkspaceState,
  workspaceProjectionEnrolled,
} from '../workspaces.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;
const KIND = /^[a-z][a-z0-9-]{0,63}$/;
const RECORD = /^[a-z0-9][a-z0-9-]{0,127}$/;
const CHANGE_KEYS = ['sourceKind', 'recordId', 'sourceRevision', 'areaIds', 'file'];
const EVENT_KEYS = [
  'schemaVersion', 'eventId', 'operationId', 'journalSequence', 'workspaceId',
  'projectId', 'repositoryId', 'areaIds', 'sourceKind', 'recordId',
  'sourceRevision', 'sourceRel', 'previousHash', 'sourceHash', 'snapshotRef',
  'operation', 'createdAt',
];
const INTENT_KEYS = ['schemaVersion', 'operationId', 'state', 'createdAt', 'events'];
const COMMIT_KEYS = ['schemaVersion', 'operationId', 'intentDigest', 'state', 'confirmedAt'];
const RECOVERY_KEYS = ['schemaVersion', 'operationId', 'intentDigest', 'action',
  'sourceOutcome', 'reason', 'decidedAt'];
const EVIDENCE_KEYS = [
  'backendId', 'remoteNamespace', 'remoteKey', 'eventDigest', 'sourceHash', 'confirmedAt',
];
// Registered secret-waiver receipt (task 446): one audited sidecar per
// waived operation under secret-waivers/<operationId>.json — tags and
// digests only, never the waived bytes. Kept OUT of operations/<id>/
// so a crash-orphaned receipt can never wedge missing-intent recovery.
const WAIVER_RECEIPT_KEYS = [
  'schemaVersion', 'operationId', 'waivedAt', 'owner', 'reference',
  'reason', 'events',
];
const WAIVER_EVENT_KEYS = ['eventId', 'sourceRel', 'sourceHash', 'pattern', 'preimage'];

function plain(value, keys, required, code, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
      || Object.getOwnPropertySymbols(value).length) {
    throw err(code, `${label} must be a plain object`);
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  for (const [key, descriptor] of Object.entries(descriptors)) {
    if (!keys.includes(key) || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw err(code, `${label} has invalid property '${key}'`);
    }
  }
  for (const key of required) {
    if (!Object.hasOwn(descriptors, key)) throw err(code, `${label} is missing '${key}'`);
  }
}

function dense(value, code, label, { allowEmpty = false } = {}) {
  if (!Array.isArray(value) || (!allowEmpty && !value.length)
      || Object.getPrototypeOf(value) !== Array.prototype
      || Object.getOwnPropertySymbols(value).length
      || Object.getOwnPropertyNames(value).length !== value.length + 1) {
    throw err(code, `${label} must be a ${allowEmpty ? 'dense' : 'non-empty dense'} array`);
  }
  for (let i = 0; i < value.length; i += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw err(code, `${label} must contain only values`);
    }
  }
}

function uuid(value) {
  return typeof value === 'string' && UUID.test(value);
}

function hash(value) {
  return typeof value === 'string' && HASH.test(value);
}

function time(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(Date.parse(value)).toISOString() === value;
}

function digestBytes(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function location(bound) {
  const ws = resolveWorkspaceState(bound);
  // Task 716 split roots: `root` stays the project root (record files
  // outside paths.state live in the project tree); `stateRoot` is the
  // operational state containment root (global subtree or local root)
  // for every path under paths.state — journal internals and state-tree
  // record files alike. rootFor() is the single rule deciding which.
  return {
    root: ws.projectRoot,
    stateRoot: typeof ws.operationalRootAbs === 'string'
      ? ws.operationalRootAbs : ws.projectRoot,
    stateRel: ws.stateRel,
    base: `${ws.stateRel}/journal`,
    operational: {
      source: ws.operationalSource, reason: ws.operationalReason,
      divergence: ws.divergence,
    },
    // Per-call directory-prefix validation cache (P-02b): each public
    // journal call creates its own loc, so verified prefixes never leak
    // across calls (a junction planted between calls is still rejected).
    verifiedDirs: new Set(),
  };
}

function rootFor(loc, rel) {
  return rel === loc.stateRel || rel.startsWith(`${loc.stateRel}/`)
    ? loc.stateRoot : loc.root;
}

function absolute(loc, rel) {
  return resolveInside(rootFor(loc, rel), rel, 'journal path',
    loc.verifiedDirs ? { verifiedDirs: loc.verifiedDirs } : null);
}

// Preflight/apply record files grouped by their containment root (716):
// a mixed operation (state-tree file + project file) must preflight and
// write each file under ITS root. Both groups preflight before any
// write in the locked path (persistIntent happens only after the locked
// preflight), so a foreign/conflicting file in either root aborts
// before intent persistence; apply groups then run sequentially under
// the already-persisted intent, exactly like a crash mid-applyPlan —
// recovery, not a silent partial success.
function planGroups(loc, files) {
  const groups = new Map();
  files.forEach((file, index) => {
    const root = rootFor(loc, file.rel);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push({ file, index });
  });
  return groups;
}

function preflightRecords(loc, files) {
  if (files.length === 0) return [];
  const planned = new Array(files.length);
  for (const [root, items] of planGroups(loc, files)) {
    const group = preflightPlan(root, items.map((item) => item.file));
    items.forEach((item, k) => { planned[item.index] = group[k]; });
  }
  return planned;
}

function applyRecords(loc, files) {
  if (files.length === 0) return { created: 0, files: [], noop: [] };
  let created = 0;
  const done = [];
  const noop = [];
  for (const [root, items] of planGroups(loc, files)) {
    const result = applyPlan(root, items.map((item) => item.file));
    created += result.created;
    done.push(...result.files);
    noop.push(...result.noop);
  }
  return { created, files: done, noop };
}

// Write guard for both-sides divergence (716): reads keep the declared
// local fallback, but a journal WRITE must never silently pick a side.
// Recomputed fresh via resolveWorkspaceState so divergence appearing
// after binding is caught under the lock, before any intent persists.
// Every journal write entry passes through here: lockedCreation /
// lockedUpdate (intents, snapshots, outbox, head, checkpoint seal via
// finalizeOperation), compactJournal, gcDerivedArtifacts apply,
// legal-hold place/release, ack and recovery. Dry-run/preview entries
// persist nothing and deliberately do not call it.
function assertOperationalWritable(bound) {
  const ws = resolveWorkspaceState(bound);
  if (ws.operationalReason === 'diverged-fallback-local') {
    const conflicts = ws.divergence?.conflicts ?? [];
    // A mixed disjoint divergence has no per-file conflicts; name the
    // diverged files on both sides instead of the bare stateRel.
    const named = conflicts.length > 0 ? conflicts
      : [...(ws.divergence?.localDiverged ?? []),
        ...(ws.divergence?.globalDiverged ?? [])];
    throw err('GLOBAL_STATE_DIVERGED',
      'local and global operational state have diverged from the mirror '
      + `baseline (${named.join(', ') || 'stateRel'}); journal writes `
      + 'are suspended until the divergence is reconciled (reads still '
      + 'resolve locally, declared in the context operationalState)');
  }
  if (ws.operationalReason === 'global-state-malformed') {
    throw err('GLOBAL_STATE_MALFORMED',
      'global operational state is malformed '
      + `(${ws.operationalSource ?? 'unknown'}); journal writes are `
      + 'suspended until the global home registry/baseline is repaired');
  }
  return ws;
}

function sub(loc, rel) {
  return `${loc.base}/${rel}`;
}

function ensureDir(loc, rel) {
  const abs = absolute(loc, rel);
  // Segment-wise verified creation (SEC-03 TOCTOU): a junction planted
  // after the resolveInside check above is rejected by lstat before each
  // mkdir instead of being followed outside the root. The containment
  // root is the one absolute() resolved under (716 state split).
  mkdirpVerified(rootFor(loc, rel), abs);
  return absolute(loc, rel);
}

function readBytes(loc, rel, missingCode = 'JOURNAL_NOT_FOUND') {
  const abs = absolute(loc, rel);
  const stat = lstatOrNull(abs);
  if (!stat) throw err(missingCode, `journal file not found: ${rel}`);
  if (!stat.isFile()) throw err('JOURNAL_MALFORMED', `journal file is not regular: ${rel}`);
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) throw err('DOCUMENT_TOO_LARGE', `journal file exceeds limit: ${rel}`);
  return limited.content;
}

function readJson(loc, rel, missingCode = 'JOURNAL_NOT_FOUND') {
  const bytes = readBytes(loc, rel, missingCode);
  const text = decodeUtf8Strict(
    bytes, 'JOURNAL_MALFORMED', `journal JSON: ${rel}`);
  try {
    return JSON.parse(text);
  } catch {
    throw err('JOURNAL_MALFORMED', `malformed journal JSON: ${rel}`);
  }
}

function jsonBytes(value) {
  const bytes = Buffer.from(JSON.stringify(value, null, 2) + '\n');
  if (bytes.length > loadLimits().maxDocumentBytes) {
    throw err('DOCUMENT_TOO_LARGE', 'journal document exceeds limit');
  }
  return bytes;
}

function removeOwned(loc, rel, owner, prefix = null) {
  try {
    const abs = absolute(loc, rel);
    const current = fs.lstatSync(abs, { bigint: true });
    if (!owner || !current.isFile() || current.dev !== owner.dev || current.ino !== owner.ino) {
      return;
    }
    if (prefix) {
      const read = readFileLimited(abs, prefix.length);
      if (read.exceeded || !prefix.subarray(0, read.content.length).equals(read.content)) return;
    }
    fs.unlinkSync(abs);
  } catch { /* preserve anything not provably owned */ }
}

function syncDir(dirAbs) {
  let fd;
  try {
    fd = fs.openSync(dirAbs, 'r');
    fs.fsyncSync(fd);
  } catch { /* directory fsync unsupported or directory gone */ }
  finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* descriptor may be broken */ }
    }
  }
}

function writeNew(loc, rel, content) {
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content);
  if (bytes.length > loadLimits().maxDocumentBytes) {
    throw err('DOCUMENT_TOO_LARGE', 'journal document exceeds limit');
  }
  ensureDir(loc, path.posix.dirname(rel));
  const abs = absolute(loc, rel);
  const fd = fs.openSync(abs, 'wx');
  let closed = false;
  let owner;
  try {
    owner = fs.fstatSync(fd, { bigint: true });
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.writeSync(fd, bytes, offset, bytes.length - offset, offset);
      if (count <= 0) throw err('WRITE_FAILED', `journal write made no progress: ${rel}`);
      offset += count;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    closed = true;
    syncDir(path.dirname(abs));
    return owner;
  } catch (e) {
    if (!closed) {
      try { fs.closeSync(fd); } catch { /* descriptor may already be closed */ }
    }
    removeOwned(loc, rel, owner, rel === sub(loc, '.lock') ? bytes : null);
    throw e;
  }
}

// chainHead accumulator (records-integrity design §3.4): every head
// write carries the fold of all persisted intent events ordered by
// journalSequence. A head still lacking the field is migrated by
// recomputing the full chain over on-disk intents — an O(history) scan
// that runs once per journal, never per write.
function chainBase(loc, head) {
  return head.chainHead ?? recomputeChainHead(absolute(loc, loc.base));
}

function atomicHead(loc, head) {
  const tempRel = sub(loc, `.head-${crypto.randomUUID()}.tmp`);
  const targetRel = sub(loc, 'head.json');
  const owner = writeNew(loc, tempRel, jsonBytes(head));
  try {
    renameInsideVerified(rootFor(loc, targetRel),
      absolute(loc, tempRel), absolute(loc, targetRel));
  } catch (e) {
    removeOwned(loc, tempRel, owner);
    throw e;
  }
  syncDir(path.dirname(absolute(loc, targetRel)));
}

const HARDLINK_UNSUPPORTED = new Set(['EPERM', 'ENOTSUP', 'ENOSYS', 'EXDEV']);

// Create-only atomic publication for journal records that must never
// overwrite an existing artifact. The bytes are fsync'd in an owned temp
// first; link(2)+unlink then publishes them atomically with EEXIST if a
// foreign final path appears, preserving the zero-window guarantee of the
// former direct 'wx' open. Plain renameSync is deliberately not used here:
// it has no portable RENAME_NOREPLACE semantics and could overwrite that
// foreign artifact. Filesystems without hardlink support fall back to the
// direct exclusive write (same create-only guarantee, pre-hardening crash
// semantics there), matching the bootstrap plan-writer convention.
function writeNewAtomicCreate(loc, rel, content, tempRel) {
  ensureDir(loc, path.posix.dirname(rel));
  const owner = writeNew(loc, tempRel, content);
  const tempAbs = absolute(loc, tempRel);
  const targetAbs = absolute(loc, rel);
  let linked = false;
  try {
    // Re-verify both chains immediately before publication (SEC-03):
    // absolute() re-runs the symlink-chain containment check.
    absolute(loc, rel);
    absolute(loc, tempRel);
    try {
      fs.linkSync(tempAbs, targetAbs);
      linked = true;
    } catch (e) {
      if (!HARDLINK_UNSUPPORTED.has(e?.code)) throw e;
    }
    if (linked) {
      syncDir(path.dirname(targetAbs));
    } else {
      writeNew(loc, rel, content);
    }
  } catch (e) {
    removeOwned(loc, tempRel, owner);
    throw e;
  }
  removeOwned(loc, tempRel, owner);
}

function writeNewIntent(loc, operationId, content) {
  writeNewAtomicCreate(loc,
    sub(loc, `operations/${operationId}/intent.json`), content,
    sub(loc, `.intent-${operationId}-${crypto.randomUUID()}.tmp`));
}

// The journal lock delegates to the verified-lock layer: payload carries
// {t,pid,at}, so a crashed writer (dead pid) is reclaimed on the next
// acquire while a live one is never broken. Legacy bare-token and
// zero-byte locks reclaim only past the staleness TTL.
function acquire(loc) {
  const abs = absolute(loc, sub(loc, '.lock'));
  ensureDir(loc, loc.base); // journal base may not exist yet
  return acquireVerifiedLock(abs, 'JOURNAL_LOCKED', 'journal lock already exists');
}

function release(loc, lock) {
  releaseVerifiedLock(lock);
}

// Bounded listing with a capacity gate producers can keep strict. With
// failAtCapacity false the caller gets the bounded window and decides
// itself - used so drain/read paths stay available on a saturated or
// over-limit directory instead of deadlocking on JOURNAL_CAPACITY.
function directory(loc, rel, limit, { failAtCapacity = true } = {}) {
  const abs = absolute(loc, rel);
  const stat = lstatOrNull(abs);
  if (!stat) return [];
  if (!stat.isDirectory()) throw err('JOURNAL_MALFORMED', `not a directory: ${rel}`);
  const result = readDirBounded(abs, limit);
  if (failAtCapacity && result.truncated) {
    throw err('JOURNAL_CAPACITY', 'journal directory exceeds limit');
  }
  return result.entries;
}

function validateHead(value) {
  const code = 'JOURNAL_MALFORMED';
  plain(value, ['schemaVersion', 'lastSequence', 'activeOperation',
    'pendingOperations', 'chainHead'],
    ['schemaVersion', 'lastSequence', 'activeOperation'], code, 'journal head');
  if (value.schemaVersion !== 1 || !Number.isSafeInteger(value.lastSequence)
      || value.lastSequence < 0) throw err(code, 'journal head has invalid fields');
  if (value.pendingOperations !== undefined
      && (!Number.isSafeInteger(value.pendingOperations) || value.pendingOperations < 0)) {
    throw err(code, 'journal head has invalid pending count');
  }
  // Forward migration (records-integrity design): heads written before
  // the accumulator existed carry no chainHead; the next head write
  // initializes it, and reads must keep accepting its absence.
  if (value.chainHead !== undefined && !hash(value.chainHead)) {
    throw err(code, 'journal head has invalid chainHead');
  }
  if (value.activeOperation !== null) {
    plain(value.activeOperation, ['operationId', 'intentDigest'],
      ['operationId', 'intentDigest'], code, 'active operation');
    if (!uuid(value.activeOperation.operationId) || !hash(value.activeOperation.intentDigest)) {
      throw err(code, 'active operation has invalid fields');
    }
  }
  return value;
}

function readHead(loc) {
  const rel = sub(loc, 'head.json');
  if (!lstatOrNull(absolute(loc, rel))) {
    if (hasEntry(loc, sub(loc, 'operations')) || hasEntry(loc, sub(loc, 'outbox'))
        || hasEntry(loc, sub(loc, 'archive/operations'))) {
      throw err('JOURNAL_MALFORMED', 'journal head is missing while history exists');
    }
    return { schemaVersion: 1, lastSequence: 0, activeOperation: null };
  }
  return validateHead(readJson(loc, rel, 'JOURNAL_MALFORMED'));
}

function hasEntry(loc, rel) {
  const abs = absolute(loc, rel);
  const stat = lstatOrNull(abs);
  if (!stat) return false;
  if (!stat.isDirectory()) throw err('JOURNAL_MALFORMED', `not a directory: ${rel}`);
  const dir = fs.opendirSync(abs);
  try { return dir.readSync() !== null; } finally { dir.closeSync(); }
}

// State roots are relocatable (paths.state is owner-configured), so a
// committed event's snapshotRef keeps the state prefix it was written
// under. Validation anchors on sourceHash (the content digest that names
// the blob) and only requires the canonical snapshots suffix — never a
// specific historical state root.
function validSnapshotRef(ref, sourceHash) {
  if (typeof ref !== 'string'
      || !ref.endsWith(`/journal/snapshots/${sourceHash}.blob`)) return false;
  try { assertDestination(ref, 'snapshot ref'); } catch { return false; }
  return true;
}

function validRel(rel, loc, code) {
  let canonical;
  try {
    canonical = assertDestination(rel, 'source file');
  } catch (e) {
    if (code === 'INVALID_JOURNAL_INPUT') throw e;
    throw err(code, 'event source path is invalid');
  }
  if (canonical !== rel || isSameOrAncestor(loc.base, canonical)) {
    throw err(code, 'event source path is not canonical or is inside journal');
  }
  return canonical;
}

function validateIntent(intent, operationId, loc, policy) {
  const code = 'JOURNAL_MALFORMED';
  plain(intent, INTENT_KEYS, INTENT_KEYS, code, 'journal intent');
  if (intent.schemaVersion !== 1 || !uuid(intent.operationId)
      || intent.operationId !== operationId || intent.state !== 'prepared'
      || !time(intent.createdAt)) throw err(code, 'journal intent has invalid fields');
  dense(intent.events, code, 'journal events');
  if (intent.events.length > policy.maxOperationEvents) {
    throw err(code, 'journal event count exceeds policy');
  }
  const ids = new Set([intent.operationId]);
  const records = new Set();
  const paths = [];
  let previous = null;
  let identity = null;
  for (const event of intent.events) {
    plain(event, EVENT_KEYS, EVENT_KEYS, code, 'journal event');
    if (event.schemaVersion !== 1 || !uuid(event.eventId)
        || ids.has(event.eventId) || event.operationId !== operationId
        || !Number.isSafeInteger(event.journalSequence) || event.journalSequence < 1
        || (previous !== null && event.journalSequence !== previous + 1)
        || !uuid(event.workspaceId) || !uuid(event.projectId) || !uuid(event.repositoryId)
        || typeof event.sourceKind !== 'string' || !KIND.test(event.sourceKind)
        || typeof event.recordId !== 'string' || !RECORD.test(event.recordId)
        || (event.sourceRevision !== null
          && (!Number.isSafeInteger(event.sourceRevision) || event.sourceRevision < 0))
        || !hash(event.sourceHash)
        || !validSnapshotRef(event.snapshotRef, event.sourceHash)
        || !isJournalOperation(event.operation)
        || (event.operation === 'create' && event.previousHash !== null)
        || (event.operation === 'update'
          && (!hash(event.previousHash) || !Number.isSafeInteger(event.sourceRevision)
            || event.sourceRevision < 0))
        || event.createdAt !== intent.createdAt) {
      throw err(code, 'journal event has invalid fields');
    }
    // Empty areaIds is the zero-area workspace scope (owner decision
    // 2026-12-31); non-empty lists stay dense and unique UUIDs.
    dense(event.areaIds, code, 'journal event areaIds', { allowEmpty: true });
    if (!event.areaIds.every(uuid) || new Set(event.areaIds).size !== event.areaIds.length) {
      throw err(code, 'journal event areaIds are invalid');
    }
    const currentIdentity = [event.workspaceId, event.projectId, event.repositoryId].join('/');
    if (identity !== null && identity !== currentIdentity) {
      throw err(code, 'journal event identities disagree');
    }
    identity = currentIdentity;
    validRel(event.sourceRel, loc, code);
    const record = `${event.sourceKind}/${event.recordId}`;
    if (records.has(record) || paths.some((rel) =>
      isSameOrAncestor(rel, event.sourceRel) || isSameOrAncestor(event.sourceRel, rel))) {
      throw err(code, 'journal event sources collide');
    }
    ids.add(event.eventId);
    records.add(record);
    paths.push(event.sourceRel);
    previous = event.journalSequence;
  }
  return intent;
}

function validateCommit(value, operationId, intentDigest) {
  const code = 'JOURNAL_MALFORMED';
  plain(value, COMMIT_KEYS, COMMIT_KEYS, code, 'journal commit');
  if (value.schemaVersion !== 1 || value.operationId !== operationId
      || value.intentDigest !== intentDigest || value.state !== 'committed'
      || !time(value.confirmedAt)) throw err(code, 'journal commit has invalid fields');
}

function validateRecovery(value, operationId, intentDigest, state) {
  const code = 'JOURNAL_MALFORMED';
  plain(value, RECOVERY_KEYS, RECOVERY_KEYS, code, 'recovery receipt');
  if (value.schemaVersion !== 1 || value.operationId !== operationId
      || value.intentDigest !== intentDigest || typeof value.reason !== 'string'
      || value.reason.trim() === '' || !time(value.decidedAt)
      || !['finalize-committed', 'abandon-prepared'].includes(value.action)
      || (value.action === 'finalize-committed'
        ? value.sourceOutcome !== 'committed' || state !== 'committed'
        : value.sourceOutcome !== 'unconfirmed' || state !== 'prepared')) {
    throw err(code, 'recovery receipt is invalid or inconsistent with commit');
  }
}

// An operation lives under operations/ until compaction moves it to
// archive/operations/ — reads resolve either location so archiving never
// erases provenance or breaks journal show/event reads.
function operationBase(loc, operationId) {
  const live = `operations/${operationId}`;
  const stat = lstatOrNull(absolute(loc, sub(loc, live)));
  if (stat) {
    if (!stat.isDirectory()) {
      throw err('JOURNAL_MALFORMED', 'journal operation is not a directory');
    }
    return live;
  }
  return `archive/operations/${operationId}`;
}

// Process-local validated-operation cache (P-01): an unchanged
// (path,size,mtime,ctime,ino) signature for intent/commit/recovery means
// unchanged bytes, so the validated intent + canonical digest are reused
// across listings and reads. The cache is derived (dropping it costs work,
// never correctness); explicit writers change the files' signatures.
const MAX_OPERATION_CACHE = 2048;
const operationCache = new Map();

function statSignature(abs) {
  const st = lstatOrNull(abs);
  if (!st) return '-';
  return `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}`
    + `:${st.isSymbolicLink() ? 'L' : st.isFile() ? 'F' : 'O'}`;
}

function rememberOperation(key, entry) {
  operationCache.delete(key);
  operationCache.set(key, entry);
  if (operationCache.size > MAX_OPERATION_CACHE) {
    for (const k of operationCache.keys()) {
      if (operationCache.size <= MAX_OPERATION_CACHE) break;
      operationCache.delete(k);
    }
  }
}

function operation(loc, operationId, policy, head = null) {
  if (!uuid(operationId)) throw err('INVALID_JOURNAL_INPUT', 'operationId must be a UUID');
  const base = sub(loc, operationBase(loc, operationId));
  const intentRel = `${base}/intent.json`;
  const commitRel = `${base}/commit.json`;
  const receiptRel = `${base}/recovery.json`;
  const intentAbs = absolute(loc, intentRel);
  const commitAbs = absolute(loc, commitRel);
  const receiptAbs = absolute(loc, receiptRel);
  const signature = `${base}|${statSignature(intentAbs)}`
    + `|${statSignature(commitAbs)}|${statSignature(receiptAbs)}`;
  const cacheKey = `${loc.root}\0${loc.stateRoot}\0${loc.base}\0${base}\0${operationId}`;
  let loaded;
  const hit = operationCache.get(cacheKey);
  if (hit !== undefined && hit.signature === signature) {
    loaded = hit.loaded;
  } else {
    const intent = validateIntent(readJson(loc, intentRel), operationId, loc, policy);
    const intentDigest = canonicalDigest(intent);
    let state = 'prepared';
    if (lstatOrNull(commitAbs)) {
      validateCommit(readJson(loc, commitRel, 'JOURNAL_MALFORMED'), operationId, intentDigest);
      state = 'committed';
    }
    let recovery = null;
    if (lstatOrNull(receiptAbs)) {
      recovery = readJson(loc, receiptRel, 'JOURNAL_MALFORMED');
      validateRecovery(recovery, operationId, intentDigest, state);
      if (recovery.action === 'abandon-prepared') state = 'abandoned';
    }
    loaded = { intent, intentDigest, state, recovery };
    rememberOperation(cacheKey, { signature, loaded });
  }
  if ((head ?? readHead(loc)).lastSequence < loaded.intent.events.at(-1).journalSequence) {
    throw err('JOURNAL_MALFORMED', 'journal head precedes operation');
  }
  return loaded;
}

// A crash between the head reservation and the intent write leaves
// operations/<id>/ holding at most the abandon receipt (see
// missingIntentOperation). Such a residue is not a readable operation, so
// listings and compaction skip it instead of wedging on JOURNAL_NOT_FOUND;
// a present but malformed intent still fails closed.
function operationOrResidue(loc, operationId, policy, head = null) {
  const base = sub(loc, operationBase(loc, operationId));
  if (!lstatOrNull(absolute(loc, `${base}/intent.json`))) return null;
  return operation(loc, operationId, policy, head);
}

/**
 * @param {any} authorize
 * @param {any} event
 */
function authorizeEventWith(authorize, event) {
  return authorize({
    workspaceId: event.workspaceId, projectId: event.projectId,
    repositoryId: event.repositoryId, areaIds: event.areaIds,
  });
}

// Single-event authorizer kept for callers outside the bulk paths; each
// public journal call below reuses one authorizer for all its events.
function authorizeEvent(bound, event) {
  return authorizeEventWith(createScopeAuthorizer(bound), event);
}

function selectEvent(loaded, eventId) {
  if (!uuid(eventId)) throw err('INVALID_JOURNAL_INPUT', 'eventId must be a UUID');
  const event = loaded.intent.events.find((item) => item.eventId === eventId);
  if (!event) throw err('JOURNAL_NOT_FOUND', 'journal event not found');
  return event;
}

function verifiedSnapshot(loc, event) {
  const bytes = readBytes(loc, sub(loc, `snapshots/${event.sourceHash}.blob`),
    'JOURNAL_SNAPSHOT_MISSING');
  if (digestBytes(bytes) !== event.sourceHash) {
    throw err('JOURNAL_SNAPSHOT_MISMATCH', 'journal snapshot hash mismatch');
  }
  return bytes;
}

function validateEvidence(value, event, code, match = true) {
  plain(value, EVIDENCE_KEYS, EVIDENCE_KEYS, code, 'ack evidence');
  if (typeof value.backendId !== 'string'
      || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(value.backendId)
      || typeof value.remoteNamespace !== 'string' || value.remoteNamespace.trim() === ''
      || !uuid(value.remoteKey) || !hash(value.eventDigest) || !hash(value.sourceHash)
      || !time(value.confirmedAt)
      || (match && (value.remoteKey !== event.eventId
        || value.eventDigest !== canonicalDigest(event) || value.sourceHash !== event.sourceHash))) {
    throw err(code, 'ack evidence has invalid fields');
  }
}

function ackRel(loc, operationId, eventId) {
  return sub(loc, `${operationBase(loc, operationId)}/acks/${eventId}.json`);
}

function readAck(loc, operationId, event) {
  const rel = ackRel(loc, operationId, event.eventId);
  if (!lstatOrNull(absolute(loc, rel))) return null;
  const ack = readJson(loc, rel, 'JOURNAL_MALFORMED');
  const keys = ['schemaVersion', 'operationId', 'eventId', 'evidence'];
  plain(ack, keys, keys, 'JOURNAL_MALFORMED', 'journal ack');
  if (ack.schemaVersion !== 1 || ack.operationId !== operationId
      || ack.eventId !== event.eventId) {
    throw err('JOURNAL_MALFORMED', 'journal ack identity mismatch');
  }
  validateEvidence(ack.evidence, event, 'JOURNAL_MALFORMED');
  return ack;
}

// Pending index listing, bounded by maxPendingOperations in every mode.
// Producers keep the strict default (JOURNAL_CAPACITY on overflow, ahead
// of the explicit pending.length checks); readers pass failAtCapacity
// false so a full outbox can still be listed, acked and recovered.
function outbox(loc, policy, { failAtCapacity = true } = {}) {
  const entries = directory(loc, sub(loc, 'outbox'),
    policy.maxPendingOperations, { failAtCapacity });
  const ids = [];
  for (const entry of entries) {
    const match = /^([0-9a-f-]+)\.json$/.exec(entry.name);
    if (!match || !uuid(match[1])) {
      throw err('JOURNAL_MALFORMED', 'outbox contains invalid entry');
    }
    absolute(loc, sub(loc, `outbox/${entry.name}`));
    if (!entry.isFile()) throw err('JOURNAL_MALFORMED', 'outbox entry is not a file');
    ids.push(match[1]);
  }
  return ids;
}

function indexedOperation(loc, operationId, policy, head = null) {
  const value = readJson(loc, sub(loc, `outbox/${operationId}.json`), 'JOURNAL_MALFORMED');
  const keys = ['schemaVersion', 'operationId', 'intentDigest'];
  plain(value, keys, keys, 'JOURNAL_MALFORMED', 'outbox index');
  if (value.schemaVersion !== 1 || value.operationId !== operationId || !hash(value.intentDigest)) {
    throw err('JOURNAL_MALFORMED', 'outbox index has invalid fields');
  }
  let loaded;
  try {
    loaded = operation(loc, operationId, policy, head);
  } catch (e) {
    if (e.code === 'JOURNAL_NOT_FOUND') {
      throw err('JOURNAL_MALFORMED', 'outbox intent is missing');
    }
    throw e;
  }
  if (loaded.intentDigest !== value.intentDigest) {
    throw err('JOURNAL_MALFORMED', 'outbox intent digest mismatch');
  }
  return loaded;
}

export function getJournalOperation(bound, operationId) {
  const loc = location(bound);
  const authorize = createScopeAuthorizer(bound);
  const loaded = operation(loc, operationId, loadJournalPolicy());
  for (const event of loaded.intent.events) authorizeEventWith(authorize, event);
  return loaded;
}

// Batch read for listings and telemetry scans: resolves the journal
// location, policy, head and scope authorization once for all requested
// operations instead of revalidating the workspace binding per operation
// (and per event). Returns a Map operationId -> { loaded } | { error } so
// callers keep their per-item error surfacing.
/**
 * @param {any} bound
 * @param {string[]} operationIds
 */
export function getJournalOperations(bound, operationIds) {
  if (!Array.isArray(operationIds)) {
    throw err('INVALID_JOURNAL_INPUT', 'operationIds must be an array');
  }
  const loc = location(bound);
  const policy = loadJournalPolicy();
  const authorize = createScopeAuthorizer(bound);
  const head = readHead(loc);
  const out = new Map();
  for (const operationId of operationIds) {
    if (typeof operationId !== 'string' || !uuid(operationId)) {
      out.set(operationId,
        { error: err('INVALID_JOURNAL_INPUT', 'operationId must be a UUID') });
      continue;
    }
    try {
      const loaded = operation(loc, operationId, policy, head);
      for (const event of loaded.intent.events) {
        authorizeEventWith(authorize, event);
      }
      out.set(operationId, { loaded });
    } catch (error) {
      out.set(operationId, { error });
    }
  }
  return out;
}

export function getJournalEvent(bound, operationId, eventId) {
  const loc = location(bound);
  const authorize = createScopeAuthorizer(bound);
  const loaded = operation(loc, operationId, loadJournalPolicy());
  const event = selectEvent(loaded, eventId);
  authorizeEventWith(authorize, event);
  return { event, intentDigest: loaded.intentDigest, state: loaded.state };
}

export function readJournalSnapshot(bound, operationId, eventId) {
  const loc = location(bound);
  const authorize = createScopeAuthorizer(bound);
  const loaded = operation(loc, operationId, loadJournalPolicy());
  const event = selectEvent(loaded, eventId);
  authorizeEventWith(authorize, event);
  return verifiedSnapshot(loc, event);
}

// Update operations persist their CAS pre-image as a second content-addressed
// blob keyed by previousHash. Expose it through the same authenticated
// operation/event boundary as post-image snapshots; callers remain unable to
// enumerate or address arbitrary journal files directly.
export function readJournalUpdatePreimage(bound, operationId, eventId) {
  const loc = location(bound);
  const authorize = createScopeAuthorizer(bound);
  const loaded = operation(loc, operationId, loadJournalPolicy());
  const event = selectEvent(loaded, eventId);
  authorizeEventWith(authorize, event);
  if (event.operation !== 'update') {
    throw err('INVALID_JOURNAL_INPUT', 'journal event has no update preimage');
  }
  const bytes = readBytes(loc, sub(loc, `snapshots/${event.previousHash}.blob`),
    'JOURNAL_SNAPSHOT_MISSING');
  if (digestBytes(bytes) !== event.previousHash) {
    throw err('JOURNAL_SNAPSHOT_MISMATCH', 'journal preimage hash mismatch');
  }
  return bytes;
}

export function listJournalPending(bound, options = {}) {
  const loc = location(bound);
  const policy = loadJournalPolicy();
  plain(options, ['afterSequence', 'limit'], [], 'INVALID_JOURNAL_INPUT', 'pending options');
  const after = Object.hasOwn(options, 'afterSequence') ? options.afterSequence : 0;
  const limit = Object.hasOwn(options, 'limit') ? options.limit : policy.defaultPageSize;
  if (!Number.isSafeInteger(after) || after < 0
      || !Number.isSafeInteger(limit) || limit <= 0 || limit > policy.maxPageSize) {
    throw err('INVALID_JOURNAL_INPUT', 'invalid pending cursor or limit');
  }
  const head = readHead(loc);
  const authorize = createScopeAuthorizer(bound);
  const pending = outbox(loc, policy, { failAtCapacity: false });
  if (head.activeOperation && !pending.includes(head.activeOperation.operationId)) {
    throw err('JOURNAL_RECOVERY_REQUIRED', 'active operation is missing from outbox');
  }
  const next = [];
  for (const operationId of pending) {
    const loaded = indexedOperation(loc, operationId, policy, head);
    if (loaded.state === 'abandoned') {
      throw err('JOURNAL_RECOVERY_REQUIRED', 'abandoned operation requires cleanup');
    }
    if (operationId === head.activeOperation?.operationId
        && loaded.intentDigest !== head.activeOperation.intentDigest) {
      throw err('JOURNAL_MALFORMED', 'active operation digest mismatch');
    }
    for (const event of loaded.intent.events) {
      if (event.journalSequence > head.lastSequence) {
        throw err('JOURNAL_MALFORMED', 'journal head precedes pending events');
      }
      const ack = readAck(loc, operationId, event);
      if (ack && loaded.state !== 'committed') {
        throw err('JOURNAL_MALFORMED', 'prepared operation has an acknowledgement');
      }
      if (ack || event.journalSequence <= after) continue;
      try {
        authorizeEventWith(authorize, event);
      } catch (e) {
        if (e.code === 'SCOPE_DENIED') continue;
        throw e;
      }
      if (next.length < limit + 1 || event.journalSequence < next.at(-1).event.journalSequence) {
        if (next.length === limit + 1) next.pop();
        next.push({ operationId, event, intentDigest: loaded.intentDigest, state: loaded.state });
        next.sort((a, b) => a.event.journalSequence - b.event.journalSequence);
      }
    }
  }
  const hasMore = next.length > limit;
  const items = next.slice(0, limit);
  return { items, nextAfterSequence: hasMore ? items.at(-1).event.journalSequence : null };
}

// Acked enumeration: committed events whose remote acknowledgement exists.
// Mirrors listJournalPending pagination; operations fully acked lose their
// outbox index, so the scan walks operations/ directly instead of outbox/.
export function listJournalAcked(bound, options = {}) {
  const loc = location(bound);
  const policy = loadJournalPolicy();
  plain(options, ['afterSequence', 'limit'], [], 'INVALID_JOURNAL_INPUT', 'acked options');
  const after = Object.hasOwn(options, 'afterSequence') ? options.afterSequence : 0;
  const limit = Object.hasOwn(options, 'limit') ? options.limit : policy.defaultPageSize;
  if (!Number.isSafeInteger(after) || after < 0
      || !Number.isSafeInteger(limit) || limit <= 0 || limit > policy.maxPageSize) {
    throw err('INVALID_JOURNAL_INPUT', 'invalid acked cursor or limit');
  }
  const head = readHead(loc);
  const authorize = createScopeAuthorizer(bound);
  const ids = new Set();
  for (const baseRel of ['operations', 'archive/operations']) {
    // R-02: an archive larger than maxPendingOperations must not fail
    // listings with JOURNAL_CAPACITY; the bounded window is returned and
    // the caller paginates by sequence.
    for (const entry of directory(loc, sub(loc, baseRel),
        policy.maxPendingOperations, { failAtCapacity: false })) {
      if (entry.isDirectory() && uuid(entry.name)) ids.add(entry.name);
    }
  }
  const sorted = [...ids].sort();
  const next = [];
  // Keep only the smallest limit+1 sequences reachable: bounded memory /
  // bounded work even when archive/ holds many thousands of operations
  // (R-02: no accumulate-everything-then-limit).
  const keep = (item) => {
    const seq = item.event.journalSequence;
    if (next.length >= limit + 1
        && seq >= next.at(-1).event.journalSequence) return;
    let lo = 0;
    let hi = next.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (next[mid].event.journalSequence <= seq) lo = mid + 1;
      else hi = mid;
    }
    next.splice(lo, 0, item);
    if (next.length > limit + 1) next.pop();
  };
  for (const operationId of sorted) {
    const loaded = operationOrResidue(loc, operationId, policy, head);
    if (!loaded || loaded.state !== 'committed') continue;
    for (const event of loaded.intent.events) {
      if (event.journalSequence <= after) continue;
      const ack = readAck(loc, operationId, event);
      if (!ack) continue;
      try {
        authorizeEventWith(authorize, event);
      } catch {
        continue;
      }
      keep({ operationId, event, evidence: ack.evidence });
    }
  }
  const hasMore = next.length > limit;
  const items = next.slice(0, limit);
  return { items, nextAfterSequence: hasMore ? items.at(-1).event.journalSequence : null };
}

// Cheap pending count for session start: head.pendingOperations is
// maintained by every writer under the journal lock; legacy heads
// without the field fall back to a bounded outbox directory count —
// never a full intent scan.
export function countJournalPending(bound) {
  const loc = location(bound);
  const head = readHead(loc);
  if (Number.isSafeInteger(head.pendingOperations)) {
    return head.pendingOperations;
  }
  return outbox(loc, loadJournalPolicy(), { failAtCapacity: false }).length;
}

// A no-projection marker counts only when its contents bind it to this
// exact operation; a stray or forged file is treated as absent (the
// conservative keep/retire path then applies).
function hasValidNoProjectionMarker(loc, operationId, loaded) {
  const rel = `${operationBase(loc, operationId)}/no-projection.json`;
  const abs = absolute(loc, sub(loc, rel));
  const st = lstatOrNull(abs);
  if (!st || st.isSymbolicLink() || !st.isFile()) return false;
  try {
    const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
    if (limited.exceeded) return false;
    const value = JSON.parse(decodeUtf8Strict(limited.content, 'MALFORMED', rel));
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      && value.schemaVersion === 1 && value.operationId === operationId
      && value.intentDigest === loaded.intentDigest
      && value.reason === 'not-enrolled';
  } catch { return false; }
}

// Outbox unlink that tolerates only ENOENT: a transient EPERM must surface
// (and stay resumable) instead of silently leaving a live index behind a
// receipt that claims retirement.
function unlinkOutboxIndex(loc, operationId) {
  try {
    fs.unlinkSync(absolute(loc, sub(loc, `outbox/${operationId}.json`)));
  } catch (e) {
    if (!e || e.code !== 'ENOENT') throw e;
  }
}

// Pure receipt batching (task 330 contract): split operations into
// batches whose serialized receipts each fit maxBytes, so retiring a full
// outbox (10k operations, ~157 bytes each with digests) never strands
// behind one oversized receipt. Sizing measures with raw JSON.stringify
// against maxBytes — never jsonBytes, whose global document cap would
// throw exactly when the batch first crosses the production limit. Batch
// counters are reserved at worst-case width while measuring, costs are
// accounted incrementally (O(n)), and each finished batch is verified
// exactly, splitting in half if the estimate was optimistic. Exported
// for frontier testing.
//
// Precise contract — fail-closed at construction, nothing written:
// - Input must be a plain object with exactly {at, operations, reason,
//   pendingBefore, pendingAfter, maxBytes}; `at` a canonical timestamp,
//   `reason` a non-blank string, both pending counts non-negative safe
//   integers and `maxBytes` a positive safe integer. Shape violations
//   throw INVALID_JOURNAL_INPUT before any receipt is produced.
// - `operations` is a dense array (empty allowed: one empty receipt) of
//   plain {operationId, intentDigest} entries only — UUID operation and
//   sha256 digest. Anything else throws INVALID_JOURNAL_INPUT.
// - Every returned receipt serializes (JSON.stringify(…, null, 2) + '\n')
//   to at most maxBytes bytes. There is no oversized exception: an
//   operation (or the empty skeleton) whose own single-entry receipt
//   exceeds maxBytes cannot be split further, so the builder throws
//   DOCUMENT_TOO_LARGE instead of returning a batch that jsonBytes /
//   the document limit would later reject. Callers that must fail
//   before mutating probe with this builder first (compactJournal does).
export function buildRetirementReceipts(input) {
  plain(input, ['at', 'operations', 'reason', 'pendingBefore',
    'pendingAfter', 'maxBytes'],
  ['at', 'operations', 'reason', 'pendingBefore', 'pendingAfter',
    'maxBytes'], 'INVALID_JOURNAL_INPUT', 'retirement receipts');
  const { at, operations, reason, pendingBefore, pendingAfter, maxBytes } = input;
  if (!time(at) || typeof reason !== 'string' || reason.trim() === ''
      || !Number.isSafeInteger(pendingBefore) || pendingBefore < 0
      || !Number.isSafeInteger(pendingAfter) || pendingAfter < 0
      || !Number.isSafeInteger(maxBytes) || maxBytes <= 0
      || !Array.isArray(operations)) {
    throw err('INVALID_JOURNAL_INPUT', 'retirement receipts have invalid fields');
  }
  if (operations.length > 0) {
    dense(operations, 'INVALID_JOURNAL_INPUT', 'retirement receipt operations');
  }
  for (const op of operations) {
    plain(op, ['operationId', 'intentDigest'], ['operationId', 'intentDigest'],
      'INVALID_JOURNAL_INPUT', 'retirement receipt operation');
    if (!uuid(op.operationId) || !hash(op.intentDigest)) {
      throw err('INVALID_JOURNAL_INPUT',
        'retirement receipt operation has invalid fields');
    }
  }
  const make = (ops, batch, batches) => ({ schemaVersion: 1, at, batch,
    batches, operations: ops, reason, pendingBefore, pendingAfter });
  const rawBytes = (value) => Buffer.byteLength(
    JSON.stringify(value, null, 2) + '\n', 'utf8');
  const skeleton = rawBytes(make([], 999999, 999999));
  const entryCost = (op) => Buffer.byteLength(
    JSON.stringify(op, null, 2), 'utf8') + 16;
  const rough = [];
  let current = [];
  let currentCost = skeleton;
  for (const op of operations) {
    const cost = entryCost(op);
    if (current.length > 0 && currentCost + cost > maxBytes) {
      rough.push(current);
      current = [op];
      currentCost = skeleton + cost;
    } else {
      current.push(op);
      currentCost += cost;
    }
  }
  if (current.length > 0 || operations.length === 0) rough.push(current);
  const batches = [];
  const emit = (ops) => {
    if (ops.length <= 1
        || rawBytes(make(ops, batches.length + 1, 999999)) <= maxBytes) {
      batches.push(ops);
      return;
    }
    const mid = Math.ceil(ops.length / 2);
    emit(ops.slice(0, mid));
    emit(ops.slice(mid));
  };
  rough.forEach(emit);
  const receipts = batches.map((ops, i) => make(ops, i + 1, batches.length));
  // Exact final guarantee (see contract above): no returned receipt may
  // exceed maxBytes. Splitting already shrank every multi-entry batch
  // that could shrink; a survivor over the limit is a single entry (or
  // the empty skeleton) that can never fit, so fail closed typed here —
  // at construction, before the caller writes anything.
  for (const receipt of receipts) {
    if (rawBytes(receipt) > maxBytes) {
      throw err('DOCUMENT_TOO_LARGE', receipt.operations.length <= 1
        ? 'a single retirement receipt entry exceeds maxBytes'
        : 'a retirement receipt batch exceeds maxBytes');
    }
  }
  return receipts;
}

// --- Legal hold + retention policy (task 444) -------------------------
// A legal hold is one create-only receipt per held operation under
// legal-holds/<operationId>.json, bound to the operation's intentDigest:
// {schemaVersion, operationId, intentDigest, heldAt, owner, reference,
// reason}. While it stands, compaction neither archives, retires nor
// deindexes the operation (the "purge"/compaction the retention contract
// names), and no retention pass, TTL expiry or policy edit can lift it:
// the only release path is releaseJournalLegalHold below, which requires
// the hold's canonical digest plus its own owner/reference/reason and
// leaves an audited receipt under legal-hold-releases/. A malformed hold
// record fails closed (JOURNAL_MALFORMED) instead of being ignored — an
// unreadable hold must never read as "no hold". Holds govern journal
// compaction only; derived-telemetry retention (task 427, external
// plugin DB) is a separate lane this kernel never touches.
const HOLD_KEYS = ['schemaVersion', 'operationId', 'intentDigest', 'heldAt',
  'owner', 'reference', 'reason'];
const HOLD_RELEASE_KEYS = ['schemaVersion', 'operationId', 'intentDigest',
  'holdDigest', 'heldAt', 'releasedAt', 'owner', 'reference', 'reason'];

function journalRetention() {
  return validateJournalRetentionPolicy(loadLimits().journalRetention);
}

function retentionNow(now) {
  if (now === undefined) return new Date().toISOString();
  if (!time(now)) {
    throw err('INVALID_JOURNAL_INPUT', 'now must be a canonical ISO timestamp');
  }
  return now;
}

function holdActorOption(options, { forRelease = false } = {}) {
  const keys = forRelease
    ? ['owner', 'reference', 'reason', 'expectedHoldDigest']
    : ['owner', 'reference', 'reason'];
  plain(options, keys, keys, 'INVALID_JOURNAL_INPUT', 'legal hold options');
  for (const key of ['owner', 'reference', 'reason']) {
    if (typeof options[key] !== 'string' || options[key].trim() === '') {
      throw err('INVALID_JOURNAL_INPUT',
        `legal hold ${key} must be a non-empty string`);
    }
    // The actor fields are persisted verbatim in the receipt, so they
    // pass the same secret catalog as waiver fields: the audit trail
    // must never embed credential material.
    const tag = secretPatternTag(options[key]);
    if (tag) {
      throw err(SECRET_INGEST_CODE,
        `legal hold ${key} matched ${tag}; hold receipts are persisted `
        + 'and must not embed credential material');
    }
  }
  if (forRelease && !hash(options.expectedHoldDigest)) {
    throw err('INVALID_JOURNAL_INPUT',
      'legal hold expectedHoldDigest must be a sha256 hex digest');
  }
  const actor = { owner: options.owner, reference: options.reference,
    reason: options.reason };
  if (forRelease) actor.expectedHoldDigest = options.expectedHoldDigest;
  return actor;
}

function readLegalHold(loc, operationId, intentDigest) {
  const rel = sub(loc, `legal-holds/${operationId}.json`);
  if (!lstatOrNull(absolute(loc, rel))) return null;
  const value = readJson(loc, rel, 'JOURNAL_MALFORMED');
  plain(value, HOLD_KEYS, HOLD_KEYS, 'JOURNAL_MALFORMED', 'legal hold');
  if (value.schemaVersion !== 1 || value.operationId !== operationId
      || value.intentDigest !== intentDigest || !time(value.heldAt)
      || ['owner', 'reference', 'reason'].some((key) =>
        typeof value[key] !== 'string' || value[key].trim() === '')) {
    throw err('JOURNAL_MALFORMED', 'legal hold record is invalid or unbound');
  }
  return value;
}

function authorizeLoaded(bound, loaded) {
  for (const event of loaded.intent.events) authorizeEvent(bound, event);
}

export function placeJournalLegalHold(bound, operationId, options) {
  const loc = location(bound);
  const policy = loadJournalPolicy();
  const actor = holdActorOption(options);
  const loaded = operation(loc, operationId, policy);
  authorizeLoaded(bound, loaded);
  const lock = acquire(loc);
  try {
    assertOperationalWritable(bound);
    const current = operation(loc, operationId, policy);
    authorizeLoaded(bound, current);
    if (readLegalHold(loc, operationId, current.intentDigest)) {
      throw err('JOURNAL_LEGAL_HOLD_EXISTS',
        'operation already has a legal hold');
    }
    const record = { schemaVersion: 1, operationId,
      intentDigest: current.intentDigest, heldAt: new Date().toISOString(),
      owner: actor.owner, reference: actor.reference, reason: actor.reason };
    try {
      writeNew(loc, sub(loc, `legal-holds/${operationId}.json`),
        jsonBytes(record));
    } catch (e) {
      if (e && e.code === 'EEXIST') {
        throw err('JOURNAL_LEGAL_HOLD_EXISTS',
          'operation already has a legal hold');
      }
      throw e;
    }
    return { operationId, intentDigest: current.intentDigest,
      heldAt: record.heldAt, holdDigest: canonicalDigest(record) };
  } finally {
    release(loc, lock);
  }
}

export function getJournalLegalHold(bound, operationId) {
  const loc = location(bound);
  const loaded = operation(loc, operationId, loadJournalPolicy());
  authorizeLoaded(bound, loaded);
  const record = readLegalHold(loc, operationId, loaded.intentDigest);
  return record ? { record, holdDigest: canonicalDigest(record) } : null;
}

export function listJournalLegalHolds(bound) {
  const loc = location(bound);
  const policy = loadJournalPolicy();
  const entries = directory(loc, sub(loc, 'legal-holds'),
    policy.maxPendingOperations);
  const operations = [];
  for (const entry of entries) {
    const match = /^([0-9a-f-]+)\.json$/.exec(entry.name);
    if (!match || !uuid(match[1])) {
      throw err('JOURNAL_MALFORMED', 'legal-holds contains invalid entry');
    }
    if (!entry.isFile()) {
      throw err('JOURNAL_MALFORMED', 'legal-holds entry is not a file');
    }
    const loaded = operation(loc, match[1], policy);
    try {
      authorizeLoaded(bound, loaded);
    } catch (e) {
      if (e.code === 'SCOPE_DENIED') continue;
      throw e;
    }
    const record = readLegalHold(loc, match[1], loaded.intentDigest);
    if (record) {
      operations.push({ operationId: match[1], record,
        holdDigest: canonicalDigest(record) });
    }
  }
  operations.sort((a, b) => (a.operationId < b.operationId ? -1 : 1));
  return operations;
}

export function releaseJournalLegalHold(bound, operationId, options) {
  const loc = location(bound);
  const policy = loadJournalPolicy();
  const actor = holdActorOption(options, { forRelease: true });
  const loaded = operation(loc, operationId, policy);
  authorizeLoaded(bound, loaded);
  const lock = acquire(loc);
  try {
    assertOperationalWritable(bound);
    const current = operation(loc, operationId, policy);
    authorizeLoaded(bound, current);
    const record = readLegalHold(loc, operationId, current.intentDigest);
    if (!record) {
      throw err('JOURNAL_LEGAL_HOLD_NOT_FOUND',
        'operation has no legal hold to release');
    }
    const holdDigest = canonicalDigest(record);
    if (holdDigest !== actor.expectedHoldDigest) {
      throw err('JOURNAL_LEGAL_HOLD_CONFLICT',
        'legal hold digest mismatch; hold remains in force');
    }
    const receipt = { schemaVersion: 1, operationId,
      intentDigest: record.intentDigest, holdDigest, heldAt: record.heldAt,
      releasedAt: new Date().toISOString(), owner: actor.owner,
      reference: actor.reference, reason: actor.reason };
    plain(receipt, HOLD_RELEASE_KEYS, HOLD_RELEASE_KEYS,
      'JOURNAL_MALFORMED', 'legal hold release receipt');
    // Receipt first (create-only, audited), then lift the hold: a crash
    // between the two leaves the hold standing — conservative and
    // retryable — never a silent release without an audit trail.
    const bytes = jsonBytes(receipt);
    ensureDir(loc, sub(loc, 'legal-hold-releases'));
    let written = false;
    for (let attempt = 0; attempt < 8 && !written; attempt += 1) {
      const name = `${receipt.releasedAt.replace(/[:.]/g, '-')}`
        + `-${operationId}-${crypto.randomBytes(4).toString('hex')}.json`;
      try {
        writeNew(loc, sub(loc, `legal-hold-releases/${name}`), bytes);
        written = true;
      } catch (e) {
        if (!e || e.code !== 'EEXIST') throw e;
      }
    }
    if (!written) {
      throw err('JOURNAL_INTERNAL',
        'could not allocate a legal hold release receipt name');
    }
    fs.unlinkSync(absolute(loc, sub(loc, `legal-holds/${operationId}.json`)));
    syncDir(absolute(loc, sub(loc, 'legal-holds')));
    return { operationId, intentDigest: record.intentDigest, holdDigest,
      heldAt: record.heldAt, releasedAt: receipt.releasedAt };
  } finally {
    release(loc, lock);
  }
}

// Candidate selection shared by compaction (under lock, then validated and
// mutated) and the CLI dry-run preview (read-only). Nothing here mutates.
function selectCompactionCandidates(loc, policy, { retirePending, retention, now }) {
  const head = readHead(loc);
  const pendingIds = outbox(loc, policy, { failAtCapacity: false });
  const pending = new Set(pendingIds);
  const archiveOps = []; // {operationId, deindex}
  const retireOps = []; // {operationId, loaded, fromArchive, indexed}
  const deindexed = []; // fully acked but already archived; index only
  const held = []; // legal hold in force: compaction must not touch these
  const kept = [];
  const seen = new Set();
  const isFullyAcked = (loaded, operationId) => loaded.state === 'committed'
    && loaded.intent.events.every((event) => readAck(loc, operationId, event));
  const consider = (operationId, fromArchive) => {
    if (seen.has(operationId)) return;
    seen.add(operationId);
    const loaded = operationOrResidue(loc, operationId, policy);
    if (!loaded) return;
    // Retention gates (task 444), checked before any archive / retire /
    // deindex branch: a legal hold freezes the operation entirely, and
    // a configured terminal-operation TTL keeps younger terminal
    // operations live until they age past it. Both only ever KEEP data
    // in place — archiving, when it eventually happens, still moves the
    // operation intact and deletes nothing. A malformed hold record
    // throws JOURNAL_MALFORMED here, before any mutation (fail closed).
    const hold = readLegalHold(loc, operationId, loaded.intentDigest);
    if (hold) {
      held.push(operationId);
      if (!fromArchive) kept.push(operationId);
      return;
    }
    if (!journalOperationRetentionEligible(loaded.intent.createdAt,
        retention.terminalOperationTtlDays, now)) {
      if (!fromArchive) kept.push(operationId);
      return;
    }
    const active = !fromArchive
      && head.activeOperation?.operationId === operationId;
    if (active || loaded.state === 'prepared') {
      if (!fromArchive) kept.push(operationId);
      return;
    }
    if (loaded.state === 'abandoned') {
      if (!fromArchive) {
        archiveOps.push({ operationId, deindex: pending.has(operationId) });
      }
      return;
    }
    if (loaded.state !== 'committed') {
      if (!fromArchive) kept.push(operationId);
      return;
    }
    if (isFullyAcked(loaded, operationId)) {
      if (pending.has(operationId)) {
        // Crash between ack and deindex: complete the ack's own cleanup.
        if (fromArchive) deindexed.push(operationId);
        else archiveOps.push({ operationId, deindex: true });
      } else if (!fromArchive) {
        archiveOps.push({ operationId, deindex: false });
      }
      return;
    }
    // Committed but not fully projected. A live outbox index outranks the
    // no-projection marker: indexed operations follow keep/retire.
    if (pending.has(operationId)) {
      if (retirePending) {
        retireOps.push({ operationId, loaded, fromArchive, indexed: true });
      } else if (!fromArchive) {
        kept.push(operationId);
      }
      return;
    }
    if (hasValidNoProjectionMarker(loc, operationId, loaded)) {
      if (!fromArchive) archiveOps.push({ operationId, deindex: false });
      return;
    }
    if (!fromArchive) {
      if (retirePending) {
        retireOps.push({ operationId, loaded, fromArchive: false,
          indexed: false });
      } else {
        kept.push(operationId);
      }
      return;
    }
    // Reconciliation: an archived committed operation that was neither
    // acked nor marked was put there by an interrupted retirement (its
    // index survived, or the crash landed between unlink and receipt).
    if (retirePending) {
      retireOps.push({ operationId, loaded, fromArchive: true,
        indexed: false });
    }
  };
  for (const entry of directory(loc, sub(loc, 'operations'),
    policy.maxPendingOperations, { failAtCapacity: false })) {
    if (!entry.isDirectory() || !uuid(entry.name)) continue;
    consider(entry.name, false);
  }
  // Archive scan always runs: fully-acked operations whose index survived
  // a crash are deindexed even without an explicit retirement pass.
  for (const entry of directory(loc, sub(loc, 'archive/operations'),
    policy.maxPendingOperations, { failAtCapacity: false })) {
    if (!entry.isDirectory() || !uuid(entry.name)) continue;
    consider(entry.name, true);
  }
  return { archiveOps, retireOps, deindexed, kept, held,
    pendingBefore: pending.size };
}

// Read-only preview of a compaction pass: same single-scan selection the
// apply path uses, without the lock or any mutation. Selection only
// (task 330): `validation: 'selection-only'` states that phase-2
// validation — outbox index digest, scope authorization and snapshot
// integrity per candidate — is NOT run here. A candidate with an absent
// snapshot or a denied scope therefore still counts as eligible in the
// preview, while compactJournal revalidates under the lock before
// mutating and aborts typed (e.g. JOURNAL_SNAPSHOT_MISSING, SCOPE_DENIED)
// with zero journal effects. The count is a selection, never a promise
// that the apply pass will succeed.
export function previewJournalCompaction(bound,
    { retirePending = false, now = undefined } = {}) {
  // Retention policy first: a malformed block must surface typed
  // (POLICY_MALFORMED), not masked by the workspace read inside
  // location(), which wraps loadLimits() failures.
  const retention = journalRetention();
  const at = retentionNow(now);
  const loc = location(bound);
  const policy = loadJournalPolicy();
  resolveWorkspaceState(bound);
  const sel = selectCompactionCandidates(loc, policy,
    { retirePending, retention, now: at });
  return {
    validation: 'selection-only',
    pendingOperations: sel.pendingBefore,
    archivable: sel.archiveOps.length,
    eligiblePending: sel.retireOps.length,
    deindexOnly: sel.deindexed.length,
    held: sel.held.length,
    kept: sel.kept.length,
  };
}

// --- Derived-artifact GC (task 290) -----------------------------------
// The records journal itself has NO garbage collection: retention can
// only delay intact archival (task 444) and the purge bands govern
// derived plugin telemetry only (task 427). What DOES accumulate without
// a written policy is derived local state, and that — only that — is
// what this pass may delete, under the closed `derivedGc` block of
// operation-limits.json (policy.mjs, same loader lane as 444):
//   structureCache — <state>/cache/{structure-index,structure-status,
//     catalog-fingerprint}.json: regenerable caches (a miss re-derives).
//   siemExport — <state>/integrity/siem-<from>-<to>-<digest16>.jsonl|cef:
//     export copies re-emittable from the intact journal at any time.
//   orphanTemp — harness staging temps left by interrupted writes
//     (journal `.head-*.tmp` / `.intent-*.tmp`, `*.upd-*.tmp`,
//     `.scopegrain-tmp-*`, `<file>.tmp-<pid>`, `<file>.compacting`) as
//     direct children of the journal base, cache or integrity dirs.
// A null TTL disables its class entirely (the default: nothing is ever
// deleted). Eligibility is mtime age against the injected `now`; a
// future-dated mtime (clock skew) is never eligible — hardening only.
// Records are unreachable by construction: operations/, archive/,
// snapshots/, outbox/, legal-holds/, checkpoints and signing keys are
// never enumerated, and no directory is ever removed. An orphan intent
// temp naming an operation with a legal-hold file present is skipped
// outright: GC never touches anything belonging to a held operation.
// The policy is validated BEFORE the workspace read, the lock or any
// enumeration, so a malformed block fails typed (POLICY_MALFORMED)
// with zero effects. Apply re-plans under the journal lock and
// revalidates each file (regular file, unchanged mtime/size) right
// before unlinking; a file that changed since the plan is reported in
// `failed`, never half-deleted.
const GC_DAY_MS = 86400000;
const DERIVED_CACHE_NAMES = new Set([
  'structure-index.json', 'structure-status.json', 'catalog-fingerprint.json',
]);
const SIEM_EXPORT_NAME = /^siem-\d+-\d+-[0-9a-f]{16}\.(?:jsonl|cef)$/;
const ORPHAN_TEMP_NAME = new RegExp('^(?:'
  + '\\.(?:head|intent)-[^/]+\\.tmp'
  + '|.*\\.upd-[0-9a-f-]+\\.tmp'
  + '|.*\\.scopegrain-tmp-\\d+-[0-9a-f-]+\\.tmp'
  + '|.*\\.tmp-\\d+(?:-[0-9a-f]+)?'
  + '|.*\\.compacting)$');
const INTENT_TEMP_OPERATION = /^\.intent-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-/;

function derivedGcPolicy() {
  return validateDerivedGcPolicy(loadLimits().derivedGc);
}

function gcEligible(stat, ttlDays, nowMs) {
  if (ttlDays === null) return false;
  return stat.mtimeMs <= nowMs - ttlDays * GC_DAY_MS;
}

function gcScan(root, relDir, ttlDays, nowMs, nameEligible) {
  if (ttlDays === null) return [];
  const absDir = resolveInside(root, relDir, 'derived GC path');
  const dirStat = lstatOrNull(absDir);
  if (!dirStat || !dirStat.isDirectory()) return [];
  const found = [];
  for (const entry of readDirBounded(absDir, 10000).entries) {
    if (!nameEligible(entry.name)) continue;
    const stat = lstatOrNull(path.join(absDir, entry.name));
    // Regular files only: symlinks, directories and special files are
    // foreign territory for GC, never followed or removed.
    if (!stat || !stat.isFile()) continue;
    if (!gcEligible(stat, ttlDays, nowMs)) continue;
    found.push({ rel: `${relDir}/${entry.name}`, bytes: stat.size,
      mtimeMs: stat.mtimeMs });
  }
  found.sort((x, y) => (x.rel < y.rel ? -1 : x.rel > y.rel ? 1 : 0));
  return found;
}

function derivedGcPlan(root, stateRel, policy, nowMs) {
  const cacheRel = `${stateRel}/cache`;
  const integrityRel = `${stateRel}/integrity`;
  const journalRel = `${stateRel}/journal`;
  // An orphan intent temp of an operation with a legal-hold file
  // present is never eligible, whatever its age: the hold freezes
  // everything belonging to that operation. Presence of the file is
  // enough to skip (a malformed hold still freezes — fail closed).
  const holdFrozenTemp = (name) => {
    const match = INTENT_TEMP_OPERATION.exec(name);
    if (!match) return false;
    const holdAbs = resolveInside(root,
      `${journalRel}/legal-holds/${match[1]}.json`, 'derived GC path');
    return lstatOrNull(holdAbs) !== null;
  };
  const tempName = (name) => ORPHAN_TEMP_NAME.test(name) && !holdFrozenTemp(name);
  return {
    structureCache: gcScan(root, cacheRel, policy.structureCacheTtlDays,
      nowMs, (name) => DERIVED_CACHE_NAMES.has(name)),
    siemExport: gcScan(root, integrityRel, policy.siemExportTtlDays,
      nowMs, (name) => SIEM_EXPORT_NAME.test(name)),
    orphanTemp: [
      ...gcScan(root, journalRel, policy.orphanTempTtlDays, nowMs, tempName),
      ...gcScan(root, cacheRel, policy.orphanTempTtlDays, nowMs, tempName),
      ...gcScan(root, integrityRel, policy.orphanTempTtlDays, nowMs, tempName),
    ].sort((x, y) => (x.rel < y.rel ? -1 : x.rel > y.rel ? 1 : 0)),
  };
}

function deleteDerivedFile(root, item) {
  const abs = resolveInside(root, item.rel, 'derived GC path');
  const stat = lstatOrNull(abs);
  if (!stat || !stat.isFile() || stat.mtimeMs !== item.mtimeMs
      || stat.size !== item.bytes) {
    return { rel: item.rel, code: 'GC_RACE' };
  }
  try {
    fs.unlinkSync(abs);
  } catch (e) {
    return { rel: item.rel, code: (e && e.code) || 'GC_FAILED' };
  }
  return null;
}

function emptyGcLists() {
  return { structureCache: [], siemExport: [], orphanTemp: [] };
}

// Read-only preview of a derived GC pass: the exact candidate set the
// apply path would delete at the same `now`, without the lock and
// without mutating anything. Counts are selections over current
// mtimes; apply re-plans under the lock before deleting.
export function previewDerivedGc(bound, { now = undefined } = {}) {
  const policy = derivedGcPolicy();
  const at = retentionNow(now);
  // Derived artifacts live under paths.state: plan against the
  // operational root (716), which is the project root when local.
  const { operationalRootAbs, stateRel } = resolveWorkspaceState(bound);
  return { applied: false,
    eligible: derivedGcPlan(operationalRootAbs, stateRel, policy, Date.parse(at)) };
}

// Derived GC apply (dry by default): without `apply` it returns the
// preview plan and deletes nothing. With `apply`, after re-validating
// the policy and re-planning under the journal lock, it unlinks only
// the listed regular files, each revalidated immediately before
// deletion. Deletions already performed are reported in `deleted`;
// per-file failures (changed since plan, unlink errors) are reported
// in `failed` with their code — never silently swallowed.
export function gcDerivedArtifacts(bound, { now = undefined,
    apply = false } = {}) {
  // Policy first: a malformed derivedGc block surfaces typed
  // (POLICY_MALFORMED) before the workspace read, the lock or any
  // deletion — invalid config has zero effects by construction.
  const policy = derivedGcPolicy();
  const at = retentionNow(now);
  const { operationalRootAbs, stateRel } = resolveWorkspaceState(bound);
  if (!apply) {
    return { applied: false,
      eligible: derivedGcPlan(operationalRootAbs, stateRel, policy, Date.parse(at)),
      deleted: emptyGcLists(), failed: [] };
  }
  assertOperationalWritable(bound);
  const loc = location(bound);
  const lock = acquire(loc);
  try {
    const plan = derivedGcPlan(operationalRootAbs, stateRel, policy, Date.parse(at));
    const deleted = emptyGcLists();
    const failed = [];
    for (const cls of ['structureCache', 'siemExport', 'orphanTemp']) {
      for (const item of plan[cls]) {
        const failure = deleteDerivedFile(operationalRootAbs, item);
        if (failure) failed.push(failure);
        else deleted[cls].push(item.rel);
      }
    }
    return { applied: true, eligible: plan, deleted, failed };
  } finally {
    release(loc, lock);
  }
}

// Compaction with full archival (owner decision 2026-11-20): terminal
// operations — committed with every event acked, or abandoned after
// recovery — move intact to archive/operations/ so operations/ stays
// bounded and provenance is never deleted. Pending, active, prepared
// and unacked operations are kept. Atomic rename keeps the move inside
// the same volume; snapshots stay shared and content-addressed.
// `retirePending` (owner decision 2026-12-11) is the explicit local
// retirement for committed-but-unprojected operations: they are archived
// whole (evidence kept) and their outbox entries removed, with receipts
// under archive/retirements/. Their VantaDB projection is deliberately
// dropped; a later sync cannot see them. Selection and validation happen
// BEFORE any mutation under the lock, and a later retire pass reconciles
// a partial earlier one (archived operations whose index survived, or
// whose receipt was lost), so the retirement is resumable after a crash.
// Operations committed while the project was not enrolled carry a
// validated no-projection marker instead of an outbox index and archive
// as ordinary terminals. Retention gates (task 444) run ahead of every
// branch in candidate selection: an operation under legal hold is never
// archived, retired or deindexed (reported in `held`), and a configured
// terminalOperationTtlDays keeps younger terminal operations live until
// they age past it. Both gates only delay the intact archival above;
// nothing is ever deleted by retention configuration.
export function compactJournal(bound, { retirePending = false,
    reason = null, now = undefined } = {}) {
  // Retention policy is read — and therefore validated — before the lock
  // and before any mutation: a malformed journalRetention block fails
  // typed (POLICY_MALFORMED) with zero journal effects. It is also read
  // before location(): the workspace read inside location() wraps
  // loadLimits() failures, which would mask the typed policy error.
  const retention = journalRetention();
  const at = retentionNow(now);
  const loc = location(bound);
  const policy = loadJournalPolicy();
  if (retirePending
      && (typeof reason !== 'string' || reason.trim() === '')) {
    throw err('INVALID_JOURNAL_INPUT',
      'reason must be a non-empty string when retiring pending operations');
  }
  if (!retirePending && reason !== null) {
    throw err('INVALID_JOURNAL_INPUT', 'reason requires retirePending');
  }
  assertOperationalWritable(bound);
  const lock = acquire(loc);
  try {
    resolveWorkspaceState(bound);
    const { archiveOps, retireOps, deindexed, kept, held, pendingBefore } =
      selectCompactionCandidates(loc, policy,
        { retirePending, retention, now: at });

    // Validate every retirement and deindex candidate before mutating:
    // index digest against the intent, scope authorization of every
    // event, and snapshot integrity — the same checks ack performs.
    const validateCandidate = (operationId, loaded, indexed) => {
      if (indexed) indexedOperation(loc, operationId, policy);
      for (const event of loaded.intent.events) {
        authorizeEvent(bound, event);
        verifiedSnapshot(loc, event);
      }
    };
    for (const candidate of retireOps) {
      validateCandidate(candidate.operationId, candidate.loaded,
        candidate.indexed);
    }
    for (const { operationId, deindex } of archiveOps) {
      if (deindex) {
        const loaded = operationOrResidue(loc, operationId, policy);
        if (loaded) validateCandidate(operationId, loaded, true);
      }
    }
    for (const operationId of deindexed) {
      const loaded = operationOrResidue(loc, operationId, policy);
      if (loaded) validateCandidate(operationId, loaded, true);
    }
    // Receipts are prevalidated: the builder itself now throws
    // DOCUMENT_TOO_LARGE for a single entry that cannot fit maxBytes
    // (task 330 contract), and this probe additionally remeasures with
    // jsonBytes — either way the failure lands before any mutation.
    const maxBytes = loadLimits().maxDocumentBytes;
    const receiptOps = retireOps.map((c) => ({
      operationId: c.operationId, intentDigest: c.loaded.intentDigest }));
    const estimateAfter = pendingBefore
      - retireOps.filter((c) => c.indexed).length
      - archiveOps.filter((o) => o.deindex).length
      - deindexed.length;
    if (receiptOps.length > 0) {
      const probe = buildRetirementReceipts({
        at: new Date().toISOString(), operations: receiptOps,
        reason: reason.trim(), pendingBefore,
        pendingAfter: estimateAfter, maxBytes });
      for (const receipt of probe) {
        if (Buffer.byteLength(jsonBytes(receipt), 'utf8') > maxBytes) {
          throw err('DOCUMENT_TOO_LARGE',
            'a single retirement receipt entry exceeds the document limit');
        }
      }
    }

    // Mutate. A crash here is resumable by the next retire pass (the
    // selection reconciles archived operations), never by hand.
    const archived = [];
    const retired = [];
    ensureDir(loc, sub(loc, 'archive/operations'));
    for (const { operationId, deindex } of archiveOps) {
      renameInsideVerified(rootFor(loc, sub(loc, `archive/operations/${operationId}`)),
        absolute(loc, sub(loc, `operations/${operationId}`)),
        absolute(loc, sub(loc, `archive/operations/${operationId}`)));
      if (deindex) unlinkOutboxIndex(loc, operationId);
      archived.push(operationId);
    }
    for (const operationId of deindexed) {
      unlinkOutboxIndex(loc, operationId);
    }
    for (const candidate of retireOps) {
      if (!candidate.fromArchive) {
        renameInsideVerified(rootFor(loc, sub(loc, `archive/operations/${candidate.operationId}`)),
          absolute(loc, sub(loc, `operations/${candidate.operationId}`)),
          absolute(loc, sub(loc, `archive/operations/${candidate.operationId}`)));
      }
      if (candidate.indexed) {
        unlinkOutboxIndex(loc, candidate.operationId);
      }
      retired.push(candidate.operationId);
    }
    syncDir(absolute(loc, sub(loc, 'operations')));
    syncDir(absolute(loc, sub(loc, 'archive/operations')));
    syncDir(absolute(loc, sub(loc, 'outbox')));

    let receiptsWritten = 0;
    if (receiptOps.length > 0) {
      const pendingAfter = outbox(loc, policy,
        { failAtCapacity: false }).length;
      const receipts = buildRetirementReceipts({
        at: new Date().toISOString(), operations: receiptOps,
        reason: reason.trim(), pendingBefore, pendingAfter, maxBytes });
      ensureDir(loc, sub(loc, 'archive/retirements'));
      for (const receipt of receipts) {
        const bytes = jsonBytes(receipt);
        let written = false;
        for (let attempt = 0; attempt < 8 && !written; attempt += 1) {
          const name = `${receipt.at.replace(/[:.]/g, '-')}`
            + `-b${receipt.batch}of${receipt.batches}`
            + `-${crypto.randomBytes(4).toString('hex')}.json`;
          try {
            writeNew(loc, sub(loc, `archive/retirements/${name}`), bytes);
            written = true;
          } catch (e) {
            if (!e || e.code !== 'EEXIST') throw e;
          }
        }
        if (!written) {
          throw err('JOURNAL_INTERNAL',
            'could not allocate a retirement receipt name');
        }
        receiptsWritten += 1;
      }
    }
    // Self-heals any counter drift; the pending set itself is unchanged.
    const current = readHead(loc);
    atomicHead(loc, { schemaVersion: 1, lastSequence: current.lastSequence,
      activeOperation: current.activeOperation,
      pendingOperations: outbox(loc, policy, { failAtCapacity: false }).length,
      chainHead: chainBase(loc, current) });
    return { archived, kept, held, retired, deindexed, receiptsWritten,
      archivedCount: archived.length };
  } finally {
    release(loc, lock);
  }
}

export function ackJournalEvent(bound, operationId, eventId, evidence) {
  const loc = location(bound);
  const policy = loadJournalPolicy();
  let loaded = operation(loc, operationId, policy);
  let event = selectEvent(loaded, eventId);
  authorizeEvent(bound, event);
  validateEvidence(evidence, event, 'INVALID_JOURNAL_INPUT', false);
  if (loaded.state !== 'committed') throw err('JOURNAL_NOT_COMMITTED', 'operation is not committed');
  verifiedSnapshot(loc, event);
  const lock = acquire(loc);
  try {
    assertOperationalWritable(bound);
    loaded = operation(loc, operationId, policy);
    event = selectEvent(loaded, eventId);
    authorizeEvent(bound, event);
    validateEvidence(evidence, event, 'INVALID_JOURNAL_INPUT', false);
    if (loaded.state !== 'committed') throw err('JOURNAL_NOT_COMMITTED', 'operation is not committed');
    verifiedSnapshot(loc, event);
    const previous = readAck(loc, operationId, event);
    if (previous) {
      const same = { ...evidence, confirmedAt: previous.evidence.confirmedAt };
      if (canonicalDigest(same) !== canonicalDigest(previous.evidence)) {
        throw err('JOURNAL_ACK_CONFLICT', 'journal acknowledgement differs');
      }
    } else {
      validateEvidence(evidence, event, 'INVALID_JOURNAL_INPUT');
      const ack = { schemaVersion: 1, operationId, eventId, evidence: { ...evidence } };
      writeNew(loc, ackRel(loc, operationId, eventId), jsonBytes(ack));
    }
    if (loaded.intent.events.every((item) => readAck(loc, operationId, item))) {
      const indexRel = sub(loc, `outbox/${operationId}.json`);
      if (lstatOrNull(absolute(loc, indexRel))) {
        indexedOperation(loc, operationId, policy);
        fs.unlinkSync(absolute(loc, indexRel));
        const current = readHead(loc);
        atomicHead(loc, { schemaVersion: 1, lastSequence: current.lastSequence,
          activeOperation: current.activeOperation,
          pendingOperations: outbox(loc, policy,
            { failAtCapacity: false }).length,
          chainHead: chainBase(loc, current) });
      }
    }
  } finally {
    release(loc, lock);
  }
}

// Ingest secret scan (task 446): every byte about to become a journal
// snapshot — postimage content, update preimage — is screened with the
// shared catalog (core/secret-patterns.mjs) BEFORE any journal state
// is reserved. A hit rejects typed with the pattern TAG only (never
// the value) and persists nothing: no snapshot, no intent, no source
// file. The sole override is a registered waiver (below), whose
// receipt is written by persistIntent before the snapshots it covers.
// Content already in the journal is never rescanned retroactively.
function secretWaiverOption(options) {
  const opts = options ?? {};
  plain(opts, ['secretWaiver'], [], 'INVALID_JOURNAL_INPUT', 'journal options');
  if (!Object.hasOwn(opts, 'secretWaiver') || opts.secretWaiver === undefined) {
    return null;
  }
  const waiver = opts.secretWaiver;
  plain(waiver, ['owner', 'reference', 'reason'],
    ['owner', 'reference', 'reason'], 'INVALID_JOURNAL_INPUT', 'secret waiver');
  for (const key of ['owner', 'reference', 'reason']) {
    if (typeof waiver[key] !== 'string' || waiver[key].trim() === '') {
      throw err('INVALID_JOURNAL_INPUT',
        `secretWaiver.${key} must be a non-empty string`);
    }
    // The waiver fields themselves are persisted in the receipt, so
    // they pass the same catalog: a waiver cannot smuggle the secret
    // it waives into the audit trail.
    const tag = secretPatternTag(waiver[key]);
    if (tag) {
      throw err(SECRET_INGEST_CODE,
        `secretWaiver.${key} matched ${tag}; waiver fields are `
        + 'persisted and must not embed credential material');
    }
  }
  return { owner: waiver.owner, reference: waiver.reference,
    reason: waiver.reason };
}

function scanJournalContent(bytes, rel, record, waiver, kind = 'file content') {
  const tag = secretPatternTag(bytes.toString('utf8'), rel);
  if (tag && !waiver) {
    throw err(SECRET_INGEST_CODE,
      `journal change ${record} ${kind} '${rel}' matched ${tag}; `
      + 'blocked before persistence — remove and rotate the credential');
  }
  return tag;
}

// Validated waiver lookup for the egress projector: returns the
// receipt facts only when a well-formed receipt binds THIS event
// (eventId + sourceHash + sourceRel, postimage entry). Any absence
// or malformation is null — the caller fails closed and blocks.
export function readJournalSecretWaiver(bound, operationId, event) {
  try {
    if (!uuid(operationId) || !event || !uuid(event.eventId)) return null;
    authorizeEvent(bound, event);
    const loc = location(bound);
    const rel = sub(loc, `secret-waivers/${operationId}.json`);
    if (!lstatOrNull(absolute(loc, rel))) return null;
    const receipt = readJson(loc, rel, 'JOURNAL_MALFORMED');
    plain(receipt, WAIVER_RECEIPT_KEYS, WAIVER_RECEIPT_KEYS,
      'JOURNAL_MALFORMED', 'secret waiver receipt');
    if (receipt.schemaVersion !== 1 || receipt.operationId !== operationId
        || !time(receipt.waivedAt)
        || ['owner', 'reference', 'reason'].some((k) =>
          typeof receipt[k] !== 'string' || receipt[k].trim() === '')) {
      return null;
    }
    dense(receipt.events, 'JOURNAL_MALFORMED', 'secret waiver events');
    const entry = receipt.events.find((item) => {
      plain(item, WAIVER_EVENT_KEYS,
        ['eventId', 'sourceRel', 'sourceHash', 'pattern'],
        'JOURNAL_MALFORMED', 'secret waiver event');
      return item.preimage !== true
        && item.eventId === event.eventId
        && item.sourceHash === event.sourceHash
        && item.sourceRel === event.sourceRel
        && uuid(item.eventId) && hash(item.sourceHash)
        && typeof item.pattern === 'string'
        && /^secret-(?:pattern-\d{1,2}|filename)$/.test(item.pattern);
    });
    if (!entry) return null;
    return { owner: receipt.owner, reference: receipt.reference,
      reason: receipt.reason, waivedAt: receipt.waivedAt,
      pattern: entry.pattern };
  } catch { return null; }
}

function validateChanges(bound, changes, loc, policy, waiver = null) {
  dense(changes, 'INVALID_JOURNAL_INPUT', 'journal changes');
  if (changes.length > policy.maxOperationEvents) {
    throw err('INVALID_JOURNAL_INPUT', 'journal operation exceeds event limit');
  }
  const records = new Set();
  return changes.map((change) => {
    plain(change, CHANGE_KEYS, CHANGE_KEYS, 'INVALID_JOURNAL_INPUT', 'journal change');
    plain(change.file, ['rel', 'content'], ['rel', 'content'],
      'INVALID_JOURNAL_INPUT', 'journal file');
    if (typeof change.sourceKind !== 'string' || !KIND.test(change.sourceKind)
        || typeof change.recordId !== 'string' || !RECORD.test(change.recordId)
        || (change.sourceRevision !== null
          && (!Number.isSafeInteger(change.sourceRevision) || change.sourceRevision < 0))
        || (typeof change.file.content !== 'string' && !Buffer.isBuffer(change.file.content))) {
      throw err('INVALID_JOURNAL_INPUT', 'journal change has invalid fields');
    }
    dense(change.areaIds, 'INVALID_JOURNAL_INPUT', 'journal change areaIds',
      { allowEmpty: true });
    const ids = [...change.areaIds];
    const content = Buffer.from(change.file.content);
    if (content.length > loadLimits().maxDocumentBytes) {
      throw err('DOCUMENT_TOO_LARGE', 'journal source exceeds document limit');
    }
    const rel = validRel(change.file.rel, loc, 'INVALID_JOURNAL_INPUT');
    const record = `${change.sourceKind}/${change.recordId}`;
    if (records.has(record)) throw err('INVALID_JOURNAL_INPUT', 'duplicate journal record');
    records.add(record);
    scanJournalContent(content, rel, record, waiver);
    const scope = authorizeScope(bound, {
      workspaceId: bound.workspaceId, projectId: bound.projectId,
      repositoryId: bound.repositoryId, areaIds: ids,
    });
    return {
      sourceKind: change.sourceKind, recordId: change.recordId,
      sourceRevision: change.sourceRevision, areaIds: [...scope.areaIds],
      file: { rel, content },
    };
  });
}

function unchanged(planned) {
  return {
    status: 'unchanged', operationId: null, eventIds: [], journalState: 'none',
    pendingMemory: false, result: { created: 0, files: planned.map((file) => file.rel) },
    cause: null, warnings: [],
  };
}

function saveBlob(loc, digest, content) {
  const rel = sub(loc, `snapshots/${digest}.blob`);
  if (lstatOrNull(absolute(loc, rel))) {
    const bytes = readBytes(loc, rel, 'JOURNAL_SNAPSHOT_MISSING');
    if (digestBytes(bytes) !== digest || !bytes.equals(content)) {
      throw err('JOURNAL_SNAPSHOT_MISMATCH', 'existing snapshot differs');
    }
    return;
  }
  writeNew(loc, rel, content);
}

function saveSnapshot(loc, event, content) {
  saveBlob(loc, event.sourceHash, content);
}

function prepareIntent(bound, loc, candidates, head, identity = null) {
  const operationId = identity?.operationId ?? crypto.randomUUID();
  const createdAt = identity?.createdAt ?? new Date().toISOString();
  const events = candidates.map((candidate, index) => {
    const sourceHash = digestBytes(candidate.file.content);
    return {
      schemaVersion: 1, eventId: crypto.randomUUID(), operationId,
      journalSequence: head.lastSequence + index + 1,
      workspaceId: bound.workspaceId, projectId: bound.projectId,
      repositoryId: bound.repositoryId, areaIds: [...candidate.areaIds],
      sourceKind: candidate.sourceKind, recordId: candidate.recordId,
      sourceRevision: candidate.sourceRevision, sourceRel: candidate.file.rel,
      previousHash: candidate.previousHash ?? null, sourceHash,
      snapshotRef: sub(loc, `snapshots/${sourceHash}.blob`),
      operation: candidate.operation ?? 'create', createdAt,
    };
  });
  return { schemaVersion: 1, operationId, state: 'prepared', createdAt, events };
}

function pendingResult(intent, cause) {
  return {
    status: 'unconfirmed', operationId: intent.operationId,
    eventIds: intent.events.map((event) => event.eventId), journalState: 'prepared',
    pendingMemory: true, result: null, cause: toErrorPayload(cause), warnings: [],
  };
}

// Shared pre-condition for any journaled write under the lock: an
// inactive head, a pending outbox of only committed operations and no
// event sequence beyond the head.
function writableJournal(loc, policy, { enqueue = true } = {}) {
  const head = readHead(loc);
  if (head.activeOperation !== null) {
    throw err('JOURNAL_RECOVERY_REQUIRED', 'journal has an active operation');
  }
  // Without projection enrollment there is nothing new to enqueue, so a
  // legacy-full outbox must not wedge local journaled writes; the pending
  // set is still validated below.
  const pending = outbox(loc, policy, { failAtCapacity: enqueue });
  for (const operationId of pending) {
    const loaded = indexedOperation(loc, operationId, policy);
    if (loaded.state !== 'committed') {
      throw err('JOURNAL_RECOVERY_REQUIRED', 'journal has an unconfirmed operation');
    }
    for (const event of loaded.intent.events) {
      if (event.journalSequence > head.lastSequence) {
        throw err('JOURNAL_MALFORMED', 'journal head precedes pending events');
      }
      readAck(loc, operationId, event);
    }
  }
  return { head, pending };
}

// Reserve the sequences in head, persist snapshots, intent and outbox in
// the fixed order. extraBlobs are additional content-addressed snapshot
// files (update pre-images) written after the per-event post-images. The
// intent itself is staged fsync'd and published create-only in one atomic
// link step, so interruption can leave an owned orphan temp or no intent —
// never a partial intent.json at the final path.
// The head reservation stays FIRST on purpose: it allocates the sequence
// range under the lock, keeps "head exists before any history" true for
// readHead, and snapshots-before-intent preserves the invariant that a
// persisted intent implies complete snapshots. Writing the intent before
// the head would instead orphan an intent claiming sequences the head
// never reserved (and for a first operation a missing head with history
// is JOURNAL_MALFORMED). The remaining crash window - head reserved,
// intent absent - is resolved by missingIntentOperation on the
// 'abandon-prepared' recovery path, not by reordering.
function persistIntent(loc, intent, candidates, head, pendingBase, extraBlobs = [],
    enqueue = true, secretWaiver = null) {
  const intentBytes = jsonBytes(intent);
  const intentDigest = canonicalDigest(intent);
  const activeOperation = { operationId: intent.operationId, intentDigest };
  // The chain moves in the same atomic write that reserves the sequence
  // range: the reserved head seals this intent's events. If the process
  // dies before intent.json lands, the abandon-prepared recovery
  // recomputes the chain over persisted intents and drops the phantom
  // events — a signed checkpoint can never seal them because emission
  // requires a quiescent head.
  let chainHead = chainBase(loc, head);
  for (const event of intent.events) {
    chainHead = journalChainFold(chainHead, event);
  }
  const reserved = { schemaVersion: 1,
    lastSequence: head.lastSequence + candidates.length, activeOperation,
    // The outbox index for this operation is written below (only when the
    // project projects to VantaDB); the counter anticipates it so a crash
    // mid-window only ever overcounts.
    pendingOperations: pendingBase + (enqueue ? 1 : 0), chainHead };
  if (secretWaiver) {
    // Registered-waiver receipt, written before the head reservation
    // and the snapshots it covers: tags + digests only, never bytes.
    // Written only when the waiver actually covered a hit.
    const waivedEvents = [];
    candidates.forEach((candidate, i) => {
      const tag = secretPatternTag(
        candidate.file.content.toString('utf8'), candidate.file.rel);
      if (tag) waivedEvents.push({ eventId: intent.events[i].eventId,
        sourceRel: candidate.file.rel,
        sourceHash: intent.events[i].sourceHash, pattern: tag });
    });
    extraBlobs.forEach((blob, i) => {
      const tag = secretPatternTag(blob.bytes.toString('utf8'),
        intent.events[i].sourceRel);
      if (tag) waivedEvents.push({ eventId: intent.events[i].eventId,
        sourceRel: intent.events[i].sourceRel, sourceHash: blob.hash,
        pattern: tag, preimage: true });
    });
    if (waivedEvents.length) {
      writeNew(loc, sub(loc, `secret-waivers/${intent.operationId}.json`),
        jsonBytes({ schemaVersion: 1, operationId: intent.operationId,
          waivedAt: intent.createdAt, ...secretWaiver,
          events: waivedEvents }));
    }
  }
  atomicHead(loc, reserved);
  for (let i = 0; i < candidates.length; i += 1) {
    saveSnapshot(loc, intent.events[i], candidates[i].file.content);
  }
  for (const blob of extraBlobs) {
    saveBlob(loc, blob.hash, blob.bytes);
  }
  writeNewIntent(loc, intent.operationId, intentBytes);
  if (enqueue) {
    writeNew(loc, sub(loc, `outbox/${intent.operationId}.json`),
      jsonBytes({ schemaVersion: 1, operationId: intent.operationId, intentDigest }));
  } else {
    // No-projection marker: distinguishes "never enqueued by design" from a
    // lost outbox index, so compaction can archive these operations as
    // ordinary terminals instead of preserving them forever.
    writeNew(loc, sub(loc, `operations/${intent.operationId}/no-projection.json`),
      jsonBytes({ schemaVersion: 1, operationId: intent.operationId,
        intentDigest, reason: 'not-enrolled' }));
  }
  return { intentDigest, reserved };
}

// Commit marker, confirmation state and head-pointer cleanup shared by
// create and update application tails. When the journal is armed (a
// signing key exists under <paths.state>/integrity) each committed head
// is also sealed into checkpoints.jsonl — the design's per-commit
// checkpoint cadence. The seal itself resolves under the operational
// root (task 718: checkpoints.mjs projectPaths follows
// operationalRootAbs, so an armed journal sealed from here writes keys,
// checkpoints and rotations under the global subtree when arbitrated
// global, exactly where this head was committed); under a diverged or
// malformed arbitration its write guard throws before writing. A failed
// seal never fails the commit: it lands in warnings like any other
// post-commit degradation.
function finalizeOperation(bound, loc, intent, intentDigest, reserved, result) {
  try {
    writeNew(loc, sub(loc, `operations/${intent.operationId}/commit.json`),
      jsonBytes({ schemaVersion: 1, operationId: intent.operationId, intentDigest,
        state: 'committed', confirmedAt: new Date().toISOString() }));
  } catch (e) {
    result.cause = toErrorPayload(e);
    return result;
  }
  result.journalState = 'confirmed';
  let cleared = false;
  try {
    const current = readHead(loc);
    if (current.lastSequence !== reserved.lastSequence
        || current.activeOperation?.operationId !== intent.operationId
        || current.activeOperation?.intentDigest !== intentDigest) {
      throw err('JOURNAL_RECOVERY_REQUIRED', 'journal active pointer changed');
    }
    atomicHead(loc, { schemaVersion: 1, lastSequence: current.lastSequence,
      activeOperation: null,
      pendingOperations: outbox(loc, loadJournalPolicy(),
        { failAtCapacity: false }).length,
      chainHead: chainBase(loc, current) });
    cleared = true;
  } catch {
    result.warnings.push(toErrorPayload(err('JOURNAL_RECOVERY_REQUIRED',
      'committed operation requires journal head recovery')));
  }
  if (cleared) {
    try {
      maybeEmitCheckpoint(bound);
    } catch (e) {
      result.warnings.push(toErrorPayload(e));
    }
  }
  return result;
}

function lockedCreation(bound, changes, loc, policy, identity = null,
    secretWaiver = null) {
  assertOperationalWritable(bound);
  const enqueue = workspaceProjectionEnrolled(bound);
  const { head, pending } = writableJournal(loc, policy, { enqueue });
  const planned = preflightRecords(loc, changes.map((change) => change.file));
  const candidates = changes.filter((_, index) => planned[index].action === 'create');
  if (identity && candidates.length !== changes.length) {
    throw err('JOURNAL_SOURCE_CONFLICT', 'record creation requires all-new sources');
  }
  if (!candidates.length) return unchanged(planned);
  if (enqueue && pending.length >= policy.maxPendingOperations) {
    throw err('JOURNAL_CAPACITY', 'journal pending capacity reached');
  }
  if (head.lastSequence > Number.MAX_SAFE_INTEGER - candidates.length) {
    throw err('JOURNAL_SEQUENCE_EXHAUSTED', 'journal sequence exhausted');
  }
  const intent = prepareIntent(bound, loc, candidates, head, identity);
  validateIntent(intent, intent.operationId, loc, policy);
  const { intentDigest, reserved } = persistIntent(loc, intent, candidates, head,
    pending.length, [], enqueue, secretWaiver);
  resolveWorkspaceState(bound);
  let applied;
  try {
    applied = applyRecords(loc, candidates.map((candidate) => candidate.file));
  } catch (e) {
    return pendingResult(intent, e);
  }
  if (applied.created !== candidates.length) {
    return pendingResult(intent,
      err('JOURNAL_SOURCE_UNCONFIRMED', 'not every prepared source was created'));
  }
  return finalizeOperation(bound, loc, intent, intentDigest, reserved, {
    status: 'committed', operationId: intent.operationId,
    eventIds: intent.events.map((event) => event.eventId),
    journalState: 'pending-finalization', pendingMemory: true,
    result: applied, cause: null, warnings: [],
  });
}

function applyCreation(bound, validated, loc, policy, identity = null,
    secretWaiver = null) {
  const lock = acquire(loc);
  let result;
  let failure;
  try {
    result = lockedCreation(bound, validated, loc, policy, identity,
      secretWaiver);
  } catch (e) {
    failure = e;
  } finally {
    try {
      release(loc, lock);
    } catch (e) {
      if (result) result.warnings.push(toErrorPayload(e));
      else if (!failure) failure = e;
    }
  }
  if (failure) throw failure;
  return result;
}

export function applyJournaledCreation(bound, changes, options = {}) {
  const secretWaiver = secretWaiverOption(options);
  const loc = location(bound);
  const policy = loadJournalPolicy();
  const validated = validateChanges(bound, changes, loc, policy, secretWaiver);
  const initial = preflightRecords(loc, validated.map((change) => change.file));
  if (initial.every((file) => file.action === 'noop')) return unchanged(initial);
  const initialCreates = validated.filter((_, index) => initial[index].action === 'create');
  return applyCreation(bound, initialCreates, loc, policy, null, secretWaiver);
}

// Internal seam for typed adapters: the kernel generates the operation
// identity once, hands a frozen copy to the trusted synchronous callback
// and validates whatever it returns like any other change set. Every
// proposed source must be new — an existing matching file is a conflict,
// never adoption of foreign bytes.
export function applyJournaledRecordCreation(bound, createChanges, options = {}) {
  if (typeof createChanges !== 'function') {
    throw err('INVALID_JOURNAL_INPUT', 'record creation requires a callback');
  }
  const secretWaiver = secretWaiverOption(options);
  const identity = Object.freeze({
    operationId: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
  });
  const loc = location(bound);
  const policy = loadJournalPolicy();
  const validated = validateChanges(bound, createChanges(identity), loc, policy,
    secretWaiver);
  const initial = preflightRecords(loc, validated.map((change) => change.file));
  if (!initial.every((file) => file.action === 'create')) {
    throw err('JOURNAL_SOURCE_CONFLICT', 'record creation requires all-new sources');
  }
  return applyCreation(bound, validated, loc, policy, identity, secretWaiver);
}

// Bounded read of a CAS update target: the path must resolve to an
// existing regular non-link file whose bytes hash to the declared
// previousHash. Any drift, absence or exotic entry is a conflict - the
// caller's view of the world is wrong, never silently reconciled.
function readCasSource(loc, change) {
  const abs = absolute(loc, change.file.rel);
  const stat = lstatOrNull(abs);
  if (!stat || stat.isSymbolicLink() || !stat.isFile()) {
    throw err('JOURNAL_SOURCE_CONFLICT',
      `update source is missing or not a regular file: ${change.file.rel}`);
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE',
      `update source exceeds document limit: ${change.file.rel}`);
  }
  if (digestBytes(limited.content) !== change.previousHash) {
    throw err('JOURNAL_SOURCE_CONFLICT',
      `update source differs from previousHash: ${change.file.rel}`);
  }
  return limited.content;
}

function validateUpdateChanges(bound, changes, loc, policy, waiver = null) {
  dense(changes, 'INVALID_JOURNAL_INPUT', 'journal changes');
  if (changes.length > policy.maxOperationEvents) {
    throw err('INVALID_JOURNAL_INPUT', 'journal operation exceeds event limit');
  }
  const records = new Set();
  const paths = [];
  return changes.map((change) => {
    validateUpdateChange(change, 'INVALID_JOURNAL_INPUT', 'journal change');
    const content = Buffer.from(change.file.content);
    if (content.length > loadLimits().maxDocumentBytes) {
      throw err('DOCUMENT_TOO_LARGE', 'journal source exceeds document limit');
    }
    const rel = validRel(change.file.rel, loc, 'INVALID_JOURNAL_INPUT');
    // Equal or ancestor/descendant target paths collide: detected here as
    // caller input (INVALID_JOURNAL_INPUT), never later as stored-intent
    // corruption (JOURNAL_MALFORMED) — R-04.
    if (paths.some((other) =>
      isSameOrAncestor(other, rel) || isSameOrAncestor(rel, other))) {
      throw err('INVALID_JOURNAL_INPUT',
        `journal change paths collide: ${rel}`);
    }
    paths.push(rel);
    const record = `${change.sourceKind}/${change.recordId}`;
    if (records.has(record)) {
      throw err('INVALID_JOURNAL_INPUT', 'duplicate journal record');
    }
    records.add(record);
    scanJournalContent(content, rel, record, waiver);
    const scope = authorizeScope(bound, {
      workspaceId: bound.workspaceId, projectId: bound.projectId,
      repositoryId: bound.repositoryId, areaIds: [...change.areaIds],
    });
    return {
      sourceKind: change.sourceKind, recordId: change.recordId,
      sourceRevision: change.sourceRevision, previousHash: change.previousHash,
      areaIds: [...scope.areaIds], file: { rel, content }, operation: 'update',
    };
  });
}

function unchangedUpdate(changes) {
  return {
    status: 'unchanged', operationId: null, eventIds: [], journalState: 'none',
    pendingMemory: false,
    result: { updated: 0, files: changes.map((change) => change.file.rel) },
    cause: null, warnings: [],
  };
}

// fsync'd exclusive temp write next to the update target so the rename
// stays on the same volume. A failed write removes only our own temp.
function stageUpdate(abs, content) {
  const tmp = `${abs}.upd-${crypto.randomUUID()}.tmp`;
  const fd = fs.openSync(tmp, 'wx');
  let closed = false;
  try {
    const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.writeSync(fd, bytes, offset, bytes.length - offset, offset);
      if (count <= 0) {
        throw err('WRITE_FAILED', `update temp write made no progress: ${tmp}`);
      }
      offset += count;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    closed = true;
    return tmp;
  } catch (e) {
    if (!closed) {
      try { fs.closeSync(fd); } catch { /* descriptor may already be closed */ }
    }
    try { fs.unlinkSync(tmp); } catch { /* best effort: our own temp only */ }
    throw e;
  }
}

// Two-phase apply: stage every new-content temp, re-verify the CAS on
// ALL targets so no rename happens while any source drifted, rename all,
// then post-verify each target's bytes. If a rename fails after earlier
// targets were already renamed (EPERM/EBUSY/EIO, task bb9345a6/R-01), the
// applied targets are restored from the verified pre-images before the
// failure is surfaced, so an owned source+sidecar pair is never left
// split; the caller still turns the throw into an unconfirmed op.
function applyUpdates(loc, changes) {
  const staged = [];
  try {
    for (const change of changes) {
      const abs = absolute(loc, change.file.rel);
      staged.push({
        abs, tmp: stageUpdate(abs, change.file.content), change,
        preimage: null, renamed: false,
      });
    }
    for (const item of staged) item.preimage = readCasSource(loc, item.change);
    for (let index = 0; index < staged.length; index += 1) {
      const item = staged[index];
      try {
        renameInsideVerified(rootFor(loc, item.change.file.rel), item.tmp, item.abs);
        item.tmp = null;
        item.renamed = true;
      } catch (renameError) {
        const rollbackFailures = [];
        for (let back = index - 1; back >= 0; back -= 1) {
          const done = staged[back];
          if (!done.renamed) continue;
          let restoreTmp = null;
          try {
            // Cooperative rollback: only restore a target that still holds
            // the bytes this operation renamed in. Foreign bytes written in
            // the window are never clobbered; they become a reconciliation
            // failure instead.
            const current = readFileLimited(done.abs,
              loadLimits().maxDocumentBytes);
            if (current.exceeded
                || !current.content.equals(done.change.file.content)) {
              rollbackFailures.push(`${done.change.file.rel}: `
                + 'target changed after rename; refusing to overwrite foreign bytes');
              continue;
            }
            restoreTmp = stageUpdate(done.abs, done.preimage);
            renameInsideVerified(rootFor(loc, done.change.file.rel),
              restoreTmp, done.abs);
            restoreTmp = null;
            done.renamed = false;
          } catch (restoreError) {
            if (restoreTmp) removeIfExists(restoreTmp);
            rollbackFailures.push(`${done.change.file.rel}: `
              + `${restoreError?.code ?? restoreError?.message ?? restoreError}`);
          }
        }
        if (rollbackFailures.length > 0) {
          throw err('WRITE_FAILED',
            `update rename failed (${renameError?.code ?? renameError?.message ?? renameError}) `
            + `and rollback could not restore ${rollbackFailures.join('; ')}; `
            + 'reconcile the targets from the pre-image snapshots during recovery');
        }
        throw renameError;
      }
    }
    let updated = 0;
    for (const item of staged) {
      const current = readFileLimited(item.abs, loadLimits().maxDocumentBytes);
      if (!current.exceeded && current.content.equals(item.change.file.content)) {
        updated += 1;
      }
    }
    return { updated, files: changes.map((change) => change.file.rel) };
  } finally {
    for (const item of staged) {
      if (item.tmp) removeIfExists(item.tmp);
    }
  }
}

function lockedUpdate(bound, changes, loc, policy, identity,
    secretWaiver = null) {
  assertOperationalWritable(bound);
  const enqueue = workspaceProjectionEnrolled(bound);
  const { head, pending } = writableJournal(loc, policy, { enqueue });
  // Authoritative CAS under the journal lock, BEFORE any sequence is
  // reserved: a stale view is a clean conflict, never a consumed intent.
  const preimages = changes.map((change) => readCasSource(loc, change));
  // Preimages become journal snapshots in this same persist: screen
  // them under the lock, still before any sequence is reserved.
  preimages.forEach((bytes, i) => scanJournalContent(bytes,
    changes[i].file.rel,
    `${changes[i].sourceKind}/${changes[i].recordId}`,
    secretWaiver, 'preimage'));
  if (enqueue && pending.length >= policy.maxPendingOperations) {
    throw err('JOURNAL_CAPACITY', 'journal pending capacity reached');
  }
  if (head.lastSequence > Number.MAX_SAFE_INTEGER - changes.length) {
    throw err('JOURNAL_SEQUENCE_EXHAUSTED', 'journal sequence exhausted');
  }
  const intent = prepareIntent(bound, loc, changes, head, identity);
  validateIntent(intent, intent.operationId, loc, policy);
  const { intentDigest, reserved } = persistIntent(loc, intent, changes, head,
    pending.length, changes.map((change, index) => ({
      hash: change.previousHash, bytes: preimages[index],
    })), enqueue, secretWaiver);
  resolveWorkspaceState(bound);
  let applied;
  try {
    applied = applyUpdates(loc, changes);
  } catch (e) {
    return pendingResult(intent, e);
  }
  if (applied.updated !== changes.length) {
    return pendingResult(intent,
      err('JOURNAL_SOURCE_UNCONFIRMED', 'not every prepared update was applied'));
  }
  return finalizeOperation(bound, loc, intent, intentDigest, reserved, {
    status: 'committed', operationId: intent.operationId,
    eventIds: intent.events.map((event) => event.eventId),
    journalState: 'pending-finalization', pendingMemory: true,
    result: applied, cause: null, warnings: [],
  });
}

function applyUpdate(bound, validated, loc, policy, identity,
    secretWaiver = null) {
  const lock = acquire(loc);
  let result;
  let failure;
  try {
    result = lockedUpdate(bound, validated, loc, policy, identity,
      secretWaiver);
  } catch (e) {
    failure = e;
  } finally {
    try {
      release(loc, lock);
    } catch (e) {
      if (result) result.warnings.push(toErrorPayload(e));
      else if (!failure) failure = e;
    }
  }
  if (failure) throw failure;
  return result;
}

// Internal seam for typed adapters updating mutable records: the kernel
// generates the operation identity once, hands a frozen copy to the
// trusted synchronous callback and validates whatever it returns as
// update changes. Every proposed source must exist, be a regular file
// and hash to the declared previousHash - the compare-and-swap is
// checked before any reservation and again under the journal lock, then
// applied by temp+rename. A CAS mismatch, missing source or non-regular
// target fails closed before any journal state is reserved; apply-phase
// failures preserve the unconfirmed/prepared receipt exactly like create
// failures. The CAS is cooperative: writers outside the journal can
// still interleave, and the declared sourceRevision is provenance
// metadata the kernel does not verify against prior operations.
export function applyJournaledRecordUpdate(bound, updateChanges, options = {}) {
  if (typeof updateChanges !== 'function') {
    throw err('INVALID_JOURNAL_INPUT', 'record update requires a callback');
  }
  const secretWaiver = secretWaiverOption(options);
  const identity = Object.freeze({
    operationId: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
  });
  const loc = location(bound);
  const policy = loadJournalPolicy();
  const validated = validateUpdateChanges(bound, updateChanges(identity), loc,
    policy, secretWaiver);
  const current = validated.map((change) => readCasSource(loc, change));
  const candidates = validated.filter((_, index) =>
    !current[index].equals(validated[index].file.content));
  if (!candidates.length) return unchangedUpdate(validated);
  return applyUpdate(bound, candidates, loc, policy, identity, secretWaiver);
}

// chainHead on recovery head writes. A missing intent means the head
// reserved (and folded) events that never reached the disk; the chain
// must be recomputed over persisted intents so the abandoned phantom
// events leave the accumulator. Persisted intents — prepared or
// committed — are still on disk and stay folded.
function recoveryChain(data) {
  if (data.loaded.intent === null) {
    return recomputeChainHead(absolute(data.loc, data.loc.base));
  }
  return chainBase(data.loc, data.head);
}

function recoveryInput(operationId, options) {
  if (!uuid(operationId)) throw err('INVALID_JOURNAL_INPUT', 'operationId must be a UUID');
  const keys = ['action', 'expectedIntentDigest', 'reason'];
  plain(options, keys, keys, 'INVALID_JOURNAL_INPUT', 'recovery options');
  const input = { action: options.action, expectedIntentDigest: options.expectedIntentDigest,
    reason: options.reason };
  if (!['finalize-committed', 'abandon-prepared'].includes(input.action)
      || !hash(input.expectedIntentDigest)
      || typeof input.reason !== 'string' || input.reason.trim() === '') {
    throw err('INVALID_JOURNAL_INPUT', 'recovery options have invalid fields');
  }
  jsonBytes({ schemaVersion: 1, operationId, intentDigest: input.expectedIntentDigest,
    action: input.action, sourceOutcome: input.action === 'finalize-committed'
      ? 'committed' : 'unconfirmed', reason: input.reason,
    decidedAt: '2026-01-01T00:00:00.000Z' });
  return input;
}

// Resolve a wedged reservation: the head points at an operation whose
// intent.json was never persisted (crash inside persistIntent between the
// atomic head write and the intent write). Only 'abandon-prepared' may
// resolve it; every other action keeps failing closed with the original
// JOURNAL_NOT_FOUND. The caller proves knowledge of the reservation
// through expectedIntentDigest, verified against head.activeOperation -
// the reported digest is the reserved one, never fabricated intent data.
// Tolerance applies only to genuine absence: the operation directory must
// hold nothing but an optional matching abandon receipt (kept so a
// recovery that crashed after persisting its receipt stays resumable),
// and a present outbox index must match the same digest. A malformed,
// partial or contradictory artifact still fails closed.
function missingIntentOperation(loc, policy, operationId, input) {
  const base = sub(loc, `operations/${operationId}`);
  if (input.action !== 'abandon-prepared') {
    throw err('JOURNAL_NOT_FOUND', `journal file not found: ${base}/intent.json`);
  }
  let recovery = null;
  for (const entry of directory(loc, base, 8)) {
    if (entry.name === 'recovery.json' && entry.isFile()) {
      recovery = readJson(loc, `${base}/recovery.json`, 'JOURNAL_MALFORMED');
      validateRecovery(recovery, operationId, input.expectedIntentDigest, 'prepared');
      if (recovery.action !== input.action || recovery.reason !== input.reason) {
        throw err('JOURNAL_RECOVERY_CONFLICT', 'recovery decision differs from receipt');
      }
      continue;
    }
    throw err('JOURNAL_MALFORMED',
      `unexpected artifact without intent: ${base}/${entry.name}`);
  }
  const head = readHead(loc);
  if (head.activeOperation) {
    if (head.activeOperation.operationId !== operationId) {
      throw err('JOURNAL_RECOVERY_CONFLICT', 'another operation is active');
    }
    if (head.activeOperation.intentDigest !== input.expectedIntentDigest) {
      throw err('JOURNAL_RECOVERY_CONFLICT', 'expected intent digest differs');
    }
  } else if (!recovery) {
    throw err('JOURNAL_NOT_FOUND', `journal operation not found: ${operationId}`);
  }
  const indexRel = sub(loc, `outbox/${operationId}.json`);
  const hasIndex = Boolean(lstatOrNull(absolute(loc, indexRel)));
  if (hasIndex) {
    const index = readJson(loc, indexRel, 'JOURNAL_MALFORMED');
    plain(index, ['schemaVersion', 'operationId', 'intentDigest'],
      ['schemaVersion', 'operationId', 'intentDigest'], 'JOURNAL_MALFORMED', 'outbox index');
    if (index.schemaVersion !== 1 || index.operationId !== operationId
        || index.intentDigest !== input.expectedIntentDigest) {
      throw err('JOURNAL_MALFORMED', 'outbox index does not match reservation');
    }
  }
  const loaded = { intent: null, intentDigest: input.expectedIntentDigest,
    state: recovery ? 'abandoned' : 'missing', recovery };
  return { loc, loaded, head, pendingEventIds: [], indexRel, hasIndex, policy };
}

function recoveryData(bound, operationId, input) {
  const loc = location(bound);
  const policy = loadJournalPolicy();
  let loaded;
  try {
    loaded = operation(loc, operationId, policy);
  } catch (e) {
    if (e.code !== 'JOURNAL_NOT_FOUND') throw e;
    return missingIntentOperation(loc, policy, operationId, input);
  }
  for (const event of loaded.intent.events) authorizeEvent(bound, event);
  if (loaded.intentDigest !== input.expectedIntentDigest) {
    throw err('JOURNAL_RECOVERY_CONFLICT', 'expected intent digest differs');
  }
  if (loaded.recovery && (loaded.recovery.action !== input.action
      || loaded.recovery.reason !== input.reason
      || loaded.recovery.intentDigest !== input.expectedIntentDigest)) {
    throw err('JOURNAL_RECOVERY_CONFLICT', 'recovery decision differs from receipt');
  }
  const pendingEventIds = [];
  for (const event of loaded.intent.events) {
    verifiedSnapshot(loc, event);
    const ack = readAck(loc, operationId, event);
    if (ack && loaded.state !== 'committed') {
      throw err('JOURNAL_MALFORMED', 'uncommitted operation has an acknowledgement');
    }
    if (!ack && loaded.state === 'committed') pendingEventIds.push(event.eventId);
  }
  const head = readHead(loc);
  const lastSequence = loaded.intent.events.at(-1).journalSequence;
  if (head.lastSequence < lastSequence) {
    throw err('JOURNAL_MALFORMED', 'journal head precedes operation');
  }
  if (head.activeOperation) {
    if (head.activeOperation.operationId !== operationId) {
      throw err('JOURNAL_RECOVERY_CONFLICT', 'another operation is active');
    }
    if (head.activeOperation.intentDigest !== loaded.intentDigest
        || head.lastSequence !== lastSequence) {
      throw err('JOURNAL_MALFORMED', 'active operation does not match journal head');
    }
  }
  const indexRel = sub(loc, `outbox/${operationId}.json`);
  const hasIndex = Boolean(lstatOrNull(absolute(loc, indexRel)));
  if (hasIndex) indexedOperation(loc, operationId, policy);
  // A validated no-projection marker means this operation was never meant
  // to be projected: recovery finalizes it without (re)building an index
  // and without the pending-capacity gate.
  const noProjection = hasValidNoProjectionMarker(loc, operationId, loaded);
  if ((input.action === 'finalize-committed' && loaded.state !== 'committed')
      || (input.action === 'abandon-prepared' && loaded.state === 'committed')) {
    throw err('JOURNAL_RECOVERY_CONFLICT', 'recovery action does not match operation state');
  }
  if (input.action === 'finalize-committed' && pendingEventIds.length && !hasIndex
      && !noProjection
      && outbox(loc, policy).length >= policy.maxPendingOperations) {
    throw err('JOURNAL_CAPACITY', 'journal pending capacity reached');
  }
  return { loc, loaded, head, pendingEventIds, indexRel, hasIndex, noProjection, policy };
}

function recoveryResult(operationId, input, data, mode, recovery = data.loaded.recovery) {
  return {
    mode, operationId, intentDigest: data.loaded.intentDigest,
    action: input.action, reason: input.reason,
    state: mode === 'applied' && input.action === 'abandon-prepared'
      ? 'abandoned' : data.loaded.state,
    sourceOutcome: input.action === 'finalize-committed' ? 'committed' : 'unconfirmed',
    preservesSources: true, pendingEventIds: data.pendingEventIds, recovery, warnings: [],
  };
}

export function prepareJournalRecovery(bound, operationId, options) {
  const input = recoveryInput(operationId, options);
  const data = recoveryData(bound, operationId, input);
  return recoveryResult(operationId, input, data, 'dry-run');
}

export function recoverJournalOperation(bound, operationId, options) {
  const input = recoveryInput(operationId, options);
  const initial = recoveryData(bound, operationId, input);
  resolveWorkspaceState(bound);
  const lock = acquire(initial.loc);
  let result;
  let failure;
  try {
    assertOperationalWritable(bound);
    const data = recoveryData(bound, operationId, input);
    let receipt = data.loaded.recovery;
    if (!receipt) {
      receipt = { schemaVersion: 1, operationId, intentDigest: data.loaded.intentDigest,
        action: input.action, sourceOutcome: input.action === 'finalize-committed'
          ? 'committed' : 'unconfirmed', reason: input.reason, decidedAt: new Date().toISOString() };
      resolveWorkspaceState(bound);
      const receiptBase = data.loaded.intent === null
        ? `operations/${operationId}`
        : operationBase(data.loc, operationId);
      writeNew(data.loc, sub(data.loc, `${receiptBase}/recovery.json`),
        jsonBytes(receipt));
    }
    if (input.action === 'finalize-committed' && data.pendingEventIds.length && !data.hasIndex
        && !data.noProjection) {
      resolveWorkspaceState(bound);
      writeNew(data.loc, data.indexRel, jsonBytes({
        schemaVersion: 1, operationId, intentDigest: data.loaded.intentDigest,
      }));
    }
    if (data.head.activeOperation) {
      resolveWorkspaceState(bound);
      atomicHead(data.loc, { schemaVersion: 1, lastSequence: data.head.lastSequence,
        activeOperation: null,
        pendingOperations: outbox(data.loc, data.policy,
          { failAtCapacity: false }).length,
        chainHead: recoveryChain(data) });
    }
    if (data.hasIndex && (input.action === 'abandon-prepared' || !data.pendingEventIds.length)) {
      resolveWorkspaceState(bound);
      // A missing intent cannot be reloaded: recoveryData already
      // validated that index against the head reservation instead.
      if (data.loaded.intent) indexedOperation(data.loc, operationId, data.policy);
      fs.unlinkSync(absolute(data.loc, data.indexRel));
      atomicHead(data.loc, { schemaVersion: 1, lastSequence: data.head.lastSequence,
        activeOperation: null,
        pendingOperations: outbox(data.loc, data.policy,
          { failAtCapacity: false }).length,
        chainHead: recoveryChain(data) });
    }
    result = recoveryResult(operationId, input, data, 'applied', receipt);
  } catch (e) {
    failure = e;
  } finally {
    try {
      release(initial.loc, lock);
    } catch (e) {
      if (result) result.warnings.push(toErrorPayload(e));
      else if (!failure) failure = e;
    }
  }
  if (failure) throw failure;
  return result;
}

// Anchor export/verification lives in anchor.mjs; re-exported here so
// consumers never bypass the domain package boundary.
export {
  buildJournalAnchor, prepareJournalAnchorExport, writeJournalAnchorExport,
  verifyJournalAnchorArtifact,
} from './anchor.mjs';

// Pilot telemetry is a separate read model in telemetry.mjs; re-exported
// through the journal boundary so the CLI never imports package internals.
export {
  buildPilotTelemetry, preparePilotTelemetryExport, writePilotTelemetryExport,
  verifyPilotTelemetryArtifact,
} from './telemetry.mjs';

// SIEM audit export is a separate minimized read model in siem.mjs;
// re-exported through the journal boundary like the other read models.
export {
  buildJournalSiemExport, prepareJournalSiemExport, writeJournalSiemExport,
  verifyJournalSiemExport,
} from './siem.mjs';
