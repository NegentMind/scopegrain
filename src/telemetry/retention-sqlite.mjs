// SPDX-License-Identifier: Apache-2.0
// Retention adapter for the external opencode-telemetry plugin database
// (task 427). The plugin DB is NOT owned by this repository: it lives
// outside the project (e.g. %LOCALAPPDATA%\opencode-telemetry\data.db on
// Windows) and this adapter only ever touches it when the caller passes
// an explicit path AND an explicit retention policy. Without a policy it
// is a read-only no-op (safe default). No daemon: runs on demand.
//
// Procedure (apply): online backup first (never overwritten), fold the
// expired raw rows into telemetry_rollups_daily, verify the rollups
// square with the pre-purge totals inside the same transaction, and only
// then DELETE the folded rows. The sessions table is a permanent
// per-session aggregate (it carries est_cost_usd) and is never purged by
// this adapter; raw turns/tool_calls are the purgeable detail.
//
// node:sqlite requires Node >= 22.5 (repo engines: >=22).

import fs from 'node:fs';
import {
  normalizeRetentionPolicy,
} from './retention.mjs';

const DAY_MS = 86400000;
const STATE_TABLE = '_scopegrain_retention_state';
const COST_TABLE = '_scopegrain_retention_cost_folded';
const ROLLUP_TABLE = 'telemetry_rollups_daily';
const REQUIRED_TABLES = ['sessions', 'turns', 'tool_calls'];

function retentionError(code, message) {
  const error = new Error(message);
  /** @type {any} */ (error).code = code;
  return error;
}

async function loadSqlite() {
  try {
    return await import('node:sqlite');
  } catch (cause) {
    throw retentionError('RETENTION_SQLITE_UNAVAILABLE',
      `node:sqlite unavailable (Node >= 22.5 required): ${cause.message}`);
  }
}

function fileBytes(p) {
  try {
    return fs.statSync(p).size;
  } catch {
    return 0;
  }
}

function dbBytes(dbPath) {
  const db = fileBytes(dbPath);
  const wal = fileBytes(`${dbPath}-wal`);
  const shm = fileBytes(`${dbPath}-shm`);
  return { db, wal, shm, total: db + wal + shm };
}

