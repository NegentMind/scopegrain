// SPDX-License-Identifier: Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { checkMethodology } from '../src/core/methodology.mjs';
import { updateTaskMeta } from '../src/core/transition.mjs';
import { createTask, getTask, taskFilePath } from '../src/core/tasks.mjs';
import { prepareArtifact, renderSpecification } from '../src/core/artifacts.mjs';
import { prepareDesign } from '../src/core/specifications.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { describeApprovalTarget, getApproval } from '../src/core/approvals.mjs';
import {
  assessment, approve, approveFormal, approvalTarget, formalFixture,
  formalVerification, lightFixture, outcome, reanswer, saveApproval, savePlan,
  saveTask, seedState, snapshot, verification, waiver,
} from './methodology-fixtures.mjs';
import { canonicalDigest, taskStaticProjection } from '../src/core/digests.mjs';
import { bootstrappedCtx, cleanup } from './helpers.mjs';

function query(f, input = {}) {
  const before = snapshot(f.dir);
  try {
    return checkMethodology(f.ctx, { taskId: f.task.id, ...input });
  } finally { assert.deepEqual(snapshot(f.dir), before, 'query must be read-only'); }
}
function has(result, code, label) {
  assert.equal(result.allowed, false);
  assert.ok(result.issues.some((i) => i.code === code
    && (!label || i.message.includes(label))), JSON.stringify(result.issues));
}
function assertAllowed(f, opts) {
  const r = query(f, opts);
  assert.equal(r.allowed, true, JSON.stringify(r.issues));
  assert.deepEqual(r.issues, []);
  return r;
}
function acceptedFixture(options = {}) {
  const f = formalFixture(options);
  f.task = seedState(f, f.task, 'REVIEW', formalVerification(f));
  f.report = outcome(f);
  f.acceptOpts = { to: 'ACCEPT', outcomeEvidenceId: f.report.artifact.id };
  assertAllowed(f, f.acceptOpts);
  return f;
}

test('manual V1 unchanged; strict mode never rewrites old task/history', () => {
  const f = bootstrappedCtx();
  try {
    f.task = createTask(f.ctx, { title: 'Legacy', contract: 'C',
      authorContext: 'a', scope: [] });
    const r = query(f);
    assert.deepEqual(r, { mode: 'manual', enforced: false, allowed: true,
      route: 'manual', classificationBasis: 'operator-attestation', issues: [],
      authenticatesEvidence: false, interceptsNativeTools: false });
    assertAllowed(f, { to: 'ACCEPT' }); // methodology only, not an edge/evidence bypass
    for (const mode of ['organic-sdd', 'sdd']) {
      f.ctx.config.methodology = mode;
      assert.equal(getTask(f.ctx, f.task.id).schemaVersion, 1);
      has(query(f), 'METHODOLOGY_REQUIRED');
    }
  } finally { cleanup(f.dir); }
});

for (const mode of ['manual', 'organic-sdd']) {
  test(`light ${mode} needs safe scope and only checks/review for ACCEPT`, () => {
    const f = lightFixture({ mode });
    try {
      const r = assertAllowed(f);
      assert.equal(r.enforced, true);
      assert.equal(r.route, 'light');
      has(query(f, { to: 'ACCEPT' }), 'INVALID_EVIDENCE', 'verification');
      has(query(f, { to: 'ACCEPT' }), 'INVALID_EVIDENCE', 'review');
      f.task = seedState(f, f.task, 'REVIEW', { checks: verification().checks });
      assertAllowed(f, { to: 'ACCEPT' });
      saveTask(f, { ...f.task, review: waiver() });
      assertAllowed(f, { to: 'ACCEPT' });
      f.ctx.config.methodology = 'sdd';
      has(query(f), 'METHODOLOGY_REQUIRED');
      assert.equal(query(f).route, 'sdd');
    } finally { cleanup(f.dir); }
  });
}

