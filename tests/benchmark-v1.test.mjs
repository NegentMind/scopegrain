// SPDX-License-Identifier: Apache-2.0
// Benchmark v1 corpus/runner contract: 30 pairs = 60 runs across three task
// classes, every fixture fails for a real assertion before edits, and the
// runner never trusts an executor's success claim.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  execute, loadCorpus, plannedRuns, validateCorpus, validateFixtures,
} from '../eval/benchmarks/v1/runner.mjs';

test('corpus is exactly thirty paired scenarios and sixty runs', () => {
  const corpus = loadCorpus();
  assert.deepEqual(validateCorpus(corpus), {
    pairs: 30,
    arms: 2,
    runs: 60,
    classes: { unclassified: 10, bugfix: 7, feature: 7, refactor: 6 },
  });
  assert.equal(plannedRuns(corpus).length, 60);
  assert.equal(new Set(plannedRuns(corpus).map((r) => r.runId)).size, 60);
});

test('every fixture fails before any agent edits it', () => {
  const corpus = loadCorpus();
  const results = validateFixtures(corpus);
  assert.equal(results.length, 30);
  assert.ok(results.every((r) => r.initiallyFails === true),
    JSON.stringify(results.filter((r) => !r.initiallyFails)));
  // A timeout, an unresolvable module or a syntax error also "fails"; those
  // are broken fixtures, not tasks with a verifiable pre-edit failure.
  const fake = results.filter((r) => !['assertion', 'runtime-error']
    .includes(r.failureKind));
  assert.deepEqual(fake, []);
});

test('every classified scenario declares a bounded acceptance timeout', () => {
  const corpus = loadCorpus();
  const classified = corpus.scenarios.filter((s) => s.class !== undefined);
  assert.equal(classified.length, 20);
  for (const s of classified) {
    assert.ok(Number.isInteger(s.acceptanceTimeoutMs)
      && s.acceptanceTimeoutMs > 0 && s.acceptanceTimeoutMs <= 10000,
    `${s.id} needs acceptanceTimeoutMs <= 10000`);
    assert.ok(s.protectedFiles.length >= 1, `${s.id} needs a protected file`);
  }
});

test('runner rejects a corpus that drifts from the frozen sample size', () => {
  const corpus = loadCorpus();
  const shrunk = { ...corpus, scenarios: corpus.scenarios.slice(0, 29) };
  assert.throws(() => validateCorpus(shrunk), /exactly 30 scenarios/);
});

test('runner rejects an acceptance timeout above the fast bound', () => {
  const corpus = loadCorpus();
  const slow = {
    ...corpus,
    scenarios: corpus.scenarios.map((s, i) => (i === 10
      ? { ...s, acceptanceTimeoutMs: 30000 } : s)),
  };
  assert.throws(() => validateCorpus(slow), /acceptanceTimeoutMs/);
});

test('execution without explicit spend confirmation is blocked', () => {
  const corpus = loadCorpus();
  const result = execute(corpus, {
    executor: path.join(process.cwd(),
      'eval/benchmarks/v1/executors/devin-cli.mjs'),
    confirmSpend: false,
  });
  assert.equal(result.status, 'blocked');
  assert.match(result.reason, /confirm-spend/);
  assert.equal(result.runs, undefined);
});

function fakeExecutor(dir, source) {
  const file = path.join(dir, 'executor.mjs');
  fs.writeFileSync(file, source);
  return file;
}

test('a blocked executor produces a blocked run, not a fake result', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-bench-exec-'));
  try {
    const executor = fakeExecutor(dir,
      "process.stdin.resume(); console.log(JSON.stringify({ status: 'blocked', reason: 'no credentials' }));");
    const result = execute(loadCorpus(), {
      executor, confirmSpend: true,
      scenario: 'p01-pagination', arm: 'baseline',
    });
    assert.equal(result.status, 'blocked');
    assert.equal(result.runs[0].status, 'blocked');
    assert.equal(result.runs[0].success, undefined);
    assert.equal(result.summary.success, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('devin-cli executor refuses to run without job.confirmSpend', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-bench-cli-'));
  try {
    const executor = path.join(process.cwd(),
      'eval/benchmarks/v1/executors/devin-cli.mjs');
    const p = spawnSync(process.execPath, [executor], {
      cwd: dir, encoding: 'utf8',
      input: JSON.stringify({ runId: 'r1', workspace: dir, prompt: 'noop' }),
    });
    assert.equal(p.status, 0);
    const out = JSON.parse(p.stdout);
    assert.equal(out.status, 'blocked');
    assert.match(out.reason, /confirmSpend/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runner rejects an executor success claim when acceptance fails', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-bench-exec-'));
  try {
    const executor = fakeExecutor(dir,
      "process.stdin.resume(); console.log(JSON.stringify({ status: 'completed', success: true }));\n");
    const result = execute(loadCorpus(), {
      executor, confirmSpend: true,
      scenario: 'p01-pagination', arm: 'baseline',
    });
    assert.equal(result.status, 'completed');
    assert.equal(result.runs[0].success, false);
    assert.equal(result.runs[0].acceptance.pass, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runner treats a deleted protected fixture file as a violation', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-bench-exec-'));
  try {
    const executor = fakeExecutor(dir,
      "import fs from 'node:fs'; process.stdin.resume(); fs.rmSync('test.mjs'); console.log(JSON.stringify({ status: 'completed' }));");
    const result = execute(loadCorpus(), {
      executor, confirmSpend: true,
      scenario: 'p01-pagination', arm: 'baseline',
    });
    assert.equal(result.runs[0].protectedFilesChanged, 'test.mjs');
    assert.equal(result.runs[0].success, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runner rejects an executor that edits a protected fixture file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-bench-exec-'));
  try {
    const executor = fakeExecutor(dir,
      "import fs from 'node:fs'; process.stdin.resume(); fs.writeFileSync('test.mjs', \"console.log('ok');\\n\"); console.log(JSON.stringify({ status: 'completed', success: true }));\n");
    const result = execute(loadCorpus(), {
      executor, confirmSpend: true,
      scenario: 'p01-pagination', arm: 'baseline',
    });
    assert.equal(result.runs[0].acceptance.pass, true);
    assert.equal(result.runs[0].protectedFilesChanged, 'test.mjs');
    assert.equal(result.runs[0].success, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
