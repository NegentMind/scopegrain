// SPDX-License-Identifier: Apache-2.0
// Explicit direct coverage for modules the static scan flagged as having
// no textual test reference: outcome-data, workflow-constraints and the
// view-worker lifecycle (workerData contract + structured error report).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { validateOutcomeData } from '../src/core/outcome-data.mjs';
import { schemaErrorsFor } from '../src/core/schema-contracts.mjs';
import {
  STALL_PROGRESS_TARGETS, consecutiveStallsFor, workflowConstraints,
} from '../src/core/workflow-constraints.mjs';
import {
  bootstrappedMiniCtx, cleanup,
} from './helpers.mjs';

const SHA = 'a'.repeat(64);
const UUID = '123e4567-e89b-42d3-a456-000000000001';

function validOutcomeData() {
  return {
    schemaVersion: 1,
    taskId: UUID,
    taskRevision: 2,
    taskDigest: SHA,
    specId: UUID,
    specDigest: SHA,
    designDigest: SHA,
    planDigest: null,
    verificationDigest: SHA,
  };
}

test('outcome-data accepts a valid V2 report and rejects malformed shapes', () => {
  const result = validateOutcomeData(validOutcomeData());
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.taskId, UUID);
  assert.equal(result.planDigest, null);
  const withPlan = validateOutcomeData({
    ...validOutcomeData(), planDigest: SHA,
  });
  assert.equal(withPlan.planDigest, SHA);

  assert.throws(() => validateOutcomeData(null),
    (e) => e.code === 'OUTCOME_DATA_MALFORMED');
  assert.throws(() => validateOutcomeData({ ...validOutcomeData(), extra: 1 }),
    (e) => e.code === 'OUTCOME_DATA_MALFORMED');
  assert.throws(() => validateOutcomeData({ ...validOutcomeData(), schemaVersion: 2 }),
    (e) => e.code === 'OUTCOME_DATA_MALFORMED');
  assert.throws(() => validateOutcomeData({ ...validOutcomeData(), taskId: 'nope' }),
    (e) => e.code === 'OUTCOME_DATA_MALFORMED');
  assert.throws(() => validateOutcomeData({ ...validOutcomeData(), taskRevision: -1 }),
    (e) => e.code === 'OUTCOME_DATA_MALFORMED');
  assert.throws(() => validateOutcomeData({ ...validOutcomeData(), specId: 'nope' }),
    (e) => e.code === 'OUTCOME_DATA_MALFORMED');
  assert.throws(() => validateOutcomeData({ ...validOutcomeData(), taskDigest: 'x' }),
    (e) => e.code === 'OUTCOME_DATA_MALFORMED');
  assert.throws(() => validateOutcomeData({ ...validOutcomeData(), planDigest: 'x' }),
    (e) => e.code === 'OUTCOME_DATA_MALFORMED');
  assert.throws(() => validateOutcomeData({
    ...validOutcomeData(), specDigest: 'x',
  }), (e) => e.code === 'OUTCOME_DATA_MALFORMED');
  assert.throws(() => validateOutcomeData({
    ...validOutcomeData(), designDigest: 'x',
  }), (e) => e.code === 'OUTCOME_DATA_MALFORMED');
});

test('outcome-data accepts explicit null formal bindings for light outcomes only as a complete set', () => {
  const light = {
    ...validOutcomeData(),
    specId: null, specDigest: null, designDigest: null, planDigest: null,
  };
  const result = validateOutcomeData(light);
  assert.equal(result.specId, null);
  assert.equal(result.specDigest, null);
  assert.equal(result.designDigest, null);
  assert.equal(result.planDigest, null);
  assert.deepEqual(schemaErrorsFor('outcome-data', light), []);
  assert.deepEqual(schemaErrorsFor('outcome-data', validOutcomeData()), []);
  for (const mixed of [
    { specId: null },
    { specDigest: null },
    { designDigest: null },
    { specId: null, specDigest: null, designDigest: SHA },
  ]) {
    assert.throws(() => validateOutcomeData({ ...validOutcomeData(), ...mixed }),
      (e) => e.code === 'OUTCOME_DATA_MALFORMED');
  }
});

