// SPDX-License-Identifier: Apache-2.0
// API malformed surfacing (BC-VI-006, API wave): worklog-derived malformed
// entries carry file+code, graph files surface combined malformed, and one
// invalid verify-store entry no longer tanks the whole verify section.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createApiServer } from '../src/api/server.mjs';
import { createGoal } from '../src/core/worklog.mjs';
import {
  applyAddCommand, MAX_COMMANDS,
} from '../src/core/verify-commands.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

const CONFIG_REL = '.scopegrain/config.json';

async function serve(dir) {
  const api = createApiServer({
    project: dir, config: CONFIG_REL, port: 0,
  });
  const bound = await api.listen();
  const base = `http://${api.host}:${bound.port}`;
  return {
    get: async (rel) => {
      const res = await fetch(`${base}${rel}`);
      return { status: res.status, body: await res.json() };
    },
    close: () => api.close(),
  };
}

test('memory and goals malformed entries carry file and code', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    createGoal(ctx, { title: 'Objective' });
    const logAbs = path.join(dir, '.scopegrain/memory/goals.jsonl');
    fs.appendFileSync(logAbs, '{not json\n', 'utf8');
    const mem = await srv.get('/api/memory?log=goals');
    assert.equal(mem.status, 200);
    assert.equal(mem.body.malformed.length, 1);
    assert.equal(mem.body.malformed[0].file, 'goals.jsonl');
    assert.equal(mem.body.malformed[0].code, 'MALFORMED');
    assert.match(mem.body.malformed[0].line, /not json/);
    const goals = await srv.get('/api/goals');
    assert.equal(goals.status, 200);
    assert.equal(goals.body.malformed.length, 1);
    assert.equal(goals.body.malformed[0].file, 'goals.jsonl');
    assert.equal(goals.body.malformed[0].code, 'MALFORMED');
    assert.equal(goals.body.goals.length, 1);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

test('graph files surface combined malformed from tasks, plans and goals', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    createGoal(ctx, { title: 'Objective' });
    const logAbs = path.join(dir, '.scopegrain/memory/goals.jsonl');
    fs.appendFileSync(logAbs, '{broken\n', 'utf8');
    const res = await srv.get('/api/graph/files');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.malformed));
    assert.ok(res.body.malformed.some(
      (m) => m.file === 'goals.jsonl' && m.code === 'MALFORMED'));
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