// H-12: a light ACCEPT without a closeContract requirement does not require
// outcome evidence, but when a locator is present it must be a typed report
// bound to THIS task (same task-bound subset of checkOutcome as the
// closeContract layer), never mere existence of a resolvable report. Since
// 2027-01-01 a light outcome must declare null specId/specDigest/designDigest/
// planDigest rather than forged formal-looking values; spec/design/plan
// comparison and scenario coverage stay formal-only and are declared
// not-validated for light rather than faked as checked.
test('light ACCEPT validates a present outcomeEvidenceId task-bound, without requiring one', () => {
  const f = lightFixture({ mode: 'organic-sdd' });
  try {
    f.task = seedState(f, f.task, 'REVIEW', { checks: verification().checks });
    assertAllowed(f, { to: 'ACCEPT' }); // no locator: light does not require outcome
    const documentary = prepareArtifact(f.ctx, 'report', {
      title: 'Old report', body: 'legacy documentary report' });
    applyPlan(f.dir, [documentary.file]);
    has(query(f, { to: 'ACCEPT', outcomeEvidenceId: documentary.artifact.id }),
      'OUTCOME_BINDING_MISMATCH', 'typed V2');
    const base = getTask(f.ctx, f.task.id);
    const typed = (taskId, spec = {}) => prepareArtifact(f.ctx, 'report', {
      title: 'Light outcome', body: 'typed task-bound outcome evidence',
    }, { data: {
      schemaVersion: 1, taskId, taskRevision: base.revision,
      taskDigest: canonicalDigest(taskStaticProjection(base)),
      specId: null, specDigest: null, designDigest: null,
      planDigest: null,
      verificationDigest: canonicalDigest({
        checks: base.verification.checks,
        coverage: base.verification.coverage ?? [],
      }),
      ...spec,
    } });
    const forged = typed(base.id, {
      specId: crypto.randomUUID(),
      specDigest: 'a'.repeat(64), designDigest: 'b'.repeat(64),
    });
    applyPlan(f.dir, [forged.file]);
    has(query(f, { to: 'ACCEPT', outcomeEvidenceId: forged.artifact.id }),
      'OUTCOME_BINDING_MISMATCH', 'specId');
    const wrongTask = typed(crypto.randomUUID());
    applyPlan(f.dir, [wrongTask.file]);
    has(query(f, { to: 'ACCEPT', outcomeEvidenceId: wrongTask.artifact.id }),
      'OUTCOME_BINDING_MISMATCH', 'taskId');
    const bound = typed(base.id);
    applyPlan(f.dir, [bound.file]);
    has(query(f, { to: 'ACCEPT', outcomeEvidenceId: bound.artifact.id }),
      'APPROVAL_NOT_FOUND', 'report');
    approve(f, 'report', bound.artifact.id);
    assertAllowed(f, { to: 'ACCEPT', outcomeEvidenceId: bound.artifact.id });
  } finally { cleanup(f.dir); }
});

for (const status of ['missing', 'declined']) {
  test(`formal refs never override all ${status} authorization/classifier blockers`, () => {
    const f = formalFixture();
    try {
      saveTask(f, { ...f.task, methodology: assessment({
        authorization: status === 'missing'
          ? { status, actor: null, reference: null }
          : { status, actor: 'owner', reference: 'explicit decline' },
        understanding: 'insufficient', uncertainty: 'unresolved', risk: 'unknown',
      }) });
      const r = query(f);
      assert.equal(r.route, 'blocked');
      assert.deepEqual(r.issues.map((i) => i.code), [
        status === 'missing' ? 'AUTHORIZATION_MISSING' : 'AUTHORIZATION_DECLINED',
        'UNDERSTANDING_INSUFFICIENT', 'UNCERTAINTY_UNRESOLVED', 'RISK_UNKNOWN',
      ]);
    } finally { cleanup(f.dir); }
  });
}

test('read-only wins formal refs/strict mode/missing authorization without approval requests', () => {
  const f = formalFixture({ approved: false });
  try {
    saveTask(f, { ...f.task, methodology: assessment({ intent: 'read-only',
      authorization: { status: 'missing', actor: null, reference: null } }) });
    f.ctx.config.methodology = 'sdd';
    for (const to of ['ACT', 'ACCEPT']) {
      const r = query(f, { to });
      assert.equal(r.route, 'read-only');
      assert.deepEqual(r.issues.map((i) => i.code), ['READ_ONLY_INTENT']);
    }
  } finally { cleanup(f.dir); }
});

test('formal mini-plan permits ACT only after actual spec/design/task approval', () => {
  const f = formalFixture({ approved: false });
  try {
    assert.equal(query(f).issues.filter((i) => i.code === 'APPROVAL_NOT_FOUND').length, 3);
    approveFormal(f);
    assert.equal(assertAllowed(f).route, 'sdd');
  } finally { cleanup(f.dir); }
});

for (const kind of ['spec', 'design', 'task', 'plan', 'report']) {
  for (const answer of ['pending', 'reject', 'decline', 'custom', 'revoke']) {
    test(`${kind} ${answer} blocks from complete valid approval baseline`, () => {
      const f = kind === 'report' ? acceptedFixture()
        : formalFixture({ mini: kind !== 'plan' });
      try {
        assertAllowed(f, f.acceptOpts);
        const a = kind === 'report' ? f.report.approval : f.approvals[kind];
        if (answer === 'pending') {
          // Restore the real factory's initial record, not a malformed status edit.
          fs.writeFileSync(a.file.abs, a.file.content);
        } else {
          reanswer(f, a, answer);
        }
        has(query(f, f.acceptOpts), 'APPROVAL_NOT_APPROVED', kind);
      } finally { cleanup(f.dir); }
    });
  }
  test(`${kind} approval exact path case/duplicates matter; UUID target case does not`, () => {
    const f = kind === 'report' ? acceptedFixture()
      : formalFixture({ mini: kind !== 'plan' });
    try {
      assertAllowed(f, f.acceptOpts);
      const a = kind === 'report' ? f.report.approval : f.approvals[kind];
      if (kind !== 'plan') {
        saveApproval(f, a, (r) => { r.target.id = r.target.id.toUpperCase(); });
        assertAllowed(f, f.acceptOpts);
      }
      saveApproval(f, a, (r) => { r.scope.paths[0] = r.scope.paths[0].toUpperCase(); });
      has(query(f, f.acceptOpts), 'APPROVAL_SCOPE_CHANGED', kind);
      saveApproval(f, a, (r) => { r.scope.paths.push(r.scope.paths[0]); });
      has(query(f, f.acceptOpts), 'APPROVAL_SCOPE_CHANGED', kind);
      saveApproval(f, a, (r) => { r.scope.paths.reverse(); });
      assertAllowed(f, f.acceptOpts); // order alone is not scope drift
    } finally { cleanup(f.dir); }
  });
  test(`${kind} structurally valid stale approval target cannot authorize current content`, () => {
    const f = kind === 'report' ? acceptedFixture()
      : formalFixture({ mini: kind !== 'plan' });
    try {
      assertAllowed(f, f.acceptOpts);
      const a = kind === 'report' ? f.report.approval : f.approvals[kind];
      saveApproval(f, a, (r) => {
        r.target.id = kind === 'plan' ? 'other-valid-plan-key' : crypto.randomUUID();
      });
      has(query(f, f.acceptOpts), 'APPROVAL_STALE', kind);
    } finally { cleanup(f.dir); }
  });
}

