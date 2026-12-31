// SPDX-License-Identifier: Apache-2.0
// Opt-in OpenCode auto-task prototype (task 51956e8e).
//
// Exercises the real generated plugin + generated bridge + real `task gate`
// on a disposable fixture with no mocks:
//   - default (SCOPEGRAIN_AUTO_TASK unset/off) keeps the legacy gate answer;
//   - suggest/block/draft never allow a silent edit without an active task;
//   - deduced scope is bounded to the edited path(s), never widened;
//   - no mode registers ghost tasks in the task store or backlog;
//   - draft mode writes only a bounded draft JSON under state;
//   - reads stay ungated; an existing active task is unaffected;
//   - the execute.before fallback stays fail-closed;
//   - ES/EN docs declare the modes and limits.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  OPENCODE_AUTO_TASK_DRAFTS_SUBDIR, OPENCODE_AUTO_TASK_ENV,
  OPENCODE_AUTO_TASK_MARKER, buildAutoTaskDraftRecord, buildAutoTaskPlan,
  deduceAutoTaskScope, readAutoTaskDraft, resolveAutoTaskMode,
} from '../src/hosts/opencode-auto-task.mjs';
import { applyActivation } from '../src/hosts/activation.mjs';
import { createTask, listTasks } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { setActiveTask } from '../src/core/active.mjs';
import { cleanup, DEFAULT_ANSWERS, withEnv } from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

function realPermissionEvent(action, resources, extra = {}) {
  return {
    sessionID: 'ses_auto_task_fixture',
    agent: 'build',
    action,
    resources,
    effect: 'allow',
    ...extra,
  };
}

async function setupPlugin(dir, tag) {
  const pluginPath = path.join(
    dir, '.opencode', 'plugins', 'scopegrain-gate.js');
  const plugin = (await import(
    `${pathToFileURL(pluginPath).href}?auto-task=${tag}`)).default;
  const registered = {};
  const ctx = {
    permission: {
      hook: async (name, fn) => { registered[name] = fn; },
    },
    session: {
      hook: async (name, fn) => { registered[`session:${name}`] = fn; },
    },
    tool: {
      hook: async (name, fn) => { registered[`tool:${name}`] = fn; },
    },
  };
  await plugin.setup(ctx);
  return registered;
}

function fixture({ activeTask = false, preexistingTask = false } = {}) {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['opencode'],
  });
  let task = null;
  if (preexistingTask || activeTask) {
    task = createTask(ctx, {
      title: 'preexisting task', contract: 'C', authorContext: 'a',
      scope: ['src'],
    });
  }
  if (activeTask) {
    transitionTask(ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
    setActiveTask(ctx, task.id);
  }
  applyActivation(ctx, { host: 'opencode' });
  return { dir, ctx, task };
}

function draftDir(dir) {
  return path.join(dir, '.scopegrain', 'state',
    OPENCODE_AUTO_TASK_DRAFTS_SUBDIR);
}

function draftFiles(dir) {
  const abs = draftDir(dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs).filter((name) => name.endsWith('.json'));
}

