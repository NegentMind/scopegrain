// SPDX-License-Identifier: Apache-2.0
// Governed project-data edits (f3-project-data-edit): the closed field
// catalog, context.md CAS/backup/atomic write, notes as superseding
// creation (never mutation), task semantic fields through updateTaskMeta
// with revision CAS, the shared backlog freeze, and the declared
// exclusions. Nothing outside the catalog ever writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { createNoteStore } from '../src/core/notes.mjs';
import { createTask } from '../src/core/tasks.mjs';
import {
  DATA_EDIT_EXCLUDED, DATA_EDIT_FIELDS,
  applyDataEdit, dataEditCatalog, lineDiff, prepareDataEdit,
} from '../src/core/data-edit.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from '../src/core/locks.mjs';
import {
  VALID_ANSWERS, cleanup, enrollVantaDBFixture, makeTempDir, trySymlink,
  writeJson,
} from './helpers.mjs';

const CONTEXT_REL = '.scopegrain/context.md';
const sha256 = (bytes) =>
  crypto.createHash('sha256').update(bytes).digest('hex');
const json = (value) => JSON.stringify(value, null, 2) + '\n';

function fixture() {
  const dir = makeTempDir('data-edit');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  enrollVantaDBFixture(dir, '.scopegrain/config.json');
  const ctx = resolveContext({ project: dir });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }, { key: 'beta', name: 'Beta' }],
  });
  applyPlan(dir, [prepared.file]);
  const areaIds = prepared.workspace.areas.map((area) => area.id);
  bindWorkspace(ctx, { areaIds });
  const contextAbs = path.join(dir, ...CONTEXT_REL.split('/'));
  const noteStore = () => createNoteStore(ctx,
    { areaIds, origin: 'test' });
  return { dir, ctx, areaIds, contextAbs, noteStore };
}

function seedNote(f, overrides = {}) {
  return f.noteStore().create({
    title: 'Release note', body: 'v1 text', tags: ['ops'],
    areaIds: f.areaIds,
    ...overrides,
  });
}

function writeContext(f, text) {
  fs.mkdirSync(path.dirname(f.contextAbs), { recursive: true });
  fs.writeFileSync(f.contextAbs, text, 'utf8');
}

test('the editable catalog is closed and the dangerous surfaces are declared', () => {
  assert.deepEqual(DATA_EDIT_FIELDS.map((x) => x.id), [
    'context-md', 'note', 'task-disposition', 'task-priority', 'task-backlog',
    'task-meta',
  ]);
  const meta = DATA_EDIT_FIELDS.find((x) => x.id === 'task-meta');
  assert.deepEqual(meta.keys.map((k) => k.id), [
    'backlog', 'priority', 'severity', 'type', 'effort', 'source',
    'dependsOn', 'goalIds',
  ]);
  const excluded = DATA_EDIT_EXCLUDED.map((e) => e.id);
  for (const id of ['task-state', 'task-verification', 'task-review',
    'task-contract', 'journal', 'workspace', 'identity', 'active-rules',
    'delete', 'config', 'catalog-docs', 'context-md-lifecycle']) {
    assert.ok(excluded.includes(id), `missing declared exclusion ${id}`);
  }
  for (const entry of DATA_EDIT_EXCLUDED) {
    assert.equal(typeof entry.reason, 'string');
    assert.ok(entry.reason.length > 0);
  }
});

