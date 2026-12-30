// SPDX-License-Identifier: Apache-2.0
// Journal integrity checkpoints (docs/records-integrity-design.md):
// an append-only checkpoints.jsonl of Ed25519-signed head anchors living
// inside the journal tree, plus the chainHead event accumulator that
// journal.mjs folds into head.json on every sequence reservation.
//
// chainHead semantics: fold over EVERY persisted intent event ordered by
// journalSequence. Events of persisted-but-abandoned intents count (they
// remain journaled provenance); events reserved but never persisted (the
// missing-intent crash window) are dropped when the abandon recovery
// recomputes the head chain. A checkpoint is only ever emitted on a
// quiescent head (activeOperation null), so a signed anchor always
// matches a chain fully derivable from on-disk intents.
//
// Keys live at <paths.state>/integrity/journal-ed25519.{key,pub}: outside
// the journal tree, inside the owner-configured state root. Since task
// 718 that state root is the OPERATIONAL root (resolveWorkspaceState's
// operationalRootAbs, arbitrated by task 716): with an explicit
// SCOPEGRAIN_HOME + registration + mirror the seal, keys and rotations
// live under the global subtree; without env the resolution is the
// project root, byte-identical to the pre-716 behaviour. Signing is
// opt-in: createJournalCheckpoint generates the pair on first use;
// committed operations then seal automatically through
// maybeEmitCheckpoint (armed only when the key file already exists).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { canonicalJSON, canonicalDigest } from '../digests.mjs';
import { err } from '../errors.mjs';
import { decodeUtf8Strict, lstatOrNull, readDirBounded, readFileLimited } from '../fsx.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from '../locks.mjs';
import { mkdirpVerified, renameInsideVerified, resolveInside } from '../paths.mjs';
import { loadLimits } from '../policy.mjs';
import { resolveWorkspaceState } from '../workspaces.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;
const KEY_ID = /^[0-9a-f]{16}$/;
const SIG_B64 = /^[A-Za-z0-9+/]{86}==$/; // Ed25519: 64 bytes -> 88 base64 chars
const CHAIN_SEED = 'scopegrain-journal-v1';
const KEY_NAME = 'journal-ed25519';
const KEY_PEM_LIMIT = 64 * 1024;
const ROTATION_FILE_LIMIT = 64 * 1024;
const MAX_ROTATION_RECORDS = 1024;
const TAIL_WINDOW = 64 * 1024;
const READ_CHUNK = 64 * 1024;
// Policy-free bound on verify scans: each line is ~400 bytes, so this is
// centuries of per-commit checkpoints — the cap only exists so a corrupt
// or hostile file cannot stream forever.
const MAX_CHECKPOINT_LINES = 1000000;

function closed(value, keys, required, code, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw err(code, `${label} must be a plain object`);
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw err(code, `${label} has invalid property '${key}'`);
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) throw err(code, `${label} is missing '${key}'`);
  }
}

function hash(value) {
  return typeof value === 'string' && HASH.test(value);
}

function isoTime(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(Date.parse(value)).toISOString() === value;
}

function digestBytes(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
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

// Project paths derived from the bound workspace's OPERATIONAL state
// root (task 718, primitive from task 716): the integrity directory sits
// next to journal/ inside paths.state, resolved under
// operationalRootAbs with the same resolveInside containment as the
// local root — global subtree when arbitrated global, project root
// otherwise (no env = project root, byte-identical). `projectRoot` is
// kept in the shape for callers that need the real project root; every
// containment root below (mkdirpVerified/renameInsideVerified bases)
// must be stateRootAbs, never projectRoot.
function projectPaths(bound) {
  const ws = resolveWorkspaceState(bound);
  const { projectRoot, stateRel } = ws;
  const stateRootAbs = typeof ws.operationalRootAbs === 'string'
    ? ws.operationalRootAbs : projectRoot;
  const journalAbs = resolveInside(stateRootAbs, `${stateRel}/journal`, 'journal path');
  const integrityAbs = resolveInside(stateRootAbs, `${stateRel}/integrity`, 'integrity path');
  return {
    projectRoot, stateRel, stateRootAbs,
    operationalSource: ws.operationalSource,
    operationalReason: ws.operationalReason,
    divergence: ws.divergence,
    journalAbs, integrityAbs,
    checkpointsAbs: path.join(journalAbs, 'checkpoints.jsonl'),
    lockAbs: path.join(journalAbs, '.lock'),
    headAbs: path.join(journalAbs, 'head.json'),
    keyAbs: path.join(integrityAbs, `${KEY_NAME}.key`),
    pubAbs: path.join(integrityAbs, `${KEY_NAME}.pub`),
    keysAbs: path.join(integrityAbs, 'keys'),
    rotationsAbs: path.join(integrityAbs, 'rotations'),
  };
}

// Write guard for checkpoint sealing/keys/rotation (task 718), mirroring
// the journal kernel's assertOperationalWritable (716): reads keep the
// declared local fallback under diverged/malformed arbitration, but a
// checkpoint WRITE must never silently pick a side under the local root
// while the journal head lives under the global one (or vice versa).
// Callers invoke this before any write — create/rotate before the
// journal-dir mkdir, again fresh under the lock, and at the top of
// appendCheckpointLocked (covers the maybeEmitCheckpoint auto-seal,
// whose caller in finalizeOperation already degrades failures to
// warnings rather than failing the commit).
function assertCheckpointWritable(p) {
  if (p.operationalReason === 'diverged-fallback-local') {
    const conflicts = p.divergence?.conflicts ?? [];
    const named = conflicts.length > 0 ? conflicts
      : [...(p.divergence?.localDiverged ?? []),
        ...(p.divergence?.globalDiverged ?? [])];
    throw err('GLOBAL_STATE_DIVERGED',
      'local and global operational state have diverged from the mirror '
      + `baseline (${named.join(', ') || 'stateRel'}); checkpoint writes `
      + 'are suspended until the divergence is reconciled (reads still '
      + 'resolve locally, declared in the context operationalState)');
  }
  if (p.operationalReason === 'global-state-malformed') {
    throw err('GLOBAL_STATE_MALFORMED',
      'global operational state is malformed '
      + `(${p.operationalSource ?? 'unknown'}); checkpoint writes are `
      + 'suspended until the global home registry/baseline is repaired');
  }
}

export function journalChainSeed() {
  return crypto.createHash('sha256').update(CHAIN_SEED, 'utf8').digest('hex');
}

export function journalChainFold(previous, event) {
  return crypto.createHash('sha256')
    .update(`${previous}:${canonicalDigest(event)}`, 'utf8').digest('hex');
}

// Enumerate every persisted intent.json under operations/ and
// archive/operations/. Directories without an intent (an abandon receipt
// left by the missing-intent recovery path) contribute nothing — their
// reserved sequences were never backed by events.
function* intentPaths(journalAbs) {
  for (const base of ['operations', path.join('archive', 'operations')]) {
    const dirAbs = path.join(journalAbs, base);
    const stat = lstatOrNull(dirAbs);
    if (!stat) continue;
    if (!stat.isDirectory()) {
      throw err('JOURNAL_MALFORMED', `not a directory: ${base}`);
    }
    const dir = fs.opendirSync(dirAbs);
    try {
      for (;;) {
        const entry = dir.readSync();
        if (entry === null) break;
        if (!entry.isDirectory() || !UUID.test(entry.name)) continue;
        yield path.join(dirAbs, entry.name, 'intent.json');
      }
    } finally {
      dir.closeSync();
    }
  }
}

// Every persisted event, sorted by journalSequence. Light validation
// only: the fold seals whatever bytes are on disk (canonicalDigest is
// content-faithful); deeper shape checks belong to the journal readers.
// A duplicate sequence across intents is cross-operation corruption and
// fails closed.
function persistedEvents(journalAbs) {
  const events = [];
  const sequences = new Set();
  for (const intentAbs of intentPaths(journalAbs)) {
    const stat = lstatOrNull(intentAbs);
    if (!stat) continue;
    if (!stat.isFile()) {
      throw err('JOURNAL_MALFORMED', 'journal intent is not a regular file');
    }
    const limited = readFileLimited(intentAbs, loadLimits().maxDocumentBytes);
    if (limited.exceeded) {
      throw err('DOCUMENT_TOO_LARGE', 'journal intent exceeds limit');
    }
    const text = decodeUtf8Strict(
      limited.content, 'JOURNAL_MALFORMED', 'journal intent');
    let intent;
    try {
      intent = JSON.parse(text);
    } catch {
      throw err('JOURNAL_MALFORMED', 'malformed journal intent');
    }
    if (intent === null || typeof intent !== 'object'
        || !Array.isArray(intent.events)) {
      throw err('JOURNAL_MALFORMED', 'journal intent has no event list');
    }
    for (const event of intent.events) {
      if (event === null || typeof event !== 'object'
          || !Number.isSafeInteger(event.journalSequence)
          || event.journalSequence < 1) {
        throw err('JOURNAL_MALFORMED', 'journal event has invalid sequence');
      }
      if (sequences.has(event.journalSequence)) {
        throw err('JOURNAL_MALFORMED', 'journal events share a sequence');
      }
      sequences.add(event.journalSequence);
      events.push(event);
    }
  }
  events.sort((a, b) => a.journalSequence - b.journalSequence);
  return events;
}

// Full-chain recompute over persisted intents. uptoSequence bounds the
// fold to the prefix a checkpoint sealed, so verify can re-derive a
// signed anchor without depending on the current head. O(history) —
// reserved for migration, recovery and offline verification, never a
// hot read path.
export function recomputeChainHead(journalAbs, { uptoSequence = Infinity } = {}) {
  let chain = journalChainSeed();
  for (const event of persistedEvents(journalAbs)) {
    if (event.journalSequence > uptoSequence) break;
    try {
      chain = journalChainFold(chain, event);
    } catch (e) {
      if (e.code === 'INVALID_JSON_VALUE') {
        throw err('JOURNAL_MALFORMED', 'journal event is not canonical JSON data');
      }
      throw e;
    }
  }
  return chain;
}

// ==== checkpoint line shape ====

const CHECKPOINT_KEYS = ['schemaVersion', 'checkpointSeq', 'createdAt',
  'headSequence', 'headSha256', 'chainHead', 'prevCheckpointDigest',
  'supersedesKeyId'];
const CHECKPOINT_REQUIRED = CHECKPOINT_KEYS.slice(0, 7);
const SIGNATURE_KEYS = ['alg', 'keyId', 'sig'];

// Closed-shape validation of one stored line: {checkpoint, signature}.
// supersedesKeyId is the key-rotation transition marker (design §3.6):
// absent on legacy/same-key lines, null tolerated for backward schema
// compatibility, and a key id only on the first checkpoint after rotation.
function validateCheckpointRecord(value) {
  const code = 'JOURNAL_MALFORMED';
  closed(value, ['checkpoint', 'signature'], ['checkpoint', 'signature'],
    code, 'checkpoint line');
  const c = value.checkpoint;
  closed(c, CHECKPOINT_KEYS, CHECKPOINT_REQUIRED, code, 'journal checkpoint');
  if (c.schemaVersion !== 1
      || !Number.isSafeInteger(c.checkpointSeq) || c.checkpointSeq < 0
      || !isoTime(c.createdAt)
      || !Number.isSafeInteger(c.headSequence) || c.headSequence < 0
      || !hash(c.headSha256)
      || (c.chainHead !== null && !hash(c.chainHead))
      || (c.prevCheckpointDigest !== null && !hash(c.prevCheckpointDigest))
      || (c.supersedesKeyId !== undefined && c.supersedesKeyId !== null
        && !KEY_ID.test(c.supersedesKeyId))) {
    throw err(code, 'journal checkpoint has invalid fields');
  }
  const s = value.signature;
  closed(s, SIGNATURE_KEYS, SIGNATURE_KEYS, code, 'checkpoint signature');
  if (s.alg !== 'ed25519' || !KEY_ID.test(s.keyId)
      || typeof s.sig !== 'string' || !SIG_B64.test(s.sig)) {
    throw err(code, 'checkpoint signature has invalid fields');
  }
  return value;
}

function parseCheckpointLine(text, label = 'checkpoint line') {
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    throw err('JOURNAL_MALFORMED', `malformed ${label}`);
  }
  return validateCheckpointRecord(record);
}

