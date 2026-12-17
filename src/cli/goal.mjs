// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import {
  decimalInt, projectFlag, readInputFile, requireFlag,
} from './args.mjs';

// Goals are the meta/objective layer: append-only entries in goals.jsonl,
// latest per id wins; tasks link via task.goalIds.
export async function cmdGoal(sub, positional, flags) {
  const {
    listGoals, createGoal, transitionGoal, updateGoal,
    validateGoalUpdatePatch,
  } = await import('../core/worklog.mjs');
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
  if (sub === 'update') {
    const revision = decimalInt(
      requireFlag(flags, '--revision'), '--revision');
    // The patch is validated before previewing: a dry-run must never
    // advertise a shape the apply path would refuse. CAS is checked only
    // by the apply path, under the store lock.
    const patch = validateGoalUpdatePatch(
      readInputFile(requireFlag(flags, '--input'), 'goal update input'));
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false,
        plan: { verb: 'goal update', id: positional[0], revision, patch },
      };
    }
    return updateGoal(ctx, positional[0], { revision, patch });
  }
  throw err('INVALID_ARGS', `unknown goal subcommand '${sub}'`);
}
