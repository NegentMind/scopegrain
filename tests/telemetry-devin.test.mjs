// SPDX-License-Identifier: Apache-2.0
// f3-devin-token-adapter: posture contract for the Devin consumption adapter.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEVIN_POSTURES, aggregateSessionUsage, getSessionConsumption,
  sessionUsageSummary,
} from '../src/telemetry/devin.mjs';

const KEY = 'test-secret-key-do-not-leak';

function okRes(payload) {
  return {
    status: 200,
    headers: { get: () => null },
    text: async () => JSON.stringify(payload),
  };
}

test('postures enum is closed and covers every emitted posture', () => {
  assert.deepEqual([...DEVIN_POSTURES],
    ['real', 'estimated', 'declared', 'unavailable']);
  // 'declared' is emitted by both session summaries, so it belongs here.
  assert.equal(sessionUsageSummary({ events: [] }).posture, 'declared');
  assert.equal(aggregateSessionUsage([]).posture, 'declared');
  assert.ok(DEVIN_POSTURES.includes(sessionUsageSummary({}).posture));
  assert.ok(DEVIN_POSTURES.includes(aggregateSessionUsage([]).posture));
});

test('no credential => unavailable, fetch never called', async () => {
  let called = 0;
  const r = await getSessionConsumption({
    sessionId: 's1', env: {},
    fetchImpl: async () => { called += 1; return okRes({}); },
  });
  assert.equal(called, 0);
  assert.equal(r.posture, 'unavailable');
  assert.equal(r.reason, 'no_credentials');
  assert.equal(r.acu, null);
  assert.equal(r.tokens, null);
});

test('fetch throw resolves unavailable, never rejects', async () => {
  const r = await getSessionConsumption({
    sessionId: 's1', env: { DEVIN_API_KEY: KEY },
    fetchImpl: async () => { throw new Error('boom'); },
  });
  assert.equal(r.posture, 'unavailable');
  assert.equal(r.reason, 'network_error');
});

test('aborting fetch resolves unavailable/timeout', async () => {
  const r = await getSessionConsumption({
    sessionId: 's1', env: { DEVIN_API_KEY: KEY }, timeoutMs: 5,
    fetchImpl: (url, init) => new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => {
        const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
      });
    }),
  });
  assert.equal(r.posture, 'unavailable');
  assert.equal(r.reason, 'timeout');
});

test('non-200 statuses resolve unavailable/http_error with no retry', async () => {
  for (const status of [401, 500]) {
    let calls = 0;
    const r = await getSessionConsumption({
      sessionId: 's1', env: { DEVIN_API_KEY: KEY },
      fetchImpl: async () => {
        calls += 1;
        return { status, headers: { get: () => null }, text: async () => '' };
      },
    });
    assert.equal(r.posture, 'unavailable');
    assert.equal(r.reason, 'http_error');
    assert.equal(calls, 1);
  }
});

test('valid ACU payload => posture real from api', async () => {
  const r = await getSessionConsumption({
    sessionId: 's1', env: { DEVIN_API_KEY: KEY },
    fetchImpl: async (url, init) => {
      assert.match(url, /^https:\/\/api\.devin\.ai\/v1\/sessions\/s1\/usage$/);
      assert.equal(init.headers.Authorization, `Bearer ${KEY}`);
      return okRes({ acu: { used: 3.5, limit: 20 } });
    },
  });
  assert.equal(r.posture, 'real');
  assert.equal(r.provider, 'devin');
  assert.equal(r.source, 'api');
  assert.deepEqual(r.acu, { used: 3.5, limit: 20 });
});

test('payload without ACU and without text => unavailable/no_acu_metric', async () => {
  const r = await getSessionConsumption({
    sessionId: 's1', env: { DEVIN_API_KEY: KEY },
    fetchImpl: async () => okRes({ status: 'ok', durationMs: 12 }),
  });
  assert.equal(r.posture, 'unavailable');
  assert.equal(r.reason, 'no_acu_metric');
});

test('invalid JSON and oversized body => unavailable', async () => {
  const bad = await getSessionConsumption({
    sessionId: 's1', env: { DEVIN_API_KEY: KEY },
    fetchImpl: async () => ({
      status: 200, headers: { get: () => null },
      text: async () => 'not-json{',
    }),
  });
  assert.equal(bad.reason, 'invalid_json');

  const big = await getSessionConsumption({
    sessionId: 's1', env: { DEVIN_API_KEY: KEY },
    fetchImpl: async () => ({
      status: 200,
      headers: { get: (h) => (h === 'content-length' ? '70000' : null) },
      text: async () => 'x'.repeat(70000),
    }),
  });
  assert.equal(big.reason, 'body_too_large');
});

