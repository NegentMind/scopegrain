// SPDX-License-Identifier: Apache-2.0
// R1/S1-S2: typed immutable migration artifact contract for
// operation `bind-formal-task`. These tests intentionally cover only the
// core artifact slice: no task mutation, CLI, MCP, API or viewer surface.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { applyPlan } from '../src/core/bootstrap.mjs';
import {
  artifactDirRel, getArtifact, listArtifacts,
} from '../src/core/artifacts.mjs';
import {
  describeApprovalTarget, prepareApproval,
} from '../src/core/approvals.mjs';
import { canonicalDigest, taskStaticProjection } from '../src/core/digests.mjs';
import {
  buildMigrationData, renderMigration, validateMigrationData,
} from '../src/core/migration-data.mjs';
import { prepareMigrationArtifact } from '../src/core/migrations.mjs';
import { assessment } from './methodology-fixtures.mjs';
import {
  bootstrappedMiniCtx, cleanup, exists, writeJson,
} from './helpers.mjs';

const TASK_ID = '11111111-1111-4111-8111-111111111111';
const SPEC_ID = '22222222-2222-4222-8222-222222222222';
const DESIGN_ID = '33333333-3333-4333-8333-333333333333';
const AREA_ID = '44444444-4444-4444-8444-444444444444';
const sha256Hex = (value) =>
  crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');

function beforeAssessment() {
  // Blocked solely by unresolved uncertainty; preferredRoute already says
  // SDD, so resolving uncertainty is a minimal, authorization-preserving
  // replacement rather than a route invention.
  return assessment({ uncertainty: 'unresolved', preferredRoute: 'sdd' });
}

function afterAssessment() {
  return assessment({ uncertainty: 'resolved', preferredRoute: 'sdd' });
}

function validInput() {
  return {
    title: 'Bind legacy formal task',
    references: ['src/core'],
    operation: 'bind-formal-task',
    task: {
      id: TASK_ID,
      title: 'Legacy unbound formal task',
      contract: 'Bind the reviewed spec/design pair exactly once.',
      authorContext: 'legacy-author-context',
      scope: ['src/core', 'tests'],
      createdAt: '2026-01-01T00:00:00.000Z',
      observedRevision: 0,
    },
    binding: {
      specId: SPEC_ID,
      specDigest: sha256Hex('spec'),
      designId: DESIGN_ID,
      designDigest: sha256Hex('design'),
      planKey: null,
      scenarioRefs: [
        { requirementId: 'R1', scenarioId: 'S1' },
        { requirementId: 'R1', scenarioId: 'S2' },
      ],
    },
    methodology: {
      change: 'replace',
      before: beforeAssessment(),
      after: afterAssessment(),
    },
    areaIds: [AREA_ID],
    reason: 'Owner-approved repair of a legacy missing formal binding.',
  };
}

function mutatedInput(mutate) {
  const input = validInput();
  mutate(input);
  return input;
}

function validData(ctx) {
  return prepareMigrationArtifact(ctx, validInput()).artifact.data;
}

function rekey(data) {
  const copy = structuredClone(data);
  const { migrationKey: _omitted, ...semantic } = copy;
  copy.migrationKey = canonicalDigest(semantic);
  return copy;
}

function projectionDigest(data, mode) {
  const before = mode === 'before';
  return canonicalDigest(taskStaticProjection({
    id: data.task.id,
    title: data.task.title,
    contract: data.task.contract,
    authorContext: data.task.authorContext,
    scope: data.task.scope,
    createdAt: data.task.createdAt,
    specId: before ? null : data.binding.specId,
    designId: before ? null : data.binding.designId,
    planKey: null,
    methodology: before ? data.methodology.before : data.methodology.after,
    scenarioRefs: before ? [] : data.binding.scenarioRefs,
  }));
}

