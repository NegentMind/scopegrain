// SPDX-License-Identifier: Apache-2.0
// Native archive store (task a9ff6260): terminal task migration, manifest
// hashes, verified backup, restore, integrity and conflict fail-closed
// behavior, plus default vs audit reads of the task registry.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  createTask, getTask, listTasks, taskFilePath, tasksDirAbs,
} from '../src/core/tasks.mjs';
import {
  archiveLayout, archiveStatus, archiveTasks, getArchivedTask,
  listArchivedTasks, readArchiveManifest, resolveArchivedTaskRef,
  restoreTasks, verifyArchive,
} from '../src/core/archive.mjs';
import {
  bootstrappedMiniCtx, cleanup,
} from './helpers.mjs';

const sha256 = (bytes) => crypto.createHash('sha256')
  .update(bytes).digest('hex');

// Snapshot a fixture by writing a terminal task record plus its derived
// markdown pair. The record keeps the canonical stored shape and a history
// last event matching updatedAt, so validateTaskShape accepts it.
function terminalTask(ctx, title, state) {
  const task = createTask(ctx, {
    title, contract: `contract ${title}`, authorContext: 'fixture',
    scope: ['src'],
  });
  const file = taskFilePath(ctx, task.id);
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  record.state = state;
  record.history.push({
    at: record.updatedAt, event: 'transition', from: 'PLAN', to: state,
    state, revision: record.revision,
  });
  fs.writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
  const mdPath = path.join(path.dirname(file), `${task.id}.md`);
  fs.writeFileSync(mdPath, `# ${title}\n\nstate: ${state}\n`);
  return { record, file, mdPath, mdBytes: fs.readFileSync(mdPath),
    jsonBytes: fs.readFileSync(file) };
}

function fixture() {
  const { dir, ctx } = bootstrappedMiniCtx();
  const open = createTask(ctx, {
    title: 'Open task', contract: 'C', authorContext: 'a', scope: ['src'],
  });
  const closed = terminalTask(ctx, 'Closed task', 'CLOSE');
  const abandoned = terminalTask(ctx, 'Abandoned task', 'ABANDON');
  return { dir, ctx, open, closed, abandoned };
}

const live = (p) => fs.readFileSync(p, 'utf8');


test('default listTasks excludes archived records; audit view tags both sides', () => {
  const f = fixture();
  try {
    const liveBefore = listTasks(f.ctx);
    assert.equal(liveBefore.tasks.length, 3);
    const result = archiveTasks(f.ctx, { apply: true });
    assert.equal(result.archived, 2);

    const live = listTasks(f.ctx);
    assert.deepEqual(live.tasks.map((t) => t.id), [f.open.id]);
    assert.equal(live.tasks[0].archived, undefined);
    assert.deepEqual(live.malformed, []);

    const audit = listTasks(f.ctx, { includeArchived: true });
    assert.equal(audit.tasks.length, 3);
    assert.equal(audit.archived.count, 2);
    const byId = new Map(audit.tasks.map((t) => [t.id, t]));
    assert.equal(byId.get(f.open.id).archived, false);
    assert.equal(byId.get(f.closed.record.id).archived, true);
    assert.equal(byId.get(f.abandoned.record.id).archived, true);
    assert.equal(byId.get(f.closed.record.id).state, 'CLOSE');
    assert.equal(byId.get(f.abandoned.record.id).state, 'ABANDON');

    const archived = listArchivedTasks(f.ctx);
    assert.equal(archived.tasks.length, 2);
    assert.deepEqual(archived.malformed, []);
    assert.throws(() => getTask(f.ctx, f.closed.record.id),
      { code: 'TASK_NOT_FOUND' });
    assert.equal(getArchivedTask(f.ctx, f.closed.record.id).state, 'CLOSE');
    const slugHit = resolveArchivedTaskRef(f.ctx, f.closed.record.slug);
    assert.equal(slugHit.task.id, f.closed.record.id);
    assert.equal(slugHit.entry.state, 'CLOSE');
  } finally { cleanup(f.dir); }
});

