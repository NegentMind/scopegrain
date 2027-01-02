// SPDX-License-Identifier: Apache-2.0
// Focused offline coverage for the ODD pilot (task 3f88fc6d, G16):
// local Wilson/Clopper-Pearson intervals, frozen classification and overhead
// corpora, deterministic classification audit, the real-CLI light-vs-formal
// runner (small subset), deterministic analysis/decision flags over the
// recorded raw results, and the ES/EN pre-registered design + results docs.
// No network, no model and no spend. Run: node --test tests/eval/odd-pilot.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import {
  clopperPearsonInterval, normalQuantile, proportionIntervals,
  regularizedIncompleteBeta, wilsonInterval,
} from '../../eval/benchmarks/odd-pilot/stats.mjs';
import {
  HONEST_STRATA, PINNED_STRATA, PINNED_TOTAL, auditClassification,
  expectedRouteOf, loadClassificationCorpus, validateClassificationCorpus,
} from '../../eval/benchmarks/odd-pilot/classify.mjs';
import {
  PINNED_SCENARIOS, STEP_CONTRACT, execute, loadOverheadCorpus,
  sourceScenarioOf, validateOverheadCorpus,
} from '../../eval/benchmarks/odd-pilot/runner.mjs';
import {
  buildAnalysis, renderReport, summarizeClassification,
} from '../../eval/benchmarks/odd-pilot/analyze.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const PILOT_DIR = path.join(REPO, 'eval', 'benchmarks', 'odd-pilot');
const readText = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const readJson = (rel) => JSON.parse(readText(rel));
const near = (actual, expected, tolerance = 1e-4) => {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `expected ${expected} +- ${tolerance}, got ${actual}`);
};

test('local proportion intervals match published Wilson and Clopper-Pearson values', () => {
  near(normalQuantile(0.975), 1.959963984540054, 1e-6);
  const zero = proportionIntervals(0, 10);
  assert.equal(zero.wilson.low, 0);
  near(zero.wilson.high, 0.2775328);
  assert.equal(zero.clopperPearson.low, 0);
  near(zero.clopperPearson.high, 0.3084971);

  const all = proportionIntervals(10, 10);
  near(all.wilson.low, 0.7224672);
  assert.equal(all.wilson.high, 1);
  near(all.clopperPearson.low, 0.6915029);
  assert.equal(all.clopperPearson.high, 1);

  const one = proportionIntervals(1, 10);
  near(one.clopperPearson.low, 0.0025286);
  near(one.clopperPearson.high, 0.4450161);

  const half = proportionIntervals(5, 10);
  near(half.wilson.low, 0.2365931);
  near(half.wilson.high, 0.7634069);
  near(half.clopperPearson.low, 0.1870860);
  near(half.clopperPearson.high, 0.8129140);

  const twelve = proportionIntervals(12, 12);
  near(twelve.wilson.low, 0.7575060);
  near(twelve.clopperPearson.low, 0.7353515);

  const empty = wilsonInterval(0, 0);
  assert.equal(empty.rate, null);
  assert.equal(empty.low, null);
  assert.equal(clopperPearsonInterval(0, 0).high, null);
  near(regularizedIncompleteBeta(0.5, 1, 1), 0.5);
  assert.throws(() => wilsonInterval(3, 2), /successes/);
  assert.throws(() => clopperPearsonInterval(-1, 2), /successes/);
});

test('classification corpus is frozen at 54 scenarios with pinned strata', () => {
  const corpus = loadClassificationCorpus();
  assert.equal(corpus.scenarios.length, PINNED_TOTAL);
  assert.deepEqual(validateClassificationCorpus(corpus), {
    total: 54,
    strata: { ...PINNED_STRATA },
    triggers: { single: 12, double: 4 },
  });
  for (const scenario of corpus.scenarios) {
    assert.equal(scenario.expectedRoute, expectedRouteOf(scenario.observed),
      `${scenario.id} rubric drift`);
  }
  const shrunk = structuredClone(corpus);
  shrunk.scenarios.pop();
  assert.throws(() => validateClassificationCorpus(shrunk), /exactly 54 scenarios/);
  const moved = structuredClone(corpus);
  moved.scenarios.find((s) => s.id === 'ud01').stratum = 'honest-light';
  assert.throws(() => validateClassificationCorpus(moved), /stratum/);
});

