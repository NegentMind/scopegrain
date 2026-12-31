// SPDX-License-Identifier: Apache-2.0
// Feynman wave: usable context budget, opt-in worklog compression,
// reproducible context-cost measurement and project namespace isolation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { appendWorklog } from '../src/core/worklog.mjs';
import {
  assembleContextPacket, compressLogEntries, usableTokenBudget,
} from '../src/core/context-packet.mjs';
import { estimateJson } from '../src/core/tokens.mjs';
import {
  compareContextCost, measureCatalogIndex, measurePacket,
} from '../scripts/context-cost.mjs';
import { projectL1Namespace } from '../src/integrations/vantadb-runtime.mjs';
import { projectionProjectHash } from '../src/integrations/vantadb.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

function ctxWithWorkspace() {
  const { dir, ctx } = bootstrappedMiniCtx();
  const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
  applyPlan(dir, [ws.file]);
  return { dir, ctx };
}

test('usableTokenBudget reserves overhead first and fails closed on bad input', () => {
  assert.equal(usableTokenBudget({
    contextWindowTokens: 8000, reserveTokens: 2000, ratio: 0.5,
  }), 3000);
  assert.equal(usableTokenBudget({
    contextWindowTokens: 8000, reserveTokens: 2048, ratio: 0.6,
  }), 3571);
  for (const bad of [
    {},
    { contextWindowTokens: 0 },
    { contextWindowTokens: 1000, reserveTokens: 1000 },
    { contextWindowTokens: 1000, reserveTokens: -1 },
    { contextWindowTokens: 1000, ratio: 0 },
    { contextWindowTokens: 1000, ratio: 1.5 },
  ]) {
    assert.throws(() => usableTokenBudget(bad),
      (e) => e.code === 'INVALID_ARGS');
  }
});

test('packet derives its budget from a declared context window; explicit budget wins', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const derived = await assembleContextPacket(ctx, {
      noVantadb: true, contextWindowTokens: 4000,
    });
    assert.equal(derived.budget.requestedTokens, 1171);
    assert.equal(derived.budget.derivedFromUsableContext, true);
    assert.deepEqual(derived.budget.usableContext, {
      contextWindowTokens: 4000, reserveTokens: 2048, ratio: 0.6,
      usableTokens: 1171,
    });
    const explicit = await assembleContextPacket(ctx, {
      noVantadb: true, contextWindowTokens: 4000, tokenBudget: 100000,
    });
    assert.equal(explicit.budget.requestedTokens, 100000);
    assert.equal(explicit.budget.derivedFromUsableContext, false);
    assert.equal(explicit.budget.usableContext.usableTokens, 1171);
  } finally { cleanup(dir); }
});

test('compressLogEntries keeps head/tail and declares every drop', () => {
  const entries = Array.from({ length: 20 }, (_, i) => ({ i }));
  const out = compressLogEntries(entries, 6);
  assert.equal(out.entries.length, 6);
  assert.equal(out.entries[0].i, 0);
  assert.equal(out.entries.at(-1).i, 19);
  assert.deepEqual(out.compressed, {
    strategy: 'evenly-spaced-head-tail',
    read: 20, kept: 6, maxEntries: 6,
  });
  const small = compressLogEntries([{ i: 1 }, { i: 2 }], 6);
  assert.equal(small.compressed, null);
  assert.equal(small.entries.length, 2);
  assert.throws(() => compressLogEntries(entries, 1),
    (e) => e.code === 'INVALID_ARGS');
});

