// SPDX-License-Identifier: Apache-2.0
// Cursor pagination on the listing tools: page size, nextCursor chaining,
// and fail-closed invalid cursors. Handlers return the MCP envelope, so the
// payload is read from content[0].text and errors surface as isError.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { createMCPTools } from '../src/mcp/server.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { createGoal } from '../src/core/worklog.mjs';
import { bootstrappedCtx, cleanup } from './helpers.mjs';

const BASE = { contract: 'C', authorContext: 'a', scope: ['src/x'] };
const tool = (tools, name) => tools.find((t) => t.name === name);
const data = (res) => JSON.parse(res.content[0].text);

test('list_tasks pages with nextCursor and rejects an invalid cursor', async () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    for (let i = 0; i < 5; i++) createTask(ctx, { ...BASE, title: `T${i}` });
    const list = tool(createMCPTools(ctx, z), 'scopegrain_list_tasks');
    const p1 = data(await list.handler({ limit: 2 }));
    assert.equal(p1.tasks.length, 2);
    assert.equal(p1.nextCursor, '2');
    const p2 = data(await list.handler({ limit: 2, cursor: p1.nextCursor }));
    assert.equal(p2.tasks.length, 2);
    assert.equal(p2.nextCursor, '4');
    assert.notEqual(p2.tasks[0].id, p1.tasks[0].id);
    const p3 = data(await list.handler({ limit: 2, cursor: p2.nextCursor }));
    assert.equal(p3.tasks.length, 1);
    assert.equal(p3.nextCursor, null);
    const bad = await list.handler({ cursor: 'abc' });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /INVALID_ARGS/);
    const zero = await list.handler({ limit: 0 });
    assert.equal(zero.isError, true);
  } finally { cleanup(dir); }
});

test('catalog_list pages entries and keeps aliases', async () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    const list = tool(createMCPTools(ctx, z), 'scopegrain_catalog_list');
    const p1 = data(await list.handler({ limit: 5 }));
    assert.equal(p1.entries.length, 5);
    assert.equal(p1.nextCursor, '5');
    assert.ok(Array.isArray(p1.aliases));
    const p2 = data(await list.handler({ limit: 5, cursor: p1.nextCursor }));
    assert.equal(p2.entries.length, 5);
    assert.notEqual(p2.entries[0].id, p1.entries[0].id);
  } finally { cleanup(dir); }
});

test('goal_list pages goals', async () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    for (let i = 0; i < 3; i++) createGoal(ctx, { title: `G${i}` });
    const list = tool(createMCPTools(ctx, z), 'scopegrain_goal_list');
    const p1 = data(await list.handler({ limit: 2 }));
    assert.equal(p1.goals.length, 2);
    assert.equal(p1.nextCursor, '2');
    const p2 = data(await list.handler({ limit: 2, cursor: p1.nextCursor }));
    assert.equal(p2.goals.length, 1);
    assert.equal(p2.nextCursor, null);
  } finally { cleanup(dir); }
});
