// SPDX-License-Identifier: Apache-2.0
import { resolveContext } from '../core/context.mjs';
import { projectFlag, requireFlag } from './args.mjs';

// Project tools registry (f2-tools-registry): the CLI face of
// core/tools-registry.mjs. Mutating verbs preview by default and only
// --apply writes; list/show/discover never write. Nothing registered here
// is ever executed by the harness.
export async function cmdTools(sub, positional, flags) {
  const {
    applyDiscoveredTools, applyRegisterTool, applyRemoveTool,
    discoverTools, listTools, prepareRegisterTool, prepareRemoveTool,
    showTool,
  } = await import('../core/tools-registry.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  if (sub === 'list') return listTools(ctx);
  if (sub === 'show') return showTool(ctx, positional[0]);
  if (sub === 'register') {
    const input = {
      entry: requireFlag(flags, '--entry'),
      name: requireFlag(flags, '--name'),
      purpose: requireFlag(flags, '--purpose'),
    };
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false,
        ...prepareRegisterTool(ctx, input),
      };
    }
    return {
      mode: 'applied', applied: true,
      ...applyRegisterTool(ctx, input),
    };
  }
  if (sub === 'remove') {
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false,
        ...prepareRemoveTool(ctx, positional[0]),
      };
    }
    return {
      mode: 'applied', applied: true,
      ...applyRemoveTool(ctx, positional[0]),
    };
  }
  if (sub === 'discover') {
    if (!flags['--apply']) {
      return { mode: 'dry-run', applied: false, ...discoverTools(ctx) };
    }
    return { mode: 'applied', applied: true, ...applyDiscoveredTools(ctx) };
  }
  const { err } = await import('../core/errors.mjs');
  throw err('INVALID_ARGS', `unknown tools subcommand '${sub}'`);
}
