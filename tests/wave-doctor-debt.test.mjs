// SPDX-License-Identifier: Apache-2.0
// Task 85e6d370: actionable operational debt in doctor/context - early
// outbox warning threshold, stale structure index command and stale derived
// task docs. All warnings are non-blocking and read-only.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { resolveContext } from '../src/core/context.mjs';
import {
  outboxWarningThreshold, assembleContextPacket,
} from '../src/core/context-packet.mjs';
import { runDoctor } from '../src/core/doctor.mjs';
import { loadJournalPolicy } from '../src/core/policy.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { writeTaskDoc, taskDocPath } from '../src/core/taskdoc.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  scanStructure, writeStructureIndex,
} from '../src/discovery/structure.mjs';
import {
  cleanup, writeFile, makeTempDir, writeJson,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const JOURNAL_HEAD = '.scopegrain/state/journal/head.json';

function workspaceFixture() {
  const { dir, ctx } = bootstrappedMiniCtx({
    name: 'debt-fixture', locale: 'es', hosts: [],
    paths: {
      plans: '.scopegrain/plans', tasks: '.scopegrain/tasks',
      reports: '.scopegrain/reports', research: '.scopegrain/research',
      decisions: '.scopegrain/decisions', memory: '.scopegrain/memory',
      state: '.scopegrain/state',
    },
  });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'project', name: 'Project' }],
  });
  applyPlan(dir, [prepared.file]);
  return { dir, ctx: resolveContext({ project: dir }) };
}

function writePendingOutbox(dir, count, { ageMs = 0 } = {}) {
  for (let i = 0; i < count; i += 1) {
    const id = `123e4567-e89b-42d3-a456-${String(i).padStart(12, '0')}`;
    const rel = `.scopegrain/state/journal/outbox/${id}.json`;
    writeJson(dir, rel, {
      schemaVersion: 1, operationId: id, intentDigest: 'a'.repeat(64),
    });
    if (ageMs > 0) {
      const abs = path.join(dir, ...rel.split('/'));
      const at = new Date(Date.now() - ageMs);
      fs.utimesSync(abs, at, at);
    }
  }
}

test('outbox threshold defaults to 1% and accepts an explicit override', () => {
  const max = loadJournalPolicy().maxPendingOperations;
  assert.equal(outboxWarningThreshold(max), Math.ceil(max * 0.01));
  assert.equal(outboxWarningThreshold(max, 3), 3);
  assert.equal(outboxWarningThreshold(0), 1);
  assert.equal(outboxWarningThreshold(max, 0), Math.ceil(max * 0.01));
});

test('doctor: outbox warning appears at the threshold with count, age and fix',
  () => {
    const { dir, ctx } = bootstrappedMiniCtx({
      name: 'debt-doc', locale: 'es', hosts: [],
      paths: {
        plans: '.scopegrain/plans', tasks: '.scopegrain/tasks',
        reports: '.scopegrain/reports', research: '.scopegrain/research',
        decisions: '.scopegrain/decisions', memory: '.scopegrain/memory',
        state: '.scopegrain/state',
      },
    });
    try {
      const max = loadJournalPolicy().maxPendingOperations;
      const threshold = Math.ceil(max * 0.01);
      // Below threshold: informational only, no journal warning.
      writeJson(dir, JOURNAL_HEAD, {
        schemaVersion: 1, lastSequence: 1, activeOperation: null,
        pendingOperations: threshold - 1,
      });
      let report = runDoctor(ctx, { installRoot: lifecycleInstallRoot() });
      let check = report.checks.find((c) => c.name === 'journal');
      assert.equal(check.ok, true, check.detail);
      assert.ok(!report.warnings.some((w) => w.startsWith('journal:')));

      // At the threshold: non-blocking warning, count + oldest + exact fix.
      writeJson(dir, JOURNAL_HEAD, {
        schemaVersion: 1, lastSequence: 1, activeOperation: null,
        pendingOperations: threshold,
      });
      writePendingOutbox(dir, 2, { ageMs: 30 * 24 * 3600 * 1000 });
      report = runDoctor(ctx, { installRoot: lifecycleInstallRoot(),
        outboxWarnThreshold: threshold });
      check = report.checks.find((c) => c.name === 'journal');
      assert.equal(check.ok, false);
      assert.equal(check.severity, 'warning');
      assert.equal(check.pending, threshold);
      assert.equal(check.threshold, threshold);
      assert.equal(check.maxPendingOperations, max);
      assert.match(check.detail, new RegExp(`${threshold} pending projection`));
      assert.match(check.detail, /oldest index \d{4}-\d{2}-\d{2}T/);
      assert.match(check.detail, /above outbox warning threshold/);
      assert.match(check.fix, /vantadb sync --project \. --apply/);
      assert.match(check.fix, /journal compact --project \. --retire-pending/);
      assert.ok(report.warnings.some((w) => w.startsWith('journal:')));
      assert.equal(check.severity, 'warning');
      // Warnings never count as failures.
      assert.ok(!report.checks.some((c) => c.name === 'journal'
        && !c.ok && c.severity !== 'warning'));
    } finally { cleanup(dir); }
  });

