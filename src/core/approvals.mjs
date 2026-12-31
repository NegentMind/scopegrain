// SPDX-License-Identifier: Apache-2.0
// Content-bound approval ledger: immutable append of answers against a
// digest-pinned target. Records intent only — actors and comments are
// declared, never authenticated. Effects are limited to the next gate.
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { err, revisionMismatch } from './errors.mjs';
import {
  decodeUtf8Strict, lstatOrNull, mkdirpSync, readDirBounded,
  readFileLimited, removeIfExists, writeFileExclusive,
  renameSyncWithRetry } from './fsx.mjs';
import {
  acquireVerifiedLock, releaseVerifiedLock,
} from './locks.mjs';
import {
  assertDestination, resolveInside, resolveOperationalForContext,
} from './paths.mjs';
import { loadLimits } from './policy.mjs';
import { canonicalDigest, canonicalJSON, taskStaticProjection }
  from './digests.mjs';
import { getArtifact, isCanonicalTime } from './artifacts.mjs';
import { getTask } from './tasks.mjs';
import { validateSessionShape } from './sessions.mjs';
import { getPlan } from './plans.mjs';
import { getSpecification } from './specifications.mjs';
import { unresolvedQuestions } from './clarify.mjs';
import {
  applyJournaledRecordCreation, applyJournaledRecordUpdate,
} from './journal.mjs';
import {
  assertRecordObject, authorizeScope, bindOwnedStore, cloneRecordJSON,
  normalizeOwnedInput, ownedDocumentBytes, ownedScope,
  parseOwnedJson, readOwnedCurrent, resolveWorkspaceState,
  sha256Hex, validateChainOwnership, walkOwnedIndex,
} from './owned-chain.mjs';

const SHA_RE = /^[0-9a-f]{64}$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLAN_KEY_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const STATUSES = new Set([
  'pending', 'approved', 'rejected', 'declined', 'needs-clarification',
  'revoked',
]);
const ANSWER_STATUS = new Map([
  ['approve', 'approved'],
  ['reject', 'rejected'],
  ['decline', 'declined'],
  ['custom', 'needs-clarification'],
  ['revoke', 'revoked'],
]);
const ANSWERS = new Set(ANSWER_STATUS.keys());
const ARTIFACT_KINDS = new Set([
  'spec', 'design', 'migration', 'research', 'report', 'review', 'decision',
  'lesson', 'handoff',
]);
// Migration repair artifacts require an explicit individual content-bound
// approval. They are approvable artifacts, but are never a valid batch or
// auto-approve policy target, even if a local policy tries to name them.
const BATCH_ARTIFACT_KINDS = new Set(
  [...ARTIFACT_KINDS].filter((kind) => kind !== 'migration'));
const EFFECTS = ['permit-next-harness-gate-for-bound-content'];
const DESCRIBE_KEYS = new Set(['kind', 'artifactKind', 'id']);
const PREPARE_KEYS = new Set(['target']);
const ANSWER_KEYS = new Set([
  'id', 'answer', 'expectedRevision', 'expectedTargetDigest', 'actor',
  'comment', 'actorSessionId',
]);
const APPROVAL_KEYS = new Set([
  'schemaVersion', 'id', 'revision', 'target', 'status', 'question',
  'notice', 'scope', 'options', 'createdAt', 'updatedAt', 'history',
]);

function closed(v, keys, label) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) {
    throw err('APPROVAL_INVALID', `${label} must be an object`);
  }
  for (const k of Object.keys(v)) {
    if (!keys.has(k)) {
      throw err('APPROVAL_INVALID', `${label} has unknown key '${k}'`);
    }
  }
}

function dedupeScope(paths) {
  const seen = new Set();
  const out = [];
  for (const p of paths) {
    // Only identical spellings dedupe: src/a and SRC/a are distinct scope
    // paths on case-sensitive filesystems and both stay in the consent.
    if (!seen.has(p)) { seen.add(p); out.push(p); }
  }
  return out;
}

// Lazy bounded prompt loader: no import-time IO; the parsed document is
// shape-validated BEFORE caching so a corrupt template cannot produce
// TypeErrors or poison the cache.
let promptsCache = null;
function prompts(locale) {
  if (promptsCache === null) {
    let parsed;
    try {
      const p = path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        '../../templates/approval-prompts.json');
      const limited = readFileLimited(p, loadLimits().maxDocumentBytes);
      if (limited.exceeded) throw new Error('prompts exceed document limit');
      parsed = JSON.parse(decodeUtf8Strict(
        limited.content, 'APPROVAL_MALFORMED', 'approval-prompts.json'));
    } catch (e) {
      throw err('APPROVAL_MALFORMED',
        `approval-prompts.json unavailable: ${e.message}`);
    }
    validatePrompts(parsed);
    promptsCache = parsed;
  }
  if (typeof locale !== 'string'
      || !promptsCache[locale] || !promptsCache[locale].question) {
    throw err('APPROVAL_INVALID',
      `no authored approval prompts for locale '${locale}'`);
  }
  const src = promptsCache[locale];
  return {
    question: src.question, notice: src.notice,
    options: src.options.map((o) => ({ ...o })),
  };
}

// Authored-template contract: schemaVersion 1, per-locale blocks with
// closed keys, question/notice nonempty, exactly approve/reject options,
// every placeholder used by the renderer present.
function validatePrompts(p) {
  const bad = (m) => err('APPROVAL_MALFORMED',
    `approval-prompts.json: ${m}`);
  if (p === null || typeof p !== 'object' || Array.isArray(p)
      || p.schemaVersion !== 1) {
    throw bad('root must be an object with schemaVersion 1');
  }
  if (Object.keys(p).length !== 3
      || !Object.hasOwn(p, 'en') || !Object.hasOwn(p, 'es')) {
    throw bad('root must contain exactly schemaVersion, en and es');
  }
  for (const loc of ['en', 'es']) {
    const b = p[loc];
    if (b === null || typeof b !== 'object' || Array.isArray(b)) {
      throw bad(`${loc} must be an object`);
    }
    for (const k of Object.keys(b)) {
      if (!['question', 'notice', 'options'].includes(k)) {
        throw bad(`${loc} has unknown key '${k}'`);
      }
    }
    if (typeof b.question !== 'string' || b.question.trim() === ''
        || !b.question.includes('{kind}')
        || !b.question.includes('{id}')
        || !b.question.includes('{digest}')
        || typeof b.notice !== 'string' || b.notice.trim() === ''
        || !Array.isArray(b.options) || b.options.length !== 2
        || b.options[0]?.id !== 'approve' || b.options[1]?.id !== 'reject'
        || !b.options.every((o) => o && typeof o === 'object'
          && Object.keys(o).length === 3
          && typeof o.label === 'string' && o.label.trim() !== ''
          && typeof o.description === 'string'
          && o.description.trim() !== '')) {
      throw bad(`${loc} question/notice/options shape invalid`);
    }
  }
}

// Scope derivation per contract: spec data.scope; design -> its spec scope;
// report V2 -> its task scope; migration -> static task scope plus the task
// record path; task -> task scope; plan -> union; other artifacts ->
// references.
function artifactScope(ctx, a) {
  if (a.kind === 'spec' && a.data !== undefined) return a.data.scope;
  if (a.kind === 'design' && a.data !== undefined) {
    const spec = getSpecification(ctx, a.data.specId);
    return spec.data.scope;
  }
  if (a.kind === 'report' && a.data !== undefined) {
    const t = getTask(ctx, a.data.taskId);
    return dedupeScope(t.scope);
  }
  if (a.kind === 'migration' && a.data !== undefined) {
    // Static consent surface: the migrated task's declared scope plus the
    // exact task record path. This intentionally does not read current task
    // state — stored migration artifacts remain reviewable after apply.
    const tasksRel = assertDestination(ctx.config.paths.tasks, 'paths.tasks');
    return dedupeScope([
      ...a.data.task.scope,
      `${tasksRel}/${a.data.task.id.toLowerCase()}.json`,
    ]);
  }
  return a.references;
}

