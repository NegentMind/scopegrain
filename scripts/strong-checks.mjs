#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Minimal strong-check pipeline: seeded mutation, static, deterministic
// fuzzing and differential checks. Every phase reports its own measurements
// and cost; a surviving mutant, fuzz failure or differential mismatch is a
// false pass and makes the command exit non-zero. Pure/read-only: mutants
// are evaluated from data URLs, nothing in the repository is written.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { estimateJson, estimateTokens } from '../src/core/tokens.mjs';
import {
  canonicalDigest, canonicalJSON,
} from '../src/core/digests.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, '..');

export function mulberry32(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export function checkTokensModule(mod) {
  const one = mod.estimateTokens('abcd');
  assert(one.bytes === 4 && one.estimatedTokens === 1,
    'estimateTokens expects utf8 bytes/4 ceil for 4 bytes');
  const five = mod.estimateTokens('abcde');
  assert(five.bytes === 5 && five.estimatedTokens === 2,
    'estimateTokens must ceil bytes/4 (5 bytes -> 2)');
  const crlf = mod.estimateTokens('\r\n');
  assert(crlf.bytes === 1,
    'estimateTokens must normalize CRLF to one LF byte');
  const json = mod.estimateJson({ a: 1 });
  assert(json.estimatedTokens === estimateTokens('{"a":1}').estimatedTokens,
    'estimateJson must measure the serialized document');
  let threw = false;
  try { mod.estimateTokens(123); } catch (e) { threw = e instanceof TypeError; }
  assert(threw, 'estimateTokens must reject non-string input');
}

export function checkClassificationModule(mod) {
  const order = mod.DATA_CLASSIFICATION_ORDER;
  assert(Array.isArray(order)
    && order.join(',') === 'public,internal,confidential,pii',
    'classification ladder must stay ordered public..pii');
  assert(mod.dataClassificationRank('public') === 0
    && mod.dataClassificationRank('pii') === 3
    && mod.dataClassificationRank(null) === -1,
    'classification rank must follow the ladder');
  assert(mod.isDataClassificationDowngrade('internal', 'public') === true
    && mod.isDataClassificationDowngrade('public', 'pii') === false,
    'downgrade predicate must be directional');
}

const MUTATION_TARGETS = [
  {
    rel: 'src/core/tokens.mjs',
    label: 'tokens',
    checks: checkTokensModule,
    sites: [
      [/Math\.ceil\(bytes \/ 4\)/, 'Math.floor(bytes / 4)', 'ceil->floor'],
      [/Math\.ceil\(bytes \/ 4\)/, 'Math.ceil(bytes / 3)', 'divisor 4->3'],
      [/replace\(\/\\r\\n\/g, '\\n'\)/, "replace(/\\r\\n/g, '')", 'drop CRLF normalisation'],
      [/if \(typeof text !== 'string'\) \{/, "if (typeof text === 'string') {", 'invert string guard'],
    ],
  },
  {
    rel: 'src/core/classification.mjs',
    label: 'classification',
    checks: checkClassificationModule,
    sites: [
      [/return DATA_CLASSIFICATION_ORDER\.indexOf\(value\);/, 'return -1;', 'rank constant'],
      [/return dataClassificationRank\(after\) < dataClassificationRank\(before\);/, 'return dataClassificationRank(after) > dataClassificationRank(before);', 'reverse downgrade comparison'],
      [/'public', 'internal', 'confidential', 'pii'/, "'public', 'internal', 'pii', 'confidential'", 'swap ladder tail'],
    ],
  },
];

function loadModuleFromSource(source) {
  const url = `data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`;
  return import(url);
}

// runSeededMutations: deterministic seeded mutant set over pure modules.
// `checker` can be injected to prove a weak checker produces observed false
// passes; the default uses each target's strong invariant checker.
export async function runSeededMutations({
  root = REPO, seed = 1, maxMutants = null, checker = null,
} = {}) {
  const started = performance.now();
  const candidates = [];
  const sources = new Map();
  for (const target of MUTATION_TARGETS) {
    const abs = path.join(root, ...target.rel.split('/'));
    const source = fs.readFileSync(abs, 'utf8');
    sources.set(target.rel, { source, target });
    for (const [pattern, replacement, label] of target.sites) {
      if (pattern.test(source)) {
        // Reset lastIndex when the pattern carries /g in future edits.
        pattern.lastIndex = 0;
        candidates.push({ target, pattern, replacement, label });
      }
    }
  }
  for (const { source, target } of sources.values()) {
    const original = await loadModuleFromSource(source);
    const check = checker ?? target.checks;
    check(original);
  }
  const random = mulberry32(seed);
  for (let i = candidates.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  const selected = Number.isInteger(maxMutants) && maxMutants > 0
    ? candidates.slice(0, maxMutants) : candidates;
  const mutants = [];
  let killed = 0;
  let survived = 0;
  let invalid = 0;
  for (const candidate of selected) {
    const { source, target } = sources.get(candidate.target.rel);
    const mutated = source.replace(candidate.pattern, candidate.replacement);
    if (mutated === source) {
      invalid += 1;
      mutants.push({ target: target.label, mutation: candidate.label,
        status: 'invalid', detail: 'replacement did not change source' });
      continue;
    }
    let mod;
    try {
      mod = await loadModuleFromSource(mutated);
    } catch (e) {
      invalid += 1;
      mutants.push({ target: target.label, mutation: candidate.label,
        status: 'invalid', detail: String(e?.message ?? e) });
      continue;
    }
    const check = checker ?? target.checks;
    try {
      check(mod);
      survived += 1;
      mutants.push({ target: target.label, mutation: candidate.label,
        status: 'survived' });
    } catch (e) {
      killed += 1;
      mutants.push({ target: target.label, mutation: candidate.label,
        status: 'killed', detail: String(e?.message ?? e) });
    }
  }
  const valid = killed + survived;
  return {
    phase: 'seeded-mutations',
    seed,
    candidates: candidates.length,
    selected: selected.length,
    killed,
    survived,
    invalid,
    falsePassRate: valid === 0 ? null : Number((survived / valid).toFixed(6)),
    mutants,
    costMs: Math.round(performance.now() - started),
  };
}

// Curated allowlist of the core modules that legitimately spawn processes
// (git merge/status, verification argv execution, worktrees, integrity
// checkpoints). Any new import must be a deliberate, reviewed change here.
const CHILD_PROCESS_ALLOWLIST = new Set([
  'src/core/integrity/checkpoints.mjs',
  'src/core/merge-step.mjs',
  'src/core/repo-status.mjs',
  'src/core/verify-commands.mjs',
  'src/core/worktree.mjs',
]);

// runStaticChecks: parse every policy JSON document and reject unexpected
// dynamic execution or child_process imports inside src/core. Read-only.
export function runStaticChecks({ root = REPO } = {}) {
  const started = performance.now();
  const findings = [];
  const policyDir = path.join(root, 'policy');
  let policyFiles = 0;
  if (fs.existsSync(policyDir)) {
    for (const name of fs.readdirSync(policyDir).sort()) {
      if (!name.endsWith('.json')) continue;
      policyFiles += 1;
      try {
        JSON.parse(fs.readFileSync(path.join(policyDir, name), 'utf8'));
      } catch (e) {
        findings.push(`policy/${name}: invalid JSON: ${e.message}`);
      }
    }
  }
  const coreDir = path.join(root, 'src', 'core');
  let coreFiles = 0;
  const walk = (dir, rel = 'src/core') => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))) {
      const nextRel = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), nextRel);
      else if (entry.isFile() && entry.name.endsWith('.mjs')) {
        coreFiles += 1;
        const text = fs.readFileSync(path.join(dir, entry.name), 'utf8');
        if (/\beval\s*\(/.test(text) || /\bnew\s+Function\s*\(/.test(text)) {
          findings.push(`${nextRel}: dynamic code execution`);
        }
        if (/from\s+['"]node:child_process['"]/.test(text)
            && !CHILD_PROCESS_ALLOWLIST.has(nextRel)) {
          findings.push(`${nextRel}: unexpected child_process import`);
        }
      }
    }
  };
  walk(coreDir);
  return {
    phase: 'static',
    policyFiles,
    coreFiles,
    findings,
    passed: findings.length === 0,
    costMs: Math.round(performance.now() - started),
  };
}

