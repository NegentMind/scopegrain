// SPDX-License-Identifier: Apache-2.0
// SIEM audit export (task 443). A reduced, pull-only read model over the
// journal: one minimized record per journal event plus one per signed
// checkpoint, in a sequence range, under a header that embeds the latest
// external anchor artifact verbatim. The embedding is what makes the
// reduced export independently re-verifiable: extract the header's
// anchorArtifact and `journal verify-anchor` validates it offline.
//
// Minimization is by construction, not filtering after the fact: the scan
// reuses the telemetry intent scan (which never opens snapshot bytes) and
// the records below are closed-shape projections. Task content, titles,
// contracts, source paths, record ids, snapshot/source hashes, raw
// operation/event/workspace UUIDs and secrets cannot appear because no
// record field carries them; operation identity is a type-prefixed
// sha256 pseudonym. Journal events carry no declared actor, so event
// records say actor:null instead of inventing attribution; checkpoint
// records carry the signing keyId as the declared actor. CEF is an
// ingestion rendering of the same semantic model (same contentDigest);
// JSONL is the re-verifiable evidence form.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { canonicalDigest, canonicalJSON } from '../digests.mjs';
import { err } from '../errors.mjs';
import {
  decodeUtf8Strict, lstatOrNull, readFileLimited, removeIfExists,
  writeFileExclusive,
} from '../fsx.mjs';
import {
  isInside, mkdirpVerified, renameInsideVerified, resolveInside,
  toCanonicalRelative,
} from '../paths.mjs';
import { buildJournalAnchor, verifyJournalAnchorArtifact } from './anchor.mjs';
import { scanJournal } from './telemetry.mjs';
import {
  journalCheckpointPublicKey, verifyJournalIntegrity,
} from '../integrity/checkpoints.mjs';
import { resolveWorkspaceState } from '../workspaces.mjs';

const HASH = /^[0-9a-f]{64}$/;
const KEY_ID = /^[0-9a-f]{16}$/;
const SIG_B64 = /^[A-Za-z0-9+/]{86}==$/;
const KIND = /^[a-z][a-z0-9-]{0,63}$/;
const OPERATION_KEY = /^operation-[0-9a-f]{32}$/;
const CHECK_NAME = /^[a-z][a-z0-9-]*$/;
const MAX_SIEM_BYTES = 512 * 1024;
const MAX_CHECKPOINT_BYTES = 16 * 1024 * 1024;
const MAX_CHECKPOINTS = 100000;

const ARTIFACT_TYPE = 'scopegrain-journal-siem';
const EXPORTER = 'scopegrain journal export-siem';
const FORMATS = ['jsonl', 'cef'];
const EVENT_RESULTS = ['sealed', 'unsealed', 'unverified'];
const CHECKPOINT_RESULTS = ['verified', 'unverified', 'invalid'];
const OPERATION_STATES = ['prepared', 'committed', 'abandoned'];

const OPERATIONAL_SOURCES = ['local', 'global'];
const OPERATIONAL_REASONS = ['in-sync', 'global-ahead',
  'local-ahead-stale-mirror', 'diverged-fallback-local', 'not-registered',
  'no-mirror-baseline', 'no-mirror-tree', 'global-state-malformed'];
const OPERATIONAL_GLOBAL_REASONS = ['in-sync', 'global-ahead'];
const OPERATIONAL_KEYS = ['source', 'reason', 'stateRel'];
const RANGE_KEYS = ['fromSequence', 'toSequence'];
const ANCHOR_KEYS = ['checkpointDigest', 'checkpointSeq', 'chainHead',
  'headSequence', 'headSha256', 'keyId', 'createdAt'];
const VERIFICATION_KEYS = ['ok', 'signed', 'checks'];
const CHECK_KEYS = ['name', 'ok'];
const HEADER_KEYS = ['schemaVersion', 'recordType', 'artifactType',
  'exporter', 'format', 'range', 'anchor', 'verification',
  'anchorArtifact', 'contentDigest'];
const EVENT_RECORD_KEYS = ['schemaVersion', 'recordType', 'sequence', 'at',
  'operation', 'operationKey', 'sourceKind', 'sourceRevision', 'state',
  'result', 'actor'];
const CHECKPOINT_RECORD_KEYS = ['schemaVersion', 'recordType', 'sequence',
  'checkpointSequence', 'at', 'chainHead', 'checkpointDigest', 'headSha256',
  'prevCheckpointDigest', 'actor', 'result'];
