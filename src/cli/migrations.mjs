// SPDX-License-Identifier: Apache-2.0
// Migration creation, inspection and application handlers. Registration in
// the canonical CLI surface is intentionally separate from this module.
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import {
  decimalInt, projectFlag, readInputFile, requireFlag,
} from './args.mjs';

export async function cmdMigration(sub, positional, flags) {
  const { bindWorkspace, getWorkspace } = await import('../core/workspaces.mjs');
  const {
    applyMigration, createMigration, inspectMigration, inspectMigrations,
    prepareMigrationApply, prepareMigrationCreate,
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
  if (sub === 'create') {
    const input = readInputFile(requireFlag(flags, '--input'), 'migration create input');
    if (flags['--apply']) return createMigration(ctx, bound, input);
    const prepared = prepareMigrationCreate(ctx, bound, input);
    let files;
    if (prepared.reused) {
      files = [{ path: prepared.existing.rel, action: 'noop' }];
    } else {
      const { preflightPlan } = await import('../core/bootstrap.mjs');
      const planned = preflightPlan(ctx.projectRoot, [prepared.file]);
      files = planned.map((f) => ({ path: f.rel, action: f.action }));
    }
    return {
      mode: 'dry-run',
      applied: false,
      artifact: prepared.artifact,
      files,
      reused: prepared.reused,
      path: prepared.existing?.rel ?? prepared.file?.rel ?? null,
      warnings: prepared.warnings,
      validation: prepared.validation,
    };
  }
  if (sub === 'apply') {
    const revision = decimalInt(requireFlag(flags, '--revision'), '--revision');
    const input = { expectedRevision: revision };
    return flags['--apply']
      ? applyMigration(ctx, bound, positional[0], input)
      : prepareMigrationApply(ctx, bound, positional[0], input);
  }
  throw err('INVALID_ARGS', `unknown migration subcommand '${sub}'`);
}
