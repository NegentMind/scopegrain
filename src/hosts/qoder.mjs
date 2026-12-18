// SPDX-License-Identifier: Apache-2.0
// Qoder plugin renderer (task 587): the native plugin proposal for Qoder
// CLI/IDE, projected as reviewable files under the harness-owned
// integrations tree.
//
// Boundary consumed from the ECC integration chain, never reopened here:
//  - 597: `.qoder-plugin` is a Renderer root for task 587. The ECC plugin
//    manifest/README (2 files) are EVIDENCE read from the pinned snapshot,
//    never a live surface to copy.
//  - 561-O1: Qoder sits in Wave 3 of the host pilot pool. It has NO
//    KNOWN_HOSTS entry and no native adapter block (policy/native-adapters
//    .json), so this module renders a proposal only: no selectable host, no
//    activation entry consumed by `host activate` today, and never a claim
//    that Qoder is supported.
//  - 562: Scopegrain is the only writer. Nothing here adopts, migrates or
//    transcribes an ECC install-state; no second registry is created.
//  - 583: MCP content comes from the external inventory
//    (mcp-configs/ecc-mcp-servers.json through src/core/mcp-inventory.mjs).
//    Nothing is auto-enabled, started or registered.
//  - 604-607: hook profiles and any hook runtime are their own decision.
//    Only the declarative SessionStart projection is emitted; the ECC hook
//    runtime (plugin-hook-bootstrap.js) is not ported or executed.
//
// Everything below is a pure, deterministic render: the module imports no
// child-process, network or host-activation API, and writes nothing.

import path from 'node:path';
import { err } from '../core/errors.mjs';
import { lstatOrNull, readFileLimited } from '../core/fsx.mjs';
import { INSTALL_ROOT } from '../core/catalog.mjs';
import { toCanonicalRelative } from '../core/paths.mjs';
import { parseHostJson } from './host-text.mjs';

export const QODER_HOST = 'qoder';
// 597 root table: the ECC plugin manifest and README live in
// `.qoder-plugin`; the ECC README states the repository root is the plugin
// bundle and that `skills/`, `commands/`, `agents/` are resolved from that
// bundle root, not from `.qoder-plugin/`.
export const QODER_PLUGIN_ROOT = '.qoder-plugin';
export const QODER_SURFACES = Object.freeze(['cli', 'ide']);
export const QODER_MCP_SERVER = 'chrome-devtools';

// Support tier (561 matrix): Qoder has no adapter and no real-session pilot.
// A documented-only projection is `experimental`; the tier classifies pilot
// validation only and never changes what the proposal may write.
export const QODER_SUPPORT = Object.freeze({
  tier: 'experimental',
  pilot: 'not-validated',
  surfaces: Object.freeze({ cli: 'experimental', ide: 'experimental' }),
  reason: 'No real Qoder CLI/IDE session has validated this projection. '
    + 'Fixture tests model the documented `qoder plugins validate/install/'
    + 'list` contract; they are not host acceptance. A real pilot remains '
    + 'queued for the owner (561-O1 Wave 3).',
});

// Hook scope declaration: the ECC Qoder plugin ships only its reviewed
// SessionStart bootstrap, and this projection keeps exactly that surface.
// The much broader Claude hook profile is NOT ported: blocking tool hooks,
// asynchronous stop jobs and Claude-specific matchers were never asserted
// Qoder-safe by their own README.
export const QODER_HOOK_SCOPE = Object.freeze({
  events: Object.freeze(['SessionStart']),
  form: 'exec',
  // ECC's reviewed hook uses this matcher set; it is ECC-observed usage,
  // not independently verified against a Qoder release.
  matcher: 'startup|resume|clear|compact|new',
  matcherSource: 'ECC .qoder-plugin reviewed usage (pinned snapshot)',
  shell: 'none',
  shellInterpolation: false,
  stdin: 'not-read',
  network: 'none',
  permissionDecision: 'none',
  toolInterception: 'none',
  failurePolicy: 'unverified: the command exit code is passed through; '
    + 'how Qoder treats a failing SessionStart hook (warn or block) is not '
    + 'asserted',
  notPorted: Object.freeze([
    'PreToolUse blocking hooks (Claude profile)',
    'PostToolUse hooks',
    'Stop and SubagentStop asynchronous jobs',
    'Claude-specific matchers and tool-name vocabulary',
    'ECC hook profiles (off/minimal/standard/strict) and their consent runtime',
    'notification, session-end and memory-persistence hooks',
  ]),
});

