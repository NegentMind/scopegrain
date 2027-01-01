// SPDX-License-Identifier: Apache-2.0
// Performance regressions (task c358c131, context hot path wave):
// - the stat-only structure walk lstats each file once and checks each
//   directory segment once per scan (no per-file symlink-chain lstat)
// - readStructureIndex memoizes the parsed document under its stat
//   signature and re-reads after a rewrite or explicit invalidation
// - the context packet does not re-open task records during readiness
// - the context packet reuses one authenticated workspace binding
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { assembleContextPacket } from '../src/core/context-packet.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { resetTaskIndex } from '../src/core/task-registry.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  forgetStructureIndex, readStructureIndex, scanStructure,
  structureIndexRel, writeStructureIndex,
} from '../src/discovery/structure.mjs';
import { assessment } from './methodology-fixtures.mjs';
import {
  DEFAULT_ANSWERS, bootstrappedMiniCtx, cleanup, makeTempDir, writeFile,
} from './helpers.mjs';

function withLstatCounter(fn) {
  const lstat = fs.lstatSync;
  let calls = 0;
  fs.lstatSync = function (...args) {
    calls += 1;
    return lstat.apply(this, args);
  };
  try {
    const result = fn();
    return { result, calls };
  } finally {
    fs.lstatSync = lstat;
  }
}

test('P-03: statOnly scan lstats each file once per scan', () => {
  const dir = makeTempDir('perf-scan');
  try {
    for (let i = 0; i < 40; i += 1) {
      writeFile(dir, `a/b/c/d/f${i}.txt`, `content ${i}\n`);
    }
    const deepDirs = 4;
    const files = 40;
    const { result, calls } = withLstatCounter(
      () => scanStructure(dir, { statOnly: true }));
    assert.equal(result.totals.files, files);
    // Each file is lstatted once for its fingerprint stat; each directory
    // is checked at most twice (chain leaf + directory check) and the root
    // chain is validated once per scan. A per-file chain walk multiplies
    // the depth (files * 5+ segments) and blows this bound.
    const bound = files + deepDirs * 3 + 40;
    assert.ok(calls <= bound,
      `expected <= ${bound} lstat calls, got ${calls}`);
    // Correctness: a changed tree changes the fingerprint.
    writeFile(dir, `a/b/c/d/f0.txt`, 'changed content with new size\n');
    const second = scanStructure(dir, { statOnly: true });
    assert.notEqual(second.fingerprint, result.fingerprint);
  } finally {
    cleanup(dir);
  }
});

test('P-03: readStructureIndex memoizes by stat signature and re-reads after change', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    forgetStructureIndex();
    const makeIndex = (fingerprint) => ({
      schemaVersion: 1,
      fingerprint,
      generatedAt: '2027-01-01T00:00:00.000Z',
      totals: { files: 0, bytes: 0, lines: 0 },
      languages: {},
      filesTruncated: false,
      graph: { languages: {}, unresolvedLanguages: [] },
    });
    writeStructureIndex(ctx, makeIndex('a'.repeat(64)));
    const indexAbs = path.join(dir, ...structureIndexRel(ctx).split('/'));
    const open = fs.openSync;
    let opens = 0;
    fs.openSync = function (target, ...args) {
      if (path.resolve(String(target)) === path.resolve(indexAbs)) opens += 1;
      return open.call(this, target, ...args);
    };
    let first;
    let second;
    let rewritten;
    try {
      first = readStructureIndex(ctx);
      second = readStructureIndex(ctx);
      assert.equal(opens, 1, 'second read must come from the process memo');
      assert.equal(second, first);
      const changed = makeIndex('b'.repeat(64));
      // Different size guarantees a new stat signature even on
      // coarse-mtime filesystems.
      fs.writeFileSync(indexAbs, JSON.stringify(changed, null, 2) + '\n');
      rewritten = readStructureIndex(ctx);
    } finally { fs.openSync = open; }
    assert.equal(opens, 2, 'rewritten index must be re-read');
    assert.equal(first.fingerprint, 'a'.repeat(64));
    assert.equal(rewritten.fingerprint, 'b'.repeat(64));
    // Explicit invalidation always drops the memo.
    forgetStructureIndex();
    const afterForget = readStructureIndex(ctx);
    assert.equal(afterForget.fingerprint, 'b'.repeat(64));
    // A vanished index returns null and cannot be served from the memo.
    fs.rmSync(indexAbs);
    assert.equal(readStructureIndex(ctx), null);
    assert.equal(readStructureIndex(ctx), null);
  } finally {
    forgetStructureIndex();
    cleanup(dir);
  }
});

test('P-03: context readiness does not re-open candidate task records', async () => {
  const answers = {
    ...DEFAULT_ANSWERS, hosts: ['claude'], methodology: 'organic-sdd',
  };
  const { dir, ctx } = bootstrappedMiniCtx(answers);
  try {
    const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
    applyPlan(dir, [ws.file]);
    const tasks = [];
    for (let i = 0; i < 4; i += 1) {
      tasks.push(createTask(ctx, {
        title: `Light ${i}`, contract: 'C', authorContext: 'a',
        scope: ['src/a'], methodology: assessment(), type: 'feature',
      }));
    }
    resetTaskIndex();
    const targets = new Set(tasks.map((t) => `${t.id.toLowerCase()}.json`));
    const open = fs.openSync;
    const opens = new Map();
    fs.openSync = function (target, ...args) {
      const name = path.basename(String(target)).toLowerCase();
      if (targets.has(name)) opens.set(name, (opens.get(name) ?? 0) + 1);
      return open.call(this, target, ...args);
    };
    let packet;
    try {
      packet = await assembleContextPacket(ctx, {
        noVantadb: true, noStructure: true,
      });
    } finally { fs.openSync = open; }
    assert.equal(packet.tasks.ready.length, tasks.length);
    for (const t of tasks) {
      assert.equal(opens.get(`${t.id.toLowerCase()}.json`), 1,
        `task ${t.id} opened more than once during readiness`);
    }
  } finally {
    cleanup(dir);
  }
});

test('P-03: context reuses one workspace binding for journal and savepoint', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
    applyPlan(dir, [ws.file]);
    const workspaceAbs = path.resolve(
      path.join(dir, '.scopegrain', 'state', 'workspace.json'));
    const open = fs.openSync;
    let opens = 0;
    fs.openSync = function (target, ...args) {
      if (path.resolve(String(target)) === workspaceAbs) opens += 1;
      return open.call(this, target, ...args);
    };
    let packet;
    try {
      packet = await assembleContextPacket(ctx, {
        noVantadb: true, noStructure: true,
      });
    } finally { fs.openSync = open; }
    assert.equal(packet.workspace.areas, 1);
    assert.equal(packet.workspace.revision, 0);
    // One descriptor read for the workspace section, one for the
    // authenticated binding and at most one journal revalidation; a second
    // bindWorkspace for the savepoint section would add another read.
    assert.ok(opens <= 3,
      `expected <= 3 workspace descriptor opens, got ${opens}`);
  } finally {
    cleanup(dir);
  }
});
