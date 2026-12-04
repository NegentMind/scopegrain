// SPDX-License-Identifier: Apache-2.0
// Focused coverage for stateful migration creation. The fixture uses real
// spec/design artifacts and content-bound approvals; lifecycle evidence is
// synthetic fixture data, never execution evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cmdMigration } from '../src/cli/migrations.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import {
  answerApproval, describeApprovalTarget, getApproval,
  prepareApproval,
} from '../src/core/approvals.mjs';
import { canonicalDigest } from '../src/core/digests.mjs';
import { prepareDesign, prepareSpecification } from '../src/core/specifications.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { reassessTask } from '../src/core/transition.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { assessment } from './methodology-fixtures.mjs';
import {
  bootstrappedMiniCtx, cleanup, exists, readJson, writeJson,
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

function createInput(f) {
  return {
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
}

function createFixture({ approveForeign = true } = {}) {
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
    originalRequest: 'migration create fixture specification',
    title: 'Migration create fixture spec',
    outcome: { statement: 'bound outcome', evidencePlan: 'declared checks' },
    requirements: [{
      id: 'R1',
      statement: 'Bind exactly once',
      scenarios: [
        { id: 'S1', given: 'pristine task', when: 'create', then: 'artifact' },
        { id: 'S2', given: 'invalid input', when: 'create', then: 'reject' },
      ],
    }],
    scope: ['src/a'],
    openQuestions: [],
  });
  applyPlan(f.dir, [f.spec.file]);
  f.design = prepareDesign(f.ctx, {
    specId: f.spec.artifact.id,
    title: 'Migration create fixture design',
    body: 'Declared fixture design for the migration binding.',
  });
  applyPlan(f.dir, [f.design.file]);
  if (approveForeign) {
    f.specApproval = approveArtifact(f, 'spec', f.spec.artifact.id);
    f.designApproval = approveArtifact(f, 'design', f.design.artifact.id);
  }
  f.input = createInput(f);
  f.inputPath = writeJson(f.dir, 'migration-create-input.json', f.input);
  f.flags = {
    '--project': f.dir,
    '--input': f.inputPath,
  };
  return f;
}

test('migration create dry-run validates the typed artifact and writes nothing', async () => {
  const f = createFixture();
  try {
    const before = tree(f.dir);
    const dry = await cmdMigration('create', [], f.flags);
    assert.equal(dry.mode, 'dry-run');
    assert.equal(dry.applied, false);
    assert.equal(dry.reused, false);
    assert.equal(dry.files.length, 1);
    assert.equal(dry.files[0].action, 'create');
    assert.match(dry.files[0].path,
      /^\.scopegrain\/plans\/migrations\/[0-9a-f-]{36}\.json$/);
    assert.equal(dry.artifact.schemaVersion, 2);
    assert.equal(dry.artifact.kind, 'migration');
    assert.equal(dry.artifact.data.operation, 'bind-formal-task');
    assert.equal(dry.artifact.data.task.id, f.task.id);
    assert.equal(dry.artifact.data.task.observedRevision, 0);
    assert.equal(dry.artifact.data.binding.specId, f.spec.artifact.id);
    assert.equal(dry.artifact.data.binding.designId, f.design.artifact.id);
    assert.deepEqual(dry.artifact.data.binding.scenarioRefs,
      [{ requirementId: 'R1', scenarioId: 'S1' }]);
    assert.equal(dry.artifact.data.methodology.change, 'replace');
    assert.equal(dry.artifact.data.methodology.before.uncertainty, 'unresolved');
    assert.equal(dry.artifact.data.methodology.after.uncertainty, 'resolved');
    assert.match(dry.artifact.data.migrationKey, /^[0-9a-f]{64}$/);
    assert.match(dry.artifact.data.task.beforeStaticDigest, /^[0-9a-f]{64}$/);
    assert.match(dry.artifact.data.afterStaticDigest, /^[0-9a-f]{64}$/);
    assert.deepEqual(tree(f.dir), before, 'dry-run must be byte-for-byte clean');
  } finally {
    cleanup(f.dir);
  }
});

test('migration create without methodology preserves an already SDD-classifying assessment', async () => {
  const f = createFixture();
  try {
    const preserved = assessment({ uncertainty: 'resolved', preferredRoute: 'sdd' });
    // Current task create rightly refuses a standalone task whose assessment
    // already classifies as SDD. Such records can still exist as legacy data,
    // so seed the stored legacy shape directly for the preserve path.
    writeJson(f.dir, `.scopegrain/tasks/${f.task.id}.json`, {
      ...f.task,
      methodology: preserved,
    });
    delete f.input.methodology;
    writeJson(f.dir, 'migration-create-input.json', f.input);
    const dry = await cmdMigration('create', [], f.flags);
    assert.equal(dry.artifact.data.methodology.change, 'preserve');
    assert.deepEqual(dry.artifact.data.methodology.before,
      dry.artifact.data.methodology.after);
    assert.equal(dry.artifact.data.methodology.before.uncertainty, 'resolved');
  } finally {
    cleanup(f.dir);
  }
});