test('catalog exposes the closed fields, mechanisms and the context.md state', () => {
  const f = fixture();
  try {
    writeContext(f, '# Owner knowledge\n\nKeep tests green.\n');
    const cat = dataEditCatalog(f.ctx);
    const byId = new Map(cat.fields.map((x) => [x.id, x]));
    assert.equal(byId.get('context-md').mechanism, 'digest');
    assert.equal(byId.get('context-md').path, CONTEXT_REL);
    assert.equal(byId.get('context-md').current.exists, true);
    assert.equal(byId.get('context-md').current.digest,
      sha256(fs.readFileSync(f.contextAbs)));
    assert.equal(byId.get('context-md').current.content,
      '# Owner knowledge\n\nKeep tests green.\n');
    assert.equal(byId.get('task-priority').mechanism, 'revision');
    assert.deepEqual(byId.get('task-priority').options,
      ['p0', 'p1', 'p2', 'p3', 'backlog']);
    assert.equal(byId.get('note').target, 'note-id');
    assert.ok(byId.get('task-disposition').options.includes('cancelled'));
    assert.ok(cat.excluded.some((x) => x.id === 'task-state'));
    // A read creates no lock and no backup.
    assert.equal(fs.existsSync(`${f.contextAbs}.lock`), false);
    assert.equal(fs.existsSync(path.join(f.dir, '.scopegrain/state/data-backups')),
      false);
  } finally {
    cleanup(f.dir);
  }
});

test('context.md preview diffs current -> proposed and writes nothing', () => {
  const f = fixture();
  try {
    writeContext(f, 'line one\nline two\nline three\n');
    const before = fs.readFileSync(f.contextAbs);
    const preview = prepareDataEdit(f.ctx, {
      field: 'context-md', value: 'line one\nline TWO\nline three\n',
    });
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.field, 'context-md');
    assert.equal(preview.mechanism, 'digest');
    assert.equal(preview.changed, true);
    assert.equal(preview.digest, sha256(before));
    assert.deepEqual(preview.diff, [
      { op: 'context', text: 'line one' },
      { op: 'del', text: 'line two' },
      { op: 'add', text: 'line TWO' },
      { op: 'context', text: 'line three' },
      { op: 'context', text: '' },
    ]);
    assert.equal(preview.diffTruncated, false);
    assert.deepEqual(fs.readFileSync(f.contextAbs), before,
      'preview must never write context.md');
    assert.equal(fs.existsSync(`${f.contextAbs}.lock`), false);
    // No-op preview is declared, not silently treated as a change.
    const same = prepareDataEdit(f.ctx,
      { field: 'context-md', value: 'line one\nline two\nline three\n' });
    assert.equal(same.changed, false);
  } finally {
    cleanup(f.dir);
  }
});

test('context.md apply is CAS-checked, backed up and atomic', () => {
  const f = fixture();
  try {
    writeContext(f, '# old\n');
    const before = fs.readFileSync(f.contextAbs);
    const preview = prepareDataEdit(f.ctx,
      { field: 'context-md', value: '# new\n' });
    const res = applyDataEdit(f.ctx, {
      field: 'context-md', value: '# new\n', expectedDigest: preview.digest,
    });
    assert.equal(res.mode, 'applied');
    assert.equal(res.changed, true);
    assert.equal(res.previous, '# old\n');
    assert.equal(res.current, '# new\n');
    assert.equal(res.digest, sha256(fs.readFileSync(f.contextAbs)));
    assert.equal(fs.readFileSync(f.contextAbs, 'utf8'), '# new\n');
    assert.equal(typeof res.backup, 'string');
    const backupAbs = path.join(f.dir, ...res.backup.split('/'));
    assert.deepEqual(fs.readFileSync(backupAbs), before);
    assert.equal(fs.existsSync(`${f.contextAbs}.lock`), false);

    // A stale digest conflicts and writes nothing.
    const stale = sha256('something else');
    assert.throws(() => applyDataEdit(f.ctx, {
      field: 'context-md', value: '# newer\n', expectedDigest: stale,
    }), (e) => e.code === 'WRITE_CONFLICT');
    assert.equal(fs.readFileSync(f.contextAbs, 'utf8'), '# new\n');

    // Two previews race: the second apply conflicts after the first write.
    const a = prepareDataEdit(f.ctx, { field: 'context-md', value: 'A\n' });
    const b = prepareDataEdit(f.ctx, { field: 'context-md', value: 'B\n' });
    applyDataEdit(f.ctx,
      { field: 'context-md', value: 'A\n', expectedDigest: a.digest });
    assert.throws(() => applyDataEdit(f.ctx,
      { field: 'context-md', value: 'B\n', expectedDigest: b.digest }),
    (e) => e.code === 'WRITE_CONFLICT');
    assert.equal(fs.readFileSync(f.contextAbs, 'utf8'), 'A\n');

    // No-op apply rewrites nothing and creates no backup.
    const noop = prepareDataEdit(f.ctx, { field: 'context-md', value: 'A\n' });
    const backups = fs.readdirSync(
      path.join(f.dir, '.scopegrain/state/data-backups')).length;
    const again = applyDataEdit(f.ctx,
      { field: 'context-md', value: 'A\n', expectedDigest: noop.digest });
    assert.equal(again.changed, false);
    assert.equal(again.backup, null);
    assert.equal(fs.readdirSync(
      path.join(f.dir, '.scopegrain/state/data-backups')).length, backups);
  } finally {
    cleanup(f.dir);
  }
});

