// SPDX-License-Identifier: Apache-2.0
// Opt-in host activation: previews and applies generated native proposals
// into project-local host destinations (e.g. .claude/skills/<n>/SKILL.md).
//
// Boundaries, mirroring the bootstrap contract:
// - preview mirrors preflightPlan semantics WITHOUT throwing, so callers
//   can report create|conflict|noop per destination;
// - apply delegates the write to applyPlan, which re-runs the throwing
//   preflightPlan immediately before `wx` creation and rolls back only
//   the files it created;
// - create-only: an existing identical file is noop, anything else is
//   conflict and blocks the whole apply; a conflicting `sharedConfig`
//   destination additionally reports its exact manual merge procedure;
// - destinations are canonical project-relative paths only. Global host
//   paths (~/...) and merge-required fragments (shared config files) are
//   classified manual-only and never written;
// - proposal bytes are re-derived from catalog + policy at call time, so
//   a hand-edited proposal file can never propagate into a destination.
import path from 'node:path';
import { err } from '../core/errors.mjs';
import { lstatOrNull, readFileLimited } from '../core/fsx.mjs';
import {
  RESERVED_PREFIXES, isSameOrAncestor, portableKey, resolveInside,
  toCanonicalRelative,
} from '../core/paths.mjs';
import { KNOWN_HOSTS, configDirOf } from '../core/config.mjs';
import { loadCatalog, loadWorkspaceCatalog } from '../core/catalog.mjs';
import { applyPlan, INSTALL_ROOT } from '../core/bootstrap.mjs';
import { renderNativeAdapters, effectiveSupportTier } from './native.mjs';
import { renderAdapters } from './render.mjs';
import { HOST_HOME_ROOTS, isHostHomeToken, renderHostHome } from './home.mjs';

// Entry kinds that merge into a SHARED host configuration file (possibly
// user-owned). They are review fragments, never whole new files, so
// activation never writes them. One bounded exception (task 537, verified
// against codex-cli 0.125.0): the two Codex fragments that both target the
// project `.codex/config.toml` are synthesized into that file whole-file
// when it does not exist yet (or is already byte-identical) — see
// synthesizeCodexProjectConfig below. An existing divergent file stays a
// manual merge, exactly like every other MERGE_KINDS entry.
const MERGE_KINDS = new Set(['agent-declaration', 'mcp', 'settings']);
// Global host destination: any documented home spelling ('~/...', '~\...',
// '%USERPROFILE%\...', '$HOME/...', '${HOME}/...', '$env:USERPROFILE\...').
// One recognizer lives in home.mjs (task 677): a win32-spelled global path
// must be classified manual-only BEFORE canonicalization, otherwise it looks
// like a project-relative destination and could be written inside the
// project.
const isGlobalDestination = (destination) => isHostHomeToken(destination);

// Exact manual-merge procedure per shared host config destination. There is
// deliberately no automatic merge: the ordering/merge semantics of several
// PreToolUse groups in these host files are not verified, and a wrong guess
// installs a gate that never runs (silent fail-open) while rewriting a
// user-owned file outside the create-only contract.
const SHARED_CONFIG_MERGE = Object.freeze({
  '.devin/hooks.v1.json': 'back up and rename the existing file aside, run '
    + '`host activate --host devin --gate-only --apply` so the bridge and a '
    + 'hooks file containing only the Scopegrain group are created, then merge '
    + 'your saved groups back into that `PreToolUse` array by hand — the '
    + 'Scopegrain group keeps `timeout: 15` and its absolute bridge path',
  '.agents/hooks.json': 'back up and rename the existing file aside, run '
    + '`host activate --host antigravity --surface app-cli --gate-only --apply` '
    + 'so the bridge and a hooks file containing only the `scopegrain-gate` '
    + 'key are created, then merge your saved top-level keys back next to that '
    + 'key by hand — the key and its absolute bridge path stay unchanged',
  '.codex/config.toml': 'merge the [agents.*] declarations from '
    + 'integrations/native/codex/agents-fragment.toml and '
    + '[mcp_servers.scopegrain] from integrations/codex-mcp.toml into the '
    + 'existing file by hand (activation only creates it whole-file when '
    + 'it does not exist), keep the merged file unversioned because it '
    + 'embeds machine-local absolute paths, then trust the project in '
    + `your user Codex config (${renderHostHome(`${HOST_HOME_ROOTS.codex}/config.toml`)}) `
    + '— Scopegrain never '
    + 'writes that file (see docs/native-hosts.md, Codex section)',
  '.vscode/settings.json': 'merge {"chat.promptFiles": true} from '
    + 'integrations/native/copilot/.vscode/settings.json into your '
    + 'workspace settings by hand, keeping every existing user setting '
    + 'untouched — Scopegrain never rewrites an editor settings file',
});

