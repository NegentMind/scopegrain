// SPDX-License-Identifier: Apache-2.0
// Shared read-only ownership proof for typed stores. A current record is
// proven by its canonical sidecar, an authorized scope, a committed
// two-event create operation and immutable journal snapshots that match
// the present bytes. No listing, history fallback or plausible-file
// adoption. The descriptor is a trusted internal literal - never model or
// JSON input - that fixes the source kind, paths, domain labels and the
// caller's error codes.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { err } from './errors.mjs';
import { canonicalJSON } from './digests.mjs';
import {
  lstatOrNull, readFileLimited, removeIfExists, renameSyncWithRetry,
  writeFileExclusive,
} from './fsx.mjs';
import {
  assertOperationalWritable, mkdirpVerified, resolveInside,
  toCanonicalRelative,
} from './paths.mjs';
import { loadLimits } from './policy.mjs';
import { authorizeScope, resolveWorkspaceState } from './workspaces.mjs';
import { getJournalOperation, readJournalSnapshot } from './journal.mjs';
import {
  assertRecordObject, cloneRecordJSON, isRecordTime, isRecordUUID,
  validateRecordOwnership, validateRecordScope,
} from './record-ownership-data.mjs';
import { sameRecordLocator, sha256Hex } from './owned-chain.mjs';

function strictUtf8(bytes, code, label) {
  const text = bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(bytes)) {
    throw err(code, `stored ${label} is not roundtrippable UTF-8`);
  }
  return text;
}

// Bounded read of a current store file: the binding is revalidated before
// every read, plus containment, no link ancestors, regular file and the
// existing maxDocumentBytes. missing/nonRegular codes are descriptor-
// selected so source and sidecar keep distinct failure codes.
// Containment root per rel (723, same split as the journal kernel's
// rootFor in 716): files under paths.state resolve under the operational
// root (global subtree when arbitrated global); every other source file
// (tasks, decisions, artifacts, ...) stays in the project tree. Without
// an explicit home operationalRootAbs IS the project root, byte-identical.
function rootForRel(ws, rel) {
  return rel === ws.stateRel || rel.startsWith(`${ws.stateRel}/`)
    ? ws.operationalRootAbs : ws.projectRoot;
}

function readCurrent(bound, rel, nonRegularCode, descriptor) {
  const { codes, label } = descriptor;
  const ws = resolveWorkspaceState(bound);
  const abs = resolveInside(rootForRel(ws, rel), rel, `${label} file`);
  const st = lstatOrNull(abs);
  if (!st) throw err(codes.missing, `${label} file not found: ${rel}`);
  if (!st.isFile()) {
    throw err(nonRegularCode, `${label} file is not regular: ${rel}`);
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE', `${label} file exceeds limit: ${rel}`);
  }
  return limited.content;
}

function eventScope(event) {
  return { workspaceId: event.workspaceId, projectId: event.projectId,
    repositoryId: event.repositoryId, areaIds: event.areaIds };
}