function flatRecord(record, canonicalCache = null) {
  const c = record.checkpoint;
  const cached = canonicalCache?.get(record);
  const flat = {
    checkpointSeq: c.checkpointSeq,
    at: c.createdAt,
    headSequence: c.headSequence,
    headSha256: c.headSha256,
    chainHead: c.chainHead,
    prevCheckpointDigest: c.prevCheckpointDigest,
    signature: record.signature.sig,
    keyId: record.signature.keyId,
    digest: cached !== undefined ? cached.digest : canonicalDigest(c),
  };
  if (c.supersedesKeyId !== undefined) flat.supersedesKeyId = c.supersedesKeyId;
  return flat;
}

// ==== checkpoints.jsonl IO ====

// Streaming line reader for verify: bounded memory per line, a total
// line cap, strict UTF-8 and a hard fail on an unterminated tail (a
// torn append or manual edit must be reported, never silently skipped).
function readCheckpointLines(abs) {
  const stat = lstatOrNull(abs);
  if (!stat) return { status: 'missing', lines: [] };
  if (!stat.isFile()) {
    return { status: 'malformed', reason: 'checkpoints path is not a regular file', lines: [] };
  }
  const maxLine = loadLimits().maxDocumentBytes;
  const fd = fs.openSync(abs, 'r');
  try {
    const buf = Buffer.alloc(READ_CHUNK);
    let carry = Buffer.alloc(0);
    const lines = [];
    for (;;) {
      const count = fs.readSync(fd, buf, 0, buf.length, null);
      if (count <= 0) break;
      carry = Buffer.concat([carry, buf.subarray(0, count)]);
      let idx;
      while ((idx = carry.indexOf(0x0a)) !== -1) {
        const line = carry.subarray(0, idx);
        carry = carry.subarray(idx + 1);
        if (line.length === 0) {
          return { status: 'malformed', reason: 'empty checkpoint line', lines };
        }
        lines.push(line);
        if (lines.length > MAX_CHECKPOINT_LINES) {
          return { status: 'malformed', reason: 'checkpoint file exceeds line bound', lines };
        }
      }
      if (carry.length > maxLine) {
        return { status: 'malformed', reason: 'checkpoint line exceeds document limit', lines };
      }
    }
    if (carry.length !== 0) {
      return { status: 'malformed', reason: 'checkpoints file has unterminated tail', lines };
    }
    return { status: 'ok', lines };
  } finally {
    fs.closeSync(fd);
  }
}

// Last complete line for the append path: a fixed tail window keeps the
// read bounded no matter how large the file grows. The file must end in
// '\n' — anything else is a torn write or tamper and fails closed.
function readTailLine(abs) {
  const stat = lstatOrNull(abs);
  if (!stat) return null;
  if (!stat.isFile()) {
    throw err('JOURNAL_MALFORMED', 'checkpoints path is not a regular file');
  }
  const size = Number(stat.size);
  if (size === 0) return null;
  const window = Math.min(size, Math.max(TAIL_WINDOW, loadLimits().maxDocumentBytes));
  const fd = fs.openSync(abs, 'r');
  try {
    const buf = Buffer.alloc(window);
    let offset = 0;
    while (offset < window) {
      const count = fs.readSync(fd, buf, offset, window - offset, size - window + offset);
      if (count <= 0) {
        throw err('READ_FAILED', 'checkpoint tail read made no progress');
      }
      offset += count;
    }
    if (buf[window - 1] !== 0x0a) {
      throw err('JOURNAL_MALFORMED', 'checkpoints file has unterminated tail');
    }
    const previous = buf.lastIndexOf(0x0a, window - 2);
    if (previous === -1 && size > window) {
      throw err('JOURNAL_MALFORMED', 'checkpoint last line exceeds read window');
    }
    return decodeUtf8Strict(
      buf.subarray(previous + 1, window - 1), 'JOURNAL_MALFORMED', 'checkpoint line');
  } finally {
    fs.closeSync(fd);
  }
}

function appendCheckpointLine(abs, canonicalText, containmentRoot = null) {
  const bytes = Buffer.from(`${canonicalText}\n`, 'utf8');
  if (containmentRoot !== null) {
    mkdirpVerified(containmentRoot, path.dirname(abs));
  } else {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
  }
  const fd = fs.openSync(abs, 'a');
  try {
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.writeSync(fd, bytes, offset, bytes.length - offset);
      if (count <= 0) {
        throw err('WRITE_FAILED', 'checkpoint append made no progress');
      }
      offset += count;
    }
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  syncDir(path.dirname(abs));
}

// Atomic replace for the forward-migration head rewrite only. Mirrors
// journal.mjs atomicHead: fsync'd temp in the same directory + rename on
// the same volume + directory fsync. Unique temp names mean a failed
// write can only ever remove our own temp.
function atomicReplace(containmentRoot, abs, bytes) {
  const tmp = `${abs}.tmp-${crypto.randomUUID()}`;
  const fd = fs.openSync(tmp, 'wx');
  try {
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.writeSync(fd, bytes, offset, bytes.length - offset);
      if (count <= 0) {
        throw err('WRITE_FAILED', 'integrity write made no progress');
      }
      offset += count;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    renameInsideVerified(containmentRoot, tmp, abs);
    syncDir(path.dirname(abs));
  } catch (e) {
    try { fs.closeSync(fd); } catch { /* descriptor may be closed */ }
    try { fs.unlinkSync(tmp); } catch { /* best effort: our own temp only */ }
    throw e;
  }
}

// ==== head access (light, checkpoint-facing) ====
// The kernel's validateHead stays authoritative for journaled reads;
// verify needs raw bytes and must REPORT malformation instead of
// throwing past the checks list, so this side uses a lighter parse.

function directoryHasEntries(dirAbs) {
  const stat = lstatOrNull(dirAbs);
  if (!stat) return false;
  if (!stat.isDirectory()) throw err('JOURNAL_MALFORMED', `not a directory: ${dirAbs}`);
  const dir = fs.opendirSync(dirAbs);
  try {
    return dir.readSync() !== null;
  } finally {
    dir.closeSync();
  }
}

function parseHeadBytes(bytes) {
  const text = decodeUtf8Strict(bytes, 'JOURNAL_MALFORMED', 'journal head');
  let head;
  try {
    head = JSON.parse(text);
  } catch {
    throw err('JOURNAL_MALFORMED', 'malformed journal head');
  }
  if (head === null || typeof head !== 'object' || head.schemaVersion !== 1
      || !Number.isSafeInteger(head.lastSequence) || head.lastSequence < 0
      || !Object.hasOwn(head, 'activeOperation')
      || (head.activeOperation !== null
        && (typeof head.activeOperation !== 'object'
          || !UUID.test(head.activeOperation.operationId)
          || !hash(head.activeOperation.intentDigest)))
      || (head.chainHead !== undefined && !hash(head.chainHead))) {
    throw err('JOURNAL_MALFORMED', 'journal head has invalid fields');
  }
  return head;
}

// Head for sealing: mirrors readHead's missing-head rule (history
// without a head is malformed; no history materializes a fresh head),
// and forward-migrates a chainHead-less head in the same write the
// design allows every head write to perform. The checkpoint then seals
// bytes that already carry the accumulator.
function headForCheckpoint(p) {
  const stat = lstatOrNull(p.headAbs);
  if (!stat) {
    if (directoryHasEntries(path.join(p.journalAbs, 'operations'))
        || directoryHasEntries(path.join(p.journalAbs, 'outbox'))
        || directoryHasEntries(path.join(p.journalAbs, 'archive', 'operations'))) {
      throw err('JOURNAL_MALFORMED', 'journal head is missing while history exists');
    }
    const head = {
      schemaVersion: 1, lastSequence: 0, activeOperation: null,
      pendingOperations: 0, chainHead: journalChainSeed(),
    };
    const bytes = Buffer.from(`${JSON.stringify(head, null, 2)}\n`);
    atomicReplace(p.stateRootAbs, p.headAbs, bytes);
    return { head, bytes };
  }
  if (!stat.isFile()) throw err('JOURNAL_MALFORMED', 'journal head is not a regular file');
  const limited = readFileLimited(p.headAbs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) throw err('DOCUMENT_TOO_LARGE', 'journal head exceeds limit');
  const head = parseHeadBytes(limited.content);
  if (head.chainHead === undefined) {
    const migrated = { ...head, chainHead: recomputeChainHead(p.journalAbs) };
    const bytes = Buffer.from(`${JSON.stringify(migrated, null, 2)}\n`);
    atomicReplace(p.stateRootAbs, p.headAbs, bytes);
    return { head: migrated, bytes };
  }
  return { head, bytes: limited.content };
}

