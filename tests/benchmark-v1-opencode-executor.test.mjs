// SPDX-License-Identifier: Apache-2.0
// OpenCode executor contract: job validation, NDJSON parsing, status
// mapping and the child-process invocation. The model is never called here:
// the spawn is injected or the job is rejected before spawning.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  DEFAULT_MODEL, MIN_MAJOR, buildArgs, classify, parseEvents, resolveBin,
  runJob, versionMajor,
} from '../eval/benchmarks/v1/executors/opencode.mjs';

const STEP_1 = {
  type: 'step_finish',
  part: { tokens: { input: 100, output: 10, reasoning: 5 } },
};
const STEP_2 = {
  type: 'step_finish',
  part: { tokens: { input: 200, output: 20, reasoning: 0 } },
};
const NDJSON = [
  'not json at all',
  JSON.stringify({ type: 'step_start', part: {} }),
  JSON.stringify({ type: 'tool_use', part: { tool: 'write' } }),
  JSON.stringify(STEP_1),
  '{"broken": ',
  JSON.stringify(STEP_2),
  JSON.stringify({ type: 'text', part: { text: 'done' } }),
].join('\n');

test('buildArgs targets the configured session model and the prompt', () => {
  const args = buildArgs({ runId: 'r1', prompt: 'fix it' });
  assert.deepEqual(args.slice(0, 2), ['run', '--model']);
  assert.equal(args[2], DEFAULT_MODEL);
  assert.ok(args.includes('--format') && args.includes('json'));
  assert.ok(args.includes('--standalone'));
  assert.ok(args.includes('--auto'));
  assert.ok(args.includes('--archived'));
  assert.equal(args.at(-1), 'fix it');
});

test('parseEvents sums provider tokens and counts iterations and tools', () => {
  const parsed = parseEvents(NDJSON);
  assert.equal(parsed.iterations, 2);
  assert.equal(parsed.toolCalls, 1);
  assert.deepEqual(parsed.tokens,
    { prompt: 300, completion: 35, total: 335 });
  assert.deepEqual(parsed.errors, []);
});

test('parseEvents keeps tokens unavailable when a step is malformed', () => {
  const parsed = parseEvents(JSON.stringify({
    type: 'step_finish', part: { tokens: { input: 'x', output: 1 } },
  }));
  assert.equal(parsed.iterations, 1);
  assert.equal(parsed.tokens, null);
});

test('classify maps a clean exit to completed with real token posture', () => {
  const out = classify({ status: 0, stdout: NDJSON });
  assert.equal(out.status, 'completed');
  assert.equal(out.tokenPosture, 'real');
  assert.equal(out.tokens.total, 335);
  assert.equal(out.interventions, null);
  assert.equal('success' in out, false);
});

test('classify maps a missing CLI to blocked', () => {
  const out = classify({ errorCode: 'ENOENT' });
  assert.equal(out.status, 'blocked');
  assert.match(out.reason, /opencode CLI unavailable: ENOENT/);
  assert.equal(out.tokens, null);
  assert.equal(out.tokenPosture, 'unavailable');
});

test('classify maps a provider error before any step to blocked', () => {
  const out = classify({
    status: 1,
    stdout: JSON.stringify({
      type: 'error',
      error: { type: 'provider.no-route', message: 'Model unavailable: x/y' },
    }),
  });
  assert.equal(out.status, 'blocked');
  assert.match(out.reason, /Model unavailable/);
});

test('classify maps a non-zero exit after steps to failed', () => {
  const out = classify({ status: 1, stdout: NDJSON, stderr: 'boom' });
  assert.equal(out.status, 'failed');
  assert.match(out.reason, /exited 1/);
  assert.equal(out.tokens.total, 335);
});

test('classify maps a killed process to failed', () => {
  const out = classify({ status: null, signal: 'SIGTERM' });
  assert.equal(out.status, 'failed');
  assert.match(out.reason, /SIGTERM/);
});

test('classify maps exit 0 without any model step to blocked', () => {
  const out = classify({ status: 0, stdout: '' });
  assert.equal(out.status, 'blocked');
  assert.equal(out.iterations, 0);
  assert.match(out.reason, /never reached a model step/);
});

test('classify maps a timeout after steps to failed, not blocked', () => {
  const out = classify({ status: null, errorCode: 'ETIMEDOUT', stdout: NDJSON });
  assert.equal(out.status, 'failed');
  assert.equal(out.tokens.total, 335);
  assert.match(out.reason, /failed after 2 step/);
});

test('runJob refuses an unconfirmed job before spawning anything', () => {
  const out = runJob({ workspace: os.tmpdir(), prompt: 'x' }, {
    spawn: () => { throw new Error('spawn must not be called'); },
  });
  assert.equal(out.status, 'blocked');
  assert.match(out.reason, /confirmSpend/);
});