test('doctor: aged pending outbox warns below the count threshold (M-07)',
  () => {
    const { dir, ctx } = bootstrappedMiniCtx({
      name: 'debt-age', locale: 'es', hosts: [],
      paths: {
        plans: '.scopegrain/plans', tasks: '.scopegrain/tasks',
        reports: '.scopegrain/reports', research: '.scopegrain/research',
        decisions: '.scopegrain/decisions', memory: '.scopegrain/memory',
        state: '.scopegrain/state',
      },
    });
    try {
      const max = loadJournalPolicy().maxPendingOperations;
      const threshold = Math.ceil(max * 0.01);
      writeJson(dir, JOURNAL_HEAD, {
        schemaVersion: 1, lastSequence: 1, activeOperation: null,
        pendingOperations: 1,
      });
      writePendingOutbox(dir, 1, { ageMs: 2 * 24 * 3600 * 1000 });
      let report = runDoctor(ctx, { installRoot: lifecycleInstallRoot() });
      let check = report.checks.find((c) => c.name === 'journal');
      assert.equal(check.ok, true, check.detail);

      writePendingOutbox(dir, 0);
      // Replace old index mtime with 8 days.
      const rel = '.scopegrain/state/journal/outbox/'
        + '123e4567-e89b-42d3-a456-000000000000.json';
      const old = new Date(Date.now() - 8 * 24 * 3600 * 1000);
      fs.utimesSync(path.join(dir, ...rel.split('/')), old, old);
      report = runDoctor(ctx, { installRoot: lifecycleInstallRoot() });
      check = report.checks.find((c) => c.name === 'journal');
      assert.equal(check.ok, false);
      assert.equal(check.severity, 'warning');
      assert.equal(check.pending, 1);
      assert.ok(check.pending < threshold);
      assert.match(check.detail, /1 pending projection\(s\)/);
      assert.match(check.detail, /older than 7 day\(s\)/);
      assert.match(check.fix, /vantadb sync --project \. --apply/);
      assert.match(check.fix, /journal compact --project \. --retire-pending/);
    } finally { cleanup(dir); }
  });

