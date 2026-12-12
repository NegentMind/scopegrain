// SPDX-License-Identifier: Apache-2.0
// Session goals per turn (task 409) over the independent verifier policy
// (task 369, verifier-policy.mjs) and the sandbox job interface
// (task 372, sandbox.mjs). Written contract: the session-goals section
// of resources/core/references/verifier-policy.md (ES mirror in
// resources/i18n/es/references/verifier-policy.md).
//
// Mechanism, in one paragraph: BEFORE a turn runs, the host registers a
// typed session goal for that turn in a caller-declared, host-side store
// directory (in project use a path under .scopegrain — the state
// survives viewer/runner closure because it is a plain file on the host
// workspace, not session memory). The goal declares the completion
// contract for the turn: expected exit code, declared artifacts and
// bounds, plus evidence pointers. AFTER the turn, evaluateSessionGoalTurn
// reads the goal for exactly that (sessionId, taskId, turn), feeds its
// predeclared contract to evaluateVerifierPolicy (task 369) untouched —
// same five checks, same decision matrix, same never-FINISH rule — and
// appends a turn-check record BEFORE returning, so no turn driven
// through this helper is taken as good without a recorded check.
//
// Frontier with the executor: a goal may carry an `executorClaim`
// ('fulfilled' | 'blocked' | 'incomplete'). It is recorded as a claim
// and is NEVER consulted: the builder below never copies claim or
// statement fields into the verifier packet, and no goal field can
// declare a turn fulfilled. Only evaluateVerifierPolicy over the
// terminal JobResult, verifier-observed artifacts and declared test
// evidence disposes. A turn with no registered goal passes the caller's
// packet through unchanged (prior 369 behavior).
//
// Frontier with the sandbox (task 372): persistence here is a host file.
// It does NOT depend on provider pause/checkpoint/restore/sync; the
// local run-to-completion provider rejects those operations with
// SANDBOX_OPERATION_NOT_SUPPORTED and goals still persist and read
// back. This module never calls them and never fakes a checkpoint.
//
// Declared limits: sessionId/taskId/actor are attested identifiers, not
// authenticated identity. Turns for one identity are appended in strict
// turn order by a single writer (the host serializes turns); there is
// no inter-process locking in this slice.
import fs from 'node:fs';
import path from 'node:path';
import { evaluateVerifierPolicy } from './verifier-policy.mjs';

export const SESSION_GOAL_VERSION = 1;

/** Single append-only JSONL log inside the caller-declared store dir. */
export const SESSION_GOAL_STORE_FILE = 'session-goals.jsonl';

export const SESSION_GOAL_ERROR_CODES = Object.freeze({
  INVALID_GOAL: 'SESSION_GOAL_INVALID_GOAL',
  INVALID_STORE: 'SESSION_GOAL_INVALID_STORE',
  TURN_OUT_OF_ORDER: 'SESSION_GOAL_TURN_OUT_OF_ORDER',
  STORE_CORRUPT: 'SESSION_GOAL_STORE_CORRUPT',
});

export class SessionGoalError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SessionGoalError';
    this.code = code;
  }
}

const EXECUTOR_CLAIMS = new Set(['fulfilled', 'blocked', 'incomplete']);
const GOAL_KEYS = new Set([
  'sessionId', 'taskId', 'turn', 'actor', 'statement', 'expected',
  'evidencePointers', 'executorClaim', 'recordedAt',
]);
const EXPECTED_KEYS = new Set([
  'exitCode', 'artifacts', 'maxDurationMs', 'maxOutputBytes',
  'requireCompleteOutput',
]);

const MAX_ID_CHARS = 256;
const MAX_STATEMENT_CHARS = 500;
const MAX_POINTER_CHARS = 1000;
const MAX_POINTERS = 50;
const CONTROL_RE = /[\0-\x1f\x7f]/;

function isPlainRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalidGoal(message) {
  return new SessionGoalError(SESSION_GOAL_ERROR_CODES.INVALID_GOAL, message);
}

function corrupt(message) {
  return new SessionGoalError(SESSION_GOAL_ERROR_CODES.STORE_CORRUPT, message);
}

function normalizeId(value, label) {
  if (typeof value !== 'string') {
    throw invalidGoal(`${label} must be a non-empty string`);
  }
  const trimmed = value.trim();
  if (trimmed === ''
    || trimmed.length > MAX_ID_CHARS
    || CONTROL_RE.test(trimmed)) {
    throw invalidGoal(
      `${label} must be a non-empty string of at most ${MAX_ID_CHARS} chars without control characters`);
  }
  return trimmed;
}

