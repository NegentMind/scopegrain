// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { projectFlag, readInputFile, requireFlag } from './args.mjs';

// Goals are the meta/objective layer: append-only entries in goals.jsonl,
// latest per id wins; tasks link via task.goalIds.
export async function cmdGoal(sub, positional, flags) {
  const { listGoals, createGoal, transitionGoal } = await import('../core/worklog.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags),
    config: flags['--config'],
  });
  if (sub === 'create') {
    const input = readInputFile(requireFlag(flags, '--input'), 'goal input');
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false,
        plan: { verb: 'goal create', input },
      };
    }
    return createGoal(ctx, input);
  }
  if (sub === 'list') return listGoals(ctx);
  if (sub === 'show') {
    const { goalRollup } = await import('../core/plans.mjs');
    return goalRollup(ctx, positional[0]);
  }
  if (sub === 'transition') {
    const to = requireFlag(flags, '--to');
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false,
        plan: { verb: 'goal transition', id: positional[0], to },
      };
    }
    return transitionGoal(ctx, positional[0], to);
  }
  throw err('INVALID_ARGS', `unknown goal subcommand '${sub}'`);
}
