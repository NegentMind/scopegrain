// SPDX-License-Identifier: Apache-2.0
// Task 254: `plan update` governance surface for owned plans. A pending
// owner-decision blocking and a declared closeContract hard-block task
// transitions (ACT entry / ACCEPT-CLOSE evidence), so the minimum surface
// that unblocks must (a) resolve/declare blockings and set closeContract
// through the owned store — CLI and MCP alike, same typed validation —
// and (b) never let an update erase a blocking record, reopen a resolved
// one, or weaken a machine-checkable closeContract posture. A rejected
// update is byte-identical: no journal op, no revision bump.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import {
  createOwnedPlanStore, getPlan,
} from '../src/core/plans.mjs';
import { getTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  VALID_ANSWERS, cleanup, fakeIO, makeTempDir, writeJson,
} from './helpers.mjs';

function fixture() {
  const dir = makeTempDir('plan-update');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(dir, [prepared.file]);
  const areaId = prepared.workspace.areas[0].id;
  return {
    dir, ctx, areaId,
    store: createOwnedPlanStore(ctx, { areaIds: [areaId] }),
  };
}

const GOVERNED_PLAN = {
  key: 'governed-1', title: 'Governed', authorContext: 'ctx-a',
  closeContract: { appliesTo: 'all-members', verification: 'required' },
  tasks: [
    { key: 'blocked', title: 'Blocked', contract: 'c', scope: [],
      blocking: {
        class: 'owner-decision', reason: 'choose the API shape',
        decisionRef: 'decision-api',
      } },
    { key: 'free', title: 'Free', contract: 'c', scope: [] },
  ],
};

function planBytes(f, key) {
  return fs.readFileSync(path.join(
    f.dir, f.ctx.config.paths.plans, `${key}.json`));
}

function move(ctx, id, to, extra = {}) {
  return transitionTask(ctx, {
    id, to, expectedRevision: getTask(ctx, id).revision, ...extra,
  });
}

function memberId(f, key, memberKey) {
  return getPlan(f.ctx, key).tasks.find((t) => t.key === memberKey).id;
}

test('owned update cannot erase a pending blocking or reopen a resolved one', () => {
  const f = fixture();
  try {
    f.store.create({ areaIds: [f.areaId], plan: structuredClone(GOVERNED_PLAN) });
    const before = planBytes(f, 'governed-1');
    const doc = getPlan(f.ctx, 'governed-1');
    const erased = structuredClone(doc);
    erased.tasks.find((t) => t.key === 'blocked').blocking = null;
    assert.throws(() => f.store.update({
      key: 'governed-1', expectedRevision: 0, plan: erased,
    }), (e) => e.code === 'INVALID_OWNED_PLAN_INPUT');
    assert.ok(planBytes(f, 'governed-1').equals(before));
    assert.equal(f.store.get('governed-1').sourceRevision, 0);

    // Resolve the legitimate way (pending -> resolved), then reopening
    // resolved -> pending must fail closed, byte-identical.
    const resolved = structuredClone(doc);
    resolved.tasks.find((t) => t.key === 'blocked').blocking = {
      ...resolved.tasks.find((t) => t.key === 'blocked').blocking,
      status: 'resolved', resolution: 'owner picked option B',
    };
    const upd = f.store.update({
      key: 'governed-1', expectedRevision: 0, plan: resolved,
    });
    assert.equal(upd.mode, 'applied');
    const afterResolve = planBytes(f, 'governed-1');
    const reopened = structuredClone(getPlan(f.ctx, 'governed-1'));
    reopened.tasks.find((t) => t.key === 'blocked').blocking = {
      class: 'owner-decision', reason: 'choose the API shape',
      decisionRef: 'decision-api', since: null, status: 'pending',
      resolution: null,
    };
    assert.throws(() => f.store.update({
      key: 'governed-1', expectedRevision: 1, plan: reopened,
    }), (e) => e.code === 'INVALID_OWNED_PLAN_INPUT');
    assert.ok(planBytes(f, 'governed-1').equals(afterResolve));
    assert.equal(f.store.get('governed-1').sourceRevision, 1);
  } finally { cleanup(f.dir); }
});