test('current approved target semantic identity/kind/digest must match descriptor', () => {
  const f = formalFixture();
  try {
    const a = f.approvals.design;
    for (const change of [
      (r) => { r.target.id = crypto.randomUUID(); },
      (r) => { r.target.artifactKind = 'report'; },
    ]) {
      saveApproval(f, a, change);
      has(query(f), 'APPROVAL_STALE', 'design');
    }
  } finally { cleanup(f.dir); }
});

test('open questions block even with synthetically seeded approved spec record', () => {
  const f = formalFixture({ approved: false, openQuestions: ['owner must decide'] });
  try {
    const a = approve(f, 'spec', f.spec.artifact.id, 'pending');
    // SYNTHETIC valid approval history solely to exercise the gate defense.
    saveApproval(f, a, (r) => {
      r.status = 'approved'; r.revision = 1;
      r.history.push({ at: r.createdAt, event: 'answered', revision: 1,
        status: 'approved', actor: 'synthetic-owner', answer: 'approve', comment: null });
    });
    approve(f, 'design', f.design.artifact.id);
    approve(f, 'task', f.task.id);
    has(query(f), 'APPROVAL_OPEN_QUESTIONS');
  } finally { cleanup(f.dir); }
});

for (const drift of ['spec', 'design', 'task scope', 'plan dependencies']) {
  test(`current ${drift} drift invalidates approved gate`, () => {
    const f = formalFixture({ mini: drift !== 'plan dependencies' });
    try {
      assertAllowed(f);
      if (drift === 'spec') {
        const s = structuredClone(f.spec.artifact);
        s.data.outcome.statement += ' changed';
        s.body = renderSpecification(s.title, s.data);
        fs.writeFileSync(f.spec.file.abs, JSON.stringify(s));
        has(query(f), 'ARTIFACT_DRIFT', 'design');
        has(query(f), 'APPROVAL_NOT_FOUND', 'spec');
      } else if (drift === 'design') {
        const d = prepareDesign(f.ctx, { specId: f.spec.artifact.id,
          title: 'Alternative valid design', body: 'new design decision' });
        applyPlan(f.dir, [d.file]);
        saveTask(f, { ...f.task, designId: d.artifact.id });
        has(query(f), 'APPROVAL_NOT_FOUND', 'design');
        has(query(f), 'APPROVAL_NOT_FOUND', 'task');
      } else if (drift === 'task scope') {
        saveTask(f, { ...f.task, scope: ['src/b'] });
        has(query(f), 'APPROVAL_NOT_FOUND', 'task');
      } else {
        const p = structuredClone(f.formalPlan);
        p.tasks[1].dependsOn = [];
        savePlan(f, p);
        has(query(f), 'APPROVAL_NOT_FOUND', 'plan');
      }
    } finally { cleanup(f.dir); }
  });
}

test('missing/corrupt foreign artifacts and approvals accumulate contextual leaf errors', () => {
  const f = formalFixture({ mini: false });
  try {
    fs.unlinkSync(f.spec.file.abs);
    fs.writeFileSync(f.design.file.abs, '{broken');
    fs.unlinkSync(f.approvals.plan.file.abs);
    const r = query(f);
    has(r, 'ARTIFACT_NOT_FOUND', 'spec');
    has(r, 'ARTIFACT_MALFORMED', 'design');
    has(r, 'APPROVAL_NOT_FOUND', 'plan');
    assert.ok(r.issues.every((i) => !i.message.includes('TypeError')));
  } finally { cleanup(f.dir); }
});

test('multiple missing/corrupt approvals are all reported independently', () => {
  const f = formalFixture();
  try {
    fs.unlinkSync(f.approvals.spec.file.abs);
    fs.writeFileSync(f.approvals.design.file.abs, '{bad');
    fs.unlinkSync(f.approvals.task.file.abs);
    const r = query(f);
    has(r, 'APPROVAL_NOT_FOUND', 'spec');
    has(r, 'APPROVAL_MALFORMED', 'design');
    has(r, 'APPROVAL_NOT_FOUND', 'task');
  } finally { cleanup(f.dir); }
});

