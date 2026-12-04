// SPDX-License-Identifier: Apache-2.0
// Migration inspection/application handlers. Registration in the canonical
// CLI surface is intentionally separate from this module.
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { decimalInt, projectFlag, requireFlag } from './args.mjs';

export async function cmdMigration(sub, positional, flags) {
  const { bindWorkspace, getWorkspace } = await import('../core/workspaces.mjs');
  const {
    applyMigration, inspectMigration, inspectMigrations, prepareMigrationApply,
  } = await import('../core/migrations.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  const workspace = getWorkspace(ctx);
  const bound = bindWorkspace(ctx, {
    areaIds: workspace.areas.map((area) => area.id),
  });

  if (sub === 'list') return inspectMigrations(ctx, bound);
  if (sub === 'show') return inspectMigration(ctx, bound, positional[0]);
  if (sub === 'apply') {
    const revision = decimalInt(requireFlag(flags, '--revision'), '--revision');
    const input = { expectedRevision: revision };
    return flags['--apply']
      ? applyMigration(ctx, bound, positional[0], input)
      : prepareMigrationApply(ctx, bound, positional[0], input);
  }
  throw err('INVALID_ARGS', `unknown migration subcommand '${sub}'`);
}
