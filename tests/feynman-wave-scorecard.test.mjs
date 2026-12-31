// SPDX-License-Identifier: Apache-2.0
// Feynman wave: reproducible quality baseline report with target gaps.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  QUALITY_TARGETS, collectQualityBaseline, countSourceModules, countTests,
  evaluateQualityTargets, reportCoverage, summarizeOutbox,
} from '../scripts/quality-scorecard.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

test('counters and outbox summary stay read-only and deterministic', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-quality-count-'));
  try {
    fs.mkdirSync(path.join(dir, 'tests', 'eval'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'tests', 'a.test.mjs'), '');
    fs.writeFileSync(path.join(dir, 'tests', 'helper.mjs'), '');
    fs.writeFileSync(path.join(dir, 'tests', 'eval', 'b.test.mjs'), '');
    fs.mkdirSync(path.join(dir, 'src', 'core'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'core', 'x.mjs'), '');
    assert.deepEqual(countTests(dir), {
      topLevelTestFiles: 1, evalTestFiles: 1, fixtureFiles: 1,
    });
    assert.deepEqual(countSourceModules(dir), { modules: 1 });
    const stateDir = path.join(dir, 'state');
    assert.deepEqual(summarizeOutbox(stateDir),
      { present: false, pending: 0, oldestMtime: null });
    fs.mkdirSync(path.join(stateDir, 'journal', 'outbox'), { recursive: true });
    fs.writeFileSync(path.join(stateDir, 'journal', 'outbox', 'a.json'), '{}');
    fs.writeFileSync(path.join(stateDir, 'journal', 'outbox', 'ignore.txt'), '');
    const outbox = summarizeOutbox(stateDir);
    assert.equal(outbox.present, true);
    assert.equal(outbox.pending, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('baseline report marks unmeasured coverage and remaining gaps', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const report = await collectQualityBaseline({
      project: ctx.projectRoot, installRoot: dir,
      withDoctor: false, withTaskList: false, withHelp: false,
      withIndex: false, withReviewEscape: false, withApprovals: true,
      nowMs: Date.parse('2026-12-31T00:00:00Z'),
    });
    assert.equal(report.benchmark, 'quality-baseline');
    assert.equal(report.estimator, 'utf8-bytes/4');
    assert.ok(report.context.bytes > 0);
    assert.equal(report.doctor.skipped, 'pass --with-doctor');
    assert.equal(report.taskList.skipped, 'pass --with-task-list');
    assert.equal(report.coverage.measured, false);
    assert.equal(report.coverage.command, 'npm run test:coverage:gate');
    assert.equal(report.approvals.coverage.total, 0);
    assert.ok(report.gaps.includes('coverageMeasured'));
    const outboxTarget = report.targets.find((t) => t.metric === 'outboxPending');
    assert.equal(outboxTarget.met, true);
    assert.equal(QUALITY_TARGETS.contextMs, 1000);
  } finally { cleanup(dir); }
});

test('evaluateQualityTargets and reportCoverage declare failures honestly', () => {
  const targets = evaluateQualityTargets({
    doctor: { durationMs: 9000 },
    context: { durationMs: 1500 },
    taskList: { bytes: 200000 },
    outbox: { pending: 3 },
    coverage: { measured: false, command: 'npm run test:coverage:gate' },
  });
  const byMetric = Object.fromEntries(targets.map((t) => [t.metric, t]));
  assert.equal(byMetric.doctorMs.met, false);
  assert.equal(byMetric.contextMs.met, false);
  assert.equal(byMetric.taskListBytes.met, false);
  assert.equal(byMetric.outboxPending.met, false);
  assert.equal(byMetric.coverageMeasured.met, false);
  const ok = evaluateQualityTargets({
    doctor: { durationMs: 100 }, context: { durationMs: 100 },
    taskList: { bytes: 10 }, outbox: { pending: 0 },
    coverage: { measured: true },
  });
  assert.ok(ok.every((t) => t.met === true));
  assert.equal(reportCoverage({ reportPath: 'x.txt' }).measured, false);
});