test('transitive A->B->C: synthetic B CLOSE cannot hide open A; unrelated future C is irrelevant to A', () => {
  const f = formalFixture({ mini: false, three: true });
  try {
    assertAllowed(f); // C/B need not be CLOSE for A.
    const a = seedState(f, f.task, 'ACT', null);
    const b = getTask(f.ctx, f.formalPlan.tasks[1].id);
    seedState(f, b, 'CLOSE');
    const p = structuredClone(f.formalPlan);
    for (const ref of p.tasks) ref.id = ref.id.toUpperCase();
    savePlan(f, p);
    approve(f, 'plan', p.key);
    const r = query(f, { taskId: p.tasks[2].id });
    has(r, 'PLAN_DEPENDENCY_OPEN', "'a'");
    assert.ok(!r.issues.some((i) => i.code === 'PLAN_DEPENDENCY_OPEN'
      && i.message.includes("'b'")));
    seedState(f, a, 'CLOSE');
    assertAllowed(f, { taskId: p.tasks[2].id });
  } finally { cleanup(f.dir); }
});

test('726: ABANDON ancestor with a terminal disposition satisfies (superseded); without one it still blocks', () => {
  const f = formalFixture({ mini: false, three: true });
  try {
    const [aRef, bRef, cRef] = f.formalPlan.tasks;
    // A was dropped as superseded by its own dependent chain and then
    // ABANDONed (the justified-disposition drop path): the direct
    // dependent B and the transitive dependent C (via CLOSEd B) both
    // pass the ACT dependency gate, matching readiness/blockers.
    updateTaskMeta(f.ctx, { id: aRef.id,
      expectedRevision: getTask(f.ctx, aRef.id).revision,
      disposition: { kind: 'discarded', reason: 'superseded por C',
        by: 'fixture-owner' } });
    seedState(f, getTask(f.ctx, aRef.id), 'ABANDON', null);
    seedState(f, getTask(f.ctx, bRef.id), 'CLOSE');
    assertAllowed(f, { taskId: bRef.id });
    assertAllowed(f, { taskId: cRef.id });
    // ABANDON without a terminal disposition is still an open
    // dependency, fail-closed for direct and transitive dependents.
    saveTask(f, { ...getTask(f.ctx, aRef.id), disposition: null });
    has(query(f, { taskId: bRef.id }), 'PLAN_DEPENDENCY_OPEN', "'a'");
    has(query(f, { taskId: cRef.id }), 'PLAN_DEPENDENCY_OPEN', "'a'");
    // Non-terminal ancestors keep blocking in PLAN and in ACT.
    seedState(f, getTask(f.ctx, aRef.id), 'PLAN', null);
    has(query(f, { taskId: bRef.id }), 'PLAN_DEPENDENCY_OPEN', "'a'");
    seedState(f, getTask(f.ctx, aRef.id), 'ACT', null);
    has(query(f, { taskId: bRef.id }), 'PLAN_DEPENDENCY_OPEN', "'a'");
  } finally { cleanup(f.dir); }
});

test('726: ABANDON satisfaction is limited to discarded/cancelled (workflow terminalDispositions)', () => {
  const f = formalFixture({ mini: false, three: true });
  try {
    const [aRef, bRef, cRef] = f.formalPlan.tasks;
    seedState(f, getTask(f.ctx, bRef.id), 'CLOSE');
    const setAbandonedKind = (kind) => {
      updateTaskMeta(f.ctx, { id: aRef.id,
        expectedRevision: getTask(f.ctx, aRef.id).revision,
        disposition: { kind, reason: 'fixture disposition',
          by: 'fixture-owner' } });
      seedState(f, getTask(f.ctx, aRef.id), 'ABANDON', null);
    };
    // ABANDON + cancelled is a workflow terminal disposition: the
    // direct dependent satisfies the ACT gate.
    setAbandonedKind('cancelled');
    assertAllowed(f, { taskId: bRef.id });
    // ABANDON + deferred is only a dropped label (task 256, non-ABANDON):
    // it blocks the direct dependent and, through CLOSEd B, the
    // transitive dependent C.
    setAbandonedKind('deferred');
    has(query(f, { taskId: bRef.id }), 'PLAN_DEPENDENCY_OPEN', "'a'");
    has(query(f, { taskId: cRef.id }), 'PLAN_DEPENDENCY_OPEN', "'a'");
    // ABANDON + icebox / future likewise never satisfy a dependent.
    setAbandonedKind('icebox');
    has(query(f, { taskId: bRef.id }), 'PLAN_DEPENDENCY_OPEN', "'a'");
    setAbandonedKind('future');
    has(query(f, { taskId: bRef.id }), 'PLAN_DEPENDENCY_OPEN', "'a'");
  } finally { cleanup(f.dir); }
});

