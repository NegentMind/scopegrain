// SPDX-License-Identifier: Apache-2.0
// Codex marketplace plugin renderer (task 586): the native Codex plugin
// proposal that projects governed ECC content onto Codex through the host
// marketplace mechanism, as reviewable Scopegrain fragments.
//
// Boundary consumed from the ECC integration chain, never reopened here:
//  - 597: `.codex-plugin` (2 files) is a Host root owned by 586, and
//    `.codex` (8 files) is the Codex host surface. `yolo.config.toml`
//    lowers host policy and is never copied (T5, 607).
//  - 562: Scopegrain is the only writer and no second registry is created.
//    The marketplace index projected here declares ONE local entry backed
//    by this very project; the Scopegrain catalog stays the authority.
//  - 606: Codex stays DECLARATIVE ONLY today (`approval_policy =
//    "on-request"`, no wired hooks, `task gate` is never consulted through
//    Codex). This renderer therefore wires no hook, imports no ECC hook
//    and claims no delegation that does not exist; hook trust is declared
//    explicitly below instead of being implied by a manifest key.
//  - 537: the legacy project `.codex/config.toml` synthesis (create-only,
//    divergent file stays a manual merge) is the compatibility path. It
//    is NOT replaced by this plugin and is never removed by its uninstall.
//
// Activation is the configure-ecc equivalent in Scopegrain terms:
// `host activate --host codex --apply` materializes the plugin manifest
// and the marketplace index project-locally (create-only). Installing the
// marketplace plugin in Codex itself, trusting hooks in Codex, and any
// copy into the host plugin cache under CODEX_HOME stay manual owner
// steps: this module never runs the Codex CLI, never writes the user
// Codex config (~/.codex/config.toml) or CODEX_HOME, and never touches
// Codex conversations or caches owned by the host or other tools.
//
// Tier: experimental. No real Codex session has validated this projection
// in this runtime, so nothing here claims `supported` (honest tier, per
// the 586 contract). Everything read here is bounded and link-refusing;
// the cache check is read-only and the uninstall only ever removes files
// whose bytes still hash to the ownership manifest (see below).

import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { err } from '../core/errors.mjs';
import {
  lstatOrNull, readDirBounded, readFileLimited,
} from '../core/fsx.mjs';
import { INSTALL_ROOT } from '../core/catalog.mjs';
import {
  assertNoSymlinkChain, isInside, resolveInside, toCanonicalRelative,
} from '../core/paths.mjs';
import { loadLimits } from '../core/policy.mjs';
import { wrapManaged } from '../core/managed-section.mjs';
import { HOST_HOME_ROOTS, renderHostHome } from './home.mjs';
import { parseHostJson } from './host-text.mjs';

export const CODEX_HOST = 'codex';
// 597 root table: the ECC Codex plugin manifest lives in `.codex-plugin`;
// the bundle root is the project root, so the manifest destination is
// `.codex-plugin/plugin.json` at the project root.
export const CODEX_PLUGIN_ROOT = '.codex-plugin';
export const CODEX_PLUGIN_MANIFEST_DESTINATION = '.codex-plugin/plugin.json';
// Codex marketplace index location inside a repository (ECC-observed
// shape). It is a HOST index over this one local plugin entry, never a
// second Scopegrain registry (562): the catalog remains the authority.
export const CODEX_MARKETPLACE_DESTINATION = '.agents/plugins/marketplace.json';
// ECC-observed local source path, resolved from the project root: the
// directory that carries `.codex-plugin/plugin.json`. Declared as
// documented-only - no live Codex marketplace install validates it here.
export const CODEX_MARKETPLACE_PLUGIN_PATH = './.codex-plugin';

// Every project-local destination this plugin projection owns outright.
// The uninstall authority may only ever remove these, and only while
// their bytes still hash to the rendered ownership manifest.
export const CODEX_PLUGIN_DESTINATIONS = Object.freeze([
  CODEX_PLUGIN_MANIFEST_DESTINATION,
  CODEX_MARKETPLACE_DESTINATION,
]);

// Support tier (586 honest degradation): Codex projection exists and is
// fixture-tested, but no real Codex session in this runtime validated a
// marketplace install, discovery or hook behavior. The tier classifies
// pilot validation only; it never changes what the projection may write.
export const CODEX_SUPPORT = Object.freeze({
  tier: 'experimental',
  pilot: 'not-validated',
  reason: 'No real Codex session has validated this marketplace plugin '
    + 'projection in this runtime. Fixture tests model the documented '
    + 'marketplace/manifest contract; they are not host acceptance. The '
    + 'tier stays experimental until an owner-run Codex pilot provides '
    + 'literal evidence (586 contract allows this honest degradation).',
});

