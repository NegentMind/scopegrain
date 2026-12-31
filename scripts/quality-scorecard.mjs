#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Reproducible quality baseline report: current doctor/context/help/outbox/
// tests/approvals/review-escape figures on a project, plus the gap against
// the declared quality targets. Read-only except for optional --out file;
// no network, no installs, no edits to project state. This reports; it does
// not replace the full coverage gate or the full test suite.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveContext } from '../src/core/context.mjs';
import { listTasks } from '../src/core/tasks.mjs';
import { approvalTelemetry } from '../src/core/approval-telemetry.mjs';
import { defectEscapeReport } from '../src/core/review-escape.mjs';
import { estimateTokens, TOKEN_ESTIMATOR } from '../src/core/tokens.mjs';
import { measureCatalogIndex, measurePacket } from './context-cost.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, '..');

export const QUALITY_TARGETS = Object.freeze({
  doctorMs: 5000,
  contextMs: 1000,
  taskListBytes: 100 * 1024,
  outboxPending: 0,
});

function countFiles(dir, filter = () => true) {
  if (!fs.existsSync(dir)) return 0;
  let count = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (filter(entry.name)) count += 1;
  }
  return count;
}

export function countTests(root = REPO) {
  const testsDir = path.join(root, 'tests');
  const evalDir = path.join(testsDir, 'eval');
  return {
    topLevelTestFiles: countFiles(testsDir,
      (name) => name.endsWith('.test.mjs')),
    evalTestFiles: countFiles(evalDir,
      (name) => name.endsWith('.test.mjs')),
    fixtureFiles: countFiles(testsDir,
      (name) => name.endsWith('.mjs') && !name.endsWith('.test.mjs')),
  };
}

export function countSourceModules(root = REPO) {
  const srcDir = path.join(root, 'src');
  if (!fs.existsSync(srcDir)) return { modules: 0 };
  let modules = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(dir, entry.name));
      else if (entry.isFile() && entry.name.endsWith('.mjs')) modules += 1;
    }
  };
  walk(srcDir);
  return { modules };
}

export function summarizeOutbox(stateDir) {
  const outbox = path.join(stateDir, 'journal', 'outbox');
  if (!fs.existsSync(outbox)) {
    return { present: false, pending: 0, oldestMtime: null };
  }
  let pending = 0;
  let oldest = null;
  for (const name of fs.readdirSync(outbox)) {
    if (!name.endsWith('.json')) continue;
    pending += 1;
    try {
      const st = fs.statSync(path.join(outbox, name));
      if (oldest === null || st.mtimeMs < oldest) oldest = st.mtimeMs;
    } catch { /* a racing removal still leaves the count */ }
  }
  return {
    present: true,
    pending,
    oldestMtime: oldest === null ? null : new Date(oldest).toISOString(),
  };
}

function runCli(root, args, timeoutMs = 180000) {
  const bin = path.join(root, 'bin', 'scopegrain.mjs');
  if (!fs.existsSync(bin)) return { skipped: 'bin/scopegrain.mjs absent' };
  const started = performance.now();
  const res = spawnSync(process.execPath, [bin, ...args], {
    cwd: root, encoding: 'utf8', timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  });
  const durationMs = Math.round(performance.now() - started);
  return {
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    exitCode: res.status,
    durationMs,
  };
}

export function measureHelp({ root = REPO } = {}) {
  const run = runCli(root, ['--help'], 60000);
  if (run.skipped) return run;
  const bytes = Buffer.byteLength(run.stdout, 'utf8');
  return {
    bytes,
    estimatedTokens: estimateTokens(run.stdout).estimatedTokens,
    estimator: TOKEN_ESTIMATOR,
    exitCode: run.exitCode,
    durationMs: run.durationMs,
  };
}

export function measureTaskListOutput({ root = REPO, project = root } = {}) {
  const run = runCli(root, ['task', 'list', '--project', project], 120000);
  if (run.skipped) return run;
  return {
    bytes: Buffer.byteLength(run.stdout, 'utf8'),
    estimatedTokens: estimateTokens(run.stdout).estimatedTokens,
    exitCode: run.exitCode,
    durationMs: run.durationMs,
  };
}

export function measureDoctor({ root = REPO, project = root } = {}) {
  const run = runCli(root, ['doctor', '--project', project], 180000);
  if (run.skipped) return run;
  let parsed = null;
  try { parsed = JSON.parse(run.stdout); } catch { /* declared below */ }
  if (parsed === null) {
    return {
      exitCode: run.exitCode,
      durationMs: run.durationMs,
      bytes: Buffer.byteLength(run.stdout, 'utf8'),
      error: 'doctor stdout was not JSON',
    };
  }
  return {
    status: parsed.status ?? null,
    checks: Array.isArray(parsed.checks) ? parsed.checks.length : null,
    summary: parsed.summary ?? null,
    warnings: Array.isArray(parsed.warnings) ? parsed.warnings.length : 0,
    failures: Array.isArray(parsed.failures) ? parsed.failures.length : 0,
    bytes: Buffer.byteLength(run.stdout, 'utf8'),
    exitCode: run.exitCode,
    durationMs: run.durationMs,
  };
}

