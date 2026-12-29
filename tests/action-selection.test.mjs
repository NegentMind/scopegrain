// SPDX-License-Identifier: Apache-2.0
// f5-selection: closed action -> canonical agent + personalized skills map
// (plan and task-file included), deterministic task inference, read-only
// suggestions, and explicit CAS recording of agentRole + skills with
// auditable notes. The dogfood CLI path records an explicit selection and
// never self-records a heuristic.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ACTION_SELECTION_MAP, planSelectionRecord, resolveTaskAction,
  suggestActionSelection,
} from '../src/core/task-suggest.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { loadCatalog } from '../src/core/catalog.mjs';
import { run } from '../src/cli.mjs';
import {
  bootstrappedMetaCtx, cleanup, fakeIO, readJson,
} from './helpers.mjs';

const lastJson = (io) => JSON.parse(io.out.stdout[io.out.stdout.length - 1]);

const EXPECTED_MAP = {
  plan: {
    agent: 'architect',
    skills: ['planning-and-task-breakdown', 'writing-plans',
      'spec-driven-development', 'discernment-nudge'],
  },
  'task-file': {
    agent: 'requirements-analyst',
    skills: ['clarify-intent', 'writing-plans', 'discernment-nudge'],
  },
  implement: {
    agent: 'implementer',
    skills: ['incremental-implementation', 'test-driven-development',
      'code-review-and-quality'],
  },
  debug: {
    agent: 'implementer',
    skills: ['systematic-debugging', 'debugging-and-error-recovery',
      'test-driven-development'],
  },
  review: {
    agent: 'reviewer',
    skills: ['code-review-and-quality', 'independent-review',
      'unified-review'],
  },
  research: {
    agent: 'researcher',
    skills: ['web-research', 'source-driven-development', 'resolve-ambiguity'],
  },
  security: {
    agent: 'security-auditor',
    skills: ['security-and-hardening', 'agent-security-hardening'],
  },
  test: {
    agent: 'verification-engineer',
    skills: ['test-driven-development', 'verification-loop',
      'unified-review'],
  },
  docs: {
    agent: 'documentation',
    skills: ['documentation-and-adrs', 'article-writing', 'session-handoff'],
  },
  release: {
    agent: 'release-engineer',
    skills: ['shipping-and-launch', 'release-notes-one-pager',
      'git-workflow-and-versioning'],
  },
  performance: {
    agent: 'performance-engineer',
    skills: ['performance-optimization', 'benchmark-methodology',
      'code-simplification'],
  },
  frontend: {
    agent: 'implementer',
    skills: ['react-patterns', 'angular-developer', 'accessibility'],
  },
  migration: {
    agent: 'architect',
    skills: ['deprecation-and-migration', 'code-simplification', 'chained-pr'],
  },
  integration: {
    agent: 'integration-engineer',
    skills: ['api-connector-builder', 'api-and-interface-design',
      'source-driven-development'],
  },
  ops: {
    agent: 'resilience-tester',
    skills: ['kubernetes-patterns', 'agent-runtime-gateway-smoke-test',
      'shipping-and-launch'],
  },
};

test('action selection map is closed and pins every action -> agent/skills exactly', () => {
  const catalog = loadCatalog({});
  const byKey = new Map(catalog.entries.map(
    (e) => [`${e.kind}/${e.id}`.toLowerCase(), e]));
  assert.equal(Object.keys(ACTION_SELECTION_MAP).length, 15);
  assert.deepEqual(Object.keys(ACTION_SELECTION_MAP),
    Object.keys(EXPECTED_MAP),
    'the 15 actions are closed in declaration order');
  for (const [action, expected] of Object.entries(EXPECTED_MAP)) {
    const def = ACTION_SELECTION_MAP[action];
    assert.ok(def, `${action} exists`);
    assert.ok(Object.isFrozen(def), `${action} definition is frozen`);
    assert.ok(Object.isFrozen(def.skills), `${action} skills are frozen`);
    assert.equal(def.agent, expected.agent, `${action}.agent is pinned`);
    assert.deepEqual(def.skills, expected.skills,
      `${action}.skills are pinned exactly`);
    assert.ok(def.signals.length > 0, `${action} declares signals`);
    assert.ok(byKey.has(`agent/${def.agent}`.toLowerCase()),
      `${action} agent ${def.agent} exists in the catalog`);
    for (const id of def.skills) {
      assert.ok(byKey.has(`skill/${id}`.toLowerCase()),
        `${action} skill ${id} exists in the catalog`);
    }
  }
  // The map exposes only frozen arrays; mutating a response cannot shrink it.
  const response = resolveTaskAction({ title: 'plan' });
  assert.ok(Object.isFrozen(response.availableActions));
  assert.deepEqual([...response.availableActions], Object.keys(EXPECTED_MAP));
  assert.throws(() => response.availableActions.pop(), TypeError);
  const after = resolveTaskAction({ title: 'x' }, { action: 'ops' });
  assert.equal(after.action, 'ops');
  assert.equal(after.availableActions.length, 15);
});

