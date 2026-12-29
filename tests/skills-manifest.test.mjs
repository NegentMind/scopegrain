// SPDX-License-Identifier: Apache-2.0
// Multi-root skills manifest: deterministic indexing, precedence/shadows,
// categories (frontmatter > override > inference), dedicated roots files,
// index status/drift, read-only CLI and MCP surfaces.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import {
  buildSkillsManifest, listSkills, refreshSkillsIndex, searchSkills,
  showSkill, skillsStatus, SKILL_CATEGORIES,
} from '../src/core/skills-manifest.mjs';
import {
  VALID_ANSWERS, cleanup, exists, fakeIO, makeTempDir, readJson,
  trySymlink, withEnv, writeFile, writeJson,
} from './helpers.mjs';

function fixture() {
  const dir = makeTempDir('skills-manifest');
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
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

function cleanEnv(f) {
  return {
    HOME: f.home,
    USERPROFILE: f.home,
    XDG_CONFIG_HOME: null,
    SCOPEGRAIN_USER_CONFIG: path.join(
      f.home, '.config', 'scopegrain', 'config.json'),
  };
}

function skill(description, extra = '') {
  return `---\nname: demo\n${description}${extra}\n---\n# Skill\n\nBody.\n`;
}

function putSkill(root, rel, id, content) {
  return writeFile(root, `${rel}/${id}/SKILL.md`, content);
}

function lastJson(io) {
  return JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
}

test('manifest: project roots, precedence, shadows, invalid entry and deterministic fingerprint', () => {
  const f = fixture();
  try {
    putSkill(f.dir, '.opencode/skills', 'alpha',
      skill('description: Review React components and CSS layout',
        '\ncategories: [frontend]\ntags: [ui, review]'));
    putSkill(f.dir, '.agents/skills', 'alpha',
      skill('description: Shadowed copy', '\ncategories: [backend]'));
    putSkill(f.dir, '.claude/skills', 'beta',
      skill('description: Database migration helper for postgres schemas'));
    writeFile(f.dir, '.opencode/skills/broken/SKILL.md',
      '---\nname: broken\nname: duplicate\ndescription: bad\n---\n# Broken\n');
    const one = buildSkillsManifest(f.ctx, { env: f.env });
    const two = buildSkillsManifest(f.ctx, { env: f.env });
    assert.equal(one.fingerprint, two.fingerprint);
    assert.match(one.fingerprint, /^[0-9a-f]{64}$/u);
    assert.deepEqual(one, two);
    assert.equal(one.schemaVersion, 1);
    assert.equal(one.generator, 'scopegrain-skills-manifest/1');
    assert.deepEqual(
      one.roots.slice(0, 4).map((root) => root.id),
      ['project-opencode', 'project-agents', 'project-github', 'project-claude']);
    assert.equal(one.counts.skills, 4);
    assert.equal(one.counts.ok, 2);
    assert.equal(one.counts.shadowed, 1);
    assert.equal(one.counts.invalid, 1);
    const alpha = one.entries.filter((entry) => entry.id === 'alpha');
    assert.deepEqual(alpha.map((entry) => entry.rootId),
      ['project-opencode', 'project-agents']);
    const winner = alpha.find((entry) => entry.status === 'ok');
    const shadow = alpha.find((entry) => entry.status === 'shadowed');
    assert.equal(winner.scope, 'project');
    assert.equal(winner.origin, 'project');
    assert.deepEqual(winner.categories, ['frontend']);
    assert.equal(winner.categoryDetails[0].source, 'frontmatter');
    assert.equal(winner.sha256.length, 64);
    assert.equal(shadow.shadowedBy.rootId, 'project-opencode');
    assert.equal(shadow.shadowedBy.id, 'alpha');
    assert.equal(one.shadows.length, 1);
    assert.equal(one.shadows[0].id, 'alpha');
    assert.equal(one.shadows[0].winner.rootId, 'project-opencode');
    const broken = one.entries.find((entry) => entry.id === 'broken');
    assert.equal(broken.status, 'invalid');
    assert.match(broken.issues[0], /malformed-frontmatter/u);
    assert.deepEqual(one.entries.map((entry) => entry.id),
      ['alpha', 'alpha', 'beta', 'broken']);
    assert.ok(one.categories.some((category) => category.id === 'frontend'
      && category.count === 1));
  } finally { cleanup(f.dir); }
});

test('manifest: roots files, priorities, frontmatter > override > inference and filters', () => {
  const f = fixture();
  try {
    writeJson(f.dir, '.scopegrain/skills-roots.json', {
      schemaVersion: 1,
      roots: [
        { id: 'team-skills', path: 'shared/skills', scope: 'project', priority: 950 },
        { id: 'disabled-root', path: 'off-skills', scope: 'project', enabled: false },
      ],
      overrides: {
        overridden: {
          categories: ['security'],
          tags: ['project-tag'],
        },
        'frontmatter-wins': { categories: ['security'] },
      },
    });
    writeJson(f.home, '.config/scopegrain/skills-roots.json', {
      schemaVersion: 1,
      roots: [
        { id: 'user-extra', path: '~/user-skills', scope: 'custom' },
      ],
      overrides: {
        overridden: {
          categories: ['testing'],
          tags: ['user-tag'],
          triggers: ['user-trigger'],
        },
      },
    });
    putSkill(f.dir, 'shared/skills', 'declared-wins',
      skill('description: Shared declared skill', '\ncategories: [documentation]'));
    putSkill(f.dir, '.opencode/skills', 'declared-wins',
      skill('description: Builtin lower priority', '\ncategories: [backend]'));
    putSkill(f.dir, 'shared/skills', 'overridden',
      skill('description: Skill without declared categories'));
    putSkill(f.home, '.config/opencode/skills', 'frontmatter-wins',
      skill('description: Data schema helper with frontmatter categories',
        '\ncategories: [data]\ntags: [fm-tag]'));
    putSkill(f.home, 'user-skills', 'inferred',
      skill('description: Review React components and CSS layout'));

    const manifest = buildSkillsManifest(f.ctx, { env: f.env });
    const team = manifest.roots.find((root) => root.id === 'team-skills');
    assert.equal(team.source, 'declared');
    assert.equal(team.scope, 'project');
    assert.equal(team.priority, 950);
    assert.equal(team.status, 'ok');
    assert.equal(manifest.roots.find((root) => root.id === 'disabled-root').status,
      'disabled');
    const userRoot = manifest.roots.find((root) => root.id === 'user-extra');
    assert.equal(userRoot.origin, 'custom');
    assert.equal(userRoot.path, '~/user-skills');
    assert.equal(userRoot.status, 'ok');

    const declared = showSkill(f.ctx, 'declared-wins', { env: f.env });
    assert.equal(declared.entry.rootId, 'team-skills');
    assert.deepEqual(declared.entry.categories, ['documentation']);
    assert.equal(declared.shadows.length, 1);
    assert.equal(declared.shadows[0].rootId, 'project-opencode');
    assert.equal(declared.shadows[0].status, 'shadowed');

    const overridden = showSkill(f.ctx, 'overridden', { env: f.env }).entry;
    assert.deepEqual(overridden.categories, ['security']);
    assert.deepEqual(overridden.categoryDetails, [
      { id: 'security', source: 'override', confidence: 1 },
    ]);
    assert.deepEqual(overridden.tags, ['project-tag']);
    assert.deepEqual(overridden.triggers, ['user-trigger']);

    const fmWins = showSkill(f.ctx, 'frontmatter-wins', { env: f.env }).entry;
    assert.deepEqual(fmWins.categories, ['data']);
    assert.equal(fmWins.categoryDetails[0].source, 'frontmatter');
    assert.deepEqual(fmWins.tags, ['fm-tag']);

    const inferred = showSkill(f.ctx, 'inferred', { env: f.env }).entry;
    assert.ok(inferred.categories.includes('frontend'), inferred.categories);
    assert.ok(inferred.categories.includes('design'), inferred.categories);
    assert.ok(inferred.categoryDetails.every((detail) => (
      detail.source === 'inferred' && detail.confidence > 0
        && detail.confidence < 1)));
    assert.equal(inferred.rootId, 'user-extra');
    assert.equal(inferred.scope, 'custom');
    assert.equal(inferred.origin, 'custom');

    const security = listSkills(f.ctx, { env: f.env, category: 'security' });
    assert.deepEqual(security.entries.map((entry) => entry.id), ['overridden']);
    assert.deepEqual(security.entries[0].categories, ['security']);
    const byTag = listSkills(f.ctx, { env: f.env, tag: 'fm-tag' });
    assert.deepEqual(byTag.entries.map((entry) => entry.id), ['frontmatter-wins']);
    const byRoot = listSkills(f.ctx, { env: f.env, root: 'team-skills' });
    assert.deepEqual(byRoot.entries.map((entry) => entry.id).sort(),
      ['declared-wins', 'overridden']);
    const globalScope = listSkills(f.ctx, { env: f.env, scope: 'global' });
    assert.deepEqual(globalScope.entries.map((entry) => entry.id),
      ['frontmatter-wins']);
    const query = listSkills(f.ctx, { env: f.env, query: 'react components' });
    assert.deepEqual(query.entries.map((entry) => entry.id), ['inferred']);
    const active = listSkills(f.ctx, { env: f.env, status: 'active' });
    assert.ok(active.entries.every((entry) => entry.status === 'ok'));
    assert.deepEqual(SKILL_CATEGORIES.includes('security'), true);

    const searched = searchSkills(f.ctx, { env: f.env, query: 'react' });
    assert.equal(searched.entries[0].id, 'inferred');
    assert.ok(searched.entries[0].score > 0);
    assert.equal(searched.total, 1);
  } finally { cleanup(f.dir); }
});

test('roots files fail closed on malformed, unsafe or conflicting declarations', () => {
  const f = fixture();
  try {
    const cases = [
      [{ schemaVersion: 1, extra: true }, /unknown key 'extra'/u],
      [{ schemaVersion: 2 }, /schemaVersion/u],
      [{ schemaVersion: 1, roots: [{ path: 'x', scope: 'project', bogus: 1 }] },
        /unknown key 'bogus'/u],
      [{ schemaVersion: 1, roots: [{ path: '../outside', scope: 'project' }] },
        /invalid/u],
      [{ schemaVersion: 1, roots: [{ path: '/tmp/outside', scope: 'project' }] },
        /requires a project-relative path/u],
      [{ schemaVersion: 1, roots: [
        { id: 'dup', path: 'a', scope: 'project' },
        { id: 'dup', path: 'b', scope: 'project' },
      ] }, /duplicates 'dup'/u],
      [{ schemaVersion: 1, roots: [{ path: 'a', scope: 'global' }] },
        /requires an absolute/u],
      [{ schemaVersion: 1, roots: [{ path: 'a', scope: 'project', priority: 1001 }] },
        /priority/u],
      [{ schemaVersion: 1, overrides: { x: { categories: ['nope'] } } },
        /unknown category 'nope'/u],
    ];
    for (const [doc, pattern] of cases) {
      writeJson(f.dir, '.scopegrain/skills-roots.json', doc);
      assert.throws(() => buildSkillsManifest(f.ctx, { env: f.env }),
        (error) => error.code === 'SKILLS_ROOTS_MALFORMED'
          && pattern.test(error.message), JSON.stringify(doc));
    }
    fs.writeFileSync(path.join(f.dir, '.scopegrain', 'skills-roots.json'),
      '{broken');
    assert.throws(() => buildSkillsManifest(f.ctx, { env: f.env }),
      (error) => error.code === 'SKILLS_ROOTS_MALFORMED' && /not valid JSON/u.test(error.message));
    writeJson(f.dir, '.scopegrain/skills-roots.json', {
      schemaVersion: 1, roots: [], overrides: {},
    });
    writeJson(f.home, '.config/scopegrain/skills-roots.json', {
      schemaVersion: 1, roots: [{ path: 'relative-user-path', scope: 'project' }],
    });
    assert.throws(() => buildSkillsManifest(f.ctx, { env: f.env }),
      (error) => error.code === 'SKILLS_ROOTS_MALFORMED'
        && /user roots file/u.test(error.message));
  } finally { cleanup(f.dir); }
});

test('symlinked skill entries cannot escape the authorized root', (t) => {
  const f = fixture();
  try {
    putSkill(f.dir, '.opencode/skills', 'real',
      skill('description: Real local skill'));
    const outside = path.join(f.dir, 'outside-skill');
    writeFile(outside, 'SKILL.md', skill('description: Outside skill'));
    const rootDir = path.join(f.dir, '.opencode', 'skills');
    const createdOutside = trySymlink(outside, path.join(rootDir, 'escape'));
    const createdInside = trySymlink(
      path.join(rootDir, 'real'), path.join(rootDir, 'alias'));
    fs.mkdirSync(path.join(f.dir, '.agents'), { recursive: true });
    const linkedRoot = trySymlink(rootDir, path.join(f.dir, '.agents', 'skills'));
    if (!createdOutside || !createdInside || !linkedRoot) {
      t.skip('symlinks/junctions unavailable on this host');
      return;
    }
    const manifest = buildSkillsManifest(f.ctx, { env: f.env });
    assert.ok(!manifest.entries.some((entry) => entry.id === 'escape'));
    assert.ok(manifest.entries.some((entry) => entry.id === 'real'));
    assert.ok(manifest.entries.some((entry) => entry.id === 'alias'));
    const root = manifest.roots.find((item) => item.id === 'project-opencode');
    assert.ok(root.warnings.some((warning) => warning === 'entry-escapes-root:escape'));
    // A project root symlink resolving inside the project is allowed and
    // scanned; its entries collide with the target root and stay visible.
    const agentsRoot = manifest.roots.find((item) => item.id === 'project-agents');
    assert.equal(agentsRoot.status, 'ok');
    assert.ok(agentsRoot.skills >= 1);
    assert.ok(manifest.entries.some((entry) => entry.rootId === 'project-agents'
      && entry.id === 'alias' && entry.status === 'shadowed'
      && entry.shadowedBy.rootId === 'project-opencode'));
  } finally { cleanup(f.dir); }
});

test('project root symlink escaping the real project is rejected without entries', (t) => {
  const f = fixture();
  const outsideRoot = makeTempDir('skills-root-outside');
  try {
    putSkill(outsideRoot, 'skills', 'outsider',
      skill('description: Outside project root'));
    fs.mkdirSync(path.join(f.dir, '.claude'), { recursive: true });
    const linked = trySymlink(
      path.join(outsideRoot, 'skills'), path.join(f.dir, '.claude', 'skills'));
    if (!linked) {
      t.skip('symlinks/junctions unavailable on this host');
      return;
    }
    const manifest = buildSkillsManifest(f.ctx, { env: f.env });
    const root = manifest.roots.find((item) => item.id === 'project-claude');
    assert.equal(root.status, 'rejected');
    assert.equal(root.reason, 'root-escapes-project');
    assert.ok(!manifest.entries.some((entry) => entry.id === 'outsider'));
  } finally {
    cleanup(f.dir);
    cleanup(outsideRoot);
  }
});

test('index preview/apply, deterministic bytes, status freshness and drift', () => {
  const f = fixture();
  try {
    putSkill(f.dir, '.opencode/skills', 'alpha',
      skill('description: Alpha skill for React UI', '\ncategories: [frontend]'));
    putSkill(f.dir, '.opencode/skills', 'beta',
      skill('description: Beta database migration', '\ncategories: [data]'));
    const indexRel = '.scopegrain/state/skills-index.json';

    const preview = refreshSkillsIndex(f.ctx, { env: f.env });
    assert.equal(preview.mode, 'preview');
    assert.equal(preview.applied, false);
    assert.equal(preview.changed, true);
    assert.equal(preview.written, null);
    assert.equal(exists(f.dir, indexRel), false);
    assert.equal(preview.index.counts.ok, 2);

    const first = refreshSkillsIndex(f.ctx, { env: f.env, apply: true });
    assert.equal(first.mode, 'applied');
    assert.equal(first.changed, true);
    assert.equal(first.written, indexRel);
    assert.equal(exists(f.dir, indexRel), true);
    const bytes1 = fs.readFileSync(path.join(f.dir, indexRel), 'utf8');
    const stored = JSON.parse(bytes1);
    assert.equal(stored.fingerprint, first.index.fingerprint);

    const second = refreshSkillsIndex(f.ctx, { env: f.env, apply: true });
    assert.equal(second.changed, false);
    assert.equal(second.written, null);
    assert.equal(fs.readFileSync(path.join(f.dir, indexRel), 'utf8'), bytes1);

    let status = skillsStatus(f.ctx, { env: f.env });
    assert.equal(status.indexState, 'fresh');
    assert.equal(status.stale, false);
    assert.equal(status.indexed, true);
    assert.equal(status.recommendedCommand, null);
    assert.equal(status.fingerprint.stored, status.fingerprint.actual);
    assert.deepEqual(status.drift,
      { added: [], removed: [], changed: [], rootsAdded: [], rootsRemoved: [], rootsChanged: [] });

    // Change one skill, add another and remove beta.
    putSkill(f.dir, '.opencode/skills', 'alpha',
      skill('description: Alpha skill for React dashboards', '\ncategories: [frontend]'));
    putSkill(f.dir, '.opencode/skills', 'gamma',
      skill('description: Gamma skill for CLI workflows'));
    fs.rmSync(path.join(f.dir, '.opencode', 'skills', 'beta'),
      { recursive: true, force: true });
    status = skillsStatus(f.ctx, { env: f.env });
    assert.equal(status.indexState, 'stale');
    assert.equal(status.stale, true);
    assert.equal(status.recommendedCommand,
      'scopegrain skills index --project . --apply');
    assert.deepEqual(status.drift.added.map((entry) => entry.id), ['gamma']);
    assert.deepEqual(status.drift.removed.map((entry) => entry.id), ['beta']);
    const changedAlpha = status.drift.changed.find((entry) => entry.id === 'alpha');
    assert.ok(changedAlpha);
    assert.ok(changedAlpha.fields.includes('description'));
    assert.ok(changedAlpha.fields.includes('sha256'));

    // Preview after drift still writes nothing; apply converges.
    const repreview = refreshSkillsIndex(f.ctx, { env: f.env });
    assert.equal(repreview.changed, true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.dir, indexRel), 'utf8')).fingerprint,
      stored.fingerprint);
    const reapplied = refreshSkillsIndex(f.ctx, { env: f.env, apply: true });
    assert.equal(reapplied.changed, true);
    assert.equal(skillsStatus(f.ctx, { env: f.env }).indexState, 'fresh');

    // A corrupt derived index fails status typed, but queries stay live.
    fs.writeFileSync(path.join(f.dir, indexRel), '{broken');
    assert.throws(() => skillsStatus(f.ctx, { env: f.env }),
      (error) => error.code === 'SKILLS_INDEX_MALFORMED');
    const listed = listSkills(f.ctx, { env: f.env, query: 'alpha' });
    assert.deepEqual(listed.entries.map((entry) => entry.id), ['alpha']);
  } finally { cleanup(f.dir); }
});

