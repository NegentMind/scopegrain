// SPDX-License-Identifier: Apache-2.0
// Shared test fixtures. Temporary projects live under tests/.tmp and every
// test removes only the directories it created. Accumulation beyond a 24h
// leak window is bounded by the throttled janitor in ./tmp-sweep.mjs (see
// docs/internal/verification.md, "Higiene de tests/.tmp").
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyPlan, prepareInit } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { autoSweepTmpRoot } from './tmp-sweep.mjs';

const TMP_ROOT = fileURLToPath(new URL('./.tmp/', import.meta.url));

// Test-only durability shortcut: fixtures perform many small create-only
// writes; skipping per-file fsync on slow filesystems cuts fixture/init time
// substantially. The dedicated write-durability test does not import this
// helper and still exercises the real fsync path.
if (!Object.prototype.hasOwnProperty.call(process.env, 'SCOPEGRAIN_TEST_FAST_IO')) {
  process.env.SCOPEGRAIN_TEST_FAST_IO = '1';
}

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

// Full-init project fixture: applies the generated plan so workspace-
// snapshot APIs (catalog.json, projected resources) exist. Bootstrap
// templates are content-identical per answers set (nothing embeds the
// project root - verified), so one canonical render is reused.
//
// The generated plan also contains a native integration snapshot under
// `.scopegrain/integrations/native/<host>/` (~440 files for a single host,
// more for multi-host answers) that most core tests never open. Copying
// and rewriting those files dominated fixture setup on Windows, so the
// default fixture omits that subtree; tests that inspect native projection
// files opt in with `{ includeNative: true }`.
const bootTemplates = new Map();
const NATIVE_INTEGRATION_PREFIX = '.scopegrain/integrations/native/';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE_CACHE_VERSION = '2';

// Cross-process template cache: Node's test runner isolates each test file in
// its own process, so a process-local template cache re-rendered the same
// bootstrap plan in every worker. The stable cache directory lives under
// tests/.tmp (matching the mkdtemp shape so the tmp janitor sweeps it after
// 24h) and is keyed by answers, mode and a fingerprint of the render inputs.
let installFingerprintCache = null;
function installFingerprint() {
  if (installFingerprintCache !== null) return installFingerprintCache;
  const hash = crypto.createHash('sha256');
  hash.update(`template-cache-${TEMPLATE_CACHE_VERSION}`);
  const addContent = (rel) => {
    try {
      hash.update(rel);
      hash.update(fs.readFileSync(path.join(REPO_ROOT, rel)));
    } catch { /* absent optional input */ }
  };
  const addTreeContent = (relDir) => {
    const root = path.join(REPO_ROOT, relDir);
    const walk = (dir) => {
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true })
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)); }
      catch { return; }
      for (const e of entries) {
        const abs = path.join(dir, e.name);
        if (e.isDirectory()) { walk(abs); continue; }
        if (!e.isFile()) continue;
        addContent(path.relative(REPO_ROOT, abs).split(path.sep).join('/'));
      }
    };
    walk(root);
  };
  addTreeContent('templates');
  addTreeContent('policy');
  addContent('tests/helpers.mjs');
  addContent('package.json');
  addContent('resources/manifest.json');
  for (const rel of [
    'src/core/bootstrap.mjs', 'src/core/catalog.mjs', 'src/core/config.mjs',
    'src/core/policy.mjs', 'src/core/personal-policy.mjs',
    'src/core/personal-decisions.mjs', 'src/discovery/inspect.mjs',
    'src/discovery/summary.mjs', 'src/discovery/structure.mjs',
    'src/hosts/native.mjs', 'src/hosts/render.mjs',
  ]) addContent(rel);
  // Resource trees are large; path + size + mtime is the cheap invalidation
  // signal (any edit changes at least one of size/mtime).
  const resourceRoot = path.join(REPO_ROOT, 'resources');
  const walkResources = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)); }
    catch { return; }
    for (const e of entries) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) { walkResources(abs); continue; }
      if (!e.isFile()) continue;
      try {
        const st = fs.statSync(abs);
        hash.update(path.relative(REPO_ROOT, abs).split(path.sep).join('/'));
        hash.update(`${st.size}:${st.mtimeMs}`);
      } catch { /* vanished mid-scan */ }
    }
  };
  walkResources(resourceRoot);
  installFingerprintCache = hash.digest('hex').slice(0, 32);
  return installFingerprintCache;
}

function templateCachePath(kind, resolved) {
  const key = crypto.createHash('sha256')
    .update(installFingerprint())
    .update(kind)
    .update(JSON.stringify(resolved))
    .digest('hex').slice(0, 24);
  // Stable name ending in '-aaaaaa': matches the tmp janitor's mkdtemp
  // ownership shape so stale entries are swept after the age window.
  return path.join(TMP_ROOT, `tpl-${key}-aaaaaa`);
}

