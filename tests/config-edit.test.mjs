// SPDX-License-Identifier: Apache-2.0
// Governed project-config edits (f3-project-settings): the closed field
// catalog, validation through the real config contract, CAS by digest,
// backup and atomic write. Nothing outside the catalog ever writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  CONFIG_EDIT_EXCLUDED,
  CONFIG_EDIT_FIELDS,
  applyConfigEdit,
  configEditCatalog,
  prepareConfigEdit,
} from '../src/core/config-edit.mjs';
import {
  ALL_PATH_KEYS,
  PATH_KEYS,
  loadConfig,
} from '../src/core/config.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from '../src/core/locks.mjs';
import { cleanup, bootstrappedMiniCtx, trySymlink } from './helpers.mjs';

const CONFIG_REL = '.scopegrain/config.json';
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

function fixture() {
  const { dir, ctx } = bootstrappedMiniCtx();
  const configAbs = path.join(dir, ...CONFIG_REL.split('/'));
  const bytes = () => fs.readFileSync(configAbs);
  const json = () => JSON.parse(bytes().toString('utf8'));
  return { dir, ctx, configAbs, bytes, json };
}

test('the editable catalog is closed and the dangerous fields are declared', () => {
  const ids = CONFIG_EDIT_FIELDS.map((f) => f.id);
  assert.deepEqual(ids, [
    'locale', 'intake.mode',
    ...ALL_PATH_KEYS.map((k) => `paths.${k}`),
  ]);
  // Every original required key is represented; nothing else is.
  for (const key of PATH_KEYS) assert.ok(ids.includes(`paths.${key}`));
  const locale = CONFIG_EDIT_FIELDS.find((f) => f.id === 'locale');
  assert.deepEqual(locale.options, ['es', 'en']);
  const intake = CONFIG_EDIT_FIELDS.find((f) => f.id === 'intake.mode');
  assert.deepEqual(intake.options, ['off', 'capture', 'suggest', 'auto']);

  const excluded = CONFIG_EDIT_EXCLUDED.map((e) => e.id);
  for (const id of ['hosts', 'versioning', 'workspace', 'journal/integrity',
    'schemaVersion', 'catalog.selection', 'verification', 'methodology']) {
    assert.ok(excluded.includes(id), `missing declared exclusion ${id}`);
  }
  for (const entry of CONFIG_EDIT_EXCLUDED) {
    assert.equal(typeof entry.reason, 'string');
    assert.ok(entry.reason.length > 0);
  }
});

test('catalog reports current effective values and the file digest', () => {
  const f = fixture();
  try {
    const cat = configEditCatalog(f.ctx);
    assert.equal(cat.path, CONFIG_REL);
    assert.equal(cat.digest, sha256(f.bytes()));
    const byId = new Map(cat.fields.map((x) => [x.id, x]));
    assert.equal(byId.get('locale').value, 'es');
    // intake is absent in the fixture: the authored default is reported.
    assert.equal(byId.get('intake.mode').value, 'off');
    assert.equal(byId.get('paths.tasks').value, '.scopegrain/tasks');
    // Optional f2-folder keys are reported with their policy proposal.
    assert.ok(byId.has('paths.scratch'));
    // No lock or backup is created by a read.
    assert.equal(fs.existsSync(`${f.configAbs}.lock`), false);
    assert.equal(fs.existsSync(path.join(f.dir, '.scopegrain/state/config-backups')), false);
  } finally {
    cleanup(f.dir);
  }
});

test('prepare is a dry run: validates, reports current -> proposed, writes nothing', () => {
  const f = fixture();
  try {
    const before = f.bytes();
    const preview = prepareConfigEdit(f.ctx, { field: 'locale', value: 'en' });
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.field, 'locale');
    assert.equal(preview.current, 'es');
    assert.equal(preview.proposed, 'en');
    assert.equal(preview.changed, true);
    assert.match(preview.digest, /^[0-9a-f]{64}$/);
    assert.equal(preview.digest, sha256(before));
    assert.deepEqual(f.bytes(), before, 'preview must not touch the file');
    const intake = prepareConfigEdit(f.ctx, { field: 'intake.mode', value: 'auto' });
    assert.equal(intake.current, 'off');
    assert.equal(intake.proposed, 'auto');
    assert.deepEqual(f.bytes(), before);
    const p = prepareConfigEdit(f.ctx, { field: 'paths.tasks', value: 'work/tasks' });
    assert.equal(p.current, '.scopegrain/tasks');
    assert.equal(p.proposed, 'work/tasks');
    assert.deepEqual(f.bytes(), before);
  } finally {
    cleanup(f.dir);
  }
});

