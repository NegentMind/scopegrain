// SPDX-License-Identifier: Apache-2.0
// Surface-usage report (task 3ebdd6df): which CLI commands and MCP tools
// are actually exercised, derived ONLY from signals already recorded in
// operational state. No new telemetry is written and no payloads, titles
// or free text are read into the report — only names, counts and dates.
//
// Attribution honesty (the reason this module exists in this shape):
// - Journal events carry sourceKind/recordId/operation (create|update)
//   only. They record record mutations, never the invoking verb, and
//   READ-ONLY verbs leave no journal trace at all. Journal buckets are
//   therefore reported as unknown-origin `journal:<kind>:<operation>`
//   counts, never attributed to a specific command or tool.
// - Worklog entries (activity/progress/outcomes/lessons/goals) carry no
//   origin surface either: the CLI and the MCP tools that share a core
//   function write indistinguishable entries. The single exception is a
//   heuristic, not proof: activity entries of kind commit|action|note
//   whose `domain` is exactly `activity:<kind>` — the form only
//   recordActivity stamps, reached in practice via the post-commit hook
//   shelling CLI `activity record` — are attributed to that CLI verb.
//   Direct appends (CLI `memory add`, MCP `memory_add`) with the same
//   kind but without that domain stay unknown-origin `worklog:<log>`
//   buckets; a forged domain would be indistinguishable in principle
//   and is declared as such. Every other worklog entry is likewise an
//   unknown-origin bucket.
// - Gate decisions are the one direct CLI signal: every record is one
//   `task gate` invocation by a host bridge (see gate-decisions.mjs).
// - The one MCP origin signal is opt-in: when the scopegrain MCP server
//   runs with SCOPEGRAIN_MCP_USAGE_LOG=1 it appends one payload-free line
//   (timestamp + tool name) per handled tool call to a bounded local log
//   (surface-usage-mcp-log.mjs). Without that log or opt-in, MCP tool
//   counts are zero unless a caller supplies attributed events: zero MCP
//   rows mean "no attributed signal", never proven non-use. The
//   aggregator accepts MCP events so other origin signals can light them
//   up without a rewrite.
// - No signal records LLM token consumption per task: host token usage
//   stays in host logs/sessions and is never invented here.
//
// Classification is frequency only, declared below and echoed in every
// report. Criticality is a separate, declared axis: install/bootstrap
// verbs are once-per-project by design, so a never-attributed critical
// verb is evidence of nothing about dispensability.
import { err } from './errors.mjs';
import { readDirBounded } from './fsx.mjs';
import { readGateDecisions } from './gate-decisions.mjs';
import { getJournalOperations } from './journal.mjs';
import { resolveInside } from './paths.mjs';
import {
  MCP_USAGE_LOG_ENV, MCP_USAGE_LOG_MAX_BYTES, MCP_USAGE_LOG_MAX_LINES,
  MCP_USAGE_LOG_SIGNAL, readMcpUsageLog,
} from './surface-usage-mcp-log.mjs';
import {
  OPENCODE_USAGE_LOG_ENV, OPENCODE_USAGE_LOG_MAX_BYTES,
  OPENCODE_USAGE_LOG_MAX_LINES, OPENCODE_USAGE_LOG_SIGNAL,
  OPENCODE_USAGE_MAX_CONTEXT_BYTES, OPENCODE_USAGE_MAX_DURATION_MS,
  OPENCODE_USAGE_MAX_LINE_BYTES, OPENCODE_USAGE_SURFACES,
  readOpenCodeUsageLog,
} from './surface-usage-opencode-log.mjs';
import { bindWorkspace, getWorkspace, resolveWorkspaceState }
  from './workspaces.mjs';
import { readWorklog } from './worklog.mjs';

const DAY_MS = 86400000;
const MAX_JOURNAL_OPERATIONS = 10000;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const SAFE_KIND_RE = /^[a-z0-9-]{1,32}$/;
const SURFACES = new Set(['cli', 'mcp', 'unknown']);

// Declared frequency thresholds (echoed in every report): a surface entry
// is 'core' only when it clears BOTH bars inside the window, so a burst
// on one day cannot masquerade as daily nucleus use, and a slow trickle
// below the use bar stays occasional however many days it spans.
export const SURFACE_USAGE_THRESHOLDS = Object.freeze({
  coreMinUses: 10,
  coreMinActiveDays: 3,
});

// Declared critical CLI verbs whose low frequency is expected by design
// (install/bootstrap/rotation happen once per project or per incident).
// `criticalNeverUsed` in a report lists these with zero attributed
// events so frequency is never silently read as dispensability. An
// owner may amend this list; the aggregator never infers criticality.
export const DECLARED_CRITICAL_CLI_COMMANDS = Object.freeze([
  'helper install',
  'hooks install',
  'hooks uninstall',
  'host activate',
  'init',
  'journal rotate-key',
  'restore',
  'uninstall',
  'update',
  'workspace init',
]);