test('public closed input/locator/own task errors are structured and read-only', () => {
  const f = lightFixture();
  try {
    for (const [input, code] of [
      [null, 'INVALID_ARGS'], [[], 'INVALID_ARGS'], ['x', 'INVALID_ARGS'],
      [{}, 'INVALID_ID'], [{ taskId: f.task.id, unknown: 1 }, 'UNKNOWN_KEY'],
      [{ taskId: [f.task.id] }, 'INVALID_ID'],
      [{ taskId: crypto.randomUUID() }, 'TASK_NOT_FOUND'],
      [{ taskId: f.task.id, to: 'CLOSE' }, 'INVALID_STATE'],
      [{ taskId: f.task.id, to: null }, 'INVALID_STATE'],
      [{ taskId: f.task.id, outcomeEvidenceId: crypto.randomUUID() }, 'INVALID_ARGS'],
      [{ taskId: f.task.id, to: 'ACCEPT', outcomeEvidenceId: [] }, 'INVALID_ARGS'],
      [{ taskId: f.task.id, to: 'ACCEPT', outcomeEvidenceId: null }, 'INVALID_ARGS'],
      [{ taskId: f.task.id, to: 'ACCEPT', outcomeEvidenceId: 'bad' }, 'INVALID_ARGS'],
    ]) {
      const before = snapshot(f.dir);
      assert.throws(() => checkMethodology(f.ctx, input), (e) => e.code === code);
      assert.deepEqual(snapshot(f.dir), before);
    }
    fs.writeFileSync(taskFilePath(f.ctx, f.task.id), '{bad');
    assert.throws(() => query(f), (e) => e.code === 'TASK_MALFORMED');
  } finally { cleanup(f.dir); }
});

test('light current scope resolution rejects a real new junction in ACT and ACCEPT', () => {
  const f = lightFixture();
  try {
    assertAllowed(f);
    f.task = seedState(f, f.task, 'REVIEW', { checks: verification().checks });
    assertAllowed(f, { to: 'ACCEPT' });
    fs.mkdirSync(path.join(f.dir, 'src'));
    fs.mkdirSync(path.join(f.dir, 'actual-target'));
    fs.symlinkSync(path.join(f.dir, 'actual-target'), path.join(f.dir, 'src/a'), 'junction');
    assert.ok(fs.lstatSync(path.join(f.dir, 'src/a')).isSymbolicLink());
    has(query(f), 'SYMLINK_REJECTED', 'scope');
    has(query(f, { to: 'ACCEPT' }), 'SYMLINK_REJECTED', 'scope');
  } finally { cleanup(f.dir); }
});

test('missing plan plus missing spec preserves multiple contextual foreign errors', () => {
  const f = formalFixture({ mini: false });
  try {
    assertAllowed(f);
    fs.unlinkSync(f.spec.file.abs);
    fs.unlinkSync(path.join(f.dir, f.ctx.config.paths.plans, `${f.formalPlan.key}.json`));
    const r = query(f);
    has(r, 'ARTIFACT_NOT_FOUND', 'spec');
    has(r, 'PLAN_NOT_FOUND', 'plan');
  } finally { cleanup(f.dir); }
});

for (const change of ['spec', 'design', 'task scope', 'plan']) {
  test(`old outcome rejects current ${change} drift after re-approval of healthy bindings`, () => {
    const f = acceptedFixture({ mini: change !== 'plan' });
    try {
      if (change === 'spec') {
        const s = structuredClone(f.spec.artifact);
        s.data.outcome.statement += ' changed current outcome';
        s.body = renderSpecification(s.title, s.data);
        fs.writeFileSync(f.spec.file.abs, JSON.stringify(s));
        const d = prepareDesign(f.ctx, {
          specId: s.id, title: 'Rebound design', body: 'coherent current design',
        });
        applyPlan(f.dir, [d.file]);
        f.design = d;
        f.task = saveTask(f, { ...f.task, designId: d.artifact.id });
      } else if (change === 'design') {
        const d = prepareDesign(f.ctx, {
          specId: f.task.specId, title: 'Alternative design', body: 'different design',
        });
        applyPlan(f.dir, [d.file]);
        f.design = d;
        f.task = saveTask(f, { ...f.task, designId: d.artifact.id });
      } else if (change === 'task scope') {
        f.task = saveTask(f, { ...f.task, scope: ['src/b'] });
      } else {
        const p = structuredClone(f.formalPlan);
        p.tasks[1].dependsOn = [];
        savePlan(f, p);
      }
      // Only content-bound approvals are renewed; the report remains old.
      // Spec/design unchanged in some cases already have identical files.
      // Reuse existing approved records instead of re-applying pending files.
      for (const [kind, id] of [['spec', f.task.specId], ['design', f.task.designId],
        [f.formalPlan ? 'plan' : 'task', f.formalPlan?.key ?? f.task.id]]) {
        const desc = describeApprovalTarget(f.ctx, approvalTarget(kind, id));
        try { assert.equal(getApproval(f.ctx, desc.target.digest).status, 'approved'); }
        catch (e) {
          if (e.code !== 'APPROVAL_NOT_FOUND') throw e;
          approve(f, kind, id);
        }
      }
      assertAllowed(f);
      has(query(f, f.acceptOpts), 'OUTCOME_BINDING_MISMATCH', ({
        spec: 'specDigest', design: 'designDigest',
        'task scope': 'taskDigest', plan: 'planDigest',
      })[change]);
      const current = outcome(f);
      assertAllowed(f, { to: 'ACCEPT', outcomeEvidenceId: current.artifact.id });
    } finally { cleanup(f.dir); }
  });
}