function normalizeBoundedText(value, label, maxChars) {
  if (typeof value !== 'string') {
    throw invalidGoal(`${label} must be a non-empty string`);
  }
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.length > maxChars || trimmed.includes('\0')) {
    throw invalidGoal(
      `${label} must be a non-empty string of at most ${maxChars} chars`);
  }
  return trimmed;
}

function normalizePointers(value, label) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw invalidGoal(`${label} must be an array of pointer strings`);
  }
  if (value.length > MAX_POINTERS) {
    throw invalidGoal(`${label} must hold at most ${MAX_POINTERS} pointers`);
  }
  const out = [];
  for (const pointer of value) {
    const normalized = normalizeBoundedText(pointer, label, MAX_POINTER_CHARS);
    if (!out.includes(normalized)) out.push(normalized);
  }
  return out;
}

function normalizeExpected(expected) {
  if (expected === undefined || expected === null) return {};
  if (!isPlainRecord(expected)) {
    throw invalidGoal('session goal expected must be an object');
  }
  for (const key of Object.keys(expected)) {
    if (!EXPECTED_KEYS.has(key)) {
      throw invalidGoal(
        `unknown session goal expected key "${key}": only exitCode, artifacts, `
        + 'maxDurationMs, maxOutputBytes and requireCompleteOutput are declared');
    }
  }
  const out = {};
  if (expected.exitCode !== undefined) {
    if (!Number.isInteger(expected.exitCode)) {
      throw invalidGoal('session goal expected exitCode must be an integer');
    }
    out.exitCode = expected.exitCode;
  }
  if (expected.artifacts !== undefined) {
    out.artifacts = normalizePointers(expected.artifacts, 'session goal expected artifacts');
  }
  for (const key of ['maxDurationMs', 'maxOutputBytes']) {
    if (expected[key] !== undefined) {
      if (!Number.isInteger(expected[key]) || expected[key] <= 0) {
        throw invalidGoal(`session goal expected ${key} must be a positive integer`);
      }
      out[key] = expected[key];
    }
  }
  if (expected.requireCompleteOutput !== undefined) {
    if (typeof expected.requireCompleteOutput !== 'boolean') {
      throw invalidGoal('session goal expected requireCompleteOutput must be a boolean');
    }
    out.requireCompleteOutput = expected.requireCompleteOutput;
  }
  return out;
}

function normalizeTurn(turn) {
  if (!Number.isInteger(turn) || turn < 1) {
    throw invalidGoal('session goal turn must be a positive integer');
  }
  return turn;
}

function normalizeRecordedAt(value) {
  if (value === undefined || value === null) return new Date().toISOString();
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw invalidGoal('session goal recordedAt must be an ISO timestamp string');
  }
  return new Date(value).toISOString();
}

function storeFile(storeDir) {
  if (typeof storeDir !== 'string' || storeDir.trim() === ''
    || storeDir.includes('\0')) {
    throw new SessionGoalError(
      SESSION_GOAL_ERROR_CODES.INVALID_STORE,
      'session goal storeDir must be a non-empty string path');
  }
  const dir = path.resolve(storeDir);
  try {
    const stat = fs.statSync(dir);
    if (!stat.isDirectory()) {
      throw new SessionGoalError(
        SESSION_GOAL_ERROR_CODES.INVALID_STORE,
        `session goal storeDir is not a directory: ${storeDir}`);
    }
  } catch (e) {
    if (e instanceof SessionGoalError) throw e;
    if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw corrupt(
      `session goal storeDir is not accessible: ${storeDir} (${e.code || e.message})`);
  }
  return { dir, file: path.join(dir, SESSION_GOAL_STORE_FILE) };
}

function validateStoreEntry(entry, lineNo) {
  if (!isPlainRecord(entry)
    || (entry.kind !== 'session_goal' && entry.kind !== 'session_goal_turn_check')
    || entry.version !== SESSION_GOAL_VERSION
    || typeof entry.sessionId !== 'string' || entry.sessionId === ''
    || typeof entry.taskId !== 'string' || entry.taskId === ''
    || !Number.isInteger(entry.turn) || entry.turn < 1) {
    throw corrupt(`session goal store line ${lineNo} is not a typed v${SESSION_GOAL_VERSION} entry`);
  }
  return entry;
}

function readEntries(storeDir) {
  const { file } = storeFile(storeDir);
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return [];
    throw corrupt(`session goal store is not readable (${e.code || e.message})`);
  }
  const lines = raw.split('\n');
  // A single trailing newline terminates the last entry; interior blank
  // lines are corruption, never silently dropped evidence.
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.map((line, i) => {
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw corrupt(`session goal store line ${i + 1} is not valid JSON`);
    }
    return validateStoreEntry(parsed, i + 1);
  });
}

