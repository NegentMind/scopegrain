// SPDX-License-Identifier: Apache-2.0
import path from 'node:path';
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { projectFlag } from './args.mjs';

// Git hook management: `hooks install` appends a managed post-commit
// block that auto-registers every commit via `activity record`; the
// preview reports create/append/already-installed and writes nothing.
export async function cmdHooks(sub, flags) {
  const { installHooks, planHooks, uninstallHooks } = await import('../core/hooks.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags),
    config: flags['--config'],
  });
  if (sub === 'install') {
    const binAbs = path.resolve(process.argv[1]);
    if (!flags['--apply']) {
      const plan = planHooks(ctx, { binAbs });
      return { mode: 'dry-run', file: plan.file, state: plan.state };
    }
    return { mode: 'applied', ...installHooks(ctx, { binAbs }) };
  }
  if (sub === 'uninstall') {
    if (!flags['--apply']) {
      const plan = planHooks(ctx, {
        binAbs: path.resolve(process.argv[1]),
      });
      return { mode: 'dry-run', file: plan.file, state: plan.state };
    }
    return { mode: 'applied', ...uninstallHooks(ctx) };
  }
  if (sub === 'halt' || sub === 'resume') {
    const { setPolicyHalt, clearPolicyHalt }
      = await import('../core/hooks-policy.mjs');
    const { appendWorklog } = await import('../core/worklog.mjs');
    const apply = !!flags['--apply'];
    const result = sub === 'halt'
      ? setPolicyHalt({
          effect: flags['--gate'] ? 'require-gate' : 'block',
          ...(flags['--reason'] ? { reason: flags['--reason'] } : {}),
          apply })
      : clearPolicyHalt({ apply });
    if (apply && result.changed) {
      // Audit line: the policy file is install-scoped; the activity
      // record ties the halt to this project's memory log.
      appendWorklog(ctx, 'activity', {
        taskId: null,
        title: `hooks ${sub}`,
        summary: result.entry
          ? `preAction ${result.entry.then} on * (${result.entry.reason})`
          : 'halt rule removed',
        kind: 'policy-halt',
        ref: 'policy/hooks.json',
      });
    }
    return result;
  }
  throw err('INVALID_ARGS', `unknown hooks subcommand '${sub}'`);
}
