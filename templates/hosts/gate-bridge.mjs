// SPDX-License-Identifier: Apache-2.0
// generated-by: scopegrain — machine-local native gate bridge; regenerate per machine.
// Translates `task gate` into the decision protocol of one native host.
// This file is generated project configuration, not a hand-edited source file.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const BIN_PATH = "{{binPath}}";
const PROJECT_ROOT = "{{projectRoot}}";
const CONFIG_REL = "{{configRel}}";
const TIMEOUT_MS = 8000;
const HOSTS = new Set(['devin', 'antigravity', 'opencode']);

function clip(value, max = 500) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Who sends what on stdin (task 643 inventory):
// - Devin / Antigravity command hooks: the host writes its PreToolUse
//   JSON payload to the hook's stdin. A non-empty stdin that does not
//   parse as JSON is therefore malformed input, never a legitimate
//   shape: fail closed (see readPayload below).
// - OpenCode: the generated plugin always spawns this bridge with
//   JSON.stringify(payload) on stdin, so illegible stdin cannot occur
//   on that path (an empty resources/input still parses and degrades
//   to the action-only decision, as declared in 552).
// - Claude: its manual proposal never invokes this bridge — the shell
//   wrapper calls `task gate` directly and does not parse stdin — so
//   fail-closed here cannot break it.
// - A human running the bridge from a terminal (TTY) or with empty
//   stdin sends no payload at all: readings stay "no payload".
//
// Path keys hosts use for the edited file inside their hook payloads
// (Devin/Antigravity PreToolUse tool_input, OpenCode plugin input and
// permission resources). Unknown shapes simply yield no path: the gate
// then decides action-only, the declared degraded behaviour.
const PATH_KEYS = ['file_path', 'filePath', 'path', 'target_path', 'targetPath'];

function extractPaths(payload) {
  if (payload === null || typeof payload !== 'object') return [];
  const found = [];
  const add = (v) => {
    if (typeof v === 'string' && v.trim() !== '') found.push(v);
  };
  const scan = (obj) => {
    if (obj === null || typeof obj !== 'object') return;
    for (const key of PATH_KEYS) add(obj[key]);
  };
  scan(payload);
  scan(payload.tool_input);
  scan(payload.toolInput);
  scan(payload.input);
  scan(payload.arguments);
  scan(payload.tool_call);
  scan(payload.toolCall);
  if (payload.input && typeof payload.input === 'object'
      && Array.isArray(payload.input.files)) {
    for (const f of payload.input.files) {
      if (typeof f === 'string') add(f); else scan(f);
    }
  }
  if (Array.isArray(payload.resources)) {
    for (const r of payload.resources) {
      if (typeof r === 'string') add(r); else scan(r);
    }
  }
  return [...new Set(found)];
}

// Three outcomes, kept apart on purpose (task 643, subcase 1):
// - no payload: TTY, empty or whitespace-only stdin, or an unreadable
//   stdin -> payload null; the gate decides action-only (552 declared
//   degradation, unchanged);
// - payload: stdin parsed as JSON (any JSON value; path extraction
//   simply finds nothing in shapes it does not recognize);
// - illegible: non-empty stdin that is not valid JSON -> the caller
//   must deny fail-closed WITHOUT evaluating the gate: a malformed
//   payload cannot prove the edit is in scope, and degrading it to
//   action-only would silently approve what the host meant to gate.
function readPayload() {
  if (process.stdin.isTTY) return { payload: null, illegible: false };
  let text;
  try {
    text = readFileSync(0, 'utf8');
  } catch {
    return { payload: null, illegible: false };
  }
  if (text.trim() === '') return { payload: null, illegible: false };
  try {
    return { payload: JSON.parse(text), illegible: false };
  } catch {
    return { payload: null, illegible: true };
  }
}

function detail(child) {
  const stdout = parseJson(child.stdout || '');
  const stderr = parseJson(child.stderr || '');
  const payload = stdout ?? stderr;
  if (payload?.decision && payload?.check) {
    const permitted = Array.isArray(payload.check.permitted)
      ? payload.check.permitted.join(',')
      : 'none';
    const pc = payload.check.pathCheck;
    const pathNote = pc
      ? `; path=${pc.path ?? 'rejected'} (${pc.inScope ? 'in-scope' : 'out-of-scope'})`
      : '';
    return clip(`decision=${payload.decision}; state=${payload.check.state}; `
      + `action=${payload.check.action}; permitted=${permitted}${pathNote}`);
  }
  const message = payload?.reason
    ?? payload?.error?.message
    ?? payload?.message
    ?? payload?.check?.reason
    ?? child.stderr
    ?? child.stdout
    ?? 'no diagnostic output';
  return clip(message);
}

