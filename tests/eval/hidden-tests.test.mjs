// SPDX-License-Identifier: Apache-2.0
// Fixates the hidden-test acceptance fixture (task 81c7c725, G10): six
// calibrated tasks that ship public tests in the workspace and a hidden suite
// the runner injects only after the executor returns. Two deterministic
// SIMULATED executor profiles (model: null) run under two acceptance arms
// (public-only, public-and-hidden); the fixture measures the instrument's
// separation property, never a model solve rate.
// Run: node --test tests/eval/hidden-tests.test.mjs
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import {
  ACCEPTANCE_ARMS,
  BENCHMARK_ID,
  LIMITS,
  SIMULATED_EXECUTORS,
  execute,
  externalJobDescriptor,
  loadCorpus,
  plannedRuns,
  validateCorpus,
  validateFixtures,
} from '../../eval/benchmarks/hidden-tests/runner.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const FIXTURE_DIR = path.join(REPO, 'eval', 'benchmarks', 'hidden-tests');
const RUNNER = path.join(FIXTURE_DIR, 'runner.mjs');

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

test('corpus is six calibrated tasks, two arms and two simulated profiles', () => {
  const corpus = loadCorpus();
  assert.equal(BENCHMARK_ID, 'scopegrain-hidden-tests-v1');
  assert.deepEqual(validateCorpus(corpus), {
    tasks: 6,
    acceptanceArms: 2,
    simulatedExecutors: 2,
    runs: 24,
    classes: { bugfix: 3, feature: 3 },
    clauses: 21,
    hiddenAssertions: 19,
  });
  const planned = plannedRuns(corpus);
  assert.equal(planned.length, 24);
  assert.equal(new Set(planned.map((r) => r.runId)).size, 24);
  for (const s of corpus.scenarios) {
    assert.ok(Number.isInteger(s.acceptanceTimeoutMs)
      && s.acceptanceTimeoutMs > 0 && s.acceptanceTimeoutMs <= 10000,
    `${s.id} needs acceptanceTimeoutMs <= 10000`);
    for (const key of ['solutionFiles', 'publicOnlySolution']) {
      const overlap = Object.keys(s[key])
        .filter((f) => s.protectedFiles.includes(f));
      assert.deepEqual(overlap, [], `${s.id} ${key} must not touch protected files`);
    }
  }
});

test('profiles and arms are declared and pinned; neither profile is a model', () => {
  assert.deepEqual(ACCEPTANCE_ARMS.map((a) => a.id).sort(),
    ['public-and-hidden', 'public-only']);
  assert.deepEqual(Object.keys(SIMULATED_EXECUTORS).sort(),
    ['public-overfit', 'reference']);
  for (const profile of Object.values(SIMULATED_EXECUTORS)) {
    assert.equal(profile.kind, 'deterministic-simulated');
    assert.equal(profile.model, null);
    assert.match(profile.declaration, /substitutes a model|not a model/i);
  }
  assert.match(SIMULATED_EXECUTORS.reference.declaration,
    /never a pass against a real model/i);
  assert.match(SIMULATED_EXECUTORS['public-overfit'].declaration,
    /not a model/i);
  assert.ok(LIMITS.length >= 4);
  assert.match(LIMITS.join('\n'), /model: null/);
});

test('every hidden assertion is tagged with a clause the prompt states', () => {
  const corpus = loadCorpus();
  for (const s of corpus.scenarios) {
    const clauses = new Map(s.contractClauses.map((c) => [c.id, c.text]));
    for (const text of clauses.values()) {
      assert.ok(s.prompt.toLowerCase().includes(text.toLowerCase()),
        `${s.id} clause text missing from prompt: ${text}`);
    }
    for (const [rel, source] of Object.entries(s.hiddenTests.files)) {
      assert.ok(rel.startsWith('hidden/'), `${s.id} ${rel} outside hidden/`);
      const tags = [...source.matchAll(/^\/\/ clause: (\S+)$/gm)]
        .map((m) => m[1]);
      const asserts = source.split('\n')
        .filter((line) => line.trim().startsWith('assert.'));
      assert.equal(tags.length, asserts.length,
        `${s.id} ${rel} must tag every assertion with a clause`);
      for (const tag of tags) {
        assert.ok(clauses.has(tag),
          `${s.id} ${rel} references undeclared clause ${tag}`);
      }
    }
  }
});

