// SPDX-License-Identifier: Apache-2.0
// Task 1d945e0f: persisted free-text payloads returned by task get/list,
// goal list/show and the context/catalog resources carry the dual-level
// untrusted-provenance mark (result _meta, content _meta, payload fields).
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { createTask } from '../src/core/tasks.mjs';
import { createGoal } from '../src/core/worklog.mjs';
import { createMCPServer, createMCPTools } from '../src/mcp/server.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { bootstrappedCtx, cleanup } from './helpers.mjs';

function assertToolMarked(res, source, label) {
  assert.equal(res.isError, undefined, label);
  assert.equal(res._meta?.['scopegrain/trust'], 'untrusted', label);
  assert.equal(res._meta?.['scopegrain/source'], source, label);
  assert.equal(
    res.content[0]._meta?.['scopegrain/trust'], 'untrusted', label);
  assert.equal(
    res.content[0]._meta?.['scopegrain/source'], source, label);
  const payload = JSON.parse(res.content[0].text);
  assert.equal(payload.trust, 'untrusted', label);
  assert.equal(payload.source, source, label);
  return payload;
}

test('get_task, list_tasks, goal_list and goal_show are untrusted-marked', async () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    const task = createTask(ctx, {
      title: 'Persisted title', contract: 'Persisted free text',
      authorContext: 'tests', scope: ['src/x'],
    });
    const goal = createGoal(ctx, {
      title: 'Goal title', notes: 'persisted notes',
    });
    const tools = new Map(createMCPTools(ctx, z).map((t) => [t.name, t]));

    const got = assertToolMarked(
      await tools.get('scopegrain_get_task').handler({ id: task.id }),
      'task', 'get_task');
    assert.equal(got.id, task.id);
    assert.equal(got.contract, 'Persisted free text');

    const listed = assertToolMarked(
      await tools.get('scopegrain_list_tasks').handler({}),
      'task', 'list_tasks');
    assert.ok(listed.tasks.some((t) => t.id === task.id));

    const goals = assertToolMarked(
      await tools.get('scopegrain_goal_list').handler({}),
      'goal', 'goal_list');
    assert.ok(goals.goals.some((g) => g.id === goal.id));

    const shown = assertToolMarked(
      await tools.get('scopegrain_goal_show').handler({ id: goal.id }),
      'goal', 'goal_show');
    assert.equal(shown.goal.id, goal.id);
  } finally { cleanup(dir); }
});

test('context and catalog MCP resources carry trust metadata and payload mark', async () => {
  const { dir, ctx } = bootstrappedCtx();
  const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
  applyPlan(dir, [ws.file]);
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const { server } = await createMCPServer({ project: dir });
  const client = new Client({ name: 'mcp-trust-test', version: '0.0.0' });
  try {
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
    for (const [uri, source] of [
      ['scopegrain://context', 'session-packet'],
      ['scopegrain://catalog', 'catalog'],
    ]) {
      const res = await client.readResource({ uri });
      assert.equal(res._meta?.['scopegrain/trust'], 'untrusted', uri);
      assert.equal(res._meta?.['scopegrain/source'], source, uri);
      const content = res.contents[0];
      assert.equal(content._meta?.['scopegrain/trust'], 'untrusted', uri);
      assert.equal(content._meta?.['scopegrain/source'], source, uri);
      const payload = JSON.parse(content.text);
      assert.equal(payload.trust, 'untrusted', uri);
      assert.equal(payload.source, source, uri);
    }
  } finally {
    try { await client.close(); } finally {
      try { await server.close(); } finally { cleanup(dir); }
    }
  }
});
