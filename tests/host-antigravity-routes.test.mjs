// SPDX-License-Identifier: Apache-2.0
// Antigravity route unification (task 592): ONE adapter declares both the
// project-local `.agents` route (the only one host activation ever writes)
// and the user-global plugin route (manual steps only, never a destination).
// Fixtures are disposable project trees under the test temp dir; every home
// root (HOME/USERPROFILE/SCOPEGRAIN_HOME) points at a disposable directory so
// a leaked global write would fail the test instead of touching the user.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ANTIGRAVITY_GLOBAL_PLUGIN_ROOT, loadNativePolicy, renderNativeAdapters,
} from '../src/hosts/native.mjs';
import {
  applyActivation, prepareActivation,
} from '../src/hosts/activation.mjs';
import { hostManifest } from '../src/hosts/host-manifest.mjs';
import { createConfig } from '../src/core/config.mjs';
import {
  DEFAULT_ANSWERS, cleanup, exists, makeTempDir, withEnv, writeFile,
} from './helpers.mjs';
import {
  destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const CFG = '.scopegrain/config.json';
const install = () => lifecycleInstallRoot();

// Fixture: a temp project with a validated Antigravity config. Activation
// re-derives every proposal byte from catalog + policy, so nothing needs to
// be pre-rendered on disk.
function fixture() {
  const dir = makeTempDir('ant-routes');
  const config = createConfig(dir, { ...DEFAULT_ANSWERS, hosts: ['antigravity'] }, {});
  return { dir, ctx: { projectRoot: dir, configPath: CFG, config } };
}

function render(config, dir) {
  return renderNativeAdapters(config, {
    configRel: CFG, projectRoot: dir, installRoot: install(),
  });
}

const ofHost = (plan) => plan.entries.filter((e) => e.host === 'antigravity');
const destsOf = (plan) => ofHost(plan).map((e) => String(e.destination));

test('one adapter declares both routes: a single global root, policy roots untouched', () => {
  assert.equal(ANTIGRAVITY_GLOBAL_PLUGIN_ROOT,
    '~/.gemini/config/plugins/scopegrain');
  const { dir, ctx } = fixture();
  try {
    const { activationPlan } = render(ctx.config, dir);
    const dests = destsOf(activationPlan);
    // Exactly ONE global destination exists for Antigravity, and it is the
    // exported descriptor - no second Antigravity adapter restates a root.
    const globals = dests.filter((d) => d.startsWith('~'));
    assert.deepEqual(globals, [ANTIGRAVITY_GLOBAL_PLUGIN_ROOT]);
    const globalEntry = ofHost(activationPlan)
      .find((e) => e.destination === ANTIGRAVITY_GLOBAL_PLUGIN_ROOT);
    assert.equal(globalEntry.kind, 'plugin-global');
    assert.equal(globalEntry.activationMode, 'manual');
    assert.equal(globalEntry.manualMerge, true);
    // The global root is declared exactly once in the whole host layer.
    const hostsDir = fileURLToPath(new URL('../src/hosts/', import.meta.url));
    const hits = fs.readdirSync(hostsDir)
      .filter((name) => name.endsWith('.mjs'))
      .flatMap((name) => fs.readFileSync(path.join(hostsDir, name), 'utf8')
        .split('\n')
        .map((line, i) => ({ name, line: i + 1, text: line }))
        .filter((x) => x.text.includes('.gemini/config/plugins/scopegrain')));
    assert.equal(hits.length, 1, JSON.stringify(hits));
    // The single declaration now lives in home.mjs (HOST_HOME_ROOTS):
    // native.mjs references it, it does not restate the literal.
    assert.equal(hits[0].name, 'home.mjs');
    // Project destinations keep coming from the policy roots: the adapter
    // never restates them, and the global route never claims one.
    const hp = loadNativePolicy({ installRoot: install() }).hosts.antigravity;
    const projectDests = dests.filter((d) => !d.startsWith('~'));
    assert.ok(projectDests.every((d) => d.startsWith('.agents/')
      || d.startsWith('.scopegrain/')));
    assert.ok(projectDests.filter((d) => d.startsWith('.agents/skills/'))
      .every((d) => d.startsWith(`${hp.skillRoot}/`)));
    assert.ok(projectDests.filter((d) => d.startsWith('.agents/agents/'))
      .every((d) => d.startsWith(`${hp.agentRoot}/`)));
    assert.ok(!dests.includes(
      ANTIGRAVITY_GLOBAL_PLUGIN_ROOT.replace('~/', '')));
  } finally { cleanup(dir); }
});

test('activation is create-only and idempotent; nothing is written under any home', () => {
  const { dir, ctx } = fixture();
  const home = makeTempDir('fake-home');
  const sgHome = makeTempDir('fake-sg-home');
  try {
    const restore = withEnv({
      HOME: home, USERPROFILE: home, SCOPEGRAIN_HOME: sgHome,
    });
    let preview; let first; let second; let manifest;
    try {
      preview = prepareActivation(ctx,
        { host: 'antigravity', surface: 'app-cli', installRoot: install() });
      first = applyActivation(ctx,
        { host: 'antigravity', surface: 'app-cli', installRoot: install() });
      second = applyActivation(ctx,
        { host: 'antigravity', surface: 'app-cli', installRoot: install() });
      manifest = hostManifest(ctx,
        { host: 'antigravity', surface: 'app-cli', installRoot: install() });
    } finally { restore(); }
    assert.ok(first.applied > 0);
    assert.equal(second.applied, 0);
    assert.ok(second.files.every((f) => f.action === 'noop'));
    // The global route is disclosed as skipped, never planned as a write.
    const global = preview.skipped
      .find((s) => s.destination === ANTIGRAVITY_GLOBAL_PLUGIN_ROOT);
    assert.ok(global, 'the global plugin root must be disclosed, not silent');
    assert.match(global.reason, /global host path/);
    assert.ok(!preview.files.some((f) => f.rel.startsWith('~')));
    // The manifest labels it shared (manual) and never generated. Match by
    // destination so the assertion does not bind to the total count of
    // manual/shared entries as future ones are added.
    const sharedGlobal = manifest.shared.find(
      (s) => s.destination === ANTIGRAVITY_GLOBAL_PLUGIN_ROOT);
    assert.ok(sharedGlobal, 'the global plugin root must be a shared entry');
    assert.equal(sharedGlobal.ownership, 'shared');
    assert.ok(!manifest.generated.some(
      (g) => String(g.rel).startsWith('~')));
    // No home root received a single entry.
    assert.deepEqual(fs.readdirSync(home), []);
    assert.deepEqual(fs.readdirSync(sgHome), []);
  } finally {
    cleanup(dir); cleanup(home); cleanup(sgHome);
  }
});

test('a divergent project destination is CONFLICT and blocks the whole apply', () => {
  const { dir, ctx } = fixture();
  try {
    const target = '.agents/mcp_config.json';
    const userBytes = '{"user":true}\n';
    writeFile(dir, target, userBytes);
    const preview = prepareActivation(ctx,
      { host: 'antigravity', surface: 'app-cli', installRoot: install() });
    const file = preview.files.find((f) => f.rel === target);
    assert.equal(file.action, 'conflict');
    assert.throws(() => applyActivation(ctx,
      { host: 'antigravity', surface: 'app-cli', installRoot: install() }),
      (e) => e.code === 'PLAN_CONFLICT');
    // The user file survives byte-identical and no bridge is left behind.
    assert.equal(fs.readFileSync(path.join(dir, ...target.split('/')), 'utf8'),
      userBytes);
    assert.ok(!exists(dir, '.agents/hooks.json'));
    assert.ok(!exists(dir, '.agents/scopegrain-gate-bridge.mjs'));
  } finally { cleanup(dir); }
});

test('existing scopegrain-* skills and agents are never overwritten or shadowed', () => {
  const { dir, ctx } = fixture();
  try {
    const existingSkill = '.agents/skills/scopegrain-existing/SKILL.md';
    const existingAgent = '.agents/agents/scopegrain-existing.md';
    const skillBytes = '# pre-existing scopegrain skill\n';
    const agentBytes = '# pre-existing scopegrain agent\n';
    writeFile(dir, existingSkill, skillBytes);
    writeFile(dir, existingAgent, agentBytes);
    const { activationPlan } = render(ctx.config, dir);
    const dests = destsOf(activationPlan);
    assert.ok(!dests.includes(existingSkill));
    assert.ok(!dests.includes(existingAgent));
    // Per selected surface (activation dedupes identical proposals): every
    // emitted Antigravity skill/agent id is namespaced and unique, so the
    // global route adds no id that could shadow the project's.
    for (const surface of ['app-cli', 'ide']) {
      const preview = prepareActivation(ctx,
        { host: 'antigravity', surface, installRoot: install() });
      const rels = preview.files.map((f) => f.rel);
      assert.ok(!rels.includes(existingSkill));
      const skills = rels.filter(
        (d) => /^\.agents\/skills\/[^/]+\/SKILL\.md$/.test(d));
      assert.ok(skills.length > 0);
      assert.equal(new Set(skills).size, skills.length);
      assert.ok(skills.every((d) => path.posix.basename(
        path.posix.dirname(d)).startsWith('scopegrain-')));
      const agents = rels.filter(
        (d) => /^\.agents\/agents\/[^/]+\.md$/.test(d));
      assert.equal(new Set(agents).size, agents.length);
      if (surface === 'app-cli') assert.ok(agents.length > 0);
      else assert.equal(agents.length, 0);
    }
    // Sequential surfaces share the skill root without duplicating it.
    assert.ok(applyActivation(ctx,
      { host: 'antigravity', surface: 'app-cli', installRoot: install() })
      .applied > 0);
    assert.equal(applyActivation(ctx,
      { host: 'antigravity', surface: 'ide', installRoot: install() })
      .applied, 0);
    assert.equal(fs.readFileSync(
      path.join(dir, ...existingSkill.split('/')), 'utf8'), skillBytes);
    assert.equal(fs.readFileSync(
      path.join(dir, ...existingAgent.split('/')), 'utf8'), agentBytes);
  } finally { cleanup(dir); }
});

test('the global proposal declares no skill ids and no project root', () => {
  const { dir, ctx } = fixture();
  try {
    const { files, activationPlan } = render(ctx.config, dir);
    const md = files.find(
      (f) => f.rel.endsWith('/antigravity/global-plugin.md'));
    assert.ok(md);
    const text = md.content.toString('utf8');
    assert.ok(text.includes('SCOPEGRAIN:BEGIN'));
    assert.ok(text.includes(ANTIGRAVITY_GLOBAL_PLUGIN_ROOT));
    assert.ok(!text.includes('.agents/skills/'),
      'the global proposal must not restate a project skill root');
    const globalEntry = ofHost(activationPlan)
      .find((e) => e.kind === 'plugin-global');
    assert.equal(globalEntry.source, md.rel);
    assert.ok(!globalEntry.machineLocal,
      'a global path must never enter the project gitignore proposal');
  } finally { cleanup(dir); }
});
