// SPDX-License-Identifier: Apache-2.0
// `plan validate` (task 358): read-only structural report — unique task
// keys/ids, plan-internal dependsOn resolvability, acyclicity (reusing the
// existing validateDag), declared-wave coherence with the topological
// order, plus derived readiness reusing nextPlanTasks/planStatus.
// Referential existence for task-record links (relations/goalIds) is NOT
// reimplemented here: audit task 289 owns it (triage 399 precedence) and
// the report declares that delegation instead of duplicating a validator.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { getPlan, preparePlan, validatePlan } from '../src/core/plans.mjs';
import { run } from '../src/cli.mjs';
import {
  VALID_ANSWERS, cleanup, fakeIO, makeTempDir, writeFile, writeJson,
} from './helpers.mjs';

function fixture() {
  const dir = makeTempDir('plan-validate');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  return { dir, ctx: resolveContext({ project: dir }) };
}

const WAVED_PLAN = {
  key: 'val-waved',
  title: 'Validated waves',
  authorContext: 'validate-tests',
  waveOrder: ['W1', 'W2'],
  tasks: [
    { key: 'a', title: 'A', contract: 'c', scope: [], dependsOn: [],
      wave: 'W1' },
    { key: 'b', title: 'B', contract: 'c', scope: [], dependsOn: ['a'],
      wave: 'W2' },
    { key: 'c', title: 'C', contract: 'c', scope: [], dependsOn: ['a'],
      wave: 'W2' },
  ],
};

function applyFixture(dir, ctx, input = WAVED_PLAN) {
  const prepared = preparePlan(ctx, input);
  applyPlan(dir, preflightPlan(dir, prepared.files));
  return prepared;
}

function planFile(f, key) {
  return path.join(f.dir, ...f.ctx.config.paths.plans.split('/'),
    `${key}.json`);
}

// Stored-plan mutation: bypasses prepare-time validation on purpose —
// validate must report defects that are already on disk, which is exactly
// what getPlan refuses to load (PLAN_MALFORMED).
function mutatePlan(f, key, fn) {
  const abs = planFile(f, key);
  const doc = JSON.parse(fs.readFileSync(abs, 'utf8'));
  fn(doc);
  fs.writeFileSync(abs, JSON.stringify(doc, null, 2) + '\n');
  return doc;
}

const byKey = (doc) => Object.fromEntries(doc.tasks.map((t) => [t.key, t]));

test('validatePlan: valid waved plan — topo order, derived waves, readiness', () => {
  const f = fixture();
  try {
    applyFixture(f.dir, f.ctx);
    const report = validatePlan(f.ctx, 'val-waved');
    assert.equal(report.schemaVersion, 1);
    assert.equal(report.plan, 'val-waved');
    assert.equal(report.valid, true);
    assert.deepEqual(report.issues, []);
    assert.deepEqual(report.checks, {
      uniqueKeys: true,
      uniqueTaskIds: true,
      dependsOnResolvable: true,
      acyclic: true,
      wavesCoherent: true,
    });
    // Topological order: dependencies strictly before dependents.
    assert.deepEqual(report.topologicalOrder, ['a', 'b', 'c']);
    assert.deepEqual(report.derivedWaves, [['a'], ['b', 'c']]);
    assert.deepEqual(report.declaredWaveOrder, ['W1', 'W2']);
    // Readiness reuses the existing ready/blockedBy machinery.
    assert.equal(report.derivedStatus, 'draft');
    assert.deepEqual(report.readiness.ready, ['a']);
    assert.deepEqual(report.readiness.blocked, [
      { key: 'b', blockedBy: ['a'] },
      { key: 'c', blockedBy: ['a'] },
    ]);
    assert.deepEqual(report.unreadableMembers, []);
    // Existence of task-record links belongs to 289 — declared, not faked.
    assert.equal(report.delegatedChecks.length, 1);
    assert.match(report.delegatedChecks[0].delegatedTo, /^289-/);
    assert.ok(report.delegatedChecks[0].fields.includes('goalIds'));
    // Read-only: the stored plan gains no validation state.
    assert.equal(getPlan(f.ctx, 'val-waved').valid, undefined);
  } finally { cleanup(f.dir); }
});

test('validatePlan: cyclic stored plan reports DEPENDENCY_CYCLE, never throws', () => {
  const f = fixture();
  try {
    applyFixture(f.dir, f.ctx);
    mutatePlan(f, 'val-waved', (doc) => {
      byKey(doc).a.dependsOn = ['b']; // a -> b -> a
    });
    const report = validatePlan(f.ctx, 'val-waved');
    assert.equal(report.valid, false);
    assert.equal(report.checks.acyclic, false);
    assert.equal(report.topologicalOrder, null);
    assert.equal(report.derivedWaves, null);
    assert.equal(report.derivedStatus, null);
    const cycle = report.issues.find((i) => i.code === 'DEPENDENCY_CYCLE');
    assert.ok(cycle, JSON.stringify(report.issues));
    assert.match(cycle.message, /cycle/);
  } finally { cleanup(f.dir); }
});