// Target description: fully validated current record + content digest.
// task/plan digests use the STATIC projection so ordinary progress cannot
// invalidate an answer; contract/scope/dependency edits change them.
/**
 * The returned target is a discriminated union on `kind`: only the artifact
 * member carries `artifactKind`, so callers narrow before reading it.
 * @param {any} ctx
 * @param {any} input
 * @returns {{target: {kind: 'artifact', artifactKind: string, id: string,
 *   digest: string} | {kind: 'task'|'plan', id: string, digest: string},
 *   scope: {paths: string[], effects: string[]}}}
 */
export function describeApprovalTarget(ctx, input) {
  closed(input, DESCRIBE_KEYS, 'describeApprovalTarget input');
  const { kind, artifactKind, id } = input;
  if (kind === 'task' || kind === 'plan') {
    if (artifactKind !== undefined) {
      throw err('APPROVAL_INVALID',
        `artifactKind is not allowed for target kind '${kind}'`);
    }
  }
  if (kind === 'artifact') {
    if (!ARTIFACT_KINDS.has(artifactKind)) {
      throw err('APPROVAL_INVALID',
        `artifactKind '${artifactKind}' is not an approvable artifact`);
    }
    const a = getArtifact(ctx, artifactKind, id);
    /** @type {{kind: 'artifact', artifactKind: string, id: string,
     *   digest: string}} */
    const target = {
      kind: 'artifact', artifactKind, id: a.id,
      digest: canonicalDigest(a),
    };
    const scope = { paths: [...artifactScope(ctx, a)],
      effects: [...EFFECTS] };
    for (const p of scope.paths) {
      resolveInside(ctx.projectRoot, p, 'artifact approval scope');
    }
    return { target, scope };
  }
  if (kind === 'task') {
    const t = getTask(ctx, id);
    for (const p of t.scope) {
      resolveInside(ctx.projectRoot, p, 'task.scope');
    }
    return {
      target: { kind: 'task', id: t.id,
        digest: canonicalDigest(taskStaticProjection(t)) },
      scope: { paths: dedupeScope(t.scope), effects: [...EFFECTS] },
    };
  }
  if (kind === 'plan') {
    if (typeof id !== 'string' || !PLAN_KEY_RE.test(id)) {
      throw err('APPROVAL_INVALID', `invalid plan key '${id}'`);
    }
    const plan = getPlan(ctx, id);
    const tasks = plan.tasks.map((ref) => getTask(ctx, ref.id ?? ref));
    for (const t of tasks) {
      for (const p of t.scope) {
        resolveInside(ctx.projectRoot, p, 'plan.task.scope');
      }
    }
    /** @type {{kind: 'plan', id: string, digest: string}} */
    const target = {
      kind: 'plan', id,
      digest: canonicalDigest({
        plan, tasks: tasks.map(taskStaticProjection),
      }),
    };
    const union = dedupeScope(tasks.flatMap((t) => t.scope));
    return { target, scope: { paths: union, effects: [...EFFECTS] } };
  }
  throw err('APPROVAL_INVALID', `unknown approval kind '${kind}'`);
}

// Closed-union target shape, validated BEFORE any record lookup.
function validateTargetInput(target) {
  if (target === null || typeof target !== 'object' || Array.isArray(target)) {
    throw err('APPROVAL_INVALID', 'target must be an object');
  }
  const keys = Object.keys(target);
  if (target.kind === 'artifact') {
    if (keys.length !== 4
        || !ARTIFACT_KINDS.has(target.artifactKind)
        || typeof target.id !== 'string' || !UUID_RE.test(target.id)
        || typeof target.digest !== 'string' || !SHA_RE.test(target.digest)) {
      throw err('APPROVAL_INVALID', 'target artifact shape invalid');
    }
  } else if (target.kind === 'task' || target.kind === 'plan') {
    const idOk = target.kind === 'task'
      ? (typeof target.id === 'string' && UUID_RE.test(target.id))
      : (typeof target.id === 'string' && PLAN_KEY_RE.test(target.id));
    if (keys.length !== 3 || !idOk
        || typeof target.digest !== 'string' || !SHA_RE.test(target.digest)) {
      throw err('APPROVAL_INVALID', `target ${target.kind} shape invalid`);
    }
  } else {
    throw err('APPROVAL_INVALID',
      `target kind '${target.kind}' is not approvable`);
  }
}

// Actor identity honesty (task 288): `actor` is a declared label, never
// authenticated identity. An optional `actorSessionId` adds only what can
// be checked mechanically today -- the named session record exists under
// the state sessions path (shape-valid, id matching the filename), and for
// a task target that session is registered for that task -- mirroring the
// FP2 trigger-provenance predicate (task 655) and the schemaVersion-2
// review-context resolution. That proves record existence/binding, not who
// the actor is; federated authentication is task 447. Absent/null keeps the
// legacy declared-only path byte-identical.
function assertActorSessionIdInput(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw err('APPROVAL_INVALID',
      'actorSessionId must be a registered session UUID or null '
      + '(declared actor is never authenticated)');
  }
  return value.toLowerCase();
}

function readRegisteredActorSession(ctx, id) {
  const rel = `${ctx.config.paths.state}/sessions/${id}.json`;
  // Operational root (723): session records live under paths.state.
  const abs = resolveInside(resolveOperationalForContext(ctx).rootAbs, rel,
    'approval actor session');
  const st = lstatOrNull(abs);
  if (!st || st.isSymbolicLink() || !st.isFile()) {
    throw err('APPROVAL_INVALID',
      `actorSessionId is not a registered session: ${id}`);
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('APPROVAL_INVALID',
      `actorSessionId session exceeds document limit: ${id}`);
  }
  let session;
  try {
    session = validateSessionShape(JSON.parse(decodeUtf8Strict(
      limited.content, 'APPROVAL_MALFORMED', rel)), `approval actor session ${id}`);
  } catch (e) {
    if (e && e.code === 'APPROVAL_INVALID') throw e;
    throw err('APPROVAL_INVALID',
      `actorSessionId is not a registered session: ${id}: ${e.message}`);
  }
  if (session.id.toLowerCase() !== id) {
    throw err('APPROVAL_INVALID',
      `actorSessionId session id mismatch: ${id}`);
  }
  return session;
}

// Non-throwing resolution for inspection: a dangling or malformed session
// in a stored record reports as unregistered, never throws -- legacy and
// dangling records stay readable as grandfathered declared attestations.
function tryReadRegisteredActorSession(ctx, id) {
  try { return readRegisteredActorSession(ctx, id); }
  catch { return null; }
}

function approvalFile(ctx, digest) {
  const rel = `${ctx.config.paths.decisions}/approvals/${digest}.json`;
  // paths.decisions is project tree, not paths.state (723): approval
  // documents stay local-rooted; only their ownership sidecars under
  // paths.state follow the operational root (journal kernel 716).
  return { rel, abs: resolveInside(ctx.projectRoot, rel, 'approval file') };
}

export function prepareApproval(ctx, input) {
  closed(input, PREPARE_KEYS, 'prepareApproval input');
  const { target } = input;
  validateTargetInput(target); // closed union BEFORE any lookup
  const desc = describeApprovalTarget(ctx, target.kind === 'artifact'
    ? { kind: 'artifact', artifactKind: target.artifactKind, id: target.id }
    : { kind: target.kind, id: target.id });
  if (desc.target.digest !== target.digest) {
    throw err('APPROVAL_STALE_TARGET',
      'target digest does not match the current record');
  }
  const { question, notice, options } = prompts(ctx.config.locale ?? 'en');
  const now = new Date().toISOString();
  const canonicalTarget = { ...desc.target }; // store canonical, not raw
  const approval = {
    schemaVersion: 1,
    id: canonicalTarget.digest.toLowerCase(),
    revision: 0,
    target: canonicalTarget,
    status: 'pending',
    question: question
      .replace('{kind}', canonicalTarget.kind === 'artifact'
        ? canonicalTarget.artifactKind : canonicalTarget.kind)
      .replace('{id}', canonicalTarget.id)
      .replace('{digest}', canonicalTarget.digest.toLowerCase()),
    notice,
    scope: { paths: [...desc.scope.paths], effects: [...EFFECTS] },
    options,
    createdAt: now,
    updatedAt: now,
    history: [{ at: now, event: 'created', revision: 0,
      status: 'pending', actor: null, answer: null, comment: null }],
  };
  validateApprovalShape(approval, 'prepared approval'); // self-check
  const { rel, abs } = approvalFile(ctx, approval.id);
  const content = JSON.stringify(approval, null, 2) + '\n';
  if (Buffer.byteLength(content, 'utf8') > loadLimits().maxDocumentBytes) {
    throw err('DOCUMENT_TOO_LARGE', 'approval exceeds document limit');
  }
  return { approval, file: { rel, abs, content } };
}

