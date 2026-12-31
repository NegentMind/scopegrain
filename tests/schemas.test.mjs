// SPDX-License-Identifier: Apache-2.0
// Published contract surface: the JSON Schemas under schemas/ describe the
// persisted/derived shapes below, and real code output must satisfy them.
// No ajv dependency — a bounded draft-2020-12 subset checker covers exactly
// the keywords these schemas use and throws on anything else, so a schema
// edit that outgrows the subset fails loudly instead of passing vacuously.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { errorsFor, SUPPORTED_KEYWORDS } from '../src/core/schema-subset.mjs';
import { validateSchemaValue } from '../src/core/schema-contracts.mjs';
import { preparePlan } from '../src/core/plans.mjs';
import { installBundle, mountBundle } from '../src/core/distribution.mjs';
import { diagnoseEccInstallState } from '../src/hosts/ecc.mjs';
import { diagnoseAgentShieldFiles } from '../src/core/doctor.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { bindWorkspace, getWorkspace, prepareWorkspace }
  from '../src/core/workspaces.mjs';
import {
  applyJournaledCreation, applyJournaledRecordUpdate, getJournalOperation,
  recoverJournalOperation,
} from '../src/core/journal.mjs';
import {
  createJournalCheckpoint, rotateJournalSigningKey,
} from '../src/core/integrity/checkpoints.mjs';
import { createTask } from '../src/core/tasks.mjs';
import {
  answerApproval, describeApprovalTarget, prepareApproval,
} from '../src/core/approvals.mjs';
import { validateMethodologyData } from '../src/core/methodology-data.mjs';
import { buildMigrationData } from '../src/core/migration-data.mjs';
import { prepareMigrationArtifact } from '../src/core/migrations.mjs';
import { assessment } from './methodology-fixtures.mjs';
import { VALID_ANSWERS, bootstrappedCtx, cleanup, makeTempDir, readJson,
  writeJson } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

after(() => destroyLifecycleInstall());

function schema(name) {
  return JSON.parse(fs.readFileSync(
    new URL(`../schemas/${name}.schema.json`, import.meta.url), 'utf8'));
}

function conform(name, value, label) {
  const doc = schema(name);
  const errors = errorsFor(doc, value, doc.$defs ?? {});
  assert.deepEqual(errors, [],
    `${label} must conform to schemas/${name}.schema.json:\n${errors.join('\n')}`);
}

function workspaceFixture() {
  const dir = makeTempDir('schemas');
  writeJson(dir, '.scopegrain/config.json', createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir, config: '.scopegrain/config.json' });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }, { key: 'beta', name: 'Beta' }],
  });
  applyPlan(dir, [prepared.file]);
  const [a, b] = prepared.workspace.areas.map((area) => area.id);
  return {
    dir, ctx, a, b,
    bound: bindWorkspace(ctx, { areaIds: [a, b] }),
    stateRel: ctx.config.paths.state,
  };
}

const sha256Hex = (bytes) =>
  crypto.createHash('sha256').update(bytes).digest('hex');

function journalRead(f, rel) {
  return JSON.parse(fs.readFileSync(
    path.join(f.dir, f.stateRel, 'journal', ...rel.split('/')), 'utf8'));
}

test('workspace descriptor conforms to workspace schema', () => {
  const f = workspaceFixture();
  try {
    const stored = readJson(f.dir, `${f.stateRel}/workspace.json`);
    conform('workspace', stored, 'persisted workspace.json');
    // The validated read path returns the same conforming record.
    conform('workspace', getWorkspace(f.ctx), 'getWorkspace() record');
  } finally { cleanup(f.dir); }
});

test('committed create operation conforms to intent and commit schemas', () => {
  const f = workspaceFixture();
  try {
    const result = applyJournaledCreation(f.bound, [
      { sourceKind: 'task', recordId: 'r-one', sourceRevision: 0,
        areaIds: [f.a], file: { rel: 'records/one', content: 'one' } },
      { sourceKind: 'task', recordId: 'r-two', sourceRevision: 0,
        areaIds: [f.b], file: { rel: 'records/two', content: 'two' } },
    ]);
    assert.equal(result.status, 'committed');
    const op = `operations/${result.operationId}`;
    conform('journal-intent', journalRead(f, `${op}/intent.json`),
      'persisted create intent.json');
    conform('journal-commit', journalRead(f, `${op}/commit.json`),
      'persisted commit.json');
  } finally { cleanup(f.dir); }
});

