// SPDX-License-Identifier: Apache-2.0
// Task 361: OpenCode host-telemetry adapter — chain rollup, declared
// attribution, per-figure postures, graceful degradation.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OPENCODE_POSTURES, OPENCODE_COVERAGE, summarizeOpenCodeTelemetry,
} from '../src/telemetry/opencode.mjs';

const NOW = '2026-12-11T00:00:00.000Z';

// Parent -> child -> grandchild tree plus a standalone orphan-root session.
function treeFixture() {
  return {
    now: NOW,
    sessions: [
      { id: 'root-1', parentID: null, agent: 'lead', project: 'scopegrain',
        model: 'model-a', scopegrain_task_id: 'task-361',
        scopegrain_plan_id: 'plan-eco' },
      { id: 'child-1', parentID: 'root-1', agent: 'implementer' },
      { id: 'grandchild-1', parentID: 'child-1', agent: 'implementer' },
      { id: 'solo-1', parentID: null, agent: 'reviewer' },
    ],
    turns: [
      { sessionID: 'root-1', model: 'model-a',
        tokens: { input: 100, output: 50, cacheRead: 10, cacheWrite: 5,
          reasoning: 20 }, latencyMs: 1000, finish: 'stop' },
      { sessionID: 'child-1',
        tokens: { input: 200, output: 80, cacheRead: 0, cacheWrite: 0,
          reasoning: 30 }, latencyMs: 2000, finish: 'tool-calls' },
      { sessionID: 'grandchild-1',
        tokens: { input: 30, output: 20 }, latencyMs: 500, finish: 'stop' },
      { sessionID: 'solo-1',
        tokens: { input: 7, output: 3 }, latencyMs: 100, finish: 'stop' },
    ],
    toolCalls: [
      { sessionID: 'root-1', callID: 'c1', name: 'read', durationMs: 120,
        status: 'completed', inputBytes: 40, outputBytes: 400 },
      { sessionID: 'child-1', callID: 'c2', name: 'shell', durationMs: 300,
        status: 'error', inputBytes: 10, outputBytes: 90 },
      { sessionID: 'grandchild-1', callID: 'c3', name: 'read',
        durationMs: 80, status: 'completed', inputBytes: 5, outputBytes: 50 },
    ],
  };
}

test('posture and coverage enums are closed', () => {
  assert.deepEqual([...OPENCODE_POSTURES],
    ['real', 'estimated', 'declared', 'unavailable']);
  assert.deepEqual([...OPENCODE_COVERAGE],
    ['full', 'partial', 'unavailable']);
});

test('chain rollup: parent->child->grandchild totals and depth', () => {
  const s = summarizeOpenCodeTelemetry(treeFixture());
  assert.equal(s.provider, 'opencode');
  assert.equal(s.generatedAt, NOW);
  assert.equal(s.chains.length, 2);
  const chain = s.chains.find((c) => c.rootId === 'root-1');
  assert.ok(chain);
  assert.equal(chain.sessions, 3);
  assert.equal(chain.maxDepth, 2);
  // input 100+200+30=330; output 50+80+20=150; total=input+output=480.
  assert.equal(chain.figures.tokens.input, 330);
  assert.equal(chain.figures.tokens.output, 150);
  assert.equal(chain.figures.tokens.total, 480);
  assert.equal(chain.figures.tokens.cacheRead, 10);
  assert.equal(chain.figures.tokens.cacheWrite, 5);
  assert.equal(chain.figures.tokens.reasoning, 50);
  assert.equal(chain.figures.tokens.posture, 'declared');
  assert.equal(chain.toolCalls.count, 3);
  assert.equal(chain.toolCalls.totalDurationMs, 500);
  assert.equal(chain.toolCalls.inputBytes, 55);
  assert.equal(chain.toolCalls.outputBytes, 540);
  assert.equal(chain.figures.latencyMsTotal, 3500);
  // Standalone session is its own chain.
  const solo = s.chains.find((c) => c.rootId === 'solo-1');
  assert.equal(solo.sessions, 1);
  assert.equal(solo.maxDepth, 0);
  assert.equal(solo.figures.tokens.total, 10);
  // Grand totals.
  assert.equal(s.totals.sessions, 4);
  assert.equal(s.totals.turns, 4);
  assert.equal(s.totals.toolCalls, 3);
  assert.equal(s.totals.tokens.input, 337);
  assert.equal(s.totals.tokens.total, 490);
});