test('resolveTaskAction infers actions deterministically and supports explicit action', () => {
  const plan = resolveTaskAction({
    title: 'Plan de ejecucion del backlog',
    contract: 'planificar roadmap y plan de ejecucion',
    scope: [],
  });
  assert.equal(plan.action, 'plan');
  assert.equal(plan.source, 'inferred');
  assert.ok(plan.signals.includes('plan'));

  const taskFile = resolveTaskAction({
    title: 'Disenar task files y contrato de tarea',
    contract: 'crear fichas de tarea y task templates',
    scope: [],
  });
  assert.equal(taskFile.action, 'task-file');
  assert.equal(taskFile.source, 'inferred');

  const bug = resolveTaskAction({
    title: 'fix crash on login', contract: 'bug error failure', scope: [],
  });
  assert.equal(bug.action, 'debug');

  const explicit = resolveTaskAction(
    { title: 'anything' }, { action: 'task-file' });
  assert.equal(explicit.action, 'task-file');
  assert.equal(explicit.source, 'explicit');
  assert.deepEqual(explicit.signals, ['explicit:task-file']);

  const fallback = resolveTaskAction({ title: 'zzz qqq', contract: '', scope: [] });
  assert.equal(fallback.action, 'implement');
  assert.equal(fallback.source, 'fallback');
  assert.deepEqual(fallback.signals, []);

  assert.throws(() => resolveTaskAction({}, { action: 'nope' }),
    (e) => e.code === 'INVALID_ARGS');
  // Acceptance-prose mentions of tests do not turn implementation tasks into
  // `test` actions; the acceptance clause of the contract is ignored.
  const csv = resolveTaskAction({
    title: 'Export CSV from dashboard',
    contract: 'Acceptance: a test that pins the mapping; run tests',
    scope: ['src'],
  });
  assert.equal(csv.action, 'implement');
  assert.equal(csv.source, 'fallback');
  const impl = resolveTaskAction({
    title: 'Implement CSV export',
    contract: 'Add exporter. Acceptance: a test that pins the mapping; run tests',
    scope: ['src'],
  });
  assert.equal(impl.action, 'implement');
  assert.ok(!impl.signals.includes('test'));
  for (const contract of [
    'Aceptación: un test que fija el mapeo; ejecutar tests',
    'Add exporter.\nAcceptance: a test that pins the mapping; run tests\nMore details',
    'Add exporter.\nAceptación: un test que fija el mapeo\ndetalles finales',
  ]) {
    const r = resolveTaskAction({
      title: 'Export CSV from dashboard',
      contract,
      scope: ['src'],
    });
    assert.equal(r.action, 'implement',
      `acceptance clause must not drive the action: ${JSON.stringify(contract)}`);
    assert.ok(!r.signals.includes('test'));
  }
  // Deterministic across calls.
  assert.deepEqual(
    resolveTaskAction({ title: 'security audit auth', contract: 'secret' }),
    resolveTaskAction({ title: 'security audit auth', contract: 'secret' }));
});

