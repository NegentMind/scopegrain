// SPDX-License-Identifier: Apache-2.0
// ECC -> Scopegrain memory bridge (task 608): declarative vault import into
// the worklog, executable/non-declarative rejection, idempotence, the
// session/savepoint/resume round-trip and the explicit capture mapping.
// Fixtures are synthetic; no ECC content is copied and nothing from ECC is
// ever executed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createCaptureStore, ECC_CAPTURE_ORIGIN,
  eccMemoryCaptureInput } from '../src/core/captures.mjs';
import { proposeMemoryRules } from '../src/core/memory-rules.mjs';
import { readVerifiedSavepoint, saveSavepoint } from '../src/core/savepoints.mjs';
import {
  ECC_SESSION_SCHEMA, eccContextBudget, ensureSessionsDir, mapEccSession,
  prepareSession, renderEccResumeSummary, resumeSession,
  validateEccSessionDocument,
} from '../src/core/sessions.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  ECC_MEMORY_SCHEMA, appendWorklog, eccMemoryContentSha256, importEccMemory,
  readWorklog, validateEccMemoryRecord,
} from '../src/core/worklog.mjs';
import { run } from '../src/cli.mjs';
import { bootstrappedMiniCtx, cleanup, fakeIO } from './helpers.mjs';

const ECC_REF = '4adeee6732a12d1540f49a4d50a38ce8c97f9a53';
const SESSION_ID = '11111111-1111-4111-8111-111111111111';
const CREATED_AT = '2026-12-01T00:00:00.000Z';
const SOURCE = { repository: 'affaan-m/ECC', ref: ECC_REF };

function memoryRecord(overrides = {}) {
  return {
    schemaVersion: 1, kind: 'memory', id: 'vault-1', scope: 'project',
    title: 'Vault note', text: 'Declared vault memory.',
    tags: ['bridge'], createdAt: CREATED_AT, harness: 'opencode',
    ...overrides,
  };
}

function sessionDoc(overrides = {}) {
  return {
    schemaVersion: ECC_SESSION_SCHEMA, kind: 'session', id: SESSION_ID,
    title: 'Bridge session', summary: 'Imported ECC session summary.',
    hypotheses: ['the vault import is declarative', 'nothing auto-promotes'],
    decisions: ['memory entries never become lessons by import'],
    nextStep: 'persist the savepoint and resume it',
    learnings: [
      { topic: 'bridge', text: 'ECC records are declared data.' },
      { text: 'Executable surfaces are rejected.' },
    ],
    contextBudget: { tokenLimit: 120000, used: 45000 },
    createdAt: CREATED_AT, harness: 'opencode',
    ...overrides,
  };
}

function miniFixture() {
  const { dir, ctx } = bootstrappedMiniCtx();
  return { dir, ctx };
}

function workspaceFixture() {
  const { dir, ctx } = bootstrappedMiniCtx();
  const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
  applyPlan(dir, [ws.file]);
  const areaIds = ws.workspace.areas.map((area) => area.id);
  return { dir, ctx, areaIds, bound: bindWorkspace(ctx, { areaIds }) };
}

const logFile = (dir) =>
  path.join(dir, '.scopegrain', 'memory', 'ecc-memory.jsonl');

test('imports declarative ECC memory as declared records with provenance', () => {
  const { dir, ctx } = miniFixture();
  try {
    const records = [memoryRecord(),
      memoryRecord({ id: 'vault-2', kind: 'learning', title: 'Learn',
        text: 'A learning.', tags: [] })];
    const preview = importEccMemory(ctx, { records, source: SOURCE });
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.applied, false);
    assert.equal(preview.written, 0);
    assert.equal(preview.planned, 2);
    assert.equal(preview.promotion, 'none');
    assert.deepEqual(preview.rejected, []);
    assert.equal(fs.existsSync(logFile(dir)), false); // preview never writes

    const applied = importEccMemory(ctx, {
      records, source: SOURCE, apply: true,
    });
    assert.equal(applied.mode, 'applied');
    assert.equal(applied.written, 2);

    const log = readWorklog(ctx, 'ecc-memory', { tail: Infinity });
    assert.equal(log.entries.length, 2);
    const [first] = log.entries;
    assert.equal(first.eccId, 'vault-1');
    assert.equal(first.eccKind, 'memory');
    assert.equal(first.scope, 'project');
    assert.deepEqual(first.eccSource, SOURCE);
    assert.equal(first.contentSha256, eccMemoryContentSha256(memoryRecord()));
    assert.match(first.at, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(first.schemaVersion, ECC_MEMORY_SCHEMA);
  } finally { cleanup(dir); }
});