// Full stored-record validation. Rules replay the input contract: answered
// events require a nonempty actor, custom/non-pending answers a
// nonempty comment, revoke only out of approved. Numeric time comparisons.
export function validateApprovalShape(a, label = 'approval') {
  try {
    closed(a, APPROVAL_KEYS, label);
  } catch (e) {
    throw err('APPROVAL_MALFORMED', `${label}: ${e.message}`);
  }
  if (a.schemaVersion !== 1
      || typeof a.id !== 'string' || !SHA_RE.test(a.id)
      || !Number.isSafeInteger(a.revision) || a.revision < 0
      || !STATUSES.has(a.status)
      || typeof a.question !== 'string' || a.question.trim() === ''
      || typeof a.notice !== 'string' || a.notice.trim() === ''
      || !isCanonicalTime(a.createdAt) || !isCanonicalTime(a.updatedAt)) {
    throw err('APPROVAL_MALFORMED', `${label} has invalid fields`);
  }
  const t = a.target;
  if (t === null || typeof t !== 'object' || Array.isArray(t)) {
    throw err('APPROVAL_MALFORMED', `${label}.target must be an object`);
  }
  if (t.kind === 'artifact') {
    if (Object.keys(t).length !== 4 || !ARTIFACT_KINDS.has(t.artifactKind)
        || typeof t.id !== 'string' || !UUID_RE.test(t.id)
        || typeof t.digest !== 'string' || !SHA_RE.test(t.digest)) {
      throw err('APPROVAL_MALFORMED', `${label}.target artifact invalid`);
    }
  } else if (t.kind === 'task' || t.kind === 'plan') {
    const idOk = t.kind === 'task'
      ? (typeof t.id === 'string' && UUID_RE.test(t.id))
      : (typeof t.id === 'string' && PLAN_KEY_RE.test(t.id));
    if (Object.keys(t).length !== 3 || !idOk
        || typeof t.digest !== 'string' || !SHA_RE.test(t.digest)) {
      throw err('APPROVAL_MALFORMED', `${label}.target ${t.kind} invalid`);
    }
  } else {
    throw err('APPROVAL_MALFORMED', `${label}.target shape invalid`);
  }
  if (a.id !== t.digest.toLowerCase()) {
    throw err('APPROVAL_MALFORMED',
      `${label}.id must equal target.digest`);
  }
  if (a.scope === null || typeof a.scope !== 'object'
      || Object.keys(a.scope).length !== 2
      || !Array.isArray(a.scope.paths)
      || !a.scope.paths.every((p) => {
        if (typeof p !== 'string') return false;
        try { return assertDestination(p, 'scope') === p; }
        catch { return false; }
      })
      || !Array.isArray(a.scope.effects)
      || a.scope.effects.length !== 1
      || a.scope.effects[0] !== EFFECTS[0]) {
    throw err('APPROVAL_MALFORMED', `${label}.scope invalid`);
  }
  if (!Array.isArray(a.options) || a.options.length !== 2
      || !a.options.every((o) => o && typeof o === 'object'
        && Object.keys(o).length === 3)
      || a.options[0].id !== 'approve' || a.options[1].id !== 'reject'
      || !a.options.every((o) =>
        typeof o.label === 'string' && o.label.trim() !== ''
        && typeof o.description === 'string'
        && o.description.trim() !== '')) {
    throw err('APPROVAL_MALFORMED', `${label}.options invalid`);
  }
  if (!Array.isArray(a.history) || a.history.length < 1
      || a.history.length > loadLimits().maxSessionEvents
      || a.history.length !== a.revision + 1) {
    throw err('APPROVAL_MALFORMED', `${label}.history invalid`);
  }
  let prevAt = -Infinity;
  let prevStatus = null;
  for (let i = 0; i < a.history.length; i += 1) {
    const h = a.history[i];
    // Legacy answered events carry exactly 7 keys; task 288 adds an
    // optional 8th (`actorSessionId`, UUID form only -- registration is
    // re-checked at inspection, never assumed from stored shape, so a
    // dangling id stays readable as a grandfathered declaration).
    const keyCount = h !== null && typeof h === 'object' && !Array.isArray(h)
      ? Object.keys(h).length : -1;
    if (h === null || typeof h !== 'object' || Array.isArray(h)
        || !((i === 0 && keyCount === 7) || (i > 0 && (keyCount === 7 || keyCount === 8)))
        || (Object.hasOwn(h, 'actorSessionId')
          && (i === 0 || typeof h.actorSessionId !== 'string'
            || !UUID_RE.test(h.actorSessionId)))
        || !isCanonicalTime(h.at)
        || h.revision !== i
        || !STATUSES.has(h.status)) {
      throw err('APPROVAL_MALFORMED', `${label}.history[${i}] invalid`);
    }
    const atMs = Date.parse(h.at);
    if (atMs < prevAt) {
      throw err('APPROVAL_MALFORMED',
        `${label}.history is not nondecreasing`);
    }
    prevAt = atMs;
    if (i === 0) {
      if (h.event !== 'created' || h.status !== 'pending'
          || h.actor !== null || h.answer !== null || h.comment !== null) {
        throw err('APPROVAL_MALFORMED',
          `${label}.history[0] must be created/pending`);
      }
    } else {
      // Replay the input rules on stored history: every answered event
      // carries a declared actor; custom and re-answers carry a comment.
      if (h.event !== 'answered' || !ANSWERS.has(h.answer)
          || typeof h.actor !== 'string' || h.actor.trim() === ''
          || (h.comment !== null && typeof h.comment !== 'string')) {
        throw err('APPROVAL_MALFORMED', `${label}.history[${i}] invalid event`);
      }
      if (h.answer === 'revoke' && prevStatus !== 'approved') {
        throw err('APPROVAL_MALFORMED',
          `${label}.history[${i}] revoke out of non-approved`);
      }
      if ((h.answer === 'custom' || prevStatus !== 'pending')
          && (typeof h.comment !== 'string' || h.comment.trim() === '')) {
        throw err('APPROVAL_MALFORMED',
          `${label}.history[${i}] requires a non-empty comment`);
      }
      if (h.status !== ANSWER_STATUS.get(h.answer)) {
        throw err('APPROVAL_MALFORMED',
          `${label}.history[${i}] status does not map from answer`);
      }
    }
    prevStatus = h.status;
  }
  if (a.createdAt !== a.history[0].at
      || a.updatedAt !== a.history[a.history.length - 1].at
      || a.status !== a.history[a.history.length - 1].status) {
    throw err('APPROVAL_MALFORMED',
      `${label} top fields must mirror first/last history`);
  }
  return a;
}

// Non-throwing actor-attestation classification for reporting (task 288).
// Every approval is a declared attestation (`authenticated: false` always):
// the actor label is never authenticated identity. `mechanicallyVerified`
// per answered event names only what session resolution proved at
// inspection time -- registered session existence, plus binding to the
// target when the target is a task -- and is empty for legacy label-only
// events and for dangling actorSessionId values.
export function inspectApprovalActorAttestation(ctx, approval) {
  const actors = [];
  const verified = new Set();
  const history = approval !== null && typeof approval === 'object'
    && Array.isArray(approval.history) ? approval.history : [];
  for (const h of history) {
    if (h === null || typeof h !== 'object' || h.event !== 'answered') continue;
    const actorSessionId = typeof h.actorSessionId === 'string'
      ? h.actorSessionId.toLowerCase() : null;
    const session = actorSessionId
      ? tryReadRegisteredActorSession(ctx, actorSessionId) : null;
    const mechanicallyVerified = [];
    if (session) {
      mechanicallyVerified.push('actor-session-registered');
      if (approval.target?.kind === 'task'
          && typeof approval.target.id === 'string'
          && session.taskId.toLowerCase() === approval.target.id.toLowerCase()) {
        mechanicallyVerified.push('actor-session-bound-to-target-task');
      }
      for (const v of mechanicallyVerified) verified.add(v);
    }
    actors.push({
      revision: h.revision,
      actor: typeof h.actor === 'string' ? h.actor : null,
      actorSessionId,
      attestation: 'declared',
      authenticated: false,
      sessionRegistered: session !== null,
      sessionTaskId: session ? session.taskId.toLowerCase() : null,
      mechanicallyVerified,
    });
  }
  return {
    attestation: 'declared',
    authenticated: false,
    mechanicallyVerified: [...verified],
    actors,
  };
}