test('committed update operation conforms to intent schema', () => {
  const f = workspaceFixture();
  try {
    applyJournaledCreation(f.bound, [
      { sourceKind: 'task', recordId: 'r-one', sourceRevision: 0,
        areaIds: [f.a], file: { rel: 'records/one', content: 'one' } },
    ]);
    const result = applyJournaledRecordUpdate(f.bound, () => [{
      sourceKind: 'task', recordId: 'r-one', sourceRevision: 0,
      previousHash: sha256Hex('one'), areaIds: [f.a],
      file: { rel: 'records/one', content: 'one-v2' },
    }]);
    assert.equal(result.status, 'committed');
    const loaded = getJournalOperation(f.bound, result.operationId);
    assert.equal(loaded.intent.events[0].operation, 'update');
    conform('journal-intent', loaded.intent, 'update intent events');
    conform('journal-intent',
      journalRead(f, `operations/${result.operationId}/intent.json`),
      'persisted update intent.json');
  } finally { cleanup(f.dir); }
});

test('checkpoint lines conform to checkpoint schema across key rotation', () => {
  const f = workspaceFixture();
  try {
    applyJournaledCreation(f.bound, [
      { sourceKind: 'task', recordId: 'r-one', sourceRevision: 0,
        areaIds: [f.a], file: { rel: 'records/one', content: 'one' } },
    ]);
    createJournalCheckpoint(f.bound);
    const rotation = rotateJournalSigningKey(f.bound);
    applyJournaledCreation(f.bound, [
      { sourceKind: 'task', recordId: 'r-two', sourceRevision: 0,
        areaIds: [f.a], file: { rel: 'records/two', content: 'two' } },
    ]);
    const lines = fs.readFileSync(
      path.join(f.dir, f.stateRel, 'journal', 'checkpoints.jsonl'), 'utf8')
      .split('\n').filter(Boolean).map((line) => JSON.parse(line));
    assert.equal(lines.length, 2);
    for (const [index, line] of lines.entries()) {
      conform('journal-checkpoint', line, `checkpoint line ${index}`);
    }
    assert.equal(lines[1].checkpoint.supersedesKeyId, rotation.previousKeyId);
    assert.equal(lines[1].signature.keyId, rotation.keyId);
  } finally { cleanup(f.dir); }
});

test('recovery receipts conform to recovery schema on both actions', () => {
  const f = workspaceFixture();
  try {
    // finalize-committed: receipt written against a clean committed op.
    const committed = applyJournaledCreation(f.bound, [
      { sourceKind: 'task', recordId: 'r-one', sourceRevision: 0,
        areaIds: [f.a], file: { rel: 'records/one', content: 'one' } },
    ]);
    const loaded = getJournalOperation(f.bound, committed.operationId);
    const finalized = recoverJournalOperation(f.bound, committed.operationId, {
      action: 'finalize-committed',
      expectedIntentDigest: loaded.intentDigest,
      reason: 'schema fixture reconciliation',
    });
    assert.equal(finalized.action, 'finalize-committed');
    conform('journal-recovery',
      journalRead(f, `operations/${committed.operationId}/recovery.json`),
      'finalize-committed recovery.json');
    // abandon-prepared: receipt written against a wedged unconfirmed op.
    const open = fs.openSync;
    const destination = path.join(f.dir, 'records', 'wedged');
    let unconfirmed;
    try {
      fs.openSync = function (file, flags, ...args) {
        // applyPlan stages via an exclusive `<dest>.*` temp; both paths fail.
        if ((file === destination || String(file).startsWith(`${destination}.`))
            && flags === 'wx') {
          const failure = new Error('schema fixture source failure');
          failure.code = 'EIO';
          throw failure;
        }
        return open.call(this, file, flags, ...args);
      };
      unconfirmed = applyJournaledCreation(f.bound, [
        { sourceKind: 'task', recordId: 'r-wedged', sourceRevision: 0,
          areaIds: [f.a], file: { rel: 'records/wedged', content: 'x' } },
      ]);
    } finally { fs.openSync = open; }
    assert.equal(unconfirmed.status, 'unconfirmed');
    const wedged = getJournalOperation(f.bound, unconfirmed.operationId);
    const abandoned = recoverJournalOperation(f.bound, unconfirmed.operationId, {
      action: 'abandon-prepared',
      expectedIntentDigest: wedged.intentDigest,
      reason: 'schema fixture abandonment',
    });
    assert.equal(abandoned.action, 'abandon-prepared');
    conform('journal-recovery',
      journalRead(f, `operations/${unconfirmed.operationId}/recovery.json`),
      'abandon-prepared recovery.json');
  } finally { cleanup(f.dir); }
});

