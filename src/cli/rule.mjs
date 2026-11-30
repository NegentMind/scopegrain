// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { decimalInt, projectFlag, requireFlag } from './args.mjs';

// Local rule lifecycle over rules/local/: list/show read across layers;
// propose/approve/archive preview first and write through the journaled
// store (kernel CAS when a workspace is bound, hash-checked writes
// otherwise). Only local overlay rules are mutable — canonical and
// mounted rules are pinned resources.
export async function cmdRule(sub, positional, flags, io) {
  const { listRules, showRule, prepareProposeRule, applyProposeRule,
    prepareFlipRule, applyFlipRule,
    prepareImportRules, applyImportRules } =
    await import('../core/rules.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  if (sub === 'list') return listRules(ctx);
  if (sub === 'show') return showRule(ctx, positional[0]);
  if (sub === 'propose') {
    const options = { input: requireFlag(flags, '--input') };
    if (flags['--id'] !== undefined) options.id = flags['--id'];
    if (!flags['--apply']) {
      return prepareProposeRule(ctx, options);
    }
    return applyProposeRule(ctx, options);
  }
  if (sub === 'approve' || sub === 'archive') {
    const target = sub === 'approve' ? 'active' : 'archived';
    const options = {
      revision: decimalInt(requireFlag(flags, '--revision'),
        '--revision'),
    };
    if (!flags['--apply']) {
      return prepareFlipRule(ctx, positional[0], options, target);
    }
    return applyFlipRule(ctx, positional[0], options, target);
  }
  if (sub === 'import') {
    const options = { from: requireFlag(flags, '--from') };
    if (!flags['--apply']) {
      return prepareImportRules(ctx, options);
    }
    return applyImportRules(ctx, options);
  }
  throw err('INVALID_ARGS', `unknown rule subcommand '${sub}'`);
}