// Current-record proof, in the fixed order:
// 1. bounded current sidecar read;
// 2. shape/expected-kind validation, exact id/path, scope authorization
//    BEFORE any record content is produced;
// 3. committed operation with exactly two create/revision0 events;
// 4. both immutable snapshots verified (sidecar bytes equal, source hash
//    equals the source event hash);
// 5. inspectSource parses COPIES of the snapshot/ownership into the typed
//    record;
// 6. revalidated current source read must equal the original snapshot.
export function readOwnedCreation(bound, descriptor, inspectSource) {
  const { sourceKind, recordId, sourceRel, ownershipRel, label, codes }
    = descriptor;
  const sidecarBytes = readCurrent(bound, ownershipRel, codes.malformed,
    descriptor);
  let parsed;
  try {
    parsed = JSON.parse(strictUtf8(sidecarBytes, codes.malformed, 'ownership'));
  } catch (e) {
    if (e.code === codes.malformed) throw e;
    throw err(codes.malformed, `${label} ownership is not JSON`);
  }
  const owned = validateRecordOwnership(parsed, sourceKind, {
    code: codes.malformed, label: `${label} ownership`,
    scopeLabel: `${label} scope`,
  });
  if (owned.recordId !== recordId
      || !sameRecordLocator(owned.sourceRel, sourceRel)) {
    throw err(codes.malformed, `${label} ownership does not name this record`);
  }
  // Grants are validated before any record content is produced.
  authorizeScope(bound, owned.scope);
  const loaded = getJournalOperation(bound, owned.operationId);
  if (loaded.state !== 'committed') {
    throw err(codes.notCommitted,
      `${label} owning operation is not committed`);
  }
  const events = loaded.intent.events;
  if (events.length !== 2) {
    throw err(codes.malformed, `${label} operation is not two events`);
  }
  const source = events.find((e) => e.sourceKind === sourceKind);
  const sidecar = events.find((e) => e.sourceKind === 'record-ownership');
  const scopeJson = canonicalJSON(owned.scope);
  if (!source || !sidecar
      || source.recordId !== recordId || sidecar.recordId !== recordId
      || source.sourceRevision !== 0 || sidecar.sourceRevision !== 0
      || source.operation !== 'create' || sidecar.operation !== 'create'
      || !sameRecordLocator(source.sourceRel, sourceRel)
      || !sameRecordLocator(sidecar.sourceRel, ownershipRel)
      || source.createdAt !== owned.createdAt
      || sidecar.createdAt !== owned.createdAt
      || loaded.intent.createdAt !== owned.createdAt
      || canonicalJSON(eventScope(source)) !== scopeJson
      || canonicalJSON(eventScope(sidecar)) !== scopeJson) {
    throw err(codes.malformed, `${label} operation does not prove this record`);
  }
  const sidecarSnapshot = readJournalSnapshot(bound, owned.operationId,
    sidecar.eventId);
  if (!sidecarSnapshot.equals(sidecarBytes)) {
    throw err(codes.malformed,
      `current ${label} ownership differs from its snapshot`);
  }
  if (owned.sourceHash !== source.sourceHash) {
    throw err(codes.malformed,
      `${label} ownership hash differs from the ${label} event`);
  }
  const sourceSnapshot = readJournalSnapshot(bound, owned.operationId,
    source.eventId);
  // Copies keep the proof bytes/metadata isolated from inspectSource.
  const record = inspectSource(Buffer.from(sourceSnapshot),
    cloneRecordJSON(owned));
  const current = readCurrent(bound, sourceRel, codes.sourceChanged,
    descriptor);
  if (!current.equals(sourceSnapshot)) {
    throw err(codes.sourceChanged,
      `current ${label} source differs from its snapshot`);
  }
  return { record, ownership: owned,
    locator: { operationId: owned.operationId, eventId: source.eventId },
    isCurrentSource: true, memoryConsulted: false };
}

// ---------------------------------------------------------------------------
// Derived reverse index over the ownership sidecars (task 291).
//
// Forward lookup was never the problem: readOwnedCreation reaches a record
// in O(1) sidecar path + O(1) journal operation by id. What no surface could
// answer without scanning every sidecar file (doctor/listStoreDir style) is
// the inverse direction: which artifact owns this recordId, which record an
// operationId created, which record references a given sourceRel. This
// index answers those from one derived file:
//
//   <paths.state>/record-ownership/.index.json
//   { schemaVersion: 1, members: [ { sourceKind, recordId, sourceRel,
//       sourceHash, operationId, sidecarRel, sidecarHash } ] }
//
// member.sidecarHash pins the exact sidecar bytes the member was projected
// from, so any later sidecar change is detected at read time. The index is
// NEVER a source of truth and NEVER a proof: readOwnedCreation remains the
// only ownership proof, and a lost/corrupt/diverged index is simply rebuilt
// from the sidecars (rebuild is deterministic: same sidecars -> same bytes).
// Reads never write. Rebuild publishes under a compare-and-swap on the
// previous index bytes (caller-expected hash plus a recheck at rename time
// via the fsx beforeRename verifier), so a refused publish has no effects.
export const RECORD_OWNERSHIP_INDEX_MISSING = 'RECORD_OWNERSHIP_INDEX_MISSING';
export const RECORD_OWNERSHIP_INDEX_MALFORMED =
  'RECORD_OWNERSHIP_INDEX_MALFORMED';
export const RECORD_OWNERSHIP_INDEX_DIVERGED =
  'RECORD_OWNERSHIP_INDEX_DIVERGED';
export const RECORD_OWNERSHIP_INDEX_STALE = 'RECORD_OWNERSHIP_INDEX_STALE';
const INDEX_INPUT = 'RECORD_OWNERSHIP_INDEX_INPUT';
const INDEX_NAME = '.index.json';
const INDEX_MEMBER_KEYS = ['sourceKind', 'recordId', 'sourceRel',
  'sourceHash', 'operationId', 'sidecarRel', 'sidecarHash'];