test('pending, answered and revoked approvals conform to approval schema', () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    const task = createTask(ctx, { title: 'Schema task', contract: 'C',
      authorContext: 'fixture-author', scope: ['src/a'] });
    const { target } = describeApprovalTarget(ctx,
      { kind: 'task', id: task.id });
    const prepared = prepareApproval(ctx, { target });
    applyPlan(dir, [prepared.file]);
    const rel = prepared.file.rel;
    conform('approval', readJson(dir, rel), 'pending approval record');
    // approve (comment may be null on a first answer) then revoke (re-answer
    // requires a non-empty comment) exercises every history event branch.
    answerApproval(ctx, { id: prepared.approval.id, answer: 'approve',
      expectedRevision: 0, expectedTargetDigest: target.digest,
      actor: 'fixture-owner', comment: null });
    conform('approval', readJson(dir, rel), 'approved approval record');
    answerApproval(ctx, { id: prepared.approval.id, answer: 'revoke',
      expectedRevision: 1, expectedTargetDigest: target.digest,
      actor: 'fixture-owner', comment: 'fixture revocation reason' });
    conform('approval', readJson(dir, rel), 'revoked approval record');
    // A custom answer maps to needs-clarification with a comment. The
    // approval file is keyed by target digest, so this needs a second task.
    const task2 = createTask(ctx, { title: 'Second schema task', contract: 'C',
      authorContext: 'fixture-author', scope: ['src/b'] });
    const { target: target2 } = describeApprovalTarget(ctx,
      { kind: 'task', id: task2.id });
    const second = prepareApproval(ctx, { target: target2 });
    applyPlan(dir, [second.file]);
    answerApproval(ctx, { id: second.approval.id, answer: 'custom',
      expectedRevision: 0, expectedTargetDigest: target2.digest,
      actor: 'fixture-owner', comment: 'fixture clarification request' });
    conform('approval', readJson(dir, second.file.rel),
      'needs-clarification approval record');
  } finally { cleanup(dir); }
});

test('normalized organic assessments conform to assessment schema', () => {
  for (const [label, input] of [
    ['contained/authorized change', assessment()],
    ['named risk', assessment({ risk: 'named',
      riskCategories: ['security', 'delivery'] })],
    ['read-only intent', assessment({ intent: 'read-only' })],
    ['missing authorization', assessment({
      authorization: { status: 'missing', actor: null, reference: null } })],
    ['omitted preferredRoute normalizes to auto', (() => {
      const { preferredRoute, ...rest } = assessment();
      return rest;
    })()],
  ]) {
    const normalized = validateMethodologyData(input, 'schema fixture');
    conform('organic-assessment', normalized, `assessment (${label})`);
  }
  // The same shape is what a V2 task persists verbatim under methodology.
  const { dir, ctx } = bootstrappedCtx();
  try {
    const task = createTask(ctx, { title: 'Assessed task', contract: 'C',
      authorContext: 'fixture-author', scope: ['src/a'],
      methodology: assessment() });
    const stored = readJson(dir, `${ctx.config.paths.tasks}/${task.id.toLowerCase()}.json`);
    conform('organic-assessment', stored.methodology,
      'task.methodology persisted record');
  } finally { cleanup(dir); }
});

test('migration typed data conforms to migration data schema', () => {
  const before = assessment({
    uncertainty: 'unresolved', preferredRoute: 'sdd' });
  const after = assessment({
    uncertainty: 'resolved', preferredRoute: 'sdd' });
  const data = buildMigrationData({
    operation: 'bind-formal-task',
    task: {
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Legacy unbound formal task',
      contract: 'Bind the reviewed formal pair once.',
      authorContext: 'schema fixture',
      scope: ['src/core'],
      createdAt: '2026-01-01T00:00:00.000Z',
      observedRevision: 0,
    },
    binding: {
      specId: '22222222-2222-4222-8222-222222222222',
      specDigest: sha256Hex('spec'),
      designId: '33333333-3333-4333-8333-333333333333',
      designDigest: sha256Hex('design'),
      planKey: null,
      scenarioRefs: [{ requirementId: 'R1', scenarioId: 'S1' }],
    },
    methodology: { change: 'replace', before, after },
    areaIds: ['44444444-4444-4444-8444-444444444444'],
    reason: 'schema fixture migration reason',
  }, 'schema fixture migration');
  conform('migration-data', data, 'migration artifact typed data');
  const doc = schema('migration-data');
  assert.notEqual(errorsFor(doc, { ...data, extra: true },
    doc.$defs ?? {}).length, 0, 'schema must remain closed');
});