function headForVerify(p) {
  const stat = lstatOrNull(p.headAbs);
  if (!stat) return null;
  if (!stat.isFile()) throw err('JOURNAL_MALFORMED', 'journal head is not a regular file');
  const limited = readFileLimited(p.headAbs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) throw err('DOCUMENT_TOO_LARGE', 'journal head exceeds limit');
  return { head: parseHeadBytes(limited.content), bytes: limited.content };
}

// ==== Ed25519 keys ====

function keyIdOf(publicKey) {
  const der = publicKey.export({ format: 'der', type: 'spki' });
  return crypto.createHash('sha256').update(der).digest('hex').slice(0, 16);
}

function readPem(abs, label) {
  const limited = readFileLimited(abs, KEY_PEM_LIMIT);
  if (limited.exceeded) {
    throw err('INTEGRITY_KEY_MALFORMED', `${label} exceeds limit`);
  }
  return decodeUtf8Strict(limited.content, 'INTEGRITY_KEY_MALFORMED', label);
}

function writeExclusive(abs, bytes, mode) {
  const fd = fs.openSync(abs, 'wx', mode);
  try {
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.writeSync(fd, bytes, offset, bytes.length - offset);
      if (count <= 0) {
        throw err('WRITE_FAILED', `integrity write made no progress: ${abs}`);
      }
      offset += count;
    }
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  syncDir(path.dirname(abs));
}

function samePublicKey(a, b) {
  const derA = a.export({ format: 'der', type: 'spki' });
  const derB = b.export({ format: 'der', type: 'spki' });
  return derA.equals(derB);
}

// Create one immutable integrity file through a complete temporary write
// followed by a verified publication rename. Rotation commits must never expose a
// half-written record; unrenamed `.tmp-*` residue is ignored by readers and
// can only be removed by the owner.
function atomicCreate(containmentRoot, abs, bytes, mode) {
  const tmp = path.join(path.dirname(abs),
    `.tmp-${path.basename(abs)}-${crypto.randomUUID()}`);
  let fd;
  let closedFd = false;
  try {
    fd = fs.openSync(tmp, 'wx', mode);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.writeSync(fd, bytes, offset, bytes.length - offset);
      if (count <= 0) {
        throw err('WRITE_FAILED', `integrity write made no progress: ${abs}`);
      }
      offset += count;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    closedFd = true;
    if (lstatOrNull(abs)) {
      throw err('CONFLICT', `integrity destination already exists: ${abs}`);
    }
    renameInsideVerified(containmentRoot, tmp, abs);
    syncDir(path.dirname(abs));
  } catch (e) {
    if (fd !== undefined && !closedFd) {
      try { fs.closeSync(fd); } catch { /* descriptor may already be closed */ }
    }
    try { fs.unlinkSync(tmp); } catch { /* best effort: our own temp only */ }
    throw e;
  }
}

function parsePublicKeyPem(pem, label, { requireCanonical = false } = {}) {
  let publicKey;
  try {
    publicKey = crypto.createPublicKey(pem);
  } catch {
    throw err('INTEGRITY_KEY_MALFORMED', `${label} is not valid PEM`);
  }
  if (publicKey.asymmetricKeyType !== 'ed25519') {
    throw err('INTEGRITY_KEY_MALFORMED', `${label} is not Ed25519`);
  }
  const canonicalPem = publicKey.export({ format: 'pem', type: 'spki' });
  // Operator-provisioned legacy key files may carry benign PEM formatting
  // differences; cryptographic equality is enough there. Signed rotation
  // records are stricter because their embedded key material is part of a
  // closed artifact schema written by this implementation.
  if (requireCanonical && pem !== canonicalPem) {
    throw err('INTEGRITY_KEY_MALFORMED', `${label} is not canonical SPKI PEM`);
  }
  return { keyId: keyIdOf(publicKey), pem: canonicalPem, publicKey };
}

function readPublicKeyFile(abs, label) {
  const stat = lstatOrNull(abs);
  if (!stat) return null;
  if (!stat.isFile()) {
    throw err('INTEGRITY_KEY_MALFORMED', `${label} is not a regular file`);
  }
  return parsePublicKeyPem(readPem(abs, label), label);
}

function readPrivateKeyFile(abs, label) {
  const stat = lstatOrNull(abs);
  if (!stat) return null;
  if (!stat.isFile()) {
    throw err('INTEGRITY_KEY_MALFORMED', `${label} is not a regular file`);
  }
  let privateKey;
  try {
    privateKey = crypto.createPrivateKey(readPem(abs, label));
  } catch (e) {
    if (e.code === 'INTEGRITY_KEY_MALFORMED') throw e;
    throw err('INTEGRITY_KEY_MALFORMED', `${label} is not a valid private key`);
  }
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw err('INTEGRITY_KEY_MALFORMED', `${label} is not Ed25519`);
  }
  return privateKey;
}

// ==== Windows ACL restriction for created private keys (task 454) ====
// POSIX creation already passes mode 0o600. On Windows the Node mode is
// decorative (666), so a freshly created private key inherits the state
// directory ACL instead. Creation therefore applies, best-effort, the
// icacls equivalent of 0600 to the NEW key file only:
// `/inheritance:r` drops every inherited ACE, then `/grant:r` re-grants
// Full control to the current user alone. Administrators/SYSTEM can
// still take ownership by OS privilege; that is not ACL readability and
// is not what this restriction promises to remove.
//
// Failure is typed degradation, never a broken key generation: callers
// receive {applied:false, status:'degraded', reason} and the key stays
// usable. Doctor re-reads the ACL read-only and reports lax keys as a
// failure (unreadable ACLs as a warning), so the degradation stays
// visible instead of being faked. Neither creation of a NEW key nor
// doctor ever rewrites the ACL of an EXISTING key: reflow of a
// pre-existing key is an explicit owner action (see doctor's fix).
//
// Spawn discipline mirrors the repo's typed-spawn pattern: argv array,
// shell:false (paths and principals are never shell-interpreted),
// bounded timeout/output, and an env allowlist built locally instead of
// importing verify-commands (whose import graph already reaches this
// module through workspaces/journal; a direct edge would deepen the
// cycle for one helper).

const ACL_TIMEOUT_MS = 15000;
const ACL_MAX_OUTPUT_BYTES = 64 * 1024;
const ACL_ENV_ALLOWLIST = [
  'PATH', 'PATHEXT', 'SystemRoot', 'SystemDrive', 'windir', 'ComSpec',
  'OS', 'TEMP', 'TMP', 'TMPDIR', 'USERDOMAIN', 'USERNAME', 'COMPUTERNAME',
];
const ACL_PRINCIPAL_RE = /^[A-Za-z0-9_.$-]+\\[A-Za-z0-9_.$-]+$/;
const ACL_BARE_USER_RE = /^[A-Za-z0-9_.$-]+$/;
const ACL_SID_RE = /^S-1-\d+(?:-\d+)+$/i;
const ACL_PRIVILEGED = new Set([
  'nt authority\\system', 'system',
  'builtin\\administrators', 'builtin\\administradores',
  'administrators', 'administradores',
]);

function aclSpawnEnv() {
  const env = {};
  for (const name of ACL_ENV_ALLOWLIST) {
    const value = process.env[name];
    if (typeof value === 'string') env[name] = value;
  }
  return env;
}

function summarizeAclOutput(r) {
  const text = String(r.stderr || r.stdout || r.error?.message || '');
  const summarized = text.split('\n').map((s) => s.trim()).filter(Boolean)
    .slice(0, 3).join(' | ').slice(0, 300);
  return summarized || `exit ${r.status ?? 'unknown'}`;
}

function runAclTool(spawnImpl, file, args) {
  try {
    const r = spawnImpl(file, args, {
      shell: false, windowsHide: true, encoding: 'utf8',
      timeout: ACL_TIMEOUT_MS, maxBuffer: ACL_MAX_OUTPUT_BYTES,
      env: aclSpawnEnv(),
    });
    return {
      status: r?.status ?? null,
      stdout: String(r?.stdout || ''),
      stderr: String(r?.stderr || ''),
      error: r?.error || null,
    };
  } catch (e) {
    return { status: null, stdout: '', stderr: '', error: e };
  }
}

// Resolve the current Windows principal once per ACL operation.
// `whoami /user` prints `DOMAIN\user  S-1-...`; the SID is retained
// because icacls may render the user as a raw SID. An injected
// currentUser (tests) skips the spawn entirely.
function resolveAclUser(spawnImpl, injected) {
  if (injected !== undefined) {
    const principal = String(injected).trim();
    if (ACL_SID_RE.test(principal)) {
      return { principal: principal.toUpperCase(), sid: principal.toUpperCase(), usernameOnly: false };
    }
    if (ACL_PRINCIPAL_RE.test(principal)) {
      return { principal, sid: null, usernameOnly: false };
    }
    if (ACL_BARE_USER_RE.test(principal)) {
      return { principal, sid: null, usernameOnly: true };
    }
    return null;
  }
  const r = runAclTool(spawnImpl, 'whoami', ['/user']);
  if (r.error || r.status !== 0) return null;
  for (const line of r.stdout.split(/\r?\n/)) {
    const sidMatch = line.match(/S-1-\d+(?:-\d+)+/i);
    if (!sidMatch) continue;
    const sid = sidMatch[0].toUpperCase();
    const before = line.slice(0, sidMatch.index).trim().split(/\s+/).filter(Boolean);
    const principal = before.at(-1) || '';
    if (ACL_PRINCIPAL_RE.test(principal)) {
      return { principal, sid, usernameOnly: false };
    }
    return { principal: sid, sid, usernameOnly: false };
  }
  return null;
}

