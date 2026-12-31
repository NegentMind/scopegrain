// SPDX-License-Identifier: Apache-2.0
// Context wave (task 3fde81a8): documented defaults, visible ceiling/budget
// warnings (including when another warning already exists) and deterministic
// before/after measurement of the packet and the eager catalog index.
// Offline only: no host model, no tokenizer and no network are invoked.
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
  assembleContextPacket, COMPRESS_LOG_DEFAULT_MAX_ENTRIES,
  compressLogEntries, USABLE_BUDGET_DEFAULT_RATIO,
  USABLE_BUDGET_DEFAULT_RESERVE_TOKENS, usableTokenBudget,
} from '../src/core/context-packet.mjs';
import { loadLimits } from '../src/core/policy.mjs';
import { estimateJson, TOKEN_ESTIMATOR } from '../src/core/tokens.mjs';
import {
  compareContextCost, DEFAULT_INDEX_CEILING_TOKENS, INDEX_CEILING_TOKENS,
  measureCatalogIndex, measurePacket,
} from '../scripts/context-cost.mjs';
import { run } from '../src/cli.mjs';
import {
  bootstrappedMiniCtx, cleanup, fakeIO, writeFile,
} from './helpers.mjs';

function ctxWithWorkspace() {
  const { dir, ctx } = bootstrappedMiniCtx();
  const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
  applyPlan(dir, [ws.file]);
  return { dir, ctx };
}

// Fixture catalog with a growing advanced frontier: enough entries to make
// the unbounded full index exceed the declared ceiling while a bounded
// selection stays inside it with declared truncation.
function catalogFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-wave-catalog-'));
  const write = (rel, content) => {
    const abs = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  };
  const entries = [{
    kind: 'profile', id: 'core', tier: 'core',
    path: 'resources/core/profiles/core.json',
    description: 'Fixture profile with minimal/core/full presets.',
  }, {
    kind: 'skill', id: 'alpha', tier: 'core',
    path: 'resources/core/skills/alpha/SKILL.md', description: 'alpha',
  }];
  write('resources/core/skills/alpha/SKILL.md', '# alpha\n');
  const profile = {
    schemaVersion: 1, id: 'core', description: 'Fixture profile.',
    skills: ['alpha'], rules: [], references: [],
    activation: 'explicit', externalServices: [],
    selection: {
      profiles: {
        minimal: { resources: ['skill/alpha'] },
        core: { tiers: ['core'] },
        full: { tiers: ['core', 'advanced'] },
      },
    },
  };
  write('resources/core/profiles/core.json',
    JSON.stringify(profile, null, 2));
  for (let i = 0; i < 40; i += 1) {
    const id = `adv-${String(i).padStart(2, '0')}`;
    const rel = `resources/advanced/skills/${id}/SKILL.md`;
    write(rel, `# ${id}\n`);
    entries.push({
      kind: 'skill', id, tier: 'advanced', path: rel,
      description: `advanced fixture skill ${i} with a deliberately long `
        + 'description to grow the projected eager index deterministically',
    });
  }
  write('resources/manifest.json', JSON.stringify({
    schemaVersion: 1, version: '0.0.1', entries, aliases: [],
  }, null, 2));
  return root;
}

test('defaults are exported, documented and used by the pure helpers', () => {
  assert.equal(USABLE_BUDGET_DEFAULT_RESERVE_TOKENS, 2048);
  assert.equal(USABLE_BUDGET_DEFAULT_RATIO, 0.6);
  assert.equal(COMPRESS_LOG_DEFAULT_MAX_ENTRIES, 6);
  assert.equal(usableTokenBudget({ contextWindowTokens: 4000 }), 1171);
  assert.equal(usableTokenBudget({ contextWindowTokens: 4000 }), usableTokenBudget({
    contextWindowTokens: 4000,
    reserveTokens: USABLE_BUDGET_DEFAULT_RESERVE_TOKENS,
    ratio: USABLE_BUDGET_DEFAULT_RATIO,
  }));
  const entries = Array.from({ length: 7 }, (_, i) => ({ i }));
  const out = compressLogEntries(entries);
  assert.equal(out.entries.length, COMPRESS_LOG_DEFAULT_MAX_ENTRIES);
  assert.equal(out.compressed.maxEntries, COMPRESS_LOG_DEFAULT_MAX_ENTRIES);
  // The eager index default ceiling is the policy advisory ceiling, not a
  // second hard-coded number that can drift from operation limits.
  assert.equal(INDEX_CEILING_TOKENS, loadLimits().packetBudgetTokens);
  assert.equal(DEFAULT_INDEX_CEILING_TOKENS, 16000);
});

