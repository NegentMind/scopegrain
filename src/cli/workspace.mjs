// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import {
  planGlobalMirror, registerAndMirrorGlobalProject,
} from '../core/paths.mjs';
import { projectFlag, readInputFile } from './args.mjs';
import { finishCreation } from './creation.mjs';

// workspace register (task 293): enroll this project in the global state
// home (SCOPEGRAIN_HOME) and mirror its local state tree under the
// registry lock. Preview by default; --apply registers + mirrors.
// Without an explicit SCOPEGRAIN_HOME it fails closed and never creates
// implicit global state.
function workspaceRegister(ctx, flags) {
  if (!ctx.globalStateRoot) {
    throw err('GLOBAL_STATE_NOT_CONFIGURED',
      'SCOPEGRAIN_HOME is not configured; set it explicitly to register '
      + 'this project in the global state home');
  }
  const stateRel = ctx.config.paths.state;
  if (!flags['--apply']) {
    return {
      mode: 'dry-run', applied: false, project: ctx.projectName,
      entry: { root: ctx.projectRoot, rel: ctx.globalProjectRel },
      mirror: planGlobalMirror(ctx.globalStateRoot, ctx.projectRoot,
        { stateRel }),
    };
  }
  const { entry, mirror } = registerAndMirrorGlobalProject(
    ctx.globalStateRoot, ctx.projectRoot, { stateRel });
  return {
    mode: 'applied', applied: true, project: ctx.projectName,
    entry, mirror,
  };
}

export async function cmdWorkspace(sub, flags) {
  const { getWorkspace, prepareWorkspace } = await import('../core/workspaces.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  if (sub === 'show') return getWorkspace(ctx);
  if (sub === 'register') return workspaceRegister(ctx, flags);
  const input = Object.hasOwn(flags, '--input')
    ? readInputFile(flags['--input'], 'workspace input') : {};
  const prepared = prepareWorkspace(ctx, input);
  return await finishCreation(ctx, 'workspace', prepared.workspace, prepared.file, flags);
}
