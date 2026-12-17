// SPDX-License-Identifier: Apache-2.0
// goal update: the measurement fields (metrics, successMetrics,
// guardrails) move on an existing goal under a revision CAS while every
// other stored field stays intact. The CLI and the MCP tool both delegate
// to the same core verb.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import {
  createGoal, listGoals, transitionGoal, updateGoal,
  validateGoalUpdatePatch,
} from '../src/core/worklog.mjs';
import {
  bootstrappedMiniCtx, cleanup, fakeIO, writeJson,
} from './helpers.mjs';

const stored = (ctx, id) =>
  listGoals(ctx).goals.find((g) => g.id === id);

test('goal update: valid patch replaces the three measurement fields only', () => {
  const f = bootstrappedMiniCtx();
  try {
    const parent = createGoal(f.ctx, { title: 'Parent' });
    const g = createGoal(f.ctx, {
      title: 'Keep the title',
      description: 'keep the description',
      status: 'active',
      horizon: 'long',
      priority: 'p1',
      deadline: '2027-01-01',
      modality: 'continuous',
      parentGoalId: parent.id,
      linkedPlanKeys: ['p-one'],
      notes: 'keep the notes',
      metrics: ['old label'],
      successMetrics: [{ name: 'old', operator: 'lt', target: 1 }],
      guardrails: ['old guard'],
    });
    // The derived revision is the CAS token: 0 for a never re-appended goal.
    assert.equal(stored(f.ctx, g.id).revision, 0);
    const out = updateGoal(f.ctx, g.id, {
      revision: 0,
      patch: {
        metrics: ['onboarding < 10 min', 'benchmark paired'],
        successMetrics: [
          { name: 'coverage', operator: 'gte', target: 80,
            current: 62, source: 'ci' },
          { name: 'launch', operator: 'eq', target: 'done' },
        ],
        guardrails: ['no PII in logs',
          { name: 'p95', operator: 'lt', target: 250 }],
      },
    });
    assert.equal(out.revision, 1);
    assert.deepEqual(out.metrics, ['onboarding < 10 min', 'benchmark paired']);
    assert.equal(out.successMetrics[0].current, 62);
    assert.equal(out.successMetrics[1].current, null);
    assert.equal(out.guardrails[0], 'no PII in logs');
    assert.equal(out.guardrails[1].name, 'p95');
    // Non-mutable fields are copied verbatim from the stored latest entry.
    for (const key of ['id', 'title', 'description', 'status', 'horizon',
      'priority', 'deadline', 'modality', 'parentGoalId', 'linkedPlanKeys',
      'notes']) {
      assert.deepEqual(out[key], g[key], key);
    }
    const latest = stored(f.ctx, g.id);
    assert.equal(latest.revision, 1);
    assert.equal(latest.title, 'Keep the title');
    assert.equal(latest.status, 'active');
    assert.equal(latest.successMetrics.length, 2);
  } finally { cleanup(f.dir); }
});

test('goal update: a partial patch leaves the other measurement fields', () => {
  const f = bootstrappedMiniCtx();
  try {
    const g = createGoal(f.ctx, { title: 'Partial', metrics: ['m1'],
      successMetrics: [{ name: 's', operator: 'eq', target: 1 }],
      guardrails: ['g1'] });
    const out = updateGoal(f.ctx, g.id, { revision: 0,
      patch: { successMetrics: [{ name: 's2', operator: 'gt', target: 2 }] } });
    assert.deepEqual(out.metrics, ['m1']);
    assert.deepEqual(out.guardrails, ['g1']);
    assert.equal(out.successMetrics[0].name, 's2');
  } finally { cleanup(f.dir); }
});

test('goal update: null clears and explicit empty lists persist', () => {
  const f = bootstrappedMiniCtx();
  try {
    const g = createGoal(f.ctx, { title: 'Clear', metrics: ['m'],
      successMetrics: [{ name: 's', operator: 'eq', target: 1 }],
      guardrails: ['g'] });
    const cleared = updateGoal(f.ctx, g.id, { revision: 0,
      patch: { metrics: null, successMetrics: null, guardrails: null } });
    assert.equal(cleared.metrics, null);
    assert.equal(cleared.successMetrics, null);
    assert.equal(cleared.guardrails, null);
    assert.equal(cleared.revision, 1);
    const empty = updateGoal(f.ctx, g.id, { revision: 1,
      patch: { metrics: [], successMetrics: [], guardrails: [] } });
    assert.deepEqual(empty.metrics, []);
    assert.deepEqual(empty.successMetrics, []);
    assert.deepEqual(empty.guardrails, []);
    assert.equal(empty.revision, 2);
  } finally { cleanup(f.dir); }
});