test('owned update cannot delete or rename a member carrying a blocking', () => {
  const f = fixture();
  try {
    f.store.create({ areaIds: [f.areaId], plan: structuredClone(GOVERNED_PLAN) });
    const before = planBytes(f, 'governed-1');
    const rejectUnchanged = (doc) => {
      assert.throws(() => f.store.update({
        key: 'governed-1', expectedRevision: 0, plan: doc,
      }), (e) => e.code === 'INVALID_OWNED_PLAN_INPUT');
      assert.ok(planBytes(f, 'governed-1').equals(before));
      assert.equal(f.store.get('governed-1').sourceRevision, 0);
    };
    // Deleting the member that carries the pending blocking erases the
    // record exactly like nulling it: rejected, byte-identical.
    const deleted = structuredClone(getPlan(f.ctx, 'governed-1'));
    deleted.tasks = deleted.tasks.filter((t) => t.key !== 'blocked');
    rejectUnchanged(deleted);
    // Renaming its key is a deletion of the old key: rejected the same.
    const renamed = structuredClone(getPlan(f.ctx, 'governed-1'));
    renamed.tasks.find((t) => t.key === 'blocked').key = 'renamed';
    rejectUnchanged(renamed);

    // Deleting a member without any blocking stays allowed.
    const withoutFree = structuredClone(getPlan(f.ctx, 'governed-1'));
    withoutFree.tasks = withoutFree.tasks.filter((t) => t.key !== 'free');
    const pruned = f.store.update({
      key: 'governed-1', expectedRevision: 0, plan: withoutFree,
    });
    assert.equal(pruned.mode, 'applied');
    assert.equal(pruned.sourceRevision, 1);
    assert.deepEqual(pruned.record.tasks.map((t) => t.key), ['blocked']);

    // The governance path still resolves the blocking afterwards.
    const resolved = f.store.updateGovernance({
      key: 'governed-1', expectedRevision: 1,
      resolveBlocking: [{ memberKey: 'blocked',
        resolution: 'owner picked option B' }],
    });
    assert.equal(resolved.mode, 'applied');
    assert.equal(resolved.sourceRevision, 2);
    assert.equal(resolved.record.tasks
      .find((t) => t.key === 'blocked').blocking.status, 'resolved');
    assert.equal(move(f.ctx, memberId(f, 'governed-1', 'blocked'), 'ACT').state,
      'ACT');
  } finally { cleanup(f.dir); }
});

test('owned update cannot weaken a machine-checkable closeContract posture', () => {
  const f = fixture();
  try {
    f.store.create({ areaIds: [f.areaId], plan: structuredClone(GOVERNED_PLAN) });
    const before = planBytes(f, 'governed-1');
    for (const weakened of [
      { appliesTo: 'all-members', verification: 'optional' },
      null,
      { appliesTo: 'all-members', review: 'owner-waiver-allowed' },
    ]) {
      const doc = structuredClone(getPlan(f.ctx, 'governed-1'));
      doc.closeContract = weakened;
      assert.throws(() => f.store.update({
        key: 'governed-1', expectedRevision: 0, plan: doc,
      }), (e) => e.code === 'INVALID_OWNED_PLAN_INPUT');
      assert.ok(planBytes(f, 'governed-1').equals(before));
    }
    assert.equal(f.store.get('governed-1').sourceRevision, 0);
    // Tightening in the same call shape still applies.
    const tightened = structuredClone(getPlan(f.ctx, 'governed-1'));
    tightened.closeContract = {
      appliesTo: 'all-members', verification: 'required',
      review: 'independent-required',
    };
    const upd = f.store.update({
      key: 'governed-1', expectedRevision: 0, plan: tightened,
    });
    assert.equal(upd.mode, 'applied');
    assert.equal(upd.record.closeContract.review, 'independent-required');
  } finally { cleanup(f.dir); }
});

test('updateGovernance resolves a pending blocking and unblocks ACT', () => {
  const f = fixture();
  try {
    f.store.create({ areaIds: [f.areaId], plan: structuredClone(GOVERNED_PLAN) });
    const id = memberId(f, 'governed-1', 'blocked');
    assert.throws(() => move(f.ctx, id, 'ACT'),
      (e) => e.code === 'OWNER_DECISION_REQUIRED');
    const before = planBytes(f, 'governed-1');
    const preview = f.store.updateGovernance({
      key: 'governed-1', expectedRevision: 0,
      resolveBlocking: [{ memberKey: 'blocked',
        resolution: 'owner picked option B' }],
    }, { dryRun: true });
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.applied, false);
    assert.equal(preview.record.tasks
      .find((t) => t.key === 'blocked').blocking.status, 'resolved');
    assert.ok(planBytes(f, 'governed-1').equals(before));
    assert.equal(f.store.get('governed-1').sourceRevision, 0);
    assert.throws(() => move(f.ctx, id, 'ACT'),
      (e) => e.code === 'OWNER_DECISION_REQUIRED');

    const applied = f.store.updateGovernance({
      key: 'governed-1', expectedRevision: 0,
      resolveBlocking: [{ memberKey: 'blocked',
        resolution: 'owner picked option B' }],
    });
    assert.equal(applied.mode, 'applied');
    assert.equal(applied.sourceRevision, 1);
    assert.equal(move(f.ctx, id, 'ACT').state, 'ACT');
  } finally { cleanup(f.dir); }
});

