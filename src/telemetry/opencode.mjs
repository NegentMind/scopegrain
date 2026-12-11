// SPDX-License-Identifier: Apache-2.0
// OpenCode host-telemetry adapter (task 361, ecosistema-orquestacion).
//
// Pure consumer: functions over caller-supplied host data. No network, no
// filesystem, no continuous collection, no database of its own. Continuous
// ingestion is the runner/host's job; this module only normalizes declared
// host data into serializable declared summaries destined for .scopegrain
// via the existing consumer (runner/CLI), following the discipline of
// devin.mjs:
//
// - NEVER rejects/throws for missing or malformed host data: absent figures
//   degrade with explicit coverage instead of failing the summary.
// - Postures reuse the Devin module vocabulary:
//     real      = provider-reported figure (host marks source 'provider')
//     estimated = derived from a caller-injected versioned price table
//     declared  = self-declared by the host/runner, not observed consumption
//     unavailable = figure absent (value null)
// - ACU is never converted to tokens: an ACU-shaped figure passes through
//   untouched in its own field and never enters token totals.
// - Token total convention (declared, documented): total = input + output.
//   cacheRead/cacheWrite/reasoning are breakdowns reported alongside, never
//   added into total (reasoning is typically a subset of output; cache
//   reads may already be inside input). This avoids inventing host semantics.
// - Tool-call payloads contribute sizes in BYTES only (numbers). Content
//   strings in tool/turn payloads are never copied into the summary.
// - Attribution (scopegrain_task_id / scopegrain_plan_id) is set ONLY when
//   the host/runner declares it during ingestion, on the session itself or
//   inherited root-ward through the parent chain. Never inferred.

export const OPENCODE_POSTURES = Object.freeze(
  ['real', 'estimated', 'declared', 'unavailable']);

export const OPENCODE_COVERAGE = Object.freeze(
  ['full', 'partial', 'unavailable']);

const TOKEN_KEYS = Object.freeze(
  ['input', 'output', 'cacheRead', 'cacheWrite', 'reasoning']);