const CHECKPOINT_KEYS = ['schemaVersion', 'checkpointSeq', 'createdAt',
  'headSequence', 'headSha256', 'chainHead', 'prevCheckpointDigest',
  'supersedesKeyId'];
const CHECKPOINT_REQUIRED = CHECKPOINT_KEYS.slice(0, 7);
const SIGNATURE_KEYS = ['alg', 'keyId', 'sig'];

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function closed(value, keys, required, code, label) {
  if (!isPlainObject(value)) throw err(code, `${label} must be a plain object`);
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw err(code, `${label} has invalid property '${key}'`);
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) throw err(code, `${label} is missing '${key}'`);
  }
}

function closedIssues(value, keys, required, label) {
  if (!isPlainObject(value)) return [`${label} must be a plain object`];
  const issues = [];
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) issues.push(`${label} has invalid property '${key}'`);
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) issues.push(`${label} is missing '${key}'`);
  }
  return issues;
}

function isoTime(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(Date.parse(value)).toISOString() === value;
}

function nonNegativeInt(value) {
  return Number.isSafeInteger(value) && value >= 0;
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

function operationKey(operationId) {
  const digest = crypto.createHash('sha256')
    .update(`scopegrain-journal-siem/operation/${operationId}`, 'utf8')
    .digest('hex').slice(0, 32);
  return `operation-${digest}`;
}

function validateOptions(options) {
  closed(options, ['fromSequence', 'toSequence', 'format', 'maxBytes'], [],
    'INVALID_JOURNAL_INPUT', 'siem export options');
  const format = options.format ?? 'jsonl';
  if (!FORMATS.includes(format)) {
    throw err('INVALID_JOURNAL_INPUT', `format must be one of: ${FORMATS.join(', ')}`);
  }
  for (const key of ['fromSequence', 'toSequence']) {
    if (options[key] !== undefined && !nonNegativeInt(options[key])) {
      throw err('INVALID_JOURNAL_INPUT', `${key} must be a non-negative integer`);
    }
  }
  const maxBytes = options.maxBytes ?? MAX_SIEM_BYTES;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1024
      || maxBytes > MAX_SIEM_BYTES) {
    throw err('INVALID_JOURNAL_INPUT',
      `maxBytes must be an integer between 1024 and ${MAX_SIEM_BYTES}`);
  }
  return {
    fromSequence: options.fromSequence,
    toSequence: options.toSequence,
    format,
    maxBytes,
  };
}

// Operational export guard (task 719, same primitive and posture as
// assertCheckpointWritable in 718 / assertOperationalWritable in 716):
// the checkpoint scan, journal scan and create-only destination all
// live under paths.state, so their containment root is the OPERATIONAL
// root (operationalRootAbs; the project root without an explicit home,
// byte-identical). Both-sides divergence or a malformed global home
// fails closed typed before any artifact is built or written — an
// export assembled from a fallback snapshot would be silently stale.
function assertOperationalExportable(ws, surface) {
  if (ws.operationalReason === 'diverged-fallback-local') {
    const conflicts = ws.divergence?.conflicts ?? [];
    const named = conflicts.length > 0 ? conflicts
      : [...(ws.divergence?.localDiverged ?? []),
        ...(ws.divergence?.globalDiverged ?? [])];
    throw err('GLOBAL_STATE_DIVERGED',
      'local and global operational state have diverged from the mirror '
      + `baseline (${named.join(', ') || 'stateRel'}); ${surface} is `
      + 'suspended until the divergence is reconciled');
  }
  if (ws.operationalReason === 'global-state-malformed') {
    throw err('GLOBAL_STATE_MALFORMED',
      'global operational state is malformed '
      + `(${ws.operationalSource ?? 'unknown'}); ${surface} is `
      + 'suspended until the global home registry/baseline is repaired');
  }
}

function operationalStateRoot(ws) {
  return typeof ws.operationalRootAbs === 'string'
    ? ws.operationalRootAbs : ws.projectRoot;
}

// Logical declaration of the scanned root for the exported artifact
// (task 719): source/reason/stateRel only — never an absolute path,
// which would leak machine layout into a minimized evidence artifact.
// Absent without an explicit home (reason 'no-explicit-global') so
// no-env exports stay byte-identical to the pre-719 bytes.
function operationalDeclaration(ws) {
  if (ws.operationalReason === 'no-explicit-global') return undefined;
  return Object.freeze({
    source: ws.operationalSource,
    reason: ws.operationalReason,
    stateRel: ws.stateRel,
  });
}

