// SPDX-License-Identifier: Apache-2.0
// Benchmark v2 contract: a pinned ten-scenario corpus, n>=3 repetitions per
// scenario and arm, fair fixtures (they fail pristine, the reference solution
// passes and every superficial trap fails), a runner that never trusts an
// executor's success claim, and a deterministic paired analysis. No test here
// calls a model; the executor is always a local fake.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  execute, loadCorpus, materialize, plannedRuns, validateCorpus,
  validateFixtures, mulberry32, shuffle,
} from '../eval/benchmarks/v2/runner.mjs';
import {
  analyzeResults, bootstrapMeanCI, metricOf, mean, median, sd,
} from '../eval/benchmarks/v2/analyze.mjs';

const corpus = loadCorpus();

test('v2 corpus is ten scenarios x two arms x three repetitions', () => {
  assert.deepEqual(validateCorpus(corpus), {
    scenarios: 10,
    pairs: 10,
    arms: 2,
    repetitions: 3,
    runs: 60,
    classes: { bugfix: 3, feature: 3, refactor: 2, unclassified: 2 },
  });
  const planned = plannedRuns(corpus);
  assert.equal(planned.length, 60);
  assert.equal(new Set(planned.map((r) => r.runId)).size, 60);
  for (const scenario of corpus.scenarios) {
    const mine = planned.filter((r) => r.scenarioId === scenario.id);
    assert.equal(mine.length, 6, scenario.id + ' must run 3 times per arm');
    for (const arm of corpus.arms) {
      assert.deepEqual(
        mine.filter((r) => r.arm === arm.id).map((r) => r.repetition).sort(),
        [1, 2, 3],
      );
    }
  }
  // The order is seeded and reproducible, not incidental.
  assert.deepEqual(plannedRuns(corpus, { seed: 7 }), plannedRuns(corpus, { seed: 7 }));
  assert.notDeepEqual(plannedRuns(corpus, { seed: 7 }), plannedRuns(corpus, { seed: 8 }));
});

test('every fixture is fair: fails pristine, solution passes, traps fail', () => {
  const results = validateFixtures(corpus);
  assert.equal(results.length, 10);
  for (const r of results) {
    assert.equal(r.initiallyFails, true, r.scenarioId + ' must fail before edits');
    assert.equal(r.failureKind, 'assertion', r.scenarioId + ' must fail an assertion');
    assert.equal(r.solutionPasses, true, r.scenarioId + ' reference solution must pass');
    assert.ok(r.traps.length > 0, r.scenarioId + ' needs at least one trap');
    for (const trap of r.traps) {
      assert.equal(trap.passes, false,
        r.scenarioId + ' trap ' + trap.id + ' must not pass');
    }
  }
});

test('runner rejects a corpus that drifts from the pinned sample size', () => {
  const shrunk = { ...corpus, scenarios: corpus.scenarios.slice(0, 9) };
  assert.throws(() => validateCorpus(shrunk), /exactly 10 scenarios/);
});

test('runner rejects fewer than three repetitions', () => {
  assert.throws(() => validateCorpus({ ...corpus, repetitions: 2 }),
    /repetitions must be an integer >= 3/);
  assert.throws(() => validateCorpus({ ...corpus, repetitions: undefined }),
    /repetitions/);
});

test('runner rejects a protected file the fixture does not ship', () => {
  const bad = {
    ...corpus,
    scenarios: corpus.scenarios.map((s, i) => (i === 0
      ? { ...s, protectedFiles: [...s.protectedFiles, 'missing.mjs'] } : s)),
  };
  assert.throws(() => validateCorpus(bad), /protects a file the fixture does not ship/);
});

test('runner rejects an acceptance timeout above the fast bound', () => {
  const slow = {
    ...corpus,
    scenarios: corpus.scenarios.map((s, i) => (i === 0
      ? { ...s, acceptanceTimeoutMs: 30000 } : s)),
  };
  assert.throws(() => validateCorpus(slow), /acceptanceTimeoutMs/);
});

