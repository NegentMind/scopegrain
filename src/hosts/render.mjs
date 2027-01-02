// SPDX-License-Identifier: Apache-2.0
// Host integration proposals. These are reviewable FRAGMENTS, never merged
// into active host configuration by Scopegrain. --config is rendered as the
// project-relative POSIX path that loadConfig accepts, validated as
// contained inside the project root. --project stays the absolute project
// root in both launch modes.
//
// Launch derivation (task 404): a "launch" prefix [command, ...prefixArgs]
// precedes --project/--config in every fragment.
// - Global mode: when the `scopegrain` binary resolves on PATH for the
//   same installed package that owns serverPath (the default resolver), or
//   when a resolver injected via opts.resolveScopegrainShim finds it, the
//   launch is ['scopegrain', 'mcp']: no absolute serverPath
//   (and no `node <serverPath>`) is embedded, so the fragment survives
//   relocating the global installation and invokes the MCP stdio server
//   subcommand instead of printing CLI help. Detection accepts the
//   npm-generated Windows candidates (scopegrain.cmd/.ps1/.exe/.bat) but
//   emission is always the bare, quoting-safe token `scopegrain` followed
//   by `mcp`. Fragments are machineLocal:false in this mode.
// - Dev mode (default otherwise, including a development checkout even
//   when an unrelated global copy happens to be on PATH): the launch is
//   ['node', serverPath] exactly as before, serverPath must be an absolute
//   path string, and fragments stay machineLocal:true. Byte-identical to
//   the pre-404 rendering.
import fs from 'node:fs';
import path from 'node:path';
import { err } from '../core/errors.mjs';
import { isInside, portableKey, toCanonicalRelative } from '../core/paths.mjs';
import { minimalProfile } from './minimal-profile.mjs';
import { HOST_HOME_ROOTS, renderHostHome } from './home.mjs';

// JSON.stringify output is compatible with TOML basic strings (both escape
// backslash, quote and control characters), so reuse it for TOML quoting.
function tomlString(s) {
  return JSON.stringify(s);
}

// Convert an absolute config path inside projectRoot to the relative POSIX
// token the CLI/MCP server expects after --config.
export function configArgToken(projectRoot, configAbs) {
  if (!isInside(projectRoot, configAbs) || configAbs === projectRoot) {
    throw err('INVALID_ADAPTER_INPUT',
      'configPath must be contained inside projectRoot');
  }
  const rel = path.relative(projectRoot, configAbs).split(path.sep).join('/');
  return toCanonicalRelative(rel, 'configPath');
}

// --- Launch derivation -------------------------------------------------

const SHIM_BARE = 'scopegrain';
const SHIM_LAUNCH = Object.freeze([SHIM_BARE, 'mcp']);
const WIN_SHIM_CANDIDATES = [
  'scopegrain.cmd', 'scopegrain.ps1', 'scopegrain.exe',
  'scopegrain.bat', 'scopegrain',
];
const POSIX_SHIM_CANDIDATES = ['scopegrain'];

// The install root that owns serverPath (<root>/src/mcp/server.mjs), or
// null when serverPath is not an absolute path string.
function serverInstallRoot(serverPath) {
  if (typeof serverPath !== 'string' || !path.isAbsolute(serverPath)) {
    return null;
  }
  return path.dirname(path.dirname(path.dirname(serverPath)));
}

function samePath(a, b, platform) {
  const ra = path.resolve(a);
  const rb = path.resolve(b);
  // win32 identity goes through portableKey - the single comparison
  // canonicalization (separators, '..', casing) - instead of a local
  // toLowerCase. POSIX stays byte-exact: a case-distinguishing filesystem
  // must not accept a differently-spelled root as the same package.
  if (platform === 'win32') return portableKey(ra) === portableKey(rb);
  return ra === rb;
}

// Package name comes from this installation's package.json so scoped
// packages (`@negent-mind/scopegrain` -> node_modules/@negent-mind/scopegrain)
// and unscoped packages share the same ownership proof without hardcoding.
const PACKAGE_NAME = JSON.parse(fs.readFileSync(
  new URL('../../package.json', import.meta.url), 'utf8')).name;
const PACKAGE_SEGMENTS = String(PACKAGE_NAME).split('/');

