// SPDX-License-Identifier: Apache-2.0
// Fixates the minimal internal paired benchmark (task 432): a small frozen
// corpus run with and without Scopegrain discipline in separate workspaces.
// The executable local path uses a DETERMINISTIC SIMULATED reference
// executor (declared, model: null): it proves the harness plumbing and
// measures literal per-arm figures (runner-verified PASS, attempts/rework,
// presented-context bytes with a declared estimator, durations). It never
// claims a real model improved, and real token consumption stays
// unavailable instead of being synthesized.
// Run: node --test tests/eval/benchmark-mini.test.mjs
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import {
  REFERENCE_EXECUTOR,
  execute,
  loadCorpus,
  plannedRuns,
  validateCorpus,
  validateFixtures,
} from '../../eval/benchmarks/mini/runner.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const MINI_DIR = path.join(REPO, 'eval', 'benchmarks', 'mini');
const RUNNER = path.join(MINI_DIR, 'runner.mjs');

function runRunnerCli(args) {
  return new Promise((resolve) => {
    execFile(process.execPath, [RUNNER, ...args],
      { cwd: REPO, windowsHide: true, encoding: 'utf8' },
      (error, stdout, stderr) => {
        resolve({
          code: error ? (Number.isInteger(error.code) ? error.code : 1) : 0,
          stdout, stderr,
        });
      });
  });
}

test('corpus is exactly six paired scenarios and twelve planned runs', () => {
  const corpus = loadCorpus();
  assert.deepEqual(validateCorpus(corpus), {
    pairs: 6,
    arms: 2,
    runs: 12,
    classes: { bugfix: 3, feature: 3 },
  });
  const planned = plannedRuns(corpus);
  assert.equal(planned.length, 12);
  assert.equal(new Set(planned.map((r) => r.runId)).size, 12);
  for (const s of corpus.scenarios) {
    assert.ok(Number.isInteger(s.acceptanceTimeoutMs)
      && s.acceptanceTimeoutMs > 0 && s.acceptanceTimeoutMs <= 10000,
    `${s.id} needs acceptanceTimeoutMs <= 10000`);
    const overlap = Object.keys(s.solutionFiles)
      .filter((f) => s.protectedFiles.includes(f));
    assert.deepEqual(overlap, [], `${s.id} solution must not touch protected files`);
  }
});

test('every fixture fails pristine by assertion and passes with the reference solution', () => {
  const results = validateFixtures(loadCorpus());
  assert.equal(results.length, 6);
  for (const r of results) {
    assert.equal(r.initiallyFails, true, `${r.scenarioId} must fail pristine`);
    assert.equal(r.failureKind, 'assertion', `${r.scenarioId} failure kind`);
    assert.equal(r.solutionPasses, true, `${r.scenarioId} reference solution passes`);
  }
});

test('reference executor is declared simulated with no model claim', () => {
  assert.equal(REFERENCE_EXECUTOR.kind, 'deterministic-simulated');
  assert.equal(REFERENCE_EXECUTOR.model, null);
  assert.match(REFERENCE_EXECUTOR.declaration, /substitutes a model/i);
  assert.match(REFERENCE_EXECUTOR.declaration, /never.*real model|no es un modelo real/i);
});

