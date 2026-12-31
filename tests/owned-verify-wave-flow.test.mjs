// SPDX-License-Identifier: Apache-2.0
// Wave task 4311e8ab/395cd2c2: the four mutable owned stores are wired
// through one explicit --owned / owned:true opt-in on CLI and MCP. Legacy
// remains the default, unenrolled workspaces fail closed, and no legacy
// record is adopted implicitly.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { run } from '../src/cli.mjs';
import { createMCPTools } from '../src/mcp/server.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  VALID_ANSWERS, cleanup, fakeIO, makeTempDir, writeJson,
} from './helpers.mjs';

function fixture({ enrolled = true } = {}) {
  const dir = makeTempDir('owned-wave-flow');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, { ...VALID_ANSWERS, methodology: 'manual' }, {}));
  const ctx = resolveContext({ project: dir });
  let areas = [];
  if (enrolled) {
    const prepared = prepareWorkspace(ctx, {
      areas: [{ key: 'alpha', name: 'Alpha' }, { key: 'beta', name: 'Beta' }],
    });
    applyPlan(dir, [prepared.file]);
    areas = prepared.workspace.areas.map((area) => area.id);
  }
  return { dir, ctx, a: areas[0] ?? null, b: areas[1] ?? null, areas };
}

async function cli(args, expected = 0) {
  const io = fakeIO();
  const code = await run([...args], io);
  assert.equal(code, expected, JSON.stringify({ args, ...io.out }));
  if (expected === 0) {
    assert.equal(io.out.stdout.length, 1);
    return JSON.parse(io.out.stdout[0]);
  }
  assert.equal(io.out.stderr.length, 1);
  return JSON.parse(io.out.stderr[0]).error;
}

function cliArgs(f, rest) {
  return [...rest, '--project', f.dir];
}

function toolMap(ctx) {
  return new Map(createMCPTools(ctx, z, { profile: 'full' })
    .map((tool) => [tool.name, tool]));
}

async function mcp(tools, name, args) {
  const result = await tools.get(name).handler(args);
  return {
    isError: result.isError === true,
    payload: JSON.parse(result.content[0].text),
  };
}

function taskEnvelope(f, areaIds = [f.a]) {
  return {
    areaIds,
    task: {
      title: 'Owned CLI task', contract: 'Owned flow contract',
      authorContext: 'wave-fixture', scope: ['src/x'],
    },
  };
}