function sharedConfigGuidance(rel) {
  return SHARED_CONFIG_MERGE[rel]
    ?? 'merge the generated proposal into the existing file by hand';
}

// Codex project config synthesis (task 537). Both Codex fragments target
// the project `.codex/config.toml`: the [agents.*] declarations fragment
// (rendered by native.mjs into integrations/native/codex/) and the
// [mcp_servers.scopegrain] fragment (rendered by render.mjs into
// integrations/codex-mcp.toml at init). Verified against codex-cli
// 0.125.0 in a disposable project: concatenated into one file they are
// valid TOML (15 agent declarations + the MCP server), and `codex mcp
// list/get` shows scopegrain once the directory is trusted in the user
// config — a `-c projects...trust_level=...` override does NOT make the
// project file load, so trust stays an operator step in the user config
// that Scopegrain never writes (docs/native-hosts.md, Codex section).
// Synthesis is create-only: callers only use it when the destination is
// absent or byte-identical; an existing divergent file remains manual.
function stripLeadingFragmentComments(text) {
  const lines = String(text).split('\n');
  let i = 0;
  while (i < lines.length
      && (lines[i].trim() === '' || lines[i].trim().startsWith('#'))) {
    i += 1;
  }
  return lines.slice(i).join('\n').replace(/\n+$/, '');
}

function synthesizeCodexProjectConfig(agentsFragment, mcpFragment) {
  const agents = stripLeadingFragmentComments(agentsFragment);
  const mcp = stripLeadingFragmentComments(mcpFragment);
  if (agents === '' || mcp === '') return null;
  return [
    '# generated-by: scopegrain (host activate --host codex, create-only)',
    '# Project Codex config synthesized from the two review fragments:',
    '# agents-fragment.toml ([agents.*] declarations) and codex-mcp.toml',
    '# ([mcp_servers.scopegrain]). Absolute paths are machine-local:',
    '# keep this file unversioned and regenerate with',
    '# `host activate --host codex --apply` after relocating the project',
    '# or installation. Codex loads project config only for trusted',
    '# projects (trust_level in the user config, ~/.codex/config.toml);',
    '# that operator step is documented in docs/native-hosts.md and is',
    '# never written by Scopegrain.',
    '',
    agents,
    '',
    mcp,
    '',
  ].join('\n');
}

function assertCtx(ctx) {
  const { projectRoot, configPath, config } = ctx || {};
  if (typeof projectRoot !== 'string' || !path.isAbsolute(projectRoot)) {
    throw err('INVALID_ADAPTER_INPUT', 'ctx.projectRoot must be absolute');
  }
  if (config === null || typeof config !== 'object'
      || !Array.isArray(config.hosts)) {
    throw err('INVALID_ADAPTER_INPUT', 'ctx.config.hosts must be an array');
  }
  const configRel = toCanonicalRelative(configPath, 'ctx.configPath');
  return { projectRoot, configRel, config };
}

