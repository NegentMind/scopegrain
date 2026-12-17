// SPDX-License-Identifier: Apache-2.0
// OpenCode executor for the paired benchmark. It drives one agent session
// with the provider already configured on this host (no new credentials) and
// returns only what the CLI proves. The runner decides success (acceptance
// commands + protected fixture files); this executor never claims it.
// Iterations and tokens come from the CLI's NDJSON step events and stay
// null/'unavailable' when the CLI reports none.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// The session provider/model. It must already be configured in the CLI; the
// executor adds no credentials. Override with OPENCODE_BENCH_MODEL on hosts
// whose configured provider differs.
export const DEFAULT_MODEL = 'subq/subq-savant-1.4';

// `opencode run --format json --model ...` is the v2 CLI contract. The host
// may export an OPENCODE_BIN pointing at an older installation (this
// environment does), so a candidate is only used after `--version` proves a
// v2+ CLI; otherwise the run fails closed instead of driving old flags.
export const MIN_MAJOR = 2;

function unavailable(extra = {}) {
  return {
    tokens: null,
    tokenPosture: 'unavailable',
    iterations: null,
    interventions: null,
    ...extra,
  };
}

export function readJob(stream = 0) {
  return JSON.parse(fs.readFileSync(stream, 'utf8'));
}

export function buildArgs(job, model = DEFAULT_MODEL) {
  return [
    'run',
    '--model', model,
    '--format', 'json',
    // A private server per run: no shared session state with the host and no
    // lingering file watcher that would keep the fixture workspace locked
    // (observed on Windows: deleting the run directory failed with EPERM
    // when the run went through the host's background service).
    '--standalone',
    // Headless runs must be able to edit the fixture without a human at the
    // terminal; explicit denies in the host config still win.
    '--auto',
    // Keep scripted sessions out of the interactive session list.
    '--archived',
    '--title', `bench ${job.runId}`,
    job.prompt,
  ];
}

export function versionMajor(text) {
  const match = String(text ?? '').match(/(\d+)\.\d+\.\d+/);
  return match ? Number(match[1]) : null;
}

function defaultProbe(bin) {
  return spawnSync(bin, ['--version'], {
    encoding: 'utf8', timeout: 30000,
  });
}

// First candidate the probe proves to be a v2+ CLI. Candidates keep the
// host's explicit override first; the npm-global location is only a last
// resort for Windows hosts whose PATH shim cannot be spawned directly.
export function resolveBin(env = process.env, probe = defaultProbe) {
  const candidates = [];
  if (env.OPENCODE_BENCH_BIN) candidates.push(env.OPENCODE_BENCH_BIN);
  if (env.OPENCODE_BIN) candidates.push(env.OPENCODE_BIN);
  candidates.push('opencode');
  if (process.platform === 'win32' && env.APPDATA) {
    candidates.push(path.join(env.APPDATA, 'npm', 'node_modules',
      '@opencode', 'cli', 'bin', 'opencode.exe'));
  }
  const seen = new Set();
  const evidence = [];
  for (const bin of candidates) {
    if (seen.has(bin)) continue;
    seen.add(bin);
    const p = probe(bin);
    if (p.error) {
      evidence.push(`${bin}: ${p.error.code ?? p.error.message}`);
      continue;
    }
    const major = versionMajor(p.stdout);
    if (major !== null && major >= MIN_MAJOR) return { bin, evidence };
    evidence.push(`${bin}: ${String(p.stdout ?? '').trim() || 'no version'}`);
  }
  return { bin: null, evidence };
}

// The CLI streams one JSON event per line (NDJSON). Only step-finish events
// carry provider-reported token counts; anything unparsable is ignored
// instead of guessed.
export function parseEvents(stdout) {
  const steps = [];
  const errors = [];
  let toolCalls = 0;
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    let event;
    try {
      event = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (event.type === 'step_finish' && event.part?.tokens) {
      steps.push(event.part.tokens);
    } else if (event.type === 'tool_use') {
      toolCalls += 1;
    } else if (event.type === 'error') {
      errors.push(event.error?.message ?? event.error?.type ?? 'unknown error');
    }
  }
  let prompt = 0;
  let completion = 0;
  let complete = steps.length > 0;
  for (const t of steps) {
    const reasoning = t.reasoning ?? 0;
    if (!Number.isSafeInteger(t.input) || !Number.isSafeInteger(t.output)
        || !Number.isSafeInteger(reasoning)) {
      complete = false;
      break;
    }
    prompt += t.input;
    completion += t.output + reasoning;
  }
  return {
    iterations: steps.length,
    toolCalls,
    errors,
    tokens: complete ? { prompt, completion, total: prompt + completion } : null,
  };
}