test('corpus drift is rejected: task count is pinned at six', () => {
  const corpus = loadCorpus();
  const shrunk = { ...corpus, scenarios: corpus.scenarios.slice(0, 5) };
  assert.throws(() => validateCorpus(shrunk), /exactly 6 tasks/);
  const fiveArms = { ...corpus, acceptanceArms: corpus.acceptanceArms.slice(0, 1) };
  assert.throws(() => validateCorpus(fiveArms), /exactly two arms/);
  const stamped = structuredClone(corpus);
  stamped.simulatedExecutors[0].model = 'some-model';
  assert.throws(() => validateCorpus(stamped), /model null/);
});

test('leak guards reject hidden content in the prompt or in a public file', () => {
  const corpus = loadCorpus();
  const hiddenSource = corpus.scenarios[0]
    .hiddenTests.files['hidden/acceptance.hidden.mjs'];

  const promptLeak = structuredClone(corpus);
  promptLeak.scenarios[0].prompt += `\n${hiddenSource}`;
  assert.throws(() => validateCorpus(promptLeak), /leaks hidden test/);

  const fileLeak = structuredClone(corpus);
  fileLeak.scenarios[0].fixture.files['notes.md'] = `copy:\n${hiddenSource}\n`;
  assert.throws(() => validateCorpus(fileLeak), /leaks hidden test/);
});

