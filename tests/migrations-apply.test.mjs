// SPDX-License-Identifier: Apache-2.0
// Direct handler/core coverage for governed migration application. These
// tests deliberately do not route through src/cli.mjs: the command surface
// registration is owned by another implementation slice.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cmdMigration } from '../src/cli/migrations.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import {
  answerApproval, describeApprovalTarget, getApproval, prepareApproval,
} from '../src/core/approvals.mjs';
import { canonicalDigest } from '../src/core/digests.mjs';
import {
  getJournalOperation, readJournalSnapshot, recoverJournalOperation,
} from '../src/core/journal.mjs';
import { prepareMigrationArtifact } from '../src/core/migrations.mjs';
import { prepareDesign, prepareSpecification } from '../src/core/specifications.mjs';
import { createTask, getTask, taskFilePath } from '../src/core/tasks.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { assessment } from './methodology-fixtures.mjs';
import {
  bootstrappedMiniCtx, cleanup, readJson, writeJson,
} from './helpers.mjs';

function sha256Bytes(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function tree(root) {
  const out = {};
  function walk(abs, rel = '') {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      const full = path.join(abs, entry.name);
      if (entry.isDirectory()) {
        out[next] = 'directory';
        walk(full, next);
      } else if (entry.isFile()) {
        out[next] = sha256Bytes(fs.readFileSync(full));
      } else {
        out[next] = 'other';
      }
    }
  }
  walk(root);
  return out;
}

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

function migrationInput(f, before, after) {
  return {
    title: 'Bind pristine legacy task',
    references: ['src/a'],
    operation: 'bind-formal-task',
    task: {
      id: f.task.id,
      title: f.task.title,
      contract: f.task.contract,
      authorContext: f.task.authorContext,
      scope: [...f.task.scope],
      createdAt: f.task.createdAt,
      observedRevision: f.task.revision,
    },
    binding: {
      specId: f.spec.artifact.id,
      specDigest: canonicalDigest(f.spec.artifact),
      designId: f.design.artifact.id,
      designDigest: canonicalDigest(f.design.artifact),
      planKey: null,
      scenarioRefs: [{ requirementId: 'R1', scenarioId: 'S1' }],
    },
    methodology: { change: 'replace', before, after },
    areaIds: [...f.areaIds],
    reason: 'Fixture-approved first-time formal binding repair.',
  };
}

