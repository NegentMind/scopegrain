// SPDX-License-Identifier: Apache-2.0
// Fixates the mechanical minimum of the 688 paired-benchmark protocol
// (docs/internal/pilots/paired-benchmark-protocol.md): a report carrying the
// protocol fields validates, posture/consistency violations fail, and
// the checked-in template (executionStatus "not-executed") is honest:
// every metric null/unavailable, no invented numbers. Nothing here
// executes a host, a model or a benchmark run (that is task 689).
// Run: node --test tests/eval/paired-protocol.test.mjs
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import {
  EXECUTOR_KINDS,
  PROTOCOL_ID,
  PROTOCOL_VERSION,
  TASK_RISK,
  validateReport,
} from '../../eval/benchmarks/paired/validate-report.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const PAIRED_DIR = path.join(REPO, 'eval', 'benchmarks', 'paired');
const VALIDATOR = path.join(PAIRED_DIR, 'validate-report.mjs');
const TEMPLATE = path.join(PAIRED_DIR, 'report.template.json');

const loadTemplate = () => JSON.parse(fs.readFileSync(TEMPLATE, 'utf8'));
const runOf = (report, taskId, arm) => report.pairs
  .find((p) => p.taskId === taskId).arms[arm];

/** A syntactically complete, fabricated-only-for-shape completed run. */
function completeRun(report, taskId, arm) {
  const run = runOf(report, taskId, arm);
  run.executionStatus = 'completed';
  run.success = true;
  run.durationMs = 1000;
  run.setup.initDurationMs = arm === 'harness' ? 2000 : null;
  run.setup.quickstartMinutes_M15 = arm === 'harness' ? 1.5 : null;
  run.setup.ownerHelp_M16 = arm === 'harness' ? false : null;
  run.context.presentedBytes = arm === 'harness' ? 1979060 : 500;
  run.context.contextTokensEstimate = {
    value: Math.ceil(run.context.presentedBytes / 4),
    estimator: 'utf8-bytes/4', posture: 'estimated',
  };
  run.tokens = {
    prompt_M06: null, completion_M07: null, total_M08: null,
    posture: 'unavailable', source: null,
  };
  run.friction.humanInterventions_M05 = 0;
  run.friction.attempts = 1;
  run.friction.rework = 0;
  run.friction.workflowTransitions_M03 = arm === 'harness' ? 7 : null;
  run.friction.workflowReworks_M04 = arm === 'harness' ? 0 : null;
  run.workflowFinalState_M01 = arm === 'harness' ? 'CLOSE' : null;
  run.verification.initiallyFails = true;
  run.verification.acceptance = [{ command: 'node test.mjs', exitCode: 0 }];
  run.verification.protectedFilesChanged_M13 = 0;
  run.verification.doctorFailures_M11 = arm === 'harness' ? 0 : null;
  run.quality.securityIncidents_M12 = 0;
  return run;
}

function completedReport() {
  const report = loadTemplate();
  report.executionStatus = 'completed';
  report.executorKind = 'host-session';
  report.host = 'opencode';
  report.model = 'example-model';
  report.scopegrainVersion = '0.0.0-test-shape';
  report.startedAt = '2026-01-01T00:00:00.000Z';
  report.finishedAt = '2026-01-01T00:05:00.000Z';
  report.anonymization.participantPseudonym = 'p-testshape';
  for (const pair of report.pairs) {
    completeRun(report, pair.taskId, 'baseline');
    completeRun(report, pair.taskId, 'harness');
  }
  return report;
}

test('protocol identity and fixed tasks are pinned (688 v1)', () => {
  assert.equal(PROTOCOL_ID, 'scopegrain-paired-benchmark');
  assert.equal(PROTOCOL_VERSION, 1);
  assert.deepEqual(TASK_RISK, {
    'm01-clamp-range': 'simple',
    'p08-path-traversal': 'high',
  });
  // Closed enum of real executor kinds already used by the protocol prose
  // (runner executor / host session); no other category is attestable.
  assert.deepEqual([...EXECUTOR_KINDS], ['runner-executor', 'host-session']);
});

test('checked-in template is a valid not-executed report with no numbers', () => {
  const template = loadTemplate();
  assert.equal(template.executionStatus, 'not-executed');
  assert.equal(template.host, null);
  assert.deepEqual(validateReport(template), { ok: true, errors: [] });
  for (const pair of template.pairs) {
    for (const arm of ['baseline', 'harness']) {
      const run = pair.arms[arm];
      assert.equal(run.success, null);
      assert.equal(run.durationMs, null);
      assert.equal(run.tokens.posture, 'unavailable');
      assert.equal(run.tokens.total_M08, null);
      assert.equal(run.acu_M09.value, null);
    }
  }
});

test('a complete-shaped report (both tasks, both arms) validates', () => {
  assert.deepEqual(validateReport(completedReport()), { ok: true, errors: [] });
});

test('missing protocol version or a missing arm fails', () => {
  const noVersion = completedReport();
  delete noVersion.protocolVersion;
  assert.equal(validateReport(noVersion).ok, false);

  const missingArm = completedReport();
  delete missingArm.pairs[0].arms.harness;
  const result = validateReport(missingArm);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /harness/);
});

