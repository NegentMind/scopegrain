// SPDX-License-Identifier: Apache-2.0
// Shared statistics for benchmark analysis. The paired benchmarks (v2, B2)
// use exactly these functions so a delta is computed the same way everywhere:
// descriptive summaries, a deterministic PRNG and a percentile bootstrap of
// the mean. Every consumer must stay reproducible: same seed and inputs give
// the same numbers, so an analysis can be recomputed from the raw results
// file without replaying the model.
//
// This module has no dependency on any runner or corpus: it is pure math and
// can be unit-tested without touching a workspace or a model.

// Percentile bootstrap settings (pre-registered in the v2 README): 2000
// resamples, 95% interval, seeded PRNG.
export const DEFAULT_RESAMPLES = 2000;
export const DEFAULT_ALPHA = 0.05;

// The benchmark's pinned seed. The run order is shuffled with it and the
// bootstrap resamples with it, so both stay reproducible from results.json.
export const DEFAULT_SEED = 20261217;

// Deterministic PRNG (mulberry32). The same seed always yields the same
// stream; it is not cryptographic and must never be used for secrets.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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

// Sample standard deviation (n-1 denominator); undefined for n < 2.
export function sd(values) {
  if (values.length < 2) return null;
  const m = mean(values);
  return Math.sqrt(values.reduce((sum, v) => sum + (v - m) ** 2, 0)
    / (values.length - 1));
}

// Linear-interpolated percentile over an already sorted array.
export function percentile(sortedValues, q) {
  if (sortedValues.length === 0) return null;
  const pos = (sortedValues.length - 1) * q;
  const lower = Math.floor(pos);
  const upper = Math.ceil(pos);
  if (lower === upper) return sortedValues[lower];
  return sortedValues[lower] + (sortedValues[upper] - sortedValues[lower]) * (pos - lower);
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
