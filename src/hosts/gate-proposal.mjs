// SPDX-License-Identifier: Apache-2.0
// Native gate-channel proposals and generated hook artifacts. `task gate`
// is the machine decision endpoint; this module owns the narrow translation
// layer that lets a supported host ask it BEFORE an edit-class tool runs
// — and, where the host surface is wired, an exec-class tool. Exec
// commands are heuristically scanned in the generated bridge for obvious
// write paths (redirections, common write cmdlets/commands) and those
// paths are checked with `task gate --path`; this narrows scope bypasses
// but is heuristic parsing, not a sandbox. Once an edit evaluation allows
// (ACT), the bridge does not also evaluate/log verify.
// Generated artifacts stay proposals under <configDir>/integrations/native;
// installation happens only through the explicit `host activate --apply`
// consent path. Nothing here writes a host root directly.
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { err } from '../core/errors.mjs';
import { lstatOrNull, readFileLimited } from '../core/fsx.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from '../core/locks.mjs';
import {
  assertOperationalWritable, mkdirpVerified, resolveInside,
  resolveOperationalForContext, toCanonicalRelative,
} from '../core/paths.mjs';
import { KNOWN_HOSTS } from '../core/config.mjs';
import { INSTALL_ROOT } from '../core/catalog.mjs';
import { GATE_COVERAGE_DEFAULT, loadLimits } from '../core/policy.mjs';
import { classifyHookTool, runtimeHookSurface } from '../core/hooks-policy.mjs';
import { decodeHostText } from './host-text.mjs';
import {
  OPENCODE_BOOTSTRAP_MARKER, opencodeBootstrapInstruction,
} from './opencode-bootstrap.mjs';
import {
  OPENCODE_AUTO_TASK_MARKER, OPENCODE_AUTO_TASK_DRAFTS_SUBDIR,
  opencodeAutoTaskSource,
} from './opencode-auto-task.mjs';
import {
  OPENCODE_SKILLS_INDEX_ENV, OPENCODE_SKILLS_INDEX_MARKER,
  OPENCODE_SKILLS_INDEX_MAX_BYTES, renderOpenCodeSkillsIndex,
  renderOpenCodeSkillsIndexForProject,
} from './opencode-skills-index.mjs';
import {
  OPENCODE_USAGE_LOG_ENV, OPENCODE_USAGE_LOG_MAX_BYTES,
  OPENCODE_USAGE_LOG_MAX_LINES, OPENCODE_USAGE_MAX_CONTEXT_BYTES,
  OPENCODE_USAGE_MAX_DURATION_MS, OPENCODE_USAGE_MAX_LINE_BYTES,
} from '../core/surface-usage-opencode-log.mjs';

// Hosts whose native pre-edit interception surface has a documented,
// machine-decidable contract. Runtime coverage (task 606, owner decision
// 605) is edit + exec delegating always in `task gate`: OpenCode wires
// both classes through its plugin/bridge; Devin and Antigravity artifacts
// keep their validated edit-class wiring and declare exec/SessionStart
// not-wired (their shell tool-name vocabulary is not verified here), so
// no artifact claims a surface it cannot prove. Reads are ungated.
export const GATE_HOSTS = Object.freeze(['devin', 'opencode', 'antigravity']);
const SURFACES = new Set(['claude', 'opencode', 'codex', 'devin', 'antigravity']);

const GATE_EXIT = {
  0: 'allow', 2: 'deny', 3: 'require-gate (advisory: host should ask the user)',
  1: 'error — fail-closed: a hook must treat non-zero as block',
};

// ---------------------------------------------------------------------------
// Tool-risk scoring (task 370): typed, deterministic, pattern-based. No LLM
// in the hot path. `scoreToolRisk` and `riskThresholdDecision` are written
// self-contained (no module-scope references) because their source text is
// injected into the generated OpenCode gate bridge at render time — one
// implementation, no drifted copy in the template. Levels are closed:
// low < medium < high < critical. Inputs are host payload fragments:
// { tool?, action?, resources?, paths?, input?, command?, commands? }.
// ---------------------------------------------------------------------------
export const TOOL_RISK_LEVELS = Object.freeze(['low', 'medium', 'high', 'critical']);

export function scoreToolRisk(input) {
  const levels = ['low', 'medium', 'high', 'critical'];
  const scores = { low: 10, medium: 40, high: 70, critical: 100 };
  const rank = (level) => levels.indexOf(level);
  const reasons = [];
  let level = 'low';
  const raise = (next, code) => {
    if (rank(next) > rank(level)) level = next;
    if (code && !reasons.includes(code)) reasons.push(code);
  };
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { level: 'medium', score: 40, reasons: ['unclassified-surface'], tool: null };
  }
  const tool = String(input.tool ?? input.action ?? '').toLowerCase();
  const paths = [];
  for (const list of [input.resources, input.paths]) {
    if (Array.isArray(list)) {
      for (const item of list) if (typeof item === 'string') paths.push(item);
    }
  }
  const commands = [];
  const rawCommands = [input.command,
    ...(Array.isArray(input.commands) ? input.commands : [])];
  for (const text of rawCommands) {
    if (typeof text === 'string') commands.push(text);
  }
  const inner = input.input && typeof input.input === 'object' && !Array.isArray(input.input)
    ? input.input : null;
  if (inner && typeof inner.command === 'string') commands.push(inner.command);

  const editClass = /(edit|write|patch)/.test(tool);
  const shellClass = ['bash', 'shell', 'sh', 'zsh', 'powershell', 'pwsh', 'exec'].includes(tool);
  if (editClass) {
    if (!reasons.includes('edit-class')) reasons.push('edit-class');
  } else if (shellClass) {
    raise('medium', 'shell-class');
  } else if (tool !== '') {
    // R2a (fresh review): an unknown non-empty tool class is an
    // unclassifiable surface and scores medium — never low by default.
    // A wholly absent tool keeps the low baseline below (only pattern
    // floors raise it); that asymmetry is deliberate and pinned by test.
    raise('medium', 'other-tool-class');
  }
  if (tool === '' && paths.length === 0 && commands.length === 0) {
    raise('medium', 'unclassified-surface');
  }

  for (const rawPath of paths) {
    const norm = rawPath.replace(/\\/g, '/').toLowerCase();
    const segments = norm.split('/').filter((s) => s !== '');
    const base = segments.at(-1) ?? '';
    const keyMaterial = segments.includes('.ssh') || segments.includes('.aws')
      || /^id_(rsa|dsa|ecdsa|ed25519)/.test(base)
      || base === '.env' || base.startsWith('.env.')
      || /\.(pem|key|p12|pfx|keystore|kdbx)$/.test(base);
    if (keyMaterial) raise('critical', 'credential-file');
    else if (/credential|secret|token/.test(base)) raise('high', 'credential-file');
    if (segments.includes('..')) raise('medium', 'path-traversal');
    const gh = segments.indexOf('.github');
    if (gh !== -1 && segments[gh + 1] === 'workflows') raise('medium', 'ci-workflow');
  }
  if (paths.length >= 25) raise('high', 'mass-surface');
  else if (paths.length >= 8) raise('medium', 'multi-surface');

  for (const command of commands) {
    const lc = command.toLowerCase();
    const network = /\b(curl|wget|nc|ncat|socat|scp|sftp|ftp|invoke-webrequest|invoke-restmethod)\b/.test(lc);
    const credentialAccess = /(\.env\b|credentials?|id_rsa|id_ed25519|\.pem\b|secret)/.test(lc);
    if (/\brm\b/.test(lc)) {
      if (/--recursive|-[a-z]*r/.test(lc)) {
        const broad = /(\s\/(\s|$)|~(\/|$)|(\s|^)~($|\s)|\$home|\/\*|\.\.|\*)/.test(lc)
          || /^[a-z]:\\(\s|$)/.test(lc.trim());
        if (broad) raise('critical', 'rm-recursive-broad');
        else raise('high', 'rm-recursive');
      } else {
        raise('medium', 'rm-file');
      }
    }
    if (/\bsudo\b/.test(lc)) {
      if (/\bsudo\s+(rm|sh|bash|chmod|chown|dd|mv|cp)\b/.test(lc)) {
        raise('critical', 'sudo-destructive');
      } else {
        raise('high', 'sudo');
      }
    }
    const push = /git\s+push\b([^|;&]*)/.exec(lc);
    if (push && /(--force\b|--force-with-lease|\s-f\b)/.test(push[1])) {
      const refs = push[1].split(/\s+/).filter((t) => t !== '' && !t.startsWith('-')
        && t !== 'origin' && t !== 'upstream');
      if (refs.includes('main') || refs.includes('master') || refs.length === 0) {
        raise('critical', 'force-push-unscoped');
      } else {
        raise('high', 'force-push');
      }
    }
    if (/\b(curl|wget)\b/.test(lc) && /\|\s*(sh|bash|zsh|pwsh|powershell)\b/.test(lc)) {
      raise('critical', 'download-exec');
    }
    if (credentialAccess && network) raise('critical', 'credential-exfiltration');
    else if (credentialAccess) raise('high', 'credential-access');
    else if (network && /\s(-d|--data|--data-binary|--upload-file|--form|-f)\b/.test(lc)) {
      raise('high', 'network-upload');
    }
    if (/\bmkfs\b|\bdd\s+if=|\bformat\s+[a-z]:/.test(lc)) raise('critical', 'disk-destroy');
    if (/\b(chmod|icacls)\b[^|;&]*\b777\b/.test(lc)) raise('high', 'permissive-mode');
    else if (/\b(chmod|chown)\b/.test(lc)) raise('medium', 'permission-change');
    if (/\b(shutdown|reboot|halt|poweroff)\b/.test(lc)) raise('high', 'power-control');
    if (/git\s+reset\s+--hard|git\s+clean\b[^|;&]*-[a-z]*f|git\s+(checkout|restore)\s+\./.test(lc)) {
      raise('medium', 'git-destructive');
    }
  }
  return {
    level,
    score: scores[level],
    reasons,
    tool: tool === '' ? null : tool,
  };
}

// min_risk rule: below the threshold the risk gate does not interfere
// ('none' — the existing task-gate decision stands); at/above it the call
// is held ('hold' -> ask); critical is always 'deny' when the opt-in is on.
// A null min_risk means the extension is disabled.
export function riskThresholdDecision(level, minRisk) {
  const levels = ['low', 'medium', 'high', 'critical'];
  const bad = (message) => {
    /** @type {any} */
    const error = new Error(message);
    error.code = 'INVALID_VALUE';
    throw error;
  };
  if (!levels.includes(level)) bad("unknown risk level '" + String(level) + "'");
  if (minRisk === null || minRisk === undefined) return 'none';
  if (!levels.includes(minRisk)) bad("unknown min_risk '" + String(minRisk) + "'");
  if (levels.indexOf(level) < levels.indexOf(minRisk)) return 'none';
  return level === 'critical' ? 'deny' : 'hold';
}

