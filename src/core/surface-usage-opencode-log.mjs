// SPDX-License-Identifier: Apache-2.0
// Opt-in, bounded OpenCode host telemetry log for the surface-usage report.
//
// Why this exists: the MCP invocation log receives events from the MCP
// server process only; it cannot see native host tool calls, tool duration,
// active-task context or the size of the prompt context a host session sends
// to the model. The project-local OpenCode plugin records those bounded
// facts locally when SCOPEGRAIN_OPENCODE_USAGE_LOG=1 is set in the OpenCode
// process and `metrics --usage` attributes them.
//
// Bounds and privacy contract:
// - opt-in only in the writer (env flag); without it the plugin registers no
//   telemetry hooks and writes nothing. The reader always reports the log
//   status so absence is explicit;
// - payload-free: no prompt, message, system text, tool input/result,
//   command, path, secret or session/user identifier is stored. The only
//   values are timestamps, closed classification names (mcp|cli|native),
//   bounded tool names, active task UUID (or null), duration in ms and
//   context size in bytes;
// - bounded: at most OPENCODE_USAGE_LOG_MAX_LINES lines and
//   OPENCODE_USAGE_LOG_MAX_BYTES bytes, line length at most
//   OPENCODE_USAGE_MAX_LINE_BYTES; oldest lines are trimmed on append;
// - best-effort: the plugin catches every failure so telemetry never blocks
//   the gate or a tool call; malformed/forged lines are counted and ignored;
// - durations are observed wall-clock ms between execute.before/after (never
//   clamped silently: values outside [0, 24h] are rejected); contextBytes is
//   the UTF-8 byte size of the system/messages/tools data observed in the
//   session context hook, not a token count. LLM token usage remains in the
//   host session store and is never read, inferred or invented here.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { err } from './errors.mjs';
import {
  decodeUtf8Strict, lstatOrNull, readFileLimited, renameSyncWithRetry,
} from './fsx.mjs';
import {
  assertOperationalWritable, resolveInside, resolveOperationalForContext,
} from './paths.mjs';

export const OPENCODE_USAGE_LOG_ENV = 'SCOPEGRAIN_OPENCODE_USAGE_LOG';
export const OPENCODE_USAGE_LOG_SIGNAL = 'opencode-usage-log';
export const OPENCODE_USAGE_LOG_MAX_LINES = 2000;
export const OPENCODE_USAGE_LOG_MAX_BYTES = 256 * 1024;
export const OPENCODE_USAGE_MAX_LINE_BYTES = 512;
export const OPENCODE_USAGE_MAX_DURATION_MS = 24 * 60 * 60 * 1000;
export const OPENCODE_USAGE_MAX_CONTEXT_BYTES = 64 * 1024 * 1024;
export const OPENCODE_USAGE_SURFACES = Object.freeze(['mcp', 'cli', 'native']);
export const OPENCODE_USAGE_KINDS = Object.freeze(['tool', 'context']);
const SURFACE_SET = new Set(OPENCODE_USAGE_SURFACES);
const KIND_SET = new Set(OPENCODE_USAGE_KINDS);

// Bounded names: identifiers (MCP/native tools) or a CLI verb phrase of at
// most two space-separated tokens. No newlines, control characters or
// payload-like free text can pass this grammar.
const SAFE_NAME_RE =
  /^[A-Za-z0-9_.:-]{1,128}(?: [A-Za-z0-9_.:-]{1,64})?$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isOpenCodeUsageLogEnabled(env = process.env) {
  if (env === null || typeof env !== 'object') return false;
  const raw = env[OPENCODE_USAGE_LOG_ENV];
  if (typeof raw !== 'string') return false;
  const value = raw.trim().toLowerCase();
  return value === '1' || value === 'true' || value === 'on';
}

export function opencodeUsageLogRel(ctx) {
  return `${ctx.config.paths.state}/cache/opencode-usage.jsonl`;
}

function logPathAbs(ctx) {
  const op = resolveOperationalForContext(ctx);
  return { op, abs: resolveInside(op.rootAbs, opencodeUsageLogRel(ctx),
    'OpenCode usage log') };
}