test('CLI owned opt-in drives task, approval, session and workspace stores; legacy stays default', async () => {
  const f = fixture();
  try {
    const input = writeJson(f.dir, 'inputs/task.json', taskEnvelope(f));
    const preview = await cli(cliArgs(f,
      ['task', 'create', '--input', input, '--owned']));
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.applied, false);
    assert.equal(preview.task.state, 'PLAN');
    assert.equal(preview.task.revision, 0);
    assert.equal(preview.reservesIds, false);
    assert.equal(fs.existsSync(path.join(f.dir, preview.sourceRel)), false);

    const created = await cli(cliArgs(f,
      ['task', 'create', '--input', input, '--owned', '--apply']));
    assert.equal(created.mode, 'applied');
    assert.equal(created.applied, true);
    assert.equal(created.ownershipConfirmed, true);
    assert.equal(created.journal.journalState, 'confirmed');
    const taskId = created.task.id;
    assert.equal(created.record.state, 'PLAN');
    assert.equal(fs.existsSync(path.join(f.dir, created.sourceRel)), true);

    const shown = await cli(cliArgs(f, ['task', 'show', taskId, '--owned']));
    assert.equal(shown.record.id, taskId);
    assert.deepEqual(shown.ownership.scope.areaIds, [f.a]);
    assert.equal(shown.isCurrentSource, true);

    const actPreview = await cli(cliArgs(f,
      ['task', 'transition', taskId, 'ACT', '--revision', '0', '--owned']));
    assert.equal(actPreview.mode, 'dry-run');
    assert.equal(actPreview.task.state, 'ACT');
    const acted = await cli(cliArgs(f,
      ['task', 'transition', taskId, 'ACT', '--revision', '0',
        '--owned', '--apply']));
    assert.equal(acted.mode, 'applied');
    assert.equal(acted.applied, true);
    assert.equal(acted.task.state, 'ACT');
    assert.equal(acted.updateConfirmed, true);

    // Approval: target through the legacy read, then owned create/answer.
    const targetInput = writeJson(f.dir, 'inputs/target.json',
      { kind: 'task', id: taskId });
    const target = await cli(cliArgs(f,
      ['approval', 'target', '--input', targetInput]));
    const approvalInput = writeJson(f.dir, 'inputs/approval.json',
      { areaIds: [f.a], target: target.target });
    const approvalPreview = await cli(cliArgs(f,
      ['approval', 'create', '--input', approvalInput, '--owned']));
    assert.equal(approvalPreview.mode, 'dry-run');
    const approval = await cli(cliArgs(f,
      ['approval', 'create', '--input', approvalInput, '--owned', '--apply']));
    assert.equal(approval.mode, 'applied');
    assert.equal(approval.ownershipConfirmed, true);
    const approvalId = approval.record.id;
    const approvalShown = await cli(cliArgs(f,
      ['approval', 'show', approvalId, '--owned']));
    assert.equal(approvalShown.record.status, 'pending');
    const answerInput = writeJson(f.dir, 'inputs/answer.json', {
      id: approvalId, expectedRevision: 0,
      expectedTargetDigest: target.target.digest,
      answer: 'approve', actor: 'owner',
    });
    const noPreview = await cli(cliArgs(f,
      ['approval', 'answer', '--input', answerInput, '--owned']), 2);
    assert.equal(noPreview.code, 'INVALID_ARGS');
    const answered = await cli(cliArgs(f,
      ['approval', 'answer', '--input', answerInput, '--owned', '--apply']));
    assert.equal(answered.mode, 'applied');
    assert.equal(answered.record.status, 'approved');
    assert.equal(answered.record.revision, 1);

    // Session: owned create/show/record/resume.
    const sessionCreated = await cli(cliArgs(f,
      ['session', 'create', '--task', taskId, '--limit', '3',
        '--owned', '--apply']));
    assert.equal(sessionCreated.mode, 'applied');
    assert.equal(sessionCreated.ownershipConfirmed, true);
    const sessionId = sessionCreated.record.id;
    const sessionShown = await cli(cliArgs(f,
      ['session', 'show', sessionId, '--owned']));
    assert.equal(sessionShown.record.id, sessionId);
    const recordInput = writeJson(f.dir, 'inputs/session-record.json',
      { action: 'read', evidence: 'owned evidence', context: 'ctx' });
    const recorded = await cli(cliArgs(f,
      ['session', 'record', sessionId, '--revision', '0',
        '--input', recordInput, '--owned', '--apply']));
    assert.equal(recorded.mode, 'applied');
    assert.equal(recorded.record.revision, 1);
    const resumed = await cli(cliArgs(f,
      ['session', 'resume', sessionId, '--no-vantadb', '--owned']));
    assert.equal(resumed.session.id, sessionId);
    assert.equal(resumed.task.id, taskId);

    // Workspace: an ordinary enrollment has no owned proof yet; the first
    // owned areas update lazily enrolls the genesis pointer, then get proves.
    const wsMissing = await cli(cliArgs(f,
      ['workspace', 'show', '--owned']), 1);
    assert.equal(wsMissing.code, 'OWNED_WORKSPACE_NOT_FOUND');
    const wsInput = writeJson(f.dir, 'inputs/workspace.json', {
      areaIds: [f.a, f.b],
      workspace: {
        areas: [
          { key: 'alpha', name: 'Alpha renamed' },
          { key: 'beta', name: 'Beta' },
          { key: 'gamma', name: 'Gamma' },
        ],
      },
    });
    const wsPreview = await cli(cliArgs(f,
      ['workspace', 'init', '--input', wsInput, '--owned']));
    assert.equal(wsPreview.mode, 'dry-run');
    assert.equal(wsPreview.changed, true);
    const wsUpdated = await cli(cliArgs(f,
      ['workspace', 'init', '--input', wsInput, '--owned', '--apply']));
    assert.equal(wsUpdated.mode, 'applied');
    assert.equal(wsUpdated.updateConfirmed, true);
    assert.equal(wsUpdated.record.areas.length, 3);
    assert.equal(wsUpdated.record.revision, 1);
    const wsShown = await cli(cliArgs(f, ['workspace', 'show', '--owned']));
    assert.equal(wsShown.record.areas.length, 3);
    assert.equal(wsShown.record.revision, 1);
    assert.equal(wsShown.isCurrentSource, true);

    // Legacy default path is untouched and never consults ownership.
    const legacyInput = writeJson(f.dir, 'inputs/legacy-task.json', {
      title: 'Legacy task', contract: 'Legacy default contract',
      authorContext: 'wave-fixture', scope: [],
    });
    const legacy = await cli(cliArgs(f,
      ['task', 'create', '--input', legacyInput, '--apply']));
    assert.equal(legacy.mode, 'applied');
    assert.equal(legacy.task.state, 'PLAN');
    assert.equal(legacy.task.id, legacy.task.id.toLowerCase());
    // Owned read never falls back to a legacy task.
    const missingOwned = await cli(cliArgs(f,
      ['task', 'show', legacy.task.id, '--owned']), 1);
    assert.equal(missingOwned.code, 'OWNED_TASK_NOT_FOUND');
  } finally { cleanup(f.dir); }
});