test('goal update: invalid shapes are rejected without appending', () => {
  const f = bootstrappedMiniCtx();
  try {
    const g = createGoal(f.ctx, { title: 'Shapes' });
    const cases = [
      [null, 'INVALID_VALUE'],
      [[], 'INVALID_VALUE'],
      [{}, 'INVALID_VALUE'],
      [{ title: 'x' }, 'UNKNOWN_KEY'],
      [{ status: 'achieved' }, 'UNKNOWN_KEY'],
      [{ id: g.id }, 'UNKNOWN_KEY'],
      [{ successMetrics: 'x' }, 'INVALID_VALUE'],
      [{ successMetrics: [{ name: 'a', operator: 'neq', target: 1 }] },
        'INVALID_VALUE'],
      [{ successMetrics: [{ name: 'a', operator: 'eq' }] }, 'INVALID_VALUE'],
      [{ successMetrics: [{ name: 'a', operator: 'eq', target: 1, x: 1 }] },
        'UNKNOWN_KEY'],
      [{ successMetrics: Array.from({ length: 65 },
        () => ({ name: 'a', operator: 'eq', target: 1 })) }, 'INVALID_VALUE'],
      [{ guardrails: [''] }, 'INVALID_VALUE'],
      [{ guardrails: [42] }, 'INVALID_VALUE'],
      [{ guardrails: Array.from({ length: 65 }, () => 'g') },
        'INVALID_VALUE'],
      [{ metrics: 'x' }, 'INVALID_VALUE'],
      [{ metrics: [1] }, 'INVALID_VALUE'],
      [{ metrics: [''] }, 'INVALID_VALUE'],
      [{ metrics: Array.from({ length: 65 }, () => 'm') }, 'INVALID_VALUE'],
      [{ metrics: { a: {} } }, 'INVALID_VALUE'],
      [{ metrics: { a: Number.POSITIVE_INFINITY } }, 'INVALID_VALUE'],
      [{ metrics: undefined }, 'INVALID_VALUE'],
    ];
    for (const [patch, code] of cases) {
      assert.throws(() => updateGoal(f.ctx, g.id, { revision: 0, patch }),
        (e) => e.code === code, JSON.stringify(patch)?.slice(0, 120));
      assert.equal(stored(f.ctx, g.id).revision, 0);
    }
    // The exported validator is the same one the CLI preview runs.
    assert.throws(() => validateGoalUpdatePatch({ notes: 'x' }),
      (e) => e.code === 'UNKNOWN_KEY');
  } finally { cleanup(f.dir); }
});

test('goal update: revision CAS rejects stale writes', () => {
  const f = bootstrappedMiniCtx();
  try {
    const g = createGoal(f.ctx, { title: 'CAS' });
    assert.throws(() => updateGoal(f.ctx, g.id, { revision: 1,
      patch: { guardrails: ['x'] } }),
    (e) => e.code === 'REVISION_MISMATCH');
    const first = updateGoal(f.ctx, g.id, { revision: 0,
      patch: { guardrails: ['x'] } });
    assert.equal(first.revision, 1);
    // The same revision again is stale after the first write.
    assert.throws(() => updateGoal(f.ctx, g.id, { revision: 0,
      patch: { guardrails: ['y'] } }),
    (e) => e.code === 'REVISION_MISMATCH');
    // A transition also appends one entry and bumps the revision.
    transitionGoal(f.ctx, g.id, 'active');
    assert.equal(stored(f.ctx, g.id).revision, 2);
    assert.throws(() => updateGoal(f.ctx, g.id, { revision: 1,
      patch: { guardrails: ['z'] } }),
    (e) => e.code === 'REVISION_MISMATCH');
    const second = updateGoal(f.ctx, g.id, { revision: 2,
      patch: { guardrails: ['z'] } });
    assert.equal(second.revision, 3);
    for (const revision of [-1, 1.5, '0', undefined]) {
      assert.throws(() => updateGoal(f.ctx, g.id, { revision,
        patch: { guardrails: ['q'] } }), (e) => e.code === 'INVALID_ARGS');
    }
    assert.throws(() => updateGoal(f.ctx, 'nope', { revision: 0,
      patch: { guardrails: ['q'] } }), (e) => e.code === 'INVALID_ID');
    assert.throws(() => updateGoal(f.ctx,
      '00000000-0000-4000-8000-000000000000',
      { revision: 0, patch: { guardrails: ['q'] } }),
    (e) => e.code === 'INVALID_ID');
  } finally { cleanup(f.dir); }
});