function sameIdentity(entry, identity) {
  return entry.sessionId === identity.sessionId && entry.taskId === identity.taskId;
}

function appendEntry(storeDir, entry) {
  const { dir, file } = storeFile(storeDir);
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, 'utf8');
  return entry;
}

function normalizeIdentity(input) {
  if (!isPlainRecord(input)) {
    throw invalidGoal('session goal identity must be an object { sessionId, taskId }');
  }
  return {
    sessionId: normalizeId(input.sessionId, 'sessionId'),
    taskId: normalizeId(input.taskId, 'taskId'),
  };
}

/**
 * Register a session goal for one turn, appended to the host-side store.
 * Turns for one (sessionId, taskId) identity must be strictly increasing;
 * the store assigns a per-identity `goalVersion` (1, 2, ...). Only
 * declared pointers and the bounded expected contract are stored — no
 * executor stdout/narrative content is accepted as a goal field.
 * @param {string} storeDir - Caller-declared host directory for the log.
 * @param {object} input - { sessionId, taskId, turn, actor, statement,
 *   expected?, evidencePointers?, executorClaim?, recordedAt? }
 * @returns {object} The stored goal entry.
 */
export function registerSessionGoal(storeDir, input) {
  if (!isPlainRecord(input)) {
    throw invalidGoal('session goal must be an object');
  }
  for (const key of Object.keys(input)) {
    if (!GOAL_KEYS.has(key)) {
      throw invalidGoal(
        `unknown session goal key "${key}": volatile content (stdout, narrative) `
        + 'is never a goal field or evidence; declare expected/evidencePointers instead');
    }
  }
  const identity = normalizeIdentity(input);
  const turn = normalizeTurn(input.turn);
  const actor = normalizeId(input.actor, 'actor');
  const statement = normalizeBoundedText(
    input.statement, 'session goal statement', MAX_STATEMENT_CHARS);
  let executorClaim = null;
  if (input.executorClaim !== undefined && input.executorClaim !== null) {
    if (!EXECUTOR_CLAIMS.has(input.executorClaim)) {
      throw invalidGoal(
        `executorClaim must be one of ${[...EXECUTOR_CLAIMS].join('|')}`);
    }
    executorClaim = input.executorClaim;
  }
  const prior = readEntries(storeDir).filter(
    (e) => e.kind === 'session_goal' && sameIdentity(e, identity));
  const lastTurn = prior.length > 0 ? prior[prior.length - 1].turn : 0;
  if (turn <= lastTurn) {
    throw new SessionGoalError(
      SESSION_GOAL_ERROR_CODES.TURN_OUT_OF_ORDER,
      `session goal turn ${turn} is not after the last registered turn ${lastTurn} `
      + `for session ${identity.sessionId} task ${identity.taskId}`);
  }
  const entry = {
    kind: 'session_goal',
    version: SESSION_GOAL_VERSION,
    goalVersion: prior.length + 1,
    sessionId: identity.sessionId,
    taskId: identity.taskId,
    turn,
    actor,
    statement,
    expected: normalizeExpected(input.expected),
    evidencePointers: normalizePointers(input.evidencePointers, 'session goal evidencePointers'),
    executorClaim,
    recordedAt: normalizeRecordedAt(input.recordedAt),
  };
  return appendEntry(storeDir, entry);
}

/**
 * Read the registered goal for one identity: the exact `turn` when given,
 * otherwise the latest registered turn. Returns null when none exists
 * (an unregistered turn is the prior 369 behavior, not an error).
 */
export function readSessionGoal(storeDir, query) {
  const identity = normalizeIdentity(query);
  const goals = readEntries(storeDir).filter(
    (e) => e.kind === 'session_goal' && sameIdentity(e, identity));
  if (query.turn !== undefined) {
    const turn = normalizeTurn(query.turn);
    return goals.find((g) => g.turn === turn) ?? null;
  }
  return goals.length > 0 ? goals[goals.length - 1] : null;
}

/** All registered goals for one identity, in turn order. */
export function listSessionGoals(storeDir, query) {
  const identity = normalizeIdentity(query);
  return readEntries(storeDir).filter(
    (e) => e.kind === 'session_goal' && sameIdentity(e, identity));
}

/** All recorded turn checks for one identity, in recorded order. */
export function listSessionGoalChecks(storeDir, query) {
  const identity = normalizeIdentity(query);
  return readEntries(storeDir).filter(
    (e) => e.kind === 'session_goal_turn_check' && sameIdentity(e, identity));
}

