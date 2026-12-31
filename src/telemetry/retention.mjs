// SPDX-License-Identifier: Apache-2.0
// Derived-telemetry retention bands (task 427, ecosistema-orquestacion).
//
// Pure policy core: no filesystem, no database, no clock of its own (the
// caller injects `now`). It decides what may be folded into daily rollups
// and what raw events may then be purged. Persistence lives in the
// adapters (retention-sqlite.mjs for the external plugin database, the
// runner script for JSON event files); this module only plans and verifies.
//
// Bands (declared policy, never daemon-driven):
//   raw (younger than rawRetentionDays) -> retained untouched
//   raw (older, folded + verified)      -> daily rollup, then purge
//   rollup                              -> permanent unless an explicit
//                                          rollupRetentionDays is declared
//
// Safety invariants:
// - No configured policy => configured:false and NOTHING is purged or
//   folded (safe default). A present-but-invalid policy fails closed by
//   throwing RETENTION_POLICY_INVALID before any plan is produced.
// - An event is purgeable only when it has an id AND a parseable
//   timestamp AND it is older than the cutoff AND it was folded.
// - Rollups must square with the raw subset they replace (per chain,
//   declared task/plan attribution, cost posture and currency) before a
//   plan may purge; verifyRetentionRollups is the checker adapters run.
// - Cost postures are never blended: declared, estimated, real and
//   unavailable amounts fold into separate rollup groups.
// - The disk budget is reported, never enforced by deleting retained or
//   unfolded data: over-budget is a finding, not a purge licence.
//
// Boundary: this governs DERIVED telemetry only (host summaries and the
// external plugin's local database). The records journal under
// src/core/journal is evidence and is archived intact by design; nothing
// here reads, folds or deletes it.

export const RETENTION_POSTURES = Object.freeze(
  ['real', 'estimated', 'declared', 'unavailable']);

const TOKEN_KEYS = Object.freeze(
  ['input', 'output', 'cacheRead', 'cacheWrite', 'reasoning']);

const POLICY_KEYS = Object.freeze(
  ['rawRetentionDays', 'maxDiskBytes', 'rollupRetentionDays']);

const DAY_MS = 86400000;

function policyError(message) {
  const error = new Error(message);
  /** @type {any} */ (error).code = 'RETENTION_POLICY_INVALID';
  return error;
}

function isNonNegInt(v) {
  return Number.isSafeInteger(v) && v >= 0;
}

