// SPDX-License-Identifier: Apache-2.0
// Minimal internal paired benchmark runner (task 432). Six small tasks run
// in separate temporary workspaces, once plain (baseline) and once after
// `scopegrain init` (harness). The runner — never the executor — decides
// success: acceptance commands are executed here and protected fixture
// files are hash-checked.
//
// Executors:
//   - `reference` (default local path): a DETERMINISTIC SIMULATED executor
//     that applies the corpus-declared reference solution files. It
//     substitutes a model and is not one; a pass here is harness plumbing
//     evidence, never a pass against a real model and never evidence that
//     Scopegrain improves model output quality.
//   - an external executor script (v1 contract: job JSON on stdin, JSON on
//     stdout). Requires --confirm-spend because it may spend real agent
//     time/credits. The job sent to external executors never contains the
//     reference solution files.
//
// Metrics are literal measurements with their method stated per run:
// runner-verified acceptance PASS, executor-reported attempts (rework =
// attempts - 1), wall-clock durations, and presented-context bytes with a
// declared utf8-bytes/4 token ESTIMATE. Real executor token consumption
// stays null/'unavailable' unless the executor itself reports it; nothing
// here synthesizes token numbers.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
const CORPUS = path.join(HERE, 'corpus.json');

// The mini corpus is a frozen contract like v1: the sample size is pinned
// so an accidental corpus edit cannot silently change what a run means.
const SCENARIO_COUNT = 6;
const MAX_ACCEPTANCE_TIMEOUT_MS = 10000;

export const REFERENCE_EXECUTOR = Object.freeze({
  id: 'deterministic-reference',
  kind: 'deterministic-simulated',
  model: null,
  declaration:
    'Deterministic simulated executor: applies the corpus-declared reference '
    + 'solution files; it substitutes a model and is never a pass against a '
    + 'real model (no es un modelo real).',
});

