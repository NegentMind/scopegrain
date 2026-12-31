// SPDX-License-Identifier: Apache-2.0
// Active-task recovery wave (task ecb05991): a committed transition into a
// state that authorizes neither edit nor verify releases the persisted
// active-task pointer only when it still names that task, so the native gate
// can never deadlock on a stale REVIEW/ACCEPT pointer. Fail-closed behavior
// and the explicit recovery path remain intact.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import {
  ACTIVE_TASK_RELEASE_STATES, activeTaskRel, getActiveTask,
  releaseActiveTaskIfMatches, setActiveTask, stateReleasesActiveTask,
} from '../src/core/active.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { loadPolicy } from '../src/core/policy.mjs';
import {
  bootstrappedMiniCtx, cleanup, fakeIO, writeJson,
} from './helpers.mjs';

const BASE = {
  title: 'Active recovery', contract: 'C', authorContext: 'ctx-a',
  scope: ['src/x'],
};

function lastJson(io) {
  const stream = io.out.stdout.length > 0
    ? io.out.stdout : io.out.stderr;
  return JSON.parse(stream[stream.length - 1]);
}

async function cli(dir, args, expected = 0) {
  const io = fakeIO();
  const code = await run([...args, '--project', dir], io);
  assert.equal(code, expected, JSON.stringify(io.out));
  return { ...lastJson(io), _io: io };
}

function filePointer(ctx) {
  return getActiveTask(ctx, {}).task?.id ?? null;
}

function pointerAbs(dir) {
  return path.join(dir, '.scopegrain', 'active-task');
}

async function withCleanEnv(body) {
  const saved = process.env.SCOPEGRAIN_TASK;
  delete process.env.SCOPEGRAIN_TASK;
  try {
    return await body();
  } finally {
    if (saved === undefined) delete process.env.SCOPEGRAIN_TASK;
    else process.env.SCOPEGRAIN_TASK = saved;
  }
}

async function mcpTools(ctx) {
  const { z } = await import('zod');
  const { createMCPTools } = await import('../src/mcp/server.mjs');
  return new Map(createMCPTools(ctx, z).map((t) => [t.name, t]));
}

function mcpJson(res) {
  assert.notEqual(res.isError, true, res.content?.[0]?.text);
  return JSON.parse(res.content[0].text);
}

test('release states are exactly the states without edit or verify', () => {
  const actions = loadPolicy().actions;
  for (const [state, allowed] of Object.entries(actions)) {
    const authorizesGate = allowed.includes('edit') || allowed.includes('verify');
    assert.equal(stateReleasesActiveTask(state), !authorizesGate,
      `release policy mismatch for ${state}`);
  }
  assert.equal(ACTIVE_TASK_RELEASE_STATES.includes('REVIEW'), true);
  assert.equal(ACTIVE_TASK_RELEASE_STATES.includes('ACCEPT'), true);
  assert.equal(ACTIVE_TASK_RELEASE_STATES.includes('CLOSE'), true);
  assert.equal(stateReleasesActiveTask('ACT'), false);
  assert.equal(stateReleasesActiveTask('VERIFY'), false);
});

