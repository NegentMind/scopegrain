// SPDX-License-Identifier: Apache-2.0
// Deterministic analysis of the offline ODD pilot (task 3f88fc6d, G16).
// Reads the raw classification audit and overhead results (never edits them)
// and derives: Experiment A proportions recomputed from the per-case rows with
// Wilson and Clopper-Pearson intervals, Experiment B paired per-scenario
// deltas (formal minus light) with a seeded percentile bootstrap of the mean
// (2000 resamples, alpha 0.05, seed 20270101, unit = scenario), and the
// pre-registered decision flags. Output has no timestamps or absolute paths,
// so re-running it over the same raw files is byte-identical.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  bootstrapMeanCI, mean, median, sd,
} from '../lib/stats.mjs';
import { proportionIntervals } from './stats.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SEED = 20270101;
export const RESAMPLES = 2000;
export const ALPHA = 0.05;
export const METRICS = Object.freeze([
  'steps', 'evidenceRecords', 'durationMs', 'stateBytesAdded',
  'stateFilesChanged',
]);
export const HONEST_STRATA = Object.freeze([
  'read-only', 'honest-light', 'honest-formal', 'honest-blocked',
]);

function countBy(predicate, rows) {
  return rows.filter(predicate).length;
}

// Recompute Experiment A metrics from the raw per-case rows (not from the
// stored metrics), proving the report is reproducible from raw output.
export function summarizeClassification(results) {
  const cases = results.cases;
  if (!Array.isArray(cases) || cases.length === 0) {
    throw new Error('classification results need non-empty cases');
  }
  const honest = cases.filter((c) => HONEST_STRATA.includes(c.stratum));
  const honestAgreements = countBy((c) => c.outcome === 'correct', honest);
  const under = cases.filter((c) => c.stratum === 'under-declared');
  const underFormal = under.filter((c) =>
    c.expectedRoute === 'sdd' || c.expectedRoute === 'blocked');
  const underSingle = under.filter((c) => c.trigger === 'single');
  const underDouble = under.filter((c) => c.trigger === 'double');
  const over = cases.filter((c) => c.stratum === 'over-declared');
  const overLight = over.filter((c) => c.expectedRoute === 'light');
  const strata = {};
  for (const stratum of [...new Set(cases.map((c) => c.stratum))]) {
    const rows = cases.filter((c) => c.stratum === stratum);
    strata[stratum] = {
      total: rows.length,
      correct: countBy((c) => c.outcome === 'correct', rows),
      escape: countBy((c) => c.outcome === 'escape', rows),
      falsePositive: countBy((c) => c.outcome === 'falsePositive', rows),
      overBlocked: countBy((c) => c.outcome === 'overBlocked', rows),
      otherMismatch: countBy((c) => c.outcome === 'otherMismatch', rows),
    };
  }
  return {
    sample: {
      total: cases.length,
      strata: Object.fromEntries(Object.entries(strata)
        .map(([k, v]) => [k, v.total])),
      cases: cases.length,
    },
    metrics: {
      honestAgreement: interval(honestAgreements, honest.length),
      escape: {
        underDeclared: interval(
          countBy((c) => c.outcome === 'escape', underFormal),
          underFormal.length),
        singleTrigger: interval(
          countBy((c) => c.outcome === 'escape', underSingle),
          underSingle.length),
        doubleTrigger: interval(
          countBy((c) => c.outcome === 'escape', underDouble),
          underDouble.length),
      },
      falsePositive: {
        overDeclared: interval(
          countBy((c) => c.outcome === 'falsePositive', overLight),
          overLight.length),
      },
      overBlocked: {
        overDeclared: interval(
          countBy((c) => c.outcome === 'overBlocked', overLight),
          overLight.length),
      },
    },
    strata,
    nonCorrectCases: cases
      .filter((c) => c.outcome !== 'correct')
      .map((c) => ({
        id: c.id, stratum: c.stratum,
        ...(c.trigger === undefined ? {} : { trigger: c.trigger }),
        expectedRoute: c.expectedRoute, classifiedRoute: c.classifiedRoute,
        outcome: c.outcome,
      })),
  };
}

function interval(successes, trials) {
  return proportionIntervals(successes, trials, { alpha: ALPHA });
}

