// SPDX-License-Identifier: Apache-2.0
// Devin session-consumption adapter (task f3-devin-token-adapter).
//
// Contract:
// - getSessionConsumption() NEVER rejects for network/auth problems; it
//   always resolves a SessionConsumption record with a posture.
// - The DEVIN_API_KEY env value is read-only input: it is used solely as the
//   Authorization bearer inside the injected fetch call and is never copied
//   into the returned record, logged, or serialized.
// - posture 'real' requires a valid ACU metric from the API.
// - posture 'estimated' is produced ONLY by the 'utf8-bytes/4' estimator when
//   the API carries no ACU metric but there is measurable text/bytes.
//   ACU is never converted into tokens.
// - posture 'declared' is produced by sessionUsageSummary() from caller-
//   declared session event tokens; it is NOT 'real' observed consumption.

export const DEVIN_POSTURES = Object.freeze(
  ['real', 'estimated', 'declared', 'unavailable']);

export const DEVIN_REASONS = Object.freeze([
  'no_session_id',
  'no_credentials',
  'invalid_base_url',
  'timeout',
  'network_error',
  'http_error',
  'body_too_large',
  'invalid_json',
  'invalid_tokens',
  'no_acu_metric',
]);

const DEFAULT_BASE_URL = 'https://api.devin.ai';
const MAX_BODY_BYTES = 64 * 1024;
const ESTIMATOR_ID = 'utf8-bytes/4';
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

function isValidAcu(a) {
  return a !== null && typeof a === 'object' && !Array.isArray(a)
    && Number.isFinite(a.used) && a.used >= 0
    && (a.limit === null || (Number.isFinite(a.limit) && a.limit >= 0));
}

function result({ posture, sessionId, acu = null, tokens = null,
  source = 'none', estimator = null, reason = null, fetchedAt = null }) {
  return {
    posture,
    provider: 'devin',
    sessionId: sessionId ?? null,
    acu,
    tokens,
    source,
    estimator,
    fetchedAt,
    reason,
  };
}

function normalizeBaseUrl(baseUrl) {
  const raw = baseUrl ?? DEFAULT_BASE_URL;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  // Only plain https endpoints are accepted: no credentials embedded in the
  // URL, no query/hash that could leak into the request path.
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== ''
    || url.search !== '' || url.hash !== '') {
    return null;
  }
  return url.origin + (url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, ''));
}

// Tolerant payload extraction: the Devin usage payload is expected to carry
// `acu: {used, limit}`; accept a few flat spellings defensively. Returns
// undefined when the payload has no ACU-shaped metric at all.
function extractAcu(payload) {
  const candidates = [
    payload?.acu,
    payload?.usage?.acu,
    payload?.consumption?.acu,
    (payload?.acuUsed !== undefined || payload?.acuLimit !== undefined)
      ? { used: payload.acuUsed, limit: payload.acuLimit ?? null }
      : undefined,
  ];
  for (const c of candidates) {
    if (c === undefined) continue;
    return isValidAcu(c) ? { used: c.used, limit: c.limit ?? null } : null;
  }
  return undefined;
}

function extractTokens(payload) {
  const candidates = [payload?.tokens, payload?.usage?.tokens,
    payload?.consumption?.tokens];
  for (const c of candidates) {
    if (c === undefined) continue;
    return c;
  }
  return undefined;
}

// Measurable text for the fallback estimator.
function extractText(payload) {
  for (const key of ['text', 'transcript', 'output']) {
    if (typeof payload?.[key] === 'string' && payload[key].length > 0) {
      return payload[key];
    }
  }
  return null;
}

async function readBodyCapped(res, maxBytes) {
  const len = Number(res?.headers?.get?.('content-length'));
  if (Number.isFinite(len) && len > maxBytes) {
    return { tooLarge: true, text: null };
  }
  if (res?.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return { tooLarge: true, text: null };
        }
        chunks.push(Buffer.from(value));
      }
    } finally {
      try { reader.releaseLock(); } catch { /* already closed */ }
    }
    return {
      tooLarge: false,
      text: new TextDecoder().decode(Buffer.concat(chunks)),
    };
  }
  const text = typeof res?.text === 'function' ? await res.text() : '';
  if (text === null || new TextEncoder().encode(text).length > maxBytes) {
    return { tooLarge: true, text: null };
  }
  return { tooLarge: false, text };
}

