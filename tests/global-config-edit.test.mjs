// SPDX-License-Identifier: Apache-2.0
// Governed global user-config editing (f3-global-settings): closed field
// catalog, real user-config validators, preview-then-CAS writes with a
// verified lock/backup/atomic rename, and the invariant that workspace
// configs are never read or overwritten by this channel.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { KNOWN_HOSTS, createConfig } from '../src/core/config.mjs';
import {
  GLOBAL_CONFIG_EDIT_FIELDS, applyGlobalConfigEdit, globalConfigEditCatalog,
  prepareGlobalConfigEdit,
} from '../src/core/global-config-edit.mjs';
import { loadUserConfig, resolveUserConfigPath, validateUserConfig }
  from '../src/core/user-config.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeJson,
} from './helpers.mjs';

const SHA256_EMPTY = crypto.createHash('sha256')
  .update(Buffer.alloc(0)).digest('hex');
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

function userFixture(initial = null) {
  const root = makeTempDir('global-config-edit');
  const cfgAbs = path.join(root, 'scopegrain', 'config.json');
  const env = { SCOPEGRAIN_USER_CONFIG: cfgAbs };
  if (initial !== null) writeJson(root, 'scopegrain/config.json', initial);
  return {
    root,
    cfgAbs,
    env,
    backupDir: path.join(root, 'backups'),
    read: () => (fs.existsSync(cfgAbs) ? fs.readFileSync(cfgAbs) : null),
    json: () => JSON.parse(fs.readFileSync(cfgAbs, 'utf8')),
    project: (() => {
      const proj = path.join(root, 'project');
      fs.mkdirSync(proj, { recursive: true });
      writeJson(proj, '.scopegrain/config.json',
        createConfig(proj, VALID_ANSWERS, {}));
      return proj;
    })(),
    projectConfigAbs: path.join(root, 'project', '.scopegrain', 'config.json'),
  };
}

const fieldIds = (catalog) => catalog.fields.map((f) => f.id);

test('catalog declares the closed editable set and its exclusions', () => {
  const f = userFixture();
  const cat = globalConfigEditCatalog(f.env);
  assert.equal(cat.available, true);
  assert.equal(cat.path, f.cfgAbs);
  assert.equal(cat.source, 'env');
  assert.equal(cat.exists, false);
  assert.equal(cat.digest, SHA256_EMPTY);
  assert.deepEqual(fieldIds(cat),
    ['locale', 'hosts', 'methodology', 'preferences.style',
      'preferences.model']);
  assert.deepEqual(GLOBAL_CONFIG_EDIT_FIELDS.map((x) => x.id),
    fieldIds(cat));
  assert.deepEqual(cat.fields.find((x) => x.id === 'locale').options,
    ['es', 'en']);
  assert.deepEqual(cat.fields.find((x) => x.id === 'hosts').options,
    KNOWN_HOSTS);
  assert.ok(cat.fields.find((x) => x.id === 'methodology')
    .options.includes('manual'));
  // Unset values are explicit empties/nulls - never invented defaults.
  assert.equal(cat.fields.find((x) => x.id === 'locale').value, null);
  assert.deepEqual(cat.fields.find((x) => x.id === 'hosts').value, []);
  assert.equal(cat.fields.find((x) => x.id === 'preferences.style').value,
    null);
  for (const id of ['versioning', 'analytics.projects', 'schemaVersion']) {
    assert.ok(cat.excluded.some((x) => x.id === id), `excluded ${id}`);
    assert.ok(!fieldIds(cat).includes(id), `${id} is not editable`);
  }
  // No dangerous key is ever offered as an editable field.
  for (const forbidden of ['schemaVersion', 'versioning', 'analytics',
    'verification', 'approvals', 'journal', 'catalog', 'personal', 'paths',
    'hosts.integrations']) {
    assert.ok(!fieldIds(cat).includes(forbidden), forbidden);
  }
  cleanup(f.root);
});

test('preview validates against the real user-config contract and writes nothing', () => {
  const f = userFixture({
    schemaVersion: 1, locale: 'es', hosts: ['devin'],
    preferences: { style: 'concise' },
  });
  const before = f.read();
  const preview = prepareGlobalConfigEdit(
    { field: 'locale', value: 'en' }, { env: f.env });
  assert.equal(preview.mode, 'dry-run');
  assert.equal(preview.path, f.cfgAbs);
  assert.equal(preview.field, 'locale');
  assert.equal(preview.current, 'es');
  assert.equal(preview.proposed, 'en');
  assert.equal(preview.value, 'en');
  assert.equal(preview.changed, true);
  assert.equal(preview.digest, sha256(before));
  // The file is untouched and the workspace config is never involved.
  assert.deepEqual(f.read(), before);
  const cat = globalConfigEditCatalog(f.env);
  assert.equal(cat.fields.find((x) => x.id === 'locale').value, 'es');
  assert.equal(cat.fields.find((x) => x.id === 'hosts').value[0], 'devin');
  assert.equal(cat.fields.find((x) => x.id === 'preferences.style').value,
    'concise');
  cleanup(f.root);
});