test('context.md creation from absent is CAS-checked too', () => {
  const f = fixture();
  try {
    const preview = prepareDataEdit(f.ctx,
      { field: 'context-md', value: '# created\n' });
    assert.equal(preview.exists, false);
    assert.equal(preview.digest, null);
    assert.equal(fs.existsSync(f.contextAbs), false);
    // A digest token for an absent file is INVALID_VALUE.
    assert.throws(() => applyDataEdit(f.ctx, {
      field: 'context-md', value: '# created\n', expectedDigest: sha256(''),
    }), (e) => e.code === 'WRITE_CONFLICT');
    const res = applyDataEdit(f.ctx, {
      field: 'context-md', value: '# created\n', expectedDigest: null,
    });
    assert.equal(res.changed, true);
    assert.equal(res.backup, null);
    assert.equal(fs.readFileSync(f.contextAbs, 'utf8'), '# created\n');
    // Once it exists, the null token no longer matches.
    assert.throws(() => applyDataEdit(f.ctx, {
      field: 'context-md', value: 'x\n', expectedDigest: null,
    }), (e) => e.code === 'WRITE_CONFLICT');
    assert.equal(fs.readFileSync(f.contextAbs, 'utf8'), '# created\n');
  } finally {
    cleanup(f.dir);
  }
});

test('context.md invalid values and files fail typed without writing', () => {
  const f = fixture();
  try {
    writeContext(f, 'ok\n');
    const before = fs.readFileSync(f.contextAbs);
    assert.throws(() => prepareDataEdit(f.ctx,
      { field: 'context-md', value: 42 }), (e) => e.code === 'INVALID_VALUE');
    assert.throws(() => prepareDataEdit(f.ctx,
      { field: 'context-md', value: 'nul\0byte' }),
    (e) => e.code === 'INVALID_VALUE');
    // Lone surrogate: not well-formed UTF-8 text.
    assert.throws(() => prepareDataEdit(f.ctx,
      { field: 'context-md', value: 'bad \ud800 text' }),
    (e) => e.code === 'INVALID_VALUE');
    assert.throws(() => prepareDataEdit(f.ctx,
      { field: 'context-md', target: 'x', value: 'ok' }),
    (e) => e.code === 'INVALID_VALUE');
    assert.deepEqual(fs.readFileSync(f.contextAbs), before);

    // Malformed UTF-8 on disk is 422-class and never rewritten.
    fs.writeFileSync(f.contextAbs, Buffer.from([0xff, 0xfe, 0x00]));
    assert.throws(() => prepareDataEdit(f.ctx,
      { field: 'context-md', value: 'x' }), (e) => e.code === 'MALFORMED_UTF8');
    assert.deepEqual(fs.readFileSync(f.contextAbs),
      Buffer.from([0xff, 0xfe, 0x00]));
  } finally {
    cleanup(f.dir);
  }
});

