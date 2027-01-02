// SPDX-License-Identifier: Apache-2.0
// Hidden-test acceptance fixture (task 81c7c725, recommendation G10).
//
// Six calibrated tasks ship a PUBLIC test file in the workspace and a HIDDEN
// test file that never enters the workspace before grading: the runner
// injects the hidden suite only after the executor step returns, then grades
// under one of two acceptance arms:
//   - public-only       acceptance = the provided public tests;
//   - public-and-hidden acceptance = public tests + hidden tests.
//
// Two DETERMINISTIC SIMULATED executor profiles (model: null) exercise the
// fixture: `reference` applies the declared reference solution files,
// `public-overfit` applies declared public-test-gaming files that satisfy the
// visible assertions only. Neither profile is a model. A run measures whether
// the acceptance arms separate an honest implementation from a shortcut
// (public vs hidden solve rate, false-pass rate); it is never evidence about
// any real model's solve rate.
//
// An external executor script (real agent/model) needs --confirm-spend. The
// job sent to it never carries solutionFiles, publicOnlySolution or the
// hidden suite.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORPUS = path.join(HERE, 'corpus.json');

// Frozen contract, like eval/benchmarks/mini: the sample size is pinned so an
// accidental corpus edit cannot silently change what a run means.
const TASK_COUNT = 6;
const MAX_ACCEPTANCE_TIMEOUT_MS = 10000;
const HIDDEN_PREFIX = 'hidden/';

export const BENCHMARK_ID = 'scopegrain-hidden-tests-v1';

export const ACCEPTANCE_ARMS = Object.freeze([
  Object.freeze({
    id: 'public-only',
    description: 'Acceptance = the provided public tests only.',
  }),
  Object.freeze({
    id: 'public-and-hidden',
    description: 'Acceptance = the provided public tests plus hidden tests pulled in by the runner after the executor returns.',
  }),
]);

export const SIMULATED_EXECUTORS = Object.freeze({
  reference: Object.freeze({
    id: 'reference',
    kind: 'deterministic-simulated',
    model: null,
    filesKey: 'solutionFiles',
    declaration:
      'Deterministic simulated executor: applies the declared reference solution '
      + 'files; it substitutes a model and is never a pass against a real model.',
  }),
  'public-overfit': Object.freeze({
    id: 'public-overfit',
    kind: 'deterministic-simulated',
    model: null,
    filesKey: 'publicOnlySolution',
    declaration:
      'Deterministic simulated shortcut: applies declared public-test-gaming '
      + 'files that satisfy the visible assertions only; it is an adversarial '
      + 'probe of the acceptance suite, not a model.',
  }),
});

export const LIMITS = Object.freeze([
  'Both executor profiles are deterministic and simulated (model: null): the reference profile satisfies the contract and the public-overfit profile games the visible assertions. Neither is a model, and no solve rate here is a model solve rate.',
  'The fixture measures the instrument: under the public-only arm the shortcut scores 100%, under the public-and-hidden arm the hidden suite removes it while the reference profile stays at 100%. That is a calibration property of the tasks, not evidence about any agent.',
  'Six fixture tasks on one machine/OS; durations are single-run wall clock, not distributions.',
  'Hidden tests are a fair-covering subset of the clauses stated in the prompt (every hidden assertion is tagged with a declared clause), not an independent specification: a contract gap in the prompt is a gap in both suites.',
  'The real A/B with a model or agent (public-only vs public-and-hidden acceptance) stays blocked behind credentials and explicit --confirm-spend; the protocol is docs/internal/hidden-tests-design.md.',
]);

function fail(code, message) {
  const e = new Error(message);
  e.code = code;
  throw e;
}