test('valid bind-formal-task input prepares a V2 artifact with derived key and static digests', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const prepared = prepareMigrationArtifact(ctx, validInput());
    const { artifact } = prepared;
    assert.equal(artifact.schemaVersion, 2);
    assert.equal(artifact.kind, 'migration');
    assert.equal(artifact.data.schemaVersion, 1);
    assert.equal(artifact.data.operation, 'bind-formal-task');
    assert.equal(artifact.data.binding.planKey, null);
    assert.equal(artifact.data.areaIds.length, 1);
    assert.match(artifact.data.migrationKey, /^[0-9a-f]{64}$/);

    const { migrationKey, ...semantic } = artifact.data;
    assert.equal(migrationKey, canonicalDigest(semantic),
      'migrationKey binds the complete semantic payload except itself');
    assert.equal(artifact.data.task.beforeStaticDigest,
      projectionDigest(artifact.data, 'before'));
    assert.equal(artifact.data.afterStaticDigest,
      projectionDigest(artifact.data, 'after'));
    assert.equal(artifact.body, renderMigration(artifact.title, artifact.data));
    assert.equal(prepared.file.rel,
      `${ctx.config.paths.plans}/migrations/${artifact.id.toLowerCase()}.json`);
    assert.equal(artifactDirRel(ctx, 'migration'),
      `${ctx.config.paths.plans}/migrations`);
    assert.equal(exists(dir, prepared.file.rel), false,
      'prepare remains read-only');
  } finally { cleanup(dir); }
});

test('renderer and migrationKey are deterministic across preparation and object key order', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const first = prepareMigrationArtifact(ctx, validInput());
    const second = prepareMigrationArtifact(ctx, validInput());
    assert.equal(first.artifact.body, second.artifact.body);
    assert.equal(first.artifact.data.migrationKey,
      second.artifact.data.migrationKey);

    const reversed = Object.fromEntries(
      Object.entries(structuredClone(first.artifact.data)).reverse());
    const normalized = validateMigrationData(reversed, 'reordered migration data');
    assert.equal(renderMigration(first.artifact.title, normalized),
      first.artifact.body);
    assert.equal(normalized.migrationKey, first.artifact.data.migrationKey);
  } finally { cleanup(dir); }
});

test('artifact registration, list/read round-trip and approval scope use configured task path', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const prepared = prepareMigrationArtifact(ctx, validInput());
    applyPlan(dir, [prepared.file]);

    const read = getArtifact(ctx, 'migration', prepared.artifact.id);
    assert.equal(read.body, prepared.artifact.body);
    assert.deepEqual(read.data, prepared.artifact.data);
    const listed = listArtifacts(ctx, 'migration');
    assert.equal(listed.malformed.length, 0);
    assert.equal(listed.artifacts.length, 1);
    assert.equal(listed.artifacts[0].id, prepared.artifact.id);

    const desc = describeApprovalTarget(ctx, {
      kind: 'artifact', artifactKind: 'migration', id: prepared.artifact.id,
    });
    assert.equal(desc.target.digest, canonicalDigest(read));
    assert.deepEqual(desc.scope.paths, [
      ...read.data.task.scope,
      `${ctx.config.paths.tasks}/${read.data.task.id.toLowerCase()}.json`,
    ]);
    const approval = prepareApproval(ctx, { target: desc.target });
    assert.equal(approval.approval.target.artifactKind, 'migration');
    assert.deepEqual(approval.approval.scope.paths, desc.scope.paths);
  } finally { cleanup(dir); }
});

test('incorrect migrationKey is rejected even when it is sha256-shaped', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const data = validData(ctx);
    data.migrationKey = sha256Hex('not the semantic payload');
    assert.throws(() => validateMigrationData(data, 'migration data'),
      (e) => e.code === 'MIGRATION_DATA_MALFORMED'
        && e.message.includes('migrationKey'));
  } finally { cleanup(dir); }
});