function evaluate(action, editPath, host, timeoutMs = TIMEOUT_MS) {
  const args = [
    BIN_PATH, 'task', 'gate', '--project', PROJECT_ROOT,
    '--config', CONFIG_REL, '-', action,
  ];
  if (editPath) args.push('--path', editPath);
  // The gate records every decision in its decision log (task 553);
  // --host tells that log which native host this evaluation came from.
  if (host) args.push('--host', host);
  const child = spawnSync(process.execPath, args, {
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
  });
  if (child.error) {
    return { kind: 'error', reason: `gate execution failed: ${clip(child.error.message)}` };
  }
  if (child.status === 0) {
    return { kind: 'allow', reason: detail(child) };
  }
  if (child.status === 2) {
    return { kind: 'deny', reason: detail(child) };
  }
  if (child.status === 3) {
    return { kind: 'ask', reason: detail(child) };
  }
  return {
    kind: 'error',
    reason: `gate exited ${child.status ?? 'without status'}: ${detail(child)}`,
  };
}

function writeDecision(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function emit(host, result) {
  const reason = clip(result.reason || 'scopegrain task gate');
  if (host === 'devin') {
    writeDecision(result.kind === 'allow'
      ? { decision: 'approve' }
      : { decision: 'block', reason: `scopegrain gate: ${reason}` });
    return;
  }
  if (host === 'antigravity') {
    if (result.kind === 'allow') writeDecision({ decision: 'allow' });
    else if (result.kind === 'ask') {
      writeDecision({ decision: 'force_ask', reason: `scopegrain gate: ${reason}` });
    } else {
      writeDecision({ decision: 'deny', reason: `scopegrain gate: ${reason}` });
    }
    return;
  }
  writeDecision({
    decision: result.kind === 'allow' ? 'allow' : result.kind === 'ask' ? 'ask' : 'deny',
    reason: `scopegrain gate: ${reason}`,
  });
}

// Evaluate EVERY extracted path — no silent truncation (task 643,
// subcase 2). The previous cap of 8 kept the worst case inside the
// host hook deadline but ignored paths past the 8th without a declared
// decision, so a 9th out-of-scope path could pass unnoticed. Chosen
// policy: all paths are evaluated under ONE shared deadline
// (TIMEOUT_MS in total, the same budget a single evaluation had) and
// the strictest result wins: error/deny over ask over allow. Trade-off
// accepted: a legitimately multi-file edit still completes when every
// path is in scope, at the cost of one gate spawn per path; when the
// shared budget runs out mid-list the whole call denies fail-closed
// instead of approving the unevaluated tail — bounded latency inside
// the host deadline, never a silent partial approval. With no path in
// the payload this stays the single degraded action-only evaluation.
function evaluateAll(action, paths, host) {
  if (paths.length === 0) return evaluate(action, null, host);
  const startedAt = Date.now();
  let ask = null;
  for (const editPath of paths) {
    const remainingMs = TIMEOUT_MS - (Date.now() - startedAt);
    if (remainingMs <= 0) {
      return {
        kind: 'error',
        reason: `gate deadline exceeded while evaluating ${paths.length} extracted path(s); `
          + 'failing closed instead of approving unevaluated paths',
      };
    }
    const result = evaluate(action, editPath, host, remainingMs);
    if (result.kind === 'allow') continue;
    if (result.kind === 'ask') { ask ??= result; continue; }
    return result;
  }
  return ask ?? { kind: 'allow', reason: 'scopegrain task gate: in-scope path(s) approved' };
}

const host = process.argv[2];
const action = process.argv[3] || 'edit';
try {
  if (!HOSTS.has(host)) throw new Error(`unsupported host '${host}'`);
  const { payload, illegible } = readPayload();
  // Illegible non-empty stdin (task 643, subcase 1): no gate evaluation
  // runs, so no gate-decisions line is recorded (553 records gate
  // evaluations; there was none). The bridge itself denies fail-closed
  // with a legible reason. Empty stdin never reaches this branch.
  if (illegible) {
    emit(host, {
      kind: 'deny',
      reason: 'hook stdin was non-empty but not valid JSON; failing closed — '
        + 'a malformed payload cannot prove the edit is in scope',
    });
  } else {
    emit(host, evaluateAll(action, extractPaths(payload), host));
  }
} catch (error) {
  // Devin ignores non-zero exits other than 2 and Antigravity ignores every
  // non-zero exit. The fail-closed path therefore MUST be exit 0 plus a
  // machine-readable deny/block decision in every case, including bugs here.
  const reason = clip(error?.message ?? error);
  if (host === 'devin') writeDecision({ decision: 'block', reason });
  else if (host === 'antigravity') writeDecision({ decision: 'deny', reason });
  else writeDecision({ decision: 'deny', reason });
}
