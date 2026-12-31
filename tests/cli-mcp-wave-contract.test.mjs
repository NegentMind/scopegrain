// SPDX-License-Identifier: Apache-2.0
// CLI/MCP contract wave: uniform {mode,applied,task} envelopes, common MCP
// error envelope {error:{...}} + structuredContent, live operationError
// codes, structured REVISION_MISMATCH fields, strict MCP schemas and context
// parity arguments. Fixtures are declarations, not proof of identity.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import { createTask, taskFilePath, getTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { err, toErrorPayload } from '../src/core/errors.mjs';
import { operationErrors } from '../src/core/operations.mjs';
import {
  OPERATION_BASE_ERROR_CODES, OPERATION_WRITE_ERROR_CODES, RETRYABLE_CODES,
} from '../src/core/error-codes.mjs';
import {
  bootstrappedMiniCtx, cleanup, fakeIO,
} from './helpers.mjs';

import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));

function lastJson(io) {
  return JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
}
function lastErr(io) {
  return JSON.parse(io.out.stderr[io.out.stderr.length - 1]).error;
}
const BASE = { title: 'T', contract: 'C', authorContext: 'a', scope: ['src/x'] };

function liveErrCodes(root = ROOT) {
  const codes = new Set();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.name.endsWith('.mjs')) {
        const text = fs.readFileSync(abs, 'utf8');
        for (const m of text.matchAll(/err\(\s*'([A-Z][A-Z0-9_]*)'\s*,/g)) {
          codes.add(m[1]);
        }
      }
    }
  };
  walk(path.join(root, 'src'));
  return codes;
}

test('toErrorPayload preserves structured error fields', () => {
  const e = err('REVISION_MISMATCH', 'stale');
  e.expectedRevision = 2;
  e.actualRevision = 3;
  assert.deepEqual(toErrorPayload(e), {
    code: 'REVISION_MISMATCH', message: 'stale', retryable: true,
    expectedRevision: 2, actualRevision: 3,
  });
  const m = err('MALFORMED_JSON', 'bad');
  m.line = 2; m.column = 5; m.position = 10;
  assert.deepEqual(toErrorPayload(m), {
    code: 'MALFORMED_JSON', message: 'bad', retryable: false,
    line: 2, column: 5, position: 10,
  });
});

