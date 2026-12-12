// SPDX-License-Identifier: Apache-2.0
// Note store (task 292): owned record sibling of capture — typed note +
// ownership companion created through the strict journal seam, proven by a
// committed two-event operation, stored under <memory>/notes. Free text
// (title/body/tags) passes the shared 446 ingest secret scan before any
// write; links point only at proven notes.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { getJournalOperation } from '../src/core/journal.mjs';
import {
  normalizeNoteInput, validateNote, validateNoteOwnership,
} from '../src/core/note-data.mjs';
import { createNoteStore } from '../src/core/notes.mjs';
import {
  VALID_ANSWERS, cleanup, enrollVantaDBFixture, makeTempDir, writeFile,
  writeJson,
} from './helpers.mjs';

const sha256 = (bytes) =>
  crypto.createHash('sha256').update(bytes).digest('hex');
const json = (value) => JSON.stringify(value, null, 2) + '\n';

function fixture({ state = '.scopegrain/state', memory = '.scopegrain/memory' } = {}) {
  const dir = makeTempDir('notes');
  const answers = { ...VALID_ANSWERS, paths: { ...VALID_ANSWERS.paths, state, memory } };
  writeJson(dir, '.scopegrain/config.json', createConfig(dir, answers, {}));
  enrollVantaDBFixture(dir, '.scopegrain/config.json');
  const ctx = resolveContext({ project: dir });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }, { key: 'beta', name: 'Beta' }],
  });
  applyPlan(dir, [prepared.file]);
  const [a, b] = prepared.workspace.areas.map((area) => area.id);
  const bound = bindWorkspace(ctx, { areaIds: [a, b] });
  const make = (overrides = {}) => createNoteStore(ctx,
    { areaIds: [a, b], origin: 'local-cli', ...overrides });
  return { dir, ctx, a, b, bound, make, memory, state };
}

function input(f, overrides = {}) {
  return {
    title: 'Release notes', body: 'Shipped the thing.', areaIds: [f.a, f.b],
    ...overrides,
  };
}

test('create writes exact two-event proof under <memory>/notes and get returns the proven record', () => {
  const f = fixture();
  try {
    const store = f.make();
    const created = store.create(input(f, { tags: ['beta', 'alpha'] }));
    assert.equal(created.mode, 'applied');
    assert.equal(created.ownershipConfirmed, true);
    assert.equal(created.journal.status, 'committed');
    assert.equal(created.journal.journalState, 'confirmed');
    assert.equal(created.journal.eventIds.length, 2);
    const record = created.record;
    assert.equal(record.schemaVersion, 1);
    assert.equal(record.kind, 'scopegrain.note');
    assert.equal(record.revision, 0);
    assert.equal(record.title, 'Release notes');
    assert.equal(record.body, 'Shipped the thing.');
    // Tags are canonicalized sorted; record shape is closed at 292.
    assert.deepEqual(record.tags, ['alpha', 'beta']);
    assert.deepEqual(record.links, []);
    assert.equal(record.provenance.origin, 'local-cli');
    assert.deepEqual(record.scope, {
      workspaceId: f.bound.workspaceId, projectId: f.bound.projectId,
      repositoryId: f.bound.repositoryId, areaIds: [f.a, f.b].sort(),
    });
    const sourceRel = `${f.memory}/notes/${record.id}.json`;
    const ownershipRel = `${f.state}/record-ownership/note/${record.id}.json`;
    assert.equal(created.sourceRel, sourceRel);
    assert.equal(created.ownershipRel, ownershipRel);
    const sourceBytes = fs.readFileSync(path.join(f.dir, ...sourceRel.split('/')));
    const ownershipBytes = fs.readFileSync(path.join(f.dir, ...ownershipRel.split('/')));
    assert.deepEqual(JSON.parse(sourceBytes.toString('utf8')), record);
    const ownership = JSON.parse(ownershipBytes.toString('utf8'));
    assert.doesNotThrow(() => validateNote(record));
    assert.doesNotThrow(() => validateNoteOwnership(ownership));
    assert.equal(ownership.sourceHash, sha256(sourceBytes));
    assert.equal(ownership.operationId, created.journal.operationId);
    assert.equal(ownership.createdAt, record.createdAt);
    const op = getJournalOperation(f.bound, created.journal.operationId);
    assert.equal(op.state, 'committed');
    assert.equal(op.intent.events.length, 2);
    assert.deepEqual(op.intent.events.map((e) => e.sourceKind).sort(),
      ['note', 'record-ownership']);
    for (const event of op.intent.events) {
      assert.equal(event.recordId, record.id);
      assert.equal(event.sourceRevision, 0);
      assert.equal(event.operation, 'create');
      assert.equal(event.createdAt, record.createdAt);
    }
    const got = store.get(record.id);
    assert.deepEqual(got.record, record);
    assert.deepEqual(got.ownership, ownership);
    assert.equal(got.isCurrentSource, true);
    assert.equal(got.memoryConsulted, false);
    assert.equal(got.locator.operationId, created.journal.operationId);
  } finally { cleanup(f.dir); }
});