test('migration create accepts reassessment bookkeeping in an otherwise pristine task', async () => {
  const f = createFixture();
  try {
    reassessTask(f.ctx, {
      id: f.task.id,
      expectedRevision: f.task.revision,
      methodology: assessment({ uncertainty: 'unresolved', preferredRoute: 'auto' }),
    });
    const current = getTask(f.ctx, f.task.id);
    assert.equal(current.revision, f.task.revision + 1);
    assert.equal(current.history.at(-1).event, 'reassessed');
    f.input.expectedTaskRevision = current.revision;
    writeJson(f.dir, 'migration-create-input.json', f.input);
    const dry = await cmdMigration('create', [], f.flags);
    assert.equal(dry.artifact.data.task.observedRevision, current.revision);
    assert.equal(dry.artifact.data.methodology.before.preferredRoute, 'auto');
    assert.equal(dry.artifact.data.methodology.after.preferredRoute, 'sdd');
  } finally {
    cleanup(f.dir);
  }
});

test('migration create --apply writes create-only output and identical recreation is a no-op', async () => {
  const f = createFixture();
  try {
    const flags = { ...f.flags, '--apply': true };
    const created = await cmdMigration('create', [], flags);
    assert.equal(created.mode, 'applied');
    assert.equal(created.applied, true);
    assert.equal(created.reused, false);
    assert.equal(created.created, 1);
    assert.deepEqual(created.noop, []);
    assert.equal(created.files.length, 1);
    assert.equal(created.path, created.files[0]);
    assert.equal(exists(f.dir, created.path), true);
    assert.equal(exists(f.dir, '.scopegrain/state/migration-create.lock'), false);

    const stored = readJson(f.dir, created.path);
    assert.equal(stored.id, created.artifact.id);
    assert.equal(stored.data.migrationKey, created.artifact.data.migrationKey);
    assert.equal(stored.data.binding.specDigest,
      canonicalDigest(f.spec.artifact));
    assert.equal(stored.data.binding.designDigest,
      canonicalDigest(f.design.artifact));

    const bytesBefore = fs.readFileSync(
      path.join(f.dir, ...created.path.split('/')));
    const again = await cmdMigration('create', [], flags);
    assert.equal(again.mode, 'applied');
    assert.equal(again.applied, true);
    assert.equal(again.reused, true);
    assert.equal(again.created, 0);
    assert.deepEqual(again.files, []);
    assert.deepEqual(again.noop, [created.path]);
    assert.equal(again.artifact.id, created.artifact.id);
    assert.equal(fs.readFileSync(
      path.join(f.dir, ...created.path.split('/'))).equals(bytesBefore), true);

    approveArtifact(f, 'migration', created.artifact.id);
    const applied = await cmdMigration('apply', [created.artifact.id], {
      '--project': f.dir, '--revision': '0', '--apply': true,
    });
    assert.equal(applied.status, 'committed');
    const migrated = getTask(f.ctx, f.task.id);
    assert.equal(migrated.revision, 1);
    assert.equal(migrated.specId, f.spec.artifact.id);
    assert.equal(migrated.designId, f.design.artifact.id);
    assert.equal(migrated.methodology.uncertainty, 'resolved');
  } finally {
    cleanup(f.dir);
  }
});

test('migration create rejects stale revision, unapproved foreign artifacts and unknown scenarios before writing', async () => {
  for (const [name, mutate, expected] of [
    ['stale revision', (input) => { input.expectedTaskRevision = 99; },
      'REVISION_MISMATCH'],
    ['unknown scenario', (input) => {
      input.scenarioRefs = [{ requirementId: 'R1', scenarioId: 'S9' }];
    }, 'INVALID_SCENARIO_REFS'],
    ['methodology authorization change', (input) => {
      input.methodology = {
        ...input.methodology,
        authorization: { status: 'missing', actor: null, reference: null },
      };
    }, 'MIGRATION_DATA_MALFORMED'],
  ]) {
    const f = createFixture();
    try {
      mutate(f.input);
      writeJson(f.dir, 'migration-create-input.json', f.input);
      const before = tree(f.dir);
      await assert.rejects(
        () => cmdMigration('create', [], { ...f.flags, '--apply': true }),
        (e) => e && e.code === expected);
      assert.deepEqual(tree(f.dir), before, `${name} must not write`);
    } finally {
      cleanup(f.dir);
    }
  }

  const unapproved = createFixture({ approveForeign: false });
  try {
    const before = tree(unapproved.dir);
    await assert.rejects(
      () => cmdMigration('create', [], {
        ...unapproved.flags, '--apply': true,
      }),
      (e) => e && e.code === 'MIGRATION_APPROVAL_REQUIRED');
    assert.deepEqual(tree(unapproved.dir), before,
      'unapproved foreign artifacts must not write');
  } finally {
    cleanup(unapproved.dir);
  }
});

test('migration create rejects a non-pristine task before writing', async () => {
  const f = createFixture();
  try {
    const mutated = {
      ...f.task,
      specId: f.spec.artifact.id,
      designId: f.design.artifact.id,
      scenarioRefs: [{ requirementId: 'R1', scenarioId: 'S1' }],
      revision: f.task.revision + 1,
    };
    writeJson(f.dir, `.scopegrain/tasks/${f.task.id}.json`, mutated);
    f.input.expectedTaskRevision = mutated.revision;
    writeJson(f.dir, 'migration-create-input.json', f.input);
    const before = tree(f.dir);
    await assert.rejects(
      () => cmdMigration('create', [], { ...f.flags, '--apply': true }),
      (e) => e && e.code === 'MIGRATION_TASK_NOT_PRISTINE');
    assert.deepEqual(tree(f.dir), before, 'non-pristine rejection must not write');
  } finally {
    cleanup(f.dir);
  }
});