// MCP limits: the pinned chrome-devtools launch is projected as a review
// document only. Qoder has no documented per-server disable switch, so a
// manifest `mcpServers` pointer would ENABLE the server at install time and
// `npx` downloads it on first use (network). 583 keeps every server
// enabled:false / manual-review-only until the owner decides.
export const QODER_MCP_LIMITS = Object.freeze({
  server: QODER_MCP_SERVER,
  wired: false,
  activation: 'manual-review-only',
  autoEnable: false,
  pinRequired: 'exact',
  reason: 'Qoder has no documented per-server disable switch: referencing '
    + 'the proposal from plugin.json would enable the server, and npx would '
    + 'download it on first use (network). The pinned launch is recorded for '
    + 'review and is never wired by this projection.',
});

export const QODER_PERMISSION_SCOPE = 'Project-local plugin proposal only '
  + '(manifest + SessionStart exec-form hook). The hook carries no permission '
  + 'decision and intercepts no tool; it runs a read-only context packet. MCP '
  + 'stays a review-only proposal and is never enabled. Not a sandbox.';

// The record leaves two things to the owner: which root is canonical for the
// plugin bundle, and whether Qoder content beyond hooks/MCP is projected.
// Registered as PENDING with a recommendation; never adjudicated here.
export const QODER_OWNER_DECISION = Object.freeze({
  key: 'qoder-plugin-root-and-content',
  status: 'pending-owner',
  recommendation: 'Keep `.qoder-plugin` as the project-local manifest root and '
    + 'project hooks only (no skills/commands/agents) until Qoder\'s bundle '
    + 'discovery is verified: ECC resolves those pointers from the BUNDLE root, '
    + 'which for a Scopegrain project would be the project root itself - a host '
    + 'root this harness must not populate. Admit `qoder` to KNOWN_HOSTS in a '
    + 'task that owns src/core/config.mjs and policy/native-adapters.json.',
  question: '¿Admitimos qoder como host en KNOWN_HOSTS con `.qoder-plugin` como '
    + 'raíz canónica project-local (solo hooks y MCP propuestos), o esperamos '
    + 'una especificación verificada de sus raíces de skills/commands/agents '
    + 'antes de proyectar contenido?',
  options: Object.freeze([
    'admit-hooks-only: qoder entra en KNOWN_HOSTS; `.qoder-plugin` canónica; '
      + 'solo hooks/MCP propuestos (recomendada)',
    'wait-for-spec: sin host ni contenido hasta verificar las raíces de Qoder',
    'full-plugin: proyectar skills/commands/agents bajo una raíz dedicada '
      + '(exige decidir antes dónde, para no escribir el proyecto)',
  ]),
});

// Qoder's plugin CLI commands the owner runs (documented by ECC's README);
// the harness never executes them.
export const QODER_CLI_COMMANDS = Object.freeze([
  'qoder plugins validate . --strict',
  'qoder plugins install .',
  'qoder plugins list',
]);

const SEMVER = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

function assertCtx(ctx) {
  const { projectRoot, configPath } = ctx || {};
  if (typeof projectRoot !== 'string' || !path.isAbsolute(projectRoot)) {
    throw err('INVALID_ADAPTER_INPUT',
      'ctx.projectRoot must be an absolute path');
  }
  return {
    projectRoot: path.resolve(projectRoot),
    configRel: toCanonicalRelative(configPath, 'ctx.configPath'),
  };
}

