// SPDX-License-Identifier: Apache-2.0
// Opt-in, bounded MCP invocation log for the surface-usage report.
//
// Why this exists: neither journal events nor worklog entries carry an
// origin surface, so a real MCP call leaves no distinguishable trace and
// `metrics --usage` always reported `mcp.usedCount=0` even after dozens of
// MCP tool calls. This module adds the smallest honest signal: when the
// scopegrain MCP server process runs with SCOPEGRAIN_MCP_USAGE_LOG=1, every
// handled tool call appends one payload-free line (timestamp + tool name)
// to <paths.state>/cache/mcp-usage.jsonl.
//
// Bounds and privacy contract:
// - opt-in only (env flag); without it no file is read or written;
// - payload-free: no arguments, result, path, task or identifier is stored;
// - bounded: at most MCP_USAGE_LOG_MAX_LINES lines and
//   MCP_USAGE_LOG_MAX_BYTES bytes; older lines are trimmed on append;
// - best-effort: write failures never affect the tool result (the server
//   wrapper catches them and degrades to no signal);
// - direct in-process createMCPTools handler probes bypass the server
//   wrapper, so they are not counted; only server-handled MCP requests are.
// - it records invocation counts only: no durations, no tokens. LLM token
//   consumption per task is not observable by the harness and is never
//   invented here.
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

export const MCP_USAGE_LOG_ENV = 'SCOPEGRAIN_MCP_USAGE_LOG';
export const MCP_USAGE_LOG_SIGNAL = 'mcp-usage-log';
export const MCP_USAGE_LOG_MAX_LINES = 2000;
export const MCP_USAGE_LOG_MAX_BYTES = 256 * 1024;
const MAX_LINE_BYTES = 512;

// Tool names are registered identifiers (e.g. scopegrain_context). The
// safe grammar keeps the log payload-free and prevents newline injection.
const SAFE_TOOL_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

export function isMcpUsageLogEnabled(env = process.env) {
  if (env === null || typeof env !== 'object') return false;
  const raw = env[MCP_USAGE_LOG_ENV];
  if (typeof raw !== 'string') return false;
  const value = raw.trim().toLowerCase();
  return value === '1' || value === 'true' || value === 'on';
}

export function mcpUsageLogRel(ctx) {
  return `${ctx.config.paths.state}/cache/mcp-usage.jsonl`;
}

function logPathAbs(ctx) {
  const op = resolveOperationalForContext(ctx);
  return { op, abs: resolveInside(op.rootAbs, mcpUsageLogRel(ctx),
    'MCP usage log') };
}

function validateToolName(toolName) {
  if (typeof toolName !== 'string' || !SAFE_TOOL_RE.test(toolName)) {
    throw err('INVALID_ARGS',
      'MCP usage log tool name must be an identifier');
  }
  return toolName;
}

function resolveNow(now) {
  const raw = now === undefined ? new Date() : now;
  const ts = raw instanceof Date ? raw.getTime() : Date.parse(raw);
  if (!Number.isFinite(ts)) {
    throw err('INVALID_ARGS', 'now must be a valid date');
  }
  return new Date(ts).toISOString();
}

function buildLine(toolName, now) {
  const record = {
    schemaVersion: 1,
    at: resolveNow(now),
    tool: validateToolName(toolName),
  };
  const line = `${JSON.stringify(record)}\n`;
  if (Buffer.byteLength(line, 'utf8') > MAX_LINE_BYTES) {
    throw err('INVALID_ARGS', 'MCP usage log entry exceeds line limit');
  }
  return line;
}

function resolveBounds({ maxLines, maxBytes }) {
  const lines = maxLines === undefined ? MCP_USAGE_LOG_MAX_LINES : maxLines;
  const bytes = maxBytes === undefined ? MCP_USAGE_LOG_MAX_BYTES : maxBytes;
  if (!Number.isSafeInteger(lines) || lines < 1) {
    throw err('INVALID_ARGS', 'maxLines must be a positive integer');
  }
  if (!Number.isSafeInteger(bytes) || bytes < MAX_LINE_BYTES) {
    throw err('INVALID_ARGS', 'maxBytes must cover one log line');
  }
  return { lines, bytes };
}