// Bounded minimized scan of signed checkpoints. Signature validity per
// checkpoint is recomputed with the local keyring (the same public-key
// resolution the anchor export uses); the exported record carries only
// digests, the signing keyId and the resulting verdict — never the
// signature bytes or key material. Since task 719 the file is read
// under the OPERATIONAL root where checkpoints live since 718.
function scanCheckpoints(bound) {
  const ws = resolveWorkspaceState(bound);
  assertOperationalExportable(ws, 'siem export');
  const { stateRel } = ws;
  const abs = resolveInside(operationalStateRoot(ws),
    `${stateRel}/journal/checkpoints.jsonl`, 'journal checkpoints');
  const limited = readFileLimited(abs, MAX_CHECKPOINT_BYTES);
  if (limited.exceeded) {
    throw err('JOURNAL_SIEM_TOO_LARGE', 'checkpoints file exceeds the siem scan bound');
  }
  const text = decodeUtf8Strict(limited.content, 'JOURNAL_MALFORMED', 'checkpoints file');
  const lines = text.length === 0 ? [] : text.replace(/\n$/, '').split('\n');
  if (lines.length > MAX_CHECKPOINTS) {
    throw err('JOURNAL_SIEM_TOO_LARGE', 'checkpoint count exceeds the siem scan bound');
  }
  const records = [];
  for (const line of lines) {
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      throw err('JOURNAL_MALFORMED', 'checkpoint line is not valid JSON');
    }
    closed(record, ['checkpoint', 'signature'], ['checkpoint', 'signature'],
      'JOURNAL_MALFORMED', 'checkpoint line');
    const c = record.checkpoint;
    closed(c, CHECKPOINT_KEYS, CHECKPOINT_REQUIRED,
      'JOURNAL_MALFORMED', 'journal checkpoint');
    closed(record.signature, SIGNATURE_KEYS, SIGNATURE_KEYS,
      'JOURNAL_MALFORMED', 'checkpoint signature');
    if (c.schemaVersion !== 1 || !nonNegativeInt(c.checkpointSeq)
        || !isoTime(c.createdAt) || !nonNegativeInt(c.headSequence)
        || !HASH.test(c.headSha256)
        || (c.chainHead !== null && !HASH.test(c.chainHead))
        || (c.prevCheckpointDigest !== null && !HASH.test(c.prevCheckpointDigest))
        || (c.supersedesKeyId !== undefined && c.supersedesKeyId !== null
          && !KEY_ID.test(c.supersedesKeyId))
        || record.signature.alg !== 'ed25519'
        || !KEY_ID.test(record.signature.keyId)
        || typeof record.signature.sig !== 'string'
        || !SIG_B64.test(record.signature.sig)) {
      throw err('JOURNAL_MALFORMED', 'checkpoint line has invalid fields');
    }
    let result = 'unverified';
    const publicKey = journalCheckpointPublicKey(bound, record.signature.keyId);
    if (publicKey !== null) {
      let valid = false;
      try {
        valid = crypto.verify(null,
          Buffer.from(canonicalJSON(c), 'utf8'),
          crypto.createPublicKey(publicKey.pem),
          Buffer.from(record.signature.sig, 'base64'));
      } catch {
        valid = false;
      }
      result = valid ? 'verified' : 'invalid';
    }
    records.push({
      schemaVersion: 1,
      recordType: 'checkpoint',
      sequence: c.headSequence,
      checkpointSequence: c.checkpointSeq,
      at: c.createdAt,
      chainHead: c.chainHead,
      checkpointDigest: canonicalDigest(c),
      headSha256: c.headSha256,
      prevCheckpointDigest: c.prevCheckpointDigest,
      actor: record.signature.keyId,
      result,
    });
  }
  return records;
}

function anchorSummaryOf(artifact) {
  return {
    checkpointDigest: artifact.checkpointDigest,
    checkpointSeq: artifact.checkpoint.checkpointSeq,
    chainHead: artifact.chainHead,
    headSequence: artifact.checkpoint.headSequence,
    headSha256: artifact.checkpoint.headSha256,
    keyId: artifact.publicKey.keyId,
    createdAt: artifact.checkpoint.createdAt,
  };
}

