// SPDX-License-Identifier: Apache-2.0
// Ready-task ordering in the context packet: priority rank first, then
// oldest first, so the packet surfaces what the ACT gate would pick.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assembleContextPacket } from '../src/core/context-packet.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

const BASE = { contract: 'C', authorContext: 'a', scope: ['src/x'] };

test('ready tasks are ordered by priority then age', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
    applyPlan(dir, [ws.file]);
    const low = createTask(ctx, { ...BASE, title: 'Low', priority: 'p3' });
    const high = createTask(ctx, { ...BASE, title: 'High', priority: 'p0' });
    const mid = createTask(ctx, { ...BASE, title: 'Mid', priority: 'p1' });
    const none = createTask(ctx, { ...BASE, title: 'None' });
    const packet = await assembleContextPacket(ctx, {});
    const ids = packet.tasks.ready.map((t) => t.id);
    // p0 < p1 < p3 < unset priority
    assert.deepEqual(ids, [high.id, mid.id, low.id, none.id]);
  } finally { cleanup(dir); }
});
