// SPDX-License-Identifier: Apache-2.0
import path from 'node:path';
import crypto from 'node:crypto';
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import {
  assertDestination, configRel, resolveInside, resolveProjectRoot,
} from '../core/paths.mjs';
import { lstatOrNull, readFileLimited } from '../core/fsx.mjs';
import { loadLimits } from '../core/policy.mjs';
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

const HELPER_RUNTIMES = ['node', 'sh', 'pwsh', 'python'];

// Preview for `helper install`: the same input contract and conflict gates
// core/helpers.mjs enforces, evaluated without touching the filesystem.
// Kept next to the caller because helpers.mjs exposes no prepare/apply split.
function previewHelperInstall(ctx, input, listHelpers) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw err('INVALID_VALUE', 'helper input must be an object');
  }
  for (const k of Object.keys(input)) {
    if (!['id', 'source', 'runtime', 'description'].includes(k)) {
      throw err('UNKNOWN_KEY', `helper input has unknown key '${k}'`);
    }
  }
  if (typeof input.id !== 'string'
      || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(input.id)) {
    throw err('INVALID_VALUE', 'helper id must be a slug');
  }
  if (!HELPER_RUNTIMES.includes(input.runtime)) {
    throw err('INVALID_VALUE',
      `runtime must be one of ${HELPER_RUNTIMES.join(', ')}`);
  }
  const srcRel = assertDestination(input.source, 'helper source');
  const srcAbs = resolveInside(ctx.projectRoot, srcRel, 'helper source');
  const st = lstatOrNull(srcAbs);
  if (!st || !st.isFile() || st.isSymbolicLink()) {
    throw err('NOT_FOUND', `helper source ${srcRel} is not a regular file`);
  }
  const content = readFileLimited(srcAbs, loadLimits().maxDocumentBytes);
  if (content.exceeded) throw err('DOCUMENT_TOO_LARGE', srcRel);
  const sha256 = crypto.createHash('sha256')
    .update(content.content).digest('hex');
  const base = path.basename(srcRel).replace(/[^A-Za-z0-9._-]/g, '_');
  const destRel = `${configRel(ctx, 'helpers')}/${input.id}-${base}`;
  if (lstatOrNull(resolveInside(ctx.projectRoot, destRel, 'helper dest'))) {
    throw err('CONFLICT', `helper destination ${destRel} already exists`);
  }
  if (listHelpers(ctx).some((h) => h.id === input.id)) {
    throw err('CONFLICT', `helper id '${input.id}' is already registered`);
  }
  return {
    mode: 'dry-run', applied: false,
    plan: {
      verb: 'helper install', id: input.id, file: destRel, source: srcRel,
      sha256, runtime: input.runtime, contract: 'json-stdio',
      description: typeof input.description === 'string'
        ? input.description : '',
    },
  };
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
    return flags['--apply']
      ? installHelper(ctx, input)
      : previewHelperInstall(ctx, input, listHelpers);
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
