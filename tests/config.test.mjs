// SPDX-License-Identifier: Apache-2.0
// Config validation cases (implementation contract case 7).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createConfig, loadConfig, validateAnswers, validateArtifactPaths,
  validateHosts,
} from '../src/core/config.mjs';
import { prepareInit } from '../src/core/bootstrap.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeFile, writeJson,
} from './helpers.mjs';

function answersWith(patch) {
  return { ...VALID_ANSWERS, ...patch, paths: { ...VALID_ANSWERS.paths, ...(patch.paths || {}) } };
}

test('answers validation: strict keys, locale, hosts', () => {
  assert.throws(() => validateAnswers({ ...VALID_ANSWERS, extra: 1 }),
    (e) => e.code === 'UNKNOWN_KEY');
  assert.throws(() => validateAnswers(answersWith({ locale: 'fr' })),
    (e) => e.code === 'INVALID_LOCALE');
  // Task 283 (F22): an empty hosts array is VALID — it declares a
  // project without an agent surface, persisted verbatim as []. Only a
  // non-array is invalid; duplicates and unknown hosts still fail.
  assert.deepEqual(validateHosts([]), []);
  assert.deepEqual(validateAnswers(answersWith({ hosts: [] })).hosts, []);
  assert.throws(() => validateHosts('claude'),
    (e) => e.code === 'INVALID_HOSTS');
  assert.throws(() => validateAnswers(answersWith({ hosts: ['claude', 'claude'] })),
    (e) => e.code === 'INVALID_HOSTS');
  assert.throws(() => validateAnswers(answersWith({ hosts: ['gpt'] })),
    (e) => e.code === 'UNKNOWN_HOST');
  assert.throws(() => validateAnswers(answersWith({ name: '  ' })),
    (e) => e.code === 'INVALID_VALUE');
  const { name: _n, ...missing } = VALID_ANSWERS;
  assert.throws(() => validateAnswers(missing),
    (e) => e.code === 'INVALID_ANSWERS');
});

test('artifact paths: all seven required, safe, non-overlapping', () => {
  const withoutTasks = { ...VALID_ANSWERS.paths };
  delete withoutTasks.tasks;
  assert.throws(() => validateArtifactPaths(withoutTasks),
    (e) => e.code === 'INVALID_PATHS');
  assert.throws(
    () => validateArtifactPaths({ ...VALID_ANSWERS.paths, tasks: '../x' }),
    (e) => e.code === 'INVALID_PATH');
  assert.throws(
    () => validateArtifactPaths({
      ...VALID_ANSWERS.paths, plans: 'docs/agent', tasks: 'docs/agent/tasks',
    }),
    (e) => e.code === 'PATH_OVERLAP');
});

test('createConfig produces the contract shape', () => {
  const dir = makeTempDir('cfg');
  try {
    const config = createConfig(dir, VALID_ANSWERS, {
      fingerprint: 'abc', stacks: [{ name: 'node' }], evidence: [],
    });
    assert.equal(config.schemaVersion, 1);
    assert.equal(config.project.root, '.');
    assert.equal(config.verification.mode, 'manual');
    assert.deepEqual(config.verification.commands, []);
    assert.equal(config.discovery.fingerprint, 'abc');
  } finally { cleanup(dir); }
});

test('loadConfig validates version, types and unknown keys', () => {
  const dir = makeTempDir('cfg2');
  try {
    const good = createConfig(dir, VALID_ANSWERS, {});
    writeJson(dir, '.scopegrain/config.json', good);
    const { config, configPath } = loadConfig(dir);
    assert.equal(configPath, '.scopegrain/config.json');
    assert.equal(config.project.name, 'fixture-project');

    writeJson(dir, '.scopegrain/config.json', { ...good, schemaVersion: 2 });
    assert.throws(() => loadConfig(dir), (e) => e.code === 'CONFIG_VERSION');
    writeJson(dir, '.scopegrain/config.json', { ...good, typo: true });
    assert.throws(() => loadConfig(dir), (e) => e.code === 'UNKNOWN_KEY');
    writeJson(dir, '.scopegrain/config.json',
      { ...good, project: { name: 'x', root: '/abs' } });
    assert.throws(() => loadConfig(dir), (e) => e.code === 'INVALID_VALUE');
    writeJson(dir, '.scopegrain/config.json', { bad: '{' });
    assert.throws(() => loadConfig(dir), (e) =>
      e.code === 'UNKNOWN_KEY' || e.code === 'INVALID_ANSWERS');
    writeJson(dir, '.scopegrain/config.json', good);
  } finally { cleanup(dir); }
});

test('loadConfig rejects missing and non-file configs', () => {
  const dir = makeTempDir('cfg3');
  try {
    assert.throws(() => loadConfig(dir), (e) => e.code === 'CONFIG_NOT_FOUND');
    writeFile(dir, '.scopegrain/config.json', '{broken');
    assert.throws(() => loadConfig(dir), (e) => e.code === 'MALFORMED_JSON');
  } finally { cleanup(dir); }
});