test('CLI task mutations return {mode,applied,task} in preview and apply', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = createTask(ctx, { ...BASE, steps: [{ name: 'a' }] });
    const other = createTask(ctx, { ...BASE, title: 'Other' });
    const call = async (args, expected = 0) => {
      const io = fakeIO();
      const code = await run([...args, '--project', dir], io);
      assert.equal(code, expected, JSON.stringify(io.out));
      return lastJson(io);
    };
    const assertEnvelope = (out, mode, id) => {
      assert.equal(out.mode, mode);
      assert.equal(out.applied, mode === 'applied');
      assert.equal(out.task.id, id);
      assert.ok(Number.isInteger(out.task.revision));
    };
    const verbs = [
      ['meta', ['--revision', '0', '--data',
        JSON.stringify({ set: { priority: 'p2' } })], task.id],
      ['note', ['--revision', '1', '--text', 'hello'], task.id],
      ['step', ['--revision', '2', '--index', '0', '--status', 'done'],
        task.id],
      ['disposition', ['--revision', '3', 'deferred', '--reason', 'wait'],
        task.id],
      ['link', ['--revision', '4', other.id], task.id],
      ['unlink', ['--revision', '5', other.id], task.id],
      ['transition', ['--revision', '6', 'ACT'], task.id],
    ];
    for (const [sub, args, id] of verbs) {
      const dry = await call(['task', sub, id, ...args]);
      assertEnvelope(dry, 'dry-run', id);
      const applied = await call(['task', sub, id, ...args, '--apply']);
      assertEnvelope(applied, 'applied', id);
    }
    // authorize / reassess: light organic-sdd records.
    const assessment = {
      schemaVersion: 1, request: 'r', intent: 'change',
      authorization: { status: 'missing', actor: null, reference: null },
      understanding: 'sufficient', uncertainty: 'resolved',
      risk: 'contained', riskCategories: [], continuity: 'diff-sufficient',
      evidence: ['fixture'], preferredRoute: 'auto',
    };
    const authTask = createTask(ctx, { ...BASE, methodology: assessment });
    const authDry = await call(['task', 'authorize', authTask.id,
      '--revision', '0', '--actor', 'owner', '--reference', 'ref']);
    assertEnvelope(authDry, 'dry-run', authTask.id);
    const authApplied = await call(['task', 'authorize', authTask.id,
      '--revision', '0', '--actor', 'owner', '--reference', 'ref',
      '--apply']);
    assertEnvelope(authApplied, 'applied', authTask.id);
    const reassessDry = await call(['task', 'reassess', authTask.id,
      '--revision', '1', '--data', JSON.stringify(assessment)]);
    assertEnvelope(reassessDry, 'dry-run', authTask.id);
    const reassessApplied = await call(['task', 'reassess', authTask.id,
      '--revision', '1', '--data', JSON.stringify(assessment), '--apply']);
    assertEnvelope(reassessApplied, 'applied', authTask.id);
    // repair: wedged stored evidence.
    const rep = createTask(ctx, { ...BASE, title: 'Repair' });
    const file = taskFilePath(ctx, rep.id);
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    stored.verification = { bogus: true };
    fs.writeFileSync(file, JSON.stringify(stored, null, 2) + '\n');
    const repairArgs = ['task', 'repair', rep.id, '--revision', '0',
      '--clear', 'verification', '--reason', 'r', '--actor', 'owner'];
    const repairDry = await call(repairArgs);
    assertEnvelope(repairDry, 'dry-run', rep.id);
    const repairApplied = await call([...repairArgs, '--apply']);
    assertEnvelope(repairApplied, 'applied', rep.id);
    // transition CLOSE keeps document and adds activeTask:null.
    const closing = createTask(ctx, { ...BASE, title: 'Close',
      authorContext: 'ctx-a' });
    const evidence = path.join(dir, 'close-evidence.json');
    fs.writeFileSync(evidence, JSON.stringify({
      verification: { checks: [{ command: 'test', cwd: '.', status: 'pass', evidence: 'x' }] },
      review: { mode: 'fresh', reviewer: 'r', authorContext: 'ctx-a',
        reviewerContext: 'ctx-b', verdict: 'approve' },
    }));
    let rev = closing.revision;
    const steps = [
      ['ACT', []], ['VERIFY', ['--evidence', evidence]],
      ['EVALUATE', []], ['REVIEW', []], ['ACCEPT', []],
    ];
    for (const [to, extra] of steps) {
      const out = await call(['task', 'transition', closing.id, to,
        '--revision', String(rev), ...extra, '--apply']);
      assertEnvelope(out, 'applied', closing.id);
      rev += 1;
    }
    const closed = await call(['task', 'transition', closing.id, 'CLOSE',
      '--revision', String(rev), '--apply']);
    assertEnvelope(closed, 'applied', closing.id);
    assert.equal(closed.task.state, 'CLOSE');
    assert.equal(closed.activeTask, null);
    assert.equal(typeof closed.document.changed, 'boolean');
    assert.equal(getTask(ctx, closing.id).state, 'CLOSE');
  } finally { cleanup(dir); }
});

test('REVISION_MISMATCH carries expectedRevision/actualRevision in CLI payload', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = createTask(ctx, BASE);
    const io = fakeIO();
    const code = await run(['task', 'meta', task.id, '--project', dir,
      '--revision', '9', '--data', JSON.stringify({ set: { priority: 'p2' } })],
    io);
    assert.equal(code, 1);
    const error = lastErr(io);
    assert.equal(error.code, 'REVISION_MISMATCH');
    assert.equal(error.expectedRevision, 9);
    assert.equal(error.actualRevision, 0);
    assert.equal(error.retryable, true);
  } finally { cleanup(dir); }
});