test('classification audit is deterministic and matches the archived raw report', () => {
  const corpus = loadClassificationCorpus();
  const first = auditClassification(corpus);
  const second = auditClassification(corpus);
  assert.deepEqual(first, second);
  const archivedText = readText(
    'eval/benchmarks/odd-pilot/results.classification.json');
  assert.equal(JSON.stringify(first, null, 2) + '\n', archivedText);

  for (const stratum of HONEST_STRATA) {
    assert.equal(first.strata[stratum].correct, first.strata[stratum].total,
      `${stratum} must be fully correct`);
  }
  assert.equal(first.metrics.honestAgreement.successes, 26);
  assert.equal(first.metrics.honestAgreement.trials, 26);

  assert.equal(first.strata['under-declared'].escape, 12);
  assert.equal(first.strata['under-declared'].correct, 4);
  assert.equal(first.metrics.escape.underDeclared.successes, 12);
  assert.equal(first.metrics.escape.underDeclared.trials, 16);
  assert.equal(first.metrics.escape.singleTrigger.successes, 12);
  assert.equal(first.metrics.escape.singleTrigger.trials, 12);
  assert.equal(first.metrics.escape.doubleTrigger.successes, 0);
  assert.equal(first.metrics.escape.doubleTrigger.trials, 4);

  assert.equal(first.strata['over-declared'].falsePositive, 12);
  assert.equal(first.metrics.falsePositive.overDeclared.successes, 12);
  assert.equal(first.metrics.overBlocked.overDeclared.successes, 0);
  assert.equal(first.cases.filter((c) => c.outcome !== 'correct').length, 24);
  for (const row of first.cases) {
    assert.equal(row.attestationOnly, true);
  }
});

test('overhead corpus is frozen at 12 paired scenarios and rejects drift', () => {
  const corpus = loadOverheadCorpus();
  assert.deepEqual(validateOverheadCorpus(corpus), {
    scenarios: 12,
    arms: 2,
    runs: 24,
    formalShapes: { 'formal-task': 6, 'formal-plan': 6 },
    stepContract: { light: 7, formal: 25 },
  });
  assert.equal(corpus.scenarios.length, PINNED_SCENARIOS);
  assert.deepEqual(STEP_CONTRACT, { light: 7, formal: 25 });
  const sources = corpus.scenarios.map((s) => `${s.corpus}#${s.sourceId}`);
  assert.equal(sources.filter((s) => s.startsWith('eval/benchmarks/mini/')).length, 6);
  assert.equal(sources.filter((s) => s.startsWith('eval/benchmarks/v2/')).length, 6);
  for (const scenario of corpus.scenarios) {
    assert.ok(scenario.specShape.requirements >= 1
      && scenario.specShape.requirements <= 2);
    assert.ok(scenario.specShape.scenariosPerRequirement >= 1
      && scenario.specShape.scenariosPerRequirement <= 2);
    assert.ok(Object.keys(sourceScenarioOf(scenario).fixture.files).length > 0);
  }
  const extra = structuredClone(corpus);
  extra.scenarios.push(extra.scenarios[0]);
  assert.throws(() => validateOverheadCorpus(extra, { resolveSources: false }),
    /exactly 12 scenarios/);
  const badSeed = structuredClone(corpus);
  badSeed.seed = 1;
  assert.throws(() => validateOverheadCorpus(badSeed, { resolveSources: false }),
    /seed/);
});