test('intake block is optional and validates the mode enum', () => {
  const dir = makeTempDir('cfg-intake');
  try {
    const good = createConfig(dir, VALID_ANSWERS, {});
    writeJson(dir, '.scopegrain/config.json', good);
    // Absent -> safe default, never activates implicitly.
    assert.deepEqual(loadConfig(dir).config.intake, { mode: 'off' });
    for (const mode of ['off', 'capture', 'suggest', 'auto']) {
      writeJson(dir, '.scopegrain/config.json',
        { ...good, intake: { mode } });
      assert.equal(loadConfig(dir).config.intake.mode, mode);
    }
    writeJson(dir, '.scopegrain/config.json',
      { ...good, intake: { mode: 'always' } });
    assert.throws(() => loadConfig(dir), (e) => e.code === 'INVALID_VALUE');
    writeJson(dir, '.scopegrain/config.json',
      { ...good, intake: { mode: 'off', extra: true } });
    assert.throws(() => loadConfig(dir), (e) => e.code === 'UNKNOWN_KEY');
    writeJson(dir, '.scopegrain/config.json', { ...good, intake: 'auto' });
    assert.throws(() => loadConfig(dir), (e) => e.code === 'INVALID_VALUE');
    writeJson(dir, '.scopegrain/config.json',
      { ...good, intake: { other: 'off' } });
    assert.throws(() => loadConfig(dir), (e) => e.code === 'UNKNOWN_KEY');
  } finally { cleanup(dir); }
});

test('catalog selection block is optional and validated closed (750)', () => {
  const dir = makeTempDir('cfg-catalog');
  try {
    const good = createConfig(dir, VALID_ANSWERS, {});
    writeJson(dir, '.scopegrain/config.json', good);
    // Absent -> no field at all: the full governed catalog stays the default.
    assert.equal(loadConfig(dir).config.catalog, undefined);
    // Present -> normalized with an explicit empty component list.
    writeJson(dir, '.scopegrain/config.json',
      { ...good, catalog: { selection: { profile: 'minimal' } } });
    assert.deepEqual(loadConfig(dir).config.catalog,
      { selection: { profile: 'minimal', with: [] } });
    writeJson(dir, '.scopegrain/config.json',
      { ...good, catalog: { selection: {
        profile: 'minimal', with: ['capability:database', 'lang:*'] } } });
    assert.deepEqual(loadConfig(dir).config.catalog.selection.with,
      ['capability:database', 'lang:*']);
    // Answers accept the same closed shape and createConfig persists it.
    const created = createConfig(dir, { ...VALID_ANSWERS,
      catalog: { selection: { profile: 'core', with: ['domain:*'] } } }, {});
    assert.deepEqual(created.catalog,
      { selection: { profile: 'core', with: ['domain:*'] } });
    // Malformed shapes fail closed.
    const bad = [
      [{ selection: {} }, 'INVALID_VALUE'],
      [{}, 'INVALID_VALUE'],
      [{ selection: { profile: '' } }, 'INVALID_VALUE'],
      [{ selection: { profile: 'a b' } }, 'INVALID_VALUE'],
      [{ selection: { profile: 'core', with: 'capability:database' } },
        'INVALID_VALUE'],
      [{ selection: { profile: 'core', with: ['no-colon'] } },
        'INVALID_VALUE'],
      [{ selection: { profile: 'core', with: ['capability:database',
        'capability:database'] } }, 'INVALID_VALUE'],
      [{ selection: { profile: 'core' }, extra: true }, 'UNKNOWN_KEY'],
      [{ selection: { profile: 'core', extra: true } }, 'UNKNOWN_KEY'],
      [null, 'INVALID_VALUE'],
    ];
    for (const [catalog, code] of bad) {
      writeJson(dir, '.scopegrain/config.json', { ...good, catalog });
      assert.throws(() => loadConfig(dir), (e) => e.code === code,
        `catalog ${JSON.stringify(catalog)} must fail with ${code}`);
    }
  } finally { cleanup(dir); }
});

test('empty hosts persists as [] and inits a hostless plan (283)', () => {
  const dir = makeTempDir('cfg-hostless');
  try {
    const hostless = answersWith({ hosts: [] });
    const config = createConfig(dir, hostless, {});
    assert.deepEqual(config.hosts, []);

    // The init plan for a hostless project carries no host surface: no
    // root entrypoints, no per-host MCP fragments, and an activation
    // plan with no hosts or entries. Explicit 'generic' would emit all
    // of those; [] must not be silently normalized into it.
    const plan = prepareInit({
      projectRoot: dir, configRel: '.scopegrain/config.json',
      answers: hostless,
    });
    const rels = plan.files.map((f) => f.rel);
    assert.ok(!rels.includes('AGENTS.md'), rels.join(', '));
    assert.ok(!rels.includes('CLAUDE.md'), rels.join(', '));
    assert.ok(!rels.some((r) => /integrations\/[^/]+-mcp\.[^/]+$/.test(r)),
      rels.join(', '));
    const act = plan.files.find(
      (f) => f.rel.endsWith('integrations/native/activation-plan.json'));
    assert.ok(act, 'activation plan must still be generated');
    const parsed = JSON.parse(act.content.toString('utf8'));
    assert.deepEqual(parsed.hosts, {});
    assert.deepEqual(parsed.entries, []);
    assert.deepEqual(plan.nativeGateOffers, []);

    writeJson(dir, '.scopegrain/config.json', config);
    assert.deepEqual(loadConfig(dir).config.hosts, []);
  } finally { cleanup(dir); }
});
