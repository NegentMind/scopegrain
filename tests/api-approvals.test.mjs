// SPDX-License-Identifier: Apache-2.0
// API approvals payload (BC-VI-002): the stored record has no top-level
// `answers`/`specId` — answers live in `history` (entry 0 is `created`).
// The list must report the real answered count and the detail must carry
// the full history plus the derived answers/answersCount, never a
// fabricated zero.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { prepareSpecification } from '../src/core/specifications.mjs';
import {
  answerApproval, describeApprovalTarget, prepareApproval,
} from '../src/core/approvals.mjs';
import { createApiServer } from '../src/api/server.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

const CONFIG_REL = '.scopegrain/config.json';

function makeSpec(ctx, dir, title) {
  const p = prepareSpecification(ctx, {
    originalRequest: 'verbatim request for api approvals tests',
    title,
    outcome: { statement: 'o', evidencePlan: 'e' },
    requirements: [{ id: 'R1', statement: 's',
      scenarios: [{ id: 'S1', given: 'g', when: 'w', then: 't' }] }],
    scope: ['src/x'], openQuestions: [],
  });
  applyPlan(dir, [p.file]);
  return p.artifact;
}

function makeApproval(ctx, dir, specId) {
  const { target } = describeApprovalTarget(ctx,
    { kind: 'artifact', artifactKind: 'spec', id: specId });
  const p = prepareApproval(ctx, { target });
  applyPlan(dir, [p.file]);
  return p.approval;
}

async function serve(dir) {
  const api = createApiServer({
    project: dir, config: CONFIG_REL, port: 0,
  });
  const bound = await api.listen();
  const base = `http://${api.host}:${bound.port}`;
  return {
    get: async (rel) => {
      const res = await fetch(`${base}${rel}`);
      return { status: res.status, body: await res.json() };
    },
    close: () => api.close(),
  };
}

test('approvals list/detail expose real history answers, not fabricated zeros', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    const spec = makeSpec(ctx, dir, 'Answered spec');
    const pendingSpec = makeSpec(ctx, dir, 'Pending spec');
    const a = makeApproval(ctx, dir, spec.id);
    const pending = makeApproval(ctx, dir, pendingSpec.id);
    assert.equal(a.history.length, 1);

    answerApproval(ctx, {
      id: a.id, answer: 'approve', expectedRevision: 0,
      expectedTargetDigest: a.target.digest,
      actor: 'owner-ana', comment: 'looks good',
    });
    answerApproval(ctx, {
      id: a.id, answer: 'custom', expectedRevision: 1,
      expectedTargetDigest: a.target.digest,
      actor: 'owner-ana', comment: 'needs more detail',
    });

    const list = await srv.get('/api/approvals');
    assert.equal(list.status, 200);
    const row = list.body.approvals.find((x) => x.id === a.id);
    assert.ok(row, 'answered approval is listed');
    assert.equal(row.status, 'needs-clarification');
    assert.equal(row.revision, 2);
    assert.equal(row.answersCount, 2);
    assert.equal(row.answers, 2);
    // Derived honestly: the target is a spec artifact, so specId is its id.
    assert.equal(row.specId, spec.id);
    assert.equal(row.target.artifactKind, 'spec');

    const pendingRow = list.body.approvals.find((x) => x.id === pending.id);
    assert.ok(pendingRow, 'pending approval is listed');
    assert.equal(pendingRow.status, 'pending');
    assert.equal(pendingRow.answersCount, 0);
    assert.equal(pendingRow.answers, 0);

    const detail = await srv.get(`/api/approvals/${a.id}`);
    assert.equal(detail.status, 200);
    const rec = detail.body.approval;
    assert.equal(rec.history.length, 3);
    assert.equal(rec.history[0].event, 'created');
    assert.equal(rec.history[0].actor, null);
    assert.equal(rec.history[0].answer, null);
    assert.equal(rec.history[1].event, 'answered');
    assert.equal(rec.history[1].answer, 'approve');
    assert.equal(rec.history[1].actor, 'owner-ana');
    assert.equal(rec.history[1].comment, 'looks good');
    assert.equal(rec.history[1].status, 'approved');
    assert.equal(rec.history[2].answer, 'custom');
    assert.equal(rec.history[2].comment, 'needs more detail');
    assert.equal(rec.answersCount, 2);
    assert.equal(rec.answers.length, 2);
    assert.equal(rec.answers[0].actor, 'owner-ana');
    assert.equal(rec.answers[0].comment, 'looks good');
    assert.equal(rec.specId, spec.id);
    assert.equal(rec.target.digest, rec.id);
    assert.deepEqual(rec.scope.effects,
      ['permit-next-harness-gate-for-bound-content']);
    assert.deepEqual(rec.options.map((o) => o.id), ['approve', 'reject']);
    assert.ok(typeof rec.question === 'string' && rec.question.length > 0);
    assert.ok(typeof rec.notice === 'string' && rec.notice.length > 0);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});