function migrationFixture() {
  const f = bootstrappedMiniCtx();
  const workspace = prepareWorkspace(f.ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(f.dir, [workspace.file]);
  f.workspace = workspace.workspace;
  f.areaIds = workspace.workspace.areas.map((area) => area.id);
  f.bound = bindWorkspace(f.ctx, { areaIds: f.areaIds });

  const before = beforeAssessment();
  const after = afterAssessment();
  f.task = createTask(f.ctx, {
    title: 'Legacy unbound formal task',
    contract: 'Bind the reviewed spec/design pair exactly once.',
    authorContext: 'legacy-author-context',
    scope: ['src/a'],
    methodology: before,
    priority: null, // canonical V3 semantic shape; no semantic priority change
  });

  f.spec = prepareSpecification(f.ctx, {
    originalRequest: 'migration fixture specification',
    title: 'Migration fixture spec',
    outcome: { statement: 'bound outcome', evidencePlan: 'declared checks' },
    requirements: [{
      id: 'R1',
      statement: 'Bind exactly once',
      scenarios: [
        { id: 'S1', given: 'pristine task', when: 'apply', then: 'bound once' },
        { id: 'S2', given: 'invalid task', when: 'apply', then: 'reject' },
      ],
    }],
    scope: ['src/a'],
    openQuestions: [],
  });
  applyPlan(f.dir, [f.spec.file]);
  f.design = prepareDesign(f.ctx, {
    specId: f.spec.artifact.id,
    title: 'Migration fixture design',
    body: 'Declared fixture design for the migration binding.',
  });
  applyPlan(f.dir, [f.design.file]);
  f.specApproval = approveArtifact(f, 'spec', f.spec.artifact.id);
  f.designApproval = approveArtifact(f, 'design', f.design.artifact.id);

  f.migration = prepareMigrationArtifact(f.ctx, migrationInput(f, before, after));
  applyPlan(f.dir, [f.migration.file]);
  f.migrationApproval = approveArtifact(f, 'migration', f.migration.artifact.id);
  f.flags = { '--project': f.dir, '--revision': '0' };
  return f;
}

test('migration apply dry-run reports the journaled-update plan and writes nothing', async () => {
  const f = migrationFixture();
  try {
    const before = tree(f.dir);
    const dry = await cmdMigration('apply', [f.migration.artifact.id], f.flags);
    assert.equal(dry.mode, 'dry-run');
    assert.equal(dry.applied, false);
    assert.equal(dry.alreadyApplied, false);
    assert.equal(dry.plan.verb, 'migration apply');
    assert.equal(dry.plan.sourceKind, 'task-migration');
    assert.equal(dry.plan.recordId, f.task.id);
    assert.equal(dry.plan.fromRevision, 0);
    assert.equal(dry.plan.toRevision, 1);
    assert.equal(dry.plan.journalEvents, 1);
    assert.match(dry.plan.previousHash, /^[0-9a-f]{64}$/);
    assert.deepEqual(tree(f.dir), before, 'dry-run must be byte-for-byte clean');

    const listed = await cmdMigration('list', [], { '--project': f.dir });
    assert.equal(listed.malformed.length, 0);
    assert.equal(listed.migrations.length, 1);
    assert.equal(listed.migrations[0].contract.valid, true);
    assert.equal(listed.migrations[0].application.status, 'pending');
    assert.equal(listed.migrations[0].application.eligible, true);
    assert.deepEqual(tree(f.dir), before, 'inspection must remain read-only');
  } finally { cleanup(f.dir); }
});

test('malformed migration artifacts fail before any write or journal mutation', async () => {
  const f = migrationFixture();
  try {
    const stored = readJson(f.dir, f.migration.file.rel);
    stored.data.migrationKey = '0'.repeat(64);
    writeJson(f.dir, f.migration.file.rel, stored);
    const before = tree(f.dir);
    await assert.rejects(
      () => cmdMigration('apply', [f.migration.artifact.id], {
        ...f.flags, '--apply': true,
      }),
      (e) => e.code === 'ARTIFACT_MALFORMED'
        && e.message.includes('migrationKey'),
    );
    assert.deepEqual(tree(f.dir), before);
    assert.equal(fs.existsSync(path.join(f.dir, f.ctx.config.paths.state, 'journal')), false);
  } finally { cleanup(f.dir); }
});

test('owned task records fail closed before any journal write', async () => {
  const f = migrationFixture();
  try {
    const sidecarRel = `${f.ctx.config.paths.state}/record-ownership/task/${f.task.id}.json`;
    writeJson(f.dir, sidecarRel, { marker: 'ownership metadata exists' });
    const before = tree(f.dir);
    await assert.rejects(
      () => cmdMigration('apply', [f.migration.artifact.id], {
        ...f.flags, '--apply': true,
      }),
      (e) => e.code === 'MIGRATION_OWNED_TASK_UNSUPPORTED',
    );
    assert.deepEqual(tree(f.dir), before);
    assert.equal(fs.existsSync(path.join(f.dir, f.ctx.config.paths.state, 'journal')), false);
  } finally { cleanup(f.dir); }
});

test('valid migration application commits one journaled CAS update and retry is idempotent', async () => {
  const f = migrationFixture();
  try {
    const file = taskFilePath(f.ctx, f.task.id);
    const beforeBytes = fs.readFileSync(file);
    const result = await cmdMigration('apply', [f.migration.artifact.id], {
      ...f.flags, '--apply': true,
    });
    assert.equal(result.status, 'committed');
    assert.equal(result.alreadyApplied, false);
    assert.equal(result.journalState, 'confirmed');
    assert.equal(result.taskRevision, 1);
    assert.equal(result.eventIds.length, 1);

    const migrated = getTask(f.ctx, f.task.id);
    assert.equal(migrated.revision, 1);
    assert.equal(migrated.specId, f.spec.artifact.id);
    assert.equal(migrated.designId, f.design.artifact.id);
    assert.equal(migrated.planKey, null);
    assert.deepEqual(migrated.scenarioRefs, [{ requirementId: 'R1', scenarioId: 'S1' }]);
    assert.equal(migrated.methodology.uncertainty, 'resolved');
    const history = migrated.history.at(-1);
    assert.equal(history.event, 'formal-binding-migration');
    assert.equal(history.migrationKey, f.migration.artifact.data.migrationKey);
    assert.equal(history.artifactId, f.migration.artifact.id);
    assert.equal(history.artifactDigest, canonicalDigest(f.migration.artifact));
    assert.equal(history.approvalId, f.migrationApproval.id);
    assert.equal(history.journalOperationId, result.operationId);

    const loaded = getJournalOperation(f.bound, result.operationId);
    assert.equal(loaded.state, 'committed');
    assert.equal(loaded.intent.events.length, 1);
    const event = loaded.intent.events[0];
    assert.equal(event.sourceKind, 'task-migration');
    assert.equal(event.recordId, f.task.id.toLowerCase());
    assert.equal(event.sourceRevision, 0);
    assert.equal(event.previousHash, sha256Bytes(beforeBytes));
    const afterBytes = fs.readFileSync(file);
    assert.equal(event.sourceHash, sha256Bytes(afterBytes));
    assert.deepEqual(readJournalSnapshot(f.bound, result.operationId, event.eventId), afterBytes);

    const retry = await cmdMigration('apply', [f.migration.artifact.id], {
      ...f.flags, '--apply': true,
    });
    assert.equal(retry.status, 'unchanged');
    assert.equal(retry.alreadyApplied, true);
    assert.equal(retry.operationId, result.operationId);
    assert.equal(getTask(f.ctx, f.task.id).revision, 1);

    const shown = await cmdMigration('show', [f.migration.artifact.id], {
      '--project': f.dir,
    });
    assert.equal(shown.application.status, 'applied');
    assert.equal(shown.application.journalOperationId, result.operationId);
  } finally { cleanup(f.dir); }
});

test('apply-phase failure stays unconfirmed, recovers explicitly, and can be retried', async () => {
  const f = migrationFixture();
  try {
    const file = taskFilePath(f.ctx, f.task.id);
    const beforeBytes = fs.readFileSync(file);
    const rename = fs.renameSync;
    let result;
    try {
      fs.renameSync = function patchedRename(from, to, ...args) {
        if (String(to) === String(file)) {
          throw new Error('fixture apply failure before task rename');
        }
        return rename.call(this, from, to, ...args);
      };
      result = await cmdMigration('apply', [f.migration.artifact.id], {
        ...f.flags, '--apply': true,
      });
    } finally {
      fs.renameSync = rename;
    }
    assert.equal(result.status, 'unconfirmed');
    assert.equal(result.journalState, 'prepared');
    assert.equal(result.pendingMemory, true);
    assert.deepEqual(fs.readFileSync(file), beforeBytes,
      'failure before rename preserves the original task bytes');

    const wedged = getJournalOperation(f.bound, result.operationId);
    assert.equal(wedged.state, 'prepared');
    const recovery = recoverJournalOperation(f.bound, result.operationId, {
      action: 'abandon-prepared',
      expectedIntentDigest: wedged.intentDigest,
      reason: 'fixture explicit recovery after pre-rename failure',
    });
    assert.equal(recovery.mode, 'applied');
    assert.equal(recovery.state, 'abandoned');
    assert.deepEqual(fs.readFileSync(file), beforeBytes,
      'abandon-prepared preserves sources by contract');

    const retry = await cmdMigration('apply', [f.migration.artifact.id], {
      ...f.flags, '--apply': true,
    });
    assert.equal(retry.status, 'committed');
    assert.equal(getTask(f.ctx, f.task.id).revision, 1);
  } finally { cleanup(f.dir); }
});
