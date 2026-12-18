// SPDX-License-Identifier: Apache-2.0
// Shared lightweight fixtures for the lifecycle test files.
//
// The generic bootstrappedCtx() projects the FULL installation catalog
// (130+ resources, ~230 files) through prepareInit+applyPlan, and every
// update/uninstall/doctor call re-derives that plan from the real install
// root. None of the lifecycle assertions depend on catalog size -- they
// name specific files (config.json, task-contract.md, instructions.md,
// catalog.json, commands/plan-work.md, CLAUDE.md, state/workspace.json).
//
// This module therefore provides two cheaper tiers:
//
//   configuredCtx()       -- config.json only; enough for adopt/backup/
//                            restore paths that never inspect generated
//                            files (backup walks the declared artifact
//                            paths only; generated resources are outside
//                            them even in the full fixture).
//   bootstrappedMiniCtx() -- full generated plan built from a minimal
//                            install root (one command, one skill, one
//                            agent) via buildInitPlan with explicit
//                            installRoot/templatesDir. On-disk state is
//                            byte-equivalent for every file the tests
//                            name; the update/uninstall/doctor verbs all
//                            accept the matching {installRoot} option.
//
// The minimal install root is created lazily once per test process under
// the shared tests/.tmp convention and removed via
// destroyLifecycleInstall() from an after() hook in each file that uses
// it. Per-test project dirs stay isolated -- tests mutate the tree, so
// nothing is shared between tests.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyPlan, buildInitPlan,
} from '../../src/core/bootstrap.mjs';
import { createConfig } from '../../src/core/config.mjs';
import { resolveContext } from '../../src/core/context.mjs';
import { inspectProject } from '../../src/discovery/inspect.mjs';
import { prepareWorkspace } from '../../src/core/workspaces.mjs';
import {
  cleanup, DEFAULT_ANSWERS, makeTempDir, writeFile, writeJson,
} from '../helpers.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

// Answers used by bootstrappedCtx() in these files (.scopegrain
// artifact paths, claude-only hosts). Same shape, same defaults.
export const MINI_ANSWERS = { ...DEFAULT_ANSWERS, hosts: ['claude'] };

let miniRoot = null;

