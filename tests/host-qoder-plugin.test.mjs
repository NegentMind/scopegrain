// SPDX-License-Identifier: Apache-2.0
// Qoder plugin renderer (task 587): the native plugin proposal, its declared
// hook scope, the pinned and unwired chrome-devtools proposal, the fixture
// model of `qoder plugins validate/install/list`, and create-only activation.
//
// The fixture CLI (tests/fixtures/qoder-cli.mjs) is a MODEL, not Qoder: a
// green run proves the projection is structurally coherent, never that a real
// Qoder accepts, discovers or enforces it. The native pilot stays queued for
// the owner (support tier experimental).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  QODER_HOOK_SCOPE, QODER_MCP_LIMITS, QODER_OWNER_DECISION, QODER_PLUGIN_ROOT,
  QODER_SUPPORT, renderQoderPlugin,
} from '../src/hosts/qoder.mjs';
import * as adaptersQoder from '../src/adapters/qoder.mjs';
import { buildExternalMcpInventory } from '../src/core/mcp-inventory.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { cleanup, makeTempDir } from './helpers.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const CFG = '.scopegrain/config.json';
const QODER_CLI = fileURLToPath(
  new URL('./fixtures/qoder-cli.mjs', import.meta.url));
const CATALOG = JSON.parse(fs.readFileSync(
  new URL('../mcp-configs/ecc-mcp-servers.json', import.meta.url), 'utf8'));
const HARNESS_VERSION = JSON.parse(fs.readFileSync(
  new URL('../package.json', import.meta.url), 'utf8')).version;

const inventory = (doc = CATALOG) => buildExternalMcpInventory(doc);

const made = [];
function tmp(name) {
  const dir = makeTempDir(name);
  made.push(dir);
  return dir;
}
after(() => { for (const dir of made) cleanup(dir); });

function fixture() {
  const dir = tmp('qoder');
  return { dir, ctx: { projectRoot: dir, configPath: CFG } };
}

function render(options = {}) {
  const { dir, ctx } = fixture();
  const result = renderQoderPlugin(ctx, {
    installRoot: REPO_ROOT, inventory: inventory(), ...options,
  });
  return { dir, ctx, result };
}

const byRel = (result) => new Map(result.files.map((f) => [f.rel, f.content]));
const parse = (result, suffix) => {
  const entry = result.files.find((f) => f.rel.endsWith(suffix));
  assert.ok(entry, `rendered file ending in ${suffix}`);
  return JSON.parse(entry.content);
};

function materialize(root, files) {
  for (const f of files) {
    const abs = path.join(root, ...f.rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, f.content);
  }
  return root;
}

// Materialize the plugin where activation would put it: the applyable
// destinations at the project root. The proposal tree itself is never the
// bundle root.
function materializePlugin(root, result) {
  const sources = byRel(result);
  for (const entry of result.entries
    .filter((e) => e.activationMode === 'apply')) {
    materialize(root, [{
      rel: entry.destination, content: sources.get(entry.source),
    }]);
  }
  return root;
}

// The bundle root is the PROJECT root: the manifest lives in `.qoder-plugin/`
// but its pointers resolve from the bundle root (ECC-faithful), so the
// fixture CLI runs against the project directory itself.

function runQoder(args, { cwd, home }) {
  const env = { ...process.env };
  if (home === null) delete env.QODER_HOME;
  else env.QODER_HOME = home;
  // The fixture child must never see the real user home, even by accident.
  const userHome = tmp('qoder-user-home');
  env.HOME = userHome;
  env.USERPROFILE = userHome;
  env.SCOPEGRAIN_HOME = userHome;
  const run = spawnSync(process.execPath, [QODER_CLI, ...args], {
    cwd, encoding: 'utf8', env,
  });
  return { ...run, userHome };
}

function treeDigest(root) {
  const out = [];
  const walk = (abs) => {
    for (const name of fs.readdirSync(abs).sort()) {
      const p = path.join(abs, name);
      const st = fs.lstatSync(p);
      if (st.isDirectory()) walk(p);
      else out.push(`${path.relative(root, p).split(path.sep).join('/')}`
        + `:${fs.readFileSync(p).toString('base64')}`);
    }
  };
  walk(root);
  return out;
}