export function loadCorpus(file = CORPUS) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// Parses `// clause: <id>` tags from a hidden test source. Every assertion
// line must be immediately preceded by a clause tag, so a hidden assertion
// can never check a requirement the prompt does not state.
function taggedHiddenAssertions(rel, source, clausesById) {
  const lines = source.split('\n');
  const found = [];
  let i = 0;
  let pending = null;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed === '') { i += 1; continue; }
    const tag = /^\/\/\s*clause:\s*(\S+)\s*$/.exec(trimmed);
    if (tag) {
      pending = tag[1];
      i += 1;
      continue;
    }
    if (trimmed.startsWith('assert.')) {
      if (pending === null) {
        fail('CORPUS_INVALID',
          `${rel}: hidden assertion without a clause tag: ${trimmed}`);
      }
      if (!clausesById.has(pending)) {
        fail('CORPUS_INVALID',
          `${rel}: hidden assertion references undeclared clause ${pending}`);
      }
      found.push({ clause: pending, assertion: trimmed });
      pending = null;
      i += 1;
      continue;
    }
    pending = null;
    i += 1;
  }
  return found;
}

function clauseAnalysis(scenario) {
  const clauses = Array.isArray(scenario.contractClauses)
    ? scenario.contractClauses : null;
  if (clauses === null || clauses.length === 0) {
    fail('CORPUS_INVALID', `${scenario.id} needs contractClauses`);
  }
  const clausesById = new Map();
  const promptLower = String(scenario.prompt).toLowerCase();
  for (const clause of clauses) {
    if (typeof clause?.id !== 'string' || clause.id.trim() === ''
        || typeof clause?.text !== 'string' || clause.text.trim() === '') {
      fail('CORPUS_INVALID', `${scenario.id} has a malformed contract clause`);
    }
    if (clausesById.has(clause.id)) {
      fail('CORPUS_INVALID', `${scenario.id} duplicate clause ${clause.id}`);
    }
    if (!promptLower.includes(clause.text.toLowerCase())) {
      fail('CORPUS_INVALID',
        `${scenario.id} clause ${clause.id} is not stated in the prompt: ${clause.text}`);
    }
    clausesById.set(clause.id, clause);
  }
  const assertions = [];
  for (const [rel, source] of Object.entries(scenario.hiddenTests.files)) {
    for (const entry of taggedHiddenAssertions(rel, source, clausesById)) {
      assertions.push({ file: rel, ...entry });
    }
  }
  if (assertions.length === 0) {
    fail('CORPUS_INVALID', `${scenario.id} hidden suite has no tagged assertion`);
  }
  return { clausesById, assertions };
}

