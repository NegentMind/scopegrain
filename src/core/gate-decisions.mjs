// SPDX-License-Identifier: Apache-2.0
// Append-only gate-decision log (task 553): every native-gate decision
// (`task gate`, invoked by the generated host bridges) is recorded as one
// JSON line at <paths.state>/gate-decisions.jsonl. The store is
// deliberately NOT the journaled operation store: journal events are
// workspace-enrolled record mutations with snapshot blobs and a pending
// projection outbox (`journal list` shows only unacked operations), none
// of which a per-edit decision is. This log is a local, closed-schema
// audit trail with its own minimal integrity chain:
//
// - writes are serialized by the verified lock at
//   <paths.state>/gate-decisions.jsonl.lock (the locks.mjs discipline:
//   a dead writer's lock is reclaimed, a live writer's never is);
//   contenders retry briefly instead of losing the record;
// - each line carries prevHash/hash (sha256 over the canonical record
//   without `hash`), chained from the genesis seed
//   sha256('scopegrain-gate-decisions-v1') and continued across rotated
//   segments, so doctor can verify the whole history;
// - rotation is by the writer, under the same lock, before an append
//   that would cross the segment bounds (operation-limits
//   maxDocumentBytes, or 1000 lines — the worklog reader window): the
//   segment moves whole and immutable to
//   <paths.state>/gate-decisions/archive/gate-decisions-<stamp>-<rand>.jsonl
//   and is never deleted by the harness; archival/deletion beyond
//   rotation is the operator's, outside these declared paths. The
//   record about to be written is built BEFORE the rename, and a
//   crash inside the remaining rename->append window (archive moved,
//   no/empty active segment) recovers on the next append by chaining
//   from the last archived segment's tail instead of genesis — the
//   window can lose that one decision's line, but it cannot silently
//   fork the chain doctor verifies (task 644(1));
// - a recording failure is reported to the caller (the gate surfaces it
//   as decisionLog.recorded=false) and never changes the decision that
//   was already computed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { canonicalDigest } from './digests.mjs';
import { err } from './errors.mjs';
import {
  decodeUtf8Strict, lstatOrNull, readFileLimited, renameSyncWithRetry,
} from './fsx.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from './locks.mjs';
import {
  assertOperationalWritable, isInside, mkdirpVerified,
  resolveInside, resolveOperationalForContext,
} from './paths.mjs';
import { loadLimits } from './policy.mjs';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH_RE = /^[0-9a-f]{64}$/;
const HOST_RE = /^[a-z][a-z0-9-]{0,31}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,127}$/;
const ACTION_RE = /^[^\s]{1,64}$/;
const ERROR_CODE_RE = /^[A-Z][A-Z0-9_]*$/;
const ARCHIVE_NAME_RE = /^gate-decisions-[A-Za-z0-9.:-]+-[0-9a-f]{6}\.jsonl$/;

const RECORD_KEYS = [
  'schemaVersion', 'at', 'taskId', 'taskSlug', 'host', 'action', 'paths',
  'decision', 'reason', 'error', 'prevHash', 'hash',
];
const INPUT_KEYS = [
  'taskId', 'taskSlug', 'host', 'action', 'paths', 'decision', 'reason',
  'error',
];
const DECISIONS = new Set(['allow', 'deny', 'ask', 'error']);

const MAX_LINE_BYTES = 16 * 1024;
const MAX_ACTIVE_LINES = 1000;
const MAX_PATHS = 8;
const MAX_PATH_CHARS = 4096;
const MAX_TEXT_CHARS = 2000;
const LOCK_RETRY_MS = 3000;
const LOCK_POLL_MS = 25;
const MAX_SCAN_LINES = 1000000;

export const GATE_DECISIONS_GENESIS = crypto.createHash('sha256')
  .update('scopegrain-gate-decisions-v1', 'utf8').digest('hex');