// Minimal installation: resources/manifest.json with a small representative
// catalog. The command id/path is 'plan-work' so the projected snapshot keeps
// the exact 'commands/plan-work.md' path the snapshot-pin test looks up;
// the skills, reviewer agent, core profile and pipeline alias cover the
// extension, host-adapter and alias-shadowing consumers. Templates and
// policies are copied verbatim from the real installation.
export function lifecycleInstallRoot() {
  if (miniRoot) return miniRoot;
  const dir = makeTempDir('lifecycle-install');

  writeFile(dir, 'resources/commands/plan-work.md', '# plan-work\n');
  writeFile(dir, 'resources/skills/mini-skill/SKILL.md', '# mini-skill\n');
  writeFile(dir, 'resources/skills/planning-and-task-breakdown/SKILL.md',
    '# planning-and-task-breakdown\n');
  writeFile(dir, 'resources/skills/test-driven-development/SKILL.md',
    '# test-driven-development\n');
  writeFile(dir, 'resources/agents/reviewer.md', '# reviewer\n');
  // policy/native-adapters.json declares seven readOnlyAgentIds; native
  // activation validates them against the workspace catalog, so the mini
  // catalog must carry all of them or every activation fails closed.
  for (const id of ['architect', 'security-auditor', 'researcher',
    'harness-maintainer', 'requirements-analyst', 'release-engineer']) {
    writeFile(dir, `resources/agents/${id}.md`, `# ${id}\n`);
  }
  writeJson(dir, 'resources/profiles/core.json', {
    schemaVersion: 1,
    id: 'core',
    description: 'Core profile (lifecycle fixture)',
    skills: [], rules: [], references: [],
    activation: 'explicit', externalServices: [], mcps: [],
    // Preset namespace for the 750 wiring: minimal mounts only this profile
    // (and its closure), core mounts the whole tiny fixture catalog.
    selection: {
      profiles: {
        minimal: { profiles: ['core'] },
        core: { tiers: ['core'] },
      },
    },
  });
  writeJson(dir, 'resources/manifest.json', {
    schemaVersion: 1,
    entries: [
      { kind: 'command', id: 'plan-work',
        path: 'resources/commands/plan-work.md',
        description: 'Plan work (lifecycle fixture)', modes: ['default'] },
      { kind: 'skill', id: 'mini-skill',
        path: 'resources/skills/mini-skill/SKILL.md',
        description: 'Mini skill (lifecycle fixture)' },
      { kind: 'skill', id: 'planning-and-task-breakdown',
        path: 'resources/skills/planning-and-task-breakdown/SKILL.md',
        description: 'Planning skill (lifecycle fixture)' },
      { kind: 'skill', id: 'test-driven-development',
        path: 'resources/skills/test-driven-development/SKILL.md',
        description: 'TDD skill (lifecycle fixture)' },
      { kind: 'agent', id: 'reviewer',
        path: 'resources/agents/reviewer.md',
        description: 'Reviewer agent (lifecycle fixture)' },
      ...['architect', 'security-auditor', 'researcher',
        'harness-maintainer', 'requirements-analyst', 'release-engineer']
        .map((id) => ({ kind: 'agent', id,
          path: `resources/agents/${id}.md`,
          description: `${id} agent (lifecycle fixture)` })),
      { kind: 'profile', id: 'core',
        path: 'resources/profiles/core.json',
        description: 'Core profile (lifecycle fixture)' },
    ],
    aliases: [
      { kind: 'command', id: 'pipeline', mode: 'default',
        default: true, target: 'plan-work', targetMode: 'default' },
    ],
  });

  // Templates are copied verbatim from the real installation. The tree is
  // only nine small files, and using the real bytes preserves the managed
  // entrypoint contract (markers, headings and native adapter fragments)
  // without dragging the full resource catalog into the fixture. In
  // particular, gate-bridge/opencode plugin templates are required when a
  // test configures hosts beyond claude.
  const realTemplates = path.join(REPO_ROOT, 'templates');
  for (const entry of fs.readdirSync(realTemplates, { withFileTypes: true })) {
    if (entry.isFile()) {
      const dest = writeFile(dir, `templates/${entry.name}`, '');
      fs.copyFileSync(path.join(realTemplates, entry.name), dest);
    } else if (entry.isDirectory()) {
      const subdir = path.join(realTemplates, entry.name);
      for (const sub of fs.readdirSync(subdir, { withFileTypes: true })) {
        if (!sub.isFile()) continue;
        const dest = writeFile(dir, `templates/${entry.name}/${sub.name}`, '');
        fs.copyFileSync(path.join(subdir, sub.name), dest);
      }
    }
  }

  // Projected verbatim into <configDir>/policy by buildInitPlan; copied
  // from the real installation so projected bytes match the real ones.
  // Doctor validates every canonical install policy (not only the four
  // projected bootstrap files), so the minimal installation carries the
  // complete policy set. Extra files are install-side validation inputs;
  // buildInitPlan still projects only BOOTSTRAP_POLICY_FILES.
  const realPolicy = path.join(REPO_ROOT, 'policy');
  for (const entry of fs.readdirSync(realPolicy, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const dest = writeFile(dir, `policy/${entry.name}`, '');
    fs.copyFileSync(path.join(realPolicy, entry.name), dest);
  }
  // 'reviewer' satisfies the non-empty readOnlyAgentIds requirement and
  // exists in the minimal catalog. Keep every host adapter policy (not only
  // claude) so fixtures may opt into the same host sets as the real catalog
  // while still projecting only the tiny representative resource set.
  const real = JSON.parse(fs.readFileSync(
    path.join(realPolicy, 'native-adapters.json'), 'utf8'));
  writeJson(dir, 'policy/native-adapters.json', {
    ...real,
    readOnlyAgentIds: ['reviewer'],
  });

  miniRoot = dir;
  return miniRoot;
}

export function destroyLifecycleInstall() {
  if (miniRoot) {
    cleanup(miniRoot);
    miniRoot = null;
  }
}

// Full tree snapshot used by read-only preview assertions (moved here
// from the three lifecycle files, where it was duplicated verbatim).
export function snapshot(dir) {
  const result = {};
  function walk(abs, rel = '') {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        result[name] = 'directory';
        walk(path.join(abs, entry.name), name);
      } else {
        result[name] = fs.readFileSync(path.join(abs, entry.name));
      }
    }
  }
  walk(dir);
  return result;
}

// Workspace enrollment identical to the inline applyPlan(prepareWorkspace)
// sequences these tests used.
export function enroll(ctx) {
  const prepared = prepareWorkspace(ctx);
  applyPlan(ctx.projectRoot, [prepared.file]);
  return prepared.workspace;
}

// Tier A: valid config.json only. prepareAdopt, prepareBackup and
// prepareRestore read only the config, its discovery.json sibling and
// the declared artifact paths, so this is state-equivalent for those
// tests (an absent discovery.json previews as a skipped-source issue).
export function configuredCtx(answers = MINI_ANSWERS) {
  const dir = makeTempDir('cfg');
  writeJson(dir, '.scopegrain/config.json', createConfig(dir, answers, {}));
  return { dir, ctx: resolveContext({ project: dir }) };
}

// Tier B: full generated plan from the minimal install root. Mirrors the
// prepareInit+applyPlan sequence of bootstrappedCtx(): discovery first,
// config serialized exactly as init writes it, plan applied create-only.
// Callers pass the returned installRoot to lifecycle verbs via
// options.installRoot so previews/apply/doctor compare against the same
// generation source that produced the fixture.
export function bootstrappedMiniCtx(answers = MINI_ANSWERS) {
  const dir = makeTempDir('boot');
  const configRel = '.scopegrain/config.json';
  const discovery = inspectProject(dir);
  const config = createConfig(dir, answers, discovery);
  const installRoot = lifecycleInstallRoot();
  const plan = buildInitPlan({
    projectRoot: dir,
    configRel,
    config,
    configContent: JSON.stringify(config, null, 2) + '\n',
    discovery,
    discoveryContent: JSON.stringify(discovery, null, 2) + '\n',
    installRoot,
    templatesDir: path.join(installRoot, 'templates'),
  });
  applyPlan(dir, plan.files);
  return {
    dir, ctx: resolveContext({ project: dir }), plan, installRoot,
  };
}