const LIMITS = Object.freeze([
  'The reference executor is deterministic and simulated: both arms pass by '
    + 'construction, so PASS parity here measures harness plumbing, not any '
    + 'model quality improvement from Scopegrain discipline.',
  'Context tokens are an estimate (utf8 bytes / 4, ceil) of the material '
    + 'available at executor start (prompt bytes plus every workspace file '
    + 'byte), not material actually read and not measured model consumption; '
    + 'executor tokens stay unavailable unless an external executor reports them.',
  'Six fixture tasks on one machine/OS; durations are single-run wall clock, '
    + 'not distributions.',
  'The real-model paired comparison remains eval/benchmarks/v1, blocked '
    + 'without credentials and explicit spend confirmation; the external '
    + 'pilot is a separate task.',
]);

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
  if (corpus.benchmark !== 'scopegrain-benchmark-mini-v1') {
    fail('CORPUS_INVALID', 'corpus.benchmark must be scopegrain-benchmark-mini-v1');
  }
  if (!Array.isArray(corpus.arms) || corpus.arms.length !== 2) {
    fail('CORPUS_INVALID', 'corpus.arms must contain exactly two arms');
  }
  const armIds = corpus.arms.map((a) => a.id).sort();
  if (armIds.join(',') !== 'baseline,harness') {
    fail('CORPUS_INVALID', 'corpus.arms must be exactly baseline and harness');
  }
  if (!Array.isArray(corpus.scenarios)
      || corpus.scenarios.length !== SCENARIO_COUNT) {
    fail('CORPUS_INVALID',
      `mini corpus must contain exactly ${SCENARIO_COUNT} scenarios`);
  }
  const taxonomy = corpus.taxonomy ?? null;
  if (taxonomy === null || typeof taxonomy !== 'object'
      || Array.isArray(taxonomy) || Object.keys(taxonomy).length === 0) {
    fail('CORPUS_INVALID', 'corpus.taxonomy must be a non-empty object');
  }
  const ids = new Set();
  for (const s of corpus.scenarios) {
    if (typeof s.id !== 'string' || !/^m[0-9]{2}-[a-z0-9-]+$/.test(s.id)) {
      fail('CORPUS_INVALID', `invalid scenario id ${s.id}`);
    }
    if (ids.has(s.id)) fail('CORPUS_INVALID', `duplicate scenario ${s.id}`);
    ids.add(s.id);
    if (typeof s.prompt !== 'string' || s.prompt.trim() === '') {
      fail('CORPUS_INVALID', `${s.id} needs a prompt`);
    }
    if (s.class === undefined
        || !Object.prototype.hasOwnProperty.call(taxonomy, s.class)) {
      fail('CORPUS_INVALID', `${s.id} declares unknown or missing class ${s.class}`);
    }
    if (!Number.isInteger(s.acceptanceTimeoutMs)
        || s.acceptanceTimeoutMs <= 0
        || s.acceptanceTimeoutMs > MAX_ACCEPTANCE_TIMEOUT_MS) {
      fail('CORPUS_INVALID',
        `${s.id} acceptanceTimeoutMs must be an integer in 1..${MAX_ACCEPTANCE_TIMEOUT_MS}`);
    }
    if (!s.fixture?.files || typeof s.fixture.files !== 'object'
        || Object.keys(s.fixture.files).length === 0) {
      fail('CORPUS_INVALID', `${s.id} needs fixture files`);
    }
    if (!s.solutionFiles || typeof s.solutionFiles !== 'object'
        || Object.keys(s.solutionFiles).length === 0) {
      fail('CORPUS_INVALID', `${s.id} needs reference solutionFiles`);
    }
    if (!Array.isArray(s.acceptance) || s.acceptance.length === 0
        || !s.acceptance.every((c) => Array.isArray(c) && c.length > 0
          && c.every((a) => typeof a === 'string'))) {
      fail('CORPUS_INVALID', `${s.id} needs literal acceptance commands`);
    }
    if (!Array.isArray(s.protectedFiles) || s.protectedFiles.length === 0) {
      fail('CORPUS_INVALID', `${s.id} needs protectedFiles`);
    }
    for (const rel of Object.keys(s.solutionFiles)) {
      if (s.protectedFiles.includes(rel)) {
        fail('CORPUS_INVALID',
          `${s.id} solutionFiles must not touch protected file ${rel}`);
      }
    }
  }
  const classes = {};
  for (const s of corpus.scenarios) {
    classes[s.class] = (classes[s.class] ?? 0) + 1;
  }
  return {
    pairs: corpus.scenarios.length,
    arms: corpus.arms.length,
    runs: corpus.scenarios.length * corpus.arms.length,
    classes,
  };
}

function writeFiles(files, dir) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.resolve(dir, rel);
    if (!abs.startsWith(path.resolve(dir) + path.sep)) {
      fail('CORPUS_INVALID', `fixture path escapes workspace: ${rel}`);
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
}

export function materialize(scenario, dir) {
  writeFiles(scenario.fixture.files, dir);
}

function applySolution(scenario, dir) {
  writeFiles(scenario.solutionFiles, dir);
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
  const t0 = Date.now();
  const p = spawnSync(process.execPath,
    [bin, 'init', '--project', dir, '--defaults', '--apply'],
    { cwd: REPO, encoding: 'utf8', timeout: 120000 });
  const durationMs = Date.now() - t0;
  if (p.status !== 0) {
    return {
      ok: false, durationMs,
      detail: (p.stderr || p.stdout || '').slice(0, 1000),
    };
  }
  return { ok: true, durationMs, detail: null };
}

