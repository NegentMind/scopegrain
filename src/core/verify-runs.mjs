// SPDX-License-Identifier: Apache-2.0
// Journaled verify-run evidence. A run artifact is immutable execution
// evidence produced by the harness executor itself; the task-level check
// carries only a content-and-event binding to that artifact. The artifact
// still does not authenticate a human identity or prove intent: it proves
// that this harness process spawned the pinned literal argv and journaled
// the resulting bounded observation.
import crypto from 'node:crypto';
import { err } from './errors.mjs';
import { toCanonicalRelative } from './paths.mjs';
import { loadLimits } from './policy.mjs';
import { bindWorkspace, getWorkspace } from './workspaces.mjs';
import {
  applyJournaledRecordCreation, getJournalEvent, readJournalSnapshot,
} from './journal.mjs';
import { assertRecordObject, isRecordTime, isRecordUUID } from './record-ownership-data.mjs';
import {
  agentShieldDiagnosticEvidence, validateVerifyRunRef,
} from './evidence.mjs';

const HASH_RE = /^[0-9a-f]{64}$/;
const COMMAND_ID_RE = /^vc[0-9a-f]{12}$/;
const RUN_KEYS = [
  'schemaVersion', 'id', 'commandId', 'command', 'argv', 'cwd',
  'fingerprint', 'startedAt', 'finishedAt', 'createdAt', 'status', 'result',
  'code', 'signal', 'durationMs', 'truncated', 'stdoutSha256',
  'stderrSha256', 'stdoutBytes', 'stderrBytes', 'resolvedExe',
  'resolvedArgv', 'pinnedExe', 'shimRewrite', 'asserts',
];
const SHIM_KEYS = ['shim', 'entrypoint'];
const ASSERTS_KEYS = ['passed', 'checks'];
const ASSERT_CHECK_KEYS = new Set(['kind', 'expected', 'actual', 'matched', 'contains']);

