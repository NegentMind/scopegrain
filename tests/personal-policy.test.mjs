// SPDX-License-Identifier: Apache-2.0
// Effective personalization (f4-task-system extension): config.personal and
// project policy/personal.json validate closed choices and change real
// behavior where the harness owns it; absent configuration preserves legacy.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  personalDefaults,
} from '../src/core/personal-decisions.mjs';
import {
  loadPersonalPolicy, resolvePersonalPreferences, validatePersonalConfig,
  validatePersonalPolicy,
} from '../src/core/personal-policy.mjs';
import { resolveAgentRouting } from '../src/core/agent-routing.mjs';
import { suggestCapabilities } from '../src/core/task-suggest.mjs';
import {
  appendWorklog, memoryRotationThresholds,
} from '../src/core/worklog.mjs';
import { effectiveBudgetLimits } from '../src/core/budgets.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { evaluateTaskActions } from '../src/core/methodology.mjs';
import { loadCatalog } from '../src/core/catalog.mjs';
import { renderNativeAdapters } from '../src/hosts/native.mjs';
import { prepareActivation } from '../src/hosts/activation.mjs';
import { assembleContextPacket } from '../src/core/context-packet.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { prepareWorkspace, bindWorkspace } from '../src/core/workspaces.mjs';
import { run } from '../src/cli.mjs';
import {
  DEFAULT_ANSWERS, bootstrappedCtx, bootstrappedMetaCtx, cleanup, enrollVantaDBFixture, fakeIO, makeTempDir, writeFile, writeJson,
} from './helpers.mjs';

const POLICY_REL = '.scopegrain/policy/personal.json';

function personalized(overrides = {}, policy = null) {
  const answers = {
    ...DEFAULT_ANSWERS,
    hosts: ['claude'],
    personal: { ...personalDefaults(), ...overrides },
  };
  const { dir, ctx } = bootstrappedMetaCtx(answers);
  if (policy !== null) writeJson(dir, POLICY_REL, { schemaVersion: 1, ...policy });
  return { dir, ctx: resolveContext({ project: dir }) };
}

function personalizedBoot(overrides = {}, policy = null) {
  const answers = {
    ...DEFAULT_ANSWERS,
    hosts: ['claude'],
    personal: { ...personalDefaults(), ...overrides },
  };
  const { dir, ctx } = bootstrappedMetaCtx(answers);
  if (policy !== null) writeJson(dir, POLICY_REL, { schemaVersion: 1, ...policy });
  return { dir, ctx: resolveContext({ project: dir }) };
}

test('personal config and policy validators are closed and fail closed', () => {
  assert.deepEqual(validatePersonalConfig({ modelPins: 'single-pin' }),
    { modelPins: 'single-pin' });
  assert.equal(validatePersonalConfig(undefined), undefined);
  assert.throws(() => validatePersonalConfig('x'), (e) => e.code === 'INVALID_VALUE');
  assert.throws(() => validatePersonalConfig({ nope: 1 }), (e) => e.code === 'UNKNOWN_KEY');
  assert.throws(() => validatePersonalConfig({ sandbox: 'nope' }),
    (e) => e.code === 'INVALID_VALUE');
  // Policy fields belong to policy/personal.json, not config.personal.
  assert.throws(() => validatePersonalConfig({ memoryRotation: 'keep-all' }),
    (e) => e.code === 'UNKNOWN_KEY');

  const valid = {
    schemaVersion: 1,
    memoryRotation: 'keep-all',
    pipelineCheckpoints: 'per-wave',
    limits: {
      budgetDefaults: { maxIterations: 7, maxRecordedOperations: null },
      memoryRotation: { maxActiveLines: 50, sessionTtlMinutes: 30 },
    },
    skillOverrides: { 'systematic-debugging': 4 },
  };
  assert.deepEqual(validatePersonalPolicy(valid), valid);
  assert.throws(() => validatePersonalPolicy({ ...valid, schemaVersion: 2 }),
    (e) => e.code === 'POLICY_MALFORMED');
  assert.throws(() => validatePersonalPolicy({ schemaVersion: 1, extra: true }),
    (e) => e.code === 'POLICY_MALFORMED');
  assert.throws(() => validatePersonalPolicy({
    ...valid, memoryRotation: 'nope',
  }), (e) => e.code === 'POLICY_MALFORMED');
  assert.throws(() => validatePersonalPolicy({
    ...valid, limits: { budgetDefaults: { maxIterations: 0 } },
  }), (e) => e.code === 'POLICY_MALFORMED');
  assert.throws(() => validatePersonalPolicy({
    ...valid, skillOverrides: { 'bad id': 1 },
  }), (e) => e.code === 'POLICY_MALFORMED');
  assert.throws(() => validatePersonalPolicy({
    ...valid, skillOverrides: { ok: 11 },
  }), (e) => e.code === 'POLICY_MALFORMED');
});

