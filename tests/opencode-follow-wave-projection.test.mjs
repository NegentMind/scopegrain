// SPDX-License-Identifier: Apache-2.0
// Task df04f293: the repository's curated .opencode projection stays fresh
// without regenerating hundreds of entries (read-only agents carry the 30
// readOnlyMcpDeny actions; workflow-status command present without the
// obsolete status alias), and doctor/context expose whether the optional
// OpenCode gate (plugin + bridge) is installed.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../src/cli.mjs';
import { runDoctor } from '../src/core/doctor.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { inspectOpencodeGate } from '../src/core/host-gates.mjs';
import { fakeIO } from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const lastJson = (io) => JSON.parse(io.out.stdout[io.out.stdout.length - 1]);

function policyDenyList() {
  const policy = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'policy', 'native-variants.json'), 'utf8'));
  const v2 = policy.hosts.opencode.find((v) => v.id === 'v2');
  return v2.readOnlyMcpDeny;
}

function readOnlyAgentIds() {
  const adapters = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'policy', 'native-adapters.json'), 'utf8'));
  return adapters.readOnlyAgentIds;
}

function deniedActions(frontmatter) {
  const denied = new Set();
  let action = null;
  let resource = null;
  let effect = null;
  const commit = () => {
    if (action && effect === 'deny' && resource === '*') denied.add(action);
    action = null; resource = null; effect = null;
  };
  for (const raw of frontmatter.split(/\r?\n/)) {
    const m = /^\s*-\s*action:\s*"?([A-Za-z0-9_.*-]+)"?\s*$/.exec(raw);
    if (m) { commit(); action = m[1]; continue; }
    if (/^\s*resource:\s*"?\*"?\s*$/.test(raw)) resource = '*';
    if (/^\s*effect:\s*"?deny"?\s*$/.test(raw)) effect = 'deny';
  }
  commit();
  return denied;
}

function fixture(hosts = ['opencode']) {
  const { dir, ctx } = bootstrappedMiniCtx({
    name: 'oc-projection', locale: 'es', hosts,
    paths: {
      plans: '.scopegrain/plans', tasks: '.scopegrain/tasks',
      reports: '.scopegrain/reports', research: '.scopegrain/research',
      decisions: '.scopegrain/decisions', memory: '.scopegrain/memory',
      state: '.scopegrain/state',
    },
  });
  return { dir, ctx, installRoot: lifecycleInstallRoot() };
}

const gateCheck = (report) =>
  report.checks.find((c) => c.name === 'opencode-gate');

test('repo curated .opencode keeps fresh read-only agents (30 deny MCP)',
  () => {
    const deny = policyDenyList();
    assert.equal(deny.length, 30);
    const ids = readOnlyAgentIds();
    assert.ok(ids.length >= 7);
    for (const id of ids) {
      const rel = `.opencode/agents/scopegrain-${id}.md`;
      const abs = path.join(ROOT, ...rel.split('/'));
      assert.ok(fs.existsSync(abs), `missing curated read-only agent ${rel}`);
      const text = fs.readFileSync(abs, 'utf8');
      const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
      assert.match(fm, /^\s*mode:\s*subagent\s*$/m, rel);
      const denied = deniedActions(fm);
      for (const action of deny) {
        assert.ok(denied.has(action), `${rel} misses deny ${action}`);
      }
      for (const base of ['edit', 'shell', 'subagent']) {
        assert.ok(denied.has(base), `${rel} misses deny ${base}`);
      }
    }
    // Curation guard: the repository projection is a curated subset, not a
    // full regeneration of hundreds of entries.
    const count = (rel) => fs.readdirSync(path.join(ROOT, rel)).length;
    assert.ok(count('.opencode/agents') <= 20,
      'curated agents root was regenerated wholesale');
    assert.ok(count('.opencode/commands') <= 60,
      'curated commands root was regenerated wholesale');
    assert.ok(count('.opencode/skills') <= 80,
      'curated skills root was regenerated wholesale');
  });

test('repo curated .opencode carries workflow-status and omits obsolete status',
  () => {
    const wf = path.join(ROOT, '.opencode', 'commands',
      'scopegrain-workflow-status.md');
    assert.ok(fs.existsSync(wf),
      'curated projection is missing scopegrain-workflow-status.md');
    const text = fs.readFileSync(wf, 'utf8');
    assert.match(text, /source:\s*"command\/workflow-status"/);
    assert.match(text, /\.scopegrain\/commands\/report-status\.md/);
    assert.ok(!fs.existsSync(path.join(ROOT, '.opencode', 'commands',
      'scopegrain-status.md')),
    'obsolete status alias must not be projected');
  });

