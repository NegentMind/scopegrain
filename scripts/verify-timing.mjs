// SPDX-License-Identifier: Apache-2.0
// Measure verification wait time and flag regressions against a versioned
// baseline (scripts/verify-timing-baseline.json).
//
// A compile/test run that becomes noticeably slower is treated as a
// signal, not silently accepted. The comparison is advisory: a regression
// prints a clear warning and a GitHub step-summary row, while command
// failures still propagate unchanged. Methodology and limits live in the
// baseline file's `methodology` field.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_BASELINE = path.join(SCRIPT_DIR, 'verify-timing-baseline.json');

export function loadBaseline(file = DEFAULT_BASELINE) {
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!doc || doc.schemaVersion !== 1 || !doc.commands
      || typeof doc.commands !== 'object') {
    throw new Error(`invalid timing baseline: ${file}`);
  }
  const multiplier = Number(doc.threshold?.multiplier ?? 1.5);
  const minSlackMs = Number(doc.threshold?.minSlackMs ?? 750);
  return { ...doc, threshold: { multiplier, minSlackMs } };
}

export function thresholdMs(baselineMs, threshold) {
  return Math.max(
    baselineMs * threshold.multiplier,
    baselineMs + threshold.minSlackMs,
  );
}

export function evaluateTiming({
  command, currentMs, baseline, threshold = baseline.threshold,
}) {
  const entry = baseline.commands[command];
  if (!entry) {
    return {
      command, known: false, status: 'unknown-command',
      currentMs, baselineMs: null, thresholdMs: null, regressed: false,
    };
  }
  const baselineMs = Number(entry.durationMs);
  const limit = thresholdMs(baselineMs, threshold);
  const regressed = Number(currentMs) > limit;
  return {
    command,
    known: true,
    status: regressed ? 'regression' : 'ok',
    currentMs: Math.round(Number(currentMs)),
    baselineMs,
    thresholdMs: Math.round(limit),
    deltaMs: Math.round(Number(currentMs) - baselineMs),
    ratio: baselineMs > 0
      ? Number((Number(currentMs) / baselineMs).toFixed(2)) : null,
    regressed,
  };
}

export function summarizeVerifyRuns(artifacts, baseline, {
  threshold = baseline.threshold,
} = {}) {
  const list = Array.isArray(artifacts) ? artifacts : [artifacts];
  const byCommand = new Map();
  for (const artifact of list) {
    if (!artifact || typeof artifact !== 'object') continue;
    const command = typeof artifact.command === 'string' ? artifact.command : null;
    const durationMs = Number(artifact.durationMs);
    if (!command || !Number.isFinite(durationMs)) continue;
    const previous = byCommand.get(command);
    const at = String(artifact.finishedAt ?? artifact.createdAt ?? '');
    if (!previous || at >= previous.at) {
      byCommand.set(command, { at, durationMs });
    }
  }
  const rows = [];
  for (const [command, data] of [...byCommand.entries()].sort()) {
    if (!baseline.commands[command]) continue;
    rows.push(evaluateTiming({
      command, currentMs: data.durationMs, baseline, threshold,
    }));
  }
  return rows;
}

export function readVerifyRunArtifacts(target) {
  const stat = fs.statSync(target);
  const files = stat.isDirectory()
    ? fs.readdirSync(target).filter((name) => name.endsWith('.json'))
      .sort().map((name) => path.join(target, name))
    : [target];
  const artifacts = [];
  for (const file of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(parsed)) artifacts.push(...parsed);
      else if (parsed && Array.isArray(parsed.runs)) artifacts.push(...parsed.runs);
      else artifacts.push(parsed);
    } catch { /* ignore unreadable sidecar */ }
  }
  return artifacts;
}