test('migration artifact approval conforms to approval schema', () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    const before = assessment({
      uncertainty: 'unresolved', preferredRoute: 'sdd' });
    const after = assessment({
      uncertainty: 'resolved', preferredRoute: 'sdd' });
    const prepared = prepareMigrationArtifact(ctx, {
      title: 'Schema migration approval',
      references: ['src/core'],
      operation: 'bind-formal-task',
      task: {
        id: '11111111-1111-4111-8111-111111111111',
        title: 'Legacy unbound formal task',
        contract: 'Bind the reviewed formal pair once.',
        authorContext: 'schema fixture',
        scope: ['src/core'],
        createdAt: '2026-01-01T00:00:00.000Z',
        observedRevision: 0,
      },
      binding: {
        specId: '22222222-2222-4222-8222-222222222222',
        specDigest: sha256Hex('spec'),
        designId: '33333333-3333-4333-8333-333333333333',
        designDigest: sha256Hex('design'),
        planKey: null,
        scenarioRefs: [{ requirementId: 'R1', scenarioId: 'S1' }],
      },
      methodology: { change: 'replace', before, after },
      areaIds: ['44444444-4444-4444-8444-444444444444'],
      reason: 'schema fixture migration reason',
    });
    applyPlan(dir, [prepared.file]);
    const { target } = describeApprovalTarget(ctx, {
      kind: 'artifact', artifactKind: 'migration', id: prepared.artifact.id,
    });
    const approval = prepareApproval(ctx, { target });
    applyPlan(dir, [approval.file]);
    conform('approval', readJson(dir, approval.file.rel),
      'pending migration artifact approval');
  } finally { cleanup(dir); }
});

test('the checker and schemas reject records the runtime rejects', () => {
  // Negative probes pin the checker itself plus the drift fixes: each
  // record is valid against the OLD schema shape but invalid in reality.
  const intent = schema('journal-intent');
  const approval = schema('approval');
  const workspace = schema('workspace');
  const defs = (doc) => doc.$defs ?? {};
  const event = {
    schemaVersion: 1, eventId: crypto.randomUUID(),
    operationId: crypto.randomUUID(), journalSequence: 1,
    workspaceId: crypto.randomUUID(), projectId: crypto.randomUUID(),
    repositoryId: crypto.randomUUID(), areaIds: [crypto.randomUUID()],
    sourceKind: 'task', recordId: 'r-1', sourceRevision: 0,
    sourceRel: 'records/one', previousHash: null, sourceHash: sha256Hex('x'),
    snapshotRef: `s/journal/snapshots/${sha256Hex('x')}.blob`,
    operation: 'create', createdAt: new Date().toISOString(),
  };
  // A create event may not carry a previousHash; an update must carry one.
  assert.notEqual(errorsFor(intent.properties.events.items,
    { ...event, previousHash: sha256Hex('y') }, defs(intent)).length, 0);
  assert.notEqual(errorsFor(intent.properties.events.items,
    { ...event, operation: 'update' }, defs(intent)).length, 0);
  // Approval options are positional: approve first, reject second.
  const record = {
    schemaVersion: 1, id: sha256Hex('id'), revision: 0,
    target: { kind: 'task', id: crypto.randomUUID(), digest: sha256Hex('d') },
    status: 'pending', question: 'q', notice: 'n',
    scope: { paths: ['src/a'],
      effects: ['permit-next-harness-gate-for-bound-content'] },
    options: [
      { id: 'reject', label: 'R', description: 'd' },
      { id: 'approve', label: 'A', description: 'd' },
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    history: [{ at: '2026-01-01T00:00:00.000Z', event: 'created',
      revision: 0, status: 'pending', actor: null, answer: null,
      comment: null }],
  };
  assert.notEqual(errorsFor(approval, record, defs(approval)).length, 0);
  // history[0] is always the created/pending event.
  assert.notEqual(errorsFor(approval, {
    ...record, options: [...record.options].reverse(),
    history: [{ at: '2026-01-01T00:00:00.000Z', event: 'answered',
      revision: 0, status: 'approved', actor: 'a', answer: 'approve',
      comment: null }],
  }, defs(approval)).length, 0);
  // Workspace ids are lowercase UUIDs and the object is closed.
  const area = { id: crypto.randomUUID(), key: 'a', name: 'A' };
  const now = new Date().toISOString();
  assert.notEqual(errorsFor(workspace, {
    schemaVersion: 1, workspaceId: crypto.randomUUID().toUpperCase(),
    projectId: crypto.randomUUID(), repositoryId: crypto.randomUUID(),
    revision: 0, createdAt: now, updatedAt: now, areas: [area],
  }, defs(workspace)).length, 0);
});

// ---------- reconciled contracts (task 582: ECC schemas/manifests/config) ----
// These pin Scopegrain-owned shapes, not ECC's: the ECC counterparts are
// mapped as evidence in the 582 artifact and are never adopted wholesale.

test('resource manifest conforms to its schema', () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'resources', 'manifest.json'), 'utf8'));
  conform('resource-manifest', manifest, 'resources/manifest.json');
  // Commands are selectable per mode: a command entry without modes is
  // invalid even though the other kinds have no modes at all.
  const doc = schema('resource-manifest');
  assert.notEqual(errorsFor(doc, {
    schemaVersion: 1,
    entries: [{ kind: 'command', id: 'x', path: 'resources/core/commands/x.md',
      description: 'd', tier: 'core' }],
  }, doc.$defs ?? {}).length, 0, 'command entry without modes must fail');
});