test('attribution: only when declared, inherited root-ward through chain', () => {
  const s = summarizeOpenCodeTelemetry(treeFixture());
  const byId = Object.fromEntries(s.sessions.map((x) => [x.sessionId, x]));
  // Root declares; child and grandchild inherit through the parent chain.
  assert.deepEqual(byId['root-1'].attribution,
    { taskId: 'task-361', planId: 'plan-eco', source: 'declared' });
  assert.equal(byId['child-1'].attribution.taskId, 'task-361');
  assert.equal(byId['grandchild-1'].attribution.taskId, 'task-361');
  assert.equal(byId['grandchild-1'].attribution.planId, 'plan-eco');
  // Never declared -> no attribution, never inferred.
  assert.deepEqual(byId['solo-1'].attribution,
    { taskId: null, planId: null, source: 'none' });
  const chain = s.chains.find((c) => c.rootId === 'root-1');
  assert.equal(chain.attribution.taskId, 'task-361');
  const soloChain = s.chains.find((c) => c.rootId === 'solo-1');
  assert.equal(soloChain.attribution.source, 'none');
});

test('per-figure postures: declared tokens, unavailable cost, ACU untouched', () => {
  const s = summarizeOpenCodeTelemetry({
    now: NOW,
    sessions: [
      { id: 'a', parentID: null, acu: { used: 2.5, limit: 10 } },
    ],
    turns: [
      { sessionID: 'a', tokens: { input: 10, output: 5 } },
    ],
    toolCalls: [],
  });
  const sess = s.sessions[0];
  assert.equal(sess.figures.tokens.posture, 'declared');
  assert.deepEqual(sess.figures.tokens,
    { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, reasoning: 0,
      total: 15, posture: 'declared' });
  // No cost declared and no price table injected -> unavailable/null,
  // never an invented estimate.
  assert.deepEqual(sess.figures.cost,
    { amount: null, currency: 'USD', posture: 'unavailable',
      priceTableVersion: null });
  // ACU passes through in its own field; tokens unaffected by it.
  assert.deepEqual(sess.figures.acu,
    { used: 2.5, limit: 10, posture: 'declared' });
  assert.equal(sess.figures.tokens.total, 15);
});

test('cost postures: declared, provider-real, and estimated via injected table', () => {
  // Declared cost (host-declared) -> declared.
  const declared = summarizeOpenCodeTelemetry({
    now: NOW,
    sessions: [{ id: 'a' }],
    turns: [{ sessionID: 'a', tokens: { input: 100, output: 50 }, cost: 0.25 }],
  });
  assert.equal(declared.sessions[0].figures.cost.posture, 'declared');
  assert.equal(declared.sessions[0].figures.cost.amount, 0.25);

  // Provider-marked cost -> real.
  const real = summarizeOpenCodeTelemetry({
    now: NOW,
    sessions: [{ id: 'a' }],
    turns: [{ sessionID: 'a', tokens: { input: 100, output: 50 }, cost: 0.25,
      source: 'provider' }],
  });
  assert.equal(real.sessions[0].figures.cost.posture, 'real');

  // Caller-injected versioned price table -> estimated (rates per token).
  const estimated = summarizeOpenCodeTelemetry({
    now: NOW,
    sessions: [{ id: 'a' }],
    turns: [{ sessionID: 'a', model: 'model-a',
      tokens: { input: 1000, output: 500, cacheRead: 100, cacheWrite: 0 } }],
    priceTable: { version: 'prices-2026-12', currency: 'USD',
      rates: { 'model-a': { input: 0.001, output: 0.002, cacheRead: 0.0001,
        cacheWrite: 0 } } },
  });
  const cost = estimated.sessions[0].figures.cost;
  // 1000*0.001 + 500*0.002 + 100*0.0001 = 1 + 1 + 0.01 = 2.01
  assert.equal(cost.posture, 'estimated');
  assert.equal(cost.amount, 2.01);
  assert.equal(cost.priceTableVersion, 'prices-2026-12');
});