for (const coverage of ['unknown', 'missing', 'extra', 'casefold']) {
  test(`formal ACCEPT coverage ${coverage} is compared against THIS task assignments`, () => {
    const f = formalFixture();
    try {
      const v = formalVerification(f, coverage === 'extra' ? ['S1', 'S2']
        : coverage === 'unknown' ? ['S3'] : ['S1']);
      if (coverage === 'missing') delete v.coverage;
      if (coverage === 'casefold') {
        v.coverage[0].requirementId = 'r1'; v.coverage[0].scenarioId = 's1';
      }
      f.task = seedState(f, f.task, 'REVIEW', v);
      const r = outcome(f);
      const opts = { to: 'ACCEPT', outcomeEvidenceId: r.artifact.id.toUpperCase() };
      if (coverage === 'casefold') {
        assertAllowed(f, opts);
        assert.equal(getTask(f.ctx, f.task.id).verification.coverage[0].scenarioId, 's1');
      } else has(query(f, opts), 'SCENARIO_COVERAGE_MISMATCH');
    } finally { cleanup(f.dir); }
  });
}

for (const error of ['duplicate', 'index']) {
  test(`own task structurally invalid coverage ${error} keeps D1 getter error`, () => {
    const f = formalFixture();
    try {
      const t = seedState(f, f.task);
      if (error === 'duplicate') t.verification.coverage.push(t.verification.coverage[0]);
      else t.verification.coverage[0].checkIndexes = [1];
      fs.writeFileSync(taskFilePath(f.ctx, t.id), JSON.stringify(t));
      assert.throws(() => query(f, { to: 'ACCEPT' }), (e) => e.code === 'TASK_MALFORMED');
    } finally { cleanup(f.dir); }
  });
}

test('formal ACCEPT missing locator and independent verification/review errors accumulate', () => {
  const f = formalFixture();
  try {
    const r = query(f, { to: 'ACCEPT' });
    has(r, 'INVALID_EVIDENCE', 'verification');
    has(r, 'INVALID_EVIDENCE', 'review');
    has(r, 'OUTCOME_REQUIRED');
  } finally { cleanup(f.dir); }
});

for (const kind of ['V1 report', 'wrong artifact', 'missing report', 'corrupt report']) {
  test(`formal ACCEPT rejects ${kind} from otherwise approved baseline`, () => {
    const f = acceptedFixture();
    try {
      let id;
      if (kind === 'V1 report') {
        const p = prepareArtifact(f.ctx, 'report', { title: 'Old report', body: 'legacy' });
        applyPlan(f.dir, [p.file]); id = p.artifact.id;
      } else if (kind === 'wrong artifact') id = f.design.artifact.id;
      else if (kind === 'missing report') id = crypto.randomUUID();
      else {
        id = f.report.artifact.id;
        fs.writeFileSync(f.report.file.abs, '{bad');
      }
      const r = query(f, { to: 'ACCEPT', outcomeEvidenceId: id });
      has(r, kind === 'V1 report' ? 'OUTCOME_BINDING_MISMATCH'
        : kind === 'corrupt report' ? 'ARTIFACT_MALFORMED' : 'ARTIFACT_NOT_FOUND');
    } finally { cleanup(f.dir); }
  });
}

for (const field of ['taskId', 'taskRevision', 'taskDigest', 'specId',
  'specDigest', 'designDigest', 'planDigest', 'verificationDigest']) {
  test(`formal ACCEPT report field ${field} compared to current records/revision`, () => {
    const f = acceptedFixture({ mini: field !== 'planDigest' });
    try {
      const report = structuredClone(f.report.artifact);
      if (field === 'taskId') {
        report.data.taskId = createTask(f.ctx, {
          title: 'Other real task', contract: 'C', authorContext: 'fixture',
          scope: ['src/a'], methodology: assessment(),
        }).id;
      } else if (field.endsWith('Id')) report.data[field] = crypto.randomUUID();
      else if (field === 'taskRevision') report.data[field] -= 1;
      else report.data[field] = '0'.repeat(64);
      fs.writeFileSync(f.report.file.abs, JSON.stringify(report));
      approve(f, 'report', report.id);
      has(query(f, f.acceptOpts), 'OUTCOME_BINDING_MISMATCH', field);
    } finally { cleanup(f.dir); }
  });
}

test('report UUID case spelling is semantic, nine field shape stays frozen', () => {
  const f = acceptedFixture();
  try {
    const report = structuredClone(f.report.artifact);
    report.data.taskId = report.data.taskId.toUpperCase();
    report.data.specId = report.data.specId.toUpperCase();
    fs.writeFileSync(f.report.file.abs, JSON.stringify(report));
    approve(f, 'report', report.id);
    assertAllowed(f, f.acceptOpts);
    assert.equal(Object.keys(report.data).length, 9);
  } finally { cleanup(f.dir); }
});

test('report approval independently required/revocable; plan approval alone is insufficient', () => {
  const f = acceptedFixture({ mini: false });
  try {
    fs.unlinkSync(f.report.approval.file.abs);
    has(query(f, f.acceptOpts), 'APPROVAL_NOT_FOUND', 'report');
    const a = approve(f, 'report', f.report.artifact.id);
    assertAllowed(f, f.acceptOpts);
    reanswer(f, a, 'revoke');
    has(query(f, f.acceptOpts), 'APPROVAL_NOT_APPROVED', 'report');
  } finally { cleanup(f.dir); }
});