test('authored profiles conform to profile schema', () => {
  const profiles = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(abs);
      else if (ent.isFile() && ent.name.endsWith('.json')
          && path.basename(dir) === 'profiles') profiles.push(abs);
    }
  };
  walk(path.join(ROOT, 'resources'));
  assert.ok(profiles.length > 0, 'no profile JSON under resources/');
  for (const abs of profiles.sort()) {
    conform('profile', JSON.parse(fs.readFileSync(abs, 'utf8')),
      path.relative(ROOT, abs));
  }
  const doc = schema('profile');
  assert.notEqual(errorsFor(doc, {
    schemaVersion: 1, id: 'p', description: 'd', skills: [], rules: [],
    references: [], externalServices: [],
  }, doc.$defs ?? {}).length, 0, 'missing activation must fail');
});

test('declarative hooks policy conforms to hooks policy schema', () => {
  conform('hooks-policy',
    JSON.parse(fs.readFileSync(path.join(ROOT, 'policy', 'hooks.json'), 'utf8')),
    'policy/hooks.json');
  const doc = schema('hooks-policy');
  assert.notEqual(errorsFor(doc, {
    schemaVersion: 1, hooks: {},
    preAction: [{ id: 'x', when: { action: 'edit' }, then: 'allow' }],
  }, doc.$defs ?? {}).length, 0, 'unknown preAction effect must fail');
});

test('installed bundle provenance conforms to bundle provenance schema', () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    fs.mkdirSync(path.join(dir, 'pack'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'pack/content.md'), 'hello bundle');
    const sha = sha256Hex('hello bundle');
    writeJson(dir, 'cats/pack-cat.json', {
      entries: [{ id: 'entry-a', source: { uri: 'file://pack/content.md' } }],
    });
    installBundle(ctx, {
      id: 'pkg', version: '1.0.0',
      requires: [{ id: 'entry-a', sha256: sha }],
    }, [{ uri: 'file://cats/pack-cat.json' }], { apply: true });
    const prov = JSON.parse(fs.readFileSync(path.join(dir,
      '.scopegrain/bundles/pkg/provenance.json'), 'utf8'));
    conform('bundle-provenance', prov, 'installed bundle provenance.json');
    assert.equal(prov.files[0].sha256, sha);
  } finally { cleanup(dir); }
});

test('mounted catalog layer conforms to mounted catalog schema', () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    const body = '---\ndescription: mounted cmd\n---\nbody';
    fs.mkdirSync(path.join(dir, 'pack'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'pack/cmd.md'), body);
    const sha = sha256Hex(body);
    writeJson(dir, 'cats/pack-cat.json', {
      entries: [{ id: 'entry-c', kind: 'command', modes: ['default'],
        source: { uri: 'file://pack/cmd.md' } }],
    });
    installBundle(ctx, {
      id: 'pkg2', version: '1.0.0',
      requires: [{ id: 'entry-c', sha256: sha }],
    }, [{ uri: 'file://cats/pack-cat.json' }], { apply: true });
    mountBundle(ctx, 'pkg2');
    const mounted = JSON.parse(fs.readFileSync(path.join(dir,
      '.scopegrain/mounted-catalog.json'), 'utf8'));
    conform('mounted-catalog', mounted, 'mounted-catalog.json');
  } finally { cleanup(dir); }
});

