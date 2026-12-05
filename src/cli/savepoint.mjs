// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { projectFlag, readInputFile, requireFlag } from './args.mjs';

// Structured context save points: `savepoint save` writes (or supersedes)
// the journaled working-state snapshot; `savepoint show` reads the current
// tip back through its journal proof. The session-start context packet
// surfaces the same tip — these verbs are the write/inspect surface.
export async function cmdSavepoint(sub, positional, flags) {
  const {
    prepareSavepointSave, readVerifiedSavepoint, saveSavepoint,
  } = await import('../core/savepoints.mjs');
  const { bindWorkspace, getWorkspace } =
    await import('../core/workspaces.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags),
    config: flags['--config'],
  });
  if (sub === 'save') {
    const input = readInputFile(
      requireFlag(flags, '--input'), 'savepoint input');
    if (!flags['--apply']) {
      const prepared = prepareSavepointSave(ctx, input);
      return {
        mode: 'dry-run', applied: false,
        supersedes: prepared.current === null
          ? null : prepared.current.revision,
        prospective: prepared.prospective,
      };
    }
    const result = saveSavepoint(ctx, input);
    return { applied: result.mode === 'applied', ...result };
  }
  if (sub === 'show') {
    const workspace = getWorkspace(ctx);
    const bound = bindWorkspace(ctx, {
      areaIds: workspace.areas.map((area) => area.id),
    });
    const current = readVerifiedSavepoint(ctx, bound);
    return { savepoint: current?.savepoint ?? null };
  }
  throw err('INVALID_ARGS', `unknown savepoint subcommand '${sub}'`);
}