const TOOL_RISK_SCORER_SOURCE =
  `${scoreToolRisk.toString()}\n`
  + `${riskThresholdDecision.toString().replace(/^[ \t]*\/\*\* @type \{any\} \*\/\r?\n/m, '')}\n`;

// ---------------------------------------------------------------------------
// Persisted risk-hold queue (task 370): append-only JSONL at
// <paths.state>/gate-holds.jsonl. One line per transition (held / released
// / expired); the effective entry is the last line per id. Stateless by
// design: any process death (including a kill) leaves the held line on
// disk, and a fresh reader derives ask/deny — never allow — until a
// release carrying a credential separate from the hold token is appended.
// This queue is deliberately NOT the 553 gate-decision log: that log (with
// its hash chain, read via `memory list --log gate-decisions`) records
// `task gate` outcomes, while this file records risk holds and their desk
// releases, each with its actor.
// ---------------------------------------------------------------------------
export const RISK_HOLD_TTL_MS = Object.freeze({
  medium: 30 * 60 * 1000,
  high: 15 * 60 * 1000,
  critical: 5 * 60 * 1000,
});

const HOLD_LINE_KEYS = [
  'schemaVersion', 'kind', 'id', 'at', 'actor', 'host', 'tool', 'level',
  'reasons', 'paths', 'status', 'expiresAt', 'holdDigest', 'releaseDigest',
];
const HOLD_STATUSES = new Set(['held', 'released', 'expired']);
const HOLD_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOLD_SHA256_RE = /^[0-9a-f]{64}$/;
const HOLD_ACTOR_RE = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/;
const HOLD_HOST_RE = /^[a-z][a-z0-9-]{0,31}$/;
const HOLD_TOKEN_RE = /^[^\s]{1,64}$/;
const HOLD_CODE_RE = /^[a-z][a-z0-9-]{0,63}$/;

export function riskHoldQueueRel(ctx) {
  return `${ctx.config.paths.state}/gate-holds.jsonl`;
}

function riskHoldQueueAbs(ctx) {
  // Operational root (724): the hold queue lives under paths.state.
  return resolveInside(resolveOperationalForContext(ctx).rootAbs,
    riskHoldQueueRel(ctx), 'risk hold queue');
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function canonicalIso(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(Date.parse(value)).toISOString() === value;
}

function validateHoldActor(actor) {
  if (typeof actor !== 'string' || !HOLD_ACTOR_RE.test(actor)) {
    throw err('INVALID_VALUE',
      'risk hold actor must be a token like host:<name> or desk:<name>');
  }
}

function validateHoldLine(record, label) {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    throw err('RISK_HOLD_MALFORMED', `${label} is not an object`);
  }
  for (const key of Object.keys(record)) {
    if (!HOLD_LINE_KEYS.includes(key)) {
      throw err('RISK_HOLD_MALFORMED', `${label} has unknown key '${key}'`);
    }
  }
  for (const key of HOLD_LINE_KEYS) {
    if (!Object.hasOwn(record, key)) {
      throw err('RISK_HOLD_MALFORMED', `${label} is missing '${key}'`);
    }
  }
  if (record.schemaVersion !== 1 || record.kind !== 'risk-hold') {
    throw err('RISK_HOLD_MALFORMED', `${label} has wrong schemaVersion/kind`);
  }
  if (!HOLD_UUID_RE.test(record.id ?? '') || !canonicalIso(record.at)
      || !canonicalIso(record.expiresAt)) {
    throw err('RISK_HOLD_MALFORMED', `${label} has invalid id/at/expiresAt`);
  }
  if (typeof record.actor !== 'string' || !HOLD_ACTOR_RE.test(record.actor)) {
    throw err('RISK_HOLD_MALFORMED', `${label}.actor is invalid`);
  }
  if (record.host !== null
      && (typeof record.host !== 'string' || !HOLD_HOST_RE.test(record.host))) {
    throw err('RISK_HOLD_MALFORMED', `${label}.host is invalid`);
  }
  if (record.tool !== null
      && (typeof record.tool !== 'string' || !HOLD_TOKEN_RE.test(record.tool))) {
    throw err('RISK_HOLD_MALFORMED', `${label}.tool is invalid`);
  }
  if (!TOOL_RISK_LEVELS.includes(record.level)) {
    throw err('RISK_HOLD_MALFORMED', `${label}.level is invalid`);
  }
  if (!Array.isArray(record.reasons) || record.reasons.length > 16
      || !record.reasons.every((r) => typeof r === 'string' && HOLD_CODE_RE.test(r))) {
    throw err('RISK_HOLD_MALFORMED', `${label}.reasons are invalid`);
  }
  if (!Array.isArray(record.paths) || record.paths.length > 64
      || !record.paths.every((p) => typeof p === 'string' && p !== ''
        // eslint-disable-next-line no-control-regex
        && p.length <= 1024 && !/[\r\n\u0000]/.test(p))) {
    throw err('RISK_HOLD_MALFORMED', `${label}.paths are invalid`);
  }
  if (!HOLD_STATUSES.has(record.status)) {
    throw err('RISK_HOLD_MALFORMED', `${label}.status is invalid`);
  }
  if (!HOLD_SHA256_RE.test(record.holdDigest ?? '')) {
    throw err('RISK_HOLD_MALFORMED', `${label}.holdDigest is invalid`);
  }
  if (record.releaseDigest !== null
      && !HOLD_SHA256_RE.test(record.releaseDigest ?? '')) {
    throw err('RISK_HOLD_MALFORMED', `${label}.releaseDigest is invalid`);
  }
}

function sleepHoldMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function appendHoldLine(ctx, record) {
  validateHoldLine(record, 'risk hold line');
  // Write guard (724, 716 posture): appending is a paths.state WRITE, so
  // diverged/malformed arbitration fails closed typed before any mkdir.
  const op = resolveOperationalForContext(ctx);
  assertOperationalWritable(op, 'risk-hold queue');
  const stateAbs = resolveInside(
    op.rootAbs, ctx.config.paths.state, 'paths.state');
  mkdirpVerified(op.rootAbs, stateAbs);
  const abs = riskHoldQueueAbs(ctx);
  const lockAbs = `${abs}.lock`;
  const deadline = Date.now() + 3000;
  let lock;
  for (;;) {
    try {
      lock = acquireVerifiedLock(lockAbs, 'RISK_HOLD_LOCKED',
        'risk-hold queue is locked by another live writer');
      break;
    } catch (e) {
      if (!e || e.code !== 'RISK_HOLD_LOCKED' || Date.now() >= deadline) throw e;
      sleepHoldMs(25);
    }
  }
  let failure;
  try {
    resolveInside(op.rootAbs, riskHoldQueueRel(ctx), 'risk hold queue');
    const line = `${JSON.stringify(record)}\n`;
    const bytes = Buffer.from(line, 'utf8');
    const fd = fs.openSync(abs, 'a');
    try {
      let offset = 0;
      while (offset < bytes.length) {
        const count = fs.writeSync(fd, bytes, offset, bytes.length - offset);
        if (count <= 0) throw err('WRITE_FAILED', 'risk hold append made no progress');
        offset += count;
      }
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch (e) {
    failure = e;
  } finally {
    try { releaseVerifiedLock(lock); } catch (e) { if (!failure) failure = e; }
  }
  if (failure) throw failure;
  return record;
}

export function appendRiskHold(ctx, fields) {
  if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) {
    throw err('INVALID_VALUE', 'risk hold must be an object');
  }
  const allowed = ['actor', 'host', 'tool', 'level', 'reasons', 'paths',
    'holdToken', 'expiresAt', 'id'];
  for (const key of Object.keys(fields)) {
    if (!allowed.includes(key)) {
      throw err('INVALID_VALUE', `risk hold received unknown key '${key}'`);
    }
  }
  validateHoldActor(fields.actor);
  const level = fields.level;
  if (!['medium', 'high', 'critical'].includes(level)) {
    throw err('INVALID_VALUE',
      'risk hold level must be medium|high|critical (low is never held)');
  }
  if (fields.host !== undefined && fields.host !== null
      && (typeof fields.host !== 'string' || !HOLD_HOST_RE.test(fields.host))) {
    throw err('INVALID_VALUE', 'risk hold host must be a host token or null');
  }
  if (fields.tool !== undefined && fields.tool !== null
      && (typeof fields.tool !== 'string' || !HOLD_TOKEN_RE.test(fields.tool))) {
    throw err('INVALID_VALUE', 'risk hold tool must be a single token or null');
  }
  const reasons = fields.reasons ?? [];
  if (!Array.isArray(reasons) || reasons.length > 16
      || !reasons.every((r) => typeof r === 'string' && HOLD_CODE_RE.test(r))) {
    throw err('INVALID_VALUE', 'risk hold reasons must be reason codes');
  }
  const paths = fields.paths ?? [];
  if (!Array.isArray(paths) || paths.length > 64
      || !paths.every((p) => typeof p === 'string' && p !== ''
        // eslint-disable-next-line no-control-regex
        && p.length <= 1024 && !/[\r\n\u0000]/.test(p))) {
    throw err('INVALID_VALUE', 'risk hold paths must be short path strings');
  }
  if (typeof fields.holdToken !== 'string' || fields.holdToken === ''
      || fields.holdToken.length > 256) {
    throw err('INVALID_VALUE',
      'risk hold requires the raising process token (holdToken); only its digest is stored');
  }
  const id = fields.id ?? crypto.randomUUID();
  if (!HOLD_UUID_RE.test(id ?? '')) {
    throw err('INVALID_VALUE', 'risk hold id must be a UUID');
  }
  const now = new Date();
  const expiresAt = fields.expiresAt ?? new Date(
    now.getTime() + RISK_HOLD_TTL_MS[level]).toISOString();
  if (!canonicalIso(expiresAt)) {
    throw err('INVALID_VALUE', 'risk hold expiresAt must be canonical ISO');
  }
  return appendHoldLine(ctx, {
    schemaVersion: 1,
    kind: 'risk-hold',
    id,
    at: now.toISOString(),
    actor: fields.actor,
    host: fields.host ?? null,
    tool: fields.tool ?? null,
    level,
    reasons: [...reasons],
    paths: [...paths],
    status: 'held',
    expiresAt,
    holdDigest: sha256Hex(fields.holdToken),
    releaseDigest: null,
  });
}

export function listRiskHolds(ctx) {
  const abs = riskHoldQueueAbs(ctx);
  const out = { path: riskHoldQueueRel(ctx), entries: [], count: 0 };
  const stat = lstatOrNull(abs);
  if (!stat) return out;
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw err('RISK_HOLD_MALFORMED', 'risk-hold queue is not a regular file');
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE', 'risk-hold queue exceeds document limit');
  }
  const text = decodeHostText(
    limited.content, 'RISK_HOLD_MALFORMED', 'risk-hold queue');
  const byId = new Map();
  for (const [index, raw] of text.split('\n').entries()) {
    if (raw.trim() === '') continue;
    let record;
    try {
      record = JSON.parse(raw);
    } catch {
      throw err('RISK_HOLD_MALFORMED',
        `risk-hold queue line ${index + 1} is malformed JSON`);
    }
    validateHoldLine(record, `risk-hold queue line ${index + 1}`);
    byId.set(record.id, record); // append-only: last transition wins
  }
  out.entries = [...byId.values()];
  out.count = out.entries.length;
  return out;
}

