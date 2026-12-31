// SPDX-License-Identifier: Apache-2.0
// Adoption wave: the generated instructions must make the session-start
// packet a mandatory first action (before any native read/edit/shell), give
// the concrete OpenCode Code Mode call, and stay present across init, update
// and host activate. Docs record the 0% diagnosis and its limits.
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
import { opencodeEccInstructions } from '../src/hosts/opencode-ecc.mjs';
import { managedBody } from '../src/core/managed-section.mjs';
import {
  DEFAULT_ANSWERS, cleanup, exists,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const FIRST_ACTION = /## First action \(mandatory/i;
const CODE_MODE = /tools\.scopegrain\.scopegrain_context\(\{\}\)/;
const CLI_FALLBACK = /scopegrain context --project \./;

function assertFirstAction(text, label) {
  assert.match(text, FIRST_ACTION, `${label} must start with the first-action section`);
  assert.match(text, CODE_MODE, `${label} must name the Code Mode call`);
  assert.match(text, /execute/, `${label} must name OpenCode execute`);
  assert.match(text, CLI_FALLBACK, `${label} must keep the CLI fallback`);
  assert.match(text, /never mentions Scopegrain/i,
    `${label} must say the user need not mention Scopegrain`);
  assert.match(text, /read-only and pre-authorized/i,
    `${label} must say the packet call is read-only and pre-authorized`);
}

test('templates declare the mandatory first action before detailed sections', () => {
  const entry = read('templates/entrypoint.md');
  assertFirstAction(entry, 'entrypoint template');
  assert.match(entry, /before any other tool call/i);
  assert.match(entry, /Before your first edit or shell command/i);
  assert.ok(entry.indexOf('First action (mandatory')
    < entry.indexOf('## Internal agent manual'),
  'entrypoint must place the first action before the manual reference');
  assert.ok(entry.indexOf('First action (mandatory')
    < entry.indexOf('## Session start'),
  'entrypoint must place the first action before session-start prose');
  assert.match(entry, /\{\{manualPath\}\}/);
  assert.match(entry, /\{\{instructionsPath\}\}/);
  assert.match(entry, /\{\{configPath\}\}/);

  const manual = read('templates/agent-manual.md');
  assertFirstAction(manual, 'agent manual template');
  assert.ok(manual.indexOf('First action (mandatory')
    < manual.indexOf('## Project files'),
  'manual must place the first action before project-file reference');
  assert.match(manual, /Before any other tool call/i);

  const instructions = read('templates/project-instructions.md');
  assertFirstAction(instructions, 'project instructions template');
  assert.ok(instructions.indexOf('First action (mandatory')
    < instructions.indexOf('## Internal agent manual'),
  'project instructions must place the first action before the manual reference');
  assert.match(instructions, /before any other tool call/i);
});

test('init writes the first action into AGENTS.md, CLAUDE.md, instructions and manual', () => {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['claude', 'opencode'],
  });
  try {
    const agents = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
    const claude = fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8');
    const instructions = fs.readFileSync(
      path.join(dir, '.scopegrain', 'instructions.md'), 'utf8');
    const manual = fs.readFileSync(
      path.join(dir, '.scopegrain', 'agent-manual.md'), 'utf8');
    assert.match(agents, /<!-- SCOPEGRAIN:BEGIN -->/);
    assert.match(agents, /<!-- SCOPEGRAIN:END -->/);
    assertFirstAction(agents, 'generated AGENTS.md');
    assertFirstAction(claude, 'generated CLAUDE.md');
    assertFirstAction(instructions, 'generated instructions.md');
    assertFirstAction(manual, 'generated agent-manual.md');
    assert.ok(agents.indexOf('First action (mandatory')
      < agents.indexOf('## Session start'));
    assert.ok(instructions.indexOf('First action (mandatory')
      < instructions.indexOf('## Internal agent manual'));
    assert.ok(manual.indexOf('First action (mandatory')
      < manual.indexOf('## Project files'));
    for (const [label, text] of [
      ['AGENTS.md', agents], ['CLAUDE.md', claude],
      ['instructions.md', instructions], ['agent-manual.md', manual],
    ]) {
      assert.ok(!text.includes('{{'), `${label} has no unresolved placeholder`);
    }
    // Existing contract strings stay present.
    assert.match(agents, /never invent/i);
    assert.match(agents, /Request intake/);
    assert.match(agents, /Self-repair/);
  } finally {
    cleanup(dir);
  }
});

