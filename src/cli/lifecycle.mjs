// SPDX-License-Identifier: Apache-2.0
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import {
  assertDestination, assertOperationalWritable, configRel,
  isSameOrAncestor, resolveInside, resolveOperationalForContext,
  resolveProjectRoot,
} from '../core/paths.mjs';
import { lstatOrNull, readFileLimited } from '../core/fsx.mjs';
import { loadLimits } from '../core/policy.mjs';
import { projectFlag, readJsonInput, requireFlag } from './args.mjs';
import {
  ARTIFACT_FORMAT, MAX_ARTIFACT_BYTES, buildArchive, decryptBytes,
  encryptBytes, loadRecipientList, loadRecipientPrivateKey, parseArchive,
  parseArtifactHeader,
} from './backup-crypto.mjs';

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
    // Creation seam (724, cli/creation.mjs pattern from 723): the
    // workspace descriptor lives under paths.state, so enrollment
    // preflights/applies under the operational root and fails closed
    // typed under diverged/malformed arbitration. No env = local.
    const rootAbs = resolveOperationalForContext(ctx).rootAbs;
    const planned = preflightPlan(rootAbs, [prepared.file]);
    assertOperationalWritable(resolveOperationalForContext(ctx),
      'workspace enrollment');
    const result = applyPlan(rootAbs, planned);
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
  // --reconcile --apply re-pins discovery (task 804): the pre-apply ctx is
  // stale, so reload the config before diffing instead of reporting a
  // fingerprint the update just repaired.
  const diffCtx = flags['--apply'] ? lifecycleCtx(flags) : ctx;
  const { diffInvestigation, investigateProject }
    = await import('../discovery/semantic.mjs');
  return { ...result, discoveryDiff: diffInvestigation(diffCtx.config,
    investigateProject(diffCtx.projectRoot, { config: diffCtx.config })) };
}

// --- encrypted backup layer (task 445) -------------------------------------
// Additional declared layer over the plain v1 bundle: core backup/restore
// format is unchanged and the plain path below is byte-identical to before.
// Encrypted artifacts (`*.sgbackup`, format SGBACKUP1 in backup-crypto.mjs)
// wrap the same manifest+payloads. Recipients are named by public-key
// fingerprint only; private key material is never read for backup, never
// written to any file, and never included in a result object.

function readProjectBytes(root, rel, label) {
  const abs = resolveInside(root, rel, label);
  const st = lstatOrNull(abs);
  if (!st) throw err('RESTORE_BUNDLE_MISSING', `${label} not found: ${rel}`);
  if (!st.isFile() || st.isSymbolicLink()) {
    throw err('BACKUP_ARTIFACT_MALFORMED', `${label} is not a regular file: ${rel}`);
  }
  return fs.readFileSync(abs);
}

function readArtifactBytes(root, rel) {
  const canonical = assertDestination(rel, 'encrypted artifact');
  const abs = resolveInside(root, canonical, 'encrypted artifact');
  const st = lstatOrNull(abs);
  if (!st) throw err('RESTORE_BUNDLE_MISSING', `encrypted artifact not found: ${rel}`);
  if (!st.isFile() || st.isSymbolicLink()) {
    throw err('BACKUP_ARTIFACT_MALFORMED', 'encrypted artifact is not a regular file');
  }
  if (st.size > MAX_ARTIFACT_BYTES) {
    throw err('BACKUP_ARTIFACT_MALFORMED',
      `encrypted artifact exceeds ${MAX_ARTIFACT_BYTES} bytes`);
  }
  return fs.readFileSync(abs);
}

async function writeProjectBytesExclusive(root, rel, content) {
  const { applyPlan } = await import('../core/bootstrap.mjs');
  const abs = resolveInside(root, rel, 'backup output');
  if (lstatOrNull(abs)) {
    throw err('PLAN_CONFLICT', `destination already exists: ${rel}`);
  }
  return applyPlan(root, [{ rel, content }]);
}

