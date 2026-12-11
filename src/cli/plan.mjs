// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { projectFlag, readInputFile, requireFlag } from './args.mjs';

export async function cmdPlan(sub, positional, flags, io) {
  const { applyPlan, preflightPlan } = await import('../core/bootstrap.mjs');
  const {
    concludePlan, getPlan, listPlansWithDerivedStatus, nextPlanTasks,
    planStatus, planWaveReadiness, previewPlan,
    preparePlan, recordPlanRun, validatePlan,
  } = await import('../core/plans.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags),
    config: flags['--config'],
  });
  if (sub === 'create') {
    const input = readInputFile(requireFlag(flags, '--input'), 'plan input');
    const prepared = preparePlan(ctx, input);
    const planned = preflightPlan(ctx.projectRoot, prepared.files);
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false, plan: prepared.plan,
        files: planned.map((f) => ({ path: f.rel, action: f.action })),
      };
    }
    const result = applyPlan(ctx.projectRoot, planned);
    return { mode: 'applied', applied: true, plan: prepared.plan, ...result };
  }
  if (sub === 'list') return listPlansWithDerivedStatus(ctx);
  if (sub === 'show') return getPlan(ctx, positional[0]);
  if (sub === 'next') {
    if (flags['--waves']) return planWaveReadiness(ctx, positional[0]);
    return { tasks: nextPlanTasks(ctx, positional[0]) };
  }
  if (sub === 'status') return planStatus(ctx, positional[0]);
  if (sub === 'validate') return validatePlan(ctx, positional[0]);
  if (sub === 'preview') return previewPlan(ctx, positional[0]);
  if (sub === 'conclude') {
    return concludePlan(ctx, positional[0], {
      apply: !!flags['--apply'],
      partial: !!flags['--partial'],
      report: !!flags['--report'],
    });
  }
  if (sub === 'run') {
    return recordPlanRun(ctx, positional[0], { apply: !!flags['--apply'] });
  }
  if (sub === 'stories') {
    const { renderStoryTaskList } = await import('../core/story-tasks.mjs');
    return renderStoryTaskList(ctx, positional[0]);
  }
  if (sub === 'doc') {
    const { writePlanDoc } = await import('../core/taskdoc.mjs');
    return writePlanDoc(ctx, positional[0]);
  }
  if (sub === 'merge-step') {
    const { applyMergeStep, planMergeStep } =
      await import('../core/merge-step.mjs');
    const options = {
      planKey: positional[0],
      taskId: requireFlag(flags, '--task'),
      pr: !!flags['--pr'],
    };
    if (flags['--branch'] !== undefined) options.branch = flags['--branch'];
    if (flags['--integration-branch'] !== undefined) {
      options.integrationBranch = flags['--integration-branch'];
    }
    if (!flags['--apply']) {
      return { mode: 'dry-run', applied: false,
        ...planMergeStep(ctx, options) };
    }
    const applied = applyMergeStep(ctx, options);
    // A rolled-back or conflicted step is a handled outcome reported on
    // stdout, but it is not a success: propagate a non-zero exit so
    // supervisors/runners cannot mistake it for a landed merge.
    if (io && (applied.outcome === 'rolled-back'
        || applied.outcome === 'conflict')) {
      io.exitCode = 1;
    }
    return { mode: 'applied', applied: true, ...applied };
  }
  throw err('INVALID_ARGS', `unknown plan subcommand '${sub}'`);
}