function parseStamp(value) {
  if (typeof value !== 'string' || value === '') return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

function resolveRoots(sessions) {
  const parentOf = new Map();
  for (const s of sessions) {
    if (s.sessionId !== null) parentOf.set(s.sessionId, s.parentId);
  }
  const roots = new Map();
  for (const sessionId of parentOf.keys()) {
    const seen = new Set();
    let current = sessionId;
    for (let depth = 0; depth < 64; depth += 1) {
      if (seen.has(current)) break;
      seen.add(current);
      const parent = parentOf.get(current) ?? null;
      if (parent === null || !parentOf.has(parent)) break;
      current = parent;
    }
    roots.set(sessionId, current);
  }
  return roots;
}

function rootOf(roots, sessionId) {
  if (sessionId === null) return null;
  return roots.get(sessionId) ?? sessionId;
}

function tableExists(db, name) {
  const row = db.prepare(
    "SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name=?",
  ).get(name);
  return row.n > 0;
}

function readWatermarks(db) {
  const marks = { turns: 0, toolCalls: 0 };
  if (!tableExists(db, STATE_TABLE)) return marks;
  for (const row of db.prepare(`SELECT key, value FROM ${STATE_TABLE}`).all()) {
    const v = Number(row.value);
    if (!Number.isFinite(v)) continue;
    if (row.key === 'turns_watermark') marks.turns = v;
    if (row.key === 'tool_calls_watermark') marks.toolCalls = v;
  }
  return marks;
}

function readCostFolded(db) {
  if (!tableExists(db, COST_TABLE)) return new Set();
  return new Set(db.prepare(
    `SELECT session_id FROM ${COST_TABLE}`).all().map((r) => r.session_id));
}

function readExistingRollups(db) {
  if (!tableExists(db, ROLLUP_TABLE)) return [];
  return db.prepare(`SELECT * FROM ${ROLLUP_TABLE}`).all();
}

function countRows(db) {
  const one = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
  return { sessions: one('sessions'), turns: one('turns'),
    toolCalls: one('tool_calls') };
}

function emptyGroup(day, root) {
  return {
    day, rootSessionId: root, taskId: '', planId: '',
    costPosture: 'unavailable', currency: 'USD',
    sessionIds: new Set(), turnsCount: 0, toolCallsCount: 0,
    inputTokens: 0, outputTokens: 0, cachedReadTokens: 0,
    cachedWriteTokens: 0, reasoningTokens: 0, latencyMs: 0,
    toolDurationMs: 0, toolDurationKnown: false,
    toolInputBytes: 0, toolOutputBytes: 0,
    costAmount: null,
  };
}

function groupMapKey(g) {
  return [g.day, g.rootSessionId, g.taskId, g.planId, g.costPosture,
    g.currency].join('\u0000');
}

function rollupRowKey(r) {
  return [r.day, r.root_session_id, r.task_id, r.plan_id, r.cost_posture,
    r.currency].join('\u0000');
}

// Read the plugin-shaped tables and compute the fold/purge plan.
// The connection is opened read-only; this function writes nothing.
function computePlan(db, policy, nowDate) {
  const cutoffIso = new Date(
    nowDate.getTime() - policy.rawRetentionDays * DAY_MS).toISOString();
  const sessions = db.prepare(
    'SELECT session_id, parent_session_id, started_at, est_cost_usd FROM sessions',
  ).all().map((r) => ({
    sessionId: r.session_id ?? null,
    parentId: r.parent_session_id ?? null,
    startedAt: parseStamp(r.started_at),
    estCost: typeof r.est_cost_usd === 'number' && Number.isFinite(r.est_cost_usd)
      ? r.est_cost_usd : null,
  }));
  const roots = resolveRoots(sessions);
  const marks = readWatermarks(db);
  const costFolded = readCostFolded(db);

  const allTurns = db.prepare(`
    SELECT id, session_id, created_at, input_tokens, output_tokens,
      cached_read_tokens, cached_write_tokens, reasoning_tokens, latency_ms
    FROM turns ORDER BY id`).all();
  const allTools = db.prepare(`
    SELECT id, session_id, created_at, args_size_bytes, result_size_bytes,
      duration_ms FROM tool_calls ORDER BY id`).all();

  const groups = new Map();
  const groupFor = (day, root) => {
    const probe = { day, rootSessionId: root, taskId: '', planId: '',
      costPosture: 'unavailable', currency: 'USD' };
    const key = groupMapKey(probe);
    let g = groups.get(key);
    if (!g) {
      g = emptyGroup(day, root);
      groups.set(key, g);
    }
    return g;
  };

  const turnIds = [];
  let maxTurnId = marks.turns;
  const presentTurnsBySession = new Map();
  for (const t of allTurns) {
    const at = parseStamp(t.created_at);
    const sessionId = t.session_id ?? null;
    const list = presentTurnsBySession.get(sessionId) ?? [];
    list.push({ at });
    presentTurnsBySession.set(sessionId, list);
    if (at === null || !(t.id > marks.turns) || !(at < cutoffIso)) continue;
    turnIds.push(t.id);
    if (t.id > maxTurnId) maxTurnId = t.id;
    const g = groupFor(at.slice(0, 10), rootOf(roots, sessionId));
    if (sessionId !== null) g.sessionIds.add(sessionId);
    g.turnsCount += 1;
    g.inputTokens += t.input_tokens ?? 0;
    g.outputTokens += t.output_tokens ?? 0;
    g.cachedReadTokens += t.cached_read_tokens ?? 0;
    g.cachedWriteTokens += t.cached_write_tokens ?? 0;
    g.reasoningTokens += t.reasoning_tokens ?? 0;
    g.latencyMs += t.latency_ms ?? 0;
  }

  const toolCallIds = [];
  let maxToolId = marks.toolCalls;
  for (const c of allTools) {
    const at = parseStamp(c.created_at);
    if (at === null || !(c.id > marks.toolCalls) || !(at < cutoffIso)) continue;
    toolCallIds.push(c.id);
    if (c.id > maxToolId) maxToolId = c.id;
    const g = groupFor(at.slice(0, 10), rootOf(roots, c.session_id ?? null));
    if (c.session_id) g.sessionIds.add(c.session_id);
    g.toolCallsCount += 1;
    if (typeof c.duration_ms === 'number') {
      g.toolDurationMs += c.duration_ms;
      g.toolDurationKnown = true;
    }
    g.toolInputBytes += c.args_size_bytes ?? 0;
    g.toolOutputBytes += c.result_size_bytes ?? 0;
  }

  // Cost: attributed only for sessions whose PRESENT turns are all older
  // than the cutoff (fully foldable) and not already cost-folded. The
  // plugin's est_cost_usd is its own pricing estimate, so the rollup
  // records posture 'estimated'; Scopegrain never relabels it.
  const costSessions = [];
  for (const s of sessions) {
    if (s.sessionId === null || s.estCost === null) continue;
    if (costFolded.has(s.sessionId)) continue;
    const turns = presentTurnsBySession.get(s.sessionId) ?? [];
    if (turns.length === 0) continue;
    if (!turns.every((t) => t.at !== null && t.at < cutoffIso)) continue;
    const lastAt = turns.map((t) => t.at).sort().at(-1);
    costSessions.push({
      sessionId: s.sessionId,
      rootSessionId: rootOf(roots, s.sessionId),
      day: lastAt.slice(0, 10),
      amount: Math.round(s.estCost * 1e9) / 1e9,
    });
    const probe = { day: lastAt.slice(0, 10),
      rootSessionId: rootOf(roots, s.sessionId), taskId: '', planId: '',
      costPosture: 'estimated', currency: 'USD' };
    const key = groupMapKey(probe);
    let g = groups.get(key);
    if (!g) {
      g = emptyGroup(probe.day, probe.rootSessionId);
      g.costPosture = 'estimated';
      groups.set(key, g);
    }
    g.sessionIds.add(s.sessionId);
    g.costAmount = (g.costAmount ?? 0) + s.estCost;
  }

  const deltaRows = [...groups.values()].map((g) => ({
    day: g.day,
    rootSessionId: g.rootSessionId,
    taskId: g.taskId,
    planId: g.planId,
    costPosture: g.costPosture,
    currency: g.currency,
    sessionIds: [...g.sessionIds].sort(),
    turnsCount: g.turnsCount,
    toolCallsCount: g.toolCallsCount,
    inputTokens: g.inputTokens,
    outputTokens: g.outputTokens,
    cachedReadTokens: g.cachedReadTokens,
    cachedWriteTokens: g.cachedWriteTokens,
    reasoningTokens: g.reasoningTokens,
    latencyMs: g.latencyMs,
    toolDurationMs: g.toolDurationKnown ? g.toolDurationMs : null,
    toolInputBytes: g.toolInputBytes,
    toolOutputBytes: g.toolOutputBytes,
    costAmount: g.costAmount === null ? null
      : Math.round(g.costAmount * 1e9) / 1e9,
  }));

  // Independent pre-purge totals over exactly the fold set, for cuadre.
  const preTotals = { turns: turnIds.length, toolCalls: toolCallIds.length,
    inputTokens: 0, outputTokens: 0, cachedReadTokens: 0,
    cachedWriteTokens: 0, reasoningTokens: 0, latencyMs: 0,
    toolInputBytes: 0, toolOutputBytes: 0, toolDurationMs: 0,
    costAmount: Math.round(
      costSessions.reduce((a, s) => a + s.amount, 0) * 1e9) / 1e9 };
  const turnIdSet = new Set(turnIds);
  for (const t of allTurns) {
    if (!turnIdSet.has(t.id)) continue;
    preTotals.inputTokens += t.input_tokens ?? 0;
    preTotals.outputTokens += t.output_tokens ?? 0;
    preTotals.cachedReadTokens += t.cached_read_tokens ?? 0;
    preTotals.cachedWriteTokens += t.cached_write_tokens ?? 0;
    preTotals.reasoningTokens += t.reasoning_tokens ?? 0;
    preTotals.latencyMs += t.latency_ms ?? 0;
  }
  const toolIdSet = new Set(toolCallIds);
  for (const c of allTools) {
    if (!toolIdSet.has(c.id)) continue;
    preTotals.toolInputBytes += c.args_size_bytes ?? 0;
    preTotals.toolOutputBytes += c.result_size_bytes ?? 0;
    if (typeof c.duration_ms === 'number') {
      preTotals.toolDurationMs += c.duration_ms;
    }
  }
  const deltaTotals = {
    turns: deltaRows.reduce((a, r) => a + r.turnsCount, 0),
    toolCalls: deltaRows.reduce((a, r) => a + r.toolCallsCount, 0),
    inputTokens: deltaRows.reduce((a, r) => a + r.inputTokens, 0),
    outputTokens: deltaRows.reduce((a, r) => a + r.outputTokens, 0),
    cachedReadTokens: deltaRows.reduce((a, r) => a + r.cachedReadTokens, 0),
    cachedWriteTokens: deltaRows.reduce((a, r) => a + r.cachedWriteTokens, 0),
    reasoningTokens: deltaRows.reduce((a, r) => a + r.reasoningTokens, 0),
    latencyMs: deltaRows.reduce((a, r) => a + r.latencyMs, 0),
    toolInputBytes: deltaRows.reduce((a, r) => a + r.toolInputBytes, 0),
    toolOutputBytes: deltaRows.reduce((a, r) => a + r.toolOutputBytes, 0),
    toolDurationMs: deltaRows.reduce(
      (a, r) => a + (r.toolDurationMs ?? 0), 0),
    costAmount: Math.round(deltaRows.reduce(
      (a, r) => a + (r.costAmount ?? 0), 0) * 1e9) / 1e9,
  };
  const square = Object.keys(preTotals)
    .every((k) => preTotals[k] === deltaTotals[k]);

  return {
    cutoff: cutoffIso,
    deltaRows,
    costSessions,
    purge: { turnIds, toolCallIds },
    watermarks: { turns: maxTurnId, toolCalls: maxToolId },
    preTotals,
    verification: { ok: square, preTotalsMatchDelta: square },
  };
}

function requireSchema(db) {
  const missing = REQUIRED_TABLES.filter((t) => !tableExists(db, t));
  if (missing.length > 0) {
    throw retentionError('RETENTION_SCHEMA_UNSUPPORTED',
      `telemetry DB is missing required tables: ${missing.join(', ')}`);
  }
}

/**
 * Dry-run plan over a plugin-shaped SQLite DB. Opens read-only and
 * writes nothing (no tables created, no rows deleted), with or without
 * a policy. Without a policy the plan is configured:false and empty.
 */
/**
 * @param {{ dbPath?: string, policy?: any, now?: any }} [options]
 */
export async function planSqliteRetention({ dbPath, policy, now } = {}) {
  if (typeof dbPath !== 'string' || dbPath === '') {
    throw retentionError('RETENTION_POLICY_INVALID', 'dbPath is required');
  }
  const { DatabaseSync } = await loadSqlite();
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    requireSchema(db);
    const counts = countRows(db);
    const bytes = dbBytes(dbPath);
    const configured = normalizeRetentionPolicy(policy);
    if (configured === null) {
      return {
        configured: false,
        ok: true,
        cutoff: null,
        counts: { before: counts },
        bytes,
        budget: { maxDiskBytes: null, currentBytes: bytes.total,
          overBudget: false },
        purge: { turnIds: [], toolCallIds: [] },
        rollups: [],
        verification: { ok: true },
        reasons: ['no_policy_configured'],
      };
    }
    const nowDate = now instanceof Date ? now : new Date(now ?? Date.now());
    const plan = computePlan(db, configured, nowDate);
    return {
      configured: true,
      ok: plan.verification.ok,
      cutoff: plan.cutoff,
      counts: { before: counts },
      bytes,
      budget: {
        maxDiskBytes: configured.maxDiskBytes,
        currentBytes: bytes.total,
        overBudget: bytes.total > configured.maxDiskBytes,
      },
      purge: plan.purge,
      rollups: plan.deltaRows,
      verification: plan.verification,
      reasons: plan.verification.ok ? [] : ['rollup_verification_failed'],
    };
  } finally {
    db.close();
  }
}

