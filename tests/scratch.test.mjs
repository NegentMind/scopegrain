// SPDX-License-Identifier: Apache-2.0
// Project scratch area (f2-scratch): a declared optional path with a fixed
// subtree, created only on apply, always gitignored, never backed up, and a
// documented cleanup convention.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import {
  DEFAULT_PATH_PROPOSALS, createConfig, validateAnswers,
  validateArtifactPaths,
} from '../src/core/config.mjs';
import {
  applyPlan, prepareInit,
} from '../src/core/bootstrap.mjs';
import { applyUpdate, prepareBackup, prepareUpdate } from '../src/core/lifecycle.mjs';
import { resolveContext } from '../src/core/context.mjs';
import {
  SCRATCH_SUBDIRS, scratchDirRels,
} from '../src/core/scratch.mjs';
import { buildVersioningFiles } from '../src/core/versioning.mjs';
import {
  ALL_VERSIONING_FALSE, DEFAULT_ANSWERS, VALID_ANSWERS,
  cleanup, exists, fakeIO, makeTempDir, trySymlink, writeJson,
} from './helpers.mjs';

const SCRATCH = '.scopegrain/workspace';

function lastJson(io) {
  return JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
}

function answersFile(dir, answers = VALID_ANSWERS) {
  const file = `${dir}-answers.json`;
  fs.writeFileSync(file, JSON.stringify(answers, null, 2));
  return file;
}

test('scratch is a declared optional path with a fixed closed layout', () => {
  assert.equal(DEFAULT_PATH_PROPOSALS.scratch, SCRATCH);
  assert.deepEqual(SCRATCH_SUBDIRS, ['tmp', 'logs', 'scripts']);
  assert.deepEqual(scratchDirRels(SCRATCH),
    ['tmp', 'logs', 'scripts'].map((s) => `${SCRATCH}/${s}`));
  // Optional on read: an answers file written before the key loads it from
  // the authored proposal.
  assert.equal(validateAnswers({ ...VALID_ANSWERS }).paths.scratch, SCRATCH);
  // A configured path is respected verbatim.
  assert.equal(validateArtifactPaths({
    ...VALID_ANSWERS.paths, scratch: 'work/scratch',
  }).scratch, 'work/scratch');
});

test('scratch path gets the same boundary and overlap validation', () => {
  for (const bad of ['../outside', '/absolute', 'C:/drive', '.git/scratch']) {
    assert.throws(
      () => validateArtifactPaths({ ...VALID_ANSWERS.paths, scratch: bad }),
      (e) => typeof e.code === 'string', bad);
  }
  // Overlap with another declared path, in either direction.
  assert.throws(() => validateArtifactPaths({
    ...VALID_ANSWERS.paths, scratch: VALID_ANSWERS.paths.plans,
  }), (e) => e.code === 'PATH_OVERLAP');
  assert.throws(() => validateArtifactPaths({
    ...VALID_ANSWERS.paths, scratch: `${VALID_ANSWERS.paths.plans}/nested`,
  }), (e) => e.code === 'PATH_OVERLAP');
});

test('init plan carries the scratch directories; a dry-run creates nothing', async () => {
  const dir = makeTempDir('scratch-dry');
  const file = answersFile(dir);
  try {
    const prepared = prepareInit({ projectRoot: dir, answers: VALID_ANSWERS });
    assert.deepEqual(prepared.directories, scratchDirRels(SCRATCH));
    const io = fakeIO();
    assert.equal(await run(
      ['init', '--project', dir, '--answers', file], io), 0);
    const out = lastJson(io);
    assert.equal(out.mode, 'dry-run');
    assert.deepEqual(out.directories, scratchDirRels(SCRATCH));
    for (const rel of scratchDirRels(SCRATCH)) {
      assert.ok(!exists(dir, rel), `${rel} must not exist after a dry-run`);
    }
  } finally { cleanup(dir); cleanup(file); }
});