test('unknown keys are closed at input, data and nested payload boundaries', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    assert.throws(() => prepareMigrationArtifact(ctx,
      mutatedInput((i) => { i.extra = true; })),
      (e) => e.code === 'UNKNOWN_KEY' && e.message.includes('extra'));
    // Digests and the key are derived inside the factory. Caller-supplied
    // values are never accepted as invisible semantic overrides.
    assert.throws(() => prepareMigrationArtifact(ctx,
      mutatedInput((i) => { i.migrationKey = sha256Hex('caller'); })),
      (e) => e.code === 'UNKNOWN_KEY' && e.message.includes('migrationKey'));
    assert.throws(() => prepareMigrationArtifact(ctx,
      mutatedInput((i) => { i.afterStaticDigest = sha256Hex('caller'); })),
      (e) => e.code === 'UNKNOWN_KEY' && e.message.includes('afterStaticDigest'));
    assert.throws(() => prepareMigrationArtifact(ctx,
      mutatedInput((i) => {
        i.task.beforeStaticDigest = sha256Hex('caller');
      })),
      (e) => e.code === 'MIGRATION_DATA_MALFORMED'
        && e.message.includes('beforeStaticDigest'));

    const data = validData(ctx);
    assert.throws(() => validateMigrationData({ ...data, extra: true }),
      (e) => e.code === 'MIGRATION_DATA_MALFORMED'
        && e.message.includes('extra'));
    assert.throws(() => validateMigrationData({
      ...data, task: { ...data.task, extra: true },
    }), (e) => e.code === 'MIGRATION_DATA_MALFORMED'
      && e.message.includes('extra'));
    assert.throws(() => validateMigrationData({
      ...data, binding: { ...data.binding, extra: true },
    }), (e) => e.code === 'MIGRATION_DATA_MALFORMED'
      && e.message.includes('extra'));
  } finally { cleanup(dir); }
});

test('explicit null operation is malformed rather than silently defaulted', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    for (const value of [null, false, 1, 'other-operation']) {
      assert.throws(() => prepareMigrationArtifact(ctx,
        mutatedInput((i) => { i.operation = value; })),
        (e) => e.code === 'MIGRATION_DATA_MALFORMED'
          && e.message.includes('operation'));
    }
  } finally { cleanup(dir); }
});

test('scenarioRefs reject empty arrays, case-insensitive duplicates and noncanonical shapes', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    for (const [label, mutate] of [
      ['empty', (i) => { i.binding.scenarioRefs = []; }],
      ['duplicate case-insensitive', (i) => {
        i.binding.scenarioRefs = [
          { requirementId: 'R1', scenarioId: 'S1' },
          { requirementId: 'r1', scenarioId: 's1' },
        ];
      }],
      ['invalid id shape', (i) => {
        i.binding.scenarioRefs = [{ requirementId: 'R1', scenarioId: 'S_1' }];
      }],
      ['unknown pair key', (i) => {
        i.binding.scenarioRefs = [{
          requirementId: 'R1', scenarioId: 'S1', extra: true,
        }];
      }],
    ]) {
      assert.throws(() => prepareMigrationArtifact(ctx, mutatedInput(mutate)),
        (e) => e.code === 'MIGRATION_DATA_MALFORMED'
          && e.message.includes('scenarioRefs'), label);
    }
  } finally { cleanup(dir); }
});

test('methodology replace may not mutate request, intent or authorization', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    for (const [label, mutate] of [
      ['request', (i) => { i.methodology.after.request = 'mutated request'; }],
      ['intent', (i) => { i.methodology.after.intent = 'read-only'; }],
      ['authorization actor', (i) => {
        i.methodology.after.authorization = {
          status: 'authorized', actor: 'someone-else',
          reference: i.methodology.before.authorization.reference,
        };
      }],
    ]) {
      assert.throws(() => prepareMigrationArtifact(ctx, mutatedInput(mutate)),
        (e) => e.code === 'MIGRATION_DATA_MALFORMED', label);
    }
  } finally { cleanup(dir); }
});

test('final methodology must classify exactly as sdd without issues', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const input = mutatedInput((i) => {
      i.methodology.after = assessment({
        uncertainty: 'resolved', preferredRoute: 'auto',
      });
    });
    assert.throws(() => prepareMigrationArtifact(ctx, input),
      (e) => e.code === 'MIGRATION_DATA_MALFORMED'
        && e.message.includes('sdd'));
  } finally { cleanup(dir); }
});