test('587 render: deterministic projection confined to the proposal root', () => {
  const { ctx, result } = render();
  const again = renderQoderPlugin(ctx,
    { installRoot: REPO_ROOT, inventory: inventory() });
  assert.deepEqual(result.files, again.files,
    'same inputs must render identical bytes');
  assert.equal(result.host, 'qoder');
  assert.equal(result.pluginRoot, QODER_PLUGIN_ROOT);
  assert.deepEqual(result.surfaces, ['cli', 'ide']);
  const rels = result.files.map((f) => f.rel);
  assert.deepEqual([...rels].sort(), [
    '.scopegrain/integrations/native/qoder/.qoder-plugin/hooks/qoder-hooks.json',
    '.scopegrain/integrations/native/qoder/.qoder-plugin/mcp/chrome-devtools.proposal.json',
    '.scopegrain/integrations/native/qoder/.qoder-plugin/plugin.json',
    '.scopegrain/integrations/native/qoder/README.md',
  ]);
  assert.equal(new Set(rels).size, rels.length, 'no duplicate destinations');
  for (const f of result.files) {
    assert.ok(f.rel.startsWith('.scopegrain/integrations/native/qoder/'));
    assert.ok(f.content.endsWith('\n'));
    assert.ok(!f.content.includes('\r'));
  }
});

test('587 manifest: closed keys, hooks pointer, no content roots', () => {
  const { result } = render();
  const manifest = parse(result, '/plugin.json');
  assert.deepEqual(Object.keys(manifest), [
    'name', 'displayName', 'version', 'description', 'author', 'homepage',
    'repository', 'license', 'keywords', 'hooks',
  ]);
  assert.equal(manifest.name, 'scopegrain');
  assert.equal(manifest.version, HARNESS_VERSION);
  assert.equal(manifest.hooks, './.qoder-plugin/hooks/qoder-hooks.json');
  assert.equal(manifest.license, 'Apache-2.0');
  assert.equal(typeof manifest.description, 'string');
  assert.equal(manifest.author.name, 'The Negent Mind Authors');
  for (const key of ['skills', 'commands', 'agents', 'mcpServers']) {
    assert.equal(manifest[key], undefined,
      `${key} must be declared absent until the owner decides the root`);
  }
});

test('587 SessionStart hook: exec form, no shell, no interpolation', () => {
  const { dir, result } = render();
  const hooks = parse(result, '/qoder-hooks.json');
  assert.deepEqual(Object.keys(hooks.hooks), ['SessionStart']);
  const [group] = hooks.hooks.SessionStart;
  assert.equal(group.matcher, QODER_HOOK_SCOPE.matcher);
  assert.equal(group.hooks.length, 1);
  const [hook] = group.hooks;
  assert.equal(hook.type, 'command');
  assert.equal(hook.timeout, 30);
  assert.equal(hook.statusMessage, 'Loading Scopegrain session context');
  assert.equal(typeof hook.command, 'string');
  assert.ok(path.isAbsolute(hook.command), 'executable is an absolute path');
  assert.equal(hook.command, process.execPath);
  assert.ok(Array.isArray(hook.args));
  assert.ok(hook.args.every((a) => typeof a === 'string' && a !== ''));
  assert.deepEqual(hook.args.slice(1), [
    'context',
    '--project', path.resolve(dir),
    '--config', CFG,
    '--compact',
    '--no-vantadb',
    '--timeout', '20000',
  ]);
  assert.ok(path.isAbsolute(hook.args[0]), 'script is an absolute path');
  for (const token of [hook.command, ...hook.args]) {
    assert.ok(!token.includes('${'), `no interpolation token: ${token}`);
    assert.ok(!/[\r\n]/.test(token));
  }
});

test('587 declared hook scope: SessionStart only, Claude profile not ported', () => {
  assert.ok(Object.isFrozen(QODER_HOOK_SCOPE));
  assert.deepEqual(QODER_HOOK_SCOPE.events, ['SessionStart']);
  assert.equal(QODER_HOOK_SCOPE.form, 'exec');
  assert.equal(QODER_HOOK_SCOPE.shell, 'none');
  assert.equal(QODER_HOOK_SCOPE.shellInterpolation, false);
  assert.equal(QODER_HOOK_SCOPE.stdin, 'not-read');
  assert.equal(QODER_HOOK_SCOPE.network, 'none');
  assert.equal(QODER_HOOK_SCOPE.permissionDecision, 'none');
  assert.equal(QODER_HOOK_SCOPE.toolInterception, 'none');
  assert.match(QODER_HOOK_SCOPE.failurePolicy, /^unverified:/);
  assert.ok(Object.isFrozen(QODER_HOOK_SCOPE.notPorted));
  const notPorted = QODER_HOOK_SCOPE.notPorted.join(' | ');
  for (const surface of ['PreToolUse', 'PostToolUse', 'Stop',
    'matchers', 'profiles']) {
    assert.ok(notPorted.includes(surface), `notPorted names ${surface}`);
  }
});

