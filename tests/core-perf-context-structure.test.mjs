// SPDX-License-Identifier: Apache-2.0
// Performance regressions (tasks c358c131 / d1a15851 / d9456274):
// single-lstat task listings, bounded session parsing, default structure
// status debounce, single-pass journal integrity verification and
// incremental packet trim accounting.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { assembleContextPacket } from '../src/core/context-packet.mjs';
import { createTask, listTasks } from '../src/core/tasks.mjs';
import { resetTaskIndex } from '../src/core/task-registry.mjs';
import {
  prepareSession, sessionFileAbs,
} from '../src/core/sessions.mjs';
import { appendWorklog, createGoal } from '../src/core/worklog.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { bindWorkspace } from '../src/core/workspaces.mjs';
import { applyJournaledCreation } from '../src/core/journal.mjs';
import {
  createJournalCheckpoint, verifyJournalIntegrity,
} from '../src/core/integrity/checkpoints.mjs';
import { validateSessionShape } from '../src/core/sessions.mjs';
import {
  VALID_ANSWERS, bootstrappedMiniCtx, cleanup, makeTempDir, writeJson,
} from './helpers.mjs';

function journalFixture() {
  const dir = makeTempDir('perf-journal');
  const answers = { ...VALID_ANSWERS, paths: { ...VALID_ANSWERS.paths } };
  writeJson(dir, '.scopegrain/config.json', createConfig(dir, answers, {}));
  const ctx = resolveContext({ project: dir, config: '.scopegrain/config.json' });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(dir, [prepared.file]);
  const [a] = prepared.workspace.areas.map((area) => area.id);
  return {
    dir, ctx, a,
    bound: bindWorkspace(ctx, { areaIds: [a] }),
    journal: path.join(dir, '.scopegrain', 'state', 'journal'),
  };
}

function change(areaIds, rel, content = 'content') {
  return { sourceKind: 'task', recordId: rel.replace(/\W/g, '-'),
    sourceRevision: 0, areaIds, file: { rel, content } };
}

test('P-04: listTasks lstats each task file once', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const lstat = fs.lstatSync;
  try {
    for (let i = 0; i < 4; i += 1) {
      createTask(ctx, {
        title: `T${i}`, contract: 'C', authorContext: 'a', scope: [],
      });
    }
    resetTaskIndex();
    const taskDir = path.join(dir, '.scopegrain', 'tasks');
    const counts = new Map();
    fs.lstatSync = function (target, ...args) {
      const name = path.basename(String(target));
      if (String(target).startsWith(taskDir) && name.endsWith('.json')) {
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
      return lstat.call(this, target, ...args);
    };
    try {
      const listed = listTasks(ctx);
      assert.equal(listed.tasks.length, 4);
    } finally { fs.lstatSync = lstat; }
    assert.equal(counts.size, 4);
    for (const [name, n] of counts) assert.equal(n, 1, name);
  } finally { fs.lstatSync = lstat; cleanup(dir); }
});

test('P-12: context parses only the three newest session records', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const open = fs.openSync;
  try {
    const task = createTask(ctx, {
      title: 'T', contract: 'C', authorContext: 'a', scope: [],
    });
    const ids = [];
    for (let i = 0; i < 5; i += 1) {
      const prepared = prepareSession(ctx, { taskId: task.id, limit: 5 });
      applyPlan(dir, preflightPlan(dir, [prepared.file]));
      ids.push(prepared.session.id);
    }
    assert.equal(ids.length, 5);
    // Rewrite nothing: give each session file a distinct mtime, newest last.
    const base = Date.now() / 1000 - 10_000;
    ids.forEach((id, i) => {
      const file = sessionFileAbs(ctx, id);
      const t = base + i * 500;
      fs.utimesSync(file, t, t);
    });
    const newest = ids.slice(2).reverse(); // ids[4] newest ... ids[2]
    const sessionDir = path.join(dir, '.scopegrain', 'state', 'sessions');
    const opened = [];
    fs.openSync = function (target, flags, ...args) {
      const normalized = String(target).replace(/\\/g, '/');
      if (normalized.startsWith(`${sessionDir.replace(/\\/g, '/')}/`)
          && normalized.endsWith('.json')) {
        opened.push(path.basename(normalized, '.json'));
      }
      return open.call(this, target, flags, ...args);
    };
    let packet;
    try {
      packet = await assembleContextPacket(ctx, {
        noVantadb: true, noStructure: true,
      });
    } finally { fs.openSync = open; }
    assert.ok(opened.length <= 3,
      `expected <=3 session parses, got ${opened.length}`);
    assert.equal(packet.sessions.length, 3);
    for (const id of newest) {
      const file = sessionFileAbs(ctx, id);
      // valid session shape is what getSession would have accepted
      assert.ok(validateSessionShape(JSON.parse(fs.readFileSync(file, 'utf8'))));
      assert.ok(packet.sessions.some((s) => s.id === id), id);
    }
  } finally { fs.openSync = open; cleanup(dir); }
});