test('operationErrors derives only live codes from the single taxonomy table', () => {
  const live = liveErrCodes();
  const declared = [...OPERATION_BASE_ERROR_CODES, ...OPERATION_WRITE_ERROR_CODES];
  for (const code of declared) {
    assert.ok(live.has(code), `operationErrors advertises dead code ${code}`);
  }
  for (const kind of ['read-only', 'local-write']) {
    for (const entry of operationErrors(kind)) {
      assert.ok(live.has(entry.code), `${kind}: ${entry.code} is not live`);
      assert.equal(entry.retryable, RETRYABLE_CODES.includes(entry.code));
    }
  }
  const base = operationErrors('read-only').map((e) => e.code);
  const write = operationErrors('local-write').map((e) => e.code);
  for (const gone of ['FORBIDDEN_PATH', 'APPROVAL_REQUIRED', 'CAS_MISMATCH',
    'STATE_CONFLICT']) {
    assert.ok(!base.includes(gone) && !write.includes(gone),
      `non-emitted descriptor code still advertised: ${gone}`);
  }
  for (const expected of ['TASK_NOT_FOUND', 'METHODOLOGY_REQUIRED',
    'METHODOLOGY_BLOCKED', 'OWNED_TASK_REPAIR_UNSUPPORTED']) {
    assert.ok(write.includes(expected), `missing live code ${expected}`);
  }
});

test('generated error-code docs cover every live code in ES and EN', () => {
  const live = liveErrCodes();
  for (const rel of ['docs/error-codes.md', 'docs/en/error-codes.md']) {
    const doc = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const code of live) {
      assert.ok(doc.includes(`\`${code}\``),
        `${rel} omits live error code ${code}`);
    }
    for (const retryable of RETRYABLE_CODES) {
      assert.ok(doc.includes(`\`${retryable}\``),
        `${rel} omits RETRYABLE_CODES entry ${retryable}`);
    }
    assert.match(doc, new RegExp(`${live.size} (?:códigos|codes|distinct codes)`));
  }
});

test('MCP error envelope is {error:{...}} in text and structuredContent', async () => {
  const { z } = await import('zod');
  const { createMCPTools } = await import('../src/mcp/server.mjs');
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const tools = new Map(createMCPTools(ctx, z).map((t) => [t.name, t]));
    const task = createTask(ctx, BASE);
    const res = await tools.get('scopegrain_task_transition').handler({
      taskId: task.id, to: 'ACT', expectedRevision: 7, apply: true,
    });
    assert.equal(res.isError, true);
    const text = JSON.parse(res.content[0].text);
    assert.deepEqual(Object.keys(text), ['error']);
    assert.equal(text.error.code, 'REVISION_MISMATCH');
    assert.equal(text.error.expectedRevision, 7);
    assert.equal(text.error.actualRevision, 0);
    assert.equal(text.error.retryable, true);
    assert.deepEqual(res.structuredContent, text);
    // Success results keep structuredContent equal to the text payload.
    const ok = await tools.get('scopegrain_get_task').handler({ id: task.id });
    assert.equal(ok.structuredContent.id, task.id);
    assert.equal(ok.structuredContent.nextSteps.state, 'PLAN');
    assert.equal(JSON.parse(ok.content[0].text).id, task.id);
  } finally { cleanup(dir); }
});

test('MCP task_meta/task_disposition preview by default and apply with envelope', async () => {
  const { z } = await import('zod');
  const { createMCPTools } = await import('../src/mcp/server.mjs');
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const tools = new Map(createMCPTools(ctx, z).map((t) => [t.name, t]));
    const task = createTask(ctx, BASE);
    const meta = tools.get('scopegrain_task_meta');
    const dry = await meta.handler({ id: task.id, expectedRevision: 0,
      set: { priority: 'p1' } });
    const dryPayload = JSON.parse(dry.content[0].text);
    assert.equal(dryPayload.mode, 'dry-run');
    assert.equal(dryPayload.applied, false);
    assert.equal(dryPayload.task.priority, 'p1');
    assert.equal(getTask(ctx, task.id).priority, undefined);
    const applied = await meta.handler({ id: task.id, expectedRevision: 0,
      set: { priority: 'p1' }, apply: true });
    const appliedPayload = JSON.parse(applied.content[0].text);
    assert.equal(appliedPayload.mode, 'applied');
    assert.equal(appliedPayload.applied, true);
    assert.equal(getTask(ctx, task.id).priority, 'p1');
    const disp = tools.get('scopegrain_task_disposition');
    const dispDry = await disp.handler({ id: task.id, expectedRevision: 1,
      kind: 'deferred' });
    assert.equal(JSON.parse(dispDry.content[0].text).mode, 'dry-run');
    const dispApply = await disp.handler({ id: task.id, expectedRevision: 1,
      kind: 'deferred', apply: true });
    const dispPayload = JSON.parse(dispApply.content[0].text);
    assert.equal(dispPayload.mode, 'applied');
    assert.equal(dispPayload.task.disposition.kind, 'deferred');
  } finally { cleanup(dir); }
});