test('doctor: configurable outbox threshold changes when the warning fires',
  () => {
    const { dir, ctx } = bootstrappedMiniCtx({
      name: 'debt-doc-cfg', locale: 'es', hosts: [],
      paths: {
        plans: '.scopegrain/plans', tasks: '.scopegrain/tasks',
        reports: '.scopegrain/reports', research: '.scopegrain/research',
        decisions: '.scopegrain/decisions', memory: '.scopegrain/memory',
        state: '.scopegrain/state',
      },
    });
    try {
      writeJson(dir, JOURNAL_HEAD, {
        schemaVersion: 1, lastSequence: 1, activeOperation: null,
        pendingOperations: 2,
      });
      const below = runDoctor(ctx, { installRoot: lifecycleInstallRoot(),
        outboxWarnThreshold: 3 });
      assert.equal(
        below.checks.find((c) => c.name === 'journal').ok, true);
      const at = runDoctor(ctx, { installRoot: lifecycleInstallRoot(),
        outboxWarnThreshold: 2 });
      const check = at.checks.find((c) => c.name === 'journal');
      assert.equal(check.ok, false);
      assert.equal(check.severity, 'warning');
      assert.match(check.detail, /2 pending projection/);
      assert.match(check.detail, /warning threshold \(2 = 1% of/);
    } finally { cleanup(dir); }
  });

test('doctor: stale structure index warns with refresh command, fresh passes',
  () => {
    const { dir, ctx } = workspaceFixture();
    try {
      writeFile(dir, 'src/a.mjs', 'export const a = 1;\n');
      writeStructureIndex(ctx, scanStructure(dir));
      let report = runDoctor(ctx, { installRoot: lifecycleInstallRoot() });
      let check = report.checks.find((c) => c.name === 'structure-index');
      assert.equal(check.ok, true, check.detail);

      writeFile(dir, 'src/b.mjs', 'export const b = 2;\n');
      const before = fs.readFileSync(path.join(dir,
        '.scopegrain/state/cache/structure-index.json'));
      report = runDoctor(ctx, { installRoot: lifecycleInstallRoot() });
      check = report.checks.find((c) => c.name === 'structure-index');
      assert.equal(check.ok, false);
      assert.equal(check.severity, 'warning');
      assert.match(check.detail, /structure index stale/);
      assert.match(check.detail, /structure refresh --project \. --apply/);
      assert.match(check.fix, /structure refresh --project \. --apply/);
      assert.ok(!report.checks.some((c) => c.name === 'structure-index'
        && c.severity !== 'warning'));
      // Doctor is read-only: stale index bytes untouched.
      assert.deepEqual(fs.readFileSync(path.join(dir,
        '.scopegrain/state/cache/structure-index.json')), before);
    } finally { cleanup(dir); }
  });

test('doctor: stale derived task docs warn without rewriting the markdown',
  () => {
    const { dir, ctx } = workspaceFixture();
    try {
      let report = runDoctor(ctx, { installRoot: lifecycleInstallRoot() });
      let check = report.checks.find((c) => c.name === 'task-docs');
      assert.equal(check.ok, true);
      assert.equal(check.detail, 'no derived task docs');

      const task = createTask(ctx, {
        title: 'Doc task', contract: 'C', authorContext: 'author', scope: [],
      });
      writeTaskDoc(ctx, task.id);
      report = runDoctor(ctx, { installRoot: lifecycleInstallRoot() });
      check = report.checks.find((c) => c.name === 'task-docs');
      assert.equal(check.ok, true, check.detail);

      const mdAbs = taskDocPath(ctx, task.id);
      const beforeMove = fs.readFileSync(mdAbs, 'utf8');
      transitionTask(ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
      // Force drift deterministically: the mutation itself refreshes the
      // existing snapshot, so restore the pre-transition bytes as the stale
      // document to diagnose without rewriting it.
      fs.writeFileSync(mdAbs, beforeMove);
      const before = fs.readFileSync(mdAbs, 'utf8');
      report = runDoctor(ctx, { installRoot: lifecycleInstallRoot() });
      check = report.checks.find((c) => c.name === 'task-docs');
      assert.equal(check.ok, false);
      assert.equal(check.severity, 'warning');
      assert.equal(check.stale, 1);
      assert.deepEqual(check.staleIds, [task.id]);
      assert.match(check.detail, /1 of 1 derived task doc\(s\) stale/);
      assert.match(check.fix, /task doc --project \. <id> --apply/);
      assert.equal(fs.readFileSync(mdAbs, 'utf8'), before);

      // Regenerating clears the warning.
      writeTaskDoc(ctx, task.id);
      report = runDoctor(ctx, { installRoot: lifecycleInstallRoot() });
      assert.equal(
        report.checks.find((c) => c.name === 'task-docs').ok, true);
    } finally { cleanup(dir); }
  });

test('doctor: declared-only optional paths report state without failing (B-04)',
  () => {
    const { dir, ctx } = workspaceFixture();
    try {
      const report = runDoctor(ctx, { installRoot: lifecycleInstallRoot() });
      for (const key of ['strategy', 'avance', 'wiki', 'references']) {
        const check = report.checks.find((c) => c.name === `paths.${key}`);
        assert.ok(check, `missing paths.${key} check`);
        assert.equal(check.ok, true);
        assert.equal(check.optional, true);
        assert.equal(check.runtimeConsumer, false);
        assert.match(check.detail, /optional declared path; no runtime consumer/);
      }
    } finally { cleanup(dir); }
  });

test('context packet emits the same actionable debt warnings', async () => {
  const { dir, ctx } = workspaceFixture();
  try {
    const max = loadJournalPolicy().maxPendingOperations;
    const threshold = Math.ceil(max * 0.01);
    writeJson(dir, JOURNAL_HEAD, {
      schemaVersion: 1, lastSequence: 1, activeOperation: null,
      pendingOperations: threshold,
    });
    writePendingOutbox(dir, 2, { ageMs: 10 * 24 * 3600 * 1000 });

    writeFile(dir, 'src/a.mjs', 'export const a = 1;\n');
    writeStructureIndex(ctx, scanStructure(dir));
    writeFile(dir, 'src/b.mjs', 'export const b = 2;\n');

    const task = createTask(ctx, {
      title: 'Context doc task', contract: 'C', authorContext: 'author',
      scope: [],
    });
    writeTaskDoc(ctx, task.id);
    const mdAbs = taskDocPath(ctx, task.id);
    const beforeMove = fs.readFileSync(mdAbs, 'utf8');
    transitionTask(ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
    fs.writeFileSync(mdAbs, beforeMove);

    const packet = await assembleContextPacket(ctx, {
      noVantadb: true, structureDebounceMs: 0,
      outboxWarnThreshold: threshold,
    });
    assert.ok(packet.warnings.some((w) =>
      w.startsWith('journal outbox:') && w.includes(
        `${threshold} pending projection`) && w.includes('oldest index')
      && w.includes('vantadb sync --project . --apply')
      && w.includes('journal compact --project . --retire-pending')));
    assert.ok(packet.warnings.some((w) =>
      w.includes('structure index stale')
      && w.includes('structure refresh --project . --apply')));
    assert.ok(packet.warnings.some((w) =>
      w.includes('task docs stale: 1 of 1')
      && w.includes(`scopegrain task doc --project . ${task.id} --apply`)));
    // Packet assembly stayed read-only: the derived doc still carries the
    // old snapshot and was not regenerated.
    assert.match(fs.readFileSync(mdAbs, 'utf8'),
      /snapshotState: PLAN/);
    assert.equal(getTask(ctx, task.id).state, 'ACT');
  } finally { cleanup(dir); }
});
