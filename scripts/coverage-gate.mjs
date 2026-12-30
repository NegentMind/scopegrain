// SPDX-License-Identifier: Apache-2.0
// Coverage gate over all of src/** with --test-coverage-include-all and
// per-area floors.
//
// Node's native --test-coverage-* thresholds are global only. This script
// runs one test-suite invocation with coverage enabled, parses the native
// coverage table (all files, including never-loaded ones thanks to
// --test-coverage-include-all), and enforces:
//   1. no src module may stay at 0% line coverage (dead/unloaded module);
//   2. per-area floors (mean of per-file percentages reported by Node)
//      declared in AREA_FLOORS below.
// Native global thresholds are also passed to the child, so the command
// still fails natively when global line/branch/function coverage drops.
//
// CLI:
//   node scripts/coverage-gate.mjs                 # run full suite + gate
//   node scripts/coverage-gate.mjs --report file   # evaluate a saved report
//   node scripts/coverage-gate.mjs --report -      # read report from stdin
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Declared floors per area. The per-area metric is the mean of Node's
// per-file percentages (mean of file line/branch/func percentages for all
// files under src/<area>/, including never-loaded files at 0% lines).
// These floors are intentionally conservative baselines: raise them with
// a measured run, never lower one without a recorded re-measurement.
export const AREA_FLOORS = Object.freeze({
  core: Object.freeze({ lines: 65, branches: 70, functions: 55 }),
  api: Object.freeze({ lines: 40, branches: 45, functions: 35 }),
  mcp: Object.freeze({ lines: 45, branches: 50, functions: 40 }),
  cli: Object.freeze({ lines: 50, branches: 55, functions: 45 }),
  hosts: Object.freeze({ lines: 40, branches: 45, functions: 35 }),
  discovery: Object.freeze({ lines: 45, branches: 50, functions: 40 }),
  telemetry: Object.freeze({ lines: 45, branches: 50, functions: 40 }),
  integrations: Object.freeze({ lines: 35, branches: 40, functions: 35 }),
  adapters: Object.freeze({ lines: 50, branches: 55, functions: 45 }),
  root: Object.freeze({ lines: 40, branches: 45, functions: 35 }),
});

export const GLOBAL_FLOORS = Object.freeze({
  lines: 45, branches: 50, functions: 40,
});

// Parses the hierarchical text table emitted by Node's built-in coverage
// reporter. Returns rows of { path, lines, branches, functions, uncovered }.
export function parseCoverageReport(text) {
  const rows = [];
  const lines = String(text ?? '').split(/\r?\n/);
  let inTable = false;
  const dirs = [];
  for (const raw of lines) {
    const line = raw.replace(/^\u2139\s?/, '').replace(/^ℹ\s?/, '');
    if (/^file\s+\|\s*line %\s*\|/.test(line)) { inTable = true; continue; }
    if (!inTable) continue;
    if (/^end of coverage report/.test(line)) break;
    if (/^-+\s*\|/.test(line)) continue;
    if (/^all files\s*\|/.test(line)) continue;
    const pipe = /^(\s*)([^|]+?)\s*\|(.*)$/.exec(line);
    if (!pipe) continue;
    const indent = pipe[1].length;
    const name = pipe[2].trim();
    const cells = pipe[3].split('|').map((cell) => cell.trim());
    const numeric = /^\d+(?:\.\d+)?$/.test(cells[0] ?? '')
      && /^\d+(?:\.\d+)?$/.test(cells[1] ?? '')
      && /^\d+(?:\.\d+)?$/.test(cells[2] ?? '');
    if (!numeric) {
      if (name) {
        dirs[indent] = name;
        dirs.length = indent + 1;
      }
      continue;
    }
    const parents = dirs.slice(0, indent).filter(Boolean);
    const rel = [...parents, name].join('/');
    rows.push({
      path: rel,
      lines: Number(cells[0]),
      branches: Number(cells[1]),
      functions: Number(cells[2]),
      uncovered: (cells[3] ?? '').trim(),
    });
  }
  return rows;
}

export function areaOf(rel) {
  const parts = rel.split('/');
  if (parts[0] !== 'src') return null;
  if (parts.length >= 3) return parts[1];
  return 'root';
}