test('init --apply creates tmp/logs/scripts and a re-run is a noop', async () => {
  const dir = makeTempDir('scratch-apply');
  const file = answersFile(dir);
  try {
    const io = fakeIO();
    assert.equal(await run(
      ['init', '--project', dir, '--answers', file, '--apply'], io), 0);
    const out = lastJson(io);
    assert.equal(out.mode, 'applied');
    assert.deepEqual(out.directories.created, scratchDirRels(SCRATCH));
    for (const rel of scratchDirRels(SCRATCH)) {
      assert.ok(fs.statSync(path.join(dir, ...rel.split('/'))).isDirectory(),
        `${rel} must be a directory`);
    }
    // Re-init: every file is a noop and the existing directories are
    // reported, not recreated.
    const again = fakeIO();
    assert.equal(await run(
      ['init', '--project', dir, '--answers', file, '--apply'], again), 0);
    const out2 = lastJson(again);
    assert.equal(out2.applied, false);
    assert.deepEqual(out2.directories.created, []);
    assert.deepEqual(out2.directories.existing, scratchDirRels(SCRATCH));
  } finally { cleanup(dir); cleanup(file); }
});

test('a configured scratch path is honored by the plan and the apply', () => {
  const dir = makeTempDir('scratch-custom');
  try {
    const custom = 'work/scratch';
    const prepared = prepareInit({ projectRoot: dir,
      answers: { ...VALID_ANSWERS, paths: { ...VALID_ANSWERS.paths,
        scratch: custom } } });
    assert.deepEqual(prepared.directories, scratchDirRels(custom));
    applyPlan(dir, prepared.files, { directories: prepared.directories });
    for (const rel of scratchDirRels(custom)) assert.ok(exists(dir, rel), rel);
    assert.ok(!exists(dir, SCRATCH));
  } finally { cleanup(dir); }
});

test('scratch colliding with a generated destination fails closed', () => {
  const dir = makeTempDir('scratch-collide');
  try {
    // integrations/ and policy/ are generated under the config dir.
    for (const clash of ['.scopegrain/integrations', '.scopegrain/policy']) {
      assert.throws(() => prepareInit({ projectRoot: dir,
        answers: { ...VALID_ANSWERS, paths: { ...VALID_ANSWERS.paths,
          scratch: clash } } }),
      (e) => e.code === 'PATH_COLLISION', clash);
    }
  } finally { cleanup(dir); }
});

test('update keeps the scratch area, recreates a missing subdir and preserves content', () => {
  const dir = makeTempDir('scratch-update');
  try {
    const prepared = prepareInit({ projectRoot: dir, answers: VALID_ANSWERS });
    applyPlan(dir, prepared.files, { directories: prepared.directories });
    const tmpFile = path.join(dir, ...`${SCRATCH}/tmp`.split('/'), 'keep.txt');
    fs.writeFileSync(tmpFile, 'agent scratch content');
    fs.rmSync(path.join(dir, ...`${SCRATCH}/logs`.split('/')),
      { recursive: true, force: true });

    const ctx = resolveContext({ project: dir });
    const preview = prepareUpdate(ctx);
    assert.deepEqual(preview.directories, scratchDirRels(SCRATCH));
    assert.ok(!exists(dir, `${SCRATCH}/logs`), 'preview must not create');

    const applied = applyUpdate(ctx);
    assert.deepEqual(applied.directories.created, [`${SCRATCH}/logs`]);
    assert.ok(fs.readFileSync(tmpFile, 'utf8').includes('agent scratch'));

    // --reconcile re-runs the same structure step without disturbing it.
    const reconciled = applyUpdate(ctx, { reconcile: true });
    assert.deepEqual(reconciled.directories.created, []);
    assert.equal(fs.readFileSync(tmpFile, 'utf8'), 'agent scratch content');

    // Cleaning tmp/ is safe: the agent owns it and update never
    // repopulates it -- only the fixed directories are ensured.
    fs.rmSync(tmpFile);
    applyUpdate(ctx);
    assert.ok(exists(dir, `${SCRATCH}/tmp`), 'tmp directory is kept');
    assert.ok(!exists(dir, `${SCRATCH}/tmp/keep.txt`),
      'cleaned content is not resurrected');
  } finally { cleanup(dir); }
});