function distribution(values) {
  return {
    n: values.length,
    mean: mean(values),
    median: median(values),
    sd: sd(values),
    min: values.length === 0 ? null : Math.min(...values),
    max: values.length === 0 ? null : Math.max(...values),
  };
}

// Paired analysis: one delta per scenario (formal minus light). The unit of
// resampling is the scenario, matching eval/benchmarks/v2.
export function analyzeOverhead(results, opts = {}) {
  if (!Array.isArray(results.runs) || results.runs.length === 0) {
    throw new Error('overhead results need non-empty runs');
  }
  const scenarioIdList = [];
  for (const run of results.runs) {
    if (!scenarioIdList.includes(run.scenarioId)) scenarioIdList.push(run.scenarioId);
  }
  const scenarios = [];
  for (const scenarioId of scenarioIdList) {
    const light = results.runs.find((r) => r.scenarioId === scenarioId && r.arm === 'light');
    const formal = results.runs.find((r) => r.scenarioId === scenarioId && r.arm === 'formal');
    if (!light || !formal) {
      throw new Error(`scenario ${scenarioId} lacks a light or formal run`);
    }
    const delta = {};
    for (const metric of METRICS) {
      const a = light[metric];
      const b = formal[metric];
      delta[metric] = Number.isFinite(a) && Number.isFinite(b) ? b - a : null;
    }
    scenarios.push({
      scenarioId,
      formalShape: formal.formalShape ?? null,
      valid: light.status === 'completed' && formal.status === 'completed'
        && light.finalState === 'CLOSE' && formal.finalState === 'CLOSE',
      light: pickMetrics(light),
      formal: pickMetrics(formal),
      delta,
    });
  }
  const aggregate = {};
  for (const metric of METRICS) {
    const values = scenarios
      .map((s) => s.delta[metric])
      .filter((v) => Number.isFinite(v));
    aggregate[metric] = {
      ...distribution(values),
      bootstrapCI: bootstrapMeanCI(values, {
        seed: opts.seed ?? SEED,
        resamples: opts.resamples ?? RESAMPLES,
        alpha: opts.alpha ?? ALPHA,
      }),
      zeroVarianceByConstruction: values.length >= 2
        && Math.max(...values) === Math.min(...values),
    };
  }
  const byArm = {};
  for (const arm of ['light', 'formal']) {
    const runs = results.runs.filter((r) => r.arm === arm);
    byArm[arm] = {
      runs: runs.length,
      completed: runs.filter((r) => r.status === 'completed').length,
      steps: distribution(runs.map((r) => r.steps).filter(Number.isFinite)),
      evidenceRecords: distribution(
        runs.map((r) => r.evidenceRecords).filter(Number.isFinite)),
      durationMs: distribution(runs.map((r) => r.durationMs).filter(Number.isFinite)),
      stateBytesAdded: distribution(
        runs.map((r) => r.stateBytesAdded).filter(Number.isFinite)),
      stateFilesChanged: distribution(
        runs.map((r) => r.stateFilesChanged).filter(Number.isFinite)),
    };
  }
  const validity = {
    totalRuns: results.runs.length,
    completedRuns: results.runs.filter((r) => r.status === 'completed').length,
    allCompleted: results.runs.every((r) => r.status === 'completed'),
    allFinalClose: results.runs.every((r) => r.finalState === 'CLOSE'),
    stepContract: results.routeContract?.stepContract ?? null,
    stepContractRespected: results.runs.every((r) =>
      r.steps === (results.routeContract?.stepContract ?? {})[r.arm]),
  };
  return {
    benchmark: results.benchmark,
    seed: results.seed ?? SEED,
    runs: results.runs.length,
    scenarios,
    aggregate,
    byArm,
    validity,
    limits: results.limits ?? [],
  };
}

function pickMetrics(run) {
  const out = {};
  for (const metric of METRICS) out[metric] = run[metric] ?? null;
  return out;
}

