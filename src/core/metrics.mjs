// SPDX-License-Identifier: Apache-2.0
// Aggregate telemetry over terminal task outcomes (f3-task-telemetry).
// Pure derivation: every figure is computed from listTerminalTaskOutcomes,
// which itself reads only recorded history and hash-verified journal
// snapshots. Deterministic: same recorded state, same numbers. Nulls and
// 'partial'/'unavailable' coverage propagate from the outcome layer —
// aggregates over missing data report null, never invented values.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { err } from './errors.mjs';
import {
  decodeUtf8Strict, lstatOrNull, readDirBounded, readFileLimited,
} from './fsx.mjs';
import { loadLimits } from './policy.mjs';
import { resolveInside, resolveOperationalForContext } from './paths.mjs';
import { listVerifyCommands } from './verify-commands.mjs';
import { validateVerifyRunArtifact } from './verify-runs.mjs';
import { listTerminalTaskOutcomes } from './outcomes.mjs';
import { skillOutcomeStats } from './worklog.mjs';

// Nearest-rank percentile over a sorted numeric sample. Empty input is
// null so absent data stays absent.
function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.max(0, rank - 1)];
}

function sortedNumbers(values) {
  return values
    .filter((v) => typeof v === 'number' && Number.isFinite(v))
    .sort((a, b) => a - b);
}

// outcomeMetrics(ctx, { tokenProvider }): aggregates for every terminal
// task outcome. media/tasa denominators use the outcome count, so
// rework rates and intervention averages cover the whole terminal
// population; duration/token percentiles use only the outcomes that
// carry those figures (coverage is exposed so callers see the gap).
/**
 * @param {any} ctx
 * @param {{ tokenProvider?: any, includeArchived?: boolean }} [opts]
 */
export function outcomeMetrics(ctx, opts = {}) {
  const outcomes = listTerminalTaskOutcomes(ctx, {
    tokenProvider: opts.tokenProvider,
    includeArchived: opts.includeArchived === true,
  });
  return summarizeOutcomes(outcomes, skillOutcomeStats(ctx));
}

// Aggregation over an already-derived outcome list plus per-skill stats.
// Shared by the single-project surface above and the multi-project
// comparison below so both publish identical aggregate shapes.
function summarizeOutcomes(outcomes, skills) {
  const count = outcomes.length;
  const byTerminalState = {};
  const coverage = { full: 0, partial: 0, unavailable: 0 };
  let transicionesTotal = 0;
  let reworksTotal = 0;
  let intervencionesTotal = 0;
  let realTotal = 0;
  let realCount = 0;
  const durations = [];
  const estimates = [];
  for (const o of outcomes) {
    byTerminalState[o.terminalState] =
      (byTerminalState[o.terminalState] ?? 0) + 1;
    coverage[o.coverage] = (coverage[o.coverage] ?? 0) + 1;
    transicionesTotal += o.transiciones.total;
    reworksTotal += o.reworks.total;
    intervencionesTotal += o.intervenciones.total;
    if (o.duracion !== null) durations.push(o.duracion.ms);
    if (o.estTok !== null) estimates.push(o.estTok.estimatedTokens);
    if (o.tokens.real !== null) {
      realTotal += o.tokens.real.total;
      realCount += 1;
    }
  }
  const durs = sortedNumbers(durations);
  const ests = sortedNumbers(estimates);
  return {
    count,
    byTerminalState,
    coverage,
    transiciones: {
      total: transicionesTotal,
      media: count === 0 ? null : transicionesTotal / count,
    },
    reworks: {
      total: reworksTotal,
      tasa: count === 0 ? null : reworksTotal / count,
    },
    duracionMs: {
      p50: percentile(durs, 50),
      p95: percentile(durs, 95),
      p99: percentile(durs, 99),
    },
    estTok: {
      total: estimates.length === 0
        ? null : estimates.reduce((a, b) => a + b, 0),
      p50: percentile(ests, 50),
    },
    intervenciones: {
      total: intervencionesTotal,
      media: count === 0 ? null : intervencionesTotal / count,
    },
    tokens: {
      realTotal: realCount === 0 ? null : realTotal,
      realCoverage: count === 0 ? null : realCount / count,
    },
    skillOutcomes: skills.skillOutcomes,
    skillOutcomeCoverage: {
      entries: skills.entries,
      skipped: skills.skipped,
      truncated: skills.truncated,
      malformed: skills.malformed.length,
    },
  };
}