test('suggestActionSelection returns canonical agent + skills with reasons and tiers', () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    const planTask = createTask(ctx, {
      title: 'Planificar el plan de ejecucion del backlog',
      contract: 'plan de ejecucion y roadmap', authorContext: 'a',
      scope: [],
    });
    const plan = suggestActionSelection(ctx, planTask);
    assert.equal(plan.action, 'plan');
    assert.equal(plan.actionSource, 'inferred');
    assert.equal(plan.agent.id, 'architect');
    assert.equal(plan.agent.kind, 'agent');
    assert.ok(plan.agent.reasons.includes('action:plan'));
    assert.deepEqual(plan.skills.map((s) => s.id),
      [...ACTION_SELECTION_MAP.plan.skills]);
    assert.ok(plan.skills.every((s) =>
      s.kind === 'skill' && s.reasons.includes('action:plan')));
    assert.deepEqual(plan.missing, []);
    assert.match(plan.note, /suggestive only/);

    const taskFile = suggestActionSelection(ctx, createTask(ctx, {
      title: 'Crear task files y contrato de tarea',
      contract: 'ficha de tarea y task template', authorContext: 'a',
      scope: [],
    }));
    assert.equal(taskFile.action, 'task-file');
    assert.equal(taskFile.agent.id, 'requirements-analyst');
    assert.deepEqual(taskFile.skills.map((s) => s.id),
      ['clarify-intent', 'writing-plans', 'discernment-nudge']);

    // Explicit action overrides inference.
    const explicit = suggestActionSelection(ctx, planTask,
      { action: 'task-file' });
    assert.equal(explicit.action, 'task-file');
    assert.equal(explicit.actionSource, 'explicit');

    // Personalized imported (advanced, adapted) skills appear in actions.
    const security = suggestActionSelection(ctx, createTask(ctx, {
      title: 'Security audit of authentication and secrets',
      contract: 'vulnerability review of auth token handling',
      authorContext: 'a', scope: [],
    }));
    assert.equal(security.action, 'security');
    assert.equal(security.agent.id, 'security-auditor');
    const imported = security.skills.find((s) => s.id === 'agent-security-hardening');
    assert.ok(imported, 'adapted imported skill must be selectable by action');
    assert.equal(imported.tier, 'advanced');
    assert.ok(imported.reasons.includes('action:security'));

    const perf = suggestActionSelection(ctx, createTask(ctx, {
      title: 'Performance benchmark and latency optimization',
      contract: 'reduce latency; optimize rendering', authorContext: 'a',
      scope: [],
    }));
    assert.ok(perf.skills.some((s) => s.id === 'benchmark-methodology'));
    assert.equal(perf.agent.id, 'performance-engineer');

    const frontend = suggestActionSelection(ctx, createTask(ctx, {
      title: 'Frontend accessibility for React UI',
      contract: 'interfaz react accesibilidad', authorContext: 'a', scope: [],
    }));
    assert.ok(frontend.skills.some((s) => s.id === 'react-patterns'));
    assert.ok(frontend.skills.some((s) => s.id === 'accessibility'));

    // Declared metadata is echoed, never overwritten or injected.
    const declaredTask = createTask(ctx, {
      title: 'security audit', contract: 'vulnerability check',
      authorContext: 'a', scope: [], agentRole: 'reviewer',
      skills: ['unified-review'],
    });
    const echo = suggestActionSelection(ctx, declaredTask);
    assert.equal(echo.declaredAgent, 'reviewer');
    assert.deepEqual(echo.declaredSkills, ['unified-review']);
    assert.equal(declaredTask.revision, 0);
  } finally {
    cleanup(dir);
  }
});

test('planSelectionRecord validates explicit selections and builds auditable notes', () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    const task = createTask(ctx, {
      title: 'Definir task files y contrato de tarea',
      contract: 'fichas de tarea y task templates', authorContext: 'a',
      scope: [],
    });
    assert.throws(() => planSelectionRecord(ctx, task, {}),
      (e) => e.code === 'INVALID_ARGS');
    assert.throws(() => planSelectionRecord(ctx, task,
      { skillIds: [], agentId: 'requirements-analyst' }),
    (e) => e.code === 'INVALID_ARGS');
    assert.throws(() => planSelectionRecord(ctx, task,
      { agentId: 'not-an-agent' }), (e) => e.code === 'INVALID_ARGS');
    assert.throws(() => planSelectionRecord(ctx, task,
      { skillIds: ['not-a-skill'] }), (e) => e.code === 'INVALID_ARGS');

    const plan = planSelectionRecord(ctx, task, {
      agentId: 'requirements-analyst',
      skillIds: ['clarify-intent', 'writing-plans', 'discernment-nudge'],
    });
    assert.equal(plan.action, 'task-file');
    assert.equal(plan.actionSource, 'inferred');
    assert.equal(plan.agent.id, 'requirements-analyst');
    assert.equal(plan.agent.justification,
      'action:task-file (action mapping)');
    assert.deepEqual(plan.set.agentRole, 'requirements-analyst');
    assert.deepEqual(plan.set.skills,
      ['clarify-intent', 'writing-plans', 'discernment-nudge']);
    assert.ok(plan.addNote.includes('SKILLS_CARGADAS[PLAN]:'));
    assert.ok(plan.addNote.includes('AGENTE_SELECCIONADO[PLAN]: requirements-analyst - action:task-file (action mapping)'));
    assert.ok(plan.justifications.every((j) =>
      j.justification.startsWith('action:task-file')));

    // Manual overrides differ from the mapping -> honest manual marker.
    const manual = planSelectionRecord(ctx, task, {
      action: 'plan', agentId: 'requirements-analyst',
      skillIds: ['clarify-intent'], phase: 'ACT',
    });
    assert.equal(manual.agent.justification,
      'manual-selection: differs from action mapping architect');
    assert.ok(manual.addNote.startsWith('SKILLS_CARGADAS[ACT]: clarify-intent'));
    assert.ok(manual.addNote.includes('AGENTE_SELECCIONADO[ACT]'));

    const onlyAgent = planSelectionRecord(ctx, task,
      { agentId: 'requirements-analyst' });
    assert.deepEqual(onlyAgent.set, { agentRole: 'requirements-analyst' });
    assert.ok(onlyAgent.addNote.startsWith(
      'AGENTE_SELECCIONADO[PLAN]: requirements-analyst'));

    assert.throws(() => planSelectionRecord(ctx, task,
      { skillIds: ['clarify-intent'], phase: 'BUILD' }),
    (e) => e.code === 'INVALID_ARGS');
  } finally {
    cleanup(dir);
  }
});

