// SPDX-License-Identifier: Apache-2.0
// R4/S7-S8 and R5/S9-S10: methodology replacement discipline and the
// continuing fail-closed lineage gate for governed formal-binding migrations.
// Fixture transitions/evidence are synthetic attestations; migration writes
// themselves use the real journaled core APIs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { applyPlan } from '../src/core/bootstrap.mjs';
import {
  answerApproval, describeApprovalTarget, getApproval, prepareApproval,
} from '../src/core/approvals.mjs';
import { canonicalDigest } from '../src/core/digests.mjs';
import {
  applyMigration, createMigration,
} from '../src/core/migrations.mjs';
import {
  ackJournalEvent, compactJournal, getJournalOperation,
} from '../src/core/journal.mjs';
import {
  checkMethodology, evaluateMethodology,
} from '../src/core/methodology.mjs';
import { renderMigration } from '../src/core/migration-data.mjs';
import { prepareClarification } from '../src/core/clarify.mjs';
import { prepareDesign, prepareSpecification } from '../src/core/specifications.mjs';
import { createTask, getTask, taskFilePath } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  assessment, approve, fresh, outcome, saveTask, verification,
} from './methodology-fixtures.mjs';
import {
  bootstrappedMiniCtx, cleanup, readJson, writeJson,
} from './helpers.mjs';

const MIGRATION_EVENT = 'formal-binding-migration';

function beforeAssessment() {
  return assessment({ uncertainty: 'unresolved', preferredRoute: 'sdd' });
}

function afterAssessment() {
  return assessment({ uncertainty: 'resolved', preferredRoute: 'sdd' });
}

function approveArtifact(f, artifactKind, id) {
  const desc = describeApprovalTarget(f.ctx, {
    kind: 'artifact', artifactKind, id,
  });
  const prepared = prepareApproval(f.ctx, { target: desc.target });
  applyPlan(f.dir, [prepared.file]);
  answerApproval(f.ctx, {
    id: prepared.approval.id,
    expectedRevision: 0,
    expectedTargetDigest: desc.target.digest,
    answer: 'approve',
    actor: 'fixture-owner',
    comment: 'fixture approval',
  });
  return getApproval(f.ctx, prepared.approval.id);
}

function revoke(f, approval) {
  const current = getApproval(f.ctx, approval.id);
  return answerApproval(f.ctx, {
    id: current.id,
    expectedRevision: current.revision,
    expectedTargetDigest: current.target.digest,
    answer: 'revoke',
    actor: 'fixture-owner',
    comment: 'explicit fixture revocation',
  });
}