test('mode parsing is safe-by-default and scope deduction is bounded', () => {
  assert.equal(resolveAutoTaskMode({}), 'off');
  assert.equal(resolveAutoTaskMode(null), 'off');
  assert.equal(resolveAutoTaskMode({ [OPENCODE_AUTO_TASK_ENV]: '' }), 'off');
  for (const mode of ['off', 'suggest', 'block', 'draft']) {
    assert.equal(resolveAutoTaskMode({ [OPENCODE_AUTO_TASK_ENV]: mode }), mode);
    assert.equal(resolveAutoTaskMode({
      [OPENCODE_AUTO_TASK_ENV]: ` ${mode.toUpperCase()} `,
    }), mode);
  }
  for (const alias of ['1', 'true', 'on']) {
    assert.equal(resolveAutoTaskMode({ [OPENCODE_AUTO_TASK_ENV]: alias }),
      'suggest');
  }
  for (const alias of ['0', 'false', 'disabled']) {
    assert.equal(resolveAutoTaskMode({ [OPENCODE_AUTO_TASK_ENV]: alias }),
      'off');
  }
  assert.equal(resolveAutoTaskMode({
    [OPENCODE_AUTO_TASK_ENV]: 'unexpected-mode',
  }), 'off');

  const root = path.resolve('/tmp/project');
  assert.deepEqual(
    deduceAutoTaskScope(['src/a.js'], root),
    { scope: ['src/a.js'], paths: ['src/a.js'], unresolved: [] });
  assert.deepEqual(
    deduceAutoTaskScope([path.join(root, 'src', 'b.js')], root).scope,
    ['src/b.js']);
  assert.deepEqual(
    deduceAutoTaskScope(['src\\c.js'], root).scope, ['src/c.js']);
  assert.deepEqual(
    deduceAutoTaskScope(['src/z.js', 'src/a.js', 'src/z.js'], root).scope,
    ['src/a.js', 'src/z.js']);
  // Bounded to the exact path, never widened to a parent directory.
  assert.deepEqual(deduceAutoTaskScope(['src/a.js'], root).scope,
    ['src/a.js']);

  for (const bad of ['../outside.js', '..\\outside.js',
    path.join(path.dirname(root), 'outside.js'), '.git/config',
    'node_modules/pkg/x.js', '']) {
    const res = deduceAutoTaskScope([bad], root);
    assert.equal(res.scope.length, 0, bad);
    assert.ok(res.unresolved.length > 0, bad);
  }
  const tooMany = Array.from({ length: 17 }, (_, i) => `src/f${i}.js`);
  assert.equal(deduceAutoTaskScope(tooMany, root).scope.length, 0);
  assert.match(deduceAutoTaskScope(tooMany, root).unresolved[0], /too many/);
  assert.match(deduceAutoTaskScope([], root).unresolved[0],
    /no edited path/);

  const plan = buildAutoTaskPlan({
    mode: 'suggest', action: 'edit', tool: 'write',
    paths: ['src/a.js'], projectRoot: root,
  });
  assert.equal(plan.bounded, true);
  assert.deepEqual(plan.scope, ['src/a.js']);
  assert.deepEqual(plan.taskInput.scope, ['src/a.js']);
  assert.match(plan.message, /no active task/);
  assert.match(plan.instruction, /\[SCOPEGRAIN_AUTO_TASK_V1\]/);
  const record = buildAutoTaskDraftRecord(plan, '2026-12-31T00:00:00.000Z');
  assert.equal(record.kind, 'auto-task-draft');
  assert.equal(record.generatedAt, '2026-12-31T00:00:00.000Z');
  assert.deepEqual(record.scope, ['src/a.js']);
  assert.match(record.note, /not registered/);
});

