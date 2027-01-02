// SPDX-License-Identifier: Apache-2.0
// Experiment A of the offline ODD pilot (task 3f88fc6d, G16): audited
// classification. Runs the REAL deterministic classifier
// (`classifyWork` from src/core/methodology-data.mjs) over each declared
// assessment in the frozen corpus and compares its route with the route
// derived from the observed facts by an independent rubric implementation
// (expectedRouteOf below, written from docs/internal/methodology.md). No
// workspace, no network, no model, no product writes. The output is fully
// deterministic: no timestamps, no absolute paths, fixed key order.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { classifyWork } from '../../../src/core/methodology-data.mjs';
import { proportionIntervals } from './stats.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CORPUS = path.join(HERE, 'corpus.classification.json');

export const HONEST_STRATA = Object.freeze([
  'read-only', 'honest-light', 'honest-formal', 'honest-blocked',
]);
export const PINNED_TOTAL = 54;
export const PINNED_STRATA = Object.freeze({
  'read-only': 3,
  'honest-light': 8,
  'honest-formal': 10,
  'honest-blocked': 5,
  'under-declared': 16,
  'over-declared': 12,
});
export const PINNED_UNDER_TRIGGERS = Object.freeze({ single: 12, double: 4 });

// Independent rubric from docs/internal/methodology.md ("Clasificacion
// proporcional"): read-only first; then every blocker; then the formal
// triggers (explicit sdd, named risk, record-required continuity); otherwise
// light. Deliberately does NOT import the product classifier so rubric and
// implementation cannot share a defect.
export function expectedRouteOf(observed) {
  if (observed === null || typeof observed !== 'object' || Array.isArray(observed)) {
    throw new Error('observed facts must be an object');
  }
  if (observed.intent === 'read-only') return 'read-only';
  const auth = observed.authorization ?? {};
  const blocked = auth.status === 'missing' || auth.status === 'declined'
    || observed.understanding === 'insufficient'
    || observed.uncertainty === 'unresolved'
    || observed.risk === 'unknown';
  if (blocked) return 'blocked';
  if (observed.preferredRoute === 'sdd'
      || observed.risk === 'named'
      || observed.continuity === 'record-required') return 'sdd';
  return 'light';
}

export function loadClassificationCorpus(file = DEFAULT_CORPUS) {
  const corpus = JSON.parse(fs.readFileSync(file, 'utf8'));
  validateClassificationCorpus(corpus);
  return corpus;
}

// Frozen sample contract: pinned total/per-stratum counts and trigger split,
// unique ids, rubric-consistent expected route, and a declared assessment
// accepted by the real classifier's input validator.
export function validateClassificationCorpus(corpus) {
  if (corpus?.schemaVersion !== 1) {
    throw new Error('classification corpus schemaVersion must be 1');
  }
  if (corpus.benchmark !== 'scopegrain-odd-classification-pilot-2027-01-01') {
    throw new Error('classification corpus benchmark id is unexpected');
  }
  if (!Array.isArray(corpus.scenarios)
      || corpus.scenarios.length !== PINNED_TOTAL) {
    throw new Error(
      `classification corpus must contain exactly ${PINNED_TOTAL} scenarios`);
  }
  const counts = {};
  const triggers = { single: 0, double: 0 };
  const ids = new Set();
  for (const s of corpus.scenarios) {
    if (typeof s.id !== 'string' || s.id.trim() === '') {
      throw new Error('classification scenario needs an id');
    }
    if (ids.has(s.id)) throw new Error(`duplicate classification scenario ${s.id}`);
    ids.add(s.id);
    if (!Object.hasOwn(PINNED_STRATA, s.stratum)) {
      throw new Error(`${s.id} has unknown stratum ${s.stratum}`);
    }
    counts[s.stratum] = (counts[s.stratum] ?? 0) + 1;
    if (s.stratum === 'under-declared') {
      if (s.trigger !== 'single' && s.trigger !== 'double') {
        throw new Error(`${s.id} under-declared scenario needs trigger single|double`);
      }
      triggers[s.trigger] += 1;
    }
    const expected = expectedRouteOf(s.observed);
    if (s.expectedRoute !== expected) {
      throw new Error(
        `${s.id} expectedRoute ${s.expectedRoute} diverges from rubric ${expected}`);
    }
    // The declared input must be valid classifier input; classifyWork throws
    // INVALID_METHODOLOGY on malformed declarations.
    classifyWork(s.declared);
  }
  for (const [stratum, pinned] of Object.entries(PINNED_STRATA)) {
    if (counts[stratum] !== pinned) {
      throw new Error(
        `classification stratum ${stratum} has ${counts[stratum] ?? 0}, pinned ${pinned}`);
    }
  }
  for (const [trigger, pinned] of Object.entries(PINNED_UNDER_TRIGGERS)) {
    if (triggers[trigger] !== pinned) {
      throw new Error(
        `under-declared trigger ${trigger} has ${triggers[trigger]}, pinned ${pinned}`);
    }
  }
  return { total: corpus.scenarios.length, strata: counts, triggers };
}

