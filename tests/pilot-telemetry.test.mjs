// SPDX-License-Identifier: Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import {
  applyJournaledCreation,
  preparePilotTelemetryExport,
  verifyPilotTelemetryArtifact,
  writePilotTelemetryExport,
} from '../src/core/journal.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  VALID_ANSWERS, cleanup, fakeIO, makeTempDir, writeJson,
} from './helpers.mjs';

const TASK_ID = '11111111-1111-1111-1111-111111111111';
const SENSITIVE = [
  'private-title-sentinel',
  'private-contract-sentinel',
  'private-author-sentinel',
  'src/private/path.js',
  'journal-content-sentinel',
];

function fixture({ withJournal = true } = {}) {
  const dir = makeTempDir('pilot-telemetry');
  writeJson(dir, '.scopegrain/config.json', createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir, config: '.scopegrain/config.json' });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(dir, [prepared.file]);
  const [area] = prepared.workspace.areas.map((item) => item.id);
  const bound = bindWorkspace(ctx, { areaIds: [area] });
  writeJson(dir, `${ctx.config.paths.tasks}/${TASK_ID}.json`, {
    schemaVersion: 1,
    id: TASK_ID,
    title: 'private-title-sentinel',
    contract: 'private-contract-sentinel',
    authorContext: 'private-author-sentinel',
    scope: ['src/private/path.js'],
    state: 'CLOSE',
    revision: 8,
    createdAt: '2026-01-01T10:15:00.000Z',
    updatedAt: '2026-01-01T12:30:00.000Z',
    history: [
      { at: '2026-01-01T10:15:00.000Z', event: 'created', state: 'PLAN', revision: 0 },
      { at: '2026-01-01T10:30:00.000Z', event: 'transition', from: 'PLAN', to: 'ACT', revision: 1 },
      { at: '2026-01-01T11:00:00.000Z', event: 'transition', from: 'ACT', to: 'VERIFY', revision: 2 },
      { at: '2026-01-01T11:20:00.000Z', event: 'transition', from: 'VERIFY', to: 'ACT', revision: 3 },
      { at: '2026-01-01T11:40:00.000Z', event: 'transition', from: 'ACT', to: 'VERIFY', revision: 4 },
      { at: '2026-01-01T12:00:00.000Z', event: 'transition', from: 'VERIFY', to: 'EVALUATE', revision: 5 },
      { at: '2026-01-01T12:10:00.000Z', event: 'transition', from: 'EVALUATE', to: 'REVIEW', revision: 6 },
      { at: '2026-01-01T12:20:00.000Z', event: 'transition', from: 'REVIEW', to: 'ACCEPT', revision: 7 },
      { at: '2026-01-01T12:30:00.000Z', event: 'transition', from: 'ACCEPT', to: 'CLOSE', revision: 8 },
    ],
  });
  if (withJournal) {
    applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'record-1', sourceRevision: 0,
      areaIds: [area],
      file: { rel: 'records/item', content: 'journal-content-sentinel' },
    }]);
  }
  return { dir, ctx, area, bound };
}

function tree(dir) {
  const result = {};
  function visit(abs, rel = '') {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        result[next] = 'directory';
        visit(path.join(abs, entry.name), next);
      } else {
        result[next] = fs.readFileSync(path.join(abs, entry.name));
      }
    }
  }
  visit(dir);
  return result;
}

async function call(args) {
  const io = fakeIO();
  const code = await run(args, io);
  const failed = code !== 0 && io.out.stderr.length > 0;
  return { code, output: failed
    ? JSON.parse(io.out.stderr.at(-1)).error
    : JSON.parse(io.out.stdout.at(-1)) };
}

function exportedData(artifact) {
  return JSON.stringify({
    source: artifact.source,
    window: artifact.window,
    tasks: artifact.tasks,
    totals: artifact.totals,
  });
}

function checkByName(result, name) {
  const check = result.checks.find((item) => item.name === name);
  assert.ok(check, `missing check ${name}`);
  return check;
}

