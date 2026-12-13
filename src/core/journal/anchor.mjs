// SPDX-License-Identifier: Apache-2.0
// External journal anchor artifacts. An anchor is a self-contained copy of
// the latest signed checkpoint plus the public key needed to validate that
// checkpoint without reading the journal tree. The artifact proves internal
// consistency; its evidentiary value comes from the operator copying it to a
// separate medium before the local tree is compromised.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { canonicalJSON, canonicalDigest } from '../digests.mjs';
import { err } from '../errors.mjs';
import { lstatOrNull, readFileLimited } from '../fsx.mjs';
import { isInside, mkdirpVerified, resolveInside } from '../paths.mjs';
import {
  journalCheckpointPublicKey, verifyJournalIntegrity,
} from '../integrity/checkpoints.mjs';
import { resolveWorkspaceState } from '../workspaces.mjs';

const HASH = /^[0-9a-f]{64}$/;
const KEY_ID = /^[0-9a-f]{16}$/;
const SIG_B64 = /^[A-Za-z0-9+/]{86}==$/;
const KEY_PEM_LIMIT = 64 * 1024;
const MAX_ANCHOR_BYTES = 64 * 1024;

const ARTIFACT_TYPE = 'scopegrain-journal-anchor';
const ARTIFACT_KEYS = ['schemaVersion', 'artifactType', 'createdAt',
  'checkpointDigest', 'chainHead', 'checkpoint', 'signature', 'publicKey',
  'verification'];
const CHECKPOINT_KEYS = ['schemaVersion', 'checkpointSeq', 'createdAt',
  'headSequence', 'headSha256', 'chainHead', 'prevCheckpointDigest',
  'supersedesKeyId'];
const CHECKPOINT_REQUIRED = CHECKPOINT_KEYS.slice(0, 7);
const SIGNATURE_KEYS = ['alg', 'keyId', 'sig'];
const PUBLIC_KEY_KEYS = ['format', 'keyId', 'pem'];