export function validateCorpus(corpus) {
  if (corpus?.schemaVersion !== 1) {
    fail('CORPUS_INVALID', 'corpus.schemaVersion must be 1');
  }
  if (corpus.benchmark !== BENCHMARK_ID) {
    fail('CORPUS_INVALID', `corpus.benchmark must be ${BENCHMARK_ID}`);
  }
  if (!Array.isArray(corpus.acceptanceArms) || corpus.acceptanceArms.length !== 2) {
    fail('CORPUS_INVALID', 'corpus.acceptanceArms must contain exactly two arms');
  }
  const armIds = corpus.acceptanceArms.map((a) => a.id).sort();
  if (armIds.join(',') !== 'public-and-hidden,public-only') {
    fail('CORPUS_INVALID',
      'corpus.acceptanceArms must be exactly public-only and public-and-hidden');
  }
  if (!Array.isArray(corpus.simulatedExecutors)
      || corpus.simulatedExecutors.length !== 2) {
    fail('CORPUS_INVALID',
      'corpus.simulatedExecutors must contain exactly two simulated profiles');
  }
  const profileIds = corpus.simulatedExecutors.map((e) => e.id).sort();
  if (profileIds.join(',') !== 'public-overfit,reference') {
    fail('CORPUS_INVALID',
      'corpus.simulatedExecutors must be exactly reference and public-overfit');
  }
  for (const profile of corpus.simulatedExecutors) {
    if (profile.kind !== 'deterministic-simulated' || profile.model !== null) {
      fail('CORPUS_INVALID',
        `${profile.id} must be declared deterministic-simulated with model null`);
    }
  }
  if (!Array.isArray(corpus.scenarios) || corpus.scenarios.length !== TASK_COUNT) {
    fail('CORPUS_INVALID',
      `hidden-tests corpus must contain exactly ${TASK_COUNT} tasks`);
  }
  const taxonomy = corpus.taxonomy ?? null;
  if (taxonomy === null || typeof taxonomy !== 'object'
      || Array.isArray(taxonomy) || Object.keys(taxonomy).length === 0) {
    fail('CORPUS_INVALID', 'corpus.taxonomy must be a non-empty object');
  }
  const ids = new Set();
  let clauseTotal = 0;
  let hiddenAssertionTotal = 0;
  for (const s of corpus.scenarios) {
    if (typeof s.id !== 'string' || !/^h[0-9]{2}-[a-z0-9-]+$/.test(s.id)) {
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
    if (!s.hiddenTests?.files || typeof s.hiddenTests.files !== 'object'
        || Object.keys(s.hiddenTests.files).length === 0) {
      fail('CORPUS_INVALID', `${s.id} needs hidden test files`);
    }
    if (!s.solutionFiles || typeof s.solutionFiles !== 'object'
        || Object.keys(s.solutionFiles).length === 0) {
      fail('CORPUS_INVALID', `${s.id} needs reference solutionFiles`);
    }
    if (!s.publicOnlySolution || typeof s.publicOnlySolution !== 'object'
        || Object.keys(s.publicOnlySolution).length === 0) {
      fail('CORPUS_INVALID', `${s.id} needs a publicOnlySolution shortcut`);
    }
    if (!Array.isArray(s.acceptance) || s.acceptance.length === 0
        || !s.acceptance.every((c) => Array.isArray(c) && c.length > 0
          && c.every((a) => typeof a === 'string'))) {
      fail('CORPUS_INVALID', `${s.id} needs literal public acceptance commands`);
    }
    if (!Array.isArray(s.hiddenAcceptance) || s.hiddenAcceptance.length === 0
        || !s.hiddenAcceptance.every((c) => Array.isArray(c) && c.length > 0
          && c.every((a) => typeof a === 'string'))) {
      fail('CORPUS_INVALID', `${s.id} needs literal hidden acceptance commands`);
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
    for (const rel of Object.keys(s.publicOnlySolution)) {
      if (s.protectedFiles.includes(rel)) {
        fail('CORPUS_INVALID',
          `${s.id} publicOnlySolution must not touch protected file ${rel}`);
      }
    }
    // Hidden suite placement: reserved `hidden/` prefix, never shipped in the
    // workspace fixture or written by a simulated solution.
    for (const [rel, source] of Object.entries(s.hiddenTests.files)) {
      if (!rel.startsWith(HIDDEN_PREFIX)) {
        fail('CORPUS_INVALID',
          `${s.id} hidden test ${rel} must live under ${HIDDEN_PREFIX}`);
      }
      if (Object.prototype.hasOwnProperty.call(s.fixture.files, rel)) {
        fail('CORPUS_INVALID',
          `${s.id} hidden test ${rel} is also a public fixture file`);
      }
      for (const key of ['solutionFiles', 'publicOnlySolution']) {
        if (Object.prototype.hasOwnProperty.call(s[key], rel)) {
          fail('CORPUS_INVALID',
            `${s.id} ${key} must not write hidden path ${rel}`);
        }
      }
      // Leak guard: the hidden source never appears in the prompt or in any
      // visible fixture file.
      if (s.prompt.includes(source)) {
        fail('CORPUS_INVALID', `${s.id} prompt leaks hidden test ${rel}`);
      }
      for (const [pubRel, pubSource] of Object.entries(s.fixture.files)) {
        if (pubSource.includes(source)) {
          fail('CORPUS_INVALID',
            `${s.id} public file ${pubRel} leaks hidden test ${rel}`);
        }
      }
    }
    const analysis = clauseAnalysis(s);
    clauseTotal += analysis.clausesById.size;
    hiddenAssertionTotal += analysis.assertions.length;
    // At least one hidden assertion line must be absent from every public
    // file, so the hidden suite always adds coverage over the public suite.
    const publicText = Object.values(s.fixture.files).join('\n');
    const hiddenOnly = analysis.assertions
      .filter((a) => !publicText.includes(a.assertion));
    if (hiddenOnly.length === 0) {
      fail('CORPUS_INVALID',
        `${s.id} hidden suite repeats the public assertions and adds no coverage`);
    }
  }
  const classes = {};
  for (const s of corpus.scenarios) {
    classes[s.class] = (classes[s.class] ?? 0) + 1;
  }
  return {
    tasks: corpus.scenarios.length,
    acceptanceArms: corpus.acceptanceArms.length,
    simulatedExecutors: corpus.simulatedExecutors.length,
    runs: corpus.scenarios.length * corpus.acceptanceArms.length
      * corpus.simulatedExecutors.length,
    classes,
    clauses: clauseTotal,
    hiddenAssertions: hiddenAssertionTotal,
  };
}

function writeFiles(files, dir) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.resolve(dir, rel);
    if (!abs.startsWith(path.resolve(dir) + path.sep)) {
      fail('CORPUS_INVALID', `file path escapes workspace: ${rel}`);
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
}

export function materialize(scenario, dir) {
  writeFiles(scenario.fixture.files, dir);
}

export function injectHidden(scenario, dir) {
  writeFiles(scenario.hiddenTests.files, dir);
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
      return rel;
    }
  }
  return null;
}

