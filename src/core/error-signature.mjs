// SPDX-License-Identifier: Apache-2.0
// Error-signature extraction: normalize failure text into a stable
// signature so repeated errors dedup to one counter. Pure, no I/O.
// Volatile parts (uuid, hex, timestamps, paths, quoted payloads,
// numbers) collapse to placeholders so the SAME failure on different
// inputs still shares a signature.
//
// Persisted index (286): a signature derived from a bounded worklog tail
// disappears the moment that tail rotates away. The merge/diff helpers
// below maintain an accumulated index record per signature
// ({signature, count, sample, firstSeen, lastSeen}) that callers persist
// through worklog.mjs (appendFailureSignatureIndex /
// readFailureSignatureIndex): counts accumulate across rotations and the
// stored index is the regression baseline diffSignatureBaseline reads.
import { err } from './errors.mjs';

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const TS_RE = /\b\d{4}-\d{2}-\d{2}([T ][0-9:.]+Z?)?\b/g;
const HEX_RE = /\b[0-9a-f]{16,}\b/gi;
const PATH_RE = /(?:[a-zA-Z]:)?[\\/][\w.\-\\/]+/g;
const QUOTED_RE = /"[^"]*"|'[^']*'/g;
// Bare filenames (not inside a path) carry no signature signal.
const FILENAME_RE = /\b[\w-]+\.[a-z0-9]{1,6}\b/gi;
// Numbers, optionally with a short unit suffix (30s, 200ms, 404).
const NUM_RE = /\b\d+[a-z]{0,3}\b/gi;
const WS_RE = /\s+/g;

export function errorSignature(text) {
  const line = String(text ?? '')
    .split('\n')
    .find((l) => l.trim() !== '') ?? '';
  return line.toLowerCase()
    .replace(UUID_RE, '<uuid>')
    .replace(TS_RE, '<ts>')
    .replace(HEX_RE, '<hex>')
    .replace(QUOTED_RE, '<s>')
    .replace(PATH_RE, '<p>')
    .replace(FILENAME_RE, '<f>')
    .replace(NUM_RE, '<n>')
    .replace(WS_RE, ' ')
    .trim()
    .slice(0, 160);
}

export const FAILURE_MARK = /\b(fail(?:ed|ure)?|error|unable|blocked|denied|exception|timeout|crash)\b/i;

const TEXT_KEYS = ['result', 'summary', 'title', 'error', 'detail'];

// Canonical ISO instant or null (worklog `at` is toISOString output).
function entryTime(e) {
  const at = e?.at;
  if (typeof at !== 'string') return null;
  const ms = Date.parse(at);
  return Number.isFinite(ms) && new Date(ms).toISOString() === at ? at : null;
}

// Groups failure-looking worklog entries by normalized signature.
// Returns Map<signature, {count, sample, firstSeen, lastSeen}> where the
// timestamps are the extreme canonical entry times seen (null when no
// entry carried a parseable one).
export function failureSignatures(entries) {
  const map = new Map();
  for (const e of entries ?? []) {
    if (e === null || typeof e !== 'object') continue;
    // Closed/approved progress entries frequently mention words like "error",
    // "fail-closed" or "blocked" while describing a completed fix; without an
    // explicit error payload they are not failures.
    const hasErrorField = typeof e.error === 'string' && e.error.trim() !== '';
    if (!hasErrorField && (e.outcome === 'ok'
      || (e.result === 'approve' && e.outcome !== 'fail'))) {
      continue;
    }
    const text = TEXT_KEYS
      .map((k) => e[k])
      .filter((v) => typeof v === 'string' && v.trim() !== '')
      .join(' ');
    if (text === '' || !FAILURE_MARK.test(text)) continue;
    const sig = errorSignature(text);
    if (sig === '') continue;
    const at = entryTime(e);
    const rec = map.get(sig) ?? {
      count: 0, sample: text.slice(0, 160), firstSeen: at, lastSeen: at,
    };
    rec.count += 1;
    if (at !== null) {
      if (rec.firstSeen === null || at < rec.firstSeen) rec.firstSeen = at;
      if (rec.lastSeen === null || at > rec.lastSeen) rec.lastSeen = at;
    }
    map.set(sig, rec);
  }
  return map;
}

export const SIGNATURE_RECORD_KEYS = ['signature', 'count', 'sample',
  'firstSeen', 'lastSeen'];
const MAX_SIGNATURE_LENGTH = 512;
const MAX_SAMPLE_LENGTH = 512;

function isCanonicalTime(v) {
  return v === null
    || (typeof v === 'string' && Number.isFinite(Date.parse(v))
      && new Date(Date.parse(v)).toISOString() === v);
}

