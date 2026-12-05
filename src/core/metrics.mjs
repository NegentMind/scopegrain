// SPDX-License-Identifier: Apache-2.0
// Aggregate telemetry over terminal task outcomes (f3-task-telemetry).
// Pure derivation: every figure is computed from listTerminalTaskOutcomes,
// which itself reads only recorded history and hash-verified journal
// snapshots. Deterministic: same recorded state, same numbers. Nulls and
// 'partial'/'unavailable' coverage propagate from the outcome layer —
// aggregates over missing data report null, never invented values.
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
  const skills = skillOutcomeStats(ctx);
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