export function buildJournalSiemExport(bound, options = {}) {
  const opts = validateOptions(options);
  const ws = resolveWorkspaceState(bound);
  assertOperationalExportable(ws, 'siem export');
  const operational = operationalDeclaration(ws);
  // Fail closed like the anchor export: without a valid signed checkpoint
  // chain there is no external anchor to bind the reduced export to.
  const anchorArtifact = buildJournalAnchor(bound);
  const integrity = verifyJournalIntegrity(bound);
  const anchor = anchorSummaryOf(anchorArtifact);
  const verification = {
    ok: integrity.ok === true,
    signed: integrity.signed === true,
    checks: integrity.checks.map((check) => ({
      name: check.name, ok: check.ok === true,
    })),
  };

  const { operations } = scanJournal(bound);
  const eventRecords = [];
  const seenSequences = new Set();
  for (const loaded of operations) {
    for (const event of loaded.intent.events) {
      if (seenSequences.has(event.journalSequence)) {
        throw err('JOURNAL_MALFORMED', 'duplicate journal sequence in siem scan');
      }
      seenSequences.add(event.journalSequence);
      eventRecords.push({
        schemaVersion: 1,
        recordType: 'journal-event',
        sequence: event.journalSequence,
        at: event.createdAt,
        operation: event.operation,
        operationKey: operationKey(loaded.operationId),
        sourceKind: event.sourceKind,
        sourceRevision: event.sourceRevision,
        state: loaded.state,
        result: !verification.ok ? 'unverified'
          : event.journalSequence <= anchor.headSequence ? 'sealed' : 'unsealed',
        actor: null,
      });
    }
  }
  const checkpointRecords = scanCheckpoints(bound);

  const effectiveHead = Math.max(
    0,
    anchor.headSequence,
    ...eventRecords.map((r) => r.sequence),
    ...checkpointRecords.map((r) => r.sequence),
  );
  let fromSequence = opts.fromSequence ?? 1;
  const toSequence = opts.toSequence ?? effectiveHead;
  if (fromSequence > toSequence) {
    if (opts.fromSequence !== undefined) {
      throw err('INVALID_JOURNAL_INPUT',
        'fromSequence must not exceed toSequence');
    }
    fromSequence = toSequence;
  }
  const range = { fromSequence, toSequence };

  const typeOrder = { 'journal-event': 0, checkpoint: 1 };
  const records = [...eventRecords, ...checkpointRecords]
    .filter((r) => r.sequence >= fromSequence && r.sequence <= toSequence)
    .sort((a, b) => a.sequence - b.sequence
      || typeOrder[a.recordType] - typeOrder[b.recordType]);

  const content = {
    schemaVersion: 1,
    artifactType: ARTIFACT_TYPE,
    range,
    anchor,
    verification,
    records,
  };
  // The operational declaration is INSIDE the digest content when
  // present (719 review): any coherent substitution, foreign stateRel,
  // or add/remove of the field breaks contentDigest. Without an
  // explicit home it is absent and the digest formula (hence the
  // artifact bytes and goldens) is identical to the pre-719 one.
  const digestContent = operational === undefined
    ? content : { ...content, operational };
  return {
    ...content,
    format: opts.format,
    contentDigest: canonicalDigest(digestContent),
    anchorArtifact,
    ...(operational === undefined ? {} : { operational }),
  };
}

function cefEscape(value) {
  return String(value)
    .replaceAll('\\', '\\\\')
    .replaceAll('\n', '\\n')
    .replaceAll('\r', '\\r')
    .replaceAll('=', '\\=');
}

function cefLine(signature, name, severity, extensions) {
  const ext = extensions
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([key, value]) => `${key}=${cefEscape(value)}`)
    .join(' ');
  return `CEF:0|Scopegrain|journal|1|${signature}|${name}|${severity}|${ext}`;
}

function renderJsonl(model) {
  const header = {
    schemaVersion: 1,
    recordType: 'header',
    artifactType: ARTIFACT_TYPE,
    exporter: EXPORTER,
    format: 'jsonl',
    range: model.range,
    anchor: model.anchor,
    verification: model.verification,
    anchorArtifact: model.anchorArtifact,
    contentDigest: model.contentDigest,
    // Declared scanned root (719), only under an explicit home.
    ...(model.operational === undefined
      ? {} : { operational: model.operational }),
  };
  return [header, ...model.records]
    .map((line) => `${canonicalJSON(line)}\n`).join('');
}