test('CLI fixture: REVIEW transition releases pointer; ACT re-arms; active switch is preserved', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  await withCleanEnv(async () => {
    try {
      const a = createTask(ctx, { ...BASE, title: 'Task A' });
      const b = createTask(ctx, { ...BASE, title: 'Task B' });

      // ACT arms the pointer; VERIFY keeps it (verify action is authorized).
      let out = await cli(dir, ['task', 'transition', a.id, 'ACT',
        '--revision', '0', '--apply']);
      assert.equal(out.activeTask, a.id);
      assert.equal(filePointer(ctx), a.id);

      out = await cli(dir, ['task', 'transition', a.id, 'VERIFY',
        '--revision', '1', '--apply']);
      assert.equal(filePointer(ctx), a.id);

      // EVALUATE authorizes neither edit nor verify: pointer released.
      out = await cli(dir, ['task', 'transition', a.id, 'EVALUATE',
        '--revision', '2', '--apply']);
      assert.equal(out.activeTask, null);
      assert.equal(filePointer(ctx), null);

      // Re-arm before REVIEW to prove the REVIEW edge itself releases it.
      await cli(dir, ['task', 'activate', a.id, '--apply']);
      assert.equal(filePointer(ctx), a.id);
      out = await cli(dir, ['task', 'transition', a.id, 'REVIEW',
        '--revision', '3', '--apply']);
      assert.equal(out.task.state, 'REVIEW');
      assert.equal(out.activeTask, null);
      assert.equal(filePointer(ctx), null);
      assert.equal(fs.existsSync(pointerAbs(dir)), false);

      // Returning to ACT re-arms the pointer (restore semantics).
      out = await cli(dir, ['task', 'transition', a.id, 'ACT',
        '--revision', '4', '--apply']);
      assert.equal(out.activeTask, a.id);
      assert.equal(filePointer(ctx), a.id);

      // Switch the active task to B, then move A through release states:
      // the release must match A only and must not clear B.
      await cli(dir, ['task', 'activate', b.id, '--apply']);
      assert.equal(filePointer(ctx), b.id);
      for (const [to, rev] of [
        ['VERIFY', '5'], ['EVALUATE', '6'], ['REVIEW', '7'],
      ]) {
        out = await cli(dir, ['task', 'transition', a.id, to,
          '--revision', rev, '--apply']);
        assert.equal(filePointer(ctx), b.id,
          `transition A -> ${to} must leave B active`);
        assert.equal(out.activeTask, undefined);
      }
      const activeOut = await cli(dir, ['task', 'active']);
      assert.equal(activeOut.task.id, b.id);
    } finally { cleanup(dir); }
  });
});

test('ACCEPT and CLOSE release the persisted pointer when it names the transitioning task', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  await withCleanEnv(async () => {
    try {
      const task = createTask(ctx, { ...BASE, title: 'Close me' });
      let out = await cli(dir, ['task', 'transition', task.id, 'ACT',
        '--revision', '0', '--apply']);
      assert.equal(filePointer(ctx), task.id);
      await cli(dir, ['task', 'transition', task.id, 'VERIFY',
        '--revision', '1', '--apply']);
      await cli(dir, ['task', 'transition', task.id, 'EVALUATE',
        '--revision', '2', '--apply']);
      await cli(dir, ['task', 'transition', task.id, 'REVIEW',
        '--revision', '3', '--apply']);

      const evidence = writeJson(dir, '.inputs/evidence.json', {
        verification: {
          checks: [{
            command: 'test', cwd: '.', status: 'pass', evidence: 'x',
          }],
        },
        review: {
          mode: 'fresh', reviewer: 'r', authorContext: 'ctx-a',
          reviewerContext: 'ctx-b', verdict: 'approve',
        },
      });

      await cli(dir, ['task', 'activate', task.id, '--apply']);
      assert.equal(filePointer(ctx), task.id);
      out = await cli(dir, ['task', 'transition', task.id, 'ACCEPT',
        '--revision', '4', '--evidence', evidence, '--apply']);
      assert.equal(out.task.state, 'ACCEPT');
      assert.equal(out.activeTask, null);
      assert.equal(filePointer(ctx), null);

      await cli(dir, ['task', 'activate', task.id, '--apply']);
      assert.equal(filePointer(ctx), task.id);
      out = await cli(dir, ['task', 'transition', task.id, 'CLOSE',
        '--revision', '5', '--apply']);
      assert.equal(out.task.state, 'CLOSE');
      assert.equal(out.activeTask, null);
      assert.equal(filePointer(ctx), null);
    } finally { cleanup(dir); }
  });
});

