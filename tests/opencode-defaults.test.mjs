// SPDX-License-Identifier: Apache-2.0
// OpenCode default wiring: an activated OpenCode project gets an active
// project-local `.opencode/opencode.json` (mcp.servers.scopegrain enabled),
// discoverable scopegrain-* skills/agents/commands, and a generated
// AGENTS.md + internal agent manual that tell the default agent to start
// with scopegrain_context and prefer MCP tools, skills, prompts, workflow
// packets and the task/evidence/review lifecycle. Also covers create-only
// preservation of user OpenCode config and idempotent update maintenance.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyActivation, prepareActivation,
} from '../src/hosts/activation.mjs';
import {
  applyUpdate, prepareUpdate,
} from '../src/core/lifecycle.mjs';
import { hostManifest } from '../src/hosts/host-manifest.mjs';
import { managedBody } from '../src/core/managed-section.mjs';
import {
  DEFAULT_ANSWERS, cleanup, exists, readJson, writeFile,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CFG = '.scopegrain/config.json';

function opencodeFixture() {
  return bootstrappedMiniCtx({ ...DEFAULT_ANSWERS, hosts: ['opencode'] });
}

test('fresh OpenCode activation produces an active MCP config and visible surfaces', () => {
  const { dir, ctx, installRoot } = opencodeFixture();
  try {
    const preview = prepareActivation(ctx, { host: 'opencode', installRoot });
    const configEntry = preview.files.find(
      (f) => f.rel === '.opencode/opencode.json');
    assert.ok(configEntry, 'activation must plan .opencode/opencode.json');
    assert.equal(configEntry.kind, 'mcp-config');
    assert.equal(configEntry.action, 'create');
    assert.ok(!preview.skipped.some((s) =>
      s.destination === '.opencode/opencode.json'),
      'the generated project config is applyable, not a manual merge');
    assert.ok(preview.skipped.some((s) => s.destination === 'opencode.jsonc'),
      'the shared root config stays a disclosed manual-merge target');

    const applied = applyActivation(ctx, { host: 'opencode', installRoot });
    assert.ok(applied.applied > 0);
    assert.ok(exists(dir, '.opencode/opencode.json'));
    assert.ok(exists(dir, '.opencode/skills/scopegrain-mini-skill/SKILL.md'));
    assert.ok(exists(dir, '.opencode/agents/scopegrain-reviewer.md'));
    assert.ok(exists(dir, '.opencode/commands/scopegrain-plan-work.md'));
    assert.ok(exists(dir, '.opencode/plugins/scopegrain-gate.js'));
    assert.ok(exists(dir, '.scopegrain/agent-manual.md'),
      'activation keeps the generated internal manual in place');
    assert.match(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'),
      /\.scopegrain\/agent-manual\.md/,
      'activation keeps the AGENTS.md manual declaration intact');

    const doc = readJson(dir, '.opencode/opencode.json');
    assert.equal(doc.$schema, 'https://opencode.ai/config.json');
    const server = doc.mcp.servers.scopegrain;
    assert.equal(server.type, 'local');
    assert.equal(server.disabled, false,
      'the default project config must enable the MCP server');
    assert.equal(server.command[0], 'node');
    assert.ok(server.command.some((token) =>
      String(token).endsWith(path.join('src', 'mcp', 'server.mjs'))));
    assert.ok(server.command.includes('--project'));
    assert.ok(server.command.includes(dir));
    assert.ok(server.command.includes('--config'));
    assert.ok(server.command.includes(CFG));
    assert.ok(!('--tools' in server) && !server.command.includes('--tools'),
      'the default full profile (79 tools) is kept explicit-free');
  } finally {
    cleanup(dir);
  }
});

test('repeated OpenCode activation is idempotent', () => {
  const { dir, ctx, installRoot } = opencodeFixture();
  try {
    const first = applyActivation(ctx, { host: 'opencode', installRoot });
    assert.ok(first.applied > 0);
    const before = fs.readFileSync(
      path.join(dir, '.opencode/opencode.json'), 'utf8');
    const second = applyActivation(ctx, { host: 'opencode', installRoot });
    assert.equal(second.applied, 0);
    assert.ok(second.files.length > 0
      && second.files.every((f) => f.action === 'noop'));
    assert.equal(fs.readFileSync(
      path.join(dir, '.opencode/opencode.json'), 'utf8'), before);
  } finally {
    cleanup(dir);
  }
});

test('existing user OpenCode configs are preserved and never overwritten', () => {
  const { dir, ctx, installRoot } = opencodeFixture();
  try {
    const rootConfig = '{\n  // user-owned root config\n  "theme": "dark"\n}\n';
    writeFile(dir, 'opencode.jsonc', rootConfig);
    const applied = applyActivation(ctx, { host: 'opencode', installRoot });
    assert.ok(applied.applied > 0);
    assert.equal(fs.readFileSync(
      path.join(dir, 'opencode.jsonc'), 'utf8'), rootConfig);
    assert.ok(exists(dir, '.opencode/opencode.json'));
    const manifest = hostManifest(ctx, { host: 'opencode', installRoot });
    assert.equal(manifest.generated.find(
      (g) => g.rel === '.opencode/opencode.json').ownership, 'whole');
    assert.ok(manifest.shared.some((s) =>
      s.destination === 'opencode.jsonc'));
    // A user-owned .opencode/opencode.json is divergent: conflict blocks the
    // apply and preserves the user bytes (create-only contract).
    const otherDir = opencodeFixture();
    try {
      const mine = '{"user": true}\n';
      writeFile(otherDir.dir, '.opencode/opencode.json', mine);
      const preview = prepareActivation(otherDir.ctx,
        { host: 'opencode', installRoot: otherDir.installRoot });
      assert.equal(preview.files.find(
        (f) => f.rel === '.opencode/opencode.json').action, 'conflict');
      assert.throws(
        () => applyActivation(otherDir.ctx,
          { host: 'opencode', installRoot: otherDir.installRoot }),
        (e) => e.code === 'PLAN_CONFLICT');
      assert.equal(fs.readFileSync(
        path.join(otherDir.dir, '.opencode/opencode.json'), 'utf8'), mine);
    } finally {
      cleanup(otherDir.dir);
    }
  } finally {
    cleanup(dir);
  }
});

test('AGENTS.md and instructions declare the internal agent manual and MCP-first workflow', () => {
  const { dir } = opencodeFixture();
  try {
    assert.ok(exists(dir, '.scopegrain/agent-manual.md'));
    const agents = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
    assert.match(agents, /\.scopegrain\/agent-manual\.md/);
    assert.match(agents, /before the first task action/i);
    assert.match(agents, /scopegrain_context/);
    assert.match(agents, /scopegrain_\*.*MCP|MCP.*scopegrain_/);
    assert.match(agents, /never invent/i);
    const instructions = fs.readFileSync(
      path.join(dir, '.scopegrain/instructions.md'), 'utf8');
    assert.match(instructions, /\.scopegrain\/agent-manual\.md/);
    assert.match(instructions, /scopegrain_context/);
    const manual = fs.readFileSync(
      path.join(dir, '.scopegrain/agent-manual.md'), 'utf8');
    for (const needle of [
      'scopegrain_context',
      'mcpParity',
      'cliOnly',
      'scopegrain-contract-execution',
      'scopegrain-incremental-implementation',
      'scopegrain-test-driven-development',
      'scopegrain-systematic-debugging',
      'scopegrain-independent-review',
      'scopegrain-session-handoff',
      'task-brief',
      'review-request',
      'session-recitation',
      'scopegrain_workflow_packet',
      'active-task',
      'invent task',
      'not a sandbox',
    ]) {
      assert.ok(manual.includes(needle), `manual must mention ${needle}`);
    }
    assert.ok(!manual.includes('{{'), 'manual has no unresolved placeholders');
  } finally {
    cleanup(dir);
  }
});

test('update refreshes the AGENTS.md manual declaration and maintains agent-manual.md', () => {
  const { dir, ctx, installRoot } = opencodeFixture();
  try {
    const agentsPath = path.join(dir, 'AGENTS.md');
    const original = fs.readFileSync(agentsPath, 'utf8');
    const manualPath = path.join(dir, '.scopegrain/agent-manual.md');
    const manual = fs.readFileSync(manualPath, 'utf8');
    const stale = `USER NOTES\n${original.replace(
      managedBody(original), 'STALE')}`;
    fs.writeFileSync(agentsPath, stale);
    fs.rmSync(manualPath);

    const dry = prepareUpdate(ctx, { installRoot });
    assert.equal(dry.files.find((f) => f.rel === 'AGENTS.md').action,
      'managed');
    assert.equal(dry.files.find(
      (f) => f.rel === '.scopegrain/agent-manual.md').action, 'create');
    const res = applyUpdate(ctx, { installRoot });
    assert.ok(res.managed.includes('AGENTS.md'));
    assert.ok(res.files.includes('.scopegrain/agent-manual.md'));
    const after = fs.readFileSync(agentsPath, 'utf8');
    assert.ok(after.startsWith('USER NOTES\n'));
    assert.equal(managedBody(after), managedBody(original));
    assert.equal(fs.readFileSync(manualPath, 'utf8'), manual);

    const second = applyUpdate(ctx, { installRoot });
    assert.equal(second.created, 0);
    assert.deepEqual(second.managed, []);
    assert.equal(second.conflicts.length, 0);
  } finally {
    cleanup(dir);
  }
});

test('bilingual docs describe the internal manual and generated OpenCode config', () => {
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  for (const rel of ['docs/mcp.md', 'docs/en/mcp.md',
    'docs/native-hosts.md', 'docs/en/native-hosts.md']) {
    const text = read(rel);
    assert.match(text, /\.opencode\/opencode\.json/, `${rel} names config`);
    assert.match(text, /agent-manual\.md/, `${rel} names the agent manual`);
  }
  for (const rel of ['docs/onboarding.md', 'docs/en/onboarding.md']) {
    assert.match(read(rel), /agent-manual\.md/, `${rel} lists the manual`);
  }
});
