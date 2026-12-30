// SPDX-License-Identifier: Apache-2.0
// Coverage gate parsing and per-area floor evaluation over all src/**.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  AREA_FLOORS, GLOBAL_FLOORS, areaOf, evaluateCoverage, parseCoverageReport,
} from '../scripts/coverage-gate.mjs';
import { cleanup, makeTempDir } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const REPORT = [
  'start of coverage report',
  '----------------------------------------------------------------',
  'file           | line % | branch % | funcs % | uncovered lines',
  '----------------------------------------------------------------',
  'src            |        |          |         |',
  ' core          |        |          |         |',
  '  loaded.mjs   |  80.00 |    80.00 |   80.00 |',
  ' api           |        |          |         |',
  '  dead.mjs     |   0.00 |   100.00 |  100.00 | 1-42',
  '----------------------------------------------------------------',
  'all files      |  40.00 |    90.00 |   90.00 |',
  'end of coverage report',
].join('\n');

test('parseCoverageReport reconstructs nested src paths and metrics', () => {
  const rows = parseCoverageReport(REPORT);
  assert.deepEqual(rows.map((r) => r.path), [
    'src/core/loaded.mjs', 'src/api/dead.mjs',
  ]);
  assert.equal(rows[0].lines, 80);
  assert.equal(rows[1].uncovered, '1-42');
  assert.equal(areaOf('src/core/loaded.mjs'), 'core');
  assert.equal(areaOf('src/api/dead.mjs'), 'api');
  assert.equal(areaOf('src/cli.mjs'), 'root');
  assert.equal(areaOf('docs/readme.md'), null);
});

test('evaluateCoverage flags unloaded modules and sub-floor areas', () => {
  const verdict = evaluateCoverage(parseCoverageReport(REPORT));
  assert.equal(verdict.ok, false);
  assert.deepEqual(verdict.unloaded, ['src/api/dead.mjs']);
  assert.ok(verdict.failures.some((f) => f.includes('unloaded module')));
  assert.ok(verdict.failures.some((f) => f.includes('area api: lines')));
  assert.ok(verdict.failures.some((f) => f.includes('global: lines')));
  assert.equal(verdict.areas.core.lines, 80);
});

test('evaluateCoverage accepts a report above every declared floor', () => {
  const goodRows = [
    { path: 'src/core/a.mjs', lines: 90, branches: 90, functions: 90, uncovered: '' },
    { path: 'src/api/b.mjs', lines: 90, branches: 90, functions: 90, uncovered: '' },
  ];
  const verdict = evaluateCoverage(goodRows);
  assert.equal(verdict.ok, true, JSON.stringify(verdict.failures));
  assert.equal(verdict.files, 2);
  assert.equal(verdict.unloaded.length, 0);
  assert.equal(verdict.areas.core.files, 1);
});

test('floors cover every declared src area with positive thresholds', () => {
  for (const area of ['core', 'api', 'mcp', 'cli', 'hosts', 'discovery',
    'telemetry', 'integrations', 'adapters', 'root']) {
    const floor = AREA_FLOORS[area];
    assert.ok(floor, `missing area floor: ${area}`);
    for (const key of ['lines', 'branches', 'functions']) {
      assert.ok(floor[key] > 0, `${area}.${key}`);
    }
  }
  for (const key of ['lines', 'branches', 'functions']) {
    assert.ok(GLOBAL_FLOORS[key] > 0);
  }
});

test('coverage gate CLI accepts a good report and fails an unloaded one', () => {
  const dir = makeTempDir('coverage-gate-cli');
  try {
    const good = path.join(dir, 'good.txt');
    fs.writeFileSync(good, [
      'file | line % | branch % | funcs % | uncovered lines',
      'src | | | |',
      ' core | | | |',
      '  a.mjs | 90.00 | 90.00 | 90.00 |',
      'end of coverage report',
    ].join('\n'));
    const ok = spawnSync(process.execPath, [
      'scripts/coverage-gate.mjs', '--report', good,
    ], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(ok.status, 0, `${ok.stdout}\n${ok.stderr}`);

    const bad = path.join(dir, 'bad.txt');
    fs.writeFileSync(bad, REPORT);
    const failed = spawnSync(process.execPath, [
      'scripts/coverage-gate.mjs', '--report', bad,
    ], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /unloaded module/);
  } finally { cleanup(dir); }
});