// Error-entry path form (task 644(3)): entries with decision=error
// are recorded from the caller's raw --path, which host payloads
// carry absolute. A contained path is stored root-relative — the
// same form the ok path records via pathCheck — so an error entry
// never leaks a raw absolute host path. A path escaping the root
// has no root-relative form; the raw value is kept as the evidence
// of the escape attempt. Only error entries are rewritten: allow/
// deny/ask entries keep their pathCheck-normalized paths untouched.
// Recorded paths name PROJECT files, so relativization stays against
// ctx.projectRoot by design (723): the operational root arbitrates only
// where the log itself lives, never what its entries point at.
function errorEntryPath(ctx, raw) {
  if (raw === '') return raw;
  try {
    const abs = path.isAbsolute(raw)
      ? path.resolve(raw)
      : path.resolve(ctx.projectRoot, raw);
    if (!isInside(ctx.projectRoot, abs)) return raw;
    const rel = path.relative(ctx.projectRoot, abs).split(path.sep).join('/');
    return rel === '' ? '.' : rel;
  } catch {
    return raw;
  }
}

function clipText(value) {
  if (value === null || value === undefined) return null;
  const text = String(value);
  return text.length > MAX_TEXT_CHARS
    ? `${text.slice(0, MAX_TEXT_CHARS - 1)}…` : text;
}

function isoTime(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(Date.parse(value)).toISOString() === value;
}

function validateFields(fields, code, label) {
  if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) {
    throw err(code, `${label} must be an object`);
  }
  for (const key of Object.keys(fields)) {
    if (!INPUT_KEYS.includes(key)) {
      throw err(code, `${label} received unknown key '${key}'`);
    }
  }
  for (const key of INPUT_KEYS) {
    if (!Object.hasOwn(fields, key)) {
      throw err(code, `${label} is missing '${key}'`);
    }
  }
  if (fields.taskId !== null && !UUID_RE.test(fields.taskId ?? '')) {
    throw err(code, `${label}.taskId must be a UUID or null`);
  }
  if (fields.taskSlug !== null
      && (typeof fields.taskSlug !== 'string'
        || !SLUG_RE.test(fields.taskSlug))) {
    throw err(code, `${label}.taskSlug must be a slug or null`);
  }
  if (fields.host !== null
      && (typeof fields.host !== 'string' || !HOST_RE.test(fields.host))) {
    throw err(code, `${label}.host must be a host token or null`);
  }
  if (typeof fields.action !== 'string' || !ACTION_RE.test(fields.action)) {
    throw err(code, `${label}.action must be a non-empty token`);
  }
  if (!Array.isArray(fields.paths) || fields.paths.length > MAX_PATHS
      || !fields.paths.every((p) => typeof p === 'string' && p !== ''
        // eslint-disable-next-line no-control-regex
        && p.length <= MAX_PATH_CHARS && !/[\r\n\u0000]/.test(p))) {
    throw err(code,
      `${label}.paths must be an array of at most ${MAX_PATHS} path strings`);
  }
  if (!DECISIONS.has(fields.decision)) {
    throw err(code,
      `${label}.decision must be one of ${[...DECISIONS].join('|')}`);
  }
  if (fields.reason !== null && typeof fields.reason !== 'string') {
    throw err(code, `${label}.reason must be a string or null`);
  }
  if (fields.error !== null) {
    const e = fields.error;
    if (e === null || typeof e !== 'object' || Array.isArray(e)
        || Object.keys(e).length !== 2
        || typeof e.code !== 'string' || !ERROR_CODE_RE.test(e.code)
        || typeof e.message !== 'string') {
      throw err(code,
        `${label}.error must be null or {code,message}`);
    }
  }
  return fields;
}