// The encrypted artifact must not live inside a backup source (it would be
// swept into the next plain bundle, and the staging bundle must not either).
function assertArtifactOutsideSources(ctx, destRel) {
  const sources = [ctx.configPath,
    ctx.configDir === '.' ? 'discovery.json' : `${ctx.configDir}/discovery.json`,
    ctx.configDir === '.' ? 'catalog.json' : `${ctx.configDir}/catalog.json`,
    ...Object.values(ctx.config.paths)];
  for (const src of sources) {
    if (isSameOrAncestor(src, destRel)) {
      throw err('BACKUP_DESTINATION_OVERLAP',
        `encrypted artifact '${destRel}' is inside backup source '${src}'`);
    }
  }
}

function stagingRelFor(destRel) {
  return `${destRel}.staging-${crypto.randomBytes(8).toString('hex')}`;
}

function removeStaging(root, stagingRel) {
  const abs = resolveInside(root, stagingRel, 'backup staging');
  try { fs.rmSync(abs, { recursive: true, force: true }); }
  catch { /* best effort: the transient staging tree is named by us */ }
}

async function buildStagedArchive(ctx, stagingRel) {
  const { applyBackup } = await import('../core/lifecycle.mjs');
  const applied = applyBackup(ctx, { destination: stagingRel });
  const manifestBytes = readProjectBytes(
    ctx.projectRoot, `${stagingRel}/manifest.json`, 'staged manifest');
  let manifest;
  try {
    manifest = JSON.parse(manifestBytes.toString('utf8'));
  } catch {
    throw err('BACKUP_ARTIFACT_MALFORMED', 'staged manifest is not valid JSON');
  }
  const payloads = manifest.entries.map((e) => readProjectBytes(
    ctx.projectRoot, `${stagingRel}/files/${e.rel}`, 'staged payload'));
  return { applied, archive: buildArchive({ kind: 'bundle', manifest }, payloads) };
}

export async function cmdBackup(flags) {
  const { applyBackup, prepareBackup } = await import('../core/lifecycle.mjs');
  const destination = requireFlag(flags, '--to');
  const ctx = lifecycleCtx(flags);
  const encryptFile = flags['--encrypt-file'];
  const wantEncrypt = flags['--encrypt'] === true || encryptFile !== undefined;
  const recipientValue = flags['--recipient'];
  if (wantEncrypt) {
    if (!recipientValue) {
      throw err('INVALID_ARGS',
        '--encrypt/--encrypt-file requires --recipient <public-key.pem[,public-key.pem]>');
    }
    const destRel = assertDestination(destination, 'destination');
    if (!destRel.endsWith('.sgbackup')) {
      throw err('INVALID_ARGS',
        'encrypted backup --to must name a *.sgbackup artifact');
    }
    assertArtifactOutsideSources(ctx, destRel);
    const recipients = loadRecipientList(recipientValue);
    const fingerprints = recipients.map((r) => r.fingerprint);
    if (encryptFile !== undefined) {
      const srcRel = assertDestination(encryptFile, '--encrypt-file');
      const content = readProjectBytes(ctx.projectRoot, srcRel, 'custody source');
      const digest = crypto.createHash('sha256').update(content).digest('hex');
      if (!flags['--apply']) {
        return {
          mode: 'dry-run', destination: destRel, encrypted: true,
          format: ARTIFACT_FORMAT, recipients: fingerprints,
          custody: { source: srcRel, bytes: content.length, sha256: digest },
        };
      }
      const archive = buildArchive(
        { kind: 'file', bytes: content.length, sha256: digest }, [content]);
      const artifact = encryptBytes(archive, recipients);
      await writeProjectBytesExclusive(ctx.projectRoot, destRel, artifact);
      return {
        mode: 'applied', destination: destRel, encrypted: true,
        format: ARTIFACT_FORMAT, recipients: fingerprints, created: 1,
        files: [destRel], artifactBytes: artifact.length,
        custody: { source: srcRel, bytes: content.length, sha256: digest },
      };
    }
    const stagingRel = stagingRelFor(destRel);
    if (!flags['--apply']) {
      const preview = prepareBackup(ctx, { destination: stagingRel });
      return {
        mode: 'dry-run', destination: destRel, encrypted: true,
        format: ARTIFACT_FORMAT, recipients: fingerprints,
        status: preview.status, entries: preview.entries,
        issues: preview.issues, counts: preview.counts,
      };
    }
    let built;
    try {
      built = await buildStagedArchive(ctx, stagingRel);
    } finally {
      removeStaging(ctx.projectRoot, stagingRel);
    }
    const artifact = encryptBytes(built.archive, recipients);
    await writeProjectBytesExclusive(ctx.projectRoot, destRel, artifact);
    return {
      mode: 'applied', destination: destRel, encrypted: true,
      format: ARTIFACT_FORMAT, recipients: fingerprints,
      created: 1, files: [destRel], manifest: null,
      artifactBytes: artifact.length,
      entries: built.applied.files.length - 1,
      skipped: built.applied.skipped, issues: built.applied.issues,
    };
  }
  if (recipientValue) {
    throw err('INVALID_ARGS', '--recipient requires --encrypt or --encrypt-file');
  }
  return flags['--apply']
    ? applyBackup(ctx, { destination }) : prepareBackup(ctx, { destination });
}

