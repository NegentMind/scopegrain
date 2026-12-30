// SPDX-License-Identifier: Apache-2.0
// Host-filtered built-in skill roots (H-08): built-in project/global roots
// follow config.hosts (OpenCode by default) instead of always scanning 12
// project roots; declared roots remain the escape hatch.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import {
  buildSkillsManifest, builtinGlobalSkillRoots, builtinProjectSkillRoots,
} from '../src/core/skills-manifest.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeFile, writeJson,
} from './helpers.mjs';

function fixture(hosts) {
  const dir = makeTempDir('skills-hosts');
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  const config = createConfig(dir, { ...VALID_ANSWERS, hosts }, {});
  writeJson(dir, '.scopegrain/config.json', config);
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: '',
    SCOPEGRAIN_USER_CONFIG: path.join(home, '.config', 'scopegrain',
      'config.json'),
  };
  return { dir, home, env, ctx: resolveContext({ project: dir }) };
}

const skill = (text) => `---\nname: demo\ndescription: ${text}\n---\n# Demo\n`;

test('hosts: ["opencode"] keeps only OpenCode built-in roots plus declared escape hatch', () => {
  const f = fixture(['opencode']);
  try {
    writeFile(f.dir, '.opencode/skills/alpha/SKILL.md',
      skill('OpenCode skill'));
    writeFile(f.dir, '.agents/skills/shadow/SKILL.md',
      skill('Codex/claude shadow must not be scanned'));
    writeFile(f.dir, '.claude/skills/claude-only/SKILL.md',
      skill('Claude root must not be scanned'));
    writeFile(f.dir, 'custom-skills/extra/SKILL.md',
      skill('Declared escape hatch'));
    writeJson(f.dir, '.scopegrain/skills-roots.json', {
      schemaVersion: 1,
      roots: [{ id: 'custom', path: 'custom-skills', scope: 'project' }],
    });
    const manifest = buildSkillsManifest(f.ctx, { env: f.env });
    const builtinProject = manifest.roots.filter(
      (r) => r.source === 'builtin' && r.scope === 'project');
    assert.deepEqual(builtinProject.map((r) => r.path), ['.opencode/skills']);
    assert.ok(manifest.roots.some((r) => r.id === 'global-opencode'
      && r.source === 'builtin'), 'global OpenCode root stays available');
    assert.ok(!manifest.roots.some((r) => r.id === 'project-agents'));
    assert.ok(!manifest.roots.some((r) => r.id === 'project-claude'));
    assert.ok(!manifest.roots.some((r) => r.id === 'project-github'));
    assert.ok(manifest.roots.some((r) => r.id === 'custom'
      && r.source === 'declared' && r.status === 'ok'));
    assert.deepEqual(manifest.entries.map((e) => e.id).sort(),
      ['alpha', 'extra']);
  } finally { cleanup(f.dir); }
});

test('missing hosts defaults to OpenCode; empty hosts disables built-ins', () => {
  assert.deepEqual(builtinProjectSkillRoots(undefined).map((r) => r.id),
    ['project-opencode']);
  assert.deepEqual(builtinProjectSkillRoots([]).map((r) => r.id), []);
  assert.deepEqual(builtinGlobalSkillRoots(undefined).map((r) => r.id),
    ['global-opencode']);
  assert.deepEqual(builtinGlobalSkillRoots([]).map((r) => r.id), []);
  assert.deepEqual(
    builtinProjectSkillRoots(['claude', 'codex', 'opencode', 'devin'])
      .map((r) => r.path),
    ['.opencode/skills', '.agents/skills', '.claude/skills', '.devin/skills']);
});

test('configured multi-host roots expose each configured host directory', () => {
  const f = fixture(['claude', 'codex', 'opencode', 'devin']);
  try {
    writeFile(f.dir, '.opencode/skills/a/SKILL.md', skill('a'));
    writeFile(f.dir, '.agents/skills/b/SKILL.md', skill('b'));
    writeFile(f.dir, '.claude/skills/c/SKILL.md', skill('c'));
    writeFile(f.dir, '.devin/skills/d/SKILL.md', skill('d'));
    writeFile(f.dir, '.cursor/skills/e/SKILL.md', skill('unconfigured'));
    const manifest = buildSkillsManifest(f.ctx, { env: f.env });
    assert.deepEqual(manifest.entries.map((e) => e.id).sort(),
      ['a', 'b', 'c', 'd']);
    assert.ok(!manifest.roots.some((r) => r.id === 'project-cursor'));
  } finally { cleanup(f.dir); }
});