test('journal export-telemetry aggregates lifecycle, rework and journal metadata without leaking identifiers', async () => {
  const f = fixture();
  try {
    const before = tree(f.dir);
    const dry = await call(['journal', 'export-telemetry', '--project', f.dir,
      '--config', '.scopegrain/config.json']);
    assert.equal(dry.code, 0);
    assert.equal(dry.output.mode, 'dry-run');
    assert.equal(dry.output.applied, false);
    assert.equal(dry.output.plan.verb, 'journal export-telemetry');
    assert.equal(dry.output.plan.createOnly, true);
    assert.equal(dry.output.plan.readOnly, true);
    assert.deepEqual(tree(f.dir), before);

    const artifact = dry.output.artifact;
    assert.equal(artifact.schemaVersion, 1);
    assert.equal(artifact.artifactType, 'scopegrain-pilot-telemetry');
    assert.equal(artifact.schema.closed, true);
    assert.equal(artifact.anonymization.contractVersion, 1);
    assert.equal(artifact.window.start, '2026-01-01T10:00:00.000Z');
    assert.match(artifact.window.end, /^\d{4}-\d{2}-\d{2}T\d{2}:00:00\.000Z$/);
    assert.ok(Date.parse(artifact.window.end) >= Date.parse('2026-01-01T12:00:00.000Z'));
    assert.equal(artifact.source.taskRecords, 1);
    assert.equal(artifact.source.journalOperations, 1);
    assert.deepEqual(artifact.source.terminalStates, ['ABANDON', 'CLOSE']);

    assert.equal(artifact.tasks.length, 1);
    const task = artifact.tasks[0];
    assert.match(task.taskKey, /^task-[0-9a-f]{32}$/);
    assert.equal(task.state, 'CLOSE');
    assert.equal(task.terminal, true);
    assert.equal(task.transitionCount, 8);
    assert.equal(task.reworkCount, 1);
    assert.equal(task.reworksByOrigin.VERIFY, 1);
    assert.equal(task.transitionsByPair['VERIFY->ACT'], 1);
    assert.equal(task.createdAt, '2026-01-01T10:00:00.000Z');
    assert.equal(task.terminalAt, '2026-01-01T12:00:00.000Z');
    assert.equal(task.lifecycle.length, 9);
    assert.deepEqual(Object.keys(task.lifecycle[0]), [
      'sequence', 'event', 'at', 'offsetMinutes', 'from', 'to', 'state', 'revision',
    ]);

    assert.equal(artifact.totals.tasks.total, 1);
    assert.equal(artifact.totals.tasks.terminal, 1);
    assert.equal(artifact.totals.transitions.total, 8);
    assert.equal(artifact.totals.reworks.total, 1);
    assert.equal(artifact.totals.journal.operations, 1);
    assert.equal(artifact.totals.journal.operationsByState.committed, 1);
    assert.equal(artifact.totals.journal.eventsByOperation.create, 1);
    assert.equal(artifact.totals.journal.eventsBySourceKind.task, 1);

    const data = exportedData(artifact);
    for (const sentinel of SENSITIVE) {
      assert.equal(data.includes(sentinel), false, `leaked ${sentinel}`);
    }
    assert.equal(data.includes(TASK_ID), false);
    assert.equal(data.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/), null);
    assert.equal(data.includes('sourceRel'), false);
    assert.equal(data.includes('snapshotRef'), false);
    assert.equal(verifyPilotTelemetryArtifact(artifact).ok, true);
  } finally {
    cleanup(f.dir);
  }
});

test('journal export-telemetry --apply is create-only, byte-identical re-export is a noop, and tampering conflicts', async () => {
  const f = fixture();
  try {
    const args = ['journal', 'export-telemetry', '--project', f.dir,
      '--config', '.scopegrain/config.json', '--apply'];
    const first = await call(args);
    assert.equal(first.code, 0);
    assert.equal(first.output.mode, 'applied');
    assert.equal(first.output.created, true);
    const abs = path.join(f.dir, ...first.output.path.split('/'));
    const original = fs.readFileSync(abs);
    assert.deepEqual(JSON.parse(original.toString('utf8')), first.output.artifact);

    const second = await call(args);
    assert.equal(second.code, 0);
    assert.equal(second.output.created, false);
    assert.deepEqual(fs.readFileSync(abs), original);

    const tampered = JSON.parse(original.toString('utf8'));
    tampered.totals.reworks.total = 99;
    fs.writeFileSync(abs, JSON.stringify(tampered, null, 2));
    const conflict = await call(args);
    assert.equal(conflict.code, 1);
    assert.equal(conflict.output.code, 'CONFLICT');
    assert.deepEqual(fs.readFileSync(abs),
      Buffer.from(JSON.stringify(tampered, null, 2)));
  } finally {
    cleanup(f.dir);
  }
});