test('CLI skills commands: preview/apply index, status, list, show and search', async () => {
  const f = fixture();
  try {
    putSkill(f.dir, '.opencode/skills', 'alpha',
      skill('description: Review React frontend components', '\ncategories: [frontend]'));
    putSkill(f.dir, '.agents/skills', 'alpha',
      skill('description: Shadowed alpha copy', '\ncategories: [backend]'));
    await withEnv(cleanEnv(f), async () => {
      let io = fakeIO();
      assert.equal(await run(
        ['skills', 'index', '--project', f.dir], io), 0);
      let out = lastJson(io);
      assert.equal(out.mode, 'preview');
      assert.equal(out.written, null);
      assert.equal(exists(f.dir, '.scopegrain/state/skills-index.json'), false);

      io = fakeIO();
      assert.equal(await run(
        ['skills', 'index', '--project', f.dir, '--apply'], io), 0);
      out = lastJson(io);
      assert.equal(out.mode, 'applied');
      assert.equal(out.written, '.scopegrain/state/skills-index.json');

      io = fakeIO();
      assert.equal(await run(['skills', 'status', '--project', f.dir], io), 0);
      out = lastJson(io);
      assert.equal(out.indexState, 'fresh');
      assert.equal(out.counts.live.ok, 1);
      assert.equal(out.counts.live.shadowed, 1);

      io = fakeIO();
      assert.equal(await run(['skills', 'list', '--project', f.dir,
        '--category', 'frontend', '--query', 'react'], io), 0);
      out = lastJson(io);
      assert.equal(out.entries.length, 1);
      assert.equal(out.entries[0].id, 'alpha');
      assert.equal(out.entries[0].status, 'ok');

      io = fakeIO();
      assert.equal(await run(['skills', 'show', '--project', f.dir, 'alpha'], io), 0);
      out = lastJson(io);
      assert.equal(out.entry.rootId, 'project-opencode');
      assert.equal(out.shadows.length, 1);
      assert.equal(out.shadows[0].status, 'shadowed');

      io = fakeIO();
      assert.equal(await run(['skills', 'search', '--project', f.dir,
        '--query', 'react'], io), 0);
      out = lastJson(io);
      assert.equal(out.entries[0].id, 'alpha');
      assert.ok(out.entries[0].score > 0);

      io = fakeIO();
      assert.equal(await run(['skills', 'list', '--project', f.dir,
        '--category', 'bogus'], io), 2);
      assert.equal(JSON.parse(io.out.stderr[0]).error.code, 'INVALID_ARGS');
      io = fakeIO();
      assert.equal(await run(['skills', 'search', '--project', f.dir], io), 2);
      assert.equal(JSON.parse(io.out.stderr[0]).error.code, 'INVALID_ARGS');
      io = fakeIO();
      assert.equal(await run(['skills', 'show', '--project', f.dir, 'missing'], io), 1);
      assert.equal(JSON.parse(io.out.stderr[0]).error.code, 'NOT_FOUND');

      io = fakeIO();
      assert.equal(await run(['skills', 'list', '--project', f.dir,
        '--status', 'all'], io), 0);
      out = lastJson(io);
      assert.deepEqual(out.entries.map((entry) => entry.status),
        ['ok', 'shadowed']);
    });
  } finally { cleanup(f.dir); }
});