test('tool-call content is never copied; only byte sizes survive', () => {
  const s = summarizeOpenCodeTelemetry({
    now: NOW,
    sessions: [{ id: 'a' }],
    turns: [{ sessionID: 'a', tokens: { input: 1, output: 1 } }],
    toolCalls: [
      { sessionID: 'a', callID: 'x1', name: 'shell', durationMs: 42,
        status: 'completed', inputBytes: 12, outputBytes: 34,
        args: 'SECRET-ARG-CONTENT', output: 'SECRET-OUTPUT-CONTENT',
        content: 'SECRET-CONTENT-FIELD' },
    ],
  });
  const json = JSON.stringify(s);
  assert.ok(!json.includes('SECRET-ARG-CONTENT'));
  assert.ok(!json.includes('SECRET-OUTPUT-CONTENT'));
  assert.ok(!json.includes('SECRET-CONTENT-FIELD'));
  assert.equal(s.sessions[0].toolCalls.inputBytes, 12);
  assert.equal(s.sessions[0].toolCalls.outputBytes, 34);
  assert.deepEqual(s.sessions[0].toolCalls.byName, { shell: 1 });
  assert.deepEqual(s.sessions[0].toolCalls.byStatus, { completed: 1 });
});

test('degradation with partial data never throws', () => {
  // Empty input.
  const empty = summarizeOpenCodeTelemetry({ now: NOW });
  assert.deepEqual(empty.sessions, []);
  assert.deepEqual(empty.chains, []);
  assert.equal(empty.totals.sessions, 0);

  // Missing fields everywhere; malformed entries mixed in.
  const s = summarizeOpenCodeTelemetry({
    now: NOW,
    sessions: [
      { parentID: 'ghost' }, // no id -> skipped with warning
      { id: 'orphan', parentID: 'missing-parent' }, // orphan root
      { id: 'bare' }, // no turns, no tools -> unavailable
    ],
    turns: [
      { sessionID: 'orphan' }, // no tokens at all
      { tokens: { input: 'nope', output: -5 } }, // no session, bad tokens
      { sessionID: 'implicit-1', tokens: { input: 3, output: 2 } },
    ],
    toolCalls: [
      { name: 'read' }, // no session -> skipped with warning
      { sessionID: 'implicit-1', name: 'read', durationMs: 'x' },
    ],
  });
  const byId = Object.fromEntries(s.sessions.map((x) => [x.sessionId, x]));
  assert.equal(byId['bare'].coverage, 'unavailable');
  assert.equal(byId['bare'].figures.tokens.posture, 'unavailable');
  assert.equal(byId['orphan'].coverage, 'partial');
  assert.equal(byId['orphan'].rootId, 'orphan');
  // Implicit session created from events; partial coverage, data kept.
  assert.ok(byId['implicit-1']);
  assert.equal(byId['implicit-1'].figures.tokens.total, 5);
  assert.equal(byId['implicit-1'].coverage, 'partial');
  assert.ok(s.warnings.some((w) => w.startsWith('session_without_id')));
  assert.ok(s.warnings.some((w) => w.startsWith('orphan_parent')));

  // Null/undefined/garbage inputs resolve to an empty summary, no throw.
  for (const bad of [null, undefined, 42, 'x', {}, { sessions: 'no' }]) {
    const r = summarizeOpenCodeTelemetry(
      bad !== null && typeof bad === 'object' ? { ...bad, now: NOW }
        : { now: NOW });
    assert.equal(r.provider, 'opencode');
    assert.ok(Array.isArray(r.sessions));
  }
});

test('parent cycle degrades to a root instead of looping', () => {
  const s = summarizeOpenCodeTelemetry({
    now: NOW,
    sessions: [
      { id: 'x', parentID: 'y' },
      { id: 'y', parentID: 'x' },
    ],
    turns: [
      { sessionID: 'x', tokens: { input: 1, output: 1 } },
      { sessionID: 'y', tokens: { input: 2, output: 2 } },
    ],
  });
  assert.ok(s.warnings.some((w) => w.startsWith('parent_cycle_at')));
  assert.equal(s.sessions.length, 2);
});

test('summary is JSON-serializable and destination is the .scopegrain consumer', () => {
  const s = summarizeOpenCodeTelemetry(treeFixture());
  const round = JSON.parse(JSON.stringify(s));
  assert.equal(round.provider, 'opencode');
  assert.equal(round.destination, '.scopegrain (via runner/CLI consumer)');
  assert.ok(round.chains.length > 0);
});