const CREATE_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS ${STATE_TABLE} (
     key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ${COST_TABLE} (
     session_id TEXT PRIMARY KEY, root_session_id TEXT, day TEXT,
     amount REAL)`,
  `CREATE TABLE IF NOT EXISTS ${ROLLUP_TABLE} (
     day TEXT NOT NULL, root_session_id TEXT NOT NULL, task_id TEXT NOT NULL,
     plan_id TEXT NOT NULL, cost_posture TEXT NOT NULL, currency TEXT NOT NULL,
     session_ids TEXT NOT NULL, turns_count INTEGER NOT NULL,
     tool_calls_count INTEGER NOT NULL, input_tokens INTEGER NOT NULL,
     output_tokens INTEGER NOT NULL, cached_read_tokens INTEGER NOT NULL,
     cached_write_tokens INTEGER NOT NULL, reasoning_tokens INTEGER NOT NULL,
     latency_ms INTEGER NOT NULL, tool_duration_ms INTEGER,
     tool_input_bytes INTEGER NOT NULL, tool_output_bytes INTEGER NOT NULL,
     cost_amount REAL,
     PRIMARY KEY (day, root_session_id, task_id, plan_id, cost_posture,
       currency))`,
];

function mergeRollup(db, delta) {
  const existing = db.prepare(`
    SELECT * FROM ${ROLLUP_TABLE}
    WHERE day=? AND root_session_id=? AND task_id=? AND plan_id=?
      AND cost_posture=? AND currency=?`).get(
    delta.day, delta.rootSessionId, delta.taskId, delta.planId,
    delta.costPosture, delta.currency);
  if (!existing) {
    db.prepare(`INSERT INTO ${ROLLUP_TABLE} VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(delta.day, delta.rootSessionId, delta.taskId, delta.planId,
        delta.costPosture, delta.currency, JSON.stringify(delta.sessionIds),
        delta.turnsCount, delta.toolCallsCount, delta.inputTokens,
        delta.outputTokens, delta.cachedReadTokens, delta.cachedWriteTokens,
        delta.reasoningTokens, delta.latencyMs, delta.toolDurationMs,
        delta.toolInputBytes, delta.toolOutputBytes, delta.costAmount);
    return;
  }
  const ids = new Set(JSON.parse(existing.session_ids ?? '[]'));
  for (const id of delta.sessionIds) ids.add(id);
  const addCost = existing.cost_amount === null && delta.costAmount === null
    ? null
    : Math.round(((existing.cost_amount ?? 0) + (delta.costAmount ?? 0))
      * 1e9) / 1e9;
  const addDuration = existing.tool_duration_ms === null
    && delta.toolDurationMs === null
    ? null
    : (existing.tool_duration_ms ?? 0) + (delta.toolDurationMs ?? 0);
  db.prepare(`
    UPDATE ${ROLLUP_TABLE} SET session_ids=?, turns_count=?,
      tool_calls_count=?, input_tokens=?, output_tokens=?,
      cached_read_tokens=?, cached_write_tokens=?, reasoning_tokens=?,
      latency_ms=?, tool_duration_ms=?, tool_input_bytes=?,
      tool_output_bytes=?, cost_amount=?
    WHERE day=? AND root_session_id=? AND task_id=? AND plan_id=?
      AND cost_posture=? AND currency=?`).run(
    JSON.stringify([...ids].sort()),
    existing.turns_count + delta.turnsCount,
    existing.tool_calls_count + delta.toolCallsCount,
    existing.input_tokens + delta.inputTokens,
    existing.output_tokens + delta.outputTokens,
    existing.cached_read_tokens + delta.cachedReadTokens,
    existing.cached_write_tokens + delta.cachedWriteTokens,
    existing.reasoning_tokens + delta.reasoningTokens,
    existing.latency_ms + delta.latencyMs,
    addDuration,
    existing.tool_input_bytes + delta.toolInputBytes,
    existing.tool_output_bytes + delta.toolOutputBytes,
    addCost,
    delta.day, delta.rootSessionId, delta.taskId, delta.planId,
    delta.costPosture, delta.currency);
}