test('rejects executable and non-declarative ECC surfaces', () => {
  const { dir, ctx } = miniFixture();
  try {
    let getterCalls = 0;
    const accessor = memoryRecord({ id: 'accessor' });
    Object.defineProperty(accessor, 'text', {
      enumerable: true,
      get() { getterCalls += 1; throw new Error('must never run'); },
    });
    const records = [
      memoryRecord({ id: 'cmd', command: 'rm -rf /' }),
      memoryRecord({ id: 'hooks', hooks: ['post-tool'] }),
      memoryRecord({ id: 'payload', payload: { run: 'x' } }),
      memoryRecord({ id: 'unknown', extra: true }),
      accessor,
      memoryRecord({ id: 'ok' }),
    ];
    const result = importEccMemory(ctx, { records, source: SOURCE });
    assert.equal(result.accepted.length, 1);
    assert.equal(result.accepted[0].eccId, 'ok');
    assert.deepEqual(result.rejected.map((r) => [r.index, r.eccId, r.code]), [
      [0, 'cmd', 'INVALID_KIND'],
      [1, 'hooks', 'INVALID_KIND'],
      [2, 'payload', 'INVALID_KIND'],
      [3, 'unknown', 'UNKNOWN_KEY'],
      [4, 'accessor', 'UNKNOWN_KEY'],
    ]);
    assert.equal(getterCalls, 0); // untrusted accessors are never invoked
    importEccMemory(ctx, { records, source: SOURCE, apply: true });
    const log = readWorklog(ctx, 'ecc-memory', { tail: Infinity });
    assert.deepEqual(log.entries.map((e) => e.eccId), ['ok']);
  } finally { cleanup(dir); }
});

test('rejects credential-shaped ECC memory without echoing it', () => {
  const { dir, ctx } = miniFixture();
  try {
    const secret = `ghp_${'a'.repeat(36)}`;
    const result = importEccMemory(ctx, {
      records: [memoryRecord({ text: `remember the token ${secret}` })],
      source: SOURCE, apply: true,
    });
    assert.equal(result.written, 0);
    assert.equal(result.rejected.length, 1);
    assert.equal(result.rejected[0].code, 'SECRET_INGEST_BLOCKED');
    assert.match(result.rejected[0].message, /secret-pattern-\d+/);
    assert.ok(!result.rejected[0].message.includes(secret));
    assert.equal(fs.existsSync(logFile(dir)), false);
    // The stored-entry path screens too: a direct append cannot smuggle
    // credential material past the import validator.
    const entry = importEccMemory(ctx, {
      records: [memoryRecord()], source: SOURCE,
    }).accepted[0];
    assert.throws(() => appendWorklog(ctx, 'ecc-memory', {
      ...entry, text: `remember the token ${secret}`,
    }), (e) => e.code === 'SECRET_INGEST_BLOCKED');
    assert.equal(fs.existsSync(logFile(dir)), false);
  } finally { cleanup(dir); }
});

test('is idempotent per ECC id and never overwrites changed content', () => {
  const { dir, ctx } = miniFixture();
  try {
    const first = importEccMemory(ctx, {
      records: [memoryRecord()], source: SOURCE, apply: true,
    });
    assert.equal(first.written, 1);
    const again = importEccMemory(ctx, {
      records: [memoryRecord()], source: SOURCE, apply: true,
    });
    assert.equal(again.written, 0);
    assert.deepEqual(again.skipped, [{ eccId: 'vault-1', reason: 'duplicate' }]);
    const changed = importEccMemory(ctx, {
      records: [memoryRecord({ text: 'Rewritten upstream.' })],
      source: SOURCE, apply: true,
    });
    assert.equal(changed.written, 0);
    assert.deepEqual(changed.skipped,
      [{ eccId: 'vault-1', reason: 'content-changed' }]);
    const log = readWorklog(ctx, 'ecc-memory', { tail: Infinity });
    assert.equal(log.entries.length, 1);
    assert.equal(log.entries[0].text, 'Declared vault memory.');
    // The duplicate decision is also visible in a dry-run.
    const preview = importEccMemory(ctx, {
      records: [memoryRecord()], source: SOURCE,
    });
    assert.equal(preview.planned, 0);
    assert.deepEqual(preview.skipped,
      [{ eccId: 'vault-1', reason: 'duplicate' }]);
  } finally { cleanup(dir); }
});

test('keeps user-scope ECC memory behind an explicit operator gate', () => {
  const { dir, ctx } = miniFixture();
  try {
    const userScope = memoryRecord({ id: 'user-1', scope: 'user' });
    const denied = importEccMemory(ctx, {
      records: [userScope], source: SOURCE, apply: true,
    });
    assert.equal(denied.written, 0);
    assert.equal(denied.rejected[0].code, 'SCOPE_DENIED');
    const allowed = importEccMemory(ctx, {
      records: [userScope], source: SOURCE, apply: true, allowUserScope: true,
    });
    assert.equal(allowed.written, 1);
    // Scope stays declared ECC metadata; it never becomes a Scopegrain area.
    const log = readWorklog(ctx, 'ecc-memory', { tail: Infinity });
    assert.equal(log.entries[0].scope, 'user');
  } finally { cleanup(dir); }
});