function aclOptions(opts, label) {
  closed(opts, ['spawnImpl', 'platform', 'currentUser'], [],
    'INVALID_JOURNAL_INPUT', label);
  if (opts.spawnImpl !== undefined && typeof opts.spawnImpl !== 'function') {
    throw err('INVALID_JOURNAL_INPUT', `${label} spawnImpl must be a function`);
  }
  if (opts.platform !== undefined && typeof opts.platform !== 'string') {
    throw err('INVALID_JOURNAL_INPUT', `${label} platform must be a string`);
  }
  return {
    spawnImpl: opts.spawnImpl ?? spawnSync,
    platform: opts.platform ?? process.platform,
    currentUser: opts.currentUser,
  };
}

function parseIcaclsOutput(stdout, abs) {
  const entries = [];
  // icacls prints the first ACE on the same line as the path
  // (`<abs> PRINCIPAL:(rights)`); stripping the known argv path leaves
  // every entry as a leading-space line of its own shape.
  let text = String(stdout);
  if (typeof abs === 'string' && abs !== '' && text.startsWith(abs)) {
    text = text.slice(abs.length);
  }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s+(.+?):((?:\([^()]+\)\s*)+)$/);
    if (!m) continue;
    const groups = [...m[2].matchAll(/\(([^()]*)\)/g)]
      .map((g) => g[1].trim());
    const flags = new Set(groups.filter(
      (g) => /^(deny|i|oi|ci|np|io|id)$/i.test(g)).map((g) => g.toLowerCase()));
    const rightsGroups = groups.filter(
      (g) => !/^(deny|i|oi|ci|np|io|id)$/i.test(g));
    entries.push({
      principal: m[1].trim(),
      rights: rightsGroups.at(-1) ?? '',
      inherited: flags.has('i'),
      deny: flags.has('deny'),
    });
  }
  return entries;
}

function aclPrincipalAllowed(principal, user) {
  const p = principal.toLowerCase();
  if (ACL_PRIVILEGED.has(p)) return true;
  if (p === user.principal.toLowerCase()) return true;
  if (user.sid && p === user.sid.toLowerCase()) return true;
  if (user.usernameOnly) {
    if (p === user.principal.toLowerCase()) return true;
    if (p.endsWith(`\\${user.principal.toLowerCase()}`)) return true;
  }
  return false;
}

function unreadableAcl(platform, reason, extra = {}) {
  return {
    status: 'unreadable', platform,
    entries: [], readableByOthers: [], inherited: false,
    reason, ...extra,
  };
}

// Read-only ACL inspection for one private key file. Windows parses
// `icacls` output (entries only; the path header and the localized
// success trailer are ignored); other platforms judge the POSIX mode
// bits the file was created with. `readableByOthers` lists allow-ACE
// principals that are neither the current user (name or SID) nor the
// privileged SYSTEM/Administrators principals. A deny ACE grants
// nothing and never counts.
export function inspectIntegrityKeyAcl(abs, opts = {}) {
  const { spawnImpl, platform, currentUser } =
    aclOptions(opts, 'integrity key ACL inspection');
  if (typeof abs !== 'string' || abs === '') {
    throw err('INVALID_JOURNAL_INPUT', 'integrity key ACL inspection needs a path');
  }
  const stat = lstatOrNull(abs);
  if (!stat || !stat.isFile() || stat.isSymbolicLink()) {
    return unreadableAcl(platform,
      'integrity key file missing or not a regular file');
  }
  if (platform !== 'win32') {
    const mode = stat.mode & 0o777;
    const octal = `0o${mode.toString(8).padStart(3, '0')}`;
    const lax = (mode & 0o077) !== 0;
    return {
      status: lax ? 'lax' : 'restricted', platform,
      mode: octal, entries: [],
      readableByOthers: lax ? [`other (mode ${octal})`] : [],
      inherited: false,
    };
  }
  const user = resolveAclUser(spawnImpl, currentUser);
  if (!user) {
    return unreadableAcl(platform,
      'could not resolve current user (whoami); ACL left unverified');
  }
  const r = runAclTool(spawnImpl, 'icacls', [abs]);
  if (r.error || r.status !== 0) {
    return unreadableAcl(platform, summarizeAclOutput(r),
      { currentUser: user.principal });
  }
  const entries = parseIcaclsOutput(r.stdout, abs);
  if (entries.length === 0) {
    return unreadableAcl(platform,
      'icacls output contained no ACL entries; restriction unverified',
      { currentUser: user.principal });
  }
  const readableByOthers = entries
    .filter((e) => !e.deny && e.rights !== '' && !/^(n|none)$/i.test(e.rights)
      && !aclPrincipalAllowed(e.principal, user))
    .map((e) => e.principal);
  return {
    status: readableByOthers.length > 0 ? 'lax' : 'restricted',
    platform, currentUser: user.principal, entries, readableByOthers,
    inherited: entries.some((e) => e.inherited),
  };
}

// Apply the owner-only ACL to a NEWLY created private key file. Never
// throws for tool failures: any spawn/principal failure returns a typed
// degradation and leaves the file (and its generation) untouched apart
// from the bytes already written.
export function restrictIntegrityKeyAcl(abs, opts = {}) {
  const { spawnImpl, platform, currentUser } =
    aclOptions(opts, 'integrity key ACL restriction');
  if (typeof abs !== 'string' || abs === '') {
    throw err('INVALID_JOURNAL_INPUT', 'integrity key ACL restriction needs a path');
  }
  if (platform !== 'win32') {
    return {
      applied: false, status: 'unsupported', platform,
      reason: 'Windows ACL restriction not applicable; '
        + 'POSIX key creation uses mode 0o600',
    };
  }
  const stat = lstatOrNull(abs);
  if (!stat || !stat.isFile() || stat.isSymbolicLink()) {
    return {
      applied: false, status: 'degraded', platform,
      reason: 'integrity key file missing or not a regular file; ACL left unchanged',
    };
  }
  const user = resolveAclUser(spawnImpl, currentUser);
  if (!user) {
    return {
      applied: false, status: 'degraded', platform,
      reason: 'could not resolve current user (whoami); ACL left unchanged',
    };
  }
  const grant = ACL_SID_RE.test(user.principal)
    ? `*${user.principal}:(F)` : `${user.principal}:(F)`;
  const r = runAclTool(spawnImpl, 'icacls',
    [abs, '/inheritance:r', '/grant:r', grant]);
  if (r.error || r.status !== 0) {
    return {
      applied: false, status: 'degraded', platform,
      currentUser: user.principal,
      reason: summarizeAclOutput(r),
    };
  }
  return {
    applied: true, status: 'restricted', platform,
    currentUser: user.principal,
  };
}

function restrictCreatedPrivateKey(abs) {
  try {
    return restrictIntegrityKeyAcl(abs);
  } catch (e) {
    return {
      applied: false, status: 'degraded', platform: process.platform,
      reason: `${e.code ?? 'ERROR'}: ${e.message}`.slice(0, 300),
    };
  }
}

// ==== key rotation lineage ====
// A rotation is an immutable, canonical JSON record under integrity/rotations/.
// The record carries both public keys and is signed by the PREVIOUS private
// key. Records form a dense chain; the fixed journal-ed25519.pub file remains
// the genesis public key for a rotated journal, while each rotated generation
// lives under integrity/keys/<keyId>.{key,pub}. The latest record is the
// active key pointer, so committing a rotation is one atomic file rename.

const ROTATION_WRAPPER_KEYS = ['rotation', 'signature'];
const ROTATION_KEYS = ['schemaVersion', 'rotationSeq', 'createdAt',
  'previousKey', 'nextKey'];
const ROTATION_KEY_MATERIAL_KEYS = ['format', 'keyId', 'pem'];
const ROTATION_FILE = /^rotation-([0-9]{16})\.json$/;

function rotationFileName(seq) {
  return `rotation-${String(seq).padStart(16, '0')}.json`;
}

function rotationFileRel(p, seq) {
  return `${p.stateRel}/integrity/rotations/${rotationFileName(seq)}`;
}

function generationKeyRel(p, keyId, extension) {
  return `${p.stateRel}/integrity/keys/${keyId}.${extension}`;
}

function generationKeyAbs(p, keyId, extension) {
  return path.join(p.keysAbs, `${keyId}.${extension}`);
}

function validateRotationKeyMaterial(value, label) {
  closed(value, ROTATION_KEY_MATERIAL_KEYS, ROTATION_KEY_MATERIAL_KEYS,
    'INTEGRITY_KEY_MALFORMED', label);
  if (value.format !== 'pem-spki' || !KEY_ID.test(value.keyId)
      || typeof value.pem !== 'string' || value.pem.length > KEY_PEM_LIMIT) {
    throw err('INTEGRITY_KEY_MALFORMED', `${label} has invalid fields`);
  }
  const parsed = parsePublicKeyPem(value.pem, label, { requireCanonical: true });
  if (parsed.keyId !== value.keyId) {
    throw err('INTEGRITY_KEY_ROTATION_INVALID',
      `${label} keyId does not match the PEM`);
  }
  return parsed;
}

function validateRotationRecord(value) {
  const code = 'INTEGRITY_KEY_MALFORMED';
  closed(value, ROTATION_WRAPPER_KEYS, ROTATION_WRAPPER_KEYS,
    code, 'rotation record');
  const rotation = value.rotation;
  closed(rotation, ROTATION_KEYS, ROTATION_KEYS, code, 'key rotation');
  if (rotation.schemaVersion !== 1
      || !Number.isSafeInteger(rotation.rotationSeq) || rotation.rotationSeq < 0
      || !isoTime(rotation.createdAt)) {
    throw err(code, 'key rotation has invalid fields');
  }
  const previous = validateRotationKeyMaterial(
    rotation.previousKey, 'rotation previous key');
  const next = validateRotationKeyMaterial(rotation.nextKey, 'rotation next key');
  if (previous.keyId === next.keyId) {
    throw err('INTEGRITY_KEY_ROTATION_INVALID',
      'key rotation reuses the same key id');
  }
  const signature = value.signature;
  closed(signature, SIGNATURE_KEYS, SIGNATURE_KEYS, code, 'rotation signature');
  if (signature.alg !== 'ed25519' || !KEY_ID.test(signature.keyId)
      || typeof signature.sig !== 'string' || !SIG_B64.test(signature.sig)) {
    throw err(code, 'rotation signature has invalid fields');
  }
  if (signature.keyId !== previous.keyId) {
    throw err('INTEGRITY_KEY_ROTATION_INVALID',
      'rotation signature keyId does not match the previous key');
  }
  let valid = false;
  try {
    valid = crypto.verify(null,
      Buffer.from(canonicalJSON(rotation), 'utf8'),
      previous.publicKey, Buffer.from(signature.sig, 'base64'));
  } catch {
    valid = false;
  }
  if (!valid) {
    throw err('INTEGRITY_KEY_ROTATION_INVALID', 'rotation signature verification failed');
  }
  return {
    rotation, signature,
    previousPublicKey: previous.publicKey,
    nextPublicKey: next.publicKey,
  };
}