test('advisory ceiling warning is emitted even when another warning already exists', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    // Irreducible task title pushes the wire well over 16000 estTok; the
    // stale derived task doc supplies a second, unrelated warning.
    const task = createTask(ctx, {
      title: 'x'.repeat(80 * 1024), contract: 'c',
      authorContext: 'a', scope: [],
    });
    writeFile(dir, `.scopegrain/tasks/${task.id}.md`, '# stale projection\n');
    const out = await assembleContextPacket(ctx,
      { noVantadb: true, noStructure: true });
    assert.ok(out.warnings.some((w) => w.includes('task docs stale')),
      `expected the stale-doc warning, got ${JSON.stringify(out.warnings)}`);
    assert.ok(out.warnings.some((w) => w.includes('packetBudgetTokens')),
      `budget warning must not be suppressed by another warning, got `
        + JSON.stringify(out.warnings));
    assert.ok(out.tokenEstimate.wire.estimatedTokens > 16000);
    // Wire stays the honest self-inclusive figure including the new warning.
    assert.equal(out.tokenEstimate.wire.estimatedTokens,
      estimateJson(out).estimatedTokens);
  } finally { cleanup(dir); }
});

test('explicit and usable-window budgets warn visibly when still exceeded', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    createTask(ctx, {
      title: 'x'.repeat(80 * 1024), contract: 'c',
      authorContext: 'a', scope: [],
    });
    const explicit = await assembleContextPacket(ctx, {
      noVantadb: true, noStructure: true, tokenBudget: 1000,
    });
    assert.equal(explicit.budget.withinBudget, false);
    assert.ok(explicit.warnings.some((w) =>
      w.includes('exceeds requested budget=1000')), JSON.stringify(explicit.warnings));
    assert.equal(explicit.tokenEstimate.wire.estimatedTokens,
      estimateJson(explicit).estimatedTokens);

    const derived = await assembleContextPacket(ctx, {
      noVantadb: true, noStructure: true, contextWindowTokens: 4000,
    });
    assert.equal(derived.budget.derivedFromUsableContext, true);
    assert.equal(derived.budget.requestedTokens, 1171);
    assert.equal(derived.budget.withinBudget, false);
    assert.ok(derived.warnings.some((w) =>
      w.includes('exceeds usable-window budget=1171')),
    JSON.stringify(derived.warnings));

    const generous = await assembleContextPacket(ctx, {
      noVantadb: true, noStructure: true, tokenBudget: 10_000_000,
    });
    assert.equal(generous.budget.withinBudget, true);
    assert.ok(!generous.warnings.some((w) => w.includes('budget=')));
  } finally { cleanup(dir); }
});

test('CLI context surfaces the budget warning in its JSON output', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    createTask(ctx, {
      title: 'x'.repeat(80 * 1024), contract: 'c',
      authorContext: 'a', scope: [],
    });
    const io = fakeIO();
    assert.equal(await run(['context', '--project', dir, '--no-vantadb',
      '--no-structure', '--token-budget', '1'], io), 0);
    const packet = JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
    assert.equal(packet.budget.withinBudget, false);
    assert.ok(packet.warnings.some((w) =>
      w.includes('exceeds requested budget=1')), JSON.stringify(packet.warnings));
  } finally { cleanup(dir); }
});