test('preserve requires canonically equal before and after assessments', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const validPreserve = mutatedInput((i) => {
      i.methodology.change = 'preserve';
      i.methodology.before = afterAssessment();
      i.methodology.after = afterAssessment();
    });
    const prepared = prepareMigrationArtifact(ctx, validPreserve);
    assert.equal(prepared.artifact.data.methodology.change, 'preserve');

    const invalidPreserve = mutatedInput((i) => {
      i.methodology.change = 'preserve';
      i.methodology.before = beforeAssessment();
      i.methodology.after = afterAssessment();
    });
    assert.throws(() => prepareMigrationArtifact(ctx, invalidPreserve),
      (e) => e.code === 'MIGRATION_DATA_MALFORMED'
        && e.message.includes('preserve'));
  } finally { cleanup(dir); }
});

test('static digest drift, non-null planKey, bad areas, times and paths are malformed', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const beforeDrift = rekey({
      ...validData(ctx),
      task: { ...validData(ctx).task, beforeStaticDigest: sha256Hex('drift') },
    });
    assert.throws(() => validateMigrationData(beforeDrift),
      (e) => e.code === 'MIGRATION_DATA_MALFORMED'
        && e.message.includes('beforeStaticDigest'));

    const afterDriftInput = validData(ctx);
    const afterDrift = rekey({ ...afterDriftInput,
      afterStaticDigest: sha256Hex('drift') });
    assert.throws(() => validateMigrationData(afterDrift),
      (e) => e.code === 'MIGRATION_DATA_MALFORMED'
        && e.message.includes('afterStaticDigest'));

    for (const [label, mutate, fragment] of [
      ['planKey', (i) => { i.binding.planKey = 'some-plan'; }, 'planKey'],
      ['empty areaIds', (i) => { i.areaIds = []; }, 'areaIds'],
      ['non-UUID area id', (i) => { i.areaIds = ['not-a-uuid']; }, 'areaIds'],
      ['duplicate area id case-insensitive', (i) => {
        i.areaIds = [AREA_ID, AREA_ID.toUpperCase()];
      }, 'areaIds'],
      ['sparse areaIds', (i) => { i.areaIds = [AREA_ID, ,]; }, 'areaIds'],
      ['sparse scenarioRefs', (i) => { i.binding.scenarioRefs = [,]; },
        'scenarioRefs'],
      ['sparse scope', (i) => { i.task.scope = ['src/core', ,]; }, 'scope'],
      ['noncanonical createdAt', (i) => {
        i.task.createdAt = '2026-01-01T00:00:00Z';
      }, 'createdAt'],
      ['noncanonical scope path', (i) => {
        i.task.scope = ['src\\core'];
      }, 'scope'],
    ]) {
      assert.throws(() => prepareMigrationArtifact(ctx, mutatedInput(mutate)),
        (e) => e.code === 'MIGRATION_DATA_MALFORMED'
          && e.message.includes(fragment), label);
    }
  } finally { cleanup(dir); }
});

test('stored malformed migration artifacts fail closed on read', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const prepared = prepareMigrationArtifact(ctx, validInput());
    applyPlan(dir, [prepared.file]);
    const malformed = structuredClone(prepared.artifact);
    malformed.data.unknown = true;
    writeJson(dir, prepared.file.rel, malformed);
    assert.throws(() => getArtifact(ctx, 'migration', prepared.artifact.id),
      (e) => e.code === 'ARTIFACT_MALFORMED');

    const bodyDrift = structuredClone(prepared.artifact);
    bodyDrift.body = `${bodyDrift.body}tampered\n`;
    writeJson(dir, prepared.file.rel, bodyDrift);
    assert.throws(() => getArtifact(ctx, 'migration', prepared.artifact.id),
      (e) => e.code === 'ARTIFACT_MALFORMED'
        && e.message.includes('body'));
  } finally { cleanup(dir); }
});

test('published migration data schema declares the closed typed payload', () => {
  const schema = JSON.parse(fs.readFileSync(
    new URL('../schemas/migration-data.schema.json', import.meta.url), 'utf8'));
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(new Set(schema.required), new Set([
    'schemaVersion', 'operation', 'migrationKey', 'task', 'binding',
    'methodology', 'areaIds', 'afterStaticDigest', 'reason',
  ]));
  assert.equal(schema.properties.operation.const, 'bind-formal-task');
  assert.equal(schema.properties.schemaVersion.const, 1);
});