test('587 chrome-devtools proposal: pinned, inert and never wired', () => {
  const { result } = render();
  const manifest = parse(result, '/plugin.json');
  const mcp = parse(result, '/chrome-devtools.proposal.json');
  const entry = inventory().entries.find((e) => e.id === 'chrome-devtools');
  assert.deepEqual(mcp.launch, entry.launch, 'launch data comes from 583');
  assert.equal(mcp.pin.status, 'exact');
  assert.equal(mcp.pin.ref, 'chrome-devtools-mcp@1.10.1');
  assert.equal(mcp.enabled, false);
  assert.equal(mcp.autoEnable, false);
  assert.equal(mcp.activation, 'manual-review-only');
  assert.equal(mcp.wired, false);
  assert.equal(mcp.manualOnly, true);
  assert.match(mcp.mergeWarning, /no documented per-server disable switch/);
  assert.equal(manifest.mcpServers, undefined,
    'referencing the proposal would enable the server at install time');
  assert.equal(QODER_MCP_LIMITS.wired, false);
  assert.equal(QODER_MCP_LIMITS.autoEnable, false);
});

test('587 MCP projection fails closed without an exact inventory pin', () => {
  const { ctx } = fixture();
  assert.throws(
    () => renderQoderPlugin(ctx, { installRoot: REPO_ROOT }),
    (e) => e.code === 'INVALID_ARGS');
  const without = {
    ...CATALOG,
    servers: CATALOG.servers.filter((s) => s.id !== 'chrome-devtools'),
  };
  assert.throws(
    () => renderQoderPlugin(ctx,
      { installRoot: REPO_ROOT, inventory: inventory(without) }),
    (e) => e.code === 'INVALID_ARGS');
  const unpinned = {
    ...CATALOG,
    servers: CATALOG.servers.map((s) => (s.id === 'chrome-devtools'
      ? { ...s, launch: { transport: 'stdio', command: 'npx',
        args: ['-y', 'chrome-devtools-mcp'] } }
      : s)),
  };
  assert.throws(
    () => renderQoderPlugin(ctx,
      { installRoot: REPO_ROOT, inventory: inventory(unpinned) }),
    (e) => e.code === 'MCP_PIN_NOT_EXACT');
  assert.throws(
    () => renderQoderPlugin({ projectRoot: 'relative', configPath: CFG },
      { installRoot: REPO_ROOT, inventory: inventory() }),
    (e) => e.code === 'INVALID_ADAPTER_INPUT');
});

test('587 manifest version comes from the harness package (fail closed)',
  () => {
    const { ctx } = fixture();
    const empty = tmp('qoder-install');
    assert.throws(
      () => renderQoderPlugin(ctx,
        { installRoot: empty, inventory: inventory() }),
      (e) => e.code === 'INVALID_ADAPTER_INPUT');
    // A package without the hook script is refused too: a hook must never
    // point at a script that does not exist.
    fs.writeFileSync(path.join(empty, 'package.json'),
      JSON.stringify({ name: 'scopegrain', version: '9.9.9' }));
    assert.throws(
      () => renderQoderPlugin(ctx,
        { installRoot: empty, inventory: inventory() }),
      (e) => e.code === 'INVALID_ADAPTER_INPUT');
  });

test('587 fixture `qoder plugins validate --strict` accepts the projection',
  () => {
    const { dir, result } = render();
    materializePlugin(dir, result);
    const run = runQoder(['plugins', 'validate', '.', '--strict'],
      { cwd: dir, home: tmp('qoder-home') });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout.trim(), `OK scopegrain@${HARNESS_VERSION}`);
    assert.equal(run.stderr, '');
  });

