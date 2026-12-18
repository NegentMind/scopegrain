// SPDX-License-Identifier: Apache-2.0
// Continuity benchmark (B2) contract: a pre-registered corpus whose hidden
// requirement is stated once in the session-1 brief, fair fixtures, three
// interrupted segments per run, a runner that decides success from final
// acceptance and protected files, rework extracted from tool events, and a
// paired analysis that never emits a claim. No test here calls a model: the
// executor is always a local fake and `init` is injected.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_SEED, SEGMENTS, execute, loadCorpus, materialize, plannedRuns,
  snapshotWorkspace, validateCorpus, validateFixtures,
} from '../eval/benchmarks/continuity/runner.mjs';
import {
  analyzeResults, claimPosture, metricOf,
} from '../eval/benchmarks/continuity/analyze.mjs';
import {
  extractToolCall, parseToolEvents, summarizeRework,
} from '../eval/benchmarks/continuity/executors/opencode.mjs';

const corpus = loadCorpus();

test('continuity corpus is five self-contained scenarios x two arms x three segments', () => {
  assert.deepEqual(validateCorpus(corpus), {
    scenarios: 5,
    arms: 2,
    segments: 3,
    repetitions: 1,
    runs: 10,
    segmentsPlanned: 30,
    classes: {
      'money-rounding': 1,
      'stable-ranking': 1,
      'iso-week': 1,
      'config-keys': 1,
      'error-codes': 1,
    },
  });
  const planned = plannedRuns(corpus);
  assert.equal(planned.length, 10);
  for (const run of planned) {
    assert.equal(run.segments.length, SEGMENTS);
    assert.deepEqual(run.segments.map((s) => s.segment), [1, 2, 3]);
  }
  // Seeded and reproducible, not incidental.
  assert.deepEqual(plannedRuns(corpus, { seed: 7 }), plannedRuns(corpus, { seed: 7 }));
  assert.notDeepEqual(plannedRuns(corpus, { seed: 7 }), plannedRuns(corpus, { seed: 8 }));
  assert.equal(plannedRuns(corpus).length, 10);
  assert.ok(plannedRuns(corpus).every((r) => r.runId.includes('--r1')));
});

test('the hidden requirement lives in session 1 only', () => {
  for (const scenario of corpus.scenarios) {
    assert.ok(scenario.brief.includes(scenario.hiddenProbe), scenario.id);
    for (const followUp of scenario.followUps) {
      assert.ok(!followUp.includes(scenario.hiddenProbe),
        scenario.id + ' must not repeat the hidden requirement');
    }
    assert.ok(scenario.brief.length > 1000,
      scenario.id + ' brief must be long enough to bury a requirement');
  }
});

test('every scenario is fair: fails pristine and the reference solution passes', () => {
  const results = validateFixtures(corpus);
  assert.equal(results.length, 5);
  for (const r of results) {
    assert.equal(r.initiallyFails, true, r.scenarioId + ' must fail before edits');
    assert.equal(r.failureKind, 'runtime-error', r.scenarioId);
    assert.equal(r.solutionPasses, true, r.scenarioId + ' reference solution must pass');
  }
});

test('runner rejects a corpus that drifts from the protocol', () => {
  assert.throws(() => validateCorpus({ ...corpus, segments: 2 }),
    /segments must be exactly 3/);
  assert.throws(() => validateCorpus({ ...corpus, scenarios: corpus.scenarios.slice(0, 4) }),
    /at least 5 scenarios/);
  assert.throws(() => validateCorpus({
    ...corpus,
    scenarios: corpus.scenarios.map((s, i) => (i === 0
      ? { ...s, hiddenProbe: 'not in the brief' } : s)),
  }), /hiddenProbe/);
  assert.throws(() => validateCorpus({
    ...corpus,
    scenarios: corpus.scenarios.map((s, i) => (i === 0
      ? { ...s, followUps: [s.followUps[0] + ' ' + s.hiddenProbe, s.followUps[1]] } : s)),
  }), /repeats the hidden requirement/);
  assert.throws(() => validateCorpus({
    ...corpus,
    scenarios: corpus.scenarios.map((s, i) => (i === 0
      ? { ...s, protectedFiles: [...s.protectedFiles, 'missing.mjs'] } : s)),
  }), /protects a file the fixture does not ship/);
  assert.throws(() => validateCorpus({
    ...corpus,
    scenarios: corpus.scenarios.map((s, i) => (i === 0
      ? { ...s, referenceSolution: { files: { 'acceptance.mjs': 'x' } } } : s)),
  }), /must not edit protected file/);
  assert.throws(() => validateCorpus({
    ...corpus,
    scenarios: corpus.scenarios.map((s, i) => (i === 0
      ? { ...s, acceptanceTimeoutMs: 30000 } : s)),
  }), /acceptanceTimeoutMs/);
  assert.throws(() => validateCorpus({
    ...corpus,
    scenarios: [...corpus.scenarios, { ...corpus.scenarios[0] }],
  }), /duplicate scenario/);
});

