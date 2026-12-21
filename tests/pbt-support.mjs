// SPDX-License-Identifier: Apache-2.0
// Minimal deterministic property generator shared by the PBT suites.
//
// The suites only need seeded random value generation plus bounded runs with
// fixed seeds; keeping that subset local removes the fast-check devDependency
// from the PBT suites (the suite's runtime dependencies still apply).
// Shrinking is deliberately not implemented: every failure reports the run
// index and seed so a counterexample is reproducible.
export function rngFromSeed(seed) {
  let s = (seed >>> 0) || 1;
  // mulberry32
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function intBetween(r, min, max) {
  return min + Math.floor(r() * (max - min + 1));
}

function makeArb(gen) {
  const arb = (r) => gen(r);
  arb.map = (fn) => makeArb((r) => fn(gen(r)));
  return arb;
}

function normalizeChoices(choices) {
  return choices.map((choice) => (
    typeof choice === 'function'
      ? { weight: 1, arbitrary: choice }
      : { weight: choice.weight ?? 1, arbitrary: choice.arbitrary }
  ));
}

function jsonValueArb(maxDepth) {
  const text = makeArb((r) => {
    const alphabet = 'abcXYZ019 "\\\n\t/{}[]:,.-_e';
    const len = intBetween(r, 0, 12);
    let out = '';
    for (let i = 0; i < len; i += 1) {
      out += alphabet[intBetween(r, 0, alphabet.length - 1)];
    }
    return out;
  });
  const gen = (r, depth) => {
    const last = depth <= 0 ? 4 : 6;
    switch (intBetween(r, 0, last)) {
      case 0: return null;
      case 1: return r() < 0.5;
      case 2: {
        const n = intBetween(r, -100000, 100000);
        return n === 0 ? 0 : n;
      }
      case 3: return intBetween(r, -1000000, 1000000) / 1000;
      case 4: return text(r);
      case 5: {
        const len = intBetween(r, 0, 4);
        return Array.from({ length: len }, () => gen(r, depth - 1));
      }
      default: {
        const len = intBetween(r, 0, 4);
        const out = {};
        for (let i = 0; i < len; i += 1) {
          out[`k${i}`] = gen(r, depth - 1);
        }
        return out;
      }
    }
  };
  return makeArb((r) => gen(r, maxDepth));
}

export const fc = {
  constant: (value) => makeArb(() => value),
  constantFrom: (...values) => makeArb(
    (r) => values[intBetween(r, 0, values.length - 1)]),
  integer: (options = {}) => {
    const min = Number.isSafeInteger(options.min) ? options.min : -2147483648;
    const max = Number.isSafeInteger(options.max) ? options.max : 2147483647;
    return makeArb((r) => intBetween(r, min, max));
  },
  nat: () => makeArb((r) => intBetween(r, 0, 2147483647)),
  array: (arb, options = {}) => makeArb((r) => {
    const min = Number.isSafeInteger(options.minLength)
      ? options.minLength : 0;
    const max = Number.isSafeInteger(options.maxLength)
      ? options.maxLength : Math.max(min, 10);
    const len = intBetween(r, min, max);
    const out = [];
    for (let i = 0; i < len; i += 1) out.push(arb(r));
    return out;
  }),
  oneof: (...choices) => {
    const normalized = normalizeChoices(choices);
    const total = normalized.reduce((sum, c) => sum + c.weight, 0);
    return makeArb((r) => {
      let pick = intBetween(r, 0, total - 1);
      for (const choice of normalized) {
        pick -= choice.weight;
        if (pick < 0) return choice.arbitrary(r);
      }
      return normalized.at(-1).arbitrary(r);
    });
  },
  record: (shape) => makeArb((r) => {
    const out = {};
    for (const [key, arb] of Object.entries(shape)) out[key] = arb(r);
    return out;
  }),
  jsonValue: ({ maxDepth = 5 } = {}) => jsonValueArb(maxDepth),
  property: (...args) => {
    const predicate = args.at(-1);
    if (typeof predicate !== 'function') {
      throw new TypeError('property needs a predicate function');
    }
    return { arbs: args.slice(0, -1), predicate };
  },
  assert: (prop, options = {}) => {
    const numRuns = Number.isSafeInteger(options.numRuns)
      && options.numRuns > 0 ? options.numRuns : 100;
    const seed = Number.isSafeInteger(options.seed) ? options.seed : 0x5eed;
    const rng = rngFromSeed(seed);
    for (let run = 0; run < numRuns; run += 1) {
      const values = prop.arbs.map((arb) => arb(rng));
      try {
        const result = prop.predicate(...values);
        if (result && typeof result.then === 'function') {
          throw new Error('pbt-support.assert supports only synchronous '
            + 'predicates; await async assertions inside a sync test');
        }
        if (result !== undefined && result !== true) {
          throw new Error('property predicate returned a falsy or '
            + `non-boolean value: ${String(result)}`);
        }
      } catch (error) {
        if (error && typeof error.message === 'string') {
          error.message += ` [pbt run ${run + 1}/${numRuns} `
            + `seed 0x${seed.toString(16)}]`;
        }
        throw error;
      }
    }
  },
};