export function getApproval(ctx, id) {
  if (typeof id !== 'string' || !SHA_RE.test(id)) {
    throw err('APPROVAL_INVALID', 'approval id must be a sha256 digest');
  }
  const { abs } = approvalFile(ctx, id);
  const st = lstatOrNull(abs);
  if (!st) throw err('APPROVAL_NOT_FOUND', `approval not found: ${id}`);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('SYMLINK_REJECTED', `approval may not be a link: ${id}`);
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('APPROVAL_MALFORMED', `approval ${id} exceeds document limit`);
  }
  const text = decodeUtf8Strict(
    limited.content, 'APPROVAL_MALFORMED', `approval ${id}`);
  let a;
  try { a = JSON.parse(text); }
  catch { throw err('APPROVAL_MALFORMED', `approval ${id} malformed JSON`); }
  a = validateApprovalShape(a, `approval ${id}`);
  if (a.id !== id.toLowerCase()) {
    throw err('APPROVAL_MALFORMED', 'approval id does not match filename');
  }
  return a;
}

// Read-only decision-checkpoint projection of one stored approval. It adds
// no schema field and never infers a confidence value: the record schema has
// none, so `confidence.recorded` is false and `level` stays null. The owner
// is the last declared answering actor (or unassigned); identifiers remain
// declared attestations, not authenticated identity.
export function approvalCheckpointSummary(approval, { nowMs = null } = {}) {
  const record = approval !== null && typeof approval === 'object'
    ? approval : {};
  const target = record.target !== null && typeof record.target === 'object'
    ? record.target : null;
  const scope = record.scope !== null && typeof record.scope === 'object'
    ? record.scope : {};
  const history = Array.isArray(record.history) ? record.history : [];
  const answered = history.filter((entry) =>
    entry && typeof entry === 'object' && entry.event === 'answered');
  const first = answered.length > 0 ? answered[0] : null;
  const last = answered.length > 0 ? answered[answered.length - 1] : null;
  const createdMs = Date.parse(typeof record.createdAt === 'string'
    ? record.createdAt : '');
  const firstMs = first ? Date.parse(typeof first.at === 'string'
    ? first.at : '') : NaN;
  const firstResponseMs = Number.isFinite(createdMs)
    && Number.isFinite(firstMs) && firstMs >= createdMs
    ? firstMs - createdMs : null;
  const pendingAgeMs = record.status === 'pending'
    && Number.isFinite(nowMs) && Number.isFinite(createdMs)
    ? Math.max(0, nowMs - createdMs) : null;
  const ownerActor = last && typeof last.actor === 'string'
    && last.actor.trim() !== '' ? last.actor : null;
  return {
    schemaVersion: 1,
    id: typeof record.id === 'string' ? record.id : null,
    status: typeof record.status === 'string' ? record.status : 'unknown',
    revision: Number.isSafeInteger(record.revision) ? record.revision : null,
    owner: {
      actor: ownerActor,
      declared: ownerActor !== null,
      authenticated: false,
      basis: ownerActor !== null ? 'last-answered-actor' : 'unassigned',
      note: 'Actor labels are declared attestations, not authenticated identity.',
    },
    evidence: {
      target: target === null ? null : {
        kind: typeof target.kind === 'string' ? target.kind : 'unknown',
        ...(typeof target.artifactKind === 'string'
          ? { artifactKind: target.artifactKind } : {}),
        id: typeof target.id === 'string' ? target.id : null,
        digest: typeof target.digest === 'string' ? target.digest : null,
      },
      digestBound: target !== null && typeof target.digest === 'string',
      scope: {
        paths: Array.isArray(scope.paths) ? [...scope.paths] : [],
        effects: Array.isArray(scope.effects) ? [...scope.effects] : [],
      },
      revisionBound: Number.isSafeInteger(record.revision),
    },
    confidence: {
      recorded: false,
      level: null,
      note: 'The approval record declares no confidence field; decision '
        + 'confidence is not inferred or fabricated.',
    },
    decision: {
      answers: answered.length,
      firstResponseMs,
      pendingAgeMs,
    },
  };
}

// Specs with open questions block APPROVE only — other answers stay legal.
function assertSpecApproveable(ctx, a, answer) {
  if (answer !== 'approve' || a.target.kind !== 'artifact'
      || a.target.artifactKind !== 'spec') return;
  const spec = getSpecification(ctx, a.target.id);
  const unresolved = unresolvedQuestions(ctx, spec);
  if (unresolved.length > 0) {
    throw err('APPROVAL_OPEN_QUESTIONS',
      `spec ${a.target.id} has ${unresolved.length} open question(s); approve is blocked`);
  }
}

// Read-only prospective answer: validates input basics BEFORE any lock or
// file write. Returns {previous,next,file} for the caller or the lock path.
export function prepareApprovalAnswer(ctx, input) {
  closed(input, ANSWER_KEYS, 'answer input');
  if (typeof input.id !== 'string' || !SHA_RE.test(input.id)) {
    throw err('APPROVAL_INVALID', 'id must be a sha256 digest');
  }
  if (!Number.isSafeInteger(input.expectedRevision)
      || input.expectedRevision < 0) {
    throw err('REVISION_MISMATCH',
      'expectedRevision must be a non-negative safe integer');
  }
  if (typeof input.expectedTargetDigest !== 'string'
      || !SHA_RE.test(input.expectedTargetDigest)) {
    throw err('APPROVAL_INVALID',
      'expectedTargetDigest must be a sha256 hex string');
  }
  if (!ANSWERS.has(input.answer)) {
    throw err('APPROVAL_INVALID', `unknown answer '${input.answer}'`);
  }
  if (typeof input.actor !== 'string' || input.actor.trim() === '') {
    throw err('APPROVAL_INVALID',
      'actor must be a non-empty string (declared, not authenticated)');
  }
  assertActorSessionIdInput(input.actorSessionId); // shape before any lookup
  if (input.comment !== undefined
      && (input.comment !== null && typeof input.comment !== 'string')) {
    throw err('APPROVAL_INVALID', 'comment must be a string or null');
  }
  const previous = getApproval(ctx, input.id);
  const next = applyAnswer(ctx, previous, input);
  const { rel, abs } = approvalFile(ctx, previous.id);
  const content = JSON.stringify(next, null, 2) + '\n';
  if (Buffer.byteLength(content, 'utf8') > loadLimits().maxDocumentBytes) {
    throw err('DOCUMENT_TOO_LARGE', 'approval would exceed document limit');
  }
  return { previous, next, file: { rel, abs, content } };
}