// Non-throwing mirror of preflightPlan: identical checks (planned
// collisions, containment, links/non-files, bounded identical-bytes
// comparison) but reports an action per file instead of throwing.
function previewActions(projectRoot, files) {
  const collide = new Set();
  for (let i = 0; i < files.length; i++) {
    for (let j = i + 1; j < files.length; j++) {
      if (isSameOrAncestor(files[i].rel, files[j].rel)
          || isSameOrAncestor(files[j].rel, files[i].rel)) {
        collide.add(i);
        collide.add(j);
      }
    }
  }
  return files.map((f, i) => {
    if (collide.has(i)) {
      return { ...f, action: 'conflict',
        reason: 'planned destination collides with another' };
    }
    let abs;
    try {
      abs = resolveInside(
        projectRoot, f.rel, `activation destination ${f.rel}`);
    } catch (e) {
      return { ...f, action: 'conflict', reason: e.code || 'INVALID_PATH' };
    }
    const st = lstatOrNull(abs);
    if (!st) return { ...f, action: 'create' };
    if (st.isSymbolicLink() || !st.isFile()) {
      return { ...f, action: 'conflict',
        reason: 'destination is a link or directory' };
    }
    const incoming = Buffer.isBuffer(f.content)
      ? f.content : Buffer.from(f.content);
    const limited = readFileLimited(abs, incoming.length);
    if (limited.exceeded || !limited.content.equals(incoming)) {
      return { ...f, action: 'conflict',
        reason: f.sharedConfig === true
          ? 'destination exists with different content and is user-owned shared '
            + 'host configuration; activation never merges or overwrites it — '
            + `proposal to merge: ${f.source}; ${sharedConfigGuidance(f.rel)}`
          : 'destination exists with different content' };
    }
    return { ...f, action: 'noop' };
  });
}

// Shared pipeline for prepare/apply: validates context and selectors,
// re-renders proposals and classifies every activation-plan entry into
// applyable (project-local whole file) or skipped (manual-only).
/**
 * @param {any} ctx
 * @param {{host?: string, surface?: string, installRoot?: string,
 *   gateOnly?: boolean}} options
 */
