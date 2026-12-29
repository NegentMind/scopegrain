// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { decodeUtf8Strict } from '../core/fsx.mjs';

// --with is a comma-separated list (one value flag, like --scope/--skills):
// an empty element is malformed argv, never silently dropped.
export function withSelection(raw) {
  if (raw === undefined) return [];
  const parts = raw.split(',').map((s) => s.trim());
  if (parts.some((p) => p === '')) {
    throw err('INVALID_ARGS',
      '--with expects comma-separated family:name values');
  }
  return parts;
}

export async function cmdCatalog(sub, positional, flags) {
  const { checkCatalog, getResource, legacyGet, legacyList, loadCatalog, loadWorkspaceCatalog, resolveEccSelection } = await import('../core/catalog.mjs');
  if (flags['--config'] && !flags['--project']) {
    throw err('INVALID_ARGS', '--config requires --project');
  }
  // --project binds to the workspace snapshot; otherwise installation
  // (labelled so the two sources are never confused).
  const ctx = flags['--project']
    ? resolveContext({ project: flags['--project'], config: flags['--config'] })
    : null;
  const bound = ctx
    ? loadWorkspaceCatalog(ctx, { requireSelection: sub === 'select' })
    : null;
  const source = ctx ? 'workspace-snapshot' : 'installation';
  if (sub === 'select') {
    const catalog = bound ?? loadCatalog({});
    const selection = resolveEccSelection(catalog, {
      profile: flags['--profile'],
      with: withSelection(flags['--with']),
    });
    return {
      source,
      profile: selection.profile,
      capabilities: selection.capabilities,
      tiers: selection.tiers,
      counts: selection.counts,
      bytes: selection.bytes,
      entries: selection.entries.map(
        ({ kind, id, tier }) => ({ kind, id, tier })),
    };
  }
  if (sub === 'legacy') {
    return { source, ...legacyList({ kind: positional[0] }, {}) };
  }
  if (sub === 'legacy-show') {
    return { source, ...legacyGet(positional[0], positional[1], {}) };
  }
  if (sub === 'list') {
    const catalog = bound ?? loadCatalog({});
    const kind = positional[0];
    const entries = kind
      ? catalog.entries.filter((e) => e.kind === kind)
      : catalog.entries;
    if (kind && !catalog.entries.some((e) => e.kind === kind)) {
      throw err('CATALOG_UNKNOWN_KIND', `unknown catalog kind '${kind}'`);
    }
    return {
      source,
      entries: entries.map(({ kind: k, id, description, path: p }) =>
        ({ kind: k, id, description, path: p })),
      aliases: (catalog.aliases ?? []).map((a) => ({
        kind: a.kind, id: a.id, mode: a.mode ?? null,
        default: a.default === true, target: a.target,
        targetMode: a.targetMode ?? null, parameters: a.parameters ?? {},
      })),
    };
  }
  if (sub === 'show') {
    const r = bound
      ? getResource(positional[0], positional[1], { catalog: bound })
      : getResource(positional[0], positional[1], {});
    return {
      source,
      kind: r.kind, id: r.id, path: r.path,
      requestedId: r.requestedId, canonicalId: r.canonicalId,
      resolvedVia: r.resolvedVia,
      ...(r.overlay ? { overlay: r.overlay } : {}),
      ...(r.overridePath ? {
        overridePath: r.overridePath,
        overriddenFrom: r.overriddenFrom,
      } : {}),
      description: r.description,
      ...(r.meta ? { meta: r.meta } : {}),
      content: decodeUtf8Strict(r.content,
        'CATALOG_MALFORMED', `catalog resource ${r.kind}/${r.id}`),
    };
  }
  if (sub === 'check') {
    const report = bound
      ? { ok: true, issues: [], entries: bound.entries.length,
          integrity: bound.integrity, warnings: bound.warnings }
      : checkCatalog({});
    if (!report.ok) {
      throw err('CATALOG_INVALID',
        `catalog check failed: ${report.issues.map((i) => i.message).join(' | ')}`);
    }
    return { source, ...report };
  }
  throw err('INVALID_ARGS', `unknown catalog subcommand '${sub}'`);
}