// The `<prefix>/.../node_modules/<package>` package root embedded in a
// path, if any (last occurrence wins for nested installs).
function packageRootEmbedded(absPath, platform) {
  const resolved = path.resolve(absPath);
  const parts = resolved.split(path.sep);
  const fold = (s) => (platform === 'win32' ? s.toLowerCase() : s);
  const want = PACKAGE_SEGMENTS.map(fold);
  for (let i = parts.length - want.length - 1; i >= 0; i -= 1) {
    if (fold(parts[i]) !== 'node_modules') continue;
    let match = true;
    for (let j = 0; j < want.length; j += 1) {
      if (fold(parts[i + 1 + j]) !== want[j]) { match = false; break; }
    }
    if (!match) continue;
    const head = parts.slice(0, i + 1 + want.length);
    return parts[0] === ''
      ? path.join(path.sep, ...head.slice(1))
      : path.join(...head);
  }
  return null;
}

// Candidate package roots for a shim found at candidateAbs: npm global
// layouts (<prefix>/node_modules/<package> on Windows, <prefix>/bin ->
// ../lib/node_modules/<package> on POSIX) and the local-.bin layout
// (<root>/node_modules/.bin/scopegrain -> ../<package>).
function shimPackageRoots(candidateAbs, platform) {
  const dir = path.dirname(path.resolve(candidateAbs));
  const roots = [
    path.join(dir, 'node_modules', ...PACKAGE_SEGMENTS),
    path.resolve(dir, '..', 'lib', 'node_modules', ...PACKAGE_SEGMENTS),
  ];
  if (path.basename(dir) === '.bin') {
    roots.push(path.resolve(dir, '..', ...PACKAGE_SEGMENTS));
  }
  // The platform must reach the embedded-root segment comparison: on
  // win32, Node_Modules/Scopegrain spellings are the same directories,
  // and a case-sensitive miss silently drops the only root that can
  // prove ownership for a shim inside the package (task 429).
  const embedded = packageRootEmbedded(candidateAbs, platform);
  if (embedded) roots.push(embedded);
  try {
    const real = packageRootEmbedded(fs.realpathSync(candidateAbs), platform);
    if (real) roots.push(real);
  } catch { /* dangling shim: roots above still apply */ }
  return roots;
}

// Default PATH scan: find `scopegrain` on PATH (accepting the Windows
// .cmd/.ps1/.exe/.bat candidates npm generates) and return the absolute
// candidate only when it belongs to the same installed package that owns
// serverPath. When serverPath itself lives in an installed
// node_modules/scopegrain layout that layout identifies the OWNER
// package — it never proves a PATH candidate belongs to it: the former
// installedLayout shortcut returned found[0] unverified (task 529
// hardening), so a foreign `scopegrain` earlier on PATH would have won
// and the bare token would launch that foreign copy at runtime. Every
// candidate must now prove same-package ownership via shimPackageRoots
// (npm-global Windows/POSIX and local-.bin layouts included); when none
// matches, the caller falls back to the dev launch instead of guessing.
// A development checkout therefore keeps the absolute dev launch even
// if an unrelated global copy is on PATH, and existing dev-checkout
// rendering stays byte-identical. Returns the absolute candidate path
// or null.
/**
 * @param {{ serverPath?: string, env?: Record<string, string>, platform?: string }} [options]
 * @returns {string | null}
 */
export function resolveScopegrainShimOnPath({
  serverPath, env = process.env, platform = process.platform,
} = {}) {
  const pathEnv = env?.PATH ?? env?.Path ?? '';
  if (typeof pathEnv !== 'string' || pathEnv === '') return null;
  const delimiter = platform === 'win32' ? ';' : ':';
  const candidates = platform === 'win32'
    ? WIN_SHIM_CANDIDATES : POSIX_SHIM_CANDIDATES;
  const found = [];
  for (const dir of String(pathEnv).split(delimiter)) {
    if (dir === '') continue;
    for (const name of candidates) {
      const abs = path.join(dir, name);
      try {
        if (fs.statSync(abs).isFile()) found.push(abs);
      } catch { /* not on this PATH entry */ }
    }
    if (found.length > 0 && platform !== 'win32') break;
  }
  if (found.length === 0) return null;
  // No serverPath to match against: any PATH hit counts.
  if (serverPath === undefined) return found[0];
  const root = serverInstallRoot(serverPath);
  if (root === null) return null;
  // Every candidate — including when root is an installed
  // node_modules/<package> layout — must prove it belongs to the
  // package that owns serverPath. There is deliberately no
  // installed-layout shortcut and no root-embedded shortcut: both
  // accepted found[0] merely because the OWNER layout looked installed,
  // regardless of which package the candidate came from.
  for (const candidate of found) {
    if (shimPackageRoots(candidate, platform)
      .some((r) => samePath(r, root, platform))) {
      return candidate;
    }
  }
  return null;
}

