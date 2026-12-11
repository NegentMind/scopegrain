// SPDX-License-Identifier: Apache-2.0
// On-demand derived-telemetry retention runner (task 427). No daemon, no
// network: one invocation folds expired raw telemetry into daily rollups
// and purges the folded raw rows, then reports before/after counts.
//
//   node scripts/telemetry-retention.mjs --db PATH [--apply] [policy]
//   node scripts/telemetry-retention.mjs --events FILE.json [--apply] [policy]
//
// Policy is explicit or nothing happens: pass --policy-file FILE.json
// and/or --raw-days N --max-disk-bytes N (flags override the file). With
// no policy at all the run is a no-op that deletes nothing (safe
// default). --apply always backs up first (SQLite online backup for
// --db, a .bak copy for --events) and refuses to overwrite a backup.
// Dry-run (default) writes nothing. See
// resources/core/references/telemetry-retention.md for the full policy.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  applyRetentionPlan, normalizeRetentionPolicy, planRetention,
  verifyRetentionRollups,
} from '../src/telemetry/retention.mjs';
import {
  applySqliteRetention, planSqliteRetention,
} from '../src/telemetry/retention-sqlite.mjs';

const USAGE = 'usage: telemetry-retention (--db PATH | --events FILE) '
  + '[--policy-file FILE] [--raw-days N] [--max-disk-bytes N] '
  + '[--rollup-days N] [--now ISO] [--backup PATH] [--vacuum] [--apply]';

class UsageError extends Error {
  constructor(message) {
    super(message);
    this.code = 'RETENTION_POLICY_INVALID';
  }
}

function parseArgs(argv) {
  const opts = { apply: false, vacuum: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) {
        throw new UsageError(`${arg} needs a value`);
      }
      i += 1;
      return v;
    };
    if (arg === '--apply') opts.apply = true;
    else if (arg === '--vacuum') opts.vacuum = true;
    else if (arg === '--db') opts.db = next();
    else if (arg === '--events') opts.events = next();
    else if (arg === '--policy-file') opts.policyFile = next();
    else if (arg === '--backup') opts.backup = next();
    else if (arg === '--rollups-out') opts.rollupsOut = next();
    else if (arg === '--now') opts.now = next();
    else if (arg === '--raw-days') opts.rawDays = Number(next());
    else if (arg === '--max-disk-bytes') opts.maxDiskBytes = Number(next());
    else if (arg === '--rollup-days') opts.rollupDays = Number(next());
    else throw new UsageError(`unknown argument: ${arg}`);
  }
  if ((opts.db === undefined) === (opts.events === undefined)) {
    throw new UsageError('exactly one of --db or --events is required');
  }
  return opts;
}

function assemblePolicy(opts) {
  let policy = null;
  if (opts.policyFile !== undefined) {
    const text = fs.readFileSync(opts.policyFile, 'utf8');
    policy = JSON.parse(text);
    if (policy === null || typeof policy !== 'object'
      || Array.isArray(policy)) {
      throw new UsageError('policy file must contain a JSON object');
    }
  }
  const flags = {};
  if (opts.rawDays !== undefined) flags.rawRetentionDays = opts.rawDays;
  if (opts.maxDiskBytes !== undefined) flags.maxDiskBytes = opts.maxDiskBytes;
  if (opts.rollupDays !== undefined) {
    flags.rollupRetentionDays = opts.rollupDays;
  }
  if (policy === null && Object.keys(flags).length === 0) return null;
  return normalizeRetentionPolicy({ ...(policy ?? {}), ...flags });
}

function stampOf(now) {
  const d = now instanceof Date && !Number.isNaN(now.getTime())
    ? now : new Date();
  return d.toISOString().replaceAll(':', '-').replaceAll('.', '-');
}

function rollupKey(r) {
  return [r.day, r.chainId, r.taskId, r.planId, r.cost.posture,
    r.cost.currency].join('\u0000');
}

