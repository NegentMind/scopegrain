// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { configRel, resolveInside } from '../core/paths.mjs';
import { assertSafeId } from '../core/identifiers.mjs';
import { decodeUtf8Strict, readFileLimited } from '../core/fsx.mjs';
import { loadLimits } from '../core/policy.mjs';
import { decimalInt, projectFlag, readInputFile, requireFlag } from './args.mjs';

export async function cmdDist(sub, rest, flags) {
  const d = await import('../core/distribution.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  if (sub === 'run') {
    const { runWorkflow } = await import('../core/workflow-runner.mjs');
    const doc = readInputFile(requireFlag(flags, '--input'), 'workflow input');
    return runWorkflow(ctx, doc,
      { resume: flags['--no-resume'] !== true });
  }
  if (sub === 'stack') {
    const input = readInputFile(requireFlag(flags, '--input'), 'stack input');
    return d.loadCatalogStack(ctx, input.sources ?? []);
  }
  if (sub === 'compose') {
    const input = readInputFile(requireFlag(flags, '--input'), 'compose input');
    return { composed: d.composeResource(input.base ?? '',
      input.layers ?? []) };
  }
  if (sub === 'validate') {
    const input = readInputFile(
      requireFlag(flags, '--input'), 'submission input');
    return { valid: true, submission: d.validateSubmission(input) };
  }
  if (sub === 'bundle-validate') {
    const input = readInputFile(requireFlag(flags, '--input'), 'bundle input');
    return { valid: true, bundle: d.validateBundle(input) };
  }
  if (sub === 'extension-register') {
    const input = readInputFile(
      requireFlag(flags, '--input'), 'extension input');
    return d.registerExtension(ctx, input);
  }
  if (sub === 'extension-list') {
    return { extensions: d.listRegistry(ctx, 'extensions') };
  }
  if (sub === 'extension-activate' || sub === 'extension-deactivate') {
    return d.setExtensionState(ctx, rest[0],
      sub === 'extension-activate' ? 'active' : 'disabled');
  }
  if (sub === 'bundle-install') {
    const input = readInputFile(
      requireFlag(flags, '--input'), 'bundle install input');
    return d.installBundle(ctx, input.bundle, input.sources ?? [],
      { apply: flags['--apply'] === true });
  }
  if (sub === 'bundle-mount') {
    return d.mountBundle(ctx, rest[0]);
  }
  if (sub === 'bundle-unmount') {
    return d.unmountBundle(ctx, rest[0]);
  }
  if (sub === 'bundle-uninstall') {
    const keepFiles = flags['--keep-files'] === true;
    if (flags['--apply']) {
      return d.uninstallBundle(ctx, rest[0], { keepFiles });
    }
    assertSafeId(rest[0], 'bundle id');
    const provRel = configRel(ctx, `bundles/${rest[0]}/provenance.json`);
    const provAbs = resolveInside(
      ctx.projectRoot, provRel, 'bundle provenance');
    let provSt = null;
    try { provSt = fs.lstatSync(provAbs); }
    catch (e) { if (!e || e.code !== 'ENOENT') throw e; }
    if (provSt === null || provSt.isSymbolicLink() || !provSt.isFile()) {
      throw err('NOT_FOUND', `bundle '${rest[0]}' is not installed`);
    }
    const limited = readFileLimited(provAbs, loadLimits().maxDocumentBytes);
    if (limited.exceeded) throw err('DOCUMENT_TOO_LARGE', provRel);
    let prov;
    try {
      prov = JSON.parse(
        decodeUtf8Strict(limited.content, 'MALFORMED', provRel));
    } catch (e) {
      if (e && e.code === 'MALFORMED') throw e;
      throw err('MALFORMED',
        `bundle provenance is not valid JSON: ${provRel}`);
    }
    const mountedKeys = d.loadMounted(ctx).entries
      .filter((e) => e.bundle === rest[0])
      .map((e) => `${e.kind}/${e.id}`);
    return {
      mode: 'dry-run', applied: false,
      plan: {
        verb: 'dist bundle-uninstall', bundle: rest[0], keepFiles,
        unmount: mountedKeys,
        deleteCandidates: keepFiles ? []
          : [...(prov.files ?? []).map((f) => f.rel), provRel],
        note: 'files diverging from provenance are left behind',
      },
    };
  }
  if (sub === 'mounted-list') {
    return { mounted: d.loadMounted(ctx).entries };
  }
  if (sub === 'extension-remove') {
    if (flags['--apply']) return d.removeExtension(ctx, rest[0]);
    assertSafeId(rest[0], 'extension id');
    const ext = d.listRegistry(ctx, 'extensions')
      .find((e) => e.id === rest[0]);
    if (!ext) {
      throw err('NOT_FOUND', `extension '${rest[0]}' not registered`);
    }
    if (ext.state === 'active') {
      throw err('CONFLICT',
        `extension '${rest[0]}' is active; deactivate before removing`);
    }
    return {
      mode: 'dry-run', applied: false,
      plan: { verb: 'dist extension-remove', id: rest[0], extension: ext },
    };
  }
  if (sub === 'preset-remove') {
    if (flags['--apply']) return d.removePreset(ctx, rest[0]);
    assertSafeId(rest[0], 'preset id');
    const preset = d.listRegistry(ctx, 'presets')
      .find((p) => p.id === rest[0]);
    if (!preset) {
      throw err('NOT_FOUND', `preset '${rest[0]}' not registered`);
    }
    return {
      mode: 'dry-run', applied: false,
      plan: { verb: 'dist preset-remove', id: rest[0], preset },
    };
  }
  if (sub === 'preset-register') {
    const input = readInputFile(requireFlag(flags, '--input'), 'preset input');
    return d.registerPreset(ctx, input);
  }
  if (sub === 'preset-list') {
    return { presets: d.listRegistry(ctx, 'presets') };
  }
  if (sub === 'selftest') {
    return d.selfTestDist(ctx);
  }
  if (sub === 'journal') {
    return d.readDistJournal(ctx, {
      tail: flags['--tail'] === undefined ? null
        : decimalInt(flags['--tail'], '--tail'),
      registry: flags['--registry'] ?? null,
      op: flags['--op'] ?? null,
      id: flags['--id'] ?? null,
    });
  }
  if (sub === 'pack') {
    const { packDirectory } = await import('../core/packaging.mjs');
    return packDirectory(ctx, requireFlag(flags, '--source'),
      requireFlag(flags, '--out'));
  }
  throw err('INVALID_ARGS', `unknown dist subcommand '${sub}'`);
}