export function buildActivation(ctx, {
  host, surface, installRoot, gateOnly = false,
} = {}) {
  const { projectRoot, configRel, config } = assertCtx(ctx);
  if (typeof host !== 'string' || !KNOWN_HOSTS.includes(host)) {
    throw err('UNKNOWN_HOST', `unknown host '${host}'`);
  }
  if (!config.hosts.includes(host)) {
    throw err('HOST_NOT_SELECTED', `host '${host}' is not in config.hosts`);
  }
  if (surface !== undefined
      && (typeof surface !== 'string' || surface === '')) {
    throw err('INVALID_ARGS', 'surface must be a non-empty string');
  }
  if (typeof gateOnly !== 'boolean') {
    throw err('INVALID_ARGS', 'gateOnly must be a boolean');
  }
  // Workspace catalog (not install catalog): mounted bundle resources
  // materialize as native bridges too — catalogDestRel of a mounted
  // entry resolves inside <configDir>/bundles/, which is a valid
  // project-local resource pointer for the bridge frontmatter.
  // No workspace snapshot means no mounted layer can exist — unless a
  // dangling mounted-catalog.json was hand-planted, which fails closed.
  const configDir = ctx.configDir ?? configDirOf(configRel);
  let catalog;
  try {
    catalog = loadWorkspaceCatalog({ ...ctx, configDir });
  } catch (e) {
    if (e.code !== 'WORKSPACE_CATALOG_MISSING') throw e;
    const dangling = lstatOrNull(path.join(
      projectRoot, configDir, 'mounted-catalog.json'));
    if (dangling) throw e;
    catalog = loadCatalog({ installRoot });
  }
  const { files: rendered, activationPlan,
    warnings: renderWarnings = [], readOnlyOmitted = [] } =
    renderNativeAdapters(config,
      { configRel, projectRoot, installRoot, catalog });
  const byRel = new Map(rendered.map((f) => [f.rel, f.content]));
  const warnings = [...renderWarnings];

  let entries = activationPlan.entries.filter((e) => e.host === host);
  if (gateOnly) {
    entries = entries.filter((e) => e.kind === 'hook-gate'
      || e.kind === 'hook-gate-bridge');
  }
  if (surface !== undefined) {
    if (!entries.some((e) => e.variant !== undefined)) {
      warnings.push(`surface '${surface}' ignored: ${host} emits `
        + 'no variant proposals');
    } else {
      const matched = entries.filter((e) => e.variant === undefined
        || e.variant === surface || (e.surfaces || []).includes(surface));
      if (!matched.some((e) => e.variant !== undefined)) {
        throw err('INVALID_ARGS',
          `surface '${surface}' matches no ${host} proposal`);
      }
      entries = matched;
    }
  } else if (entries.some((e) => e.selectionRequired === true)) {
    // Multi-variant hosts (policy marks every variant selectionRequired):
    // without a surface the plan mixes variants and collides on shared
    // destinations. Name the valid selectors instead of failing later
    // with an opaque PLAN_CONFLICT.
    const selectors = [...new Set(entries.flatMap((e) =>
      [e.variant, ...(e.surfaces ?? [])].filter(Boolean)))];
    throw err('INVALID_ARGS',
      `host '${host}' requires --surface `
      + `(declared surfaces: ${selectors.join(', ')})`);
  }

  // Codex whole-file synthesis (task 537): when BOTH merge fragments for
  // `.codex/config.toml` are selected and the destination does not exist
  // yet (or is already byte-identical to the synthesis), activation
  // creates it whole-file as sharedConfig instead of skipping both —
  // the same create-only contract as the Devin/Antigravity hook files.
  // An existing divergent file keeps both fragments skipped (manual
  // merge) and never blocks the rest of the activation. Synthesis
  // failure of any kind fails safe to that manual path. The user Codex
  // config (~/.codex/config.toml, which carries project trust) is never
  // touched: this writes only inside the project.
  const personalPluginsStyle = ctx.config?.personal?.pluginsStyle ?? null;
  let codexConfig = null;
  if (host === 'codex' && !gateOnly
      && personalPluginsStyle !== 'manual-merge') {
    const pair = entries.filter((e) => e.destination === '.codex/config.toml'
      && MERGE_KINDS.has(e.kind));
    const agentsEntry = pair.find((e) => e.kind === 'agent-declaration');
    const mcpEntry = pair.find((e) => e.kind === 'mcp');
    if (agentsEntry && mcpEntry) {
      try {
        const agentsFragment = byRel.get(agentsEntry.source);
        const { files: mcpFiles } = renderAdapters(config, {
          projectRoot,
          configPath: path.join(projectRoot, configRel),
          serverPath: path.resolve(
            installRoot ?? INSTALL_ROOT, 'src/mcp/server.mjs'),
        });
        const mcpFragment = mcpFiles.find((f) => f.host === 'codex')?.content;
        const content = agentsFragment !== undefined
          && mcpFragment !== undefined
          ? synthesizeCodexProjectConfig(agentsFragment, mcpFragment)
          : null;
        if (content !== null) {
          const dest = resolveInside(
            projectRoot, '.codex/config.toml', 'codex project config');
          const st = lstatOrNull(dest);
          let usable = !st;
          if (!usable && st.isFile()) {
            const limited = readFileLimited(
              dest, Buffer.byteLength(content));
            usable = !limited.exceeded
              && limited.content.equals(Buffer.from(content));
          }
          if (usable) {
            codexConfig = {
              content, source: mcpEntry.source, consumed: new Set(pair),
            };
          }
        }
      } catch {
        codexConfig = null;
        warnings.push('codex project config synthesis unavailable; '
          + 'the fragments stay manual-merge proposals');
      }
    }
  }

  const applyable = [];
  const skipped = [];
  for (const e of entries) {
    if (personalPluginsStyle === 'manual-merge') {
      skipped.push({ source: e.source, destination: e.destination,
        reason: 'personal plugins-style=manual-merge keeps every proposal manual' });
      continue;
    }
    if (personalPluginsStyle === 'host-plugin'
        && (e.kind === 'hook-gate' || e.kind === 'hook-gate-bridge')) {
      skipped.push({ source: e.source, destination: e.destination,
        reason: 'personal plugins-style=host-plugin keeps gate artifacts as proposals' });
      continue;
    }
    if (MERGE_KINDS.has(e.kind)) {
      if (codexConfig && codexConfig.consumed.has(e)) continue;
      skipped.push({ source: e.source, destination: e.destination,
        reason: 'requires manual merge into shared host configuration' });
      continue;
    }
    if (typeof e.destination !== 'string'
        || isGlobalDestination(e.destination)) {
      skipped.push({ source: e.source, destination: e.destination,
        reason: 'destination is a global host path; never auto-applied' });
      continue;
    }
    let rel;
    try {
      rel = toCanonicalRelative(e.destination, 'destination');
    } catch {
      skipped.push({ source: e.source, destination: e.destination,
        reason: 'destination is not a project-relative path' });
      continue;
    }
    // Reserved prefixes guard harness-owned roots (.git, node_modules,
    // legacy, .opencode). Activation destinations are host directories:
    // '.opencode' is the documented opencode host root, so it stays
    // applyable for opencode only. Any other reserved first segment is
    // classified skipped - never written, like every manual-only entry.
    const first = portableKey(rel.split('/')[0]);
    if (RESERVED_PREFIXES.has(first)
        && !(first === '.opencode' && host === 'opencode')) {
      skipped.push({ source: e.source, destination: e.destination,
        reason: `destination targets reserved prefix '${first}'` });
      continue;
    }
    const content = byRel.get(e.source);
    if (content === undefined) {
      skipped.push({ source: e.source, destination: e.destination,
        reason: 'proposal source was not generated' });
      continue;
    }
    applyable.push({ rel, content,
      source: e.source, kind: e.kind, format: e.format,
      ...(e.sharedConfig === true ? { sharedConfig: true } : {}) });
  }
  if (codexConfig) {
    applyable.push({ rel: '.codex/config.toml', content: codexConfig.content,
      source: codexConfig.source, kind: 'codex-config', sharedConfig: true });
  }
  // Identical proposals claiming one destination are not a conflict —
  // dedupe same rel+content pairs before the collision check. Same rel
  // with different bytes stays doubled and still collides downstream.
  const seen = new Set();
  for (let i = applyable.length - 1; i >= 0; i -= 1) {
    const f = applyable[i];
    const key = `${f.rel} ${Buffer.from(f.content).toString('base64')}`;
    if (seen.has(key)) applyable.splice(i, 1);
    else seen.add(key);
  }
  if (skipped.length > 0) {
    warnings.push(`${skipped.length} proposal(s) require manual merge or `
      + 'review and are never auto-applied');
  }
  if (skipped.some((s) => isGlobalDestination(String(s.destination)))) {
    warnings.push('one or more destinations are global host paths '
      + `(${renderHostHome('~/...')}); the harness never writes them`);
  }
  if (applyable.some((f) => f.rel === '.agents'
      || f.rel.startsWith('.agents/'))) {
    warnings.push('.agents destinations are a shared convention '
      + 'discoverable by more than one host; not product isolation');
  }
  const format = entries.some((e) => e.format === 'provisional')
    ? 'provisional' : 'documented-only';
  // Effective support tier for the SELECTED host+surface: metadata for the
  // operator (supported = validated native pilot, experimental = no
  // validated pilot). It never gates activation — the same explicit
  // --apply contract applies to both tiers.
  const supportTier = effectiveSupportTier(host, surface);
  return {
    projectRoot, applyable, skipped, warnings, format, supportTier, gateOnly,
    // Structured form of the declared read-only omissions (policy ids the
    // workspace catalog does not mount); empty on a full mount.
    readOnlyOmitted,
  };
}

