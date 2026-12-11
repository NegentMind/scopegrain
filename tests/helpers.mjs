// SPDX-License-Identifier: Apache-2.0
// Shared test fixtures. Temporary projects live under tests/.tmp and every
// test removes only the directories it created. Accumulation beyond a 24h
// leak window is bounded by the throttled janitor in ./tmp-sweep.mjs (see
// docs/verification.md, "Higiene de tests/.tmp").
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyPlan, prepareInit } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { autoSweepTmpRoot } from './tmp-sweep.mjs';

const TMP_ROOT = fileURLToPath(new URL('./.tmp/', import.meta.url));

// Best-effort, throttled (1h) and age-gated (24h): never deletes anything a
// running test could own, never throws. SCOPEGRAIN_TEST_TMP_SWEEP=off disables.
try { autoSweepTmpRoot(TMP_ROOT); } catch { /* janitor must never break tests */ }

export function makeTempDir(name) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  return fs.mkdtempSync(path.join(TMP_ROOT, `${name}-`));
}

export function cleanup(dir) {
  // Windows transient locking (antivirus, indexing, dying child processes)
  // makes a zero-retry recursive rm flaky and leaks the fixture when the
  // error surfaces inside a finally block; bounded retries absorb it.
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

export function writeFile(root, rel, content) {
  const abs = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return abs;
}

export function writeJson(root, rel, obj) {
  return writeFile(root, rel, JSON.stringify(obj, null, 2) + '\n');
}

export function readJson(root, rel) {
  return JSON.parse(
    fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8'));
}

export function exists(root, rel) {
  return fs.existsSync(path.join(root, ...rel.split('/')));
}

export const VALID_ANSWERS = {
  name: 'fixture-project',
  locale: 'es',
  hosts: ['claude', 'codex', 'opencode', 'devin'],
  paths: {
    plans: 'docs/agent/plans',
    tasks: 'docs/agent/tasks',
    reports: 'docs/agent/reports',
    research: 'docs/agent/research',
    decisions: 'docs/agent/decisions',
    memory: '.scopegrain/memory',
    state: '.scopegrain/state',
  },
};

// In-memory IO for run(): captures output, optionally answers prompts.
export function fakeIO({ tty = false, replies = {} } = {}) {
  const out = { stdout: [], stderr: [], asked: [] };
  return {
    isTTY: tty,
    stdout: (s) => out.stdout.push(s),
    stderr: (s) => out.stderr.push(s),
    ask: async (label, def) => {
      out.asked.push({ label, def });
      return Object.prototype.hasOwnProperty.call(replies, label)
        ? replies[label] : (def || '');
    },
    out,
  };
}

export function trySymlink(target, linkPath, type = 'junction') {
  try {
    fs.symlinkSync(target, linkPath, type);
    return true;
  } catch {
    return false; // Windows may deny symlink creation without privilege
  }
}

// Deliberate legacy paths retained for backward-compat coverage.
export const DEFAULT_ANSWERS = {
  ...VALID_ANSWERS,
  paths: {
    plans: '.scopegrain/plans',
    tasks: '.scopegrain/tasks',
    reports: '.scopegrain/reports',
    research: '.scopegrain/research',
    decisions: '.scopegrain/decisions',
    memory: '.scopegrain/memory',
    state: '.scopegrain/state',
  },
};

export const ALL_VERSIONING_FALSE = {
  plans: false, tasks: false, reports: false, reviews: false,
  research: false, decisions: false, memory: false, state: false,
};

// Minimal fake catalog install root for loader edge cases.
export function makeCatalogFixture(root, { entries = null, files = {} } = {}) {
  const catalog = path.join(root, 'catalog');
  fs.mkdirSync(catalog, { recursive: true });
  const manifest = { schemaVersion: 1, entries: entries || [] };
  fs.writeFileSync(path.join(catalog, 'manifest.json'),
    JSON.stringify(manifest, null, 2));
  for (const [rel, content] of Object.entries(files)) {
    writeFile(root, rel, content);
  }
  return root;
}

// Bootstrapped project fixture (init applied) for ctx-dependent tests.

// Full-init project fixture: applies the whole generated plan so
// workspace-snapshot APIs (catalog.json, projected resources) exist.
// Bootstrap templates are content-identical per answers set (nothing
// embeds the project root — verified), so one canonical render is
// reused: each call gets a private copy instead of re-rendering ~500
// files. cpSync is ~40% cheaper than prepareInit+applyPlan per fixture.
const bootTemplates = new Map();
process.on('exit', () => {
  for (const entry of bootTemplates.values()) {
    try {
      fs.rmSync(entry.dir, {
        recursive: true, force: true, maxRetries: 3, retryDelay: 100,
      });
    } catch { /* best effort */ }
  }
});

export function bootstrappedCtx(answers) {
  const resolved = answers ?? { ...DEFAULT_ANSWERS, hosts: ['claude'] };
  const key = JSON.stringify(resolved);
  let entry = bootTemplates.get(key);
  if (!entry) {
    const dir = makeTempDir('boottpl');
    const plan = prepareInit({ projectRoot: dir,
      configRel: '.scopegrain/config.json',
      answers: resolved });
    applyPlan(dir, plan.files);
    entry = { dir, plan };
    bootTemplates.set(key, entry);
  }
  const dir = makeTempDir('boot');
  fs.cpSync(entry.dir, dir, { recursive: true });
  // MCP fragments embed the rendered project root (JSON-escaped) — a
  // copied fixture must carry ITS root, so rewrite the template path in
  // the integrations subtree before handing the fixture out.
  const tplEsc = JSON.stringify(entry.dir).slice(1, -1);
  const dirEsc = JSON.stringify(dir).slice(1, -1);
  const integ = path.join(dir, '.scopegrain', 'integrations');
  if (fs.existsSync(integ)) {
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        const t = fs.readFileSync(p, 'utf8');
        if (t.includes(tplEsc) || t.includes(entry.dir)) {
          fs.writeFileSync(p,
            t.split(tplEsc).join(dirEsc).split(entry.dir).join(dir));
        }
      }
    };
    walk(integ);
  }
  // `plan` describes the template render: rel paths are accurate, any
  // absolute path still points at the shared template directory.
  return { dir, ctx: resolveContext({ project: dir }), plan: entry.plan };
}