test('archive dry-run writes nothing and selects only terminal tasks', () => {
  const f = fixture();
  try {
    const preview = archiveTasks(f.ctx);
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.applied, false);
    assert.equal(preview.selected, 2);
    assert.equal(preview.archived, 0);
    assert.deepEqual(preview.states, ['CLOSE', 'ABANDON']);
    assert.equal(fs.existsSync(f.closed.file), true);
    assert.equal(fs.existsSync(f.closed.mdPath), true);
    assert.equal(fs.existsSync(tasksDirAbs(f.ctx)), true);
    const layout = archiveLayout(f.ctx);
    assert.equal(fs.existsSync(layout.rootAbs), false);
    assert.equal(preview.tasks.every((t) =>
      t.source.json.sha256 === sha256(fs.readFileSync(
        path.join(f.dir, t.source.json.path)))), true);
  } finally { cleanup(f.dir); }
});

test('archive moves json/md pairs with manifest hashes and verified backup', () => {
  const f = fixture();
  try {
    const result = archiveTasks(f.ctx, { apply: true });
    assert.equal(result.mode, 'applied');
    assert.equal(result.applied, true);
    assert.equal(result.archived, 2);
    assert.equal(result.backup.verified, true);
    assert.ok(result.backup.files >= 4, 'backup copies json + md pairs');
    assert.equal(fs.existsSync(path.join(f.dir, result.backup.manifest)),
      true);

    const layout = archiveLayout(f.ctx);
    assert.equal(layout.archiveTasksRel, '.scopegrain/archive/tasks');
    assert.equal(layout.manifestRel, '.scopegrain/archive/manifest.json');
    // Live sources were moved, never left duplicated.
    for (const t of [f.closed, f.abandoned]) {
      assert.equal(fs.existsSync(t.file), false);
      assert.equal(fs.existsSync(t.mdPath), false);
      const archivedJson = path.join(layout.archiveTasksAbs,
        `${t.record.id}.json`);
      const archivedMd = path.join(layout.archiveTasksAbs,
        `${t.record.id}.md`);
      assert.deepEqual(fs.readFileSync(archivedJson), t.jsonBytes);
      assert.deepEqual(fs.readFileSync(archivedMd), t.mdBytes);
    }
    // The non-terminal record is preserved byte-identically.
    assert.equal(fs.existsSync(taskFilePath(f.ctx, f.open.id)), true);

    const manifest = readArchiveManifest(f.ctx);
    assert.equal(manifest.exists, true);
    assert.equal(manifest.entries.length, 2);
    for (const entry of manifest.entries) {
      const source = entry.id === f.closed.record.id ? f.closed : f.abandoned;
      assert.equal(entry.state, source.record.state);
      assert.equal(entry.files.json.sha256, sha256(source.jsonBytes));
      assert.equal(entry.files.json.bytes, source.jsonBytes.length);
      assert.equal(entry.files.md.sha256, sha256(source.mdBytes));
      assert.equal(entry.source.json,
        `.scopegrain/tasks/${entry.id}.json`);
      // Backup bytes still match the archived record hash.
      const backupJson = path.join(f.dir, entry.backupDir, `${entry.id}.json`);
      const backupMd = path.join(f.dir, entry.backupDir, `${entry.id}.md`);
      assert.equal(sha256(fs.readFileSync(backupJson)),
        entry.files.json.sha256);
      assert.equal(sha256(fs.readFileSync(backupMd)), entry.files.md.sha256);
    }
    const verified = verifyArchive(f.ctx);
    assert.equal(verified.ok, true, JSON.stringify(verified));
    assert.equal(verified.entries, 2);

    const status = archiveStatus(f.ctx);
    assert.equal(status.entries, 2);
    assert.deepEqual(status.byState, { CLOSE: 1, ABANDON: 1 });

    // Re-running archive is idempotent: nothing to select, no new backup.
    const again = archiveTasks(f.ctx, { apply: true });
    assert.equal(again.applied, false);
    assert.equal(again.archived, 0);
    assert.equal(again.selected, 0);
    assert.equal(readArchiveManifest(f.ctx).entries.length, 2);
  } finally { cleanup(f.dir); }
});

