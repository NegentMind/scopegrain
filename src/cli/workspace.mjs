// SPDX-License-Identifier: Apache-2.0
import { resolveContext } from '../core/context.mjs';
import { projectFlag, readInputFile } from './args.mjs';
import { finishCreation } from './creation.mjs';

export async function cmdWorkspace(sub, flags) {
  const { getWorkspace, prepareWorkspace } = await import('../core/workspaces.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  if (sub === 'show') return getWorkspace(ctx);
  const input = Object.hasOwn(flags, '--input')
    ? readInputFile(flags['--input'], 'workspace input') : {};
  const prepared = prepareWorkspace(ctx, input);
  return await finishCreation(ctx, 'workspace', prepared.workspace, prepared.file, flags);
}
