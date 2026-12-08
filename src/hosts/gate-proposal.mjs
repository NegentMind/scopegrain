// SPDX-License-Identifier: Apache-2.0
// Native gate-channel proposals and generated hook artifacts. `task gate`
// is the machine decision endpoint; this module owns the narrow translation
// layer that lets a supported host ask it BEFORE an edit-class tool runs.
// Generated artifacts stay proposals under <configDir>/integrations/native;
// installation happens only through the explicit `host activate --apply`
// consent path. Nothing here writes a host root directly.
import path from 'node:path';
import { err } from '../core/errors.mjs';
import { decodeUtf8Strict, lstatOrNull, readFileLimited } from '../core/fsx.mjs';
import { resolveInside, toCanonicalRelative } from '../core/paths.mjs';
import { KNOWN_HOSTS } from '../core/config.mjs';
import { INSTALL_ROOT } from '../core/catalog.mjs';
import { loadLimits } from '../core/policy.mjs';

// Hosts whose native pre-edit interception surface has a documented,
// machine-decidable contract. The scope is deliberately edit-class only:
// shell execution is a separate threat model and is not claimed here.
export const GATE_HOSTS = Object.freeze(['devin', 'opencode', 'antigravity']);
const SURFACES = new Set(['claude', 'opencode', 'codex', 'devin', 'antigravity']);

const GATE_EXIT = {
  0: 'allow', 2: 'deny', 3: 'require-gate (advisory: host should ask the user)',
  1: 'error — fail-closed: a hook must treat non-zero as block',
};

const DEVIN_EDIT_MATCHER = '^(edit|write|multi_edit|notebook_edit)$';
const ANTIGRAVITY_EDIT_MATCHER =
  '^(write_file|edit_file|replace_file_content|write_to_file)$';

// Deadline pair for a command hook. The host kills the hook process tree at
// HOOK_TIMEOUT_SECONDS; the bridge gives `task gate` its own, shorter
// deadline (TIMEOUT_MS in templates/hosts/gate-bridge.mjs) so it can still
// print a decision. A hook killed by the host emits nothing at all, and no
// shell wrapper can recover from that, so the margin — not the wrapper — is
// what protects the fail-closed decision.
const HOOK_TIMEOUT_SECONDS = 15;
const BRIDGE_STARTUP_BUDGET_MS = 2000;

const RUNTIME_BRIDGE_DEST = Object.freeze({
  devin: '.devin/scopegrain-gate-bridge.mjs',
  antigravity: '.agents/scopegrain-gate-bridge.mjs',
  opencode: '.opencode/scopegrain-gate-bridge.mjs',
});

function cfgPrefix(configRel) {
  const rel = toCanonicalRelative(configRel, 'configRel');
  const idx = rel.lastIndexOf('/');
  return idx === -1 ? '' : rel.slice(0, idx + 1);
}

function fillTemplate(text, vars, label) {
  let out = text;
  for (const [key, value] of Object.entries(vars)) {
    out = out.split(`{{${key}}}`).join(value);
  }
  if (out.includes('{{')) {
    throw err('TEMPLATE_UNRESOLVED',
      `unresolved placeholder remains after rendering ${label}`);
  }
  return out;
}

function readGateTemplate(installRoot, rel) {
  const abs = resolveInside(installRoot, rel, `gate template ${rel}`);
  const st = lstatOrNull(abs);
  if (!st || st.isSymbolicLink() || !st.isFile()) {
    throw err('TEMPLATE_MISSING', `gate template missing: ${rel}`);
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('TEMPLATE_MISSING', `gate template too large: ${rel}`);
  }
  return decodeUtf8Strict(
    limited.content, 'TEMPLATE_MALFORMED', `gate template ${rel}`);
}

// Insert a value inside a double-quoted JS string in a template. The
// surrounding quotes are authored in the template, so this is the JSON
// string payload without its delimiters.
function jsStringContent(value) {
  return JSON.stringify(value).slice(1, -1);
}

function assertMachineRoot(projectRoot) {
  if (typeof projectRoot !== 'string' || !path.isAbsolute(projectRoot)) {
    throw err('INVALID_ADAPTER_INPUT',
      'native gate hooks require an absolute projectRoot');
  }
}