test('reports surface malformed filenames instead of dropping them', async () => {
  const { dir } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    const reportsDir = path.join(dir, '.scopegrain/reports');
    fs.mkdirSync(reportsDir, { recursive: true });
    fs.writeFileSync(path.join(reportsDir,
      '2026-01-01T00-00-00-000Z-status.json'), '{}');
    fs.writeFileSync(path.join(reportsDir, 'bad name-status.json'), '{}');
    const res = await srv.get('/api/reports');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.reports,
      ['2026-01-01T00-00-00-000Z-status.json']);
    assert.equal(res.body.malformed.length, 1);
    assert.equal(res.body.malformed[0].file, 'bad name-status.json');
    assert.equal(res.body.malformed[0].error.code, 'MALFORMED_NAME');
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

test('graph files surface malformed from tasks, plans and goals by origin', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    createGoal(ctx, { title: 'Objective' });
    const goalsLog = path.join(dir, '.scopegrain/memory/goals.jsonl');
    fs.appendFileSync(goalsLog, '{broken\n', 'utf8');
    const taskFile = `${crypto.randomUUID()}.json`;
    fs.writeFileSync(path.join(dir, '.scopegrain/tasks', taskFile), '{bad');
    fs.writeFileSync(path.join(dir, '.scopegrain/plans/bad-plan.json'), '{bad');
    const res = await srv.get('/api/graph/files');
    assert.equal(res.status, 200);
    const files = res.body.malformed.map((m) => m.file);
    assert.ok(files.includes(taskFile), 'task malformed surfaced');
    assert.ok(files.includes('bad-plan.json'), 'plan malformed surfaced');
    assert.ok(files.includes('goals.jsonl'), 'goal malformed surfaced');
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

test('verify salvage surfaces envelope violations, duplicates and unparseable stores', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    applyAddCommand(ctx, { command: 'node scripts/check.mjs' });
    const storeAbs = path.join(dir, '.scopegrain/state/verify-commands.json');
    const doc = JSON.parse(fs.readFileSync(storeAbs, 'utf8'));
    const valid = doc.commands[0];
    // Envelope violation + duplicate id + one invalid entry.
    doc.schemaVersion = 2;
    doc.extraKey = true;
    doc.commands.push({ ...valid }, { bogus: true });
    fs.writeFileSync(storeAbs, JSON.stringify(doc, null, 2) + '\n');
    const res = await srv.get('/api/verify');
    assert.equal(res.status, 200);
    assert.equal(res.body.commands.length, 1);
    assert.ok(res.body.malformed.length >= 3,
      `envelope+duplicate+bogus surfaced (${res.body.malformed.length})`);
    assert.ok(res.body.malformed.some(
      (m) => m.error.message.includes('envelope invalid')));
    // Whole-file corruption: no commands, one malformed entry, still 200.
    fs.writeFileSync(storeAbs, '{corrupt');
    const res2 = await srv.get('/api/verify');
    assert.equal(res2.status, 200);
    assert.equal(res2.body.commands.length, 0);
    assert.equal(res2.body.malformed.length, 1);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

// 366 (3): the salvage path caps its page at the core MAX_COMMANDS
// (shared constant, not the 500 list limit and not a hardcoded 128 in
// queries), flags truncation, and names the cap in the envelope issue.
test('verify salvage caps at MAX_COMMANDS from the core (366)', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    assert.equal(MAX_COMMANDS, 128);
    for (let i = 0; i < MAX_COMMANDS; i++) {
      applyAddCommand(ctx, { command: `node scripts/check${i}.mjs` });
    }
    // Two more valid records (identity derives from argv+cwd): mint them
    // in a throwaway ctx, since applyAddCommand rightly refuses >MAX.
    const extra = bootstrappedMiniCtx();
    const extraRecords = [`node scripts/extra${MAX_COMMANDS}.mjs`,
      `node scripts/extra${MAX_COMMANDS + 1}.mjs`]
      .map((command) => applyAddCommand(extra.ctx, { command }).record);
    cleanup(extra.dir);
    const storeAbs = path.join(dir, '.scopegrain/state/verify-commands.json');
    const doc = JSON.parse(fs.readFileSync(storeAbs, 'utf8'));
    doc.commands.push(...extraRecords);
    fs.writeFileSync(storeAbs, JSON.stringify(doc, null, 2) + '\n');
    const res = await srv.get('/api/verify');
    assert.equal(res.status, 200);
    assert.equal(res.body.commands.length, MAX_COMMANDS);
    assert.equal(res.body.truncated, true);
    assert.ok(res.body.malformed.some(
      (m) => m.error?.message?.includes(
        `commands exceeds ${MAX_COMMANDS} entries`)),
    'envelope issue names the shared MAX_COMMANDS cap');
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

// 366 (4): goal malformed entries in the graph payload carry an additive
// origin marker so the viewer need not couple to the 'goals.jsonl' literal.
test('graph files mark goal malformed with origin (366)', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    createGoal(ctx, { title: 'Objective' });
    const logAbs = path.join(dir, '.scopegrain/memory/goals.jsonl');
    fs.appendFileSync(logAbs, '{broken-origin\n', 'utf8');
    const res = await srv.get('/api/graph/files');
    assert.equal(res.status, 200);
    const goalEntries = res.body.malformed
      .filter((m) => m.file === 'goals.jsonl');
    assert.ok(goalEntries.length >= 1, 'goal malformed surfaced');
    assert.ok(goalEntries.every((m) => m.origin === 'goals'),
      'every goal entry carries origin=goals');
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

test('reports surface non-regular status entries; non-status json is foreign, not malformed', async () => {
  const { dir } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    const reportsDir = path.join(dir, '.scopegrain/reports');
    fs.mkdirSync(path.join(reportsDir, '2026-01-02T00-00-00-000Z-status.json'),
      { recursive: true });
    fs.writeFileSync(path.join(reportsDir, 'bad.json'), '{}');
    fs.writeFileSync(path.join(reportsDir,
      '2026-01-01T00-00-00-000Z-status.json'), '{}');
    const res = await srv.get('/api/reports');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.reports,
      ['2026-01-01T00-00-00-000Z-status.json']);
    assert.ok(res.body.malformed.some(
      (m) => m.file === '2026-01-02T00-00-00-000Z-status.json'
        && m.error.code === 'INVALID_PATH'));
    // Non-status .json co-residents (artifact UUIDs, evidence dumps) are
    // foreign noise counted in foreignCount, never malformed noise.
    assert.equal(res.body.foreignCount, 1);
    assert.ok(!res.body.malformed.some((m) => m.file === 'bad.json'));
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

test('reports list only valid snapshots: foreign artifacts counted, corrupt snapshot malformed', async () => {
  const { dir } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    const reportsDir = path.join(dir, '.scopegrain/reports');
    fs.mkdirSync(reportsDir, { recursive: true });
    // Valid snapshot.
    fs.writeFileSync(path.join(reportsDir,
      '2026-01-01T00-00-00-000Z-status.json'), '{"ok":true}\n');
    // Foreign co-residents: artifact UUID, dated evidence dump, stray log.
    fs.writeFileSync(path.join(reportsDir,
      '046b2bb2-74b4-42b0-bed8-444f7f5e8ca8.json'), '{"kind":"report"}\n');
    fs.writeFileSync(path.join(reportsDir,
      '2026-11-26-doctor-reconcile.json'), '{"evidence":true}\n');
    fs.writeFileSync(path.join(reportsDir, 'run.log'), 'noise\n');
    // Corrupt snapshot: valid name, unreadable JSON.
    fs.writeFileSync(path.join(reportsDir,
      '2026-01-03T00-00-00-000Z-status.json'), '{corrupt\n');
    const res = await srv.get('/api/reports');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.reports,
      ['2026-01-01T00-00-00-000Z-status.json']);
    // Two foreign .json files; the .log is outside the .json scan.
    assert.equal(res.body.foreignCount, 2);
    assert.equal(res.body.malformed.length, 1);
    assert.equal(res.body.malformed[0].file,
      '2026-01-03T00-00-00-000Z-status.json');
    assert.equal(res.body.malformed[0].error.code, 'MALFORMED_JSON');
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

// 714: verify validation messages embed hand-edited record data verbatim
// (unknown keys at verify-commands.mjs, argv/exe/cwd in its other
// boundaries) and malformedDetail renders error.message as a suffix, so
// the API must run that message through the 446 secret-pattern catalog
// before it leaves the server. Secret-shaped keys/tokens are replaced by
// the neutral marker; a normal message in the same payload is verbatim.
test('verify salvage redacts secret-shaped error.message, keeps normal messages (714)', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    applyAddCommand(ctx, { command: 'node scripts/check.mjs' });
    const storeAbs = path.join(dir, '.scopegrain/state/verify-commands.json');
    const doc = JSON.parse(fs.readFileSync(storeAbs, 'utf8'));
    const assignment = 'password=Abcd1234Efgh5678';
    const token = `ghp_${'A'.repeat(36)}`;
    doc.commands.push(
      { [assignment]: true },
      { [token]: true },
      { bogus: true },
    );
    fs.writeFileSync(storeAbs, JSON.stringify(doc, null, 2) + '\n');
    const res = await srv.get('/api/verify');
    assert.equal(res.status, 200);
    assert.equal(res.body.commands.length, 1);
    const serialized = JSON.stringify(res.body.malformed);
    assert.ok(!serialized.includes(assignment),
      'assignment-shaped secret must not reach the payload verbatim');
    assert.ok(!serialized.includes(token),
      'token-shaped secret must not reach the payload verbatim');
    assert.ok(res.body.malformed.some(
      (m) => m.error?.message?.includes('[redacted]')),
    'secret-shaped message carries the neutral marker instead');
    // Zero shape change: same error object, only the message content.
    const redacted = res.body.malformed.find(
      (m) => m.error?.message?.includes('[redacted]'));
    assert.ok(redacted);
    assert.equal(typeof redacted.error.code, 'string');
    assert.equal(typeof redacted.error.message, 'string');
    // Normal messages in the same payload survive verbatim.
    assert.ok(res.body.malformed.some(
      (m) => m.error?.message?.includes("unknown key 'bogus'")),
    'normal message preserved verbatim');
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

test('one invalid verify entry surfaces as malformed and valid commands survive', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    applyAddCommand(ctx, { command: 'node scripts/check.mjs' });
    const storeAbs = path.join(dir, '.scopegrain/state/verify-commands.json');
    const doc = JSON.parse(fs.readFileSync(storeAbs, 'utf8'));
    doc.commands.push({ bogus: true });
    fs.writeFileSync(storeAbs, JSON.stringify(doc, null, 2) + '\n');
    const res = await srv.get('/api/verify');
    assert.equal(res.status, 200);
    assert.equal(res.body.commands.length, 1);
    assert.equal(res.body.commands[0].argv.join(' '), 'node scripts/check.mjs');
    assert.equal(res.body.malformed.length, 1);
    assert.equal(res.body.malformed[0].file,
      '.scopegrain/state/verify-commands.json');
    assert.ok(res.body.malformed[0].error.code);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});