test('current verification/revision drift invalidates report even with unchanged static approval', () => {
  const f = acceptedFixture();
  try {
    const t = structuredClone(f.task);
    t.verification.checks[0].evidence = 'changed declared evidence';
    saveTask(f, t);
    has(query(f, f.acceptOpts), 'OUTCOME_BINDING_MISMATCH', 'verificationDigest');
    t.verification = f.task.verification;
    t.revision += 1;
    t.history.push({ at: t.createdAt, event: 'synthetic', revision: t.revision });
    saveTask(f, t);
    has(query(f, f.acceptOpts), 'OUTCOME_BINDING_MISMATCH', 'taskRevision');
  } finally { cleanup(f.dir); }
});

test('formal current review is required; explicit waiver works without fabricated query state', () => {
  const f = acceptedFixture();
  try {
    saveTask(f, { ...f.task, review: null });
    has(query(f, f.acceptOpts), 'INVALID_EVIDENCE', 'review');
    saveTask(f, { ...f.task, review: waiver() });
    assertAllowed(f, f.acceptOpts);
    // Query replaces locator in a clone, preserving stored checks/review/revision.
    assert.equal(getTask(f.ctx, f.task.id).verification.outcomeEvidenceId, undefined);
  } finally { cleanup(f.dir); }
});

test('researchEscalation: 3 VERIFY->ACT reworks block ->ACT until RESEARCH visit', () => {
  const f = lightFixture({ mode: 'organic-sdd' });
  try {
    const t = (from, to, revision) => ({ at: f.task.createdAt,
      event: 'transition', from, to, revision });
    const base = { at: f.task.createdAt, event: 'created',
      state: 'PLAN', revision: 0 };
    const threeReworks = [
      base, t('PLAN', 'ACT', 1), t('ACT', 'VERIFY', 2),
      t('VERIFY', 'ACT', 3), t('ACT', 'VERIFY', 4),
      t('VERIFY', 'ACT', 5), t('ACT', 'VERIFY', 6),
      t('VERIFY', 'ACT', 7), t('ACT', 'VERIFY', 8),
    ];
    saveTask(f, { ...f.task, state: 'VERIFY',
      verification: verification(), history: threeReworks });
    has(query(f, { to: 'ACT' }), 'RESEARCH_ESCALATION_REQUIRED',
      'rework cycle');
    // Two reworks stay under the authored threshold.
    saveTask(f, { ...f.task, history: threeReworks.slice(0, 6) });
    assertAllowed(f, { to: 'ACT' });
    // A RESEARCH visit after the last rework clears the escalation.
    saveTask(f, { ...f.task, history: [...threeReworks,
      t('VERIFY', 'COLLATERAL', 9), t('COLLATERAL', 'RESEARCH', 10)] });
    assertAllowed(f, { to: 'ACT' });
    // A RESEARCH visit BEFORE the last rework does not count.
    saveTask(f, { ...f.task, history: [
      base, t('PLAN', 'ACT', 1), t('ACT', 'VERIFY', 2),
      t('VERIFY', 'ACT', 3), t('ACT', 'VERIFY', 4),
      t('VERIFY', 'COLLATERAL', 5), t('COLLATERAL', 'RESEARCH', 6),
      t('RESEARCH', 'ACT', 7), t('ACT', 'VERIFY', 8),
      t('VERIFY', 'ACT', 9), t('ACT', 'VERIFY', 10),
      t('VERIFY', 'ACT', 11), t('ACT', 'VERIFY', 12)] });
    has(query(f, { to: 'ACT' }), 'RESEARCH_ESCALATION_REQUIRED');
  } finally { cleanup(f.dir); }
});

test('researchEscalation: rework via COLLATERAL/EVALUATE detours counts too', () => {
  const f = lightFixture({ mode: 'organic-sdd' });
  try {
    const t = (from, to, revision) => ({ at: f.task.createdAt,
      event: 'transition', from, to, revision });
    const base = { at: f.task.createdAt, event: 'created',
      state: 'PLAN', revision: 0 };
    // Three returns to ACT through downstream-gate detours — no direct
    // VERIFY->ACT edge exists, so a VERIFY-only counter saw zero reworks.
    saveTask(f, { ...f.task, state: 'VERIFY',
      verification: verification(), history: [
        base, t('PLAN', 'ACT', 1), t('ACT', 'VERIFY', 2),
        t('VERIFY', 'COLLATERAL', 3), t('COLLATERAL', 'ACT', 4),
        t('ACT', 'VERIFY', 5), t('VERIFY', 'EVALUATE', 6),
        t('EVALUATE', 'ACT', 7), t('ACT', 'VERIFY', 8),
        t('VERIFY', 'ACT', 9), t('ACT', 'VERIFY', 10)] });
    has(query(f, { to: 'ACT' }), 'RESEARCH_ESCALATION_REQUIRED');
    // RESEARCH -> ACT is the sanctioned escape: never a rework and it
    // does not move the last-rework cursor — a RESEARCH visit after the
    // last counted rework still clears the escalation.
    saveTask(f, { ...f.task, history: [
      base, t('PLAN', 'ACT', 1), t('ACT', 'VERIFY', 2),
      t('VERIFY', 'ACT', 3), t('ACT', 'VERIFY', 4),
      t('VERIFY', 'COLLATERAL', 5), t('COLLATERAL', 'ACT', 6),
      t('ACT', 'VERIFY', 7), t('VERIFY', 'EVALUATE', 8),
      t('EVALUATE', 'ACT', 9), t('ACT', 'VERIFY', 10),
      t('VERIFY', 'COLLATERAL', 11), t('COLLATERAL', 'RESEARCH', 12),
      t('RESEARCH', 'ACT', 13), t('ACT', 'VERIFY', 14)] });
    assertAllowed(f, { to: 'ACT' });
  } finally { cleanup(f.dir); }
});