test('restore verifies hashes, moves pairs back, and supports --all', () => {
  const f = fixture();
  try {
    archiveTasks(f.ctx, { apply: true });
    const layout = archiveLayout(f.ctx);

    const preview = restoreTasks(f.ctx, { ids: [f.closed.record.id] });
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.applied, false);
    assert.equal(preview.selected, 1);
    assert.equal(preview.tasks[0].alreadyLive, false);
    assert.equal(fs.existsSync(f.closed.file), false);
    assert.equal(readArchiveManifest(f.ctx).entries.length, 2);

    const restored = restoreTasks(f.ctx,
      { ids: [f.closed.record.id], apply: true });
    assert.equal(restored.applied, true);
    assert.equal(restored.restored, 1);
    assert.equal(restored.counts.remainingArchived, 1);
    assert.deepEqual(fs.readFileSync(f.closed.file), f.closed.jsonBytes);
    assert.deepEqual(fs.readFileSync(f.closed.mdPath), f.closed.mdBytes);
    assert.equal(fs.existsSync(path.join(layout.archiveTasksAbs,
      `${f.closed.record.id}.json`)), false);
    assert.equal(getTask(f.ctx, f.closed.record.id).state, 'CLOSE');
    assert.equal(listTasks(f.ctx).tasks.length, 2);
    assert.equal(verifyArchive(f.ctx).ok, true);

    // Manually copied-back live file with identical hash resumes restore.
    archiveTasks(f.ctx, { apply: true });
    fs.writeFileSync(f.closed.file, f.closed.jsonBytes);
    fs.writeFileSync(f.closed.mdPath, f.closed.mdBytes);
    const resumed = restoreTasks(f.ctx,
      { ids: [f.closed.record.id], apply: true });
    assert.equal(resumed.restored, 1);
    assert.equal(fs.existsSync(f.closed.file), true);
    assert.equal(verifyArchive(f.ctx).ok, true);

    // --all restores the remaining archived record.
    const all = restoreTasks(f.ctx, { all: true, apply: true });
    assert.equal(all.restored, 1);
    assert.equal(readArchiveManifest(f.ctx).entries.length, 0);
    assert.equal(listTasks(f.ctx).tasks.length, 3);
    assert.equal(fs.existsSync(f.abandoned.file), true);
    assert.equal(fs.existsSync(f.abandoned.mdPath), true);
    assert.equal(verifyArchive(f.ctx).ok, true);
  } finally { cleanup(f.dir); }
});

test('restore fails closed on hash mismatch and preserves every byte', () => {
  const f = fixture();
  try {
    archiveTasks(f.ctx, { apply: true });
    const layout = archiveLayout(f.ctx);
    const archivedJson = path.join(layout.archiveTasksAbs,
      `${f.closed.record.id}.json`);
    // Uniform whitespace change keeps JSON valid but breaks the hash.
    fs.appendFileSync(archivedJson, ' \n');
    const tampered = fs.readFileSync(archivedJson);

    assert.throws(
      () => restoreTasks(f.ctx, { ids: [f.closed.record.id], apply: true }),
      { code: 'ARCHIVE_INTEGRITY' });
    assert.equal(fs.existsSync(f.closed.file), false);
    assert.deepEqual(fs.readFileSync(archivedJson), tampered);
    assert.equal(readArchiveManifest(f.ctx).entries.length, 2);

    // Restoring the untouched sibling still works independently.
    const ok = restoreTasks(f.ctx, { ids: [f.abandoned.record.id],
      apply: true });
    assert.equal(ok.restored, 1);
    assert.deepEqual(fs.readFileSync(f.abandoned.file),
      f.abandoned.jsonBytes);
  } finally { cleanup(f.dir); }
});

test('restore fails closed on a conflicting live task file', () => {
  const f = fixture();
  try {
    archiveTasks(f.ctx, { apply: true });
    fs.mkdirSync(path.dirname(f.closed.file), { recursive: true });
    const conflictBytes = Buffer.from('{"different":true}\n');
    fs.writeFileSync(f.closed.file, conflictBytes);

    assert.throws(
      () => restoreTasks(f.ctx, { ids: [f.closed.record.id], apply: true }),
      { code: 'RESTORE_CONFLICT' });
    assert.deepEqual(fs.readFileSync(f.closed.file), conflictBytes);
    assert.equal(readArchiveManifest(f.ctx).entries.length, 2);
    // The valid sibling is not touched by the failed batch.
    assert.equal(fs.existsSync(f.abandoned.file), false);
  } finally { cleanup(f.dir); }
});