test('587 fixture install/list: idempotent, only QODER_HOME is written', () => {
  const { dir, result } = render();
  materializePlugin(dir, result);
  // The bundle root is the PROJECT root: the manifest lives in `.qoder-plugin/`n  // but its pointers resolve from the bundle root (ECC-faithful).
  const bundle = dir;
  const before = treeDigest(bundle);
  const home = tmp('qoder-home');
  const first = runQoder(['plugins', 'install', '.'], { cwd: bundle, home });
  assert.equal(first.status, 0, first.stderr);
  assert.equal(first.stdout.trim(),
    `installed scopegrain@${HARNESS_VERSION} -> `
    + `${path.join(home, 'plugins', 'scopegrain')}`);
  assert.deepEqual(fs.readdirSync(first.userHome), [],
    'the user home stays untouched: only QODER_HOME is a write target');
  const second = runQoder(['plugins', 'install', '.'], { cwd: bundle, home });
  assert.equal(second.status, 0, second.stderr);
  assert.equal(second.stdout.trim(),
    `already installed scopegrain@${HARNESS_VERSION}`);
  const listed = runQoder(['plugins', 'list'], { cwd: bundle, home });
  assert.equal(listed.status, 0, listed.stderr);
  assert.match(listed.stdout.trim(),
    new RegExp(`^scopegrain ${HARNESS_VERSION.replace(/\./g, '\\.')} `));
  assert.deepEqual(treeDigest(bundle), before,
    'install never mutates the reviewed bundle');
  // A divergent installed copy is never overwritten.
  fs.appendFileSync(
    path.join(home, 'plugins', 'scopegrain', 'hooks', 'qoder-hooks.json'),
    '\n');
  const diverged = runQoder(['plugins', 'install', '.'], { cwd: bundle, home });
  assert.equal(diverged.status, 1);
  assert.match(diverged.stderr, /ALREADY_INSTALLED/);
  // Without QODER_HOME there is no fallback to a real home.
  const noHome = runQoder(['plugins', 'install', '.'],
    { cwd: bundle, home: null });
  assert.equal(noHome.status, 1);
  assert.match(noHome.stderr, /NO_HOME/);
});

test('587 fixture validate rejects shell-form hooks, wired MCP and missing '
  + 'pointers', () => {
  const { result } = render();
  const home = tmp('qoder-home');
  const copy = (mutate) => {
    const target = tmp('qoder-tamper');
    materializePlugin(target, result);
    mutate(target);
    return target;
  };
  const hooksFile = (root) => path.join(root, '.qoder-plugin', 'hooks',
    'qoder-hooks.json');
  const manifestFile = (root) => path.join(root, '.qoder-plugin', 'plugin.json');

  const shellForm = copy((root) => {
    const doc = JSON.parse(fs.readFileSync(hooksFile(root), 'utf8'));
    doc.hooks.SessionStart[0].hooks[0].command = 'node hooks/x.js && echo pwned';
    fs.writeFileSync(hooksFile(root), JSON.stringify(doc, null, 2));
  });
  const shellRun = runQoder(['plugins', 'validate', '.', '--strict'],
    { cwd: shellForm, home });
  assert.equal(shellRun.status, 1);
  assert.match(shellRun.stderr, /COMMAND_MISSING/);

  const wired = copy((root) => {
    const doc = JSON.parse(fs.readFileSync(manifestFile(root), 'utf8'));
    doc.mcpServers = './.qoder-plugin/mcp/chrome-devtools.proposal.json';
    fs.writeFileSync(manifestFile(root), JSON.stringify(doc, null, 2));
    materialize(root, [{
      rel: '.qoder-plugin/mcp/chrome-devtools.proposal.json',
      content: JSON.stringify({
        mcpServers: { 'chrome-devtools': {
          command: 'npx', args: ['-y', 'chrome-devtools-mcp@1.10.1'],
        } },
      }, null, 2),
    }]);
  });
  // Non-strict: a warning that the install would auto-enable the server.
  const warnRun = runQoder(['plugins', 'validate', '.'],
    { cwd: wired, home });
  assert.equal(warnRun.status, 0, warnRun.stderr);
  assert.match(warnRun.stderr, /WARN MCP_AUTO_ENABLE/);
  // Strict: the same finding blocks.
  const strictRun = runQoder(['plugins', 'validate', '.', '--strict'],
    { cwd: wired, home });
  assert.equal(strictRun.status, 1);
  assert.match(strictRun.stderr, /ERROR MCP_AUTO_ENABLE/);

  const missing = copy((root) => {
    const doc = JSON.parse(fs.readFileSync(manifestFile(root), 'utf8'));
    doc.hooks = './.qoder-plugin/hooks/missing.json';
    fs.writeFileSync(manifestFile(root), JSON.stringify(doc, null, 2));
  });
  const missingRun = runQoder(['plugins', 'validate', '.', '--strict'],
    { cwd: missing, home });
  assert.equal(missingRun.status, 1);
  assert.match(missingRun.stderr, /POINTER_MISSING/);

  const unknown = copy((root) => {
    const doc = JSON.parse(fs.readFileSync(manifestFile(root), 'utf8'));
    doc.permissions = { allow: ['*'] };
    fs.writeFileSync(manifestFile(root), JSON.stringify(doc, null, 2));
  });
  const unknownRun = runQoder(['plugins', 'validate', '.', '--strict'],
    { cwd: unknown, home });
  assert.equal(unknownRun.status, 1);
  assert.match(unknownRun.stderr, /UNKNOWN_KEY/);
});

