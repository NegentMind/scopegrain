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
  bootstrappedCtx, cleanup, fakeIO, readJson,
} from './helpers.mjs';

const lastJson = (io) => JSON.parse(io.out.stdout[io.out.stdout.length - 1]);

test('action selection map is closed, complete and targets real catalog entries', () => {
  const catalog = loadCatalog({});
  const byKey = new Map(catalog.entries.map(
    (e) => [`${e.kind}/${e.id}`.toLowerCase(), e]));
  assert.ok(ACTION_SELECTION_MAP.plan, 'plan action must exist');
  assert.ok(ACTION_SELECTION_MAP['task-file'], 'task-file action must exist');
  assert.equal(ACTION_SELECTION_MAP.plan.agent, 'architect');
  assert.ok(ACTION_SELECTION_MAP.plan.skills
    .includes('planning-and-task-breakdown'));
  assert.ok(ACTION_SELECTION_MAP.plan.skills.includes('writing-plans'));
  assert.equal(ACTION_SELECTION_MAP['task-file'].agent,
    'requirements-analyst');
  assert.ok(ACTION_SELECTION_MAP['task-file'].skills
    .includes('clarify-intent'));
  for (const [action, def] of Object.entries(ACTION_SELECTION_MAP)) {
    assert.ok(Object.isFrozen(def), `${action} definition is frozen`);
    assert.ok(Array.isArray(def.signals) && def.signals.length > 0,
      `${action} declares signals`);
    assert.ok(byKey.has(`agent/${def.agent}`.toLowerCase()),
      `${action} agent ${def.agent} exists in the catalog`);
    assert.ok(def.skills.length > 0, `${action} declares skills`);
    for (const id of def.skills) {
      assert.ok(byKey.has(`skill/${id}`.toLowerCase()),
        `${action} skill ${id} exists in the catalog`);
    }
  }
  // Personalized (adapted ECC) skills are part of the action selection.
  assert.ok(ACTION_SELECTION_MAP.security.skills
    .includes('agent-security-hardening'));
  assert.ok(ACTION_SELECTION_MAP.performance.skills
    .includes('benchmark-methodology'));
  assert.ok(ACTION_SELECTION_MAP.frontend.skills.includes('react-patterns'));
  assert.ok(ACTION_SELECTION_MAP.frontend.skills.includes('accessibility'));
  assert.ok(ACTION_SELECTION_MAP.ops.skills.includes('kubernetes-patterns'));
  assert.ok(ACTION_SELECTION_MAP.integration.skills
    .includes('api-connector-builder'));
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
  // Deterministic across calls.
  assert.deepEqual(
    resolveTaskAction({ title: 'security audit auth', contract: 'secret' }),
    resolveTaskAction({ title: 'security audit auth', contract: 'secret' }));
});

test('suggestActionSelection returns canonical agent + skills with reasons and tiers', () => {
  const { dir, ctx } = bootstrappedCtx();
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
  const { dir, ctx } = bootstrappedCtx();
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
  const { dir, ctx } = bootstrappedCtx();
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
