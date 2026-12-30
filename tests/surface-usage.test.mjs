// SPDX-License-Identifier: Apache-2.0
// Surface-usage aggregator (task 3ebdd6df): deterministic fixtures for
// classification borders, window bounding and attribution limits, plus
// a reader pass over a temp project and the `metrics --usage` CLI path.
import test from 'node:test';
import assert from 'node:assert/strict';
import { COMMAND_SPECS } from '../src/cli/surface.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { appendGateDecision } from '../src/core/gate-decisions.mjs';
import {
  DECLARED_CRITICAL_CLI_COMMANDS,
  aggregateSurfaceUsage,
  classifySurfaceUses,
  formatSurfaceUsageText,
  surfaceUsageReport,
} from '../src/core/surface-usage.mjs';
import { appendWorklog } from '../src/core/worklog.mjs';
import { run } from '../src/cli.mjs';
import {
  VALID_ANSWERS, cleanup, fakeIO, makeTempDir, writeJson,
} from './helpers.mjs';

const NOW = '2026-12-16T12:00:00.000Z';

function ev(name, day, surface = 'cli', signal = 'fixture') {
  return {
    at: `2026-12-${String(day).padStart(2, '0')}T09:00:00.000Z`,
    surface, name, signal,
  };
}

function burst(name, count, day, surface) {
  return Array.from({ length: count }, () => ev(name, day, surface));
}

const CATALOG = {
  cli: ['activity record', 'doctor', 'init', 'task create', 'task gate'],
  mcp: ['scopegrain_context', 'scopegrain_task_create'],
};

test('classification borders: core needs both uses and active days', () => {
  assert.equal(classifySurfaceUses(0, 0), 'never');
  assert.equal(classifySurfaceUses(1, 1), 'occasional');
  assert.equal(classifySurfaceUses(9, 30), 'occasional');
  assert.equal(classifySurfaceUses(10, 2), 'occasional');
  assert.equal(classifySurfaceUses(10, 3), 'core');
  assert.equal(classifySurfaceUses(500, 5), 'core');
  assert.throws(() => classifySurfaceUses(-1, 0),
    (e) => e.code === 'INVALID_ARGS');
});

test('aggregator classifies catalog, orphans, unknown and malformed', () => {
  const events = [
    ...burst('task create', 4, 10), ...burst('task create', 3, 11),
    ...burst('task create', 3, 12), // 10 uses / 3 days -> core
    ...burst('task gate', 10, 12), // 10 uses / 1 day -> occasional
    ev('activity record', 15),
    ...burst('scopegrain_task_create', 6, 13, 'mcp'),
    ...burst('scopegrain_task_create', 6, 14, 'mcp'), // 12 / 2d -> occasional
    ...burst('journal:task:update', 9, 10, 'unknown'),
    ...burst('journal:task:update', 8, 11, 'unknown'),
    ...burst('journal:task:update', 8, 12, 'unknown'), // 25 / 3d -> core
    ev('task frobnicate', 12), // not in catalog -> orphan
    { at: 'not-a-date', surface: 'cli', name: 'doctor' },
    { at: NOW, surface: 'carrier-pigeon', name: 'doctor' },
    { at: NOW, surface: 'cli', name: '  ' },
    'garbage',
  ];
  const report = aggregateSurfaceUsage(events, CATALOG, { now: NOW });
  assert.equal(report.thresholds.coreMinUses, 10);
  assert.equal(report.coverage.skippedMalformed, 4);
  assert.equal(report.coverage.inWindow, 59);
  assert.deepEqual(report.cli.byClass, { core: 1, occasional: 2, never: 2 });
  assert.equal(report.cli.top[0].name, 'task create');
  assert.equal(report.cli.top[0].classification, 'core');
  assert.equal(report.cli.top[0].activeDays, 3);
  const gate = report.cli.top.find((r) => r.name === 'task gate');
  assert.equal(gate.classification, 'occasional');
  assert.deepEqual(report.cli.neverUsed.sort(),
    ['doctor', 'init']);
  assert.deepEqual(report.cli.criticalNeverUsed, ['init']);
  assert.deepEqual(report.cli.orphans.map((r) => r.name), ['task frobnicate']);
  assert.equal(report.mcp.top[0].classification, 'occasional');
  assert.deepEqual(report.mcp.neverUsed, ['scopegrain_context']);
  assert.equal(report.unknown.buckets[0].name, 'journal:task:update');
  assert.equal(report.unknown.buckets[0].classification, 'core');
  assert.equal(report.coverage.signals.fixture, 59);
  assert.match(formatSurfaceUsageText(report), /task create/u);
});

