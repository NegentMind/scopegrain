// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { configRel, resolveProjectRoot } from '../core/paths.mjs';
import { projectFlag, readInputFile, requireFlag } from './args.mjs';

// --- Product lifecycle verbs ---------------------------------------------
// Each verb previews read-only by default; --apply is create-only and every
// apply re-runs its prepare internally. Nothing is overwritten or merged.

export async function cmdAdopt(flags) {
  const { applyPlan, preflightPlan } = await import('../core/bootstrap.mjs');
  const { prepareWorkspace } = await import('../core/workspaces.mjs');
  const { prepareAdopt } = await import('../core/lifecycle.mjs');
  const project = projectFlag(flags);
  const report = prepareAdopt(project, { config: flags['--config'] });
  if (!flags['--apply']) return report;
  // --apply performs ONLY the binding actions the report marks adoptable:
  // workspace enrollment when it is missing and everything else is clean.
  // It never reinitializes, never overwrites and never ignores attention.
  const actions = [];
  if (report.status === 'adoptable' && report.workspace === null
      && report.config !== null) {
    const ctx = resolveContext({ project, config: report.configRel });
    const prepared = prepareWorkspace(ctx, {});
    const planned = preflightPlan(ctx.projectRoot, [prepared.file]);
    const result = applyPlan(ctx.projectRoot, planned);
    actions.push({ action: 'workspace-enrollment',
      path: prepared.file.rel, created: result.created });
  }
  return { ...report, mode: 'applied', applied: actions.length > 0, actions };
}

function lifecycleCtx(flags) {
  return resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
}

export async function cmdUpdate(flags) {
  const { applyUpdate, prepareUpdate } = await import('../core/lifecycle.mjs');
  const ctx = lifecycleCtx(flags);
  const options = {};
  if (flags['--reconcile']) options.reconcile = true;
  const result = flags['--apply']
    ? applyUpdate(ctx, options) : prepareUpdate(ctx, options);
  if (!flags['--diff']) return result;
  const { diffInvestigation, investigateProject }
    = await import('../discovery/semantic.mjs');
  return { ...result, discoveryDiff: diffInvestigation(ctx.config,
    investigateProject(ctx.projectRoot, { config: ctx.config })) };
}

export async function cmdBackup(flags) {
  const { applyBackup, prepareBackup } = await import('../core/lifecycle.mjs');
  const destination = requireFlag(flags, '--to');
  const ctx = lifecycleCtx(flags);
  return flags['--apply']
    ? applyBackup(ctx, { destination }) : prepareBackup(ctx, { destination });
}

export async function cmdRestore(flags) {
  const { applyRestore, prepareRestore } = await import('../core/lifecycle.mjs');
  const bundleRel = requireFlag(flags, '--from');
  const projectRoot = resolveProjectRoot(projectFlag(flags));
  return flags['--apply']
    ? applyRestore(projectRoot, bundleRel) : prepareRestore(projectRoot, bundleRel);
}

export async function cmdUninstall(flags) {
  const { applyUninstall, prepareUninstall } = await import('../core/lifecycle.mjs');
  const ctx = lifecycleCtx(flags);
  return flags['--apply'] ? applyUninstall(ctx) : prepareUninstall(ctx);
}

// Opt-in host activation: previews/applies generated proposals into
// project-local destinations only; global and merge-required entries are
// reported as skipped, never written.
export async function cmdHelper(sub, flags) {
  const { installHelper, listHelpers } = await import('../core/helpers.mjs');
  const ctx = lifecycleCtx(flags);
  if (sub === 'list') return { helpers: listHelpers(ctx) };
  if (sub === 'install') {
    const input = readInputFile(
      requireFlag(flags, '--input'), 'helper input');
    return installHelper(ctx, input);
  }
  throw err('INVALID_ARGS', `unknown helper subcommand '${sub}'`);
}

export async function cmdHost(sub, flags) {
  if (sub === 'gate') {
    const { gateProposal } = await import('../hosts/gate-proposal.mjs');
    const ctx = lifecycleCtx(flags);
    return gateProposal(ctx, { host: requireFlag(flags, '--host') });
  }
  if (sub === 'parity') {
    const { hostParity } = await import('../hosts/parity.mjs');
    const ctx = lifecycleCtx(flags);
    const options = {};
    if (Object.hasOwn(flags, '--hosts')) {
      options.hosts = flags['--hosts'].split(',')
        .map((h) => h.trim()).filter(Boolean);
    }
    return hostParity(ctx, options);
  }
  if (sub === 'manifest') {
    const { hostManifest } = await import('../hosts/host-manifest.mjs');
    const ctx = lifecycleCtx(flags);
    const options = { host: requireFlag(flags, '--host') };
    if (Object.hasOwn(flags, '--surface')) options.surface = flags['--surface'];
    return hostManifest(ctx, options);
  }
  const { applyActivation, prepareActivation } = await import('../hosts/activation.mjs');
  const options = { host: requireFlag(flags, '--host') };
  if (Object.hasOwn(flags, '--surface')) options.surface = flags['--surface'];
  if (flags['--gate-only']) options.gateOnly = true;
  const ctx = lifecycleCtx(flags);
  return flags['--apply']
    ? applyActivation(ctx, options) : prepareActivation(ctx, options);
}