test('chunked body without content-length is capped while streaming', async () => {
  const big = await getSessionConsumption({
    sessionId: 's1', env: { DEVIN_API_KEY: KEY },
    fetchImpl: async () => ({
      status: 200, headers: { get: () => null },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(40000));
          controller.enqueue(new Uint8Array(40000));
          controller.close();
        },
      }),
    }),
  });
  assert.equal(big.posture, 'unavailable');
  assert.equal(big.reason, 'body_too_large');
});

test('body read stays under the same timeout as the fetch', async () => {
  const r = await getSessionConsumption({
    sessionId: 's1', env: { DEVIN_API_KEY: KEY }, timeoutMs: 5,
    fetchImpl: async (url, init) => ({
      status: 200, headers: { get: () => null },
      body: new ReadableStream({
        start(controller) {
          init.signal.addEventListener('abort', () => {
            const e = new Error('aborted');
            e.name = 'AbortError';
            controller.error(e);
          });
        },
      }),
    }),
  });
  assert.equal(r.posture, 'unavailable');
  assert.equal(r.reason, 'timeout');
});

test('estimator: text without ACU => estimated utf8-bytes/4', async () => {
  const r = await getSessionConsumption({
    sessionId: 's1', env: { DEVIN_API_KEY: KEY },
    fetchImpl: async () => okRes({ text: 'abcd'.repeat(10) }), // 40 bytes
  });
  assert.equal(r.posture, 'estimated');
  assert.equal(r.source, 'estimator');
  assert.equal(r.estimator, 'utf8-bytes/4');
  assert.equal(r.acu, null);
  assert.deepEqual(r.tokens, { prompt: 10, completion: 0, total: 10 });
});

test('api tokens validated: total must equal prompt+completion', async () => {
  const good = await getSessionConsumption({
    sessionId: 's1', env: { DEVIN_API_KEY: KEY },
    fetchImpl: async () => okRes({
      acu: { used: 1, limit: 5 },
      tokens: { prompt: 4, completion: 6, total: 10 },
    }),
  });
  assert.equal(good.posture, 'real');
  assert.equal(good.tokens.total, 10);

  const bad = await getSessionConsumption({
    sessionId: 's1', env: { DEVIN_API_KEY: KEY },
    fetchImpl: async () => okRes({
      acu: { used: 1, limit: 5 },
      tokens: { prompt: 4, completion: 6, total: 11 },
    }),
  });
  assert.equal(bad.posture, 'unavailable');
  assert.equal(bad.reason, 'invalid_tokens');
});

test('secret never appears in serialized result', async () => {
  for (const fetchImpl of [
    async () => { throw new Error('down'); },
    async () => okRes({ acu: { used: 1, limit: 2 }, text: KEY }),
    async () => ({ status: 401, headers: { get: () => null }, text: async () => KEY }),
  ]) {
    const r = await getSessionConsumption({
      sessionId: 's1', env: { DEVIN_API_KEY: KEY }, fetchImpl,
    });
    assert.ok(!JSON.stringify(r).includes(KEY));
  }
});

test('non-https or credentialed baseUrl => invalid_base_url', async () => {
  for (const baseUrl of ['http://x.dev', 'https://u:p@x.dev', 'not a url']) {
    const r = await getSessionConsumption({
      sessionId: 's1', env: { DEVIN_API_KEY: KEY }, baseUrl,
      fetchImpl: async () => { throw new Error('must not be called'); },
    });
    assert.equal(r.reason, 'invalid_base_url');
  }
});

test('sessionUsageSummary sums declared ev.tokens => posture declared', () => {
  const s = sessionUsageSummary({
    id: 'sess-1',
    events: [
      { action: 'record', tokens: { prompt: 3, completion: 7, total: 10 } },
      { action: 'record' },
      { action: 'record', tokens: { prompt: 1, completion: 1, total: 2 } },
    ],
  });
  assert.equal(s.posture, 'declared');
  assert.deepEqual(s.tokens, { prompt: 4, completion: 8, total: 12 });
  assert.equal(s.declaredEvents, 2);
  assert.equal(s.sessionId, 'sess-1');
});