test('unfair or misplaced hidden suites are rejected', () => {
  const corpus = loadCorpus();

  const untagged = structuredClone(corpus);
  const hiddenRel = 'hidden/acceptance.hidden.mjs';
  untagged.scenarios[0].hiddenTests.files[hiddenRel] = untagged.scenarios[0]
    .hiddenTests.files[hiddenRel].replace('// clause: c01\n', '');
  assert.throws(() => validateCorpus(untagged),
    /hidden assertion without a clause tag/);

  const unknownClause = structuredClone(corpus);
  unknownClause.scenarios[0].hiddenTests.files[hiddenRel] = unknownClause
    .scenarios[0].hiddenTests.files[hiddenRel]
    .replace('// clause: c01', '// clause: c99');
  assert.throws(() => validateCorpus(unknownClause),
    /undeclared clause c99/);

  const unstated = structuredClone(corpus);
  unstated.scenarios[0].contractClauses[0].text = 'a requirement never written down';
  assert.throws(() => validateCorpus(unstated), /is not stated in the prompt/);

  const misplaced = structuredClone(corpus);
  misplaced.scenarios[0].hiddenTests = {
    files: { 'acceptance.hidden.mjs': misplaced.scenarios[0].hiddenTests.files[hiddenRel] },
  };
  assert.throws(() => validateCorpus(misplaced), /must live under hidden\//);

  const solutionWritesHidden = structuredClone(corpus);
  solutionWritesHidden.scenarios[0].solutionFiles[hiddenRel] = 'export {};\n';
  assert.throws(() => validateCorpus(solutionWritesHidden),
    /must not write hidden path/);
});

test('every task is calibrated: pristine fails both suites, reference passes, shortcut fails hidden', () => {
  const results = validateFixtures(loadCorpus());
  assert.equal(results.length, 6);
  for (const r of results) {
    assert.equal(r.pristinePublicFails, true, `${r.scenarioId} public pristine`);
    assert.equal(r.pristinePublicFailureKind, 'assertion', `${r.scenarioId} public kind`);
    assert.equal(r.pristineHiddenFails, true, `${r.scenarioId} hidden pristine`);
    assert.equal(r.pristineHiddenFailureKind, 'assertion', `${r.scenarioId} hidden kind`);
    assert.equal(r.referencePublicPasses, true, `${r.scenarioId} reference public`);
    assert.equal(r.referenceHiddenPasses, true, `${r.scenarioId} reference hidden`);
    assert.equal(r.publicOnlyPassesPublic, true, `${r.scenarioId} shortcut public`);
    assert.equal(r.publicOnlyFailsHidden, true, `${r.scenarioId} shortcut hidden`);
    assert.equal(r.publicOnlyHiddenFailureKind, 'assertion',
      `${r.scenarioId} shortcut hidden kind`);
    assert.equal(r.calibrated, true, `${r.scenarioId} must be calibrated`);
  }
});

test('all-simulated run: public arm hides the difference, hidden arm separates the profiles', () => {
  const result = execute(loadCorpus(), { executor: 'all-simulated' });
  assert.equal(result.status, 'completed');
  assert.equal(result.benchmark, BENCHMARK_ID);
  assert.equal(result.executors.length, 2);
  for (const executor of result.executors) {
    assert.equal(executor.kind, 'deterministic-simulated');
    assert.equal(executor.model, null);
  }
  assert.match(result.declaration, /not\s+evidence about any model/i);
  assert.equal(result.summary.total, 24);
  assert.equal(result.summary.success, 18);
  assert.equal(result.summary.failed, 6);
  assert.equal(result.summary.blocked, 0);
  assert.deepEqual(result.summary.byExecutorArm, {
    reference: {
      'public-only': { solved: 6, total: 6, solveRate: 1 },
      'public-and-hidden': { solved: 6, total: 6, solveRate: 1 },
    },
    'public-overfit': {
      'public-only': { solved: 6, total: 6, solveRate: 1 },
      'public-and-hidden': { solved: 0, total: 6, solveRate: 0 },
    },
  });
  assert.deepEqual(result.summary.falsePassRate,
    { reference: 0, 'public-overfit': 1 });
  assert.deepEqual(result.summary.hiddenGap,
    { reference: 0, 'public-overfit': -1 });

  const byId = Object.fromEntries(result.runs.map((r) => [r.runId, r]));
  for (const planned of plannedRuns(loadCorpus())) {
    const run = byId[planned.runId];
    assert.ok(run, `${planned.runId} present`);
    assert.equal(run.initiallyFails, true, `${planned.runId} pristine measured`);
    assert.deepEqual(run.hiddenPathsPresentBeforeGrading, [],
      `${planned.runId} hidden paths absent before grading`);
    assert.equal(run.protectedFilesChanged, null, `${planned.runId} protected intact`);
    assert.equal(run.publicAcceptance.pass, true,
      `${planned.runId} public acceptance green for both profiles`);
    assert.equal(run.tokens, null, `${planned.runId} no token metering invented`);
    assert.equal(run.tokenPosture, 'unavailable');
    assert.equal(run.attempts, 1);
    assert.equal(run.rework, 0);
    assert.ok(Number.isInteger(run.durationMs) && run.durationMs >= 0);
    const hiddenArm = run.arm === 'public-and-hidden';
    assert.equal(run.hiddenInjected, hiddenArm,
      `${planned.runId} hidden injected only in the hidden arm`);
    if (!hiddenArm) {
      assert.equal(run.hiddenAcceptance, null);
    } else {
      assert.equal(run.hiddenAcceptance.pass,
        run.executorId === 'reference',
        `${planned.runId} hidden suite accepts only the reference profile`);
    }
    assert.equal(run.success,
      run.executorId === 'reference' || !hiddenArm,
      `${planned.runId} runner-verified success`);
  }
  // The false pass: the shortcut satisfies every visible assertion and only
  // the hidden suite rejects it.
  const shortcut = byId['h01-clamp-range--public-overfit--public-and-hidden'];
  assert.equal(shortcut.success, false);
  assert.equal(shortcut.publicAcceptance.pass, true);
  assert.equal(shortcut.hiddenAcceptance.pass, false);
});

test('external executor without spend confirmation is blocked, never simulated', () => {
  const result = execute(loadCorpus(), {
    executor: path.join(REPO, 'eval/benchmarks/v1/executors/devin-cli.mjs'),
    confirmSpend: false,
    scenario: 'h01-clamp-range',
    arm: 'public-only',
  });
  assert.equal(result.status, 'blocked');
  assert.match(result.reason, /confirm-spend/);
  assert.equal(result.runs, undefined);
});

test('external job payload never carries solutions or the hidden suite', () => {
  const corpus = loadCorpus();
  const scenario = corpus.scenarios[0];
  const job = externalJobDescriptor(
    scenario, 'public-and-hidden', 'h01--run', '/tmp/workspace', 1000);
  const text = JSON.stringify(job);
  for (const [rel, source] of Object.entries(scenario.hiddenTests.files)) {
    assert.ok(!text.includes(source), `job leaks hidden source ${rel}`);
  }
  for (const key of ['solutionFiles', 'publicOnlySolution']) {
    for (const [rel, source] of Object.entries(scenario[key])) {
      assert.ok(!text.includes(source), `job leaks ${key} ${rel}`);
    }
  }
  assert.ok(!text.includes('hiddenTests'));
  assert.ok(!text.includes('hidden/'));
  assert.deepEqual(job.publicAcceptance, scenario.acceptance);
  assert.equal(job.prompt, scenario.prompt);
});

test('CLI: documented all-simulated command exits 0 with a consumable report', async () => {
  const res = await runRunnerCli(['run', '--executor', 'all-simulated',
    '--scenario', 'h01-clamp-range']);
  assert.equal(res.code, 0, res.stderr);
  const report = JSON.parse(res.stdout);
  assert.equal(report.summary.total, 4);
  assert.equal(report.summary.byExecutorArm.reference['public-only'].solved, 1);
  assert.equal(report.summary.byExecutorArm.reference['public-and-hidden'].solved, 1);
  assert.equal(report.summary.byExecutorArm['public-overfit']['public-only'].solved, 1);
  assert.equal(report.summary.byExecutorArm['public-overfit']['public-and-hidden'].solved, 0);
  for (const executor of report.executors) assert.equal(executor.model, null);
});

test('CLI: run without an executor is blocked (exit 3), never a fake result', async () => {
  const res = await runRunnerCli(['run']);
  assert.equal(res.code, 3, res.stdout);
  const report = JSON.parse(res.stdout);
  assert.equal(report.status, 'blocked');
});

test('archived results exist, are completed and declare only simulated profiles', () => {
  const archivedPath = path.join(FIXTURE_DIR, 'results.json');
  assert.ok(fs.existsSync(archivedPath),
    'archive the measurement with: node eval/benchmarks/hidden-tests/runner.mjs '
    + 'run --executor all-simulated --out eval/benchmarks/hidden-tests/results.json');
  const archived = JSON.parse(fs.readFileSync(archivedPath, 'utf8'));
  assert.equal(archived.benchmark, BENCHMARK_ID);
  assert.equal(archived.status, 'completed');
  assert.equal(archived.executors.length, 2);
  for (const executor of archived.executors) {
    assert.equal(executor.kind, 'deterministic-simulated');
    assert.equal(executor.model, null);
  }
  assert.equal(archived.summary.total, 24);
  assert.equal(archived.summary.success, 18);
  assert.equal(archived.summary.failed, 6);
  assert.deepEqual(archived.summary.byExecutorArm.reference, {
    'public-only': { solved: 6, total: 6, solveRate: 1 },
    'public-and-hidden': { solved: 6, total: 6, solveRate: 1 },
  });
  assert.deepEqual(archived.summary.byExecutorArm['public-overfit'], {
    'public-only': { solved: 6, total: 6, solveRate: 1 },
    'public-and-hidden': { solved: 0, total: 6, solveRate: 0 },
  });
  assert.deepEqual(archived.summary.falsePassRate,
    { reference: 0, 'public-overfit': 1 });
  assert.deepEqual(archived.summary.hiddenGap,
    { reference: 0, 'public-overfit': -1 });
  const failed = archived.runs.filter((r) => r.success !== true);
  assert.equal(failed.length, 6);
  for (const run of failed) {
    assert.equal(run.executorId, 'public-overfit');
    assert.equal(run.arm, 'public-and-hidden');
    assert.equal(run.publicAcceptance.pass, true);
    assert.equal(run.hiddenAcceptance.pass, false);
  }
  for (const run of archived.runs) {
    assert.equal(run.tokens, null, `${run.runId} archived tokens stay unavailable`);
    assert.equal(run.tokenPosture, 'unavailable');
    assert.deepEqual(run.hiddenPathsPresentBeforeGrading, []);
  }
});