function readRotationRecord(abs) {
  const limited = readFileLimited(abs, ROTATION_FILE_LIMIT);
  if (limited.exceeded) {
    throw err('INTEGRITY_KEY_MALFORMED', 'rotation record exceeds limit');
  }
  const text = decodeUtf8Strict(
    limited.content, 'INTEGRITY_KEY_MALFORMED', 'rotation record');
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw err('INTEGRITY_KEY_MALFORMED', 'malformed rotation record');
  }
  const record = validateRotationRecord(value);
  const canonical = `${canonicalJSON({
    rotation: record.rotation, signature: record.signature,
  })}\n`;
  if (text !== canonical) {
    throw err('INTEGRITY_KEY_MALFORMED', 'rotation record is not canonical JSON');
  }
  return record;
}

// Read and authenticate the complete local rotation chain. Unknown committed
// files fail closed; `.tmp-*` names are ignored because atomicCreate can leave
// them after a hard crash before rename and they never became lineage.
function readRotationRecords(p) {
  const stat = lstatOrNull(p.rotationsAbs);
  if (!stat) return [];
  if (!stat.isDirectory()) {
    throw err('INTEGRITY_KEY_MALFORMED', 'rotation path is not a directory');
  }
  const listing = readDirBounded(p.rotationsAbs, MAX_ROTATION_RECORDS + 1);
  if (listing.truncated) {
    throw err('INTEGRITY_KEY_MALFORMED', 'rotation directory exceeds record bound');
  }
  const files = [];
  for (const entry of listing.entries) {
    if (entry.name.startsWith('.tmp-')) continue;
    const match = ROTATION_FILE.exec(entry.name);
    if (!match || !entry.isFile()) {
      throw err('INTEGRITY_KEY_MALFORMED',
        `unexpected rotation directory entry: ${entry.name}`);
    }
    files.push({ seq: Number(match[1]), name: entry.name });
  }
  files.sort((a, b) => a.seq - b.seq);
  if (files.length > MAX_ROTATION_RECORDS) {
    throw err('INTEGRITY_KEY_MALFORMED', 'rotation lineage exceeds record bound');
  }
  const records = [];
  const keyIds = new Set();
  for (let i = 0; i < files.length; i += 1) {
    if (files[i].seq !== i) {
      throw err('INTEGRITY_KEY_ROTATION_INVALID',
        'rotation records are not dense from sequence zero');
    }
    const record = readRotationRecord(path.join(p.rotationsAbs, files[i].name));
    if (record.rotation.rotationSeq !== i) {
      throw err('INTEGRITY_KEY_ROTATION_INVALID',
        'rotation record sequence does not match its file name');
    }
    if (i > 0) {
      const prior = records[i - 1];
      if (record.rotation.previousKey.keyId !== prior.rotation.nextKey.keyId
          || !samePublicKey(record.previousPublicKey, prior.nextPublicKey)) {
        throw err('INTEGRITY_KEY_ROTATION_INVALID',
          'rotation records do not form a continuous key chain');
      }
    }
    if (i === 0) keyIds.add(record.rotation.previousKey.keyId);
    if (keyIds.has(record.rotation.nextKey.keyId)) {
      throw err('INTEGRITY_KEY_ROTATION_INVALID',
        'rotation lineage reuses a key id');
    }
    keyIds.add(record.rotation.nextKey.keyId);
    records.push(record);
  }
  return records;
}

function activeKeyLocation(p, rotations) {
  if (rotations.length === 0) {
    return { keyAbs: p.keyAbs, pubAbs: p.pubAbs, legacy: true, keyId: null };
  }
  const keyId = rotations.at(-1).rotation.nextKey.keyId;
  return {
    keyAbs: generationKeyAbs(p, keyId, 'key'),
    pubAbs: generationKeyAbs(p, keyId, 'pub'),
    legacy: false,
    keyId,
  };
}

// The first rotation must be anchored to the untouched legacy public key and
// the latest generation public key must be the one committed in the lineage.
// Verification deliberately authenticates public material without reading any
// private key.
function validateRotationStorage(p, rotations) {
  if (rotations.length === 0) return;
  const genesis = readPublicKeyFile(p.pubAbs, 'journal genesis public key');
  if (genesis === null) {
    throw err('INTEGRITY_KEY_NOT_FOUND', 'journal genesis public key is missing');
  }
  if (!samePublicKey(genesis.publicKey, rotations[0].previousPublicKey)) {
    throw err('INTEGRITY_KEY_MISMATCH',
      'journal genesis public key does not match the rotation chain');
  }
  for (const record of rotations) {
    const keyId = record.rotation.nextKey.keyId;
    const current = readPublicKeyFile(
      generationKeyAbs(p, keyId, 'pub'), 'rotated journal public key');
    if (current === null) {
      throw err('INTEGRITY_KEY_NOT_FOUND',
        `rotated journal public key is missing: ${keyId}`);
    }
    if (!samePublicKey(current.publicKey, record.nextPublicKey)) {
      throw err('INTEGRITY_KEY_MISMATCH',
        'rotated journal public key does not match the rotation chain');
    }
  }
}

function rotationConnects(rotations, fromKeyId, toKeyId) {
  if (rotations.length === 0) return false;
  const lineage = [rotations[0].rotation.previousKey.keyId,
    ...rotations.map((record) => record.rotation.nextKey.keyId)];
  const from = lineage.indexOf(fromKeyId);
  return from !== -1 && lineage.indexOf(toKeyId) > from;
}

// Rotation is control-plane evidence, not a repair mechanism for an
// already-broken key transition. If a checkpoint tail exists, the active key
// must already be the tail key or a descendant of it through committed
// lineage; otherwise rotation would only add well-formed evidence on top of
// a chain that can never verify. Preview and apply share this fail-closed
// gate so a dry-run never advertises a rotation that apply must reject.
function assertActiveContinuesCheckpointChain(p, rotations, activeKeyId) {
  const tail = readTailLine(p.checkpointsAbs);
  if (tail === null) return;
  const latest = parseCheckpointLine(tail, 'checkpoint tail');
  const checkpointKeyId = latest.signature.keyId;
  if (checkpointKeyId !== activeKeyId
      && !rotationConnects(rotations, checkpointKeyId, activeKeyId)) {
    throw err('INTEGRITY_KEY_ROTATION_INVALID',
      'active signing key does not continue the checkpoint chain');
  }
}

// Signed-history evidence for the fail-closed key guards (661): committed
// rotations, a stored genesis public key, or a non-empty checkpoints file.
// Unsigned journal events alone are NOT signed history — the first explicit
// checkpoint legitimately generates the pair. Presence is checked with lstat
// only: no checkpoint parsing and no secret probing.
function hasSignedHistory(p, rotations) {
  if (rotations.length > 0) return true;
  if (lstatOrNull(p.pubAbs)?.isFile()) return true;
  const checkpoints = lstatOrNull(p.checkpointsAbs);
  return Boolean(checkpoints?.isFile() && checkpoints.size > 0);
}

const PRIVATE_KEY_CUSTODY_HINT =
  'journal signing history exists but the private signing key is missing; '
  + 'restore the private key from custody instead of generating a replacement';

// Fail closed when a checkpoint (or other generation) would have to invent
// a private key over existing signed history. First use — no rotations, no
// stored public key, no checkpoints — passes so generation stays legitimate.
function assertPrivateKeyOrFirstUse(p, rotations) {
  const active = activeKeyLocation(p, rotations);
  if (lstatOrNull(active.keyAbs)) return;
  if (!hasSignedHistory(p, rotations)) return;
  throw err('INTEGRITY_KEY_NOT_FOUND', PRIVATE_KEY_CUSTODY_HINT);
}

// Key loading under the journal lock. generate:true (the explicit
// checkpoint command) creates the legacy pair on first use; the auto-emit path
// passes generate:false and stays disarmed until then. After a rotation the
// active pair is generation-addressed and generate:true can never invent a
// replacement outside the committed lineage. A stored public key that does
// not match the private key fails closed — signing with a split pair would
// emit checkpoints no verifier can check.
function loadKeys(p, { generate }) {
  const rotations = readRotationRecords(p);
  validateRotationStorage(p, rotations);
  const active = activeKeyLocation(p, rotations);
  const keyStat = lstatOrNull(active.keyAbs);
  const pubStat = lstatOrNull(active.pubAbs);
  let privateKey;
  let publicKey;
  if (!keyStat) {
    if (rotations.length > 0) {
      throw err('INTEGRITY_KEY_NOT_FOUND', 'active journal signing key is missing');
    }
    if (!generate) return null;
    // 661 fail-closed: with signed history a missing private key is custody
    // loss, not first use. Throwing here — before any write — replaces the
    // old generate-then-fail path that left a spurious .key (public key
    // present, failing the later exclusive .pub write) or a spurious pair
    // (both absent, failing ROTATION_INVALID downstream).
    assertPrivateKeyOrFirstUse(p, rotations);
    mkdirpVerified(p.stateRootAbs, p.integrityAbs);
    const pair = crypto.generateKeyPairSync('ed25519');
    privateKey = pair.privateKey;
    publicKey = pair.publicKey;
    writeExclusive(p.keyAbs,
      Buffer.from(privateKey.export({ format: 'pem', type: 'pkcs8' })), 0o600);
    // Task 454: restrict the just-created private key (win32 ACL;
    // typed degradation otherwise — generation already succeeded).
    const keyAcl = restrictCreatedPrivateKey(p.keyAbs);
    writeExclusive(p.pubAbs,
      Buffer.from(publicKey.export({ format: 'pem', type: 'spki' })), 0o644);
    return { privateKey, publicKey, rotations, keyAcl };
  }
  privateKey = readPrivateKeyFile(active.keyAbs, 'journal signing key');
  if (privateKey === null) {
    throw err('INTEGRITY_KEY_NOT_FOUND', 'active journal signing key is missing');
  }
  publicKey = crypto.createPublicKey(privateKey);
  if (pubStat) {
    const stored = readPublicKeyFile(active.pubAbs, 'journal public key');
    if (stored === null) {
      throw err('INTEGRITY_KEY_NOT_FOUND', 'journal public key is missing');
    }
    if (!samePublicKey(stored.publicKey, publicKey)) {
      throw err('INTEGRITY_KEY_MISMATCH',
        'journal public key does not match the signing key');
    }
  } else {
    writeExclusive(active.pubAbs,
      Buffer.from(publicKey.export({ format: 'pem', type: 'spki' })), 0o644);
  }
  return { privateKey, publicKey, rotations };
}