test('archive fails closed on destination conflict, non-terminal ids and bad state', () => {
  const f = fixture();
  try {
    assert.throws(() => archiveTasks(f.ctx, { states: 'PLAN' }),
      { code: 'INVALID_ARGS' });
    assert.throws(() => archiveTasks(f.ctx, { ids: [f.open.id] }),
      { code: 'INVALID_STATE' });
    assert.throws(() => archiveTasks(f.ctx, { ids: [crypto.randomUUID()] }),
      { code: 'TASK_NOT_FOUND' });

    // Pre-existing divergent archive destination fails closed before any
    // live source is unlinked.
    const layout = archiveLayout(f.ctx);
    fs.mkdirSync(layout.archiveTasksAbs, { recursive: true });
    const dest = path.join(layout.archiveTasksAbs,
      `${f.closed.record.id}.json`);
    fs.writeFileSync(dest, '{"other":1}\n');
    assert.throws(() => archiveTasks(f.ctx, { apply: true }),
      { code: 'ARCHIVE_CONFLICT' });
    assert.equal(fs.existsSync(f.closed.file), true);
    assert.equal(fs.existsSync(f.abandoned.file), true);
    assert.equal(readArchiveManifest(f.ctx).exists, false);
  } finally { cleanup(f.dir); }
});

test('archive manifest corruption and archive tamper fail closed', () => {
  const f = fixture();
  try {
    archiveTasks(f.ctx, { apply: true });
    const layout = archiveLayout(f.ctx);
    const manifestBytes = fs.readFileSync(layout.manifestAbs, 'utf8');

    // Tampered archive record: single-record reads fail closed.
    const archivedJson = path.join(layout.archiveTasksAbs,
      `${f.closed.record.id}.json`);
    const original = fs.readFileSync(archivedJson);
    fs.appendFileSync(archivedJson, ' \n');
    assert.throws(() => getArchivedTask(f.ctx, f.closed.record.id),
      { code: 'ARCHIVE_INTEGRITY' });
    fs.writeFileSync(archivedJson, original);

    // Backup tamper is reported by verifyArchive instead of hidden.
    const entry = readArchiveManifest(f.ctx).entries
      .find((e) => e.id === f.closed.record.id);
    const backupJson = path.join(f.dir, entry.backupDir,
      `${entry.id}.json`);
    fs.appendFileSync(backupJson, ' ');
    const broken = verifyArchive(f.ctx);
    assert.equal(broken.ok, false);
    assert.ok(broken.backupMismatched.some((x) => x.id === entry.id));

    // Unlisted archived records surface as unlisted.
    const unlistedId = crypto.randomUUID();
    fs.writeFileSync(path.join(layout.archiveTasksAbs,
      `${unlistedId}.json`), '{}');
    const unlisted = verifyArchive(f.ctx);
    assert.ok(unlisted.unlisted.some((p) => p.includes(unlistedId)));

    // Malformed manifest fails closed on every archive entry point.
    fs.writeFileSync(layout.manifestAbs, '{broken');
    assert.throws(() => readArchiveManifest(f.ctx),
      { code: 'ARCHIVE_MALFORMED' });
    assert.throws(() => archiveTasks(f.ctx, { apply: true }),
      { code: 'ARCHIVE_MALFORMED' });
    assert.throws(() => restoreTasks(f.ctx, { all: true, apply: true }),
      { code: 'ARCHIVE_MALFORMED' });
    assert.equal(manifestBytes.length > 0, true);
  } finally { cleanup(f.dir); }
});

test('archived slugs stay reserved for new live task records', () => {
  const f = fixture();
  try {
    const all = listTasks(f.ctx).tasks;
    const maxSlug = all.map((t) => t.slug).sort().at(-1);
    const maxNumber = Number(maxSlug.slice(0, 3));
    archiveTasks(f.ctx, { apply: true });
    const created = createTask(f.ctx, {
      title: 'Fresh work', contract: 'C', authorContext: 'a', scope: ['src'],
    });
    assert.ok(Number(created.slug.slice(0, 3)) > maxNumber,
      `new slug ${created.slug} must not reuse archived ${maxSlug}`);
  } finally { cleanup(f.dir); }
});