test('missing global config previews against the empty digest and creates on apply', () => {
  const f = userFixture();
  const projectBefore = fs.readFileSync(f.projectConfigAbs);
  const preview = prepareGlobalConfigEdit(
    { field: 'locale', value: 'es' }, { env: f.env });
  assert.equal(preview.digest, SHA256_EMPTY);
  assert.equal(preview.current, null);
  assert.equal(preview.proposed, 'es');
  assert.equal(preview.changed, true);
  assert.equal(f.read(), null);
  assert.equal(fs.existsSync(f.root + path.sep + 'scopegrain'), false);
  const applied = applyGlobalConfigEdit({
    field: 'locale', value: 'es', expectedDigest: preview.digest,
  }, { env: f.env, backupDir: f.backupDir, backupBase: f.root });
  assert.equal(applied.mode, 'applied');
  assert.equal(applied.changed, true);
  assert.equal(applied.previous, null);
  assert.equal(applied.current, 'es');
  assert.equal(applied.backup, null);
  assert.equal(applied.digest, sha256(f.read()));
  assert.deepEqual(f.json(), { schemaVersion: 1, locale: 'es' });
  assert.equal(loadUserConfig({ env: f.env }).config.locale, 'es');
  assert.deepEqual(fs.readFileSync(f.projectConfigAbs), projectBefore);
  cleanup(f.root);
});

test('apply is CAS-checked, backs up the previous bytes and never touches workspaces', () => {
  const f = userFixture({
    schemaVersion: 1, locale: 'es', hosts: ['devin'],
  });
  const before = f.read();
  const projectBefore = fs.readFileSync(f.projectConfigAbs);
  const preview = prepareGlobalConfigEdit(
    { field: 'hosts', value: ['devin', 'opencode'] }, { env: f.env });
  // Stale digest conflicts and writes nothing.
  assert.throws(
    () => applyGlobalConfigEdit({
      field: 'hosts', value: ['devin', 'opencode'],
      expectedDigest: '0'.repeat(64),
    }, { env: f.env, backupDir: f.backupDir, backupBase: f.root }),
    (e) => e.code === 'WRITE_CONFLICT');
  assert.deepEqual(f.read(), before);
  const applied = applyGlobalConfigEdit({
    field: 'hosts', value: ['devin', 'opencode'],
    expectedDigest: preview.digest,
  }, { env: f.env, backupDir: f.backupDir, backupBase: f.root });
  assert.equal(applied.changed, true);
  assert.deepEqual(applied.previous, ['devin']);
  assert.deepEqual(applied.current, ['devin', 'opencode']);
  assert.equal(applied.digest, sha256(f.read()));
  assert.ok(typeof applied.backup === 'string' && applied.backup !== '');
  const backupAbs = path.join(f.root, ...applied.backup.split('/'));
  assert.deepEqual(fs.readFileSync(backupAbs), before);
  assert.deepEqual(f.json(), {
    schemaVersion: 1, locale: 'es', hosts: ['devin', 'opencode'],
  });
  // Replaying the old digest now conflicts too.
  assert.throws(
    () => applyGlobalConfigEdit({
      field: 'hosts', value: ['devin'], expectedDigest: preview.digest,
    }, { env: f.env, backupDir: f.backupDir, backupBase: f.root }),
    (e) => e.code === 'WRITE_CONFLICT');
  // Workspace config bytes are byte-identical.
  assert.deepEqual(fs.readFileSync(f.projectConfigAbs), projectBefore);
  cleanup(f.root);
});

test('unchanged apply is a no-op with no backup and the same digest', () => {
  const f = userFixture({
    schemaVersion: 1, locale: 'es', preferences: { style: 'short' },
  });
  const before = f.read();
  const preview = prepareGlobalConfigEdit(
    { field: 'preferences.style', value: 'short' }, { env: f.env });
  assert.equal(preview.changed, false);
  const applied = applyGlobalConfigEdit({
    field: 'preferences.style', value: 'short',
    expectedDigest: preview.digest,
  }, { env: f.env, backupDir: f.backupDir, backupBase: f.root });
  assert.equal(applied.changed, false);
  assert.equal(applied.backup, null);
  assert.equal(applied.digest, sha256(before));
  assert.deepEqual(f.read(), before);
  assert.equal(fs.existsSync(f.backupDir), false);
  cleanup(f.root);
});