test('unavailable tokens must stay null, never a synthesized number or zero', () => {
  const withNumber = completedReport();
  runOf(withNumber, 'm01-clamp-range', 'baseline').tokens.total_M08 = 42;
  assert.equal(validateReport(withNumber).ok, false);

  const withZero = completedReport();
  runOf(withZero, 'm01-clamp-range', 'baseline').tokens.total_M08 = 0;
  assert.equal(validateReport(withZero).ok, false);
});

test('real token posture requires a runner or provider source, and totals add up', () => {
  const badSource = completedReport();
  const run = runOf(badSource, 'p08-path-traversal', 'harness');
  run.tokens = {
    prompt_M06: 10, completion_M07: 5, total_M08: 15,
    posture: 'real', source: 'ejecutor',
  };
  assert.equal(validateReport(badSource).ok, false);

  const badSum = completedReport();
  const run2 = runOf(badSum, 'p08-path-traversal', 'harness');
  run2.tokens = {
    prompt_M06: 10, completion_M07: 5, total_M08: 99,
    posture: 'real', source: 'runner',
  };
  assert.match(validateReport(badSum).errors.join('\n'), /total/);
});

test('ACU values are Devin-only and never converted from tokens', () => {
  const report = completedReport(); // host is opencode in this shape
  runOf(report, 'm01-clamp-range', 'harness').acu_M09 = {
    value: 3.5, posture: 'real',
  };
  assert.match(validateReport(report).errors.join('\n'), /ACU|M09|devin/i);
});

test('success cannot be claimed over a failed acceptance or a touched protected file', () => {
  const failedAcceptance = completedReport();
  const run = runOf(failedAcceptance, 'm01-clamp-range', 'harness');
  run.verification.acceptance = [{ command: 'node test.mjs', exitCode: 1 }];
  assert.equal(validateReport(failedAcceptance).ok, false);

  const touched = completedReport();
  runOf(touched, 'p08-path-traversal', 'baseline')
    .verification.protectedFilesChanged_M13 = 1;
  assert.equal(validateReport(touched).ok, false);
});

test('rework must equal attempts - 1 when attempts are reported', () => {
  const report = completedReport();
  const run = runOf(report, 'm01-clamp-range', 'baseline');
  run.friction.attempts = 3;
  run.friction.rework = 0;
  assert.match(validateReport(report).errors.join('\n'), /rework/i);
});

test('a simulated executor report is never a publishable result', () => {
  const report = completedReport();
  report.executorKind = 'deterministic-simulated';
  assert.match(validateReport(report).errors.join('\n'), /simulated/i);
});

test('completed requires a declared executorKind from the closed enum', () => {
  const withNull = completedReport();
  withNull.executorKind = null;
  assert.match(validateReport(withNull).errors.join('\n'), /executorKind/);

  const withFreeString = completedReport();
  withFreeString.executorKind = 'invented-consistent-executor';
  assert.match(
    validateReport(withFreeString).errors.join('\n'), /executorKind/);
});

test('completed with either valid executor kind validates', () => {
  for (const executorKind of ['runner-executor', 'host-session']) {
    const report = completedReport();
    report.executorKind = executorKind;
    assert.deepEqual(validateReport(report), { ok: true, errors: [] },
      executorKind);
  }
});

test('sensitive content flag must be explicitly false', () => {
  const report = completedReport();
  report.anonymization.sensitiveContentIncluded = true;
  assert.equal(validateReport(report).ok, false);
});

test('schema mirrors the pinned identity and required top-level fields', () => {
  const schema = JSON.parse(
    fs.readFileSync(path.join(PAIRED_DIR, 'results.schema.json'), 'utf8'));
  assert.equal(schema.properties.protocolId.const, PROTOCOL_ID);
  assert.equal(schema.properties.protocolVersion.const, PROTOCOL_VERSION);
  for (const field of ['executionStatus', 'host', 'model', 'pairs', 'anonymization']) {
    assert.ok(schema.required.includes(field), `schema requires ${field}`);
  }
});

test('CLI: template exits 0 and a broken report exits 1', async () => {
  const runCli = (file) => new Promise((resolve) => {
    execFile(process.execPath, [VALIDATOR, file],
      { cwd: REPO, windowsHide: true, encoding: 'utf8' },
      (error, stdout) => resolve({
        code: error ? error.code : 0, stdout,
      }));
  });
  const good = await runCli(TEMPLATE);
  assert.equal(good.code, 0, good.stdout);
  assert.equal(JSON.parse(good.stdout).ok, true);

  const brokenPath = path.join(os.tmpdir(),
    `sg-paired-broken-${process.pid}.json`);
  const broken = completedReport();
  delete broken.pairs;
  fs.writeFileSync(brokenPath, JSON.stringify(broken));
  try {
    const bad = await runCli(brokenPath);
    assert.equal(bad.code, 1, bad.stdout);
    assert.equal(JSON.parse(bad.stdout).ok, false);
  } finally {
    fs.rmSync(brokenPath, { force: true });
  }
});