function isShimToken(token) {
  return typeof token === 'string'
    && (token === SHIM_BARE || /^scopegrain\.(cmd|ps1|exe|bat)$/i.test(token));
}

// Normalize an injected resolver result / explicit launch to a launch
// prefix. A found shim (true, a path string, or a bare single-token
// shim array) always emits `['scopegrain', 'mcp']` so MCP hosts launch
// the stdio server subcommand rather than CLI help. Returns null for
// "not found".
function normalizeShimResult(result) {
  if (Array.isArray(result)) {
    if (result.length === 0
      || !result.every((t) => typeof t === 'string' && t !== '')) {
      throw err('INVALID_ADAPTER_INPUT',
        'launch must be a non-empty array of non-empty strings');
    }
    const isShim = isShimToken(result[0]);
    const launch = isShim && result.length === 1
      ? [result[0], 'mcp']
      : [...result];
    return { launch, shim: isShim };
  }
  if (result === true || (typeof result === 'string' && result !== '')) {
    return { launch: [...SHIM_LAUNCH], shim: true };
  }
  return null;
}

const RESOLVER_KEYS = [
  'resolveScopegrainShim', 'scopegrainShimResolver', 'shimResolver',
];

// Derive the launch prefix for renderAdapters. Precedence: explicit
// opts.launch, then an injected resolver (opts.resolveScopegrainShim and
// aliases; a function is called with 'scopegrain', any other value is the
// result itself — null/false forces dev mode without a PATH scan), then
// the boolean opts.useScopegrainShim, then the default PATH resolver
// (opts.env / opts.platform may be injected for tests). Returns
// {launch|null, shim} where launch null means the dev launch. Exported
// so the whole-file native descriptors (src/hosts/native.mjs, task 529)
// reuse this exact derivation instead of duplicating package detection.
/**
 * @param {any} opts launch options (launch/resolver/useScopegrainShim/env/platform)
 * @param {any} serverPath effective absolute server path for the default resolver
 * @returns {{launch: string[] | null, shim: boolean}}
 */
export function deriveLaunch(opts, serverPath) {
  if ('launch' in opts && opts.launch !== undefined) {
    return normalizeShimResult(opts.launch) ?? { launch: null, shim: false };
  }
  for (const key of RESOLVER_KEYS) {
    if (key in opts) {
      const value = opts[key];
      const result = typeof value === 'function'
        ? value(SHIM_BARE) : value;
      return normalizeShimResult(result) ?? { launch: null, shim: false };
    }
  }
  if ('useScopegrainShim' in opts) {
    return opts.useScopegrainShim
      ? { launch: [...SHIM_LAUNCH], shim: true }
      : { launch: null, shim: false };
  }
  const found = resolveScopegrainShimOnPath({
    serverPath, env: opts.env, platform: opts.platform,
  });
  return found
    ? { launch: [...SHIM_LAUNCH], shim: true }
    : { launch: null, shim: false };
}

// Args after the launch command: the shim/dev prefix tail comes first,
// then --project/--config.
function stdioArgs(launch, projectRoot, configRel) {
  return [...launch.slice(1), '--project', projectRoot, '--config', configRel];
}

function renderClaude(launch, projectRoot, configRel) {
  return JSON.stringify({
    mcpServers: {
      scopegrain: {
        type: 'stdio',
        command: launch[0],
        args: stdioArgs(launch, projectRoot, configRel),
      },
    },
  }, null, 2) + '\n';
}

