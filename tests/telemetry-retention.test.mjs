// SPDX-License-Identifier: Apache-2.0
// Task 427: derived-telemetry retention bands. Fold raw events into daily
// rollups (preserving per-chain/task totals and cost postures) before any
// purge; no configured policy means nothing is deleted (safe default).
// The records journal is out of scope here and is never touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyRetentionPlan, foldRetentionEvents, planRetention,
  verifyRetentionRollups,
} from '../src/telemetry/retention.mjs';
import {
  applySqliteRetention, planSqliteRetention,
} from '../src/telemetry/retention-sqlite.mjs';
import { cleanup, makeTempDir } from './helpers.mjs';

const NOW = '2026-12-20T00:00:00.000Z';
const POLICY = { rawRetentionDays: 8, maxDiskBytes: 1024 * 1024 };

function rawEvents() {
  return [
    { id: 'e1', at: '2026-12-01T10:00:00.000Z', chainId: 'root-1',
      taskId: 'task-427', sessionId: 's1',
      tokens: { input: 100, output: 50, cacheRead: 10, cacheWrite: 5,
        reasoning: 20 },
      cost: { amount: 0.25, currency: 'USD', posture: 'declared' },
      toolCalls: { count: 2, totalDurationMs: 500, inputBytes: 55,
        outputBytes: 540 } },
    { id: 'e2', at: '2026-12-01T11:00:00.000Z', chainId: 'root-1',
      taskId: 'task-427', sessionId: 's2',
      tokens: { input: 200, output: 80 },
      cost: { amount: 0.75, currency: 'USD', posture: 'declared' } },
    { id: 'e3', at: '2026-12-02T09:00:00.000Z', chainId: 'root-1',
      taskId: 'task-427', sessionId: 's2',
      tokens: { input: 30, output: 20 },
      cost: { amount: 1.5, currency: 'USD', posture: 'estimated' } },
    { id: 'e4', at: '2026-12-19T09:00:00.000Z', chainId: 'root-1',
      taskId: 'task-427', sessionId: 's3',
      tokens: { input: 7, output: 3 },
      cost: { amount: 0.05, currency: 'USD', posture: 'declared' } },
    { id: 'e5', taskId: 'task-427', sessionId: 's9',
      tokens: { input: 999, output: 999 },
      cost: { amount: 9, currency: 'USD', posture: 'declared' } },
    { at: '2026-12-01T12:00:00.000Z', chainId: 'root-1',
      tokens: { input: 42, output: 42 } },
  ];
}

test('fold conserves per-chain/task token and cost totals by posture', () => {
  const events = rawEvents().slice(0, 3);
  const rollups = foldRetentionEvents(events);
  const check = verifyRetentionRollups(events, rollups);
  assert.equal(check.ok, true, JSON.stringify(check.mismatches));
  const declaredDay1 = rollups.find((r) => r.day === '2026-12-01'
    && r.cost.posture === 'declared');
  assert.ok(declaredDay1);
  assert.equal(declaredDay1.tokens.input, 300);
  assert.equal(declaredDay1.tokens.output, 130);
  assert.equal(declaredDay1.tokens.total, 430);
  assert.equal(declaredDay1.tokens.cacheRead, 10);
  assert.equal(declaredDay1.tokens.reasoning, 20);
  assert.equal(declaredDay1.cost.amount, 1);
  assert.equal(declaredDay1.toolCalls.count, 2);
  assert.equal(declaredDay1.toolCalls.totalDurationMs, 500);
  assert.equal(declaredDay1.events, 2);
  // Estimated cost is never blended into the declared group.
  const estimated = rollups.find((r) => r.cost.posture === 'estimated');
  assert.equal(estimated.cost.amount, 1.5);
  assert.equal(estimated.tokens.total, 50);
});

