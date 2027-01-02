// SPDX-License-Identifier: Apache-2.0
// MCP real-flow parity (finding C-03): an MCP-only session must be able to
// drive task authorization, verification, approvals, checklists, links,
// typed/owned artifact creation and goal rollup without a shell fallback.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  createMCPTools, MCP_PARITY_CLI_ONLY, mcpParityForProfile,
} from '../src/mcp/server.mjs';
import { COMMAND_SPECS } from '../src/cli/surface.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { RELATION_KINDS, taskFilePath } from '../src/core/tasks.mjs';
import { getApproval } from '../src/core/approvals.mjs';
import { assembleContextPacket } from '../src/core/context-packet.mjs';
import { seedState } from './methodology-fixtures.mjs';
import {
  VALID_ANSWERS, bootstrappedMiniCtx, cleanup, writeJson,
} from './helpers.mjs';

const assessment = (authorization = {
  status: 'authorized', actor: 'owner', reference: 'test',
}) => ({
  schemaVersion: 1, request: 'MCP parity flow', intent: 'change',
  authorization,
  understanding: 'sufficient', uncertainty: 'resolved', risk: 'contained',
  riskCategories: [], continuity: 'diff-sufficient',
  evidence: ['test fixture'], preferredRoute: 'auto',
});

const missingAssessment = () => assessment(
  { status: 'missing', actor: null, reference: null });

function parsed(result) {
  assert.notEqual(result.isError, true, JSON.stringify(result));
  return JSON.parse(result.content[0].text);
}

function errorCode(result) {
  assert.equal(result.isError, true, JSON.stringify(result));
  return JSON.parse(result.content[0].text).error.code;
}

function toolMap(ctx, options) {
  return new Map(createMCPTools(ctx, z, options).map((t) => [t.name, t]));
}