function renderDevin(launch, projectRoot, configRel) {
  return JSON.stringify({
    mcpServers: {
      scopegrain: {
        command: launch[0],
        args: stdioArgs(launch, projectRoot, configRel),
      },
    },
  }, null, 2) + '\n';
}

function renderCodex(launch, projectRoot, configRel) {
  const args = stdioArgs(launch, projectRoot, configRel)
    .map(tomlString).join(', ');
  return [
    '# Proposed fragment for .codex/config.toml (review before merging)',
    '[mcp_servers.scopegrain]',
    `command = ${tomlString(launch[0])}`,
    `args = [${args}]`,
    '',
  ].join('\n');
}

// Authoritative OpenCode V2 shape (opencode.ai/docs/mcp-servers):
// {mcp:{servers:{scopegrain:{type:'local',command:[tokens],disabled:true}}}}
function renderOpencode(launch, projectRoot, configRel) {
  return JSON.stringify({
    mcp: {
      servers: {
        scopegrain: {
          type: 'local',
          command: [...launch, '--project', projectRoot, '--config', configRel],
          disabled: true,
        },
      },
    },
  }, null, 2) + '\n';
}

// Active project-local OpenCode config, written as a dedicated whole file at
// `.opencode/opencode.json` (a documented OpenCode project config path that
// deep-merges next to root opencode.json/opencode.jsonc; verified against
// opencode v2.6.7). It never touches the shared root config and enables the
// Scopegrain MCP server out of the box: `disabled: false`.
export function renderOpencodeProjectConfig(launch, projectRoot, configRel) {
  return JSON.stringify({
    $schema: 'https://opencode.ai/config.json',
    mcp: {
      servers: {
        scopegrain: {
          type: 'local',
          command: [...launch, '--project', projectRoot, '--config', configRel],
          disabled: false,
        },
      },
    },
  }, null, 2) + '\n';
}

// Antigravity (.agents/mcp_config.json): disabled:true proposal, stdio.
function renderAntigravity(launch, projectRoot, configRel) {
  return JSON.stringify({
    mcpServers: {
      scopegrain: {
        command: launch[0],
        args: stdioArgs(launch, projectRoot, configRel),
        disabled: true,
      },
    },
  }, null, 2) + '\n';
}

// Hermes Agent (~/.hermes/config.yaml): PROVISIONAL - the format is an
// approved target without a verified in-repo spec. The fragment subtree
// mirrors the documented mcp_servers shape as strict JSON (valid YAML 1.2)
// for manual merge only; enabled:false until the owner reviews it.
function renderHermes(launch, projectRoot, configRel) {
  return JSON.stringify({
    format: 'provisional',
    verified: false,
    note: 'unverified proposal: merge fragment.mcp_servers manually into '
      + `${renderHostHome(`${HOST_HOME_ROOTS.hermes}/config.yaml`)} `
      + 'after review; the harness never writes '
      + 'global host configuration',
    fragment: {
      mcp_servers: {
        scopegrain: {
          command: launch[0],
          args: stdioArgs(launch, projectRoot, configRel),
          enabled: false,
        },
      },
    },
  }, null, 2) + '\n';
}

function renderCopilot(launch, projectRoot, configRel) {
  return JSON.stringify({
    servers: {
      scopegrain: {
        type: 'stdio',
        command: launch[0],
        args: stdioArgs(launch, projectRoot, configRel),
      },
    },
  }, null, 2) + '\n';
}

function renderCursor(launch, projectRoot, configRel) {
  return JSON.stringify({
    mcpServers: {
      scopegrain: {
        type: 'stdio',
        command: launch[0],
        args: stdioArgs(launch, projectRoot, configRel),
      },
    },
  }, null, 2) + '\n';
}

// Cline (docs.cline.bot/mcp): the mcpServers shape lives in the GLOBAL
// settings file (~/.cline/data/settings/cline_mcp_settings.json for the
// CLI; the VS Code extension keeps its own cline_mcp_settings.json under
// globalStorage). There is no project-level MCP config — the fragment is
// a manual-merge proposal into a global file the harness never writes;
// disabled:true keeps the merge opt-in after review.
function renderCline(launch, projectRoot, configRel) {
  return JSON.stringify({
    mcpServers: {
      scopegrain: {
        command: launch[0],
        args: stdioArgs(launch, projectRoot, configRel),
        disabled: true,
      },
    },
  }, null, 2) + '\n';
}