function validateName(name) {
  if (typeof name !== 'string' || !SAFE_NAME_RE.test(name)) {
    throw err('INVALID_ARGS',
      'OpenCode usage tool name must be a bounded identifier or CLI verb');
  }
  return name;
}

function validateTask(task) {
  if (task === undefined || task === null) return null;
  if (typeof task !== 'string' || !UUID_RE.test(task)) {
    throw err('INVALID_ARGS',
      'OpenCode usage task must be a UUID or null');
  }
  return task.toLowerCase();
}

function resolveNow(now) {
  const raw = now === undefined ? new Date() : now;
  const ts = raw instanceof Date ? raw.getTime() : Date.parse(raw);
  if (!Number.isFinite(ts)) {
    throw err('INVALID_ARGS', 'now must be a valid date');
  }
  return new Date(ts).toISOString();
}

function validateDuration(value) {
  if (!Number.isSafeInteger(value) || value < 0
    || value > OPENCODE_USAGE_MAX_DURATION_MS) {
    throw err('INVALID_ARGS',
      'durationMs must be an integer within [0, 24h]');
  }
  return value;
}

function validateContextBytes(value) {
  if (!Number.isSafeInteger(value) || value < 0
    || value > OPENCODE_USAGE_MAX_CONTEXT_BYTES) {
    throw err('INVALID_ARGS',
      'contextBytes must be an integer within the declared bound');
  }
  return value;
}

function buildLine(record, now) {
  if (record === null || typeof record !== 'object'
    || Array.isArray(record)) {
    throw err('INVALID_ARGS', 'OpenCode usage record must be an object');
  }
  const at = resolveNow(now);
  const kind = record.kind;
  if (!KIND_SET.has(kind)) {
    throw err('INVALID_ARGS',
      'OpenCode usage kind must be tool or context');
  }
  const allowed = kind === 'tool'
    ? new Set(['kind', 'surface', 'tool', 'task', 'durationMs'])
    : new Set(['kind', 'task', 'contextBytes']);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      throw err('INVALID_ARGS',
        `OpenCode usage record has unexpected key '${key}'`);
    }
  }
  const task = validateTask(record.task);
  let built;
  if (kind === 'tool') {
    if (!SURFACE_SET.has(record.surface)) {
      throw err('INVALID_ARGS',
        'OpenCode usage surface must be mcp, cli or native');
    }
    const tool = validateName(record.tool);
    built = {
      schemaVersion: 1, at, kind, surface: record.surface, tool, task,
    };
    if (record.durationMs !== undefined) {
      built.durationMs = validateDuration(record.durationMs);
    }
  } else {
    built = {
      schemaVersion: 1, at, kind, task,
      contextBytes: validateContextBytes(record.contextBytes),
    };
  }
  const line = `${JSON.stringify(built)}\n`;
  if (Buffer.byteLength(line, 'utf8') > OPENCODE_USAGE_MAX_LINE_BYTES) {
    throw err('INVALID_ARGS',
      'OpenCode usage log entry exceeds line limit');
  }
  return line;
}

function resolveBounds({ maxLines, maxBytes }) {
  const lines = maxLines === undefined
    ? OPENCODE_USAGE_LOG_MAX_LINES : maxLines;
  const bytes = maxBytes === undefined
    ? OPENCODE_USAGE_LOG_MAX_BYTES : maxBytes;
  if (!Number.isSafeInteger(lines) || lines < 1) {
    throw err('INVALID_ARGS', 'maxLines must be a positive integer');
  }
  if (!Number.isSafeInteger(bytes)
    || bytes < OPENCODE_USAGE_MAX_LINE_BYTES) {
    throw err('INVALID_ARGS', 'maxBytes must cover one log line');
  }
  return { lines, bytes };
}