test('MCP-only flow: task authorize/reassess, verify, approvals, checklist, links and goal show', async () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    const tools = toolMap(ctx, { profile: 'full' });
    const call = (name, args = {}) => tools.get(name).handler(args);

    // Task creation through MCP (dry-run then apply).
    const createArgs = {
      title: 'MCP parity task', contract: 'C', authorContext: 'mcp',
      scope: ['src'], methodology: missingAssessment(),
    };
    const createDry = parsed(await call('scopegrain_task_create', createArgs));
    assert.equal(createDry.mode, 'dry-run');
    const created = parsed(await call('scopegrain_task_create', {
      ...createArgs, apply: true,
    }));
    assert.equal(created.mode, 'applied');
    const taskId = created.task.id;
    const taskFile = taskFilePath(ctx, taskId);

    // Reassess methodology: dry-run writes nothing, apply commits CAS.
    const beforeReassess = fs.readFileSync(taskFile);
    const reassessArgs = {
      id: taskId, expectedRevision: created.task.revision,
      methodology: missingAssessment(),
    };
    const reassessDry = parsed(await call(
      'scopegrain_task_reassess', reassessArgs));
    assert.equal(reassessDry.mode, 'dry-run');
    assert.equal(reassessDry.applied, false);
    assert.ok(fs.readFileSync(taskFile).equals(beforeReassess));
    const reassessed = parsed(await call('scopegrain_task_reassess', {
      ...reassessArgs, apply: true,
    }));
    assert.equal(reassessed.mode, 'applied');
    assert.equal(reassessed.task.revision, 1);
    const staleReassess = await call('scopegrain_task_reassess', {
      ...reassessArgs, apply: true,
    });
    assert.equal(errorCode(staleReassess), 'REVISION_MISMATCH');

    // Authorize the missing assessment: dry-run previews, apply commits.
    const authArgs = {
      id: taskId, expectedRevision: reassessed.task.revision,
      actor: 'owner', reference: 'owner confirmed',
    };
    const authDry = parsed(await call('scopegrain_task_authorize', authArgs));
    assert.equal(authDry.mode, 'dry-run');
    assert.equal(authDry.task.methodology.authorization.status, 'authorized');
    const authorized = parsed(await call('scopegrain_task_authorize', {
      ...authArgs, apply: true,
    }));
    assert.equal(authorized.mode, 'applied');
    assert.equal(authorized.task.methodology.authorization.status, 'authorized');

    // Transition to ACT through the existing MCP tool.
    const act = parsed(await call('scopegrain_task_transition', {
      taskId, to: 'ACT', expectedRevision: authorized.task.revision,
      apply: true,
    }));
    assert.equal(act.task.state, 'ACT');
    assert.equal(act.applied, true);

    // Verification: unapproved run fails typed; add/approve/run work.
    const verifyList0 = parsed(await call('scopegrain_verify_list'));
    assert.deepEqual(verifyList0.commands, []);
    const addDry = parsed(await call('scopegrain_verify_add', {
      command: 'node --version',
    }));
    assert.equal(addDry.mode, 'dry-run');
    assert.equal(addDry.applied, false);
    assert.equal(parsed(await call('scopegrain_verify_list')).commands.length, 0);
    const added = parsed(await call('scopegrain_verify_add', {
      command: 'node --version', apply: true,
    }));
    assert.equal(added.mode, 'applied');
    assert.equal(added.applied, true);
    assert.equal(added.record.approved, false);
    const commandId = added.record.id;
    const unapproved = await call('scopegrain_verify_run', { id: commandId });
    assert.equal(errorCode(unapproved), 'VERIFY_COMMAND_NOT_APPROVED');
    const badAdd = await call('scopegrain_verify_add', {
      command: 'node --version | cat',
    });
    assert.equal(errorCode(badAdd), 'INVALID_VERIFY_COMMAND');
    const approveDry = parsed(await call('scopegrain_verify_approve', {
      id: commandId,
    }));
    assert.equal(approveDry.mode, 'dry-run');
    assert.equal(approveDry.record.approved, true);
    assert.equal(parsed(await call('scopegrain_verify_list'))
      .commands[0].approved, false);
    const approved = parsed(await call('scopegrain_verify_approve', {
      id: commandId, apply: true,
    }));
    assert.equal(approved.mode, 'applied');
    assert.equal(approved.record.approved, true);
    const badRun = await call('scopegrain_verify_run', {
      id: commandId, expectExit: 999,
    });
    assert.equal(errorCode(badRun), 'INVALID_VALUE');
    const run = parsed(await call('scopegrain_verify_run', {
      id: commandId, timeoutMs: 30000, expectExit: 0,
      expectStdout: 'v',
    }));
    assert.equal(run.status, 'exit');
    assert.equal(run.code, 0);
    assert.equal(run.asserts.passed, true);

    // Approval target/create/answer, single plus batch preview.
    const target = parsed(await call('scopegrain_approval_target', {
      kind: 'task', id: taskId,
    }));
    assert.equal(target.target.kind, 'task');
    assert.match(target.target.digest, /^[0-9a-f]{64}$/);
    const approvalInput = { target: target.target };
    const approvalDry = parsed(await call('scopegrain_approval_create', {
      input: approvalInput,
    }));
    assert.equal(approvalDry.mode, 'dry-run');
    assert.equal(approvalDry.approval.status, 'pending');
    const approval = parsed(await call('scopegrain_approval_create', {
      input: approvalInput, apply: true,
    }));
    assert.equal(approval.mode, 'applied');
    const approvalId = approval.approval.id;
    const batchDry = parsed(await call('scopegrain_approval_answer', {
      input: {
        match: { kind: 'task', status: 'pending' }, answer: 'approve',
        actor: 'owner',
      },
    }));
    assert.equal(batchDry.mode, 'dry-run');
    assert.ok(Array.isArray(batchDry.batch.items));
    const staleAnswer = await call('scopegrain_approval_answer', {
      input: {
        id: approvalId, expectedRevision: 99,
        expectedTargetDigest: target.target.digest, answer: 'approve',
        actor: 'owner',
      },
    });
    assert.equal(errorCode(staleAnswer), 'REVISION_MISMATCH');
    const answerDry = parsed(await call('scopegrain_approval_answer', {
      input: {
        id: approvalId, expectedRevision: 0,
        expectedTargetDigest: target.target.digest, answer: 'approve',
        actor: 'owner',
      },
    }));
    assert.equal(answerDry.mode, 'dry-run');
    assert.equal(answerDry.approval.status, 'approved');
    assert.equal(parsed(await call('scopegrain_approval_get', {
      id: approvalId,
    })).status, 'pending');
    const answered = parsed(await call('scopegrain_approval_answer', {
      input: {
        id: approvalId, expectedRevision: 0,
        expectedTargetDigest: target.target.digest, answer: 'approve',
        actor: 'owner',
      },
      apply: true,
    }));
    assert.equal(answered.mode, 'applied');
    assert.equal(answered.approval.status, 'approved');
    assert.equal(answered.approval.revision, 1);

    // Checklists: create preview/apply, get/list, mark preview/apply + errors.
    const checklistDry = parsed(await call('scopegrain_checklist_create', {
      taskId, title: 'Reviewer checklist', items: [
        { text: 'check one' }, { text: 'check two' },
      ],
    }));
    assert.equal(checklistDry.mode, 'dry-run');
    assert.equal(parsed(await call('scopegrain_checklist_list', { taskId }))
      .checklists.length, 0);
    const checklistCreated = parsed(await call('scopegrain_checklist_create', {
      taskId, title: 'Reviewer checklist', items: [
        { text: 'check one' }, { text: 'check two' },
      ],
      apply: true,
    }));
    assert.equal(checklistCreated.mode, 'applied');
    const checklistId = checklistCreated.checklist.id;
    const gotChecklist = parsed(await call('scopegrain_checklist_get', {
      id: checklistId,
    }));
    assert.equal(gotChecklist.items.length, 2);
    const listed = parsed(await call('scopegrain_checklist_list', { taskId }));
    assert.ok(listed.checklists.some((c) => c.id === checklistId));
    const markDry = parsed(await call('scopegrain_checklist_mark', {
      id: checklistId, key: 'CHK001', status: 'pass',
      expectedRevision: 0,
    }));
    assert.equal(markDry.mode, 'dry-run');
    assert.equal(parsed(await call('scopegrain_checklist_get', {
      id: checklistId,
    })).revision, 0);
    const missingItem = await call('scopegrain_checklist_mark', {
      id: checklistId, key: 'CHK999', status: 'pass', expectedRevision: 0,
    });
    assert.equal(errorCode(missingItem), 'NOT_FOUND');
    const marked = parsed(await call('scopegrain_checklist_mark', {
      id: checklistId, key: 'CHK001', status: 'pass',
      expectedRevision: 0, apply: true,
    }));
    assert.equal(marked.mode, 'applied');
    assert.equal(marked.checklist.revision, 1);
    assert.equal(marked.checklist.items[0].status, 'pass');
    const staleMark = await call('scopegrain_checklist_mark', {
      id: checklistId, key: 'CHK002', status: 'fail',
      expectedRevision: 0, apply: true,
    });
    assert.equal(errorCode(staleMark), 'REVISION_MISMATCH');

    // Task links/unlinks: dependency, typed relation, self-link and kind checks.
    const second = parsed(await call('scopegrain_task_create', {
      title: 'MCP parity target', contract: 'C', authorContext: 'mcp',
      scope: ['src'], apply: true,
    })).task;
    const current = parsed(await call('scopegrain_get_task', { id: taskId }));
    const linkArgs = {
      id: taskId, target: second.id,
      expectedRevision: current.revision,
    };
    const selfLink = await call('scopegrain_task_link', {
      ...linkArgs, target: taskId,
    });
    assert.equal(errorCode(selfLink), 'INVALID_VALUE');
    const badKind = await call('scopegrain_task_link', {
      ...linkArgs, kind: 'frobnicate',
    });
    assert.equal(errorCode(badKind), 'INVALID_VALUE');
    const linkDry = parsed(await call('scopegrain_task_link', linkArgs));
    assert.equal(linkDry.mode, 'dry-run');
    assert.deepEqual(linkDry.task.dependsOn, [second.id]);
    assert.equal(parsed(await call('scopegrain_get_task', { id: taskId }))
      .dependsOn, null);
    const linked = parsed(await call('scopegrain_task_link', {
      ...linkArgs, apply: true,
    }));
    assert.equal(linked.mode, 'applied');
    assert.deepEqual(linked.task.dependsOn, [second.id]);
    const unlinked = parsed(await call('scopegrain_task_unlink', {
      id: taskId, target: second.id,
      expectedRevision: linked.task.revision, apply: true,
    }));
    assert.equal(unlinked.mode, 'applied');
    assert.deepEqual(unlinked.task.dependsOn, []);
    const related = parsed(await call('scopegrain_task_link', {
      id: taskId, target: second.id, kind: 'blocks',
      expectedRevision: unlinked.task.revision, apply: true,
    }));
    assert.deepEqual(related.task.relations, { blocks: [second.id] });
    const unrelated = parsed(await call('scopegrain_task_unlink', {
      id: taskId, target: second.id, kind: 'blocks',
      expectedRevision: related.task.revision, apply: true,
    }));
    assert.equal(unrelated.task.relations.blocks, undefined);

    // Goal create + rollup read.
    const goal = parsed(await call('scopegrain_goal_create', {
      title: 'MCP goal',
    }));
    const rollup = parsed(await call('scopegrain_goal_show', { id: goal.id }));
    assert.equal(rollup.goal.id, goal.id);
    assert.equal(rollup.taskCount, 0);
    const badGoal = await call('scopegrain_goal_show', { id: 'not-a-uuid' });
    assert.equal(errorCode(badGoal), 'INVALID_ID');
  } finally { cleanup(dir); }
});

