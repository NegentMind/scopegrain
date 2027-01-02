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
import { loadLimits, terminalStates } from './policy.mjs';
import { resolveInside, resolveOperationalForContext } from './paths.mjs';
import { listVerifyCommands } from './verify-commands.mjs';
import { validateVerifyRunArtifact } from './verify-runs.mjs';
import { listTerminalTaskOutcomes } from './outcomes.mjs';
import { closeProgressOutcome, skillOutcomeStats } from './worklog.mjs';
import { listTasks } from './tasks.mjs';
import { readGateDecisions } from './gate-decisions.mjs';
import { getSession, sessionsDirAbs } from './sessions.mjs';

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

// ---------------------------------------------------------------------------
// Local retention signals (task dd8f1293).
//
// Internal, local-only surface built exclusively from state the project
// already records (live tasks, task verification/review evidence, gate
// decisions, outcomes and session token records). Nothing here writes,
// spawns a process, contacts a network or uploads anything: it is pure
// aggregation over recorded data. Every section carries an explicit
// `status` ('ok' | 'empty') and machine-readable `limits` codes so an
// absent signal is never read as a measured zero.
//
// Signal definitions:
// - conversion (issues -> results): every live task is an issue/work item;
//   a result is a task in CLOSE whose canonical close measure
//   (closeProgressOutcome: every verification check passes AND the review
//   verdict is approve) is 'ok'. conversionRate = ok / issues.
// - repeatedTeams (proxy): distinct non-empty task authorContext labels
//   that recur across >=2 tasks. There is no authenticated team or account
//   identity in the store; context labels are free-text caller metadata.
// - hosts: per-host activity read only from host-tagged `task gate`
//   decisions (gate-decisions log, host token optional). Configured hosts
//   come from config.hosts; a configured host with zero tagged decisions is
//   "no recorded activity", never proven non-use.
// - defaultCost: measured/default-cost proxies already on record: terminal
//   outcome snapshot estimates (utf8-bytes/4), self-reported session token
//   postures (declared/estimated kept apart) and observed context bytes
//   from the opt-in OpenCode usage log when the metrics payload carries it.
//   No observed host LLM billing exists locally, so no figure is labeled
//   'real'.
// ---------------------------------------------------------------------------

const RETENTION_RETURNING_MIN_ACTIVE_DAYS = 2;
const RETENTION_GATE_DECISIONS_TAIL = 1000;
const RETENTION_MAX_SESSION_FILES = 500;

function emptyRetentionBucket() {
  return { prompt: 0, completion: 0, total: 0, events: 0 };
}

// Same closed token report shape as sessions.mjs/telemetry sessions:
// exactly {prompt, completion, total}, integers >= 0 with total = sum.
function isValidRetentionTokens(t) {
  return t !== null && typeof t === 'object' && !Array.isArray(t)
    && Object.keys(t).length === 3
    && Number.isInteger(t.prompt) && t.prompt >= 0
    && Number.isInteger(t.completion) && t.completion >= 0
    && Number.isInteger(t.total) && t.total >= 0
    && t.total === t.prompt + t.completion;
}