// CEF mapping (declared in docs/journal-recovery.md): header record
// fields become extensions on the export-header line; each semantic
// record field maps to the extension of the same base name, with null
// actor rendered as actor=undeclared and null optional fields omitted.
function renderCef(model) {
  const lines = [cefLine('export-header', 'scopegrain journal siem export', 0, [
    ['schemaVersion', 1],
    ['format', 'cef'],
    ['rangeFrom', model.range.fromSequence],
    ['rangeTo', model.range.toSequence],
    ['anchorCheckpointSeq', model.anchor.checkpointSeq],
    ['anchorCheckpointDigest', model.anchor.checkpointDigest],
    ['chainHead', model.anchor.chainHead],
    ['headSequence', model.anchor.headSequence],
    ['headSha256', model.anchor.headSha256],
    ['actor', model.anchor.keyId],
    ['verificationOk', String(model.verification.ok)],
    ['verificationSigned', String(model.verification.signed)],
    ['verificationChecks', model.verification.checks
      .map((c) => `${c.name}:${c.ok ? 'ok' : 'fail'}`).join(',')],
    // Declared scanned root (719), only under an explicit home.
    ...(model.operational === undefined ? [] : [
      ['operationalSource', model.operational.source],
      ['operationalReason', model.operational.reason],
      ['operationalStateRel', model.operational.stateRel],
    ]),
    ['contentDigest', model.contentDigest],
  ])];
  for (const record of model.records) {
    if (record.recordType === 'journal-event') {
      const severity = record.result === 'sealed' ? 1
        : record.result === 'unsealed' ? 5 : 8;
      lines.push(cefLine(record.operation, 'journal-event', severity, [
        ['schemaVersion', 1],
        ['sequence', record.sequence],
        ['at', record.at],
        ['operation', record.operation],
        ['operationKey', record.operationKey],
        ['sourceKind', record.sourceKind],
        ['sourceRevision', record.sourceRevision],
        ['state', record.state],
        ['result', record.result],
        ['actor', 'undeclared'],
        ['chainHead', model.anchor.chainHead],
        ['anchorCheckpointDigest', model.anchor.checkpointDigest],
      ]));
    } else {
      lines.push(cefLine('checkpoint', 'journal-checkpoint',
        record.result === 'verified' ? 1 : 8, [
          ['schemaVersion', 1],
          ['sequence', record.sequence],
          ['checkpointSequence', record.checkpointSequence],
          ['at', record.at],
          ['chainHead', record.chainHead],
          ['checkpointDigest', record.checkpointDigest],
          ['headSha256', record.headSha256],
          ['prevCheckpointDigest', record.prevCheckpointDigest],
          ['result', record.result],
          ['actor', record.actor],
          ['anchorCheckpointDigest', model.anchor.checkpointDigest],
        ]));
    }
  }
  return `${lines.join('\n')}\n`;
}

function renderModel(model) {
  return model.format === 'cef' ? renderCef(model) : renderJsonl(model);
}

function artifactFileName(model) {
  const ext = model.format === 'cef' ? 'cef' : 'jsonl';
  return `siem-${model.range.fromSequence}-${model.range.toSequence}-${model.contentDigest.slice(0, 16)}.${ext}`;
}

// Read-only export plan. `abs` is internal execution detail; CLI output
// exposes only the project-relative `path`. The artifact model returned
// to the CLI carries the embedded anchorArtifact for review; the file
// bytes are the JSONL/CEF rendering.
export function prepareJournalSiemExport(bound, options = {}) {
  const model = buildJournalSiemExport(bound, options);
  const { maxBytes } = validateOptions(options);
  const text = renderModel(model);
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length > maxBytes) {
    throw err('JOURNAL_SIEM_TOO_LARGE',
      `journal siem export exceeds ${maxBytes} bytes; narrow the sequence range`);
  }
  const ws = resolveWorkspaceState(bound);
  const { stateRel } = ws;
  const rel = `${stateRel}/integrity/${artifactFileName(model)}`;
  const abs = resolveInside(operationalStateRoot(ws), rel,
    'journal siem path');
  return { artifact: model, path: rel, abs, bytes, text };
}

function existingDestination(abs, bytes) {
  const existing = lstatOrNull(abs);
  if (!existing) return 'absent';
  if (existing.isSymbolicLink()) {
    throw err('SYMLINK_REJECTED', 'journal siem destination is a symlink');
  }
  if (existing.isFile()) {
    const limited = readFileLimited(abs, MAX_SIEM_BYTES);
    if (!limited.exceeded && limited.content.equals(bytes)) return 'identical';
  }
  throw err('CONFLICT', 'journal siem destination exists with different content');
}