test('out-of-catalog fields and invalid values fail typed and write nothing', () => {
  const f = userFixture({ schemaVersion: 1, locale: 'es' });
  const before = f.read();
  const cases = [
    [{ field: 'versioning', value: 'x' }, 'INVALID_FIELD'],
    [{ field: 'analytics.projects', value: [] }, 'INVALID_FIELD'],
    [{ field: 'schemaVersion', value: '1' }, 'INVALID_FIELD'],
    [{ field: 'hosts.integrations', value: 'x' }, 'INVALID_FIELD'],
    [{ field: 'locale', value: 'fr' }, 'INVALID_VALUE'],
    [{ field: 'locale', value: 7 }, 'INVALID_VALUE'],
    [{ field: 'methodology', value: 'bogus' }, 'INVALID_METHODOLOGY_MODE'],
    [{ field: 'hosts', value: [] }, 'INVALID_VALUE'],
    [{ field: 'hosts', value: ['devin', 'devin'] }, 'INVALID_VALUE'],
    [{ field: 'hosts', value: ['ghost'] }, 'INVALID_VALUE'],
    [{ field: 'hosts', value: 'devin' }, 'INVALID_VALUE'],
    [{ field: 'preferences.style', value: '' }, 'INVALID_VALUE'],
    [{ field: 'preferences.model', value: '   ' }, 'INVALID_VALUE'],
    [{ field: 'preferences.model', value: ['x'] }, 'INVALID_VALUE'],
  ];
  for (const [input, code] of cases) {
    assert.throws(() => prepareGlobalConfigEdit(input, { env: f.env }),
      (e) => e.code === code, JSON.stringify(input));
    assert.throws(() => applyGlobalConfigEdit({
      ...input, expectedDigest: sha256(before),
    }, { env: f.env }), (e) => e.code === code, JSON.stringify(input));
  }
  assert.throws(() => applyGlobalConfigEdit({
    field: 'locale', value: 'en', expectedDigest: 'not-a-digest',
  }, { env: f.env }), (e) => e.code === 'INVALID_VALUE');
  assert.deepEqual(f.read(), before);
  cleanup(f.root);
});

test('a disabled or malformed user config fails closed', () => {
  const disabled = { SCOPEGRAIN_USER_CONFIG: 'none' };
  const cat = globalConfigEditCatalog(disabled);
  assert.equal(cat.available, false);
  assert.equal(cat.path, null);
  assert.equal(cat.source, 'disabled');
  assert.equal(cat.digest, null);
  assert.throws(() => prepareGlobalConfigEdit(
    { field: 'locale', value: 'en' }, { env: disabled }),
  (e) => e.code === 'USER_CONFIG_DISABLED');
  assert.throws(() => applyGlobalConfigEdit({
    field: 'locale', value: 'en', expectedDigest: SHA256_EMPTY,
  }, { env: disabled }), (e) => e.code === 'USER_CONFIG_DISABLED');

  const f = userFixture();
  // Write a malformed JSON file at the configured path.
  fs.mkdirSync(path.dirname(f.cfgAbs), { recursive: true });
  fs.writeFileSync(f.cfgAbs, '{broken');
  assert.throws(() => globalConfigEditCatalog(f.env),
    (e) => e.code === 'USER_CONFIG_MALFORMED');
  assert.throws(() => prepareGlobalConfigEdit(
    { field: 'locale', value: 'en' }, { env: f.env }),
  (e) => e.code === 'USER_CONFIG_MALFORMED');
  assert.equal(fs.readFileSync(f.cfgAbs, 'utf8'), '{broken');
  cleanup(f.root);
});

test('resolveUserConfigPath precedence (env > XDG > default) feeds the catalog', () => {
  const root = makeTempDir('global-config-edit-resolve');
  const envPath = path.join(root, 'explicit.json');
  const xdgPath = path.join(root, 'scopegrain', 'config.json');
  const r1 = resolveUserConfigPath({ SCOPEGRAIN_USER_CONFIG: envPath });
  assert.deepEqual(r1, { path: path.resolve(envPath), source: 'env' });
  const r2 = resolveUserConfigPath({ XDG_CONFIG_HOME: root });
  assert.deepEqual(r2, { path: xdgPath, source: 'xdg' });
  writeJson(root, 'scopegrain/config.json', {
    schemaVersion: 1, methodology: 'organic-sdd',
  });
  const cat = globalConfigEditCatalog({ XDG_CONFIG_HOME: root });
  assert.equal(cat.source, 'xdg');
  assert.equal(cat.exists, true);
  assert.equal(cat.path, xdgPath);
  assert.equal(cat.fields.find((x) => x.id === 'methodology').value,
    'organic-sdd');
  cleanup(root);
});

test('written config validates with the shared validator', () => {
  const f = userFixture();
  const preview = prepareGlobalConfigEdit({
    field: 'preferences.model', value: 'opencode/glm',
  }, { env: f.env });
  applyGlobalConfigEdit({
    field: 'preferences.model', value: 'opencode/glm',
    expectedDigest: preview.digest,
  }, { env: f.env });
  const loaded = loadUserConfig({ env: f.env });
  assert.equal(loaded.exists, true);
  assert.deepEqual(validateUserConfig(f.json()).preferences,
    { model: 'opencode/glm' });
  assert.equal(loaded.config.preferences.model, 'opencode/glm');
  cleanup(f.root);
});
