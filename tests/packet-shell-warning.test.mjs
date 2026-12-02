// SPDX-License-Identifier: Apache-2.0
// Workflow-packet gate-coverage warning for command-execution expectations.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWorkflowPacket } from '../src/core/workflows.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { bootstrappedCtx, cleanup } from './helpers.mjs';

const GATE_WARNING = 'gate-coverage: shell execution is not intercepted;'
  + ' commands run outside the edit-class gate';
const gateWarnings = (packet) =>
  packet.warnings.filter((w) => w.startsWith('gate-coverage:'));

function fixture() {
  const { dir, ctx } = bootstrappedCtx();
  return { dir, ctx };
}

function baseTask(ctx, extra = {}) {
  return createTask(ctx, {
    title: 'T', contract: 'C', authorContext: 'tests', scope: [],
    ...extra,
  });
}

test('task with a pending verification command carries the gate-coverage warning', () => {
  const { dir, ctx } = fixture();
  try {
    const task = baseTask(ctx, {
      steps: [{ name: 'run focused tests', verify: 'node --test tests/x.test.mjs' }],
    });
    const packet = buildWorkflowPacket(ctx, {
      command: 'implement-task', taskId: task.id,
    });
    assert.deepEqual(gateWarnings(packet), [GATE_WARNING]);
  } finally { cleanup(dir); }
});

test('task without shell execution expectation omits the gate-coverage warning', () => {
  const { dir, ctx } = fixture();
  try {
    const task = baseTask(ctx);
    const packet = buildWorkflowPacket(ctx, {
      command: 'implement-task', taskId: task.id,
    });
    assert.deepEqual(gateWarnings(packet), []);
  } finally { cleanup(dir); }
});

test('VERIFY lifecycle action implies command execution and uses stable warning text', () => {
  const { dir, ctx } = fixture();
  try {
    const task = baseTask(ctx);
    transitionTask(ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
    transitionTask(ctx, { id: task.id, to: 'VERIFY', expectedRevision: 1 });
    const packet = buildWorkflowPacket(ctx, {
      command: 'implement-task', taskId: task.id,
    });
    assert.ok(packet.allowedActions.includes('verify'));
    assert.deepEqual(gateWarnings(packet), [GATE_WARNING]);
    assert.ok(GATE_WARNING.startsWith('gate-coverage:'));
    assert.ok(GATE_WARNING.includes('edit-class gate'));
  } finally { cleanup(dir); }
});

test('verify-work workflow declares the same coverage limit even without a task', () => {
  const { dir, ctx } = fixture();
  try {
    const packet = buildWorkflowPacket(ctx, { command: 'verify-work' });
    assert.deepEqual(gateWarnings(packet), [GATE_WARNING]);
  } finally { cleanup(dir); }
});