function independentCanonical(value) {
  const encode = (v) => {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') {
      return JSON.stringify(v);
    }
    if (typeof v === 'number') return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map(encode).join(',')}]`;
    if (v !== null && typeof v === 'object') {
      const keys = Object.keys(v).sort();
      return `{${keys.map((k) =>
        `${JSON.stringify(k)}:${encode(v[k])}`).join(',')}}`;
    }
    throw new Error('unsupported canonical value');
  };
  return encode(value);
}

function seededValue(random, depth) {
  const pick = Math.floor(random() * 7);
  if (depth <= 0 || pick === 0) {
    const scalar = Math.floor(random() * 4);
    if (scalar === 0) return null;
    if (scalar === 1) return Math.floor(random() * 1000) - 500;
    if (scalar === 2) return random() < 0.5;
    return `s${Math.floor(random() * 1000)}`;
  }
  if (pick === 1 || pick === 2) {
    const n = Math.floor(random() * 4);
    return Array.from({ length: n }, () => seededValue(random, depth - 1));
  }
  const n = Math.floor(random() * 4);
  const out = {};
  for (let i = 0; i < n; i += 1) {
    const key = `k${Math.floor(random() * 20)}`;
    out[key] = seededValue(random, depth - 1);
  }
  return out;
}

function shuffledKeysClone(value, random) {
  if (Array.isArray(value)) {
    return value.map((v) => shuffledKeysClone(v, random));
  }
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value);
    for (let i = keys.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [keys[i], keys[j]] = [keys[j], keys[i]];
    }
    const out = {};
    for (const key of keys) out[key] = shuffledKeysClone(value[key], random);
    return out;
  }
  return value;
}

const FUZZ_ALPHABET = ['a', 'Z', '0', ' ', '\n', '\r', '\t', 'é', 'ñ', '$', '\\'];

// runFuzzChecks: deterministic seeded fuzzing of token accounting and
// canonical JSON invariants over generated strings/values.
export function runFuzzChecks({ seeds = [1, 2], iterations = 40 } = {}) {
  const started = performance.now();
  const failures = [];
  let cases = 0;
  for (const seed of seeds) {
    const random = mulberry32(seed);
    for (let i = 0; i < iterations; i += 1) {
      cases += 1;
      const len = 1 + Math.floor(random() * 96);
      let text = '';
      for (let j = 0; j < len; j += 1) {
        text += FUZZ_ALPHABET[Math.floor(random() * FUZZ_ALPHABET.length)];
      }
      const measured = estimateTokens(text);
      const normalized = text.replace(/\r\n/g, '\n');
      const expectedBytes = Buffer.byteLength(normalized, 'utf8');
      if (measured.bytes !== expectedBytes
          || measured.estimatedTokens !== Math.ceil(expectedBytes / 4)) {
        failures.push(`seed ${seed} case ${i}: token estimate mismatch`);
      }
      const value = seededValue(random, 3);
      const canonical = canonicalJSON(value);
      const again = canonicalJSON(shuffledKeysClone(value, random));
      if (canonical !== again) {
        failures.push(`seed ${seed} case ${i}: canonical JSON key-order drift`);
      }
      const digestA = canonicalDigest(value);
      const digestB = canonicalDigest(shuffledKeysClone(value, random));
      if (digestA !== digestB) {
        failures.push(`seed ${seed} case ${i}: digest key-order drift`);
      }
    }
  }
  return {
    phase: 'fuzzing',
    seeds: [...seeds],
    iterations,
    cases,
    failures: failures.slice(0, 20),
    failureCount: failures.length,
    passed: failures.length === 0,
    costMs: Math.round(performance.now() - started),
  };
}

// runDifferentialChecks: compare the harness canonicalizer and token
// estimator against independent local implementations over seeded values.
export function runDifferentialChecks({
  seeds = [1, 2], iterations = 30,
} = {}) {
  const started = performance.now();
  const mismatches = [];
  let cases = 0;
  for (const seed of seeds) {
    const random = mulberry32(seed);
    for (let i = 0; i < iterations; i += 1) {
      cases += 1;
      const value = seededValue(random, 4);
      const ours = canonicalJSON(value);
      const theirs = independentCanonical(value);
      if (ours !== theirs) {
        mismatches.push(`seed ${seed} case ${i}: canonical JSON differs`);
      }
      const a = estimateJson(value);
      const b = estimateTokens(JSON.stringify(value));
      if (a.bytes !== b.bytes
          || a.estimatedTokens !== b.estimatedTokens) {
        mismatches.push(`seed ${seed} case ${i}: estimateJson differs`);
      }
    }
  }
  return {
    phase: 'differential',
    seeds: [...seeds],
    iterations,
    cases,
    mismatches: mismatches.slice(0, 20),
    mismatchCount: mismatches.length,
    passed: mismatches.length === 0,
    costMs: Math.round(performance.now() - started),
  };
}

export async function runStrongChecks({
  root = REPO, seed = 1, seeds = [1, 2], fuzzIterations = 40,
  differentialIterations = 30, maxMutants = null,
} = {}) {
  const started = performance.now();
  const mutations = await runSeededMutations({ root, seed, maxMutants });
  const staticChecks = runStaticChecks({ root });
  const fuzzing = runFuzzChecks({ seeds, iterations: fuzzIterations });
  const differential = runDifferentialChecks({
    seeds, iterations: differentialIterations,
  });
  const falsePasses = mutations.survived
    + (mutations.invalid > 0 ? mutations.invalid : 0)
    + staticChecks.findings.length + fuzzing.failureCount
    + differential.mismatchCount;
  return {
    schemaVersion: 1,
    pipeline: 'strong-checks',
    seed,
    phases: { mutations, static: staticChecks, fuzzing, differential },
    falsePasses,
    ok: falsePasses === 0,
    costMs: Math.round(performance.now() - started),
    limits: [
      'Seeded mutants cover two pure core modules, not the whole codebase.',
      'Fuzzing and differential checks are deterministic local properties; '
        + 'they do not replace human review or a full suite.',
      'No network, no installs and no repository writes are performed.',
    ],
  };
}

function parseArgs(argv) {
  const opts = {
    root: REPO, seed: 1, seeds: [1, 2], fuzzIterations: 40,
    differentialIterations: 30, maxMutants: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--root' && next) { opts.root = path.resolve(next); i += 1; }
    else if (arg === '--seed' && next) { opts.seed = Number(next); i += 1; }
    else if (arg === '--seeds' && next) {
      opts.seeds = next.split(',').map(Number).filter(Number.isFinite);
      i += 1;
    } else if (arg === '--fuzz-iterations' && next) {
      opts.fuzzIterations = Number(next); i += 1;
    } else if (arg === '--differential-iterations' && next) {
      opts.differentialIterations = Number(next); i += 1;
    } else if (arg === '--max-mutants' && next) {
      opts.maxMutants = Number(next); i += 1;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return opts;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = await runStrongChecks(parseArgs(process.argv.slice(2)));
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.exitCode = report.ok ? 0 : 1;
  } catch (e) {
    process.stderr.write(`${JSON.stringify({ error: { message: e.message } })}\n`);
    process.exitCode = 1;
  }
}
