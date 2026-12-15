// SPDX-License-Identifier: Apache-2.0
// Workflow-packet gate-coverage warning for command-execution expectations.
//
// Task 606 / ADR 0008 flipped the shipped declaration to
// `gateCoverage: "full"` (edit+exec where a hook surface is wired), so
// the canonical installs exercised here emit NO gate-coverage warning.
// The warning branch in workflows.mjs is unchanged: it still fires for
// legacy/absent declarations that fall back to the historical edit-class
// posture (GATE_COVERAGE_DEFAULT), but the shipped policy no longer
// takes that path, so these tests pin the shipped behavior instead of
// forcing a fixture policy the packet builder cannot inject.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWorkflowPacket } from '../src/core/workflows.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { bootstrappedCtx, cleanup } from './helpers.mjs';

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

test('shipped full gate coverage (606): pending verification command emits no shell warning', () => {
  const { dir, ctx } = fixture();
  try {
    const task = baseTask(ctx, {
      steps: [{ name: 'run focused tests', verify: 'node --test tests/x.test.mjs' }],
    });
    const packet = buildWorkflowPacket(ctx, {
      command: 'implement-task', taskId: task.id,
    });
    assert.deepEqual(gateWarnings(packet), []);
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

test('VERIFY lifecycle action implies command execution under shipped full coverage without warning', () => {
  const { dir, ctx } = fixture();
  try {
    const task = baseTask(ctx);
    transitionTask(ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
    transitionTask(ctx, { id: task.id, to: 'VERIFY', expectedRevision: 1 });
    const packet = buildWorkflowPacket(ctx, {
      command: 'implement-task', taskId: task.id,
    });
    assert.ok(packet.allowedActions.includes('verify'));
    assert.deepEqual(gateWarnings(packet), []);
  } finally { cleanup(dir); }
});

test('verify-work workflow under shipped full coverage emits no gate-coverage warning even without a task', () => {
  const { dir, ctx } = fixture();
  try {
    const packet = buildWorkflowPacket(ctx, { command: 'verify-work' });
    assert.deepEqual(gateWarnings(packet), []);
  } finally { cleanup(dir); }
});