// ==== emission ====

// Append one checkpoint under the already-held journal lock. Fails when
// the head is mid-operation: a checkpoint seals a quiescent journal so
// its chainHead is always re-derivable from persisted intents.
/**
 * @param {any} p
 * @param {{generate: boolean, at?: string}} options
 */
function appendCheckpointLocked(p, { generate, at }) {
  // Before headForCheckpoint: that helper can write (materialize/migrate
  // the head), and a diverged/malformed arbitration must fail closed
  // before ANY checkpoint-side write lands in either root.
  assertCheckpointWritable(p);
  if (generate) {
    // 661: validate private-key availability before ANY write on this path
    // — including the head materialization/migration headForCheckpoint may
    // perform — so a custody-loss checkpoint attempt mutates nothing. The
    // same guard inside loadKeys stays as defense in depth.
    const rotations = readRotationRecords(p);
    validateRotationStorage(p, rotations);
    assertPrivateKeyOrFirstUse(p, rotations);
  }
  const { head, bytes } = headForCheckpoint(p);
  if (head.activeOperation !== null) {
    throw err('JOURNAL_RECOVERY_REQUIRED', 'journal has an active operation');
  }
  const keys = loadKeys(p, { generate });
  if (!keys) return null;
  const tail = readTailLine(p.checkpointsAbs);
  let checkpointSeq = 0;
  let prevCheckpointDigest = null;
  let previousKeyId = null;
  let previousRecord = null;
  if (tail !== null) {
    const previous = parseCheckpointLine(tail, 'checkpoint tail');
    previousRecord = previous;
    checkpointSeq = previous.checkpoint.checkpointSeq + 1;
    prevCheckpointDigest = canonicalDigest(previous.checkpoint);
    previousKeyId = previous.signature.keyId;
  }
  const activeKeyId = keyIdOf(keys.publicKey);
  // 721 idempotency: sealing identity is the sealed head content —
  // (headSequence, chainHead) of the tail record. headSha256 is NOT part
  // of it: it binds the whole head.json bytes, whose bookkeeping fields
  // (pendingOperations) are rewritten by ack-only paths without sealing
  // any new event, so the same sealed head can carry a different
  // headSha256. When the tail already seals this head (auto-seal in
  // finalizeOperation followed by an explicit checkpoint, or repeated
  // explicit seals), append no duplicate — duplicates share
  // (sequence=headSequence, type=checkpoint) and the SIEM verifier
  // rightly rejects that self-produced export — and return the existing
  // record declared, unchanged. A distinct head (sequence or chainHead
  // differs) appends normally below; record format and chain linkage
  // are untouched. A key rotation between seals of the same head still
  // fails closed here on a disconnected lineage; when connected, the
  // transition marker is emitted at the next distinct head instead.
  if (previousRecord !== null
      && previousRecord.checkpoint.headSequence === head.lastSequence
      && previousRecord.checkpoint.chainHead === (head.chainHead ?? null)) {
    if (previousKeyId !== null && previousKeyId !== activeKeyId
        && !rotationConnects(keys.rotations, previousKeyId, activeKeyId)) {
      throw err('INTEGRITY_KEY_ROTATION_INVALID',
        'checkpoint signing key changed without a valid rotation chain');
    }
    return flatRecord(previousRecord);
  }
  const checkpoint = {
    schemaVersion: 1,
    checkpointSeq,
    createdAt: at ?? new Date().toISOString(),
    headSequence: head.lastSequence,
    headSha256: digestBytes(bytes),
    chainHead: head.chainHead ?? null,
    prevCheckpointDigest,
  };
  if (previousKeyId !== null && previousKeyId !== activeKeyId) {
    if (!rotationConnects(keys.rotations, previousKeyId, activeKeyId)) {
      throw err('INTEGRITY_KEY_ROTATION_INVALID',
        'checkpoint signing key changed without a valid rotation chain');
    }
    // Key lineage is embedded at the exact chain transition. Later
    // checkpoints under the new key omit the field, so legacy single-key
    // lines remain byte-compatible and sparse.
    checkpoint.supersedesKeyId = previousKeyId;
  }
  const signature = {
    alg: 'ed25519',
    keyId: activeKeyId,
    sig: crypto.sign(null, Buffer.from(canonicalJSON(checkpoint), 'utf8'),
      keys.privateKey).toString('base64'),
  };
  appendCheckpointLine(p.checkpointsAbs,
    canonicalJSON({ checkpoint, signature }), p.stateRootAbs);
  const flat = flatRecord({ checkpoint, signature });
  // Only a checkpoint that generated the key declares the ACL outcome:
  // the stored line and later seals under an existing key keep their
  // historical shape.
  if (keys.keyAcl) flat.keyAcl = keys.keyAcl;
  return flat;
}

// Auto-seal hook called from journal.mjs finalizeOperation while the
// journal lock is held. Opt-in posture: nothing is emitted and no keys
// are generated until an explicit createJournalCheckpoint (or a
// provisioned keypair) arms the journal. The seal resolves under the
// operational root like every checkpoint path (718); under a diverged
// or malformed arbitration appendCheckpointLocked's guard throws before
// writing and finalizeOperation degrades it to a warning.
export function maybeEmitCheckpoint(bound) {
  const p = projectPaths(bound);
  const rotations = readRotationRecords(p);
  const active = activeKeyLocation(p, rotations);
  if (!lstatOrNull(active.keyAbs)) return null;
  return appendCheckpointLocked(p, { generate: false });
}

// Emit a signed checkpoint for the current head. Generates the signing
// pair on first use, migrates a chainHead-less head in the same write,
// and appends under the journal lock so the seal always follows the
// latest committed state. opts.at injects a deterministic createdAt
// (validation is the same strict ISO the journal requires).
export function createJournalCheckpoint(bound, opts = {}) {
  closed(opts, ['at'], [], 'INVALID_JOURNAL_INPUT', 'checkpoint options');
  if (opts.at !== undefined && !isoTime(opts.at)) {
    throw err('INVALID_JOURNAL_INPUT', 'checkpoint timestamp must be canonical ISO');
  }
  let p = projectPaths(bound);
  assertCheckpointWritable(p);
  mkdirpVerified(p.stateRootAbs, p.journalAbs);
  const lock = acquireVerifiedLock(
    p.lockAbs, 'JOURNAL_LOCKED', 'journal lock already exists');
  try {
    p = projectPaths(bound);
    assertCheckpointWritable(p);
    return appendCheckpointLocked(p, { generate: true, at: opts.at });
  } finally {
    releaseVerifiedLock(lock);
  }
}

function loadExistingActiveKeypair(p, rotations) {
  validateRotationStorage(p, rotations);
  const active = activeKeyLocation(p, rotations);
  const privateKey = readPrivateKeyFile(active.keyAbs, 'journal signing key');
  if (privateKey === null) {
    // 661: the hint must follow the state. Without signed history this is
    // first use and checkpoint --apply is correct; with signed history the
    // private key was lost, checkpoint --apply cannot regenerate it (it
    // now fails closed), and rotation itself requires the active private
    // key — custody restoration is the only correct next step.
    if (hasSignedHistory(p, rotations)) {
      throw err('INTEGRITY_KEY_NOT_FOUND',
        `${PRIVATE_KEY_CUSTODY_HINT}; rotating requires the active private key`);
    }
    throw err('INTEGRITY_KEY_NOT_FOUND',
      'no journal signing key exists; run journal checkpoint --apply first');
  }
  const stored = readPublicKeyFile(active.pubAbs, 'journal public key');
  if (stored === null) {
    throw err('INTEGRITY_KEY_NOT_FOUND', 'journal public key is missing');
  }
  const publicKey = crypto.createPublicKey(privateKey);
  if (!samePublicKey(stored.publicKey, publicKey)) {
    throw err('INTEGRITY_KEY_MISMATCH',
      'journal public key does not match the signing key');
  }
  return {
    privateKey, publicKey,
    keyId: keyIdOf(publicKey),
    pem: publicKey.export({ format: 'pem', type: 'spki' }),
  };
}

function writeGenerationKeypair(p, keyId, privateKey, publicKey) {
  mkdirpVerified(p.stateRootAbs, p.keysAbs);
  atomicCreate(p.stateRootAbs, generationKeyAbs(p, keyId, 'pub'),
    Buffer.from(publicKey.export({ format: 'pem', type: 'spki' })), 0o644);
  atomicCreate(p.stateRootAbs, generationKeyAbs(p, keyId, 'key'),
    Buffer.from(privateKey.export({ format: 'pem', type: 'pkcs8' })), 0o600);
  // Task 454: same post-creation restriction for rotated generations.
  return restrictCreatedPrivateKey(generationKeyAbs(p, keyId, 'key'));
}

function writeRotationRecord(p, rotationSeq, record) {
  mkdirpVerified(p.stateRootAbs, p.rotationsAbs);
  const abs = path.join(p.rotationsAbs, rotationFileName(rotationSeq));
  atomicCreate(p.stateRootAbs, abs, Buffer.from(`${canonicalJSON(record)}\n`, 'utf8'), 0o644);
  return rotationFileRel(p, rotationSeq);
}