test('plan folds only expired raw events; recent and unfoldable stay retained', () => {
  const events = rawEvents();
  const plan = planRetention({ events, policy: POLICY, now: NOW });
  assert.equal(plan.configured, true);
  assert.deepEqual(plan.purgeIds.sort(), ['e1', 'e2', 'e3']);
  assert.ok(plan.retainedIds.includes('e4'), 'recent event retained');
  assert.ok(plan.retainedIds.includes('e5'), 'no-timestamp event retained');
  assert.equal(plan.invalidRetained, 2);
  const applied = applyRetentionPlan({ events, plan });
  assert.deepEqual(applied.purged.map((e) => e.id).sort(), ['e1', 'e2', 'e3']);
  assert.deepEqual(
    applied.kept.map((e) => e.id ?? '(no-id)').sort(),
    ['(no-id)', 'e4', 'e5'].sort());
  // Rollup totals square with the pre-purge totals of the purged subset.
  const check = verifyRetentionRollups(
    events.filter((e) => plan.purgeIds.includes(e.id)), plan.rollups);
  assert.equal(check.ok, true, JSON.stringify(check.mismatches));
});

test('no configured policy deletes nothing (safe default)', () => {
  const events = rawEvents();
  for (const policy of [undefined, null]) {
    const plan = planRetention({ events, policy, now: NOW });
    assert.equal(plan.configured, false);
    assert.deepEqual(plan.purgeIds, []);
    assert.deepEqual(plan.rollups, []);
    const applied = applyRetentionPlan({ events, plan });
    assert.deepEqual(applied.purged, []);
    assert.deepEqual(applied.kept, events);
  }
});

test('invalid policy fails closed and purges nothing', () => {
  const events = rawEvents();
  assert.throws(
    () => planRetention({
      events, policy: { rawRetentionDays: -1, maxDiskBytes: 10 }, now: NOW,
    }),
    (error) => error && error.code === 'RETENTION_POLICY_INVALID');
  assert.throws(
    () => planRetention({
      events, policy: { rawRetentionDays: 8 }, now: NOW,
    }),
    (error) => error && error.code === 'RETENTION_POLICY_INVALID');
  assert.throws(
    () => planRetention({
      events,
      policy: { rawRetentionDays: 8, maxDiskBytes: 10, surprise: true },
      now: NOW,
    }),
    (error) => error && error.code === 'RETENTION_POLICY_INVALID');
});

test('disk budget is reported but never forces deletion of retained raw', () => {
  const events = rawEvents();
  const plan = planRetention({
    events, policy: POLICY, now: NOW, currentBytes: 50 * 1024 * 1024,
  });
  assert.equal(plan.budget.overBudget, true);
  assert.equal(plan.budget.maxDiskBytes, POLICY.maxDiskBytes);
  // Only the folded+expired subset is ever queued, budget or not.
  assert.deepEqual(plan.purgeIds.sort(), ['e1', 'e2', 'e3']);
});

// --- SQLite adapter over a fixture shaped like the external plugin DB ---

