// SPDX-License-Identifier: Apache-2.0
// Archive readers and CLI surface (task a9ff6260): default readers exclude
// archived tasks, audit modes surface them, task show and the viewer API
// still read one archived record, metrics/outcomes keep an audit path, and
// the CLI archive/restore verbs follow preview-by-default.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import { createTask, listTasks, taskFilePath } from '../src/core/tasks.mjs';
import {
  archiveTasks, getArchivedTask, restoreTasks, verifyArchive,
} from '../src/core/archive.mjs';
import { taskMetrics } from '../src/core/worklog.mjs';
import {
  deriveTaskOutcome, listTerminalTaskOutcomes,
} from '../src/core/outcomes.mjs';
import { outcomeMetrics } from '../src/core/metrics.mjs';
import { assembleContextPacket } from '../src/core/context-packet.mjs';
import { runDoctor } from '../src/core/doctor.mjs';
import { createApiQueries } from '../src/api/queries.mjs';
import {
  bootstrappedMiniCtx, cleanup, fakeIO,
} from './helpers.mjs';

const lastJson = (io) => JSON.parse(io.out.stdout[io.out.stdout.length - 1]);

function terminalTask(ctx, title, state) {
  const task = createTask(ctx, {
    title, contract: `contract ${title}`, authorContext: 'fixture',
    scope: ['src'],
  });
  const file = taskFilePath(ctx, task.id);
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  record.state = state;
  record.history.push({
    at: record.updatedAt, event: 'transition', from: 'PLAN', to: state,
    state, revision: record.revision,
  });
  fs.writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
  const mdPath = path.join(path.dirname(file), `${task.id}.md`);
  fs.writeFileSync(mdPath, `# ${title}\n\nstate: ${state}\n`);
  return { record, file, mdPath, mdBytes: fs.readFileSync(mdPath),
    jsonBytes: fs.readFileSync(file) };
}

function fixture() {
  const { dir, ctx } = bootstrappedMiniCtx();
  const open = createTask(ctx, {
    title: 'Open task', contract: 'C', authorContext: 'a', scope: ['src'],
  });
  const closed = terminalTask(ctx, 'Closed task', 'CLOSE');
  const abandoned = terminalTask(ctx, 'Abandoned task', 'ABANDON');
  return { dir, ctx, open, closed, abandoned };
}

async function cli(dir, args) {
  const io = fakeIO();
  const code = await run([...args, '--project', dir], io);
  return {
    code, io,
    out: code === 0 && io.out.stdout.length > 0
      ? JSON.parse(io.out.stdout[io.out.stdout.length - 1]) : null,
    error: code !== 0 && io.out.stderr.length > 0
      ? JSON.parse(io.out.stderr[io.out.stderr.length - 1]).error : null,
  };
}

