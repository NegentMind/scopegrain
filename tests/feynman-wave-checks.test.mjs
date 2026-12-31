// SPDX-License-Identifier: Apache-2.0
// Feynman wave: minimal strong-check pipeline (seeded mutants, static,
// seeded fuzzing, differential) with measured false passes and cost.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  REPO, runDifferentialChecks, runFuzzChecks, runSeededMutations,
  runStaticChecks, runStrongChecks,
} from '../scripts/strong-checks.mjs';

test('seeded mutants are killed by the strong default checker', async () => {
  const report = await runSeededMutations({ root: REPO, seed: 1 });
  assert.ok(report.candidates >= 5);
  assert.equal(report.invalid, 0);
  assert.equal(report.survived, 0);
  assert.equal(report.falsePassRate, 0);
  assert.ok(report.killed > 0);
  assert.ok(report.mutants.every((m) => m.status === 'killed'));
  assert.equal(typeof report.costMs, 'number');
});

test('a weak checker produces measured false passes', async () => {
  const report = await runSeededMutations({
    root: REPO, seed: 1, checker: () => {},
  });
  assert.ok(report.survived > 0);
  assert.equal(report.killed, 0);
  assert.equal(report.falsePassRate, 1);
  assert.ok(report.mutants.every((m) => m.status === 'survived'));
});

test('static check passes the repository and reports fixture violations', () => {
  assert.equal(runStaticChecks({ root: REPO }).passed, true);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-static-'));
  try {
    fs.mkdirSync(path.join(dir, 'policy'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'policy', 'bad.json'), '{nope');
    fs.mkdirSync(path.join(dir, 'src', 'core'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'core', 'bad.mjs'),
      "import { spawnSync } from 'node:child_process';\n"
      + 'export const run = (x) => eval(x);\n');
    const report = runStaticChecks({ root: dir });
    assert.equal(report.passed, false);
    assert.ok(report.findings.some((f) => f.includes('policy/bad.json')));
    assert.ok(report.findings.some((f) => f.includes('dynamic code')));
    assert.ok(report.findings.some((f) => f.includes('child_process')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('seeded fuzzing and differential checks pass locally', () => {
  const fuzz = runFuzzChecks({ seeds: [1, 2], iterations: 15 });
  assert.equal(fuzz.passed, true);
  assert.equal(fuzz.failureCount, 0);
  assert.equal(fuzz.cases, 30);
  const diff = runDifferentialChecks({ seeds: [1, 2], iterations: 15 });
  assert.equal(diff.passed, true);
  assert.equal(diff.mismatchCount, 0);
  assert.equal(diff.cases, 30);
});

test('strong-check pipeline reports false passes and documented cost/limits', async () => {
  const report = await runStrongChecks({
    root: REPO, seed: 1, seeds: [1], fuzzIterations: 10,
    differentialIterations: 10,
  });
  assert.equal(report.ok, true);
  assert.equal(report.falsePasses, 0);
  assert.equal(report.phases.mutations.survived, 0);
  assert.equal(report.phases.static.passed, true);
  assert.equal(report.phases.fuzzing.passed, true);
  assert.equal(report.phases.differential.passed, true);
  assert.equal(typeof report.costMs, 'number');
  assert.ok(report.limits.length >= 2);
  for (const phase of Object.values(report.phases)) {
    assert.equal(typeof phase.costMs, 'number');
  }
});