// Map one finished child process to the executor contract. A non-zero exit
// before any model step means the session never ran (blocked); after steps it
// is a failed run. The runner still verifies acceptance for both.
export function classify({
  status = null, signal = null, errorCode = null,
  stdout = '', stderr = '',
} = {}) {
  const parsed = parseEvents(stdout);
  const tail = (text) => String(text ?? '').trim().slice(-500);
  const base = unavailable({
    iterations: parsed.iterations,
    tokens: parsed.tokens,
    tokenPosture: parsed.tokens === null ? 'unavailable' : 'real',
    toolCalls: parsed.toolCalls,
  });
  if (errorCode !== null) {
    // A timeout (or any spawn error) after model steps is a failed run, not a
    // session that never started: the README promises exactly that split.
    if (parsed.iterations > 0) {
      return { ...base, status: 'failed', exitCode: status,
        reason: `opencode run failed after ${parsed.iterations} step(s): ${errorCode}` };
    }
    return { ...base, status: 'blocked',
      reason: `opencode CLI unavailable: ${errorCode}` };
  }
  if (signal !== null) {
    return { ...base, status: 'failed', exitCode: status, signal,
      reason: `opencode run terminated by ${signal}` };
  }
  if (status === 0) {
    if (parsed.iterations === 0) {
      // Exit 0 without a single model step: nothing ran (README: blocked).
      const detail = parsed.errors.length > 0
        ? parsed.errors.join('; ')
        : (tail(stderr) || tail(stdout) || 'no output');
      return { ...base, status: 'blocked', exitCode: 0,
        reason: `opencode session never reached a model step: ${detail}` };
    }
    return { ...base, status: 'completed', exitCode: 0 };
  }
  if (parsed.iterations === 0) {
    const detail = parsed.errors.length > 0
      ? parsed.errors.join('; ')
      : (tail(stderr) || tail(stdout) || 'no output');
    return { ...base, status: 'blocked', exitCode: status,
      reason: `opencode session did not start: ${detail}` };
  }
  return { ...base, status: 'failed', exitCode: status,
    reason: `opencode run exited ${status}: ${tail(stderr) || 'no stderr'}` };
}

export function runJob(job, deps = {}) {
  const spawn = deps.spawn ?? spawnSync;
  const env = deps.env ?? process.env;
  if (job?.confirmSpend !== true) {
    return unavailable({
      status: 'blocked',
      reason: 'opencode executor requires job.confirmSpend=true',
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
    : resolveBin(env, deps.probe ?? defaultProbe);
  if (resolved.bin === null) {
    return unavailable({
      status: 'blocked',
      reason: 'no OpenCode v2+ CLI found; set OPENCODE_BENCH_BIN '
        + `(probed: ${resolved.evidence.join(' | ')})`,
    });
  }
  const model = deps.model ?? env.OPENCODE_BENCH_MODEL ?? DEFAULT_MODEL;
  // The host exports its own OPENCODE_SESSION_ID to child processes; the
  // benchmark session must be new and independent, so it is not inherited.
  const childEnv = { ...env };
  delete childEnv.OPENCODE_SESSION_ID;
  const timeoutMs = Number.isInteger(job.timeoutMs) && job.timeoutMs > 0
    ? job.timeoutMs : 900000;
  const p = spawn(resolved.bin, buildArgs(job, model), {
    cwd: path.resolve(job.workspace),
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
    env: childEnv,
  });
  return classify({
    status: p.status ?? null,
    signal: p.signal ?? null,
    errorCode: p.error?.code ?? null,
    stdout: p.stdout ?? '',
    stderr: p.stderr ?? '',
  });
}

if (process.argv[1]
    && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let result;
  try {
    result = runJob(readJob());
  } catch (e) {
    result = unavailable({
      status: 'blocked',
      reason: `invalid job: ${e.message}`,
    });
  }
  console.log(JSON.stringify(result));
}
