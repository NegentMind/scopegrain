// SPDX-License-Identifier: Apache-2.0
// Paired analysis for the v2 benchmark. It reads the raw results.json (never
// edits it) and reports, per arm and per scenario, central tendency and
// spread for success, tokens, iterations and duration, plus the paired
// harness-minus-baseline deltas and a percentile bootstrap interval over the
// scenarios. The pairing unit is the scenario, not the repetition: two
// repetitions of the same scenario are independent sessions, so matching
// them by index would invent a pairing that the run order does not have.
//
// Output is deterministic: scenarios and keys are sorted, the PRNG is seeded
// (mulberry32, the runner's) and the resample count is fixed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULT_SEED, mulberry32 } from './runner.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_RESULTS = path.join(HERE, 'results.json');
export const DEFAULT_RESAMPLES = 2000;
export const DEFAULT_ALPHA = 0.05;

export function mean(values) {
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

export function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function sd(values) {
  if (values.length < 2) return null;
  const m = mean(values);
  return Math.sqrt(values.reduce((sum, v) => sum + (v - m) ** 2, 0)
    / (values.length - 1));
}

export function percentile(sortedValues, q) {
  if (sortedValues.length === 0) return null;
  const pos = (sortedValues.length - 1) * q;
  const lower = Math.floor(pos);
  const upper = Math.ceil(pos);
  if (lower === upper) return sortedValues[lower];
  return sortedValues[lower] + (sortedValues[upper] - sortedValues[lower]) * (pos - lower);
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

// One metric of one run. `success` is binary and only defined for completed
// runs; a blocked run is never a success and is reported separately.
export function metricOf(run, metric) {
  if (metric === 'success') {
    if (run.status !== 'completed') return null;
    return run.success === true ? 1 : 0;
  }
  if (metric === 'tokens') {
    const tokens = run.executor?.tokens;
    if (run.executor?.tokenPosture !== 'real' || !tokens
        || typeof tokens.total !== 'number') return null;
    return tokens.total;
  }
  if (metric === 'iterations') {
    const iterations = run.executor?.iterations;
    return Number.isInteger(iterations) ? iterations : null;
  }
  if (metric === 'durationMs') {
    return Number.isFinite(run.durationMs) ? run.durationMs : null;
  }
  throw new Error('unknown metric ' + metric);
}

const METRICS = ['success', 'tokens', 'iterations', 'durationMs'];

export function summarizeArm(runs) {
  const out = {
    runs: runs.length,
    completed: runs.filter((r) => r.status === 'completed').length,
    blocked: runs.filter((r) => r.status !== 'completed').length,
    success: runs.filter((r) => r.success === true).length,
    successRate: null,
  };
  const completed = out.completed;
  out.successRate = completed === 0 ? null : out.success / completed;
  for (const metric of METRICS) {
    if (metric === 'success') continue; // successRate already covers the binary metric
    const values = runs.map((r) => metricOf(r, metric)).filter((v) => v !== null);
    out[metric] = distribution(values);
  }
  return out;
}

// Percentile bootstrap of the mean. It resamples the per-scenario deltas
// with replacement (cluster bootstrap): each scenario is one independent
// unit, so a scenario's repetitions move together.
export function bootstrapMeanCI(values, opts = {}) {
  const resamples = opts.resamples ?? DEFAULT_RESAMPLES;
  const alpha = opts.alpha ?? DEFAULT_ALPHA;
  const seed = opts.seed ?? DEFAULT_SEED;
  if (values.length === 0) {
    return { n: 0, mean: null, resamples, seed, alpha, low: null, high: null };
  }
  const rand = mulberry32(seed);
  const means = [];
  for (let i = 0; i < resamples; i += 1) {
    let sum = 0;
    for (let j = 0; j < values.length; j += 1) {
      sum += values[Math.floor(rand() * values.length)];
    }
    means.push(sum / values.length);
  }
  means.sort((a, b) => a - b);
  return {
    n: values.length,
    mean: mean(values),
    resamples,
    seed,
    alpha,
    low: percentile(means, alpha / 2),
    high: percentile(means, 1 - alpha / 2),
  };
}

function deltaSummary(values, opts) {
  if (values.length === 0) {
    return { n: 0, mean: null, median: null, sd: null, bootstrapCI: null };
  }
  return {
    n: values.length,
    mean: mean(values),
    median: median(values),
    sd: sd(values),
    bootstrapCI: bootstrapMeanCI(values, opts),
  };
}

export function analyzeResults(results, opts = {}) {
  const arms = [...new Set(results.runs.map((r) => r.arm))].sort();
  const scenarios = [...new Set(results.runs.map((r) => r.scenarioId))].sort();
  const armSummary = {};
  for (const arm of arms) {
    armSummary[arm] = summarizeArm(results.runs.filter((r) => r.arm === arm));
  }
  const perScenario = [];
  for (const scenarioId of scenarios) {
    const runs = results.runs.filter((r) => r.scenarioId === scenarioId);
    const entry = { scenarioId, arms: {}, delta: {} };
    for (const arm of arms) {
      entry.arms[arm] = summarizeArm(runs.filter((r) => r.arm === arm));
    }
    // The delta direction is part of the contract, not of the sort order:
    // every delta is harness minus baseline.
    const paired = arms.includes('harness') && arms.includes('baseline');
    if (paired) {
      for (const metric of METRICS) {
        const hv = runs.filter((r) => r.arm === 'harness')
          .map((r) => metricOf(r, metric)).filter((v) => v !== null);
        const bv = runs.filter((r) => r.arm === 'baseline')
          .map((r) => metricOf(r, metric)).filter((v) => v !== null);
        const useMedian = metric === 'tokens';
        const hCentral = useMedian ? median(hv) : mean(hv);
        const bCentral = useMedian ? median(bv) : mean(bv);
        entry.delta[metric] = (hCentral === null || bCentral === null)
          ? null : hCentral - bCentral;
      }
      entry.delta.direction = 'harness-minus-baseline';
    }
    perScenario.push(entry);
  }
  const aggregate = {};
  for (const metric of METRICS) {
    const values = perScenario
      .map((s) => s.delta[metric])
      .filter((v) => v !== null && v !== undefined);
    aggregate[metric] = deltaSummary(values, opts);
  }
  return {
    benchmark: results.benchmark,
    executor: results.executor ?? null,
    seed: results.seed ?? null,
    repetitions: results.repetitions ?? null,
    runs: results.runs.length,
    arms,
    armSummary,
    scenarios: perScenario,
    aggregate: {
      scenarios: scenarios.length,
      pairing: 'harness minus baseline, one value per scenario',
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