export async function cmdRestore(flags) {
  const { applyRestore, prepareRestore } = await import('../core/lifecycle.mjs');
  const bundleRel = requireFlag(flags, '--from');
  const projectRoot = resolveProjectRoot(projectFlag(flags));
  const decryptFile = flags['--decrypt-file'];
  const keyValue = flags['--key'];
  if (decryptFile !== undefined) {
    if (!keyValue) {
      throw err('INVALID_ARGS', '--decrypt-file requires --key <private-key.pem>');
    }
    const artifactRel = assertDestination(bundleRel, 'bundle');
    if (!artifactRel.endsWith('.sgbackup')) {
      throw err('INVALID_ARGS',
        '--decrypt-file --from must name a *.sgbackup custody artifact');
    }
    const destRel = assertDestination(decryptFile, '--decrypt-file');
    if (destRel === artifactRel) {
      throw err('INVALID_ARGS', '--decrypt-file destination must differ from --from');
    }
    const recipient = loadRecipientPrivateKey(keyValue);
    const plain = decryptBytes(readArtifactBytes(projectRoot, artifactRel), recipient);
    const parsed = parseArchive(plain);
    if (parsed.kind !== 'file') {
      throw err('BACKUP_ARTIFACT_MALFORMED',
        'artifact is an encrypted bundle, not a custody file (omit --decrypt-file to restore it)');
    }
    const sha = crypto.createHash('sha256').update(parsed.content).digest('hex');
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', bundle: artifactRel, encrypted: true,
        format: ARTIFACT_FORMAT, decryptFile: destRel,
        bytes: parsed.content.length, sha256: sha,
      };
    }
    await writeProjectBytesExclusive(projectRoot, destRel, parsed.content);
    return {
      mode: 'applied', bundle: artifactRel, encrypted: true,
      format: ARTIFACT_FORMAT, decryptFile: destRel, created: 1,
      files: [destRel], bytes: parsed.content.length, sha256: sha,
    };
  }
  if (keyValue) {
    const artifactRel = assertDestination(bundleRel, 'bundle');
    if (!artifactRel.endsWith('.sgbackup')) {
      throw err('INVALID_ARGS',
        '--key is only valid with an encrypted *.sgbackup bundle');
    }
    const recipient = loadRecipientPrivateKey(keyValue);
    const artifact = readArtifactBytes(projectRoot, artifactRel);
    const { header } = parseArtifactHeader(artifact);
    const fingerprints = header.recipients.map((r) => r.fingerprint);
    const parsed = parseArchive(decryptBytes(artifact, recipient));
    if (parsed.kind !== 'bundle') {
      throw err('BACKUP_ARTIFACT_MALFORMED',
        'artifact is a custody file, not an encrypted bundle (use --decrypt-file)');
    }
    // Authentication (GCM) and every payload hash (parseArchive) already
    // passed before anything is materialized. The transient staging bundle
    // is deleted before returning, in preview and apply alike.
    const stagingRel = stagingRelFor(artifactRel);
    const { applyPlan } = await import('../core/bootstrap.mjs');
    const createdAbs = [];
    try {
      const manifestText = JSON.stringify(parsed.manifest, null, 2) + '\n';
      const slice = applyPlan(projectRoot, [
        { rel: `${stagingRel}/manifest.json`, content: manifestText },
      ]);
      for (const rel of slice.files) {
        createdAbs.push(resolveInside(projectRoot, rel, 'restore staging'));
      }
      for (const file of parsed.files) {
        const written = applyPlan(projectRoot, [{
          rel: `${stagingRel}/files/${file.rel}`, content: file.content,
        }]);
        for (const rel of written.files) {
          createdAbs.push(resolveInside(projectRoot, rel, 'restore staging'));
        }
      }
      const result = flags['--apply']
        ? applyRestore(projectRoot, stagingRel)
        : prepareRestore(projectRoot, stagingRel);
      return {
        ...result, bundle: artifactRel, encrypted: true,
        format: ARTIFACT_FORMAT, recipients: fingerprints,
      };
    } catch (e) {
      for (const p of createdAbs) {
        try { fs.rmSync(p, { force: true }); } catch { /* best effort */ }
      }
      throw e;
    } finally {
      removeStaging(projectRoot, stagingRel);
    }
  }
  if (bundleRel.endsWith('.sgbackup')) {
    throw err('INVALID_ARGS',
      'encrypted bundle requires --key <private-key.pem>');
  }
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
    const input = readJsonInput(flags, 'helper input');
    return flags['--apply']
      ? installHelper(ctx, input)
      : previewHelperInstall(ctx, input, listHelpers);
  }
  throw err('INVALID_ARGS', `unknown helper subcommand '${sub}'`);
}

