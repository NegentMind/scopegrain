// SPDX-License-Identifier: Apache-2.0
// Minimum measurement frame at CLOSE (f1-progress-activity): the progress
// archive carries one ok/fail outcome per closed task plus the journaled
// verify-run ids backing its evidence, derived once for CLI and MCP.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendWorklog, closeProgressOutcome, readWorklog,
} from '../src/core/worklog.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

const RUN = '11111111-1111-4111-8111-111111111111';
const RUN2 = '22222222-2222-4222-8222-222222222222';
const TASK = '33333333-3333-4333-8333-333333333333';
const check = (over = {}) => ({
  command: 'npm test', cwd: '.', status: 'pass', evidence: 'x', ...over,
});
const ref = (runId) => ({
  runId, commandId: 'vc0', operationId: RUN2, eventId: RUN2,
  sourceHash: 'a'.repeat(64),
});

test('ok requires passing checks and an approving review', () => {
  assert.deepEqual(closeProgressOutcome({
    verification: { schemaVersion: 2, checks: [
      check({ verifyRun: ref(RUN) }), check({ verifyRun: ref(RUN2) }),
    ] },
    review: { verdict: 'approve' },
  }), { outcome: 'ok', verifyRuns: [RUN, RUN2] });
  assert.equal(closeProgressOutcome({
    verification: { checks: [check({ status: 'fail' })] },
    review: { verdict: 'approve' },
  }).outcome, 'fail');
  assert.equal(closeProgressOutcome({
    verification: { checks: [check()] },
    review: { verdict: 'changes-requested' },
  }).outcome, 'fail');
  assert.equal(closeProgressOutcome({}).outcome, 'fail');
});

test('legacy v1 evidence is ok but declares no verify runs', () => {
  assert.deepEqual(closeProgressOutcome({
    verification: { checks: [check()] }, review: { verdict: 'approve' },
  }), { outcome: 'ok', verifyRuns: [] });
});

test('the progress log accepts the frame fields and rejects invalid ones', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    appendWorklog(ctx, 'progress', {
      taskId: TASK, title: 't', result: 'approve', outcome: 'ok',
      verifyRuns: [RUN], summary: 's', domain: null,
    });
    const { entries } = readWorklog(ctx, 'progress');
    assert.equal(entries.at(-1).outcome, 'ok');
    assert.deepEqual(entries.at(-1).verifyRuns, [RUN]);
    assert.throws(() => appendWorklog(ctx, 'progress', {
      taskId: TASK, title: 't', outcome: 'maybe',
    }), (e) => e.code === 'INVALID_VALUE');
    assert.throws(() => appendWorklog(ctx, 'progress', {
      taskId: TASK, title: 't', verifyRuns: ['not-a-uuid'],
    }), (e) => e.code === 'INVALID_ID');
    assert.throws(() => appendWorklog(ctx, 'progress', {
      taskId: TASK, title: 't', verifyRuns: [RUN, RUN],
    }), (e) => e.code === 'INVALID_ID');
    // Legacy shape stays absent, never normalized to null.
    appendWorklog(ctx, 'progress', { taskId: TASK, title: 'legacy' });
    const last = readWorklog(ctx, 'progress').entries.at(-1);
    assert.equal('outcome' in last, false);
    assert.equal('verifyRuns' in last, false);
  } finally { cleanup(dir); }
});