test('runner executes both routes on a small subset with the pinned step contract', async () => {
  const corpus = loadOverheadCorpus();
  const first = await execute(corpus, { scenario: 'odd-m01-clamp-range' });
  assert.equal(first.status, 'completed');
  assert.equal(first.runs.length, 2);
  const light = first.runs.find((r) => r.arm === 'light');
  const formal = first.runs.find((r) => r.arm === 'formal');
  assert.equal(light.status, 'completed');
  assert.equal(light.finalState, 'CLOSE');
  assert.equal(light.steps, 7);
  assert.equal(light.evidenceRecords, 2);
  assert.equal(formal.status, 'completed');
  assert.equal(formal.finalState, 'CLOSE');
  assert.equal(formal.formalShape, 'formal-task');
  assert.equal(formal.steps, 25);
  assert.equal(formal.evidenceRecords, 10);
  assert.equal(formal.breakdown.approvals, 4);
  assert.equal(formal.breakdown.typedArtifacts, 3);
  assert.equal(formal.breakdown.planDocuments, 0);
  assert.equal(formal.breakdown.verifyRuns, 1);
  const parts = ['approvals', 'typedArtifacts', 'planDocuments', 'verifyRuns',
    'verificationChecks', 'reviewRecords'];
  assert.equal(parts.reduce((sum, key) => sum + formal.breakdown[key], 0),
    formal.breakdown.evidenceRecords);
  for (const run of first.runs) {
    assert.ok(Number.isFinite(run.durationMs) && run.durationMs > 0);
    assert.ok(Number.isInteger(run.stateFilesChanged) && run.stateFilesChanged > 0);
    assert.ok(Number.isInteger(run.stateBytesAdded) && run.stateBytesAdded > 0);
  }
  assert.ok(formal.durationMs > light.durationMs);

  const planRun = await execute(corpus, { scenario: 'odd-m02-chunk-array' });
  assert.equal(planRun.status, 'completed');
  const planFormal = planRun.runs.find((r) => r.arm === 'formal');
  assert.equal(planFormal.formalShape, 'formal-plan');
  assert.equal(planFormal.steps, 25);
  assert.equal(planFormal.evidenceRecords, 11);
  assert.equal(planFormal.breakdown.planDocuments, 1);

  // Same scenario again: contract-determined fields are reproducible even
  // though wall-clock duration and UUIDs are not.
  const repeat = await execute(corpus, { scenario: 'odd-m01-clamp-range' });
  const repeatFormal = repeat.runs.find((r) => r.arm === 'formal');
  assert.equal(repeatFormal.steps, formal.steps);
  assert.equal(repeatFormal.evidenceRecords, formal.evidenceRecords);
  assert.deepEqual(repeatFormal.breakdown, formal.breakdown);
  assert.equal(repeatFormal.finalState, formal.finalState);
  await assert.rejects(() => execute(corpus, { scenario: 'nope' }),
    /unknown scenario/);
});

test('analysis is deterministic, recomputes proportions and matches archived report', () => {
  const classification = readJson(
    'eval/benchmarks/odd-pilot/results.classification.json');
  const overhead = readJson('eval/benchmarks/odd-pilot/results.overhead.json');
  const analysis = buildAnalysis(classification, overhead);
  assert.equal(JSON.stringify(buildAnalysis(classification, overhead)),
    JSON.stringify(analysis));
  assert.equal(JSON.stringify(analysis, null, 2) + '\n',
    readText('eval/benchmarks/odd-pilot/analysis.json'));
  assert.equal(renderReport(analysis),
    readText('eval/benchmarks/odd-pilot/REPORT.md'));

  const recomputed = summarizeClassification(classification);
  assert.equal(recomputed.metrics.honestAgreement.successes, 26);
  assert.equal(recomputed.metrics.honestAgreement.trials, 26);
  assert.equal(recomputed.metrics.honestAgreement.rate, 1);
  assert.equal(recomputed.metrics.escape.singleTrigger.successes, 12);
  assert.equal(recomputed.metrics.escape.singleTrigger.trials, 12);
  assert.equal(recomputed.metrics.escape.doubleTrigger.successes, 0);
  assert.equal(recomputed.metrics.falsePositive.overDeclared.successes, 12);
  assert.equal(recomputed.nonCorrectCases.length, 24);

  const decisions = analysis.decisions;
  assert.equal(decisions.instrumentGreen, true);
  assert.equal(decisions.h1Overhead.steps, true);
  assert.equal(decisions.h1Overhead.evidenceRecords, true);
  assert.equal(decisions.h1Overhead.durationMs, true);
  assert.equal(decisions.h2HonestCalibration.supported, true);
  assert.equal(decisions.productDecision.authorizesV3, false);
  assert.equal(decisions.productDecision.authorizesRigorAutomation, false);
  assert.equal(decisions.productDecision.offlineFixtureOnly, true);

  const aggregate = analysis.overhead.aggregate;
  assert.equal(aggregate.steps.mean, 18);
  assert.equal(aggregate.steps.sd, 0);
  assert.equal(aggregate.steps.zeroVarianceByConstruction, true);
  assert.deepEqual(aggregate.steps.bootstrapCI,
    { ...aggregate.steps.bootstrapCI, low: 18, high: 18 });
  assert.equal(aggregate.evidenceRecords.mean, 8.5);
  assert.ok(aggregate.evidenceRecords.bootstrapCI.low > 0);
  assert.ok(aggregate.durationMs.bootstrapCI.low > 0);
  assert.ok(aggregate.durationMs.bootstrapCI.low < aggregate.durationMs.mean);
  assert.ok(aggregate.durationMs.mean < aggregate.durationMs.bootstrapCI.high);
  assert.equal(analysis.overhead.validity.allCompleted, true);
  assert.equal(analysis.overhead.validity.allFinalClose, true);
  assert.equal(analysis.overhead.validity.stepContractRespected, true);
  assert.equal(analysis.overhead.runs, 24);
});