// Read-only rotation preview. The next key id is deliberately absent: it is
// random and generating a throwaway keypair would make the preview look more
// exact than the apply can truthfully be. The sequenced record path is exact.
export function prepareJournalKeyRotation(bound, opts = {}) {
  closed(opts, [], [], 'INVALID_JOURNAL_INPUT', 'key rotation options');
  const p = projectPaths(bound);
  const rotations = readRotationRecords(p);
  const active = loadExistingActiveKeypair(p, rotations);
  assertActiveContinuesCheckpointChain(p, rotations, active.keyId);
  if (rotations.length >= MAX_ROTATION_RECORDS) {
    throw err('INTEGRITY_KEY_ROTATION_INVALID', 'rotation lineage is full');
  }
  return {
    mode: 'dry-run', applied: false,
    plan: {
      verb: 'journal rotate-key',
      previousKeyId: active.keyId,
      supersedesKeyId: active.keyId,
      rotationSeq: rotations.length,
      rotationPath: rotationFileRel(p, rotations.length),
      createOnly: true,
      checkpointChain: 'continues',
    },
  };
}

// Rotate the active signing key without breaking checkpoint verification.
// Ordering is safety-critical: the complete next generation is written first,
// then exactly one immutable rotation record is atomically renamed into the
// dense lineage. That record is both the old-key-signed authorization evidence
// and the active-key pointer. A crash before the rename leaves only orphaned
// generation files; a crash after it exposes a complete, verifiable rotation.
// The old private key is not shredded: rotation is lineage continuity, not
// compromise recovery, and secure erasure cannot be promised portablely.
export function rotateJournalSigningKey(bound, opts = {}) {
  closed(opts, ['at'], [], 'INVALID_JOURNAL_INPUT', 'key rotation options');
  if (opts.at !== undefined && !isoTime(opts.at)) {
    throw err('INVALID_JOURNAL_INPUT', 'key rotation timestamp must be canonical ISO');
  }
  let p = projectPaths(bound);
  assertCheckpointWritable(p);
  mkdirpVerified(p.stateRootAbs, p.journalAbs);
  const lock = acquireVerifiedLock(
    p.lockAbs, 'JOURNAL_LOCKED', 'journal lock already exists');
  try {
    p = projectPaths(bound);
    assertCheckpointWritable(p);
    const rotations = readRotationRecords(p);
    const previous = loadExistingActiveKeypair(p, rotations);
    assertActiveContinuesCheckpointChain(p, rotations, previous.keyId);
    if (rotations.length >= MAX_ROTATION_RECORDS) {
      throw err('INTEGRITY_KEY_ROTATION_INVALID', 'rotation lineage is full');
    }
    const pair = crypto.generateKeyPairSync('ed25519');
    const nextPem = pair.publicKey.export({ format: 'pem', type: 'spki' });
    const nextKeyId = keyIdOf(pair.publicKey);
    if (nextKeyId === previous.keyId
        || rotationConnects(rotations, nextKeyId, previous.keyId)
        || rotationConnects(rotations, previous.keyId, nextKeyId)) {
      throw err('INTEGRITY_KEY_ROTATION_INVALID',
        'generated key collides with the existing rotation lineage');
    }
    const keyAcl = writeGenerationKeypair(
      p, nextKeyId, pair.privateKey, pair.publicKey);
    const rotation = {
      schemaVersion: 1,
      rotationSeq: rotations.length,
      createdAt: opts.at ?? new Date().toISOString(),
      previousKey: {
        format: 'pem-spki', keyId: previous.keyId, pem: previous.pem,
      },
      nextKey: {
        format: 'pem-spki', keyId: nextKeyId, pem: nextPem,
      },
    };
    const record = {
      rotation,
      signature: {
        alg: 'ed25519',
        keyId: previous.keyId,
        sig: crypto.sign(null, Buffer.from(canonicalJSON(rotation), 'utf8'),
          previous.privateKey).toString('base64'),
      },
    };
    const rotationPath = writeRotationRecord(p, rotations.length, record);
    return {
      mode: 'applied', applied: true,
      rotationSeq: rotation.rotationSeq,
      createdAt: rotation.createdAt,
      previousKeyId: previous.keyId,
      keyId: nextKeyId,
      supersedesKeyId: previous.keyId,
      rotationPath,
      publicKeyPath: generationKeyRel(p, nextKeyId, 'pub'),
      keyAcl,
      checkpointChain: 'continues',
    };
  } finally {
    releaseVerifiedLock(lock);
  }
}

// The distributed public key material, or null when the journal has
// never been armed. In a rotated journal this resolves through the signed
// rotation lineage to the active generation; the fixed legacy .pub remains
// only the genesis key. The key id is a convenience label — authentication
// is the signature verified against this exact PEM.
export function journalSigningPublicKey(bound) {
  const p = projectPaths(bound);
  const rotations = readRotationRecords(p);
  if (rotations.length > 0) {
    validateRotationStorage(p, rotations);
    const active = activeKeyLocation(p, rotations);
    const current = readPublicKeyFile(active.pubAbs, 'active journal public key');
    if (current === null) {
      throw err('INTEGRITY_KEY_NOT_FOUND', 'active journal public key is missing');
    }
    return {
      keyId: current.keyId,
      pem: current.pem,
      rel: generationKeyRel(p, current.keyId, 'pub'),
    };
  }
  const current = readPublicKeyFile(p.pubAbs, 'journal public key');
  if (current === null) return null;
  return {
    keyId: current.keyId,
    pem: current.pem,
    rel: `${p.stateRel}/integrity/${KEY_NAME}.pub`,
  };
}

// Public key for one checkpoint signature keyId. Unlike
// journalSigningPublicKey (the ACTIVE key), this lookup resolves retired keys
// through the authenticated rotation lineage, which is what an anchor for a
// pre-rotation latest checkpoint needs. It never falls back to another key:
// absence is reported as null and the caller must fail rather than substitute.
export function journalCheckpointPublicKey(bound, keyId) {
  if (!KEY_ID.test(keyId)) {
    throw err('INVALID_JOURNAL_INPUT', 'checkpoint keyId must be a 16-char hex fingerprint');
  }
  const p = projectPaths(bound);
  const keyring = verificationKeyring(p);
  if (keyring.missing) return null;
  const publicKey = keyring.keys.get(keyId);
  if (publicKey === undefined) return null;
  const rotated = keyring.rotations.length > 0;
  const genesisKeyId = rotated
    ? keyring.rotations[0].rotation.previousKey.keyId : keyring.activeKeyId;
  return {
    keyId,
    pem: publicKey.export({ format: 'pem', type: 'spki' }),
    rel: rotated && keyId !== genesisKeyId
      ? generationKeyRel(p, keyId, 'pub')
      : `${p.stateRel}/integrity/${KEY_NAME}.pub`,
  };
}

// ==== verification ====

// Public-key ring for checkpoint verification. Legacy single-key journals use
// exactly the fixed .pub they always used. Rotated journals authenticate the
// dense signed lineage, anchor its first previous key to the untouched legacy
// genesis .pub, and expose every retired public key embedded in the signed
// rotation records. No private key is read here.
function verificationKeyring(p) {
  const rotations = readRotationRecords(p);
  validateRotationStorage(p, rotations);
  const keys = new Map();
  if (rotations.length === 0) {
    const current = readPublicKeyFile(p.pubAbs, 'journal public key');
    if (current === null) return { missing: true, keys, rotations, activeKeyId: null };
    keys.set(current.keyId, current.publicKey);
    return {
      missing: false, keys, rotations, activeKeyId: current.keyId,
    };
  }
  keys.set(rotations[0].rotation.previousKey.keyId, rotations[0].previousPublicKey);
  for (const record of rotations) {
    keys.set(record.rotation.nextKey.keyId, record.nextPublicKey);
  }
  return {
    missing: false, keys, rotations,
    activeKeyId: rotations.at(-1).rotation.nextKey.keyId,
  };
}

function verifySignatures(p, records, push, canonicalCache = null) {
  if (records.length === 0) {
    push('checkpoint-signatures', false, { reason: 'no verifiable checkpoints' });
    return false;
  }
  let keyring;
  try {
    keyring = verificationKeyring(p);
  } catch (e) {
    push('checkpoint-signatures', false, {
      reason: 'key lineage unreadable', code: e.code, message: e.message,
    });
    return false;
  }
  if (keyring.missing) {
    push('checkpoint-signatures', false, { reason: 'public key missing' });
    return false;
  }
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    const publicKey = keyring.keys.get(record.signature.keyId);
    if (publicKey === undefined) {
      push('checkpoint-signatures', false, {
        line: i,
        reason: keyring.rotations.length === 0
          ? 'keyId differs from the local public key'
          : 'no public key for checkpoint keyId',
        keyId: record.signature.keyId,
      });
      return false;
    }
    let valid = false;
    try {
      const canonicalCheckpoint = canonicalCache?.get(record)?.canonical
        ?? canonicalJSON(record.checkpoint);
      valid = crypto.verify(null,
        Buffer.from(canonicalCheckpoint, 'utf8'),
        publicKey, Buffer.from(record.signature.sig, 'base64'));
    } catch {
      valid = false;
    }
    if (!valid) {
      push('checkpoint-signatures', false, { line: i, reason: 'invalid signature' });
      return false;
    }
  }

  const firstSupersedes = records[0].checkpoint.supersedesKeyId;
  if (firstSupersedes !== undefined && firstSupersedes !== null) {
    push('checkpoint-signatures', false, {
      line: 0, reason: 'genesis checkpoint cannot supersede a key',
    });
    return false;
  }
  for (let i = 1; i < records.length; i += 1) {
    const previousKeyId = records[i - 1].signature.keyId;
    const currentKeyId = records[i].signature.keyId;
    const declared = records[i].checkpoint.supersedesKeyId ?? null;
    if (previousKeyId === currentKeyId) {
      if (declared !== null) {
        push('checkpoint-signatures', false, {
          line: i, reason: 'unexpected supersedesKeyId without key change',
        });
        return false;
      }
      continue;
    }
    if (declared !== previousKeyId) {
      push('checkpoint-signatures', false, {
        line: i, reason: 'key change does not declare the previous key id',
        expected: previousKeyId, actual: declared,
      });
      return false;
    }
    if (!rotationConnects(keyring.rotations, previousKeyId, currentKeyId)) {
      push('checkpoint-signatures', false, {
        line: i, reason: 'no signed rotation chain connects the checkpoint keys',
        previousKeyId, keyId: currentKeyId,
      });
      return false;
    }
  }

  if (keyring.rotations.length === 0) {
    push('checkpoint-signatures', true, { keyId: keyring.activeKeyId });
  } else {
    push('checkpoint-signatures', true, {
      activeKeyId: keyring.activeKeyId,
      keyIds: [...keyring.keys.keys()],
      rotationCount: keyring.rotations.length,
    });
  }
  return true;
}