function nowIso(now) {
  if (typeof now === 'string' && now !== '') return now;
  if (now instanceof Date && !Number.isNaN(now.getTime())) {
    return now.toISOString();
  }
  return new Date().toISOString();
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

function emptyTokens() {
  return {
    input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, total: 0,
  };
}

// Normalize one session record. Tolerant of OpenCode spellings:
// id|sessionID|sessionId, parentID|parentId|parent_id.
function normalizeSession(raw) {
  const sessionId = pickStr(raw, ['id', 'sessionID', 'sessionId', 'session_id']);
  const parentId = pickStr(raw, ['parentID', 'parentId', 'parent_id']);
  return {
    sessionId,
    parentId: parentId !== null && parentId !== sessionId ? parentId : null,
    agent: pickStr(raw, ['agent', 'agentName']),
    project: pickStr(raw, ['project', 'projectID', 'projectId']),
    model: pickStr(raw, ['model', 'modelID', 'modelId']),
    declaredTaskId: pickStr(raw,
      ['scopegrain_task_id', 'scopegrainTaskId', 'scopegrain_taskid']),
    declaredPlanId: pickStr(raw,
      ['scopegrain_plan_id', 'scopegrainPlanId', 'scopegrain_planid']),
    declaredAcu: extractAcu(raw),
    startedAt: pickStr(raw, ['startedAt', 'createdAt', 'created_at']),
  };
}

// ACU passes through untouched (never converted). Accept only well-shaped
// {used, limit?} numerics; anything else is ignored (absent), not fatal.
function extractAcu(raw) {
  const c = raw?.acu ?? raw?.usage?.acu ?? raw?.consumption?.acu;
  if (c === null || typeof c !== 'object' || Array.isArray(c)) return null;
  if (!isNonNegFinite(c.used)) return null;
  const limit = isNonNegFinite(c.limit) ? c.limit : null;
  return { used: c.used, limit };
}

// Normalize one turn. Token spellings: input|prompt, output|completion,
// cacheRead|cache_read, cacheWrite|cache_write, reasoning|reasoningTokens.
function normalizeTurn(raw) {
  const sessionId = pickStr(raw, ['sessionID', 'sessionId', 'session_id', 'id']);
  const tokens = raw?.tokens !== null && typeof raw?.tokens === 'object'
    ? raw.tokens : raw;
  const t = {};
  for (const key of TOKEN_KEYS) {
    const aliases = {
      input: ['input', 'prompt', 'inputTokens', 'promptTokens'],
      output: ['output', 'completion', 'outputTokens', 'completionTokens'],
      cacheRead: ['cacheRead', 'cache_read', 'cacheReadTokens'],
      cacheWrite: ['cacheWrite', 'cache_write', 'cacheWriteTokens'],
      reasoning: ['reasoning', 'reasoningTokens', 'reasoning_tokens'],
    }[key];
    t[key] = pickNum(tokens, aliases);
  }
  const declaredCost = pickNum(raw, ['cost', 'costUSD', 'amount'])
    ?? pickNum(raw?.usage, ['cost', 'costUSD']);
  const source = pickStr(raw, ['source']);
  return {
    sessionId,
    model: pickStr(raw, ['model', 'modelID', 'modelId']),
    tokens: t,
    hasAnyToken: TOKEN_KEYS.some((k) => t[k] !== null),
    latencyMs: pickNum(raw, ['latencyMs', 'durationMs', 'latency_ms']),
    finish: pickStr(raw, ['finish', 'finishReason', 'status']),
    declaredCost,
    currency: pickStr(raw, ['currency']) ?? 'USD',
    costSource: source,
  };
}

// Normalize one tool call. Only name/duration/status/byte SIZES are read;
// content fields are deliberately ignored (sizes only, never content).
function normalizeToolCall(raw) {
  return {
    sessionId: pickStr(raw, ['sessionID', 'sessionId', 'session_id']),
    callId: pickStr(raw, ['callID', 'callId', 'id']),
    name: pickStr(raw, ['name', 'tool', 'toolName']) ?? 'unknown',
    durationMs: pickNum(raw, ['durationMs', 'duration_ms', 'latencyMs']),
    status: pickStr(raw, ['status', 'state']) ?? 'unknown',
    inputBytes: pickNum(raw,
      ['inputBytes', 'argsBytes', 'input_bytes', 'requestBytes']),
    outputBytes: pickNum(raw,
      ['outputBytes', 'resultBytes', 'output_bytes', 'responseBytes']),
  };
}

// Estimated cost from a caller-injected, versioned price table.
// Rates are per-token prices: {model: {input, output, cacheRead, cacheWrite}}.
// Returns null when no table, no model rate, or no token basis. Estimating is
// the ONLY path to posture 'estimated'; this module ships no price table of
// its own (none exists in the repo) and invents none.
function estimateCost(model, tokens, priceTable) {
  if (priceTable === null || typeof priceTable !== 'object') return null;
  const rates = model !== null ? priceTable.rates?.[model] : undefined;
  if (rates === null || typeof rates !== 'object') return null;
  let amount = 0;
  let basis = false;
  for (const key of ['input', 'output', 'cacheRead', 'cacheWrite']) {
    if (tokens[key] !== null && isNonNegFinite(rates[key])) {
      amount += tokens[key] * rates[key];
      basis = true;
    }
  }
  if (!basis) return null;
  return {
    amount: Math.round(amount * 1e9) / 1e9,
    currency: typeof priceTable.currency === 'string'
      ? priceTable.currency : 'USD',
    posture: 'estimated',
    priceTableVersion: typeof priceTable.version === 'string'
      ? priceTable.version : null,
  };
}

function resolveCost(turns, priceTable) {
  let declared = 0;
  let declaredCount = 0;
  let providerMarked = false;
  for (const turn of turns) {
    if (turn.declaredCost !== null) {
      declared += turn.declaredCost;
      declaredCount += 1;
      if (turn.costSource === 'provider') providerMarked = true;
    }
  }
  if (declaredCount > 0) {
    return {
      amount: Math.round(declared * 1e9) / 1e9,
      currency: turns.find((t) => t.declaredCost !== null)?.currency ?? 'USD',
      posture: providerMarked ? 'real' : 'declared',
      priceTableVersion: null,
    };
  }
  // No declared cost: try the caller-injected price table (estimated only).
  let total = 0;
  let found = false;
  let version = null;
  let currency = 'USD';
  for (const turn of turns) {
    const est = estimateCost(turn.model, turn.tokens, priceTable);
    if (est !== null) {
      total += est.amount;
      found = true;
      version = est.priceTableVersion;
      currency = est.currency;
    }
  }
  if (found) {
    return {
      amount: Math.round(total * 1e9) / 1e9,
      currency,
      posture: 'estimated',
      priceTableVersion: version,
    };
  }
  return { amount: null, currency: 'USD', posture: 'unavailable',
    priceTableVersion: null };
}

function summarizeToolCalls(calls) {
  const byStatus = {};
  const byName = {};
  let totalDurationMs = 0;
  let durationKnown = 0;
  let inputBytes = 0;
  let outputBytes = 0;
  for (const call of calls) {
    byStatus[call.status] = (byStatus[call.status] ?? 0) + 1;
    byName[call.name] = (byName[call.name] ?? 0) + 1;
    if (call.durationMs !== null) {
      totalDurationMs += call.durationMs;
      durationKnown += 1;
    }
    if (call.inputBytes !== null) inputBytes += call.inputBytes;
    if (call.outputBytes !== null) outputBytes += call.outputBytes;
  }
  return {
    count: calls.length,
    totalDurationMs: durationKnown > 0 ? totalDurationMs : null,
    inputBytes,
    outputBytes,
    byStatus,
    byName,
  };
}

/**
 * Normalize declared OpenCode host data into declared summaries with
 * per-chain rollup. Pure: no I/O, no network; never throws for missing or
 * malformed entries (they degrade coverage and are reported in `warnings`).
 *
 * @param {object} [input]
 * @param {Array} [input.sessions] session.created-shaped records
 *   {id|sessionID, parentID|parentId, agent, project, model,
 *    scopegrain_task_id?, scopegrain_plan_id?}
 * @param {Array} [input.turns] finished turns
 *   {sessionID, tokens:{input,output,cacheRead,cacheWrite,reasoning},
 *    latencyMs, finish, cost?, source?, model?}
 * @param {Array} [input.toolCalls] tool before/after records
 *   {sessionID, callID, name, durationMs, status,
 *    inputBytes?, outputBytes?} (byte sizes only, never content)
 * @param {object} [input.priceTable] caller-injected versioned rates
 *   {version, currency?, rates:{model:{input,output,cacheRead,cacheWrite}}}
 *   — the only path to posture 'estimated'. This module ships no table.
 * @param {string|Date} [input.now] timestamp override (tests/determinism)
 */
export function summarizeOpenCodeTelemetry(input = {}) {
  const warnings = [];
  const sessionsRaw = Array.isArray(input?.sessions) ? input.sessions : [];
  const turnsRaw = Array.isArray(input?.turns) ? input.turns : [];
  const toolsRaw = Array.isArray(input?.toolCalls) ? input.toolCalls : [];
  const priceTable = input?.priceTable ?? null;

  const sessions = new Map();
  for (const raw of sessionsRaw) {
    const s = normalizeSession(raw);
    if (s.sessionId === null) {
      warnings.push('session_without_id_skipped');
      continue;
    }
    if (sessions.has(s.sessionId)) {
      warnings.push(`duplicate_session:${s.sessionId}`);
      continue;
    }
    sessions.set(s.sessionId, s);
  }

  // Turns/tool-calls may reference sessions absent from `sessions`: create
  // explicit placeholder sessions so the data is summarized, never dropped
  // silently, and coverage reflects the missing session declaration.
  const ensureSession = (sessionId) => {
    if (sessionId === null) return null;
    if (!sessions.has(sessionId)) {
      sessions.set(sessionId, {
        sessionId, parentId: null, agent: null, project: null, model: null,
        declaredTaskId: null, declaredPlanId: null, declaredAcu: null,
        startedAt: null, placeholder: true,
      });
      warnings.push(`session_implicit_from_events:${sessionId}`);
    }
    return sessions.get(sessionId);
  };

  const turnsBySession = new Map();
  for (const raw of turnsRaw) {
    const turn = normalizeTurn(raw);
    ensureSession(turn.sessionId);
    if (turn.sessionId === null) {
      warnings.push('turn_without_session_skipped');
      continue;
    }
    const list = turnsBySession.get(turn.sessionId) ?? [];
    list.push(turn);
    turnsBySession.set(turn.sessionId, list);
  }

  const toolsBySession = new Map();
  for (const raw of toolsRaw) {
    const call = normalizeToolCall(raw);
    ensureSession(call.sessionId);
    if (call.sessionId === null) {
      warnings.push('tool_call_without_session_skipped');
      continue;
    }
    const list = toolsBySession.get(call.sessionId) ?? [];
    list.push(call);
    toolsBySession.set(call.sessionId, list);
  }

  // Root/depth resolution: iterative parent walk (CTE-equivalent recursion
  // in pure JS), cycle-safe. A parent pointing outside the known set makes
  // the session its own root and is reported as an orphan warning.
  function resolveChain(sessionId) {
    const seen = new Set();
    let current = sessionId;
    let depth = 0;
    for (;;) {
      if (seen.has(current)) {
        warnings.push(`parent_cycle_at:${current}`);
        return { rootId: current, depth };
      }
      seen.add(current);
      const node = sessions.get(current);
      const parentId = node?.parentId ?? null;
      if (parentId === null) return { rootId: current, depth };
      if (!sessions.has(parentId)) {
        warnings.push(`orphan_parent:${current}->${parentId}`);
        return { rootId: current, depth };
      }
      current = parentId;
      depth += 1;
    }
  }

  // Attribution: nearest declared scopegrain_task_id/plan_id walking
  // root-ward from the session itself. Only declared values are used.
  function resolveAttribution(sessionId) {
    const seen = new Set();
    let current = sessionId;
    let taskId = null;
    let planId = null;
    while (current !== null && !seen.has(current)) {
      seen.add(current);
      const node = sessions.get(current);
      if (!node) break;
      if (taskId === null && node.declaredTaskId !== null) {
        taskId = node.declaredTaskId;
      }
      if (planId === null && node.declaredPlanId !== null) {
        planId = node.declaredPlanId;
      }
      current = node.parentId;
    }
    return {
      taskId,
      planId,
      source: taskId !== null || planId !== null ? 'declared' : 'none',
    };
  }

  const perSession = new Map();
  for (const [sessionId, session] of sessions) {
    const turns = turnsBySession.get(sessionId) ?? [];
    const tokens = emptyTokens();
    let tokenKnown = 0;
    let latencyTotal = 0;
    let latencyKnown = 0;
    for (const turn of turns) {
      if (turn.hasAnyToken) tokenKnown += 1;
      for (const key of TOKEN_KEYS) {
        if (turn.tokens[key] !== null) tokens[key] += turn.tokens[key];
      }
      if (turn.latencyMs !== null) {
        latencyTotal += turn.latencyMs;
        latencyKnown += 1;
      }
    }
    tokens.total = tokens.input + tokens.output;
    const tokenPosture = tokenKnown > 0 ? 'declared' : 'unavailable';
    if (tokenKnown === 0 && turns.length > 0) {
      for (const key of TOKEN_KEYS) tokens[key] = 0;
      tokens.total = 0;
    }
    const hasAcu = session.declaredAcu !== null;
    const cost = resolveCost(turns, priceTable);
    const tools = summarizeToolCalls(toolsBySession.get(sessionId) ?? []);

    // Coverage: full = tokens known on every turn + session declared by host
    // (not implicit) ; partial = some data present but figures/turns missing;
    // unavailable = no turns and no tool calls at all.
    let coverage;
    if (turns.length === 0 && tools.count === 0) {
      coverage = 'unavailable';
    } else if (tokenKnown === turns.length && !session.placeholder) {
      coverage = 'full';
    } else {
      coverage = 'partial';
    }

    const chain = resolveChain(sessionId);
    perSession.set(sessionId, {
      sessionId,
      parentId: session.parentId,
      rootId: chain.rootId,
      depth: chain.depth,
      agent: session.agent,
      project: session.project,
      model: session.model,
      attribution: resolveAttribution(sessionId),
      coverage,
      turns: turns.length,
      figures: {
        tokens: { ...tokens, posture: tokenPosture },
        cost: { ...cost, posture: cost.amount === null
          ? 'unavailable' : cost.posture },
        // ACU untouched, never converted into tokens.
        acu: hasAcu
          ? { ...session.declaredAcu, posture: 'declared' }
          : { used: null, limit: null, posture: 'unavailable' },
        latencyMsTotal: latencyKnown > 0 ? latencyTotal : null,
      },
      toolCalls: tools,
    });
  }

  // Chain rollup: sum every session into its root (recursive CTE equivalent
  // over the parent tree). Depth reported is the max depth in the chain.
  const chains = new Map();
  for (const summary of perSession.values()) {
    let chain = chains.get(summary.rootId);
    if (!chain) {
      chain = {
        rootId: summary.rootId,
        sessionIds: [],
        maxDepth: 0,
        tokens: emptyTokens(),
        tokenSessions: 0,
        toolCalls: 0,
        toolDurationMs: 0,
        toolDurationKnown: 0,
        inputBytes: 0,
        outputBytes: 0,
        latencyMsTotal: 0,
        latencyKnown: 0,
        costDeclared: 0,
        costDeclaredCount: 0,
        costEstimated: 0,
        costEstimatedCount: 0,
        acuUsed: null,
        anyPartial: false,
        anyUnavailable: false,
        attribution: { taskId: null, planId: null, source: 'none' },
      };
      chains.set(summary.rootId, chain);
    }
    chain.sessionIds.push(summary.sessionId);
    chain.maxDepth = Math.max(chain.maxDepth, summary.depth);
    const t = summary.figures.tokens;
    chain.tokens.input += t.input;
    chain.tokens.output += t.output;
    chain.tokens.cacheRead += t.cacheRead;
    chain.tokens.cacheWrite += t.cacheWrite;
    chain.tokens.reasoning += t.reasoning;
    if (t.posture !== 'unavailable') chain.tokenSessions += 1;
    chain.toolCalls += summary.toolCalls.count;
    if (summary.toolCalls.totalDurationMs !== null) {
      chain.toolDurationMs += summary.toolCalls.totalDurationMs;
      chain.toolDurationKnown += 1;
    }
    chain.inputBytes += summary.toolCalls.inputBytes;
    chain.outputBytes += summary.toolCalls.outputBytes;
    if (summary.figures.latencyMsTotal !== null) {
      chain.latencyMsTotal += summary.figures.latencyMsTotal;
      chain.latencyKnown += 1;
    }
    const cost = summary.figures.cost;
    if (cost.amount !== null && cost.posture === 'declared') {
      chain.costDeclared += cost.amount;
      chain.costDeclaredCount += 1;
    } else if (cost.amount !== null && cost.posture === 'estimated') {
      chain.costEstimated += cost.amount;
      chain.costEstimatedCount += 1;
    } else if (cost.amount !== null && cost.posture === 'real') {
      chain.costDeclared += cost.amount;
      chain.costDeclaredCount += 1;
    }
    if (summary.figures.acu.used !== null && summary.figures.acu.posture !== 'unavailable') {
      chain.acuUsed = (chain.acuUsed ?? 0) + summary.figures.acu.used;
    }
    if (summary.coverage === 'partial') chain.anyPartial = true;
    if (summary.coverage === 'unavailable') chain.anyUnavailable = true;
    // Chain attribution: root's declared attribution wins; fall back to any
    // declared attribution in the chain (root-ward inheritance already
    // applied per-session, so the first declared found is consistent).
    if (chain.attribution.source === 'none'
      && summary.attribution.source === 'declared') {
      chain.attribution = { ...summary.attribution };
    }
    if (summary.sessionId === summary.rootId
      && summary.attribution.source === 'declared') {
      chain.attribution = { ...summary.attribution };
    }
  }

  const chainSummaries = [...chains.values()].map((chain) => {
    chain.tokens.total = chain.tokens.input + chain.tokens.output;
    const coverage = chain.anyPartial || chain.anyUnavailable
      ? 'partial' : 'full';
    // Cost rollup keeps declared and estimated separate: never blended.
    const cost = chain.costDeclaredCount > 0
      ? { amount: Math.round(chain.costDeclared * 1e9) / 1e9,
          posture: 'declared', estimatedAmount: chain.costEstimatedCount > 0
            ? Math.round(chain.costEstimated * 1e9) / 1e9 : null }
      : chain.costEstimatedCount > 0
        ? { amount: Math.round(chain.costEstimated * 1e9) / 1e9,
            posture: 'estimated', estimatedAmount: null }
        : { amount: null, posture: 'unavailable', estimatedAmount: null };
    return {
      rootId: chain.rootId,
      sessionIds: chain.sessionIds,
      sessions: chain.sessionIds.length,
      maxDepth: chain.maxDepth,
      coverage: chain.sessionIds.length === 0 ? 'unavailable' : coverage,
      attribution: chain.attribution,
      figures: {
        tokens: { ...chain.tokens,
          posture: chain.tokenSessions > 0 ? 'declared' : 'unavailable' },
        cost,
        acu: { used: chain.acuUsed, posture: chain.acuUsed === null
          ? 'unavailable' : 'declared' },
        latencyMsTotal: chain.latencyKnown > 0 ? chain.latencyMsTotal : null,
      },
      toolCalls: {
        count: chain.toolCalls,
        totalDurationMs: chain.toolDurationKnown > 0
          ? chain.toolDurationMs : null,
        inputBytes: chain.inputBytes,
        outputBytes: chain.outputBytes,
      },
    };
  }).sort((a, b) => String(a.rootId).localeCompare(String(b.rootId)));

  const sessionsOut = [...perSession.values()]
    .sort((a, b) => String(a.sessionId).localeCompare(String(b.sessionId)));

  const grandTokens = emptyTokens();
  for (const chain of chainSummaries) {
    grandTokens.input += chain.figures.tokens.input;
    grandTokens.output += chain.figures.tokens.output;
    grandTokens.cacheRead += chain.figures.tokens.cacheRead;
    grandTokens.cacheWrite += chain.figures.tokens.cacheWrite;
    grandTokens.reasoning += chain.figures.tokens.reasoning;
  }
  grandTokens.total = grandTokens.input + grandTokens.output;

  return {
    schemaVersion: 1,
    provider: 'opencode',
    generatedAt: nowIso(input?.now),
    sessions: sessionsOut,
    chains: chainSummaries,
    totals: {
      sessions: sessionsOut.length,
      chains: chainSummaries.length,
      turns: turnsRaw.length,
      toolCalls: toolsRaw.length,
      tokens: grandTokens,
    },
    warnings: [...new Set(warnings)],
    // Destination note for the consumer (runner/CLI): this summary is pure
    // data; persisting it under .scopegrain is the consumer's job, not this
    // module's (no fs, no db, no continuous collection here).
    destination: '.scopegrain (via runner/CLI consumer)',
  };
}