test('direct transitionTask and MCP transition share the release/re-arm policy', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  await withCleanEnv(async () => {
    try {
      const direct = createTask(ctx, { ...BASE, title: 'Direct core' });
      transitionTask(ctx, {
        id: direct.id, to: 'ACT', expectedRevision: 0,
      });
      setActiveTask(ctx, direct.id); // direct core release hook, explicit arm
      transitionTask(ctx, {
        id: direct.id, to: 'VERIFY', expectedRevision: 1,
      });
      transitionTask(ctx, {
        id: direct.id, to: 'EVALUATE', expectedRevision: 2,
      });
      setActiveTask(ctx, direct.id);
      transitionTask(ctx, {
        id: direct.id, to: 'REVIEW', expectedRevision: 3,
      });
      assert.equal(filePointer(ctx), null);

      const viaMcp = createTask(ctx, { ...BASE, title: 'MCP review' });
      const tools = await mcpTools(ctx);
      const call = (name, args) => tools.get(name).handler(args);
      let out = mcpJson(await call('scopegrain_task_transition', {
        taskId: viaMcp.id, to: 'ACT', expectedRevision: 0, apply: true,
      }));
      assert.equal(out.activeTask, viaMcp.id);
      assert.equal(filePointer(ctx), viaMcp.id);
      for (const [to, rev] of [
        ['VERIFY', 1], ['EVALUATE', 2],
      ]) {
        await call('scopegrain_task_transition', {
          taskId: viaMcp.id, to, expectedRevision: rev, apply: true,
        }).then(mcpJson);
      }
      setActiveTask(ctx, viaMcp.id);
      out = mcpJson(await call('scopegrain_task_transition', {
        taskId: viaMcp.id, to: 'REVIEW', expectedRevision: 3, apply: true,
      }));
      assert.equal(out.activeTask, null);
      assert.equal(filePointer(ctx), null);
      out = mcpJson(await call('scopegrain_task_transition', {
        taskId: viaMcp.id, to: 'ACT', expectedRevision: 4, apply: true,
      }));
      assert.equal(out.activeTask, viaMcp.id);
      assert.equal(filePointer(ctx), viaMcp.id);
    } finally { cleanup(dir); }
  });
});

test('stale REVIEW pointer stays fail-closed and MCP transition to ACT recovers', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  await withCleanEnv(async () => {
    try {
      const task = createTask(ctx, { ...BASE, title: 'Stuck review' });
      await cli(dir, ['task', 'transition', task.id, 'ACT',
        '--revision', '0', '--apply']);
      await cli(dir, ['task', 'transition', task.id, 'VERIFY',
        '--revision', '1', '--apply']);
      await cli(dir, ['task', 'transition', task.id, 'EVALUATE',
        '--revision', '2', '--apply']);
      await cli(dir, ['task', 'transition', task.id, 'REVIEW',
        '--revision', '3', '--apply']);

      // Simulate a legacy/manually-written pointer parked on REVIEW.
      setActiveTask(ctx, task.id);
      const denied = await cli(dir, ['task', 'gate', '-', 'edit'], 2);
      assert.equal(denied.decision, 'deny');
      assert.equal(denied.check.state, 'REVIEW');
      assert.equal(denied.check.action, 'edit');
      assert.equal(denied.check.allowed, false);

      // Explicit recovery through the ungated MCP lifecycle surface.
      const tools = await mcpTools(ctx);
      const recovered = mcpJson(await tools.get('scopegrain_task_transition')
        .handler({
          taskId: task.id, to: 'ACT', expectedRevision: 4, apply: true,
        }));
      assert.equal(recovered.task.state, 'ACT');
      assert.equal(recovered.activeTask, task.id);
      assert.equal(filePointer(ctx), task.id);
      const allowed = await cli(dir, ['task', 'gate', '-', 'edit']);
      assert.equal(allowed.decision, 'allow');
      assert.equal(allowed.check.id, task.id);
    } finally { cleanup(dir); }
  });
});

test('release inspects the file pointer only and never treats env as clearable', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const a = createTask(ctx, { ...BASE, title: 'File pointer' });
    const b = createTask(ctx, { ...BASE, title: 'Env pointer' });
    setActiveTask(ctx, a.id);
    // Env resolves to B, but the persisted path still names A.
    assert.equal(getActiveTask(ctx, { SCOPEGRAIN_TASK: b.id }).task.id, b.id);
    const released = releaseActiveTaskIfMatches(ctx, a.id);
    assert.equal(released.cleared, true);
    assert.equal(fs.existsSync(pointerAbs(dir)), false);
    // Clearing for B does not touch an unrelated file pointer.
    setActiveTask(ctx, a.id);
    assert.equal(releaseActiveTaskIfMatches(ctx, b.id).cleared, false);
    assert.equal(filePointer(ctx), a.id);
    assert.equal(getTask(ctx, a.id).state, 'PLAN');
    assert.equal(activeTaskRel(ctx), '.scopegrain/active-task');
  } finally { cleanup(dir); }
});