function readLogText(abs) {
  const st = lstatOrNull(abs);
  if (!st) return { status: 'absent', text: '', truncated: false };
  if (st.isSymbolicLink() || !st.isFile()) {
    return { status: 'unavailable', reason: 'not-regular-file',
      text: '', truncated: false };
  }
  const size = Number(st.size);
  if (size <= 0) return { status: 'ok', text: '', truncated: false };
  if (size <= OPENCODE_USAGE_LOG_MAX_BYTES) {
    const limited = readFileLimited(abs, OPENCODE_USAGE_LOG_MAX_BYTES);
    if (limited.exceeded) {
      return { status: 'unavailable', reason: 'changed-during-read',
        text: '', truncated: false };
    }
    try {
      return {
        status: 'ok',
        text: decodeUtf8Strict(limited.content,
          'OPENCODE_USAGE_LOG_MALFORMED', 'OpenCode usage log'),
        truncated: false,
      };
    } catch {
      return { status: 'unavailable', reason: 'malformed-utf8',
        text: '', truncated: false };
    }
  }
  const window = OPENCODE_USAGE_LOG_MAX_BYTES;
  const start = size - window;
  const fd = fs.openSync(abs, 'r');
  try {
    const buf = Buffer.alloc(window);
    let offset = 0;
    while (offset < window) {
      const count = fs.readSync(fd, buf, offset, window - offset,
        start + offset);
      if (count <= 0) {
        return { status: 'unavailable', reason: 'changed-during-read',
          text: '', truncated: false };
      }
      offset += count;
    }
    const nl = buf.indexOf(0x0a);
    const slice = nl === -1 ? Buffer.alloc(0) : buf.subarray(nl + 1);
    try {
      return {
        status: 'ok',
        text: decodeUtf8Strict(slice, 'OPENCODE_USAGE_LOG_MALFORMED',
          'OpenCode usage log'),
        truncated: true,
      };
    } catch {
      return { status: 'unavailable', reason: 'malformed-utf8',
        text: '', truncated: false };
    }
  } finally {
    fs.closeSync(fd);
  }
}

function parseRecord(line) {
  let raw;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)
    || raw.schemaVersion !== 1
    || typeof raw.at !== 'string') {
    return null;
  }
  const ts = Date.parse(raw.at);
  if (!Number.isFinite(ts)) return null;
  if (!KIND_SET.has(raw.kind)) return null;
  const allowed = raw.kind === 'tool'
    ? new Set(['schemaVersion', 'at', 'kind', 'surface', 'tool', 'task',
      'durationMs'])
    : new Set(['schemaVersion', 'at', 'kind', 'task', 'contextBytes']);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) return null;
  }
  let task;
  try {
    task = validateTask(raw.task);
  } catch {
    return null;
  }
  const at = new Date(ts).toISOString();
  if (raw.kind === 'tool') {
    if (!SURFACE_SET.has(raw.surface)) return null;
    if (typeof raw.tool !== 'string' || !SAFE_NAME_RE.test(raw.tool)) {
      return null;
    }
    const record = {
      at, kind: 'tool', surface: raw.surface, tool: raw.tool, task,
    };
    if (raw.durationMs !== undefined) {
      try {
        record.durationMs = validateDuration(raw.durationMs);
      } catch {
        return null;
      }
    }
    return record;
  }
  let contextBytes;
  try {
    contextBytes = validateContextBytes(raw.contextBytes);
  } catch {
    return null;
  }
  return { at, kind: 'context', task, contextBytes };
}

// Bounded reader for the surface-usage report. Never throws on imperfect
// stored state: absent/unavailable states are declared explicitly so a
// report stays readable and zero rows are never misread.
export function readOpenCodeUsageLog(ctx) {
  const rel = opencodeUsageLogRel(ctx);
  let absInfo;
  try {
    absInfo = logPathAbs(ctx);
  } catch (e) {
    return {
      status: 'unavailable', reason: e?.code ?? 'INTERNAL', path: rel,
      entries: [], malformed: 0, truncated: false,
    };
  }
  const read = readLogText(absInfo.abs);
  if (read.status !== 'ok') {
    return {
      status: read.status,
      ...(read.reason ? { reason: read.reason } : {}),
      path: rel, entries: [], malformed: 0, truncated: read.truncated,
    };
  }
  const lines = read.text.split('\n').filter((l) => l.trim() !== '');
  const dropped = lines.length > OPENCODE_USAGE_LOG_MAX_LINES
    ? lines.length - OPENCODE_USAGE_LOG_MAX_LINES : 0;
  const kept = dropped > 0 ? lines.slice(dropped) : lines;
  const entries = [];
  let malformed = 0;
  for (const line of kept) {
    const record = parseRecord(line);
    if (record === null) {
      malformed += 1;
      continue;
    }
    entries.push(record);
  }
  return {
    status: 'ok',
    path: rel,
    entries,
    malformed,
    truncated: read.truncated || dropped > 0,
  };
}