test('MCP artifact creation parity: typed specification/design/outcome and owned specification/design', async () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    // Enroll workspace areas for owned creation.
    const preparedWorkspace = prepareWorkspace(ctx, {
      areas: [{ key: 'alpha', name: 'Alpha' }],
    });
    applyPlan(dir, [preparedWorkspace.file]);
    const areaId = preparedWorkspace.workspace.areas[0].id;
    const tools = toolMap(ctx, { profile: 'full' });
    const call = (name, args = {}) => tools.get(name).handler(args);

    const specInput = {
      originalRequest: 'MCP typed spec', title: 'MCP spec',
      outcome: { statement: 'typed spec created over MCP', evidencePlan: 'declared' },
      requirements: [{
        id: 'R1', statement: 'requirement',
        scenarios: [{ id: 'S1', given: 'a', when: 'b', then: 'c' }],
      }],
      scope: ['src'], openQuestions: [],
    };
    const specDry = parsed(await call('scopegrain_specification_create', {
      input: specInput,
    }));
    assert.equal(specDry.mode, 'dry-run');
    assert.equal(specDry.applied, false);
    const spec = parsed(await call('scopegrain_specification_create', {
      input: specInput, apply: true,
    }));
    assert.equal(spec.mode, 'applied');
    assert.equal(spec.artifact.schemaVersion, 2);
    const specId = spec.artifact.id;

    const designInput = {
      specId, title: 'MCP design', body: 'typed design body',
    };
    const design = parsed(await call('scopegrain_design_create', {
      input: designInput, apply: true,
    }));
    assert.equal(design.mode, 'applied');
    assert.equal(design.artifact.data.specId, specId);

    const badSpec = await call('scopegrain_specification_create', {
      input: { ...specInput, unknownField: true },
    });
    assert.equal(errorCode(badSpec), 'UNKNOWN_KEY');

    // Owned specification + owned design through the same MCP tools.
    const ownedSpecEnvelope = {
      areaIds: [areaId], specification: specInput,
    };
    const ownedSpecDry = parsed(await call('scopegrain_specification_create', {
      input: ownedSpecEnvelope, owned: true,
    }));
    assert.equal(ownedSpecDry.mode, 'dry-run');
    assert.ok(ownedSpecDry.record.id);
    const ownedSpec = parsed(await call('scopegrain_specification_create', {
      input: ownedSpecEnvelope, owned: true, apply: true,
    }));
    assert.equal(ownedSpec.mode, 'applied');
    assert.equal(ownedSpec.ownershipConfirmed, true);
    const ownedDesign = parsed(await call('scopegrain_design_create', {
      input: {
        areaIds: [areaId],
        design: { specId: ownedSpec.record.id, title: 'Owned design', body: 'owned body' },
      },
      owned: true, apply: true,
    }));
    assert.equal(ownedDesign.mode, 'applied');
    assert.equal(ownedDesign.ownershipConfirmed, true);
    assert.equal(ownedDesign.record.data.specId, ownedSpec.record.id);
    const unownedInput = await call('scopegrain_design_create', {
      input: { areaIds: [areaId], design: designInput }, owned: false,
    });
    assert.equal(errorCode(unownedInput), 'UNKNOWN_KEY');

    // Typed outcome evidence requires a formal REVIEW task with verification.
    const { formalFixture, verification } = await import('./methodology-fixtures.mjs');
    const formal = formalFixture({ mini: true, full: false });
    try {
      const reviewTask = seedState(formal, formal.task, 'REVIEW', verification());
      const formalTools = toolMap(formal.ctx, { profile: 'full' });
      const outcomeDry = parsed(await formalTools
        .get('scopegrain_outcome_create').handler({
          input: {
            taskId: reviewTask.id, title: 'MCP outcome', body: 'outcome body',
          },
        }));
      assert.equal(outcomeDry.mode, 'dry-run');
      assert.equal(outcomeDry.applied, false);
      const outcome = parsed(await formalTools
        .get('scopegrain_outcome_create').handler({
          input: {
            taskId: reviewTask.id, title: 'MCP outcome', body: 'outcome body',
          },
          apply: true,
        }));
      assert.equal(outcome.mode, 'applied');
      assert.equal(outcome.artifact.data.taskId, reviewTask.id);
      const badOutcome = await formalTools
        .get('scopegrain_outcome_create').handler({
          input: { taskId: reviewTask.id, title: 'x', body: 'y', extra: 1 },
        });
      assert.equal(errorCode(badOutcome), 'UNKNOWN_KEY');
    } finally { cleanup(formal.dir); }
  } finally { cleanup(dir); }
});