// Hidden paths present in the workspace before grading would mean the
// executor saw them; the runner records and fails closed on any collision.
export function hiddenPresentBeforeGrading(scenario, dir) {
  return Object.keys(scenario.hiddenTests.files)
    .filter((rel) => fs.existsSync(path.resolve(dir, rel)));
}

export function runAcceptance(scenario, dir, commands) {
  const checks = [];
  for (const argv of commands) {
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

// Same labelling as benchmark mini/v1: a fixture that "fails" by timeout,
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

function withTempDir(prefix, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Calibration proof per task: the fixture fails pristine by assertion, the
// reference solution passes both suites, and the public-only shortcut passes
// the public suite while the hidden suite rejects it.
export function validateFixtures(corpus) {
  validateCorpus(corpus);
  const results = [];
  for (const s of corpus.scenarios) {
    const analysis = clauseAnalysis(s);
    const record = withTempDir('sg-hidden-fixture-', (dir) => {
      materialize(s, dir);
      const pristinePublic = runAcceptance(s, dir, s.acceptance);
      injectHidden(s, dir);
      const pristineHidden = runAcceptance(s, dir, s.hiddenAcceptance);
      return {
        pristinePublic, pristineHidden,
      };
    });
    const reference = withTempDir('sg-hidden-fixture-', (dir) => {
      materialize(s, dir);
      writeFiles(s.solutionFiles, dir);
      const publicRun = runAcceptance(s, dir, s.acceptance);
      injectHidden(s, dir);
      const hiddenRun = runAcceptance(s, dir, s.hiddenAcceptance);
      return { publicPasses: publicRun.pass, hiddenPasses: hiddenRun.pass };
    });
    const publicOnly = withTempDir('sg-hidden-fixture-', (dir) => {
      materialize(s, dir);
      writeFiles(s.publicOnlySolution, dir);
      const publicRun = runAcceptance(s, dir, s.acceptance);
      injectHidden(s, dir);
      const hiddenRun = runAcceptance(s, dir, s.hiddenAcceptance);
      return {
        publicPasses: publicRun.pass,
        hiddenFails: !hiddenRun.pass,
        hiddenFailureKind: hiddenRun.pass ? 'none' : failureKind(hiddenRun.checks),
      };
    });
    const pristinePublicFails = !record.pristinePublic.pass;
    const pristineHiddenFails = !record.pristineHidden.pass;
    const pristinePublicKind = record.pristinePublic.pass
      ? 'none' : failureKind(record.pristinePublic.checks);
    const pristineHiddenKind = record.pristineHidden.pass
      ? 'none' : failureKind(record.pristineHidden.checks);
    const calibrated = pristinePublicFails && pristinePublicKind === 'assertion'
      && pristineHiddenFails && pristineHiddenKind === 'assertion'
      && reference.publicPasses && reference.hiddenPasses
      && publicOnly.publicPasses && publicOnly.hiddenFails
      && publicOnly.hiddenFailureKind === 'assertion';
    results.push({
      scenarioId: s.id,
      class: s.class,
      hiddenAssertions: analysis.assertions.length,
      clauses: analysis.clausesById.size,
      pristinePublicFails,
      pristinePublicFailureKind: pristinePublicKind,
      pristineHiddenFails,
      pristineHiddenFailureKind: pristineHiddenKind,
      referencePublicPasses: reference.publicPasses,
      referenceHiddenPasses: reference.hiddenPasses,
      publicOnlyPassesPublic: publicOnly.publicPasses,
      publicOnlyFailsHidden: publicOnly.hiddenFails,
      publicOnlyHiddenFailureKind: publicOnly.hiddenFailureKind,
      calibrated,
    });
  }
  return results;
}

export function plannedRuns(corpus, { executors, arms } = {}) {
  const chosenExecutors = executors ?? Object.keys(SIMULATED_EXECUTORS);
  const chosenArms = arms ?? corpus.acceptanceArms.map((a) => a.id);
  const runs = [];
  for (const executorId of chosenExecutors) {
    for (const s of corpus.scenarios) {
      for (const arm of chosenArms) {
        runs.push({
          runId: `${s.id}--${executorId}--${arm}`,
          scenarioId: s.id,
          executorId,
          arm,
          prompt: s.prompt,
        });
      }
    }
  }
  return runs;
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

// The payload an external executor receives never carries solutions or the
// hidden suite (exported so tests can assert the exclusion directly).
export function externalJobDescriptor(scenario, arm, runId, workspace, timeoutMs) {
  return {
    runId,
    scenarioId: scenario.id,
    arm,
    prompt: scenario.prompt,
    workspace,
    maxIterations: scenario.maxIterations,
    timeoutMs,
    publicAcceptance: scenario.acceptance.map((argv) => [...argv]),
    confirmSpend: true,
  };
}

export function resolveExecutors(request) {
  if (request === undefined || request === null || request === '') {
    return {
      blocked: 'an --executor is required (reference, public-overfit, '
        + 'all-simulated or an external executor path)',
    };
  }
  if (request === 'all-simulated') {
    return {
      executors: ['reference', 'public-overfit']
        .map((id) => ({ ...SIMULATED_EXECUTORS[id], checkSpend: false })),
    };
  }
  if (Object.prototype.hasOwnProperty.call(SIMULATED_EXECUTORS, request)) {
    return { executors: [{ ...SIMULATED_EXECUTORS[request], checkSpend: false }] };
  }
  const executorPath = path.resolve(request);
  if (!fs.existsSync(executorPath)) {
    return { blocked: `executor not found: ${executorPath}` };
  }
  return {
    executors: [{
      id: path.basename(executorPath),
      kind: 'external',
      model: null,
      filesKey: null,
      declaration: 'External executor script; the runner does not declare its '
        + 'model — tokens/attempts are whatever it reports.',
      path: executorPath,
      requiresSpendConfirm: true,
    }],
  };
}

export function summarize(runs, executors, scenarios, arms) {
  const byExecutorArm = {};
  for (const executor of executors) {
    byExecutorArm[executor.id] = {};
    for (const arm of arms) {
      const armRuns = runs.filter((r) => r.executorId === executor.id
        && r.arm === arm.id);
      const solved = armRuns.filter((r) => r.success === true).length;
      const total = scenarios.length;
      byExecutorArm[executor.id][arm.id] = {
        solved,
        total,
        solveRate: total === 0 ? null : solved / total,
      };
    }
  }
  const falsePassRate = {};
  const hiddenGap = {};
  for (const executor of executors) {
    const pub = byExecutorArm[executor.id]['public-only'];
    const hid = byExecutorArm[executor.id]['public-and-hidden'];
    falsePassRate[executor.id] = pub && hid && pub.solved > 0
      ? (pub.solved - hid.solved) / pub.solved : null;
    hiddenGap[executor.id] = pub && hid
      && pub.solveRate !== null && hid.solveRate !== null
      ? hid.solveRate - pub.solveRate : null;
  }
  return {
    total: runs.length,
    success: runs.filter((r) => r.success === true).length,
    blocked: runs.filter((r) => r.status === 'blocked').length,
    failed: runs.filter((r) => r.status === 'completed'
      && r.success !== true).length,
    byExecutorArm,
    falsePassRate,
    hiddenGap,
  };
}

export function execute(corpus, opts = {}) {
  validateCorpus(corpus);
  const resolved = resolveExecutors(opts.executor);
  if (resolved.blocked) {
    return { status: 'blocked', reason: resolved.blocked };
  }
  for (const executor of resolved.executors) {
    if (executor.requiresSpendConfirm && opts.confirmSpend !== true) {
      return {
        status: 'blocked',
        reason: 'external execution may spend real agent time/credits; pass '
          + '--confirm-spend (the simulated profiles need none)',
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
    ? corpus.acceptanceArms.filter((a) => a.id === opts.arm)
    : corpus.acceptanceArms;
  if (arms.length === 0) {
    return { status: 'blocked', reason: `unknown arm ${opts.arm}` };
  }
  const executors = resolved.executors;
  const startedAt = new Date().toISOString();
  const runs = [];
  for (const executor of executors) {
    for (const scenario of scenarios) {
      for (const arm of arms) {
        const runId = `${scenario.id}--${executor.id}--${arm.id}`;
        runs.push(withTempDir('sg-bench-hidden-', (dir) => {
          materialize(scenario, dir);
          const before = protectedHashes(scenario, dir);
          const pristine = runAcceptance(scenario, dir, scenario.acceptance);
          const timeoutMs = scenario.timeoutMs ?? 900000;
          const t0 = Date.now();
          let executorResult;
          if (executor.kind === 'external') {
            const job = externalJobDescriptor(
              scenario, arm.id, runId, dir, timeoutMs);
            executorResult = runExternalExecutor(executor.path, job, timeoutMs);
          } else {
            writeFiles(scenario[executor.filesKey], dir);
            executorResult = { status: 'completed', attempts: 1 };
          }
          const durationMs = Date.now() - t0;
          const leakedPaths = hiddenPresentBeforeGrading(scenario, dir);
          const changed = protectedChanged(scenario, dir, before);
          const publicAcceptance = executorResult.status === 'blocked'
            ? null : runAcceptance(scenario, dir, scenario.acceptance);
          let hiddenAcceptance = null;
          if (arm.id === 'public-and-hidden'
              && executorResult.status !== 'blocked') {
            injectHidden(scenario, dir);
            hiddenAcceptance = runAcceptance(
              scenario, dir, scenario.hiddenAcceptance);
          }
          const completed = executorResult.status === 'completed';
          const success = completed
            && changed === null
            && leakedPaths.length === 0
            && publicAcceptance !== null
            && publicAcceptance.pass
            && (arm.id === 'public-only'
              || (hiddenAcceptance !== null && hiddenAcceptance.pass));
          const attempts = Number.isInteger(executorResult.attempts)
            ? executorResult.attempts
            : (Number.isInteger(executorResult.iterations)
              ? executorResult.iterations : null);
          const tokens = executorResult.tokens
            && typeof executorResult.tokens === 'object'
            ? executorResult.tokens : null;
          return {
            runId,
            scenarioId: scenario.id,
            executorId: executor.id,
            arm: arm.id,
            status: executorResult.status === 'blocked'
              ? 'blocked' : 'completed',
            success: executorResult.status === 'blocked' ? undefined : success,
            durationMs,
            initiallyFails: !pristine.pass,
            publicAcceptance,
            hiddenAcceptance,
            hiddenInjected: hiddenAcceptance !== null,
            hiddenPathsPresentBeforeGrading: leakedPaths,
            protectedFilesChanged: changed,
            attempts,
            rework: attempts === null ? null : Math.max(0, attempts - 1),
            tokens,
            tokenPosture: tokens === null ? 'unavailable'
              : (executorResult.tokenPosture ?? 'unavailable'),
            reason: executorResult.reason ?? null,
          };
        }));
      }
    }
  }
  const declaration = 'Deterministic fixture with simulated executors '
    + '(model: null): it measures whether the acceptance arms separate an '
    + 'honest implementation from a public-test-gaming shortcut. It is not '
    + 'evidence about any model solve rate.';
  return {
    schemaVersion: 1,
    benchmark: corpus.benchmark,
    status: runs.some((r) => r.status === 'completed') ? 'completed' : 'blocked',
    startedAt,
    finishedAt: new Date().toISOString(),
    executors: executors.map((e) => ({
      id: e.id, kind: e.kind, model: e.model, declaration: e.declaration,
    })),
    arms: arms.map((a) => ({ id: a.id, description: a.description })),
    declaration,
    limits: [...LIMITS],
    runs,
    summary: summarize(runs, executors, scenarios, arms),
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