test('ECC install-state diagnosis conforms to its read-only projection', () => {
  const dir = makeTempDir('ecc-diag');
  try {
    const insideRel = '.claude/agents/ecc-agent.md';
    fs.mkdirSync(path.join(dir, '.claude/agents'), { recursive: true });
    fs.writeFileSync(path.join(dir, insideRel), 'ecc agent');
    const stateRel = '.ecc/install-state.json';
    writeJson(dir, stateRel, {
      format: 'ecc.install.v1',
      target: { id: 'ecc', kind: 'project', root: dir,
        installStatePath: path.join(dir, stateRel) },
      source: { repoUrl: 'https://github.com/affaan-m/ECC',
        repoVersion: '2.2.3',
        repoCommit: '4adeee6732a12d1540f49a4d50a38ce8c97f9a53' },
      request: { profile: 'full', hookConsent: true, trust: true,
        consentMcp: true },
      operations: [
        { kind: 'copy', moduleId: 'agents',
          destinationPath: path.join(dir, insideRel),
          ownership: 'managed', contentSha256: sha256Hex('ecc agent') },
        { kind: 'copy', moduleId: 'home',
          destinationPath: path.join(path.dirname(dir), 'outside.md'),
          ownership: 'managed' },
      ],
    });
    const report = diagnoseEccInstallState(dir, stateRel);
    conform('ecc-install-state-diagnosis', report,
      'diagnosed ECC install-state');
    assert.equal(report.adoption, 'never');
    assert.equal(report.consents, 'not-read');
    // Every status shares the same closed projection, including absence.
    conform('ecc-install-state-diagnosis',
      diagnoseEccInstallState(dir, '.ecc/missing.json'),
      'absent ECC install-state');
    // The ECC consent block is never transcribed.
    const text = JSON.stringify(report);
    for (const key of ['hookConsent', 'trust', 'consentMcp']) {
      assert.ok(!text.includes(key), `${key} must not be transcribed`);
    }
  } finally { cleanup(dir); }
});

test('AgentShield diagnostic conforms to its read-only projection (task 615)', () => {
  const diagnostic = diagnoseAgentShieldFiles([
    { path: 'CLAUDE.md', text: `# P\nKey: sk-${'x'.repeat(24)}\n` },
    { path: '.claude/settings.json', text: '{"permissions":{"allow":["Bash(*)"]}}' },
    { path: 'hooks/hooks.json', text: '{"hooks":{"SessionStart":[]}}' },
  ]);
  conform('agentshield-diagnostic', diagnostic, 'diagnosed AgentShield surfaces');
  assert.equal(diagnostic.mode, 'read-only');
  assert.equal(diagnostic.executesEcc, false);
  assert.ok(diagnostic.findings.length > 0);
  // The empty diagnosis shares the same closed projection.
  conform('agentshield-diagnostic',
    diagnoseAgentShieldFiles([]), 'absent AgentShield surfaces');
  // Matched secret bytes never reach the projection.
  assert.ok(!JSON.stringify(diagnostic)
    .includes(`sk-${'x'.repeat(24)}`));
  const doc = schema('agentshield-diagnostic');
  assert.notEqual(errorsFor(doc, { ...diagnostic, executesEcc: true },
    doc.$defs ?? {}).length, 0, 'executesEcc must stay false');
  assert.notEqual(errorsFor(doc, { ...diagnostic, extra: true },
    doc.$defs ?? {}).length, 0, 'schema must remain closed');
});

// ---------- central persisted formats (task 73711747 / da469239) ----------

test('config schema accepts a generated project configuration and rejects drift', () => {
  const dir = makeTempDir('schemas-config');
  try {
    const config = createConfig(dir, VALID_ANSWERS, {
      fingerprint: 'f'.repeat(64), stacks: [], evidence: [],
    });
    conform('config', config, 'generated config.json');
    assert.equal(validateSchemaValue('config', config).ok, true);
    const doc = schema('config');
    const defs = doc.$defs ?? {};
    const bad = [
      ['extra root key', { ...config, extra: true }],
      ['wrong schemaVersion', { ...config, schemaVersion: 2 }],
      ['unknown host', { ...config, hosts: ['nope'] }],
      ['missing required path', (() => {
        const c = structuredClone(config); delete c.paths.tasks; return c;
      })()],
      ['unknown methodology', { ...config, methodology: 'bogus' }],
      ['bad intake mode', { ...config, intake: { mode: 'always' } }],
      ['non-boolean versioning', {
        ...config,
        versioning: { ...config.versioning, tasks: 'yes' },
      }],
      ['bad verification mode', {
        ...config,
        verification: { mode: 'auto', commands: [] },
      }],
    ];
    for (const [label, candidate] of bad) {
      assert.notEqual(errorsFor(doc, candidate, defs).length, 0,
        `config schema must reject ${label}`);
    }
  } finally { cleanup(dir); }
});

test('workflow schema accepts policy/workflow.json and rejects authored drift', () => {
  const workflow = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'policy', 'workflow.json'), 'utf8'));
  conform('workflow', workflow, 'policy/workflow.json');
  assert.equal(validateSchemaValue('workflow', workflow).ok, true);
  const doc = schema('workflow');
  const defs = doc.$defs ?? {};
  const bad = [
    ['wrong schemaVersion', { ...workflow, schemaVersion: 2 }],
    ['extra root key', { ...workflow, extra: true }],
    ['changed transition', {
      ...workflow,
      transitions: { ...workflow.transitions, CLOSE: ['ACT'] },
    }],
    ['extra state in actions', {
      ...workflow,
      actions: { ...workflow.actions, EXTRA: ['read'] },
    }],
    ['changed acceptance verdict', {
      ...workflow,
      acceptance: { ...workflow.acceptance, reviewVerdict: 'reject' },
    }],
    ['non-manual shell execution', {
      ...workflow,
      execution: { ...workflow.execution, shell: 'auto' },
    }],
  ];
  for (const [label, candidate] of bad) {
    assert.notEqual(errorsFor(doc, candidate, defs).length, 0,
      `workflow schema must reject ${label}`);
  }
});