// Machine-checkable verification contract embedded in every artifact. It is
// part of the closed schema: changing these instructions makes the artifact
// invalid instead of silently redirecting an offline verifier.
const ANCHOR_VERIFICATION = Object.freeze({
  canonicalization: 'jcs-rfc8785-compatible canonicalJSON',
  digestAlgorithm: 'sha256',
  digestInput: 'utf8(canonicalJSON(checkpoint))',
  signatureAlgorithm: 'ed25519',
  signatureInput: 'utf8(canonicalJSON(checkpoint))',
  publicKeyFormat: 'pem-spki',
  offlineCommand: 'scopegrain journal verify-anchor FILE [--fail-on-error]',
  trustModel: 'proves artifact consistency; authenticity requires protecting the exported copy or independently authenticating the public key',
  steps: Object.freeze([
    'parse the artifact as JSON and reject unknown or missing fields',
    'recompute sha256 over utf8(canonicalJSON(checkpoint)) and compare checkpointDigest',
    'derive the Ed25519 key fingerprint from publicKey.pem and compare keyId',
    'verify signature.sig over utf8(canonicalJSON(checkpoint)) with publicKey.pem',
    'use checkpointDigest as the external reference when auditing the journal checkpoint lineage',
  ]),
});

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

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function closedIssues(value, keys, required, label) {
  if (!plainObject(value)) return [`${label} must be a plain object`];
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

function keyIdOf(publicKey) {
  const der = publicKey.export({ format: 'der', type: 'spki' });
  return crypto.createHash('sha256').update(der).digest('hex').slice(0, 16);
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

function checkpointFromFlat(flat) {
  const checkpoint = {
    schemaVersion: 1,
    checkpointSeq: flat.checkpointSeq,
    createdAt: flat.at,
    headSequence: flat.headSequence,
    headSha256: flat.headSha256,
    chainHead: flat.chainHead,
    prevCheckpointDigest: flat.prevCheckpointDigest,
  };
  if (flat.supersedesKeyId !== undefined) {
    checkpoint.supersedesKeyId = flat.supersedesKeyId;
  }
  return checkpoint;
}

function artifactBytes(artifact) {
  const bytes = Buffer.from(`${canonicalJSON(artifact)}\n`, 'utf8');
  if (bytes.length > MAX_ANCHOR_BYTES) {
    throw err('JOURNAL_MALFORMED', 'journal anchor artifact exceeds byte bound');
  }
  return bytes;
}

function artifactFileName(artifact) {
  const safeTimestamp = artifact.createdAt.replaceAll(':', '-').replaceAll('.', '-');
  return `anchor-${artifact.checkpoint.checkpointSeq}-${safeTimestamp}.json`;
}

// Build the exportable anchor from the latest checkpoint. Export refuses an
// unsigned or malformed checkpoint file: copying unverified local bytes would
// create a false sense of external evidence.
export function buildJournalAnchor(bound) {
  const integrity = verifyJournalIntegrity(bound, { skipChainScan: true });
  if (integrity.lastCheckpoint === null) {
    throw err('JOURNAL_CHECKPOINT_MISSING',
      'no signed journal checkpoint exists; run journal checkpoint --apply first');
  }
  if (!integrity.signed) {
    throw err('JOURNAL_CHECKPOINT_UNTRUSTED',
      'journal checkpoints do not form a valid signed chain');
  }
  const flat = integrity.lastCheckpoint;
  const checkpoint = checkpointFromFlat(flat);
  const checkpointDigest = canonicalDigest(checkpoint);
  if (checkpointDigest !== flat.digest) {
    throw err('JOURNAL_MALFORMED', 'journal checkpoint digest reconstruction diverged');
  }
  if (!HASH.test(checkpoint.chainHead)) {
    throw err('JOURNAL_ANCHOR_UNAVAILABLE',
      'latest checkpoint predates chainHead; create a fresh checkpoint first');
  }
  // The artifact needs the key that signed THIS checkpoint, not whatever key
  // is active now. After rotation those differ until the first post-rotation
  // checkpoint; substituting the active key would make a valid historical seal
  // unexportable and would fail offline verification anyway.
  const publicKey = journalCheckpointPublicKey(bound, flat.keyId);
  if (publicKey === null) {
    throw err('JOURNAL_CHECKPOINT_UNTRUSTED',
      'no local public key matches the latest checkpoint signature');
  }
  const artifact = {
    schemaVersion: 1,
    artifactType: ARTIFACT_TYPE,
    createdAt: checkpoint.createdAt,
    checkpointDigest,
    chainHead: checkpoint.chainHead,
    checkpoint,
    signature: {
      alg: 'ed25519',
      keyId: flat.keyId,
      sig: flat.signature,
    },
    publicKey: {
      format: 'pem-spki',
      keyId: publicKey.keyId,
      pem: publicKey.pem,
    },
    verification: ANCHOR_VERIFICATION,
  };
  const selfCheck = verifyJournalAnchorArtifact(artifact);
  if (!selfCheck.ok) {
    throw err('JOURNAL_MALFORMED', 'exported journal anchor failed self-verification');
  }
  return artifact;
}

// Operational export guard (task 719, same primitive and posture as
// assertCheckpointWritable in 718): the create-only destination lives
// under paths.state, so its containment root is the OPERATIONAL root
// (operationalRootAbs; the project root without an explicit home,
// byte-identical). Both-sides divergence or a malformed global home
// fails closed typed before anything is built or written.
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

// Read-only export plan. `abs` is internal execution detail for the apply
// path; CLI output exposes only the project-relative `path`.
export function prepareJournalAnchorExport(bound, opts = {}) {
  closed(opts, [], [], 'INVALID_JOURNAL_INPUT', 'anchor export options');
  const ws = resolveWorkspaceState(bound);
  assertOperationalExportable(ws, 'anchor export');
  const artifact = buildJournalAnchor(bound);
  const { stateRel } = ws;
  const rel = `${stateRel}/integrity/${artifactFileName(artifact)}`;
  const abs = resolveInside(operationalStateRoot(ws), rel,
    'journal anchor path');
  const bytes = artifactBytes(artifact);
  return { artifact, path: rel, abs, bytes };
}

function writeExclusive(abs, bytes) {
  let fd;
  try {
    fd = fs.openSync(abs, 'wx', 0o600);
  } catch (e) {
    if (e && e.code === 'EEXIST') {
      throw err('CONFLICT', 'journal anchor destination already exists');
    }
    throw e;
  }
  try {
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.writeSync(fd, bytes, offset, bytes.length - offset);
      if (count <= 0) {
        throw err('WRITE_FAILED', 'journal anchor write made no progress');
      }
      offset += count;
    }
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  syncDir(path.dirname(abs));
}

// Create-only apply. Re-applying the byte-identical export is a no-op; a
// divergent destination never gets overwritten or merged.
export function writeJournalAnchorExport(bound, opts = {}) {
  const prepared = prepareJournalAnchorExport(bound, opts);
  // Fresh arbitration at write time (716 snapshot semantics): divergence
  // appearing after the plan must fail closed, never write to the
  // fallback side, and never publish outside the current root.
  const ws = resolveWorkspaceState(bound);
  assertOperationalExportable(ws, 'anchor export');
  const stateRootAbs = operationalStateRoot(ws);
  if (!isInside(stateRootAbs, prepared.abs)) {
    throw err('GLOBAL_STATE_DIVERGED',
      'operational state root changed during anchor export; retry');
  }
  mkdirpVerified(stateRootAbs, path.dirname(prepared.abs));
  const existing = lstatOrNull(prepared.abs);
  if (existing) {
    if (existing.isSymbolicLink()) {
      throw err('SYMLINK_REJECTED', 'journal anchor destination is a symlink');
    }
    if (existing.isFile()) {
      const limited = readFileLimited(prepared.abs, MAX_ANCHOR_BYTES);
      if (!limited.exceeded && limited.content.equals(prepared.bytes)) {
        return {
          artifact: prepared.artifact,
          path: prepared.path,
          bytes: prepared.bytes.length,
          created: false,
        };
      }
    }
    throw err('CONFLICT',
      'journal anchor destination exists with different content');
  }
  writeExclusive(prepared.abs, prepared.bytes);
  return {
    artifact: prepared.artifact,
    path: prepared.path,
    bytes: prepared.bytes.length,
    created: true,
  };
}

function artifactIssues(value) {
  const issues = closedIssues(
    value, ARTIFACT_KEYS, ARTIFACT_KEYS, 'journal anchor');
  if (!plainObject(value)) return issues;
  if (value.schemaVersion !== 1) issues.push('schemaVersion must be 1');
  if (value.artifactType !== ARTIFACT_TYPE) {
    issues.push(`artifactType must be ${ARTIFACT_TYPE}`);
  }
  if (!isoTime(value.createdAt)) issues.push('createdAt must be canonical ISO');
  if (!HASH.test(value.checkpointDigest)) {
    issues.push('checkpointDigest must be a sha256 hex digest');
  }
  if (!HASH.test(value.chainHead)) {
    issues.push('chainHead must be a sha256 hex digest');
  }
  return issues;
}

function checkpointIssues(value) {
  const issues = closedIssues(
    value, CHECKPOINT_KEYS, CHECKPOINT_REQUIRED, 'journal checkpoint');
  if (!plainObject(value)) return issues;
  if (value.schemaVersion !== 1
      || !Number.isSafeInteger(value.checkpointSeq) || value.checkpointSeq < 0
      || !isoTime(value.createdAt)
      || !Number.isSafeInteger(value.headSequence) || value.headSequence < 0
      || !HASH.test(value.headSha256)
      || !HASH.test(value.chainHead)
      || (value.prevCheckpointDigest !== null && !HASH.test(value.prevCheckpointDigest))
      || (value.supersedesKeyId !== undefined && value.supersedesKeyId !== null
        && !KEY_ID.test(value.supersedesKeyId))) {
    issues.push('journal checkpoint has invalid fields');
  }
  return issues;
}

function signatureIssues(value) {
  const issues = closedIssues(
    value, SIGNATURE_KEYS, SIGNATURE_KEYS, 'checkpoint signature');
  if (!plainObject(value)) return issues;
  if (value.alg !== 'ed25519' || !KEY_ID.test(value.keyId)
      || typeof value.sig !== 'string' || !SIG_B64.test(value.sig)) {
    issues.push('checkpoint signature has invalid fields');
  }
  return issues;
}

function publicKeyIssues(value) {
  const issues = closedIssues(
    value, PUBLIC_KEY_KEYS, PUBLIC_KEY_KEYS, 'anchor public key');
  if (!plainObject(value)) return { issues, publicKey: null, keyId: null };
  if (value.format !== 'pem-spki' || !KEY_ID.test(value.keyId)
      || typeof value.pem !== 'string' || value.pem.length > KEY_PEM_LIMIT) {
    issues.push('anchor public key has invalid fields');
    return { issues, publicKey: null, keyId: null };
  }
  let publicKey = null;
  try {
    publicKey = crypto.createPublicKey(value.pem);
    if (publicKey.asymmetricKeyType !== 'ed25519') {
      issues.push('anchor public key is not Ed25519');
      publicKey = null;
    }
  } catch {
    issues.push('anchor public key is not valid PEM');
  }
  const keyId = publicKey === null ? null : keyIdOf(publicKey);
  if (publicKey !== null && keyId !== value.keyId) {
    issues.push('anchor public key keyId does not match the PEM');
  }
  return { issues, publicKey, keyId };
}

function verificationMatches(value) {
  try {
    return canonicalJSON(value) === canonicalJSON(ANCHOR_VERIFICATION);
  } catch {
    return false;
  }
}

function withDetail(entry, issues) {
  if (issues.length > 0) entry.detail = { issues: issues.slice(0, 8) };
  return entry;
}

// Offline, pure validation of one parseable artifact. The verifier is
// fail-closed and does not trust formatting, key labels or instruction text:
// every cryptographic input is recomputed from the embedded checkpoint/public
// key. It proves consistency of this artifact, not provenance of the copy.
export function verifyJournalAnchorArtifact(value) {
  const checks = [];
  const push = (name, ok, issues = []) => {
    const entry = withDetail({ name, ok }, ok ? [] : issues);
    checks.push(entry);
    return ok;
  };
  const result = () => ({
    ok: checks.every((check) => check.ok),
    checkpointDigest: plainObject(value) && HASH.test(value.checkpointDigest)
      ? value.checkpointDigest : null,
    checkpointSeq: plainObject(value) && plainObject(value.checkpoint)
      && Number.isSafeInteger(value.checkpoint.checkpointSeq)
      ? value.checkpoint.checkpointSeq : null,
    keyId: plainObject(value) && plainObject(value.publicKey)
      && KEY_ID.test(value.publicKey.keyId) ? value.publicKey.keyId : null,
    checks,
  });

  if (!plainObject(value)) {
    push('artifact-format', false, ['journal anchor must be a plain object']);
    return result();
  }

  const topIssues = artifactIssues(value);
  push('artifact-format', topIssues.length === 0, topIssues);

  const cIssues = checkpointIssues(value.checkpoint);
  const checkpointOk = push('checkpoint-format', cIssues.length === 0, cIssues);

  const sIssues = signatureIssues(value.signature);
  const signatureShapeOk = push('signature-format', sIssues.length === 0, sIssues);

  const key = publicKeyIssues(value.publicKey);
  const publicKeyOk = push('public-key', key.issues.length === 0, key.issues);

  push('verification-instructions', verificationMatches(value.verification),
    ['verification instructions differ from the anchor schema']);

  let digest = null;
  if (checkpointOk) {
    try {
      digest = canonicalDigest(value.checkpoint);
    } catch {
      digest = null;
    }
  }
  push('checkpoint-digest',
    digest !== null && digest === value.checkpointDigest,
    ['checkpointDigest does not match sha256(canonicalJSON(checkpoint))']);
  push('chain-head', checkpointOk && value.chainHead === value.checkpoint.chainHead,
    ['top-level chainHead does not match checkpoint.chainHead']);
  push('timestamp', checkpointOk && value.createdAt === value.checkpoint.createdAt,
    ['top-level createdAt does not match checkpoint.createdAt']);
  push('key-binding',
    publicKeyOk && signatureShapeOk
      && value.signature.keyId === value.publicKey.keyId,
    ['signature keyId does not match the embedded public key']);

  let signatureValid = false;
  if (checkpointOk && signatureShapeOk && publicKeyOk && key.publicKey !== null) {
    try {
      signatureValid = crypto.verify(null,
        Buffer.from(canonicalJSON(value.checkpoint), 'utf8'),
        key.publicKey, Buffer.from(value.signature.sig, 'base64'));
    } catch {
      signatureValid = false;
    }
  }
  push('signature', signatureValid, ['checkpoint signature verification failed']);
  return result();
}
