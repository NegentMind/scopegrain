// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { projectFlag } from './args.mjs';

export async function cmdSkills(sub, positional, flags) {
  if (flags['--config'] && !flags['--project']) {
    throw err('INVALID_ARGS', '--config requires --project');
  }
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  const manifest = await import('../core/skills-manifest.mjs');
  if (sub === 'index') {
    return manifest.refreshSkillsIndex(ctx, { apply: flags['--apply'] === true });
  }
  if (sub === 'status') {
    return manifest.skillsStatus(ctx);
  }
  if (sub === 'list') {
    return manifest.listSkills(ctx, {
      root: flags['--root'],
      category: flags['--category'],
      scope: flags['--scope'],
      status: flags['--status'],
      tag: flags['--tag'],
      query: flags['--query'],
      limit: flags['--limit'],
    });
  }
  if (sub === 'show') {
    return manifest.showSkill(ctx, positional[0]);
  }
  if (sub === 'search') {
    return manifest.searchSkills(ctx, {
      query: flags['--query'],
      root: flags['--root'],
      category: flags['--category'],
      scope: flags['--scope'],
      status: flags['--status'],
      tag: flags['--tag'],
      limit: flags['--limit'],
    });
  }
  throw err('INVALID_ARGS', `unknown skills subcommand '${sub}'`);
}