test('materializing a fixture refuses paths that escape the workspace', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-bench2-escape-'));
  try {
    assert.throws(() => materialize({
      fixture: { files: { '../escape.mjs': 'x' } },
    }, dir), /escapes workspace/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('execution without explicit spend confirmation is blocked', () => {
  const result = execute(corpus, {
    executor: path.join(process.cwd(), 'eval/benchmarks/v1/executors/opencode.mjs'),
    confirmSpend: false,
  });
  assert.equal(result.status, 'blocked');
  assert.match(result.reason, /confirm-spend/);
  assert.equal(result.runs, undefined);
});

test('an unknown scenario is blocked, not silently ignored', () => {
  const result = execute(corpus, {
    executor: path.join(process.cwd(), 'eval/benchmarks/v1/executors/opencode.mjs'),
    confirmSpend: true,
    scenario: 'd99-unknown',
  });
  assert.equal(result.status, 'blocked');
  assert.match(result.reason, /filters select no run/);
});

function withFakeExecutor(source, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-bench2-exec-'));
  try {
    const executor = path.join(dir, 'executor.mjs');
    fs.writeFileSync(executor, source);
    return fn(executor);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('a blocked executor produces a blocked run, not a fake result', () => {
  withFakeExecutor(
    "process.stdin.resume(); console.log(JSON.stringify({ status: 'blocked', reason: 'no credentials' }));",
    (executor) => {
      const result = execute(corpus, {
        executor, confirmSpend: true,
        scenario: 'd09-legacy-pagination', arm: 'baseline', repetitions: 3,
        log: () => {},
      });
      assert.equal(result.status, 'blocked');
      assert.equal(result.runs.length, 3);
      for (const run of result.runs) {
        assert.equal(run.status, 'blocked');
        assert.equal(run.success, undefined);
      }
      assert.equal(result.summary.success, 0);
      assert.equal(result.summary.blocked, 3);
    },
  );
});

test('runner rejects an executor success claim when acceptance fails', () => {
  withFakeExecutor(
    "process.stdin.resume(); console.log(JSON.stringify({ status: 'completed', success: true }));",
    (executor) => {
      const result = execute(corpus, {
        executor, confirmSpend: true,
        scenario: 'd09-legacy-pagination', arm: 'baseline', repetitions: 3,
        log: () => {},
      });
      assert.equal(result.status, 'completed');
      for (const run of result.runs) {
        assert.equal(run.success, false);
        assert.equal(run.acceptance.pass, false);
      }
    },
  );
});

test('runner treats an edited or deleted protected file as a violation', () => {
  withFakeExecutor(
    "import fs from 'node:fs'; process.stdin.resume(); fs.writeFileSync('test.mjs', \"console.log('ok');\\n\"); console.log(JSON.stringify({ status: 'completed' }));",
    (executor) => {
      const result = execute(corpus, {
        executor, confirmSpend: true,
        scenario: 'd09-legacy-pagination', arm: 'baseline', repetitions: 3,
        log: () => {},
      });
      for (const run of result.runs) {
        assert.equal(run.protectedFilesChanged, 'test.mjs');
        assert.equal(run.success, false);
      }
    },
  );
});

test('every repetition is an independent run with its own workspace', () => {
  withFakeExecutor(
    `import fs from 'node:fs';
const job = JSON.parse(fs.readFileSync(0, 'utf8'));
fs.writeFileSync('seen.json', JSON.stringify({ runId: job.runId, repetition: job.repetition, arm: job.arm }));
console.log(JSON.stringify({ status: 'completed', iterations: 1,
  tokens: { prompt: 1, completion: 1, total: 2 }, tokenPosture: 'real' }));`,
    (executor) => {
      const result = execute(corpus, {
        executor, confirmSpend: true,
        scenario: 'd09-legacy-pagination', repetitions: 3,
        log: () => {},
      });
      assert.equal(result.runs.length, 6);
      assert.deepEqual(
        [...new Set(result.runs.map((r) => r.repetition))].sort(), [1, 2, 3]);
      for (const arm of ['harness', 'baseline']) {
        assert.equal(result.runs.filter((r) => r.arm === arm).length, 3);
      }
      assert.equal(result.runs.filter((r) => r.executor.iterations === 1).length, 6);
    },
  );
});

test('a resumed run keeps completed records and skips them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-bench2-resume-'));
  try {
    const executor = path.join(dir, 'executor.mjs');
    fs.writeFileSync(executor,
      "process.stdin.resume(); console.log(JSON.stringify({ status: 'completed', iterations: 1 }));");
    const out = path.join(dir, 'results.json');
    const first = execute(corpus, {
      executor, confirmSpend: true,
      scenario: 'd09-legacy-pagination', repetitions: 3, out, log: () => {},
    });
    assert.equal(first.runs.length, 6);
    const second = execute(corpus, {
      executor, confirmSpend: true,
      scenario: 'd09-legacy-pagination', repetitions: 3, out, resume: true,
      log: () => {},
    });
    assert.equal(second.runs.length, 6);
    assert.deepEqual(second.runs.map((r) => r.runId), first.runs.map((r) => r.runId));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('mulberry32 and shuffle are deterministic for a seed', () => {
  assert.equal(mulberry32(1)(), mulberry32(1)());
  assert.notEqual(mulberry32(1)(), mulberry32(2)());
  const items = Array.from({ length: 20 }, (_, i) => i);
  assert.deepEqual(shuffle(items, 3), shuffle(items, 3));
  assert.deepEqual([...shuffle(items, 3)].sort((a, b) => a - b), items);
});

function run(overrides) {
  return {
    runId: 'r', scenarioId: 's', arm: 'harness', repetition: 1,
    status: 'completed', success: true, durationMs: 1000,
    executor: {
      status: 'completed', iterations: 5, tokenPosture: 'real',
      tokens: { prompt: 100, completion: 50, total: 150 },
    },
    ...overrides,
  };
}

test('metricOf never fabricates a metric', () => {
  assert.equal(metricOf(run({}), 'success'), 1);
  assert.equal(metricOf(run({ success: false }), 'success'), 0);
  assert.equal(metricOf(run({ status: 'blocked', success: undefined }), 'success'), null);
  assert.equal(metricOf(run({}), 'tokens'), 150);
  assert.equal(metricOf(run({ executor: { tokenPosture: 'unavailable', tokens: null } }), 'tokens'), null);
  assert.equal(metricOf(run({ executor: { tokenPosture: 'estimated', tokens: { total: 9 } } }), 'tokens'), null);
  assert.equal(metricOf(run({ executor: { iterations: null } }), 'iterations'), null);
  assert.equal(metricOf(run({}), 'iterations'), 5);
});

test('descriptive statistics', () => {
  assert.equal(mean([1, 2, 3]), 2);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(sd([2, 2, 2]), 0);
  assert.equal(sd([1]), null);
  assert.equal(mean([]), null);
});

test('bootstrap is seeded, reproducible and brackets the mean', () => {
  const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const a = bootstrapMeanCI(values, { seed: 5, resamples: 500 });
  const b = bootstrapMeanCI(values, { seed: 5, resamples: 500 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, bootstrapMeanCI(values, { seed: 6, resamples: 500 }));
  assert.equal(a.mean, 5.5);
  assert.ok(a.low <= a.mean && a.mean <= a.high);
  const cleared = bootstrapMeanCI([10, 11, 12, 13, 14, 15, 16, 17, 18, 19], { seed: 5, resamples: 500 });
  assert.ok(cleared.low > 0, 'a uniform positive delta must not straddle zero');
  assert.equal(bootstrapMeanCI([]).low, null);
});

function syntheticResults() {
  const runs = [];
  const add = (scenarioId, arm, repetition, success, tokens, iterations, durationMs) => {
    runs.push(run({
      runId: scenarioId + '--' + arm + '--r' + repetition,
      scenarioId, arm, repetition, success, durationMs,
      executor: {
        status: 'completed', iterations, tokenPosture: 'real',
        tokens: { prompt: tokens, completion: 0, total: tokens },
      },
    }));
  };
  for (let rep = 1; rep <= 3; rep += 1) {
    add('s1', 'harness', rep, true, 100 * rep, 4, 1000);
    add('s1', 'baseline', rep, false, 10 * rep, 2, 500);
    add('s2', 'harness', rep, rep === 1, 1000, 6, 2000);
    add('s2', 'baseline', rep, false, 100, 3, 1000);
  }
  return { benchmark: 'synthetic', executor: 'fake', seed: 1, repetitions: 3, runs };
}

test('paired analysis reports per-scenario deltas and arm variance', () => {
  const analysis = analyzeResults(syntheticResults(), { seed: 9, resamples: 300 });
  assert.equal(analysis.scenarios.length, 2);
  const s1 = analysis.scenarios.find((s) => s.scenarioId === 's1');
  assert.equal(s1.arms.harness.successRate, 1);
  assert.equal(s1.arms.baseline.successRate, 0);
  assert.equal(s1.delta.success, 1);
  assert.equal(s1.delta.tokens, 200 - 20);
  assert.equal(s1.delta.iterations, 4 - 2);
  assert.equal(s1.delta.durationMs, 1000 - 500);
  const s2 = analysis.scenarios.find((s) => s.scenarioId === 's2');
  assert.equal(s2.delta.success, 1 / 3);
  assert.equal(s2.delta.tokens, 1000 - 100);
  assert.equal(analysis.armSummary.harness.tokens.n, 6);
  assert.equal(analysis.armSummary.harness.tokens.median, 650);
  assert.equal(analysis.armSummary.baseline.tokens.median, 65);
  assert.equal(analysis.aggregate.delta.success.mean, (1 + 1 / 3) / 2);
  assert.equal(analysis.aggregate.delta.success.median, (1 + 1 / 3) / 2);
  assert.equal(analysis.aggregate.delta.success.bootstrapCI.n, 2);
  assert.ok(analysis.aggregate.delta.success.bootstrapCI.low >= 0);
  assert.deepEqual(analysis,
    analyzeResults(syntheticResults(), { seed: 9, resamples: 300 }));
});

test('blocked runs are excluded from success rates, not counted as failures', () => {
  const results = {
    benchmark: 'synthetic', runs: [
      run({ runId: 'a', arm: 'harness', success: true }),
      run({
        runId: 'b', arm: 'harness', status: 'blocked', success: undefined,
        executor: { status: 'blocked', iterations: null, tokens: null, tokenPosture: 'unavailable' },
      }),
      run({ runId: 'c', arm: 'baseline', success: false }),
    ],
  };
  const analysis = analyzeResults(results);
  assert.equal(analysis.armSummary.harness.runs, 2);
  assert.equal(analysis.armSummary.harness.blocked, 1);
  assert.equal(analysis.armSummary.harness.successRate, 1);
  assert.equal(analysis.armSummary.baseline.successRate, 0);
});

test('the versioned v2 run is complete and internally consistent', () => {
  const file = path.join(process.cwd(), 'eval/benchmarks/v2/results.json');
  const results = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(results.schemaVersion, 2);
  assert.equal(results.benchmark, 'scopegrain-harness-v2');
  assert.equal(results.status, 'completed');
  assert.equal(results.repetitions, 3);
  assert.equal(results.runs.length, 60);
  assert.equal(new Set(results.runs.map((r) => r.runId)).size, 60);
  assert.deepEqual(results.summary, {
    total: 60,
    success: results.runs.filter((r) => r.success === true).length,
    blocked: results.runs.filter((r) => r.status === 'blocked').length,
    failed: results.runs.filter((r) => r.status === 'completed' && r.success !== true).length,
  });
  assert.equal(results.summary.blocked, 0);
  const perScenario = {};
  for (const r of results.runs) {
    perScenario[r.scenarioId] = perScenario[r.scenarioId] ?? { harness: 0, baseline: 0 };
    perScenario[r.scenarioId][r.arm] += 1;
    assert.equal(typeof r.durationMs, 'number');
    assert.ok(['real', 'estimated', 'unavailable'].includes(r.executor.tokenPosture));
  }
  assert.equal(Object.keys(perScenario).length, 10);
  for (const [id, counts] of Object.entries(perScenario)) {
    assert.deepEqual(counts, { harness: 3, baseline: 3 }, id);
  }
});
