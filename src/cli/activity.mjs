// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { projectFlag, readInputFile, requireFlag } from './args.mjs';

// Retroactive activity registration: actions done outside the task loop
// (direct commits, ad-hoc edits) are recorded as a task plus a progress
// entry. --input carries the activity payload; without --apply it is a
// dry-run echoing the normalized input.
export async function cmdActivity(sub, flags) {
  const { normalizeActivityInput, recordActivity } = await import('../core/activity.mjs');
  if (sub !== 'record') {
    throw err('INVALID_ARGS', `unknown activity subcommand '${sub}'`);
  }
  const ctx = resolveContext({
    project: projectFlag(flags),
    config: flags['--config'],
  });
  const input = readInputFile(
    requireFlag(flags, '--input'), 'activity input');
  if (!flags['--apply']) {
    return { mode: 'dry-run', activity: normalizeActivityInput(input) };
  }
  return { mode: 'applied', ...recordActivity(ctx, input) };
}