function recordIssues(record) {
  const issues = [];
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    return ['record is not an object'];
  }
  for (const key of Object.keys(record)) {
    if (!RECORD_KEYS.includes(key)) issues.push(`unknown key '${key}'`);
  }
  for (const key of RECORD_KEYS) {
    if (!Object.hasOwn(record, key)) issues.push(`missing '${key}'`);
  }
  if (issues.length > 0) return issues;
  if (record.schemaVersion !== 1) issues.push('schemaVersion must be 1');
  if (!isoTime(record.at)) issues.push('at must be canonical ISO');
  if (record.taskId !== null && !UUID_RE.test(record.taskId ?? '')) {
    issues.push('taskId must be a UUID or null');
  }
  if (record.taskSlug !== null
      && (typeof record.taskSlug !== 'string'
        || !SLUG_RE.test(record.taskSlug))) {
    issues.push('taskSlug must be a slug or null');
  }
  if (record.host !== null
      && (typeof record.host !== 'string' || !HOST_RE.test(record.host))) {
    issues.push('host must be a host token or null');
  }
  if (typeof record.action !== 'string' || !ACTION_RE.test(record.action)) {
    issues.push('action must be a non-empty token');
  }
  if (!Array.isArray(record.paths) || record.paths.length > MAX_PATHS
      || !record.paths.every((p) => typeof p === 'string' && p !== ''
        // eslint-disable-next-line no-control-regex
        && p.length <= MAX_PATH_CHARS && !/[\r\n\u0000]/.test(p))) {
    issues.push('paths are invalid');
  }
  if (!DECISIONS.has(record.decision)) issues.push('decision is invalid');
  if (record.reason !== null
      && (typeof record.reason !== 'string'
        || record.reason.length > MAX_TEXT_CHARS + 1)) {
    issues.push('reason is invalid');
  }
  if (record.error !== null) {
    const e = record.error;
    if (e === null || typeof e !== 'object' || Array.isArray(e)
        || Object.keys(e).length !== 2
        || typeof e.code !== 'string' || !ERROR_CODE_RE.test(e.code)
        || typeof e.message !== 'string'
        || e.message.length > MAX_TEXT_CHARS + 1) {
      issues.push('error is invalid');
    }
  }
  if (!HASH_RE.test(record.prevHash ?? '')) issues.push('prevHash is invalid');
  if (!HASH_RE.test(record.hash ?? '')) issues.push('hash is invalid');
  return issues;
}

function recordDigestBase(record) {
  const { hash, ...base } = record;
  return base;
}

// Operational containment root (723): every path below lives under
// paths.state, so it resolves under the operational root arbitrated by
// the 716 primitive (global subtree when registered+mirrored and in
// sync/ahead, declared local fallback otherwise; no env = project root,
// byte-identical). Ctxs without operational fields (hand-built
// {projectRoot, config} shapes) recompute locally via the shared helper.
function operationalRootAbs(ctx) {
  return resolveOperationalForContext(ctx).rootAbs;
}

function stateAbs(ctx) {
  return resolveInside(operationalRootAbs(ctx), ctx.config.paths.state,
    'paths.state');
}

export function gateDecisionsRel(ctx) {
  return `${ctx.config.paths.state}/gate-decisions.jsonl`;
}

export function gateDecisionsPath(ctx) {
  return resolveInside(operationalRootAbs(ctx), gateDecisionsRel(ctx),
    'gate decisions');
}

function archiveRel(ctx) {
  return `${ctx.config.paths.state}/gate-decisions/archive`;
}