// The inventory is the single source of MCP launch data (583); this module
// never re-declares a command or args of its own.
function pinnedServer(inventory) {
  if (inventory === null || typeof inventory !== 'object'
      || !Array.isArray(inventory.entries)) {
    throw err('INVALID_ARGS',
      'inventory must be a buildExternalMcpInventory result');
  }
  const entry = inventory.entries
    .find((e) => e !== null && e.id === QODER_MCP_SERVER);
  if (entry === undefined) {
    throw err('INVALID_ARGS',
      `inventory has no '${QODER_MCP_SERVER}' entry`);
  }
  if (entry.pin === null || entry.pin.status !== 'exact') {
    throw err('MCP_PIN_NOT_EXACT',
      `'${QODER_MCP_SERVER}' launch must be an exact pin (got `
      + `'${entry.pin?.status ?? 'none'}'); an unpinned npx launch is never `
      + 'projected');
  }
  return entry;
}

// Hook argv must stay a literal exec-form argument: no shell expansion
// token, no control character, no empty token. Absolute paths are expected
// for the executable, the script and the project root.
function assertExecArg(value, label) {
  if (typeof value !== 'string' || value === '') {
    throw err('INVALID_ADAPTER_INPUT', `${label} must be a non-empty string`);
  }
  if (value.includes('\n') || value.includes('\r') || value.includes('\0')) {
    throw err('INVALID_ADAPTER_INPUT', `${label} contains a control character`);
  }
  if (value.includes('${')) {
    throw err('INVALID_ADAPTER_INPUT',
      `${label} contains a host interpolation token: ${value}`);
  }
  return value;
}

function harnessVersion(installRoot) {
  const abs = path.resolve(installRoot, 'package.json');
  let limited;
  try {
    limited = readFileLimited(abs, 64 * 1024);
  } catch {
    throw err('INVALID_ADAPTER_INPUT',
      'Qoder plugin manifest requires the harness package.json');
  }
  if (limited.exceeded) {
    throw err('INVALID_ADAPTER_INPUT', 'harness package.json exceeds 64 KiB');
  }
  let doc;
  try {
    doc = parseHostJson(limited.content, 'MALFORMED', 'package.json');
  } catch {
    throw err('INVALID_ADAPTER_INPUT', 'harness package.json is malformed');
  }
  if (typeof doc.version !== 'string' || !SEMVER.test(doc.version)) {
    throw err('INVALID_ADAPTER_INPUT',
      `Qoder plugin manifest requires a semver harness version `
      + `(got '${String(doc.version)}')`);
  }
  return doc.version;
}

// Exec-form SessionStart hook: command + args, never a shell string. The
// context packet is read-only and bounded; --no-vantadb keeps a session
// start from reaching an external memory backend, --timeout stays below
// the hook timeout so the packet can still give up on its own.
function sessionStartHook({ projectRoot, configRel, installRoot }) {
  const bin = path.resolve(installRoot, 'bin/scopegrain.mjs');
  if (lstatOrNull(bin) === null) {
    throw err('INVALID_ADAPTER_INPUT',
      'the SessionStart hook requires the installed bin/scopegrain.mjs');
  }
  const args = [
    assertExecArg(bin, 'hook script'),
    'context',
    '--project', assertExecArg(projectRoot, 'hook project root'),
    '--config', assertExecArg(configRel, 'hook config'),
    '--compact',
    '--no-vantadb',
    '--timeout', '20000',
  ];
  return {
    hooks: {
      SessionStart: [
        {
          matcher: QODER_HOOK_SCOPE.matcher,
          hooks: [
            {
              type: 'command',
              command: assertExecArg(process.execPath, 'hook executable'),
              args,
              timeout: 30,
              statusMessage: 'Loading Scopegrain session context',
            },
          ],
        },
      ],
    },
  };
}

