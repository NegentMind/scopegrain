// SPDX-License-Identifier: Apache-2.0
// Paired analysis for the continuity benchmark. It reads the raw results.json
// (never edits it) and reports, per arm and per scenario, central tendency and
// spread for final success, tokens, iterations, duration and rework, plus the
// paired harness-minus-baseline deltas and a percentile bootstrap interval
// over the scenarios. The pairing unit is the scenario, not the repetition:
// repetitions are independent sessions, so matching them by index would
// invent a pairing the run order does not have.
//
// No superiority claim is ever emitted. A delta is reported with its
// interval and a posture: when the interval crosses zero the posture is
// 'no-claim' by rule (eval/benchmarks/README.md), and even an interval that excludes
// zero is only 'candidate' for the owner, never a published claim.
//
// Output is deterministic: scenarios and keys are sorted, the PRNG is seeded
// and the resample count is fixed (both from ../lib/stats.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DEFAULT_ALPHA, DEFAULT_RESAMPLES, bootstrapMeanCI, mean, median, sd,
} from '../lib/stats.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_RESULTS = path.join(HERE, 'results.json');

const METRICS = ['success', 'tokens', 'iterations', 'durationMs', 'rework'];
// Tokens and rework are counts with a skewed distribution: the paired central
// value is the median, like v2's token delta.
const MEDIAN_METRICS = new Set(['tokens', 'rework']);

function segmentMetric(segment, metric) {
  if (metric === 'tokens') {
    if (segment.tokenPosture !== 'real' || !segment.tokens
        || typeof segment.tokens.total !== 'number') return null;
    return segment.tokens.total;
  }
  if (metric === 'iterations') {
    return Number.isInteger(segment.iterations) ? segment.iterations : null;
  }
  if (metric === 'rework') {
    return Number.isFinite(segment.rework?.total) ? segment.rework.total : null;
  }
  return null;
}

// One metric of one run, aggregated over its segments. A sum is only reported
// when every segment of the run reported it; a missing segment value makes the
// whole metric null instead of silently shrinking the total.
export function metricOf(run, metric) {
  if (metric === 'success') {
    if (run.status !== 'completed') return null;
    return run.success === true ? 1 : 0;
  }
  if (metric === 'durationMs') {
    return Number.isFinite(run.durationMs) ? run.durationMs : null;
  }
  const segments = run.segments ?? [];
  if (segments.length === 0) return null;
  let sum = 0;
  for (const segment of segments) {
    const value = segmentMetric(segment, metric);
    if (value === null) return null;
    sum += value;
  }
  return sum;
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

export function summarizeArm(runs) {
  const out = {
    runs: runs.length,
    completed: runs.filter((r) => r.status === 'completed').length,
    blocked: runs.filter((r) => r.status !== 'completed').length,
    success: runs.filter((r) => r.success === true).length,
    successRate: null,
  };
  out.successRate = out.completed === 0 ? null : out.success / out.completed;
  for (const metric of METRICS) {
    if (metric === 'success') continue;
    out[metric] = distribution(
      runs.map((r) => metricOf(r, metric)).filter((v) => v !== null));
  }
  return out;
}

// Posture, never a claim: a crossed-zero interval is explicitly 'no-claim';
// anything else is a candidate the owner may review, still not a claim.
export function claimPosture(ci) {
  if (!ci || ci.n < 2) {
    return { claim: 'none', reason: 'insufficient-n', intervalExcludesZero: null };
  }
  if (ci.low === null || ci.high === null) {
    return { claim: 'none', reason: 'no-interval', intervalExcludesZero: null };
  }
  const excludesZero = ci.low > 0 || ci.high < 0;
  if (!excludesZero) {
    return { claim: 'none', reason: 'ci-crosses-zero', intervalExcludesZero: false };
  }
  return { claim: 'none', reason: 'candidate-only', intervalExcludesZero: true };
}

function deltaSummary(values, opts) {
  if (values.length === 0) {
    return {
      n: 0, mean: null, median: null, sd: null,
      bootstrapCI: null, posture: claimPosture(null),
    };
  }
  const ci = bootstrapMeanCI(values, opts);
  return {
    n: values.length,
    mean: mean(values),
    median: median(values),
    sd: sd(values),
    bootstrapCI: ci,
    posture: claimPosture(ci),
  };
}

export function analyzeResults(results, opts = {}) {
  const runs = results.runs ?? [];
  const arms = [...new Set(runs.map((r) => r.arm))].sort();
  const scenarios = [...new Set(runs.map((r) => r.scenarioId))].sort();
  const armSummary = {};
  for (const arm of arms) {
    armSummary[arm] = summarizeArm(runs.filter((r) => r.arm === arm));
  }
  const perScenario = [];
  for (const scenarioId of scenarios) {
    const mine = runs.filter((r) => r.scenarioId === scenarioId);
    const entry = { scenarioId, arms: {}, delta: {} };
    for (const arm of arms) {
      entry.arms[arm] = summarizeArm(mine.filter((r) => r.arm === arm));
    }
    const paired = arms.includes('harness') && arms.includes('baseline');
    if (paired) {
      for (const metric of METRICS) {
        const hv = mine.filter((r) => r.arm === 'harness')
          .map((r) => metricOf(r, metric)).filter((v) => v !== null);
        const bv = mine.filter((r) => r.arm === 'baseline')
          .map((r) => metricOf(r, metric)).filter((v) => v !== null);
        const central = MEDIAN_METRICS.has(metric) ? median : mean;
        const h = central(hv);
        const b = central(bv);
        entry.delta[metric] = (h === null || b === null) ? null : h - b;
      }
      entry.delta.direction = 'harness-minus-baseline';
    }
    perScenario.push(entry);
  }
  const aggregate = {};
  for (const metric of METRICS) {
    aggregate[metric] = deltaSummary(
      perScenario.map((s) => s.delta[metric]).filter((v) => v !== null && v !== undefined),
      opts);
  }
  return {
    benchmark: results.benchmark,
    executor: results.executor ?? null,
    seed: results.seed ?? null,
    repetitions: results.repetitions ?? null,
    runs: runs.length,
    arms,
    armSummary,
    scenarios: perScenario,
    aggregate: {
      scenarios: scenarios.length,
      pairing: 'harness minus baseline, one value per scenario',
      noClaimRule: 'a claim requires the bootstrap CI to exclude zero; this analysis never asserts one',
      delta: aggregate,
    },
  };
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
}

function intArg(argv, name) {
  const raw = arg(argv, name);
  if (raw === undefined) return undefined;
  if (!/^[0-9]+$/.test(raw)) throw new Error(name + ' needs an integer');
  return Number(raw);
}

export function main(argv) {
  const file = path.resolve(arg(argv, '--results') ?? DEFAULT_RESULTS);
  const results = JSON.parse(fs.readFileSync(file, 'utf8'));
  const analysis = analyzeResults(results, {
    seed: intArg(argv, '--seed'),
    resamples: intArg(argv, '--resamples'),
  });
  const out = arg(argv, '--out');
  const text = JSON.stringify(analysis, null, 2) + '\n';
  if (out) fs.writeFileSync(path.resolve(out), text);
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