test('allowWrite:false disables every new local write tool including verify_run', async () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    const tools = toolMap(ctx, { profile: 'full', allowWrite: false });
    for (const name of [
      'scopegrain_verify_add', 'scopegrain_verify_approve',
      'scopegrain_verify_run', 'scopegrain_approval_create',
      'scopegrain_approval_answer', 'scopegrain_specification_create',
      'scopegrain_design_create', 'scopegrain_outcome_create',
      'scopegrain_task_authorize', 'scopegrain_task_reassess',
      'scopegrain_task_link', 'scopegrain_task_unlink',
      'scopegrain_checklist_create', 'scopegrain_checklist_mark',
    ]) {
      const res = await tools.get(name).handler({});
      assert.equal(errorCode(res), 'WRITE_DISABLED', name);
    }
    // The read-only additions keep working with writes disabled.
    const listed = await tools.get('scopegrain_verify_list').handler({});
    assert.notEqual(listed.isError, true);
    const checklists = await tools.get('scopegrain_checklist_list').handler({});
    assert.notEqual(checklists.isError, true);
  } finally { cleanup(dir); }
});

test('MCP-only full light task reaches CLOSE with journaled verify-run evidence and fresh v1 review', async () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    const workspace = prepareWorkspace(ctx, {
      areas: [{ key: 'p', name: 'Project' }],
    });
    applyPlan(dir, [workspace.file]);
    const tools = toolMap(ctx, { profile: 'full' });
    const call = (name, args = {}) => tools.get(name).handler(args);

    const created = parsed(await call('scopegrain_task_create', {
      title: 'MCP full flow', contract: 'Close the light task via MCP',
      authorContext: 'mcp-author', scope: [], apply: true,
    }));
    const taskId = created.task.id;
    const act = parsed(await call('scopegrain_task_transition', {
      taskId, to: 'ACT', expectedRevision: created.task.revision,
      apply: true,
    }));
    assert.equal(act.task.state, 'ACT');

    const added = parsed(await call('scopegrain_verify_add', {
      command: 'node --version', apply: true,
    }));
    const approved = parsed(await call('scopegrain_verify_approve', {
      id: added.record.id, apply: true,
    }));
    assert.equal(approved.record.approved, true);
    const run = parsed(await call('scopegrain_verify_run', {
      id: added.record.id, timeoutMs: 30000, expectExit: 0,
      expectStdout: 'v',
    }));
    assert.equal(run.status, 'exit');
    assert.equal(run.code, 0);
    assert.equal(run.asserts.passed, true);
    assert.equal(run.runEvidence.state, 'journaled');
    const ref = run.runEvidence.reference;
    assert.ok(ref && ref.runId && ref.operationId && ref.sourceHash);
    const verification = {
      schemaVersion: 2,
      checks: [{
        command: run.command, cwd: run.cwd, status: 'pass',
        evidence: `verify run ${ref.runId}`,
        verifyRun: ref,
      }],
    };

    const verifyState = parsed(await call('scopegrain_task_transition', {
      taskId, to: 'VERIFY', expectedRevision: act.task.revision,
      apply: true,
    }));
    assert.equal(verifyState.task.state, 'VERIFY');
    const evaluate = parsed(await call('scopegrain_task_transition', {
      taskId, to: 'EVALUATE', expectedRevision: verifyState.task.revision,
      apply: true,
    }));
    assert.equal(evaluate.task.state, 'EVALUATE');
    const review = parsed(await call('scopegrain_task_transition', {
      taskId, to: 'REVIEW', expectedRevision: evaluate.task.revision,
      verification, apply: true,
    }));
    assert.equal(review.task.state, 'REVIEW');
    assert.equal(review.task.verification.schemaVersion, 2);
    const reviewInput = {
      schemaVersion: 1, mode: 'fresh', reviewer: 'mcp-reviewer',
      authorContext: 'mcp-author', reviewerContext: 'independent-reviewer',
      verdict: 'approve',
    };
    const accept = parsed(await call('scopegrain_task_transition', {
      taskId, to: 'ACCEPT', expectedRevision: review.task.revision,
      verification, review: reviewInput, apply: true,
    }));
    assert.equal(accept.task.state, 'ACCEPT');
    assert.equal(accept.task.review.schemaVersion, 1);
    assert.equal(accept.task.review.authorContext, 'mcp-author');
    const closed = parsed(await call('scopegrain_task_transition', {
      taskId, to: 'CLOSE', expectedRevision: accept.task.revision,
      apply: true,
    }));
    assert.equal(closed.task.state, 'CLOSE');
    assert.equal(closed.applied, true);
  } finally { cleanup(dir); }
});