const shape = (planned) => planned.map(
  ({ rel, action, source, kind, reason }) =>
    ({ rel, action, source, kind, ...(reason ? { reason } : {}) }));

// A divergent shared host config file is a documented manual-merge state, not
// an anomaly: disclose it separately so the operator learns that --apply will
// abort until it is reconciled by hand.
function sharedConfigConflicts(planned) {
  return planned.filter(
    (f) => f.sharedConfig === true && f.action === 'conflict');
}

function sharedConfigWarning(blocked) {
  return `${blocked.length} shared host config destination(s) already exist `
    + `(${blocked.map((f) => f.rel).join(', ')}); activation never merges or `
    + 'overwrites them, so --apply aborts until each one is reconciled by hand';
}

// The bootstrap preflight message is generic ("existing files block init").
// Activation knows which destinations collided and, for shared host config,
// the exact manual procedure, so it re-throws with that detail instead of
// letting the operator guess.
function conflictError(cause, host, blocked) {
  const paths = (Array.isArray(cause.conflicts) ? cause.conflicts : [])
    .map((c) => c.path).filter((p) => typeof p === 'string');
  // Only a content divergence has a merge procedure; a link or directory at a
  // shared destination is an anomaly the owner must resolve first.
  const mergeable = blocked.filter(
    (f) => String(f.reason).includes('different content'));
  const anomalous = blocked.length - mergeable.length;
  const shared = mergeable.length > 0
    ? '; shared host configuration is never merged or overwritten: '
      + mergeable.map((f) => `${f.rel} (proposal: ${f.source}) — `
        + sharedConfigGuidance(f.rel)).join(' | ')
    : '';
  const e = err('PLAN_CONFLICT',
    `nothing was written; ${paths.length || 'the planned'} destination(s) `
    + `conflict (${paths.join(', ') || 'see files'}). Reconcile each one by `
    + 'hand — a divergent file is replaced or removed by its owner — then '
    + `re-run \`host activate --host ${host} --apply\`${shared}`
    + (anomalous > 0
      ? '; a shared destination is a link or directory and must be fixed first'
      : ''));
  /** @type {any} */ (e).conflicts = cause.conflicts;
  return e;
}