test('updateGovernance validation rejects bad patches byte-identical', () => {
  const f = fixture();
  try {
    f.store.create({ areaIds: [f.areaId], plan: structuredClone(GOVERNED_PLAN) });
    const reject = (input) => {
      const before = planBytes(f, 'governed-1');
      const revision = f.store.get('governed-1').sourceRevision;
      assert.throws(() => f.store.updateGovernance(input),
        (e) => e.code === 'INVALID_OWNED_PLAN_INPUT');
      assert.ok(planBytes(f, 'governed-1').equals(before));
      assert.equal(f.store.get('governed-1').sourceRevision, revision);
    };
    // Resolution text is required.
    reject({ key: 'governed-1', expectedRevision: 0,
      resolveBlocking: [{ memberKey: 'blocked', resolution: '  ' }] });
    // Member without a pending blocking cannot be resolved.
    reject({ key: 'governed-1', expectedRevision: 0,
      resolveBlocking: [{ memberKey: 'free', resolution: 'n/a' }] });
    // Unknown member / unknown keys / duplicates / no-op patch.
    reject({ key: 'governed-1', expectedRevision: 0,
      resolveBlocking: [{ memberKey: 'ghost', resolution: 'x' }] });
    reject({ key: 'governed-1', expectedRevision: 0, bogus: true,
      resolveBlocking: [{ memberKey: 'blocked', resolution: 'x' }] });
    reject({ key: 'governed-1', expectedRevision: 0,
      resolveBlocking: [
        { memberKey: 'blocked', resolution: 'x' },
        { memberKey: 'blocked', resolution: 'y' }] });
    reject({ key: 'governed-1', expectedRevision: 0 });
    // Declaring over an existing pending blocking is not a resolve.
    reject({ key: 'governed-1', expectedRevision: 0,
      declareBlocking: [{ memberKey: 'blocked',
        blocking: { reason: 'another decision' } }] });
    // Stale revision fails before any patch is considered.
    assert.throws(() => f.store.updateGovernance({
      key: 'governed-1', expectedRevision: 9,
      resolveBlocking: [{ memberKey: 'blocked', resolution: 'x' }],
    }), (e) => e.code === 'REVISION_MISMATCH');

    // Declaring a brand-new pending blocking on a free member applies
    // and hard-blocks its ACT entry.
    const declared = f.store.updateGovernance({
      key: 'governed-1', expectedRevision: 0,
      declareBlocking: [{ memberKey: 'free',
        blocking: { reason: 'owner must choose', decisionRef: 'd-2' } }],
    });
    assert.equal(declared.mode, 'applied');
    assert.equal(declared.record.tasks
      .find((t) => t.key === 'free').blocking.status, 'pending');
    assert.throws(() => move(f.ctx, memberId(f, 'governed-1', 'free'), 'ACT'),
      (e) => e.code === 'OWNER_DECISION_REQUIRED');
  } finally { cleanup(f.dir); }
});

test('updateGovernance sets closeContract; weakening is rejected byte-identical', () => {
  const f = fixture();
  try {
    const plan = structuredClone(GOVERNED_PLAN);
    plan.key = 'cc-1';
    delete plan.closeContract;
    plan.appetite = 'days'; // any V3 key upgrades the document to V3
    plan.tasks = [{ key: 'only', title: 'Only', contract: 'c', scope: [] }];
    f.store.create({ areaIds: [f.areaId], plan });
    const set = f.store.updateGovernance({
      key: 'cc-1', expectedRevision: 0,
      closeContract: { appliesTo: 'all-members', outcome: 'required' },
    });
    assert.equal(set.mode, 'applied');
    assert.equal(set.record.closeContract.outcome, 'required');
    const before = planBytes(f, 'cc-1');
    assert.throws(() => f.store.updateGovernance({
      key: 'cc-1', expectedRevision: 1,
      closeContract: { appliesTo: 'all-members', verification: 'required' },
    }), (e) => e.code === 'INVALID_OWNED_PLAN_INPUT');
    assert.ok(planBytes(f, 'cc-1').equals(before));
    // A malformed posture is rejected by the same typed validation.
    assert.throws(() => f.store.updateGovernance({
      key: 'cc-1', expectedRevision: 1,
      closeContract: { appliesTo: 'all-members' },
    }), (e) => e.code === 'INVALID_OWNED_PLAN_INPUT'
      || e.code === 'UNKNOWN_KEY');
    assert.ok(planBytes(f, 'cc-1').equals(before));
  } finally { cleanup(f.dir); }
});