function baseFixture({ openQuestions = [] } = {}) {
  const f = bootstrappedMiniCtx();
  const workspace = prepareWorkspace(f.ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(f.dir, [workspace.file]);
  f.workspace = workspace.workspace;
  f.areaIds = workspace.workspace.areas.map((area) => area.id);
  f.bound = bindWorkspace(f.ctx, { areaIds: f.areaIds });

  f.before = beforeAssessment();
  f.after = afterAssessment();
  f.task = createTask(f.ctx, {
    title: 'Legacy unbound formal task',
    contract: 'Bind the reviewed spec/design pair exactly once.',
    authorContext: 'legacy-author-context',
    scope: ['src/a'],
    methodology: f.before,
    priority: null,
  });
  f.spec = prepareSpecification(f.ctx, {
    originalRequest: 'lineage gate fixture specification',
    title: 'Lineage gate fixture spec',
    outcome: { statement: 'bound outcome', evidencePlan: 'declared checks' },
    requirements: [{
      id: 'R1',
      statement: 'Bind exactly once',
      scenarios: [
        { id: 'S1', given: 'pristine task', when: 'apply', then: 'bound once' },
        { id: 'S2', given: 'invalid lineage', when: 'gate', then: 'fail closed' },
      ],
    }],
    scope: ['src/a'],
    openQuestions,
  });
  applyPlan(f.dir, [f.spec.file]);
  f.design = prepareDesign(f.ctx, {
    specId: f.spec.artifact.id,
    title: 'Lineage gate fixture design',
    body: 'Declared fixture design for the migration binding.',
  });
  applyPlan(f.dir, [f.design.file]);
  f.input = {
    taskId: f.task.id,
    expectedTaskRevision: f.task.revision,
    specId: f.spec.artifact.id,
    designId: f.design.artifact.id,
    scenarioRefs: [{ requirementId: 'R1', scenarioId: 'S1' }],
    methodology: f.after,
    areaIds: [...f.areaIds],
    reason: 'Fixture-approved first-time formal binding repair.',
    references: ['src/a'],
  };
  return f;
}

function approveForeign(f) {
  f.specApproval = approveArtifact(f, 'spec', f.spec.artifact.id);
  f.designApproval = approveArtifact(f, 'design', f.design.artifact.id);
}

function createFixtureMigration(f, { approveMigration = true } = {}) {
  approveForeign(f);
  f.created = createMigration(f.ctx, f.bound, f.input);
  f.migration = f.created.artifact;
  f.migrationRel = `${f.ctx.config.paths.plans}/migrations/${f.migration.id}.json`;
  if (approveMigration) {
    f.migrationApproval = approveArtifact(f, 'migration', f.migration.id);
  }
  return f;
}

function migrationFixture(options = {}) {
  const f = baseFixture(options);
  return createFixtureMigration(f, options);
}

function appliedFixture() {
  const f = migrationFixture();
  const beforeBytes = fs.readFileSync(taskFilePath(f.ctx, f.task.id));
  f.beforeBytes = beforeBytes;
  f.applied = applyMigration(f.ctx, f.bound, f.migration.id, {
    expectedRevision: f.task.revision,
  });
  assert.equal(f.applied.status, 'committed');
  f.migrated = getTask(f.ctx, f.task.id);
  return f;
}

function approvedMigratedFixture() {
  const f = appliedFixture();
  f.taskApproval = approve(f, 'task', f.task.id);
  return f;
}

function assertLineageBlocked(result) {
  assert.equal(result.allowed, false);
  assert.ok(result.issues.some((i) => i.code === 'MIGRATION_LINEAGE_INVALID'),
    JSON.stringify(result.issues));
}

function assertNoLineageIssue(result) {
  assert.ok(!result.issues.some((i) => i.code === 'MIGRATION_LINEAGE_INVALID'),
    JSON.stringify(result.issues));
}

function mutationEvent(task) {
  return task.history.find((h) => h.event === MIGRATION_EVENT);
}

function journalPaths(f, operationId, eventId) {
  const loaded = getJournalOperation(f.bound, operationId);
  const event = loaded.intent.events.find((item) => item.eventId === eventId);
  const journal = path.join(f.dir, ...`${f.ctx.config.paths.state}/journal`.split('/'));
  return {
    loaded,
    event,
    commit: path.join(journal, 'operations', operationId, 'commit.json'),
    postimage: path.join(journal, 'snapshots', `${event.sourceHash}.blob`),
    preimage: path.join(journal, 'snapshots', `${event.previousHash}.blob`),
  };
}

function seedReviewAfterMigration(f) {
  const current = getTask(f.ctx, f.task.id);
  const base = Date.parse(current.updatedAt);
  const moves = [
    ['PLAN', 'ACT'], ['ACT', 'VERIFY'], ['VERIFY', 'EVALUATE'], ['EVALUATE', 'REVIEW'],
  ];
  let revision = current.revision;
  const events = moves.map(([from, to], index) => {
    revision += 1;
    return {
      at: new Date(base + index + 1).toISOString(),
      event: 'transition',
      from,
      to,
      revision,
      runId: crypto.randomUUID(),
    };
  });
  const next = {
    ...current,
    state: 'REVIEW',
    revision,
    verification: verification(['S1']),
    review: fresh(current),
    updatedAt: events.at(-1).at,
    history: [...current.history, ...events],
  };
  return saveTask(f, next);
}

test('R4/S7: approved replacement produces formal SDD and still requires the normal task approval', () => {
  const f = appliedFixture();
  try {
    assert.equal(f.migrated.methodology.uncertainty, 'resolved');
    assert.equal(f.migrated.specId, f.spec.artifact.id);
    assert.equal(f.migrated.designId, f.design.artifact.id);
    assert.deepEqual(f.migrated.scenarioRefs, [
      { requirementId: 'R1', scenarioId: 'S1' },
    ]);

    const beforeTaskApproval = checkMethodology(f.ctx, {
      taskId: f.task.id, to: 'ACT',
    });
    assert.equal(beforeTaskApproval.route, 'sdd');
    assert.equal(beforeTaskApproval.allowed, false);
    assert.ok(beforeTaskApproval.issues.some((i) =>
      i.code === 'APPROVAL_NOT_FOUND' && i.message.includes('task')),
      JSON.stringify(beforeTaskApproval.issues));
    assertNoLineageIssue(beforeTaskApproval);

    approve(f, 'task', f.task.id);
    const afterTaskApproval = checkMethodology(f.ctx, {
      taskId: f.task.id, to: 'ACT',
    });
    assert.equal(afterTaskApproval.allowed, true,
      JSON.stringify(afterTaskApproval.issues));
    assert.equal(afterTaskApproval.route, 'sdd');
  } finally { cleanup(f.dir); }
});

test('R4/S8: create rejects replacements that mutate preserved facts or do not finish as SDD', () => {
  for (const [name, mutate] of [
    ['request', (input) => { input.methodology.request = 'mutated request'; }],
    ['intent', (input) => { input.methodology.intent = 'read-only'; }],
    ['authorization', (input) => {
      input.methodology.authorization = {
        status: 'authorized', actor: 'another-actor',
        reference: input.methodology.authorization.reference,
      };
    }],
    ['blocked final route', (input) => {
      input.methodology.uncertainty = 'unresolved';
    }],
    ['light final route', (input) => {
      input.methodology.preferredRoute = 'auto';
    }],
  ]) {
    const f = baseFixture();
    try {
      approveForeign(f);
      mutate(f.input);
      const bytes = fs.readFileSync(taskFilePath(f.ctx, f.task.id));
      assert.throws(() => createMigration(f.ctx, f.bound, f.input),
        (e) => e.code === 'MIGRATION_DATA_MALFORMED', name);
      assert.deepEqual(fs.readFileSync(taskFilePath(f.ctx, f.task.id)), bytes, name);
      assert.equal(fs.existsSync(
        path.join(f.dir, ...`${f.ctx.config.paths.plans}/migrations`.split('/'))),
        false, name);
    } finally { cleanup(f.dir); }
  }
});

test('R5/S9: missing migration approval blocks apply before task or journal mutation', () => {
  const f = baseFixture();
  try {
    createFixtureMigration(f, { approveMigration: false });
    const before = fs.readFileSync(taskFilePath(f.ctx, f.task.id));
    assert.throws(() => applyMigration(f.ctx, f.bound, f.migration.id, {
      expectedRevision: f.task.revision,
    }), (e) => e.code === 'MIGRATION_APPROVAL_REQUIRED');
    assert.deepEqual(fs.readFileSync(taskFilePath(f.ctx, f.task.id)), before);
    assert.equal(fs.existsSync(
      path.join(f.dir, ...`${f.ctx.config.paths.state}/journal`.split('/'))), false);
  } finally { cleanup(f.dir); }
});

test('R5/S9: stale artifact digest, revoked spec/design approvals and reopened questions block apply', () => {
  for (const mode of ['stale-artifact', 'revoked-spec', 'revoked-design', 'open-question']) {
    const f = baseFixture({ openQuestions: mode === 'open-question' ? ['owner decision'] : [] });
    try {
      if (mode === 'open-question') {
        const clarification = prepareClarification(f.ctx, {
          specId: f.spec.artifact.id,
          entries: [{ question: 'owner decision', answer: 'fixture decision' }],
        });
        applyPlan(f.dir, [clarification.file]);
        f.clarificationRel = clarification.file.rel;
      }
      createFixtureMigration(f);
      if (mode === 'stale-artifact') {
        const stored = readJson(f.dir, f.migrationRel);
        stored.title = 'Semantically changed approved artifact title';
        stored.body = renderMigration(stored.title, stored.data);
        writeJson(f.dir, f.migrationRel, stored);
      } else if (mode === 'revoked-spec') {
        revoke(f, f.specApproval);
      } else if (mode === 'revoked-design') {
        revoke(f, f.designApproval);
      } else {
        fs.unlinkSync(path.join(f.dir, ...f.clarificationRel.split('/')));
      }
      const before = fs.readFileSync(taskFilePath(f.ctx, f.task.id));
      assert.throws(() => applyMigration(f.ctx, f.bound, f.migration.id, {
        expectedRevision: f.task.revision,
      }), (e) => ['MIGRATION_APPROVAL_REQUIRED', 'APPROVAL_OPEN_QUESTIONS'].includes(e.code),
        mode);
      assert.deepEqual(fs.readFileSync(taskFilePath(f.ctx, f.task.id)), before, mode);
      assert.equal(getTask(f.ctx, f.task.id).revision, f.task.revision, mode);
    } finally { cleanup(f.dir); }
  }
});

test('R5/S10: revoked migration approval blocks ACT, ACCEPT and CLOSE even with normal approvals valid', () => {
  const f = approvedMigratedFixture();
  try {
    const reviewed = seedReviewAfterMigration(f);
    const report = outcome(f, reviewed);
    const acceptCandidate = {
      ...reviewed,
      state: 'ACCEPT',
      revision: reviewed.revision + 1,
      verification: {
        ...reviewed.verification,
        outcomeEvidenceId: report.artifact.id,
      },
    };
    const baselineAccept = evaluateMethodology(f.ctx, acceptCandidate, {
      to: 'ACCEPT', previousRevision: reviewed.revision,
    });
    assert.equal(baselineAccept.allowed, true,
      JSON.stringify(baselineAccept.issues));
    const baselineClose = evaluateMethodology(f.ctx, acceptCandidate, {
      to: 'CLOSE', previousRevision: reviewed.revision + 1,
    });
    assert.equal(baselineClose.allowed, true,
      JSON.stringify(baselineClose.issues));

    revoke(f, f.migrationApproval);
    for (const [to, candidate, previousRevision] of [
      ['ACT', reviewed, reviewed.revision],
      ['ACCEPT', acceptCandidate, reviewed.revision],
      ['CLOSE', acceptCandidate, reviewed.revision + 1],
    ]) {
      assertLineageBlocked(evaluateMethodology(f.ctx, candidate, {
        to, previousRevision,
      }));
    }

    const bytes = fs.readFileSync(taskFilePath(f.ctx, f.task.id));
    assert.throws(() => transitionTask(f.ctx, {
      id: f.task.id, to: 'ACT', expectedRevision: reviewed.revision,
    }), (e) => e.code === 'METHODOLOGY_BLOCKED'
      && Array.isArray(e.issues)
      && e.issues.some((i) => i.code === 'MIGRATION_LINEAGE_INVALID'));
    assert.deepEqual(fs.readFileSync(taskFilePath(f.ctx, f.task.id)), bytes,
      'a fail-closed ACT transition must not mutate the task');
  } finally { cleanup(f.dir); }
});

test('R5/S10: committed archived journal lineage remains valid', () => {
  const f = approvedMigratedFixture();
  try {
    const eventId = f.applied.eventIds[0];
    const { event } = journalPaths(f, f.applied.operationId, eventId);
    ackJournalEvent(f.bound, f.applied.operationId, eventId, {
      backendId: 'fixture-backend',
      remoteNamespace: 'fixture-namespace',
      remoteKey: event.eventId,
      eventDigest: canonicalDigest(event),
      sourceHash: event.sourceHash,
      confirmedAt: new Date().toISOString(),
    });
    const compacted = compactJournal(f.bound);
    assert.deepEqual(compacted.archived, [f.applied.operationId]);
    const result = checkMethodology(f.ctx, { taskId: f.task.id, to: 'ACT' });
    assert.equal(result.allowed, true, JSON.stringify(result.issues));
  } finally { cleanup(f.dir); }
});

for (const [name, corrupt] of [
  ['missing migration artifact', (f) => {
    fs.unlinkSync(path.join(f.dir, ...f.migrationRel.split('/')));
  }],
  ['tampered migration history key', (f) => {
    const task = structuredClone(getTask(f.ctx, f.task.id));
    mutationEvent(task).migrationKey = '0'.repeat(64);
    saveTask(f, task);
  }],
  ['duplicate migration history event', (f) => {
    const task = structuredClone(getTask(f.ctx, f.task.id));
    task.history.push({ ...mutationEvent(task) });
    saveTask(f, task);
  }],
  ['deleted migration history event', (f) => {
    const task = structuredClone(getTask(f.ctx, f.task.id));
    task.history = task.history.filter((h) => h.event !== MIGRATION_EVENT);
    task.updatedAt = task.history.at(-1).at;
    saveTask(f, task);
  }],
  ['uncommitted journal operation', (f) => {
    fs.unlinkSync(journalPaths(f, f.applied.operationId, f.applied.eventIds[0]).commit);
  }],
  ['missing postimage snapshot', (f) => {
    fs.unlinkSync(journalPaths(f, f.applied.operationId, f.applied.eventIds[0]).postimage);
  }],
  ['missing preimage snapshot', (f) => {
    fs.unlinkSync(journalPaths(f, f.applied.operationId, f.applied.eventIds[0]).preimage);
  }],
  ['drifted current static digest', (f) => {
    const task = structuredClone(getTask(f.ctx, f.task.id));
    task.title = 'tampered static task title';
    saveTask(f, task);
  }],
  ['stripped formal methodology metadata', (f) => {
    const task = structuredClone(getTask(f.ctx, f.task.id));
    task.methodology = null;
    task.specId = null;
    task.designId = null;
    task.scenarioRefs = [];
    saveTask(f, task);
  }],
]) {
  test(`R5/S10: ${name} invalidates the later ACT methodology gate`, () => {
    const f = approvedMigratedFixture();
    try {
      const baseline = checkMethodology(f.ctx, { taskId: f.task.id, to: 'ACT' });
      assert.equal(baseline.allowed, true, JSON.stringify(baseline.issues));
      corrupt(f);
      assertLineageBlocked(checkMethodology(f.ctx, {
        taskId: f.task.id, to: 'ACT',
      }));
    } finally { cleanup(f.dir); }
  });
}