test('fails closed when the stored log cannot prove idempotence', () => {
  const { dir, ctx } = miniFixture();
  try {
    fs.mkdirSync(path.dirname(logFile(dir)), { recursive: true });
    fs.writeFileSync(logFile(dir), 'not json\n');
    assert.throws(() => importEccMemory(ctx, {
      records: [memoryRecord()], source: SOURCE, apply: true,
    }), (e) => e.code === 'INVALID_STATE');
    // A JSON-valid but shape-invalid entry is just as untrustworthy.
    fs.writeFileSync(logFile(dir), `${JSON.stringify({
      eccId: 'vault-1', contentSha256: 'x'.repeat(64),
    })}\n`);
    assert.throws(() => importEccMemory(ctx, {
      records: [memoryRecord()], source: SOURCE, apply: true,
    }), (e) => e.code === 'INVALID_STATE');
  } finally { cleanup(dir); }
});

test('rejects unknown import options and unbounded batches', () => {
  const { dir, ctx } = miniFixture();
  try {
    assert.throws(() => importEccMemory(ctx, {
      records: [memoryRecord()], source: SOURCE, bogus: 1,
    }), (e) => e.code === 'UNKNOWN_KEY');
    assert.throws(() => importEccMemory(ctx, { records: [] }),
      (e) => e.code === 'INVALID_VALUE');
    assert.throws(() => importEccMemory(ctx, {
      records: [memoryRecord()], source: { repository: '../escape', ref: null },
    }), (e) => e.code === 'INVALID_VALUE');
    assert.throws(() => importEccMemory(ctx, {
      records: [memoryRecord()], source: { repository: 'a/b', ref: 'main' },
    }), (e) => e.code === 'INVALID_VALUE');
  } finally { cleanup(dir); }
});

test('the imported log is readable through the existing memory CLI', async () => {
  const { dir, ctx } = miniFixture();
  try {
    importEccMemory(ctx, {
      records: [memoryRecord()], source: SOURCE, apply: true,
    });
    const io = fakeIO();
    assert.equal(await run(
      ['memory', 'list', '--project', dir, '--log', 'ecc-memory'], io), 0);
    const out = JSON.parse(io.out.stdout.at(-1));
    assert.equal(out.entries.length, 1);
    assert.equal(out.entries[0].eccId, 'vault-1');
  } finally { cleanup(dir); }
});

test('nothing auto-promotes: ECC memory never feeds rule proposals', () => {
  const { dir, ctx } = miniFixture();
  try {
    importEccMemory(ctx, {
      records: [
        memoryRecord({ topic: 'repeat', text: 'Always do the thing.' }),
        memoryRecord({ id: 'vault-2', topic: 'repeat',
          text: 'Always do the thing.' }),
      ],
      source: SOURCE, apply: true,
    });
    const proposals = proposeMemoryRules(ctx);
    assert.equal(proposals.proposals.length, 0);
    assert.equal(proposals.source.entries, 0); // lessons log is untouched
  } finally { cleanup(dir); }
});

test('round-trip: ECC session -> savepoint -> resumable summary', () => {
  const { dir, ctx, bound } = workspaceFixture();
  try {
    const doc = sessionDoc();
    const task = createTask(ctx, {
      title: 'Bridge task', contract: 'C', authorContext: 'fixture', scope: [],
    });
    const mapped = mapEccSession(doc);
    assert.equal(mapped.mode, 'declared');
    assert.equal(mapped.promotion, 'none');
    assert.deepEqual(mapped.savepoint, {
      sessionId: null,
      activeTask: null,
      hypotheses: doc.hypotheses,
      pendingDecisions: doc.decisions,
      nextStep: doc.nextStep,
    });
    assert.equal(mapped.summary.budget.posture, 'estimated');
    assert.equal(mapped.summary.budget.tokenLimit, 120000);
    assert.equal(mapped.summary.budget.reported, 45000);
    assert.equal(mapped.memory.length, doc.learnings.length);
    // Pure and deterministic: same document, same mapping.
    assert.deepEqual(mapEccSession(doc), mapped);

    // The mapped token budget plugs into the real session surface.
    const prepared = prepareSession(ctx, {
      taskId: task.id, limit: 5,
      tokenLimit: mapped.summary.budget.tokenLimit,
    });
    ensureSessionsDir(ctx);
    applyPlan(dir, [prepared.file]);
    const resume = resumeSession(ctx, prepared.session.id);
    const linked = mapEccSession(doc, { sessionId: prepared.session.id });
    const saved = saveSavepoint(ctx, linked.savepoint);
    assert.equal(saved.mode, 'applied');

    const verified = readVerifiedSavepoint(ctx, bound);
    assert.deepEqual(verified.savepoint.hypotheses, doc.hypotheses);
    assert.deepEqual(verified.savepoint.pendingDecisions, doc.decisions);
    assert.equal(verified.savepoint.nextStep, doc.nextStep);
    assert.equal(verified.savepoint.sessionId, prepared.session.id);

    const rendered = renderEccResumeSummary(linked,
      { savepoint: verified.savepoint, resume });
    assert.equal(rendered.source, 'savepoint+session');
    assert.equal(rendered.title, doc.title);
    assert.equal(rendered.summary, doc.summary);
    assert.deepEqual(rendered.hypotheses, doc.hypotheses);
    assert.deepEqual(rendered.pendingDecisions, doc.decisions);
    assert.equal(rendered.nextStep, doc.nextStep);
    assert.deepEqual(rendered.learnings, doc.learnings.map(
      (l) => ({ topic: l.topic ?? null, text: l.text })));
    assert.equal(rendered.budget.tokenLimit, 120000);
    assert.equal(rendered.budget.posture, 'estimated');
    assert.equal(rendered.usage.sessionId, prepared.session.id);
    assert.equal(rendered.usage.limit, 5);
  } finally { cleanup(dir); }
});