test('doctor exposes opencode-gate installed/partial/not-installed',
  () => {
    const f = fixture();
    try {
      let report = runDoctor(f.ctx, { installRoot: f.installRoot });
      let check = gateCheck(report);
      assert.ok(check, 'opencode-gate check must exist');
      assert.equal(check.ok, true, check.detail);
      assert.equal(check.configured, true);
      assert.equal(check.installed, false);
      assert.equal(check.status, 'not-installed');
      assert.equal(check.missing.length, 2);
      assert.match(check.detail, /not installed \(optional\)/);
      assert.match(check.installCommand, /--gate-only --apply/);
      assert.ok(!report.checks.some(
        (c) => c.name === 'opencode-gate' && !c.ok));

      // Partial install (plugin only) is a non-blocking warning with a fix.
      const plugin = path.join(f.dir, '.opencode', 'plugins',
        'scopegrain-gate.js');
      fs.mkdirSync(path.dirname(plugin), { recursive: true });
      fs.writeFileSync(plugin, '// stub plugin\n');
      report = runDoctor(f.ctx, { installRoot: f.installRoot });
      check = gateCheck(report);
      assert.equal(check.ok, false, check.detail);
      assert.equal(check.severity, 'warning');
      assert.equal(check.installed, false);
      assert.equal(check.status, 'partial');
      assert.equal(check.missing.length, 1);
      assert.match(check.detail, /partially installed/);
      assert.match(check.fix, /--gate-only/);

      // Both artifacts present: installed.
      fs.writeFileSync(path.join(f.dir, '.opencode',
        'scopegrain-gate-bridge.mjs'), '// stub bridge\n');
      report = runDoctor(f.ctx, { installRoot: f.installRoot });
      check = gateCheck(report);
      assert.equal(check.ok, true, check.detail);
      assert.equal(check.installed, true);
      assert.equal(check.status, 'installed');
      assert.deepEqual(check.missing, []);
      assert.match(check.detail, /OpenCode gate installed/);
    } finally {
      // cleanup handled below through helper-less temp removal
      fs.rmSync(f.dir, { recursive: true, force: true });
    }
  });

test('doctor reports opencode-gate not configured without OpenCode host',
  () => {
    const f = fixture([]);
    try {
      const check = gateCheck(runDoctor(f.ctx, { installRoot: f.installRoot }));
      assert.equal(check.ok, true, check.detail);
      assert.equal(check.configured, false);
      assert.equal(check.installed, false);
      assert.match(check.detail, /not in config\.hosts/);
    } finally {
      fs.rmSync(f.dir, { recursive: true, force: true });
    }
  });

test('context hostGates exposes whether the OpenCode gate is installed',
  async () => {
    const f = fixture();
    try {
      let io = fakeIO();
      assert.equal(await run(
        ['context', '--project', f.dir, '--no-vantadb', '--no-structure'], io),
      0);
      let gate = lastJson(io).hostGates.opencode;
      assert.equal(gate.configured, true);
      assert.equal(gate.installed, false);
      assert.equal(gate.status, 'not-installed');
      assert.deepEqual(gate.missing, [
        '.opencode/plugins/scopegrain-gate.js',
        '.opencode/scopegrain-gate-bridge.mjs',
      ]);

      fs.mkdirSync(path.join(f.dir, '.opencode', 'plugins'), { recursive: true });
      fs.writeFileSync(path.join(f.dir, '.opencode', 'plugins',
        'scopegrain-gate.js'), '// stub plugin\n');
      fs.writeFileSync(path.join(f.dir, '.opencode',
        'scopegrain-gate-bridge.mjs'), '// stub bridge\n');
      io = fakeIO();
      assert.equal(await run(
        ['context', '--project', f.dir, '--no-vantadb', '--no-structure'], io),
      0);
      gate = lastJson(io).hostGates.opencode;
      assert.equal(gate.installed, true);
      assert.equal(gate.status, 'installed');
      assert.deepEqual(gate.missing, []);

      // inspectOpencodeGate is read-only and reports the same shape.
      const ctx = resolveContext({ project: f.dir });
      const direct = inspectOpencodeGate(ctx.projectRoot);
      assert.equal(direct.installed, true);
      assert.equal(direct.status, 'installed');
    } finally {
      fs.rmSync(f.dir, { recursive: true, force: true });
    }
  });