const INDEX_KIND_RE = /^[a-z][a-z0-9-]*$/;
const INDEX_HASH_RE = /^[0-9a-f]{64}$/;
const BASE_OWNERSHIP_KEYS = ['schemaVersion', 'sourceKind', 'recordId',
  'sourceRevision', 'sourceRel', 'sourceHash', 'operationId', 'scope',
  'createdAt'];
// Mutable chain kinds carry these extras; the index validates their shape
// only as far as projection needs and otherwise relies on the domain reader
// plus the pinned sidecarHash. A future kind with new fields fails this
// build closed (named below) instead of being silently misindexed.
const GENERIC_EXTRA_KEYS = ['chain', 'operations', 'updatedAt'];
const REV0_KINDS = ['capture', 'spec', 'design', 'report', 'note'];

function indexMalformed(message) {
  throw err(RECORD_OWNERSHIP_INDEX_MALFORMED, message);
}

function isIndexRecordId(value) {
  // Domain ids under this tree are UUIDs, except approval records whose id
  // is a sha256 digest (approvals.mjs validateApprovalOwnership).
  return isRecordUUID(value)
    || (typeof value === 'string' && INDEX_HASH_RE.test(value));
}

// Dense prototype-exact array (empty allowed: an empty tree indexes as an
// empty member list, unlike the chain indexes that must be non-empty).
function denseIndexArray(value, label) {
  if (!Array.isArray(value)
      || Object.getPrototypeOf(value) !== Array.prototype
      || Object.getOwnPropertySymbols(value).length
      || Object.getOwnPropertyNames(value).length !== value.length + 1) {
    indexMalformed(`${label} must be a dense array`);
  }
  for (let i = 0; i < value.length; i += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor || !descriptor.enumerable
        || !Object.hasOwn(descriptor, 'value')) {
      indexMalformed(`${label} must contain only values`);
    }
  }
}

function canonicalRelOrNull(value) {
  if (typeof value !== 'string' || value.includes('\\')) return null;
  try {
    const rel = toCanonicalRelative(value, 'index path');
    return rel === value ? rel : null;
  } catch { return null; }
}

// Strict reader for the persisted index document: closed shape, lowercase
// UUID/digest member ids (the 324 mirror rule), canonical paths, byte-hash
// fields, and members in strict (sourceKind, recordId) ascending order so
// the document bytes are canonical. Prefix agreement with the CURRENT
// stateRel is deliberately not decided here: relocation is divergence,
// caught by comparison against a fresh projection on read.
export function validateRecordOwnershipIndex(value) {
  const label = 'record ownership index';
  assertRecordObject(value, ['schemaVersion', 'members'],
    ['schemaVersion', 'members'], RECORD_OWNERSHIP_INDEX_MALFORMED, label);
  if (value.schemaVersion !== 1) indexMalformed(`${label} has invalid fields`);
  denseIndexArray(value.members, `${label}.members`);
  let previous = null;
  for (const member of value.members) {
    assertRecordObject(member, INDEX_MEMBER_KEYS, INDEX_MEMBER_KEYS,
      RECORD_OWNERSHIP_INDEX_MALFORMED, `${label} member`);
    if (typeof member.sourceKind !== 'string'
        || !INDEX_KIND_RE.test(member.sourceKind)
        || !isIndexRecordId(member.recordId)
        || !INDEX_HASH_RE.test(member.sourceHash)
        || !isRecordUUID(member.operationId)
        || !INDEX_HASH_RE.test(member.sidecarHash)
        || canonicalRelOrNull(member.sourceRel) === null
        || canonicalRelOrNull(member.sidecarRel) === null) {
      indexMalformed(`${label} member has invalid fields`);
    }
    const tail = member.sidecarRel.split('/').slice(-2).join('/');
    if (tail !== `${member.sourceKind}/${member.recordId}.json`) {
      indexMalformed(`${label} member sidecarRel does not name its record`);
    }
    const key = `${member.sourceKind}/${member.recordId}`;
    if (previous !== null && !(previous < key)) {
      indexMalformed(`${label} members are not in canonical order`);
    }
    previous = key;
  }
  return cloneRecordJSON(value);
}

function indexRelFor(stateRel) {
  return `${stateRel}/record-ownership/${INDEX_NAME}`;
}

function indexRootRelFor(stateRel) {
  return `${stateRel}/record-ownership`;
}