test('resolved preferences merge config + project policy and packets expose them', async () => {
  const { dir, ctx } = personalized(
    { rosterPermissions: 'shared-surface', telemetry: 'off' },
    { memoryRotation: 'keep-all', pipelineCheckpoints: 'per-wave' });
  try {
    const prefs = resolvePersonalPreferences(ctx);
    assert.equal(prefs.rosterPermissions, 'shared-surface');
    assert.equal(prefs.telemetry, 'off');
    assert.equal(prefs.memoryRotation, 'keep-all');
    assert.equal(prefs.pipelineCheckpoints, 'per-wave');
    assert.deepEqual(prefs.source, { config: true, policy: true });
    const packet = await assembleContextPacket(ctx, { noVantadb: true });
    assert.equal(packet.personal.pipelineCheckpoints, 'per-wave');
    assert.equal(packet.personal.memoryRotation, 'keep-all');
    assert.equal(packet.personal.telemetry, 'off');

    // A malformed project policy fails closed instead of silently defaulting.
    writeFile(dir, POLICY_REL, '{not json\n');
    assert.throws(() => loadPersonalPolicy(ctx),
      (e) => e.code === 'POLICY_MALFORMED');
  } finally { cleanup(dir); }
});

test('modelPins changes routing resolution for single-pin and per-role', () => {
  for (const [choice, expectedTier, expectedEnabled] of [
    ['tiered-escalation', 'reasoning', true],
    ['single-pin', 'fast', false],
    ['per-role', 'reasoning', false],
  ]) {
    const { dir, ctx } = personalizedBoot({ modelPins: choice });
    try {
      const task = createTask(ctx, {
        title: 'T', contract: 'C', authorContext: 'a', scope: [],
        modelTier: 'reasoning',
      });
      const route = resolveAgentRouting(ctx, task,
        { sameErrorFailures: 3 });
      assert.equal(route.effectiveModelTier, expectedTier, choice);
      assert.equal(route.modelEscalation.enabled, expectedEnabled, choice);
      if (choice === 'single-pin') {
        assert.equal(route.modelEscalation.action, 'disabled');
        assert.equal(route.modelTierFallback, 'personal-single-pin');
      }
    } finally { cleanup(dir); }
  }
});

test('skillScoring controls pins/outcome boosts and project overrides', () => {
  const taskInput = {
    title: 'fix crash', contract: 'debug regression', authorContext: 'a',
    scope: [], type: 'bug',
  };
  const { dir: d1, ctx: c1 } = personalizedBoot({ skillScoring: 'relevance-only' });
  try {
    const task = createTask(c1, taskInput);
    const r = suggestCapabilities(c1, task, { limit: 50 });
    assert.ok(r.suggestions.length > 0);
    assert.ok(r.suggestions.every((s) => s.pinned !== true));
    assert.ok(r.suggestions.every((s) => !s.reasons
      .some((x) => x.startsWith('pin:') || x.startsWith('outcome:'))));
  } finally { cleanup(d1); }

  const { dir: d2, ctx: c2 } = personalizedBoot(
    { skillScoring: 'project-tuned' },
    { skillOverrides: { 'systematic-debugging': 10 } });
  try {
    const task = createTask(c2, taskInput);
    const r = suggestCapabilities(c2, task, { limit: 50 });
    const top = r.suggestions[0];
    assert.equal(top.id, 'systematic-debugging');
    assert.ok(top.reasons.includes('project:+10'));
  } finally { cleanup(d2); }
});