// Bounded session read for standalone calls (the API passes the already
// computed sessionConsumption aggregate instead). Malformed records are
// counted, never fatal; missing directory is an empty set.
function readSessionRecordsForRetention(ctx) {
  const dir = sessionsDirAbs(ctx);
  const st = lstatOrNull(dir);
  if (!st || st.isSymbolicLink() || !st.isDirectory()) {
    return { records: [], truncated: false, malformed: 0, readable: false };
  }
  let listing;
  try {
    listing = readDirBounded(dir, RETENTION_MAX_SESSION_FILES + 1);
  } catch {
    return { records: [], truncated: false, malformed: 0, readable: false };
  }
  const names = listing.entries
    .filter((entry) => entry.isFile() && !entry.isSymbolicLink()
      && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();
  const records = [];
  let malformed = 0;
  for (const name of names.slice(0, RETENTION_MAX_SESSION_FILES)) {
    const id = name.slice(0, -'.json'.length);
    try {
      records.push(getSession(ctx, id));
    } catch {
      malformed += 1;
    }
  }
  return {
    records,
    truncated: listing.truncated === true
      || names.length > RETENTION_MAX_SESSION_FILES,
    malformed,
    readable: true,
  };
}

function summarizeRetentionSessionTokens(records, { truncated = false } = {}) {
  const declared = emptyRetentionBucket();
  const estimated = emptyRetentionBucket();
  let unavailableEvents = 0;
  for (const session of records) {
    const events = Array.isArray(session?.events) ? session.events : [];
    for (const ev of events) {
      if (!isValidRetentionTokens(ev?.tokens)) {
        unavailableEvents += 1;
        continue;
      }
      const posture = ev.tokenPosture === undefined
        || ev.tokenPosture === 'declared'
        ? 'declared' : ev.tokenPosture === 'estimated' ? 'estimated' : null;
      if (posture === null) {
        unavailableEvents += 1;
        continue;
      }
      const bucket = posture === 'declared' ? declared : estimated;
      bucket.prompt += ev.tokens.prompt;
      bucket.completion += ev.tokens.completion;
      bucket.total += ev.tokens.total;
      bucket.events += 1;
    }
  }
  const posture = declared.events > 0 ? 'declared'
    : estimated.events > 0 ? 'estimated' : 'unavailable';
  return {
    sessions: records.length,
    posture,
    tokens: {
      prompt: declared.prompt, completion: declared.completion,
      total: declared.total,
    },
    declaredEvents: declared.events,
    estimatedTokens: {
      prompt: estimated.prompt, completion: estimated.completion,
      total: estimated.total,
    },
    estimatedEvents: estimated.events,
    unavailableEvents,
    sessionsTruncated: truncated,
  };
}

function deriveConversionSignals(tasks) {
  const terminal = new Set(terminalStates());
  let results = 0;
  let resultsFail = 0;
  let inProgress = 0;
  let abandoned = 0;
  for (const task of tasks) {
    if (task.state === 'CLOSE') {
      // Canonical close measure shared with CLOSE paths: ok requires every
      // recorded check to pass AND an approving review.
      if (closeProgressOutcome(task).outcome === 'ok') results += 1;
      else resultsFail += 1;
    } else if (terminal.has(task.state)) {
      abandoned += 1;
    } else {
      inProgress += 1;
    }
  }
  const issues = tasks.length;
  const closed = results + resultsFail;
  return {
    status: issues === 0 ? 'empty' : 'ok',
    issues,
    results,
    resultsFail,
    inProgress,
    abandoned,
    conversionRate: issues === 0 ? null : results / issues,
    outcomeRate: closed === 0 ? null : results / closed,
    coverage: { tasksConsidered: issues },
    limits: [
      'live-tasks-only', 'requires-verification-and-review',
      'no-external-issues',
    ],
  };
}

function deriveRepeatedTeamSignals(tasks) {
  const counts = new Map();
  let withAuthorContext = 0;
  let withDistinctReviewer = 0;
  for (const task of tasks) {
    const author = typeof task.authorContext === 'string'
      ? task.authorContext.trim() : '';
    if (author !== '') {
      withAuthorContext += 1;
      counts.set(author, (counts.get(author) ?? 0) + 1);
    }
    const reviewer = typeof task.review?.reviewerContext === 'string'
      ? task.review.reviewerContext.trim() : '';
    if (reviewer !== '' && reviewer !== author) withDistinctReviewer += 1;
  }
  const contexts = counts.size;
  let recurring = 0;
  for (const count of counts.values()) if (count >= 2) recurring += 1;
  return {
    status: contexts === 0 ? 'empty' : 'ok',
    contexts,
    recurringContexts: recurring,
    repeatRate: contexts === 0 ? null : recurring / contexts,
    tasks: tasks.length,
    tasksWithDistinctReviewer: withDistinctReviewer,
    coverage: { tasks: tasks.length, withAuthorContext },
    limits: [
      'free-text-contexts', 'no-authenticated-identity',
      'repeat-focus-is-proxy',
    ],
  };
}

function deriveHostRetentionSignals(ctx) {
  const configured = [...new Set(
    (Array.isArray(ctx?.config?.hosts) ? ctx.config.hosts : [])
      .filter((h) => typeof h === 'string' && h.trim() !== '')
      .map((h) => h.trim()))].sort();
  let read = null;
  let readError = null;
  try {
    read = readGateDecisions(ctx, {
      tail: RETENTION_GATE_DECISIONS_TAIL, archives: true,
    });
  } catch (e) {
    readError = e?.code ?? 'INTERNAL';
  }
  const byHost = new Map();
  let untagged = 0;
  let decisionsRead = 0;
  for (const entry of read?.entries ?? []) {
    decisionsRead += 1;
    const host = typeof entry.host === 'string' && entry.host.trim() !== ''
      ? entry.host.trim() : null;
    if (host === null) {
      untagged += 1;
      continue;
    }
    let row = byHost.get(host);
    if (!row) {
      row = { host, decisions: 0, days: new Set(), firstAt: null, lastAt: null };
      byHost.set(host, row);
    }
    row.decisions += 1;
    const at = typeof entry.at === 'string'
      && Number.isFinite(Date.parse(entry.at)) ? entry.at : null;
    if (at !== null) {
      row.days.add(at.slice(0, 10));
      if (row.firstAt === null || at < row.firstAt) row.firstAt = at;
      if (row.lastAt === null || at > row.lastAt) row.lastAt = at;
    }
  }
  const names = new Set([...configured, ...byHost.keys()]);
  const recorded = [...names].map((host) => {
    const row = byHost.get(host);
    const activeDays = row ? row.days.size : 0;
    return {
      host,
      configured: configured.includes(host),
      decisions: row ? row.decisions : 0,
      activeDays,
      returning: activeDays >= RETENTION_RETURNING_MIN_ACTIVE_DAYS,
      firstAt: row ? row.firstAt : null,
      lastAt: row ? row.lastAt : null,
    };
  }).sort((a, b) => (b.activeDays - a.activeDays)
    || (b.decisions - a.decisions)
    || (a.host < b.host ? -1 : a.host > b.host ? 1 : 0));
  const configuredReturning = recorded
    .filter((row) => row.configured && row.returning).length;
  const coverage = {
    decisionsRead,
    totalDecisions: read?.count ?? 0,
    malformed: Array.isArray(read?.malformed) ? read.malformed.length : 0,
    truncated: read?.truncated === true,
    segments: Array.isArray(read?.segments) ? read.segments.length : 0,
  };
  if (readError !== null) coverage.error = readError;
  return {
    // status 'empty' means no host-tagged gate decision was recorded yet;
    // configured hosts are still listed with zero rows (never proven
    // non-use).
    status: byHost.size === 0 ? 'empty' : 'ok',
    configured,
    recorded,
    untaggedDecisions: untagged,
    coverage,
    thresholds: {
      returningMinActiveDays: RETENTION_RETURNING_MIN_ACTIVE_DAYS,
    },
    retentionRate: configured.length === 0 ? null
      : configuredReturning / configured.length,
    limits: ['gate-decisions-only', 'no-host-in-tasks', 'zero-not-unused'],
  };
}

function deriveDefaultCostSignal(ctx, opts) {
  const outcomes = opts.outcomes ?? outcomeMetrics(ctx);
  let sessionConsumption = opts.sessionConsumption;
  if (sessionConsumption === undefined || sessionConsumption === null) {
    const scanned = readSessionRecordsForRetention(ctx);
    sessionConsumption = summarizeRetentionSessionTokens(scanned.records, {
      truncated: scanned.truncated,
    });
  }
  const estTok = outcomes?.estTok ?? { total: null, p50: null };
  const estimatedOutcomesAvailable = typeof estTok.total === 'number'
    || typeof estTok.p50 === 'number';
  const declaredEvents = Number.isInteger(sessionConsumption?.declaredEvents)
    ? sessionConsumption.declaredEvents : 0;
  const estimatedEvents = Number.isInteger(sessionConsumption?.estimatedEvents)
    ? sessionConsumption.estimatedEvents : 0;
  const sessionAvailable = (sessionConsumption?.sessions ?? 0) > 0
    && (declaredEvents > 0 || estimatedEvents > 0);
  const opencodeContext = opts.surfaceUsage?.opencode?.context ?? null;
  const requests = opencodeContext?.requests ?? 0;
  const contextBytes = {
    available: requests > 0,
    requests: requests > 0 ? requests : 0,
    bytesTotal: requests > 0 ? opencodeContext.bytesTotal ?? 0 : 0,
    bytesMax: requests > 0 ? opencodeContext.bytesMax ?? 0 : 0,
  };
  const posture = declaredEvents > 0 ? 'declared'
    : estimatedOutcomesAvailable || sessionAvailable
      || contextBytes.available ? 'estimated' : 'unavailable';
  const declaredTokens = sessionConsumption?.tokens
    ?? { prompt: 0, completion: 0, total: 0 };
  const estimatedTokens = sessionConsumption?.estimatedTokens
    ?? { prompt: 0, completion: 0, total: 0 };
  return {
    status: estimatedOutcomesAvailable || sessionAvailable
      || contextBytes.available ? 'ok' : 'empty',
    posture,
    estimator: 'utf8-bytes/4',
    outcomeSnapshots: {
      outcomes: outcomes?.count ?? 0,
      estimatedTokensTotal: estTok.total ?? null,
      estimatedTokensP50: estTok.p50 ?? null,
      coverage: outcomes?.coverage ?? { full: 0, partial: 0, unavailable: 0 },
    },
    sessionTokens: {
      sessions: sessionConsumption?.sessions ?? 0,
      posture: sessionConsumption?.posture ?? 'unavailable',
      declared: {
        prompt: declaredTokens.prompt ?? 0,
        completion: declaredTokens.completion ?? 0,
        total: declaredTokens.total ?? 0,
        events: declaredEvents,
      },
      estimated: {
        prompt: estimatedTokens.prompt ?? 0,
        completion: estimatedTokens.completion ?? 0,
        total: estimatedTokens.total ?? 0,
        events: estimatedEvents,
      },
      unavailableEvents: sessionConsumption?.unavailableEvents ?? 0,
      truncated: sessionConsumption?.sessionsTruncated === true,
    },
    contextBytes,
    limits: [
      'no-observed-metering', 'estimated-from-bytes', 'declared-self-reported',
    ],
  };
}

// retentionSignals(ctx, { outcomes?, sessionConsumption?, surfaceUsage? }):
// local retention dashboard payload. Callers that already derived the
// metrics aggregates pass them in to avoid a second scan; omitted inputs
// are derived here from the same recorded stores.
export function retentionSignals(ctx, opts = {}) {
  if (ctx === null || typeof ctx !== 'object' || Array.isArray(ctx)) {
    throw err('INVALID_ARGS', 'ctx must be a resolved project context');
  }
  const { tasks } = listTasks(ctx);
  return {
    schemaVersion: 1,
    privacy: {
      localOnly: true,
      externalTelemetry: false,
      automaticUpload: false,
      aggregateOnly: true,
      recordedDataOnly: true,
    },
    conversion: deriveConversionSignals(tasks),
    repeatedTeams: deriveRepeatedTeamSignals(tasks),
    hosts: deriveHostRetentionSignals(ctx),
    defaultCost: deriveDefaultCostSignal(ctx, opts),
    limits: [
      'no-external-telemetry', 'no-automatic-upload',
      'derived-on-read', 'live-reference-state',
    ],
  };
}