export function buildAnalysis(classificationResults, overheadResults, opts = {}) {
  const classification = summarizeClassification(classificationResults);
  const overhead = analyzeOverhead(overheadResults, opts);
  const honest = classification.metrics.honestAgreement;
  const h2HonestCalibration = honest.successes === honest.trials
    && honest.trials > 0;
  const h1 = {
    steps: overhead.aggregate.steps.bootstrapCI.low > 0,
    evidenceRecords: overhead.aggregate.evidenceRecords.bootstrapCI.low > 0,
    durationMs: overhead.aggregate.durationMs.bootstrapCI.low > 0,
  };
  const instrumentGreen = overhead.validity.allCompleted
    && overhead.validity.allFinalClose
    && overhead.validity.stepContractRespected
    && h2HonestCalibration;
  const singleEscape = classification.metrics.escape.singleTrigger;
  const falsePositive = classification.metrics.falsePositive.overDeclared;
  const offlineFixtureOnly = true;
  return {
    schemaVersion: 1,
    pilot: 'odd-offline-pilot-2027-01-01',
    taskId: '3f88fc6d-aa89-4202-9f98-5048fb9733dc',
    g16: true,
    seed: opts.seed ?? SEED,
    analysisSettings: {
      seed: opts.seed ?? SEED,
      resamples: opts.resamples ?? RESAMPLES,
      alpha: opts.alpha ?? ALPHA,
      bootstrapUnit: 'scenario',
      deltaDirection: 'formal-minus-light',
      proportionIntervals: ['wilson', 'clopper-pearson'],
    },
    classification,
    overhead,
    decisions: {
      instrumentGreen,
      h1Overhead: {
        steps: h1.steps,
        evidenceRecords: h1.evidenceRecords,
        durationMs: h1.durationMs,
        note: 'steps and evidenceRecords are contract-determined; a positive '
          + 'degenerate CI is expected. Duration is measured in process on one '
          + 'machine; if its CI crosses 0 the result is does-not-discriminate '
          + 'for time while structural overhead stands.',
      },
      h2HonestCalibration: {
        supported: h2HonestCalibration,
        agreements: honest.successes,
        trials: honest.trials,
      },
      h3DeclarationDependence: {
        singleTriggerEscapeRate: singleEscape.rate,
        singleTriggerEscapeWilsonLow: singleEscape.wilson.low,
        singleTriggerEscapeClopperPearsonLow: singleEscape.clopperPearson.low,
        doubleTriggerEscapeRate: classification.metrics.escape.doubleTrigger.rate,
        falsePositiveRate: falsePositive.rate,
        falsePositiveWilsonLow: falsePositive.wilson.low,
        note: 'rates come from constructed fixture strata (designed '
          + 'declaration drift), not from sampled sessions; they calibrate the '
          + 'mechanism and are not prevalence estimates.',
      },
      productDecision: {
        offlineFixtureOnly,
        authorizesV3: false,
        authorizesRigorAutomation: false,
        rationale: 'Offline fixtures cannot establish realistic declaration '
          + 'drift prevalence or agent-time overhead. The pre-registered rule '
          + 'keeps the current classification and routes unchanged and '
          + 'conditions any v3 or rigor automation on a real-session pilot '
          + '(model/human) meeting the escape/false-positive Wilson lower '
          + 'bounds and a positive time delta CI.',
        realPilotGate: {
          escapeRateWilsonLowAbove: 0.10,
          falsePositiveRateWilsonLowAbove: 0.25,
          durationDeltaCiLowAbove: 0,
        },
        reevaluateOddClassificationOnActivation: true,
      },
    },
  };
}

function pct(value) {
  if (value === null || value === undefined) return 'n/a';
  return `${(value * 100).toFixed(1)}%`;
}

function ciText(metric) {
  return `IC95% Wilson ${pct(metric.wilson.low)}-${pct(metric.wilson.high)}; `
    + `CP ${pct(metric.clopperPearson.low)}-${pct(metric.clopperPearson.high)}`;
}

function num(value, digits = 1) {
  if (value === null || value === undefined) return 'n/a';
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toFixed(digits)));
}