test('context.md symlink is rejected and a held lock blocks the write', (t) => {
  const f = fixture();
  try {
    writeContext(f, 'owner\n');
    const real = path.join(f.dir, 'real-context.md');
    fs.renameSync(f.contextAbs, real);
    if (!trySymlink(real, f.contextAbs, 'file')) {
      t.skip('cannot create a file symlink on this platform');
      return;
    }
    assert.throws(() => dataEditCatalog(f.ctx),
      (e) => e.code === 'SYMLINK_REJECTED');
  } finally {
    cleanup(f.dir);
  }
  const g = fixture();
  try {
    writeContext(g, 'owner\n');
    const preview = prepareDataEdit(g.ctx,
      { field: 'context-md', value: 'next\n' });
    const lock = acquireVerifiedLock(`${g.contextAbs}.lock`, 'DATA_CONFLICT',
      'held by the test');
    try {
      assert.throws(() => applyDataEdit(g.ctx, {
        field: 'context-md', value: 'next\n', expectedDigest: preview.digest,
      }), (e) => e.code === 'DATA_CONFLICT');
      assert.equal(fs.readFileSync(g.contextAbs, 'utf8'), 'owner\n');
    } finally {
      releaseVerifiedLock(lock);
    }
  } finally {
    cleanup(g.dir);
  }
});

test('note correction is a superseding creation, never a mutation', () => {
  const f = fixture();
  try {
    const original = seedNote(f);
    const originalBytes = fs.readFileSync(
      path.join(f.dir, ...original.sourceRel.split('/')));
    const preview = prepareDataEdit(f.ctx, {
      field: 'note', target: original.record.id,
      value: { title: 'Release note (corrected)', body: 'v2 text' },
    });
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.mechanism, 'digest');
    assert.equal(preview.target, original.record.id);
    assert.equal(preview.current.title, 'Release note');
    // Tags are inherited from the superseded note, the link is added.
    assert.deepEqual(preview.proposed.tags, ['ops']);
    assert.deepEqual(preview.proposed.links,
      [{ kind: 'supersedes', id: original.record.id }]);
    // Preview wrote nothing.
    assert.deepEqual(fs.readFileSync(
      path.join(f.dir, ...original.sourceRel.split('/'))), originalBytes);
    assert.equal(f.noteStore().list().notes.length, 1);

    const res = applyDataEdit(f.ctx, {
      field: 'note', target: original.record.id,
      value: { title: 'Release note (corrected)', body: 'v2 text' },
      expectedDigest: preview.digest,
    });
    assert.equal(res.mode, 'applied');
    assert.equal(res.supersedes, original.record.id);
    assert.notEqual(res.note.id, original.record.id);
    assert.equal(res.changed, true);
    const listed = f.noteStore().list().notes;
    assert.equal(listed.length, 2);
    // The original is byte-identical; the correction points at it.
    assert.deepEqual(fs.readFileSync(
      path.join(f.dir, ...original.sourceRel.split('/'))), originalBytes);
    const correction = f.noteStore().get(res.note.id).record;
    assert.deepEqual(correction.links,
      [{ kind: 'supersedes', id: original.record.id }]);
  } finally {
    cleanup(f.dir);
  }
});

