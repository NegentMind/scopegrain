// SPDX-License-Identifier: Apache-2.0
import { resolveContext } from '../core/context.mjs';
import { projectFlag } from './args.mjs';

export async function cmdMethodology(positional, flags) {
  const { checkMethodology } = await import('../core/methodology.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  return checkMethodology(ctx, {
    taskId: positional[0],
    ...(Object.hasOwn(flags, '--to') ? { to: flags['--to'] } : {}),
    ...(Object.hasOwn(flags, '--outcome-evidence')
      ? { outcomeEvidenceId: flags['--outcome-evidence'] } : {}),
  });
}