test('runJob refuses a missing workspace and an empty prompt', () => {
  const missing = runJob({
    confirmSpend: true, workspace: path.join(os.tmpdir(), 'sg-nope'),
    prompt: 'x',
  }, { spawn: () => { throw new Error('spawn must not be called'); } });
  assert.equal(missing.status, 'blocked');
  assert.match(missing.reason, /workspace/);
  const empty = runJob({
    confirmSpend: true, workspace: os.tmpdir(), prompt: '  ',
  }, { spawn: () => { throw new Error('spawn must not be called'); } });
  assert.equal(empty.status, 'blocked');
  assert.match(empty.reason, /prompt/);
});

test('versionMajor reads the CLI version line', () => {
  assert.equal(versionMajor('opencode v2.3.2'), 2);
  assert.equal(versionMajor('1.18.32\n'), 1);
  assert.equal(versionMajor('no version here'), null);
  assert.equal(versionMajor(undefined), null);
});

test('resolveBin skips a stale v1 CLI and keeps the first v2 candidate', () => {
  const versions = {
    'stale-bin': '1.18.32',
    'opencode': 'opencode v2.3.2',
  };
  const probed = [];
  const resolved = resolveBin({ OPENCODE_BIN: 'stale-bin' }, (bin) => {
    probed.push(bin);
    if (versions[bin]) return { stdout: versions[bin] };
    return { error: { code: 'ENOENT' } };
  });
  assert.equal(resolved.bin, 'opencode');
  assert.equal(MIN_MAJOR, 2);
  assert.deepEqual(probed.slice(0, 2), ['stale-bin', 'opencode']);
  assert.match(resolved.evidence[0], /stale-bin: 1\.18\.32/);
});

test('resolveBin fails closed when no candidate is a v2 CLI', () => {
  const resolved = resolveBin({ OPENCODE_BIN: 'old-bin' }, () => ({
    stdout: '1.18.32',
  }));
  assert.equal(resolved.bin, null);
  assert.ok(resolved.evidence.length >= 1);
  assert.match(resolved.evidence[0], /old-bin: 1\.18\.32/);
});

test('runJob blocks with evidence when no v2 CLI resolves', () => {
  const out = runJob({
    runId: 'r1', workspace: os.tmpdir(), prompt: 'fix it', confirmSpend: true,
  }, {
    env: {},
    probe: () => ({ stdout: '1.18.32' }),
    spawn: () => { throw new Error('spawn must not be called'); },
  });
  assert.equal(out.status, 'blocked');
  assert.match(out.reason, /no OpenCode v2\+ CLI found/);
  assert.match(out.reason, /1\.18\.32/);
});

test('runJob spawns the CLI in the workspace without the host session id', () => {
  let captured = null;
  const out = runJob({
    runId: 'r1', workspace: os.tmpdir(), prompt: 'fix it',
    confirmSpend: true, timeoutMs: 1234,
  }, {
    bin: 'fake-opencode',
    env: { OPENCODE_SESSION_ID: 'ses_parent' },
    spawn: (bin, args, opts) => {
      captured = { bin, args, opts };
      return { status: 0, signal: null, stdout: NDJSON, stderr: '' };
    },
  });
  assert.equal(out.status, 'completed');
  assert.equal(captured.bin, 'fake-opencode');
  assert.equal(captured.args[2], DEFAULT_MODEL);
  assert.equal(captured.opts.cwd, path.resolve(os.tmpdir()));
  assert.equal(captured.opts.timeout, 1234);
  assert.equal(captured.opts.env.OPENCODE_SESSION_ID, undefined);
  assert.equal('success' in out, false);
});

test('executor script returns blocked JSON for a job without confirmSpend', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-bench-oc-'));
  try {
    const executor = path.join(process.cwd(),
      'eval/benchmarks/v1/executors/opencode.mjs');
    const p = spawnSync(process.execPath, [executor], {
      cwd: dir, encoding: 'utf8',
      input: JSON.stringify({ runId: 'r1', workspace: dir, prompt: 'noop' }),
    });
    assert.equal(p.status, 0);
    const out = JSON.parse(p.stdout);
    assert.equal(out.status, 'blocked');
    assert.match(out.reason, /confirmSpend/);
    assert.equal(out.tokenPosture, 'unavailable');
    assert.equal('success' in out, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('executor script returns blocked JSON for an invalid job', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-bench-oc-'));
  try {
    const executor = path.join(process.cwd(),
      'eval/benchmarks/v1/executors/opencode.mjs');
    const p = spawnSync(process.execPath, [executor], {
      cwd: dir, encoding: 'utf8', input: '{not json',
    });
    assert.equal(p.status, 0);
    const out = JSON.parse(p.stdout);
    assert.equal(out.status, 'blocked');
    assert.match(out.reason, /invalid job/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