test('packet before/after: deterministic fixture compression lowers measured cost', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const task = createTask(ctx, {
      title: 'Compression fixture', contract: 'c',
      authorContext: 'a', scope: [],
    });
    for (let i = 0; i < 12; i += 1) {
      appendWorklog(ctx, 'progress', {
        taskId: task.id, title: `entry-${i}`, summary: 's'.repeat(3000),
      });
    }
    const opts = { noVantadb: true, noStructure: true, tail: 12 };
    const plain = await assembleContextPacket(ctx, opts);
    const compressed = await assembleContextPacket(ctx,
      { ...opts, compress: true });
    assert.equal(plain.progress.compressed, undefined);
    assert.deepEqual(compressed.progress.compressed, {
      strategy: 'evenly-spaced-head-tail', read: 12, kept: 6, maxEntries: 6,
    });
    assert.match(compressed.progress.entries.at(-1).title, /entry-11/);
    const before = estimateJson(plain);
    const after = estimateJson(compressed);
    const delta = compareContextCost(before, after);
    assert.ok(delta.estimatedTokensDelta < 0,
      `compression must reduce estTok, got ${JSON.stringify(delta)}`);
    assert.ok(delta.bytesDelta < 0);
    assert.equal(before.estimator, TOKEN_ESTIMATOR);
    // Same fixture inputs, same measurement twice: deterministic A/B.
    const compressedAgain = await assembleContextPacket(ctx,
      { ...opts, compress: true });
    assert.deepEqual(compressedAgain.progress, compressed.progress);
    assert.deepEqual(compressedAgain.activity, compressed.activity);
    assert.deepEqual(compressedAgain.warnings, compressed.warnings);
    assert.deepEqual(compressedAgain.tokenEstimate.sections.progress,
      compressed.tokenEstimate.sections.progress);
  } finally { cleanup(dir); }
});

test('measurePacket reports recorded options, warnings and a before/after delta', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const task = createTask(ctx, {
      title: 'Measure fixture', contract: 'c', authorContext: 'a', scope: [],
    });
    for (let i = 0; i < 12; i += 1) {
      appendWorklog(ctx, 'progress', {
        taskId: task.id, title: `entry-${i}`, summary: 's'.repeat(3000),
      });
    }
    const before = await measurePacket({
      project: dir, tail: 12, compress: false, noStructure: true,
      contextWindowTokens: 100000, reserveTokens: 2048, budgetRatio: 0.6,
    });
    assert.equal(before.options.reserveTokens, 2048);
    assert.equal(before.options.budgetRatio, 0.6);
    assert.equal(before.options.contextWindowTokens, 100000);
    assert.equal(before.budget.derivedFromUsableContext, true);
    const after = await measurePacket({
      project: dir, tail: 12, compress: true, noStructure: true,
      contextWindowTokens: 100000, reserveTokens: 2048, budgetRatio: 0.6,
    });
    assert.equal(after.progress.compressed.read, 12);
    assert.equal(after.progress.compressed.kept, 6);
    assert.ok(after.estimatedTokens < before.estimatedTokens);
    const delta = compareContextCost(before, after);
    assert.ok(delta.estimatedTokensDelta < 0);

    const tight = await measurePacket({
      project: dir, tail: 12, tokenBudget: 1, noStructure: true,
    });
    assert.equal(tight.budget.withinBudget, false);
    assert.ok(tight.warnings.some((w) =>
      w.includes('exceeds requested budget=1')));
  } finally { cleanup(dir); }
});

test('eager catalog index before/after: unbounded exceeds ceiling, bounded trims', () => {
  const root = catalogFixture();
  try {
    const ceiling = 400;
    const before = measureCatalogIndex({
      installRoot: root, profiles: ['full'], budgetTokens: ceiling,
    });
    const row = before.profiles[0];
    assert.equal(row.profile, 'full');
    assert.equal(row.unbounded.overDefaultCeiling, true);
    assert.ok(row.unbounded.estimatedTokens > ceiling);
    assert.equal(row.bounded.truncated, true);
    assert.ok(row.bounded.entries < row.unbounded.entries);
    assert.equal(row.bounded.withinBudget, true);
    assert.ok(row.bounded.estimatedTokens <= ceiling);
    assert.ok(before.warnings.some((w) =>
      w.includes(`index exceeds default indexTokens=${ceiling}:`)),
    JSON.stringify(before.warnings));
    const delta = compareContextCost(row.unbounded, row.bounded);
    assert.ok(delta.estimatedTokensDelta < 0);
    assert.ok(delta.bytesDelta < 0);
    // Deterministic: same fixture/inputs, same report (duration is wall-clock).
    const again = measureCatalogIndex({
      installRoot: root, profiles: ['full'], budgetTokens: ceiling,
    });
    const withoutDuration = ({ durationMs, ...rest }) => rest;
    assert.deepEqual(withoutDuration(again), withoutDuration(before));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
