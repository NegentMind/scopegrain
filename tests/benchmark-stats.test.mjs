// SPDX-License-Identifier: Apache-2.0
// Shared benchmark statistics (eval/benchmarks/lib/stats.mjs): descriptive
// summaries, seeded PRNG and percentile bootstrap. Pure math, no workspace,
// no model. The v2 analysis must keep using exactly these values.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ALPHA, DEFAULT_RESAMPLES, DEFAULT_SEED, bootstrapMeanCI, mean,
  median, mulberry32, percentile, sd,
} from '../eval/benchmarks/lib/stats.mjs';
import {
  DEFAULT_SEED as V2_SEED, mulberry32 as V2_MULBERRY,
} from '../eval/benchmarks/v2/runner.mjs';
import {
  bootstrapMeanCI as V2_BOOTSTRAP, mean as V2_MEAN,
} from '../eval/benchmarks/v2/analyze.mjs';

test('descriptive statistics keep their edge cases', () => {
  assert.equal(mean([]), null);
  assert.equal(mean([1, 2, 3]), 2);
  assert.equal(median([]), null);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(sd([1]), null);
  assert.equal(sd([2, 2, 2]), 0);
  assert.equal(sd([1, 3]), Math.SQRT2);
});

test('percentile interpolates linearly and rejects the empty sample', () => {
  assert.equal(percentile([], 0.5), null);
  assert.equal(percentile([10], 0.5), 10);
  assert.equal(percentile([0, 10], 0.5), 5);
  assert.equal(percentile([0, 10, 20, 30], 0.25), 7.5);
  assert.equal(percentile([0, 10, 20], 0), 0);
  assert.equal(percentile([0, 10, 20], 1), 20);
});

test('mulberry32 is deterministic, seed-sensitive and in [0, 1)', () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  const c = mulberry32(43);
  const first = a();
  assert.equal(first, b());
  assert.notEqual(first, c());
  for (let i = 0; i < 100; i += 1) {
    const value = mulberry32(i)();
    assert.ok(value >= 0 && value < 1);
  }
});

test('the bootstrap is seeded, reproducible and brackets the mean', () => {
  const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const a = bootstrapMeanCI(values, { seed: 5, resamples: 500 });
  const b = bootstrapMeanCI(values, { seed: 5, resamples: 500 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, bootstrapMeanCI(values, { seed: 6, resamples: 500 }));
  assert.equal(a.mean, 5.5);
  assert.ok(a.low <= a.mean && a.mean <= a.high);
  const positive = bootstrapMeanCI(
    [10, 11, 12, 13, 14, 15, 16, 17, 18, 19], { seed: 5, resamples: 500 });
  assert.ok(positive.low > 0, 'a uniform positive delta must not straddle zero');
});

test('the bootstrap declares its defaults and its empty case', () => {
  const empty = bootstrapMeanCI([]);
  assert.deepEqual(empty, {
    n: 0, mean: null, resamples: DEFAULT_RESAMPLES,
    seed: DEFAULT_SEED, alpha: DEFAULT_ALPHA, low: null, high: null,
  });
  const one = bootstrapMeanCI([7], { resamples: 20 });
  assert.equal(one.mean, 7);
  assert.equal(one.low, 7);
  assert.equal(one.high, 7);
});

test('v2 keeps one implementation: runner and analyze re-export the library', () => {
  assert.equal(V2_SEED, DEFAULT_SEED);
  assert.equal(V2_MULBERRY, mulberry32);
  assert.equal(V2_BOOTSTRAP, bootstrapMeanCI);
  assert.equal(V2_MEAN, mean);
});