export function reportCoverage({ reportPath = null } = {}) {
  if (!reportPath) {
    return {
      measured: false,
      command: 'npm run test:coverage:gate',
      note: 'Full-suite coverage gate is not run by this quick baseline; '
        + 'pass --coverage-report FILE from a coverage run to evaluate it.',
    };
  }
  try {
    return {
      measured: false,
      reportPath: path.basename(reportPath),
      note: 'Use scripts/coverage-gate.mjs --report FILE to evaluate a '
        + 'saved coverage report; this baseline only records its presence.',
    };
  } catch {
    return { measured: false, note: 'unreadable coverage report' };
  }
}

export async function collectQualityBaseline({
  project = REPO, installRoot = REPO, withDoctor = false,
  withTaskList = false, withHelp = true, withIndex = true,
  withReviewEscape = true, withApprovals = true,
  coverageReport = null, nowMs = undefined,
} = {}) {
  const started = performance.now();
  const ctx = resolveContext({ project });
  const packet = await measurePacket({ project, tail: 5 });
  const context = {
    bytes: packet.bytes,
    estimatedTokens: packet.estimatedTokens,
    wireEstimatedTokens: packet.wireEstimatedTokens,
    warnings: packet.warnings,
    sections: packet.sections,
    durationMs: packet.durationMs,
  };
  const report = {
    schemaVersion: 1,
    benchmark: 'quality-baseline',
    estimator: TOKEN_ESTIMATOR,
    environment: {
      platform: process.platform,
      node: process.version,
      project: path.basename(ctx.projectRoot),
    },
    tests: countTests(installRoot),
    source: countSourceModules(installRoot),
    context,
    help: withHelp ? measureHelp({ root: installRoot }) : { skipped: true },
    taskList: withTaskList
      ? measureTaskListOutput({ root: installRoot, project })
      : { skipped: 'pass --with-task-list' },
    doctor: withDoctor
      ? measureDoctor({ root: installRoot, project })
      : { skipped: 'pass --with-doctor' },
    outbox: summarizeOutbox(path.join(ctx.projectRoot,
      ctx.config.paths.state)),
    coverage: reportCoverage({ reportPath: coverageReport }),
    ...(withIndex ? {
      index: measureCatalogIndex({ installRoot }),
    } : {}),
    ...(withReviewEscape ? {
      reviewEscape: (() => {
        try {
          return defectEscapeReport(listTasks(ctx).tasks);
        } catch (e) {
          return { error: { code: e?.code ?? 'INTERNAL',
            message: String(e?.message ?? e) } };
        }
      })(),
    } : {}),
    ...(withApprovals ? {
      approvals: approvalTelemetry(ctx,
        nowMs === undefined ? {} : { nowMs }),
    } : {}),
  };
  report.targets = evaluateQualityTargets(report);
  report.gaps = report.targets.filter((t) => t.met === false)
    .map((t) => t.metric);
  report.totalDurationMs = Math.round(performance.now() - started);
  return report;
}

export function evaluateQualityTargets(report) {
  const out = [];
  const add = (metric, target, measured, note = null) => {
    out.push({
      metric,
      target,
      measured: measured ?? null,
      met: measured === null || measured === undefined
        ? null : measured <= target,
      ...(note ? { note } : {}),
    });
  };
  const doctorMs = report?.doctor?.durationMs;
  if (typeof doctorMs === 'number') {
    add('doctorMs', QUALITY_TARGETS.doctorMs, doctorMs,
      'scopegrain doctor --project .');
  } else {
    out.push({ metric: 'doctorMs', target: QUALITY_TARGETS.doctorMs,
      measured: null, met: null, note: 'not measured in this run' });
  }
  add('contextMs', QUALITY_TARGETS.contextMs,
    report?.context?.durationMs ?? null,
    'in-process assembleContextPacket');
  const taskListBytes = report?.taskList?.bytes;
  if (typeof taskListBytes === 'number') {
    add('taskListBytes', QUALITY_TARGETS.taskListBytes, taskListBytes,
      'scopegrain task list --project .');
  } else {
    out.push({ metric: 'taskListBytes', target: QUALITY_TARGETS.taskListBytes,
      measured: null, met: null, note: 'not measured in this run' });
  }
  add('outboxPending', QUALITY_TARGETS.outboxPending,
    report?.outbox?.pending ?? null,
    'pending journal outbox projections');
  out.push({
    metric: 'coverageMeasured',
    target: true,
    measured: report?.coverage?.measured === true,
    met: report?.coverage?.measured === true,
    note: report?.coverage?.command ?? null,
  });
  return out;
}

function parseArgs(argv) {
  const opts = {
    project: REPO, installRoot: REPO, withDoctor: false,
    withTaskList: false, withIndex: true, out: null,
    coverageReport: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--project' && next) { opts.project = path.resolve(next); i += 1; }
    else if (arg === '--root' && next) {
      opts.installRoot = path.resolve(next); i += 1;
    } else if (arg === '--with-doctor') { opts.withDoctor = true; }
    else if (arg === '--with-task-list') { opts.withTaskList = true; }
    else if (arg === '--no-index') { opts.withIndex = false; }
    else if (arg === '--out' && next) { opts.out = path.resolve(next); i += 1; }
    else if (arg === '--coverage-report' && next) {
      opts.coverageReport = path.resolve(next); i += 1;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return opts;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const report = await collectQualityBaseline(opts);
    const text = `${JSON.stringify(report, null, 2)}\n`;
    if (opts.out) fs.writeFileSync(opts.out, text, 'utf8');
    process.stdout.write(text);
  } catch (e) {
    process.stderr.write(`${JSON.stringify({ error: { message: e.message } })}\n`);
    process.exitCode = 1;
  }
}