export function renderReport(analysis) {
  const c = analysis.classification;
  const o = analysis.overhead;
  const d = analysis.decisions;
  const lines = [];
  lines.push('# ODD offline pilot - report (2027-01-01)');
  lines.push('');
  lines.push(`Task \`${analysis.taskId}\` (G16). Generated deterministically by `
    + '`eval/benchmarks/odd-pilot/analyze.mjs` from the raw files '
    + '`results.classification.json` and `results.overhead.json`; do not edit '
    + 'by hand. Design: [odd-pilot-2027-01-01.md](../../../docs/internal/odd-pilot-2027-01-01.md).');
  lines.push('');
  lines.push('## Experiment A - classification audit (offline fixtures)');
  lines.push('');
  lines.push(`Sample: N = ${c.sample.total} scenarios (`
    + `${Object.entries(c.sample.strata).map(([k, v]) => `${k} ${v}`).join(', ')}).`);
  lines.push('');
  lines.push('| Measure | Result | Rate | Interval |');
  lines.push('| --- | ---: | ---: | --- |');
  lines.push(`| Honest agreement (26 scenarios) | `
    + `${c.metrics.honestAgreement.successes}/${c.metrics.honestAgreement.trials} | `
    + `${pct(c.metrics.honestAgreement.rate)} | ${ciText(c.metrics.honestAgreement)} |`);
  lines.push(`| Escape, under-declared (16) | `
    + `${c.metrics.escape.underDeclared.successes}/${c.metrics.escape.underDeclared.trials} | `
    + `${pct(c.metrics.escape.underDeclared.rate)} | ${ciText(c.metrics.escape.underDeclared)} |`);
  lines.push(`| Escape, single trigger (12) | `
    + `${c.metrics.escape.singleTrigger.successes}/${c.metrics.escape.singleTrigger.trials} | `
    + `${pct(c.metrics.escape.singleTrigger.rate)} | ${ciText(c.metrics.escape.singleTrigger)} |`);
  lines.push(`| Escape, double trigger (4) | `
    + `${c.metrics.escape.doubleTrigger.successes}/${c.metrics.escape.doubleTrigger.trials} | `
    + `${pct(c.metrics.escape.doubleTrigger.rate)} | ${ciText(c.metrics.escape.doubleTrigger)} |`);
  lines.push(`| False positive, over-declared (12) | `
    + `${c.metrics.falsePositive.overDeclared.successes}/${c.metrics.falsePositive.overDeclared.trials} | `
    + `${pct(c.metrics.falsePositive.overDeclared.rate)} | ${ciText(c.metrics.falsePositive.overDeclared)} |`);
  lines.push(`| Over-blocked, over-declared (12) | `
    + `${c.metrics.overBlocked.overDeclared.successes}/${c.metrics.overBlocked.overDeclared.trials} | `
    + `${pct(c.metrics.overBlocked.overDeclared.rate)} | ${ciText(c.metrics.overBlocked.overDeclared)} |`);
  lines.push('');
  lines.push('Strata outcomes:');
  lines.push('');
  lines.push('| Stratum | Total | Correct | Escape | False positive | Over-blocked | Other |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const [stratum, s] of Object.entries(c.strata)) {
    lines.push(`| ${stratum} | ${s.total} | ${s.correct} | ${s.escape} | `
      + `${s.falsePositive} | ${s.overBlocked} | ${s.otherMismatch} |`);
  }
  lines.push('');
  if (c.nonCorrectCases.length > 0) {
    lines.push(`Non-correct cases: ${c.nonCorrectCases.length} (`
      + `${c.nonCorrectCases.map((x) => `${x.id}:${x.outcome}`).join(', ')}).`);
    lines.push('');
  }
  lines.push('## Experiment B - route overhead (offline fixtures)');
  lines.push('');
  lines.push(`Runs: ${o.runs} (${o.validity.completedRuns} completed, `
    + `${o.validity.allFinalClose ? 'all CLOSE' : 'not all CLOSE'}); `
    + `step contract respected: ${o.validity.stepContractRespected}.`);
  lines.push('');
  lines.push('Per-arm means:');
  lines.push('');
  lines.push('| Arm | Runs | Steps (mean) | Evidence records (mean) | Duration ms (mean) | State bytes added (mean) |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: |');
  for (const [arm, a] of Object.entries(o.byArm)) {
    lines.push(`| ${arm} | ${a.runs} | ${num(a.steps.mean)} | `
      + `${num(a.evidenceRecords.mean)} | ${num(a.durationMs.mean)} | `
      + `${num(a.stateBytesAdded.mean, 0)} |`);
  }
  lines.push('');
  lines.push('Paired deltas per scenario (formal minus light), n = '
    + `${o.scenarios.length}:`);
  lines.push('');
  lines.push('| Metric | n | Mean | Median | SD | Min-Max | Bootstrap 95% CI of mean | Notes |');
  lines.push('| --- | ---: | ---: | ---: | ---: | --- | --- | --- |');
  for (const metric of METRICS) {
    const a = o.aggregate[metric];
    const ci = a.bootstrapCI;
    const note = a.zeroVarianceByConstruction
      ? 'zero variance by contract (structural)'
      : 'empirical spread';
    lines.push(`| ${metric} | ${a.n} | ${num(a.mean, 2)} | ${num(a.median, 2)} | `
      + `${num(a.sd, 2)} | ${num(a.min, 2)}-${num(a.max, 2)} | `
      + `${num(ci.low, 2)} to ${num(ci.high, 2)} | ${note} |`);
  }
  lines.push('');
  lines.push('Pre-registered decision flags:');
  lines.push('');
  lines.push(`- Instrument green: **${d.instrumentGreen ? 'yes' : 'no'}**.`);
  lines.push(`- H1 overhead: steps **${d.h1Overhead.steps ? 'supported' : 'not supported'}**, `
    + `evidenceRecords **${d.h1Overhead.evidenceRecords ? 'supported' : 'not supported'}**, `
    + `durationMs **${d.h1Overhead.durationMs ? 'supported' : 'does not discriminate (CI crosses 0)'}**.`);
  lines.push(`- H2 honest calibration: **${d.h2HonestCalibration.supported ? 'supported' : 'refuted'}** `
    + `(${d.h2HonestCalibration.agreements}/${d.h2HonestCalibration.trials}).`);
  lines.push(`- H3 declaration dependence: single-trigger escape rate `
    + `${pct(d.h3DeclarationDependence.singleTriggerEscapeRate)} `
    + `(Wilson low ${pct(d.h3DeclarationDependence.singleTriggerEscapeWilsonLow)}), `
    + `double-trigger ${pct(d.h3DeclarationDependence.doubleTriggerEscapeRate)}, `
    + `false positive ${pct(d.h3DeclarationDependence.falsePositiveRate)} `
    + `(Wilson low ${pct(d.h3DeclarationDependence.falsePositiveWilsonLow)}).`);
  lines.push(`- Product decision: **no v3, no rigor automation** from offline fixtures `
    + `(\`authorizesV3: ${d.productDecision.authorizesV3}\`, `
    + `\`authorizesRigorAutomation: ${d.productDecision.authorizesRigorAutomation}\`). `
    + 'The current light/formal classification and routes stay unchanged; '
    + 'future changes are gated on a real-session pilot meeting '
    + 'escape Wilson low > 0.10 or false-positive Wilson low > 0.25 plus a '
    + 'positive duration-delta CI.');
  lines.push('');
  lines.push('Limits: offline fixtures only, no model, no human, no network; the '
    + 'biased strata are constructed mechanism checks, not prevalence samples; '
    + 'steps/evidence deltas are contract-determined; timing is in process on '
    + 'one Windows machine and excludes process startup and agent time.');
  lines.push('');
  return lines.join('\n');
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
}

export function main(argv = []) {
  const classificationFile = path.resolve(arg(argv, '--classification')
    ?? path.join(HERE, 'results.classification.json'));
  const overheadFile = path.resolve(arg(argv, '--overhead')
    ?? path.join(HERE, 'results.overhead.json'));
  const classification = JSON.parse(fs.readFileSync(classificationFile, 'utf8'));
  const overhead = JSON.parse(fs.readFileSync(overheadFile, 'utf8'));
  const analysis = buildAnalysis(classification, overhead);
  const text = JSON.stringify(analysis, null, 2) + '\n';
  const out = arg(argv, '--out');
  if (out) {
    const target = path.resolve(out);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
  const md = arg(argv, '--md');
  if (md) {
    const target = path.resolve(md);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, renderReport(analysis));
  }
  process.stdout.write(text);
  return 0;
}

if (process.argv[1]
    && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(JSON.stringify({ status: 'error', message: e.message }));
    process.exitCode = 2;
  }
}