function keepWithinBounds(lines, bounds) {
  const kept = [];
  let bytes = 0;
  for (let i = lines.length - 1; i >= 0 && kept.length < bounds.lines;
    i -= 1) {
    const size = Buffer.byteLength(`${lines[i]}\n`, 'utf8');
    if (bytes + size > bounds.bytes) break;
    bytes += size;
    kept.push(lines[i]);
  }
  return kept.reverse();
}

function readExistingLines(abs, bounds) {
  const limited = readFileLimited(abs,
    bounds.bytes + OPENCODE_USAGE_MAX_LINE_BYTES);
  if (limited.exceeded) return [];
  let text;
  try {
    text = decodeUtf8Strict(limited.content,
      'OPENCODE_USAGE_LOG_MALFORMED', 'OpenCode usage log');
  } catch {
    return [];
  }
  return text.split('\n').filter((l) => l.trim() !== '');
}

function writeCompacted(abs, lines) {
  const tmp = `${abs}.tmp-${crypto.randomBytes(8).toString('hex')}`;
  try {
    fs.writeFileSync(tmp, lines.length === 0 ? '' : `${lines.join('\n')}\n`,
      { encoding: 'utf8', flag: 'wx' });
    renameSyncWithRetry(tmp, abs);
  } finally {
    try { if (lstatOrNull(tmp)) fs.unlinkSync(tmp); } catch { /* noop */ }
  }
}

// Append one record under the declared bounds. Throws on invalid inputs or
// write failures; the best-effort wrapper below catches so callers never
// fail because telemetry failed.
/**
 * @param {any} ctx
 * @param {any} record
 * @param {{ now?: any, maxLines?: number, maxBytes?: number }} [options]
 */
export function appendOpenCodeUsageRecord(ctx, record,
    { now, maxLines, maxBytes } = {}) {
  const bounds = resolveBounds({ maxLines, maxBytes });
  const line = buildLine(record, now);
  const { op, abs } = logPathAbs(ctx);
  assertOperationalWritable(op, 'OpenCode usage log');
  const existing = lstatOrNull(abs);
  if (existing && (existing.isSymbolicLink() || !existing.isFile())) {
    throw err('OPENCODE_USAGE_LOG_MALFORMED',
      'OpenCode usage log exists and is not a regular file');
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  if (!existing) {
    fs.appendFileSync(abs, line, { encoding: 'utf8' });
    return;
  }
  const lines = readExistingLines(abs, bounds);
  const next = [...lines, line.replace(/\n$/u, '')];
  if (next.length <= bounds.lines
      && Buffer.byteLength(`${next.join('\n')}\n`, 'utf8') <= bounds.bytes) {
    fs.appendFileSync(abs, line, { encoding: 'utf8' });
    return;
  }
  writeCompacted(abs, keepWithinBounds(next, bounds));
}

// Best-effort entry point: returns true when a record was written, false
// when opt-in is off or any failure occurred. Never throws.
/**
 * @param {any} ctx
 * @param {any} record
 * @param {{ env?: any, now?: any, maxLines?: number,
 *   maxBytes?: number }} [options]
 */
export function recordOpenCodeUsageEvent(ctx, record, options = {}) {
  try {
    const env = options.env === undefined ? process.env : options.env;
    if (!isOpenCodeUsageLogEnabled(env)) return false;
    appendOpenCodeUsageRecord(ctx, record, options);
    return true;
  } catch {
    return false;
  }
}