test('task schema accepts a persisted V3 record and rejects shape drift', () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    const applied = createTask(ctx, {
      title: 'Schema task', contract: 'C', authorContext: 'fixture-author',
      scope: ['src/x'], backlog: 'core', priority: 'p1', severity: 'high',
      type: 'bug', effort: 'days', estimate: { turns: 2, appetite: 'days' },
      source: 'FIND-1', relations: { see: ['ref-1'], blocks: ['ref-2'] },
      dependsOn: [], goalIds: [],
      analysis: { impact: 'x', invariants: 'y' },
      steps: [{ name: 'step one' }], notes: ['note'], skills: ['skill-x'],
      uncertainty: { uphill: 1, downhill: 2 },
      allowedTools: ['shell.exec'], requiredCapabilities: ['cap'],
      agentRole: 'reviewer',
      expectedOutputs: [{ path: 'src/x', mustExist: true }],
      sideEffects: 'reversible', executionType: 'atomic',
      outputContract: 'contract', reviewRubric: 'rubric',
      fallback: { onFail: 'stall', note: 'n' },
      contextInheritance: 'summary', modelTier: 'standard',
      directives: ['d'], sharedContext: { k: 'v' },
      dataClassification: 'internal',
      budget: { turns: 5, maxIterations: 3 },
      tags: ['t1'],
      blastRadius: {
        summary: 's', affectedPaths: ['src/x'], riskNote: 'r',
      },
      methodology: assessment(),
      createKey: 'schema-fixture-task',
    });
    const stored = readJson(dir,
      `${ctx.config.paths.tasks}/${applied.id.toLowerCase()}.json`);
    conform('task', stored, 'persisted V3 task record');
    assert.equal(validateSchemaValue('task', stored).ok, true);
    const doc = schema('task');
    const defs = doc.$defs ?? {};
    const bad = [
      ['extra root key', { ...stored, extra: true }],
      ['wrong schemaVersion', { ...stored, schemaVersion: 4 }],
      ['unknown state', { ...stored, state: 'BOGUS' }],
      ['negative revision', { ...stored, revision: -1 }],
      ['invalid priority', { ...stored, priority: 'p9' }],
      ['missing V3 key', (() => {
        const t = structuredClone(stored); delete t.priority; return t;
      })()],
      ['non-canonical timestamp', { ...stored, createdAt: 'not-a-date' }],
      ['empty history', { ...stored, history: [] }],
      ['bad disposition key', {
        ...stored, disposition: { kind: 'deferred', extra: true },
      }],
      ['negative estimate turns', {
        ...stored, estimate: { turns: -1 },
      }],
      ['bad fallback action', {
        ...stored, fallback: { onFail: 'other' },
      }],
      ['named risk without category', {
        ...stored,
        methodology: { ...stored.methodology, risk: 'named', riskCategories: [] },
      }],
    ];
    for (const [label, candidate] of bad) {
      assert.notEqual(errorsFor(doc, candidate, defs).length, 0,
        `task schema must reject ${label}`);
    }
  } finally { cleanup(dir); }
});

