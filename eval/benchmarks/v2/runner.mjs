// SPDX-License-Identifier: Apache-2.0
// Paired benchmark runner v2. It repeats the v1 contract (runner owns
// success verification, never trusts an executor's success claim) with two
// additions: every scenario runs n>=3 independent repetitions per arm, and
// the corpus itself carries a reference solution and superficial traps that
// `validate --fixtures` proves fair (solution passes, every trap fails).
//
// The v1 tree is frozen and its runner pins exactly 30 scenarios, so this
// file restates the contract instead of importing it; the acceptance,
// hashing and executor semantics are v1's (eval/benchmarks/v1/runner.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
const CORPUS = path.join(HERE, 'corpus.json');

// The v2 sample is pinned like v1: a corpus edit cannot silently change the
// sample size a pilot is judged on.
export const SCENARIO_COUNT = 10;
// The repetition protocol is part of the pre-registration: n >= 3.
export const MIN_REPETITIONS = 3;
// Acceptance commands are fixture-local and must stay fast.
export const MAX_ACCEPTANCE_TIMEOUT_MS = 10000;
export const DEFAULT_SEED = 20261217;

function fail(code, message) {
  const e = new Error(message);
  e.code = code;
  throw e;
}

export function loadCorpus(file = CORPUS) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function validateFileMap(files, label) {
  if (files === null || typeof files !== 'object' || Array.isArray(files)
      || Object.keys(files).length === 0) {
    fail('CORPUS_INVALID', label + ' must be a non-empty file map');
  }
  for (const [rel, content] of Object.entries(files)) {
    if (typeof content !== 'string') {
      fail('CORPUS_INVALID', label + ' file ' + rel + ' must be a string');
    }
    if (path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) {
      fail('CORPUS_INVALID', label + ' path escapes the workspace: ' + rel);
    }
  }
}

export function validateCorpus(corpus) {
  if (corpus?.schemaVersion !== 2) {
    fail('CORPUS_INVALID', 'corpus.schemaVersion must be 2');
  }
  if (typeof corpus.benchmark !== 'string' || corpus.benchmark === '') {
    fail('CORPUS_INVALID', 'corpus.benchmark must be a non-empty id');
  }
  if (!Array.isArray(corpus.arms) || corpus.arms.length !== 2) {
    fail('CORPUS_INVALID', 'corpus.arms must contain exactly two arms');
  }
  const arms = new Set();
  for (const arm of corpus.arms) {
    if (typeof arm.id !== 'string' || arm.id === '') {
      fail('CORPUS_INVALID', 'every arm needs a non-empty id');
    }
    if (arms.has(arm.id)) fail('CORPUS_INVALID', 'duplicate arm ' + arm.id);
    arms.add(arm.id);
  }
  if (!Number.isInteger(corpus.repetitions)
      || corpus.repetitions < MIN_REPETITIONS) {
    fail('CORPUS_INVALID',
      'corpus.repetitions must be an integer >= ' + MIN_REPETITIONS);
  }
  if (!Array.isArray(corpus.scenarios)
      || corpus.scenarios.length !== SCENARIO_COUNT) {
    fail('CORPUS_INVALID',
      'v2 corpus must contain exactly ' + SCENARIO_COUNT + ' scenarios');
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
    if (typeof s.id !== 'string' || !/^d[0-9]{2}-[a-z0-9-]+$/.test(s.id)) {
      fail('CORPUS_INVALID', 'invalid scenario id ' + s.id);
    }
    if (ids.has(s.id)) fail('CORPUS_INVALID', 'duplicate scenario ' + s.id);
    ids.add(s.id);
    if (typeof s.prompt !== 'string' || s.prompt.trim() === '') {
      fail('CORPUS_INVALID', s.id + ' needs a prompt');
    }
    if (s.class !== undefined && (taxonomy === null
        || !Object.prototype.hasOwnProperty.call(taxonomy, s.class))) {
      fail('CORPUS_INVALID', s.id + ' declares unknown class ' + s.class);
    }
    if (!Number.isInteger(s.acceptanceTimeoutMs)
        || s.acceptanceTimeoutMs <= 0
        || s.acceptanceTimeoutMs > MAX_ACCEPTANCE_TIMEOUT_MS) {
      fail('CORPUS_INVALID', s.id + ' acceptanceTimeoutMs must be an integer in 1..'
        + MAX_ACCEPTANCE_TIMEOUT_MS);
    }
    if (!s.fixture || typeof s.fixture.files !== 'object') {
      fail('CORPUS_INVALID', s.id + ' needs fixture files');
    }
    validateFileMap(s.fixture.files, s.id + ' fixture');
    if (!Array.isArray(s.acceptance) || s.acceptance.length === 0
        || !s.acceptance.every((c) => Array.isArray(c) && c.length > 0
          && c.every((a) => typeof a === 'string'))) {
      fail('CORPUS_INVALID', s.id + ' needs literal acceptance commands');
    }
    if (!Array.isArray(s.protectedFiles) || s.protectedFiles.length === 0) {
      fail('CORPUS_INVALID', s.id + ' needs protectedFiles');
    }
    for (const rel of s.protectedFiles) {
      if (!Object.prototype.hasOwnProperty.call(s.fixture.files, rel)) {
        fail('CORPUS_INVALID',
          s.id + ' protects a file the fixture does not ship: ' + rel);
      }
    }
    if (s.referenceSolution !== undefined) {
      validateFileMap(s.referenceSolution.files, s.id + ' referenceSolution');
    }
    if (s.traps !== undefined) {
      if (!Array.isArray(s.traps)) {
        fail('CORPUS_INVALID', s.id + ' traps must be an array');
      }
      const trapIds = new Set();
      for (const trap of s.traps) {
        if (typeof trap.id !== 'string' || trapIds.has(trap.id)) {
          fail('CORPUS_INVALID', s.id + ' has an invalid trap id');
        }
        trapIds.add(trap.id);
        validateFileMap(trap.files, s.id + ' trap ' + trap.id);
      }
    }
  }
  const classes = {};
  for (const s of corpus.scenarios) {
    const key = s.class ?? 'unclassified';
    classes[key] = (classes[key] ?? 0) + 1;
  }
  return {
    scenarios: corpus.scenarios.length,
    pairs: corpus.scenarios.length,
    arms: corpus.arms.length,
    repetitions: corpus.repetitions,
    runs: corpus.scenarios.length * corpus.arms.length * corpus.repetitions,
    classes,
  };
}