// Read the current segment (single bounded file). Returns raw text and
// whether an older prefix was cut; malformed UTF-8 or a non-regular file
// degrades to an explicit status instead of throwing.
function readLogText(abs) {
  const st = lstatOrNull(abs);
  if (!st) return { status: 'absent', text: '', truncated: false };
  if (st.isSymbolicLink() || !st.isFile()) {
    return { status: 'unavailable', reason: 'not-regular-file',
      text: '', truncated: false };
  }
  const size = Number(st.size);
  if (size <= 0) return { status: 'ok', text: '', truncated: false };
  if (size <= MCP_USAGE_LOG_MAX_BYTES) {
    const limited = readFileLimited(abs, MCP_USAGE_LOG_MAX_BYTES);
    if (limited.exceeded) {
      return { status: 'unavailable', reason: 'changed-during-read',
        text: '', truncated: false };
    }
    try {
      return {
        status: 'ok',
        text: decodeUtf8Strict(limited.content, 'MCP_USAGE_LOG_MALFORMED',
          'MCP usage log'),
        truncated: false,
      };
    } catch {
      return { status: 'unavailable', reason: 'malformed-utf8',
        text: '', truncated: false };
    }
  }
  // Oversized file written outside the bounded writer: read the newest
  // window only and drop a leading partial line.
  const window = MCP_USAGE_LOG_MAX_BYTES;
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
        text: decodeUtf8Strict(slice, 'MCP_USAGE_LOG_MALFORMED',
          'MCP usage log'),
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
  let record;
  try {
    record = JSON.parse(line);
  } catch {
    return null;
  }
  if (record === null || typeof record !== 'object' || Array.isArray(record)
      || record.schemaVersion !== 1
      || typeof record.at !== 'string'
      || typeof record.tool !== 'string'
      || !SAFE_TOOL_RE.test(record.tool)) {
    return null;
  }
  const ts = Date.parse(record.at);
  if (!Number.isFinite(ts)) return null;
  return { at: new Date(ts).toISOString(), tool: record.tool };
}

// Bounded reader for the surface-usage report. Never throws on imperfect
// stored state: absent/unavailable states are declared explicitly so a
// report stays readable and zero MCP rows are never misread.
export function readMcpUsageLog(ctx) {
  const rel = mcpUsageLogRel(ctx);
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
  const dropped = lines.length > MCP_USAGE_LOG_MAX_LINES
    ? lines.length - MCP_USAGE_LOG_MAX_LINES : 0;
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

// Keep the newest lines fitting BOTH declared bounds (exact byte check
// over serialized lines including newline).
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
  const limited = readFileLimited(abs, bounds.bytes + MAX_LINE_BYTES);
  if (limited.exceeded) return [];
  let text;
  try {
    text = decodeUtf8Strict(limited.content, 'MCP_USAGE_LOG_MALFORMED',
      'MCP usage log');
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

// Append one invocation record under the declared bounds. Throws on
// invalid inputs or write failures; the server-facing wrapper below
// catches so tool handling is never affected.
/**
 * @param {any} ctx
 * @param {string} toolName
 * @param {{ now?: any, maxLines?: number, maxBytes?: number }} [options]
 */
export function appendMcpUsageRecord(ctx, toolName,
    { now, maxLines, maxBytes } = {}) {
  const bounds = resolveBounds({ maxLines, maxBytes });
  const line = buildLine(toolName, now);
  const { op, abs } = logPathAbs(ctx);
  assertOperationalWritable(op, 'MCP usage log');
  const existing = lstatOrNull(abs);
  if (existing && (existing.isSymbolicLink() || !existing.isFile())) {
    throw err('MCP_USAGE_LOG_MALFORMED',
      'MCP usage log exists and is not a regular file');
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

// Best-effort server-facing entry point: returns true when a record was
// written, false when opt-in is off or any failure occurred. Never throws.
/**
 * @param {any} ctx
 * @param {string} toolName
 * @param {{ env?: any, now?: any, maxLines?: number,
 *   maxBytes?: number }} [options]
 */
export function recordMcpToolUse(ctx, toolName, options = {}) {
  try {
    const env = options.env === undefined ? process.env : options.env;
    if (!isMcpUsageLogEnabled(env)) return false;
    appendMcpUsageRecord(ctx, toolName, options);
    return true;
  } catch {
    return false;
  }
}