test('workflow-constraints pins the authored policy block', () => {
  const c = workflowConstraints();
  assert.deepEqual(c.terminalDispositions, ['discarded', 'cancelled']);
  assert.equal(c.terminalDispositionTarget, 'ABANDON');
  assert.deepEqual(c.methodologyRevalidatedTargets, ['ACT', 'ACCEPT', 'CLOSE']);
  assert.equal(c.consecutiveStallThreshold, 2);
  assert.equal(c.specLockFromState, 'PLAN');
  assert.equal(c.specLockToState, 'ACT');
  assert.deepEqual(c.specLockRequiredSections, [
    'purpose', 'scope', 'acceptanceCriteria', 'risksDependencies',
    'verification',
  ]);
  assert.ok(STALL_PROGRESS_TARGETS.has('VERIFY'));
  assert.ok(STALL_PROGRESS_TARGETS.has('CLOSE'));
});

test('consecutiveStallsFor prefers the explicit field and derives from history', () => {
  assert.equal(consecutiveStallsFor({ consecutiveStalls: 3 }), 3);
  assert.equal(consecutiveStallsFor({}), 0);
  assert.equal(consecutiveStallsFor({
    history: [
      { event: 'transition', from: 'ACT', to: 'STALL' },
      { event: 'transition', from: 'STALL', to: 'STALL' },
      { event: 'review', from: 'STALL', to: 'STALL' },
    ],
  }), 2);
  assert.equal(consecutiveStallsFor({
    history: [
      { event: 'transition', from: 'ACT', to: 'STALL' },
      { event: 'transition', from: 'STALL', to: 'VERIFY' },
      { event: 'transition', from: 'VERIFY', to: 'STALL' },
      { event: 'transition', from: 'STALL', to: 'PLAN', stallClearance: true },
    ],
  }), 0);
  assert.equal(consecutiveStallsFor({
    history: [
      { event: 'transition', from: 'ACT', to: 'STALL' },
      { event: 'transition', from: 'STALL', to: 'STALL' },
      { event: 'transition', from: 'STALL', to: 'PLAN' },
    ],
  }), 2);
});

const WORKER_URL = new URL('../src/api/view-worker.mjs', import.meta.url);

function spawnViewWorker(options) {
  return new Worker(WORKER_URL, { workerData: { options } });
}

function firstWorkerMessage(worker) {
  return new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
  });
}

test('view-worker reports bound, serves health and closes its server on close', async () => {
  const { dir } = bootstrappedMiniCtx();
  const worker = spawnViewWorker({
    project: dir, config: '.scopegrain/config.json', port: 0,
    reloadMode: 'supervised',
  });
  try {
    const msg = await firstWorkerMessage(worker);
    assert.equal(msg.type, 'bound');
    assert.equal(typeof msg.port, 'number');
    assert.ok(msg.port > 0);
    const res = await fetch(`http://127.0.0.1:${msg.port}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.reloadMode, 'supervised');
    worker.postMessage({ type: 'close' });
    // The server socket must stop answering; the worker itself may stay
    // alive while its parentPort listener exists (view-reload terminates it
    // after its grace window), so assert the closed server, not self-exit.
    const deadline = Date.now() + 8000;
    let refused = false;
    while (Date.now() < deadline) {
      try {
        const probe = await fetch(`http://127.0.0.1:${msg.port}/api/health`);
        await probe.body?.cancel().catch(() => {});
      } catch {
        refused = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    assert.equal(refused, true, 'server still answered after close message');
  } finally {
    await worker.terminate().catch(() => {});
    cleanup(dir);
  }
});

test('view-worker reports setup errors with their code instead of throwing', async () => {
  const { dir } = bootstrappedMiniCtx();
  const worker = spawnViewWorker({
    project: dir, config: '.scopegrain/config.json', port: 0,
    host: '0.0.0.0',
  });
  try {
    const msg = await firstWorkerMessage(worker);
    assert.equal(msg.type, 'error');
    assert.equal(msg.code, 'INVALID_HOST');
    assert.match(msg.message, /loopback only/);
    worker.postMessage({ type: 'close' });
  } finally {
    await worker.terminate().catch(() => {});
    cleanup(dir);
  }
});