test('invalid fields and values fail typed without writing', () => {
  const f = fixture();
  try {
    const before = f.bytes();
    for (const field of ['hosts', 'versioning', 'catalog.selection',
      'schemaVersion', 'project.name', 'nope']) {
      assert.throws(() => prepareConfigEdit(f.ctx, { field, value: 'x' }),
        (e) => e.code === 'INVALID_FIELD', field);
    }
    assert.throws(() => prepareConfigEdit(f.ctx, { field: 'locale', value: 'fr' }),
      (e) => e.code === 'INVALID_LOCALE');
    assert.throws(() => prepareConfigEdit(f.ctx, { field: 'intake.mode', value: 'sometime' }),
      (e) => e.code === 'INVALID_VALUE');
    assert.throws(() => prepareConfigEdit(f.ctx, { field: 'locale', value: 42 }),
      (e) => e.code === 'INVALID_VALUE');
    assert.throws(() => prepareConfigEdit(f.ctx, { field: 'paths.tasks', value: '/abs/tasks' }),
      (e) => e.code === 'INVALID_PATH');
    assert.throws(() => prepareConfigEdit(f.ctx, { field: 'paths.tasks', value: '.git/tasks' }),
      (e) => e.code === 'RESERVED_PATH');
    // Overlap with another declared path is the existing PATH_OVERLAP rule.
    assert.throws(
      () => prepareConfigEdit(f.ctx, { field: 'paths.tasks', value: '.scopegrain/plans' }),
      (e) => e.code === 'PATH_OVERLAP');
    assert.deepEqual(f.bytes(), before);
  } finally {
    cleanup(f.dir);
  }
});

test('apply writes with CAS, backs up the previous bytes and is loadable', () => {
  const f = fixture();
  try {
    const before = f.bytes();
    const preview = prepareConfigEdit(f.ctx, { field: 'locale', value: 'en' });
    const res = applyConfigEdit(f.ctx, {
      field: 'locale', value: 'en', expectedDigest: preview.digest,
    });
    assert.equal(res.mode, 'applied');
    assert.equal(res.changed, true);
    assert.equal(res.previous, 'es');
    assert.equal(res.current, 'en');
    assert.equal(res.digest, sha256(f.bytes()));
    assert.notEqual(res.digest, preview.digest);
    assert.equal(f.json().locale, 'en');
    // Backup: declared location, previous bytes, never overwritten.
    assert.equal(typeof res.backup, 'string');
    const backupAbs = path.join(f.dir, ...res.backup.split('/'));
    assert.deepEqual(fs.readFileSync(backupAbs), before);
    // The written file is a valid config for the normal loader.
    assert.equal(loadConfig(f.dir, CONFIG_REL).config.locale, 'en');
    // No lock is left behind.
    assert.equal(fs.existsSync(`${f.configAbs}.lock`), false);
  } finally {
    cleanup(f.dir);
  }
});

test('a stale digest is a conflict and writes nothing', () => {
  const f = fixture();
  try {
    const before = f.bytes();
    const stale = sha256('something else');
    assert.throws(() => applyConfigEdit(f.ctx, {
      field: 'locale', value: 'en', expectedDigest: stale,
    }), (e) => e.code === 'WRITE_CONFLICT');
    assert.deepEqual(f.bytes(), before);
    // Two previews race: the second apply after the first write conflicts.
    const first = prepareConfigEdit(f.ctx, { field: 'locale', value: 'en' });
    const second = prepareConfigEdit(f.ctx, { field: 'intake.mode', value: 'auto' });
    applyConfigEdit(f.ctx, {
      field: 'locale', value: 'en', expectedDigest: first.digest,
    });
    assert.throws(() => applyConfigEdit(f.ctx, {
      field: 'intake.mode', value: 'auto', expectedDigest: second.digest,
    }), (e) => e.code === 'WRITE_CONFLICT');
    assert.equal(f.json().locale, 'en');
    assert.equal(f.json().intake, undefined);
    // Missing/invalid digest never reaches the file.
    assert.throws(() => applyConfigEdit(f.ctx, {
      field: 'locale', value: 'es',
    }), (e) => e.code === 'INVALID_VALUE');
  } finally {
    cleanup(f.dir);
  }
});

