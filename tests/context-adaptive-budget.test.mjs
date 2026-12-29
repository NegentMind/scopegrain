// SPDX-License-Identifier: Apache-2.0
// Adaptive context-packet budget: an explicit tokenBudget trims the
// lowest-value payload and declares what it dropped; without it the packet
// keeps the default shape (the feature is strictly opt-in).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assembleContextPacket } from '../src/core/context-packet.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { appendWorklog } from '../src/core/worklog.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

function ctxWithWorkspace() {
  const { dir, ctx } = bootstrappedMiniCtx();
  const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
  applyPlan(dir, [ws.file]);
  return { dir, ctx };
}

test('no tokenBudget: packet carries no budget block (opt-in only)', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const packet = await assembleContextPacket(ctx, {});
    assert.equal(packet.budget, undefined);
  } finally { cleanup(dir); }
});

test('a generous tokenBudget stays within budget', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const packet = await assembleContextPacket(ctx, { tokenBudget: 10_000_000 });
    assert.equal(packet.budget.requestedTokens, 10_000_000);
    assert.equal(packet.budget.withinBudget, true);
  } finally { cleanup(dir); }
});

test('an impossible tokenBudget is reported, never hidden', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const packet = await assembleContextPacket(ctx, { tokenBudget: 1 });
    assert.equal(packet.budget.requestedTokens, 1);
    assert.equal(packet.budget.withinBudget, false);
  } finally { cleanup(dir); }
});

test('--explain registers provenance for the budget section', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const packet = await assembleContextPacket(ctx,
      { tokenBudget: 1, explain: true });
    const entry = packet.explain.sections.budget;
    assert.equal(entry.source, '--token-budget');
    assert.ok(Array.isArray(entry.notes) && entry.notes.length > 0);
  } finally { cleanup(dir); }
});

test('trimming the worklog tail keeps one entry and declares a summary', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const task = createTask(ctx, {
      contract: 'C', authorContext: 'a', scope: ['src/x'], title: 'T',
    });
    for (let i = 0; i < 6; i++) {
      appendWorklog(ctx, 'progress',
        { taskId: task.id, title: `e${i}`, summary: 's'.repeat(4000) });
    }
    const packet = await assembleContextPacket(ctx, { tokenBudget: 1 });
    const sec = packet.progress;
    assert.equal(sec.droppedForBudget, true);
    assert.equal(sec.entries.length, 1);
    assert.equal(sec.summary.read, 5); // readWorklog default tail
    assert.equal(sec.summary.kept, 1);
    assert.ok(sec.summary.lastAt);
  } finally { cleanup(dir); }
});