// Derive the effective decision for a stored hold. A held or expired hold
// NEVER derives allow on its own — only an explicit released transition
// (appended by a separate desk credential) does. Expiry is fail-closed for
// every level (critical included): past expiresAt the answer is deny.
export function deriveRiskHoldDecision(entry, nowMs = Date.now()) {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    throw err('INVALID_VALUE', 'risk hold entry must be an object');
  }
  if (!HOLD_STATUSES.has(entry.status)
      || !TOOL_RISK_LEVELS.includes(entry.level)
      || !canonicalIso(entry.expiresAt)) {
    throw err('INVALID_VALUE', 'risk hold entry is malformed');
  }
  if (entry.status === 'released') return 'allow';
  if (entry.status === 'expired') return 'deny';
  if (nowMs > Date.parse(entry.expiresAt)) return 'deny';
  return entry.level === 'critical' ? 'deny' : 'ask';
}

export function releaseRiskHold(ctx, fields) {
  if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) {
    throw err('INVALID_VALUE', 'risk hold release must be an object');
  }
  for (const key of Object.keys(fields)) {
    if (!['id', 'actor', 'credential', 'now'].includes(key)) {
      throw err('INVALID_VALUE', `risk hold release received unknown key '${key}'`);
    }
  }
  if (!HOLD_UUID_RE.test(fields.id ?? '')) {
    throw err('INVALID_VALUE', 'risk hold release id must be a UUID');
  }
  validateHoldActor(fields.actor);
  if (typeof fields.credential !== 'string' || fields.credential === ''
      || fields.credential.length > 256) {
    throw err('INVALID_VALUE', 'risk hold release requires a desk credential');
  }
  const nowMs = fields.now === undefined ? Date.now() : Number(fields.now);
  if (!Number.isFinite(nowMs)) {
    throw err('INVALID_VALUE', 'risk hold release now must be a timestamp');
  }
  const entry = listRiskHolds(ctx).entries.find((e) => e.id === fields.id);
  if (!entry) {
    throw err('RISK_HOLD_NOT_FOUND', `no risk hold with id ${fields.id}`);
  }
  if (entry.status !== 'held') {
    throw err('RISK_HOLD_NOT_HELD',
      `risk hold ${fields.id} is ${entry.status}, not held`);
  }
  const credentialDigest = sha256Hex(fields.credential);
  const same = credentialDigest.length === entry.holdDigest.length
    && crypto.timingSafeEqual(
      Buffer.from(credentialDigest, 'hex'), Buffer.from(entry.holdDigest, 'hex'));
  if (same) {
    throw err('RISK_HOLD_CREDENTIAL_NOT_SEPARATE',
      'the credential that raised the hold can never release it; '
      + 'release requires a separate desk/answer credential');
  }
  const at = new Date(nowMs).toISOString();
  if (nowMs > Date.parse(entry.expiresAt)) {
    appendHoldLine(ctx, {
      ...entry, at, actor: fields.actor, status: 'expired', releaseDigest: null,
    });
    throw err('RISK_HOLD_EXPIRED',
      `risk hold ${fields.id} expired at ${entry.expiresAt}; failing closed`);
  }
  return appendHoldLine(ctx, {
    ...entry,
    at,
    actor: fields.actor,
    status: 'released',
    releaseDigest: credentialDigest,
  });
}

function normalizeToolRisk(toolRisk) {
  if (toolRisk === undefined || toolRisk === null) {
    return { enabled: false, minRisk: null };
  }
  if (typeof toolRisk !== 'object' || Array.isArray(toolRisk)) {
    throw err('INVALID_VALUE', 'toolRisk must be an object { minRisk }');
  }
  for (const key of Object.keys(toolRisk)) {
    if (key !== 'minRisk') {
      throw err('INVALID_VALUE', `toolRisk received unknown key '${key}'`);
    }
  }
  if (!['medium', 'high', 'critical'].includes(toolRisk.minRisk)) {
    throw err('INVALID_VALUE',
      'toolRisk.minRisk must be one of medium|high|critical');
  }
  return { enabled: true, minRisk: toolRisk.minRisk };
}

// Project-local opt-in for the tool-risk hold: <configDir>/policy/tool-risk.json
// with a closed shape { schemaVersion: 1, minRisk: medium|high|critical }.
// A missing file keeps the hold disabled (pre-370 behaviour); a present
// malformed file fails closed instead of silently disabling the hold. An
// explicit `toolRisk` argument always wins (null disables even when the file
// opts in). This gives `host gate` / `host activate` a CLI-reachable control
// without changing the CLI layer; the host APIs accept `toolRisk` directly.
const TOOL_RISK_POLICY_FILE = 'policy/tool-risk.json';
const TOOL_RISK_POLICY_MAX_BYTES = 64 * 1024;

function validateToolRiskPolicy(doc, rel) {
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    throw err('POLICY_MALFORMED', `${rel} must be an object`);
  }
  for (const key of Object.keys(doc)) {
    if (key !== 'schemaVersion' && key !== 'minRisk') {
      throw err('POLICY_MALFORMED', `${rel} has unknown key '${key}'`);
    }
  }
  if (doc.schemaVersion !== 1) {
    throw err('POLICY_MALFORMED', `${rel}.schemaVersion must be 1`);
  }
  if (!['medium', 'high', 'critical'].includes(doc.minRisk)) {
    throw err('POLICY_MALFORMED',
      `${rel}.minRisk must be one of medium|high|critical`);
  }
  return normalizeToolRisk({ minRisk: doc.minRisk });
}

/**
 * @param {{toolRisk?: any, projectRoot?: string, configRel?: string}} [options]
 */
export function resolveToolRisk({
  toolRisk, projectRoot, configRel,
} = {}) {
  if (toolRisk !== undefined) return normalizeToolRisk(toolRisk);
  if (typeof projectRoot !== 'string' || projectRoot === ''
      || typeof configRel !== 'string' || configRel === '') {
    return normalizeToolRisk(undefined);
  }
  const rel = `${cfgPrefix(configRel)}${TOOL_RISK_POLICY_FILE}`;
  const abs = resolveInside(projectRoot, rel, 'tool risk policy');
  const st = lstatOrNull(abs);
  if (!st) return normalizeToolRisk(undefined);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('POLICY_MALFORMED', `${rel} must be a regular file`);
  }
  const limited = readFileLimited(abs, TOOL_RISK_POLICY_MAX_BYTES);
  if (limited.exceeded) {
    throw err('POLICY_MALFORMED',
      `${rel} exceeds ${TOOL_RISK_POLICY_MAX_BYTES} bytes`);
  }
  let doc;
  try {
    doc = JSON.parse(decodeHostText(limited.content, 'POLICY_MALFORMED', rel));
  } catch (e) {
    if (e?.code === 'POLICY_MALFORMED') throw e;
    throw err('POLICY_MALFORMED', `${rel} is not valid JSON`);
  }
  return validateToolRiskPolicy(doc, rel);
}

const DEVIN_EDIT_MATCHER = '^(edit|write|multi_edit|notebook_edit)$';
const ANTIGRAVITY_EDIT_MATCHER =
  '^(write_file|edit_file|replace_file_content|write_to_file)$';

// Deadline pair for a command hook. The host kills the hook process tree at
// HOOK_TIMEOUT_SECONDS; the bridge gives `task gate` its own, shorter
// deadline (TIMEOUT_MS in templates/hosts/gate-bridge.mjs) so it can still
// print a decision. A hook killed by the host emits nothing at all, and no
// shell wrapper can recover from that, so the margin — not the wrapper — is
// what protects the fail-closed decision.
const HOOK_TIMEOUT_SECONDS = 15;
const BRIDGE_STARTUP_BUDGET_MS = 2000;

const RUNTIME_BRIDGE_DEST = Object.freeze({
  devin: '.devin/scopegrain-gate-bridge.mjs',
  antigravity: '.agents/scopegrain-gate-bridge.mjs',
  opencode: '.opencode/scopegrain-gate-bridge.mjs',
});

function cfgPrefix(configRel) {
  const rel = toCanonicalRelative(configRel, 'configRel');
  const idx = rel.lastIndexOf('/');
  return idx === -1 ? '' : rel.slice(0, idx + 1);
}

function fillTemplate(text, vars, label) {
  let out = text;
  for (const [key, value] of Object.entries(vars)) {
    out = out.split(`{{${key}}}`).join(value);
  }
  if (out.includes('{{')) {
    throw err('TEMPLATE_UNRESOLVED',
      `unresolved placeholder remains after rendering ${label}`);
  }
  return out;
}

function readGateTemplate(installRoot, rel) {
  const abs = resolveInside(installRoot, rel, `gate template ${rel}`);
  const st = lstatOrNull(abs);
  if (!st || st.isSymbolicLink() || !st.isFile()) {
    throw err('TEMPLATE_MISSING', `gate template missing: ${rel}`);
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('TEMPLATE_MISSING', `gate template too large: ${rel}`);
  }
  return decodeHostText(
    limited.content, 'TEMPLATE_MALFORMED', `gate template ${rel}`);
}

// Insert a value inside a double-quoted JS string in a template. The
// surrounding quotes are authored in the template, so this is the JSON
// string payload without its delimiters.
function jsStringContent(value) {
  return JSON.stringify(value).slice(1, -1);
}

function assertMachineRoot(projectRoot) {
  if (typeof projectRoot !== 'string' || !path.isAbsolute(projectRoot)) {
    throw err('INVALID_ADAPTER_INPUT',
      'native gate hooks require an absolute projectRoot');
  }
}

// Hook commands are machine-local and shell-specific. POSIX single quotes
// are robust; cmd.exe double quotes are the portable Windows form. Rather
// than pretend one quoting grammar fits both shells, generation rejects
// characters that are unsafe for the shell of the machine doing the render.
// Accept either a Node platform id ('win32') or the grammar name ('cmd') so
// a caller that already speaks in shells never silently gets POSIX output.
function isWindowsShell(platform) {
  return platform === 'win32' || platform === 'cmd';
}

function isPowerShellShell(platform) {
  return platform === 'powershell' || platform === 'pwsh';
}