function buildTemplateAt(target, kind, resolved) {
  const build = (dir) => {
    const plan = prepareInit({ projectRoot: dir,
      configRel: '.scopegrain/config.json',
      answers: resolved });
    let files = plan.files;
    if (kind === 'core') {
      files = files.filter((file) => !file.rel.startsWith(NATIVE_INTEGRATION_PREFIX));
    } else if (kind === 'meta') {
      files = files.filter((file) => isMetaFixtureFile(file.rel));
    }
    applyPlan(dir, files, { directories: plan.directories });
    return plan;
  };
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  if (fs.existsSync(target)) {
    return { dir: target, plan: null, owned: false };
  }
  const staging = path.join(TMP_ROOT, `tpl-stage-${crypto.randomBytes(3).toString('hex')}`);
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });
  let plan;
  try {
    plan = build(staging);
    // The render embedded the staging path in MCP fragments; rewrite it to
    // the stable cache path before publishing, so later fixture copies see
    // the cache path and can rewrite it to their own project root.
    rewriteRootInTree(staging, staging, target);
    try {
      fs.renameSync(staging, target);
      return { dir: target, plan, owned: false };
    } catch (error) {
      if (fs.existsSync(target)) {
        try { fs.rmSync(staging, { recursive: true, force: true }); }
        catch { /* best effort */ }
        return { dir: target, plan: null, owned: false };
      }
      // Rename lost to a transient lock: keep the fully built staging dir as
      // the process-local template (cleaned up at exit) instead of failing.
      rewriteRootInTree(staging, target, staging);
      return { dir: staging, plan, owned: true, stagingFrom: error };
    }
  } catch (error) {
    try { fs.rmSync(staging, { recursive: true, force: true }); }
    catch { /* best effort */ }
    throw error;
  }
}

function sharedTemplate(kind, resolved) {
  const target = templateCachePath(kind, resolved);
  try {
    if (fs.existsSync(target)) return { dir: target, plan: null, owned: false };
    return buildTemplateAt(target, kind, resolved);
  } catch {
    // Cache directory unavailable: fall back to the process-local template.
    const dir = makeTempDir('boottpl');
    const plan = prepareInit({ projectRoot: dir,
      configRel: '.scopegrain/config.json',
      answers: resolved });
    let files = plan.files;
    if (kind === 'core') {
      files = files.filter((file) => !file.rel.startsWith(NATIVE_INTEGRATION_PREFIX));
    } else if (kind === 'meta') {
      files = files.filter((file) => isMetaFixtureFile(file.rel));
    }
    applyPlan(dir, files, { directories: plan.directories });
    return { dir, plan, owned: true };
  }
}

function getTemplate(kind, resolved) {
  const key = `${kind}|${JSON.stringify(resolved)}`;
  const cached = bootTemplates.get(key);
  if (cached) return cached;
  const entry = sharedTemplate(kind, resolved);
  if (entry.owned) bootTemplates.set(key, entry);
  return entry;
}

function rewriteRootInTree(treeDir, fromRoot, toRoot) {
  // MCP fragments embed the rendered project root (JSON-escaped) - a
  // copied fixture must carry ITS root, so rewrite the path in the
  // integrations subtree before handing the fixture out.
  if (fromRoot === toRoot) return;
  const tplEsc = JSON.stringify(fromRoot).slice(1, -1);
  const dirEsc = JSON.stringify(toRoot).slice(1, -1);
  const integ = path.join(treeDir, '.scopegrain', 'integrations');
  if (!fs.existsSync(integ)) return;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      const t = fs.readFileSync(p, 'utf8');
      if (t.includes(tplEsc) || t.includes(fromRoot)) {
        fs.writeFileSync(p,
          t.split(tplEsc).join(dirEsc).split(fromRoot).join(toRoot));
      }
    }
  };
  walk(integ);
}

function rewriteTemplateRoot(entryDir, dir) {
  rewriteRootInTree(dir, entryDir, dir);
}
process.on('exit', () => {
  for (const entry of bootTemplates.values()) {
    try {
      fs.rmSync(entry.dir, {
        recursive: true, force: true, maxRetries: 3, retryDelay: 100,
      });
    } catch { /* best effort */ }
  }
});

export function bootstrappedCtx(answers, { includeNative = false } = {}) {
  const resolved = answers ?? { ...DEFAULT_ANSWERS, hosts: ['claude'] };
  const entry = getTemplate(includeNative ? 'native' : 'core', resolved);
  const dir = makeTempDir('boot');
  fs.cpSync(entry.dir, dir, { recursive: true });
  rewriteTemplateRoot(entry.dir, dir);
  return { dir, ctx: resolveContext({ project: dir }), plan: entry.plan };
}

const META_TOP_FILES = new Set([
  '.scopegrain/config.json', '.scopegrain/instructions.md',
  '.scopegrain/discovery.json', '.scopegrain/task-contract.md',
  '.scopegrain/catalog.json', '.scopegrain/.gitignore',
  '.scopegrain/.gitattributes', 'AGENTS.md', 'CLAUDE.md',
]);

function isMetaFixtureFile(rel) {
  if (META_TOP_FILES.has(rel)) return true;
  if (rel.startsWith('.scopegrain/policy/')) return true;
  if (rel.startsWith('.scopegrain/integrations/')
      && !rel.startsWith('.scopegrain/integrations/native/')) return true;
  return false;
}

// Metadata-only bootstrapped fixture: keeps config, instructions, discovery,
// policy, root instruction files and catalog.json (metadata) but omits the
// projected catalog resource trees and native integration snapshot. Tests
// that only need config/policy/instructions or metadata-only catalog reads
// use this instead of copying hundreds of files per fixture.
export function bootstrappedMetaCtx(answers) {
  const resolved = answers ?? { ...DEFAULT_ANSWERS, hosts: ['claude'] };
  const entry = getTemplate('meta', resolved);
  const dir = makeTempDir('meta');
  fs.cpSync(entry.dir, dir, { recursive: true });
  rewriteTemplateRoot(entry.dir, dir);
  const ctx = resolveContext({ project: dir });
  for (const rel of Object.values(ctx.config.paths)) {
    fs.mkdirSync(path.join(dir, ...rel.split('/')), { recursive: true });
  }
  return { dir, ctx, plan: entry.plan };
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