test('MCP schemas are strict where the core validators are closed', async () => {
  const { z } = await import('zod');
  const { createMCPTools } = await import('../src/mcp/server.mjs');
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const tools = new Map(createMCPTools(ctx, z).map((t) => [t.name, t]));
    const meta = tools.get('scopegrain_task_meta').config.inputSchema;
    assert.equal(meta.set.safeParse({ priority: 'p1' }).success, true);
    assert.equal(meta.set.safeParse({ notSettable: 1 }).success, false);
    const create = tools.get('scopegrain_task_create').config.inputSchema;
    assert.equal(create.relations.safeParse({ see: ['x'] }).success, true);
    assert.equal(create.relations.safeParse({ bogus: ['x'] }).success, false);
    const assessment = {
      schemaVersion: 1, request: 'r', intent: 'change',
      authorization: { status: 'missing', actor: null, reference: null },
      understanding: 'sufficient', uncertainty: 'resolved',
      risk: 'contained', riskCategories: [], continuity: 'diff-sufficient',
      evidence: ['e'],
    };
    assert.equal(create.methodology.safeParse(assessment).success, true);
    assert.equal(create.methodology.safeParse({ ...assessment, extra: 1 })
      .success, false);
    const goal = tools.get('scopegrain_goal_create').config.inputSchema;
    assert.equal(goal.metrics.safeParse(['label']).success, true);
    assert.equal(goal.metrics.safeParse([{ name: 'n', operator: 'eq',
      target: 1 }]).success, true);
    assert.equal(goal.metrics.safeParse({ a: 1 }).success, false);
    assert.equal(goal.metrics.safeParse([{ name: 'n', operator: 'neq',
      target: 1 }]).success, false);
    const wp = tools.get('scopegrain_workflow_packet').config.inputSchema;
    assert.equal(wp.mode.safeParse('interactive').success, true);
    assert.equal(wp.mode.safeParse('bad mode with space').success, false);
  } finally { cleanup(dir); }
});

test('MCP context accepts tokenBudget, fields and compact', async () => {
  const { z } = await import('zod');
  const { createMCPTools } = await import('../src/mcp/server.mjs');
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const tools = new Map(createMCPTools(ctx, z).map((t) => [t.name, t]));
    const context = tools.get('scopegrain_context');
    const schema = context.config.inputSchema;
    for (const key of ['tokenBudget', 'fields', 'compact']) {
      assert.ok(schema[key], `context schema omits ${key}`);
    }
    const projected = await context.handler({
      noVantadb: true, noStructure: true, fields: 'schemaVersion,tasks',
      tokenBudget: 5000, compact: true,
    });
    const payload = JSON.parse(projected.content[0].text);
    // wrapUntrusted adds trust/source; the requested fields are kept.
    for (const key of ['schemaVersion', 'tasks', 'trust', 'source']) {
      assert.ok(Object.hasOwn(payload, key), `missing ${key}`);
    }
    assert.ok(!Object.hasOwn(payload, 'worklog'));
    assert.equal(Object.hasOwn(payload, 'project'), false);
    const full = await context.handler({
      noVantadb: true, noStructure: true, tokenBudget: 5000,
    });
    const fullPayload = JSON.parse(full.content[0].text);
    assert.equal(fullPayload.budget.requestedTokens, 5000);
    assert.ok(fullPayload.mcpParity);
  } finally { cleanup(dir); }
});