test('MCP owned opt-in drives the same stores and rejects legacy-unowned envelopes cleanly', async () => {
  const f = fixture();
  try {
    const tools = toolMap(f.ctx);
    const envelope = taskEnvelope(f, [f.a, f.b]);
    const preview = await mcp(tools, 'scopegrain_task_create', {
      input: envelope, owned: true,
    });
    assert.equal(preview.isError, false);
    assert.equal(preview.payload.mode, 'dry-run');
    assert.equal(preview.payload.applied, false);
    assert.equal(preview.payload.task.state, 'PLAN');

    const created = await mcp(tools, 'scopegrain_task_create', {
      input: envelope, owned: true, apply: true,
    });
    assert.equal(created.isError, false);
    assert.equal(created.payload.mode, 'applied');
    assert.equal(created.payload.ownershipConfirmed, true);
    const taskId = created.payload.task.id;
    assert.equal(created.payload.record.id, taskId);

    const got = await mcp(tools, 'scopegrain_get_task', {
      id: taskId, owned: true,
    });
    assert.equal(got.isError, false);
    assert.equal(got.payload.record.id, taskId);
    assert.deepEqual(got.payload.ownership.scope.areaIds, [f.a, f.b].sort());

    const four = created.payload.task.revision;
    const transitionPreview = await mcp(tools, 'scopegrain_task_transition', {
      taskId, to: 'ACT', expectedRevision: four, owned: true,
    });
    assert.equal(transitionPreview.isError, false);
    assert.equal(transitionPreview.payload.task.state, 'ACT');
    const acted = await mcp(tools, 'scopegrain_task_transition', {
      taskId, to: 'ACT', expectedRevision: four, owned: true, apply: true,
    });
    assert.equal(acted.isError, false);
    assert.equal(acted.payload.applied, true);
    assert.equal(acted.payload.task.state, 'ACT');
    assert.equal(acted.payload.updateConfirmed, true);

    const target = (await mcp(tools, 'scopegrain_approval_target', {
      kind: 'task', id: taskId,
    })).payload;
    const approvalPreview = await mcp(tools, 'scopegrain_approval_create', {
      input: { areaIds: [f.a], target: target.target }, owned: true,
    });
    assert.equal(approvalPreview.isError, false);
    assert.equal(approvalPreview.payload.mode, 'dry-run');
    const approval = await mcp(tools, 'scopegrain_approval_create', {
      input: { areaIds: [f.a], target: target.target },
      owned: true, apply: true,
    });
    assert.equal(approval.payload.mode, 'applied');
    assert.equal(approval.payload.ownershipConfirmed, true);
    const approvalId = approval.payload.approval.id;
    const approvalGot = await mcp(tools, 'scopegrain_approval_get', {
      id: approvalId, owned: true,
    });
    assert.equal(approvalGot.payload.record.status, 'pending');
    const answerArgs = {
      input: {
        id: approvalId, expectedRevision: 0,
        expectedTargetDigest: target.target.digest,
        answer: 'approve', actor: 'owner',
      },
      owned: true, apply: true,
    };
    const answered = await mcp(tools, 'scopegrain_approval_answer', answerArgs);
    assert.equal(answered.payload.mode, 'applied');
    assert.equal(answered.payload.approval.status, 'approved');
    const answerNoApply = await mcp(tools, 'scopegrain_approval_answer', {
      ...answerArgs, apply: false,
    });
    assert.equal(answerNoApply.isError, true);
    assert.equal(answerNoApply.payload.error.code, 'INVALID_ARGS');
    const batchOwned = await mcp(tools, 'scopegrain_approval_answer', {
      input: { match: { kind: 'task' }, answer: 'approve', actor: 'owner' },
      owned: true, apply: true,
    });
    assert.equal(batchOwned.isError, true);
    assert.equal(batchOwned.payload.error.code, 'INVALID_ARGS');

    // Legacy envelope without owned:true is UNKNOWN_KEY, never auto-detected.
    const legacyEnvelope = await mcp(tools, 'scopegrain_task_create', {
      input: envelope,
    });
    assert.equal(legacyEnvelope.isError, true);
    assert.equal(legacyEnvelope.payload.error.code, 'UNKNOWN_KEY');
    const flatOwned = await mcp(tools, 'scopegrain_task_create', {
      title: 'x', contract: 'y', authorContext: 'z', scope: [], owned: true,
    });
    assert.equal(flatOwned.isError, true);
    assert.equal(flatOwned.payload.error.code, 'INVALID_ARGS');

    // Session created through the CLI-owned path is readable over MCP owned.
    const sessionInput = await cli(cliArgs(f,
      ['session', 'create', '--task', taskId, '--limit', '2',
        '--owned', '--apply']));
    const sessionId = sessionInput.record.id;
    const sessionGot = await mcp(tools, 'scopegrain_session_get', {
      id: sessionId, owned: true,
    });
    assert.equal(sessionGot.payload.record.id, sessionId);
    const sessionResume = await mcp(tools, 'scopegrain_session_resume', {
      id: sessionId, owned: true, noVantadb: true,
    });
    assert.equal(sessionResume.payload.session.id, sessionId);
    // A legacy-created session is never adopted by the owned reader.
    const legacySession = await cli(cliArgs(f,
      ['session', 'create', '--task', taskId, '--limit', '1', '--apply']));
    const ownedReadOfLegacy = await mcp(tools, 'scopegrain_session_get', {
      id: legacySession.session.id, owned: true,
    });
    assert.equal(ownedReadOfLegacy.isError, true);
    assert.equal(ownedReadOfLegacy.payload.error.code, 'OWNED_SESSION_NOT_FOUND');
  } finally { cleanup(f.dir); }
});