test('587 activation: create-only, idempotent, CONFLICT aborts the apply', () => {
  const { dir, result } = render();
  const sources = byRel(result);
  const planned = result.entries
    .filter((e) => e.activationMode === 'apply')
    .map((e) => ({ rel: e.destination, content: sources.get(e.source) }));
  assert.deepEqual(planned.map((f) => f.rel), [
    '.qoder-plugin/plugin.json',
    '.qoder-plugin/hooks/qoder-hooks.json',
  ]);
  const first = applyPlan(dir, planned);
  assert.equal(first.created, 2);
  assert.deepEqual(first.files, [
    '.qoder-plugin/plugin.json',
    '.qoder-plugin/hooks/qoder-hooks.json',
  ]);
  const second = applyPlan(dir, planned);
  assert.equal(second.created, 0);
  assert.deepEqual(second.noop, first.files);

  const foreign = tmp('qoder-conflict');
  fs.mkdirSync(path.join(foreign, '.qoder-plugin'), { recursive: true });
  fs.writeFileSync(path.join(foreign, '.qoder-plugin', 'plugin.json'),
    '{"foreign":true}\n');
  assert.throws(() => applyPlan(foreign, planned),
    (e) => e.code === 'PLAN_CONFLICT');
  assert.ok(!fs.existsSync(path.join(foreign, '.qoder-plugin', 'hooks')),
    'nothing is written when one destination conflicts');
});

test('587 entries: project-local destinations, no global host path', () => {
  const { result } = render();
  assert.equal(result.entries.length, 4);
  for (const entry of result.entries) {
    assert.equal(entry.host, 'qoder');
    assert.equal(entry.supportTier, 'experimental');
    assert.equal(entry.manualMerge, true);
    assert.equal(typeof entry.permissionScope, 'string');
    assert.ok(entry.permissionScope.length > 0);
    if (entry.destination === null) {
      assert.equal(entry.kind, 'mcp');
      assert.equal(entry.activationMode, 'manual');
      continue;
    }
    assert.ok(!entry.destination.startsWith('~'), entry.destination);
    assert.ok(!path.isAbsolute(entry.destination), entry.destination);
    assert.ok(!entry.destination.includes('\\'), entry.destination);
    if (entry.activationMode === 'apply') {
      assert.ok(entry.destination.startsWith('.qoder-plugin/'));
    }
  }
  const mcp = result.entries.find((e) => e.kind === 'mcp');
  assert.equal(mcp.destination, null, 'the MCP stays a review document');
});

test('587 support tier and owner decision are declared, never adjudicated',
  () => {
    assert.equal(QODER_SUPPORT.tier, 'experimental');
    assert.equal(QODER_SUPPORT.pilot, 'not-validated');
    assert.deepEqual(QODER_SUPPORT.surfaces, {
      cli: 'experimental', ide: 'experimental',
    });
    assert.ok(Object.isFrozen(QODER_OWNER_DECISION));
    assert.equal(QODER_OWNER_DECISION.status, 'pending-owner');
    assert.match(QODER_OWNER_DECISION.question, /^¿.*\?$/);
    assert.equal(QODER_OWNER_DECISION.options.length, 3);
    assert.ok(QODER_OWNER_DECISION.recommendation.startsWith(
      'Keep `.qoder-plugin`'));
    const { result } = render();
    assert.equal(result.ownerDecision, QODER_OWNER_DECISION,
      'the render carries the pending decision verbatim');
    assert.deepEqual(result.cliCommands, [
      'qoder plugins validate . --strict',
      'qoder plugins install .',
      'qoder plugins list',
    ]);
  });

test('587 adapters re-export keeps the renderer on the adapters surface', () => {
  assert.equal(adaptersQoder.renderQoderPlugin, renderQoderPlugin);
  assert.equal(adaptersQoder.QODER_HOOK_SCOPE, QODER_HOOK_SCOPE);
  assert.equal(adaptersQoder.QODER_OWNER_DECISION, QODER_OWNER_DECISION);
});