test('prepare is a read-only dry-run; invalid closed input fails before any write', () => {
  const f = fixture();
  try {
    const store = f.make();
    const notesDir = path.join(f.dir, f.memory, 'notes');
    const preview = store.prepare(input(f, { tags: ['one'] }));
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.reservesIds, false);
    assert.equal(preview.sourceRel, `${f.memory}/notes/${preview.record.id}.json`);
    assert.equal(fs.existsSync(notesDir), false);
    for (const bad of [
      null, [], 'x',
      input(f, { title: ' ' }),
      input(f, { body: '' }),
      input(f, { body: undefined }),
      input(f, { areaIds: [] }),
      input(f, { areaIds: ['x'] }),
      input(f, { extra: 1 }),
      input(f, { kind: 'scopegrain.note' }),
      input(f, { tags: 'alpha' }),
      input(f, { tags: ['ok', ' '] }),
      input(f, { tags: ['dup', 'dup'] }),
      input(f, { tags: Array(33).fill('t').map((t, i) => `${t}${i}`) }),
      input(f, { links: [{ kind: 'bogus', id: crypto.randomUUID() }] }),
      input(f, { links: [{ kind: 'see', id: 'not-a-uuid' }] }),
      input(f, { links: [{ kind: 'see', id: crypto.randomUUID(), extra: 1 }] }),
      input(f, { links: 'x' }),
      input(f, { id: crypto.randomUUID() }),
      input(f, { origin: 'evil' }),
    ]) {
      for (const fn of [() => store.create(bad), () => store.prepare(bad)]) {
        assert.throws(fn, (e) => e.code === 'INVALID_NOTE_INPUT',
          JSON.stringify(bad)?.slice(0, 120));
      }
    }
    assert.equal(fs.existsSync(notesDir), false);
    // The pure normalizer agrees, and a stored-note validator is closed.
    assert.deepEqual(normalizeNoteInput(input(f)).tags, []);
    assert.deepEqual(normalizeNoteInput(input(f)).links, []);
    assert.throws(() => validateNote({ ...input(f), schemaVersion: 1 }),
      (e) => e.code === 'NOTE_MALFORMED');
  } finally { cleanup(f.dir); }
});

test('free text passes the 446 ingest secret scan in prepare and create, with tag only', () => {
  const f = fixture();
  try {
    const store = f.make();
    const secret = 'api_key=sk-1234567890abcdefghij';
    for (const bad of [
      input(f, { title: secret }),
      input(f, { body: `note: ${secret}` }),
      input(f, { tags: [secret] }),
    ]) {
      for (const fn of [() => store.create(bad), () => store.prepare(bad)]) {
        assert.throws(fn, (e) => e.code === 'SECRET_INGEST_BLOCKED'
          && /secret-pattern-\d+/.test(e.message)
          && !e.message.includes('sk-1234'), JSON.stringify(bad).slice(0, 80));
      }
    }
    assert.equal(fs.existsSync(path.join(f.dir, f.memory, 'notes')), false);
  } finally { cleanup(f.dir); }
});

test('links require a proven target note, reject duplicates, and resolve both directions', () => {
  const f = fixture();
  try {
    const store = f.make();
    const first = store.create(input(f, { title: 'First' }));
    // Unknown target: fail closed in preview AND apply (capture's
    // supersedes precheck pattern — proven get or nothing).
    const dangling = input(f, {
      title: 'Second', links: [{ kind: 'see', id: crypto.randomUUID() }],
    });
    for (const fn of [() => store.create(dangling), () => store.prepare(dangling)]) {
      assert.throws(fn, (e) => e.code === 'NOTE_NOT_FOUND');
    }
    // Duplicate kind+id is closed-input invalid, not a silent dedupe.
    assert.throws(() => store.create(input(f, {
      title: 'Second',
      links: [
        { kind: 'see', id: first.record.id },
        { kind: 'see', id: first.record.id },
      ],
    })), (e) => e.code === 'INVALID_NOTE_INPUT');
    const second = store.create(input(f, {
      title: 'Second',
      links: [{ kind: 'see', id: first.record.id }],
    }));
    assert.deepEqual(second.record.links,
      [{ kind: 'see', id: first.record.id }]);
    const links = store.links(first.record.id);
    assert.equal(links.id, first.record.id);
    assert.deepEqual(links.outbound, []);
    assert.equal(links.inbound.length, 1);
    assert.equal(links.inbound[0].kind, 'see');
    assert.equal(links.inbound[0].from.id, second.record.id);
    assert.equal(links.inbound[0].from.title, 'Second');
    const back = store.links(second.record.id);
    assert.equal(back.outbound.length, 1);
    assert.equal(back.outbound[0].kind, 'see');
    assert.equal(back.outbound[0].target.id, first.record.id);
    assert.equal(back.outbound[0].target.title, 'First');
    assert.deepEqual(back.inbound, []);
    assert.throws(() => store.links('not-a-uuid'),
      (e) => e.code === 'INVALID_NOTE_INPUT');
    assert.throws(() => store.links(crypto.randomUUID()),
      (e) => e.code === 'NOTE_NOT_FOUND');
  } finally { cleanup(f.dir); }
});