function isNonNegFinite(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

function pickNum(obj, keys) {
  for (const k of keys) {
    if (obj !== null && typeof obj === 'object' && isNonNegFinite(obj[k])) {
      return obj[k];
    }
  }
  return null;
}

function pickStr(obj, keys) {
  for (const k of keys) {
    if (obj !== null && typeof obj === 'object'
      && typeof obj[k] === 'string' && obj[k] !== '') {
      return obj[k];
    }
  }
  return null;
}

function round9(v) {
  return Math.round(v * 1e9) / 1e9;
}

/**
 * Validate and normalize a declared retention policy. Returns null when no
 * policy is configured (undefined/null) — the safe default. A present but
 * malformed policy throws RETENTION_POLICY_INVALID (fail closed).
 */
export function normalizeRetentionPolicy(policy) {
  if (policy === undefined || policy === null) return null;
  if (typeof policy !== 'object' || Array.isArray(policy)) {
    throw policyError('retention policy must be a plain object');
  }
  for (const key of Object.keys(policy)) {
    if (!POLICY_KEYS.includes(key)) {
      throw policyError(`unknown retention policy key: ${key}`);
    }
  }
  if (!isNonNegInt(policy.rawRetentionDays)) {
    throw policyError(
      'rawRetentionDays must be a non-negative integer (explicit policy required)');
  }
  if (!Number.isSafeInteger(policy.maxDiskBytes) || policy.maxDiskBytes <= 0) {
    throw policyError('maxDiskBytes must be a positive integer');
  }
  let rollupRetentionDays = null;
  if (policy.rollupRetentionDays !== undefined
    && policy.rollupRetentionDays !== null) {
    if (!isNonNegInt(policy.rollupRetentionDays)) {
      throw policyError(
        'rollupRetentionDays must be a non-negative integer or null (permanent)');
    }
    rollupRetentionDays = policy.rollupRetentionDays;
  }
  return {
    rawRetentionDays: policy.rawRetentionDays,
    maxDiskBytes: policy.maxDiskBytes,
    rollupRetentionDays,
  };
}

function normalizeTokens(raw) {
  const tokens = raw?.tokens !== null && typeof raw?.tokens === 'object'
    ? raw.tokens : raw;
  const aliases = {
    input: ['input', 'prompt', 'inputTokens', 'promptTokens', 'input_tokens'],
    output: ['output', 'completion', 'outputTokens', 'completionTokens',
      'output_tokens'],
    cacheRead: ['cacheRead', 'cache_read', 'cacheReadTokens',
      'cached_read_tokens'],
    cacheWrite: ['cacheWrite', 'cache_write', 'cacheWriteTokens',
      'cached_write_tokens'],
    reasoning: ['reasoning', 'reasoningTokens', 'reasoning_tokens'],
  };
  const out = {};
  for (const key of TOKEN_KEYS) out[key] = pickNum(tokens, aliases[key]) ?? 0;
  out.total = out.input + out.output;
  return out;
}

function normalizeCost(raw) {
  const costObj = raw?.cost !== null && typeof raw?.cost === 'object'
    ? raw.cost : null;
  const amount = costObj !== null
    ? pickNum(costObj, ['amount', 'value'])
    : pickNum(raw, ['cost', 'costUSD', 'amount']);
  if (amount === null) {
    return { amount: null, currency: 'USD', posture: 'unavailable' };
  }
  const declared = costObj !== null
    ? pickStr(costObj, ['posture'])
    : pickStr(raw, ['costPosture', 'cost_posture']);
  let posture;
  if (declared !== null && RETENTION_POSTURES.includes(declared)
    && declared !== 'unavailable') {
    posture = declared;
  } else if ((costObj?.source ?? raw?.source) === 'provider') {
    posture = 'real';
  } else {
    // A host-declared amount with no stronger claim stays 'declared'
    // (adapter-361 semantics); it is never upgraded to 'real'.
    posture = 'declared';
  }
  const currency = (costObj !== null
    ? pickStr(costObj, ['currency'])
    : pickStr(raw, ['currency'])) ?? 'USD';
  return { amount: round9(amount), currency, posture };
}

function normalizeToolCalls(raw) {
  const tc = raw?.toolCalls !== null && typeof raw?.toolCalls === 'object'
    ? raw.toolCalls : null;
  if (tc === null) {
    return { count: 0, totalDurationMs: null, inputBytes: 0, outputBytes: 0 };
  }
  return {
    count: isNonNegInt(tc.count) ? tc.count : 0,
    totalDurationMs: pickNum(tc, ['totalDurationMs', 'durationMs']),
    inputBytes: pickNum(tc, ['inputBytes']) ?? 0,
    outputBytes: pickNum(tc, ['outputBytes']) ?? 0,
  };
}

/**
 * Normalize one raw derived-telemetry event into the retention shape.
 * Tolerant like the 361 adapter: unparseable timestamps yield at/day null
 * (such events are retained forever, never purged); missing ids yield
 * id null (never purgeable). Attribution is only what the event declares
 * (taskId/scopegrain_task_id/attribution.taskId); never inferred.
 */
export function normalizeRetentionEvent(raw) {
  const stamp = pickStr(raw,
    ['at', 'createdAt', 'created_at', 'timestamp', 'startedAt', 'started_at']);
  let at = null;
  let day = null;
  if (stamp !== null) {
    const ms = Date.parse(stamp);
    if (!Number.isNaN(ms)) {
      at = new Date(ms).toISOString();
      day = at.slice(0, 10);
    }
  }
  const rawId = raw?.id ?? raw?.eventId;
  const id = typeof rawId === 'string' && rawId !== ''
    ? rawId
    : (typeof rawId === 'number' && Number.isFinite(rawId)
      ? String(rawId) : null);
  const sessionId = pickStr(raw,
    ['sessionId', 'sessionID', 'session_id']);
  const chainId = pickStr(raw, ['chainId', 'rootId', 'root_id'])
    ?? sessionId;
  const taskId = pickStr(raw, ['taskId', 'scopegrain_task_id'])
    ?? pickStr(raw?.attribution, ['taskId']);
  const planId = pickStr(raw, ['planId', 'scopegrain_plan_id'])
    ?? pickStr(raw?.attribution, ['planId']);
  return {
    id,
    at,
    day,
    chainId,
    taskId,
    planId,
    sessionId,
    tokens: normalizeTokens(raw),
    cost: normalizeCost(raw),
    turns: isNonNegInt(raw?.turns) ? raw.turns : 1,
    toolCalls: normalizeToolCalls(raw),
  };
}

function groupKey(parts) {
  return parts.map((p) => (p === null || p === undefined ? '' : String(p)))
    .join('\u0000');
}

function eventGroupKey(ev) {
  return groupKey([ev.chainId, ev.taskId, ev.planId,
    ev.cost.posture, ev.cost.currency]);
}

function rollupGroupKey(r) {
  return groupKey([r.chainId, r.taskId, r.planId,
    r.cost.posture, r.cost.currency]);
}

/**
 * Fold normalized events into daily rollups grouped by
 * (day, chain, declared task, declared plan, cost posture, currency).
 * Events without a parseable timestamp cannot be folded and are excluded
 * (callers must retain them). Pure; input events may be raw or already
 * normalized (normalization is idempotent for the fields read here).
 */
export function foldRetentionEvents(events) {
  const groups = new Map();
  for (const raw of Array.isArray(events) ? events : []) {
    const ev = normalizeRetentionEvent(raw);
    if (ev.day === null) continue;
    const key = groupKey([ev.day, ev.chainId, ev.taskId, ev.planId,
      ev.cost.posture, ev.cost.currency]);
    let g = groups.get(key);
    if (!g) {
      g = {
        day: ev.day,
        chainId: ev.chainId,
        taskId: ev.taskId,
        planId: ev.planId,
        sessionIds: new Set(),
        events: 0,
        turns: 0,
        tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0,
          reasoning: 0, total: 0 },
        costAmount: 0,
        costKnown: false,
        currency: ev.cost.currency,
        posture: ev.cost.posture,
        toolCount: 0,
        toolDurationMs: 0,
        toolDurationKnown: false,
        inputBytes: 0,
        outputBytes: 0,
        firstAt: ev.at,
        lastAt: ev.at,
      };
      groups.set(key, g);
    }
    g.events += 1;
    g.turns += ev.turns;
    if (ev.sessionId !== null) g.sessionIds.add(ev.sessionId);
    for (const k of TOKEN_KEYS) g.tokens[k] += ev.tokens[k];
    if (ev.cost.amount !== null) {
      g.costAmount += ev.cost.amount;
      g.costKnown = true;
    }
    g.toolCount += ev.toolCalls.count;
    if (ev.toolCalls.totalDurationMs !== null) {
      g.toolDurationMs += ev.toolCalls.totalDurationMs;
      g.toolDurationKnown = true;
    }
    g.inputBytes += ev.toolCalls.inputBytes;
    g.outputBytes += ev.toolCalls.outputBytes;
    if (ev.at < g.firstAt) g.firstAt = ev.at;
    if (ev.at > g.lastAt) g.lastAt = ev.at;
  }
  return [...groups.values()]
    .sort((a, b) => groupKey([a.day, a.chainId, a.taskId, a.planId,
      a.posture, a.currency])
      .localeCompare(groupKey([b.day, b.chainId, b.taskId, b.planId,
        b.posture, b.currency])))
    .map((g) => ({
      day: g.day,
      chainId: g.chainId,
      taskId: g.taskId,
      planId: g.planId,
      sessions: g.sessionIds.size,
      sessionIds: [...g.sessionIds].sort(),
      events: g.events,
      turns: g.turns,
      tokens: { ...g.tokens, total: g.tokens.input + g.tokens.output },
      cost: {
        amount: g.costKnown ? round9(g.costAmount) : null,
        currency: g.currency,
        posture: g.costKnown ? g.posture : 'unavailable',
      },
      toolCalls: {
        count: g.toolCount,
        totalDurationMs: g.toolDurationKnown ? g.toolDurationMs : null,
        inputBytes: g.inputBytes,
        outputBytes: g.outputBytes,
      },
      firstAt: g.firstAt,
      lastAt: g.lastAt,
    }));
}