function malformed(message) {
  throw err('VERIFY_RUN_MALFORMED', message);
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function nullableString(value) {
  return value === null || typeof value === 'string';
}

function validAssertCheck(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  for (const key of Object.keys(value)) {
    if (!ASSERT_CHECK_KEYS.has(key)) return false;
  }
  if (value.kind === 'exit') {
    return Number.isInteger(value.expected) && Number.isInteger(value.actual)
      && typeof value.matched === 'boolean'
      && Object.keys(value).length === 4;
  }
  if (value.kind === 'stdout' || value.kind === 'stderr') {
    return typeof value.contains === 'string' && typeof value.matched === 'boolean'
      && Object.keys(value).length === 3;
  }
  return false;
}

function validAsserts(value) {
  if (value === null) return true;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  if (Object.keys(value).some((key) => !ASSERTS_KEYS.includes(key))
      || typeof value.passed !== 'boolean' || !Array.isArray(value.checks)
      || value.checks.some((check) => !validAssertCheck(check))) return false;
  return Object.keys(value).length === ASSERTS_KEYS.length;
}

// Closed schemaVersion-1 execution artifact. Output content is committed
// only by digest and captured-byte counts; potentially sensitive output is
// not copied into the durable artifact beyond those commitments.
export function validateVerifyRunArtifact(value, label = 'verify run') {
  assertRecordObject(value, RUN_KEYS, RUN_KEYS,
    'VERIFY_RUN_MALFORMED', label);
  if (value.schemaVersion !== 1 || !isRecordUUID(value.id)
      || !COMMAND_ID_RE.test(value.commandId)
      || !nonEmptyString(value.command)
      || !Array.isArray(value.argv) || value.argv.length === 0
      || value.argv.some((arg) => typeof arg !== 'string')
      || value.command.trim().split(/\s+/).length !== value.argv.length
      || value.command.trim().split(/\s+/).some((arg, index) => arg !== value.argv[index])
      || typeof value.cwd !== 'string'
      || !HASH_RE.test(value.fingerprint)
      || !isRecordTime(value.startedAt) || !isRecordTime(value.finishedAt)
      || !isRecordTime(value.createdAt)
      || !['exit', 'signal', 'timeout'].includes(value.status)
      || !['pass', 'fail', 'error'].includes(value.result)
      || !(value.code === null || Number.isInteger(value.code))
      || !nullableString(value.signal)
      || !Number.isSafeInteger(value.durationMs) || value.durationMs < 0
      || typeof value.truncated !== 'boolean'
      || !HASH_RE.test(value.stdoutSha256) || !HASH_RE.test(value.stderrSha256)
      || !Number.isSafeInteger(value.stdoutBytes) || value.stdoutBytes < 0
      || !Number.isSafeInteger(value.stderrBytes) || value.stderrBytes < 0
      || !nonEmptyString(value.resolvedExe)
      || !Array.isArray(value.resolvedArgv)
      || value.resolvedArgv.some((arg) => typeof arg !== 'string')
      || !(value.pinnedExe === null || nonEmptyString(value.pinnedExe))
      || !validAsserts(value.asserts)) {
    malformed(`${label} has invalid fields`);
  }
  try {
    const cwd = value.cwd === '.' ? '.' : toCanonicalRelative(value.cwd, `${label}.cwd`);
    if (cwd !== value.cwd) malformed(`${label}.cwd is not canonical`);
  } catch (e) {
    if (e && e.code === 'VERIFY_RUN_MALFORMED') throw e;
    malformed(`${label}.cwd is invalid`);
  }
  if (value.shimRewrite !== null) {
    assertRecordObject(value.shimRewrite, SHIM_KEYS, SHIM_KEYS,
      'VERIFY_RUN_MALFORMED', `${label}.shimRewrite`);
    if (!nonEmptyString(value.shimRewrite.shim)
        || !nonEmptyString(value.shimRewrite.entrypoint)) {
      malformed(`${label}.shimRewrite has invalid fields`);
    }
  }
  return JSON.parse(JSON.stringify(value));
}

export function verifyRunRefFromJournal(record, bytes, journal) {
  return {
    runId: record.id,
    commandId: record.commandId,
    operationId: journal.operationId,
    eventId: journal.eventIds[0],
    sourceHash: sha256(bytes),
  };
}

function resultOf(run) {
  if (run.status !== 'exit') return 'error';
  if (run.asserts) return run.asserts.passed ? 'pass' : 'fail';
  return run.code === 0 ? 'pass' : 'fail';
}

export function buildVerifyRunArtifact(run, { id, startedAt, finishedAt }) {
  const stdout = Buffer.from(run.stdout ?? '', 'utf8');
  const stderr = Buffer.from(run.stderr ?? '', 'utf8');
  return validateVerifyRunArtifact({
    schemaVersion: 1,
    id,
    commandId: run.id,
    command: run.command,
    argv: [...run.argv],
    cwd: run.cwd,
    fingerprint: run.fingerprint,
    startedAt,
    finishedAt,
    createdAt: finishedAt, // replaced with the journal identity before commit
    status: run.status,
    result: resultOf(run),
    code: run.code ?? null,
    signal: run.signal ?? null,
    durationMs: run.durationMs,
    truncated: run.truncated === true,
    stdoutSha256: sha256(stdout),
    stderrSha256: sha256(stderr),
    stdoutBytes: stdout.length,
    stderrBytes: stderr.length,
    resolvedExe: run.resolvedExe,
    resolvedArgv: [...run.resolvedArgv],
    pinnedExe: run.pinnedExe ?? null,
    shimRewrite: run.shimRewrite ? { ...run.shimRewrite } : null,
    asserts: run.asserts
      ? { passed: run.asserts.passed,
        checks: run.asserts.checks.map((check) => ({ ...check })) }
      : null,
  });
}

function allAreaGrant(ctx) {
  const workspace = getWorkspace(ctx);
  return {
    workspace,
    bound: bindWorkspace(ctx, {
      areaIds: workspace.areas.map((area) => area.id),
    }),
  };
}

// Persist one immutable run artifact as ONE journaled create event. Unlike
// task/plan records there is no ownership sidecar: the task evidence binding
// names the operation/event/source hash directly, and the immutable snapshot
// is the proof object.
export function journalVerifyRun(ctx, run, { startedAt, finishedAt }) {
  let grant;
  try {
    grant = allAreaGrant(ctx);
  } catch (e) {
    return {
      state: 'not-journaled', reference: null,
      code: e.code ?? 'WORKSPACE_UNAVAILABLE',
      detail: e.message,
    };
  }
  const id = crypto.randomUUID();
  const stateRel = ctx.config.paths.state;
  const sourceRel = `${stateRel}/verify-runs/${id}.json`;
  let record = null;
  let bytes = null;
  let journal;
  try {
    journal = applyJournaledRecordCreation(grant.bound, (identity) => {
      record = validateVerifyRunArtifact({
        ...buildVerifyRunArtifact(run, { id, startedAt, finishedAt }),
        createdAt: identity.createdAt,
      });
      bytes = Buffer.from(JSON.stringify(record, null, 2) + '\n', 'utf8');
      if (bytes.length > loadLimits().maxDocumentBytes) {
        throw err('DOCUMENT_TOO_LARGE', 'verify run artifact exceeds document limit');
      }
      return [{
        sourceKind: 'verify-run', recordId: id, sourceRevision: 0,
        areaIds: grant.workspace.areas.map((area) => area.id),
        file: { rel: sourceRel, content: bytes },
      }];
    });
  } catch (e) {
    return {
      state: 'not-journaled', reference: null,
      code: e.code ?? 'JOURNAL_WRITE_FAILED', detail: e.message,
    };
  }
  const confirmed = journal.status === 'committed'
    && journal.journalState === 'confirmed';
  return {
    state: confirmed ? 'journaled' : 'unconfirmed',
    journalState: journal.journalState,
    reference: journal.operationId && journal.eventIds.length > 0
      ? verifyRunRefFromJournal(record, bytes, journal) : null,
    sourceRel,
    ...(journal.cause ? { code: journal.cause.code, detail: journal.cause.message } : {}),
  };
}

export function inspectVerifyRunBinding(ctx, check) {
  if (!check || check.verifyRun === undefined) {
    return { state: 'unbound', ok: false, code: 'VERIFY_RUN_BINDING_ABSENT',
      detail: 'check carries no verifyRun reference' };
  }
  let ref;
  try {
    ref = validateVerifyRunRef(check.verifyRun, 'check.verifyRun');
  } catch (e) {
    return { state: 'invalid', ok: false, code: e.code, detail: e.message };
  }
  try {
    const { bound } = allAreaGrant(ctx);
    const loaded = getJournalEvent(bound, ref.operationId, ref.eventId);
    if (loaded.state !== 'committed') {
      return { state: 'invalid', ok: false, code: 'VERIFY_RUN_UNCOMMITTED',
        detail: `verify run operation is ${loaded.state}, not committed` };
    }
    const event = loaded.event;
    const bytes = readJournalSnapshot(bound, ref.operationId, ref.eventId);
    if (sha256(bytes) !== ref.sourceHash || event.sourceHash !== ref.sourceHash) {
      return { state: 'invalid', ok: false, code: 'VERIFY_RUN_HASH_MISMATCH',
        detail: 'verify run snapshot hash does not match the recorded reference' };
    }
    if (event.sourceKind !== 'verify-run'
        || event.recordId.toLowerCase() !== ref.runId
        || event.sourceRevision !== 0 || event.operation !== 'create') {
      return { state: 'invalid', ok: false, code: 'VERIFY_RUN_EVENT_MISMATCH',
        detail: 'journal event does not identify the referenced verify run' };
    }
    let artifact;
    try {
      artifact = validateVerifyRunArtifact(
        JSON.parse(bytes.toString('utf8')), `verify run ${ref.runId}`);
    } catch (e) {
      return { state: 'invalid', ok: false, code: e.code, detail: e.message };
    }
    const mismatches = [];
    if (artifact.id.toLowerCase() !== ref.runId) mismatches.push('runId');
    if (artifact.commandId !== ref.commandId) mismatches.push('commandId');
    if (artifact.command !== check.command) mismatches.push('command');
    if (artifact.cwd !== check.cwd) mismatches.push('cwd');
    if (artifact.result !== check.status) mismatches.push('status');
    if (mismatches.length > 0) {
      return { state: 'invalid', ok: false, code: 'VERIFY_RUN_BINDING_MISMATCH',
        detail: `verify run binding mismatch: ${mismatches.join(', ')}` };
    }
    return { state: 'bound', ok: true, code: 'VERIFY_RUN_BOUND',
      detail: 'check is bound to committed verify-run evidence', ref, artifact };
  } catch (e) {
    return { state: 'invalid', ok: false, code: e.code ?? 'VERIFY_RUN_INVALID',
      detail: e.message };
  }
}

// Build a schemaVersion-2-ready check that links a bounded AgentShield
// read-only diagnostic (task 615, doctor.mjs diagnoseAgentShieldFiles) to
// an already-journaled verify-run artifact. The diagnostic digest travels
// in the check's evidence string (`agentshield-diagnostic:<sha256>`); the
// verifyRun reference stays the execution proof validated by
// inspectVerifyRunBinding. This helper executes nothing: running any ECC
// scanner remains possible only through an explicit approved verify lane,
// never automatically from doctor or from this binding.
/**
 * @param {{diagnostic?: any, verifyRun?: any, command?: string, cwd?: string, status?: string}} [options]
 */
export function buildAgentShieldDiagnosticCheck({
  diagnostic, verifyRun, command, cwd = '.', status = 'pass',
} = {}) {
  if (diagnostic === null || typeof diagnostic !== 'object'
      || Array.isArray(diagnostic) || !Array.isArray(diagnostic.findings)) {
    throw err('INVALID_EVIDENCE',
      'diagnostic must be an AgentShield diagnostic object');
  }
  const evidence = agentShieldDiagnosticEvidence(diagnostic.digest);
  const ref = validateVerifyRunRef(verifyRun, 'verifyRun');
  if (typeof command !== 'string' || command.trim() === '') {
    throw err('INVALID_EVIDENCE', 'check.command must be non-empty');
  }
  if (!['pass', 'fail', 'error'].includes(status)) {
    throw err('INVALID_EVIDENCE',
      "check.status must be one of: pass, fail, error");
  }
  const cwdOut = cwd === '.' ? '.'
    : toCanonicalRelative(cwd, 'check.cwd');
  return { command, cwd: cwdOut, status, evidence, verifyRun: ref };
}

// Strict Schema-2 verification evidence: every check carries a reference and
// every reference must resolve to a committed artifact whose command, cwd and
// harness-derived result exactly match the check being accepted.
export function validateVerificationRunBindings(ctx, verification) {
  const findings = verification.checks.map((check, index) => ({
    index, ...inspectVerifyRunBinding(ctx, check),
  }));
  const bad = findings.find((finding) => !finding.ok);
  if (bad) {
    throw err('INVALID_EVIDENCE',
      `verification.checks[${bad.index}].verifyRun: ${bad.code}: ${bad.detail}`);
  }
  return findings;
}