// Validates one persisted index record and returns an independent clone
// with absent optional fields normalized to null. Shared by the pure
// merge helpers here and by the worklog store, so the on-disk index and
// the in-memory index can never drift into different shapes.
export function validateSignatureRecord(record, label = 'signature record') {
  const code = 'INVALID_ARGS';
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    throw err(code, `${label} must be an object`);
  }
  for (const k of Object.keys(record)) {
    if (!SIGNATURE_RECORD_KEYS.includes(k)) {
      throw err(code, `${label} received unknown key '${k}'`);
    }
  }
  if (typeof record.signature !== 'string' || record.signature.trim() === ''
      || record.signature.length > MAX_SIGNATURE_LENGTH) {
    throw err(code, `${label}.signature must be a non-empty string`);
  }
  if (!Number.isSafeInteger(record.count) || record.count < 1) {
    throw err(code, `${label}.count must be a positive integer`);
  }
  const sample = record.sample ?? null;
  if (sample !== null && (typeof sample !== 'string'
      || sample.length > MAX_SAMPLE_LENGTH)) {
    throw err(code, `${label}.sample must be a string or null`);
  }
  const firstSeen = record.firstSeen ?? null;
  const lastSeen = record.lastSeen ?? null;
  if (!isCanonicalTime(firstSeen) || !isCanonicalTime(lastSeen)) {
    throw err(code,
      `${label}.firstSeen/lastSeen must be canonical ISO timestamps or null`);
  }
  return {
    signature: record.signature,
    count: record.count,
    sample,
    firstSeen,
    lastSeen,
  };
}

function minTime(a, b) {
  if (a === null) return b;
  if (b === null) return a;
  return a < b ? a : b;
}

function maxTime(a, b) {
  if (a === null) return b;
  if (b === null) return a;
  return a > b ? a : b;
}

function accumulate(records, label) {
  if (!Array.isArray(records)) {
    throw err('INVALID_ARGS', `${label} must be an array of signature records`);
  }
  const bySig = new Map();
  for (const raw of records) {
    const rec = validateSignatureRecord(raw, label);
    const cur = bySig.get(rec.signature);
    if (!cur) {
      bySig.set(rec.signature, rec);
    } else {
      cur.count += rec.count;
      cur.sample = rec.sample ?? cur.sample;
      cur.firstSeen = minTime(cur.firstSeen, rec.firstSeen);
      cur.lastSeen = maxTime(cur.lastSeen, rec.lastSeen);
    }
  }
  return bySig;
}

function sortedRecords(bySig) {
  return [...bySig.values()].sort((a, b) => (a.signature < b.signature ? -1
    : a.signature > b.signature ? 1 : 0));
}

// Merges observed failureSignatures into accumulated index records:
// counts add, firstSeen is the earliest instant, lastSeen the latest,
// and the observed sample (newest evidence) wins. `existing` records are
// accumulated totals — unique per signature, exactly what
// readFailureSignatureIndex returns (duplicates, if passed anyway, sum).
export function mergeSignatureRecords(existing, observed) {
  if (!(observed instanceof Map)) {
    throw err('INVALID_ARGS',
      'observed must be a Map from failureSignatures');
  }
  const bySig = accumulate(existing, 'signature record');
  for (const [signature, raw] of observed) {
    const rec = validateSignatureRecord(
      { ...raw, signature }, 'observed signature record');
    const cur = bySig.get(rec.signature);
    if (!cur) {
      bySig.set(rec.signature, rec);
    } else {
      cur.count += rec.count;
      cur.sample = rec.sample ?? cur.sample;
      cur.firstSeen = minTime(cur.firstSeen, rec.firstSeen);
      cur.lastSeen = maxTime(cur.lastSeen, rec.lastSeen);
    }
  }
  return sortedRecords(bySig);
}

// Builds a fresh accumulated index directly from worklog entries.
export function signatureIndexFromEntries(entries) {
  return mergeSignatureRecords([], failureSignatures(entries));
}

// Regression baseline diff between two accumulated indexes: signatures
// that appeared, counts that grew, and signatures that vanished (which a
// cumulative merge never produces, but a pure diff must still report).
export function diffSignatureBaseline(baseline, current) {
  const before = accumulate(baseline, 'baseline signature record');
  const after = accumulate(current, 'current signature record');
  const added = [];
  const removed = [];
  const increased = [];
  for (const sig of after.keys()) {
    if (!before.has(sig)) added.push(sig);
  }
  for (const [sig, rec] of before) {
    const cur = after.get(sig);
    if (!cur) removed.push(sig);
    else if (cur.count > rec.count) {
      increased.push({ signature: sig, before: rec.count, after: cur.count });
    }
  }
  const byString = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  added.sort(byString);
  removed.sort(byString);
  increased.sort((x, y) => byString(x.signature, y.signature));
  return { added, increased, removed };
}