// Current index bytes, or null when absent. A present-but-unreadable index
// (symlink, non-regular, oversized) is malformed, never treated as absent.
function currentIndexBytes(stateRootAbs, stateRel) {
  const rel = indexRelFor(stateRel);
  const abs = resolveInside(stateRootAbs, rel, 'record ownership index');
  const st = lstatOrNull(abs);
  if (!st) return null;
  if (st.isSymbolicLink() || !st.isFile()) {
    indexMalformed(`record ownership index is not a regular file: ${rel}`);
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    indexMalformed(`record ownership index exceeds document limit: ${rel}`);
  }
  return limited.content;
}

function parseSidecarProjection(parsed, kind, fileRecordId, rel) {
  const label = `ownership sidecar ${rel}`;
  let owned;
  if (REV0_KINDS.includes(kind)) {
    owned = validateRecordOwnership(parsed, kind, {
      code: RECORD_OWNERSHIP_INDEX_MALFORMED, label,
      scopeLabel: `${label} scope`,
    });
  } else {
    assertRecordObject(parsed, [...BASE_OWNERSHIP_KEYS, ...GENERIC_EXTRA_KEYS],
      BASE_OWNERSHIP_KEYS, RECORD_OWNERSHIP_INDEX_MALFORMED, label);
    if (parsed.schemaVersion !== 1 || parsed.sourceKind !== kind
        || !isIndexRecordId(parsed.recordId)
        || !Number.isSafeInteger(parsed.sourceRevision)
        || parsed.sourceRevision < 0
        || typeof parsed.sourceHash !== 'string'
        || !INDEX_HASH_RE.test(parsed.sourceHash)
        || !isRecordUUID(parsed.operationId)
        || !isRecordTime(parsed.createdAt)
        || canonicalRelOrNull(parsed.sourceRel) === null
        || (Object.hasOwn(parsed, 'updatedAt')
          && !isRecordTime(parsed.updatedAt))) {
      indexMalformed(`${label} has invalid fields`);
    }
    for (const extra of ['chain', 'operations']) {
      if (Object.hasOwn(parsed, extra)) {
        denseIndexArray(parsed[extra], `${label}.${extra}`);
      }
    }
    validateRecordScope(parsed.scope, RECORD_OWNERSHIP_INDEX_MALFORMED,
      `${label} scope`);
    owned = parsed;
  }
  if (owned.recordId !== fileRecordId) {
    indexMalformed(`${label} does not name its file`);
  }
  return owned;
}

// Scan the live sidecar tree into a canonical member projection. The root
// may be absent (empty tree -> empty projection). Enumeration mirrors
// listStoreDir: the whole store is enumerated, never a capped window, so
// the projection is complete or the scan fails closed. Stray entries,
// symlinks and non-JSON files are malformed rather than silently skipped:
// skipping one would let the index claim a completeness it does not have.
function scanOwnershipMembers(stateRootAbs, stateRel) {
  const rootRel = indexRootRelFor(stateRel);
  const rootAbs = resolveInside(stateRootAbs, rootRel, 'record-ownership');
  const members = [];
  const rootSt = lstatOrNull(rootAbs);
  if (!rootSt) return members;
  if (rootSt.isSymbolicLink() || !rootSt.isDirectory()) {
    indexMalformed(`record-ownership path is not a real directory: ${rootRel}`);
  }
  let rootEntries;
  try {
    rootEntries = fs.readdirSync(rootAbs, { withFileTypes: true })
      .sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
  } catch (e) {
    throw err(RECORD_OWNERSHIP_INDEX_MALFORMED,
      `cannot list record-ownership in '${rootRel}': ${e.code ?? 'READ_FAILED'}: ${e.message}`);
  }
  for (const kindEntry of rootEntries) {
    // The index itself and stranded publish temporaries are not sidecars.
    if (kindEntry.name === INDEX_NAME
        || kindEntry.name.startsWith(`${INDEX_NAME}.tmp`)) continue;
    if (kindEntry.isSymbolicLink() || !kindEntry.isDirectory()
        || !INDEX_KIND_RE.test(kindEntry.name)) {
      indexMalformed(`unexpected record-ownership entry '${kindEntry.name}'; `
        + 'repair or remove it deliberately');
    }
    const kind = kindEntry.name;
    const kindAbs = path.join(rootAbs, kind);
    let entries;
    try {
      entries = fs.readdirSync(kindAbs, { withFileTypes: true })
        .sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
    } catch (e) {
      throw err(RECORD_OWNERSHIP_INDEX_MALFORMED,
        `cannot list ownership sidecars in '${kind}': ${e.code ?? 'READ_FAILED'}: ${e.message}`);
    }
    for (const entry of entries) {
      const rel = `${rootRel}/${kind}/${entry.name}`;
      if (entry.isSymbolicLink() || !entry.isFile()
          || !entry.name.endsWith('.json')) {
        indexMalformed(`ownership entry '${rel}' is not a sidecar file`);
      }
      const fileRecordId = entry.name.slice(0, -'.json'.length);
      if (!isIndexRecordId(fileRecordId)) {
        indexMalformed(`ownership entry '${rel}' filename is not a record id`);
      }
      const abs = path.join(kindAbs, entry.name);
      const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
      if (limited.exceeded) {
        indexMalformed(`ownership sidecar exceeds document limit: ${rel}`);
      }
      let parsed;
      try {
        parsed = JSON.parse(strictUtf8(limited.content,
          RECORD_OWNERSHIP_INDEX_MALFORMED, `ownership sidecar ${rel}`));
      } catch (e) {
        if (e.code === RECORD_OWNERSHIP_INDEX_MALFORMED) throw e;
        indexMalformed(`ownership sidecar ${rel} is not JSON`);
      }
      const owned = parseSidecarProjection(parsed, kind, fileRecordId, rel);
      members.push({
        sourceKind: kind, recordId: owned.recordId,
        sourceRel: owned.sourceRel, sourceHash: owned.sourceHash,
        operationId: owned.operationId, sidecarRel: rel,
        sidecarHash: sha256Hex(limited.content),
      });
    }
  }
  members.sort((x, y) => {
    const kx = `${x.sourceKind}/${x.recordId}`;
    const ky = `${y.sourceKind}/${y.recordId}`;
    return kx < ky ? -1 : kx > ky ? 1 : 0;
  });
  return members;
}

