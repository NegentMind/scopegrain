// SPDX-License-Identifier: Apache-2.0
// Task 97e0e148: compact CLI `task list` (summary/filters/fields) and
// bounded MCP `list_tasks` (lower limit cap, filters, summary rows,
// hard serialized byte ceiling, detail via get_task).
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { run } from '../src/cli.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import {
  MCP_LIST_TASKS_MAX_BYTES, MCP_LIST_TASKS_MAX_LIMIT, createMCPTools,
} from '../src/mcp/server.mjs';
import {
  bootstrappedCtx, cleanup, fakeIO,
} from './helpers.mjs';

const lastJson = (io) => JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
const callData = (res) => {
  assert.notEqual(res.isError, true, res.content?.[0]?.text);
  return JSON.parse(res.content[0].text);
};
const SUMMARY_KEYS = ['id', 'priority', 'state', 'title', 'updatedAt'];

function seed(ctx, count = 6) {
  const made = [];
  for (let i = 0; i < count; i++) {
    const task = createTask(ctx, {
      title: `Task ${i}`,
      contract: `Contract ${i}`,
      authorContext: 'tests',
      scope: ['src/x'],
      priority: i % 3 === 0 ? 'p1' : 'p2',
      backlog: i % 2 === 0 ? 'core' : 'ops',
    });
    if (i % 2 !== 0) {
      transitionTask(ctx, {
        id: task.id, to: 'ACT', expectedRevision: 0,
      });
    }
    made.push(task);
  }
  return made;
}

test('CLI task list defaults to summary on non-TTY and keeps full records on TTY or --fields tasks', async () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    seed(ctx);
    // Declared surface contract: non-TTY defaults to bounded summary rows.
    const compact = fakeIO();
    assert.equal(await run(['task', 'list', '--project', dir], compact), 0);
    const compactOut = lastJson(compact);
    assert.equal(compactOut.summary, true);
    assert.equal(compactOut.tasks.length, 6);
    for (const row of compactOut.tasks) {
      assert.deepEqual(Object.keys(row).sort(), SUMMARY_KEYS);
    }
    // A TTY without --summary keeps full records for interactive inspection.
    const full = fakeIO({ tty: true });
    assert.equal(await run(['task', 'list', '--project', dir], full), 0);
    const fullOut = lastJson(full);
    assert.equal(fullOut.summary, undefined);
    assert.equal(typeof fullOut.tasks[0].contract, 'string');
    assert.ok(fullOut.tasks[0].notes !== undefined);
    assert.equal(typeof fullOut.tasks[0].revision, 'number');
    assert.ok(Array.isArray(fullOut.tasks[0].scope));
    // Asking for the tasks field explicitly keeps full records on non-TTY.
    const fieldsFull = fakeIO();
    assert.equal(await run(
      ['task', 'list', '--project', dir, '--fields', 'tasks'], fieldsFull), 0);
    const fieldsOut = lastJson(fieldsFull);
    assert.equal(fieldsOut.summary, undefined);
    assert.equal(typeof fieldsOut.tasks[0].contract, 'string');
    // --summary forces compact rows on non-TTY and TTY alike.
    for (const io of [fakeIO(), fakeIO({ tty: true })]) {
      assert.equal(await run(
        ['task', 'list', '--project', dir, '--summary'], io), 0);
      const summary = lastJson(io);
      assert.equal(summary.summary, true);
      assert.equal(summary.tasks.length, 6);
      for (const row of summary.tasks) {
        assert.deepEqual(Object.keys(row).sort(), SUMMARY_KEYS);
      }
    }
  } finally { cleanup(dir); }
});

test('CLI task list filters by state, priority and backlog before paging', async () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    seed(ctx);
    const byState = fakeIO();
    assert.equal(await run(
      ['task', 'list', '--project', dir, '--state', 'PLAN'], byState), 0);
    const plan = lastJson(byState);
    assert.equal(plan.tasks.length, 3);
    assert.ok(plan.tasks.every((t) => t.state === 'PLAN'));
    const byPriority = fakeIO();
    assert.equal(await run(
      ['task', 'list', '--project', dir, '--priority', 'p1'], byPriority), 0);
    const p1 = lastJson(byPriority);
    assert.equal(p1.tasks.length, 2);
    assert.ok(p1.tasks.every((t) => t.priority === 'p1'));
    const byBacklog = fakeIO();
    assert.equal(await run(
      ['task', 'list', '--project', dir, '--backlog', 'ops'], byBacklog), 0);
    const ops = lastJson(byBacklog);
    assert.equal(ops.tasks.length, 3);
    // Pagination total counts the post-filter listing.
    const page = fakeIO();
    assert.equal(await run(
      ['task', 'list', '--project', dir, '--state', 'PLAN',
        '--limit', '2', '--summary'], page), 0);
    const paged = lastJson(page);
    assert.equal(paged.tasks.length, 2);
    assert.equal(paged.total, 3);
    assert.equal(paged.returned, 2);
    assert.equal(paged.nextCursor, '2');
    // --fields projects top-level keys of the result.
    const projected = fakeIO();
    assert.equal(await run(
      ['task', 'list', '--project', dir, '--fields', 'tasks'], projected), 0);
    assert.deepEqual(Object.keys(lastJson(projected)), ['tasks']);
    // Bad filter values fail closed as usage errors.
    for (const args of [
      ['--state', 'NOPE'],
      ['--priority', 'p9'],
    ]) {
      const bad = fakeIO();
      assert.equal(await run(
        ['task', 'list', '--project', dir, ...args], bad), 2, args.join(' '));
      assert.equal(
        JSON.parse(bad.out.stderr[0]).error.code, 'INVALID_ARGS');
    }
  } finally { cleanup(dir); }
});

