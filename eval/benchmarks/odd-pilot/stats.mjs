// SPDX-License-Identifier: Apache-2.0
// Local proportion intervals for the offline ODD pilot (task 3f88fc6d):
// Wilson score interval (primary) and exact Clopper-Pearson interval
// (boundary sanity). No dependencies and no network; pure math, deterministic.
// Kept local to odd-pilot instead of changing the shared benchmark stats
// module, so existing benchmark consumers stay byte-identical.

export const DEFAULT_ALPHA = 0.05;

// Acklam's rational approximation for the standard normal quantile; accurate
// to ~1e-9 across (0, 1), which is far beyond what a Wilson interval needs.
export function normalQuantile(p) {
  if (!(p > 0 && p < 1)) throw new Error('normalQuantile needs 0 < p < 1');
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687,
    138.3577518672690, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866,
    66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365,
    -2.400758277161838, -2.549732539343734, 4.374664141464968,
    2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398,
    2.445134137142996, 3.754408661907416];
  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  let q;
  let r;
  if (p < pLow) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q
      + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p <= pHigh) {
    q = p - 0.5;
    r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r
      + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r
      + b[4]) * r + 1);
  }
  q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q
    + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}

// Wilson score interval. With k = 0 the lower bound is 0; with k = n the
// upper bound is 1; n = 0 returns null bounds and rate.
export function wilsonInterval(successes, trials, opts = {}) {
  const alpha = opts.alpha ?? DEFAULT_ALPHA;
  if (!Number.isInteger(trials) || trials < 0) {
    throw new Error('trials must be a non-negative integer');
  }
  if (!Number.isInteger(successes) || successes < 0 || successes > trials) {
    throw new Error('successes must be an integer in 0..trials');
  }
  if (trials === 0) {
    return {
      method: 'wilson', successes, trials: 0, rate: null,
      alpha, z: normalQuantile(1 - alpha / 2), low: null, high: null,
    };
  }
  const z = normalQuantile(1 - alpha / 2);
  const n = trials;
  const phat = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (phat + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((phat * (1 - phat)) / n + z2 / (4 * n * n)))
    / denom;
  return {
    method: 'wilson',
    successes,
    trials,
    rate: phat,
    alpha,
    z,
    low: Math.max(0, center - half),
    high: Math.min(1, center + half),
  };
}

// Lanczos approximation of ln Gamma(x) for x > 0 (used only by the regularized
// incomplete beta and the beta quantile below).
function logGamma(x) {
  const g = 7;
  const coef = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (x < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  }
  const z = x - 1;
  let a = coef[0];
  const t = z + g + 0.5;
  for (let i = 1; i < coef.length; i += 1) a += coef[i] / (z + i);
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t
    + Math.log(a);
}

function betaContinuedFraction(x, a, b, maxIter = 200) {
  const tiny = 1e-300;
  let qab = a + b;
  let qap = a + 1;
  let qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= maxIter; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    h *= d * c;
    aa = -((a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 3e-12) break;
  }
  return h;
}

// Regularized incomplete beta I_x(a, b).
export function regularizedIncompleteBeta(x, a, b) {
  if (!(x >= 0 && x <= 1)) throw new Error('x must be in [0, 1]');
  if (!(a > 0 && b > 0)) throw new Error('a and b must be > 0');
  if (x === 0) return 0;
  if (x === 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b)
    + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betaContinuedFraction(x, a, b)) / a;
  }
  return 1 - (bt * betaContinuedFraction(1 - x, b, a)) / b;
}

// Inverse of the regularized incomplete beta in p by bisection (monotone in
// x). 160 iterations give far more precision than a 95% bound needs.
export function betaQuantile(p, a, b) {
  if (!(p > 0 && p < 1)) throw new Error('p must be in (0, 1)');
  let low = 0;
  let high = 1;
  for (let i = 0; i < 160; i += 1) {
    const mid = (low + high) / 2;
    const value = regularizedIncompleteBeta(mid, a, b);
    if (value < p) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

// Exact Clopper-Pearson interval for a binomial proportion.
export function clopperPearsonInterval(successes, trials, opts = {}) {
  const alpha = opts.alpha ?? DEFAULT_ALPHA;
  if (!Number.isInteger(trials) || trials < 0) {
    throw new Error('trials must be a non-negative integer');
  }
  if (!Number.isInteger(successes) || successes < 0 || successes > trials) {
    throw new Error('successes must be an integer in 0..trials');
  }
  if (trials === 0) {
    return {
      method: 'clopper-pearson', successes, trials: 0, rate: null,
      alpha, low: null, high: null,
    };
  }
  const n = trials;
  const k = successes;
  const low = k === 0 ? 0
    : betaQuantile(alpha / 2, k, n - k + 1);
  const high = k === n ? 1
    : betaQuantile(1 - alpha / 2, k + 1, n - k);
  return {
    method: 'clopper-pearson',
    successes,
    trials,
    rate: k / n,
    alpha,
    low,
    high,
  };
}

// Convenience: both intervals for the same k/n, with Wilson as primary.
export function proportionIntervals(successes, trials, opts = {}) {
  return {
    successes,
    trials,
    rate: trials === 0 ? null : successes / trials,
    alpha: opts.alpha ?? DEFAULT_ALPHA,
    wilson: wilsonInterval(successes, trials, opts),
    clopperPearson: clopperPearsonInterval(successes, trials, opts),
  };
}