// Explicit hook trust (606 line): Codex has no wired Scopegrain hook and
// this plugin carries none. If a future Codex surface ever ships hooks,
// their host trust (the `trusted_hash` state Codex keeps in the USER
// config) is an explicit owner decision made in Codex itself - Scopegrain
// never sets it, never auto-approves it and never treats ECC hook consent
// as Scopegrain consent (562/604 chain).
export const CODEX_HOOK_TRUST = Object.freeze({
  scopegrainHooksInstalled: false,
  eccHooksImported: false,
  hookKeysInManifest: Object.freeze([]),
  hostTrust: 'owner-manual-only',
  trustedHashWrittenByScopegrain: false,
  userConfigWritten: false,
  userConfig: `${renderHostHome(`${HOST_HOME_ROOTS.codex}/config.toml`)} `
    + '(never written by Scopegrain)',
  gateDelegation: 'none: Codex stays declarative (606); the host '
    + 'approval flow decides and `task gate` is not consulted through '
    + 'this plugin',
  note: 'The plugin manifest declares no hooks key on purpose. Trusting '
    + 'any host hook is an explicit owner step inside Codex; Scopegrain '
    + 'never sets a trusted hash, never auto-approves a hook and never '
    + 'imports an ECC hook as its own consent.',
});

// Legacy sync is compatibility-only (586): ECC's direct-copy placement
// into host roots is NOT reimplemented as a wholesale sync. The legacy
// surfaces that already exist in Scopegrain (the 537 create-only project
// config synthesis and the generic per-resource projection of agents and
// skills) stay the compatibility path; the marketplace plugin above is
// the canonical ECC-in-Codex route. Nothing here copies the ECC `.codex`
// root wholesale.
export const CODEX_LEGACY_SYNC = Object.freeze({
  mode: 'compatibility-only',
  wholesaleSyncImplemented: false,
  canonicalRoute: 'marketplace plugin projection materialized by '
    + '`host activate --host codex --apply` (create-only)',
  legacyDestinations: Object.freeze([
    '.codex/config.toml - 537 create-only synthesis; a divergent file '
      + 'stays a manual merge and is never overwritten',
    '.codex/agents/*.toml and .agents/skills/ - generic per-resource '
      + 'projection that predates this plugin and stays untouched by it',
  ]),
  neverCopied: Object.freeze([
    '.codex/yolo.config.toml - lowers approval policy (597/T5); never '
      + 'projected, copied or offered',
    'ECC executables, hooks and installers (560 frontier)',
  ]),
});

// Cache boundary (586): the host plugin cache is host-owned state under
// CODEX_HOME, outside project authority. Scopegrain verifies ONLY a
// caller-declared managed cache root inside the project (fixtures and
// owner-managed copies), read-only. Host caches belonging to Codex or to
// other tools, and Codex conversations, are never read, written,
// enumerated or deleted by this module.
export const CODEX_CACHE_POLICY = Object.freeze({
  scope: 'caller-declared cacheRoot inside the project only',
  hostPluginCache: 'never read, written or enumerated: a cache under '
    + 'CODEX_HOME is host-owned and outside project authority',
  conversations: 'never touched',
  writes: 'none: cache verification is read-only',
});

// The configure-ecc equivalent in Scopegrain terms: the explicit,
// create-only host activation flow. The harness never installs the
// plugin into Codex itself; that step (and any marketplace add) is the
// owner's, inside Codex, after reviewing the fragments.
export const CODEX_CONFIGURE_FLOW = Object.freeze({
  equivalent: 'host activate --host codex --apply',
  harnessRunsCodexCli: false,
  harnessWritesUserConfig: false,
  harnessWritesCodexHome: false,
  ownerSteps: Object.freeze([
    'review the generated fragments under integrations/native/codex/',
    'run `host activate --host codex --apply` (create-only: an identical '
      + 'destination is a noop, a divergent one is a CONFLICT)',
    'install the local marketplace plugin in Codex by hand (manual step '
      + 'described in this fragment; docs/native-hosts.md, Codex section '
      + 'does not cover the marketplace install) and trust the project '
      + 'in the user Codex config - Scopegrain never writes either',
    'verify a managed cache copy with checkCodexPluginCache; the real '
      + 'Codex cache is never inspected by Scopegrain',
  ]),
});