/**
 * Resolve consumption for a Devin session. Always resolves; never throws
 * for network, auth, timeout, or malformed-payload conditions.
 *
 * @param {object} [input]
 * @param {string} [input.sessionId]
 * @param {NodeJS.ProcessEnv|Record<string,string|undefined>} [input.env]
 * @param {typeof fetch} [input.fetchImpl] injected for tests; the bearer
 *   header only ever exists inside this call's init argument.
 * @param {number} [input.timeoutMs]
 * @param {string} [input.baseUrl] optional https base URL (validated).
 */
export async function getSessionConsumption({
  sessionId,
  env = process.env,
  fetchImpl = fetch,
  timeoutMs = 5000,
  baseUrl,
} = {}) {
  if (typeof sessionId !== 'string' || sessionId === '') {
    return result({ posture: 'unavailable', sessionId: sessionId ?? null,
      reason: 'no_session_id' });
  }

  const apiKey = env?.DEVIN_API_KEY;
  if (typeof apiKey !== 'string' || apiKey === '') {
    return result({ posture: 'unavailable', sessionId,
      reason: 'no_credentials' });
  }

  const root = normalizeBaseUrl(baseUrl);
  if (root === null) {
    return result({ posture: 'unavailable', sessionId,
      reason: 'invalid_base_url' });
  }

  const url = `${root}/v1/sessions/${encodeURIComponent(sessionId)}/usage`;
  const boundedTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? Math.min(timeoutMs, 30000) : 5000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), boundedTimeout);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
    });
    if (!res || res.status !== 200) {
      return result({ posture: 'unavailable', sessionId,
        fetchedAt: nowIso(), reason: 'http_error' });
    }

    const body = await readBodyCapped(res, MAX_BODY_BYTES);
    if (body.tooLarge) {
      return result({ posture: 'unavailable', sessionId,
        fetchedAt: nowIso(), reason: 'body_too_large' });
    }

    let payload;
    try {
      payload = JSON.parse(body.text);
    } catch {
      return result({ posture: 'unavailable', sessionId,
        fetchedAt: nowIso(), reason: 'invalid_json' });
    }
    if (payload === null || typeof payload !== 'object'
        || Array.isArray(payload)) {
      return result({ posture: 'unavailable', sessionId,
        fetchedAt: nowIso(), reason: 'invalid_json' });
    }

    const tokensRaw = extractTokens(payload);
    let tokens = null;
    if (tokensRaw !== undefined) {
      if (!isValidTokens(tokensRaw)) {
        return result({ posture: 'unavailable', sessionId,
          fetchedAt: nowIso(), reason: 'invalid_tokens' });
      }
      tokens = { ...tokensRaw };
    }

    const acu = extractAcu(payload);
    if (acu !== undefined && acu !== null) {
      return result({ posture: 'real', sessionId, acu, tokens,
        source: 'api', fetchedAt: nowIso() });
    }
    if (acu === null) {
      // ACU-shaped field present but malformed: do not silently estimate.
      return result({ posture: 'unavailable', sessionId,
        fetchedAt: nowIso(), reason: 'no_acu_metric' });
    }

    const text = extractText(payload);
    if (text !== null && tokens === null) {
      const est = Math.ceil(new TextEncoder().encode(text).length / 4);
      return result({
        posture: 'estimated', sessionId,
        tokens: { prompt: est, completion: 0, total: est },
        source: 'estimator', estimator: ESTIMATOR_ID, fetchedAt: nowIso(),
      });
    }

    return result({ posture: 'unavailable', sessionId, tokens,
      fetchedAt: nowIso(), reason: 'no_acu_metric' });
  } catch (e) {
    return result({ posture: 'unavailable', sessionId,
      fetchedAt: nowIso(),
      reason: e?.name === 'AbortError' || controller.signal.aborted
        ? 'timeout' : 'network_error' });
  } finally {
    clearTimeout(timer);
  }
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
// does — absence never reads as a declared zero. The Devin posture enum
// stays closed at four values; a 'mixed' aggregate is disclosed by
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
    provider: 'devin',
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
 * never observed Devin consumption. No I/O and no network.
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
    provider: 'devin',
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