// Create-only apply, mirroring the telemetry export: staged exclusive
// write, re-check, then same-directory publication; a byte-identical
// destination is a no-op and a divergent one is never overwritten.
export function writeJournalSiemExport(bound, options = {}) {
  const prepared = prepareJournalSiemExport(bound, options);
  // Fresh arbitration at write time (716 snapshot semantics): divergence
  // appearing after the plan fails closed typed, and the destination
  // must still sit under the current operational root.
  const ws = resolveWorkspaceState(bound);
  assertOperationalExportable(ws, 'siem export');
  const stateRootAbs = operationalStateRoot(ws);
  if (!isInside(stateRootAbs, prepared.abs)) {
    throw err('GLOBAL_STATE_DIVERGED',
      'operational state root changed during siem export; retry');
  }
  mkdirpVerified(stateRootAbs, path.dirname(prepared.abs));
  if (existingDestination(prepared.abs, prepared.bytes) === 'identical') {
    return {
      artifact: prepared.artifact, path: prepared.path,
      bytes: prepared.bytes.length, created: false, text: prepared.text,
    };
  }
  const tmp = `${prepared.abs}.scopegrain-tmp-${process.pid}-${crypto.randomUUID()}.tmp`;
  try {
    writeFileExclusive(tmp, prepared.bytes);
    if (existingDestination(prepared.abs, prepared.bytes) === 'identical') {
      return {
        artifact: prepared.artifact, path: prepared.path,
        bytes: prepared.bytes.length, created: false, text: prepared.text,
      };
    }
    renameInsideVerified(stateRootAbs, tmp, prepared.abs);
    syncDir(path.dirname(prepared.abs));
  } finally {
    removeIfExists(tmp);
  }
  return {
    artifact: prepared.artifact, path: prepared.path,
    bytes: prepared.bytes.length, created: true, text: prepared.text,
  };
}

function operationalIssues(value) {
  if (value === undefined) return [];
  const issues = closedIssues(value, OPERATIONAL_KEYS, OPERATIONAL_KEYS,
    'siem operational declaration');
  if (!isPlainObject(value)) return issues;
  if (!OPERATIONAL_SOURCES.includes(value.source)
      || !OPERATIONAL_REASONS.includes(value.reason)
      || typeof value.stateRel !== 'string') {
    issues.push('siem operational declaration has invalid fields');
    return issues;
  }
  try {
    if (toCanonicalRelative(value.stateRel, 'operational stateRel')
        !== value.stateRel) {
      issues.push('siem operational stateRel must be canonical');
    }
  } catch {
    issues.push('siem operational stateRel must be a canonical relative path');
  }
  const globalReason = OPERATIONAL_GLOBAL_REASONS.includes(value.reason);
  if ((value.source === 'global') !== globalReason) {
    issues.push('siem operational source/reason are incoherent');
  }
  return issues;
}

function rangeIssues(value) {
  const issues = closedIssues(value, RANGE_KEYS, RANGE_KEYS, 'siem range');
  if (!isPlainObject(value)) return issues;
  if (!nonNegativeInt(value.fromSequence) || !nonNegativeInt(value.toSequence)
      || value.fromSequence > value.toSequence) {
    issues.push('siem range must be non-negative integers with fromSequence <= toSequence');
  }
  return issues;
}

function anchorIssues(value) {
  const issues = closedIssues(value, ANCHOR_KEYS, ANCHOR_KEYS, 'siem anchor');
  if (!isPlainObject(value)) return issues;
  if (!HASH.test(value.checkpointDigest) || !nonNegativeInt(value.checkpointSeq)
      || !HASH.test(value.chainHead) || !nonNegativeInt(value.headSequence)
      || !HASH.test(value.headSha256) || !KEY_ID.test(value.keyId)
      || !isoTime(value.createdAt)) {
    issues.push('siem anchor has invalid fields');
  }
  return issues;
}

function verificationIssues(value) {
  const issues = closedIssues(value, VERIFICATION_KEYS, VERIFICATION_KEYS,
    'siem verification');
  if (!isPlainObject(value)) return issues;
  if (typeof value.ok !== 'boolean' || typeof value.signed !== 'boolean'
      || !Array.isArray(value.checks)) {
    issues.push('siem verification must carry boolean ok/signed and a checks array');
    return issues;
  }
  for (const check of value.checks) {
    const cIssues = closedIssues(check, CHECK_KEYS, CHECK_KEYS, 'siem verification check');
    issues.push(...cIssues);
    if (isPlainObject(check)
        && (typeof check.name !== 'string' || !CHECK_NAME.test(check.name)
          || typeof check.ok !== 'boolean')) {
      issues.push('siem verification check has invalid fields');
    }
  }
  if (value.ok !== value.checks.every((c) => isPlainObject(c) && c.ok === true)) {
    issues.push('siem verification.ok must equal the conjunction of its checks');
  }
  return issues;
}

