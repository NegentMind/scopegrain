// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { projectFlag } from './args.mjs';

// Pure-git worktree surface (no host sessions are created). Mutating
// verbs preview as {mode:'dry-run', applied:false, ...plan} unless
// --apply, like the rest of the CLI surface; `list` is read-only.
export async function cmdWorktree(sub, positional, flags) {
  const core = await import('../core/worktree.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  if (sub === 'create') {
    const options = { name: positional[0] };
    if (flags['--branch'] !== undefined) options.branch = flags['--branch'];
    if (flags['--base'] !== undefined) options.base = flags['--base'];
    if (flags['--path'] !== undefined) options.path = flags['--path'];
    if (flags['--task'] !== undefined) options.taskId = flags['--task'];
    if (flags['--plan'] !== undefined) options.planKey = flags['--plan'];
    if (!flags['--apply']) {
      return { mode: 'dry-run', applied: false,
        ...core.planWorktreeCreate(ctx, options) };
    }
    return { mode: 'applied', applied: true,
      ...core.applyWorktreeCreate(ctx, options) };
  }
  if (sub === 'list') return core.listWorktrees(ctx);
  if (sub === 'remove') {
    if (!flags['--apply']) {
      return { mode: 'dry-run', applied: false,
        ...core.planWorktreeRemove(ctx, positional[0]) };
    }
    return { mode: 'applied', applied: true,
      ...core.applyWorktreeRemove(ctx, positional[0]) };
  }
  if (sub === 'sync') {
    if (!flags['--apply']) {
      return { mode: 'dry-run', applied: false,
        ...core.planWorktreeSync(ctx, positional[0]) };
    }
    return { mode: 'applied', applied: true,
      ...core.applyWorktreeSync(ctx, positional[0]) };
  }
  throw err('INVALID_ARGS', `unknown worktree subcommand '${sub}'`);
}