function deleteByIds(db, table, ids) {
  let deleted = 0;
  const stmt = db.prepare(`DELETE FROM ${table} WHERE id=?`);
  for (let i = 0; i < ids.length; i += 1) {
    deleted += stmt.run(ids[i]).changes;
  }
  return deleted;
}

/**
 * Apply a retention pass to a plugin-shaped SQLite DB. Requires an
 * explicit policy; with none it is a read-only no-op. Steps: online
 * backup (refuses to overwrite), fold + verify + purge in one
 * transaction (any verification failure rolls back everything), then
 * an optional VACUum only when the caller asks for it explicitly.
 * The sessions aggregate is never deleted from.
 */
/**
 * @param {{ dbPath?: string, policy?: any, now?: any, backupPath?: string | null,
 *   vacuum?: boolean }} [options]
 */
export async function applySqliteRetention({
  dbPath, policy, now, backupPath, vacuum = false,
} = {}) {
  const before = await planSqliteRetention({ dbPath, policy, now });
  if (!before.configured) {
    return {
      configured: false,
      applied: false,
      mode: 'noop',
      counts: { before: before.counts.before, after: before.counts.before },
      bytes: { before: before.bytes, after: before.bytes },
      deleted: { turns: 0, toolCalls: 0 },
      verification: { ok: true },
      reasons: ['no_policy_configured'],
    };
  }
  if (!before.ok) {
    throw retentionError('RETENTION_VERIFY_FAILED',
      `pre-purge rollup verification failed: ${before.reasons.join(', ')}`);
  }
  const configured = normalizeRetentionPolicy(policy);
  const nowDate = now instanceof Date ? now : new Date(now ?? Date.now());
  const stamp = nowDate.toISOString().replaceAll(':', '-').replaceAll('.', '-');
  const backup = backupPath
    ?? `${dbPath}.sg-retention-backup-${stamp}.db`;
  if (fs.existsSync(backup)) {
    throw retentionError('RETENTION_BACKUP_EXISTS',
      `refusing to overwrite existing backup: ${backup}`);
  }
  const { DatabaseSync } = await loadSqlite();
  const db = new DatabaseSync(dbPath);
  let committed = false;
  let deleted = { turns: 0, toolCalls: 0 };
  let verification = { ok: false };
  try {
    requireSchema(db);
    // Online backup via VACUUM INTO (synchronous, consistent snapshot,
    // safe under WAL; the async node:sqlite backup() stalls ~30s on a
    // second in-process call under Windows file locking).
    db.exec(`VACUUM INTO '${backup.replaceAll("'", "''")}'`);
    const sessionsBefore = countRows(db).sessions;
    const existingRollups = readExistingRollups(db);
    const plan = computePlan(db, configured, nowDate);
    if (!plan.verification.ok) {
      throw retentionError('RETENTION_VERIFY_FAILED',
        'pre-purge rollup verification failed inside apply');
    }
    db.exec('BEGIN');
    try {
      for (const stmt of CREATE_STATEMENTS) db.exec(stmt);
      for (const delta of plan.deltaRows) mergeRollup(db, delta);
      const insCost = db.prepare(
        `INSERT OR IGNORE INTO ${COST_TABLE} VALUES (?,?,?,?)`);
      for (const cs of plan.costSessions) {
        insCost.run(cs.sessionId, cs.rootSessionId, cs.day, cs.amount);
      }
      const setMark = db.prepare(
        `INSERT INTO ${STATE_TABLE} VALUES (?,?)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value`);
      setMark.run('turns_watermark', String(plan.watermarks.turns));
      setMark.run('tool_calls_watermark', String(plan.watermarks.toolCalls));
      const deletedTurns = deleteByIds(db, 'turns', plan.purge.turnIds);
      const deletedTools = deleteByIds(
        db, 'tool_calls', plan.purge.toolCallIds);
      // Post-verify inside the transaction: rollup table must equal
      // pre-existing totals plus this run's delta, sessions untouched.
      const afterRows = readExistingRollups(db);
      const expected = new Map();
      for (const r of existingRollups) expected.set(rollupRowKey(r), r);
      for (const d of plan.deltaRows) {
        const key = groupMapKey({
          day: d.day, rootSessionId: d.rootSessionId, taskId: d.taskId,
          planId: d.planId, costPosture: d.costPosture, currency: d.currency,
        });
        const prev = expected.get(key);
        expected.set(key, prev ? {
          day: d.day, root_session_id: d.rootSessionId, task_id: d.taskId,
          plan_id: d.planId, cost_posture: d.costPosture, currency: d.currency,
          turns_count: prev.turns_count + d.turnsCount,
          tool_calls_count: prev.tool_calls_count + d.toolCallsCount,
          input_tokens: prev.input_tokens + d.inputTokens,
          output_tokens: prev.output_tokens + d.outputTokens,
          cached_read_tokens: prev.cached_read_tokens + d.cachedReadTokens,
          cached_write_tokens: prev.cached_write_tokens + d.cachedWriteTokens,
          reasoning_tokens: prev.reasoning_tokens + d.reasoningTokens,
          latency_ms: prev.latency_ms + d.latencyMs,
          tool_input_bytes: prev.tool_input_bytes + d.toolInputBytes,
          tool_output_bytes: prev.tool_output_bytes + d.toolOutputBytes,
          cost_amount: prev.cost_amount === null && d.costAmount === null
            ? null
            : Math.round(((prev.cost_amount ?? 0) + (d.costAmount ?? 0))
              * 1e9) / 1e9,
        } : {
          day: d.day, root_session_id: d.rootSessionId, task_id: d.taskId,
          plan_id: d.planId, cost_posture: d.costPosture, currency: d.currency,
          turns_count: d.turnsCount, tool_calls_count: d.toolCallsCount,
          input_tokens: d.inputTokens, output_tokens: d.outputTokens,
          cached_read_tokens: d.cachedReadTokens,
          cached_write_tokens: d.cachedWriteTokens,
          reasoning_tokens: d.reasoningTokens, latency_ms: d.latencyMs,
          tool_input_bytes: d.toolInputBytes,
          tool_output_bytes: d.toolOutputBytes, cost_amount: d.costAmount,
        });
      }
      const actual = new Map(
        afterRows.map((r) => [rollupRowKey(r), r]));
      let square = actual.size === expected.size;
      if (square) {
        for (const [key, exp] of expected) {
          const act = actual.get(key);
          if (!act
            || act.turns_count !== exp.turns_count
            || act.tool_calls_count !== exp.tool_calls_count
            || act.input_tokens !== exp.input_tokens
            || act.output_tokens !== exp.output_tokens
            || act.cached_read_tokens !== exp.cached_read_tokens
            || act.cached_write_tokens !== exp.cached_write_tokens
            || act.reasoning_tokens !== exp.reasoning_tokens
            || act.latency_ms !== exp.latency_ms
            || act.tool_input_bytes !== exp.tool_input_bytes
            || act.tool_output_bytes !== exp.tool_output_bytes
            || act.cost_amount !== exp.cost_amount) {
            square = false;
            break;
          }
        }
      }
      const sessionsAfter = countRows(db).sessions;
      if (!square || sessionsAfter !== sessionsBefore
        || deletedTurns !== plan.purge.turnIds.length
        || deletedTools !== plan.purge.toolCallIds.length) {
        throw retentionError('RETENTION_VERIFY_FAILED',
          'post-fold verification failed; transaction rolled back');
      }
      db.exec('COMMIT');
      committed = true;
      deleted = { turns: deletedTurns, toolCalls: deletedTools };
      verification = { ok: true, preTotalsMatchDelta: true,
        rollupsMatchExpected: true, sessionsUntouched: true };
    } catch (error) {
      if (!committed) {
        try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
      }
      throw error;
    }
    if (vacuum) db.exec('VACUUM');
    try { db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get(); }
    catch { /* non-WAL databases report no frames; harmless */ }
  } finally {
    db.close();
  }
  const after = await planSqliteRetention({ dbPath, policy: undefined, now });
  return {
    configured: true,
    applied: true,
    mode: 'applied',
    cutoff: before.cutoff,
    backupPath: backup,
    counts: { before: before.counts.before, after: after.counts.before },
    bytes: { before: before.bytes, after: dbBytes(dbPath) },
    budget: before.budget,
    deleted: { turns: deleted.turns, toolCalls: deleted.toolCalls },
    verification,
    rollups: before.rollups,
  };
}