function qoderReadme({ cfgPrefix, version }) {
  const base = `${cfgPrefix}integrations/native/qoder`;
  return `# Qoder - native plugin proposal (experimental, no pilot)

Generated by Scopegrain v${version}. Everything here is a REVIEW PROPOSAL:
no Qoder host root is written by the harness, no plugin is installed and no
hook runs until the owner reviews, activates and installs it.

## What is projected

- \`${base}/.qoder-plugin/plugin.json\` - plugin manifest (\`hooks\` only).
- \`${base}/.qoder-plugin/hooks/qoder-hooks.json\` - one \`SessionStart\`
  hook in exec form (\`command\` + \`args\`, no shell string).
- \`${base}/.qoder-plugin/mcp/chrome-devtools.proposal.json\` - pinned
  \`${QODER_MCP_SERVER}\` launch, review-only and NOT referenced by the
  manifest.

\`host activate --host qoder --apply\` would copy the two applyable files to
\`.qoder-plugin/\` at the project root (create-only: an identical file is a
no-op, a divergent one is a CONFLICT that blocks the whole apply). The
manifest pointer is bundle-root-relative (\`./.qoder-plugin/hooks/...\`)
because ECC's manifest declares \`./hooks/...\` while its hooks live at the
repository root: the bundle root is the project root, and the owner runs
\`qoder plugins install .\` from there.

## Canonical root (owner decision pending)

\`${QODER_PLUGIN_ROOT}\` is the manifest root (597 root table). ECC's README
states that \`skills/\`, \`commands/\` and \`agents/\` are resolved from the
plugin BUNDLE root - for a Scopegrain project that would be the project root
itself, which this harness must not populate with host content. The
projection therefore declares no \`skills\`, \`commands\`, \`agents\` or
\`mcpServers\` keys.

Question for the owner (not adjudicated):

> ${QODER_OWNER_DECISION.question}

Recommendation: ${QODER_OWNER_DECISION.recommendation}

## Hook scope (declared)

- Events: \`SessionStart\` only (matcher \`${QODER_HOOK_SCOPE.matcher}\`,
  ECC-observed usage, not independently verified).
- Exec form: \`command\` is the Node executable and \`args\` is a literal
  array. No shell, no interpolation token, no stdin read, no network.
- The hook runs \`scopegrain context\` (read-only) with \`--compact\`,
  \`--no-vantadb\` and a bounded \`--timeout\`.
- No permission decision and no tool interception: this is context
  loading, not a gate.
- Not ported: ${QODER_HOOK_SCOPE.notPorted.join('; ')}.
- Failure policy: ${QODER_HOOK_SCOPE.failurePolicy}.

## MCP

\`${QODER_MCP_SERVER}\` is recorded at its exact inventory pin and stays
disabled: ${QODER_MCP_LIMITS.reason}

## Install and verify (owner only)

\`\`\`
qoder plugins validate . --strict
qoder plugins install .
qoder plugins list
\`\`\`

The harness never runs these. Fixture tests in the repository model only the
structural contract of \`validate\`/\`install\`/\`list\`; they do not prove that
a real Qoder accepts, discovers or enforces anything. Support tier:
\`${QODER_SUPPORT.tier}\` - ${QODER_SUPPORT.reason}

## Authority

Scopegrain is the only writer (562): an ECC install-state is foreign
read-only evidence, never adopted, and no second registry is created.
`;
}

/**
 * Render the Qoder plugin proposal for one project.
 *
 * @param {{projectRoot: string, configPath: string}} ctx
 * @param {{installRoot?: string, inventory?: any}} [options]
 *   inventory is required: a buildExternalMcpInventory result from
 *   src/core/mcp-inventory.mjs (the single source of MCP launch data).
 * @returns {{host: string, format: string, supportTier: string,
 *   support: any, pluginRoot: string, surfaces: string[],
 *   files: Array<{rel: string, content: string}>,
 *   entries: Array<any>, limits: any, ownerDecision: any,
 *   cliCommands: string[]}}
 */
