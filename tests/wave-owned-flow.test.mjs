// SPDX-License-Identifier: Apache-2.0
// Unified mutable-owned flow facade: one validated grant builds the four
// mutable stores (task, approval, session, workspace/areas) and every store
// keeps its own journal-backed CAS/proof behavior through that single path.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { describeApprovalTarget } from '../src/core/approvals.mjs';
import { prepareSpecification } from '../src/core/specifications.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  MUTABLE_OWNED_DOMAINS, OWNED_FLOW_INPUT, createOwnedFlowStores,
  normalizeOwnedFlowOptions, ownedFlowAreas, resolveOwnedFlowRoute,
} from '../src/core/owned-flow.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeJson,
} from './helpers.mjs';

const SPEC = {
  originalRequest: 'fixture request for owned flow',
  title: 'Flow spec',
  outcome: { statement: 'o', evidencePlan: 'e' },
  requirements: [{ id: 'R1', statement: 's',
    scenarios: [{ id: 'S1', given: 'g', when: 'w', then: 't' }] }],
  scope: ['src/x'], constraints: [], nonGoals: [], openQuestions: [],
  references: [],
};

function fixture() {
  const dir = makeTempDir('owned-flow');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }, { key: 'beta', name: 'Beta' }],
  });
  applyPlan(dir, [prepared.file]);
  const [a, b] = prepared.workspace.areas.map((area) => area.id);
  return { dir, ctx, a, b };
}

test('flow facade builds all four frozen stores under one validated grant', () => {
  const f = fixture();
  try {
    assert.deepEqual(
      MUTABLE_OWNED_DOMAINS.map((d) => d.domain),
      ['task', 'approval', 'session', 'workspace']);
    assert.deepEqual(ownedFlowAreas(f.ctx).sort(), [f.a, f.b].sort());
    const flow = createOwnedFlowStores(f.ctx, { areaIds: [f.a, f.b] });
    assert.equal(Object.isFrozen(flow), true);
    assert.deepEqual(Object.keys(flow).sort(),
      ['approval', 'areaIds', 'session', 'task', 'workspace']);
    for (const store of [flow.task, flow.approval, flow.session,
      flow.workspace]) {
      assert.equal(Object.isFrozen(store), true);
    }
    assert.deepEqual([...flow.areaIds], [f.a, f.b].sort());
  } finally { cleanup(f.dir); }
});

test('flow facade drives create/get/update across all four mutable domains', () => {
  const f = fixture();
  try {
    const flow = createOwnedFlowStores(f.ctx, { areaIds: [f.a, f.b] });
    const areaIds = [f.a, f.b];

    const task = flow.task.create({
      areaIds,
      task: { title: 'Flow task', contract: 'C',
        authorContext: 'flow-author', scope: ['src/x'] },
    });
    assert.equal(task.mode, 'applied');
    const taskId = task.record.id;
    assert.equal(flow.task.get(taskId).record.id, taskId);

    const spec = prepareSpecification(f.ctx, SPEC);
    applyPlan(f.dir, [spec.file]);
    const target = describeApprovalTarget(f.ctx,
      { kind: 'artifact', artifactKind: 'spec',
        id: spec.artifact.id }).target;
    const approval = flow.approval.create({ areaIds, target });
    assert.equal(approval.mode, 'applied');
    assert.equal(approval.record.status, 'pending');
    assert.equal(flow.approval.get(approval.record.id).record.id,
      approval.record.id);

    const session = flow.session.create({
      areaIds, session: { taskId, limit: 2 },
    });
    assert.equal(session.mode, 'applied');
    assert.equal(flow.session.get(session.record.id).record.taskId, taskId);

    const nextAreas = [
      { key: 'alpha', name: 'Alpha renamed' },
      { key: 'beta', name: 'Beta' },
    ];
    const preview = flow.workspace.prepare({
      areaIds, workspace: { areas: nextAreas },
    });
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.changed, true);
    const updated = flow.workspace.update({
      areaIds, workspace: { areas: nextAreas },
    });
    assert.equal(updated.mode, 'applied');
    assert.equal(updated.updateConfirmed, true);
    assert.equal(flow.workspace.get().record.revision, 1);
  } finally { cleanup(f.dir); }
});

test('flow routing is explicit opt-in; legacy is the default and never adopted', () => {
  assert.deepEqual(resolveOwnedFlowRoute(), {
    mode: 'legacy',
    reason: 'default-legacy-no-implicit-adoption',
    fix: 'pass --owned (CLI) / owned:true (MCP) to opt in for new records '
      + 'after workspace enrollment',
  });
  assert.equal(resolveOwnedFlowRoute({ owned: false }).mode, 'legacy');
  assert.deepEqual(resolveOwnedFlowRoute({ owned: true }), {
    mode: 'owned', reason: 'explicit-opt-in', requiresWorkspace: true,
  });
  for (const bad of [{ owned: 'yes' }, { extra: true }, null, []]) {
    assert.throws(() => resolveOwnedFlowRoute(bad),
      (e) => e.code === OWNED_FLOW_INPUT);
  }
});

test('flow options fail closed and an unenrolled workspace admits no store', () => {
  const f = fixture();
  try {
    for (const bad of [undefined, null, {}, { areaIds: [] },
      { areaIds: [f.a, f.a] }, { areaIds: ['not-a-uuid'] },
      { areaIds: [f.a], extra: 1 }]) {
      assert.throws(() => createOwnedFlowStores(f.ctx, bad),
        (e) => e.code === OWNED_FLOW_INPUT);
    }
    assert.throws(() => createOwnedFlowStores(f.ctx,
      { areaIds: [crypto.randomUUID()] }),
      (e) => e.code === 'SCOPE_DENIED');
    assert.deepEqual(normalizeOwnedFlowOptions({ areaIds: [f.b, f.a] }),
      { areaIds: [f.a, f.b].sort() });
  } finally { cleanup(f.dir); }

  const dir = makeTempDir('owned-flow-bare');
  try {
    writeJson(dir, '.scopegrain/config.json',
      createConfig(dir, VALID_ANSWERS, {}));
    const ctx = resolveContext({ project: dir });
    assert.equal(ownedFlowAreas(ctx), null);
    assert.throws(() => createOwnedFlowStores(ctx,
      { areaIds: [crypto.randomUUID()] }),
      (e) => e.code === 'WORKSPACE_NOT_FOUND'
        || e.code === 'SCOPE_DENIED');
  } finally { cleanup(dir); }
});