// Offline integrity audit. Every check is reported; the aggregate `ok`
// is the conjunction of all of them. `signed` is true only when every
// checkpoint signature verified against the local public key. An
// unsigned journal is reported explicitly (ok:false, signed:false),
// never silently accepted — the opt-in posture is fail-visible.
export function verifyJournalIntegrity(bound, opts = {}) {
  closed(opts, ['expectDigest', 'skipChainScan', 'externalAnchor'], [],
    'INVALID_JOURNAL_INPUT', 'verify options');
  if (opts.expectDigest !== undefined && !hash(opts.expectDigest)) {
    throw err('INVALID_JOURNAL_INPUT', 'expectDigest must be a sha256 hex digest');
  }
  // External anchor reference (task 442): the digest-level identity of
  // one checkpoint as exported off-machine (`journal export-anchor`).
  // Unlike expectDigest — which names the LAST checkpoint — this is a
  // prefix comparison: the record at checkpointSeq must still carry the
  // anchored digest/chainHead/headSequence/keyId, while legitimate
  // checkpoints after it may follow. A complete rewrite that keeps the
  // signing keypair (so every local signature still verifies) fails
  // here because its seq-N digest/chainHead differ from the anchor.
  let externalExpected = null;
  if (opts.externalAnchor !== undefined) {
    const anchorKeys = ['checkpointDigest', 'checkpointSeq', 'chainHead',
      'headSequence', 'keyId'];
    closed(opts.externalAnchor, anchorKeys, anchorKeys,
      'INVALID_JOURNAL_INPUT', 'external anchor reference');
    const a = opts.externalAnchor;
    if (!hash(a.checkpointDigest) || !hash(a.chainHead)
        || !KEY_ID.test(a.keyId)
        || !Number.isSafeInteger(a.checkpointSeq) || a.checkpointSeq < 0
        || !Number.isSafeInteger(a.headSequence) || a.headSequence < 0) {
      throw err('INVALID_JOURNAL_INPUT',
        'external anchor reference has invalid fields');
    }
    externalExpected = {
      checkpointDigest: a.checkpointDigest,
      chainHead: a.chainHead,
      headSequence: a.headSequence,
      keyId: a.keyId,
    };
  }
  const anchorSummary = (flat) => (flat === null ? null : {
    checkpointDigest: flat.digest,
    chainHead: flat.chainHead,
    headSequence: flat.headSequence,
    keyId: flat.keyId,
  });
  const p = projectPaths(bound);
  const checks = [];
  const push = (name, ok, detail) => {
    const entry = { name, ok };
    if (detail !== undefined) entry.detail = detail;
    checks.push(entry);
    return ok;
  };

  const listing = readCheckpointLines(p.checkpointsAbs);
  if (listing.status !== 'ok' || listing.lines.length === 0) {
    push('checkpoints-file', false, {
      status: listing.status === 'ok' ? 'empty' : listing.status,
      reason: listing.reason ?? null,
    });
    if (externalExpected !== null) {
      push('external-anchor', false, {
        checkpointSeq: opts.externalAnchor.checkpointSeq,
        expected: externalExpected,
        actual: null,
      });
    }
    return { ok: false, signed: false, checks, lastCheckpoint: null };
  }
  push('checkpoints-file', true, { count: listing.lines.length });

  const records = [];
  // Per-run canonical cache (P-08): each checkpoint's canonical
  // checkpoint JSON and digest are computed once and reused by the chain
  // linkage, signature verification and flat projection.
  const canonicalCache = new WeakMap();
  let formatOk = true;
  for (let i = 0; i < listing.lines.length; i += 1) {
    let record;
    let text;
    try {
      text = decodeUtf8Strict(
        listing.lines[i], 'JOURNAL_MALFORMED', 'checkpoint line');
      record = parseCheckpointLine(text);
      if (text !== canonicalJSON(record)) {
        throw err('JOURNAL_MALFORMED', 'checkpoint line is not canonical JSON');
      }
      const canonical = canonicalJSON(record.checkpoint);
      canonicalCache.set(record, {
        canonical,
        digest: crypto.createHash('sha256').update(canonical, 'utf8')
          .digest('hex'),
      });
    } catch (e) {
      push('checkpoint-format', false,
        { line: i, code: e.code, message: e.message });
      formatOk = false;
      break;
    }
    records.push(record);
  }
  if (formatOk) push('checkpoint-format', true);

  // A broken prefix does not stop the audit: signature and head checks
  // still run over the parsed records so the report shows every layer
  // that holds and the first one that does not.
  let chainOk = true;
  for (let i = 0; i < records.length; i += 1) {
    const c = records[i].checkpoint;
    if (c.checkpointSeq !== i) {
      chainOk = push('checkpoint-chain', false, {
        line: i, field: 'checkpointSeq', expected: i, actual: c.checkpointSeq,
      });
      break;
    }
    const expectedPrev = i === 0 ? null
      : canonicalCache.get(records[i - 1]).digest;
    if (c.prevCheckpointDigest !== expectedPrev) {
      chainOk = push('checkpoint-chain', false,
        { line: i, field: 'prevCheckpointDigest' });
      break;
    }
    if (i > 0 && c.headSequence < records[i - 1].checkpoint.headSequence) {
      chainOk = push('checkpoint-chain', false,
        { line: i, field: 'headSequence', reason: 'head sequence regression' });
      break;
    }
  }
  if (chainOk) push('checkpoint-chain', true);

  const lastCheckpoint = records.length
    ? flatRecord(records.at(-1), canonicalCache) : null;
  // `signed` asserts the whole file: every line parsed, chained and
  // signature-verified. A valid prefix under a broken tail is reported
  // per-check, but never summarized as signed.
  const signed = verifySignatures(p, records, push, canonicalCache)
    && formatOk && chainOk;

  let headInfo = null;
  try {
    headInfo = headForVerify(p);
    if (headInfo === null) {
      push('journal-head', false, { reason: 'head.json missing' });
    } else {
      push('journal-head', true);
    }
  } catch (e) {
    push('journal-head', false, { code: e.code, message: e.message });
  }

  if (headInfo !== null && lastCheckpoint !== null) {
    const { head, bytes } = headInfo;
    push('head-sequence', head.lastSequence >= lastCheckpoint.headSequence, {
      headSequence: head.lastSequence,
      checkpointSequence: lastCheckpoint.headSequence,
    });
    // Informational: exact-byte equality with the sealed head means no
    // journal write happened since the checkpoint. Divergence afterwards
    // is expected (commits, ack-driven pending counts) and is arbitrated
    // by head-sequence and the chain checks, not by this byte compare.
    push('head-anchor', true, {
      sealed: digestBytes(bytes) === lastCheckpoint.headSha256,
      headSha256: digestBytes(bytes),
      checkpointSha256: lastCheckpoint.headSha256,
    });
    if (head.activeOperation !== null) {
      push('journal-quiescent', false,
        { activeOperation: head.activeOperation.operationId });
    }
    if (!opts.skipChainScan) {
      // One pass over the persisted intents computes the full chain and
      // the checkpoint prefix together (P-08): each event's canonical
      // digest is computed once instead of once per recompute pass.
      const needFull = head.chainHead !== undefined;
      const needPrefix = lastCheckpoint.chainHead !== null;
      let events = null;
      let chainError = null;
      if (needFull || needPrefix) {
        try {
          events = persistedEvents(p.journalAbs);
        } catch (e) {
          chainError = e;
        }
      }
      let recomputed = null;
      let prefix = null;
      if (chainError === null && events !== null) {
        let chain = journalChainSeed();
        let prefixAt = needPrefix ? null : undefined;
        const upto = needPrefix ? lastCheckpoint.headSequence : -1;
        try {
          for (const event of events) {
            if (needPrefix && prefixAt === null
                && event.journalSequence > upto) {
              prefixAt = chain;
            }
            if (needFull || prefixAt === null) {
              try {
                chain = journalChainFold(chain, event);
              } catch (e) {
                if (e.code === 'INVALID_JSON_VALUE') {
                  throw err('JOURNAL_MALFORMED',
                    'journal event is not canonical JSON data');
                }
                throw e;
              }
            } else if (needPrefix && prefixAt !== null) {
              break; // full chain not requested and prefix already captured
            }
          }
        } catch (e) {
          chainError = e;
        }
        if (chainError === null) {
          recomputed = chain;
          if (needPrefix) prefix = prefixAt === null ? chain : prefixAt;
        }
      } else if (chainError === null) {
        recomputed = journalChainSeed();
        prefix = journalChainSeed();
      }
      if (needFull) {
        if (chainError !== null) {
          push('event-chain', false,
            { code: chainError.code, message: chainError.message });
        } else {
          push('event-chain', recomputed === head.chainHead, {
            expected: head.chainHead, actual: recomputed,
          });
        }
      } else {
        push('event-chain', true, { status: 'head predates chainHead' });
      }
      if (needPrefix) {
        if (chainError !== null) {
          push('checkpoint-anchor', false,
            { code: chainError.code, message: chainError.message });
        } else {
          push('checkpoint-anchor', prefix === lastCheckpoint.chainHead, {
            expected: lastCheckpoint.chainHead, actual: prefix,
          });
        }
      } else {
        push('checkpoint-anchor', true, { status: 'checkpoint predates chainHead' });
      }
    }
  }

  if (opts.expectDigest !== undefined) {
    push('expect-digest',
      lastCheckpoint !== null && opts.expectDigest === lastCheckpoint.digest, {
        expected: opts.expectDigest,
        actual: lastCheckpoint === null ? null : lastCheckpoint.digest,
      });
  }

  if (externalExpected !== null) {
    const a = opts.externalAnchor;
    const record = a.checkpointSeq < records.length
      ? flatRecord(records[a.checkpointSeq], canonicalCache) : null;
    const matches = record !== null
      && record.checkpointSeq === a.checkpointSeq
      && record.digest === a.checkpointDigest
      && record.chainHead === a.chainHead
      && record.headSequence === a.headSequence
      && record.keyId === a.keyId;
    push('external-anchor', matches, {
      checkpointSeq: a.checkpointSeq,
      expected: externalExpected,
      actual: anchorSummary(record),
    });
  }

  return { ok: checks.every((check) => check.ok), signed, checks, lastCheckpoint };
}