test('memoryRotation keep-all disables rotation; retention-bands honors explicit TTL only', () => {
  const limits = memoryRotationThresholds(undefined, { choice: 'retention-bands' });
  assert.equal(limits.sessionTtlMs, null);
  assert.match(limits.basis.sessionTtlMs, /retention-bands/);
  const explicit = memoryRotationThresholds(undefined, {
    choice: 'retention-bands', limits: { sessionTtlMinutes: 30 },
  });
  assert.equal(explicit.sessionTtlMs, 30 * 60 * 1000);
  assert.match(explicit.basis.sessionTtlMs, /sessionTtlMinutes/);

  const seeded = (dir, ctx) => {
    const file = path.join(dir, ...ctx.config.paths.memory.split('/'),
      'lessons.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const at = new Date().toISOString();
    fs.writeFileSync(file, [1, 2].map((i) => JSON.stringify({
      at, topic: 'seed', text: `s${i}`, ref: null, taskId: null,
    })).join('\n') + '\n');
    return file;
  };
  const { dir: d1, ctx: c1 } = personalized(
    {}, { memoryRotation: 'keep-all', limits: { memoryRotation: { maxActiveLines: 2 } } });
  try {
    const file = seeded(d1, c1);
    appendWorklog(c1, 'lessons', { topic: 'x', text: 'keep me' });
    const archive = path.join(d1, ...c1.config.paths.memory.split('/'),
      'archive');
    assert.equal(fs.existsSync(archive), false);
    assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 3);
  } finally { cleanup(d1); }

  const { dir: d2, ctx: c2 } = personalized(
    {}, { memoryRotation: 'bounded-archive', limits: { memoryRotation: { maxActiveLines: 2 } } });
  try {
    const file = seeded(d2, c2);
    appendWorklog(c2, 'lessons', { topic: 'x', text: 'rotate me' });
    const archive = path.join(d2, ...c2.config.paths.memory.split('/'),
      'archive');
    assert.equal(fs.readdirSync(archive).filter((n) => n.startsWith('lessons-')).length, 1);
    assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 1);
  } finally { cleanup(d2); }
});

test('project policy budgetDefaults override install defaults and yield to task caps', () => {
  const { dir, ctx } = personalized(
    {}, { limits: { budgetDefaults: { maxIterations: 7 } } });
  try {
    const task = createTask(ctx, {
      title: 'T', contract: 'C', authorContext: 'a', scope: [],
      budget: {},
    });
    assert.equal(effectiveBudgetLimits(task, { ctx }).maxIterations, 7);
    const capped = createTask(ctx, {
      title: 'T2', contract: 'C', authorContext: 'a', scope: [],
      budget: { maxIterations: 5 },
    });
    assert.equal(effectiveBudgetLimits(capped, { ctx }).maxIterations, 5);
    assert.equal(effectiveBudgetLimits(task).maxIterations, 10);
  } finally { cleanup(dir); }
});