function parseMinRiskFlag(flags) {
  if (!Object.hasOwn(flags, '--min-risk')) return undefined;
  const raw = flags['--min-risk'];
  if (!['medium', 'high', 'critical'].includes(raw)) {
    throw err('INVALID_ARGS',
      `--min-risk must be medium|high|critical; got '${raw}'`);
  }
  return { minRisk: raw };
}

export async function cmdHost(sub, flags) {
  if (sub === 'gate') {
    const { gateProposal } = await import('../hosts/gate-proposal.mjs');
    const options = { host: requireFlag(flags, '--host') };
    const minRisk = parseMinRiskFlag(flags);
    if (minRisk) options.toolRisk = minRisk;
    if (Object.hasOwn(flags, '--shell')) {
      const shell = flags['--shell'];
      if (!['cmd', 'posix', 'powershell', 'pwsh'].includes(shell)) {
        throw err('INVALID_ARGS',
          `--shell must be cmd|posix|powershell|pwsh; got '${shell}'`);
      }
      options.shell = shell;
    }
    const ctx = lifecycleCtx(flags);
    return gateProposal(ctx, options);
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
  if (Object.hasOwn(flags, '--entry')) options.select = flags['--entry'];
  if (flags['--gate-only']) options.gateOnly = true;
  const minRisk = parseMinRiskFlag(flags);
  if (minRisk) options.toolRisk = minRisk;
  const ctx = lifecycleCtx(flags);
  return flags['--apply']
    ? applyActivation(ctx, options) : prepareActivation(ctx, options);
}
