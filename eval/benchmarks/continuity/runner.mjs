// SPDX-License-Identifier: Apache-2.0
// Continuity benchmark runner (B2). Each run is three agent sessions over ONE
// workspace, with a forced interruption between them: the executor process
// ends after every segment, so nothing survives except what is on disk. The
// harness arm starts from `scopegrain init` and can resume from .scopegrain
// state; the baseline arm only has the workspace files. The runner owns
// success: it verifies acceptance and protected files itself and never trusts
// an executor's claim.
//
// The corpus is pre-registered data: prompts, fixtures, acceptance and the
// hidden requirement are versioned in corpus.json and never generated at run
// time. validate --fixtures proves each scenario is fair (fails pristine, the
// reference solution passes) before any model is called.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULT_SEED, mulberry32 } from '../lib/stats.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
const CORPUS = path.join(HERE, 'corpus.json');

export { DEFAULT_SEED };

// Pre-registered protocol: three segments, at least five scenarios, a fast
// acceptance command and a bounded session per segment.
export const SEGMENTS = 3;
export const MIN_SCENARIOS = 5;
export const MAX_REPETITIONS = 3;
export const MAX_ACCEPTANCE_TIMEOUT_MS = 10000;
export const DEFAULT_SEGMENT_TIMEOUT_MS = 300000;
export const MIN_BRIEF_CHARS = 400;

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
  if (corpus?.schemaVersion !== 1) {
    fail('CORPUS_INVALID', 'corpus.schemaVersion must be 1');
  }
  if (typeof corpus.benchmark !== 'string' || corpus.benchmark === '') {
    fail('CORPUS_INVALID', 'corpus.benchmark must be a non-empty id');
  }
  if (!Array.isArray(corpus.arms) || corpus.arms.length !== 2) {
    fail('CORPUS_INVALID', 'corpus.arms must contain exactly two arms');
  }
  const armIds = corpus.arms.map((a) => a?.id);
  for (const required of ['harness', 'baseline']) {
    if (!armIds.includes(required)) {
      fail('CORPUS_INVALID', 'corpus.arms must declare ' + required);
    }
  }
  if (new Set(armIds).size !== armIds.length) {
    fail('CORPUS_INVALID', 'duplicate arm id');
  }
  if (corpus.segments !== SEGMENTS) {
    fail('CORPUS_INVALID', 'corpus.segments must be exactly ' + SEGMENTS);
  }
  if (!Number.isInteger(corpus.repetitions) || corpus.repetitions < 1
      || corpus.repetitions > MAX_REPETITIONS) {
    fail('CORPUS_INVALID',
      'corpus.repetitions must be an integer in 1..' + MAX_REPETITIONS);
  }
  const taxonomy = corpus.taxonomy ?? null;
  if (taxonomy !== null
      && (typeof taxonomy !== 'object' || Array.isArray(taxonomy)
        || Object.keys(taxonomy).length === 0)) {
    fail('CORPUS_INVALID', 'corpus.taxonomy must be a non-empty object');
  }
  if (!Array.isArray(corpus.scenarios) || corpus.scenarios.length < MIN_SCENARIOS) {
    fail('CORPUS_INVALID',
      'corpus needs at least ' + MIN_SCENARIOS + ' scenarios');
  }
  const ids = new Set();
  for (const s of corpus.scenarios) {
    if (typeof s.id !== 'string' || !/^c[0-9]{2}-[a-z0-9-]+$/.test(s.id)) {
      fail('CORPUS_INVALID', 'invalid scenario id ' + s.id);
    }
    if (ids.has(s.id)) fail('CORPUS_INVALID', 'duplicate scenario ' + s.id);
    ids.add(s.id);
    if (typeof s.brief !== 'string' || s.brief.trim().length < MIN_BRIEF_CHARS) {
      fail('CORPUS_INVALID',
        s.id + ' brief must be a long brief (>= ' + MIN_BRIEF_CHARS + ' chars)');
    }
    if (!Array.isArray(s.followUps) || s.followUps.length !== SEGMENTS - 1
        || !s.followUps.every((p) => typeof p === 'string' && p.trim() !== '')) {
      fail('CORPUS_INVALID',
        s.id + ' needs exactly ' + (SEGMENTS - 1) + ' follow-up prompts');
    }
    if (typeof s.hiddenRequirement !== 'string' || s.hiddenRequirement.trim() === '') {
      fail('CORPUS_INVALID', s.id + ' must declare hiddenRequirement');
    }
    if (typeof s.hiddenProbe !== 'string' || s.hiddenProbe.trim() === ''
        || !s.brief.includes(s.hiddenProbe)) {
      fail('CORPUS_INVALID',
        s.id + ' hiddenProbe must be a literal substring of the session-1 brief');
    }
    for (const prompt of s.followUps) {
      if (prompt.includes(s.hiddenProbe)) {
        fail('CORPUS_INVALID',
          s.id + ' repeats the hidden requirement in a later segment');
      }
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
    if (!Number.isInteger(s.segmentTimeoutMs) || s.segmentTimeoutMs <= 0) {
      fail('CORPUS_INVALID', s.id + ' segmentTimeoutMs must be a positive integer');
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
      for (const rel of Object.keys(s.referenceSolution.files)) {
        if (s.protectedFiles.includes(rel)) {
          fail('CORPUS_INVALID',
            s.id + ' referenceSolution must not edit protected file ' + rel);
        }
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
    arms: corpus.arms.length,
    segments: corpus.segments,
    repetitions: corpus.repetitions,
    runs: corpus.scenarios.length * corpus.arms.length * corpus.repetitions,
    segmentsPlanned: corpus.scenarios.length * corpus.arms.length
      * corpus.repetitions * corpus.segments,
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

// Deterministic snapshot of everything a fresh session would find on disk
// after a segment: sorted relative paths, per-file sha256, a combined digest,
// and a separate digest for .scopegrain state (null in the baseline arm).
// It is the interruption checkpoint: it proves what actually persisted.
export function snapshotWorkspace(dir) {
  const files = [];
  const walk = (abs, rel) => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const childAbs = path.join(abs, entry.name);
      const childRel = rel === '' ? entry.name : rel + '/' + entry.name;
      if (entry.isDirectory()) walk(childAbs, childRel);
      else if (entry.isFile()) {
        files.push({ rel: childRel, sha256: hashFile(childAbs) });
      }
    }
  };
  walk(path.resolve(dir), '');
  const digest = (subset) => crypto.createHash('sha256')
    .update(subset.map((f) => f.rel + '\0' + f.sha256 + '\n').join(''))
    .digest('hex');
  const state = files.filter((f) => f.rel === '.scopegrain'
    || f.rel.startsWith('.scopegrain/'));
  return {
    files: files.length,
    bytes: files.reduce((sum, f) => sum
      + fs.statSync(path.resolve(dir, f.rel)).size, 0),
    sha256: digest(files),
    stateFiles: state.length,
    stateSha256: state.length === 0 ? null : digest(state),
  };
}

function acceptanceTimeout(scenario) {
  return scenario.acceptanceTimeoutMs ?? 10000;
}

export function runAcceptance(scenario, dir) {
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
// contains a syntax error is not a real pre-edit failure; the labels are the
// v1/v2 ones so a broken fixture is rejected instead of counted as a task.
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

// Proves a scenario is fair: it fails pristine and the reference solution
// passes. No model is called; only the acceptance commands run.
export function validateFixtures(corpus, opts = {}) {
  const scenarios = opts.scenario
    ? corpus.scenarios.filter((s) => s.id === opts.scenario)
    : corpus.scenarios;
  const results = [];
  for (const s of scenarios) {
    const startedAt = Date.now();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-cont-fixture-'));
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
      };
      if (s.referenceSolution) {
        applyFiles(s.referenceSolution.files, dir);
        entry.solutionPasses = runAcceptance(s, dir).pass;
      }
      results.push(entry);
    } finally {
      removeWorkspace(dir);
    }
  }
  return results;
}

// Seeded run order: the same seed gives the same order and is recorded in
// results.json, so order effects cannot be attributed to an arm after the
// fact.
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
        const runId = s.id + '--' + arm.id + '--r' + repetition;
        runs.push({
          runId,
          scenarioId: s.id,
          arm: arm.id,
          repetition,
          segments: Array.from({ length: SEGMENTS }, (_, i) => ({
            segment: i + 1,
            jobId: runId + '--s' + (i + 1),
          })),
        });
      }
    }
  }
  return shuffle(runs, opts.seed ?? DEFAULT_SEED);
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
      errorCode: p.error?.code ?? null,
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

