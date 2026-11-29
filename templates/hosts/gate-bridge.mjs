// SPDX-License-Identifier: Apache-2.0
// generated-by: scopegrain — machine-local native gate bridge; regenerate per machine.
// Translates `task gate` into the decision protocol of one native host.
// This file is generated project configuration, not a hand-edited source file.
import { spawnSync } from 'node:child_process';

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

function detail(child) {
  const stdout = parseJson(child.stdout || '');
  const stderr = parseJson(child.stderr || '');
  const payload = stdout ?? stderr;
  if (payload?.decision && payload?.check) {
    const permitted = Array.isArray(payload.check.permitted)
      ? payload.check.permitted.join(',')
      : 'none';
    return clip(`decision=${payload.decision}; state=${payload.check.state}; `
      + `action=${payload.check.action}; permitted=${permitted}`);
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

function evaluate(action) {
  const child = spawnSync(process.execPath, [
    BIN_PATH, 'task', 'gate', '--project', PROJECT_ROOT,
    '--config', CONFIG_REL, '-', action,
  ], {
    encoding: 'utf8',
    timeout: TIMEOUT_MS,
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

const host = process.argv[2];
const action = process.argv[3] || 'edit';
try {
  if (!HOSTS.has(host)) throw new Error(`unsupported host '${host}'`);
  emit(host, evaluate(action));
} catch (error) {
  // Devin ignores non-zero exits other than 2 and Antigravity ignores every
  // non-zero exit. The fail-closed path therefore MUST be exit 0 plus a
  // machine-readable deny/block decision in every case, including bugs here.
  const reason = clip(error?.message ?? error);
  if (host === 'devin') writeDecision({ decision: 'block', reason });
  else if (host === 'antigravity') writeDecision({ decision: 'deny', reason });
  else writeDecision({ decision: 'deny', reason });
}