test('aggregator is deterministic regardless of input order', () => {
  const events = [
    ...burst('task create', 3, 10), ev('doctor', 11),
    ...burst('journal:note:create', 2, 12, 'unknown'),
  ];
  const forward = aggregateSurfaceUsage(events, CATALOG, { now: NOW });
  const reversed = aggregateSurfaceUsage(
    [...events].reverse(), CATALOG, { now: NOW });
  assert.deepEqual(reversed, forward);
});

test('days window bounds inclusively and counts exclusions', () => {
  const events = [
    { at: '2026-12-09T11:59:59.999Z', surface: 'cli', name: 'doctor' },
    { at: '2026-12-09T12:00:00.000Z', surface: 'cli', name: 'doctor' },
    ev('doctor', 16),
    { at: '2026-12-17T12:00:00.000Z', surface: 'cli', name: 'doctor' },
  ];
  const report = aggregateSurfaceUsage(events, CATALOG, { now: NOW, days: 7 });
  assert.equal(report.window.from, '2026-12-09T12:00:00.000Z');
  assert.equal(report.coverage.beforeWindow, 1);
  assert.equal(report.coverage.afterNow, 1);
  assert.equal(report.coverage.inWindow, 2);
  assert.equal(report.cli.top[0].uses, 2);
});

test('tail keeps the newest events after the days filter', () => {
  const events = [
    ev('doctor', 1), ev('doctor', 2), ev('task gate', 3),
    ev('task gate', 4), ev('init', 5),
  ];
  const report = aggregateSurfaceUsage(events, CATALOG, { now: NOW, tail: 2 });
  assert.equal(report.coverage.droppedByTail, 3);
  assert.equal(report.coverage.inWindow, 2);
  assert.deepEqual(report.cli.top.map((r) => r.name).sort(),
    ['init', 'task gate']);
  const bounded = aggregateSurfaceUsage(events, CATALOG,
    { now: NOW, days: 13, tail: 1 });
  assert.equal(bounded.cli.top[0].name, 'init');
  assert.equal(bounded.coverage.beforeWindow, 3);
  assert.equal(bounded.coverage.droppedByTail, 1);
});

test('invalid options and catalogs fail closed', () => {
  const bad = (options, catalog = CATALOG) => assert.throws(
    () => aggregateSurfaceUsage([], catalog, { now: NOW, ...options }),
    (e) => e.code === 'INVALID_ARGS');
  bad({ days: 0 });
  bad({ days: 1.5 });
  bad({ days: '30' });
  bad({ tail: -1 });
  bad({ top: -1 });
  bad({ thresholds: { nope: 1 } });
  bad({ thresholds: { coreMinUses: 0 } });
  bad({}, { cli: ['doctor', 'doctor'], mcp: [] });
  bad({}, { cli: 'doctor', mcp: [] });
  assert.throws(() => aggregateSurfaceUsage('nope', CATALOG, { now: NOW }),
    (e) => e.code === 'INVALID_ARGS');
  assert.throws(() => aggregateSurfaceUsage([], CATALOG, { now: 'junk' }),
    (e) => e.code === 'INVALID_ARGS');
});

test('threshold overrides and critical lists are caller-declared', () => {
  const report = aggregateSurfaceUsage(
    [ev('doctor', 10), ev('doctor', 11)], CATALOG,
    {
      now: NOW, thresholds: { coreMinUses: 2, coreMinActiveDays: 2 },
      criticalCli: ['doctor'],
    });
  assert.equal(report.cli.top[0].classification, 'core');
  assert.equal(report.cli.top[0].criticality, 'declared-critical');
  assert.deepEqual(report.cli.criticalNeverUsed, []); // doctor is used
});

test('declared critical commands all exist in the real CLI catalog', () => {
  for (const name of DECLARED_CRITICAL_CLI_COMMANDS) {
    assert.ok(Object.hasOwn(COMMAND_SPECS, name), `missing CLI verb ${name}`);
  }
});

// --- reader + CLI over a temp project -------------------------------------

function tempProject() {
  const dir = makeTempDir('surface-usage');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  return dir;
}