// Roo Code (.roo/mcp.json): project-level MCP config, mcpServers object
// with command/args/disabled per the documented example.
function renderRoo(launch, projectRoot, configRel) {
  return JSON.stringify({
    mcpServers: {
      scopegrain: {
        command: launch[0],
        args: stdioArgs(launch, projectRoot, configRel),
        disabled: true,
      },
    },
  }, null, 2) + '\n';
}

// Kilo Code (kilo.ai/docs/automate/mcp): servers live under the top-level
// `mcp` key of kilo.jsonc (project root or .kilo/kilo.jsonc) as
// {type:'local', command:[tokens], enabled} — enabled:false until the
// owner reviews the merge.
function renderKilo(launch, projectRoot, configRel) {
  return JSON.stringify({
    mcp: {
      scopegrain: {
        type: 'local',
        command: [...launch, '--project', projectRoot, '--config', configRel],
        enabled: false,
      },
    },
  }, null, 2) + '\n';
}

// Gemini CLI (.gemini/settings.json): mcpServers entries take
// command/args/cwd/timeout/trust — stdio is implied by `command` (no
// `type` field). `trust` is never emitted: server approval stays
// interactive.
function renderGemini(launch, projectRoot, configRel) {
  return JSON.stringify({
    mcpServers: {
      scopegrain: {
        command: launch[0],
        args: stdioArgs(launch, projectRoot, configRel),
      },
    },
  }, null, 2) + '\n';
}

// Zed (task 590): no project-level MCP surface is verified in this
// repository, so the fragment DECLARES the absence instead of proposing a
// server entry. .zed/settings.json is host policy (agent tool permissions)
// and is never copied, merged or written. The JSON stays a review document
// under the harness integrations tree; no host root is touched.
function renderZed() {
  return JSON.stringify({
    format: 'minimal-profile',
    verified: false,
    host: 'zed',
    mcpServers: null,
    surfaces: {
      skills: 'absent', commands: 'absent', agents: 'absent',
      hooks: 'absent', mcp: 'absent', gate: 'absent',
    },
    note: 'No MCP server entry is proposed for Zed: no project-level MCP '
      + 'configuration format is verified in this repository, and an '
      + 'unverified shape is never emitted as paste-ready. '
      + '.zed/settings.json is host policy and is never written by '
      + 'Scopegrain.',
  }, null, 2) + '\n';
}

// Windsurf / Devin Desktop (~/.codeium/windsurf/mcp_config.json): the
// documented Cascade MCP file is GLOBAL — never written. The fragment is
// a manual-merge proposal; disabled:true keeps it opt-in.
function renderWindsurf(launch, projectRoot, configRel) {
  return JSON.stringify({
    mcpServers: {
      scopegrain: {
        command: launch[0],
        args: stdioArgs(launch, projectRoot, configRel),
        disabled: true,
      },
    },
  }, null, 2) + '\n';
}

// Generic host: the most common JSON stdio MCP shape plus a note that the
// descriptor is a scaffold, not a certified format (generic adapter).
function renderGeneric(launch, projectRoot, configRel) {
  return JSON.stringify({
    note: 'generic host scaffold: merge mcpServers.scopegrain into the '
      + 'host MCP configuration manually after review',
    mcpServers: {
      scopegrain: {
        type: 'stdio',
        command: launch[0],
        args: stdioArgs(launch, projectRoot, configRel),
        disabled: true,
      },
    },
  }, null, 2) + '\n';
}

// CodeBuddy / JoyCode (task 594): minimal-profile hosts with no verified
// project-level MCP surface in this repository. The fragment DECLARES the
// absence instead of proposing a server entry; no host root is touched.
function renderMinimalProfile(host) {
  const spec = minimalProfile(host);
  return JSON.stringify({
    format: 'minimal-profile',
    verified: false,
    host,
    mcpServers: null,
    surfaces: { ...spec.surfaces },
    note: `No MCP server entry is proposed for ${host}: no project-level `
      + 'MCP configuration format is verified in this repository, and an '
      + 'unverified shape is never emitted as paste-ready. No host settings '
      + 'file is verified for this host, and none is written by Scopegrain.',
  }, null, 2) + '\n';
}