function mergeRollupRows(existing, delta) {
  const byKey = new Map(existing.map((r) => [rollupKey(r), r]));
  for (const d of delta) {
    const prev = byKey.get(rollupKey(d));
    if (!prev) {
      byKey.set(rollupKey(d), d);
      continue;
    }
    const ids = new Set([...(prev.sessionIds ?? []),
      ...(d.sessionIds ?? [])]);
    byKey.set(rollupKey(d), {
      ...prev,
      sessions: ids.size,
      sessionIds: [...ids].sort(),
      events: prev.events + d.events,
      turns: prev.turns + d.turns,
      tokens: {
        input: prev.tokens.input + d.tokens.input,
        output: prev.tokens.output + d.tokens.output,
        cacheRead: prev.tokens.cacheRead + d.tokens.cacheRead,
        cacheWrite: prev.tokens.cacheWrite + d.tokens.cacheWrite,
        reasoning: prev.tokens.reasoning + d.tokens.reasoning,
        total: prev.tokens.input + d.tokens.input
          + prev.tokens.output + d.tokens.output,
      },
      cost: {
        amount: prev.cost.amount === null && d.cost.amount === null
          ? null
          : Math.round(((prev.cost.amount ?? 0) + (d.cost.amount ?? 0))
            * 1e9) / 1e9,
        currency: prev.cost.currency,
        posture: prev.cost.posture,
      },
      toolCalls: {
        count: prev.toolCalls.count + d.toolCalls.count,
        totalDurationMs: prev.toolCalls.totalDurationMs === null
          && d.toolCalls.totalDurationMs === null
          ? null
          : (prev.toolCalls.totalDurationMs ?? 0)
            + (d.toolCalls.totalDurationMs ?? 0),
        inputBytes: prev.toolCalls.inputBytes + d.toolCalls.inputBytes,
        outputBytes: prev.toolCalls.outputBytes + d.toolCalls.outputBytes,
      },
      firstAt: prev.firstAt < d.firstAt ? prev.firstAt : d.firstAt,
      lastAt: prev.lastAt > d.lastAt ? prev.lastAt : d.lastAt,
    });
  }
  return [...byKey.values()];
}

async function runEvents(opts, policy) {
  const events = JSON.parse(fs.readFileSync(opts.events, 'utf8'));
  if (!Array.isArray(events)) {
    throw new UsageError('--events file must contain a JSON array');
  }
  const plan = planRetention({ events, policy, now: opts.now });
  const base = {
    configured: plan.configured,
    ok: plan.ok,
    cutoff: plan.cutoff,
    budget: plan.budget,
    reasons: plan.reasons,
    counts: { before: events.length, after: events.length },
    verification: { ok: plan.ok },
  };
  if (!opts.apply || !plan.configured) {
    return { mode: opts.apply ? 'noop' : 'dry-run', ...base,
      rollups: plan.rollups };
  }
  if (!plan.ok) return { mode: 'failed', ...base, rollups: [] };
  const applied = applyRetentionPlan({ events, plan });
  const check = verifyRetentionRollups(applied.purged, plan.rollups);
  if (!check.ok) {
    return { mode: 'failed', ...base,
      verification: { ok: false, mismatches: check.mismatches },
      rollups: [] };
  }
  const rollupsOut = opts.rollupsOut ?? `${opts.events}.rollups.json`;
  const backup = `${opts.events}.bak-${stampOf(opts.now)}`;
  if (fs.existsSync(backup)) {
    throw new UsageError(`refusing to overwrite existing backup: ${backup}`);
  }
  fs.copyFileSync(opts.events, backup);
  let existing = [];
  if (fs.existsSync(rollupsOut)) {
    const prior = JSON.parse(fs.readFileSync(rollupsOut, 'utf8'));
    existing = Array.isArray(prior) ? prior : (prior.rollups ?? []);
  }
  const merged = mergeRollupRows(existing, plan.rollups);
  // Rollups are persisted BEFORE the raw rows are removed, so a crash
  // can duplicate a fold on re-run but can never lose one silently.
  fs.writeFileSync(rollupsOut, `${JSON.stringify({ rollups: merged }, null, 2)}\n`);
  fs.writeFileSync(opts.events,
    `${JSON.stringify(applied.kept, null, 2)}\n`);
  return {
    mode: 'applied',
    ...base,
    counts: { before: events.length, after: applied.kept.length },
    deleted: applied.purged.length,
    backupPath: backup,
    rollupsPath: rollupsOut,
    rollups: plan.rollups,
  };
}

async function runDb(opts, policy) {
  if (!opts.apply) {
    const plan = await planSqliteRetention({
      dbPath: opts.db, policy, now: opts.now,
    });
    return { mode: 'dry-run', ...plan };
  }
  const report = await applySqliteRetention({
    dbPath: opts.db, policy, now: opts.now, backupPath: opts.backup,
    vacuum: opts.vacuum,
  });
  return report;
}

async function main(argv) {
  const opts = parseArgs(argv);
  const policy = assemblePolicy(opts);
  const report = opts.db !== undefined
    ? await runDb(opts, policy)
    : await runEvents(opts, policy);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (report.mode === 'failed' || report.ok === false) return 1;
  return 0;
}

if (process.argv[1]
  && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2))
    .then((code) => { process.exitCode = code; })
    .catch((error) => {
      const usage = error.code === 'RETENTION_POLICY_INVALID';
      process.stderr.write(`${JSON.stringify({
        error: { code: error.code ?? 'RETENTION_FAILED',
          message: usage ? `${error.message}\n${USAGE}` : error.message },
      })}\n`);
      process.exitCode = usage ? 2 : 1;
    });
}

export { assemblePolicy, main, parseArgs };
