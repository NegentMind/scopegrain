// SPDX-License-Identifier: Apache-2.0
// Performance wave (task d9456274 / P-05): listSkills and buildSkillsManifest
// reuse the persisted index keyed by a root signature instead of re-reading
// and re-parsing every SKILL.md, while still invalidating on any tree change.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import {
  buildSkillsManifest, listSkills, refreshSkillsIndex, skillsStatus,
} from '../src/core/skills-manifest.mjs';
import {
  VALID_ANSWERS, cleanup, exists, makeTempDir, trySymlink, writeJson,
} from './helpers.mjs';

const SKILLS_MJS = new URL('../src/core/skills-manifest.mjs', import.meta.url).href;
const CONTEXT_MJS = new URL('../src/core/context.mjs', import.meta.url).href;

function fixture(hosts = ['opencode']) {
  const dir = makeTempDir('skills-perf');
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, { ...VALID_ANSWERS, hosts }, {}));
  const userConfig = path.join(home, '.config', 'scopegrain', 'config.json');
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: '',
    SCOPEGRAIN_USER_CONFIG: userConfig,
  };
  return { dir, home, env, ctx: resolveContext({ project: dir }) };
}

function skill(description, extra = '') {
  return `---\nname: demo\n${description}${extra}\n---\n# Skill\n\nBody.\n`;
}

function putSkill(root, rel, id, content) {
  const file = path.join(root, ...rel.split('/'), id, 'SKILL.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

function childListProbe(f, targetFile) {
  const script = `
import fs from 'node:fs';
import { listSkills } from ${JSON.stringify(SKILLS_MJS)};
import { resolveContext } from ${JSON.stringify(CONTEXT_MJS)};
const target = ${JSON.stringify(path.resolve(targetFile))};
let opens = 0;
const open = fs.openSync;
fs.openSync = function patchedOpen(p, ...args) {
  if (String(p) === target) opens += 1;
  return open.call(this, p, ...args);
};
const ctx = resolveContext({
  project: ${JSON.stringify(f.dir)},
  config: '.scopegrain/config.json',
});
const env = {
  ...process.env,
  HOME: ${JSON.stringify(f.home)},
  USERPROFILE: ${JSON.stringify(f.home)},
  XDG_CONFIG_HOME: '',
  SCOPEGRAIN_USER_CONFIG: ${JSON.stringify(
    path.join(f.home, '.config', 'scopegrain', 'config.json'))},
};
const out = listSkills(ctx, { env });
console.log(JSON.stringify({
  opens,
  total: out.total,
  ids: out.entries.map((entry) => entry.id),
  fingerprint: out.fingerprint,
}));
`;
  const result = spawnSync(process.execPath,
    ['--input-type=module', '-e', script],
    { encoding: 'utf8', env: f.env });
  assert.equal(result.status, 0, `child failed: ${result.stderr}`);
  return JSON.parse(result.stdout.trim().split('\n').at(-1));
}

test('P-05: listSkills reuses the persisted index without reading SKILL.md bodies', () => {
  const f = fixture();
  try {
    const alphaFile = putSkill(f.dir, '.opencode/skills', 'alpha',
      skill('description: Alpha React UI skill', '\ncategories: [frontend]'));
    putSkill(f.dir, '.opencode/skills', 'beta',
      skill('description: Beta database migration', '\ncategories: [data]'));
    const applied = refreshSkillsIndex(f.ctx, { env: f.env, apply: true });
    assert.equal(applied.changed, true);
    const indexRel = '.scopegrain/state/skills-index.json';
    assert.equal(exists(f.dir, indexRel), true);
    const stored = JSON.parse(
      fs.readFileSync(path.join(f.dir, ...indexRel.split('/')), 'utf8'));
    assert.equal(typeof stored.rootSignature, 'string');
    assert.match(stored.rootSignature, /^[0-9a-f]{64}$/u);
    assert.equal(stored.fingerprint, applied.index.fingerprint);

    // Fresh process: the persisted index is trusted only with a matching
    // root signature and a recomputed manifest fingerprint; no skill body is
    // opened at all.
    const out = childListProbe(f, alphaFile);
    assert.equal(out.opens, 0,
      'reused persisted index must not open SKILL.md');
    assert.deepEqual(out.ids, ['alpha', 'beta']);
    assert.equal(out.fingerprint, stored.fingerprint);
    assert.equal(out.total, 2);
  } finally { cleanup(f.dir); }
});

test('P-05: signature invalidates on content, add/remove and same-size mtime-restored edits', () => {
  const f = fixture();
  try {
    const alphaFile = putSkill(f.dir, '.opencode/skills', 'alpha',
      skill('description: Alpha original description', '\ncategories: [frontend]'));
    refreshSkillsIndex(f.ctx, { env: f.env, apply: true });
    assert.equal(listSkills(f.ctx, { env: f.env })
      .entries.find((e) => e.id === 'alpha').description,
    'Alpha original description');

    // Same-size content edit with the original mtime restored: ctime still
    // moves, so the root signature changes and the live scan sees it.
    const fixed = new Date(1700000000000);
    fs.utimesSync(alphaFile, fixed, fixed);
    const original = fs.readFileSync(alphaFile, 'utf8');
    const edited = original.replace('Alpha original description',
      'Alpha modified description');
    assert.equal(Buffer.byteLength(edited), Buffer.byteLength(original));
    fs.writeFileSync(alphaFile, edited);
    fs.utimesSync(alphaFile, fixed, fixed);
    const listed = listSkills(f.ctx, { env: f.env });
    assert.equal(listed.entries.find((e) => e.id === 'alpha').description,
      'Alpha modified description');
    assert.equal(skillsStatus(f.ctx, { env: f.env }).stale, true);

    // Add a third skill: signature changes, rebuilt manifest includes it.
    putSkill(f.dir, '.opencode/skills', 'gamma',
      skill('description: Gamma CLI workflow'));
    assert.deepEqual(listSkills(f.ctx, { env: f.env })
      .entries.map((entry) => entry.id), ['alpha', 'gamma']);
    // Remove beta-equivalent gamma: manifest shrinks again.
    fs.rmSync(path.join(f.dir, '.opencode', 'skills', 'gamma'),
      { recursive: true, force: true });
    assert.deepEqual(listSkills(f.ctx, { env: f.env })
      .entries.map((entry) => entry.id), ['alpha']);
  } finally { cleanup(f.dir); }
});

test('P-05: symlinked skill entries bypass the cache and stay live', (t) => {
  const f = fixture();
  const outside = makeTempDir('skills-perf-outside');
  try {
    putSkill(f.dir, '.opencode/skills', 'alpha',
      skill('description: Alpha skill'));
    refreshSkillsIndex(f.ctx, { env: f.env, apply: true });
    const linked = trySymlink(
      path.join(outside, 'skills'), path.join(f.dir, '.opencode', 'skills', 'linked'));
    if (!linked) {
      t.skip('symlinks/junctions unavailable on this host');
      return;
    }
    // The exotic symlink entry disables the signature cache: a fresh live
    // scan runs and the manifest matches the uncached build.
    const manifest = buildSkillsManifest(f.ctx, { env: f.env });
    assert.equal(manifest.entries.some((e) => e.id === 'alpha'), true);
    assert.equal(manifest.entries.some((e) => e.id === 'linked'), false);
  } finally {
    cleanup(f.dir);
    cleanup(outside);
  }
});