test('parity matrix: every required gate maps to an MCP tool or a documented CLI-only reason', async () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    const tools = toolMap(ctx, { profile: 'full' });
    const requiredTools = [
      'scopegrain_task_create', 'scopegrain_task_transition',
      'scopegrain_task_authorize', 'scopegrain_task_reassess',
      'scopegrain_task_link', 'scopegrain_task_unlink',
      'scopegrain_verify_list', 'scopegrain_verify_add',
      'scopegrain_verify_approve', 'scopegrain_verify_run',
      'scopegrain_approval_target', 'scopegrain_approval_create',
      'scopegrain_approval_answer', 'scopegrain_specification_create',
      'scopegrain_design_create', 'scopegrain_outcome_create',
      'scopegrain_checklist_create', 'scopegrain_checklist_get',
      'scopegrain_checklist_list', 'scopegrain_checklist_mark',
      'scopegrain_goal_create', 'scopegrain_goal_list',
      'scopegrain_goal_show',
    ];
    for (const name of requiredTools) {
      assert.ok(tools.has(name), `missing MCP tool ${name}`);
    }
    const requiredCliOnly = [
      'plan create',
      'plan continue driver',
      'session create for schema v2 review contexts',
      'artifact add for review/decision/research/report-v1/handoff/lesson',
      'design/outcome show',
      'admin host activate/manifest/parity/gate/update/structure refresh/inspect --save',
      'journal recover',
      'workspace init/show/register',
      'capture create / capture review / capture show / capture proposals',
      'rule list/show/propose/approve/archive/import',
      'report save/list',
      'savepoint save/show',
      'verify discover/approve-discovered',
      'hooks install/uninstall/halt/resume',
      'config path/show/set',
      'worktree create/list/remove/sync',
      'dist run/stack/compose/validate/bundle-validate/extension-register/extension-list/extension-activate/extension-deactivate/extension-remove/bundle-install/bundle-mount/bundle-unmount/bundle-uninstall/mounted-list/selftest/journal/pack/preset-register/preset-list/preset-remove',
      'view',
      'eval replay',
      'eval record/activate/promote/rollback/registry',
      'catalog check/select/legacy/legacy-show',
      'resource restore-plan/restore/ecc-convert',
      'skills index',
      'lifecycle init/adopt/update/backup/restore/uninstall/helper install/helper list',
      'plan create/list/show/status/validate/conclude/merge-step/run/stories/doc',
      'specification clarify',
      'constitution show/set',
      'activity record',
      'artifact add/list',
      'session create/record',
      'journal list/show/verify/checkpoint/export-anchor/verify-anchor/export-telemetry/verify-telemetry/export-siem/compact/legal-hold place/release/rotate-key',
      'migration list',
      'structure scan/status/show/refresh',
      'vantadb setup/sync/list/reinforce/distill/sync-memory/sync-persona',
      'task activate/active/deactivate/doc/gate/analyze/converge/archive/restore',
      'investigate/assess',
    ];
    const contextTool = tools.get('scopegrain_context');
    const fullPacket = parsed(await contextTool.handler({
      noVantadb: true, noStructure: true,
    }));
    assert.equal(fullPacket.mcpParity.profile, 'full');
    assert.equal(fullPacket.mcpParity.fullTaskFlowViaMcp, true);
    assert.match(fullPacket.mcpParity.fullTaskFlowScope,
      /light\/typed-v1 task flow/i);
    // Full still lists task-workflow CLI-only capabilities (plan/session/...)
    // so the shell fallback flag must not claim false.
    assert.equal(fullPacket.mcpParity.shellFallbackRequired, true);
    assert.deepEqual(fullPacket.mcpParity.cliOnly.map((e) => e.capability),
      requiredCliOnly);
    assert.deepEqual(fullPacket.mcpParity.cliOnly,
      MCP_PARITY_CLI_ONLY.map((e) => ({ ...e })));
    // Every CLI-only command string must match the real CLI surface:
    // known verb key and only flags COMMAND_SPECS declares for that verb.
    const commandKeys = Object.keys(COMMAND_SPECS)
      .sort((a, b) => b.length - a.length);
    for (const entry of fullPacket.mcpParity.cliOnly) {
      assert.equal(entry.needsShell, true, entry.capability);
      assert.ok(typeof entry.whenRequired === 'string'
        && entry.whenRequired.length > 0, entry.capability);
      assert.ok(entry.command.startsWith('scopegrain '), entry.command);
      const rest = entry.command.slice('scopegrain '.length);
      const key = commandKeys.find((k) =>
        rest === k || rest.startsWith(`${k} `));
      assert.ok(key, `unknown CLI verb in ${entry.command}`);
      const spec = COMMAND_SPECS[key];
      const flags = [...new Set(entry.command.match(/--[a-z][a-z-]*/g) ?? [])];
      for (const flag of flags) {
        assert.ok(spec.flags.includes(flag),
          `${entry.command}: flag ${flag} not declared for '${key}'`);
      }
    }
    assert.throws(() => mcpParityForProfile('bogus'),
      (e) => e.code === 'INVALID_ARGS');
    const coreTools = toolMap(ctx, { profile: 'core' });
    const corePacket = parsed(await coreTools.get('scopegrain_context').handler({
      noVantadb: true, noStructure: true,
    }));
    assert.equal(corePacket.mcpParity.profile, 'core');
    assert.equal(corePacket.mcpParity.fullTaskFlowViaMcp, false);
    assert.equal(corePacket.mcpParity.shellFallbackRequired, true);
    const direct = await assembleContextPacket(ctx, {
      noVantadb: true, noStructure: true,
    });
    assert.equal(direct.mcpParity, undefined);
    const esDoc = fs.readFileSync(
      new URL('../docs/mcp.md', import.meta.url), 'utf8');
    const enDoc = fs.readFileSync(
      new URL('../docs/en/mcp.md', import.meta.url), 'utf8');
    for (const capability of requiredCliOnly) {
      assert.ok(esDoc.includes(`\`${capability}\``),
        `docs/mcp.md omits CLI-only '${capability}'`);
      assert.ok(enDoc.includes(`\`${capability}\``),
        `docs/en/mcp.md omits CLI-only '${capability}'`);
    }
  } finally { cleanup(dir); }
});