test('researchEscalation: first PLAN->ACT of a new task is never a rework', () => {
  const f = lightFixture({ mode: 'organic-sdd' });
  try {
    const t = (from, to, revision) => ({ at: f.task.createdAt,
      event: 'transition', from, to, revision });
    const base = { at: f.task.createdAt, event: 'created',
      state: 'PLAN', revision: 0 };
    // New task: the legitimate first implementation must stay unpenalized.
    saveTask(f, { ...f.task, state: 'ACT', revision: 1,
      history: [base, t('PLAN', 'ACT', 1)] });
    assertAllowed(f, { to: 'ACT' });
    // A single STALL -> PLAN -> ACT re-entry after one attempt is rework,
    // but one rework is still under the authored threshold (3).
    saveTask(f, { ...f.task, state: 'ACT', revision: 5,
      history: [base, t('PLAN', 'ACT', 1), t('ACT', 'VERIFY', 2),
        t('VERIFY', 'STALL', 3), t('STALL', 'PLAN', 4),
        t('PLAN', 'ACT', 5)] });
    assertAllowed(f, { to: 'ACT' });
  } finally { cleanup(f.dir); }
});

test('researchEscalation: STALL->PLAN->ACT rework loop after VERIFY is counted', () => {
  // Regression for the anti-thrash bypass: the cycle the error message
  // suggests as an escape (VERIFY -> STALL -> PLAN -> ACT) re-entered ACT
  // from PLAN, a FORWARD_SOURCES member, so the counter stayed at zero and
  // RESEARCH_ESCALATION_REQUIRED was avoidable indefinitely.
  const f = lightFixture({ mode: 'organic-sdd' });
  try {
    const t = (from, to, revision) => ({ at: f.task.createdAt,
      event: 'transition', from, to, revision });
    const base = { at: f.task.createdAt, event: 'created',
      state: 'PLAN', revision: 0 };
    const cycles = (start, n) => {
      const out = [];
      for (let i = 0; i < n; i += 1) {
        const r = start + i * 4;
        out.push(t('ACT', 'VERIFY', r), t('VERIFY', 'STALL', r + 1),
          t('STALL', 'PLAN', r + 2), t('PLAN', 'ACT', r + 3));
      }
      return out;
    };
    const head = [base, t('PLAN', 'ACT', 1)];
    // Two cycles remain under revisitDesignAfterAttemptsWithoutProgress.
    saveTask(f, { ...f.task, state: 'ACT', revision: 9,
      history: [...head, ...cycles(2, 2)] });
    assertAllowed(f, { to: 'ACT' });
    // Three cycles reach the threshold: exactly the PLAN->ACT re-entries.
    saveTask(f, { ...f.task, state: 'ACT', revision: 13,
      history: [...head, ...cycles(2, 3)] });
    has(query(f, { to: 'ACT' }), 'RESEARCH_ESCALATION_REQUIRED',
      '3 rework cycle(s)');
  } finally { cleanup(f.dir); }
});

test('researchEscalation: RESEARCH after the last STALL->PLAN->ACT rework clears it', () => {
  const f = lightFixture({ mode: 'organic-sdd' });
  try {
    const t = (from, to, revision) => ({ at: f.task.createdAt,
      event: 'transition', from, to, revision });
    const base = { at: f.task.createdAt, event: 'created',
      state: 'PLAN', revision: 0 };
    const cycles = (start, n) => {
      const out = [];
      for (let i = 0; i < n; i += 1) {
        const r = start + i * 4;
        out.push(t('ACT', 'VERIFY', r), t('VERIFY', 'STALL', r + 1),
          t('STALL', 'PLAN', r + 2), t('PLAN', 'ACT', r + 3));
      }
      return out;
    };
    const head = [base, t('PLAN', 'ACT', 1)];
    // Sanctioned escape after the last counted rework.
    saveTask(f, { ...f.task, state: 'ACT', revision: 17,
      history: [...head, ...cycles(2, 3), t('ACT', 'VERIFY', 14),
        t('VERIFY', 'COLLATERAL', 15), t('COLLATERAL', 'RESEARCH', 16),
        t('RESEARCH', 'ACT', 17)] });
    assertAllowed(f, { to: 'ACT' });
    // A RESEARCH visit before the last counted rework does not clear it.
    saveTask(f, { ...f.task, state: 'ACT', revision: 22,
      history: [...head, ...cycles(2, 1), t('ACT', 'VERIFY', 6),
        t('VERIFY', 'COLLATERAL', 7), t('COLLATERAL', 'RESEARCH', 8),
        t('RESEARCH', 'ACT', 9), ...cycles(10, 3)] });
    has(query(f, { to: 'ACT' }), 'RESEARCH_ESCALATION_REQUIRED',
      '4 rework cycle(s)');
  } finally { cleanup(f.dir); }
});