function serializeIndex(members) {
  const bytes = Buffer.from(
    JSON.stringify({ schemaVersion: 1, members }, null, 2) + '\n', 'utf8');
  if (bytes.length > loadLimits().maxDocumentBytes) {
    throw err('DOCUMENT_TOO_LARGE', 'record ownership index exceeds document limit');
  }
  return bytes;
}

// Project the current sidecar tree in memory. Writes nothing.
export function buildRecordOwnershipIndex(bound) {
  const ws = resolveWorkspaceState(bound);
  const members = scanOwnershipMembers(ws.operationalRootAbs, ws.stateRel);
  const bytes = serializeIndex(members);
  return { members: cloneRecordJSON(members), bytes,
    indexHash: sha256Hex(bytes) };
}

// Rebuild and publish under CAS: the previous index bytes are captured
// before the scan, an optional caller-expected hash must match them, and
// the rename re-verifies them at publish time (fsx beforeRename verifier).
// Any mismatch is RECORD_OWNERSHIP_INDEX_STALE with no effects. The tiny
// residual window between the final verifier check and rename(2) is the
// same documented one renameSyncWithRetry accepts elsewhere; a lost race
// there is still detected by the next verified read, never trusted.
export function rebuildRecordOwnershipIndex(bound, options = {}) {
  assertRecordObject(options, ['expectedIndexHash'], [],
    INDEX_INPUT, 'record ownership index options');
  const expected = options.expectedIndexHash;
  if (expected !== undefined && expected !== null
      && (typeof expected !== 'string' || !INDEX_HASH_RE.test(expected))) {
    throw err(INDEX_INPUT,
      'record ownership index expectedIndexHash must be a sha256 hex digest or null');
  }
  const ws = resolveWorkspaceState(bound);
  const { stateRel } = ws;
  // Rebuild is a write-intent API (723): under both-sides divergence or a
  // malformed global home the index publish is suspended typed, before
  // any scan/write (the read APIs keep the declared local fallback). The
  // CAS below still arbitrates the no-divergence races as before.
  assertOperationalWritable(ws, 'record ownership index');
  const expectedOld = currentIndexBytes(ws.operationalRootAbs, stateRel);
  if (expected !== undefined) {
    const actual = expectedOld === null ? null : sha256Hex(expectedOld);
    if (actual !== expected) {
      throw err(RECORD_OWNERSHIP_INDEX_STALE,
        'record ownership index changed since the expected index hash; '
        + 'refusing to overwrite a newer index');
    }
  }
  const members = scanOwnershipMembers(ws.operationalRootAbs, stateRel);
  const bytes = serializeIndex(members);
  const indexHash = sha256Hex(bytes);
  if (expectedOld !== null && expectedOld.equals(bytes)) {
    return { members: cloneRecordJSON(members), indexHash };
  }
  const rootRel = indexRootRelFor(stateRel);
  const rootAbs = resolveInside(ws.operationalRootAbs, rootRel,
    'record-ownership');
  mkdirpVerified(ws.operationalRootAbs, rootAbs);
  const destAbs = resolveInside(ws.operationalRootAbs, indexRelFor(stateRel),
    'record ownership index');
  const tmpAbs = path.join(rootAbs,
    `${INDEX_NAME}.tmp-${crypto.randomUUID()}`);
  writeFileExclusive(tmpAbs, bytes);
  try {
    renameSyncWithRetry(tmpAbs, destAbs, 20, () => {
      const now = currentIndexBytes(ws.operationalRootAbs, stateRel);
      const unchanged = (now === null && expectedOld === null)
        || (now !== null && expectedOld !== null && now.equals(expectedOld));
      if (!unchanged) {
        throw err(RECORD_OWNERSHIP_INDEX_STALE,
          'record ownership index changed during rebuild; '
          + 'refusing to overwrite a newer index');
      }
    });
  } finally {
    removeIfExists(tmpAbs);
  }
  return { members: cloneRecordJSON(members), indexHash };
}