test('reader attributes activity/gate and buckets the rest unknown', () => {
  const dir = tempProject();
  try {
    const ctx = resolveContext({ project: dir });
    appendWorklog(ctx, 'activity', {
      taskId: null, title: 'fixture commit', kind: 'commit',
      domain: 'activity:commit',
    });
    appendWorklog(ctx, 'activity', {
      taskId: null, title: 'fixture action', kind: 'action',
      domain: 'activity:action',
    });
    appendGateDecision(ctx, {
      taskId: null, taskSlug: null, host: null, action: 'edit',
      paths: [], decision: 'allow', reason: null, error: null,
    });
    const report = surfaceUsageReport(ctx, { catalog: CATALOG });
    const byName = new Map(report.cli.top.map((r) => [r.name, r]));
    assert.equal(byName.get('activity record')?.uses, 2);
    assert.equal(byName.get('task gate')?.uses, 1);
    assert.equal(byName.get('task gate')?.signals[0], 'gate-decisions');
    assert.deepEqual(report.unknown.buckets, []);
    assert.equal(report.reader.journal.status, 'unavailable');
    assert.equal(report.reader.journal.reasonCode, 'WORKSPACE_NOT_FOUND');
    assert.equal(report.reader.gateDecisions.count, 1);
    assert.ok(report.limits.some((l) => l.includes('MCP rows are zero')));
    assert.equal(report.mcp.usedCount, 0);
    assert.equal(report.mcp.neverCount, CATALOG.mcp.length);
  } finally { cleanup(dir); }
});

test('metrics --usage exposes the section; window flags need --usage', async () => {
  const dir = tempProject();
  try {
    const ctx = resolveContext({ project: dir });
    appendWorklog(ctx, 'activity', {
      taskId: null, title: 'fixture commit', kind: 'commit',
      domain: 'activity:commit',
    });
    const plain = fakeIO();
    assert.equal(await run(['metrics', '--project', dir], plain), 0);
    const plainResult = JSON.parse(plain.out.stdout.join(''));
    assert.equal(plainResult.surfaceUsage, undefined);

    const io = fakeIO();
    assert.equal(await run(
      ['metrics', '--project', dir, '--usage', '--days', '30'], io), 0);
    const result = JSON.parse(io.out.stdout.join(''));
    assert.equal(result.surfaceUsage.cli.catalogSize, 205);
    assert.equal(result.surfaceUsage.mcp.catalogSize, 79);
    assert.equal(result.surfaceUsage.window.days, 30);
    const activity = result.surfaceUsage.cli.top
      .find((r) => r.name === 'activity record');
    assert.equal(activity?.uses, 1);
    assert.equal(activity?.classification, 'occasional');

    const bad = fakeIO();
    assert.equal(await run(
      ['metrics', '--project', dir, '--days', '30'], bad), 2);
  } finally { cleanup(dir); }
});

test('metrics --usage ignores SCOPEGRAIN_MCP_TOOLS env leak (full catalog)', async () => {
  const dir = tempProject();
  const prev = process.env.SCOPEGRAIN_MCP_TOOLS;
  try {
    process.env.SCOPEGRAIN_MCP_TOOLS = 'core';
    const io = fakeIO();
    assert.equal(await run(
      ['metrics', '--project', dir, '--usage'], io), 0);
    const result = JSON.parse(io.out.stdout.join(''));
    assert.equal(result.surfaceUsage.mcp.catalogSize, 79);
  } finally {
    if (prev === undefined) delete process.env.SCOPEGRAIN_MCP_TOOLS;
    else process.env.SCOPEGRAIN_MCP_TOOLS = prev;
    cleanup(dir);
  }
});

test('reader does not attribute direct activity appends without the recordActivity domain', () => {
  const dir = tempProject();
  try {
    const ctx = resolveContext({ project: dir });
    // Simulates a memory_add / memory add direct append: same kind,
    // no stamped domain -> unknown-origin bucket, never CLI-attributed.
    appendWorklog(ctx, 'activity', {
      taskId: null, title: 'direct append', kind: 'commit',
    });
    appendWorklog(ctx, 'activity', {
      taskId: null, title: 'hook form', kind: 'commit',
      domain: 'activity:commit',
    });
    const report = surfaceUsageReport(ctx, { catalog: CATALOG });
    const byName = new Map(report.cli.top.map((r) => [r.name, r]));
    assert.equal(byName.get('activity record')?.uses, 1);
    assert.ok(report.unknown.buckets
      .some((b) => b.name === 'worklog:activity:commit'));
  } finally { cleanup(dir); }
});