async function makeFixtureDb(dir) {
  const { DatabaseSync } = await import('node:sqlite');
  const dbPath = path.join(dir, 'data.db');
  const db = new DatabaseSync(dbPath);
  // Mirror the real plugin DB (WAL sidecar present on this machine).
  db.exec('PRAGMA journal_mode=WAL');
  db.exec(`
    CREATE TABLE sessions (
      session_id TEXT PRIMARY KEY, parent_session_id TEXT,
      started_at TEXT, ended_at TEXT, est_cost_usd REAL);
    CREATE TABLE turns (
      id INTEGER PRIMARY KEY, session_id TEXT, created_at TEXT,
      input_tokens INTEGER, output_tokens INTEGER,
      cached_read_tokens INTEGER, cached_write_tokens INTEGER,
      reasoning_tokens INTEGER, latency_ms INTEGER);
    CREATE TABLE tool_calls (
      id INTEGER PRIMARY KEY, session_id TEXT, created_at TEXT,
      args_size_bytes INTEGER, result_size_bytes INTEGER,
      duration_ms INTEGER);
  `);
  const insS = db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?)');
  insS.run('root-1', null, '2026-12-01T09:00:00.000Z', null, 1.0);
  insS.run('child-1', 'root-1', '2026-12-01T10:00:00.000Z', null, 0.5);
  insS.run('recent-1', null, '2026-12-19T09:00:00.000Z', null, 2.0);
  const insT = db.prepare('INSERT INTO turns VALUES (?,?,?,?,?,?,?,?,?)');
  insT.run(1, 'root-1', '2026-12-01T10:00:00.000Z', 100, 50, 10, 5, 20, 1000);
  insT.run(2, 'child-1', '2026-12-01T11:00:00.000Z', 200, 80, 0, 0, 30, 2000);
  insT.run(3, 'child-1', '2026-12-02T09:00:00.000Z', 30, 20, 0, 0, 0, 500);
  insT.run(4, 'recent-1', '2026-12-19T09:00:00.000Z', 7, 3, 0, 0, 0, 100);
  const insC = db.prepare('INSERT INTO tool_calls VALUES (?,?,?,?,?,?)');
  insC.run(1, 'root-1', '2026-12-01T10:05:00.000Z', 40, 400, 120);
  insC.run(2, 'child-1', '2026-12-01T11:05:00.000Z', 10, 90, 300);
  insC.run(3, 'recent-1', '2026-12-19T09:05:00.000Z', 1, 2, 10);
  db.close();
  return dbPath;
}

test('sqlite dry-run writes nothing; apply folds, verifies, purges expired only', async () => {
  const dir = makeTempDir('telemetry-retention');
  try {
    const dbPath = await makeFixtureDb(dir);
    const dry = await planSqliteRetention({
      dbPath, policy: POLICY, now: NOW,
    });
    assert.equal(dry.configured, true);
    assert.deepEqual(
      [dry.counts.before.sessions, dry.counts.before.turns,
        dry.counts.before.toolCalls], [3, 4, 3]);
    assert.deepEqual(dry.purge.turnIds, [1, 2, 3]);
    assert.deepEqual(dry.purge.toolCallIds, [1, 2]);
    assert.equal(dry.verification.ok, true, JSON.stringify(dry.verification));

    const { DatabaseSync } = await import('node:sqlite');
    const probe = new DatabaseSync(dbPath, { readOnly: true });
    assert.equal(probe.prepare('SELECT COUNT(*) AS n FROM turns')
      .get().n, 4, 'dry-run must not delete');
    assert.equal(probe.prepare(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE name='telemetry_rollups_daily'",
    ).get().n, 0, 'dry-run must not create rollup tables');
    probe.close();

    const backupPath = path.join(dir, 'pre-retention.db');
    const applied = await applySqliteRetention({
      dbPath, policy: POLICY, now: NOW, backupPath,
    });
    assert.equal(applied.applied, true);
    assert.equal(applied.verification.ok, true);
    assert.deepEqual(applied.deleted, { turns: 3, toolCalls: 2 });
    assert.ok(fs.existsSync(backupPath), 'backup taken before purge');

    const after = new DatabaseSync(dbPath, { readOnly: true });
    assert.deepEqual(
      [after.prepare('SELECT COUNT(*) AS n FROM turns').get().n,
        after.prepare('SELECT COUNT(*) AS n FROM tool_calls').get().n,
        after.prepare('SELECT COUNT(*) AS n FROM sessions').get().n],
      [1, 1, 3]);
    const keptTurn = after.prepare('SELECT id, input_tokens FROM turns')
      .get();
    assert.equal(keptTurn.id, 4, 'retained raw turn untouched');
    assert.equal(keptTurn.input_tokens, 7);
    const costSum = after.prepare(
      'SELECT ROUND(SUM(est_cost_usd), 9) AS s FROM sessions').get().s;
    assert.equal(costSum, 3.5, 'sessions aggregate (cost) never purged');
    const rollups = after.prepare(
      'SELECT * FROM telemetry_rollups_daily ORDER BY day, root_session_id')
      .all();
    after.close();
    // Folded subset: input 100+200+30, output 50+80+20, tools 2 calls.
    const input = rollups.reduce((a, r) => a + r.input_tokens, 0);
    const output = rollups.reduce((a, r) => a + r.output_tokens, 0);
    const calls = rollups.reduce((a, r) => a + r.tool_calls_count, 0);
    const toolBytes = rollups.reduce((a, r) => a + r.tool_output_bytes, 0);
    assert.equal(input, 330);
    assert.equal(output, 150);
    assert.equal(calls, 2);
    assert.equal(toolBytes, 490);
    const toolDuration = rollups.reduce(
      (a, r) => a + (r.tool_duration_ms ?? 0), 0);
    assert.equal(toolDuration, 420);
    // Fully-folded sessions root-1 (1.0) + child-1 (0.5) cost preserved;
    // recent-1 cost stays only in the sessions aggregate.
    const cost = rollups.reduce((a, r) => a + (r.cost_amount ?? 0), 0);
    assert.equal(Math.round(cost * 1e9) / 1e9, 1.5);
    assert.ok(rollups.every((r) => r.cost_posture === 'estimated'
      || r.cost_amount === null));

    // Re-run is idempotent: nothing already folded is counted twice.
    const again = await applySqliteRetention({
      dbPath, policy: POLICY, now: NOW,
      backupPath: path.join(dir, 'pre-retention-2.db'),
    });
    assert.deepEqual(again.deleted, { turns: 0, toolCalls: 0 });
    const check = new DatabaseSync(dbPath, { readOnly: true });
    const input2 = check.prepare(
      'SELECT SUM(input_tokens) AS s FROM telemetry_rollups_daily')
      .get().s;
    check.close();
    assert.equal(input2, 330);
  } finally {
    cleanup(dir);
  }
});