function archiveAbs(ctx) {
  return resolveInside(operationalRootAbs(ctx), archiveRel(ctx),
    'gate decisions archive');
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

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function acquireGateLock(lockAbs) {
  const deadline = Date.now() + LOCK_RETRY_MS;
  for (;;) {
    try {
      return acquireVerifiedLock(lockAbs, 'GATE_DECISION_LOCKED',
        'gate-decisions log is locked by another live writer');
    } catch (e) {
      if (!e || e.code !== 'GATE_DECISION_LOCKED' || Date.now() >= deadline) {
        throw e;
      }
      sleepMs(LOCK_POLL_MS);
    }
  }
}

// Hash of the last complete line, read from a bounded tail window. A
// malformed or unterminated tail is a recording failure the caller
// reports — never a guess at a predecessor.
function tailHash(abs) {
  const stat = lstatOrNull(abs);
  if (!stat) return GATE_DECISIONS_GENESIS;
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw err('GATE_DECISIONS_MALFORMED',
      'gate-decisions log is not a regular file');
  }
  const size = Number(stat.size);
  if (size === 0) return GATE_DECISIONS_GENESIS;
  const window = Math.min(size, 64 * 1024);
  const fd = fs.openSync(abs, 'r');
  try {
    const buf = Buffer.alloc(window);
    let offset = 0;
    while (offset < window) {
      const count = fs.readSync(fd, buf, offset, window - offset,
        size - window + offset);
      if (count <= 0) throw err('READ_FAILED', 'gate-decisions tail read failed');
      offset += count;
    }
    if (buf[window - 1] !== 0x0a) {
      throw err('GATE_DECISIONS_MALFORMED',
        'gate-decisions log has an unterminated tail');
    }
    const previous = buf.lastIndexOf(0x0a, window - 2);
    if (previous === -1 && size > window) {
      throw err('GATE_DECISIONS_MALFORMED',
        'gate-decisions last line exceeds the tail window');
    }
    const text = decodeUtf8Strict(buf.subarray(previous + 1, window - 1),
      'GATE_DECISIONS_MALFORMED', 'gate-decisions line');
    let record;
    try {
      record = JSON.parse(text);
    } catch {
      throw err('GATE_DECISIONS_MALFORMED',
        'gate-decisions last line is malformed JSON');
    }
    if (record === null || typeof record !== 'object'
        || !HASH_RE.test(record.hash ?? '')) {
      throw err('GATE_DECISIONS_MALFORMED',
        'gate-decisions last line has no valid hash');
    }
    return record.hash;
  } finally {
    fs.closeSync(fd);
  }
}

// Prev-hash continuation after a crash in the rotate->append window
// (task 644(1)): when the active segment is missing or empty but
// archived segments exist, genesis would fork the chain — continue
// from the last archived segment's tail instead. A malformed archive
// tail surfaces as a recording failure via tailHash, never a guess.
function lastArchivedHash(ctx) {
  const { segments } = listArchiveSegments(ctx);
  if (segments.length === 0) return GATE_DECISIONS_GENESIS;
  return tailHash(path.join(archiveAbs(ctx), segments.at(-1)));
}

function rotateSegment(ctx, abs) {
  const dirAbs = archiveAbs(ctx);
  mkdirpVerified(operationalRootAbs(ctx), dirAbs);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = `gate-decisions-${stamp}`
    + `-${crypto.randomBytes(3).toString('hex')}.jsonl`;
  renameSyncWithRetry(abs, path.join(dirAbs, name));
  syncDir(dirAbs);
}