test('rejects executable session documents and malformed budgets', () => {
  const valid = sessionDoc();
  assert.equal(validateEccSessionDocument(valid).id, SESSION_ID);
  assert.throws(() => validateEccSessionDocument({ ...valid, hooks: [] }),
    (e) => e.code === 'INVALID_KIND');
  assert.throws(() => validateEccSessionDocument({ ...valid, extra: 1 }),
    (e) => e.code === 'UNKNOWN_KEY');
  assert.throws(() => validateEccSessionDocument({
    ...valid, contextBudget: { tokenLimit: 10, used: 11 },
  }), (e) => e.code === 'INVALID_VALUE');
  assert.throws(() => validateEccSessionDocument({
    ...valid, learnings: [{ text: 'x', command: 'run' }],
  }), (e) => e.code === 'INVALID_KIND');
  assert.throws(() => validateEccSessionDocument({
    ...valid, summary: `leak sk-${'b'.repeat(24)}`,
  }), (e) => e.code === 'SECRET_INGEST_BLOCKED');
  assert.throws(() => validateEccSessionDocument({
    ...valid, hypotheses: Array.from({ length: 101 }, (_, i) => `h${i}`),
  }), (e) => e.code === 'INVALID_VALUE');
  assert.throws(() => mapEccSession(valid, { sessionId: 'nope' }),
    (e) => e.code === 'INVALID_ID');
  // A missing budget is declared as unavailable, never as a zero.
  const noBudget = eccContextBudget(null);
  assert.equal(noBudget.tokenLimit, null);
  assert.equal(noBudget.reported, null);
  assert.equal(noBudget.posture, 'estimated');
});

test('capture mapping stays explicit and keeps ECC provenance', () => {
  const { dir, ctx, areaIds } = workspaceFixture();
  try {
    const input = eccMemoryCaptureInput(memoryRecord({
      kind: 'learning', title: 'Captured learning', text: 'Declared content.',
    }), { areaIds });
    assert.equal(input.category, 'lesson');
    assert.equal(input.basis, 'declared');
    assert.equal(input.title, 'Captured learning');
    assert.equal(input.summary, 'Declared content.');
    assert.deepEqual(input.areaIds, [...areaIds].sort());
    // The mapping alone never writes: the caller must create explicitly.
    const store = createCaptureStore(ctx, {
      areaIds, origin: ECC_CAPTURE_ORIGIN,
    });
    const created = store.create(input);
    assert.equal(created.mode, 'applied');
    const note = store.get(created.record.id).record;
    assert.equal(note.category, 'lesson');
    assert.equal(note.provenance.basis, 'declared');
    assert.equal(note.provenance.origin, 'ecc-import');
    // ECC scope never becomes an SG area: areaIds remain required input.
    assert.throws(() => eccMemoryCaptureInput(memoryRecord()),
      (e) => e.code === 'INVALID_CAPTURE_INPUT');
    // Same declarative gate as the memory import.
    assert.throws(() => eccMemoryCaptureInput(memoryRecord({
      command: 'run',
    }), { areaIds }), (e) => e.code === 'INVALID_KIND');
  } finally { cleanup(dir); }
});

test('the ECC session validator exports a stable declared schema', () => {
  assert.equal(ECC_SESSION_SCHEMA, 1);
  assert.equal(validateEccSessionDocument(sessionDoc()).schemaVersion, 1);
  assert.equal(validateEccMemoryRecord(memoryRecord()).id, 'vault-1');
});