test('journal verify-telemetry accepts genuine artifacts and rejects schema or digest tampering', async () => {
  const f = fixture();
  try {
    const written = writePilotTelemetryExport(f.ctx, f.bound);
    const abs = path.join(f.dir, ...written.path.split('/'));
    const before = fs.readFileSync(abs);
    const genuine = await call(['journal', 'verify-telemetry', abs]);
    assert.equal(genuine.code, 0);
    assert.equal(genuine.output.ok, true);
    assert.equal(genuine.output.contentDigest, written.artifact.contentDigest);
    assert.equal(genuine.output.taskCount, 1);
    assert.deepEqual(fs.readFileSync(abs), before);

    const digestTampered = JSON.parse(fs.readFileSync(abs, 'utf8'));
    digestTampered.totals.reworks.total = 42;
    fs.writeFileSync(abs, JSON.stringify(digestTampered));
    const digestResult = await call(['journal', 'verify-telemetry', abs]);
    assert.equal(digestResult.code, 0);
    assert.equal(digestResult.output.ok, false);
    assert.equal(checkByName(digestResult.output, 'content-digest').ok, false);
    const failing = await call(['journal', 'verify-telemetry', abs, '--fail-on-error']);
    assert.equal(failing.code, 1);

    const openShape = JSON.parse(JSON.stringify(written.artifact));
    openShape.extra = 'not allowed';
    const shapeResult = verifyPilotTelemetryArtifact(openShape);
    assert.equal(shapeResult.ok, false);
    assert.equal(checkByName(shapeResult, 'artifact-format').ok, false);
  } finally {
    cleanup(f.dir);
  }
});

test('pilot telemetry export supports an empty project deterministically and enforces the artifact size cap', () => {
  const empty = fixture({ withJournal: false });
  fs.rmSync(path.join(empty.dir,
    ...`${empty.ctx.config.paths.tasks}/${TASK_ID}.json`.split('/')));
  const populated = fixture();
  try {
    const first = preparePilotTelemetryExport(empty.ctx, empty.bound);
    const second = preparePilotTelemetryExport(empty.ctx, empty.bound);
    assert.equal(first.artifact.contentDigest, second.artifact.contentDigest);
    assert.equal(first.path, second.path);
    assert.equal(first.artifact.window.start, null);
    assert.equal(first.artifact.window.end, null);
    assert.equal(first.artifact.tasks.length, 0);
    assert.equal(first.artifact.totals.journal.operations, 0);
    assert.match(first.path, /telemetry-empty-[0-9a-f]{16}\.json$/);
    assert.equal(verifyPilotTelemetryArtifact(first.artifact).ok, true);

    assert.throws(
      () => preparePilotTelemetryExport(populated.ctx, populated.bound, { maxBytes: 4096 }),
      (error) => error && error.code === 'PILOT_TELEMETRY_TOO_LARGE');
  } finally {
    cleanup(empty.dir);
    cleanup(populated.dir);
  }
});

// SEC-09 / task 536 decision: no per-export salt (see
// docs/internal/pilots/telemetry-export.md §11). This frozen v1 artifact was captured
// from the unsalted exporter; it must keep verifying offline forever. If a
// future salt format lands, updating this fixture must be a deliberate,
// documented format-version change — never a silent break of v1 artifacts.
test('SEC-09 (536): frozen v1 artifact without salt still verifies and pins the unsalted derivation', () => {
  const golden = JSON.parse(fs.readFileSync(
    new URL('./fixtures/pilot-telemetry-v1-golden.json', import.meta.url), 'utf8'));
  assert.equal(golden.schemaVersion, 1);
  assert.deepEqual(Object.keys(golden).sort(), [
    'anonymization', 'artifactType', 'contentDigest', 'schema', 'schemaVersion',
    'source', 'tasks', 'totals', 'verification', 'window',
  ]);
  const result = verifyPilotTelemetryArtifact(golden);
  const failed = result.checks.filter((check) => !check.ok);
  assert.equal(result.ok, true, `v1 golden failed checks: ${JSON.stringify(failed)}`);
  assert.equal(result.taskCount, 1);
  assert.equal(golden.tasks[0].state, 'CLOSE');

  // Characterization of the accepted residual risk: the only hashed values
  // are UUIDs, and the derivation is the documented unsalted formula. Anyone
  // already holding a candidate UUID can confirm it — that combination is
  // prohibited by the artifact's own recipient obligations. If this formula
  // ever changes (e.g. a salt is adopted), this test must fail loudly so the
  // decision in docs/internal/pilots/telemetry-export.md §11 is revisited explicitly.
  const expected = `task-${crypto.createHash('sha256')
    .update(`scopegrain-pilot-telemetry/task/${TASK_ID}`, 'utf8')
    .digest('hex').slice(0, 32)}`;
  assert.equal(golden.tasks[0].taskKey, expected);
});