test('list and search return proven notes only; unowned files surface as malformed', () => {
  const f = fixture();
  try {
    const store = f.make();
    assert.deepEqual(store.list(), { notes: [], malformed: [] });
    const one = store.create(input(f, {
      title: 'Alpha deploy', body: 'rolled out', tags: ['ops'],
    }));
    const two = store.create(input(f, {
      title: 'Beta retro', body: 'deploy lessons', tags: ['ops', 'retro'],
    }));
    // An unowned plausible file in the notes dir is never adopted.
    const forged = crypto.randomUUID();
    writeFile(f.dir, `${f.memory}/notes/${forged}.json`,
      json({ schemaVersion: 1, kind: 'scopegrain.note', id: forged }));
    writeFile(f.dir, `${f.memory}/notes/not-a-uuid.json`, '{}\n');
    const listed = store.list();
    assert.deepEqual(listed.notes.map((n) => n.record.id).sort(),
      [one.record.id, two.record.id].sort());
    assert.equal(listed.malformed.length, 2);
    assert.ok(listed.malformed.some((m) => m.file === `${forged}.json`));
    assert.ok(listed.malformed.some((m) => m.file === 'not-a-uuid.json'));
    // Deterministic order: createdAt descending, ties by id ascending.
    assert.ok(listed.notes[0].record.createdAt >= listed.notes[1].record.createdAt);
    assert.deepEqual(store.search('deploy').notes.map((n) => n.record.id).sort(),
      [one.record.id, two.record.id].sort());
    assert.deepEqual(store.search('ALPHA').notes.map((n) => n.record.id),
      [one.record.id]);
    assert.deepEqual(store.search('ops').notes.map((n) => n.record.id).sort(),
      [one.record.id, two.record.id].sort());
    assert.deepEqual(store.search('zzz-no-match').notes, []);
    assert.equal(store.search('deploy').query, 'deploy');
    assert.throws(() => store.search(' '),
      (e) => e.code === 'INVALID_NOTE_INPUT');
    assert.throws(() => store.search(7),
      (e) => e.code === 'INVALID_NOTE_INPUT');
    // A drifted current note drops out of list/search and is malformed,
    // never silently served from history.
    const abs = path.join(f.dir, ...`${f.memory}/notes/${one.record.id}.json`.split('/'));
    fs.writeFileSync(abs, json({ ...one.record, title: 'drifted' }));
    const after = store.list();
    assert.deepEqual(after.notes.map((n) => n.record.id), [two.record.id]);
    assert.ok(after.malformed.some((m) => m.file === `${one.record.id}.json`
      && m.error.code === 'NOTE_SOURCE_CHANGED'));
    assert.throws(() => store.get(one.record.id),
      (e) => e.code === 'NOTE_SOURCE_CHANGED');
  } finally { cleanup(f.dir); }
});

test('scope grants apply to create, read, list and links like capture', () => {
  const f = fixture();
  try {
    const alpha = createNoteStore(f.ctx,
      { areaIds: [f.a], origin: 'local-cli' });
    assert.throws(() => alpha.create(input(f)),
      (e) => e.code === 'SCOPE_DENIED');
    const own = alpha.create(input(f, { areaIds: [f.a] }));
    assert.throws(() => alpha.create(input(f, {
      title: 'Linked', areaIds: [f.a, f.b],
      links: [{ kind: 'see', id: own.record.id }],
    })), (e) => e.code === 'SCOPE_DENIED');
    const both = f.make();
    const beyond = both.create(input(f, { title: 'Beyond' }));
    assert.throws(() => alpha.get(beyond.record.id),
      (e) => e.code === 'SCOPE_DENIED');
    assert.throws(() => alpha.links(beyond.record.id),
      (e) => e.code === 'SCOPE_DENIED');
    const listed = alpha.list();
    assert.deepEqual(listed.notes.map((n) => n.record.id), [own.record.id]);
    assert.ok(listed.malformed.some(
      (m) => m.file === `${beyond.record.id}.json`));
    assert.throws(() => alpha.get('x'),
      (e) => e.code === 'INVALID_NOTE_INPUT');
    for (const bad of [null, { areaIds: [f.a] }, { origin: 'x' },
      { areaIds: [f.a], origin: 'Bad Origin' },
      { areaIds: [f.a], origin: 'local-cli', recordId: crypto.randomUUID() }]) {
      assert.throws(() => createNoteStore(f.ctx, bad),
        (e) => e.code === 'INVALID_NOTE_INPUT');
    }
  } finally { cleanup(f.dir); }
});

test('custom memory/state paths are honored', () => {
  const f = fixture({ memory: 'data/memory', state: 'meta/state' });
  try {
    const store = f.make();
    const created = store.create(input(f));
    assert.equal(created.sourceRel,
      `data/memory/notes/${created.record.id}.json`);
    assert.equal(created.ownershipRel,
      `meta/state/record-ownership/note/${created.record.id}.json`);
    assert.equal(store.get(created.record.id).isCurrentSource, true);
    assert.equal(store.list().notes.length, 1);
  } finally { cleanup(f.dir); }
});