export function classifySurfaceUses(uses, activeDays,
  thresholds = SURFACE_USAGE_THRESHOLDS) {
  if (!Number.isSafeInteger(uses) || uses < 0
    || !Number.isSafeInteger(activeDays) || activeDays < 0) {
    throw err('INVALID_ARGS',
      'uses and activeDays must be non-negative integers');
  }
  if (uses === 0) return 'never';
  if (uses >= thresholds.coreMinUses
    && activeDays >= thresholds.coreMinActiveDays) return 'core';
  return 'occasional';
}

function resolveThresholds(overrides) {
  const merged = { ...SURFACE_USAGE_THRESHOLDS, ...(overrides ?? {}) };
  for (const key of Object.keys(merged)) {
    if (!Object.hasOwn(SURFACE_USAGE_THRESHOLDS, key)) {
      throw err('INVALID_ARGS', `unknown threshold '${key}'`);
    }
  }
  for (const key of ['coreMinUses', 'coreMinActiveDays']) {
    if (!Number.isSafeInteger(merged[key]) || merged[key] < 1) {
      throw err('INVALID_ARGS', `threshold ${key} must be a positive integer`);
    }
  }
  return merged;
}

function resolveWindowCount(value, label) {
  if (value === null || value === undefined) return null;
  if (!Number.isSafeInteger(value) || value < 1 || value > 36500) {
    throw err('INVALID_ARGS',
      `${label} must be a positive integer or null`);
  }
  return value;
}

function resolveTop(value) {
  if (value === undefined) return 25;
  if (value === Infinity) return Infinity;
  if (!Number.isSafeInteger(value) || value < 0) {
    throw err('INVALID_ARGS', 'top must be a non-negative integer');
  }
  return value;
}

function resolveCatalogList(value, label) {
  if (!Array.isArray(value)) {
    throw err('INVALID_ARGS', `catalog.${label} must be an array`);
  }
  const seen = new Set();
  for (const name of value) {
    if (typeof name !== 'string' || name.trim() === ''
      || name.length > 256 || CONTROL_RE.test(name)) {
      throw err('INVALID_ARGS',
        `catalog.${label} entries must be non-empty strings`);
    }
    if (seen.has(name)) {
      throw err('INVALID_ARGS',
        `catalog.${label} contains duplicate '${name}'`);
    }
    seen.add(name);
  }
  return [...seen].sort();
}

function resolveCriticalSet(value, fallback, label) {
  const list = value === undefined ? fallback : value;
  if (!Array.isArray(list)
    || list.some((n) => typeof n !== 'string' || n.trim() === '')) {
    throw err('INVALID_ARGS', `${label} must be an array of names`);
  }
  return new Set(list);
}

function normalizeEvent(event) {
  if (event === null || typeof event !== 'object' || Array.isArray(event)) {
    return null;
  }
  const { at, surface, name, signal } = event;
  if (typeof at !== 'string') return null;
  const ts = Date.parse(at);
  if (!Number.isFinite(ts)) return null;
  if (!SURFACES.has(surface)) return null;
  if (typeof name !== 'string' || name.trim() === ''
    || name.length > 256 || CONTROL_RE.test(name)) return null;
  if (signal !== undefined
    && (typeof signal !== 'string' || signal.length > 128
      || CONTROL_RE.test(signal))) return null;
  return {
    ts,
    at: new Date(ts).toISOString(),
    surface,
    name,
    signal: signal ?? '',
  };
}