test('update refreshes stale AGENTS.md and regenerates manual/instructions with the first action', () => {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['opencode'],
  });
  try {
    const agentsPath = path.join(dir, 'AGENTS.md');
    const original = fs.readFileSync(agentsPath, 'utf8');
    const manualPath = path.join(dir, '.scopegrain', 'agent-manual.md');
    const instructionsPath = path.join(
      dir, '.scopegrain', 'instructions.md');
    const manual = fs.readFileSync(manualPath, 'utf8');
    const instructions = fs.readFileSync(instructionsPath, 'utf8');
    const stale = `USER NOTES\n${original.replace(
      managedBody(original), '# Scopegrain\nOld wording without a first action.\n')}`;
    fs.writeFileSync(agentsPath, stale);
    fs.rmSync(manualPath);
    fs.rmSync(instructionsPath);

    const dry = prepareUpdate(ctx, { installRoot });
    assert.equal(dry.files.find((f) => f.rel === 'AGENTS.md').action,
      'managed');
    assert.equal(dry.files.find(
      (f) => f.rel === '.scopegrain/agent-manual.md').action, 'create');
    assert.equal(dry.files.find(
      (f) => f.rel === '.scopegrain/instructions.md').action, 'create');

    const res = applyUpdate(ctx, { installRoot });
    assert.ok(res.managed.includes('AGENTS.md'));
    assert.ok(res.files.includes('.scopegrain/agent-manual.md'));
    assert.ok(res.files.includes('.scopegrain/instructions.md'));
    const after = fs.readFileSync(agentsPath, 'utf8');
    assert.ok(after.startsWith('USER NOTES\n'));
    assert.equal(managedBody(after), managedBody(original));
    assertFirstAction(managedBody(after), 'refreshed AGENTS.md');
    assertFirstAction(fs.readFileSync(manualPath, 'utf8'),
      'refreshed agent-manual.md');
    assertFirstAction(fs.readFileSync(instructionsPath, 'utf8'),
      'refreshed instructions.md');
    assert.equal(fs.readFileSync(manualPath, 'utf8'), manual);
    assert.equal(fs.readFileSync(instructionsPath, 'utf8'), instructions);

    const second = applyUpdate(ctx, { installRoot });
    assert.equal(second.created, 0);
    assert.deepEqual(second.managed, []);
    assert.equal(second.conflicts.length, 0);
  } finally {
    cleanup(dir);
  }
});

test('host activate keeps the first action in AGENTS.md and leaves owner prompts untouched', () => {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['opencode'],
  });
  try {
    const preview = prepareActivation(ctx, { host: 'opencode', installRoot });
    assert.ok(preview.files.some((f) => f.rel === '.opencode/opencode.json'));
    const applied = applyActivation(ctx, { host: 'opencode', installRoot });
    assert.ok(applied.applied > 0);
    assert.ok(exists(dir, '.scopegrain/agent-manual.md'));
    const agents = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
    assertFirstAction(agents, 'AGENTS.md after host activate');
    const manual = fs.readFileSync(
      path.join(dir, '.scopegrain', 'agent-manual.md'), 'utf8');
    assertFirstAction(manual, 'agent-manual.md after host activate');

    const config = JSON.parse(fs.readFileSync(
      path.join(dir, '.opencode', 'opencode.json'), 'utf8'));
    assert.equal(config.mcp.servers.scopegrain.disabled, false);
    assert.equal(config.agent, undefined,
      'generated config must not override the owner agent prompt');
    assert.equal(config.instructions, undefined,
      'generated config must not override owner instructions config');

    const ecc = opencodeEccInstructions('.scopegrain/');
    assert.match(ecc, /project-root `AGENTS\.md`/);
    assert.match(ecc, /\.opencode\/AGENTS\.md` is not loaded/);
    assert.match(ecc, /scopegrain_context/);
    assert.match(ecc, /tools\.scopegrain\.scopegrain_context/);
  } finally {
    cleanup(dir);
  }
});

test('ES/EN docs declare the 0% diagnosis, automatic loading and limits', () => {
  for (const [rel, expect] of [
    ['docs/opencode-quickstart.md', 'internal/opencode-adoption-diagnosis.md'],
    ['docs/en/opencode-quickstart.md',
      '../internal/en/opencode-adoption-diagnosis.md'],
  ]) {
    const text = read(rel);
    assert.match(text, /First action \(mandatory\)/,
      `${rel} must name the first action`);
    assert.match(text, /tools\.scopegrain\.scopegrain_context/,
      `${rel} must show the Code Mode call`);
    assert.match(text, /core\/instructions/,
      `${rel} must cite the loading evidence`);
    assert.match(text, /\.opencode\/AGENTS\.md/,
      `${rel} must state .opencode/AGENTS.md is not loaded`);
    assert.ok(text.includes(expect), `${rel} must link the diagnosis`);
    assert.match(text, /not a sandbox|no un sandbox/,
      `${rel} must declare the no-enforcement limit`);
  }
  for (const rel of [
    'docs/internal/opencode-adoption-diagnosis.md',
    'docs/internal/en/opencode-adoption-diagnosis.md',
  ]) {
    const text = read(rel);
    for (const needle of [
      '0/2', 'ses_d34b7e78dffencbYy6oLvxCBH1', 'core/instructions',
      '3736d608', 'AGENTS.md', 'First action', 'agent.build.prompt',
    ]) {
      assert.ok(text.includes(needle), `${rel} omits ${needle}`);
    }
  }
  for (const rel of ['docs/internal/README.md', 'docs/internal/en/README.md']) {
    assert.match(read(rel), /\(opencode-adoption-diagnosis\.md\)/,
      `${rel} must index the diagnosis`);
  }
});