function mergeSkillStats(statsList) {
  const skillOutcomes = {};
  let entries = 0;
  let skipped = 0;
  let truncated = false;
  const malformed = [];
  for (const s of statsList) {
    entries += s.entries;
    skipped += s.skipped;
    truncated = truncated || s.truncated;
    malformed.push(...s.malformed);
    for (const [skill, agg] of Object.entries(s.skillOutcomes)) {
      const cur = skillOutcomes[skill] ?? (skillOutcomes[skill] = { ok: 0, fail: 0 });
      cur.ok += agg.ok;
      cur.fail += agg.fail;
    }
  }
  return { skillOutcomes, entries, skipped, truncated, malformed };
}

function resolveMetricsEntry(entry, index) {
  const invalid = () => err('INVALID_ARGS',
    `entries[${index}] must be a project context or a {label, ctx} entry`);
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    throw invalid();
  }
  let ctx = null;
  let label;
  if (entry.ctx !== undefined || entry.context !== undefined) {
    ctx = entry.ctx ?? entry.context;
    label = entry.label;
  } else if (typeof entry.projectRoot === 'string' || entry.config !== undefined) {
    ctx = entry;
    label = entry.label;
  }
  if (ctx === null || typeof ctx !== 'object' || Array.isArray(ctx)) {
    throw invalid();
  }
  if (label !== undefined
      && (typeof label !== 'string' || label.trim() === '')) {
    throw invalid();
  }
  if (label === undefined) {
    const name = ctx.config?.project?.name;
    label = typeof name === 'string' && name.trim() !== ''
      ? name
      : (typeof ctx.projectRoot === 'string' && ctx.projectRoot !== ''
        ? path.basename(ctx.projectRoot)
        : `project-${index + 1}`);
  }
  return { ctx, label: label.trim() };
}

// multiProjectOutcomeMetrics(entries, { tokenProvider }): cross-project
// comparison without manual export (284). Each entry is a resolved project
// context or {label, ctx} (labels typically come from the analytics
// registry in user-config). Returns per-project aggregates in entry order
// plus totals pooled over every outcome — percentiles and medias are
// recomputed over the pooled population, never averaged per project.
// Each project entry also carries its config methodology so projects run
// under different methodologies stay distinguishable. (Per-outcome model
// is not a dimension outcomes.mjs records; comparing by model needs that
// upstream field, out of this module's scope.)
// ---------------------------------------------------------------------------
// Verify-run timing metrics (task ed44afc3): read-only aggregation of the
// persisted verify-run artifacts per approved verification command, with
// p50/p95, sample and coverage declaration, plus a deviation check against
// the versioned timing baseline (scripts/verify-timing-baseline.json, task
// 7b19c988). Pure derivation: unreadable or malformed artifacts are counted
// and surfaced, never silently dropped, and missing data stays null.
// ---------------------------------------------------------------------------

const DEFAULT_TIMING_BASELINE_FILE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../scripts/verify-timing-baseline.json',
);
const MAX_VERIFY_RUN_FILES = 1000;

function normalizeTimingBaseline(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!raw.commands || typeof raw.commands !== 'object'
      || Array.isArray(raw.commands)) {
    return null;
  }
  const multiplier = Number(raw.threshold?.multiplier ?? 1.5);
  const minSlackMs = Number(raw.threshold?.minSlackMs ?? 750);
  if (!Number.isFinite(multiplier) || multiplier <= 0
      || !Number.isFinite(minSlackMs) || minSlackMs < 0) {
    return null;
  }
  return {
    commands: raw.commands,
    threshold: { multiplier, minSlackMs },
  };
}