test('default readers exclude archived tasks; context, metrics, doctor and API agree', async () => {
  const f = fixture();
  try {
    archiveTasks(f.ctx, { apply: true });

    // Task store default vs audit.
    assert.equal(listTasks(f.ctx).tasks.length, 1);
    assert.equal(listTasks(f.ctx, { includeArchived: true }).tasks.length, 3);

    // Context packet sees only the live task.
    const packet = await assembleContextPacket(f.ctx,
      { noVantadb: true, noStructure: true });
    assert.equal(packet.tasks.total, 1);
    assert.equal(packet.tasks.byState.CLOSE, undefined);
    assert.equal(packet.tasks.byState.ABANDON, undefined);

    // Base metrics exclude archived; audit metrics include them.
    const base = taskMetrics(f.ctx);
    assert.equal(base.tasks.total, 1);
    const audit = taskMetrics(f.ctx, { includeArchived: true });
    assert.equal(audit.tasks.total, 3);
    assert.equal(audit.tasks.byState.CLOSE, 1);
    assert.equal(audit.tasks.byState.ABANDON, 1);

    // Outcomes: default excludes archived, audit includes them, and a
    // single archived task stays derivable by id.
    assert.equal(listTerminalTaskOutcomes(f.ctx).length, 0);
    const auditedOutcomes = listTerminalTaskOutcomes(f.ctx,
      { includeArchived: true });
    assert.equal(auditedOutcomes.length, 2);
    const derived = deriveTaskOutcome(f.ctx, f.closed.record.id);
    assert.equal(derived.terminalState, 'CLOSE');
    assert.equal(outcomeMetrics(f.ctx).count, 0);
    assert.equal(outcomeMetrics(f.ctx, { includeArchived: true }).count, 2);

    // Viewer API: list/workspace/metrics exclude archived; detail + doc
    // read one archived record explicitly.
    const q = createApiQueries(f.ctx);
    const liveList = q.tasks({});
    assert.equal(liveList.tasks.length, 1);
    assert.equal(liveList.tasks[0].id, f.open.id);
    assert.equal(q.workspace().counts.tasks, 1);
    assert.equal(q.metrics().tasks.total, 1);
    const detail = q.task(f.closed.record.id);
    assert.equal(detail.task.state, 'CLOSE');
    assert.equal(detail.archived, true);
    assert.ok(typeof detail.archivedAt === 'string');
    const doc = q.taskDoc(f.closed.record.id);
    assert.equal(doc.archived, true);
    assert.match(doc.doc, /Closed task/);
    assert.equal(q.task(f.open.id).archived, undefined);

    // Doctor scans live records only; archived pairs do not surface as
    // malformed or stale task docs.
    const report = runDoctor(f.ctx, { docsCliDrift: false });
    const userArtifacts = report.checks.find(
      (c) => c.name === 'user-artifacts');
    assert.ok(userArtifacts, 'doctor exposes user-artifacts');
    assert.equal(userArtifacts.ok, true,
      `user-artifacts failed: ${userArtifacts.detail}`);
    assert.equal(userArtifacts.checked, 1);
    const taskDocs = report.checks.find((c) => c.name === 'task-docs');
    assert.ok(taskDocs?.ok, `task-docs failed: ${taskDocs?.detail}`);
    assert.deepEqual(
      report.checks.flatMap((c) => c.malformed ?? [])
        .filter((m) => String(m).includes('Closed task')), []);
  } finally { cleanup(f.dir); }
});

