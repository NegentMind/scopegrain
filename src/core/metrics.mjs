// SPDX-License-Identifier: Apache-2.0
// Aggregate telemetry over terminal task outcomes (f3-task-telemetry).
// Pure derivation: every figure is computed from listTerminalTaskOutcomes,
// which itself reads only recorded history and hash-verified journal
// snapshots. Deterministic: same recorded state, same numbers. Nulls and
// 'partial'/'unavailable' coverage propagate from the outcome layer —
// aggregates over missing data report null, never invented values.
import path from 'node:path';
import { err } from './errors.mjs';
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
export function outcomeMetrics(ctx, opts = {}) {
  const outcomes = listTerminalTaskOutcomes(ctx, {
    tokenProvider: opts.tokenProvider,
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