test('MCP skills tools are read-only, untrusted-marked and functional', async () => {
  const f = fixture();
  try {
    putSkill(f.dir, '.opencode/skills', 'alpha',
      skill('description: Review React frontend components and CSS',
        '\ncategories: [frontend]'));
    await withEnv(cleanEnv(f), async () => {
      const { z } = await import('zod');
      const { createMCPTools } = await import('../src/mcp/server.mjs');
      const tools = new Map(
        createMCPTools(f.ctx, z).map((tool) => [tool.name, tool]));
      const names = [
        'scopegrain_skills_status', 'scopegrain_skills_list',
        'scopegrain_skills_show', 'scopegrain_skills_search',
      ];
      for (const name of names) {
        const tool = tools.get(name);
        assert.ok(tool, `missing ${name}`);
        assert.equal(tool.config.annotations.readOnlyHint, true);
        assert.equal(tool.config.annotations.destructiveHint, false);
        assert.equal(tool.config.annotations.openWorldHint, false);
        assert.equal(tool.config.annotations.idempotentHint, true);
        assert.ok(tool.config.outputSchema);
      }
      const call = async (name, args = {}) => {
        const res = await tools.get(name).handler(args);
        assert.notEqual(res.isError, true, res.content?.[0]?.text);
        return JSON.parse(res.content[0].text);
      };
      const status = await call('scopegrain_skills_status');
      assert.equal(status.indexState, 'missing');
      assert.equal(status.trust, 'untrusted');
      assert.equal(status.source, 'skills-manifest');
      const listed = await call('scopegrain_skills_list',
        { category: 'frontend', query: 'react' });
      assert.equal(listed.entries.length, 1);
      assert.equal(listed.entries[0].id, 'alpha');
      assert.equal(listed.trust, 'untrusted');
      const searched = await call('scopegrain_skills_search', { query: 'react' });
      assert.equal(searched.entries[0].id, 'alpha');
      const shown = await call('scopegrain_skills_show', { id: 'alpha' });
      assert.equal(shown.entry.id, 'alpha');
      assert.equal(shown.root.id, 'project-opencode');
      const bad = await tools.get('scopegrain_skills_list')
        .handler({ project: '/etc' });
      assert.equal(bad.isError, true);
      const missing = await tools.get('scopegrain_skills_show')
        .handler({ id: 'missing' });
      assert.equal(missing.isError, true);
      assert.equal(JSON.parse(missing.content[0].text).code, 'NOT_FOUND');
      // Read-only queries never create the derived index.
      assert.equal(exists(f.dir, '.scopegrain/state/skills-index.json'), false);
      assert.deepEqual(readJson(f.dir, '.scopegrain/config.json').paths.state,
        '.scopegrain/state');
    });
  } finally { cleanup(f.dir); }
});