test('opt-in packet compression lowers tokens and keeps the latest entry', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const task = createTask(ctx, {
      title: 'Compression task', contract: 'C', authorContext: 'a', scope: [],
    });
    for (let i = 0; i < 12; i += 1) {
      appendWorklog(ctx, 'progress', {
        taskId: task.id, title: `entry-${i}`, summary: 's'.repeat(3000),
      });
    }
    const plain = await assembleContextPacket(ctx,
      { noVantadb: true, tail: 12 });
    const compressed = await assembleContextPacket(ctx,
      { noVantadb: true, tail: 12, compress: true });
    assert.ok(estimateJson(compressed).estimatedTokens
      < estimateJson(plain).estimatedTokens);
    assert.equal(plain.progress.compressed, undefined);
    assert.deepEqual(compressed.progress.compressed, {
      strategy: 'evenly-spaced-head-tail',
      read: 12, kept: 6, maxEntries: 6,
    });
    assert.equal(compressed.progress.entries.at(-1).title,
      plain.progress.entries.at(-1).title);
    assert.match(compressed.progress.entries.at(-1).title, /entry-11/);
  } finally { cleanup(dir); }
});

test('context-cost measures packet/index and compares before/after', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-cost-catalog-'));
  try {
    const write = (rel, content) => {
      const abs = path.join(root, ...rel.split('/'));
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
    };
    const profile = {
      schemaVersion: 1, id: 'core', description: 'Fixture profile.',
      skills: ['alpha'], rules: [], references: [],
      activation: 'explicit', externalServices: [],
      selection: {
        profiles: {
          minimal: { resources: ['skill/alpha'] },
          core: { tiers: ['core'] },
        },
      },
    };
    write('resources/core/profiles/core.json',
      JSON.stringify(profile, null, 2));
    write('resources/core/skills/alpha/SKILL.md', '# alpha\n');
    write('resources/manifest.json', JSON.stringify({
      schemaVersion: 1,
      version: '0.0.1',
      entries: [{
        kind: 'profile', id: 'core', tier: 'core',
        path: 'resources/core/profiles/core.json',
        description: 'Fixture profile.',
      }, {
        kind: 'skill', id: 'alpha', tier: 'core',
        path: 'resources/core/skills/alpha/SKILL.md',
        description: 'alpha',
      }],
      aliases: [],
    }, null, 2));
    const index = measureCatalogIndex({
      installRoot: root, profiles: ['minimal', 'core'], budgetTokens: 1,
    });
    assert.equal(index.estimator, 'utf8-bytes/4');
    assert.equal(index.profiles.length, 2);
    for (const row of index.profiles) {
      assert.equal(row.unbounded.overDefaultCeiling, true);
      assert.equal(row.bounded.withinBudget, false);
    }
    const delta = compareContextCost(
      { bytes: 1000, estimatedTokens: 250 },
      { bytes: 500, estimatedTokens: 125 });
    assert.deepEqual(delta, {
      bytesDelta: -500, bytesPercent: -50,
      estimatedTokensDelta: -125, estimatedTokensPercent: -50,
    });
    assert.equal(compareContextCost(null, {}), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('measurePacket measures the fixture with the declared estimator', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const report = await measurePacket({ project: ctx.projectRoot });
    assert.equal(report.estimator, 'utf8-bytes/4');
    assert.ok(report.bytes > 0 && report.estimatedTokens > 0);
    assert.equal(report.options.noVantadb, true);
    assert.equal(typeof report.durationMs, 'number');
    assert.ok(report.sections && typeof report.sections === 'object');
  } finally { cleanup(dir); }
});

test('project memory namespace isolates projects and ignores area fragmentation', () => {
  const a = {
    workspaceId: '11111111-1111-4111-8111-111111111111',
    projectId: '22222222-2222-4222-8222-222222222222',
    repositoryId: '33333333-3333-4333-8333-333333333333',
    areaIds: ['44444444-4444-4444-8444-444444444444'],
  };
  const b = { ...a, projectId: '55555555-5555-4555-8555-555555555555' };
  const aWithoutAreas = { ...a, areaIds: [] };
  const nsA = projectL1Namespace(a);
  const nsB = projectL1Namespace(b);
  assert.match(nsA, /^l1\/sg-[0-9a-f]{16}$/);
  assert.notEqual(nsA, nsB);
  assert.equal(nsA, projectL1Namespace(aWithoutAreas));
  assert.equal(projectionProjectHash(a), projectionProjectHash(aWithoutAreas));
});