test('P-03: context enables the bounded structure status debounce by default', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const first = await assembleContextPacket(ctx, { noVantadb: true });
    assert.equal(typeof first.structure.stale, 'boolean');
    const cacheRel = '.scopegrain/state/cache/structure-status.json';
    assert.ok(fs.existsSync(path.join(dir, ...cacheRel.split('/'))));
    const second = await assembleContextPacket(ctx, { noVantadb: true });
    assert.equal(second.structure.cached, true);
    const disabled = await assembleContextPacket(ctx, {
      noVantadb: true, structureDebounceMs: 0,
    });
    assert.equal(disabled.structure.cached, undefined);
  } finally { cleanup(dir); }
});

test('P-06: adapting a large worklog tail does not reserialize per pop', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const stringify = JSON.stringify;
  try {
    createGoal(ctx, { title: 'g', status: 'open' });
    const task = createTask(ctx, {
      title: 'T', contract: 'C', authorContext: 'a', scope: [],
    });
    for (let i = 0; i < 120; i += 1) {
      appendWorklog(ctx, 'progress', {
        taskId: task.id, title: `entry-${i}`, summary: 's'.repeat(400),
      });
    }
    let fullSerializations = 0;
    JSON.stringify = function (...args) {
      const out = stringify.apply(this, args);
      if (typeof out === 'string' && out.length > 5000) {
        fullSerializations += 1;
      }
      return out;
    };
    let packet;
    try {
      packet = await assembleContextPacket(ctx, { noVantadb: true,
        noStructure: true, tail: 120, tokenBudget: 1000 });
    } finally { JSON.stringify = stringify; }
    assert.equal(packet.progress.droppedForBudget, true);
    assert.ok(packet.progress.entries.length >= 1);
    assert.ok(fullSerializations < 20,
      `expected incremental trim, got ${fullSerializations} full serializations`);
  } finally { JSON.stringify = stringify; cleanup(dir); }
});

test('P-08: verifyJournalIntegrity reads each persisted intent once', () => {
  const f = journalFixture();
  const open = fs.openSync;
  try {
    for (let i = 0; i < 4; i += 1) {
      const r = applyJournaledCreation(f.bound,
        [change([f.a], `records/r${i}`, `c${i}`)]);
      assert.equal(r.status, 'committed');
    }
    createJournalCheckpoint(f.bound);
    applyJournaledCreation(f.bound, [change([f.a], 'records/r5', 'c5')]);
    const counts = new Map();
    fs.openSync = function (target, flags, ...args) {
      const normalized = String(target).replace(/\\/g, '/');
      if (normalized.endsWith('/intent.json')) {
        counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
      }
      return open.call(this, target, flags, ...args);
    };
    let result;
    try { result = verifyJournalIntegrity(f.bound); }
    finally { fs.openSync = open; }
    assert.equal(result.ok, true);
    assert.equal(result.signed, true);
    assert.equal(result.checks.find((c) => c.name === 'event-chain').ok, true);
    assert.equal(result.checks.find((c) => c.name === 'checkpoint-anchor').ok, true);
    assert.ok(counts.size >= 5);
    for (const [file, n] of counts) assert.equal(n, 1, file);
  } finally { fs.openSync = open; cleanup(f.dir); }
});