test('plan schema accepts a persisted V3 plan and rejects shape drift', () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    const prepared = preparePlan(ctx, {
      key: 'rel-3', title: 'Release 3', authorContext: 'ctx',
      appetite: 'weeks', cynefin: 'complex',
      premortem: 'the API changed mid-implementation',
      stopConditions: ['owner revokes approval', 'verify fails twice'],
      budget: { turns: 40, notes: 'ceiling' },
      riskRegister: [
        { risk: 'scope creep', likelihood: 'medium', impact: 'high',
          mitigation: 'weekly triage' },
        { risk: 'data loss' },
      ],
      triage: {
        base: { decision: 'do' },
        docs: { decision: 'defer', reason: 'post-release' },
      },
      tasks: [
        { key: 'base', title: 'Base', contract: 'c', scope: [],
          dependsOn: [], priority: 'p0', backlog: 'core',
          steps: [{ name: 'design' }] },
        { key: 'api', title: 'API', contract: 'c', scope: [],
          dependsOn: ['base'], type: 'feature' },
        { key: 'docs', title: 'Docs', contract: 'c', scope: [],
          dependsOn: ['api'], triage: 'defer', triageReason: 'post-release' },
      ],
    });
    applyPlan(dir, preflightPlan(dir, prepared.files));
    const stored = readJson(dir, `${ctx.config.paths.plans}/rel-3.json`);
    conform('plan', stored, 'persisted V3 plan record');
    assert.equal(validateSchemaValue('plan', stored).ok, true);
    const doc = schema('plan');
    const defs = doc.$defs ?? {};
    const bad = [
      ['extra root key', { ...stored, extra: true }],
      ['wrong schemaVersion', { ...stored, schemaVersion: 2 }],
      ['missing V3 key', (() => {
        const p = structuredClone(stored); delete p.triage; return p;
      })()],
      ['empty tasks', { ...stored, tasks: [] }],
      ['bad appetite', { ...stored, appetite: 'months' }],
      ['bad inputDigest', { ...stored, inputDigest: 'not-a-digest' }],
      ['bad createdAt', { ...stored, createdAt: 'not-a-date' }],
      ['bad member triage', {
        ...stored,
        tasks: [{ ...stored.tasks[0], triage: 'maybe' }],
      }],
      ['bad risk likelihood', {
        ...stored,
        riskRegister: [{ risk: 'x', likelihood: 'extreme' }],
      }],
      ['negative budget turns', { ...stored, budget: { turns: -1 } }],
    ];
    for (const [label, candidate] of bad) {
      assert.notEqual(errorsFor(doc, candidate, defs).length, 0,
        `plan schema must reject ${label}`);
    }
  } finally { cleanup(dir); }
});

test('published schema files and the architecture tables stay aligned', () => {
  const files = fs.readdirSync(path.join(ROOT, 'schemas'))
    .filter((f) => f.endsWith('.schema.json')).sort();
  for (const rel of ['docs/internal/architecture.md', 'docs/internal/en/architecture.md']) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const marker = rel.includes('/en/')
      ? '## Published schemas' : '## Esquemas publicados';
    const start = text.indexOf(marker);
    assert.ok(start >= 0, `${rel} is missing its schema section`);
    const section = text.slice(start, text.indexOf('\n## ', start + marker.length) > 0
      ? text.indexOf('\n## ', start + marker.length) : undefined);
    const rows = [...section.matchAll(/^\|\s*`([a-z0-9-]+\.schema\.json)`\s*\|/gm)]
      .map((m) => m[1]).sort();
    assert.deepEqual(files, rows,
      `${rel} schema table drifts from the schemas/ directory`);
  }
});

test('bounded evaluator fails loudly on keywords outside its subset', () => {
  assert.throws(() => errorsFor({ not: { type: 'null' } }, 1, {}),
    /unsupported schema keyword 'not'/);
  assert.throws(() => errorsFor({ $ref: '#/$defs/missing' }, 1, {}),
    /unsupported \$ref/);
});

test('every published schema stays inside the evaluator subset and resolves refs', () => {
  const files = fs.readdirSync(path.join(ROOT, 'schemas'))
    .filter((f) => f.endsWith('.schema.json')).sort();
  for (const file of files) {
    const doc = JSON.parse(fs.readFileSync(
      path.join(ROOT, 'schemas', file), 'utf8'));
    const defs = doc.$defs ?? {};
    const walk = (node, at) => {
      if (Array.isArray(node)) {
        node.forEach((item, i) => walk(item, `${at}[${i}]`));
        return;
      }
      if (node === null || typeof node !== 'object') return;
      for (const key of Object.keys(node)) {
        assert.ok(SUPPORTED_KEYWORDS.has(key),
          `${file} ${at}: unsupported keyword '${key}'`);
      }
      if (typeof node.$ref === 'string' && node.$ref.startsWith('#/')) {
        const name = node.$ref.startsWith('#/$defs/')
          ? node.$ref.slice('#/$defs/'.length) : null;
        assert.ok(name !== null && Object.hasOwn(defs, name),
          `${file} ${at}: unresolved $ref '${node.$ref}'`);
      }
      for (const mapKey of ['properties', '$defs']) {
        if (node[mapKey] && typeof node[mapKey] === 'object') {
          for (const [key, sub] of Object.entries(node[mapKey])) {
            walk(sub, `${at}.${mapKey}.${key}`);
          }
        }
      }
      for (const listKey of ['oneOf', 'anyOf', 'allOf', 'prefixItems']) {
        if (Array.isArray(node[listKey])) walk(node[listKey], `${at}.${listKey}`);
      }
      for (const subKey of ['items', 'if', 'then', 'else', 'additionalProperties']) {
        if (node[subKey] && typeof node[subKey] === 'object') {
          walk(node[subKey], `${at}.${subKey}`);
        }
      }
    };
    walk(doc, '$');
  }
});