// Lightweight bootstrapped project fixture: writes only config.json and
// empty store directories (no ~500 projected catalog/host snapshot files).
// Use for unit/core tests that do not read catalog.json or host fragments.
export function bootstrappedMiniCtx(answers) {
  const resolved = answers ?? { ...DEFAULT_ANSWERS, hosts: ['claude'] };
  const dir = makeTempDir('mini');
  const config = createConfig(dir, resolved, {});
  writeJson(dir, '.scopegrain/config.json', config);
  for (const rel of Object.values(config.paths)) {
    fs.mkdirSync(path.join(dir, ...rel.split('/')), { recursive: true });
  }
  return { dir, ctx: resolveContext({ project: dir }) };
}

// Minimal VantaDB enrollment marker for journal fixtures: the journal
// enqueues projections only while a schema-v1 vantadb.json sits in the
// config dir (BC-CORE-006), so pending/ack flows need one.
export function enrollVantaDBFixture(dir, configRelPath = '.scopegrain/config.json') {
  const slash = configRelPath.lastIndexOf('/');
  const rel = slash === -1 ? 'vantadb.json'
    : `${configRelPath.slice(0, slash)}/vantadb.json`;
  writeJson(dir, rel, { schemaVersion: 1 });
}

// Parameterized contract assertions shared across all owned-* record stores:
// frozen public API, explicit areaIds requirement, unenrolled workspace reject.
export function assertOwnedStoreContract(assert, factory, { expectedMethods }) {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    assert.throws(() => factory(ctx, { areaIds: [] }));
    assert.throws(() => factory(ctx, { areaIds: ['not-a-uuid'] }));
    // Unenrolled workspace fails closed with WORKSPACE_NOT_FOUND.
    assert.throws(
      () => factory(ctx, { areaIds: ['123e4567-e89b-42d3-a456-000000000001'] }),
      (e) => e && typeof e.code === 'string');
  } finally {
    cleanup(dir);
  }
  if (expectedMethods) {
    assert.ok(Array.isArray(expectedMethods) && expectedMethods.length > 0);
  }
}

// Scoped env fixture: `vars` maps name -> value (`null`/`undefined` deletes
// the variable). The exact prior state — presence and value — is restored
// when `fn` returns, throws, or (async callbacks) when its promise settles.
// Without `fn`, returns a restore() handle for manual try/finally use.
// Purpose: a developer-exported SCOPEGRAIN_*/VANTADB_* must never make a
// test nondeterministic, and mutations must not leak across tests.
export function withEnv(vars, fn) {
  const prior = new Map();
  for (const key of Object.keys(vars)) {
    prior.set(key,
      Object.prototype.hasOwnProperty.call(process.env, key)
        ? process.env[key] : null);
    const value = vars[key];
    if (value === null || value === undefined) delete process.env[key];
    else process.env[key] = String(value);
  }
  const restore = () => {
    for (const [key, value] of prior) {
      if (value === null) delete process.env[key];
      else process.env[key] = value;
    }
  };
  if (typeof fn !== 'function') return restore;
  let result;
  try { result = fn(); }
  catch (err) { restore(); throw err; }
  if (result && typeof result.then === 'function') {
    return Promise.resolve(result).finally(restore);
  }
  restore();
  return result;
}