test('validatePlan: broken dependsOn reference reports UNKNOWN_DEPENDENCY', () => {
  const f = fixture();
  try {
    applyFixture(f.dir, f.ctx);
    mutatePlan(f, 'val-waved', (doc) => {
      byKey(doc).b.dependsOn = ['ghost'];
    });
    const report = validatePlan(f.ctx, 'val-waved');
    assert.equal(report.valid, false);
    assert.equal(report.checks.dependsOnResolvable, false);
    assert.equal(report.topologicalOrder, null);
    const broken = report.issues.find(
      (i) => i.code === 'UNKNOWN_DEPENDENCY');
    assert.ok(broken, JSON.stringify(report.issues));
    assert.equal(broken.task, 'b');
    assert.equal(broken.dependency, 'ghost');
  } finally { cleanup(f.dir); }
});

test('validatePlan: self-dependency reports SELF_DEPENDENCY', () => {
  const f = fixture();
  try {
    applyFixture(f.dir, f.ctx);
    mutatePlan(f, 'val-waved', (doc) => {
      byKey(doc).a.dependsOn = ['a'];
    });
    const report = validatePlan(f.ctx, 'val-waved');
    assert.equal(report.valid, false);
    assert.equal(report.checks.dependsOnResolvable, false);
    const self = report.issues.find((i) => i.code === 'SELF_DEPENDENCY');
    assert.ok(self, JSON.stringify(report.issues));
    assert.equal(self.task, 'a');
  } finally { cleanup(f.dir); }
});

test('validatePlan: duplicated keys and ids are reported distinctly', () => {
  const f = fixture();
  try {
    applyFixture(f.dir, f.ctx);
    mutatePlan(f, 'val-waved', (doc) => {
      doc.tasks.push({ ...doc.tasks[0] }); // same key AND same id as 'a'
    });
    const report = validatePlan(f.ctx, 'val-waved');
    assert.equal(report.valid, false);
    assert.equal(report.checks.uniqueKeys, false);
    assert.equal(report.checks.uniqueTaskIds, false);
    assert.ok(report.issues.some((i) => i.code === 'DUPLICATE_TASK_KEY'
      && i.task === 'a'));
    assert.ok(report.issues.some((i) => i.code === 'DUPLICATE_TASK_ID'));
  } finally { cleanup(f.dir); }
});

test('validatePlan: declared wave not strictly after dependency wave', () => {
  const f = fixture();
  try {
    applyFixture(f.dir, f.ctx);
    mutatePlan(f, 'val-waved', (doc) => {
      byKey(doc).b.wave = 'W1'; // dependency 'a' also sits in W1
    });
    const report = validatePlan(f.ctx, 'val-waved');
    assert.equal(report.valid, false);
    assert.equal(report.checks.wavesCoherent, false);
    assert.ok(report.issues.some((i) => i.code === 'WAVE_INCOHERENT'));
    // The DAG itself is still ordered — only the declaration is incoherent.
    assert.equal(report.checks.acyclic, true);
    assert.equal(report.topologicalOrder, null);
  } finally { cleanup(f.dir); }
});

test('validatePlan: empty and nonexistent plans report instead of throwing', () => {
  const f = fixture();
  try {
    const rel = `${f.ctx.config.paths.plans}/empty-plan.json`;
    writeFile(f.dir, rel, JSON.stringify({
      key: 'empty-plan', schemaVersion: 3, tasks: [],
    }, null, 2) + '\n');
    const empty = validatePlan(f.ctx, 'empty-plan');
    assert.equal(empty.valid, false);
    assert.ok(empty.issues.some((i) => i.code === 'EMPTY_PLAN'));

    const missing = validatePlan(f.ctx, 'nope-plan');
    assert.equal(missing.valid, false);
    assert.ok(missing.issues.some((i) => i.code === 'PLAN_NOT_FOUND'));
    assert.equal(missing.topologicalOrder, null);
  } finally { cleanup(f.dir); }
});

test('CLI: plan validate prints the stable report and exits 0', async () => {
  const f = fixture();
  try {
    applyFixture(f.dir, f.ctx);
    const okIO = fakeIO();
    const okCode = await run(
      ['plan', 'validate', 'val-waved', '--project', f.dir], okIO);
    assert.equal(okCode, 0);
    const ok = JSON.parse(okIO.out.stdout[0]);
    assert.equal(ok.valid, true);
    assert.deepEqual(ok.topologicalOrder, ['a', 'b', 'c']);

    // An invalid stored plan is a report on stdout (exit 0), not an
    // unstructured stderr throw: runners consume `valid` + `issues`.
    mutatePlan(f, 'val-waved', (doc) => {
      byKey(doc).c.dependsOn = ['ghost'];
    });
    const badIO = fakeIO();
    const badCode = await run(
      ['plan', 'validate', 'val-waved', '--project', f.dir], badIO);
    assert.equal(badCode, 0);
    const bad = JSON.parse(badIO.out.stdout[0]);
    assert.equal(bad.valid, false);
    assert.ok(bad.issues.some((i) => i.code === 'UNKNOWN_DEPENDENCY'));
  } finally { cleanup(f.dir); }
});