test('intake and path edits apply and are re-validated together', () => {
  const f = fixture();
  try {
    const p1 = prepareConfigEdit(f.ctx, { field: 'intake.mode', value: 'capture' });
    applyConfigEdit(f.ctx, {
      field: 'intake.mode', value: 'capture', expectedDigest: p1.digest });
    assert.deepEqual(f.json().intake, { mode: 'capture' });
    const p2 = prepareConfigEdit(f.ctx, { field: 'paths.tasks', value: 'work/tasks' });
    const res = applyConfigEdit(f.ctx, {
      field: 'paths.tasks', value: 'work/tasks', expectedDigest: p2.digest });
    assert.equal(res.changed, true);
    assert.equal(f.json().paths.tasks, 'work/tasks');
    assert.equal(loadConfig(f.dir, CONFIG_REL).config.paths.tasks, 'work/tasks');
    // Backslashes are canonicalized by the same destination rule.
    const p3 = prepareConfigEdit(f.ctx, { field: 'paths.plans', value: 'work\\plans' });
    assert.equal(p3.proposed, 'work/plans');
  } finally {
    cleanup(f.dir);
  }
});

test('a no-op edit reports changed:false and rewrites nothing', () => {
  const f = fixture();
  try {
    const preview = prepareConfigEdit(f.ctx, { field: 'locale', value: 'es' });
    assert.equal(preview.changed, false);
    const before = f.bytes();
    const res = applyConfigEdit(f.ctx, {
      field: 'locale', value: 'es', expectedDigest: preview.digest,
    });
    assert.equal(res.mode, 'applied');
    assert.equal(res.changed, false);
    assert.equal(res.backup, null);
    assert.equal(res.digest, preview.digest);
    assert.deepEqual(f.bytes(), before);
    assert.equal(fs.existsSync(path.join(f.dir, '.scopegrain/state/config-backups')), false);
  } finally {
    cleanup(f.dir);
  }
});

test('malformed or invalid config files are never touched', () => {
  const f = fixture();
  try {
    const original = f.json();
    fs.writeFileSync(f.configAbs, '{not json');
    assert.throws(() => prepareConfigEdit(f.ctx, { field: 'locale', value: 'en' }),
      (e) => e.code === 'MALFORMED_JSON');
    assert.throws(() => configEditCatalog(f.ctx),
      (e) => e.code === 'MALFORMED_JSON');
    assert.equal(fs.readFileSync(f.configAbs, 'utf8'), '{not json');

    const invalid = { ...original, locale: 'fr' };
    fs.writeFileSync(f.configAbs, JSON.stringify(invalid));
    assert.throws(() => prepareConfigEdit(f.ctx, { field: 'locale', value: 'en' }),
      (e) => e.code === 'INVALID_LOCALE');
    assert.deepEqual(f.json(), invalid);
  } finally {
    cleanup(f.dir);
  }
});

test('a symlinked config is rejected', (t) => {
  const f = fixture();
  try {
    const target = path.join(f.dir, 'real-config.json');
    fs.renameSync(f.configAbs, target);
    if (!trySymlink(target, f.configAbs, 'file')) {
      t.skip('cannot create a file symlink on this platform');
      return;
    }
    assert.throws(() => configEditCatalog(f.ctx),
      (e) => e.code === 'SYMLINK_REJECTED');
  } finally {
    cleanup(f.dir);
  }
});

test('a held lock blocks the write with a typed conflict', () => {
  const f = fixture();
  try {
    const lock = acquireVerifiedLock(`${f.configAbs}.lock`, 'CONFIG_CONFLICT',
      'held by the test');
    try {
      const preview = prepareConfigEdit(f.ctx, { field: 'locale', value: 'en' });
      const before = f.bytes();
      assert.throws(() => applyConfigEdit(f.ctx, {
        field: 'locale', value: 'en', expectedDigest: preview.digest,
      }), (e) => e.code === 'CONFIG_CONFLICT');
      assert.deepEqual(f.bytes(), before);
    } finally {
      releaseVerifiedLock(lock);
    }
  } finally {
    cleanup(f.dir);
  }
});