test('CLI task list payload stays compact for large archives', async () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    for (let i = 0; i < 120; i++) {
      createTask(ctx, {
        title: `Long-task-${i}-${'x'.repeat(80)}`,
        contract: `Detailed contract ${i} ${'y'.repeat(400)}`,
        authorContext: 'tests',
        scope: ['src/x'],
      });
    }
    // Default non-TTY listing (summary rows) is the bounded default; a TTY
    // without --summary keeps full records for comparison.
    const compact = fakeIO();
    assert.equal(await run(['task', 'list', '--project', dir], compact), 0);
    const full = fakeIO({ tty: true });
    assert.equal(await run(['task', 'list', '--project', dir], full), 0);
    const compactBytes = Buffer.byteLength(compact.out.stdout.at(-1), 'utf8');
    const fullBytes = Buffer.byteLength(full.out.stdout.at(-1), 'utf8');
    assert.ok(compactBytes < 100 * 1024,
      `summary listing exceeded 100KB: ${compactBytes}`);
    assert.ok(compactBytes < fullBytes / 2,
      `summary ${compactBytes} not materially smaller than full ${fullBytes}`);
  } finally { cleanup(dir); }
});

test('MCP list_tasks returns summary rows, filters and detail via get_task', async () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    seed(ctx);
    const tools = new Map(
      createMCPTools(ctx, z).map((t) => [t.name, t]));
    const list = tools.get('scopegrain_list_tasks');
    const all = callData(await list.handler({}));
    assert.equal(all.summary, true);
    assert.equal(all.tasks.length, 6);
    for (const row of all.tasks) {
      assert.deepEqual(Object.keys(row).sort(), SUMMARY_KEYS);
    }
    const filtered = callData(await list.handler({ state: 'PLAN' }));
    assert.equal(filtered.tasks.length, 3);
    assert.ok(filtered.tasks.every((t) => t.state === 'PLAN'));
    const single = filtered.tasks[0];
    const detail = callData(
      await tools.get('scopegrain_get_task').handler({ id: single.id }));
    assert.equal(typeof detail.contract, 'string');
    assert.equal(detail.id, single.id);
    const full = callData(await list.handler({ summary: false, limit: 2 }));
    assert.equal(full.summary, false);
    assert.equal(typeof full.tasks[0].contract, 'string');
    const byPriority = callData(await list.handler({ priority: 'p1' }));
    assert.ok(byPriority.tasks.every((t) => t.priority === 'p1'));
    const byBacklog = callData(await list.handler({ backlog: 'ops' }));
    assert.ok(byBacklog.tasks.length >= 1);
    await assert.rejects(async () => {
      const bad = await list.handler({ state: 'NOPE' });
      if (bad.isError) {
        const p = JSON.parse(bad.content[0].text).error;
        throw Object.assign(new Error(p.message), { code: p.code });
      }
    }, (e) => e.code === 'INVALID_ARGS');
  } finally { cleanup(dir); }
});

test('MCP list_tasks lowers the limit cap and never exceeds the byte ceiling', async () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    assert.ok(MCP_LIST_TASKS_MAX_LIMIT <= 200);
    for (let i = 0; i < 120; i++) {
      createTask(ctx, {
        title: `T${i}-${'q'.repeat(1200)}`,
        contract: 'C', authorContext: 'tests', scope: ['src/x'],
      });
    }
    const list = createMCPTools(ctx, z)
      .find((t) => t.name === 'scopegrain_list_tasks');
    const over = await list.handler({ limit: 1000 });
    assert.equal(over.isError, true);
    assert.equal(JSON.parse(over.content[0].text).error.code, 'INVALID_ARGS');
    const res = await list.handler({ limit: MCP_LIST_TASKS_MAX_LIMIT });
    assert.notEqual(res.isError, true);
    const bytes = Buffer.byteLength(res.content[0].text, 'utf8');
    assert.ok(bytes <= MCP_LIST_TASKS_MAX_BYTES,
      `list_tasks wire payload ${bytes} exceeds ${MCP_LIST_TASKS_MAX_BYTES}`);
    const page = JSON.parse(res.content[0].text);
    assert.ok(Array.isArray(page.tasks));
    assert.ok(page.tasks.length > 0);
    assert.ok(page.tasks.length < 120, 'byte cap must trim the page');
    assert.ok(page.nextCursor !== null,
      'trimmed page must expose a continuation cursor');
    // The continuation cursor resumes after exactly the returned rows.
    const next = callData(await list.handler({
      limit: 1, cursor: page.nextCursor,
    }));
    assert.equal(next.tasks.length, 1);
    assert.notEqual(next.tasks[0].id, page.tasks.at(-1).id);
  } finally { cleanup(dir); }
});