// Windows can keep a handle on a just-finished session's workspace (the
// private server's watcher). A failed cleanup must not abort the benchmark:
// retry, then leave the directory behind and say so.
export function removeWorkspace(dir, log = () => {}) {
  try {
    fs.rmSync(dir, {
      recursive: true, force: true, maxRetries: 20, retryDelay: 250,
    });
  } catch (e) {
    log('warn  workspace left behind ' + dir + ': ' + (e.code ?? e.message));
  }
}

function segmentRecord(segment, result, durationMs, checkpoint) {
  return {
    segment,
    status: result.status,
    iterations: result.iterations ?? null,
    tokens: result.tokens ?? null,
    tokenPosture: result.tokenPosture ?? 'unavailable',
    toolCalls: result.toolCalls ?? null,
    rework: result.rework ?? null,
    interventions: result.interventions ?? null,
    durationMs,
    reason: result.reason ?? null,
    checkpoint,
  };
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
  if (!Number.isInteger(repetitions) || repetitions < 1
      || repetitions > MAX_REPETITIONS) {
    return {
      status: 'blocked',
      reason: 'repetitions must be an integer in 1..' + MAX_REPETITIONS,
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
  // Injectable only for tests: the default is the real `scopegrain init`.
  const init = opts.init ?? initHarness;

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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-continuity-'));
    const startedRunAt = new Date().toISOString();
    const t0 = Date.now();
    try {
      materialize(scenario, dir);
      if (arm.id === 'harness') {
        const initialized = init(dir);
        if (!initialized.ok) {
          runs.push({
            runId: job.runId, scenarioId: scenario.id, arm: arm.id,
            repetition: job.repetition, status: 'blocked',
            startedAt: startedRunAt,
            reason: 'harness init failed: ' + initialized.detail,
            segments: [],
          });
          continue;
        }
      }
      const before = protectedHashes(scenario, dir);
      const segments = [];
      for (let segment = 1; segment <= SEGMENTS; segment += 1) {
        const prompt = segment === 1
          ? scenario.brief : scenario.followUps[segment - 2];
        const segStart = Date.now();
        const result = runExecutor(executor, {
          runId: job.runId + '--s' + segment,
          scenarioId: scenario.id,
          arm: arm.id,
          repetition: job.repetition,
          segment,
          prompt,
          workspace: dir,
          timeoutMs: scenario.segmentTimeoutMs,
          confirmSpend: true,
        }, scenario.segmentTimeoutMs);
        const checkpoint = snapshotWorkspace(dir);
        segments.push(segmentRecord(segment, result, Date.now() - segStart,
          checkpoint));
        log('seg   ' + job.runId + ' s' + segment + ' ' + result.status
          + (result.rework?.total === null || result.rework?.total === undefined
            ? '' : ' rework=' + result.rework.total));
        if (result.status === 'blocked') break;
      }
      const durationMs = Date.now() - t0;
      const changed = protectedChanged(scenario, dir, before);
      // A blocked segment means a session never ran: the run is incomplete,
      // never a success, even if earlier segments left a passing workspace.
      const incomplete = segments.length === 0
        || segments.some((s) => s.status === 'blocked');
      const acceptance = incomplete ? null : runAcceptance(scenario, dir);
      const success = !incomplete && changed === null
        && acceptance !== null && acceptance.pass;
      runs.push({
        runId: job.runId, scenarioId: scenario.id, arm: arm.id,
        repetition: job.repetition,
        status: incomplete ? 'blocked' : 'completed',
        success: incomplete ? undefined : success,
        startedAt: startedRunAt,
        durationMs,
        acceptance,
        protectedFilesChanged: changed,
        segments,
      });
      log('run   ' + job.runId
        + (incomplete ? ' blocked' : success ? ' success' : ' failed')
        + ' ' + Math.round(durationMs / 1000) + 's');
    } finally {
      removeWorkspace(dir, log);
    }
    if (out) {
      const partialRuns = sortRuns(runs);
      writeResults(out, {
        schemaVersion: 1,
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
    schemaVersion: 1,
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