// Append one decision under the verified lock. Returns the stored
// record (chain fields included). Throws on any recording failure;
// callers that must preserve an already-computed gate decision catch
// and report instead of propagating (see src/cli/task.mjs gate).
export function appendGateDecision(ctx, fields) {
  validateFields(fields, 'INVALID_VALUE', 'gate decision');
  // Write guard (723, 716 posture): appending is a paths.state WRITE, so
  // both-sides divergence / a malformed global home fail closed typed
  // BEFORE the state dir, lock file or log line is created. The caller
  // (task gate) reports this as a recording failure (recorded=false) and
  // never lets it invert the computed decision.
  assertOperationalWritable(resolveOperationalForContext(ctx),
    'gate-decision log');
  const absState = stateAbs(ctx);
  mkdirpVerified(operationalRootAbs(ctx), absState);
  const abs = gateDecisionsPath(ctx);
  const lock = acquireGateLock(`${abs}.lock`);
  let result;
  let failure;
  try {
    // Re-arbitrate and re-prove containment under the lock (planted
    // junctions and post-bind divergence included).
    assertOperationalWritable(resolveOperationalForContext(ctx),
      'gate-decision log');
    resolveInside(operationalRootAbs(ctx), gateDecisionsRel(ctx),
      'gate decisions');
    const cap = loadLimits().maxDocumentBytes;
    let prevHash;
    // Rotation is deferred until the record is built (task 644(1)):
    // a crash or failure before the rename archive-moves nothing, and
    // a crash after it recovers via lastArchivedHash on the next append.
    let rotate = false;
    const stat = lstatOrNull(abs);
    if (!stat) {
      prevHash = lastArchivedHash(ctx);
    } else if (stat.isSymbolicLink() || !stat.isFile()) {
      throw err('GATE_DECISIONS_MALFORMED',
        'gate-decisions log is not a regular file');
    } else if (Number(stat.size) > cap) {
      prevHash = tailHash(abs);
      rotate = true;
    } else {
      const limited = readFileLimited(abs, cap);
      if (limited.exceeded) throw err('DOCUMENT_TOO_LARGE',
        'gate-decisions log exceeds document limit');
      const text = decodeUtf8Strict(limited.content,
        'GATE_DECISIONS_MALFORMED', 'gate-decisions log');
      const lines = text.split('\n').filter((l) => l.trim() !== '');
      if (lines.length >= MAX_ACTIVE_LINES) {
        prevHash = tailHash(abs);
        rotate = true;
      } else if (lines.length === 0) {
        prevHash = lastArchivedHash(ctx);
      } else {
        let last;
        try {
          last = JSON.parse(lines.at(-1));
        } catch {
          throw err('GATE_DECISIONS_MALFORMED',
            'gate-decisions last line is malformed JSON');
        }
        if (last === null || typeof last !== 'object'
            || !HASH_RE.test(last.hash ?? '')) {
          throw err('GATE_DECISIONS_MALFORMED',
            'gate-decisions last line has no valid hash');
        }
        prevHash = last.hash;
      }
    }
    const base = {
      schemaVersion: 1,
      at: new Date().toISOString(),
      taskId: fields.taskId,
      taskSlug: fields.taskSlug,
      host: fields.host,
      action: fields.action,
      paths: fields.decision === 'error'
        ? fields.paths.map((p) => errorEntryPath(ctx, p))
        : [...fields.paths],
      decision: fields.decision,
      reason: clipText(fields.reason),
      error: fields.error === null ? null : {
        code: fields.error.code,
        message: clipText(fields.error.message) ?? '',
      },
      prevHash,
    };
    const record = { ...base, hash: canonicalDigest(base) };
    const line = `${JSON.stringify(record)}\n`;
    if (Buffer.byteLength(line, 'utf8') > MAX_LINE_BYTES) {
      throw err('INVALID_VALUE',
        `gate decision entry exceeds ${MAX_LINE_BYTES} bytes`);
    }
    if (rotate) rotateSegment(ctx, abs);
    const bytes = Buffer.from(line, 'utf8');
    const fd = fs.openSync(abs, 'a');
    try {
      let offset = 0;
      while (offset < bytes.length) {
        const count = fs.writeSync(fd, bytes, offset, bytes.length - offset);
        if (count <= 0) {
          throw err('WRITE_FAILED', 'gate-decisions append made no progress');
        }
        offset += count;
      }
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    syncDir(path.dirname(abs));
    result = record;
  } catch (e) {
    failure = e;
  } finally {
    try {
      releaseVerifiedLock(lock);
    } catch (e) {
      if (!failure) failure = e; // a recording failure is never masked
    }
  }
  if (failure) throw failure;
  return result;
}

function listArchiveSegments(ctx) {
  const dirAbs = archiveAbs(ctx);
  const stat = lstatOrNull(dirAbs);
  if (!stat) return { segments: [], unexpected: [] };
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    return { segments: [], unexpected: ['gate-decisions archive is not a directory'] };
  }
  const segments = [];
  const unexpected = [];
  for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
    if (!ARCHIVE_NAME_RE.test(entry.name) || !entry.isFile()) {
      unexpected.push(entry.name);
      continue;
    }
    segments.push(entry.name);
  }
  segments.sort();
  unexpected.sort();
  return { segments, unexpected };
}