function eventRecordIssues(record) {
  const issues = closedIssues(record, EVENT_RECORD_KEYS, EVENT_RECORD_KEYS,
    'siem journal-event record');
  if (!isPlainObject(record)) return issues;
  if (record.schemaVersion !== 1
      || !Number.isSafeInteger(record.sequence) || record.sequence < 1
      || !isoTime(record.at)
      || !['create', 'update'].includes(record.operation)
      || typeof record.operationKey !== 'string'
      || !OPERATION_KEY.test(record.operationKey)
      || typeof record.sourceKind !== 'string' || !KIND.test(record.sourceKind)
      || (record.sourceRevision !== null && !nonNegativeInt(record.sourceRevision))
      || !OPERATION_STATES.includes(record.state)
      || !EVENT_RESULTS.includes(record.result)
      || record.actor !== null) {
    issues.push('siem journal-event record has invalid fields');
  }
  return issues;
}

function checkpointRecordIssues(record) {
  const issues = closedIssues(record, CHECKPOINT_RECORD_KEYS,
    CHECKPOINT_RECORD_KEYS, 'siem checkpoint record');
  if (!isPlainObject(record)) return issues;
  if (record.schemaVersion !== 1
      || !nonNegativeInt(record.sequence)
      || !nonNegativeInt(record.checkpointSequence)
      || !isoTime(record.at)
      || (record.chainHead !== null && !HASH.test(record.chainHead))
      || !HASH.test(record.checkpointDigest)
      || !HASH.test(record.headSha256)
      || (record.prevCheckpointDigest !== null
        && !HASH.test(record.prevCheckpointDigest))
      || typeof record.actor !== 'string' || !KEY_ID.test(record.actor)
      || !CHECKPOINT_RESULTS.includes(record.result)) {
    issues.push('siem checkpoint record has invalid fields');
  }
  return issues;
}

function withDetail(entry, issues) {
  if (issues.length > 0) entry.detail = { issues: issues.slice(0, 8) };
  return entry;
}