/**
 * Build the task-369 verifier packet for one turn. When a goal is given,
 * its predeclared `expected` contract wins per-field over the caller's
 * expected; when `goal` is null the packet is the caller's, unchanged.
 * Claim fields (`executorClaim`, `statement`) are never copied: the
 * verifier disposes only over JobResult/artifact/test evidence.
 */
export function buildSessionGoalVerifierInput({
  goal = null, jobResult, expected, workspace, artifactEvidence,
  testEvidence, assessments, needsHuman, attempts, securityFlags, jobNarrative,
} = {}) {
  const mergedExpected = isPlainRecord(goal?.expected)
    ? { ...(expected ?? {}), ...goal.expected }
    : expected;
  const packet = {};
  if (jobResult !== undefined) packet.jobResult = jobResult;
  if (mergedExpected !== undefined) packet.expected = mergedExpected;
  if (workspace !== undefined) packet.workspace = workspace;
  if (artifactEvidence !== undefined) packet.artifactEvidence = artifactEvidence;
  if (testEvidence !== undefined) packet.testEvidence = testEvidence;
  if (assessments !== undefined) packet.assessments = assessments;
  if (needsHuman !== undefined) packet.needsHuman = needsHuman;
  if (attempts !== undefined) packet.attempts = attempts;
  if (securityFlags !== undefined) packet.securityFlags = securityFlags;
  // Forwarded only so 369 records narrativePresent; never consulted.
  if (jobNarrative !== undefined) packet.jobNarrative = jobNarrative;
  return packet;
}

/**
 * Evaluate one turn against its registered session goal and record the
 * check before returning. The returned verdict is exactly the task-369
 * verdict (no added fields, no new decisions): CONTINUE/STEER/RETRY
 * derive the next step from the verdict RESULT, needs_human high
 * escalates (blocked), and exhausted attempts/turn budget stop. Without
 * a registered goal for this turn the packet passes through to 369
 * unchanged, and the check is still recorded (goalVersion: null).
 * `maxTurns` is the hard turn cap sugar for attempts
 * ({ attempt: turn, maxAttempts: maxTurns }) unless `attempts` is given;
 * cost bounds stay the declared expected bounds of task 369.
 * @returns {object} The evaluateVerifierPolicy verdict, unchanged.
 */
export function evaluateSessionGoalTurn(options) {
  if (!isPlainRecord(options)) {
    throw invalidGoal('session goal turn evaluation must be an options object');
  }
  const identity = normalizeIdentity(options);
  const turn = normalizeTurn(options.turn);
  const actor = normalizeId(options.actor, 'actor');
  const goal = readSessionGoal(options.storeDir, { ...identity, turn });
  let attempts = options.attempts;
  if (attempts === undefined && options.maxTurns !== undefined) {
    if (!Number.isInteger(options.maxTurns) || options.maxTurns < 1) {
      throw invalidGoal('maxTurns must be a positive integer');
    }
    attempts = { attempt: turn, maxAttempts: options.maxTurns };
  }
  const verdict = evaluateVerifierPolicy(buildSessionGoalVerifierInput({
    goal,
    jobResult: options.jobResult,
    expected: options.expected,
    workspace: options.workspace,
    artifactEvidence: options.artifactEvidence,
    testEvidence: options.testEvidence,
    assessments: options.assessments,
    needsHuman: options.needsHuman,
    attempts,
    securityFlags: options.securityFlags,
    jobNarrative: options.jobNarrative,
  }));
  const priorChecks = readEntries(options.storeDir).filter(
    (e) => e.kind === 'session_goal_turn_check' && sameIdentity(e, identity));
  const evidencePointers = [];
  for (const check of verdict.checks) {
    for (const pointer of check.evidence) {
      if (!evidencePointers.includes(pointer)
        && evidencePointers.length < MAX_POINTERS) {
        evidencePointers.push(pointer);
      }
    }
  }
  appendEntry(options.storeDir, {
    kind: 'session_goal_turn_check',
    version: SESSION_GOAL_VERSION,
    checkVersion: priorChecks.length + 1,
    sessionId: identity.sessionId,
    taskId: identity.taskId,
    turn,
    actor,
    goalVersion: goal?.goalVersion ?? null,
    decision: verdict.decision,
    proposesReview: verdict.proposesReview,
    decisionReason: verdict.decisionReason,
    checks: verdict.checks.map((c) => ({ id: c.id, status: c.status, code: c.code })),
    evidencePointers,
    recordedAt: normalizeRecordedAt(options.recordedAt),
  });
  return verdict;
}