test('note validation: target, closed value, kept tags, secrets and CAS', () => {
  const f = fixture();
  try {
    const original = seedNote(f);
    const value = { title: 'Correction', body: 'body' };
    assert.throws(() => prepareDataEdit(f.ctx,
      { field: 'note', target: 'not-a-uuid', value }),
    (e) => e.code === 'INVALID_ID');
    assert.throws(() => prepareDataEdit(f.ctx, {
      field: 'note', target: crypto.randomUUID(), value,
    }), (e) => e.code === 'NOTE_NOT_FOUND');
    assert.throws(() => prepareDataEdit(f.ctx, {
      field: 'note', target: original.record.id, value: { title: 'x' },
    }), (e) => e.code === 'INVALID_VALUE');
    assert.throws(() => prepareDataEdit(f.ctx, {
      field: 'note', target: original.record.id,
      value: { ...value, id: original.record.id },
    }), (e) => e.code === 'UNKNOWN_KEY');
    // A correction cannot drop the superseded note's classification tags.
    assert.throws(() => prepareDataEdit(f.ctx, {
      field: 'note', target: original.record.id,
      value: { ...value, tags: [] },
    }), (e) => e.code === 'INVALID_VALUE');
    // Built at runtime: the literal key shape would trip the repo's own
    // secret guard on commit, and this test is about the ingest scan.
    const fakeKey = ['sk', '1234567890abcdefghij'].join('-');
    assert.throws(() => prepareDataEdit(f.ctx, {
      field: 'note', target: original.record.id,
      value: { title: `api_key=${fakeKey}`, body: 'x' },
    }), (e) => e.code === 'SECRET_INGEST_BLOCKED');
    const preview = prepareDataEdit(f.ctx, {
      field: 'note', target: original.record.id, value,
    });
    assert.throws(() => applyDataEdit(f.ctx, {
      field: 'note', target: original.record.id, value,
      expectedDigest: '0'.repeat(64),
    }), (e) => e.code === 'WRITE_CONFLICT');
    assert.throws(() => applyDataEdit(f.ctx, {
      field: 'note', target: original.record.id, value,
    }), (e) => e.code === 'INVALID_VALUE');
    assert.equal(f.noteStore().list().notes.length, 1);
    // The preview digest is the target's canonical digest and applies.
    const applied = applyDataEdit(f.ctx, {
      field: 'note', target: original.record.id, value,
      expectedDigest: preview.digest,
    });
    assert.equal(applied.mode, 'applied');
  } finally {
    cleanup(f.dir);
  }
});

test('task disposition/priority/backlog edit through CAS revision', () => {
  const f = fixture();
  try {
    const task = createTask(f.ctx, {
      title: 'T', contract: 'C', authorContext: 'a', scope: [],
    });
    const preview = prepareDataEdit(f.ctx, {
      field: 'task-disposition', target: task.id,
      value: { kind: 'deferred', reason: 'later' },
    });
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.mechanism, 'revision');
    assert.equal(preview.revision, task.revision);
    assert.equal(preview.nextRevision, task.revision + 1);
    assert.equal(preview.current.disposition, null);
    assert.equal(preview.proposed.disposition.kind, 'deferred');
    assert.equal(preview.proposed.disposition.reason, 'later');
    const applied = applyDataEdit(f.ctx, {
      field: 'task-disposition', target: task.id,
      value: { kind: 'deferred', reason: 'later' },
      expectedRevision: preview.revision,
    });
    assert.equal(applied.mode, 'applied');
    assert.equal(applied.revision, task.revision + 1);
    assert.equal(applied.current.disposition.kind, 'deferred');
    // Stale revision conflicts and writes nothing.
    assert.throws(() => applyDataEdit(f.ctx, {
      field: 'task-priority', target: task.id, value: 'p1',
      expectedRevision: preview.revision,
    }), (e) => e.code === 'REVISION_MISMATCH');
    const p2 = prepareDataEdit(f.ctx, {
      field: 'task-priority', target: task.id, value: 'p1',
    });
    const prio = applyDataEdit(f.ctx, {
      field: 'task-priority', target: task.id, value: 'p1',
      expectedRevision: p2.revision,
    });
    assert.equal(prio.current.priority, 'p1');
    // Disposition can be cleared back to active with null.
    const p3 = prepareDataEdit(f.ctx, {
      field: 'task-disposition', target: task.id, value: null,
    });
    const cleared = applyDataEdit(f.ctx, {
      field: 'task-disposition', target: task.id, value: null,
      expectedRevision: p3.revision,
    });
    assert.equal(cleared.current.disposition, null);
  } finally {
    cleanup(f.dir);
  }
});