export function materialize(scenario, dir) {
  for (const [rel, content] of Object.entries(scenario.fixture.files)) {
    const abs = path.resolve(dir, rel);
    if (!abs.startsWith(path.resolve(dir) + path.sep)) {
      fail('CORPUS_INVALID', 'fixture path escapes workspace: ' + rel);
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
}

export function applyFiles(files, dir) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.resolve(dir, rel);
    if (!abs.startsWith(path.resolve(dir) + path.sep)) {
      fail('CORPUS_INVALID', 'overlay path escapes workspace: ' + rel);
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
// contains a syntax error is not a real pre-edit failure. v1's labelling is
// kept so a broken fixture is rejected instead of counted as a task.
export function failureKind(checks) {
  if (checks.some((c) => c.errorCode === 'ETIMEDOUT')) return 'timeout';
  if (checks.some((c) => c.errorCode !== null)) return 'spawn-error';
  if (checks.some((c) => c.signal !== null)) return 'signal';
  const text = checks.map((c) => c.stdout + '\n' + c.stderr).join('\n');
  if (/ERR_MODULE_NOT_FOUND|Cannot find module|Cannot find package/.test(text)) {
    return 'missing-module';
  }
  if (/SyntaxError/.test(text)) return 'syntax-error';
  if (/AssertionError/.test(text)) return 'assertion';
  if (checks.some((c) => c.exitCode !== 0)) return 'runtime-error';
  return 'none';
}

// Proves a fixture is fair: it fails pristine, the reference solution passes
// and every superficial trap still fails.
export function validateFixtures(corpus, opts = {}) {
  const scenarios = opts.scenario
    ? corpus.scenarios.filter((s) => s.id === opts.scenario)
    : corpus.scenarios;
  const results = [];
  for (const s of scenarios) {
    const startedAt = Date.now();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-bench2-fixture-'));
    try {
      materialize(s, dir);
      const pristine = runAcceptance(s, dir);
      const entry = {
        scenarioId: s.id,
        class: s.class ?? 'unclassified',
        initiallyFails: !pristine.pass,
        failureKind: pristine.pass ? 'none' : failureKind(pristine.checks),
        durationMs: Date.now() - startedAt,
        solutionPasses: null,
        traps: [],
      };
      if (s.referenceSolution) {
        applyFiles(s.referenceSolution.files, dir);
        entry.solutionPasses = runAcceptance(s, dir).pass;
      }
      for (const trap of s.traps ?? []) {
        // Each trap starts from the pristine tree plus the trap patch.
        const trapDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-bench2-trap-'));
        try {
          materialize(s, trapDir);
          applyFiles(trap.files, trapDir);
          entry.traps.push({ id: trap.id, passes: runAcceptance(s, trapDir).pass });
        } finally {
          removeWorkspace(trapDir);
        }
      }
      results.push(entry);
    } finally {
      removeWorkspace(dir);
    }
  }
  return results;
}

// Deterministic PRNG (mulberry32). The run order is shuffled once with a seed
// that is recorded in results.json, so order effects cannot be attributed to
// an arm after the fact.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(items, seed = DEFAULT_SEED) {
  const rand = mulberry32(seed);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function plannedRuns(corpus, opts = {}) {
  const repetitions = opts.repetitions ?? corpus.repetitions;
  const scenarios = opts.scenario
    ? corpus.scenarios.filter((s) => s.id === opts.scenario)
    : corpus.scenarios;
  const arms = opts.arm
    ? corpus.arms.filter((a) => a.id === opts.arm)
    : corpus.arms;
  const runs = [];
  for (let repetition = 1; repetition <= repetitions; repetition += 1) {
    for (const s of scenarios) {
      for (const arm of arms) {
        runs.push({
          runId: s.id + '--' + arm.id + '--r' + repetition,
          scenarioId: s.id,
          arm: arm.id,
          repetition,
        });
      }
    }
  }
  return shuffle(runs, opts.seed ?? DEFAULT_SEED);
}

function runExecutor(executor, job, timeoutMs) {
  const p = spawnSync(process.execPath, [executor], {
    cwd: job.workspace,
    input: JSON.stringify(job),
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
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

function summarize(runs) {
  return {
    total: runs.length,
    success: runs.filter((r) => r.success === true).length,
    blocked: runs.filter((r) => r.status === 'blocked').length,
    failed: runs.filter((r) => r.status === 'completed' && r.success !== true).length,
  };
}

function sortRuns(runs) {
  return [...runs].sort((a, b) => (a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0));
}

function writeResults(out, result) {
  const tmp = out + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(result, null, 2) + '\n');
  fs.renameSync(tmp, out);
}

// A finished session can still hold a handle on its workspace for a moment
// (observed on Windows: EPERM from the private server's watcher). A failed
// cleanup must not abort the whole benchmark: retry, then leave the directory
// behind and say so.
export function removeWorkspace(dir, log = () => {}) {
  try {
    fs.rmSync(dir, {
      recursive: true, force: true, maxRetries: 20, retryDelay: 250,
    });
  } catch (e) {
    log('warn  workspace left behind ' + dir + ': ' + (e.code ?? e.message));
  }
}

export function execute(corpus, opts = {}) {
  const info = validateCorpus(corpus);
  const executor = opts.executor ? path.resolve(opts.executor) : null;
  if (executor === null) {
    return { status: 'blocked', reason: 'an --executor path is required' };
  }
  if (!fs.existsSync(executor)) {
    return { status: 'blocked', reason: 'executor not found: ' + executor };
  }
  if (opts.confirmSpend !== true) {
    return {
      status: 'blocked',
      reason: 'execution spends real agent time/credits; pass --confirm-spend',
    };
  }
  const repetitions = opts.repetitions ?? corpus.repetitions;
  if (!Number.isInteger(repetitions) || repetitions < MIN_REPETITIONS) {
    return {
      status: 'blocked',
      reason: 'repetitions must be an integer >= ' + MIN_REPETITIONS,
    };
  }
  const seed = opts.seed ?? DEFAULT_SEED;
  const planned = plannedRuns(corpus, {
    repetitions, seed, scenario: opts.scenario, arm: opts.arm,
  });
  if (planned.length === 0) {
    return { status: 'blocked', reason: 'the filters select no run' };
  }
  const log = opts.log ?? ((line) => console.error(line));
  const out = opts.out ? path.resolve(opts.out) : null;

  let prior = null;
  if (out && opts.resume && fs.existsSync(out)) {
    prior = JSON.parse(fs.readFileSync(out, 'utf8'));
    if (prior?.benchmark !== corpus.benchmark) {
      return { status: 'blocked', reason: 'resume file belongs to another benchmark' };
    }
  }
  const done = new Map();
  for (const run of prior?.runs ?? []) {
    if (run.status === 'completed') done.set(run.runId, run);
  }
  const startedAt = prior?.startedAt ?? new Date().toISOString();
  const runs = [...done.values()];
  const order = planned.map((run) => run.runId);

  for (const job of planned) {
    if (done.has(job.runId)) {
      log('skip  ' + job.runId + ' (already recorded)');
      continue;
    }
    const scenario = corpus.scenarios.find((s) => s.id === job.scenarioId);
    const arm = corpus.arms.find((a) => a.id === job.arm);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-bench2-'));
    const startedRunAt = new Date().toISOString();
    try {
      materialize(scenario, dir);
      if (arm.id === 'harness') {
        const init = initHarness(dir);
        if (!init.ok) {
          runs.push({
            runId: job.runId, scenarioId: scenario.id, arm: arm.id,
            repetition: job.repetition, status: 'blocked', startedAt: startedRunAt,
            reason: 'harness init failed: ' + init.detail,
          });
          continue;
        }
      }
      const before = protectedHashes(scenario, dir);
      const t0 = Date.now();
      const execJob = {
        runId: job.runId,
        scenarioId: scenario.id,
        arm: arm.id,
        repetition: job.repetition,
        prompt: scenario.prompt,
        workspace: dir,
        maxIterations: scenario.maxIterations,
        timeoutMs: scenario.timeoutMs ?? 900000,
        confirmSpend: true,
      };
      const executorResult = runExecutor(executor, execJob, scenario.timeoutMs ?? 900000);
      const durationMs = Date.now() - t0;
      const changed = protectedChanged(scenario, dir, before);
      const acceptance = executorResult.status === 'blocked'
        ? null : runAcceptance(scenario, dir);
      const success = executorResult.status === 'completed'
        && changed === null && acceptance !== null && acceptance.pass;
      const record = {
        runId: job.runId, scenarioId: scenario.id, arm: arm.id,
        repetition: job.repetition,
        status: executorResult.status === 'blocked' ? 'blocked' : 'completed',
        success: executorResult.status === 'blocked' ? undefined : success,
        startedAt: startedRunAt,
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
      };
      runs.push(record);
      log('run   ' + job.runId + ' ' + record.status
        + (record.success === undefined ? '' : record.success ? ' success' : ' failed')
        + ' ' + Math.round(durationMs / 1000) + 's'
        + (executorResult.iterations === null || executorResult.iterations === undefined
          ? '' : ' ' + executorResult.iterations + ' steps'));
    } finally {
      removeWorkspace(dir, log);
    }
    if (out) {
      const partialRuns = sortRuns(runs);
      writeResults(out, {
        schemaVersion: 2,
        benchmark: corpus.benchmark,
        status: 'in-progress',
        startedAt,
        finishedAt: null,
        executor,
        seed,
        repetitions,
        order,
        runs: partialRuns,
        summary: summarize(partialRuns),
      });
    }
  }

  const sorted = sortRuns(runs);
  const summary = summarize(sorted);
  const result = {
    schemaVersion: 2,
    benchmark: corpus.benchmark,
    status: summary.blocked === sorted.length ? 'blocked' : 'completed',
    startedAt,
    finishedAt: new Date().toISOString(),
    executor,
    seed,
    repetitions,
    corpus: info,
    order,
    runs: sorted,
    summary,
  };
  if (out) writeResults(out, result);
  return result;
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
}

function intArg(argv, name) {
  const raw = arg(argv, name);
  if (raw === undefined) return undefined;
  if (!/^[0-9]+$/.test(raw)) fail('INVALID_ARGS', name + ' needs an integer');
  return Number(raw);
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
    const seed = intArg(argv, '--seed') ?? DEFAULT_SEED;
    console.log(JSON.stringify({
      status: 'planned',
      ...info,
      seed,
      runs: plannedRuns(corpus, { seed }),
    }, null, 2));
    return 0;
  }
  if (cmd === 'run') {
    const result = execute(corpus, {
      executor: arg(argv, '--executor'),
      confirmSpend: argv.includes('--confirm-spend'),
      scenario: arg(argv, '--scenario'),
      arm: arg(argv, '--arm'),
      repetitions: intArg(argv, '--repetitions'),
      seed: intArg(argv, '--seed'),
      out: arg(argv, '--out'),
      resume: argv.includes('--resume'),
    });
    if (result.status === 'blocked') {
      console.log(JSON.stringify(result, null, 2));
      return 3;
    }
    console.log(JSON.stringify({
      status: result.status,
      benchmark: result.benchmark,
      summary: result.summary,
      out: arg(argv, '--out') ?? null,
    }, null, 2));
    return 0;
  }
  fail('INVALID_ARGS', 'unknown command ' + cmd);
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