// Verified read: strict shape, then canonical comparison against a fresh
// projection of the live sidecars. Missing, malformed and diverged indexes
// fail closed under their own codes; a read never writes, repairs or
// consults the journal. The returned members are a discovery aid only —
// proof of ownership still goes through readOwnedCreation.
export function readRecordOwnershipIndex(bound) {
  const ws = resolveWorkspaceState(bound);
  const { stateRel } = ws;
  const rel = indexRelFor(stateRel);
  const bytes = currentIndexBytes(ws.operationalRootAbs, stateRel);
  if (bytes === null) {
    throw err(RECORD_OWNERSHIP_INDEX_MISSING,
      `record ownership index not found: ${rel}; rebuild it from the sidecars`);
  }
  let parsed;
  try {
    parsed = JSON.parse(strictUtf8(bytes,
      RECORD_OWNERSHIP_INDEX_MALFORMED, 'record ownership index'));
  } catch (e) {
    if (e.code === RECORD_OWNERSHIP_INDEX_MALFORMED) throw e;
    indexMalformed('record ownership index is not JSON');
  }
  const doc = validateRecordOwnershipIndex(parsed);
  const members = scanOwnershipMembers(ws.operationalRootAbs, stateRel);
  if (canonicalJSON(doc) !== canonicalJSON({ schemaVersion: 1, members })) {
    throw err(RECORD_OWNERSHIP_INDEX_DIVERGED,
      'record ownership index diverges from the ownership sidecars; '
      + 'rebuild it before trusting reverse lookups');
  }
  return { indexHash: sha256Hex(bytes), members: cloneRecordJSON(members) };
}

function indexMembersOf(index) {
  if (index === null || typeof index !== 'object'
      || !Array.isArray(index.members)) {
    indexMalformed('record ownership index lookup requires an index with members');
  }
  return index.members;
}

function cloneMember(member) {
  return member === undefined ? null : cloneRecordJSON(member);
}

// Which artifact owns this record (any kind)? Null when the verified index
// lists no such record. The id domain is UUID-or-sha256 (approval); an id
// outside that domain is a caller error, never a silent miss.
export function findOwnershipByRecordId(index, recordId) {
  if (!isIndexRecordId(recordId)) {
    throw err('INVALID_RECORD_ID',
      `record id must be a UUID or sha256 digest, got: ${String(recordId)}`);
  }
  return cloneMember(indexMembersOf(index)
    .find((m) => m.recordId === recordId));
}

// Which record did this journal operation create/own? Null when absent.
export function findOwnershipByOperationId(index, operationId) {
  if (!isRecordUUID(operationId)) {
    throw err('INVALID_OPERATION_ID',
      `operation id must be a UUID, got: ${String(operationId)}`);
  }
  return cloneMember(indexMembersOf(index)
    .find((m) => m.operationId === operationId));
}

// Which record references this artifact path? Null when absent.
export function findOwnershipBySourceRel(index, sourceRel) {
  if (canonicalRelOrNull(sourceRel) === null) {
    throw err('INVALID_SOURCE_REL',
      `sourceRel must be a canonical relative path, got: ${String(sourceRel)}`);
  }
  return cloneMember(indexMembersOf(index)
    .find((m) => m.sourceRel === sourceRel));
}
