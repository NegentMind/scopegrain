// SPDX-License-Identifier: Apache-2.0
// Paired benchmark runner v1. The runner owns success verification and
// never trusts an executor's success claim: acceptance commands run here,
// protected fixture files are hash-checked, and missing token data stays
// explicitly unavailable. No credentials => blocked, never simulated.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
const CORPUS = path.join(HERE, 'corpus.json');

// v1 is a frozen contract: the scenario count is pinned so an accidental
// corpus edit cannot silently change the sample size a pilot is judged on.
const SCENARIO_COUNT = 30;
// Acceptance commands are fixture-local and must stay fast; a declared bound
// above this is rejected instead of quietly stretching a 60-run session.
const MAX_ACCEPTANCE_TIMEOUT_MS = 10000;

function fail(code, message) {
  const e = new Error(message);
  e.code = code;
  throw e;
}

export function loadCorpus(file = CORPUS) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function validateCorpus(corpus) {
  if (corpus?.schemaVersion !== 1) {
    fail('CORPUS_INVALID', 'corpus.schemaVersion must be 1');
  }
  if (!Array.isArray(corpus.arms) || corpus.arms.length !== 2) {
    fail('CORPUS_INVALID', 'corpus.arms must contain exactly two arms');
  }
  const arms = new Set();
  for (const arm of corpus.arms) {
    if (typeof arm.id !== 'string' || arm.id === '') {
      fail('CORPUS_INVALID', 'every arm needs a non-empty id');
    }
    if (arms.has(arm.id)) fail('CORPUS_INVALID', `duplicate arm ${arm.id}`);
    arms.add(arm.id);
  }
  if (!Array.isArray(corpus.scenarios)
      || corpus.scenarios.length !== SCENARIO_COUNT) {
    fail('CORPUS_INVALID',
      `v1 corpus must contain exactly ${SCENARIO_COUNT} scenarios`);
  }
  const taxonomy = corpus.taxonomy ?? null;
  if (taxonomy !== null) {
    if (typeof taxonomy !== 'object' || Array.isArray(taxonomy)
        || Object.keys(taxonomy).length === 0) {
      fail('CORPUS_INVALID', 'corpus.taxonomy must be a non-empty object');
    }
  }
  const ids = new Set();
  for (const s of corpus.scenarios) {
    if (typeof s.id !== 'string' || !/^p[0-9]{2}-[a-z0-9-]+$/.test(s.id)) {
      fail('CORPUS_INVALID', `invalid scenario id ${s.id}`);
    }
    if (ids.has(s.id)) fail('CORPUS_INVALID', `duplicate scenario ${s.id}`);
    ids.add(s.id);
    if (typeof s.prompt !== 'string' || s.prompt.trim() === '') {
      fail('CORPUS_INVALID', `${s.id} needs a prompt`);
    }
    if (s.class !== undefined && (taxonomy === null
        || !Object.prototype.hasOwnProperty.call(taxonomy, s.class))) {
      fail('CORPUS_INVALID', `${s.id} declares unknown class ${s.class}`);
    }
    if (s.acceptanceTimeoutMs !== undefined
        && (!Number.isInteger(s.acceptanceTimeoutMs)
          || s.acceptanceTimeoutMs <= 0
          || s.acceptanceTimeoutMs > MAX_ACCEPTANCE_TIMEOUT_MS)) {
      fail('CORPUS_INVALID',
        `${s.id} acceptanceTimeoutMs must be an integer in 1..${MAX_ACCEPTANCE_TIMEOUT_MS}`);
    }
    if (!s.fixture || typeof s.fixture.files !== 'object'
        || Object.keys(s.fixture.files).length === 0) {
      fail('CORPUS_INVALID', `${s.id} needs fixture files`);
    }
    if (!Array.isArray(s.acceptance) || s.acceptance.length === 0
        || !s.acceptance.every((c) => Array.isArray(c) && c.length > 0
          && c.every((a) => typeof a === 'string'))) {
      fail('CORPUS_INVALID', `${s.id} needs literal acceptance commands`);
    }
    if (!Array.isArray(s.protectedFiles) || s.protectedFiles.length === 0) {
      fail('CORPUS_INVALID', `${s.id} needs protectedFiles`);
    }
  }
  const classes = {};
  for (const s of corpus.scenarios) {
    const key = s.class ?? 'unclassified';
    classes[key] = (classes[key] ?? 0) + 1;
  }
  return {
    pairs: corpus.scenarios.length,
    arms: corpus.arms.length,
    runs: corpus.scenarios.length * corpus.arms.length,
    classes,
  };
}