function sumFigures(rows, keyOf, figuresOf) {
  const totals = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    let t = totals.get(key);
    if (!t) {
      t = {
        events: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0,
        reasoning: 0, costAmount: 0, costKnown: false,
        toolCount: 0, toolDurationMs: 0, toolDurationKnown: false,
        inputBytes: 0, outputBytes: 0,
      };
      totals.set(key, t);
    }
    const f = figuresOf(row);
    t.events += f.events;
    t.input += f.tokens.input;
    t.output += f.tokens.output;
    t.cacheRead += f.tokens.cacheRead;
    t.cacheWrite += f.tokens.cacheWrite;
    t.reasoning += f.tokens.reasoning;
    if (f.cost.amount !== null) {
      t.costAmount += f.cost.amount;
      t.costKnown = true;
    }
    t.toolCount += f.toolCalls.count;
    if (f.toolCalls.totalDurationMs !== null) {
      t.toolDurationMs += f.toolCalls.totalDurationMs;
      t.toolDurationKnown = true;
    }
    t.inputBytes += f.toolCalls.inputBytes;
    t.outputBytes += f.toolCalls.outputBytes;
  }
  return totals;
}

const FIGURE_FIELDS = ['events', 'input', 'output', 'cacheRead',
  'cacheWrite', 'reasoning', 'toolCount', 'inputBytes', 'outputBytes'];