const RENDERERS = {
  claude: { file: 'claude-mcp.json', format: 'json', render: renderClaude },
  generic: { file: 'generic-mcp.json', format: 'json', render: renderGeneric },
  codex: { file: 'codex-mcp.toml', format: 'toml', render: renderCodex },
  opencode: { file: 'opencode-mcp.json', format: 'json', render: renderOpencode },
  devin: { file: 'devin-mcp.json', format: 'json', render: renderDevin },
  antigravity: { file: 'antigravity-mcp.json', format: 'json',
    render: renderAntigravity },
  hermes: { file: 'hermes-mcp.json', format: 'provisional',
    render: renderHermes },
  copilot: { file: 'copilot-mcp.json', format: 'json',
    render: renderCopilot },
  cursor: { file: 'cursor-mcp.json', format: 'json',
    render: renderCursor },
  cline: { file: 'cline-mcp.json', format: 'json', render: renderCline },
  roo: { file: 'roo-mcp.json', format: 'json', render: renderRoo },
  kilo: { file: 'kilo-mcp.json', format: 'json', render: renderKilo },
  'gemini-cli': { file: 'gemini-cli-mcp.json', format: 'json',
    render: renderGemini },
  zed: { file: 'zed-profile.json', format: 'minimal-profile',
    render: renderZed },
  codebuddy: { file: 'codebuddy-profile.json', format: 'minimal-profile',
    render: () => renderMinimalProfile('codebuddy') },
  joycode: { file: 'joycode-profile.json', format: 'minimal-profile',
    render: () => renderMinimalProfile('joycode') },
  windsurf: { file: 'windsurf-mcp.json', format: 'json',
    render: renderWindsurf },
};

// renderAdapters(config, {projectRoot, configPath, instructionsPath,
// serverPath, resolveScopegrainShim?, launch?, env?, platform?}) ->
// {files, metadata}. projectRoot/configPath must always be absolute;
// configPath must be contained inside projectRoot. In dev mode serverPath
// must also be an absolute path string (unchanged INVALID_ADAPTER_INPUT
// contract) and fragments embed machine-local absolute server/root paths
// plus the project-relative --config token. In global (shim) mode
// serverPath is ignored entirely — it may be omitted or relative — and
// fragments embed only the bare `scopegrain` command plus the absolute
// --project root and the relative --config token.
export function renderAdapters(config, opts) {
  const options = opts || {};
  const { projectRoot, configPath, instructionsPath, serverPath } = options;
  for (const [k, v] of Object.entries({ projectRoot, configPath })) {
    if (typeof v !== 'string' || !path.isAbsolute(v)) {
      throw err('INVALID_ADAPTER_INPUT',
        `${k} must be an absolute path string`);
    }
  }
  const derived = deriveLaunch(options, serverPath);
  if (!derived.shim
    && derived.launch === null
    && (typeof serverPath !== 'string' || !path.isAbsolute(serverPath))) {
    throw err('INVALID_ADAPTER_INPUT',
      'serverPath must be an absolute path string');
  }
  const launch = derived.launch ?? ['node', serverPath];
  const machineLocal = !derived.shim;
  const configRel = configArgToken(projectRoot, path.resolve(configPath));
  const files = [];
  for (const host of config.hosts) {
    const spec = RENDERERS[host];
    if (!spec) throw err('UNKNOWN_HOST', `no adapter renderer for '${host}'`);
    files.push({
      host,
      relativePath: `integrations/${spec.file}`,
      format: spec.format,
      machineLocal,
      content: spec.render(launch, projectRoot, configRel),
    });
  }
  return {
    files,
    metadata: {
      machineLocal,
      instructionsPath: instructionsPath || null,
      note: derived.shim
        ? 'proposal fragments only; review before merging into host config; '
          + 'launch via the `scopegrain` shim found on PATH (no absolute '
          + 'server path embedded); regenerate after relocating the project '
          + 'or uninstalling the global scopegrain installation'
        : 'proposal fragments only; review before merging into host config; '
          + 'regenerate after moving the installation or project',
    },
  };
}