test('task backlog keeps the shared creation freeze; task-meta is closed', () => {
  const f = fixture();
  try {
    const decider = createTask(f.ctx, {
      title: 'Decision', contract: 'Approve backlog nuevo.',
      authorContext: 'a', scope: [],
    });
    const task = createTask(f.ctx, {
      title: 'T', contract: 'C', authorContext: 'a', scope: [],
    });
    // No bound decision reference in source: frozen.
    assert.throws(() => prepareDataEdit(f.ctx, {
      field: 'task-backlog', target: task.id, value: 'nuevo',
    }), (e) => e.code === 'BACKLOG_CREATION_FROZEN');
    // The default backlog is never frozen.
    const def = prepareDataEdit(f.ctx, {
      field: 'task-backlog', target: task.id, value: 'default',
    });
    assert.equal(def.changed, true);
    // Bind the decision through task-meta.source (itself a catalog field),
    // then the named backlog is allowed.
    const src = prepareDataEdit(f.ctx, {
      field: 'task-meta', target: task.id, value: { source: decider.slug },
    });
    assert.equal(src.proposed.source, decider.slug);
    applyDataEdit(f.ctx, {
      field: 'task-meta', target: task.id, value: { source: decider.slug },
      expectedRevision: src.revision,
    });
    const ok = prepareDataEdit(f.ctx, {
      field: 'task-backlog', target: task.id, value: 'nuevo',
    });
    assert.equal(ok.proposed.backlog, 'nuevo');
    const applied = applyDataEdit(f.ctx, {
      field: 'task-backlog', target: task.id, value: 'nuevo',
      expectedRevision: ok.revision,
    });
    assert.equal(applied.current.backlog, 'nuevo');

    // task-meta rejects keys outside its closed catalog.
    assert.throws(() => prepareDataEdit(f.ctx, {
      field: 'task-meta', target: task.id, value: { state: 'ACT' },
    }), (e) => e.code === 'UNKNOWN_KEY');
    assert.throws(() => prepareDataEdit(f.ctx, {
      field: 'task-meta', target: task.id, value: {},
    }), (e) => e.code === 'INVALID_VALUE');
    assert.throws(() => prepareDataEdit(f.ctx, {
      field: 'task-meta', target: task.id, value: { priority: 'urgent' },
    }), (e) => e.code === 'INVALID_VALUE');
    assert.throws(() => prepareDataEdit(f.ctx, {
      field: 'task-disposition', target: task.id, value: { kind: 'nope' },
    }), (e) => e.code === 'INVALID_VALUE');
    for (const bad of [
      { kind: 'deferred', reason: { x: 1 } },
      { kind: 'deferred', by: 42 },
    ]) {
      assert.throws(() => prepareDataEdit(f.ctx, {
        field: 'task-disposition', target: task.id, value: bad,
      }), (e) => e.code === 'INVALID_VALUE');
    }
  } finally {
    cleanup(f.dir);
  }
});

test('unknown fields, dangerous names and wrong CAS tokens are typed rejections', () => {
  const f = fixture();
  try {
    for (const field of ['task-state', 'task-verification', 'journal',
      'workspace', 'delete', 'config', 'nope']) {
      assert.throws(() => prepareDataEdit(f.ctx,
        { field, value: 'x' }), (e) => e.code === 'INVALID_FIELD', field);
    }
    const task = createTask(f.ctx, {
      title: 'T', contract: 'C', authorContext: 'a', scope: [],
    });
    // A revision field refuses a digest token and vice versa.
    assert.throws(() => applyDataEdit(f.ctx, {
      field: 'task-priority', target: task.id, value: 'p1',
      expectedDigest: '0'.repeat(64),
    }), (e) => e.code === 'INVALID_VALUE');
    assert.throws(() => applyDataEdit(f.ctx, {
      field: 'context-md', value: 'x', expectedRevision: 0,
    }), (e) => e.code === 'INVALID_VALUE');
    assert.throws(() => applyDataEdit(f.ctx, {
      field: 'task-priority', target: task.id, value: 'p1',
    }), (e) => e.code === 'INVALID_VALUE');
  } finally {
    cleanup(f.dir);
  }
});

test('lineDiff trims common edges and bounds the output', () => {
  assert.deepEqual(lineDiff('a\nb\nc', 'a\nx\nc').lines, [
    { op: 'context', text: 'a' },
    { op: 'del', text: 'b' },
    { op: 'add', text: 'x' },
    { op: 'context', text: 'c' },
  ]);
  const big = lineDiff(Array(1000).fill('same').join('\n'),
    Array(1000).fill('other').join('\n'));
  assert.equal(big.truncated, true);
  assert.equal(big.lines.length, 400);
});