test('no active task: off/suggest/block/draft through real plugin and gate',
  async () => {
    const { dir, ctx } = fixture();
    try {
      const registered = await withEnv({
        [OPENCODE_AUTO_TASK_ENV]: 'suggest',
        SCOPEGRAIN_BOOTSTRAP: 'off',
        SCOPEGRAIN_OPENCODE_USAGE_LOG: null,
      }, async () => setupPlugin(dir, 'no-active'));
      const evaluate = registered.evaluate;
      assert.equal(typeof evaluate, 'function');
      assert.equal(typeof registered['session:context'], 'function');
      const target = 'src/auto-task-target.txt';
      const baselineTasks = listTasks(ctx).tasks.length;
      assert.equal(baselineTasks, 0);

      const runMode = async (mode, fn) => withEnv({
        [OPENCODE_AUTO_TASK_ENV]: mode,
        SCOPEGRAIN_BOOTSTRAP: 'off',
      }, fn);

      // off: legacy gate answer (ask because task gate reports no active task)
      await runMode('off', async () => {
        const event = realPermissionEvent('edit', [target], {
          metadata: { files: [{ file: target, status: 'added', patch: 'x' }] },
        });
        await evaluate(event);
        assert.equal(event.effect, 'ask');
        assert.match(event.message, /no active task/i);
        assert.doesNotMatch(event.message, /auto-task/i);
        const context = { system: [] };
        registered['session:context'](context);
        assert.equal(context.system.length, 0,
          'off must not inject auto-task context');
        assert.equal(draftFiles(dir).length, 0,
          'off must not write draft artifacts');
      });

      // suggest: ask (never allow), attaches bounded scope + context guidance
      await runMode('suggest', async () => {
        const event = realPermissionEvent('edit', [target], {
          metadata: { files: [{ file: target, status: 'added', patch: 'x' }] },
        });
        await evaluate(event);
        assert.equal(event.effect, 'ask');
        assert.match(event.message, /auto-task \(suggest\)/);
        assert.match(event.message, new RegExp(target.replace(/[.]/g, '\\.')));
        assert.match(event.message, /No task was created/);
        assert.equal(draftFiles(dir).length, 0);
        const context = { system: [] };
        registered['session:context'](context);
        assert.equal(context.system.length, 1);
        assert.ok(context.system[0].text.includes(OPENCODE_AUTO_TASK_MARKER));
        assert.ok(context.system[0].text.includes(target));
        const first = context.system[0].text;
        registered['session:context'](context);
        assert.equal(context.system.length, 1,
          'pending auto-task instruction is idempotent');
        assert.equal(context.system[0].text, first);
      });

      // Reversible: off clears the pending instruction again.
      await runMode('off', async () => {
        const context = { system: [] };
        registered['session:context'](context);
        assert.equal(context.system.length, 0);
      });

      // block: hard deny with the same bounded suggestion and remediation
      await runMode('block', async () => {
        const event = realPermissionEvent('edit', [target]);
        await evaluate(event);
        assert.equal(event.effect, 'deny');
        assert.match(event.message, /auto-task \(block\)/);
        assert.ok(event.message.includes(target));
        assert.equal(draftFiles(dir).length, 0);
      });

      // draft: ask + bounded draft artifact under state, never a task record
      let draftRel = null;
      await runMode('draft', async () => {
        const event = realPermissionEvent('edit', [target]);
        await evaluate(event);
        assert.equal(event.effect, 'ask');
        assert.match(event.message, /auto-task \(draft\)/);
        const match = /Draft written: ([^ ]+)/.exec(event.message);
        assert.ok(match, event.message);
        draftRel = match[1];
        assert.ok(draftRel.startsWith('.scopegrain/state/'));
        assert.ok(draftRel.includes(OPENCODE_AUTO_TASK_DRAFTS_SUBDIR));
        const abs = path.join(dir, ...draftRel.split('/'));
        assert.equal(fs.existsSync(abs), true);
        const draft = readAutoTaskDraft(abs);
        assert.equal(draft.kind, 'auto-task-draft');
        assert.equal(draft.mode, 'draft');
        assert.deepEqual(draft.scope, [target]);
        assert.deepEqual(draft.taskInput.scope, [target]);
        assert.equal(draft.taskId, undefined);
        assert.equal(draft.backlog, undefined);
        const context = { system: [] };
        registered['session:context'](context);
        assert.equal(context.system.length, 1);
        assert.ok(context.system[0].text.includes(draftRel));
      });
      assert.equal(draftFiles(dir).length, 1,
        'deterministic draft overwrites instead of accumulating');

      // No ghost tasks in any mode; the task registry stayed empty.
      assert.equal(listTasks(ctx).tasks.length, baselineTasks);
      const tasksDir = path.join(dir, '.scopegrain', 'tasks');
      if (fs.existsSync(tasksDir)) {
        assert.equal(fs.readdirSync(tasksDir)
          .filter((name) => name.endsWith('.json')).length, 0);
      }

      // Reads stay ungated in every mode, including block/draft.
      for (const mode of ['suggest', 'block', 'draft']) {
        await runMode(mode, async () => {
          const read = realPermissionEvent('read', [target]);
          await evaluate(read);
          assert.equal(read.effect, 'allow', mode);
          assert.equal(read.message, undefined, mode);
          const host = realPermissionEvent(
            'scopegrain_scopegrain_context', ['*'], { metadata: { input: {} } });
          await evaluate(host);
          assert.equal(host.effect, 'allow', mode);
          assert.equal(host.message, undefined, mode);
        });
      }
    } finally {
      cleanup(dir);
    }
  });