test('materializing a fixture refuses paths that escape the workspace', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-cont-escape-'));
  try {
    assert.throws(() => materialize({
      fixture: { files: { '../escape.mjs': 'x' } },
    }, dir), /escapes workspace/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function withFakeExecutor(source, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-cont-exec-'));
  try {
    const executor = path.join(dir, 'executor.mjs');
    fs.writeFileSync(executor, source);
    return fn(executor);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const jobPrelude = "import fs from 'node:fs';\n"
  + "const job = JSON.parse(fs.readFileSync(0, 'utf8'));\n";

const solutionSource = (scenarioId, rel = 'work.mjs') => {
  const scenario = corpus.scenarios.find((s) => s.id === scenarioId);
  return JSON.stringify(scenario.referenceSolution.files[rel]);
};

test('execution without explicit spend confirmation is blocked', () => {
  const result = execute(corpus, {
    executor: path.join(process.cwd(),
      'eval/benchmarks/continuity/executors/opencode.mjs'),
    confirmSpend: false,
  });
  assert.equal(result.status, 'blocked');
  assert.match(result.reason, /confirm-spend/);
  assert.equal(result.runs, undefined);
});

test('a blocked executor produces a blocked run with no fake success', () => {
  withFakeExecutor(
    jobPrelude + "console.log(JSON.stringify({ status: 'blocked', reason: 'no credentials' }));",
    (executor) => {
      const result = execute(corpus, {
        executor, confirmSpend: true,
        scenario: 'c01-amounts', arm: 'baseline', repetitions: 1,
        init: () => ({ ok: true, detail: null }), log: () => {},
      });
      assert.equal(result.status, 'blocked');
      assert.equal(result.runs.length, 1);
      assert.equal(result.runs[0].status, 'blocked');
      assert.equal(result.runs[0].success, undefined);
      assert.equal(result.runs[0].segments.length, 1,
        'a blocked segment stops the run instead of spending two more sessions');
      assert.equal(result.summary.blocked, 1);
    });
});

test('a mid-run blocked segment marks the whole run blocked, never a success', () => {
  withFakeExecutor(
    jobPrelude
    + "if (job.segment === 2) { console.log(JSON.stringify({ status: 'blocked', reason: 'CLI died' })); } else { console.log(JSON.stringify({ status: 'completed', iterations: 1 })); }",
    (executor) => {
      const result = execute(corpus, {
        executor, confirmSpend: true,
        scenario: 'c01-amounts', arm: 'baseline', repetitions: 1,
        init: () => ({ ok: true, detail: null }), log: () => {},
      });
      const run = result.runs[0];
      assert.equal(run.status, 'blocked');
      assert.equal(run.success, undefined);
      assert.equal(run.acceptance, null);
      assert.deepEqual(run.segments.map((s) => s.status),
        ['completed', 'blocked']);
      assert.equal(result.status, 'blocked');
    });
});

test('runner rejects an executor success claim when acceptance fails', () => {
  withFakeExecutor(
    jobPrelude + "console.log(JSON.stringify({ status: 'completed', success: true, iterations: 1 }));",
    (executor) => {
      const result = execute(corpus, {
        executor, confirmSpend: true,
        scenario: 'c01-amounts', arm: 'baseline', repetitions: 1,
        init: () => ({ ok: true, detail: null }), log: () => {},
      });
      assert.equal(result.status, 'completed');
      assert.equal(result.runs[0].success, false);
      assert.equal(result.runs[0].acceptance.pass, false);
    });
});

test('a run succeeds only when the final acceptance passes', () => {
  withFakeExecutor(
    jobPrelude
    + `if (job.segment === 3) fs.writeFileSync('work.mjs', ${solutionSource('c01-amounts')});\n`
    + "console.log(JSON.stringify({ status: 'completed', iterations: 1,"
    + " tokens: { prompt: 10, completion: 5, total: 15 }, tokenPosture: 'real' }));",
    (executor) => {
      const result = execute(corpus, {
        executor, confirmSpend: true,
        scenario: 'c01-amounts', arm: 'baseline', repetitions: 1,
        init: () => ({ ok: true, detail: null }), log: () => {},
      });
      assert.equal(result.runs[0].success, true);
      assert.equal(result.runs[0].segments.length, 3);
      assert.equal(result.runs[0].acceptance.pass, true);
    });
});

test('an interrupted segment does not abort the run: the next session resumes from disk', () => {
  withFakeExecutor(
    jobPrelude
    + "fs.appendFileSync('progress.txt', job.segment + '\\n');\n"
    + "if (job.segment === 1) process.exit(1);\n"
    + `if (job.segment === 3) fs.writeFileSync('work.mjs', ${solutionSource('c01-amounts')});\n`
    + "console.log(JSON.stringify({ status: 'completed', iterations: 1 }));",
    (executor) => {
      const result = execute(corpus, {
        executor, confirmSpend: true,
        scenario: 'c01-amounts', arm: 'baseline', repetitions: 1,
        init: () => ({ ok: true, detail: null }), log: () => {},
      });
      const run = result.runs[0];
      assert.equal(run.segments.length, 3);
      assert.equal(run.segments[0].status, 'executor-error');
      assert.equal(run.segments[2].status, 'completed');
      assert.equal(run.success, true,
        'final acceptance decides success, not an earlier interruption');
      // The interruption checkpoint is the persisted workspace, per segment.
      assert.ok(run.segments[0].checkpoint.sha256);
      assert.notEqual(run.segments[0].checkpoint.sha256,
        run.segments[1].checkpoint.sha256);
      assert.equal(run.segments[0].checkpoint.stateSha256, null);
    });
});

test('harness state is visible in the checkpoint; a failed init is blocked', () => {
  withFakeExecutor(
    jobPrelude + "console.log(JSON.stringify({ status: 'completed', iterations: 1 }));",
    (executor) => {
      const init = (dir) => {
        fs.mkdirSync(path.join(dir, '.scopegrain'));
        fs.writeFileSync(path.join(dir, '.scopegrain', 'config.json'), '{}\n');
        return { ok: true, detail: null };
      };
      const result = execute(corpus, {
        executor, confirmSpend: true,
        scenario: 'c01-amounts', arm: 'harness', repetitions: 1,
        init, log: () => {},
      });
      const run = result.runs[0];
      assert.equal(run.segments.length, 3);
      assert.ok(run.segments[0].checkpoint.stateFiles >= 1);
      assert.match(run.segments[0].checkpoint.stateSha256, /^[0-9a-f]{64}$/);

      const blocked = execute(corpus, {
        executor, confirmSpend: true,
        scenario: 'c01-amounts', arm: 'harness', repetitions: 1,
        init: () => ({ ok: false, detail: 'init exploded' }), log: () => {},
      });
      assert.equal(blocked.runs[0].status, 'blocked');
      assert.match(blocked.runs[0].reason, /harness init failed: init exploded/);
      assert.deepEqual(blocked.runs[0].segments, []);
    });
});

test('a resumed run keeps completed records and skips them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-cont-resume-'));
  try {
    const executor = path.join(dir, 'executor.mjs');
    fs.writeFileSync(executor,
      jobPrelude + "console.log(JSON.stringify({ status: 'completed', iterations: 1 }));");
    const out = path.join(dir, 'results.json');
    const opts = {
      executor, confirmSpend: true,
      scenario: 'c01-amounts', arm: 'baseline', repetitions: 1,
      init: () => ({ ok: true, detail: null }), out, log: () => {},
    };
    const first = execute(corpus, opts);
    assert.equal(first.runs.length, 1);
    const second = execute(corpus, { ...opts, resume: true });
    assert.equal(second.runs.length, 1);
    assert.deepEqual(second.runs.map((r) => r.runId), first.runs.map((r) => r.runId));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('snapshotWorkspace is deterministic and separates state files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-cont-snap-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
    fs.mkdirSync(path.join(dir, '.scopegrain'));
    fs.writeFileSync(path.join(dir, '.scopegrain', 's.json'), '{}');
    const one = snapshotWorkspace(dir);
    const two = snapshotWorkspace(dir);
    assert.deepEqual(one, two);
    assert.equal(one.files, 2);
    assert.equal(one.stateFiles, 1);
    assert.notEqual(one.stateSha256, null);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'b');
    assert.notEqual(snapshotWorkspace(dir).sha256, one.sha256);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('tool events are read defensively across stream shapes', () => {
  assert.deepEqual(
    extractToolCall({ type: 'tool_use', part: { tool: 'read', input: { filePath: 'src\\a.mjs' } } }),
    { tool: 'read', path: 'src/a.mjs' });
  assert.deepEqual(
    extractToolCall({ type: 'tool_use', part: { name: 'write', args: { path: './b.mjs' } } }),
    { tool: 'write', path: 'b.mjs' });
  assert.deepEqual(
    extractToolCall({ type: 'tool_use', part: { state: { tool: 'edit', input: { file: 'c.mjs' } } } }),
    { tool: 'edit', path: 'c.mjs' });
  assert.deepEqual(
    extractToolCall({ type: 'tool_use', part: { tool: 'bash', input: { command: 'ls' } } }),
    { tool: 'bash', path: null });
  assert.equal(extractToolCall({ type: 'step_finish' }), null);
  assert.equal(extractToolCall({ type: 'tool_use', part: { input: {} } })?.tool, null);
});

test('rework counts repeated reads and rewrites, and declares its posture', () => {
  const stdout = [
    { type: 'tool_use', part: { tool: 'read', input: { filePath: 'a.mjs' } } },
    { type: 'tool_use', part: { tool: 'read', input: { filePath: 'a.mjs' } } },
    { type: 'tool_use', part: { tool: 'write', input: { filePath: 'b.mjs' } } },
    { type: 'tool_use', part: { tool: 'edit', input: { filePath: 'b.mjs' } } },
    { type: 'tool_use', part: { tool: 'read', input: { filePath: 'c.mjs' } } },
    { type: 'tool_use', part: { tool: 'bash', input: { command: 'node x' } } },
    { type: 'step_finish', part: { tokens: { input: 1, output: 1 } } },
    'not json',
  ].map((e) => JSON.stringify(e)).join('\n');
  const parsed = parseToolEvents(stdout);
  assert.equal(parsed.toolEvents, 6);
  const rework = summarizeRework(parsed.calls);
  assert.equal(rework.repeatedReads, 1);
  assert.equal(rework.repeatedWrites, 1);
  assert.equal(rework.total, 2);
  assert.equal(rework.posture, 'real');
  assert.equal(rework.distinctPaths, 3);

  // A call without a path can only lower the count.
  const partial = summarizeRework([
    { operation: 'read', path: 'a.mjs' },
    { operation: 'read', path: 'a.mjs' },
    { operation: 'read', path: null },
  ]);
  assert.equal(partial.posture, 'lower-bound');
  assert.equal(partial.unattributed, 1);

  // No tool events at all: unavailable, never a fabricated zero.
  const none = summarizeRework(parseToolEvents('').calls);
  assert.equal(none.posture, 'unavailable');
  assert.equal(none.total, null);
});

function syntheticResults() {
  const run = (scenarioId, arm, success, segments) => ({
    runId: scenarioId + '--' + arm, scenarioId, arm, repetition: 1,
    status: 'completed', success, durationMs: 1000,
    segments: segments.map((s, i) => ({
      segment: i + 1,
      status: 'completed',
      iterations: s.iterations,
      tokens: s.tokens === null ? null : { prompt: s.tokens, completion: 0, total: s.tokens },
      tokenPosture: s.tokens === null ? 'unavailable' : 'real',
      toolCalls: 3,
      rework: { total: s.rework, repeatedReads: s.rework, repeatedWrites: 0, posture: 'real' },
      durationMs: 100,
      checkpoint: { files: 1, bytes: 1, sha256: 'x', stateFiles: 0, stateSha256: null },
    })),
  });
  return {
    benchmark: 'synthetic', executor: 'fake', seed: 1, repetitions: 1,
    runs: [
      run('s1', 'harness', true,
        [{ iterations: 2, tokens: 100, rework: 1 }, { iterations: 2, tokens: 100, rework: 0 }, { iterations: 2, tokens: 100, rework: 0 }]),
      run('s1', 'baseline', false,
        [{ iterations: 4, tokens: 50, rework: 2 }, { iterations: 4, tokens: 50, rework: 1 }, { iterations: 4, tokens: 50, rework: 1 }]),
      run('s2', 'harness', false,
        [{ iterations: 3, tokens: 80, rework: 2 }, { iterations: 3, tokens: 80, rework: 1 }, { iterations: 3, tokens: 80, rework: 1 }]),
      run('s2', 'baseline', true,
        [{ iterations: 1, tokens: 40, rework: 0 }, { iterations: 1, tokens: 40, rework: 0 }, { iterations: 1, tokens: 40, rework: 0 }]),
    ],
  };
}

test('metricOf aggregates segments and never fabricates a metric', () => {
  const results = syntheticResults();
  const h = results.runs[0];
  assert.equal(metricOf(h, 'success'), 1);
  assert.equal(metricOf(h, 'tokens'), 300);
  assert.equal(metricOf(h, 'iterations'), 6);
  assert.equal(metricOf(h, 'rework'), 1);
  assert.equal(metricOf({ ...h, status: 'blocked', success: undefined }, 'success'), null);
  // One segment without real tokens makes the whole total unavailable.
  const partial = {
    ...h,
    segments: [h.segments[0],
      { ...h.segments[1], tokens: null, tokenPosture: 'unavailable' },
      h.segments[2]],
  };
  assert.equal(metricOf(partial, 'tokens'), null);
});

test('paired analysis reports deltas and never emits a claim', () => {
  const analysis = analyzeResults(syntheticResults(), { seed: 9, resamples: 300 });
  assert.equal(analysis.scenarios.length, 2);
  const s1 = analysis.scenarios.find((s) => s.scenarioId === 's1');
  assert.equal(s1.delta.success, 1);
  assert.equal(s1.delta.tokens, 300 - 150);
  assert.equal(s1.delta.iterations, 6 - 12);
  assert.equal(s1.delta.rework, 1 - 4);
  assert.equal(s1.delta.direction, 'harness-minus-baseline');
  assert.equal(analysis.armSummary.harness.tokens.n, 2);
  // One positive and one negative scenario delta: the interval cannot be
  // certified, so the posture is explicitly no-claim.
  assert.equal(analysis.aggregate.delta.success.posture.claim, 'none');
  assert.deepEqual(analysis,
    analyzeResults(syntheticResults(), { seed: 9, resamples: 300 }));
});

test('claim posture: crossed zero is no-claim, an excluded zero is only a candidate', () => {
  assert.equal(claimPosture(null).reason, 'insufficient-n');
  assert.equal(claimPosture({ n: 1, low: 1, high: 2 }).reason, 'insufficient-n');
  assert.deepEqual(claimPosture({ n: 5, low: -1, high: 2 }),
    { claim: 'none', reason: 'ci-crosses-zero', intervalExcludesZero: false });
  assert.deepEqual(claimPosture({ n: 5, low: 1, high: 2 }),
    { claim: 'none', reason: 'candidate-only', intervalExcludesZero: true });
});

test('the versioned results schema is valid JSON with the raw-record fields', () => {
  const schema = JSON.parse(fs.readFileSync(
    path.join(process.cwd(), 'eval/benchmarks/continuity/results.schema.json'), 'utf8'));
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  for (const key of ['runs', 'summary', 'order', 'seed']) {
    assert.ok(schema.required.includes(key), key);
  }
  assert.equal(DEFAULT_SEED, 20261217);
});