// Accepts an in-memory baseline object, a path to a JSON baseline file or
// nothing (the versioned install-root baseline). A missing or invalid
// baseline is declared absent instead of failing the metrics read.
function resolveTimingBaseline(option) {
  if (option && typeof option === 'object' && !Array.isArray(option)) {
    const normalized = normalizeTimingBaseline(option);
    return normalized === null
      ? { declared: false, source: null, commands: {}, threshold: null }
      : { declared: true, source: 'injected', ...normalized };
  }
  const file = typeof option === 'string' && option !== ''
    ? option : DEFAULT_TIMING_BASELINE_FILE;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const normalized = normalizeTimingBaseline(parsed);
    if (normalized === null) {
      return { declared: false, source: null, commands: {}, threshold: null };
    }
    return {
      declared: true,
      source: option ? path.basename(file) : 'scripts/verify-timing-baseline.json',
      ...normalized,
    };
  } catch {
    return { declared: false, source: null, commands: {}, threshold: null };
  }
}

function budgetForCommand(entry, baseline) {
  const baselineMs = entry && Number.isFinite(Number(entry.durationMs))
    ? Number(entry.durationMs) : null;
  if (!baseline.declared || baselineMs === null || baselineMs < 0) {
    return {
      declared: false,
      baselineMs: null,
      thresholdMs: null,
      status: 'undeclared',
      regressed: false,
      lastOverBudget: false,
      p95OverBudget: false,
      deltaMs: null,
      ratio: null,
    };
  }
  const thresholdMs = Math.round(Math.max(
    baselineMs * baseline.threshold.multiplier,
    baselineMs + baseline.threshold.minSlackMs,
  ));
  return {
    declared: true,
    baselineMs,
    thresholdMs,
    status: 'ok',
    regressed: false,
    lastOverBudget: false,
    p95OverBudget: false,
    deltaMs: null,
    ratio: null,
  };
}