test('unresolved edit path fails closed and never drafts an empty scope',
  async () => {
    const { dir, ctx } = fixture();
    try {
      const registered = await withEnv({
        [OPENCODE_AUTO_TASK_ENV]: 'suggest',
        SCOPEGRAIN_BOOTSTRAP: 'off',
      }, async () => setupPlugin(dir, 'unresolved'));
      const evaluate = registered.evaluate;
      const outside = path.resolve(dir, '..', 'outside-auto-task.txt');

      await withEnv({ [OPENCODE_AUTO_TASK_ENV]: 'suggest' }, async () => {
        const event = realPermissionEvent('edit', [outside]);
        await evaluate(event);
        assert.equal(event.effect, 'ask');
        assert.match(event.message, /unresolved|outside project root/i);
        assert.match(event.message, /suggested scope: unresolved/);
      });

      await withEnv({ [OPENCODE_AUTO_TASK_ENV]: 'block' }, async () => {
        const event = realPermissionEvent('edit', ['../escape.txt']);
        await evaluate(event);
        assert.equal(event.effect, 'deny');
        assert.match(event.message, /auto-task \(block\)/);
      });

      const beforeDrafts = draftFiles(dir).length;
      await withEnv({ [OPENCODE_AUTO_TASK_ENV]: 'draft' }, async () => {
        const event = realPermissionEvent('edit', ['../escape.txt']);
        await evaluate(event);
        assert.equal(event.effect, 'deny');
        assert.match(event.message, /Draft could not be written|failing closed/i);
      });
      assert.equal(draftFiles(dir).length, beforeDrafts,
        'unresolved scope must not write a draft');
      assert.equal(listTasks(ctx).tasks.length, 0);
    } finally {
      cleanup(dir);
    }
  });

test('existing active task is unaffected and preexisting PLAN task is not mutated',
  async () => {
    const active = fixture({ activeTask: true });
    try {
      const registered = await withEnv({
        [OPENCODE_AUTO_TASK_ENV]: 'block',
        SCOPEGRAIN_BOOTSTRAP: 'off',
      }, async () => setupPlugin(active.dir, 'active'));
      const evaluate = registered.evaluate;
      await withEnv({ [OPENCODE_AUTO_TASK_ENV]: 'block' }, async () => {
        const inside = realPermissionEvent('edit', ['src/ok.txt']);
        await evaluate(inside);
        assert.equal(inside.effect, 'allow');
        assert.equal(inside.message, undefined);
        const outside = realPermissionEvent('edit', ['outside.txt']);
        await evaluate(outside);
        assert.equal(outside.effect, 'deny');
        assert.match(outside.message, /scopegrain gate/i);
        assert.doesNotMatch(outside.message, /auto-task/);
      });
      assert.equal(draftFiles(active.dir).length, 0);
      assert.equal(listTasks(active.ctx).tasks.length, 1);
    } finally {
      cleanup(active.dir);
    }

    const planOnly = fixture({ preexistingTask: true });
    try {
      const before = listTasks(planOnly.ctx).tasks;
      assert.equal(before.length, 1);
      assert.equal(before[0].state, 'PLAN');
      const registered = await withEnv({
        [OPENCODE_AUTO_TASK_ENV]: 'suggest',
        SCOPEGRAIN_BOOTSTRAP: 'off',
      }, async () => setupPlugin(planOnly.dir, 'plan-only'));
      const event = realPermissionEvent('edit', ['src/plan-only.txt']);
      await withEnv({ [OPENCODE_AUTO_TASK_ENV]: 'suggest' }, async () => {
        await registered.evaluate(event);
      });
      assert.equal(event.effect, 'ask');
      assert.match(event.message, /auto-task \(suggest\)/);
      const after = listTasks(planOnly.ctx).tasks;
      assert.equal(after.length, 1, 'no ghost task created');
      assert.equal(after[0].id, before[0].id);
      assert.equal(after[0].revision, before[0].revision);
      assert.equal(after[0].state, 'PLAN');
      assert.equal(draftFiles(planOnly.dir).length, 0);
    } finally {
      cleanup(planOnly.dir);
    }
  });