export function formatTiming(result) {
  if (!result.known) {
    return `timing: ${result.command}: no baseline entry (measured ${result.currentMs} ms)`;
  }
  const suffix = result.regressed ? 'REGRESSION' : 'ok';
  return `timing: ${result.command}: ${result.currentMs} ms vs baseline `
    + `${result.baselineMs} ms (threshold ${result.thresholdMs} ms) -> ${suffix}`;
}

function publishSummary(result) {
  const target = process.env.GITHUB_STEP_SUMMARY;
  if (!target) return;
  const line = `| ${result.command} | ${result.currentMs} | ${result.baselineMs ?? 'n/a'} `
    + `| ${result.thresholdMs ?? 'n/a'} | ${result.status} |\n`;
  try {
    if (!fs.existsSync(target)) {
      fs.writeFileSync(target,
        '## Verification timing (advisory)\n\n'
        + '| Command | Current (ms) | Baseline (ms) | Threshold (ms) | Status |\n'
        + '| --- | --- | --- | --- | --- |\n');
    }
    fs.appendFileSync(target, line);
  } catch { /* summary is best effort */ }
}

function parseArgs(argv) {
  const args = {
    mode: argv[0] ?? null,
    name: null, ms: null, baseline: DEFAULT_BASELINE,
    strict: false, target: null, command: [],
  };
  const rest = argv.slice(1);
  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i];
    if (flag === '--name') { args.name = rest[++i] ?? null; continue; }
    if (flag === '--ms') { args.ms = Number(rest[++i]); continue; }
    if (flag === '--baseline') { args.baseline = rest[++i] ?? args.baseline; continue; }
    if (flag === '--strict') { args.strict = true; continue; }
    if (flag === '--') { args.command = rest.slice(i + 1); break; }
    if (args.target === null) { args.target = flag; continue; }
  }
  return args;
}

function finish(result, { strict = false } = {}) {
  console.log(formatTiming(result));
  if (result.regressed) {
    console.log(`::warning title=Verification timing regression::${formatTiming(result)}`);
  }
  publishSummary(result);
  if (strict && result.regressed) process.exit(1);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  let baseline;
  try { baseline = loadBaseline(args.baseline); } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  if (args.mode === 'run') {
    if (!args.name || args.command.length === 0) {
      console.error('usage: node scripts/verify-timing.mjs run --name <key> -- <command...>');
      process.exit(2);
    }
    const started = performance.now();
    const result = spawnSync(args.command[0], args.command.slice(1), {
      cwd: process.cwd(), stdio: 'inherit',
    });
    const elapsed = performance.now() - started;
    if (result.error) {
      console.error(`timing: failed to start ${args.command[0]}: ${result.error.message}`);
      process.exit(1);
    }
    const verdict = evaluateTiming({
      command: args.name, currentMs: elapsed, baseline,
    });
    finish(verdict, { strict: false });
    process.exit(result.status ?? 1);
  }
  if (args.mode === 'compare') {
    if (!args.name || !Number.isFinite(args.ms)) {
      console.error('usage: node scripts/verify-timing.mjs compare --name <key> --ms <ms> [--strict]');
      process.exit(2);
    }
    finish(evaluateTiming({
      command: args.name, currentMs: args.ms, baseline,
    }), { strict: args.strict });
    return;
  }
  if (args.mode === 'verify-run') {
    if (!args.target) {
      console.error('usage: node scripts/verify-timing.mjs verify-run <artifact-or-dir> [--strict]');
      process.exit(2);
    }
    const rows = summarizeVerifyRuns(
      readVerifyRunArtifacts(args.target), baseline);
    if (rows.length === 0) {
      console.log('timing: no verify-run artifacts with matching durations');
      return;
    }
    let regressed = false;
    for (const row of rows) {
      finish(row, { strict: false });
      if (row.regressed) regressed = true;
    }
    if (args.strict && regressed) process.exit(1);
    return;
  }
  console.error('usage: node scripts/verify-timing.mjs <run|compare|verify-run> ...');
  process.exit(2);
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