test('owned flow fails closed without an enrolled workspace or valid area grant', async () => {
  const f = fixture({ enrolled: false });
  try {
    const input = writeJson(f.dir, 'inputs/task.json', {
      areaIds: ['00000000-0000-4000-8000-000000000001'],
      task: {
        title: 'No workspace', contract: 'C', authorContext: 'a', scope: [],
      },
    });
    for (const args of [
      ['task', 'create', '--input', input, '--owned'],
      ['workspace', 'show', '--owned'],
      ['approval', 'show', '0'.repeat(64), '--owned'],
      ['session', 'create', '--task', '00000000-0000-4000-8000-000000000001',
        '--limit', '1', '--owned'],
    ]) {
      const err = await cli(cliArgs(f, args), 1);
      assert.equal(err.code, 'WORKSPACE_NOT_FOUND', JSON.stringify(args));
    }
    const tools = toolMap(f.ctx);
    const created = await mcp(tools, 'scopegrain_task_create', {
      input: JSON.parse(fs.readFileSync(input, 'utf8')), owned: true,
    });
    assert.equal(created.isError, true);
    assert.equal(created.payload.error.code, 'WORKSPACE_NOT_FOUND');

    // Legacy task creation still works without any workspace enrollment.
    const legacyInput = writeJson(f.dir, 'inputs/legacy.json', {
      title: 'Legacy no workspace', contract: 'C',
      authorContext: 'a', scope: [],
    });
    const legacy = await cli(cliArgs(f,
      ['task', 'create', '--input', legacyInput, '--apply']));
    assert.equal(legacy.mode, 'applied');
  } finally { cleanup(f.dir); }

  const g = fixture();
  try {
    const unknown = '11111111-1111-4111-8111-111111111111';
    const bad = writeJson(g.dir, 'inputs/bad-area.json', {
      areaIds: [unknown],
      task: { title: 'Bad area', contract: 'C', authorContext: 'a', scope: [] },
    });
    const denied = await cli(cliArgs(g,
      ['task', 'create', '--input', bad, '--owned', '--apply']), 1);
    assert.equal(denied.code, 'SCOPE_DENIED');
    const noAreas = writeJson(g.dir, 'inputs/no-areas.json', {
      task: { title: 'No areas', contract: 'C', authorContext: 'a', scope: [] },
    });
    const invalid = await cli(cliArgs(g,
      ['task', 'create', '--input', noAreas, '--owned']), 1);
    assert.equal(invalid.code, 'INVALID_OWNED_TASK_INPUT');
  } finally { cleanup(g.dir); }
});