test('a blocked scratch chain fails closed instead of being followed or replaced', () => {
  const dir = makeTempDir('scratch-block');
  const apply = () => applyPlan(dir, [], { directories: scratchDirRels(SCRATCH) });
  try {
    fs.mkdirSync(path.join(dir, ...`${SCRATCH}/tmp`.split('/')),
      { recursive: true });
    fs.rmSync(path.join(dir, ...`${SCRATCH}/tmp`.split('/')),
      { recursive: true, force: true });
    fs.writeFileSync(path.join(dir, ...`${SCRATCH}/tmp`.split('/')), 'not a dir');
    assert.throws(apply, (e) => e.code === 'FILE_ANCESTOR');

    fs.rmSync(path.join(dir, ...SCRATCH.split('/')), { recursive: true, force: true });
    fs.mkdirSync(path.join(dir, ...`${SCRATCH}/logs`.split('/')),
      { recursive: true });
    const outside = makeTempDir('scratch-outside');
    try {
      if (trySymlink(outside,
        path.join(dir, ...`${SCRATCH}/tmp`.split('/')))) {
        assert.throws(apply, (e) => e.code === 'SYMLINK_REJECTED');
      }
    } finally { cleanup(outside); }
  } finally { cleanup(dir); }
});

test('scratch is always gitignored, whatever the versioning flags say', () => {
  const paths = { ...DEFAULT_ANSWERS.paths, scratch: SCRATCH };
  const files = buildVersioningFiles({ configDir: '.scopegrain', paths,
    versioning: { ...ALL_VERSIONING_FALSE, plans: true, tasks: true,
      reports: true, reviews: true, research: true, decisions: true,
      memory: true, state: true } });
  const gi = files.find((f) => f.rel === '.scopegrain/.gitignore');
  assert.ok(gi.content.includes(`/${SCRATCH.split('/').slice(1).join('/')}/`),
    'scratch stays ignored even when every category is versioned');
  // Outside the config dir there is no nested gitignore to own: it goes to
  // the root-relative proposal instead.
  const outside = buildVersioningFiles({ configDir: '.scopegrain',
    paths: { ...paths, scratch: 'work/scratch' },
    versioning: { ...ALL_VERSIONING_FALSE } });
  const prop = outside.find((f) => f.rel.includes('gitignore-proposal'));
  assert.ok(prop.content.includes('/work/scratch/'));
  assert.ok(!outside.find((f) => f.rel === '.scopegrain/.gitignore')
    .content.includes('work/scratch'));
  // Config at the project root: nothing is nested, so it is proposed.
  const root = buildVersioningFiles({ configDir: '.', paths,
    versioning: { ...ALL_VERSIONING_FALSE } });
  assert.ok(root.find((f) => f.rel.includes('gitignore-proposal'))
    .content.includes(`/${SCRATCH}/`));
});

test('backup never carries the ephemeral scratch area', () => {
  const dir = makeTempDir('scratch-backup');
  try {
    const config = createConfig(dir, DEFAULT_ANSWERS, {});
    writeJson(dir, '.scopegrain/config.json', config);
    fs.mkdirSync(path.join(dir, ...`${SCRATCH}/tmp`.split('/')),
      { recursive: true });
    fs.writeFileSync(path.join(dir, ...`${SCRATCH}/tmp`.split('/'), 'junk.bin'),
      'ephemeral');
    const ctx = resolveContext({ project: dir });
    const backup = prepareBackup(ctx, { destination: 'backups/b1' });
    const rels = backup.entries.map((e) => e.rel);
    assert.ok(!rels.some((rel) => rel.startsWith(`${SCRATCH}/`)),
      'scratch files must not be backup sources');
    assert.ok(rels.includes('.scopegrain/config.json'));
  } finally { cleanup(dir); }
});

test('scratch docs exist in both languages with the cleanup convention', () => {
  const read = (rel) => fs.readFileSync(
    new URL(`../${rel}`, import.meta.url), 'utf8');
  const es = read('docs/lifecycle.md');
  const en = read('docs/en/lifecycle.md');
  for (const [text, h2, heading, secret] of [
    [es, '## Area scratch del proyecto', '### Convencion de limpieza', /secretos/i],
    [en, '## Project scratch area', '### Cleanup convention', /secrets/i],
  ]) {
    assert.ok(text.includes(h2), h2);
    assert.ok(text.includes(heading), heading);
    assert.ok(text.includes(SCRATCH), 'documents the default path');
    for (const sub of SCRATCH_SUBDIRS) assert.ok(text.includes(`${sub}/`), sub);
    assert.match(text, secret);
    assert.match(text, /gitignore/i);
  }
  // The English page is a declared translation of the canonical Spanish one.
  assert.match(en, /^<!-- translated-from: docs\/lifecycle\.md @ \d{4}-\d{2}-\d{2} -->/);
});