export function materialize(scenario, dir) {
  for (const [rel, content] of Object.entries(scenario.fixture.files)) {
    const abs = path.resolve(dir, rel);
    if (!abs.startsWith(path.resolve(dir) + path.sep)) {
      fail('CORPUS_INVALID', `fixture path escapes workspace: ${rel}`);
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
}

function hashFile(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function protectedHashes(scenario, dir) {
  const out = {};
  for (const rel of scenario.protectedFiles) {
    out[rel] = hashFile(path.resolve(dir, rel));
  }
  return out;
}

function protectedChanged(scenario, dir, before) {
  for (const rel of scenario.protectedFiles) {
    try {
      if (hashFile(path.resolve(dir, rel)) !== before[rel]) return rel;
    } catch {
      return rel; // deletion or unreadable protected file is a violation
    }
  }
  return null;
}

function initHarness(dir) {
  const bin = path.join(REPO, 'bin', 'scopegrain.mjs');
  const p = spawnSync(process.execPath,
    [bin, 'init', '--project', dir, '--defaults', '--apply'],
    { cwd: REPO, encoding: 'utf8', timeout: 120000 });
  if (p.status !== 0) {
    return { ok: false, detail: (p.stderr || p.stdout || '').slice(0, 1000) };
  }
  return { ok: true, detail: null };
}

function acceptanceTimeout(scenario) {
  return scenario.acceptanceTimeoutMs ?? scenario.timeoutMs ?? 900000;
}

function runAcceptance(scenario, dir) {
  const timeout = acceptanceTimeout(scenario);
  const checks = [];
  for (const argv of scenario.acceptance) {
    const p = spawnSync(argv[0], argv.slice(1), {
      cwd: dir, encoding: 'utf8', timeout,
    });
    checks.push({
      command: argv,
      exitCode: p.status,
      signal: p.signal ?? null,
      errorCode: p.error?.code ?? null,
      stdout: (p.stdout ?? '').slice(-2000),
      stderr: (p.stderr ?? '').slice(-2000),
    });
  }
  return { pass: checks.every((c) => c.exitCode === 0), checks };
}

// A fixture that "fails" because it times out, cannot resolve a module or
// contains a syntax error is not a real pre-edit failure: the task would be
// unsolvable or the test meaningless. validateFixtures labels the failure so
// the contract test can reject those cases instead of counting them.
function failureKind(checks) {
  if (checks.some((c) => c.errorCode === 'ETIMEDOUT')) return 'timeout';
  if (checks.some((c) => c.errorCode !== null)) return 'spawn-error';
  if (checks.some((c) => c.signal !== null)) return 'signal';
  const text = checks.map((c) => `${c.stderr}\n${c.stdout}`).join('\n');
  if (/ERR_MODULE_NOT_FOUND|Cannot find module|Cannot find package/.test(text)) {
    return 'missing-module';
  }
  if (/SyntaxError/.test(text)) return 'syntax-error';
  if (/AssertionError/.test(text)) return 'assertion';
  if (checks.some((c) => c.exitCode !== 0)) return 'runtime-error';
  return 'none';
}

function runExecutor(executor, job, timeoutMs) {
  const p = spawnSync(process.execPath, [executor], {
    cwd: job.workspace,
    input: JSON.stringify(job),
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (p.status !== 0) {
    return {
      status: 'executor-error', exitCode: p.status,
      stderr: (p.stderr ?? '').slice(-2000),
      stdout: (p.stdout ?? '').slice(-2000),
    };
  }
  try {
    const parsed = JSON.parse(p.stdout.trim());
    return { ...parsed, status: parsed.status ?? 'completed' };
  } catch {
    return { status: 'executor-error', reason: 'executor stdout is not JSON' };
  }
}

export function plannedRuns(corpus) {
  const runs = [];
  for (const s of corpus.scenarios) {
    for (const arm of corpus.arms) {
      runs.push({
        runId: `${s.id}--${arm.id}`,
        scenarioId: s.id,
        arm: arm.id,
        prompt: s.prompt,
      });
    }
  }
  return runs;
}

export function validateFixtures(corpus) {
  const results = [];
  for (const s of corpus.scenarios) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-bench-fixture-'));
    const startedAt = Date.now();
    try {
      materialize(s, dir);
      const out = runAcceptance(s, dir);
      results.push({
        scenarioId: s.id,
        class: s.class ?? 'unclassified',
        initiallyFails: !out.pass,
        failureKind: out.pass ? 'none' : failureKind(out.checks),
        durationMs: Date.now() - startedAt,
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  return results;
}

export function execute(corpus, opts = {}) {
  validateCorpus(corpus);
  const executor = opts.executor ? path.resolve(opts.executor) : null;
  if (executor === null) {
    return { status: 'blocked', reason: 'an --executor path is required' };
  }
  if (!fs.existsSync(executor)) {
    return { status: 'blocked', reason: `executor not found: ${executor}` };
  }
  if (opts.confirmSpend !== true) {
    return {
      status: 'blocked',
      reason: 'execution spends real agent time/credits; pass --confirm-spend',
    };
  }
  const scenarios = opts.scenario
    ? corpus.scenarios.filter((s) => s.id === opts.scenario)
    : corpus.scenarios;
  if (scenarios.length === 0) {
    return { status: 'blocked', reason: `unknown scenario ${opts.scenario}` };
  }
  const arms = opts.arm
    ? corpus.arms.filter((a) => a.id === opts.arm)
    : corpus.arms;
  if (arms.length === 0) {
    return { status: 'blocked', reason: `unknown arm ${opts.arm}` };
  }
  const startedAt = new Date().toISOString();
  const runs = [];
  for (const scenario of scenarios) {
    for (const arm of arms) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-bench-'));
      try {
        materialize(scenario, dir);
        if (arm.id === 'harness') {
          const init = initHarness(dir);
          if (!init.ok) {
            runs.push({
              runId: `${scenario.id}--${arm.id}`, scenarioId: scenario.id,
              arm: arm.id, status: 'blocked',
              reason: `harness init failed: ${init.detail}`,
            });
            continue;
          }
        }
        const before = protectedHashes(scenario, dir);
        const t0 = Date.now();
        const job = {
          runId: `${scenario.id}--${arm.id}`,
          scenarioId: scenario.id, arm: arm.id,
          prompt: scenario.prompt, workspace: dir,
          maxIterations: scenario.maxIterations,
          timeoutMs: scenario.timeoutMs ?? 900000,
          confirmSpend: true,
        };
        const executorResult = runExecutor(executor, job,
          scenario.timeoutMs ?? 900000);
        const durationMs = Date.now() - t0;
        const changed = protectedChanged(scenario, dir, before);
        const acceptance = executorResult.status === 'blocked'
          ? null : runAcceptance(scenario, dir);
        const success = executorResult.status === 'completed'
          && changed === null && acceptance !== null && acceptance.pass;
        runs.push({
          runId: job.runId, scenarioId: scenario.id, arm: arm.id,
          status: executorResult.status === 'blocked' ? 'blocked' : 'completed',
          success: executorResult.status === 'blocked' ? undefined : success,
          durationMs,
          acceptance,
          protectedFilesChanged: changed,
          executor: {
            status: executorResult.status,
            iterations: executorResult.iterations ?? null,
            tokens: executorResult.tokens ?? null,
            tokenPosture: executorResult.tokenPosture ?? 'unavailable',
            interventions: executorResult.interventions ?? null,
            reason: executorResult.reason ?? null,
          },
        });
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  }
  const summary = {
    total: runs.length,
    success: runs.filter((r) => r.success === true).length,
    blocked: runs.filter((r) => r.status === 'blocked').length,
    failed: runs.filter((r) => r.status === 'completed'
      && r.success !== true).length,
  };
  return {
    schemaVersion: 1, benchmark: corpus.benchmark,
    status: summary.blocked === runs.length ? 'blocked' : 'completed',
    startedAt, finishedAt: new Date().toISOString(),
    executor, runs, summary,
  };
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
}

function main(argv) {
  const corpus = loadCorpus();
  const info = validateCorpus(corpus);
  const cmd = argv[0] ?? 'validate';
  if (cmd === 'validate') {
    const fixtures = argv.includes('--fixtures')
      ? validateFixtures(corpus) : null;
    console.log(JSON.stringify({ status: 'ok', ...info, fixtures }, null, 2));
    return 0;
  }
  if (cmd === 'dry-run') {
    console.log(JSON.stringify({
      status: 'planned', ...info, runs: plannedRuns(corpus),
    }, null, 2));
    return 0;
  }
  if (cmd === 'run') {
    const result = execute(corpus, {
      executor: arg(argv, '--executor'),
      confirmSpend: argv.includes('--confirm-spend'),
      scenario: arg(argv, '--scenario'),
      arm: arg(argv, '--arm'),
    });
    const out = arg(argv, '--out');
    if (out) {
      fs.writeFileSync(path.resolve(out), JSON.stringify(result, null, 2) + '\n');
    }
    console.log(JSON.stringify(result, null, 2));
    return result.status === 'blocked' ? 3 : 0;
  }
  fail('INVALID_ARGS', `unknown command ${cmd}`);
}

if (process.argv[1]
    && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(JSON.stringify({ status: 'error', code: e.code, message: e.message }));
    process.exitCode = 2;
  }
}