// Hook commands are machine-local and shell-specific. POSIX single quotes
// are robust; cmd.exe double quotes are the portable Windows form. Rather
// than pretend one quoting grammar fits both shells, generation rejects
// characters that are unsafe for the shell of the machine doing the render.
// Accept either a Node platform id ('win32') or the grammar name ('cmd') so
// a caller that already speaks in shells never silently gets POSIX output.
function isWindowsShell(platform) {
  return platform === 'win32' || platform === 'cmd';
}

function quoteFor(platform, absPath) {
  if (/[\r\n]/.test(absPath)) {
    throw err('INVALID_ADAPTER_INPUT',
      'hook bridge path must not contain a newline');
  }
  if (isWindowsShell(platform)) {
    if (/["%!]/.test(absPath)) {
      throw err('INVALID_ADAPTER_INPUT',
        'hook bridge path is unsafe for cmd.exe quoting');
    }
    return `"${absPath}"`;
  }
  return posixShellQuote(absPath);
}

// The shell grammar of an emitted command, disclosed so a proposal is never
// read as shell-agnostic.
function shellKind(platform = process.platform) {
  return isWindowsShell(platform) ? 'cmd' : 'posix';
}

export function bridgeHookCommand(bridgeAbs, host, platform = process.platform) {
  const primary = `${quoteFor(platform, process.execPath)} `
    + `${quoteFor(platform, bridgeAbs)} ${host}`;
  // Devin/Antigravity treat most launch failures as non-blocking, so the
  // shell fallback emits the host's explicit deny/block protocol instead of
  // relying on the exit code. On POSIX the bridge stdout is captured, which
  // extends fail-closed to a bridge that exits 0 without printing a decision.
  // Neither form can cover a host kill: the shell dies with the hook.
  const decision = host === 'devin' ? 'block' : 'deny';
  const json = `{"decision":"${decision}","reason":"scopegrain gate bridge failed"}`;
  if (isWindowsShell(platform)) return `${primary} || echo ${json}`;
  return `out=$(${primary}); s=$?; if [ "$s" -ne 0 ] || [ -z "$out" ];`
    + ` then printf '%s\\n' ${posixShellQuote(json)};`
    + ' else printf \'%s\\n\' "$out"; fi';
}

function bridgeCommand(bridgeAbs, host) {
  return bridgeHookCommand(bridgeAbs, host, process.platform);
}

function renderBridge({ installRoot, projectRoot, configRel }) {
  const template = readGateTemplate(
    installRoot, 'templates/hosts/gate-bridge.mjs');
  const binPath = path.resolve(installRoot, 'bin/scopegrain.mjs');
  return fillTemplate(template, {
    binPath: jsStringContent(binPath),
    projectRoot: jsStringContent(projectRoot),
    configRel: jsStringContent(configRel),
  }, 'gate bridge');
}

function renderOpencodePlugin({ bridgeAbs, installRoot }) {
  const template = readGateTemplate(
    installRoot, 'templates/hosts/opencode-gate-plugin.js');
  return fillTemplate(template, {
    bridgePath: jsStringContent(bridgeAbs),
    nodePath: jsStringContent(process.execPath),
  }, 'opencode gate plugin');
}

// The bridge deadline is authored in the bridge template, so the margin is
// derived from that file instead of duplicated: a template edit that pushes
// the bridge past the host deadline fails generation rather than silently
// turning a host kill into a fail-open allow.
export function gateTimeoutMargin(templateText) {
  const match = /const TIMEOUT_MS = (\d+);/.exec(templateText);
  if (!match) {
    throw err('TEMPLATE_MALFORMED', 'gate bridge template must declare '
      + '`const TIMEOUT_MS = <ms>;` so the host-deadline margin stays checked');
  }
  const bridgeMs = Number(match[1]);
  const hookMs = HOOK_TIMEOUT_SECONDS * 1000;
  return { hookMs, bridgeMs, marginMs: hookMs - bridgeMs };
}

function assertGateTimeoutMargin(templateText) {
  const margin = gateTimeoutMargin(templateText);
  if (margin.marginMs < BRIDGE_STARTUP_BUDGET_MS) {
    throw err('TEMPLATE_MALFORMED', `gate bridge deadline ${margin.bridgeMs} ms `
      + `leaves ${margin.marginMs} ms of the ${margin.hookMs} ms hook deadline; `
      + `at least ${BRIDGE_STARTUP_BUDGET_MS} ms is required for process `
      + 'startup, otherwise a host-side kill suppresses the decision');
  }
  return margin;
}

function marginNote(margin) {
  return `host hook deadline ${margin.hookMs} ms vs bridge deadline `
    + `${margin.bridgeMs} ms (margin ${margin.marginMs} ms): a hook killed by `
    + 'the host prints no decision, so this margin is the only defence';
}

function devinHooks(bridgeAbs) {
  return {
    PreToolUse: [
      {
        matcher: DEVIN_EDIT_MATCHER,
        hooks: [
          {
            type: 'command',
            command: bridgeCommand(bridgeAbs, 'devin'),
            timeout: HOOK_TIMEOUT_SECONDS,
          },
        ],
      },
    ],
  };
}

function antigravityHooks(bridgeAbs) {
  return {
    'scopegrain-gate': {
      PreToolUse: [
        {
          matcher: ANTIGRAVITY_EDIT_MATCHER,
          hooks: [
            {
              type: 'command',
              command: bridgeCommand(bridgeAbs, 'antigravity'),
              timeout: HOOK_TIMEOUT_SECONDS,
            },
          ],
        },
      ],
    },
  };
}

/**
 * @param {{host: string, source: string, destination: string, note: string,
 *   variant?: string, surfaces?: string[], kind?: string,
 *   sharedConfig?: boolean, selectionRequired?: boolean}} entry
 */
function gateEntry({
  host, source, destination, note, variant, surfaces, kind = 'hook-gate',
  sharedConfig = false, selectionRequired,
}) {
  return {
    host,
    kind,
    id: 'scopegrain-gate',
    ...(variant === undefined ? {} : { variant }),
    ...(surfaces === undefined ? {} : { surfaces }),
    ...(selectionRequired === undefined ? {} : { selectionRequired }),
    compatibility: 'documented-only',
    modelSelection: 'host-policy',
    permissionScope: 'project-local hook file; evaluates edit-class tools '
      + 'through `task gate` before execution',
    source,
    destination,
    manualMerge: true,
    activationMode: 'apply',
    machineLocal: true,
    ...(sharedConfig ? { sharedConfig: true } : {}),
    note,
  };
}

// Render the generated artifacts and activation entries for the supported
// gate hosts selected in config. Every host gets its own runtime bridge copy:
// the hook/plugin must invoke the installed project-local destination, not
// the proposal source inside the harness-owned integrations tree. Both are
// whole new project-local files and fit the create-only activation contract.
export function renderGateArtifacts({
  configRel, projectRoot, installRoot = INSTALL_ROOT, hosts = [],
}) {
  const selected = GATE_HOSTS.filter((host) => hosts.includes(host));
  if (selected.length === 0) return { files: [], entries: [] };
  assertMachineRoot(projectRoot);
  const prefix = cfgPrefix(configRel);
  const files = [];
  const entries = [];
  const regen = 'machine-local absolute paths; after relocation review the '
    + 'destination, reconcile dedicated generated files or explicitly replace '
    + 'shared hook config before re-running host activation; edit-class tools '
    + 'only, shell execution is out of scope';
  // Command-hook hosts share one deadline pair; opencode gates in-process
  // through the plugin, so it never needs the host hook margin.
  const margin = selected.some((host) => host !== 'opencode')
    ? assertGateTimeoutMargin(
      readGateTemplate(installRoot, 'templates/hosts/gate-bridge.mjs'))
    : null;

  const addBridge = (host, variant, surfaces, selectionRequired) => {
    const rel = `${prefix}integrations/native/${host}/gate-bridge.mjs`;
    const destination = RUNTIME_BRIDGE_DEST[host];
    files.push({
      rel,
      content: renderBridge({ installRoot, projectRoot, configRel }),
    });
    entries.push(gateEntry({
      host, source: rel, destination, variant, surfaces, selectionRequired,
      kind: 'hook-gate-bridge',
      note: regen + '; runtime bridge invoked by the installed hook/plugin',
    }));
    return path.resolve(projectRoot, destination);
  };

  if (selected.includes('devin')) {
    const bridgeAbs = addBridge('devin');
    const rel = `${prefix}integrations/native/devin/.devin/hooks.v1.json`;
    files.push({
      rel,
      content: JSON.stringify(devinHooks(bridgeAbs), null, 2) + '\n',
    });
    entries.push(gateEntry({
      host: 'devin', source: rel, destination: '.devin/hooks.v1.json',
      sharedConfig: true,
      note: regen + '; Devin blocks through the emitted decision JSON because '
        + 'non-zero exits other than 2 are non-blocking; '
        + `${shellKind()} shell wrapper; ${marginNote(margin)}`,
    }));
  }

  if (selected.includes('antigravity')) {
    const bridgeAbs = addBridge('antigravity', 'app-cli', ['app', 'cli']);
    const rel = `${prefix}integrations/native/antigravity/.agents/hooks.json`;
    files.push({
      rel,
      content: JSON.stringify(antigravityHooks(bridgeAbs), null, 2) + '\n',
    });
    entries.push(gateEntry({
      host: 'antigravity', source: rel, destination: '.agents/hooks.json',
      variant: 'app-cli', surfaces: ['app', 'cli'], sharedConfig: true,
      note: regen + '; Antigravity command hooks are fail-open on non-zero, '
        + 'so the bridge always exits 0 with an explicit allow/deny/force_ask decision; '
        + `${shellKind()} shell wrapper; ${marginNote(margin)}`,
    }));
  }

  if (selected.includes('opencode')) {
    const bridgeAbs = addBridge('opencode', 'v2', undefined, false);
    const rel = `${prefix}integrations/native/opencode/.opencode/plugins/scopegrain-gate.js`;
    files.push({
      rel,
      content: renderOpencodePlugin({ bridgeAbs, installRoot }),
    });
    entries.push(gateEntry({
      host: 'opencode', source: rel, variant: 'v2', selectionRequired: false,
      destination: '.opencode/plugins/scopegrain-gate.js',
      note: regen + '; OpenCode permission.evaluate enforces edit-class tools '
        + 'and never weakens an existing host ask posture',
    }));
  }

  return { files, entries };
}

// Claude Code blocks a PreToolUse call ONLY on exit 2 (stderr feeds
// back to the model); every other non-zero exit is a NON-blocking
// error. `task gate` returns {0,2,3} plus 1 on error, so the emitted
// command remaps any non-zero to 2 — the documented fail-closed policy
// then actually holds once merged. Retained as a manual proposal because
// Claude is outside the validated native pilot set.
function posixShellQuote(value) {
  const text = String(value);
  if (/[\r\n]/.test(text)) {
    throw err('INVALID_ADAPTER_INPUT', 'POSIX hook paths must not contain newlines');
  }
  return "'" + text.replace(/'/g, "'\\''") + "'";
}

// One wrapper per shell grammar, selected by the platform of the machine
// doing the render (the proposal is machine-local anyway). Both remap every
// non-zero gate exit — including 3, require-gate — to the single blocking
// code Claude honours.
export function claudeGateCommand(
  projectRoot, action, platform = process.platform, installRoot = INSTALL_ROOT,
) {
  const bin = path.resolve(installRoot, 'bin/scopegrain.mjs');
  const head = `${quoteFor(platform, process.execPath)} `
    + `${quoteFor(platform, bin)} task gate`
    + ` --project ${quoteFor(platform, projectRoot)} - ${action}`;
  if (isWindowsShell(platform)) return `${head} || exit /b 2`;
  return `${head}; s=$?; [ "$s" -eq 0 ] || exit 2`;
}

function claudeProposal(ctx) {
  const shell = shellKind();
  return {
    surface: 'settings.json hooks.PreToolUse',
    mergeTarget: '.claude/settings.json',
    gateKind: 'executable',
    shell,
    fragment: {
      hooks: {
        PreToolUse: [
          {
            matcher: 'Edit|Write|MultiEdit|NotebookEdit',
            hooks: [
              { type: 'command', command: claudeGateCommand(ctx.projectRoot, 'edit') },
            ],
          },
        ],
      },
    },
    note: 'manual merge proposal only; the wrapper is generated for the shell '
      + `of the machine that rendered it (shell: '${shell}' — POSIX \`$?\` vs `
      + 'cmd.exe `|| exit /b 2`), so regenerate it per platform instead of '
      + 'copying it. No PowerShell variant is emitted: a host that runs hook '
      + 'commands through PowerShell must translate the wrapper or keep the '
      + 'POSIX one. Exit contract: '
      + '0 allow, 2 deny, 3 require-gate. Claude blocks only on exit 2, so '
      + 'the wrapper remaps {1,3} to 2.',
  };
}

function codexProposal() {
  return {
    surface: 'config.toml approval_policy',
    mergeTarget: '.codex/config.toml',
    gateKind: 'declarative',
    shell: null,
    fragment: 'approval_policy = "on-request"',
    note: 'Declarative only: routes tool calls through the host\'s own'
      + ' approval flow. It does not call `task gate`.',
  };
}

function nativeHookProposal(ctx, host) {
  const { files } = renderGateArtifacts({
    configRel: ctx.configPath,
    projectRoot: ctx.projectRoot,
    hosts: [host],
  });
  const mergeTarget = host === 'devin' ? '.devin/hooks.v1.json'
    : host === 'antigravity' ? '.agents/hooks.json'
    : '.opencode/plugins/scopegrain-gate.js';
  const artifact = files.find((f) => f.rel.endsWith(
    mergeTarget.split('/').pop()));
  const fragment = host === 'opencode'
    ? { path: mergeTarget, plugin: artifact.content }
    : JSON.parse(artifact.content);
  return {
    surface: host === 'opencode'
      ? 'OpenCode v2 project plugin permission.evaluate'
      : `${mergeTarget} PreToolUse command hook`,
    mergeTarget,
    gateKind: 'executable',
    // The plugin spawns node directly; the command hooks go through a shell.
    shell: host === 'opencode' ? null : shellKind(),
    fragment,
    note: 'installable only through explicit `host activate --apply`; '
      + 'the bridge fails closed when it can run and gates edit-class tools '
      + 'only. Shell execution is not intercepted; this is non-adversarial '
      + 'workflow control, not a sandbox.',
  };
}

// Whether the rendered gate artifacts are already installed at their
// project-local destinations, byte for byte. Deliberately conservative: a
// hand-merged shared config that diverges from the proposal reports as not
// installed instead of claiming a half-truth. Only full-file activation
// destinations are consulted; shared host config is never written by us.
function gateInstalled(ctx, host) {
  if (!GATE_HOSTS.includes(host)) return false;
  const { files, entries } = renderGateArtifacts({
    configRel: ctx.configPath, projectRoot: ctx.projectRoot, hosts: [host],
  });
  if (entries.length === 0) return false;
  const sources = new Map(files.map((f) => [f.rel, f.content]));
  for (const entry of entries) {
    const source = sources.get(entry.source);
    if (!source || !entry.destination) return false;
    try {
      const abs = resolveInside(
        ctx.projectRoot, entry.destination, 'gate destination');
      const l = readFileLimited(abs, loadLimits().maxDocumentBytes);
      if (l.exceeded || l.content.toString('utf8') !== source) return false;
    } catch { return false; }
  }
  return true;
}

// A gate is only as honest as its surface. Devin/OpenCode/Antigravity use
// the generated native artifacts; claude/codex retain their older manual
// proposals; every other host remains documented-only with no fabrication.
// `gateKind` keeps an executable hook apart from a declarative host policy:
// only the first one actually asks `task gate` for a decision.
export function gateProposal(ctx, { host }) {
  if (!KNOWN_HOSTS.includes(host)) {
    throw err('UNKNOWN_HOST',
      `unknown host '${host}'; known: ${KNOWN_HOSTS.join(', ')}`);
  }
  const base = {
    host,
    channel: 'gate-proposal',
    installed: false,
    interceptsNativeTools: false,
    gateKind: null,
    shell: null,
    exitContract: GATE_EXIT,
    actionMapping: {
      'edit-class host tools (edit/write/patch-class)': 'edit',
      'read-class host tools': 'ungated by design',
      'shell execution': 'out of scope for this hook contract',
    },
  };
  if (!SURFACES.has(host)) {
    return {
      ...base,
      status: 'documented-only',
      reason: `no verified pre-action hook surface is documented for`
        + ` '${host}'; a native pilot remains required before any`
        + ` interception claim. No fragment emitted.`,
    };
  }
  const proposal = host === 'claude' ? claudeProposal(ctx)
    : host === 'codex' ? codexProposal()
    : nativeHookProposal(ctx, host);
  return {
    ...base,
    status: 'proposal',
    installed: gateInstalled(ctx, host),
    // The 0/1/2/3 exit contract belongs to command hooks. The OpenCode
    // plugin returns JSON decisions through permission.evaluate and never
    // sets a process exit code, so printing the contract there would be a
    // false claim about the installed surface.
    exitContract: host === 'opencode' ? null : GATE_EXIT,
    ...proposal,
    merge: 'owner installs or merges the proposal explicitly; the harness '
      + 'never writes shared host configuration without consent',
  };
}