// Offline verification of one JSONL export. Fail-closed closed-schema
// validation plus recomputation of the format-independent contentDigest
// and full verification of the embedded anchor artifact (the same check
// `journal verify-anchor` runs). CEF renderings are ingestion output,
// not evidence: verify the JSONL export of the same range instead.
export function verifyJournalSiemExport(text) {
  const checks = [];
  const push = (name, ok, issues = []) => {
    const entry = withDetail({ name, ok }, ok ? [] : issues);
    checks.push(entry);
    return ok;
  };

  let parsed = [];
  let parseIssues = [];
  if (typeof text !== 'string' || text.length === 0) {
    parseIssues = ['siem export must be a non-empty JSONL text'];
  } else {
    const body = text.endsWith('\n') ? text.slice(0, -1) : text;
    const rawLines = body.length === 0 ? [] : body.split('\n');
    for (const [index, line] of rawLines.entries()) {
      if (line.length === 0) {
        parseIssues.push(`line ${index + 1} is empty`);
        continue;
      }
      try {
        parsed.push(JSON.parse(line));
      } catch {
        parseIssues.push(`line ${index + 1} is not valid JSON`);
      }
    }
  }
  const formatOk = parseIssues.length === 0 && parsed.length > 0
    && isPlainObject(parsed[0]) && parsed[0].recordType === 'header'
    && parsed.slice(1).every((line) => isPlainObject(line)
      && ['journal-event', 'checkpoint'].includes(line.recordType));
  push('format', formatOk, parseIssues.length > 0 ? parseIssues
    : ['first line must be a header and the rest journal-event/checkpoint records']);

  const header = isPlainObject(parsed[0]) ? parsed[0] : null;
  const records = parsed.slice(1);

  const headerIssues = header === null
    ? ['header must be a plain object']
    : closedIssues(header, [...HEADER_KEYS, 'operational'], HEADER_KEYS,
      'siem header');
  if (header !== null) headerIssues.push(...operationalIssues(header.operational));
  if (header !== null) {
    if (header.schemaVersion !== 1 || header.artifactType !== ARTIFACT_TYPE
        || header.exporter !== EXPORTER || header.format !== 'jsonl'
        || !HASH.test(header.contentDigest)) {
      headerIssues.push('siem header has invalid fields');
    }
    headerIssues.push(...rangeIssues(header.range));
    headerIssues.push(...anchorIssues(header.anchor));
    headerIssues.push(...verificationIssues(header.verification));
  }
  const headerOk = push('header-schema', headerIssues.length === 0, headerIssues);

  let anchorOk = false;
  const anchorIssuesList = [];
  if (header !== null && isPlainObject(header.anchorArtifact)) {
    const verified = verifyJournalAnchorArtifact(header.anchorArtifact);
    if (!verified.ok) {
      anchorIssuesList.push('embedded anchor artifact does not verify');
    } else if (isPlainObject(header.anchor)) {
      const summary = anchorSummaryOf(header.anchorArtifact);
      if (canonicalJSON(summary) !== canonicalJSON(header.anchor)) {
        anchorIssuesList.push('header anchor summary differs from the embedded anchor artifact');
      } else {
        anchorOk = true;
      }
    }
  } else {
    anchorIssuesList.push('header anchorArtifact must be a plain object');
  }
  push('anchor-artifact', anchorOk, anchorIssuesList);

  const recordIssues = [];
  for (const record of records) {
    if (!isPlainObject(record)) {
      recordIssues.push('siem record must be a plain object');
    } else if (record.recordType === 'journal-event') {
      recordIssues.push(...eventRecordIssues(record));
    } else if (record.recordType === 'checkpoint') {
      recordIssues.push(...checkpointRecordIssues(record));
    } else {
      recordIssues.push(`unknown siem recordType '${record.recordType}'`);
    }
  }
  push('records-schema', recordIssues.length === 0, recordIssues);

  const sequenceIssues = [];
  if (headerOk && isPlainObject(header.range)) {
    const typeOrder = { 'journal-event': 0, checkpoint: 1 };
    let previous = null;
    for (const record of records) {
      if (!isPlainObject(record) || !Number.isSafeInteger(record.sequence)) continue;
      if (record.sequence < header.range.fromSequence
          || record.sequence > header.range.toSequence) {
        sequenceIssues.push('siem record sequence is outside the header range');
      }
      const key = [record.sequence, typeOrder[record.recordType] ?? 9];
      if (previous !== null
          && (key[0] < previous[0]
            || (key[0] === previous[0] && key[1] <= previous[1]))) {
        sequenceIssues.push('siem records must be ordered by (sequence, type) without duplicates');
      }
      previous = key;
    }
  }
  push('sequence-range', sequenceIssues.length === 0, sequenceIssues);

  const resultIssues = [];
  if (headerOk && isPlainObject(header.verification)
      && isPlainObject(header.anchor)) {
    if (header.verification.signed !== true) {
      resultIssues.push('siem verification must report a signed checkpoint chain');
    }
    for (const record of records) {
      if (!isPlainObject(record) || record.recordType !== 'journal-event') continue;
      const expected = !header.verification.ok ? 'unverified'
        : record.sequence <= header.anchor.headSequence ? 'sealed' : 'unsealed';
      if (record.result !== expected) {
        resultIssues.push('siem journal-event result differs from the header verification/anchor');
      }
    }
  }
  push('verification-result', resultIssues.length === 0, resultIssues);

  let digestOk = false;
  const digestIssues = [];
  if (headerOk) {
    try {
      // Same formula as the producer: operational is bound into the
      // digest only when present (719 review), so coherent tampering,
      // a foreign stateRel, or add/remove of the field all mismatch.
      const recomputed = canonicalDigest({
        schemaVersion: 1,
        artifactType: ARTIFACT_TYPE,
        range: header.range,
        anchor: header.anchor,
        verification: header.verification,
        records,
        ...(header.operational === undefined
          ? {} : { operational: header.operational }),
      });
      digestOk = recomputed === header.contentDigest;
      if (!digestOk) digestIssues.push('header contentDigest does not match the records');
    } catch {
      digestIssues.push('contentDigest could not be recomputed');
    }
  }
  push('content-digest', digestOk, digestIssues);

  return {
    ok: checks.every((check) => check.ok),
    format: 'jsonl',
    contentDigest: header !== null && HASH.test(header.contentDigest)
      ? header.contentDigest : null,
    records: records.length,
    checks,
  };
}