/**
 * Verify rollups square with the raw events they replace, per
 * (chain, declared task, declared plan, cost posture, currency).
 * Events without a parseable timestamp are excluded from both sides
 * (they are never folded and never purged). Returns mismatches instead
 * of throwing so adapters can abort a purge with evidence attached.
 */
export function verifyRetentionRollups(events, rollups) {
  const normalized = (Array.isArray(events) ? events : [])
    .map(normalizeRetentionEvent)
    .filter((ev) => ev.day !== null);
  const expected = sumFigures(normalized, eventGroupKey, (ev) => ({
    events: 1,
    tokens: ev.tokens,
    cost: ev.cost,
    toolCalls: ev.toolCalls,
  }));
  const actual = sumFigures(
    Array.isArray(rollups) ? rollups : [], rollupGroupKey, (r) => ({
      events: r.events,
      tokens: r.tokens,
      cost: r.cost,
      toolCalls: r.toolCalls,
    }));
  const mismatches = [];
  const keys = new Set([...expected.keys(), ...actual.keys()]);
  for (const key of keys) {
    const e = expected.get(key);
    const a = actual.get(key);
    if (!e || !a) {
      mismatches.push({ group: key, field: 'presence',
        expected: e ? 'present' : 'absent', actual: a ? 'present' : 'absent' });
      continue;
    }
    for (const field of FIGURE_FIELDS) {
      if (e[field] !== a[field]) {
        mismatches.push({ group: key, field,
          expected: e[field], actual: a[field] });
      }
    }
    const eCost = e.costKnown ? round9(e.costAmount) : null;
    const aCost = a.costKnown ? round9(a.costAmount) : null;
    if (eCost !== aCost) {
      mismatches.push({ group: key, field: 'costAmount',
        expected: eCost, actual: aCost });
    }
    const eDur = e.toolDurationKnown ? e.toolDurationMs : null;
    const aDur = a.toolDurationKnown ? a.toolDurationMs : null;
    if (eDur !== aDur) {
      mismatches.push({ group: key, field: 'toolDurationMs',
        expected: eDur, actual: aDur });
    }
  }
  return { ok: mismatches.length === 0, mismatches };
}