export const CODEX_PERMISSION_SCOPE = 'Project-local marketplace plugin '
  + 'manifest and index only. No hooks, no MCP auto-enable, no gate '
  + 'delegation: Codex stays declarative (606) and its own approval '
  + 'posture still applies. Not a sandbox.';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const SEMVER = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const MAX_WALK_ENTRIES = 10000;

function harnessVersion(installRoot, given) {
  if (given !== undefined) {
    // native.mjs passes its own provenance fallback ('unknown') when the
    // install root carries no package.json (minimal fixtures): the plugin
    // manifest still needs a semver, so the sentinel maps to 0.0.0. Any
    // other non-semver value is a caller error and fails typed.
    if (given === 'unknown') return '0.0.0';
    if (typeof given !== 'string' || !SEMVER.test(given)) {
      throw err('INVALID_ADAPTER_INPUT',
        `codex plugin version must be semver (got '${String(given)}')`);
    }
    return given;
  }
  try {
    const limited = readFileLimited(
      path.join(installRoot, 'package.json'), 64 * 1024);
    if (limited.exceeded) return '0.0.0';
    const doc = parseHostJson(
      limited.content, 'MALFORMED', 'package.json');
    return typeof doc.version === 'string' && SEMVER.test(doc.version)
      ? doc.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function assertRenderCtx(ctx) {
  const { projectRoot, configPath } = ctx || {};
  if (projectRoot !== undefined
      && (typeof projectRoot !== 'string' || !path.isAbsolute(projectRoot))) {
    throw err('INVALID_ADAPTER_INPUT',
      'ctx.projectRoot must be an absolute path when given');
  }
  const rootAbs = projectRoot === undefined
    ? undefined : path.resolve(projectRoot);
  return {
    projectRoot: rootAbs,
    configRel: rootAbs !== undefined
      && typeof configPath === 'string' && path.isAbsolute(configPath)
      ? normalizeConfigRel(rootAbs, configPath)
      : toCanonicalRelative(configPath, 'ctx.configPath'),
  };
}

function normalizeConfigRel(projectRoot, configPath) {
  if (configPath === undefined) return '.scopegrain/config.json';
  if (typeof configPath === 'string' && path.isAbsolute(configPath)) {
    // resolveContext-style contexts carry an absolute config path: accept
    // it only when it names a file inside this project.
    const rel = path.relative(projectRoot, path.resolve(configPath));
    if (rel === '' || rel.startsWith('..')) {
      throw err('INVALID_ADAPTER_INPUT',
        'ctx.configPath must name a file inside the project');
    }
    return toCanonicalRelative(rel.split(path.sep).join('/'), 'ctx.configPath');
  }
  return toCanonicalRelative(configPath, 'ctx.configPath');
}

function assertProjectCtx(ctx) {
  const { projectRoot, configPath } = ctx || {};
  if (typeof projectRoot !== 'string' || !path.isAbsolute(projectRoot)) {
    throw err('INVALID_ADAPTER_INPUT',
      'ctx.projectRoot must be an absolute path');
  }
  const rootAbs = path.resolve(projectRoot);
  return {
    projectRoot: rootAbs,
    configRel: normalizeConfigRel(rootAbs, configPath),
  };
}

// Bounded, link-refusing read of one file by absolute path. Never throws
// on disk conditions: the caller classifies the status.
function boundedAbsFile(abs) {
  const st = lstatOrNull(abs);
  if (!st) return { status: 'absent' };
  if (st.isSymbolicLink() || !st.isFile()) return { status: 'not-regular' };
  let limited;
  try {
    limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  } catch (e) {
    return { status: 'unreadable', error: e.code ?? 'READ_FAILED' };
  }
  if (limited.exceeded) return { status: 'oversized', size: limited.size };
  return {
    status: 'file', content: limited.content,
    sha256: sha256(limited.content), bytes: limited.content.length,
  };
}

// Bounded, link-refusing read of one expected cache file, mirroring
// ecc.mjs boundedFile (586 F1): the destination is resolved through
// resolveInside rooted at the declared cache root, so EVERY ancestor
// segment and the leaf are chain-checked before anything is opened. A
// junction/symlink planted as an intermediate subdirectory inside the
// declared root (or a non-directory ancestor) is captured here as
// 'not-regular' - the caller classifies it link-or-non-file - and the
// unresolved path is never opened, so bytes outside the declared root
// are neither read nor hashed.
function boundedCacheFile(cacheAbs, destination) {
  let abs;
  try {
    abs = resolveInside(cacheAbs, destination, 'codex managed cache file');
  } catch {
    return { status: 'not-regular' };
  }
  return boundedAbsFile(abs);
}

// Bounded walk collecting project-relative files that are NOT in the
// owned set. Links are never followed and are reported as foreign too:
// nothing foreign is ever modified, only enumerated for the report.
function foreignFiles(rootAbs, baseRel, ownedLower) {
  const out = [];
  let seen = 0;
  const stack = [{ abs: path.join(rootAbs, ...baseRel.split('/')), rel: baseRel }];
  while (stack.length > 0) {
    const dir = stack.pop();
    let listing;
    try {
      listing = readDirBounded(dir.abs, MAX_WALK_ENTRIES);
    } catch (e) {
      out.push({ rel: dir.rel, reason: `unreadable-directory:${e.code ?? 'ERROR'}` });
      continue;
    }
    for (const ent of listing.entries) {
      seen += 1;
      if (seen > MAX_WALK_ENTRIES) {
        out.push({ rel: dir.rel, reason: 'tree exceeds entry bound' });
        return out.sort((a, b) => (a.rel < b.rel ? -1 : 1));
      }
      const rel = dir.rel === '.' ? ent.name : `${dir.rel}/${ent.name}`;
      if (ent.isSymbolicLink()) {
        out.push({ rel, reason: 'link' });
      } else if (ent.isDirectory()) {
        stack.push({ abs: path.join(dir.abs, ent.name), rel });
      } else if (!ent.isFile()) {
        out.push({ rel, reason: 'non-regular' });
      } else if (!ownedLower.has(rel.toLowerCase())) {
        out.push({ rel, reason: 'not-owned-by-codex-plugin' });
      }
    }
  }
  return out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

function codexInstructions(cfgPrefix) {
  return `# Codex - marketplace plugin (ECC projection, experimental)

Tier: experimental. No real Codex session has validated this projection
in this runtime, so nothing here claims \`supported\`. ${CODEX_SUPPORT.reason}

## What is projected

- \`${cfgPrefix}integrations/native/codex/.codex-plugin/plugin.json\` ->
  \`${CODEX_PLUGIN_MANIFEST_DESTINATION}\`: plugin identity manifest. It
  deliberately declares NO \`hooks\`, \`skills\` or \`mcpServers\` key: the
  skills/agents bridges and the MCP fragment keep their existing routes
  below, and no hook is wired or implied.
- \`${cfgPrefix}integrations/native/codex/.agents/plugins/marketplace.json\`
  -> \`${CODEX_MARKETPLACE_DESTINATION}\`: host marketplace index with ONE
  local entry (\`source: local\`, path \`${CODEX_MARKETPLACE_PLUGIN_PATH}\`
  from the project root, ECC-observed shape). This is a host index over
  this project, never a second registry: the Scopegrain catalog remains
  the authority (562).
- \`${cfgPrefix}integrations/native/codex/codex-ownership.json\`: the
  ownership manifest. It pins the sha256 and \`whole\` ownership of the two
  destinations above and records the legacy shared destinations that the
  plugin uninstall must never remove.
- This file: review instructions only.

ECC-derived agents and skills keep flowing through the generic Codex
projection (namespaced ids under \`.agents/skills\` and \`.codex/agents\`);
this plugin block only appears when ECC content is actually mounted, so a
bare Codex project keeps its pre-586 projection byte for byte.

## Configure flow (the configure-ecc equivalent)

Owner steps, in order:

1. Review the fragments above.
2. Run \`host activate --host codex --apply\`. Create-only: an identical
   destination is a noop; a divergent one (for example a user-owned
   \`.agents/plugins/marketplace.json\` with other plugins) is a CONFLICT
   that blocks the whole apply and is reconciled by hand, never merged.
3. Install the local marketplace plugin in Codex by hand (manual step
   described in this fragment; docs/native-hosts.md, Codex section does
   not cover the marketplace install), and trust the project in the user
   Codex config. Scopegrain never runs the Codex CLI, never writes
   \`${renderHostHome(`${HOST_HOME_ROOTS.codex}/config.toml`)}\` and never writes under CODEX_HOME.

## Hooks: explicit trust, nothing wired (606)

- Scopegrain installs NO Codex hook through this plugin and imports NO
  ECC hook. The manifest has no hooks key.
- Codex stays declarative: ${CODEX_HOOK_TRUST.gateDelegation}.
- Trusting any host hook (a \`trusted_hash\` entry in the user Codex
  config) is an explicit owner decision made inside Codex.
  Scopegrain never sets a trusted hash and never auto-approves a hook;
  an ECC hook consent is never Scopegrain consent.

## Plugin cache verification (managed copies only)

\`checkCodexPluginCache\` verifies a caller-declared managed cache root
INSIDE the project against the rendered bytes (read-only): each expected
file is \`verified\`, \`diverged\`, \`missing\` or \`link-or-non-file\`, and
foreign files are listed untouched. A cache root outside the project is
refused without being read. The real Codex plugin cache under CODEX_HOME
is host-owned: Scopegrain never reads, writes, enumerates or deletes it,
and Codex conversations are never touched.

## Legacy sync: compatibility only

${CODEX_LEGACY_SYNC.legacyDestinations.map((d) => `- ${d}.`).join('\n')}
- Never copied: ${CODEX_LEGACY_SYNC.neverCopied.join('; ')}.
There is no wholesale ECC sync and no second writer.

## Uninstall (ownership-bound)

\`uninstallCodexPlugin\` previews by default. With \`apply: true\` it
removes ONLY the two plugin destinations above, and only while their
bytes still hash to the ownership manifest. Owner-edited (diverged),
shared legacy and foreign files - including anything in the host plugin
cache or Codex conversations - are reported and left byte-identical;
newly empty plugin directories are pruned only when truly empty.
`;
}

/**
 * Render the Codex marketplace plugin proposal for one project.
 *
 * @param {{projectRoot?: string, configPath: string}} ctx
 * @param {{installRoot?: string, version?: string}} [options]
 * @returns {{host: string, format: string, supportTier: string,
 *   support: any, pluginRoot: string, files: Array<{rel: string,
 *   content: string}>, entries: Array<any>, ownership: any,
 *   hookTrust: any, legacySync: any, cachePolicy: any,
 *   configureFlow: any, marketplaceDestination: string}}
 */
export function renderCodexPlugin(ctx, {
  installRoot = INSTALL_ROOT, version: givenVersion,
} = {}) {
  const { configRel } = assertRenderCtx(ctx);
  const version = harnessVersion(installRoot, givenVersion);
  const cfgPrefix = configRel.slice(0, configRel.lastIndexOf('/') + 1);
  const base = `${cfgPrefix}integrations/native/codex`;
  const manifestRel = `${base}/${CODEX_PLUGIN_MANIFEST_DESTINATION}`;
  const marketplaceRel = `${base}/${CODEX_MARKETPLACE_DESTINATION}`;
  const ownershipRel = `${base}/codex-ownership.json`;
  const instructionsRel = `${base}/instructions.md`;

  // Identity only: no hooks/skills/mcpServers keys are declared, so the
  // manifest can neither wire a hook nor auto-enable a server (583/606).
  const manifest = {
    name: 'scopegrain',
    version,
    description: 'Scopegrain engineering workflow for Codex: governed '
      + 'ECC content projected through the local plugin marketplace, '
      + 'with Codex remaining declarative (task 606).',
    author: { name: 'The Negent Mind Authors' },
    homepage: 'https://github.com/NegentMind/scopegrain',
    license: 'Apache-2.0',
  };
  const marketplace = {
    name: 'scopegrain',
    interface: { displayName: 'Scopegrain' },
    plugins: [{
      name: 'scopegrain',
      source: { source: 'local', path: CODEX_MARKETPLACE_PLUGIN_PATH },
      policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
      category: 'Developer Tools',
    }],
  };
  const manifestContent = JSON.stringify(manifest, null, 2) + '\n';
  const marketplaceContent = JSON.stringify(marketplace, null, 2) + '\n';
  const ownership = {
    format: 'codex-ownership.v1',
    host: CODEX_HOST,
    supportTier: CODEX_SUPPORT.tier,
    generatedBy: `scopegrain v${version}`,
    files: [
      {
        destination: CODEX_PLUGIN_MANIFEST_DESTINATION,
        kind: 'plugin-manifest',
        ownership: 'whole',
        sha256: sha256(Buffer.from(manifestContent)),
      },
      {
        destination: CODEX_MARKETPLACE_DESTINATION,
        kind: 'marketplace',
        ownership: 'whole',
        sha256: sha256(Buffer.from(marketplaceContent)),
      },
    ],
    sharedLegacy: [{
      destination: '.codex/config.toml',
      ownership: 'shared',
      reason: 'legacy 537 project config (create-only synthesis or user '
        + 'file); the plugin uninstall never removes or rewrites it',
    }],
    hookTrust: CODEX_HOOK_TRUST,
    legacySync: CODEX_LEGACY_SYNC,
    note: 'Ownership manifest for the Codex marketplace plugin (586): '
      + 'only `whole` files whose bytes still hash to the pinned sha256 '
      + 'may be removed by uninstallCodexPlugin. Shared, diverged and '
      + 'foreign files are never touched.',
  };
  const ownershipContent = JSON.stringify(ownership, null, 2) + '\n';

  const files = [
    { rel: manifestRel, content: manifestContent },
    { rel: marketplaceRel, content: marketplaceContent },
    { rel: ownershipRel, content: ownershipContent },
    {
      rel: instructionsRel,
      content: wrapManaged(codexInstructions(cfgPrefix)),
    },
  ];

  const entryBase = {
    host: CODEX_HOST,
    compatibility: 'documented-only',
    modelSelection: 'host-policy',
    permissionScope: CODEX_PERMISSION_SCOPE,
    supportTier: CODEX_SUPPORT.tier,
    manualMerge: true,
  };
  const entries = [
    {
      ...entryBase, kind: 'plugin-manifest', id: 'scopegrain',
      source: manifestRel, destination: CODEX_PLUGIN_MANIFEST_DESTINATION,
      activationMode: 'apply', machineLocal: false,
      note: 'project-local plugin identity manifest; create-only '
        + 'activation, then the owner installs the marketplace plugin in '
        + 'Codex by hand. Declares no hooks, skills or MCP servers.',
    },
    {
      ...entryBase, kind: 'marketplace', id: 'scopegrain',
      source: marketplaceRel, destination: CODEX_MARKETPLACE_DESTINATION,
      activationMode: 'apply', machineLocal: false,
      note: 'host marketplace index with one local entry; create-only '
        + 'activation (a divergent user marketplace index conflicts and '
        + 'is never merged). Not a second registry: the Scopegrain '
        + 'catalog stays the authority.',
    },
    {
      ...entryBase, kind: 'ownership-manifest', id: 'codex-plugin',
      source: ownershipRel, destination: ownershipRel,
      activationMode: 'manual', machineLocal: false,
      note: 'ownership manifest pinning sha256 + whole/shared classes; '
        + 'the safe uninstall consumes exactly this',
    },
    {
      ...entryBase, kind: 'instructions', id: 'marketplace-plugin',
      source: instructionsRel, destination: instructionsRel,
      activationMode: 'manual', machineLocal: false,
      note: 'review document: configure flow, explicit hook trust, '
        + 'managed-cache verification, legacy-sync boundary and the '
        + 'ownership-bound uninstall',
    },
  ];

  return {
    host: CODEX_HOST,
    format: 'documented-only',
    supportTier: CODEX_SUPPORT.tier,
    support: CODEX_SUPPORT,
    pluginRoot: CODEX_PLUGIN_ROOT,
    marketplaceDestination: CODEX_MARKETPLACE_DESTINATION,
    files,
    entries,
    ownership: Object.freeze(ownership),
    hookTrust: CODEX_HOOK_TRUST,
    legacySync: CODEX_LEGACY_SYNC,
    cachePolicy: CODEX_CACHE_POLICY,
    configureFlow: CODEX_CONFIGURE_FLOW,
  };
}

// Expected managed-cache layout: the two owned destinations, verbatim.
function expectedPluginFiles(rendered) {
  const bySource = new Map(rendered.files.map((f) => [f.rel, f.content]));
  return rendered.ownership.files.map((f) => ({
    destination: f.destination,
    kind: f.kind,
    ownership: f.ownership,
    pinnedSha256: f.sha256,
    content: bySource.get(rendered.entries.find(
      (e) => e.destination === f.destination)?.source),
  }));
}

/**
 * Verify a caller-declared MANAGED plugin cache inside the project
 * against the rendered plugin bytes. Read-only: nothing is written,
 * moved or deleted, and a cache root outside the project is refused
 * without being read (the host cache under CODEX_HOME is never ours to
 * inspect). Foreign files are listed, never touched.
 *
 * @param {{projectRoot: string, configPath?: string}} ctx
 * @param {{cacheRoot?: string, installRoot?: string, version?: string}} [options]
 */
export function checkCodexPluginCache(ctx, {
  cacheRoot, installRoot = INSTALL_ROOT, version,
} = {}) {
  const { projectRoot, configRel } = assertProjectCtx(ctx);
  if (typeof cacheRoot !== 'string' || cacheRoot === '') {
    throw err('INVALID_ADAPTER_INPUT', 'cacheRoot must be a non-empty string');
  }
  const rendered = renderCodexPlugin(
    { projectRoot, configPath: configRel },
    { installRoot, version });
  const base = {
    format: 'codex-plugin-cache-check.v1',
    host: CODEX_HOST,
    supportTier: CODEX_SUPPORT.tier,
    authority: 'read-only',
    adoption: 'never',
    writes: 'none',
    hostCacheTouched: false,
    conversationsTouched: false,
  };
  let cacheAbs;
  let cacheRel = null;
  if (path.isAbsolute(cacheRoot)) {
    cacheAbs = path.resolve(cacheRoot);
    if (isInside(projectRoot, cacheAbs)) {
      // Mirror the relative branch (resolveInside): lexical containment
      // alone is not enough - a junction/symlink segment in the cache
      // root's own path must refuse the check unread, exactly like the
      // outside-project refusal below (586 F1).
      try {
        assertNoSymlinkChain(projectRoot, cacheAbs);
        cacheRel = path.relative(projectRoot, cacheAbs).split(path.sep).join('/');
      } catch {
        cacheAbs = null;
      }
    }
  } else {
    try {
      cacheAbs = resolveInside(projectRoot, cacheRoot, 'codex managed cache');
      cacheRel = path.relative(projectRoot, cacheAbs).split(path.sep).join('/');
    } catch {
      cacheAbs = null;
    }
  }
  if (cacheAbs === null || cacheRel === null) {
    return Object.freeze({
      ...base, ok: false, status: 'outside-project', cacheRootRel: null,
      entries: [], foreign: [], counts: {
        expected: 0, verified: 0, diverged: 0, missing: 0,
        linkOrNonFile: 0, foreign: 0,
      },
      issues: [{
        code: 'CODEX_CACHE_OUTSIDE_PROJECT',
        message: 'managed cache root is outside the project; refused '
          + 'without reading it (host caches are never inspected)',
      }],
    });
  }
  const expected = expectedPluginFiles(rendered);
  const entries = expected.map((f) => {
    // Resolved per file rooted at the cache root (boundedCacheFile):
    // a chain rejection is classified below as link-or-non-file and the
    // bytes behind an intermediate junction are never opened or hashed.
    const disk = boundedCacheFile(cacheAbs, f.destination);
    /** @type {any} */
    const row = {
      destination: f.destination,
      kind: f.kind,
      pinnedSha256: f.pinnedSha256,
      actualSha256: disk.status === 'file' ? disk.sha256 : null,
      bytes: disk.status === 'file' ? disk.bytes : null,
      status: 'missing',
    };
    if (disk.status === 'file') {
      row.status = disk.sha256 === f.pinnedSha256 ? 'verified' : 'diverged';
    } else if (disk.status !== 'absent') {
      row.status = disk.status === 'not-regular' ? 'link-or-non-file'
        : 'unreadable';
    }
    return row;
  });
  const ownedLower = new Set(expected.map((f) => f.destination.toLowerCase()));
  // Foreign enumeration is relative to the cache root; walk it whole,
  // bounded, without following links.
  const foreign = [];
  const cacheSt = lstatOrNull(cacheAbs);
  if (cacheSt && cacheSt.isDirectory() && !cacheSt.isSymbolicLink()) {
    const walked = foreignFiles(
      cacheAbs, '.', ownedLower);
    for (const f of walked) {
      if (f.rel === '.' && f.reason.startsWith('unreadable')) {
        foreign.push({ rel: cacheRel, reason: f.reason });
      } else if (f.rel !== '.') {
        foreign.push({ rel: f.rel, reason: f.reason });
      }
    }
  }
  const counts = {
    expected: entries.length,
    verified: entries.filter((e) => e.status === 'verified').length,
    diverged: entries.filter((e) => e.status === 'diverged').length,
    missing: entries.filter((e) => e.status === 'missing').length,
    linkOrNonFile: entries.filter((e) => e.status === 'link-or-non-file').length,
    foreign: foreign.length,
  };
  const ok = counts.verified === counts.expected;
  return Object.freeze({
    ...base, ok, status: ok ? 'verified' : 'diverged',
    cacheRootRel: cacheRel, entries, foreign, counts, issues: [],
  });
}

/**
 * Ownership-bound uninstall of the Codex marketplace plugin projection.
 *
 * Preview is the default (`apply` omitted/false): nothing is removed.
 * With `apply: true`, ONLY the two `whole` destinations are removed, and
 * only while a fresh read still hashes to the ownership manifest pin.
 * Owner-edited files, the shared legacy `.codex/config.toml`, foreign
 * files in the plugin directories, the host plugin cache and Codex
 * conversations are reported and left byte-identical. Directories left
 * empty by a removal are pruned only when truly empty (a foreign file
 * keeps its directory alive).
 *
 * @param {{projectRoot: string, configPath?: string}} ctx
 * @param {{installRoot?: string, version?: string, apply?: boolean}} [options]
 */
export function uninstallCodexPlugin(ctx, {
  installRoot = INSTALL_ROOT, version, apply = false,
} = {}) {
  const { projectRoot, configRel } = assertProjectCtx(ctx);
  if (typeof apply !== 'boolean') {
    throw err('INVALID_ARGS', 'apply must be a boolean');
  }
  const rendered = renderCodexPlugin(
    { projectRoot, configPath: configRel },
    { installRoot, version });
  const expected = expectedPluginFiles(rendered);
  const removed = [];
  const skipped = [];
  const removable = [];
  for (const f of expected) {
    const abs = resolveInside(
      projectRoot, f.destination, 'codex plugin destination');
    const disk = boundedAbsFile(abs);
    if (disk.status === 'absent') {
      skipped.push({ rel: f.destination, reason: 'absent' });
    } else if (disk.status !== 'file') {
      skipped.push({
        rel: f.destination,
        reason: disk.status === 'not-regular'
          ? 'link-or-non-file: never removed' : `${disk.status}: never removed`,
      });
    } else if (disk.sha256 !== f.pinnedSha256) {
      skipped.push({
        rel: f.destination,
        reason: 'diverged from ownership manifest (owner-edited): '
          + 'never removed',
      });
    } else {
      removable.push({ ...f, abs });
    }
  }
  // Shared legacy destination: classified in the ownership manifest as
  // `shared` and therefore never a removal candidate, present or not.
  const legacyAbs = resolveInside(
    projectRoot, '.codex/config.toml', 'codex legacy config');
  if (lstatOrNull(legacyAbs) !== null) {
    skipped.push({
      rel: '.codex/config.toml',
      reason: 'shared legacy config: never removed by the plugin '
        + 'uninstall (537 owner file)',
    });
  }
  // Foreign files share the plugin directories with our two owned files
  // (other marketplace entries, user files). Enumerated, never touched.
  const ownedLower = new Set(expected.map((f) => f.destination.toLowerCase()));
  const foreign = [];
  for (const dirRel of [CODEX_PLUGIN_ROOT, '.agents/plugins']) {
    const dirAbs = path.join(projectRoot, ...dirRel.split('/'));
    const st = lstatOrNull(dirAbs);
    if (!st || !st.isDirectory() || st.isSymbolicLink()) continue;
    foreign.push(...foreignFiles(projectRoot, dirRel, ownedLower));
  }
  const prunedDirs = [];
  if (apply) {
    for (const f of removable) {
      // Re-verify immediately before unlinking: a file edited between
      // the plan and the removal is not ours to delete.
      const again = boundedAbsFile(f.abs);
      if (again.status !== 'file' || again.sha256 !== f.pinnedSha256) {
        skipped.push({
          rel: f.destination,
          reason: 'changed before removal; left untouched',
        });
        continue;
      }
      fs.unlinkSync(f.abs);
      removed.push(f.destination);
    }
    // Prune only directories our removals may have emptied, deepest
    // first, and only while truly empty.
    for (const rel of ['.agents/plugins', CODEX_PLUGIN_ROOT, '.agents']) {
      const abs = path.join(projectRoot, ...rel.split('/'));
      const st = lstatOrNull(abs);
      if (!st || !st.isDirectory() || st.isSymbolicLink()) continue;
      if (fs.readdirSync(abs).length === 0) {
        fs.rmdirSync(abs);
        prunedDirs.push(rel);
      }
    }
  }
  return Object.freeze({
    format: 'codex-plugin-uninstall.v1',
    host: CODEX_HOST,
    supportTier: CODEX_SUPPORT.tier,
    mode: apply ? 'applied' : 'dry-run',
    removed,
    removable: removable.map((f) => f.destination),
    skipped,
    foreign,
    prunedDirs,
    counts: {
      removed: removed.length,
      skipped: skipped.length,
      foreign: foreign.length,
    },
    hostCacheTouched: false,
    conversationsTouched: false,
    note: 'Only sha-verified `whole` plugin files are removable; shared, '
      + 'diverged and foreign files (host cache and conversations '
      + 'included) are left byte-identical.',
  });
}