// prepareActivation(ctx, {host, surface?}) -> dry-run preview.
// ctx is a resolveContext result (or the equivalent {projectRoot,
// configPath, config}); surface optionally selects a variant id or one of
// its declared surfaces. Writes nothing.
/**
 * @param {any} ctx
 * @param {{host?: string, surface?: string, installRoot?: string,
 *   gateOnly?: boolean}} options
 */
export function prepareActivation(ctx, {
  host, surface, installRoot, gateOnly = false,
} = {}) {
  const plan = buildActivation(ctx, { host, surface, installRoot, gateOnly });
  const planned = previewActions(plan.projectRoot, plan.applyable);
  const blocked = sharedConfigConflicts(planned);
  return {
    mode: 'dry-run',
    host,
    surface: surface ?? null,
    format: plan.format,
    supportTier: plan.supportTier,
    gateOnly: plan.gateOnly,
    files: shape(planned),
    skipped: plan.skipped,
    readOnlyOmitted: plan.readOnlyOmitted,
    warnings: blocked.length > 0
      ? [...plan.warnings, sharedConfigWarning(blocked)] : plan.warnings,
  };
}

// applyActivation(ctx, {host, surface?}) -> applied result.
// Re-runs the throwing preflight inside applyPlan immediately before
// writing; any conflict aborts the whole apply (PLAN_CONFLICT) and
// created files roll back. Never overwrites, never writes outside the
// project root, never touches global host configuration.
/**
 * @param {any} ctx
 * @param {{host?: string, surface?: string, installRoot?: string,
 *   gateOnly?: boolean}} options
 */
export function applyActivation(ctx, {
  host, surface, installRoot, gateOnly = false,
} = {}) {
  const plan = buildActivation(ctx, { host, surface, installRoot, gateOnly });
  const planned = previewActions(plan.projectRoot, plan.applyable);
  const blocked = sharedConfigConflicts(planned);
  let result;
  try {
    result = applyPlan(plan.projectRoot,
      plan.applyable.map((f) => ({ rel: f.rel, content: f.content })));
  } catch (e) {
    throw e?.code === 'PLAN_CONFLICT'
      ? conflictError(e, host, blocked) : e;
  }
  return {
    mode: 'applied',
    host,
    surface: surface ?? null,
    format: plan.format,
    supportTier: plan.supportTier,
    gateOnly: plan.gateOnly,
    applied: result.created,
    files: shape(planned),
    skipped: plan.skipped,
    readOnlyOmitted: plan.readOnlyOmitted,
    warnings: blocked.length > 0
      ? [...plan.warnings, sharedConfigWarning(blocked)] : plan.warnings,
  };
}