function parseNow(now) {
  if (now instanceof Date && !Number.isNaN(now.getTime())) return now;
  if (typeof now === 'string') {
    const ms = Date.parse(now);
    if (!Number.isNaN(ms)) return new Date(ms);
  }
  return new Date();
}

/**
 * Plan a retention pass over normalized-or-raw events. Pure: it neither
 * mutates nor deletes anything. `currentBytes` is optional; when given,
 * the plan reports budget pressure without changing the purge set.
 */
/**
 * @param {{ events?: any, policy?: any, now?: any, currentBytes?: any }} [options]
 */
export function planRetention({ events, policy, now, currentBytes } = {}) {
  const list = Array.isArray(events) ? events : [];
  const normalized = list.map(normalizeRetentionEvent);
  const maxDiskBytes = Number.isSafeInteger(currentBytes) ? currentBytes : null;
  const configured = normalizeRetentionPolicy(policy);
  if (configured === null) {
    return {
      configured: false,
      ok: true,
      cutoff: null,
      rollups: [],
      purgeIds: [],
      retainedIds: normalized.filter((e) => e.id !== null).map((e) => e.id),
      invalidRetained: normalized.filter((e) => e.at === null || e.id === null)
        .length,
      expiredRollups: [],
      budget: {
        maxDiskBytes: null,
        currentBytes: maxDiskBytes,
        overBudget: false,
      },
      reasons: ['no_policy_configured'],
    };
  }
  const nowDate = parseNow(now);
  const cutoff = new Date(
    nowDate.getTime() - configured.rawRetentionDays * DAY_MS);
  const cutoffIso = cutoff.toISOString();
  const eligible = normalized.filter((e) => e.id !== null && e.at !== null
    && e.at < cutoffIso);
  const rollups = foldRetentionEvents(eligible);
  const verification = verifyRetentionRollups(eligible, rollups);
  const expiredRollups = configured.rollupRetentionDays === null
    ? []
    : rollups.filter((r) => {
      const expiry = new Date(nowDate.getTime()
        - configured.rollupRetentionDays * DAY_MS).toISOString().slice(0, 10);
      return r.day < expiry;
    });
  return {
    configured: true,
    ok: verification.ok,
    cutoff: cutoffIso,
    rollups: verification.ok ? rollups : [],
    purgeIds: verification.ok ? eligible.map((e) => e.id) : [],
    retainedIds: normalized
      .filter((e) => e.id !== null && !(verification.ok
        && e.at !== null && e.at < cutoffIso))
      .map((e) => e.id),
    invalidRetained: normalized.filter((e) => e.at === null || e.id === null)
      .length,
    expiredRollups,
    budget: {
      maxDiskBytes: configured.maxDiskBytes,
      currentBytes: maxDiskBytes,
      overBudget: maxDiskBytes !== null
        && maxDiskBytes > configured.maxDiskBytes,
    },
    reasons: verification.ok ? [] : ['rollup_verification_failed'],
  };
}

/**
 * Apply a plan to an in-memory event list, returning the ORIGINAL event
 * objects partitioned into kept/purged. Without a configured, verified
 * plan this is a no-op (kept = everything), which is the safe default
 * the adapters rely on before touching any store.
 */
/**
 * @param {{ events?: any, plan?: any }} [options]
 */
export function applyRetentionPlan({ events, plan } = {}) {
  const list = Array.isArray(events) ? events : [];
  if (!plan || plan.configured !== true || plan.ok !== true
    || !Array.isArray(plan.purgeIds) || plan.purgeIds.length === 0) {
    return { kept: [...list], purged: [], rollups: [] };
  }
  const purge = new Set(plan.purgeIds);
  const kept = [];
  const purged = [];
  for (const raw of list) {
    const ev = normalizeRetentionEvent(raw);
    if (ev.id !== null && purge.has(ev.id)) purged.push(raw);
    else kept.push(raw);
  }
  return { kept, purged, rollups: plan.rollups ?? [] };
}