// Bounded reader + verifier. Scans segments in chronological order
// (archived segments ascending, then the active one), recomputes every
// record hash and every prevHash link it can prove, and returns the
// newest `tail` well-shaped records. With archives:false the active
// segment's first link is reported unchecked when older segments exist.
export function readGateDecisions(ctx, { tail = 50, archives = false } = {}) {
  const keep = tail === Infinity ? 1000
    : Math.min(Math.max(0, tail), 1000);
  const cap = loadLimits().maxDocumentBytes + MAX_LINE_BYTES;
  const out = {
    path: gateDecisionsRel(ctx),
    entries: [],
    malformed: [],
    truncated: false,
    count: 0,
    segments: [],
    chain: { ok: true, checkedLinks: 0, uncheckedLinks: 0 },
  };
  const { segments: archived, unexpected } = listArchiveSegments(ctx);
  for (const name of unexpected) {
    out.malformed.push({ segment: `${archiveRel(ctx)}/${name}`, line: 0 });
    out.chain.ok = false;
  }
  const activeAbs = gateDecisionsPath(ctx);
  const activeStat = lstatOrNull(activeAbs);
  const segmentList = [];
  if (archives) {
    for (const name of archived) {
      segmentList.push({
        rel: `${archiveRel(ctx)}/${name}`,
        abs: path.join(archiveAbs(ctx), name),
      });
    }
  }
  if (activeStat) {
    segmentList.push({ rel: gateDecisionsRel(ctx), abs: activeAbs });
  }
  out.segments = segmentList.map((s) => s.rel);
  if (segmentList.length === 0) return out;

  // The chain is provable from genesis only when the scan starts at the
  // first segment ever written.
  let expectedPrev = (archives || archived.length === 0)
    ? GATE_DECISIONS_GENESIS : null;
  let scanned = 0;
  outer: for (const segment of segmentList) {
    const stat = lstatOrNull(segment.abs);
    if (!stat || stat.isSymbolicLink() || !stat.isFile()) {
      out.malformed.push({ segment: segment.rel, line: 0 });
      out.chain.ok = false;
      expectedPrev = null;
      continue;
    }
    const limited = readFileLimited(segment.abs, cap);
    if (limited.exceeded) {
      out.malformed.push({ segment: segment.rel, line: 0 });
      out.truncated = true;
      out.chain.ok = false;
      expectedPrev = null;
      continue;
    }
    const text = decodeUtf8Strict(limited.content,
      'GATE_DECISIONS_MALFORMED', segment.rel);
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const raw = lines[i];
      if (i === lines.length - 1 && raw === '') continue; // trailing newline
      if (raw.trim() === '') {
        out.malformed.push({ segment: segment.rel, line: i + 1 });
        out.chain.ok = false;
        expectedPrev = null;
        continue;
      }
      scanned += 1;
      if (scanned > MAX_SCAN_LINES) {
        out.truncated = true;
        break outer;
      }
      let record;
      try {
        record = JSON.parse(raw);
      } catch {
        out.malformed.push({ segment: segment.rel, line: i + 1 });
        out.chain.ok = false;
        expectedPrev = null;
        continue;
      }
      if (recordIssues(record).length > 0) {
        out.malformed.push({ segment: segment.rel, line: i + 1 });
        out.chain.ok = false;
        expectedPrev = null;
        continue;
      }
      if (expectedPrev === null) {
        out.chain.uncheckedLinks += 1;
      } else {
        out.chain.checkedLinks += 1;
        if (record.prevHash !== expectedPrev) out.chain.ok = false;
      }
      if (canonicalDigest(recordDigestBase(record)) !== record.hash) {
        out.chain.ok = false;
      }
      expectedPrev = record.hash;
      out.count += 1;
      if (keep > 0) {
        out.entries.push(record);
        if (out.entries.length > keep) {
          out.entries.splice(0, out.entries.length - keep);
        }
      }
    }
  }
  return out;
}

// Doctor-facing verification over the full history (archives included).
export function verifyGateDecisions(ctx) {
  const read = readGateDecisions(ctx, { tail: 0, archives: true });
  const exists = read.segments.length > 0;
  return {
    path: read.path,
    exists,
    ok: read.chain.ok && read.malformed.length === 0 && !read.truncated,
    count: read.count,
    malformed: read.malformed,
    truncated: read.truncated,
    chain: read.chain,
    segments: read.segments,
  };
}