export function renderQoderPlugin(ctx, {
  installRoot = INSTALL_ROOT, inventory,
} = {}) {
  const { projectRoot, configRel } = assertCtx(ctx);
  const server = pinnedServer(inventory);
  const version = harnessVersion(installRoot);
  const cfgPrefix = configRel.slice(0, configRel.lastIndexOf('/') + 1);
  const base = `${cfgPrefix}integrations/native/qoder`;
  const pluginDir = `${base}/${QODER_PLUGIN_ROOT}`;
  const hooksRel = `${pluginDir}/hooks/qoder-hooks.json`;
  const manifestRel = `${pluginDir}/plugin.json`;
  const mcpRel = `${pluginDir}/mcp/${QODER_MCP_SERVER}.proposal.json`;
  const readmeRel = `${base}/README.md`;

  const manifest = {
    name: 'scopegrain',
    displayName: 'Scopegrain',
    version,
    description: 'Scopegrain engineering workflow for Qoder: SessionStart '
      + 'context bootstrap in exec form with a declared hook scope.',
    author: { name: 'The Negent Mind Authors' },
    homepage: 'https://github.com/NegentMind/scopegrain',
    repository: 'https://github.com/NegentMind/scopegrain',
    license: 'Apache-2.0',
    keywords: ['qoder', 'scopegrain', 'workflow', 'session-start'],
    // Bundle-root-relative, ECC-faithful: ECC's manifest declares
    // './hooks/qoder-hooks.json' while its hooks live at the REPOSITORY root,
    // so pointers resolve from the bundle root (the project root here), not
    // from `.qoder-plugin/`.
    hooks: `./${QODER_PLUGIN_ROOT}/hooks/qoder-hooks.json`,
  };
  const hooks = sessionStartHook({ projectRoot, configRel, installRoot });
  const mcp = {
    kind: 'mcp-external-proposal',
    schemaVersion: 1,
    host: QODER_HOST,
    server: server.id,
    activation: QODER_MCP_LIMITS.activation,
    autoEnable: QODER_MCP_LIMITS.autoEnable,
    wired: QODER_MCP_LIMITS.wired,
    enabled: false,
    manualOnly: true,
    pin: { status: server.pin.status, ref: server.pin.ref },
    launch: server.launch,
    envKeys: server.envKeys,
    headerKeys: server.headerKeys,
    mergeWarning: QODER_MCP_LIMITS.reason,
  };

  const files = [
    { rel: manifestRel, content: JSON.stringify(manifest, null, 2) + '\n' },
    { rel: hooksRel, content: JSON.stringify(hooks, null, 2) + '\n' },
    { rel: mcpRel, content: JSON.stringify(mcp, null, 2) + '\n' },
    { rel: readmeRel, content: qoderReadme({ cfgPrefix, version }) },
  ];

  const entryBase = {
    host: QODER_HOST,
    compatibility: 'documented-only',
    modelSelection: 'host-policy',
    permissionScope: QODER_PERMISSION_SCOPE,
    supportTier: QODER_SUPPORT.tier,
    manualMerge: true,
  };
  const entries = [
    {
      ...entryBase, kind: 'plugin-manifest', id: 'scopegrain',
      source: manifestRel, destination: `${QODER_PLUGIN_ROOT}/plugin.json`,
      activationMode: 'apply', machineLocal: false,
      note: 'project-local plugin manifest; create-only activation, then the '
        + 'owner runs `qoder plugins validate . --strict` and installs it by '
        + 'hand',
    },
    {
      ...entryBase, kind: 'hook-session-start', id: 'scopegrain-session-start',
      source: hooksRel,
      destination: `${QODER_PLUGIN_ROOT}/hooks/qoder-hooks.json`,
      activationMode: 'apply', machineLocal: true,
      note: 'exec-form SessionStart only; machine-local absolute node, script '
        + 'and project paths - regenerate after relocating the project or the '
        + 'installation; no shell, no stdin, no network, no permission '
        + 'decision',
    },
    {
      ...entryBase, kind: 'mcp', id: server.id, source: mcpRel,
      destination: null, activationMode: 'manual', machineLocal: false,
      note: QODER_MCP_LIMITS.reason,
    },
    {
      ...entryBase, kind: 'instructions', id: 'plugin-readme',
      source: readmeRel, destination: readmeRel, activationMode: 'manual',
      machineLocal: false,
      note: 'review document: projection limits, owner decision and the '
        + 'owner-only install commands',
    },
  ];

  return {
    host: QODER_HOST,
    format: 'documented-only',
    supportTier: QODER_SUPPORT.tier,
    support: QODER_SUPPORT,
    pluginRoot: QODER_PLUGIN_ROOT,
    surfaces: [...QODER_SURFACES],
    files,
    entries,
    limits: { hooks: QODER_HOOK_SCOPE, mcp: QODER_MCP_LIMITS },
    ownerDecision: QODER_OWNER_DECISION,
    cliCommands: [...QODER_CLI_COMMANDS],
  };
}