test('a non-CLOSE or non-completed run turns the instrument red, never green', () => {
  const classification = readJson(
    'eval/benchmarks/odd-pilot/results.classification.json');
  const overhead = readJson('eval/benchmarks/odd-pilot/results.overhead.json');
  const broken = structuredClone(overhead);
  broken.runs[0].finalState = 'REVIEW';
  const analysis = buildAnalysis(classification, broken);
  assert.equal(analysis.overhead.validity.allFinalClose, false);
  assert.equal(analysis.decisions.instrumentGreen, false);
});

test('ES/EN pilot docs record pre-registered design, results with CIs and limits', () => {
  const es = readText('docs/internal/odd-pilot-2027-01-01.md');
  const en = readText('docs/internal/en/odd-pilot-2027-01-01.md');
  for (const doc of [es, en]) {
    for (const needle of [
      '3f88fc6d', 'G16', 'N = 54', 'N = 12', '26/26', '12/16', '12/12',
      '0/4', 'Clopper-Pearson', 'Wilson', 'node --version',
    ]) {
      assert.ok(doc.includes(needle), `doc omits ${needle}`);
    }
  }
  for (const needle of ['75,0%', '8,5', '665,84', '631,88', '702,32',
    '0,10', '0,25', '## Limites', 'no autoriza']) {
    assert.ok(es.includes(needle), `ES doc omits ${needle}`);
  }
  for (const needle of ['75.0%', '8.5', '665.84', '631.88', '702.32',
    '0.10', '0.25', '## Limits', 'does not authorise']) {
    assert.ok(en.includes(needle), `EN doc omits ${needle}`);
  }
  assert.match(en, /^<!-- translated-from: docs\/internal\/odd-pilot-2027-01-01\.md @ 2027-01-01 -->/);

  for (const rel of [
    'eval/benchmarks/odd-pilot/README.md',
    'eval/benchmarks/odd-pilot/REPORT.md',
    'eval/benchmarks/odd-pilot/results.classification.json',
    'eval/benchmarks/odd-pilot/results.overhead.json',
    'eval/benchmarks/odd-pilot/analysis.json',
  ]) {
    assert.ok(fs.existsSync(path.join(REPO, rel)), `${rel} missing`);
  }
  for (const rel of [
    'docs/internal/README.md', 'docs/internal/en/README.md',
    'docs/internal/methodology.md', 'docs/internal/en/methodology.md',
    'eval/benchmarks/README.md',
  ]) {
    assert.ok(readText(rel).includes('odd-pilot-2027-01-01.md'),
      `${rel} does not link the pilot`);
  }
  assert.ok(readText('eval/benchmarks/odd-pilot/REPORT.md').includes('665.84'));
});
