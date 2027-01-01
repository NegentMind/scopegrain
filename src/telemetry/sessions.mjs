// SPDX-License-Identifier: Apache-2.0
// Host-neutral session usage aggregation (posture contract).
//
// Extracted from the retired Devin telemetry adapter in phase 2 of ADR 0013
// (task e464a8d0). Only the pure, offline aggregation survives: it folds
// caller-declared per-session event tokens into posture-separated totals.
// There is no network call, no credential read and no host-specific API in
// this module. `tokens`/`declaredEvents` are declared-only and estimated
// figures stay in `estimatedTokens`/`estimatedEvents`, so an estimate is
// never presented as declared. Unknown postures or incoherent token shapes
// land in `unavailableEvents`.

export const SESSION_POSTURES = Object.freeze(
  ['real', 'estimated', 'declared', 'unavailable']);

const TOKEN_KEYS = Object.freeze(['prompt', 'completion', 'total']);

function nowIso() {
  return new Date().toISOString();
}

// Closed token shape: exactly {prompt, completion, total}, integers >= 0 and
// total === prompt + completion (same invariant as session event tokens).
export function isValidTokens(t) {
  return t !== null && typeof t === 'object' && !Array.isArray(t)
    && Object.keys(t).length === TOKEN_KEYS.length
    && TOKEN_KEYS.every((k) => Number.isInteger(t[k]) && t[k] >= 0)
    && t.total === t.prompt + t.completion;
}

// Per-event token bucket, mirroring the session writer's typed postures
// (task 287/704): a stated posture wins; a legacy token-bearing event
// without one is implied declared. Anything incoherent for a self-report
// ('unavailable'/'real'/unknown WITH tokens) lands in neither sum, so an
// estimate can never be read back as declared consumption.
function eventTokenBucket(ev) {
  if (!isValidTokens(ev?.tokens)) return 'unavailable';
  if (ev.tokenPosture === undefined || ev.tokenPosture === 'declared') {
    return 'declared';
  }
  return ev.tokenPosture === 'estimated' ? 'estimated' : 'unavailable';
}

// Overall posture follows the `tokens` figure, which is declared-only:
// 'declared' when declared figures exist (any estimated presence rides
// separately in estimatedTokens/estimatedEvents, never inside `tokens`),
// 'estimated' when only estimates exist, and 'unavailable' when neither
// does - absence never reads as a declared zero. The posture enum stays
// closed at four values; a 'mixed' aggregate is disclosed by
// declaredEvents>0 together with estimatedEvents>0.
function summaryPosture(declaredEvents, estimatedEvents) {
  if (declaredEvents > 0) return 'declared';
  if (estimatedEvents > 0) return 'estimated';
  return 'unavailable';
}

/**
 * Sum caller-reported per-event tokens from a session record, separated
 * by posture. `tokens`/`declaredEvents` keep their historical
 * declared-only meaning; estimated figures ride in `estimatedTokens` /
 * `estimatedEvents` and tokenless/incoherent events in
 * `unavailableEvents`, so an estimate is never presented as declared.
 * Never 'real': these figures are self-reported, not observed metering.
 * No I/O; tolerant of missing fields.
 */
export function sessionUsageSummary(session) {
  const events = Array.isArray(session?.events) ? session.events : [];
  const tokens = { prompt: 0, completion: 0, total: 0 };
  const estimatedTokens = { prompt: 0, completion: 0, total: 0 };
  let declaredEvents = 0;
  let estimatedEvents = 0;
  let unavailableEvents = 0;
  for (const ev of events) {
    const bucket = eventTokenBucket(ev);
    if (bucket === 'declared') {
      tokens.prompt += ev.tokens.prompt;
      tokens.completion += ev.tokens.completion;
      tokens.total += ev.tokens.total;
      declaredEvents += 1;
    } else if (bucket === 'estimated') {
      estimatedTokens.prompt += ev.tokens.prompt;
      estimatedTokens.completion += ev.tokens.completion;
      estimatedTokens.total += ev.tokens.total;
      estimatedEvents += 1;
    } else {
      unavailableEvents += 1;
    }
  }
  return {
    posture: summaryPosture(declaredEvents, estimatedEvents),
    provider: 'session',
    sessionId: typeof session?.id === 'string' ? session.id : null,
    acu: null,
    tokens,
    declaredEvents,
    estimatedTokens,
    estimatedEvents,
    unavailableEvents,
    source: 'none',
    estimator: null,
    fetchedAt: nowIso(),
    reason: null,
  };
}

/**
 * Aggregate session tokens across a bounded session list, separated by
 * posture exactly like sessionUsageSummary(): `tokens`/`declaredEvents`
 * are declared-only and estimated figures stay in
 * `estimatedTokens`/`estimatedEvents`, so no estimate is ever summed or
 * labeled into the declared totals. These are self-reported ev.tokens,
 * never observed host consumption. No I/O and no network.
 */
export function aggregateSessionUsage(sessions) {
  const tokens = { prompt: 0, completion: 0, total: 0 };
  const estimatedTokens = { prompt: 0, completion: 0, total: 0 };
  let declaredEvents = 0;
  let estimatedEvents = 0;
  let unavailableEvents = 0;
  let count = 0;
  for (const session of Array.isArray(sessions) ? sessions : []) {
    const summary = sessionUsageSummary(session);
    tokens.prompt += summary.tokens.prompt;
    tokens.completion += summary.tokens.completion;
    tokens.total += summary.tokens.total;
    estimatedTokens.prompt += summary.estimatedTokens.prompt;
    estimatedTokens.completion += summary.estimatedTokens.completion;
    estimatedTokens.total += summary.estimatedTokens.total;
    declaredEvents += summary.declaredEvents;
    estimatedEvents += summary.estimatedEvents;
    unavailableEvents += summary.unavailableEvents;
    count += 1;
  }
  return {
    posture: summaryPosture(declaredEvents, estimatedEvents),
    provider: 'session',
    sessionId: null,
    sessions: count,
    acu: null,
    tokens,
    declaredEvents,
    estimatedTokens,
    estimatedEvents,
    unavailableEvents,
    source: 'none',
    estimator: null,
    fetchedAt: nowIso(),
    reason: null,
  };
}