test('goal update makes the minimum measurement frame executable', () => {
  const f = bootstrappedMiniCtx();
  try {
    const harness = createGoal(f.ctx, { title: 'Harness', status: 'active' });
    const validation = createGoal(f.ctx, { title: 'Validation', status: 'open' });
    const fill = (goal, successMetrics) => updateGoal(f.ctx, goal.id, {
      revision: stored(f.ctx, goal.id).revision,
      patch: { successMetrics },
    });
    // The exact North-star frame the lead fills after merging:
    // (b) paired outcome benchmark, shared by both goals.
    const benchmark = [
      { name: 'benchmark-paired-success-delta', operator: 'gt', target: 0,
        source: 'real model, paired run' },
      { name: 'benchmark-paired-iterations-delta', operator: 'lt',
        target: 0, source: 'real model, paired run' },
      { name: 'benchmark-paired-tokens-delta', operator: 'lt', target: 0,
        source: 'real model, paired run' },
    ];
    // Harness goal: entry cost (c) + benchmark (b).
    const h = fill(harness, [
      { name: 'entry-onboarding-minutes', operator: 'lt', target: 10,
        source: 'human onboarding to first closed task' },
      { name: 'entry-trivial-route-tokens', operator: 'lt', target: 2000,
        source: 'estTok, trivial route' },
      ...benchmark,
    ]);
    assert.equal(h.successMetrics.length, 5);
    assert.equal(h.status, 'active');
    // Validation goal: real adoption (a) + benchmark (b).
    const v = fill(validation, [
      { name: 'adoption-external-active-users', operator: 'gte',
        target: 2, source: '2+ weeks active' },
      ...benchmark,
    ]);
    assert.equal(v.successMetrics.length, 4);
    assert.equal(v.status, 'open');
    assert.equal(stored(f.ctx, validation.id).successMetrics[0].operator,
      'gte');
  } finally { cleanup(f.dir); }
});

test('goal update CLI: dry-run previews, --apply persists, stale fails', async () => {
  const f = bootstrappedMiniCtx();
  try {
    const g = createGoal(f.ctx, { title: 'CLI goal' });
    const patchAbs = writeJson(f.dir, 'patch.json', {
      metrics: ['m'],
      successMetrics: [{ name: 'n', operator: 'eq', target: 'done' }],
    });
    const base = ['goal', 'update', '--project', f.dir, g.id,
      '--revision', '0', '--input', patchAbs];
    const dry = fakeIO();
    assert.equal(await run(base, dry), 0);
    const preview = JSON.parse(dry.out.stdout.at(-1));
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.plan.revision, 0);
    assert.equal(stored(f.ctx, g.id).revision, 0);
    // Invalid shape fails the preview too, before any write.
    writeJson(f.dir, 'bad.json', { title: 'not updatable' });
    const badIO = fakeIO();
    assert.equal(await run(['goal', 'update', '--project', f.dir, g.id,
      '--revision', '0', '--input', path.join(f.dir, 'bad.json')], badIO), 1);
    assert.match(badIO.out.stderr.join(''), /UNKNOWN_KEY/);
    const appliedIO = fakeIO();
    assert.equal(await run([...base, '--apply'], appliedIO), 0);
    const applied = JSON.parse(appliedIO.out.stdout.at(-1));
    assert.equal(applied.revision, 1);
    assert.equal(applied.successMetrics[0].name, 'n');
    const staleIO = fakeIO();
    assert.equal(await run([...base, '--apply'], staleIO), 1);
    assert.match(staleIO.out.stderr.join(''), /REVISION_MISMATCH/);
  } finally { cleanup(f.dir); }
});