test('CLI task archive/restore previews by default and applies cleanly', async () => {
  const f = fixture();
  try {
    // Preview writes nothing.
    const preview = await cli(f.dir, ['task', 'archive']);
    assert.equal(preview.code, 0);
    assert.equal(preview.out.mode, 'dry-run');
    assert.equal(preview.out.selected, 2);
    assert.equal(fs.existsSync(f.closed.file), true);
    assert.equal(fs.existsSync(path.join(f.dir,
      '.scopegrain/archive/manifest.json')), false);

    const applied = await cli(f.dir, ['task', 'archive', '--apply']);
    assert.equal(applied.code, 0);
    assert.equal(applied.out.mode, 'applied');
    assert.equal(applied.out.archived, 2);
    assert.equal(applied.out.backup.verified, true);
    assert.equal(verifyArchive(f.ctx).ok, true);

    // Default list is compact: one live task only.
    const list = await cli(f.dir, ['task', 'list']);
    assert.equal(list.code, 0);
    assert.equal(list.out.tasks.length, 1);
    assert.equal(list.out.tasks[0].id, f.open.id);

    // Audit/history list includes archived entries (full and summary).
    const audit = await cli(f.dir, ['task', 'list', '--include-archived']);
    assert.equal(audit.code, 0);
    assert.equal(audit.out.tasks.length, 3);
    assert.equal(audit.out.archived.count, 2);
    assert.equal(audit.out.tasks.find(
      (t) => t.id === f.closed.record.id).archived, true);
    const summary = await cli(f.dir,
      ['task', 'list', '--include-archived', '--summary', '--state', 'CLOSE']);
    assert.equal(summary.code, 0);
    assert.equal(summary.out.tasks.length, 1);
    assert.equal(summary.out.tasks[0].archived, true);
    assert.equal(summary.out.tasks[0].state, 'CLOSE');

    // task show reads archived by id and slug, and keeps live output shape.
    const archivedShow = await cli(f.dir,
      ['task', 'show', f.closed.record.id]);
    assert.equal(archivedShow.code, 0);
    assert.equal(archivedShow.out.archived, true);
    assert.equal(archivedShow.out.state, 'CLOSE');
    assert.ok(typeof archivedShow.out.archivedAt === 'string');
    const archivedBySlug = await cli(f.dir,
      ['task', 'show', f.closed.record.slug]);
    assert.equal(archivedBySlug.code, 0);
    assert.equal(archivedBySlug.out.id, f.closed.record.id);
    const liveShow = await cli(f.dir, ['task', 'show', f.open.id]);
    assert.equal(liveShow.code, 0);
    assert.equal(liveShow.out.archived, undefined);
    assert.ok(liveShow.out.nextSteps, 'live task show keeps nextSteps');

    // Metrics base excludes archived; --include-archived includes them.
    const metricsBase = await cli(f.dir, ['metrics']);
    assert.equal(metricsBase.code, 0);
    assert.equal(metricsBase.out.tasks.total, 1);
    const metricsAudit = await cli(f.dir,
      ['metrics', '--include-archived']);
    assert.equal(metricsAudit.code, 0);
    assert.equal(metricsAudit.out.tasks.total, 3);
    assert.equal(metricsAudit.out.tasks.byState.CLOSE, 1);

    // Restore preview then apply one by positional ID.
    const restorePreview = await cli(f.dir,
      ['task', 'restore', f.closed.record.id]);
    assert.equal(restorePreview.code, 0);
    assert.equal(restorePreview.out.mode, 'dry-run');
    assert.equal(fs.existsSync(f.closed.file), false);
    const restored = await cli(f.dir,
      ['task', 'restore', f.closed.record.id, '--apply']);
    assert.equal(restored.code, 0);
    assert.equal(restored.out.restored, 1);
    assert.deepEqual(fs.readFileSync(f.closed.file), f.closed.jsonBytes);
    assert.deepEqual(fs.readFileSync(f.closed.mdPath), f.closed.mdBytes);
    assert.equal(getArchivedTask(f.ctx, f.abandoned.record.id).state,
      'ABANDON');
    const liveAgain = await cli(f.dir, ['task', 'show', f.closed.record.id]);
    assert.equal(liveAgain.code, 0);
    assert.equal(liveAgain.out.archived, undefined);

    // Restore the rest with --all.
    const restoreAll = await cli(f.dir,
      ['task', 'restore', '--all', '--apply']);
    assert.equal(restoreAll.code, 0);
    assert.equal(restoreAll.out.restored, 1);
    assert.equal(listTasks(f.ctx).tasks.length, 3);
    assert.equal(verifyArchive(f.ctx).ok, true);
  } finally { cleanup(f.dir); }
});

test('CLI archive/restore argument validation fails closed', async () => {
  const f = fixture();
  try {
    const badState = await cli(f.dir, ['task', 'archive', '--state', 'PLAN']);
    assert.equal(badState.code, 2);
    assert.equal(badState.error.code, 'INVALID_ARGS');
    const nonTerminalId = await cli(f.dir,
      ['task', 'archive', '--id', f.open.id]);
    assert.equal(nonTerminalId.code, 1);
    assert.equal(nonTerminalId.error.code, 'INVALID_STATE');
    const emptyRestore = await cli(f.dir, ['task', 'restore']);
    assert.equal(emptyRestore.code, 2);
    assert.equal(emptyRestore.error.code, 'INVALID_ARGS');
    const missing = await cli(f.dir,
      ['task', 'restore', '--id', '11111111-2222-4333-8444-555555555555']);
    assert.equal(missing.code, 1);
    assert.equal(missing.error.code, 'ARCHIVE_NOT_FOUND');
    // No record changed.
    assert.equal(listTasks(f.ctx).tasks.length, 3);
    assert.equal(fs.existsSync(path.join(f.dir,
      '.scopegrain/archive/manifest.json')), false);
  } finally { cleanup(f.dir); }
});