export function evaluateCoverage(rows, {
  floors = AREA_FLOORS, globalFloors = GLOBAL_FLOORS,
} = {}) {
  const srcRows = rows.filter((row) => row.path.startsWith('src/'));
  // Node reports never-loaded files as 0% lines with the full line range
  // uncovered (branch/func columns are reported as 100% placeholders).
  const unloaded = srcRows
    .filter((row) => row.lines === 0)
    .map((row) => row.path);
  const byArea = new Map();
  for (const row of srcRows) {
    const area = areaOf(row.path);
    if (!area) continue;
    if (!byArea.has(area)) byArea.set(area, []);
    byArea.get(area).push(row);
  }
  const areas = {};
  const failures = [];
  for (const [area, areaRows] of [...byArea.entries()].sort()) {
    const mean = (key) => areaRows.reduce((sum, row) => sum + row[key], 0)
      / areaRows.length;
    const measured = {
      files: areaRows.length,
      lines: Number(mean('lines').toFixed(2)),
      branches: Number(mean('branches').toFixed(2)),
      functions: Number(mean('functions').toFixed(2)),
    };
    const floor = floors[area] ?? floors.root;
    areas[area] = { ...measured, floor };
    if (measured.lines < floor.lines) {
      failures.push(`area ${area}: lines ${measured.lines}% < floor ${floor.lines}%`);
    }
    if (measured.branches < floor.branches) {
      failures.push(`area ${area}: branches ${measured.branches}% < floor ${floor.branches}%`);
    }
    if (measured.functions < floor.functions) {
      failures.push(`area ${area}: functions ${measured.functions}% < floor ${floor.functions}%`);
    }
  }
  const globalMeasured = srcRows.length === 0 ? null : {
    files: srcRows.length,
    lines: Number((srcRows.reduce((sum, row) => sum + row.lines, 0)
      / srcRows.length).toFixed(2)),
    branches: Number((srcRows.reduce((sum, row) => sum + row.branches, 0)
      / srcRows.length).toFixed(2)),
    functions: Number((srcRows.reduce((sum, row) => sum + row.functions, 0)
      / srcRows.length).toFixed(2)),
  };
  if (globalMeasured) {
    for (const key of ['lines', 'branches', 'functions']) {
      if (globalMeasured[key] < globalFloors[key]) {
        failures.push(`global: ${key} ${globalMeasured[key]}% < floor ${globalFloors[key]}%`);
      }
    }
  }
  for (const rel of unloaded) {
    failures.push(`unloaded module (0% lines/functions): ${rel}`);
  }
  if (srcRows.length === 0) failures.push('no src/** rows found in coverage report');
  return {
    ok: failures.length === 0,
    files: srcRows.length,
    global: globalMeasured,
    areas,
    unloaded,
    failures,
  };
}

export function testFiles(root) {
  const testsDir = path.join(root, 'tests');
  return fs.readdirSync(testsDir)
    .filter((name) => name.endsWith('.test.mjs'))
    .sort()
    .map((name) => `tests/${name}`);
}

export function runCoverage({ root, thresholds = GLOBAL_FLOORS, spawn = spawnSync } = {}) {
  const args = [
    '--test',
    '--experimental-test-coverage',
    '--test-coverage-include=src/**',
    '--test-coverage-include-all',
    `--test-coverage-lines=${thresholds.lines}`,
    `--test-coverage-branches=${thresholds.branches}`,
    `--test-coverage-functions=${thresholds.functions}`,
    '--test-concurrency=1',
    ...testFiles(root),
  ];
  return spawn(process.execPath, args, {
    cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
  });
}

function argValue(argv, flag) {
  const index = argv.indexOf(flag);
  return index === -1 ? null : argv[index + 1] ?? null;
}

function main() {
  const argv = process.argv.slice(2);
  const reportFile = argValue(argv, '--report');
  let reportText;
  let suiteStatus = 0;
  if (reportFile !== null) {
    reportText = reportFile === '-'
      ? fs.readFileSync(0, 'utf8')
      : fs.readFileSync(reportFile, 'utf8');
  } else {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const result = runCoverage({ root });
    if (result.error) {
      console.error(`coverage run failed to start: ${result.error.message}`);
      process.exit(1);
    }
    reportText = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    suiteStatus = result.status ?? 1;
    const reportStart = reportText.indexOf('start of coverage report');
    if (reportStart !== -1) {
      console.log(reportText.slice(reportStart));
    } else {
      console.error(reportText.slice(-4000));
    }
  }
  const rows = parseCoverageReport(reportText);
  const verdict = evaluateCoverage(rows);
  console.log(`coverage gate: ${verdict.files} src files, `
    + `${verdict.unloaded.length} unloaded, ${verdict.failures.length} failure(s)`);
  for (const [area, data] of Object.entries(verdict.areas)) {
    console.log(`  ${area}: ${data.files} files, lines ${data.lines}% `
      + `(floor ${data.floor.lines}), branches ${data.branches}% `
      + `(floor ${data.floor.branches}), functions ${data.functions}% `
      + `(floor ${data.floor.functions})`);
  }
  const moduleMap = rows.filter((row) => row.path.startsWith('src/'));
  if (argv.includes('--map')) {
    for (const row of moduleMap) {
      console.log(`  map ${row.path}: lines ${row.lines}% branches `
        + `${row.branches}% functions ${row.functions}%`);
    }
  }
  const summaryTarget = process.env.GITHUB_STEP_SUMMARY;
  if (summaryTarget) {
    try {
      const lines = [
        '## Coverage map per module (src/**)',
        '',
        '| Module | Lines % | Branches % | Functions % | Status |',
        '| --- | --- | --- | --- | --- |',
        ...moduleMap.map((row) => `| ${row.path} | ${row.lines} | ${row.branches} `
          + `| ${row.functions} | ${row.lines === 0 ? 'UNLOADED' : 'measured'} |`),
        '',
      ];
      fs.appendFileSync(summaryTarget, `${lines.join('\n')}\n`);
    } catch { /* summary is best effort */ }
  }
  for (const failure of verdict.failures) console.error(`coverage gate: ${failure}`);
  if (suiteStatus !== 0) {
    console.error(`coverage gate: test suite exited ${suiteStatus}`);
  }
  if (!verdict.ok || suiteStatus !== 0) process.exit(1);
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