// Canonical shell grammar for a platform id or grammar name. Before task
// 273, 'powershell'/'pwsh' were indistinguishable from any other non-Windows
// token and silently fell through to the POSIX grammar: a Windows host that
// executes hooks through PowerShell received `out=$(...); ... printf ...`
// with no warning. PowerShell is now its own grammar, emitted only when the
// caller names it mechanically (platform token or explicit proposal shell).
/** @param {string} [platform] */
function shellGrammar(platform = process.platform) {
  if (isPowerShellShell(platform)) return 'powershell';
  return isWindowsShell(platform) ? 'cmd' : 'posix';
}

// An explicit proposal shell must name a grammar this module can emit.
// Anything else is a typed error — never a silent fallback wrapper in
// another shell's grammar. Absent input keeps the historical inference
// from the rendering machine's platform.
function resolveExplicitShell(shell) {
  if (shell === undefined) return shellGrammar();
  if (isPowerShellShell(shell)) return 'powershell';
  if (isWindowsShell(shell)) return 'cmd';
  if (shell === 'posix' || shell === 'linux' || shell === 'darwin') return 'posix';
  throw err('INVALID_ADAPTER_INPUT',
    `unsupported hook shell '${String(shell)}'; supported: cmd, posix, powershell`);
}

function quoteFor(platform, absPath) {
  if (/[\r\n]/.test(absPath)) {
    throw err('INVALID_ADAPTER_INPUT',
      'hook bridge path must not contain a newline');
  }
  if (isPowerShellShell(platform)) {
    // Single-quoted PowerShell strings are literal ($, ", % pass through
    // unexpanded); an embedded single quote escapes by doubling.
    return `'${absPath.replace(/'/g, "''")}'`;
  }
  if (isWindowsShell(platform)) {
    if (/["%!]/.test(absPath)) {
      throw err('INVALID_ADAPTER_INPUT',
        'hook bridge path is unsafe for cmd.exe quoting');
    }
    // cmd.exe passes the raw text, but the child's C runtime parses the
    // command line: a path ending in a backslash (a drive or UNC root)
    // escapes the closing quote and merges the next token into this
    // argument. Fail typed instead of emitting a command that would run a
    // different path; PowerShell and POSIX quoting have no such rule.
    if (absPath.endsWith('\\')) {
      throw err('INVALID_ADAPTER_INPUT',
        'hook bridge path ending in a backslash cannot be quoted for cmd.exe');
    }
    return `"${absPath}"`;
  }
  return posixShellQuote(absPath);
}

// The shell grammar of an emitted command, disclosed so a proposal is never
// read as shell-agnostic.
/** @param {string} [platform] */
function shellKind(platform = process.platform) {
  return shellGrammar(platform);
}

/**
 * @param {string} bridgeAbs
 * @param {string} host
 * @param {string} [platform]
 */
export function bridgeHookCommand(bridgeAbs, host, platform = process.platform) {
  const primary = `${quoteFor(platform, process.execPath)} `
    + `${quoteFor(platform, bridgeAbs)} ${host}`;
  // Devin/Antigravity treat most launch failures as non-blocking, so the
  // shell fallback emits the host's explicit deny/block protocol instead of
  // relying on the exit code. On POSIX the bridge stdout is captured, which
  // extends fail-closed to a bridge that exits 0 without printing a decision.
  // Neither form can cover a host kill: the shell dies with the hook.
  const decision = host === 'devin' ? 'block' : 'deny';
  const json = `{"decision":"${decision}","reason":"scopegrain gate bridge failed"}`;
  if (isPowerShellShell(platform)) {
    // PowerShell needs the call operator before a quoted executable, and
    // captures native stdout by assignment. $LASTEXITCODE is the native
    // exit code (unset when the command cannot start, which also fails
    // closed). The JSON literal carries no single quote by construction.
    return `$sgOut = & ${primary}; if ($LASTEXITCODE -ne 0 -or -not $sgOut) { '${json}' } else { $sgOut }`;
  }
  if (isWindowsShell(platform)) return `${primary} || echo ${json}`;
  return `out=$(${primary}); s=$?; if [ "$s" -ne 0 ] || [ -z "$out" ];`
    + ` then printf '%s\\n' ${posixShellQuote(json)};`
    + ' else printf \'%s\\n\' "$out"; fi';
}

/**
 * @param {string} bridgeAbs
 * @param {string} host
 * @param {string} [platform]
 */
function bridgeCommand(bridgeAbs, host, platform = process.platform) {
  return bridgeHookCommand(bridgeAbs, host, platform);
}

/**
 * @param {{installRoot: string, projectRoot: string, configRel: string, toolRisk?: any}} options
 */
function renderBridge({ installRoot, projectRoot, configRel, toolRisk }) {
  const template = readGateTemplate(
    installRoot, 'templates/hosts/gate-bridge.mjs');
  const binPath = path.resolve(installRoot, 'bin/scopegrain.mjs');
  return fillTemplate(template, {
    binPath: jsStringContent(binPath),
    projectRoot: jsStringContent(projectRoot),
    configRel: jsStringContent(configRel),
    // Task 370 opt-in: the scorer source is this module's own function text
    // (single source of truth, injected — never a hand-copied template copy).
    // minRisk is null unless the caller explicitly opted in for this host.
    riskMinRisk: JSON.stringify(toolRisk?.minRisk ?? null),
    riskScorerSource: TOOL_RISK_SCORER_SOURCE,
    // Task 606 tool-class classifier, injected from its single source in
    // hooks-policy.mjs (same pattern as the risk scorer above).
    hookClassifierSource: classifyHookTool.toString() + '\n',
  }, 'gate bridge');
}

function renderOpencodePlugin({ bridgeAbs, installRoot, projectRoot, configRel }) {
  const template = readGateTemplate(
    installRoot, 'templates/hosts/opencode-gate-plugin.js');
  // Compact skills/prompts discovery index (spike/skills-discovery),
  // rendered once from the workspace catalog with install fallback. It is
  // bounded (OPENCODE_SKILLS_INDEX_MAX_BYTES) and opt-in at runtime
  // (SCOPEGRAIN_SKILLS_INDEX); a render failure degrades to the bounded
  // hint-only index and never blocks gate/proposal generation.
  let skillsIndex;
  try {
    skillsIndex = renderOpenCodeSkillsIndexForProject({
      projectRoot, configRel, installRoot,
    });
  } catch {
    skillsIndex = renderOpenCodeSkillsIndex({ entries: [] });
  }
  return fillTemplate(template, {
    bridgePath: jsStringContent(bridgeAbs),
    nodePath: jsStringContent(process.execPath),
    // Task 1fdebdcd/606: same single-source classifier as the bridge, so
    // the plugin can never filter out a tool the bridge would evaluate.
    hookClassifierSource: classifyHookTool.toString() + '\n',
    // Native session bootstrap (opencode v2.7 plugin API): the same
    // generated plugin registers `session.hook("context")` best-effort and
    // injects this compact instruction into the model system prompt. The
    // instruction text and marker are single-sourced in opencode-bootstrap.
    bootstrapMarker: jsStringContent(OPENCODE_BOOTSTRAP_MARKER),
    bootstrapInstruction: jsStringContent(opencodeBootstrapInstruction()),
    // Opt-in OpenCode auto-task prototype (task 51956e8e): helpers are
    // injected from src/hosts/opencode-auto-task.mjs (single source), never
    // hand-copied into the template.
    autoTaskMarker: jsStringContent(OPENCODE_AUTO_TASK_MARKER),
    autoTaskDraftsSubdir: jsStringContent(OPENCODE_AUTO_TASK_DRAFTS_SUBDIR),
    autoTaskSource: opencodeAutoTaskSource(),
    skillsIndexMarker: jsStringContent(OPENCODE_SKILLS_INDEX_MARKER),
    skillsIndexText: jsStringContent(skillsIndex.text),
    skillsIndexEnv: jsStringContent(OPENCODE_SKILLS_INDEX_ENV),
    skillsIndexMaxBytes: String(OPENCODE_SKILLS_INDEX_MAX_BYTES),
    // Opt-in bounded OpenCode usage telemetry: the plugin writer and the
    // core reader share these bounds from one module so a template edit
    // cannot drift from the reader's trimming limits.
    usageLogEnv: jsStringContent(OPENCODE_USAGE_LOG_ENV),
    usageMaxLines: String(OPENCODE_USAGE_LOG_MAX_LINES),
    usageMaxBytes: String(OPENCODE_USAGE_LOG_MAX_BYTES),
    usageMaxLineBytes: String(OPENCODE_USAGE_MAX_LINE_BYTES),
    usageMaxDurationMs: String(OPENCODE_USAGE_MAX_DURATION_MS),
    usageMaxContextBytes: String(OPENCODE_USAGE_MAX_CONTEXT_BYTES),
    projectRoot: jsStringContent(projectRoot),
    configRel: jsStringContent(configRel),
  }, 'opencode gate plugin');
}

// The bridge deadline is authored in the bridge template, so the margin is
// derived from that file instead of duplicated: a template edit that pushes
// the bridge past the host deadline fails generation rather than silently
// turning a host kill into a fail-open allow.
export function gateTimeoutMargin(templateText) {
  const match = /const TIMEOUT_MS = (\d+);/.exec(templateText);
  if (!match) {
    throw err('TEMPLATE_MALFORMED', 'gate bridge template must declare '
      + '`const TIMEOUT_MS = <ms>;` so the host-deadline margin stays checked');
  }
  const bridgeMs = Number(match[1]);
  const hookMs = HOOK_TIMEOUT_SECONDS * 1000;
  return { hookMs, bridgeMs, marginMs: hookMs - bridgeMs };
}

function assertGateTimeoutMargin(templateText) {
  const margin = gateTimeoutMargin(templateText);
  if (margin.marginMs < BRIDGE_STARTUP_BUDGET_MS) {
    throw err('TEMPLATE_MALFORMED', `gate bridge deadline ${margin.bridgeMs} ms `
      + `leaves ${margin.marginMs} ms of the ${margin.hookMs} ms hook deadline; `
      + `at least ${BRIDGE_STARTUP_BUDGET_MS} ms is required for process `
      + 'startup, otherwise a host-side kill suppresses the decision');
  }
  return margin;
}

function marginNote(margin) {
  return `host hook deadline ${margin.hookMs} ms vs bridge deadline `
    + `${margin.bridgeMs} ms (margin ${margin.marginMs} ms): a hook killed by `
    + 'the host prints no decision, so this margin is the only defence';
}

/**
 * @param {string} bridgeAbs
 * @param {string} [platform]
 */
function devinHooks(bridgeAbs, platform = process.platform) {
  return {
    PreToolUse: [
      {
        matcher: DEVIN_EDIT_MATCHER,
        hooks: [
          {
            type: 'command',
            command: bridgeCommand(bridgeAbs, 'devin', platform),
            timeout: HOOK_TIMEOUT_SECONDS,
          },
        ],
      },
    ],
  };
}

/**
 * @param {string} bridgeAbs
 * @param {string} [platform]
 */
function antigravityHooks(bridgeAbs, platform = process.platform) {
  return {
    'scopegrain-gate': {
      PreToolUse: [
        {
          matcher: ANTIGRAVITY_EDIT_MATCHER,
          hooks: [
            {
              type: 'command',
              command: bridgeCommand(bridgeAbs, 'antigravity', platform),
              timeout: HOOK_TIMEOUT_SECONDS,
            },
          ],
        },
      ],
    },
  };
}

/**
 * @param {{host: string, source: string, destination: string, note: string,
 *   variant?: string, surfaces?: string[], kind?: string,
 *   sharedConfig?: boolean, selectionRequired?: boolean}} entry
 */
function gateEntry({
  host, source, destination, note, variant, surfaces, kind = 'hook-gate',
  sharedConfig = false, selectionRequired,
}) {
  return {
    host,
    kind,
    id: 'scopegrain-gate',
    ...(variant === undefined ? {} : { variant }),
    ...(surfaces === undefined ? {} : { surfaces }),
    ...(selectionRequired === undefined ? {} : { selectionRequired }),
    compatibility: 'documented-only',
    modelSelection: 'host-policy',
    permissionScope: 'project-local hook file; evaluates '
      + (host === 'opencode' ? 'edit+exec-class tools' : 'edit-class tools')
      + ' through `task gate` before execution'
      + (host === 'opencode'
        ? '; exec commands are heuristically scanned for obvious write paths '
          + '(not a sandbox; unresolved write targets fail closed)'
        : ''),
    source,
    destination,
    manualMerge: true,
    activationMode: 'apply',
    machineLocal: true,
    ...(sharedConfig ? { sharedConfig: true } : {}),
    note,
  };
}

// Render the generated artifacts and activation entries for the supported
// gate hosts selected in config. Every host gets its own runtime bridge copy:
// the hook/plugin must invoke the installed project-local destination, not
// the proposal source inside the harness-owned integrations tree. Both are
// whole new project-local files and fit the create-only activation contract.
/**
 * @param {{configRel: string, projectRoot: string, installRoot?: string, hosts?: string[], toolRisk?: any, shell?: string}} options
 */
export function renderGateArtifacts({
  configRel, projectRoot, installRoot = INSTALL_ROOT, hosts = [], toolRisk, shell,
}) {
  // Task 370: the risk hold is an explicit opt-in (`toolRisk: { minRisk }`
  // or the project-local opt-in file) and this slice wires it for OpenCode
  // only. An invalid explicit input or a malformed opt-in file fails
  // rendering — never a half-enabled or silently disabled gate.
  const risk = resolveToolRisk({ toolRisk, projectRoot, configRel });
  const selected = GATE_HOSTS.filter((host) => hosts.includes(host));
  if (selected.length === 0) return { files: [], entries: [] };
  // Explicit shell grammar for the command-hook wrappers (task 273);
  // absent input resolves to the rendering machine's platform grammar.
  const grammar = resolveExplicitShell(shell);
  assertMachineRoot(projectRoot);
  const prefix = cfgPrefix(configRel);
  const files = [];
  const entries = [];
  const regen = 'machine-local absolute paths; after relocation review the '
    + 'destination, reconcile dedicated generated files or explicitly replace '
    + 'shared hook config before re-running host activation';
  // Command-hook hosts share one deadline pair; opencode gates in-process
  // through the plugin, so it never needs the host hook margin.
  const margin = selected.some((host) => host !== 'opencode')
    ? assertGateTimeoutMargin(
      readGateTemplate(installRoot, 'templates/hosts/gate-bridge.mjs'))
    : null;

  const addBridge = (host, variant, surfaces, selectionRequired) => {
    const rel = `${prefix}integrations/native/${host}/gate-bridge.mjs`;
    const destination = RUNTIME_BRIDGE_DEST[host];
    files.push({
      rel,
      content: renderBridge({
        installRoot, projectRoot, configRel,
        toolRisk: host === 'opencode' ? risk : undefined,
      }),
    });
    entries.push(gateEntry({
      host, source: rel, destination, variant, surfaces, selectionRequired,
      kind: 'hook-gate-bridge',
      note: regen + '; runtime bridge invoked by the installed hook/plugin',
    }));
    return path.resolve(projectRoot, destination);
  };

  if (selected.includes('devin')) {
    const bridgeAbs = addBridge('devin');
    const rel = `${prefix}integrations/native/devin/.devin/hooks.v1.json`;
    files.push({
      rel,
      content: JSON.stringify(devinHooks(bridgeAbs, grammar), null, 2) + '\n',
    });
    entries.push(gateEntry({
      host: 'devin', source: rel, destination: '.devin/hooks.v1.json',
      sharedConfig: true,
      note: regen + '; edit-class tools only in this artifact (606: exec '
        + 'and SessionStart declared not-wired, shell vocabulary '
        + 'unverified here); Devin blocks through the emitted decision '
        + 'JSON because non-zero exits other than 2 are non-blocking; '
        + `${shellKind(grammar)} shell wrapper; ${marginNote(margin)}`,
    }));
  }

  if (selected.includes('antigravity')) {
    const bridgeAbs = addBridge('antigravity', 'app-cli', ['app', 'cli']);
    const rel = `${prefix}integrations/native/antigravity/.agents/hooks.json`;
    files.push({
      rel,
      content: JSON.stringify(antigravityHooks(bridgeAbs, grammar), null, 2) + '\n',
    });
    entries.push(gateEntry({
      host: 'antigravity', source: rel, destination: '.agents/hooks.json',
      variant: 'app-cli', surfaces: ['app', 'cli'], sharedConfig: true,
      note: regen + '; edit-class tools only in this artifact (606: exec '
        + 'and SessionStart declared not-wired, shell vocabulary '
        + 'unverified here); Antigravity command hooks are fail-open on '
        + 'non-zero, so the bridge always exits 0 with an explicit '
        + 'allow/deny/force_ask decision; '
        + `${shellKind(grammar)} shell wrapper; ${marginNote(margin)}`,
    }));
  }

  if (selected.includes('opencode')) {
    const bridgeAbs = addBridge('opencode', 'v2', undefined, false);
    const rel = `${prefix}integrations/native/opencode/.opencode/plugins/scopegrain-gate.js`;
    files.push({
      rel,
      content: renderOpencodePlugin({
        bridgeAbs, installRoot, projectRoot, configRel,
      }),
    });
    entries.push(gateEntry({
      host: 'opencode', source: rel, variant: 'v2', selectionRequired: false,
      destination: '.opencode/plugins/scopegrain-gate.js',
      note: regen + '; OpenCode permission.evaluate enforces edit+exec-class '
        + 'tools (606) and never weakens an existing host ask posture'
        + '; shell commands are heuristically scanned for obvious write '
        + 'paths checked via `task gate --path` (not a sandbox; unresolved '
        + 'recognized write targets fail closed); in ACT the bridge skips '
        + 'the redundant verify evaluation once edit already allows'
        + (risk.enabled
          ? `; opt-in tool-risk hold enabled (min_risk ${risk.minRisk}): `
            + 'high surfaces are held as ask, critical denied, recorded in '
            + 'the persisted risk-hold queue'
          : ''),
    }));
  }

  return { files, entries };
}

// Claude Code blocks a PreToolUse call ONLY on exit 2 (stderr feeds
// back to the model); every other non-zero exit is a NON-blocking
// error. `task gate` returns {0,2,3} plus 1 on error, so the emitted
// command remaps any non-zero to 2 — the documented fail-closed policy
// then actually holds once merged. Retained as a manual proposal because
// Claude is outside the validated native pilot set.
function posixShellQuote(value) {
  const text = String(value);
  if (/[\r\n]/.test(text)) {
    throw err('INVALID_ADAPTER_INPUT', 'POSIX hook paths must not contain newlines');
  }
  return "'" + text.replace(/'/g, "'\\''") + "'";
}

// One wrapper per shell grammar, selected by the platform of the machine
// doing the render (the proposal is machine-local anyway) or by an explicit
// powershell token. All remap every non-zero gate exit — including 3,
// require-gate — to the single blocking code Claude honours.
/**
 * @param {string} projectRoot
 * @param {string} action
 * @param {string} [platform]
 * @param {string} [installRoot]
 */
export function claudeGateCommand(
  projectRoot, action, platform = process.platform, installRoot = INSTALL_ROOT,
) {
  const bin = path.resolve(installRoot, 'bin/scopegrain.mjs');
  const head = `${quoteFor(platform, process.execPath)} `
    + `${quoteFor(platform, bin)} task gate`
    + ` --project ${quoteFor(platform, projectRoot)} - ${action}`;
  if (isPowerShellShell(platform)) {
    return `& ${head}; if ($LASTEXITCODE -ne 0) { exit 2 }`;
  }
  if (isWindowsShell(platform)) return `${head} || exit /b 2`;
  return `${head}; s=$?; [ "$s" -eq 0 ] || exit 2`;
}

// Claude exec-class delegation (task 606): the rendered gate bridge
// speaks Claude's exit protocol directly (allow = silent exit 0; deny/
// ask/error = exit 2 with the reason on stderr) and evaluates the dual
// edit+verify gate inside one shared deadline, so no per-shell dual-exit
// juggling is needed. The wrapper still remaps every non-zero launch
// failure to 2. Experimental until a live Claude pilot confirms the host
// semantics (605-R1): the 2026-11-24 audit left a latent fail-open note
// (only exit 2 blocks), which this remap addresses on paper and in stub
// tests, but no pilot evidence in this repository confirms it yet.
/**
 * @param {string} bridgeAbs
 * @param {string} [platform]
 */
export function claudeExecGateCommand(
  bridgeAbs, platform = process.platform,
) {
  const head = `${quoteFor(platform, process.execPath)} `
    + `${quoteFor(platform, bridgeAbs)} claude exec`;
  if (isPowerShellShell(platform)) {
    return `& ${head}; if ($LASTEXITCODE -ne 0) { exit 2 }`;
  }
  if (isWindowsShell(platform)) return `${head} || exit /b 2`;
  return `${head}; s=$?; [ "$s" -eq 0 ] || exit 2`;
}

// Claude SessionStart equivalent (task 606): the read-only context packet
// in exec form, no shell string interpolation beyond the quoted paths.
// It carries no permission decision: whether it succeeds, fails, times
// out or is disabled by the host, nothing is authorized or denied by it.
/**
 * @param {string} projectRoot
 * @param {string} configRel
 * @param {string} [platform]
 * @param {string} [installRoot]
 */
export function claudeSessionStartCommand(
  projectRoot, configRel, platform = process.platform,
  installRoot = INSTALL_ROOT,
) {
  const bin = path.resolve(installRoot, 'bin/scopegrain.mjs');
  return `${quoteFor(platform, process.execPath)} `
    + `${quoteFor(platform, bin)} context`
    + ` --project ${quoteFor(platform, projectRoot)}`
    + ` --config ${quoteFor(platform, configRel)}`
    + ' --compact --no-vantadb --timeout 20000';
}

function claudeProposal(ctx, shell) {
  const grammar = resolveExplicitShell(shell);
  // The exec hook needs the rendered bridge as a project-local file the
  // owner copies by hand; generation re-checks the deadline margin so a
  // template edit can never silently turn a host kill into a fail-open.
  assertGateTimeoutMargin(
    readGateTemplate(INSTALL_ROOT, 'templates/hosts/gate-bridge.mjs'));
  const bridgeAbs = path.resolve(
    ctx.projectRoot, '.claude/scopegrain-gate-bridge.mjs');
  const bridgeContent = renderBridge({
    installRoot: INSTALL_ROOT,
    projectRoot: ctx.projectRoot,
    configRel: ctx.configPath,
  });
  return {
    surface: 'settings.json hooks.SessionStart + hooks.PreToolUse',
    mergeTarget: '.claude/settings.json',
    gateKind: 'executable',
    shell: grammar,
    fragment: {
      hooks: {
        SessionStart: [
          {
            hooks: [
              {
                type: 'command',
                command: claudeSessionStartCommand(
                  ctx.projectRoot, ctx.configPath, grammar),
                timeout: 30,
              },
            ],
          },
        ],
        PreToolUse: [
          {
            matcher: 'Edit|Write|MultiEdit|NotebookEdit',
            hooks: [
              {
                type: 'command',
                command: claudeGateCommand(ctx.projectRoot, 'edit', grammar),
              },
            ],
          },
          {
            matcher: 'Bash',
            hooks: [
              {
                type: 'command',
                command: claudeExecGateCommand(bridgeAbs, grammar),
                timeout: 15,
              },
            ],
          },
        ],
      },
      bridge: {
        path: '.claude/scopegrain-gate-bridge.mjs',
        content: bridgeContent,
      },
    },
    note: 'manual merge proposal only; the wrapper is generated for the shell '
      + (grammar === 'powershell'
        ? `requested for this proposal (shell: 'powershell' — PowerShell `
          + `\`& 'node' ...; if ($LASTEXITCODE -ne 0) { exit 2 }\`), so `
          + 'regenerate it per platform instead of copying it. A PowerShell '
          + 'variant is emitted here: a host that instead runs hook commands '
          + 'through cmd.exe or POSIX must regenerate, not copy, this wrapper. '
        : `of the machine that rendered it (shell: '${grammar}' — POSIX \`$?\` vs `
          + 'cmd.exe `|| exit /b 2`), so regenerate it per platform instead of '
          + 'copying it. No PowerShell variant is emitted: a host that runs hook '
          + 'commands through PowerShell must translate the wrapper or keep the '
          + 'POSIX one. ')
      + 'Exit contract: '
      + '0 allow, 2 deny, 3 require-gate. Claude blocks only on exit 2, so '
      + 'the wrapper remaps {1,3} to 2. '
      + 'Runtime hooks (606, decision 605 as corrected by 605-R1/R2/R3): '
      + 'the Bash PreToolUse group delegates through the rendered bridge '
      + 'at .claude/scopegrain-gate-bridge.mjs (copy fragment.bridge '
      + 'verbatim; regenerate per machine like every machine-local '
      + 'artifact) and evaluates task gate edit+verify inside the '
      + 'bridge; the SessionStart group runs only the read-only context '
      + 'packet and carries no permission decision whether it succeeds, '
      + 'fails, times out or is disabled. PostToolUse is record-only by '
      + 'design and intentionally not emitted as an executable hook: a '
      + 'tool that already ran cannot be retroactively denied. Claude '
      + 'stays tier experimental here — the 640 GA target (supported '
      + 'OpenCode + Claude Code) is not claimed until a live pilot '
      + 'confirms the host honors exit 2 (2026-11-24 audit: latent '
      + 'fail-open on exits 1/3); the remap above is implemented and '
      + 'stub-tested, not pilot-verified. Network, MCP and host UI '
      + 'actions stay outside coverage, and the host\'s own permission '
      + 'posture still applies. A host timeout/kill or disabled hooks '
      + 'mean no guarantee. Merge only this fragment: duplicating the '
      + 'ECC plugin hooks.json is prohibited.',
  };
}

function codexProposal() {
  return {
    surface: 'config.toml approval_policy',
    mergeTarget: '.codex/config.toml',
    gateKind: 'declarative',
    shell: null,
    fragment: 'approval_policy = "on-request"',
    note: 'Declarative only: routes tool calls through the host\'s own'
      + ' approval flow. It does not call `task gate`.',
  };
}

function nativeHookProposal(ctx, host, risk, shell) {
  const grammar = resolveExplicitShell(shell);
  const { files } = renderGateArtifacts({
    configRel: ctx.configPath,
    projectRoot: ctx.projectRoot,
    hosts: [host],
    shell: grammar,
    toolRisk: risk.enabled ? { minRisk: risk.minRisk } : null,
  });
  const mergeTarget = host === 'devin' ? '.devin/hooks.v1.json'
    : host === 'antigravity' ? '.agents/hooks.json'
    : '.opencode/plugins/scopegrain-gate.js';
  const artifact = files.find((f) => f.rel.endsWith(
    mergeTarget.split('/').pop()));
  const fragment = host === 'opencode'
    ? { path: mergeTarget, plugin: artifact.content }
    : JSON.parse(artifact.content);
  return {
    surface: host === 'opencode'
      ? 'OpenCode v2 project plugin permission.evaluate'
      : `${mergeTarget} PreToolUse command hook`,
    mergeTarget,
    gateKind: 'executable',
    // The plugin spawns node directly; the command hooks go through a shell.
    shell: host === 'opencode' ? null : shellKind(grammar),
    // Task 370: disclosed only where it can take effect (OpenCode). The
    // proposal stays installable only through explicit activation either way.
    ...(host === 'opencode' ? { toolRisk: risk } : {}),
    fragment,
    note: 'installable only through explicit `host activate --apply`; '
      + 'the bridge fails closed when it can run and gates '
      + (host === 'opencode'
        ? 'edit+exec-class tools (606: exec delegates to task gate '
          + 'edit+verify; reads ungated). '
        : 'edit-class tools only in this artifact; exec and '
          + 'SessionStart surfaces are declared not-wired for this host '
          + '(606, shell tool-name vocabulary unverified here). ')
      + 'Network, MCP and host UI actions are not intercepted; this is '
      + 'non-adversarial workflow control, not a sandbox.',
  };
}

// Whether the rendered gate artifacts are already installed at their
// project-local destinations, byte for byte. Deliberately conservative: a
// hand-merged shared config that diverges from the proposal reports as not
// installed instead of claiming a half-truth. Only full-file activation
// destinations are consulted; shared host config is never written by us.
function gateInstalled(ctx, host, shell, risk) {
  if (!GATE_HOSTS.includes(host)) return false;
  const { files, entries } = renderGateArtifacts({
    configRel: ctx.configPath, projectRoot: ctx.projectRoot, hosts: [host],
    shell: resolveExplicitShell(shell),
    ...(risk === undefined ? {}
      : { toolRisk: risk.enabled ? { minRisk: risk.minRisk } : null }),
  });
  if (entries.length === 0) return false;
  const sources = new Map(files.map((f) => [f.rel, f.content]));
  for (const entry of entries) {
    const source = sources.get(entry.source);
    if (!source || !entry.destination) return false;
    try {
      const abs = resolveInside(
        ctx.projectRoot, entry.destination, 'gate destination');
      const l = readFileLimited(abs, loadLimits().maxDocumentBytes);
      // Byte identity, not decoded text: invalid UTF-8 would decode to
      // U+FFFD and could equal a source containing U+FFFD.
      if (l.exceeded
        || !l.content.equals(Buffer.from(source, 'utf8'))) return false;
    } catch { return false; }
  }
  return true;
}

// A gate is only as honest as its surface. Devin/OpenCode/Antigravity use
// the generated native artifacts; claude/codex retain their older manual
// proposals; every other host remains documented-only with no fabrication.
// `gateKind` keeps an executable hook apart from a declarative host policy:
// only the first one actually asks `task gate` for a decision.
/**
 * @param {any} ctx
 * @param {{ host: string, toolRisk?: any, shell?: string }} options
 */
export function gateProposal(ctx, { host, toolRisk, shell }) {
  if (!KNOWN_HOSTS.includes(host)) {
    throw err('UNKNOWN_HOST',
      `unknown host '${host}'; known: ${KNOWN_HOSTS.join(', ')}`);
  }
  // Task 273: an explicit shell names the grammar mechanically; an
  // unrecognised name fails typed here instead of emitting a wrapper in
  // whichever grammar the rendering machine happens to use.
  if (shell !== undefined) resolveExplicitShell(shell);
  // Runtime hook declaration (606): what this host actually wires today,
  // with the degradation limits travelling beside it so no consumer can
  // present timeout/disable behaviour as a guarantee. `wired` flags, not
  // the tier label, govern coverage.
  const hookRuntime = runtimeHookSurface(host);
  const base = {
    host,
    channel: 'gate-proposal',
    installed: false,
    interceptsNativeTools: false,
    gateKind: null,
    shell: null,
    exitContract: GATE_EXIT,
    hookRuntime,
    coverage: {
      edit: hookRuntime.preToolUse.edit.wired ? 'task gate (edit)' : 'not-wired',
      exec: hookRuntime.preToolUse.exec.wired
        ? 'task gate (edit+verify)' : 'not-wired',
      read: 'ungated-by-design',
      host: 'ungated-by-design',
      sessionStart: hookRuntime.sessionStart.wired
        ? 'context-only (no permission decision)' : 'absent-or-unwired',
      postTool: 'record-only (never enforcement)',
    },
    degradation: hookRuntime.degradation,
    actionMapping: {
      'edit-class host tools (edit/write/patch-class)': 'edit',
      'exec-class host tools (bash/shell-class)':
        'edit+verify dual gate evaluation where wired (606); '
        + 'declared not-wired otherwise',
      'read-class host tools': 'ungated by design',
      'host-class tools (question/subagent/todo/skill/web)':
        'ungated by design; unknown/unclassified names fail closed',
      'network, MCP and host UI actions':
        'out of scope even with edit+exec coverage',
    },
  };
  if (!SURFACES.has(host)) {
    return {
      ...base,
      status: 'documented-only',
      reason: `no verified pre-action hook surface is documented for`
        + ` '${host}'; a native pilot remains required before any`
        + ` interception claim. No fragment emitted.`,
    };
  }
  const risk = host === 'opencode'
    ? resolveToolRisk({
      toolRisk, projectRoot: ctx.projectRoot, configRel: ctx.configPath,
    })
    : normalizeToolRisk(toolRisk);
  const proposal = host === 'claude' ? claudeProposal(ctx, shell)
    : host === 'codex' ? codexProposal()
    : nativeHookProposal(ctx, host, risk, shell);
  return {
    ...base,
    status: 'proposal',
    installed: gateInstalled(ctx, host, shell, risk),
    // The 0/1/2/3 exit contract belongs to command hooks. The OpenCode
    // plugin returns JSON decisions through permission.evaluate and never
    // sets a process exit code, so printing the contract there would be a
    // false claim about the installed surface.
    exitContract: host === 'opencode' ? null : GATE_EXIT,
    ...proposal,
    merge: 'owner installs or merges the proposal explicitly; the harness '
      + 'never writes shared host configuration without consent',
  };
}

// ---------------------------------------------------------------------------
// ECC hook profile matrix (task 604): the declarative translation of ECC hook
// profiles (off/minimal/standard/strict, --enable-hooks/--no-hooks) onto the
// Scopegrain model - a consented per-host edit-class gate, an owner-declared
// hooks policy and an explicit decision before any hook runtime could exist.
// The matrix is DATA (policy/ecc-hook-profiles.json) pinned to an ECC ref that
// is treated as untrusted content: this module never copies, installs or runs
// an ECC hook. `eccHookProjection` only derives what a profile would mean for
// one host; it cannot materialize anything until the owner consents through
// `host activate --gate-only --apply`. Scopegrain's OWN runtime hooks
// (606, edit+exec delegating in `task gate`) are a separate surface from
// this ECC profile projection: an ECC profile still installs no runtime,
// and `runtimeGate.installed` below keeps meaning exactly that.
// ---------------------------------------------------------------------------
const ECC_POLICY_REL = 'policy/ecc-hook-profiles.json';
export const ECC_HOOK_PROFILES = Object.freeze([
  'off', 'minimal', 'standard', 'strict',
]);
const ECC_CLASS_IDS = Object.freeze([
  'gate-edit-class', 'declarative-record', 'out-of-scope', 'future-runtime',
]);
const ECC_ACTIVATIONS = new Set(['consent', 'manual', 'documented-only']);
// Closed set of effects an ECC install control may have on Scopegrain: none
// of them enables anything. Consent is always a separate, explicit decision.
const ECC_INSTALL_EFFECTS = new Set([
  'confirm-intent-only', 'same-as-off', 'no-effect', 'profile-alias',
  'never-read',
]);
const ECC_GATE_KINDS = new Set([
  'hook-gate', 'hook-gate-bridge', 'hook-gate-manual',
  'declarative-approval-policy',
]);
// The six capability groups ECC discloses before its hook runtime is enabled
// (scripts/lib/install/hook-consent.js at the pinned ref).
const ECC_CAPABILITY_IDS = Object.freeze([
  'automatic-source-writes',
  'command-rewrite-and-process-control',
  'transcript-derived-llm-egress',
  'mcp-network-and-process-activity',
  'automatic-permission-gates',
  'session-observation-and-cost-records',
]);
const ECC_CONTROL_IDS = Object.freeze([
  '--enable-hooks', '--no-hooks', '--consent-hooks', '--hooks',
  '--claude-hooks', 'ECC_HOOKS_ENABLED', 'ECC_HOOK_PROFILE',
  'ECC_DISABLED_HOOKS',
]);
const ECC_SHA_RE = /^[0-9a-f]{40}$/;
const ECC_TASK_REF_RE = /^\d{3}$/;

function eccBad(message) {
  return err('POLICY_MALFORMED', `ECC hook profile matrix: ${message}`);
}

function eccObject(value, label, keys) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw eccBad(`${label} must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw eccBad(`${label} has unknown key '${key}'`);
  }
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) throw eccBad(`${label} is missing '${key}'`);
  }
}

function eccString(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw eccBad(`${label} must be a non-empty string`);
  }
  return value;
}

function eccStringList(value, label) {
  if (!Array.isArray(value) || value.length === 0
      || !value.every((v) => typeof v === 'string' && v.trim() !== '')
      || new Set(value).size !== value.length) {
    throw eccBad(`${label} must be unique non-empty strings`);
  }
  return value;
}

function eccCanonicalRel(value, label) {
  if (typeof value !== 'string') throw eccBad(`${label} must be a string`);
  try {
    toCanonicalRelative(value, label);
  } catch {
    throw eccBad(`${label} is not a canonical project-relative path: '${value}'`);
  }
  return value;
}

function validateEccHookProfileMatrix(doc) {
  eccObject(doc, 'matrix', ['schemaVersion', 'source', 'authority', 'classes',
    'runtimeGate', 'profiles', 'installControls', 'capabilities', 'hosts',
    'events']);
  if (doc.schemaVersion !== 1) throw eccBad('schemaVersion must be 1');

  // Provenance: the ECC ref is pinned, treated as untrusted content and never
  // executed. File paths stay canonical relative strings - they are labels of
  // what was read, never filesystem targets for Scopegrain to open.
  eccObject(doc.source, 'source',
    ['repo', 'ref', 'trust', 'execution', 'files', 'measured']);
  if (!/^https:\/\/[^\s]+$/.test(doc.source.repo)) {
    throw eccBad('source.repo must be an https URL');
  }
  if (!ECC_SHA_RE.test(doc.source.ref)) {
    throw eccBad('source.ref must be a 40-hex commit SHA pin');
  }
  if (doc.source.trust !== 'untrusted-content') {
    throw eccBad("source.trust must be 'untrusted-content'");
  }
  if (doc.source.execution !== 'never') {
    throw eccBad("source.execution must be 'never'");
  }
  eccStringList(doc.source.files, 'source.files');
  for (const rel of doc.source.files) eccCanonicalRel(rel, 'source.files entry');
  eccObject(doc.source.measured, 'source.measured',
    ['claudeCodeCommandHooks', 'cursorHookEvents', 'hookCapabilityGroups']);
  for (const [key, value] of Object.entries(doc.source.measured)) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw eccBad(`source.measured.${key} must be a positive integer`);
    }
  }
  if (doc.source.measured.hookCapabilityGroups !== ECC_CAPABILITY_IDS.length) {
    throw eccBad('source.measured.hookCapabilityGroups must match the '
      + `declared capability table (${ECC_CAPABILITY_IDS.length})`);
  }

  if (doc.authority !== 'scopegrain-decides-ecc-never-authorizes') {
    throw eccBad("authority must be 'scopegrain-decides-ecc-never-authorizes'");
  }

  eccObject(doc.classes, 'classes', ECC_CLASS_IDS);
  for (const id of ECC_CLASS_IDS) eccString(doc.classes[id], `classes.${id}`);

  // Runtime gate: an ECC hook runtime is a claim this harness never makes;
  // Scopegrain's own 606 runtime hooks are declared in hooks-policy.mjs,
  // not through this ECC matrix.
  eccObject(doc.runtimeGate, 'runtimeGate',
    ['installed', 'decision', 'requires', 'consentCommand', 'never']);
  if (doc.runtimeGate.installed !== false) {
    throw eccBad('runtimeGate.installed must be false: no ECC hook runtime '
      + 'may be installed through this matrix (Scopegrain\'s own 606 '
      + 'runtime hooks live in hooks-policy.mjs, never here)');
  }
  if (doc.runtimeGate.decision !== 'mandatory-before-materialization') {
    throw eccBad("runtimeGate.decision must be 'mandatory-before-materialization'");
  }
  const requires = eccStringList(doc.runtimeGate.requires, 'runtimeGate.requires');
  if (!requires.every((r) => ECC_TASK_REF_RE.test(r))) {
    throw eccBad('runtimeGate.requires entries must be three-digit task refs');
  }
  for (const id of ['605', '606']) {
    if (!requires.includes(id)) {
      throw eccBad(`runtimeGate.requires must include ${id}`);
    }
  }
  if (typeof doc.runtimeGate.consentCommand !== 'string'
      || !doc.runtimeGate.consentCommand.includes('--gate-only')
      || !doc.runtimeGate.consentCommand.includes('--apply')) {
    throw eccBad('runtimeGate.consentCommand must be the explicit '
      + 'host activate --gate-only --apply form');
  }
  eccStringList(doc.runtimeGate.never, 'runtimeGate.never');

  // Profiles: the ECC profile selects which ECC hooks run; it never selects
  // Scopegrain coverage (that is operation-limits.gateCoverage + 605) and it
  // never installs a runtime.
  eccObject(doc.profiles, 'profiles', ECC_HOOK_PROFILES);
  for (const name of ECC_HOOK_PROFILES) {
    const p = doc.profiles[name];
    eccObject(p, `profiles.${name}`, ['ecc', 'sg']);
    eccObject(p.ecc, `profiles.${name}.ecc`, ['hooksEnabled', 'profile']);
    if (typeof p.ecc.hooksEnabled !== 'boolean') {
      throw eccBad(`profiles.${name}.ecc.hooksEnabled must be boolean`);
    }
    if (!['minimal', 'standard', 'strict'].includes(p.ecc.profile)) {
      throw eccBad(`profiles.${name}.ecc.profile must be minimal|standard|strict`);
    }
    if (name === 'off' && p.ecc.hooksEnabled !== false) {
      throw eccBad('profiles.off.ecc.hooksEnabled must be false');
    }
    if (name !== 'off'
        && (p.ecc.hooksEnabled !== true || p.ecc.profile !== name)) {
      throw eccBad(`profiles.${name}.ecc must be enabled with profile '${name}'`);
    }
    eccObject(p.sg, `profiles.${name}.sg`,
      ['gate', 'consent', 'hooksPolicy', 'runtime', 'widens']);
    if (name === 'off' && p.sg.gate !== 'none') {
      throw eccBad('profiles.off must project no gate: no hooks, no gate');
    }
    if (!['none', 'edit-class'].includes(p.sg.gate)) {
      throw eccBad(`profiles.${name}.sg.gate must be none|edit-class`);
    }
    if (!['not-requested', 'required'].includes(p.sg.consent)) {
      throw eccBad(`profiles.${name}.sg.consent must be not-requested|required`);
    }
    if ((p.sg.gate === 'none') !== (p.sg.consent === 'not-requested')) {
      throw eccBad(`profiles.${name}.sg.consent must be required exactly when `
        + 'a gate is projected');
    }
    if (p.sg.hooksPolicy !== 'owner-declared-only') {
      throw eccBad(`profiles.${name}.sg.hooksPolicy must be owner-declared-only: `
        + 'an ECC profile never writes policy/hooks.json');
    }
    if (p.sg.runtime !== 'none') {
      throw eccBad(`profiles.${name}.sg.runtime must be none: no hook runtime `
        + 'exists (605/606)');
    }
    if (p.sg.widens !== false) {
      throw eccBad(`profiles.${name}.sg.widens must be false: an ECC profile `
        + 'never widens Scopegrain gate coverage');
    }
  }

  // Install controls: every effect is non-enabling by construction.
  eccObject(doc.installControls, 'installControls', ECC_CONTROL_IDS);
  for (const name of ECC_CONTROL_IDS) {
    const c = doc.installControls[name];
    eccObject(c, `installControls['${name}']`, ['ecc', 'sg', 'note']);
    eccString(c.ecc, `installControls['${name}'].ecc`);
    eccString(c.note, `installControls['${name}'].note`);
    if (!ECC_INSTALL_EFFECTS.has(c.sg)) {
      throw eccBad(`installControls['${name}'].sg must be one of `
        + `${[...ECC_INSTALL_EFFECTS].join('|')}`);
    }
  }
  if (doc.installControls['--enable-hooks'].sg !== 'confirm-intent-only') {
    throw eccBad("installControls['--enable-hooks'].sg must be "
      + "'confirm-intent-only': it never replaces the explicit consent");
  }
  if (doc.installControls['--no-hooks'].sg !== 'same-as-off') {
    throw eccBad("installControls['--no-hooks'].sg must be 'same-as-off'");
  }
  for (const env of ['ECC_HOOKS_ENABLED', 'ECC_HOOK_PROFILE',
    'ECC_DISABLED_HOOKS']) {
    if (doc.installControls[env].sg !== 'never-read') {
      throw eccBad(`installControls['${env}'].sg must be 'never-read'`);
    }
  }

  // Capability groups: exactly one may reach the SG gate, and it is the
  // permission-gate group; everything else is record or out of scope.
  eccObject(doc.capabilities, 'capabilities', ECC_CAPABILITY_IDS);
  let gatedCapabilities = 0;
  for (const id of ECC_CAPABILITY_IDS) {
    const c = doc.capabilities[id];
    eccObject(c, `capabilities.${id}`, ['sgClass', 'ownerTask', 'note']);
    if (!['gate-edit-class', 'declarative-record', 'out-of-scope']
      .includes(c.sgClass)) {
      throw eccBad(`capabilities.${id}.sgClass is not a closed class`);
    }
    if (c.ownerTask !== null
        && !(typeof c.ownerTask === 'string'
          && ECC_TASK_REF_RE.test(c.ownerTask))) {
      throw eccBad(`capabilities.${id}.ownerTask must be null or a task ref`);
    }
    eccString(c.note, `capabilities.${id}.note`);
    if (c.sgClass === 'gate-edit-class') gatedCapabilities += 1;
  }
  if (gatedCapabilities !== 1
      || doc.capabilities['automatic-permission-gates'].sgClass
        !== 'gate-edit-class') {
    throw eccBad('exactly the permission-gate capability group may map to '
      + 'the SG edit-class gate');
  }

  // Hosts: one closed row per known host. Consent activation is only where a
  // native pre-edit surface exists (GATE_HOSTS); manual proposals only where
  // gateProposal has a surface; everything else stays documented-only.
  eccObject(doc.hosts, 'hosts', KNOWN_HOSTS);
  for (const host of KNOWN_HOSTS) {
    const h = doc.hosts[host];
    eccObject(h, `hosts.${host}`,
      ['gateArtifacts', 'destinations', 'activation', 'command']);
    if (!Array.isArray(h.gateArtifacts)
        || !h.gateArtifacts.every((k) => ECC_GATE_KINDS.has(k))
        || new Set(h.gateArtifacts).size !== h.gateArtifacts.length) {
      throw eccBad(`hosts.${host}.gateArtifacts must be unique known kinds`);
    }
    if (h.destinations === null || typeof h.destinations !== 'object'
        || Array.isArray(h.destinations)) {
      throw eccBad(`hosts.${host}.destinations must be an object`);
    }
    for (const [key, rel] of Object.entries(h.destinations)) {
      if (!['bridge', 'config'].includes(key)) {
        throw eccBad(`hosts.${host}.destinations has unknown key '${key}'`);
      }
      eccCanonicalRel(rel, `hosts.${host}.destinations.${key}`);
    }
    if (!ECC_ACTIVATIONS.has(h.activation)) {
      throw eccBad(`hosts.${host}.activation must be `
        + `${[...ECC_ACTIVATIONS].join('|')}`);
    }
    if (h.activation === 'consent') {
      if (!h.gateArtifacts.includes('hook-gate')
          || !h.gateArtifacts.includes('hook-gate-bridge')
          || h.destinations.bridge === undefined
          || h.destinations.config === undefined) {
        throw eccBad(`hosts.${host} must declare the gate, its bridge and both `
          + 'destinations');
      }
      if (typeof h.command !== 'string' || !h.command.includes('--gate-only')
          || !h.command.includes('--apply')) {
        throw eccBad(`hosts.${host}.command must be the explicit `
          + 'host activate --gate-only --apply form');
      }
    } else if (h.activation === 'manual') {
      if (h.gateArtifacts.length === 0) {
        throw eccBad(`hosts.${host} manual proposal must declare an artifact`);
      }
      if (typeof h.command !== 'string' || !h.command.includes('host gate')) {
        throw eccBad(`hosts.${host}.command must be a host gate proposal`);
      }
    } else if (h.gateArtifacts.length !== 0
        || Object.keys(h.destinations).length !== 0 || h.command !== null) {
      throw eccBad(`hosts.${host} documented-only row must declare nothing`);
    }
  }
  const consentHosts = KNOWN_HOSTS.filter(
    (host) => doc.hosts[host].activation === 'consent');
  if (consentHosts.length !== GATE_HOSTS.length
      || !GATE_HOSTS.every((host) => consentHosts.includes(host))) {
    throw eccBad('consent activation must cover exactly the gate hosts: '
      + GATE_HOSTS.join(', '));
  }
  for (const host of [...SURFACES].filter((h) => !GATE_HOSTS.includes(h))) {
    if (doc.hosts[host].activation !== 'manual') {
      throw eccBad(`hosts.${host} must stay a manual proposal`);
    }
  }
  for (const host of KNOWN_HOSTS) {
    if (!GATE_HOSTS.includes(host) && !SURFACES.has(host)
        && doc.hosts[host].activation !== 'documented-only') {
      throw eccBad(`hosts.${host} must stay documented-only: no verified `
        + 'pre-action surface');
    }
  }

  // Events: every ECC hook event is classified, counts match the measured
  // totals, and only the edit-class pre-tool event reaches the SG gate.
  eccObject(doc.events, 'events', ['claudeCode', 'cursor']);
  const gateEvents = [];
  for (const group of ['claudeCode', 'cursor']) {
    const g = doc.events[group];
    eccObject(g, `events.${group}`, ['posture', 'events']);
    eccString(g.posture, `events.${group}.posture`);
    if (g.events === null || typeof g.events !== 'object'
        || Array.isArray(g.events) || Object.keys(g.events).length === 0) {
      throw eccBad(`events.${group}.events must be a non-empty object`);
    }
    let total = 0;
    for (const [name, e] of Object.entries(g.events)) {
      eccObject(e, `events.${group}.${name}`,
        ['entries', 'class', 'sgCounterpart']);
      if (!Number.isSafeInteger(e.entries) || e.entries <= 0) {
        throw eccBad(`events.${group}.${name}.entries must be a positive integer`);
      }
      if (!ECC_CLASS_IDS.includes(e.class)) {
        throw eccBad(`events.${group}.${name}.class is not a closed class`);
      }
      if (e.class === 'future-runtime') {
        throw eccBad(`events.${group}.${name}: future-runtime is reserved until `
          + '605/606 decide');
      }
      eccString(e.sgCounterpart, `events.${group}.${name}.sgCounterpart`);
      if (e.class === 'gate-edit-class') gateEvents.push(`${group}.${name}`);
      total += e.entries;
    }
    const measured = group === 'claudeCode'
      ? doc.source.measured.claudeCodeCommandHooks
      : doc.source.measured.cursorHookEvents;
    if (total !== measured) {
      throw eccBad(`events.${group} declares ${total} entries but `
        + `source.measured says ${measured}`);
    }
  }
  if (gateEvents.length !== 1 || gateEvents[0] !== 'claudeCode.PreToolUse') {
    throw eccBad('only the PreToolUse edit-class event may map to the SG gate');
  }
}

export function loadEccHookProfileMatrix({ installRoot = INSTALL_ROOT } = {}) {
  const abs = resolveInside(installRoot, ECC_POLICY_REL,
    'ECC hook profile matrix');
  const st = lstatOrNull(abs);
  if (!st || st.isSymbolicLink() || !st.isFile()) {
    throw err('POLICY_MALFORMED', `${ECC_POLICY_REL} missing`);
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('POLICY_MALFORMED', `${ECC_POLICY_REL} exceeds document limit`);
  }
  const text = decodeHostText(
    limited.content, 'POLICY_MALFORMED', 'ECC hook profile matrix');
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    throw err('POLICY_MALFORMED', `${ECC_POLICY_REL} is not valid JSON`);
  }
  validateEccHookProfileMatrix(doc);
  return doc;
}

// Derives what one ECC profile means for one host. `consent` is the owner's
// explicit decision and defaults to false: nothing is ever inferred from the
// ECC profile, the ECC flags or the presence of ECC hooks on disk. Even with
// consent, the ECC `runtime.installed` stays false — an ECC profile never
// installs a runtime (Scopegrain's own 606 hooks are separate) — and a host
// whose activation is manual or documented-only never materializes a gate
// through this projection.
/**
 * @param {{profile?: string, host?: string, consent?: boolean, installRoot?: string}} [options]
 */
export function eccHookProjection({
  profile, host, consent = false, installRoot = INSTALL_ROOT,
} = {}) {
  const matrix = loadEccHookProfileMatrix({ installRoot });
  if (typeof profile !== 'string' || !Object.hasOwn(matrix.profiles, profile)) {
    throw err('INVALID_VALUE', `unknown ECC hook profile '${String(profile)}'; `
      + `known: ${ECC_HOOK_PROFILES.join(', ')}`);
  }
  if (typeof host !== 'string' || !KNOWN_HOSTS.includes(host)
      || !Object.hasOwn(matrix.hosts, host)) {
    throw err('UNKNOWN_HOST',
      `unknown host '${String(host)}'; known: ${KNOWN_HOSTS.join(', ')}`);
  }
  if (typeof consent !== 'boolean') {
    throw err('INVALID_VALUE',
      'consent must be boolean: an explicit owner decision, never inferred');
  }
  const posture = matrix.profiles[profile].sg;
  const hostRow = matrix.hosts[host];
  const materializes = consent && posture.gate === 'edit-class'
    && hostRow.activation === 'consent';
  return {
    profile,
    host,
    consent: consent ? 'granted' : 'not-granted',
    gate: posture.gate,
    coverage: loadLimits({ policyDir: path.join(installRoot, 'policy') })
      .gateCoverage ?? GATE_COVERAGE_DEFAULT,
    activation: hostRow.activation,
    artifacts: posture.gate === 'none' ? [] : [...hostRow.gateArtifacts],
    destinations: materializes ? { ...hostRow.destinations } : {},
    materializes,
    runtime: { installed: false, requires: [...matrix.runtimeGate.requires] },
    authority: 'scopegrain',
  };
}