test('execute.before fallback fails closed with auto-task guidance', async () => {
  const { dir, ctx } = fixture();
  try {
    for (const mode of ['suggest', 'block', 'draft']) {
      const pluginPath = path.join(
        dir, '.opencode', 'plugins', 'scopegrain-gate.js');
      const plugin = (await import(
        `${pathToFileURL(pluginPath).href}?auto-task-fallback=${mode}`)).default;
      const registered = {};
      await withEnv({
        [OPENCODE_AUTO_TASK_ENV]: mode,
        SCOPEGRAIN_BOOTSTRAP: 'off',
      }, async () => {
        // No permission hook: the tool execute.before fallback registers.
        await plugin.setup({
          tool: {
            hook: async (name, fn) => { registered[name] = fn; },
          },
        });
        const before = registered['execute.before'];
        assert.equal(typeof before, 'function');
        // Reads are never blocked by the fallback.
        await before({ tool: 'read', input: { path: 'src/fb.txt' } });
        await assert.rejects(
          async () => before({
            tool: 'write', input: { file_path: 'src/fb.txt' },
          }),
          (error) => {
            assert.match(error.message, /auto-task|no active task/i);
            assert.match(error.message, /src[\\/]fb\.txt/);
            return true;
          });
        if (mode === 'draft') {
          assert.equal(draftFiles(dir).length, 1);
        }
      });
    }
    assert.equal(listTasks(ctx).tasks.length, 0);
  } finally {
    cleanup(dir);
  }
});

test('ES/EN docs document the auto-task modes, hooks and limits', () => {
  const read = (rel) => fs.readFileSync(
    new URL(`../${rel}`, import.meta.url), 'utf8');
  for (const [rel, notSandbox] of [
    ['docs/internal/opencode-native-auto-task-prototype.md',
      /no (es un )?sandbox|not a sandbox/i],
    ['docs/internal/en/opencode-native-auto-task-prototype.md',
      /not a sandbox/i],
  ]) {
    const text = read(rel);
    for (const expected of [
      'SCOPEGRAIN_AUTO_TASK', 'off', 'suggest', 'block', 'draft',
      'permission.evaluate', 'execute.before', 'session.hook("context"',
      'auto-task-drafts', 'no active task',
      OPENCODE_AUTO_TASK_MARKER,
    ]) {
      assert.ok(text.includes(expected), `${rel} omits ${expected}`);
    }
    assert.match(text, notSandbox, `${rel} must state the sandbox limit`);
    assert.match(text, /fail-closed/i, `${rel} must state fail-closed`);
    assert.match(text, /reversib/i, `${rel} must state reversibility`);
  }
  for (const rel of [
    'docs/opencode-quickstart.md', 'docs/en/opencode-quickstart.md',
  ]) {
    const text = read(rel);
    assert.ok(text.includes('SCOPEGRAIN_AUTO_TASK'),
      `${rel} omits SCOPEGRAIN_AUTO_TASK`);
  }
  for (const rel of ['docs/internal/README.md', 'docs/internal/en/README.md']) {
    const text = read(rel);
    assert.ok(text.includes('opencode-native-auto-task-prototype.md'),
      `${rel} must link the auto-task prototype doc`);
  }
});