test('plan update CLI: dry-run by default, --apply commits the resolution', async () => {
  const f = fixture();
  const { run } = await import('../src/cli.mjs');
  try {
    f.store.create({ areaIds: [f.areaId], plan: structuredClone(GOVERNED_PLAN) });
    const inputPath = path.join(f.dir, 'governance.json');
    fs.writeFileSync(inputPath, JSON.stringify({
      expectedRevision: 0,
      resolveBlocking: [{ memberKey: 'blocked',
        resolution: 'owner picked option B' }],
    }));
    const before = planBytes(f, 'governed-1');
    const ioDry = fakeIO();
    assert.equal(await run(['plan', 'update', 'governed-1',
      '--project', f.dir, '--input', inputPath], ioDry), 0,
      ioDry.out.stderr.join(''));
    const dry = JSON.parse(ioDry.out.stdout.join(''));
    assert.equal(dry.mode, 'dry-run');
    assert.ok(planBytes(f, 'governed-1').equals(before));

    // The key stays positional: a patch file carrying its own key is
    // rejected, never silently overridden.
    fs.writeFileSync(inputPath, JSON.stringify({
      key: 'governed-1', expectedRevision: 0,
      resolveBlocking: [{ memberKey: 'blocked', resolution: 'x' }],
    }));
    const ioBad = fakeIO();
    assert.notEqual(await run(['plan', 'update', 'governed-1',
      '--project', f.dir, '--input', inputPath, '--apply'], ioBad), 0);
    assert.ok(planBytes(f, 'governed-1').equals(before));

    fs.writeFileSync(inputPath, JSON.stringify({
      expectedRevision: 0,
      resolveBlocking: [{ memberKey: 'blocked',
        resolution: 'owner picked option B' }],
    }));
    const ioApply = fakeIO();
    assert.equal(await run(['plan', 'update', 'governed-1',
      '--project', f.dir, '--input', inputPath, '--apply'], ioApply), 0,
      ioApply.out.stderr.join(''));
    const applied = JSON.parse(ioApply.out.stdout.join(''));
    assert.equal(applied.mode, 'applied');
    assert.equal(applied.sourceRevision, 1);
    assert.equal(move(f.ctx, memberId(f, 'governed-1', 'blocked'), 'ACT').state,
      'ACT');
  } finally { cleanup(f.dir); }
});

test('plan update MCP: same governance validation, dry-run by default', async () => {
  const f = fixture();
  const { z } = await import('zod');
  const { createMCPTools } = await import('../src/mcp/server.mjs');
  try {
    f.store.create({ areaIds: [f.areaId], plan: structuredClone(GOVERNED_PLAN) });
    const tools = createMCPTools(f.ctx, z);
    const tool = tools.find((x) => x.name === 'scopegrain_plan_update');
    assert.ok(tool, 'scopegrain_plan_update tool exists');
    const before = planBytes(f, 'governed-1');
    const dry = await tool.handler({
      key: 'governed-1', expectedRevision: 0,
      resolveBlocking: [{ memberKey: 'blocked',
        resolution: 'owner picked option B' }],
    });
    assert.notEqual(dry.isError, true);
    assert.equal(dry.structuredContent.mode, 'dry-run');
    assert.ok(planBytes(f, 'governed-1').equals(before));

    const applied = await tool.handler({
      key: 'governed-1', expectedRevision: 0, apply: true,
      resolveBlocking: [{ memberKey: 'blocked',
        resolution: 'owner picked option B' }],
    });
    assert.notEqual(applied.isError, true);
    assert.equal(applied.structuredContent.mode, 'applied');
    assert.equal(move(f.ctx, memberId(f, 'governed-1', 'blocked'), 'ACT').state,
      'ACT');

    // Weakening the declared closeContract through MCP fails closed.
    const afterResolve = planBytes(f, 'governed-1');
    const weakened = await tool.handler({
      key: 'governed-1', expectedRevision: 1, apply: true,
      closeContract: null,
    });
    assert.equal(weakened.isError, true);
    assert.match(weakened.content[0].text, /INVALID_OWNED_PLAN_INPUT/);
    assert.ok(planBytes(f, 'governed-1').equals(afterResolve));
  } finally { cleanup(f.dir); }
});
