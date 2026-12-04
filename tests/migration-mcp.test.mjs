// SPDX-License-Identifier: Apache-2.0
// MCP coverage for governed migration tools: dry-run default, create-only
// apply and read-only inspection. Fixture evidence is synthetic declaration.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPlan } from '../src/core/bootstrap.mjs';
import {
  answerApproval, describeApprovalTarget, prepareApproval,
} from '../src/core/approvals.mjs';
import { prepareDesign, prepareSpecification } from '../src/core/specifications.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { assessment } from './methodology-fixtures.mjs';
import { bootstrappedMiniCtx, cleanup, exists } from './helpers.mjs';

const parsed = (res) => {
  assert.notEqual(res.isError, true, res.content?.[0]?.text);
  return JSON.parse(res.content[0].text);
};

function approveArtifact(f, artifactKind, id) {
  const desc = describeApprovalTarget(f.ctx, {
    kind: 'artifact', artifactKind, id,
  });
  const prepared = prepareApproval(f.ctx, { target: desc.target });
  applyPlan(f.dir, [prepared.file]);
  answerApproval(f.ctx, {
    id: prepared.approval.id,
    expectedRevision: 0,
    expectedTargetDigest: desc.target.digest,
    answer: 'approve',
    actor: 'fixture-owner',
    comment: 'fixture approval',
  });
}

async function fixture() {
  const f = bootstrappedMiniCtx();
  const workspace = prepareWorkspace(f.ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(f.dir, [workspace.file]);
  f.areaIds = workspace.workspace.areas.map((area) => area.id);
  const before = assessment({ uncertainty: 'unresolved', preferredRoute: 'sdd' });
  const after = assessment({ uncertainty: 'resolved', preferredRoute: 'sdd' });
  f.task = createTask(f.ctx, {
    title: 'Legacy MCP task', contract: 'Bind once.',
    authorContext: 'fixture-author', scope: ['src/a'], methodology: before,
    priority: null,
  });
  f.spec = prepareSpecification(f.ctx, {
    originalRequest: 'mcp migration fixture', title: 'Spec',
    outcome: { statement: 'outcome', evidencePlan: 'checks' },
    requirements: [{ id: 'R1', statement: 'requirement', scenarios: [{
      id: 'S1', given: 'pristine', when: 'migration', then: 'bound',
    }] }],
    scope: ['src/a'], openQuestions: [],
  });
  applyPlan(f.dir, [f.spec.file]);
  f.design = prepareDesign(f.ctx, {
    specId: f.spec.artifact.id, title: 'Design', body: 'design',
  });
  applyPlan(f.dir, [f.design.file]);
  approveArtifact(f, 'spec', f.spec.artifact.id);
  approveArtifact(f, 'design', f.design.artifact.id);
  f.input = {
    taskId: f.task.id,
    expectedTaskRevision: 0,
    specId: f.spec.artifact.id,
    designId: f.design.artifact.id,
    scenarioRefs: [{ requirementId: 'R1', scenarioId: 'S1' }],
    methodology: after,
    areaIds: f.areaIds,
    reason: 'MCP fixture migration.',
    references: ['src/a'],
  };
  const { z } = await import('zod');
  const { createMCPTools } = await import('../src/mcp/server.mjs');
  f.tools = new Map(createMCPTools(f.ctx, z).map((tool) => [tool.name, tool]));
  return f;
}

test('MCP migration tools preview/create/inspect with the same core validation', async () => {
  const f = await fixture();
  try {
    const create = f.tools.get('scopegrain_migration_create');
    const get = f.tools.get('scopegrain_migration_get');
    const apply = f.tools.get('scopegrain_migration_apply');
    assert.equal(create.config.annotations.readOnlyHint, false);
    assert.equal(apply.config.annotations.readOnlyHint, false);
    assert.equal(get.config.annotations.readOnlyHint, true);

    const dry = parsed(await create.handler({ input: f.input }));
    assert.equal(dry.mode, 'dry-run');
    assert.equal(dry.applied, false);
    assert.equal(dry.artifact.data.methodology.change, 'replace');
    assert.equal(exists(f.dir, dry.path), false);

    const created = parsed(await create.handler({ input: f.input, apply: true }));
    assert.equal(created.mode, 'applied');
    assert.equal(created.created, 1);
    assert.equal(exists(f.dir, created.path), true);

    const blocked = parsed(await get.handler({ id: created.artifact.id }));
    assert.equal(blocked.contract.valid, true);
    assert.equal(blocked.application.status, 'blocked');
    assert.equal(blocked.application.issues[0].code, 'MIGRATION_APPROVAL_REQUIRED');

    approveArtifact(f, 'migration', created.artifact.id);
    const shown = parsed(await get.handler({ id: created.artifact.id }));
    assert.equal(shown.application.status, 'pending');
    const applyDry = parsed(await apply.handler({
      id: created.artifact.id, expectedRevision: 0,
    }));
    assert.equal(applyDry.mode, 'dry-run');
    assert.equal(applyDry.plan.validation.migrationContract, 'valid');
  } finally {
    cleanup(f.dir);
  }
});