function compareRows(a, b) {
  if (a.uses !== b.uses) return b.uses - a.uses;
  if (a.activeDays !== b.activeDays) return b.activeDays - a.activeDays;
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

// aggregateSurfaceUsage(events, catalog, options): pure, deterministic
// aggregation over normalized usage events {at, surface, name, signal}.
// Same inputs (in any event order) produce the same report. Options:
// {now (required for reproducible windows in tests; defaults to the
// current instant), days, tail, top, thresholds, criticalCli,
// criticalMcp}. `days` keeps [now-days, now]; `tail` then keeps the
// newest N of what remains, ordered by (at, surface, name, signal) so
// ties never depend on input order. Malformed events are counted in
// coverage.skippedMalformed, never fatal: a diagnostic report must stay
// readable over imperfect recorded state.
export function aggregateSurfaceUsage(events, catalog, options = {}) {
  if (!Array.isArray(events)) {
    throw err('INVALID_ARGS', 'events must be an array');
  }
  if (catalog === null || typeof catalog !== 'object'
    || Array.isArray(catalog)) {
    throw err('INVALID_ARGS', 'catalog must be an object {cli, mcp}');
  }
  const catalogs = {
    cli: resolveCatalogList(catalog.cli, 'cli'),
    mcp: resolveCatalogList(catalog.mcp, 'mcp'),
  };
  const thresholds = resolveThresholds(options.thresholds);
  const days = resolveWindowCount(options.days, 'days');
  const tail = resolveWindowCount(options.tail, 'tail');
  const top = resolveTop(options.top);
  const critical = {
    cli: resolveCriticalSet(options.criticalCli,
      DECLARED_CRITICAL_CLI_COMMANDS, 'criticalCli'),
    mcp: resolveCriticalSet(options.criticalMcp, [], 'criticalMcp'),
  };
  const nowRaw = options.now === undefined ? new Date() : options.now;
  const nowTs = nowRaw instanceof Date ? nowRaw.getTime() : Date.parse(nowRaw);
  if (!Number.isFinite(nowTs)) {
    throw err('INVALID_ARGS', 'now must be a valid date');
  }
  const nowIso = new Date(nowTs).toISOString();
  const fromTs = days === null ? null : nowTs - days * DAY_MS;

  const coverage = {
    eventsTotal: events.length,
    skippedMalformed: 0,
    afterNow: 0,
    beforeWindow: 0,
    droppedByTail: 0,
    inWindow: 0,
    signals: {},
  };
  const candidates = [];
  for (const raw of events) {
    const event = normalizeEvent(raw);
    if (event === null) {
      coverage.skippedMalformed += 1;
      continue;
    }
    if (event.ts > nowTs) {
      coverage.afterNow += 1;
      continue;
    }
    if (fromTs !== null && event.ts < fromTs) {
      coverage.beforeWindow += 1;
      continue;
    }
    candidates.push(event);
  }
  let windowed = candidates;
  if (tail !== null && candidates.length > tail) {
    const ordered = [...candidates].sort((a, b) => (a.ts - b.ts)
      || (a.surface < b.surface ? -1 : a.surface > b.surface ? 1 : 0)
      || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
      || (a.signal < b.signal ? -1 : a.signal > b.signal ? 1 : 0));
    coverage.droppedByTail = ordered.length - tail;
    windowed = ordered.slice(ordered.length - tail);
  }
  coverage.inWindow = windowed.length;

  const buckets = new Map();
  for (const event of windowed) {
    const key = `${event.surface}\u0000${event.name}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        surface: event.surface, name: event.name, uses: 0,
        days: new Set(), firstAt: event.at, lastAt: event.at,
        signals: new Set(),
      };
      buckets.set(key, bucket);
    }
    bucket.uses += 1;
    bucket.days.add(event.at.slice(0, 10));
    if (event.at < bucket.firstAt) bucket.firstAt = event.at;
    if (event.at > bucket.lastAt) bucket.lastAt = event.at;
    bucket.signals.add(event.signal);
    const signalKey = event.signal === '' ? 'none' : event.signal;
    coverage.signals[signalKey] = (coverage.signals[signalKey] ?? 0) + 1;
  }
  coverage.signals = Object.fromEntries(
    Object.entries(coverage.signals).sort(([a], [b]) => (a < b ? -1 : 1)));

  function toRow(bucket) {
    const activeDays = bucket.days.size;
    return {
      name: bucket.name,
      uses: bucket.uses,
      activeDays,
      firstAt: bucket.firstAt,
      lastAt: bucket.lastAt,
      classification: classifySurfaceUses(bucket.uses, activeDays, thresholds),
      criticality: critical[bucket.surface]?.has(bucket.name)
        ? 'declared-critical' : 'undeclared',
      signals: [...bucket.signals].sort(),
    };
  }

  function surfaceSection(surface) {
    const rowsByName = new Map();
    for (const bucket of buckets.values()) {
      if (bucket.surface === surface) rowsByName.set(bucket.name, toRow(bucket));
    }
    const used = [];
    const neverUsed = [];
    const criticalNeverUsed = [];
    const byClass = { core: 0, occasional: 0, never: 0 };
    for (const name of catalogs[surface]) {
      const row = rowsByName.get(name);
      rowsByName.delete(name);
      if (!row) {
        neverUsed.push(name);
        byClass.never += 1;
        if (critical[surface].has(name)) criticalNeverUsed.push(name);
        continue;
      }
      used.push(row);
      byClass[row.classification] += 1;
    }
    used.sort(compareRows);
    return {
      catalogSize: catalogs[surface].length,
      usedCount: used.length,
      neverCount: neverUsed.length,
      byClass,
      top: top === Infinity ? used : used.slice(0, top),
      neverUsed,
      criticalNeverUsed,
      orphans: [...rowsByName.values()].sort(compareRows),
    };
  }

  const unknownBuckets = [];
  for (const bucket of buckets.values()) {
    if (bucket.surface === 'unknown') unknownBuckets.push(toRow(bucket));
  }
  unknownBuckets.sort(compareRows);

  return {
    schemaVersion: 1,
    window: {
      mode: days === null && tail === null ? 'all' : 'bounded',
      now: nowIso,
      from: fromTs === null ? null : new Date(fromTs).toISOString(),
      days,
      tail,
    },
    thresholds,
    coverage,
    cli: surfaceSection('cli'),
    mcp: surfaceSection('mcp'),
    unknown: {
      bucketCount: unknownBuckets.length,
      buckets: top === Infinity
        ? unknownBuckets : unknownBuckets.slice(0, top),
    },
  };
}

// aggregateOpenCodeUsage(entries, options): pure, deterministic aggregation
// of the opt-in OpenCode plugin log (tool calls classified mcp|cli|native,
// active task, duration ms and context bytes). Reader entries are already
// validated; malformed shapes are counted and skipped. Same options/windowing
// semantics as aggregateSurfaceUsage (days inclusive [now-days, now], then
// tail keeps the newest). Output lists are bounded by `top` (default 25).
export function aggregateOpenCodeUsage(entries, options = {}) {
  if (!Array.isArray(entries)) {
    throw err('INVALID_ARGS', 'entries must be an array');
  }
  const days = resolveWindowCount(options.days, 'days');
  const tail = resolveWindowCount(options.tail, 'tail');
  const top = resolveTop(options.top);
  const nowRaw = options.now === undefined ? new Date() : options.now;
  const nowTs = nowRaw instanceof Date ? nowRaw.getTime() : Date.parse(nowRaw);
  if (!Number.isFinite(nowTs)) {
    throw err('INVALID_ARGS', 'now must be a valid date');
  }
  const fromTs = days === null ? null : nowTs - days * DAY_MS;
  const coverage = {
    entries: entries.length,
    skippedMalformed: 0,
    afterNow: 0,
    beforeWindow: 0,
    droppedByTail: 0,
    inWindow: 0,
  };
  const candidates = [];
  for (const raw of entries) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)
      || typeof raw.at !== 'string') {
      coverage.skippedMalformed += 1;
      continue;
    }
    const ts = Date.parse(raw.at);
    if (!Number.isFinite(ts)) {
      coverage.skippedMalformed += 1;
      continue;
    }
    if (ts > nowTs) {
      coverage.afterNow += 1;
      continue;
    }
    if (fromTs !== null && ts < fromTs) {
      coverage.beforeWindow += 1;
      continue;
    }
    const task = typeof raw.task === 'string' && UUID_RE.test(raw.task)
      ? raw.task.toLowerCase() : null;
    if (raw.kind === 'tool') {
      const surface = OPENCODE_USAGE_SURFACES.includes(raw.surface)
        ? raw.surface : null;
      if (!surface || typeof raw.tool !== 'string'
        || raw.tool.trim() === '' || raw.tool.length > 256
        || CONTROL_RE.test(raw.tool)) {
        coverage.skippedMalformed += 1;
        continue;
      }
      const durationMs = Number.isSafeInteger(raw.durationMs)
        && raw.durationMs >= 0
        && raw.durationMs <= OPENCODE_USAGE_MAX_DURATION_MS
        ? raw.durationMs : undefined;
      candidates.push({
        ts, at: new Date(ts).toISOString(), kind: 'tool', surface,
        tool: raw.tool, task, durationMs,
      });
      continue;
    }
    if (raw.kind === 'context') {
      const contextBytes = Number.isSafeInteger(raw.contextBytes)
        && raw.contextBytes >= 0
        && raw.contextBytes <= OPENCODE_USAGE_MAX_CONTEXT_BYTES
        ? raw.contextBytes : undefined;
      if (contextBytes === undefined) {
        coverage.skippedMalformed += 1;
        continue;
      }
      candidates.push({
        ts, at: new Date(ts).toISOString(), kind: 'context', task,
        contextBytes,
      });
      continue;
    }
    coverage.skippedMalformed += 1;
  }
  candidates.sort((a, b) => (a.ts - b.ts)
    || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0)
    || ((a.surface ?? '') < (b.surface ?? '') ? -1
      : (a.surface ?? '') > (b.surface ?? '') ? 1 : 0)
    || ((a.tool ?? '') < (b.tool ?? '') ? -1
      : (a.tool ?? '') > (b.tool ?? '') ? 1 : 0)
    || ((a.task ?? '') < (b.task ?? '') ? -1
      : (a.task ?? '') > (b.task ?? '') ? 1 : 0)
    || ((a.durationMs ?? -1) - (b.durationMs ?? -1))
    || ((a.contextBytes ?? -1) - (b.contextBytes ?? -1)));
  let windowed = candidates;
  if (tail !== null && candidates.length > tail) {
    coverage.droppedByTail = candidates.length - tail;
    windowed = candidates.slice(candidates.length - tail);
  }
  coverage.inWindow = windowed.length;

  const bySurface = { mcp: 0, cli: 0, native: 0 };
  const toolBuckets = new Map();
  const taskBuckets = new Map();
  const duration = { samples: 0, totalMs: 0, maxMs: 0 };
  const context = {
    requests: 0, bytesTotal: 0, bytesMax: 0, lastBytes: null, lastAt: null,
  };
  const taskKey = (task) => (task === null ? '\u0000none' : task);
  const getTask = (task) => {
    const key = taskKey(task);
    let bucket = taskBuckets.get(key);
    if (!bucket) {
      bucket = {
        task, entries: 0, toolCalls: 0, contextRequests: 0,
        contextBytesTotal: 0, durationSamples: 0, durationTotalMs: 0,
      };
      taskBuckets.set(key, bucket);
    }
    return bucket;
  };
  for (const event of windowed) {
    const task = getTask(event.task);
    task.entries += 1;
    if (event.kind === 'tool') {
      bySurface[event.surface] += 1;
      task.toolCalls += 1;
      const key = `${event.surface}\u0000${event.tool}`;
      let bucket = toolBuckets.get(key);
      if (!bucket) {
        bucket = {
          surface: event.surface, tool: event.tool, uses: 0, days: new Set(),
          firstAt: event.at, lastAt: event.at, durationSamples: 0,
          durationTotalMs: 0, durationMaxMs: 0,
        };
        toolBuckets.set(key, bucket);
      }
      bucket.uses += 1;
      bucket.days.add(event.at.slice(0, 10));
      if (event.at < bucket.firstAt) bucket.firstAt = event.at;
      if (event.at > bucket.lastAt) bucket.lastAt = event.at;
      if (event.durationMs !== undefined) {
        bucket.durationSamples += 1;
        bucket.durationTotalMs += event.durationMs;
        if (event.durationMs > bucket.durationMaxMs) {
          bucket.durationMaxMs = event.durationMs;
        }
        duration.samples += 1;
        duration.totalMs += event.durationMs;
        if (event.durationMs > duration.maxMs) {
          duration.maxMs = event.durationMs;
        }
        task.durationSamples += 1;
        task.durationTotalMs += event.durationMs;
      }
      continue;
    }
    context.requests += 1;
    context.bytesTotal += event.contextBytes;
    if (event.contextBytes > context.bytesMax) {
      context.bytesMax = event.contextBytes;
    }
    if (context.lastAt === null || event.at >= context.lastAt) {
      context.lastAt = event.at;
      context.lastBytes = event.contextBytes;
    }
    task.contextRequests += 1;
    task.contextBytesTotal += event.contextBytes;
  }
  const toolRows = [...toolBuckets.values()].map((bucket) => ({
    surface: bucket.surface,
    tool: bucket.tool,
    uses: bucket.uses,
    activeDays: bucket.days.size,
    firstAt: bucket.firstAt,
    lastAt: bucket.lastAt,
    durationSamples: bucket.durationSamples,
    durationTotalMs: bucket.durationTotalMs,
    durationMaxMs: bucket.durationMaxMs,
  })).sort((a, b) => (b.uses - a.uses)
    || (a.surface < b.surface ? -1 : a.surface > b.surface ? 1 : 0)
    || (a.tool < b.tool ? -1 : a.tool > b.tool ? 1 : 0));
  const taskRows = [...taskBuckets.values()].sort((a, b) =>
    (b.entries - a.entries)
    || ((a.task ?? '') < (b.task ?? '') ? -1
      : (a.task ?? '') > (b.task ?? '') ? 1 : 0));
  return {
    schemaVersion: 1,
    signal: OPENCODE_USAGE_LOG_SIGNAL,
    coverage,
    toolCalls: {
      total: bySurface.mcp + bySurface.cli + bySurface.native,
      bySurface,
    },
    durationMs: duration,
    context,
    toolsTotal: toolRows.length,
    tools: top === Infinity ? toolRows : toolRows.slice(0, top),
    tasksTotal: taskRows.length,
    tasks: top === Infinity ? taskRows : taskRows.slice(0, top),
  };
}

// Bounded text rendering of a report: thresholds, window, top rows per
// surface and never-used counts. Names and counts only — the same
// payload-free contract as the JSON report.
export function formatSurfaceUsageText(report) {
  const lines = [
    `surface usage window=${report.window.mode} now=${report.window.now}`
      + (report.window.from ? ` from=${report.window.from}` : '')
      + ` thresholds=core>=${report.thresholds.coreMinUses} uses`
      + ` on >=${report.thresholds.coreMinActiveDays} days`,
    `events inWindow=${report.coverage.inWindow}`
      + ` skippedMalformed=${report.coverage.skippedMalformed}`,
  ];
  for (const surface of ['cli', 'mcp']) {
    const section = report[surface];
    lines.push(`${surface}: catalog=${section.catalogSize}`
      + ` used=${section.usedCount} never=${section.neverCount}`
      + ` core=${section.byClass.core}`
      + ` occasional=${section.byClass.occasional}`);
    for (const row of section.top) {
      lines.push(`  ${row.uses}\t${row.activeDays}d\t${row.classification}`
        + `\t${row.name}${row.criticality === 'declared-critical' ? ' [critical]' : ''}`);
    }
    if (section.criticalNeverUsed.length > 0) {
      lines.push(`  critical never-attributed: `
        + section.criticalNeverUsed.join(', '));
    }
  }
  lines.push(`unknown-origin buckets=${report.unknown.bucketCount}`);
  for (const row of report.unknown.buckets) {
    lines.push(`  ${row.uses}\t${row.activeDays}d\t${row.classification}`
      + `\t${row.name}`);
  }
  const mcpLog = report.reader?.mcpUsageLog;
  if (mcpLog !== undefined) {
    lines.push(`mcp usage signal=${MCP_USAGE_LOG_SIGNAL}`
      + ` status=${mcpLog.status} entries=${mcpLog.entries}`
      + ` malformed=${mcpLog.malformed}`
      + ` (opt-in ${MCP_USAGE_LOG_ENV}=1 in the scopegrain MCP server;`
      + ' zero means no attributed signal, not proven non-use)');
  }
  const opencodeLog = report.reader?.opencodeUsageLog;
  if (opencodeLog !== undefined) {
    lines.push(`opencode usage signal=${OPENCODE_USAGE_LOG_SIGNAL}`
      + ` status=${opencodeLog.status} entries=${opencodeLog.entries}`
      + ` malformed=${opencodeLog.malformed}`
      + ` toolCalls=${report.opencode?.toolCalls.total ?? 0}`
      + ` contextRequests=${report.opencode?.context.requests ?? 0}`
      + ` contextBytes=${report.opencode?.context.bytesTotal ?? 0}`
      + ` (opt-in ${OPENCODE_USAGE_LOG_ENV}=1 in the OpenCode plugin;`
      + ' payload-free, best effort, bytes not tokens)');
  }
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// Reader: recorded signals -> normalized events (see header for the
// attribution contract). Worklog reads use the newest-1000 bounded
// reader (archives included); the coverage block marks truncated reads
// so a partial window is never presented as whole history.
// ---------------------------------------------------------------------------

const WORKLOG_LOGS = ['activity', 'progress', 'outcomes', 'lessons', 'goals'];
const ACTIVITY_CLI_KINDS = new Set(['commit', 'action', 'note']);
const READER_TAIL = 1000;

// Same operational-root scan discipline as outcomes.mjs journalIndex:
// committed operations only, metadata never snapshot bytes. A project
// without an enrolled workspace simply has no journal signal.
function collectJournalEvents(ctx) {
  let bound;
  let base;
  let rootAbs;
  try {
    const workspace = getWorkspace(ctx);
    bound = bindWorkspace(ctx, {
      areaIds: workspace.areas.map((area) => area.id),
    });
    const ws = resolveWorkspaceState(bound);
    rootAbs = typeof ws.operationalRootAbs === 'string'
      ? ws.operationalRootAbs : ws.projectRoot;
    base = `${ws.stateRel}/journal`;
  } catch (e) {
    if (e && e.code === 'WORKSPACE_NOT_FOUND') {
      return {
        events: [],
        coverage: {
          status: 'unavailable', reasonCode: e.code, operations: 0,
          committedOperations: 0, skippedNonCommittedOperations: 0,
          events: 0,
        },
      };
    }
    throw e;
  }
  const operationIds = new Set();
  for (const sub of ['operations', 'archive/operations']) {
    const dir = resolveInside(rootAbs, `${base}/${sub}`, 'journal path');
    let scanned;
    try {
      scanned = readDirBounded(dir, MAX_JOURNAL_OPERATIONS);
    } catch (e) {
      if (e && e.code === 'ENOENT') continue;
      throw e;
    }
    if (scanned.truncated) {
      throw err('JOURNAL_CAPACITY',
        'journal operations exceed the surface-usage scan limit');
    }
    for (const entry of scanned.entries) {
      if (entry.isDirectory() && UUID_RE.test(entry.name)) {
        operationIds.add(entry.name);
      }
    }
  }
  const events = [];
  let committedOperations = 0;
  let skippedNonCommittedOperations = 0;
  const sorted = [...operationIds].sort();
  const loadedById = sorted.length > 0
    ? getJournalOperations(bound, sorted) : new Map();
  for (const operationId of sorted) {
    const result = loadedById.get(operationId);
    if (result.error !== undefined) throw result.error;
    const loaded = result.loaded;
    if (loaded.state !== 'committed') {
      skippedNonCommittedOperations += 1;
      continue;
    }
    committedOperations += 1;
    for (const event of loaded.intent.events) {
      events.push({
        at: event.createdAt,
        surface: 'unknown',
        name: `journal:${event.sourceKind}:${event.operation}`,
        signal: 'journal',
      });
    }
  }
  return {
    events,
    coverage: {
      status: 'ok', operations: operationIds.size, committedOperations,
      skippedNonCommittedOperations, events: events.length,
    },
  };
}

function activityEvent(entry) {
  // Attribution heuristic, not proof of origin: only the recordActivity
  // form (kind commit|action|note AND domain stamped `activity:<kind>`,
  // which the post-commit hook's CLI write always carries) counts as
  // CLI `activity record`. Direct worklog appends (memory add, the
  // memory_add MCP tool) carrying the same kind stay unknown-origin
  // buckets; a forged domain would be indistinguishable in principle.
  if (ACTIVITY_CLI_KINDS.has(entry.kind)
    && entry.domain === `activity:${entry.kind}`) {
    return {
      at: entry.at, surface: 'cli', name: 'activity record',
      signal: 'worklog-activity',
    };
  }
  const kind = typeof entry.kind === 'string' && SAFE_KIND_RE.test(entry.kind)
    ? entry.kind : 'other';
  return {
    at: entry.at, surface: 'unknown',
    name: `worklog:activity:${kind}`, signal: 'worklog-activity',
  };
}

export function collectSurfaceUsageEvents(ctx) {
  const events = [];
  const logs = {};
  for (const name of WORKLOG_LOGS) {
    const read = readWorklog(ctx, name, { tail: READER_TAIL, archives: true });
    logs[name] = {
      entries: read.entries.length,
      malformed: read.malformed.length,
      truncated: read.truncated,
    };
    for (const entry of read.entries) {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
        events.push({ at: entry?.at, surface: 'unknown', name: `worklog:${name}`, signal: `worklog-${name}` });
        continue;
      }
      events.push(name === 'activity' ? activityEvent(entry) : {
        at: entry.at, surface: 'unknown', name: `worklog:${name}`,
        signal: `worklog-${name}`,
      });
    }
  }
  const gate = readGateDecisions(ctx, { tail: READER_TAIL, archives: true });
  for (const entry of gate.entries) {
    events.push({
      at: entry.at, surface: 'cli', name: 'task gate',
      signal: 'gate-decisions',
    });
  }
  const journal = collectJournalEvents(ctx);
  events.push(...journal.events);
  const mcpLog = readMcpUsageLog(ctx);
  for (const entry of mcpLog.entries) {
    events.push({
      at: entry.at, surface: 'mcp', name: entry.tool,
      signal: MCP_USAGE_LOG_SIGNAL,
    });
  }
  const opencodeLog = readOpenCodeUsageLog(ctx);
  for (const entry of opencodeLog.entries) {
    if (entry.kind !== 'tool') continue;
    if (entry.surface !== 'mcp' && entry.surface !== 'cli') continue;
    events.push({
      at: entry.at, surface: entry.surface, name: entry.tool,
      signal: OPENCODE_USAGE_LOG_SIGNAL,
    });
  }
  return {
    events,
    opencodeEntries: opencodeLog.entries,
    reader: {
      logs,
      gateDecisions: {
        count: gate.count,
        entries: gate.entries.length,
        malformed: gate.malformed.length,
        truncated: gate.truncated,
      },
      journal: journal.coverage,
      mcpUsageLog: {
        status: mcpLog.status,
        ...(mcpLog.reason ? { reason: mcpLog.reason } : {}),
        path: mcpLog.path,
        signal: MCP_USAGE_LOG_SIGNAL,
        entries: mcpLog.entries.length,
        malformed: mcpLog.malformed,
        truncated: mcpLog.truncated,
        maxEntries: MCP_USAGE_LOG_MAX_LINES,
        maxBytes: MCP_USAGE_LOG_MAX_BYTES,
        optInEnv: MCP_USAGE_LOG_ENV,
        hint: `MCP tool calls are attributed only when the scopegrain MCP`
          + ` server runs with ${MCP_USAGE_LOG_ENV}=1 (opt-in bounded local`
          + ' log at <paths.state>/cache/mcp-usage.jsonl, timestamp + tool'
          + ' name only). Without it MCP rows stay zero: no attributed'
          + ' signal, never proven non-use. LLM token usage per task is not'
          + ' observable here; consult host logs/sessions instead.',
      },
      opencodeUsageLog: {
        status: opencodeLog.status,
        ...(opencodeLog.reason ? { reason: opencodeLog.reason } : {}),
        path: opencodeLog.path,
        signal: OPENCODE_USAGE_LOG_SIGNAL,
        entries: opencodeLog.entries.length,
        malformed: opencodeLog.malformed,
        truncated: opencodeLog.truncated,
        maxEntries: OPENCODE_USAGE_LOG_MAX_LINES,
        maxBytes: OPENCODE_USAGE_LOG_MAX_BYTES,
        maxLineBytes: OPENCODE_USAGE_MAX_LINE_BYTES,
        optInEnv: OPENCODE_USAGE_LOG_ENV,
        hint: 'OpenCode host tool/context events are recorded only when'
          + ` the project-local OpenCode plugin runs with`
          + ` ${OPENCODE_USAGE_LOG_ENV}=1 (opt-in bounded local log at`
          + ' <paths.state>/cache/opencode-usage.jsonl: timestamp, kind,'
          + ' bounded tool name, mcp|cli|native surface, active task UUID,'
          + ' duration ms and context bytes; no prompts, inputs, results,'
          + ' commands or secrets). Tool classification for Code Mode'
          + ' `execute` and shell commands is heuristic and never stores'
          + ' the code/command text. contextBytes is a UTF-8 byte size, not'
          + ' a token count: host LLM token usage remains in the OpenCode'
          + ' session store and is not read or invented here.',
      },
    },
  };
}

const REPORT_LIMITS = Object.freeze([
  'No recorded signal distinguishes a CLI verb from the MCP tool sharing'
    + ' the same core function: journal events carry'
    + ' sourceKind/recordId/operation only and worklog entries carry no'
    + ' origin surface. The only MCP origin signal is the opt-in bounded'
    + ` invocation log written by the scopegrain MCP server when`
    + ` ${MCP_USAGE_LOG_ENV}=1 (<paths.state>/cache/mcp-usage.jsonl:`
    + ' timestamp + tool name only, no arguments or results); without'
    + ' that log or opt-in MCP rows are zero unless a caller supplies'
    + ' attributed events. Zero means no attributed signal, not proven'
    + ' non-use.',
  'Read-only invocations (list/show/context/doctor/metrics and similar)'
    + ' leave no journal or worklog trace; their zero rows are'
    + ' uninformative about real use. The opt-in MCP usage log records'
    + ' server-handled MCP tool calls only (direct in-process handler'
    + ' probes are not counted) and logs nothing when the opt-in is off.',
  'The surface-usage report counts invocations only: it never measures'
    + ' durations or LLM tokens per task. Host token usage lives in host'
    + ' logs/sessions and is not exposed to the harness, so no token'
    + ' figure is inferred or invented here. The opt-in OpenCode plugin'
    + ' log adds observed tool durations and context bytes, not tokens:'
    + ' host LLM token usage remains in the OpenCode session store'
    + ' (opencode.db/session stats) and is not read by the harness.',
  `The opt-in MCP usage log is bounded to ${MCP_USAGE_LOG_MAX_LINES}`
    + ` lines / ${MCP_USAGE_LOG_MAX_BYTES} bytes (oldest trimmed on`
    + ' append), payload-free and best-effort: a write failure drops the'
    + ' signal instead of affecting the tool result.',
  `The opt-in OpenCode plugin log (${OPENCODE_USAGE_LOG_ENV}=1 in the`
    + ' OpenCode process) is bounded to'
    + ` ${OPENCODE_USAGE_LOG_MAX_LINES} lines /`
    + ` ${OPENCODE_USAGE_LOG_MAX_BYTES} bytes (line max`
    + ` ${OPENCODE_USAGE_MAX_LINE_BYTES} bytes, oldest trimmed on append),`
    + ' payload-free (timestamp, closed kind, bounded tool name,'
    + ' mcp|cli|native surface, active task UUID, duration ms, context'
    + ' bytes; never prompt/input/result/command text or secrets) and'
    + ' best-effort: telemetry failures never block the gate or a tool'
    + ' call. Code Mode `execute` and shell command classification is a'
    + ' heuristic performed in memory; unmatched names appear as orphans.'
    + ' contextBytes is the UTF-8 byte size of system/messages/tools'
    + ' observed in the session context hook, never a token count.'
    + ' Observed host semantics: one Code Mode `execute` call can emit'
    + ' both the outer execute hook event and an inner server-qualified'
    + ' MCP tool event (e.g. scopegrain_scopegrain_context), so one'
    + ' user-visible call may count twice and the inner name can appear'
    + ' as an orphan.',
  'Activity entries are attributed to CLI `activity record` only when'
    + ' kind is commit|action|note AND domain is exactly'
    + ' `activity:<kind>` (the recordActivity form the post-commit hook'
    + ' writes via that CLI); direct appends with the same kind but no'
    + ' such domain (e.g. memory add / memory_add) stay unknown-origin'
    + ' buckets, and a forged domain is indistinguishable in principle.'
    + ' Other activity kinds (e.g. plan-conclusion, policy-halt) are'
    + ' core-side writes and stay in unknown-origin buckets.',
  'Gate counts are per recorded decision (host bridges invoking'
    + ' `task gate`), not per edit session.',
  'Journal counts cover committed operations only, bucketed by'
    + ' sourceKind:operation; ownership sidecar records inflate their'
    + ' own bucket and name no verb.',
  'Worklog and gate readers return the newest 1000 records per log',
]);

// surfaceUsageReport(ctx, options): reader + aggregator for one resolved
// project context. `options.catalog` ({cli: string[], mcp: string[]}) is
// supplied by the surface layer (CLI COMMAND_SPECS keys and the MCP tool
// registry) so core never imports a host surface.
export function surfaceUsageReport(ctx, options = {}) {
  if (ctx === null || typeof ctx !== 'object' || Array.isArray(ctx)) {
    throw err('INVALID_ARGS', 'ctx must be a resolved project context');
  }
  if (options.catalog === undefined) {
    throw err('INVALID_ARGS',
      'surfaceUsageReport requires options.catalog {cli, mcp}');
  }
  const { events, reader, opencodeEntries } = collectSurfaceUsageEvents(ctx);
  const report = aggregateSurfaceUsage(events, options.catalog, options);
  const opencode = aggregateOpenCodeUsage(opencodeEntries, options);
  return {
    ...report, opencode, reader, limits: [...REPORT_LIMITS],
  };
}