// Shared answer computation. `at` is the event timestamp; owned callers
// pass the kernel operation identity time so record, sidecar and event
// times agree. checkRevision=false delegates revision staleness to the
// journal byte-CAS (the owned path claims a previousHash instead).
function buildAnsweredApproval(ctx, a, input, at, { checkRevision = true } = {}) {
  if (checkRevision && input.expectedRevision !== a.revision) {
    throw revisionMismatch(input.expectedRevision, a.revision);
  }
  if (input.expectedTargetDigest !== a.target.digest) {
    throw err('APPROVAL_STALE_TARGET',
      'expectedTargetDigest does not match the stored target digest');
  }
  // Revalidate the CURRENT target: digest and derived scope must match.
  const desc = describeApprovalTarget(ctx, a.target.kind === 'artifact'
    ? { kind: 'artifact', artifactKind: a.target.artifactKind,
      id: a.target.id }
    : { kind: a.target.kind, id: a.target.id });
  if (desc.target.digest !== a.target.digest
      || JSON.stringify([...desc.scope.paths].sort())
        !== JSON.stringify([...a.scope.paths].sort())) {
    throw err('APPROVAL_STALE_TARGET',
      'target content or scope drifted since the approval was created');
  }
  // Mechanical actor-session binding (task 288): a supplied actorSessionId
  // must resolve to a registered session; for a task target it must be
  // registered for that task (the review author-session binding, mirrored).
  // For plan/artifact targets a session is per-task by construction, so
  // only existence is mechanically checkable -- recorded honestly as such
  // by inspectApprovalActorAttestation. Absent/null: declared label only.
  const actorSessionId = assertActorSessionIdInput(input.actorSessionId);
  if (actorSessionId !== null) {
    const session = readRegisteredActorSession(ctx, actorSessionId);
    if (a.target.kind === 'task'
        && session.taskId.toLowerCase() !== a.target.id.toLowerCase()) {
      throw err('APPROVAL_INVALID',
        'actorSessionId session is not registered for the target task');
    }
  }
  const { answer, actor, comment } = input;
  const pending = a.status === 'pending';
  if (answer === 'revoke' && a.status !== 'approved') {
    throw err('APPROVAL_INVALID', 'revoke is only valid from approved');
  }
  const needsComment = answer === 'custom' || !pending;
  if (needsComment
      && (typeof comment !== 'string' || comment.trim() === '')) {
    throw err('APPROVAL_INVALID',
      `answer '${answer}' on a ${a.status} record requires a non-empty comment`);
  }
  assertSpecApproveable(ctx, a, answer);
  const lastAt = Date.parse(a.history[a.history.length - 1].at);
  if (Date.parse(at) < lastAt) {
    throw err('APPROVAL_CLOCK_REGRESSION',
      `clock moved backwards: ${at} < last history event`);
  }
  const next = {
    ...a,
    revision: a.revision + 1,
    status: ANSWER_STATUS.get(answer),
    updatedAt: at,
    history: [...a.history, {
      at, event: 'answered', revision: a.revision + 1,
      status: ANSWER_STATUS.get(answer),
      actor, answer, comment: comment ?? null,
      ...(actorSessionId !== null ? { actorSessionId } : {}),
    }],
  };
  validateApprovalShape(next, 'approval(next)');
  return next;
}

function applyAnswer(ctx, a, input) {
  return buildAnsweredApproval(ctx, a, input, new Date().toISOString());
}