function runAcceptance(scenario, dir) {
  const checks = [];
  for (const argv of scenario.acceptance) {
    const p = spawnSync(argv[0], argv.slice(1), {
      cwd: dir, encoding: 'utf8', timeout: scenario.acceptanceTimeoutMs,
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

// Same labelling as benchmark v1: a fixture that "fails" by timeout,
// missing module or syntax error is broken, not a task.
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

// Literal presented-material size: prompt bytes plus every regular file's
// byte length in the workspace at executor start (recursive, sorted walk).
function workspaceBytes(dir) {
  let total = 0;
  const walk = (current) => {
    const entries = fs.readdirSync(current, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const abs = path.join(current, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.isFile()) total += fs.statSync(abs).size;
    }
  };
  walk(dir);
  return total;
}

function contextMeasure(scenario, dir) {
  const promptBytes = Buffer.byteLength(scenario.prompt, 'utf8');
  const filesBytes = workspaceBytes(dir);
  const presentedBytes = promptBytes + filesBytes;
  return {
    promptBytes,
    workspaceBytes: filesBytes,
    presentedBytes,
    estimator: 'utf8-bytes/4',
  };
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
  validateCorpus(corpus);
  const results = [];
  for (const s of corpus.scenarios) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-bench-mini-fixture-'));
    const startedAt = Date.now();
    try {
      materialize(s, dir);
      const pristine = runAcceptance(s, dir);
      applySolution(s, dir);
      const solved = runAcceptance(s, dir);
      results.push({
        scenarioId: s.id,
        class: s.class,
        initiallyFails: !pristine.pass,
        failureKind: pristine.pass ? 'none' : failureKind(pristine.checks),
        solutionPasses: solved.pass,
        durationMs: Date.now() - startedAt,
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  return results;
}

function runExternalExecutor(executorPath, job, timeoutMs) {
  const p = spawnSync(process.execPath, [executorPath], {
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

function summarize(runs, scenarios) {
  const byArm = {};
  for (const arm of ['baseline', 'harness']) {
    const armRuns = runs.filter((r) => r.arm === arm);
    const attempts = armRuns
      .reduce((sum, r) => sum + (Number.isInteger(r.attempts) ? r.attempts : 0), 0);
    byArm[arm] = {
      total: armRuns.length,
      success: armRuns.filter((r) => r.success === true).length,
      attempts,
      rework: armRuns.reduce(
        (sum, r) => sum + (Number.isInteger(r.rework) ? r.rework : 0), 0),
    };
  }
  const paired = { bothPass: 0, baselineOnly: 0, harnessOnly: 0, neither: 0 };
  const byId = Object.fromEntries(runs.map((r) => [r.runId, r]));
  for (const s of scenarios) {
    const baseline = byId[`${s.id}--baseline`];
    const harness = byId[`${s.id}--harness`];
    const b = baseline?.success === true;
    const h = harness?.success === true;
    if (b && h) paired.bothPass += 1;
    else if (b) paired.baselineOnly += 1;
    else if (h) paired.harnessOnly += 1;
    else paired.neither += 1;
  }
  return {
    total: runs.length,
    success: runs.filter((r) => r.success === true).length,
    blocked: runs.filter((r) => r.status === 'blocked').length,
    failed: runs.filter((r) => r.status === 'completed'
      && r.success !== true).length,
    byArm,
    paired,
  };
}

export function execute(corpus, opts = {}) {
  validateCorpus(corpus);
  const isReference = opts.executor === 'reference';
  if (opts.executor === undefined || opts.executor === null) {
    return {
      status: 'blocked',
      reason: 'an --executor is required (reference or an external executor path)',
    };
  }
  let executorPath = null;
  if (!isReference) {
    executorPath = path.resolve(opts.executor);
    if (!fs.existsSync(executorPath)) {
      return { status: 'blocked', reason: `executor not found: ${executorPath}` };
    }
    if (opts.confirmSpend !== true) {
      return {
        status: 'blocked',
        reason: 'external execution may spend real agent time/credits; '
          + 'pass --confirm-spend (the local reference executor needs none)',
      };
    }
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
  const executor = isReference
    ? { ...REFERENCE_EXECUTOR }
    : {
        id: path.basename(executorPath),
        kind: 'external',
        model: null,
        declaration: 'External executor script; the runner does not declare '
          + 'its model — tokens/attempts are whatever it reports.',
      };
  const startedAt = new Date().toISOString();
  const runs = [];
  for (const scenario of scenarios) {
    for (const arm of arms) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-bench-mini-'));
      try {
        materialize(scenario, dir);
        const before = protectedHashes(scenario, dir);
        const pristine = runAcceptance(scenario, dir);
        let initDurationMs = null;
        let harnessInitialized = false;
        if (arm.id === 'harness') {
          const init = initHarness(dir);
          initDurationMs = init.durationMs;
          if (!init.ok) {
            runs.push({
              runId: `${scenario.id}--${arm.id}`, scenarioId: scenario.id,
              arm: arm.id, status: 'blocked',
              reason: `harness init failed: ${init.detail}`,
              initiallyFails: !pristine.pass,
              harnessInitialized: false,
              initDurationMs,
            });
            continue;
          }
          harnessInitialized = true;
        }
        const context = contextMeasure(scenario, dir);
        const timeoutMs = scenario.timeoutMs ?? 900000;
        const t0 = Date.now();
        let executorResult;
        if (isReference) {
          applySolution(scenario, dir);
          executorResult = { status: 'completed', attempts: 1 };
        } else {
          // External jobs never carry the reference solution files.
          const job = {
            runId: `${scenario.id}--${arm.id}`,
            scenarioId: scenario.id, arm: arm.id,
            prompt: scenario.prompt, workspace: dir,
            maxIterations: scenario.maxIterations,
            timeoutMs,
            confirmSpend: true,
          };
          executorResult = runExternalExecutor(executorPath, job, timeoutMs);
        }
        const durationMs = Date.now() - t0;
        const changed = protectedChanged(scenario, dir, before);
        const acceptance = executorResult.status === 'blocked'
          ? null : runAcceptance(scenario, dir);
        const success = executorResult.status === 'completed'
          && changed === null && acceptance !== null && acceptance.pass;
        const attempts = Number.isInteger(executorResult.attempts)
          ? executorResult.attempts
          : (Number.isInteger(executorResult.iterations)
            ? executorResult.iterations : null);
        const tokens = executorResult.tokens
          && typeof executorResult.tokens === 'object' ? executorResult.tokens : null;
        runs.push({
          runId: `${scenario.id}--${arm.id}`,
          scenarioId: scenario.id,
          arm: arm.id,
          status: executorResult.status === 'blocked' ? 'blocked' : 'completed',
          success: executorResult.status === 'blocked' ? undefined : success,
          durationMs,
          initDurationMs,
          harnessInitialized,
          initiallyFails: !pristine.pass,
          acceptance,
          protectedFilesChanged: changed,
          attempts,
          rework: attempts === null ? null : Math.max(0, attempts - 1),
          tokens,
          tokenPosture: tokens === null ? 'unavailable'
            : (executorResult.tokenPosture ?? 'unavailable'),
          interventions: executorResult.interventions ?? null,
          reason: executorResult.reason ?? null,
          context,
          contextTokensEstimate: {
            value: Math.ceil(context.presentedBytes / 4),
            estimator: 'utf8-bytes/4',
            posture: 'estimated',
          },
        });
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  }
  return {
    schemaVersion: 1,
    benchmark: corpus.benchmark,
    status: runs.some((r) => r.status === 'completed') ? 'completed' : 'blocked',
    startedAt,
    finishedAt: new Date().toISOString(),
    executor,
    declaration: executor.declaration,
    limits: [...LIMITS],
    runs,
    summary: summarize(runs, scenarios),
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
    if (out && result.status !== 'blocked') {
      const target = path.resolve(out);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, JSON.stringify(result, null, 2) + '\n');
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