test('sqlite apply without a policy deletes nothing and creates no tables', async () => {
  const dir = makeTempDir('telemetry-retention-nopolicy');
  try {
    const dbPath = await makeFixtureDb(dir);
    const report = await applySqliteRetention({
      dbPath, policy: undefined, now: NOW,
    });
    assert.equal(report.configured, false);
    assert.equal(report.applied, false);
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath, { readOnly: true });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM turns').get().n, 4);
    assert.equal(db.prepare(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE '%retention%' OR name='telemetry_rollups_daily'",
    ).get().n, 0);
    db.close();
  } finally {
    cleanup(dir);
  }
});

test('runner script: dry-run is read-only; apply reports before/after counts', async () => {
  const dir = makeTempDir('telemetry-retention-cli');
  try {
    const dbPath = await makeFixtureDb(dir);
    const script = fileURLToPath(
      new URL('../scripts/telemetry-retention.mjs', import.meta.url));
    const run = (args) => JSON.parse(execFileSync(
      process.execPath, [script, ...args], { encoding: 'utf8' }));
    const base = ['--db', dbPath, '--raw-days', '8',
      '--max-disk-bytes', String(1024 * 1024), '--now', NOW];
    const dry = run(base);
    assert.equal(dry.mode, 'dry-run');
    assert.equal(dry.counts.before.turns, 4);
    const applied = run([...base, '--apply',
      '--backup', path.join(dir, 'cli-backup.db')]);
    assert.equal(applied.mode, 'applied');
    assert.equal(applied.counts.before.turns, 4);
    assert.equal(applied.counts.after.turns, 1);
    assert.equal(applied.counts.after.toolCalls, 1);
    assert.equal(applied.verification.ok, true);
    // No policy flags at all -> safe no-op, nothing deleted.
    const noPolicy = run(['--db', dbPath, '--apply', '--now', NOW]);
    assert.equal(noPolicy.configured, false);
    assert.equal(noPolicy.counts.after.turns, 1);
  } finally {
    cleanup(dir);
  }
});
