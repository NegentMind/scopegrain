// SPDX-License-Identifier: Apache-2.0
// OpenCode executor for the continuity benchmark. One invocation is ONE
// SEGMENT of a multi-session run: the CLI starts a fresh session, so nothing
// survives between segments except what the agent wrote to the workspace
// (.scopegrain state in the harness arm, plain files in the baseline arm).
//
// The session, version and token classification are v1's executor contract
// (eval/benchmarks/v1/executors/opencode.mjs): this file imports resolveBin,
// buildArgs and classify instead of restating them, and adds only the
// rework accounting the continuity question needs - repeated reads and
// rewrites of the same path, extracted from the CLI's tool_use events.
//
// Rework is an observation of the NDJSON stream, never a success claim:
// the runner still decides success from acceptance and protected files.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_MODEL, buildArgs, classify, resolveBin,
} from '../../v1/executors/opencode.mjs';

// Tools whose calls read existing material / write material. Anything else
// (bash, mcp calls, ...) is counted as a tool call but not as rework.
export const READ_TOOLS = new Set(['read', 'grep', 'glob', 'list']);
export const WRITE_TOOLS = new Set(['write', 'edit', 'multiedit', 'patch', 'apply_patch']);

export function normalizePath(value) {
  return String(value).replace(/\\/g, '/').replace(/^\.\//, '');
}

export function toolOperation(tool) {
  if (READ_TOOLS.has(tool)) return 'read';
  if (WRITE_TOOLS.has(tool)) return 'write';
  return 'other';
}

function asObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value : null;
}

// One tool_use event -> { tool, path }. The shape is read defensively across
// the CLI versions we have seen (part.tool/part.input, part.args, state input)
// and a call without a usable path stays unattributed instead of guessed.
export function extractToolCall(event) {
  if (!event || event.type !== 'tool_use') return null;
  const part = asObject(event.part) ?? asObject(event);
  const state = asObject(part.state);
  const tool = part.tool ?? part.name ?? state?.tool ?? null;
  const input = asObject(part.input) ?? asObject(part.args)
    ?? asObject(state?.input) ?? null;
  const rawPath = input?.filePath ?? input?.file_path ?? input?.path
    ?? input?.file ?? input?.filename ?? null;
  return {
    tool: typeof tool === 'string' ? tool : null,
    path: typeof rawPath === 'string' && rawPath.trim() !== ''
      ? normalizePath(rawPath.trim()) : null,
  };
}

// Second pass over the same NDJSON v1 already parses for iterations/tokens.
export function parseToolEvents(stdout) {
  const calls = [];
  let toolEvents = 0;
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    let event;
    try {
      event = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const call = extractToolCall(event);
    if (call === null) continue;
    toolEvents += 1;
    calls.push({ ...call, operation: toolOperation(call.tool) });
  }
  return { calls, toolEvents };
}

// Repeated read / repeated write of the same path inside one segment. The
// first access to a path is work; every later one is rework. Posture:
// 'real' when every read/write call carried a path, 'lower-bound' when some
// did not (the count can only be under the truth), 'unavailable' when the
// stream exposed no tool calls at all.
export function summarizeRework(calls) {
  const reads = calls.filter((c) => c.operation === 'read');
  const writes = calls.filter((c) => c.operation === 'write');
  if (reads.length + writes.length === 0) {
    return {
      repeatedReads: null, repeatedWrites: null, total: null,
      posture: 'unavailable', readCalls: 0, writeCalls: 0,
      distinctPaths: 0, unattributed: 0,
    };
  }
  const seen = new Map();
  let repeatedReads = 0;
  let repeatedWrites = 0;
  let unattributed = 0;
  for (const call of [...reads, ...writes]) {
    if (call.path === null) {
      unattributed += 1;
      continue;
    }
    const key = call.operation + ':' + call.path;
    if (seen.has(key)) {
      if (call.operation === 'read') repeatedReads += 1;
      else repeatedWrites += 1;
    }
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return {
    repeatedReads,
    repeatedWrites,
    total: repeatedReads + repeatedWrites,
    posture: unattributed > 0 ? 'lower-bound' : 'real',
    readCalls: reads.length,
    writeCalls: writes.length,
    distinctPaths: new Set(calls.map((c) => c.path).filter((p) => p !== null)).size,
    unattributed,
  };
}

function unavailable(extra = {}) {
  return {
    tokens: null,
    tokenPosture: 'unavailable',
    iterations: null,
    interventions: null,
    rework: summarizeRework([]),
    ...extra,
  };
}

export function readJob(stream = 0) {
  return JSON.parse(fs.readFileSync(stream, 'utf8'));
}

export function runSegment(job, deps = {}) {
  const spawn = deps.spawn ?? spawnSync;
  const env = deps.env ?? process.env;
  if (job?.confirmSpend !== true) {
    return unavailable({
      status: 'blocked',
      reason: 'continuity executor requires job.confirmSpend=true',
    });
  }
  if (typeof job.workspace !== 'string' || !fs.existsSync(job.workspace)
      || !fs.statSync(job.workspace).isDirectory()) {
    return unavailable({
      status: 'blocked',
      reason: 'job.workspace is not an existing directory',
    });
  }
  if (typeof job.prompt !== 'string' || job.prompt.trim() === '') {
    return unavailable({ status: 'blocked', reason: 'job.prompt is empty' });
  }
  const resolved = deps.bin
    ? { bin: deps.bin, evidence: [] }
    : resolveBin(env, deps.probe);
  if (resolved.bin === null) {
    return unavailable({
      status: 'blocked',
      reason: 'no OpenCode v2+ CLI found; set OPENCODE_BENCH_BIN '
        + `(probed: ${resolved.evidence.join(' | ')})`,
    });
  }
  const model = deps.model ?? env.OPENCODE_BENCH_MODEL ?? DEFAULT_MODEL;
  const childEnv = { ...env };
  delete childEnv.OPENCODE_SESSION_ID;
  const timeoutMs = Number.isInteger(job.timeoutMs) && job.timeoutMs > 0
    ? job.timeoutMs : 300000;
  const p = spawn(resolved.bin, buildArgs(job, model), {
    cwd: path.resolve(job.workspace),
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
    env: childEnv,
  });
  const stdout = p.stdout ?? '';
  const parsed = parseToolEvents(stdout);
  return {
    ...classify({
      status: p.status ?? null,
      signal: p.signal ?? null,
      errorCode: p.error?.code ?? null,
      stdout,
      stderr: p.stderr ?? '',
    }),
    rework: summarizeRework(parsed.calls),
  };
}

if (process.argv[1]
    && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let result;
  try {
    result = runSegment(readJob());
  } catch (e) {
    result = unavailable({
      status: 'blocked',
      reason: `invalid job: ${e.message}`,
    });
  }
  console.log(JSON.stringify(result));
}
