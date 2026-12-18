// SPDX-License-Identifier: Apache-2.0
// Evidence audit (B4). READ-ONLY report over a project's task registry
// (.scopegrain/tasks/*.json): how many verification checks are bound to an
// executed verify-run, how reviews are split between the registered record
// and the legacy shape, and how many tasks carry no verification or review
// at all. It measures; it never gates and it never writes to the project.
//
// A check is "bound" only when the existing verify-runs binding inspection
// resolves its reference to a committed journal artifact whose command, cwd
// and result match the check. A reference that cannot be resolved is counted
// as invalid (with its code), never as bound. When no project context can be
// built (no config.json) the references are counted as not attempted.
//
// Exit code: 0 for a report (including a project without .scopegrain), 2 only
// for an input error (missing project root or unreadable tasks directory).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveContext } from '../../src/core/context.mjs';
import { inspectVerifyRunBinding } from '../../src/core/verify-runs.mjs';

export const TASKS_REL = path.join('.scopegrain', 'tasks');
export const MAX_LISTED = 50;

function taskFiles(tasksDir) {
  return fs.readdirSync(tasksDir)
    .filter((name) => name.endsWith('.json'))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function reviewClass(review) {
  if (review === null || review === undefined) return 'none';
  if (typeof review === 'object' && !Array.isArray(review)) {
    return Number.isInteger(review.schemaVersion) ? 'registered' : 'legacy';
  }
  return 'other';
}

function loadContext(projectRoot) {
  const configFile = path.join(projectRoot, '.scopegrain', 'config.json');
  if (!fs.existsSync(configFile)) {
    return { ctx: null, reason: 'no .scopegrain/config.json' };
  }
  try {
    return { ctx: resolveContext({ project: projectRoot }), reason: null };
  } catch (e) {
    return { ctx: null, reason: `context unavailable: ${e.code ?? e.message}` };
  }
}

function bindingOf(inspect, ctx, check) {
  const inspected = inspect(ctx, check);
  return {
    state: inspected.ok ? 'bound' : 'invalid',
    code: inspected.code ?? null,
  };
}

// Deterministic report: no timestamps, no absolute paths, sorted ids.
export function auditProject(projectRoot, opts = {}) {
  const root = path.resolve(projectRoot);
  const tasksDir = path.join(root, TASKS_REL);
  if (!fs.existsSync(root)) {
    throw Object.assign(new Error('project root does not exist'), { code: 'INPUT_ERROR' });
  }
  const { ctx, reason: contextReason } = opts.resolve === false
    ? { ctx: null, reason: 'resolution disabled' } : loadContext(root);
  // Injectable only for tests: the default is the real verify-runs inspection.
  const inspect = opts.inspect ?? inspectVerifyRunBinding;
  const report = {
    schemaVersion: 1,
    audit: 'B4-evidence',
    source: '.scopegrain/tasks/*.json',
    readOnly: true,
    context: { available: ctx !== null, reason: contextReason },
    tasks: { total: 0, readable: 0, malformed: [] },
    verification: {
      tasksWithVerification: 0,
      tasksWithoutVerification: 0,
      checks: 0,
      checksWithVerifyRun: 0,
      checksWithoutVerifyRun: 0,
      binding: { bound: 0, invalid: 0, notAttempted: 0 },
      boundOfChecks: null,
      boundOfReferences: null,
      invalidReferences: [],
    },
    review: {
      tasksWithReview: 0,
      tasksWithoutReview: 0,
      registered: 0,
      legacy: 0,
      other: 0,
      registeredOfReviews: null,
    },
  };
  if (!fs.existsSync(tasksDir)) {
    report.tasks.absent = true;
    return report;
  }
  const files = taskFiles(tasksDir);
  report.tasks.total = files.length;
  for (const name of files) {
    const file = path.join(tasksDir, name);
    let task;
    try {
      task = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      report.tasks.malformed.push({ file: name, message: String(e.message).slice(0, 200) });
      continue;
    }
    if (task === null || typeof task !== 'object' || Array.isArray(task)) {
      report.tasks.malformed.push({ file: name, message: 'not an object' });
      continue;
    }
    report.tasks.readable += 1;
    const id = typeof task.id === 'string' ? task.id : name.replace(/\.json$/, '');

    const verification = task.verification;
    if (verification === null || verification === undefined) {
      report.verification.tasksWithoutVerification += 1;
    } else {
      report.verification.tasksWithVerification += 1;
      const checks = Array.isArray(verification.checks) ? verification.checks : [];
      for (let index = 0; index < checks.length; index += 1) {
        const check = checks[index];
        report.verification.checks += 1;
        if (!check || typeof check !== 'object' || check.verifyRun === undefined) {
          report.verification.checksWithoutVerifyRun += 1;
          continue;
        }
        report.verification.checksWithVerifyRun += 1;
        if (ctx === null) {
          report.verification.binding.notAttempted += 1;
          continue;
        }
        const binding = bindingOf(inspect, ctx, check);
        report.verification.binding[binding.state] += 1;
        if (binding.state === 'invalid'
            && report.verification.invalidReferences.length < MAX_LISTED) {
          report.verification.invalidReferences.push({
            taskId: id, checkIndex: index, code: binding.code,
          });
        }
      }
    }

    const kind = reviewClass(task.review);
    if (kind === 'none') report.review.tasksWithoutReview += 1;
    else {
      report.review.tasksWithReview += 1;
      report.review[kind] += 1;
    }
  }
  const v = report.verification;
  v.boundOfChecks = v.checks === 0 ? null : v.binding.bound / v.checks;
  v.boundOfReferences = v.checksWithVerifyRun === 0 ? null
    : v.binding.bound / v.checksWithVerifyRun;
  const r = report.review;
  const reviews = r.registered + r.legacy + r.other;
  r.registeredOfReviews = reviews === 0 ? null : r.registered / reviews;
  return report;
}

const pct = (value) => (value === null ? 'n/a' : (value * 100).toFixed(1) + '%');

export function renderMarkdown(report) {
  const v = report.verification;
  const r = report.review;
  const lines = [
    '# B4 evidence audit',
    '',
    `Source: \`${report.source}\` (read-only). Context: ${
      report.context.available ? 'available' : 'unavailable (' + report.context.reason + ')'}.`,
    '',
    '| Measure | Value |',
    '| --- | --- |',
    `| Task records | ${report.tasks.readable} readable of ${report.tasks.total} (${report.tasks.malformed.length} malformed) |`,
    `| Tasks without verification | ${v.tasksWithoutVerification} |`,
    `| Verification checks | ${v.checks} (${v.checksWithVerifyRun} carry a verify-run reference) |`,
    `| Checks bound to executed verify-run | ${v.binding.bound} (${pct(v.boundOfChecks)} of all checks, ${pct(v.boundOfReferences)} of references) |`,
    `| Invalid verify-run references | ${v.binding.invalid} |`,
    `| References not attempted (no context) | ${v.binding.notAttempted} |`,
    `| Tasks without review | ${r.tasksWithoutReview} |`,
    `| Reviews registered / legacy / other | ${r.registered} / ${r.legacy} / ${r.other} (${pct(r.registeredOfReviews)} registered) |`,
    '',
    'Not a gate: this report measures the registry, it does not block anything.',
  ];
  if (report.tasks.absent) lines.push('', 'No `.scopegrain/tasks` directory: zero records.');
  if (report.tasks.malformed.length > 0) {
    lines.push('', 'Malformed records:');
    for (const m of report.tasks.malformed) lines.push(`- \`${m.file}\`: ${m.message}`);
  }
  if (v.invalidReferences.length > 0) {
    lines.push('', `Invalid references (first ${MAX_LISTED}):`);
    for (const i of v.invalidReferences) {
      lines.push(`- task ${i.taskId} check ${i.checkIndex}: ${i.code ?? 'unknown'}`);
    }
  }
  return lines.join('\n') + '\n';
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
}

export function main(argv = [], deps = {}) {
  const projectRoot = path.resolve(arg(argv, '--project') ?? '.');
  const log = deps.log ?? ((line) => process.stdout.write(line));
  try {
    const report = auditProject(projectRoot,
      { resolve: !argv.includes('--no-resolve') });
    const json = JSON.stringify(report, null, 2) + '\n';
    const markdown = renderMarkdown(report);
    const jsonOut = arg(argv, '--json');
    const mdOut = arg(argv, '--md');
    if (jsonOut) fs.writeFileSync(path.resolve(jsonOut), json);
    if (mdOut) fs.writeFileSync(path.resolve(mdOut), markdown);
    if (!mdOut) log(markdown);
    else if (!jsonOut) log(json);
    return 0;
  } catch (e) {
    log(JSON.stringify({ status: 'error', code: e.code ?? 'AUDIT_ERROR', message: e.message }) + '\n');
    return 2;
  }
}

if (process.argv[1]
    && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
