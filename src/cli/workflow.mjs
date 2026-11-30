// SPDX-License-Identifier: Apache-2.0
import { resolveContext } from '../core/context.mjs';
import { projectFlag } from './args.mjs';

export async function cmdWorkflow(command, flags) {
  const { buildWorkflowPacket } = await import('../core/workflows.mjs');
  return buildWorkflowPacket(resolveContext({
    project: projectFlag(flags),
    config: flags['--config'],
  }), {
    command,
    mode: flags['--mode'],
    taskId: flags['--task'],
    host: flags['--host'],
    profile: flags['--profile'],
    interaction: flags['--interaction'],
    ...(flags['--arguments'] !== undefined
      ? { arguments: flags['--arguments'] } : {}),
    ...(flags['--script'] !== undefined ? { script: flags['--script'] } : {}),
    ...(flags['--lazy'] === true ? { lazy: true } : {}),
    ...(flags['--full'] === true ? { full: true } : {}),
  });
}