test('cli: dogfood task suggest shows action selection and records agent+skills via CAS', async () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    const task = createTask(ctx, {
      title: 'Disenar task files y contrato de tarea para el dogfood',
      contract: 'task files con fichas de tarea y task templates',
      authorContext: 'a', scope: [],
    });
    // Read-only suggestion includes both agent and skills.
    const ioRead = fakeIO();
    assert.equal(await run(['task', 'suggest', '--project', dir, task.id],
      ioRead), 0);
    const read = lastJson(ioRead);
    assert.equal(read.selection.action, 'task-file');
    assert.equal(read.selection.agent.id, 'requirements-analyst');
    assert.ok(read.selection.skills.length >= 3);
    assert.ok(Array.isArray(read.suggestions));

    // Explicit action override is visible in the selection.
    const ioPlan = fakeIO();
    assert.equal(await run(['task', 'suggest', '--project', dir, task.id,
      '--action', 'plan'], ioPlan), 0);
    assert.equal(lastJson(ioPlan).selection.action, 'plan');
    assert.equal(lastJson(ioPlan).selection.agent.id, 'architect');

    // Dry-run --record previews only.
    const base = ['task', 'suggest', '--project', dir, task.id, '--record',
      '--agent', 'requirements-analyst', '--skills',
      'clarify-intent,writing-plans,discernment-nudge'];
    const ioDry = fakeIO();
    assert.equal(await run(base, ioDry), 0);
    const dry = lastJson(ioDry);
    assert.equal(dry.record.mode, 'dry-run');
    assert.equal(dry.record.set.agentRole, 'requirements-analyst');
    assert.equal(readJson(dir, `${ctx.config.paths.tasks}/${task.id}.json`)
      .revision, 0);
    assert.equal(readJson(dir, `${ctx.config.paths.tasks}/${task.id}.json`)
      .agentRole ?? null, null);

    // --apply persists both agentRole and skills in ONE CAS meta update.
    const ioApply = fakeIO();
    assert.equal(await run([...base, '--apply'], ioApply), 0);
    const applied = lastJson(ioApply);
    assert.equal(applied.record.mode, 'applied');
    assert.equal(applied.record.result.revision, 1);
    const stored = readJson(dir,
      `${ctx.config.paths.tasks}/${task.id}.json`);
    assert.equal(stored.schemaVersion, 3);
    assert.equal(stored.agentRole, 'requirements-analyst');
    assert.deepEqual(stored.skills,
      ['clarify-intent', 'writing-plans', 'discernment-nudge']);
    assert.ok(stored.notes.some((n) =>
      n.startsWith('SKILLS_CARGADAS[PLAN]: clarify-intent')));
    assert.ok(stored.notes.some((n) =>
      n.includes('AGENTE_SELECCIONADO[PLAN]: requirements-analyst - action:task-file')));

    // Explicit selection is still mandatory; --apply alone is refused.
    const ioNoSel = fakeIO();
    assert.equal(await run(['task', 'suggest', '--project', dir, task.id,
      '--record'], ioNoSel), 2);
    assert.equal(
      JSON.parse(ioNoSel.out.stderr.at(-1)).error.code, 'INVALID_ARGS');
    const ioBareApply = fakeIO();
    assert.equal(await run(['task', 'suggest', '--project', dir, task.id,
      '--apply'], ioBareApply), 2);
    // --agent/--skills/--phase without --record are rejected, not ignored.
    const ioStray = fakeIO();
    assert.equal(await run(['task', 'suggest', '--project', dir, task.id,
      '--skills', 'clarify-intent'], ioStray), 2);
    assert.equal(
      JSON.parse(ioStray.out.stderr.at(-1)).error.code, 'INVALID_ARGS');
    // Unknown explicit action is rejected with the declared list.
    const ioBadAction = fakeIO();
    assert.equal(await run(['task', 'suggest', '--project', dir, task.id,
      '--action', 'ghost'], ioBadAction), 2);
    assert.match(
      JSON.parse(ioBadAction.out.stderr.at(-1)).error.message,
      /action must be one of:/);
    // Only --agent is allowed (skills optional when agent is selected).
    const ioAgentOnly = fakeIO();
    assert.equal(await run(['task', 'suggest', '--project', dir, task.id,
      '--record', '--agent', 'architect', '--apply'], ioAgentOnly), 0);
    const stored2 = readJson(dir,
      `${ctx.config.paths.tasks}/${task.id}.json`);
    assert.equal(stored2.agentRole, 'architect');
    assert.equal(stored2.revision, 2);
  } finally {
    cleanup(dir);
  }
});