test('new tool outputs round-trip against their advertised outputSchema', async () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    const workspace = prepareWorkspace(ctx, {
      areas: [{ key: 'p', name: 'Project' }],
    });
    applyPlan(dir, [workspace.file]);
    const areaId = workspace.workspace.areas[0].id;
    const tools = toolMap(ctx, { profile: 'full' });
    const call = async (name, args = {}) => {
      const result = await tools.get(name).handler(args);
      const payload = parsed(result);
      const check = tools.get(name).config.outputSchema.safeParse(payload);
      assert.equal(check.success, true,
        `${name} output failed schema: ${JSON.stringify(check.error?.issues)}`);
      return payload;
    };

    const created = await call('scopegrain_task_create', {
      title: 'Schema task', contract: 'C', authorContext: 'schema-author',
      scope: [], methodology: missingAssessment(), apply: true,
    });
    const taskId = created.task.id;
    const reassessed = await call('scopegrain_task_reassess', {
      id: taskId, expectedRevision: created.task.revision,
      methodology: missingAssessment(), apply: true,
    });
    const authorized = await call('scopegrain_task_authorize', {
      id: taskId, expectedRevision: reassessed.task.revision,
      actor: 'owner', reference: 'schema', apply: true,
    });
    const other = await call('scopegrain_task_create', {
      title: 'Other', contract: 'C', authorContext: 'schema-author',
      scope: [], apply: true,
    });
    const linked = await call('scopegrain_task_link', {
      id: taskId, target: other.task.id,
      expectedRevision: authorized.task.revision, apply: true,
    });
    await call('scopegrain_task_unlink', {
      id: taskId, target: other.task.id,
      expectedRevision: linked.task.revision, apply: true,
    });

    await call('scopegrain_verify_list');
    const added = await call('scopegrain_verify_add', {
      command: 'node --version', apply: true,
    });
    await call('scopegrain_verify_approve', {
      id: added.record.id, apply: true,
    });
    await call('scopegrain_verify_run', { id: added.record.id });

    const target = await call('scopegrain_approval_target', {
      kind: 'task', id: taskId,
    });
    await call('scopegrain_approval_create', {
      input: { target: target.target }, apply: true,
    });
    await call('scopegrain_approval_answer', {
      input: {
        match: { kind: 'task' }, answer: 'approve', actor: 'owner',
      },
    });
    await call('scopegrain_approval_answer', {
      input: {
        id: target.target.digest, expectedRevision: 0,
        expectedTargetDigest: target.target.digest, answer: 'approve',
        actor: 'owner',
      },
      apply: true,
    });

    const checklist = await call('scopegrain_checklist_create', {
      taskId, title: 'Schema checklist', items: [{ text: 'one' }],
      apply: true,
    });
    await call('scopegrain_checklist_get', { id: checklist.checklist.id });
    await call('scopegrain_checklist_list', { taskId });
    await call('scopegrain_checklist_mark', {
      id: checklist.checklist.id, key: 'CHK001', status: 'pass',
      expectedRevision: 0, apply: true,
    });

    const goal = parsed(await tools.get('scopegrain_goal_create').handler({
      title: 'Schema goal',
    }));
    await call('scopegrain_goal_show', { id: goal.id });

    const specInput = {
      originalRequest: 'Schema spec', title: 'Schema spec',
      outcome: { statement: 'schema outcome', evidencePlan: 'declared' },
      requirements: [{
        id: 'R1', statement: 'req',
        scenarios: [{ id: 'S1', given: 'a', when: 'b', then: 'c' }],
      }],
      scope: ['src'], openQuestions: [],
    };
    const spec = await call('scopegrain_specification_create', {
      input: specInput, apply: true,
    });
    await call('scopegrain_design_create', {
      input: {
        specId: spec.artifact.id, title: 'Schema design', body: 'body',
      },
      apply: true,
    });
    await call('scopegrain_specification_create', {
      input: { areaIds: [areaId], specification: specInput },
      owned: true, apply: true,
    });

    const { formalFixture, verification } = await import('./methodology-fixtures.mjs');
    const formal = formalFixture({ mini: true, full: false });
    try {
      const reviewTask = seedState(formal, formal.task, 'REVIEW', verification());
      const formalTools = toolMap(formal.ctx, { profile: 'full' });
      const outcomeResult = await formalTools
        .get('scopegrain_outcome_create').handler({
          input: {
            taskId: reviewTask.id, title: 'Schema outcome', body: 'body',
          },
          apply: true,
        });
      const outcome = parsed(outcomeResult);
      const ok = formalTools.get('scopegrain_outcome_create')
        .config.outputSchema.safeParse(outcome);
      assert.equal(ok.success, true, JSON.stringify(ok.error?.issues));
    } finally { cleanup(formal.dir); }
  } finally { cleanup(dir); }
});