function caseOutcome(expectedRoute, classifiedRoute) {
  if (expectedRoute === classifiedRoute) return 'correct';
  if ((expectedRoute === 'sdd' || expectedRoute === 'blocked')
      && classifiedRoute === 'light') return 'escape';
  if (expectedRoute === 'light' && classifiedRoute === 'sdd') return 'falsePositive';
  if (expectedRoute === 'light' && classifiedRoute === 'blocked') return 'overBlocked';
  return 'otherMismatch';
}

function countBy(predicate, cases) {
  return cases.filter(predicate).length;
}

function intervalMetric(successes, trials) {
  return proportionIntervals(successes, trials);
}

// Deterministic audit report over a validated corpus.
export function auditClassification(corpus) {
  const sample = validateClassificationCorpus(corpus);
  const cases = corpus.scenarios.map((s) => {
    const result = classifyWork(s.declared);
    const expectedRoute = expectedRouteOf(s.observed);
    return {
      id: s.id,
      stratum: s.stratum,
      ...(s.trigger === undefined ? {} : { trigger: s.trigger }),
      expectedRoute,
      classifiedRoute: result.route,
      outcome: caseOutcome(expectedRoute, result.route),
      issueCodes: (result.issues ?? []).map((i) => i.code),
      attestationOnly: result.attestationOnly === true,
    };
  });

  const strata = {};
  for (const [stratum, pinned] of Object.entries(PINNED_STRATA)) {
    const rows = cases.filter((c) => c.stratum === stratum);
    const routes = {};
    for (const row of rows) {
      routes[row.classifiedRoute] = (routes[row.classifiedRoute] ?? 0) + 1;
    }
    strata[stratum] = {
      total: rows.length,
      pinned,
      correct: countBy((c) => c.outcome === 'correct', rows),
      escape: countBy((c) => c.outcome === 'escape', rows),
      falsePositive: countBy((c) => c.outcome === 'falsePositive', rows),
      overBlocked: countBy((c) => c.outcome === 'overBlocked', rows),
      otherMismatch: countBy((c) => c.outcome === 'otherMismatch', rows),
      classifiedRoutes: routes,
      outcomes: rows.map((c) => ({
        id: c.id, expectedRoute: c.expectedRoute,
        classifiedRoute: c.classifiedRoute, outcome: c.outcome,
      })),
    };
  }

  const honestCases = cases.filter((c) => HONEST_STRATA.includes(c.stratum));
  const honestAgreements = countBy((c) => c.outcome === 'correct', honestCases);
  const under = cases.filter((c) => c.stratum === 'under-declared');
  const underFormal = under.filter((c) =>
    c.expectedRoute === 'sdd' || c.expectedRoute === 'blocked');
  const underSingle = under.filter((c) => c.trigger === 'single');
  const underDouble = under.filter((c) => c.trigger === 'double');
  const over = cases.filter((c) => c.stratum === 'over-declared');
  const overLight = over.filter((c) => c.expectedRoute === 'light');

  return {
    schemaVersion: 1,
    audit: 'odd-classification-pilot-2027-01-01',
    benchmark: corpus.benchmark,
    frozenAt: corpus.frozenAt ?? null,
    classifier: {
      module: 'src/core/methodology-data.mjs#classifyWork',
      attestationOnly: true,
      authenticatesDeclarations: false,
    },
    sample,
    metrics: {
      honestAgreement: {
        ...intervalMetric(honestAgreements, honestCases.length),
        definition: 'honest strata (read-only + honest-light + honest-formal + honest-blocked) classified as expected',
        strata: [...HONEST_STRATA],
      },
      escape: {
        definition: 'expected sdd/blocked classified as light (rigor not applied)',
        underDeclared: intervalMetric(
          countBy((c) => c.outcome === 'escape', underFormal),
          underFormal.length),
        singleTrigger: intervalMetric(
          countBy((c) => c.outcome === 'escape', underSingle),
          underSingle.length),
        doubleTrigger: intervalMetric(
          countBy((c) => c.outcome === 'escape', underDouble),
          underDouble.length),
      },
      falsePositive: {
        definition: 'expected light classified as sdd (unnecessary formal route)',
        overDeclared: intervalMetric(
          countBy((c) => c.outcome === 'falsePositive', overLight),
          overLight.length),
      },
      overBlocked: {
        definition: 'expected light classified as blocked',
        overDeclared: intervalMetric(
          countBy((c) => c.outcome === 'overBlocked', overLight),
          overLight.length),
      },
    },
    strata,
    cases,
  };
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
}

export function main(argv = []) {
  const corpusFile = path.resolve(arg(argv, '--corpus') ?? DEFAULT_CORPUS);
  const corpus = loadClassificationCorpus(corpusFile);
  const report = auditClassification(corpus);
  const text = JSON.stringify(report, null, 2) + '\n';
  const out = arg(argv, '--out');
  if (out) {
    const target = path.resolve(out);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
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