function readVerifyRunArtifacts(ctx) {
  const op = resolveOperationalForContext(ctx);
  const stateRel = typeof ctx?.config?.paths?.state === 'string'
    ? ctx.config.paths.state : '.scopegrain/state';
  let dirAbs;
  try {
    dirAbs = resolveInside(op.rootAbs, `${stateRel}/verify-runs`,
      'verify runs');
  } catch {
    return { artifacts: [], scanned: 0, malformed: 0, truncated: false,
      readable: false };
  }
  const dirStat = lstatOrNull(dirAbs);
  if (!dirStat || dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    return { artifacts: [], scanned: 0, malformed: 0, truncated: false,
      readable: false };
  }
  let listing;
  try {
    listing = readDirBounded(dirAbs, MAX_VERIFY_RUN_FILES);
  } catch {
    return { artifacts: [], scanned: 0, malformed: 0, truncated: false,
      readable: false };
  }
  const names = listing.entries
    .filter((entry) => entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();
  const artifacts = [];
  let malformed = 0;
  let scanned = 0;
  const maxBytes = loadLimits().maxDocumentBytes;
  for (const name of names) {
    scanned += 1;
    const abs = resolveInside(dirAbs, name, 'verify run artifact');
    const stat = lstatOrNull(abs);
    if (!stat || stat.isSymbolicLink() || !stat.isFile()) {
      malformed += 1;
      continue;
    }
    try {
      const limited = readFileLimited(abs, maxBytes);
      if (limited.exceeded) { malformed += 1; continue; }
      const text = decodeUtf8Strict(limited.content,
        'VERIFY_RUN_MALFORMED', `verify run ${name}`);
      const parsed = JSON.parse(text);
      artifacts.push(validateVerifyRunArtifact(parsed, `verify run ${name}`));
    } catch {
      malformed += 1;
    }
  }
  return {
    artifacts, scanned, malformed,
    truncated: listing.truncated === true, readable: true,
  };
}

export function verifyRunMetrics(ctx, opts = {}) {
  const baseline = resolveTimingBaseline(opts.baseline);
  let approved = [];
  let storeError = null;
  try {
    approved = listVerifyCommands(ctx).commands
      .filter((c) => c.approved === true);
  } catch (e) {
    storeError = {
      code: e?.code ?? 'INTERNAL',
      message: e?.message ?? String(e),
    };
  }
  const stored = readVerifyRunArtifacts(ctx);
  const byCommandId = new Map();
  let unmatched = 0;
  const approvedById = new Map(approved.map((c) => [c.id, c]));
  for (const artifact of stored.artifacts) {
    if (!approvedById.has(artifact.commandId)) {
      unmatched += 1;
      continue;
    }
    const list = byCommandId.get(artifact.commandId) ?? [];
    list.push(artifact);
    byCommandId.set(artifact.commandId, list);
  }
  const commands = approved.map((rec) => {
    const runs = byCommandId.get(rec.id) ?? [];
    const durations = sortedNumbers(runs.map((r) => r.durationMs));
    const p50 = percentile(durations, 50);
    const p95 = percentile(durations, 95);
    let lastRun = null;
    for (const run of runs) {
      if (lastRun === null
          || run.finishedAt > lastRun.finishedAt
          || (run.finishedAt === lastRun.finishedAt
            && run.createdAt > lastRun.createdAt)) {
        lastRun = run;
      }
    }
    const lastDurationMs = lastRun === null ? null : lastRun.durationMs;
    const budget = budgetForCommand(
      baseline.commands[rec.command], baseline);
    if (runs.length === 0) {
      budget.status = 'no-samples';
    } else if (budget.declared && budget.thresholdMs !== null) {
      budget.lastOverBudget = lastDurationMs > budget.thresholdMs;
      budget.p95OverBudget = p95 !== null && p95 > budget.thresholdMs;
      budget.regressed = budget.lastOverBudget || budget.p95OverBudget;
      budget.status = budget.regressed ? 'regression' : 'ok';
      budget.deltaMs = lastDurationMs - budget.baselineMs;
      budget.ratio = budget.baselineMs > 0
        ? Number((lastDurationMs / budget.baselineMs).toFixed(2)) : null;
    }
    const results = { pass: 0, fail: 0, error: 0 };
    for (const run of runs) {
      if (run.result in results) results[run.result] += 1;
    }
    return {
      commandId: rec.id,
      command: rec.command,
      cwd: rec.cwd,
      samples: runs.length,
      durationMs: { p50, p95, last: lastDurationMs },
      results,
      budget,
    };
  }).sort((a, b) => a.command.localeCompare(b.command)
    || a.cwd.localeCompare(b.cwd));

  const withRuns = commands.filter((c) => c.samples > 0).length;
  const undeclared = commands.filter(
    (c) => c.samples > 0 && !c.budget.declared).length;
  return {
    schemaVersion: 1,
    baseline: {
      declared: baseline.declared,
      source: baseline.source,
      threshold: baseline.threshold,
      commandsDeclared: baseline.declared
        ? Object.keys(baseline.commands).length : 0,
    },
    coverage: {
      approvedCommands: approved.length,
      commandsWithRuns: withRuns,
      commandsWithoutRuns: approved.length - withRuns,
      artifactsScanned: stored.scanned,
      validArtifacts: stored.artifacts.length,
      malformedArtifacts: stored.malformed,
      unmatchedArtifacts: unmatched,
      truncated: stored.truncated,
    },
    commands,
    undeclaredBudgetCommands: undeclared,
    ...(storeError ? { storeError } : {}),
  };
}

/**
 * @param {any} entries
 * @param {{ tokenProvider?: any }} [opts]
 */
export function multiProjectOutcomeMetrics(entries, opts = {}) {
  if (!Array.isArray(entries)) {
    throw err('INVALID_ARGS',
      'entries must be an array of project contexts or {label, ctx} entries');
  }
  const projects = [];
  const pooled = [];
  const statsList = [];
  entries.forEach((entry, index) => {
    const { ctx, label } = resolveMetricsEntry(entry, index);
    const outcomes = listTerminalTaskOutcomes(ctx, {
      tokenProvider: opts.tokenProvider,
    });
    const skills = skillOutcomeStats(ctx);
    pooled.push(...outcomes);
    statsList.push(skills);
    projects.push({
      label,
      methodology: ctx.config?.methodology ?? null,
      metrics: summarizeOutcomes(outcomes, skills),
    });
  });
  return {
    projects,
    totals: summarizeOutcomes(pooled, mergeSkillStats(statsList)),
  };
}