test('paired reference run: runner-verified pass in both arms, literal metrics, no token invention', async () => {
  const result = execute(loadCorpus(), { executor: 'reference' });
  assert.equal(result.status, 'completed');
  assert.equal(result.executor.kind, 'deterministic-simulated');
  assert.equal(result.executor.model, null);
  assert.equal(result.summary.total, 12);
  assert.equal(result.summary.success, 12);
  assert.equal(result.summary.failed, 0);
  assert.equal(result.summary.blocked, 0);
  assert.deepEqual(result.summary.paired,
    { bothPass: 6, baselineOnly: 0, harnessOnly: 0, neither: 0 });
  const byId = Object.fromEntries(result.runs.map((r) => [r.runId, r]));
  for (const planned of plannedRuns(loadCorpus())) {
    const run = byId[planned.runId];
    assert.ok(run, `${planned.runId} present`);
    assert.equal(run.success, true, `${planned.runId} runner-verified success`);
    assert.equal(run.initiallyFails, true, `${planned.runId} pristine failure measured`);
    assert.equal(run.protectedFilesChanged, null, `${planned.runId} protected intact`);
    assert.equal(run.attempts, 1, `${planned.runId} one reference application`);
    assert.equal(run.rework, 0, `${planned.runId} rework = attempts - 1`);
    assert.equal(run.tokens, null, `${planned.runId} no real token metering invented`);
    assert.equal(run.tokenPosture, 'unavailable');
    assert.ok(Number.isInteger(run.durationMs) && run.durationMs >= 0);
    // Context tokens are an estimate with a declared estimator, never a measurement.
    assert.equal(run.contextTokensEstimate.posture, 'estimated');
    assert.equal(run.contextTokensEstimate.estimator, 'utf8-bytes/4');
    assert.ok(run.contextTokensEstimate.value > 0);
  }
  // Harness arm carries Scopegrain init; baseline does not. The init itself
  // is measured separately from the executor duration.
  for (const s of loadCorpus().scenarios) {
    const baseline = byId[`${s.id}--baseline`];
    const harness = byId[`${s.id}--harness`];
    assert.equal(baseline.harnessInitialized, false);
    assert.equal(harness.harnessInitialized, true);
    assert.equal(baseline.initDurationMs, null);
    assert.ok(Number.isInteger(harness.initDurationMs)
      && harness.initDurationMs >= 0);
    assert.ok(harness.context.presentedBytes > baseline.context.presentedBytes,
      `${s.id} harness presents more context than baseline`);
  }
  assert.deepEqual(result.summary.byArm.baseline,
    { total: 6, success: 6, attempts: 6, rework: 0 });
  assert.deepEqual(result.summary.byArm.harness,
    { total: 6, success: 6, attempts: 6, rework: 0 });
});

test('external executor without spend confirmation is blocked, never simulated', () => {
  const result = execute(loadCorpus(), {
    executor: path.join(REPO, 'eval/benchmarks/v1/executors/devin-cli.mjs'),
    confirmSpend: false,
    scenario: 'm01-clamp-range',
    arm: 'baseline',
  });
  assert.equal(result.status, 'blocked');
  assert.match(result.reason, /confirm-spend/);
  assert.equal(result.runs, undefined);
});

test('a defective reference solution fails acceptance and the runner does not trust it', () => {
  const corpus = structuredClone(loadCorpus());
  const first = corpus.scenarios[0];
  const file = Object.keys(first.solutionFiles)[0];
  first.solutionFiles[file] = 'export {};\n';
  const result = execute(corpus, {
    executor: 'reference', scenario: first.id, arm: 'baseline',
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.runs[0].success, false);
  assert.equal(result.runs[0].acceptance.pass, false);
});

test('CLI: documented reference command exits 0 with a consumable JSON report', async () => {
  const res = await runRunnerCli(['run', '--executor', 'reference',
    '--scenario', 'm01-clamp-range']);
  assert.equal(res.code, 0, res.stderr);
  const report = JSON.parse(res.stdout);
  assert.equal(report.summary.total, 2);
  assert.equal(report.summary.success, 2);
  assert.equal(report.executor.model, null);
});

test('CLI: run without an executor is blocked (exit 3), never a fake result', async () => {
  const res = await runRunnerCli(['run']);
  assert.equal(res.code, 3, res.stdout);
  const report = JSON.parse(res.stdout);
  assert.equal(report.status, 'blocked');
});

test('archived first-run results exist, are completed, and declare the simulated executor', () => {
  const archivedPath = path.join(MINI_DIR, 'results.json');
  assert.ok(fs.existsSync(archivedPath),
    'archive the first reference run with: node eval/benchmarks/mini/runner.mjs run --executor reference --out eval/benchmarks/mini/results.json');
  const archived = JSON.parse(fs.readFileSync(archivedPath, 'utf8'));
  assert.equal(archived.benchmark, 'scopegrain-benchmark-mini-v1');
  assert.equal(archived.status, 'completed');
  assert.equal(archived.executor.kind, 'deterministic-simulated');
  assert.equal(archived.executor.model, null);
  assert.equal(archived.summary.total, 12);
  assert.equal(archived.summary.success, 12);
  assert.deepEqual(archived.summary.paired,
    { bothPass: 6, baselineOnly: 0, harnessOnly: 0, neither: 0 });
  for (const run of archived.runs) {
    assert.equal(run.tokens, null, `${run.runId} archived tokens stay unavailable`);
    assert.equal(run.tokenPosture, 'unavailable');
  }
});

test('corpus drift is rejected: scenario count is pinned at six', () => {
  const corpus = loadCorpus();
  const shrunk = { ...corpus, scenarios: corpus.scenarios.slice(0, 5) };
  assert.throws(() => validateCorpus(shrunk), /exactly 6 scenarios/);
});