test('rosterPermissions changes native read-only agents independently of sandbox', () => {
  const agentRel = (id) => `.scopegrain/integrations/native/claude/.claude/agents/scopegrain-${id}.md`;
  const render = (ctx, dir) => new Map(renderNativeAdapters(ctx.config, {
    configRel: '.scopegrain/config.json', projectRoot: dir,
    installRoot: process.cwd(), catalog: loadCatalog({}),
  }).files.map((f) => [f.rel, f.content]));
  const readOnlyMarker = 'tools:\n  - Read\n  - Grep\n  - Glob\n';
  const hasReadOnly = (files, id) => new RegExp(
    readOnlyMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(files.get(agentRel(id)));

  const cases = [
    ['owner-led', true, true],
    ['domain-scoped', false, true],
    ['shared-surface', false, false],
  ];
  for (const [roster, documentationReadOnly, reviewerReadOnly] of cases) {
    // The recommended sandbox (read-only-specialists) must never neutralize
    // the roster choice in a real wizard/answers flow.
    const { dir, ctx } = personalized({
      rosterPermissions: roster, sandbox: 'read-only-specialists',
    });
    try {
      const files = render(ctx, dir);
      assert.equal(hasReadOnly(files, 'documentation'), documentationReadOnly, roster);
      assert.equal(hasReadOnly(files, 'reviewer'), reviewerReadOnly, roster);
      assert.equal(hasReadOnly(files, 'lead'), false, roster);
      assert.equal(hasReadOnly(files, 'implementer'), false, roster);
    } finally { cleanup(dir); }
  }
});

test('sandbox read-only-specialists denies edit for specialist agentRole at action gate', () => {
  const specialist = {
    title: 'Review task', contract: 'C', authorContext: 'a', scope: ['src/x'],
    agentRole: 'reviewer',
  };
  for (const [sandbox, expectedEdit] of [
    ['read-only-specialists', false],
    ['workspace-write', true],
    ['host-default', true],
  ]) {
    const { dir, ctx } = personalized({ sandbox });
    try {
      const task = createTask(ctx, specialist);
      const permitted = evaluateTaskActions(ctx, { ...task, state: 'ACT' })
        .permitted;
      assert.equal(permitted.includes('edit'), expectedEdit, sandbox);
      const owner = { ...task, state: 'ACT', agentRole: 'lead' };
      assert.equal(evaluateTaskActions(ctx, owner).permitted.includes('edit'),
        true, `${sandbox} owner role`);
    } finally { cleanup(dir); }
  }
});

test('pluginsStyle changes activation: manual-merge keeps every proposal manual', () => {
  const base = { ...DEFAULT_ANSWERS, hosts: ['claude'] };
  const { dir: d1, ctx: c1 } = bootstrappedCtx(base);
  try {
    const plan = prepareActivation(c1, { host: 'claude' });
    assert.ok(plan.files.length > 0);
  } finally { cleanup(d1); }
  const { dir: d2, ctx: c2 } = bootstrappedCtx({
    ...base, personal: { ...personalDefaults(), pluginsStyle: 'manual-merge' },
  });
  try {
    const plan = prepareActivation(c2, { host: 'claude' });
    assert.equal(plan.files.length, 0);
    assert.ok(plan.skipped.length > 0);
    assert.ok(plan.skipped.every((s) => /manual-merge/.test(s.reason)));
  } finally { cleanup(d2); }
  const { dir: d3, ctx: c3 } = bootstrappedCtx({
    ...base, personal: { ...personalDefaults(), pluginsStyle: 'host-plugin' },
  });
  try {
    const plan = prepareActivation(c3, { host: 'claude' });
    assert.equal(plan.files.length, 0);
    assert.ok(plan.skipped.length > 0);
    assert.ok(plan.skipped.every((s) => /host-plugin/.test(s.reason)));
  } finally { cleanup(d3); }
});

test('telemetry=off and signed-export fail closed at the CLI boundary', async () => {
  const dir = makeTempDir('personal-telemetry');
  try {
    enrollVantaDBFixture(dir);
    for (const [telemetry, code] of [
      ['off', 'PERSONAL_TELEMETRY_OFF'],
      ['signed-export', 'PERSONAL_TELEMETRY_SIGNING_UNIMPLEMENTED'],
    ]) {
      writeJson(dir, '.scopegrain/config.json', createConfig(dir, {
        ...DEFAULT_ANSWERS, hosts: ['claude'],
        personal: { ...personalDefaults(), telemetry },
      }, {}));
      const ctx = resolveContext({ project: dir });
      const prepared = prepareWorkspace(ctx,
        { areas: [{ key: 'alpha', name: 'Alpha' }] });
      applyPlan(dir, [prepared.file]);
      bindWorkspace(ctx, { areaIds: prepared.workspace.areas.map((a) => a.id) });
      const io = fakeIO();
      const exit = await run(['journal', 'export-telemetry', '--project', dir],
        io);
      assert.equal(exit, 1, telemetry);
      const error = JSON.parse(io.out.stderr.at(-1)).error;
      assert.equal(error.code, code, telemetry);
    }
  } finally { cleanup(dir); }
});