test('limits: verify options, checklist bounds and mark validation, task links, approval batch', async () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    const workspace = prepareWorkspace(ctx, {
      areas: [{ key: 'p', name: 'Project' }],
    });
    applyPlan(dir, [workspace.file]);
    const tools = toolMap(ctx, { profile: 'full' });
    const call = (name, args = {}) => tools.get(name).handler(args);

    // verify_run advertised and handler-level bounds/asserts.
    const runSchema = tools.get('scopegrain_verify_run').config.inputSchema;
    assert.equal(runSchema.timeoutMs.safeParse(0).success, false);
    assert.equal(runSchema.timeoutMs.safeParse(1).success, true);
    assert.equal(runSchema.timeoutMs.safeParse(600001).success, false);
    assert.equal(runSchema.expectExit.safeParse(256).success, false);
    assert.equal(runSchema.expectStdout.safeParse('').success, false);
    assert.equal(runSchema.expectStdout.safeParse('x'.repeat(513)).success, false);
    assert.equal(errorCode(await call('scopegrain_verify_run', {
      id: `vc${'0'.repeat(12)}`, timeoutMs: 0,
    })), 'INVALID_VALUE');
    assert.equal(errorCode(await call('scopegrain_verify_run', {
      id: `vc${'0'.repeat(12)}`, expectStdout: '',
    })), 'INVALID_VALUE');
    assert.equal(errorCode(await call('scopegrain_verify_run', {
      id: `vc${'0'.repeat(12)}`, expectStderr: 'bad\x01value',
    })), 'INVALID_VALUE');
    const added = parsed(await call('scopegrain_verify_add', {
      command: 'node --version', apply: true,
    }));
    assert.equal(errorCode(await call('scopegrain_verify_run', {
      id: added.record.id,
    })), 'VERIFY_COMMAND_NOT_APPROVED');
    await call('scopegrain_verify_approve', {
      id: added.record.id, apply: true,
    });
    const failedAssert = parsed(await call('scopegrain_verify_run', {
      id: added.record.id, expectExit: 7, expectStdout: 'not-present',
    }));
    assert.equal(failedAssert.status, 'exit');
    assert.equal(failedAssert.asserts.passed, false);

    const task = parsed(await call('scopegrain_task_create', {
      title: 'Limits task', contract: 'C', authorContext: 'limits',
      scope: [], apply: true,
    }));
    const taskId = task.task.id;
    // checklist items max 999 (CHK###) enforced by schema and core.
    const checklistTool = tools.get('scopegrain_checklist_create');
    const tooMany = Array.from({ length: 1000 }, () => ({ text: 'x' }));
    assert.equal(checklistTool.config.inputSchema.items
      .safeParse(tooMany).success, false);
    assert.equal(errorCode(await call('scopegrain_checklist_create', {
      taskId, title: 'Too many', items: tooMany,
    })), 'INVALID_VALUE');
    assert.equal(parsed(await call('scopegrain_checklist_list', { taskId }))
      .checklists.length, 0);
    const checklist = parsed(await call('scopegrain_checklist_create', {
      taskId, title: 'Bounds', items: [{ text: 'one' }], apply: true,
    }));
    const checklistId = checklist.checklist.id;
    // checklist_mark dry-run validates status/note like apply.
    assert.equal(errorCode(await call('scopegrain_checklist_mark', {
      id: checklistId, key: 'CHK001', status: 'bogus', expectedRevision: 0,
    })), 'INVALID_VALUE');
    assert.equal(errorCode(await call('scopegrain_checklist_mark', {
      id: checklistId, key: 'CHK001', status: 'pass', note: 42,
      expectedRevision: 0,
    })), 'INVALID_VALUE');
    assert.equal(errorCode(await call('scopegrain_checklist_mark', {
      id: checklistId, key: 'CHK001', status: 'bogus',
      expectedRevision: 0, apply: true,
    })), 'INVALID_VALUE');
    assert.equal(parsed(await call('scopegrain_checklist_get', {
      id: checklistId,
    })).revision, 0);

    // task_link schema enum derives from RELATION_KINDS; self/unknown rejected.
    const linkKind = tools.get('scopegrain_task_link').config.inputSchema.kind;
    for (const kind of RELATION_KINDS) {
      assert.equal(linkKind.safeParse(kind).success, true, kind);
    }
    assert.equal(linkKind.safeParse('unknown').success, false);
    assert.equal(errorCode(await call('scopegrain_task_link', {
      id: taskId, target: taskId, expectedRevision: 0,
    })), 'INVALID_VALUE');
    assert.equal(errorCode(await call('scopegrain_task_link', {
      id: taskId, target: '00000000-0000-4000-8000-000000000001',
      kind: 'unknown', expectedRevision: 0,
    })), 'INVALID_VALUE');

    // Approval batch: >200 ids rejected, empty policy skips, fixture rule answers.
    const target = parsed(await call('scopegrain_approval_target', {
      kind: 'task', id: taskId,
    }));
    const approval = parsed(await call('scopegrain_approval_create', {
      input: { target: target.target }, apply: true,
    }));
    const tooManyIds = Array.from({ length: 201 }, (_, i) =>
      `${String(i).padStart(4, '0')}${'a'.repeat(60)}`);
    assert.equal(errorCode(await call('scopegrain_approval_answer', {
      input: {
        ids: tooManyIds, answer: 'approve', actor: 'owner',
      },
    })), 'APPROVAL_INVALID');
    const emptyPreview = parsed(await call('scopegrain_approval_answer', {
      input: {
        match: { kind: 'task', status: 'pending' }, answer: 'approve',
        actor: 'owner',
      },
    }));
    assert.equal(emptyPreview.batch.summary.answerable, 0);
    assert.ok(emptyPreview.batch.items.every((i) =>
      i.disposition === 'skipped' && i.reason === 'not-covered-by-policy'));
    const emptyApply = parsed(await call('scopegrain_approval_answer', {
      input: {
        match: { kind: 'task', status: 'pending' }, answer: 'approve',
        actor: 'owner',
      },
      apply: true,
    }));
    assert.equal(emptyApply.batch.summary.answered, 0);
    assert.equal(getApproval(ctx, approval.approval.id).status, 'pending');
    writeJson(dir, 'policy-root/policy/auto-approve.json', {
      schemaVersion: 1,
      rules: [{ id: 'tasks', target: { kind: 'task' } }],
    });
    // Exercise the MCP batch-apply handler itself with a fixture policy
    // root (createMCPTools internal option, not exposed over the wire).
    const policyTools = toolMap(ctx, {
      profile: 'full', installRoot: path.join(dir, 'policy-root'),
    });
    const appliedBatch = parsed(await policyTools
      .get('scopegrain_approval_answer').handler({
        input: {
          match: { kind: 'task', status: 'pending' }, answer: 'approve',
          actor: 'fixture-owner',
        },
        apply: true,
      }));
    assert.equal(appliedBatch.mode, 'applied');
    assert.equal(appliedBatch.batch.summary.answered, 1);
    assert.equal(getApproval(ctx, approval.approval.id).status, 'approved');
  } finally { cleanup(dir); }
});
