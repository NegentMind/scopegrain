// SPDX-License-Identifier: Apache-2.0
// API approvals payload (BC-VI-002): the stored record has no top-level
// `answers`/`specId` — answers live in `history` (entry 0 is `created`).
// The list must report the real answered count and the detail must carry
// the full history plus the derived answers/answersCount, never a
// fabricated zero.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { prepareArtifact } from '../src/core/artifacts.mjs';
import { preparePlan } from '../src/core/plans.mjs';
import { prepareSpecification } from '../src/core/specifications.mjs';
import { createTask } from '../src/core/tasks.mjs';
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

function makeTargetApproval(ctx, dir, targetInput) {
  const { target } = describeApprovalTarget(ctx, targetInput);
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

test('approvals expose specId null for non-spec targets; list carries no history (338)', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    const task = createTask(ctx, {
      title: 'Task target', contract: 'C', authorContext: 'fixture',
      scope: ['src/a'],
    });
    const plan = preparePlan(ctx, {
      key: 'manual-plan', title: 'Plan target', authorContext: 'fixture',
      tasks: [{ key: 'a', title: 'A', contract: 'C', scope: ['src/a'] }],
    });
    applyPlan(dir, plan.files);
    const research = prepareArtifact(ctx, 'research',
      { title: 'Research', body: 'operator note' });
    applyPlan(dir, [research.file]);

    const taskApproval = makeTargetApproval(ctx, dir,
      { kind: 'task', id: task.id });
    const planApproval = makeTargetApproval(ctx, dir,
      { kind: 'plan', id: plan.plan.key });
    const researchApproval = makeTargetApproval(ctx, dir,
      { kind: 'artifact', artifactKind: 'research', id: research.artifact.id });
    const expected = [
      [taskApproval, 'task'],
      [planApproval, 'plan'],
      [researchApproval, 'artifact'],
    ];

    const list = await srv.get('/api/approvals');
    assert.equal(list.status, 200);
    for (const [approval, kind] of expected) {
      const row = list.body.approvals.find((x) => x.id === approval.id);
      assert.ok(row, `${kind} approval is listed`);
      assert.equal(row.target.kind, kind);
      // Non-spec targets declare specId null — never a fabricated id.
      assert.ok('specId' in row, `${kind} row declares specId`);
      assert.equal(row.specId, null);
      // List whitelist: summary rows carry no history (nor any other
      // detail-only field beyond the declared summary shape).
      assert.equal('history' in row, false);
      assert.deepEqual(Object.keys(row).sort(), [
        'answers', 'answersCount', 'createdAt', 'id', 'revision',
        'specId', 'status', 'target', 'updatedAt',
      ]);

      const detail = await srv.get(`/api/approvals/${approval.id}`);
      assert.equal(detail.status, 200);
      const rec = detail.body.approval;
      assert.ok('specId' in rec, `${kind} detail declares specId`);
      assert.equal(rec.specId, null);
      // Pending non-spec approvals invent no answers in the detail.
      assert.equal(rec.history.length, 1);
      assert.equal(rec.history[0].event, 'created');
      assert.deepEqual(rec.answers, []);
      assert.equal(rec.answersCount, 0);
    }
  } finally {
    await srv.close();
    cleanup(dir);
  }
});