// Locked answer: input validated and prospective record prepared BEFORE the
// lock (read-only), then reprepared INSIDE the lock so a concurrent answer
// cannot silently overwrite. The lock is a verified token lock: release
// re-proves inode + token ownership, so a foreign replacement is never
// deleted by our finally.
export function answerApproval(ctx, input) {
  // Preflight: all input/basic failures surface with zero filesystem writes.
  const preflight = prepareApprovalAnswer(ctx, input);
  const { abs } = preflight.file;
  const lock = acquireVerifiedLock(`${abs}.lock`, 'APPROVAL_LOCKED',
    'approval lock exists; refusing to recover it automatically');
  let tmpPath = null;
  let tmpOwned = false;
  let next;
  let failure;
  try {
    const reprepared = prepareApprovalAnswer(ctx, input); // reprepare
    mkdirpSync(path.dirname(abs));
    tmpPath = `${abs}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    writeFileExclusive(tmpPath, reprepared.file.content);
    tmpOwned = true;
    renameSyncWithRetry(tmpPath, abs);
    tmpOwned = false;
    next = reprepared.next;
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

// ---------------------------------------------------------------------
// Journal-backed mutable ownership (opt-in). The question record is a
// strict two-event create op plus a revision0 ownership sidecar; each
// answer is a CAS update op (previousHash + expected revision) that
// advances the record and the sidecar tip atomically. The sidecar's
// `chain` is the per-record operation index — the journal keeps no
// index — and every revision's snapshot re-proves its prefix. Reads
// return proven current records only: no adoption of plausible files,
// no listing, no history fallback. Ownership proves scoped kernel
// operations, not authenticated identity or active truth.
// ---------------------------------------------------------------------

const OWNED_INPUT = 'INVALID_OWNED_APPROVAL_INPUT';
const OWNED_CODES = {
  missing: 'OWNED_APPROVAL_NOT_FOUND',
  malformed: 'OWNED_APPROVAL_MALFORMED',
  notCommitted: 'OWNED_APPROVAL_NOT_COMMITTED',
  sourceChanged: 'OWNED_APPROVAL_SOURCE_CHANGED',
};
const OWNED_ANSWER_REQUIRED = [
  'id', 'answer', 'expectedRevision', 'expectedTargetDigest', 'actor',
];
const ZERO_UUID = '00000000-0000-0000-0000-000000000000';
const isSha256 = (value) => typeof value === 'string' && SHA_RE.test(value);

function ownedMalformed(message) {
  throw err(OWNED_CODES.malformed, message);
}

function boundedBytes(bytes, label) {
  if (bytes.length > loadLimits().maxDocumentBytes) {
    throw err('DOCUMENT_TOO_LARGE', `${label} exceeds document limit`);
  }
  return bytes;
}

// Closed 10-field mutable sidecar: tip metadata plus the ordered
// operation chain (chain[k] produced revision k, chain.at(-1) ===
// operationId, length === sourceRevision + 1). Distinct from the
// rev0-only shared validator: approval ids are sha256 digests, not
// UUIDs, and the record mutates.
function validateApprovalOwnership(value, label = 'approval ownership') {
  return validateChainOwnership(value, {
    sourceKind: 'approval', recordIdOk: isSha256, indexKey: 'chain',
    maxRevision: loadLimits().maxSessionEvents,
    code: OWNED_CODES.malformed, label });
}

export function createOwnedApprovalStore(ctx, options) {
  const { privateCtx, bound } = bindOwnedStore(ctx, options, OWNED_INPUT,
    'owned approval store');
  const decisionsRel = assertDestination(privateCtx.config.paths.decisions,
    'paths.decisions');
  const stateRel = assertDestination(privateCtx.config.paths.state,
    'paths.state');
  const sourceRelFor = (recordId) => `${decisionsRel}/approvals/${recordId}.json`;
  const ownershipRelFor = (recordId) =>
    `${stateRel}/record-ownership/approval/${recordId}.json`;

  function scope(areaIds) {
    return ownedScope(bound, areaIds);
  }

  function ownership(recordId, sourceRel, sourceHash, revision, operationId,
      createdAt, areaIds, chain) {
    return validateApprovalOwnership({
      schemaVersion: 1, sourceKind: 'approval', recordId,
      sourceRevision: revision, sourceRel, sourceHash, operationId,
      scope: scope(areaIds), createdAt, chain: [...chain],
    });
  }

  function parseOwned(bytes, label) {
    return validateApprovalOwnership(
      parseOwnedJson(bytes, OWNED_CODES.malformed, label), label);
  }

  // Full tip proof in the fixed order: sidecar -> shape -> scope ->
  // committed chain of 2-event ops (create then coherent updates) ->
  // per-revision sidecar snapshots -> tip snapshot equality -> typed
  // record -> current bytes equality. Never adopts plausible files.
  function readOwnedApproval(recordId) {
    const sourceRel = sourceRelFor(recordId);
    const ownershipRel = ownershipRelFor(recordId);
    const sidecarBytes = readOwnedCurrent(bound, ownershipRel, {
      missingCode: OWNED_CODES.missing,
      nonRegularCode: OWNED_CODES.malformed, label: 'approval ownership' });
    const owned = parseOwned(sidecarBytes, 'approval ownership');
    if (owned.recordId !== recordId || owned.sourceRel !== sourceRel) {
      ownedMalformed('approval ownership does not name this record');
    }
    // Grants are validated before any record content is produced.
    authorizeScope(bound, owned.scope);
    const scopeJson = canonicalJSON(owned.scope);
    const sourceHashes = [];
    let tipApproval = null;
    let tipSnapshot = null;
    let tipSidecarSnapshot = null;
    for (const hop of walkOwnedIndex(bound, owned.chain, {
      sourceKind: 'approval', sidecarKind: 'record-ownership',
      recordId, sourceRel, sidecarRel: ownershipRel, scopeJson,
      code: OWNED_CODES.malformed,
      notCommittedCode: OWNED_CODES.notCommitted,
      label: 'approval' })) {
      // Each revision's sidecar snapshot re-proves the chain prefix.
      const revOwned = parseOwned(hop.sidecarSnapshot,
        'approval ownership snapshot');
      if (revOwned.recordId !== recordId || revOwned.sourceRel !== sourceRel
          || revOwned.sourceRevision !== hop.index
          || revOwned.operationId !== hop.operationId
          || revOwned.createdAt !== hop.loaded.intent.createdAt
          || revOwned.sourceHash !== hop.source.sourceHash
          || canonicalJSON(revOwned.scope) !== scopeJson
          || canonicalJSON(revOwned.chain)
            !== canonicalJSON(owned.chain.slice(0, hop.index + 1))) {
        ownedMalformed(
          'approval ownership snapshot does not prove this revision');
      }
      sourceHashes.push(hop.source.sourceHash);
      tipApproval = hop.source;
      tipSnapshot = hop.sourceSnapshot;
      tipSidecarSnapshot = hop.sidecarSnapshot;
    }
    if (!tipSidecarSnapshot.equals(sidecarBytes)) {
      ownedMalformed('current approval ownership differs from its snapshot');
    }
    if (owned.sourceHash !== tipApproval.sourceHash) {
      ownedMalformed('approval ownership hash differs from the event');
    }
    let record;
    try {
      record = JSON.parse(decodeUtf8Strict(Buffer.from(tipSnapshot),
        OWNED_CODES.malformed, 'stored approval source'));
      record = validateApprovalShape(record, `approval ${recordId}`);
    } catch (e) {
      if (e.code === OWNED_CODES.malformed) throw e;
      if (e.code === 'APPROVAL_MALFORMED') {
        ownedMalformed(`approval snapshot fails shape: ${e.message}`);
      }
      ownedMalformed('approval snapshot is not valid JSON');
    }
    if (record.id !== recordId || record.revision !== owned.sourceRevision) {
      ownedMalformed('approval document does not match its proof');
    }
    const current = readOwnedCurrent(bound, sourceRel, {
      missingCode: OWNED_CODES.missing,
      nonRegularCode: OWNED_CODES.sourceChanged, label: 'approval' });
    if (!current.equals(tipSnapshot)) {
      throw err(OWNED_CODES.sourceChanged,
        'current approval source differs from its snapshot');
    }
    return { record, ownership: owned, sourceHashes, sidecarBytes,
      current, tip: { operationId: owned.operationId, event: tipApproval } };
  }

  // Closed create DTO: record areas sorted unique; the target is cloned
  // to plain JSON before any IO so caller mutation cannot alter it.
  function normalizeCreate(input) {
    return normalizeOwnedInput(input, 'target', OWNED_INPUT,
      'owned approval input');
  }

  function prepare(input) {
    const normalized = normalizeCreate(input);
    authorizeScope(bound, scope(normalized.areaIds));
    const prepared = prepareApproval(privateCtx,
      { target: normalized.target });
    const record = prepared.approval;
    const sourceRel = prepared.file.rel;
    const ownershipRel = ownershipRelFor(record.id);
    // Split containment (723, journal rootFor rule): the approval source
    // lives in the project decisions tree (local), the ownership sidecar
    // under paths.state (operational root the journal will write to).
    const { projectRoot, operationalRootAbs } = resolveWorkspaceState(bound);
    resolveInside(projectRoot, sourceRel, 'approval source');
    resolveInside(operationalRootAbs, ownershipRel, 'approval ownership');
    const sourceBytes = Buffer.from(prepared.file.content, 'utf8');
    boundedBytes(sourceBytes, 'approval source');
    ownedDocumentBytes(ownership(record.id, sourceRel,
      sha256Hex(sourceBytes), 0, ZERO_UUID, record.createdAt,
      normalized.areaIds, [ZERO_UUID]), 'approval ownership');
    return { mode: 'dry-run', record, sourceRel, ownershipRel,
      reservesIds: false };
  }

  function create(input) {
    const normalized = normalizeCreate(input);
    authorizeScope(bound, scope(normalized.areaIds));
    let built = null;
    const journal = applyJournaledRecordCreation(bound, (identity) => {
      const prepared = prepareApproval(privateCtx,
        { target: cloneRecordJSON(normalized.target) });
      const record = validateApprovalShape({
        ...prepared.approval,
        createdAt: identity.createdAt,
        updatedAt: identity.createdAt,
        history: [{ ...prepared.approval.history[0],
          at: identity.createdAt }],
      }, 'owned approval');
      const sourceRel = prepared.file.rel;
      const ownershipRel = ownershipRelFor(record.id);
      const sourceBytes = ownedDocumentBytes(record, 'approval source');
      const owned = ownership(record.id, sourceRel, sha256Hex(sourceBytes),
        0, identity.operationId, identity.createdAt, normalized.areaIds,
        [identity.operationId]);
      const sidecarBytes = ownedDocumentBytes(owned, 'approval ownership');
      built = { record, sourceRel, ownershipRel };
      return [
        { sourceKind: 'approval', recordId: record.id, sourceRevision: 0,
          areaIds: [...normalized.areaIds],
          file: { rel: sourceRel, content: sourceBytes } },
        { sourceKind: 'record-ownership', recordId: record.id,
          sourceRevision: 0, areaIds: [...normalized.areaIds],
          file: { rel: ownershipRel, content: sidecarBytes } },
      ];
    });
    return { mode: 'applied', record: built.record,
      sourceRel: built.sourceRel, ownershipRel: built.ownershipRel,
      ownershipConfirmed: journal.status === 'committed'
        && journal.journalState === 'confirmed',
      journal };
  }

  function answer(input) {
    assertRecordObject(input, [...ANSWER_KEYS], OWNED_ANSWER_REQUIRED,
      OWNED_INPUT, 'owned approval answer input');
    if (typeof input.id !== 'string' || !SHA_RE.test(input.id)) {
      throw err('APPROVAL_INVALID', 'id must be a sha256 digest');
    }
    if (!Number.isSafeInteger(input.expectedRevision)
        || input.expectedRevision < 0) {
      throw err('REVISION_MISMATCH',
        'expectedRevision must be a non-negative safe integer');
    }
    if (typeof input.expectedTargetDigest !== 'string'
        || !SHA_RE.test(input.expectedTargetDigest)) {
      throw err('APPROVAL_INVALID',
        'expectedTargetDigest must be a sha256 hex string');
    }
    if (!ANSWERS.has(input.answer)) {
      throw err('APPROVAL_INVALID', `unknown answer '${input.answer}'`);
    }
    if (typeof input.actor !== 'string' || input.actor.trim() === '') {
      throw err('APPROVAL_INVALID',
        'actor must be a non-empty string (declared, not authenticated)');
    }
    assertActorSessionIdInput(input.actorSessionId); // shape before journal
    if (input.comment !== undefined
        && (input.comment !== null && typeof input.comment !== 'string')) {
      throw err('APPROVAL_INVALID', 'comment must be a string or null');
    }
    let built = null;
    const journal = applyJournaledRecordUpdate(bound, (identity) => {
      const proved = readOwnedApproval(input.id);
      const tipRevision = proved.ownership.sourceRevision;
      if (input.expectedRevision > tipRevision) {
        throw revisionMismatch(input.expectedRevision, tipRevision);
      }
      // The claimed base pins the CAS previousHash through the proven
      // chain: a stale revision declares old bytes and the kernel
      // conflicts before any journal state is consumed.
      const baseHash = proved.sourceHashes[input.expectedRevision];
      const next = buildAnsweredApproval(privateCtx, proved.record, input,
        identity.createdAt, { checkRevision: false });
      const sourceBytes = ownedDocumentBytes(next, 'approval source');
      const owned = ownership(input.id, proved.ownership.sourceRel,
        sha256Hex(sourceBytes), next.revision, identity.operationId,
        identity.createdAt, proved.ownership.scope.areaIds,
        [...proved.ownership.chain, identity.operationId]);
      const sidecarBytes = ownedDocumentBytes(owned, 'approval ownership');
      built = { record: next, sourceRel: proved.ownership.sourceRel,
        ownershipRel: ownershipRelFor(input.id) };
      return [
        { sourceKind: 'approval', recordId: input.id,
          sourceRevision: input.expectedRevision, previousHash: baseHash,
          areaIds: [...proved.ownership.scope.areaIds],
          file: { rel: proved.ownership.sourceRel, content: sourceBytes } },
        { sourceKind: 'record-ownership', recordId: input.id,
          sourceRevision: tipRevision,
          previousHash: sha256Hex(proved.sidecarBytes),
          areaIds: [...proved.ownership.scope.areaIds],
          file: { rel: ownershipRelFor(input.id), content: sidecarBytes } },
      ];
    });
    return { mode: 'applied', record: built.record,
      sourceRel: built.sourceRel, ownershipRel: built.ownershipRel,
      ownershipConfirmed: journal.status === 'committed'
        && journal.journalState === 'confirmed',
      journal };
  }

  function get(recordId) {
    if (typeof recordId !== 'string' || !SHA_RE.test(recordId)) {
      throw err(OWNED_INPUT, 'owned approval id must be a sha256 digest');
    }
    const proved = readOwnedApproval(recordId);
    return { record: proved.record, ownership: proved.ownership,
      locator: { operationId: proved.tip.operationId,
        eventId: proved.tip.event.eventId },
      isCurrentSource: true, memoryConsulted: false };
  }

  return Object.freeze({ prepare, create, get, answer });
}

// ---------------------------------------------------------------------
// Batch resolution under a declarative auto-approve policy.
// policy/auto-approve.json is the ONLY authority for batch answering:
// a closed enum of low-risk target patterns. An absent file or empty
// `rules` means nothing is batch-answerable — fail-closed by
// construction. Only pending approvals are batch targets (re-answers
// and revoke stay single-shot), every answered record carries its
// rule origin in the history comment (`rule:<id>`), and each item is
// answered through the same locked CAS path as a single answer.
// ---------------------------------------------------------------------

const INSTALL_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), '../..');
const AUTO_APPROVE_REL = 'policy/auto-approve.json';
const AUTO_RULE_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const BATCH_ANSWERS = new Set(['approve', 'reject', 'decline', 'custom']);
const BATCH_INPUT_KEYS = new Set(
  ['match', 'ids', 'answer', 'actor', 'comment', 'actorSessionId']);
const MATCH_KEYS = new Set(['status', 'kind', 'artifactKind']);
const BATCH_MAX = 200;
const STORE_SCAN_CAP = 4096;

let cachedAutoApprove = null;

// {schemaVersion:1, rules:[{id, target:{kind[,artifactKind]}}]} — a
// missing file means no coverage (empty policy, not an error). A
// symlinked or otherwise non-regular policy file is NOT treated as
// absent: it fails closed with POLICY_MALFORMED, matching doctor's
// integrity semantics on the authority boundary.
export function loadAutoApprovePolicy(
  { installRoot = INSTALL_ROOT } = {}) {
  if (cachedAutoApprove && installRoot === INSTALL_ROOT) {
    return cachedAutoApprove;
  }
  const abs = path.join(installRoot, AUTO_APPROVE_REL);
  let doc = { schemaVersion: 1, rules: [] };
  const st = lstatOrNull(abs);
  if (st && (!st.isFile() || st.isSymbolicLink())) {
    throw err('POLICY_MALFORMED',
      `${AUTO_APPROVE_REL} is not a regular file`);
  }
  if (st) {
    const l = readFileLimited(abs, 65536);
    if (l.exceeded) {
      throw err('POLICY_MALFORMED', `${AUTO_APPROVE_REL} too large`);
    }
    doc = JSON.parse(decodeUtf8Strict(
      l.content, 'POLICY_MALFORMED', AUTO_APPROVE_REL));
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)
      || doc.schemaVersion !== 1 || !Array.isArray(doc.rules)) {
    throw err('POLICY_MALFORMED', `${AUTO_APPROVE_REL} has invalid shape`);
  }
  for (const k of Object.keys(doc)) {
    if (!['schemaVersion', 'rules'].includes(k)) {
      throw err('POLICY_MALFORMED',
        `${AUTO_APPROVE_REL} has unknown key '${k}'`);
    }
  }
  const seen = new Set();
  const rules = doc.rules.map((r, i) => {
    const label = `${AUTO_APPROVE_REL}.rules[${i}]`;
    if (r === null || typeof r !== 'object' || Array.isArray(r)
        || Object.keys(r).length !== 2
        || typeof r.id !== 'string' || !AUTO_RULE_ID_RE.test(r.id)
        || seen.has(r.id)) {
      throw err('POLICY_MALFORMED',
        `${label} requires a unique slug id and a target`);
    }
    seen.add(r.id);
    const t = r.target;
    if (t === null || typeof t !== 'object' || Array.isArray(t)) {
      throw err('POLICY_MALFORMED', `${label}.target must be an object`);
    }
    if (t.kind === 'artifact') {
      if (Object.keys(t).length !== 2
          || !BATCH_ARTIFACT_KINDS.has(t.artifactKind)) {
        throw err('POLICY_MALFORMED',
          `${label}.target requires {kind:'artifact',artifactKind}`);
      }
    } else if (t.kind === 'task' || t.kind === 'plan') {
      if (Object.keys(t).length !== 1) {
        throw err('POLICY_MALFORMED',
          `${label}.target requires {kind:'${t.kind}'} only`);
      }
    } else {
      throw err('POLICY_MALFORMED', `${label}.target kind invalid`);
    }
    return { id: r.id, target: { ...t } };
  });
  const out = Object.freeze({ schemaVersion: 1,
    rules: Object.freeze(rules.map((r) => Object.freeze({
      id: r.id, target: Object.freeze(r.target) }))) });
  if (installRoot === INSTALL_ROOT) cachedAutoApprove = out;
  return out;
}

function autoApproveRuleFor(target, rules) {
  return rules.find((r) => r.target.kind === target.kind
    && (target.kind !== 'artifact'
      || r.target.artifactKind === target.artifactKind)) ?? null;
}

// Enumerate stored approval records for batch selection. Malformed
// filenames and unreadable records are reported, never silently
// skipped — a skipped-without-trace approval would be a coverage lie.
export function listApprovals(ctx) {
  const dirAbs = resolveInside(ctx.projectRoot,
    `${ctx.config.paths.decisions}/approvals`, 'approvals dir');
  const out = { approvals: [], malformed: [], truncated: false };
  const st = lstatOrNull(dirAbs);
  if (!st) return out;
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw err('INVALID_PATH', 'approvals store is not a real directory');
  }
  const scanned = readDirBounded(dirAbs, STORE_SCAN_CAP);
  out.truncated = scanned.truncated;
  const names = [];
  for (const e of scanned.entries) {
    // Non-regular *.json dirents (links, dirs, fifos) are evidence,
    // not invisible: they can never be answered but must be reported.
    if (!e.isFile() && e.name.endsWith('.json')) {
      out.malformed.push({ file: e.name,
        error: 'not a regular file' });
      continue;
    }
    if (e.isFile() && e.name.endsWith('.json')) names.push(e.name);
  }
  names.sort();
  for (const name of names) {
    const stem = name.slice(0, -'.json'.length);
    if (!SHA_RE.test(stem)) {
      out.malformed.push({ file: name, error: 'invalid approval id' });
      continue;
    }
    try {
      out.approvals.push(getApproval(ctx, stem));
    } catch (e) {
      out.malformed.push({ file: name, error: e.message });
    }
  }
  return out;
}

function validateBatchInput(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw err('APPROVAL_INVALID', 'batch input must be an object');
  }
  for (const k of Object.keys(input)) {
    if (!BATCH_INPUT_KEYS.has(k)) {
      throw err('APPROVAL_INVALID', `batch input has unknown key '${k}'`);
    }
  }
  const hasMatch = input.match !== undefined;
  const hasIds = input.ids !== undefined;
  if (hasMatch === hasIds) {
    throw err('APPROVAL_INVALID',
      'batch input requires exactly one of match|ids');
  }
  if (hasMatch) {
    const m = input.match;
    if (m === null || typeof m !== 'object' || Array.isArray(m)) {
      throw err('APPROVAL_INVALID', 'batch.match must be an object');
    }
    for (const k of Object.keys(m)) {
      if (!MATCH_KEYS.has(k)) {
        throw err('APPROVAL_INVALID', `batch.match has unknown key '${k}'`);
      }
    }
    // Batch resolves pending only; re-answers and revoke stay single-shot.
    if (m.status !== undefined && m.status !== 'pending') {
      throw err('APPROVAL_INVALID', `batch.match.status must be 'pending'`);
    }
    if (m.kind !== undefined
        && !['task', 'plan', 'artifact'].includes(m.kind)) {
      throw err('APPROVAL_INVALID', `batch.match.kind invalid`);
    }
    if (m.artifactKind !== undefined
        && (!BATCH_ARTIFACT_KINDS.has(m.artifactKind)
          || (m.kind !== undefined && m.kind !== 'artifact'))) {
      throw err('APPROVAL_INVALID',
        `batch.match.artifactKind requires kind 'artifact'`);
    }
  } else {
    if (!Array.isArray(input.ids) || input.ids.length === 0
        || input.ids.length > BATCH_MAX
        || !input.ids.every((v) => typeof v === 'string' && SHA_RE.test(v))) {
      throw err('APPROVAL_INVALID',
        `batch.ids must be 1..${BATCH_MAX} sha256 digests`);
    }
  }
  if (!BATCH_ANSWERS.has(input.answer)) {
    throw err('APPROVAL_INVALID',
      `batch answer must be one of: ${[...BATCH_ANSWERS].join(', ')}`);
  }
  if (typeof input.actor !== 'string' || input.actor.trim() === '') {
    throw err('APPROVAL_INVALID',
      'actor must be a non-empty string (declared, not authenticated)');
  }
  assertActorSessionIdInput(input.actorSessionId); // shape; registration re-checked per item
  if (input.comment !== undefined && input.comment !== null
      && typeof input.comment !== 'string') {
    throw err('APPROVAL_INVALID', 'comment must be a string or null');
  }
  // 'custom' needs a real clarification message, not just the rule tag.
  if (input.answer === 'custom'
      && (typeof input.comment !== 'string' || input.comment.trim() === '')) {
    throw err('APPROVAL_INVALID',
      `batch answer 'custom' requires a non-empty comment`);
  }
}

function selectBatchCandidates(ctx, input) {
  const found = listApprovals(ctx);
  const pending = found.approvals.filter((a) => a.status === 'pending');
  if (input.match !== undefined) {
    const m = input.match;
    const selected = pending.filter((a) =>
      (m.kind === undefined || a.target.kind === m.kind)
      && (m.artifactKind === undefined
        || a.target.artifactKind === m.artifactKind));
    return { candidates: selected, malformed: found.malformed,
      truncated: found.truncated, missing: [] };
  }
  const byId = new Map(found.approvals.map((a) => [a.id, a]));
  const candidates = [];
  const missing = [];
  const seen = new Set();
  for (const id of input.ids) {
    const key = id.toLowerCase();
    if (seen.has(key)) {
      // A duplicate id would error as REVISION_MISMATCH on the second
      // apply — report it honestly as a skipped duplicate instead.
      missing.push({ id: key, reason: 'duplicate' });
      continue;
    }
    seen.add(key);
    if (!byId.has(key)) { missing.push({ id: key, reason: 'not-found' }); continue; }
    candidates.push(byId.get(key));
  }
  return { candidates, malformed: found.malformed,
    truncated: found.truncated, missing };
}

// Read-only batch plan: selects candidates, checks each against the
// auto-approve policy enum and computes fresh CAS pins per answerable
// item. Everything not covered is `skipped` with an explicit reason —
// nothing outside the policy enum is ever answered, by construction.
// Internal: returns the public `preview` plus the per-item prepared
// answer inputs the apply path consumes.
function planApprovalBatch(ctx, input, { installRoot }) {
  validateBatchInput(input);
  const policy = loadAutoApprovePolicy({ installRoot });
  const { candidates, malformed, truncated, missing }
    = selectBatchCandidates(ctx, input);
  if (candidates.length > BATCH_MAX) {
    throw err('APPROVAL_INVALID',
      `batch selects ${candidates.length} approvals (max ${BATCH_MAX})`);
  }
  const items = [];
  const answerInputs = new Map();
  const targetOf = (a) => ({ kind: a.target.kind,
    artifactKind: a.target.artifactKind ?? null });
  for (const m of missing) {
    items.push({ id: m.id, disposition: 'skipped', reason: m.reason });
  }
  for (const a of candidates) {
    if (a.status !== 'pending') {
      items.push({ id: a.id, disposition: 'skipped',
        reason: `not-pending:${a.status}`, target: targetOf(a) });
      continue;
    }
    const rule = autoApproveRuleFor(a.target, policy.rules);
    if (rule === null) {
      items.push({ id: a.id, disposition: 'skipped',
        reason: 'not-covered-by-policy', target: targetOf(a) });
      continue;
    }
    // Audit trail: the history comment carries `rule:<id>`. Like every
    // comment in the ledger this is declared, not authenticated — a
    // manual single answer could write the same tag; it is a
    // convention for humans and queries, not a proof of origin.
    const answerInput = {
      id: a.id, answer: input.answer,
      expectedRevision: a.revision,
      expectedTargetDigest: a.target.digest,
      actor: input.actor,
      ...(input.actorSessionId != null
        ? { actorSessionId: input.actorSessionId } : {}),
      comment: [input.comment, `rule:${rule.id}`]
        .filter((v) => typeof v === 'string' && v.trim() !== '')
        .join(' | '),
    };
    try {
      const prepared = prepareApprovalAnswer(ctx, answerInput);
      items.push({ id: a.id, disposition: 'answer', rule: rule.id,
        revision: prepared.previous.revision, file: prepared.file.rel });
      answerInputs.set(a.id, answerInput);
    } catch (e) {
      items.push({ id: a.id, disposition: 'skipped',
        reason: e.code ?? 'error' });
    }
  }
  return {
    preview: {
      schemaVersion: 1,
      policy: { file: AUTO_APPROVE_REL, rules: policy.rules.length },
      items,
      summary: {
        candidates: candidates.length + missing.length,
        answerable: items.filter((i) => i.disposition === 'answer').length,
        skipped: items.filter((i) => i.disposition === 'skipped').length,
      },
      malformed,
      // Enumeration completeness: a store beyond STORE_SCAN_CAP was
      // only partially scanned — surfaced, never implied complete.
      truncated,
    },
    answerInputs,
  };
}

export function prepareApprovalBatch(ctx, input,
  { installRoot = INSTALL_ROOT } = {}) {
  return planApprovalBatch(ctx, input, { installRoot }).preview;
}

// Locked batch answer: each covered item goes through the same locked
// CAS path as a single answer. A per-item failure is recorded and the
// batch continues — partial application is reported honestly per item,
// never implied as all-or-nothing.
export function answerApprovalBatch(ctx, input,
  { installRoot = INSTALL_ROOT } = {}) {
  const { preview, answerInputs } = planApprovalBatch(
    ctx, input, { installRoot });
  const results = preview.items.map((i) => ({ ...i }));
  for (const item of results) {
    const answerInput = answerInputs.get(item.id);
    if (!answerInput) continue;
    try {
      const next = answerApproval(ctx, answerInput);
      item.disposition = 'answered';
      item.revision = next.revision;
      item.status = next.status;
    } catch (e) {
      item.disposition = 'error';
      item.reason = e.code ?? 'error';
    }
  }
  preview.summary.answered = results.filter(
    (i) => i.disposition === 'answered').length;
  preview.summary.errors = results.filter(
    (i) => i.disposition === 'error').length;
  delete preview.summary.answerable;
  return { ...preview, items: results };
}
