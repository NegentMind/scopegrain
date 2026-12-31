// SPDX-License-Identifier: Apache-2.0
// External MCP proposals: per-host, reviewable documents for servers that are
// NOT this harness's own MCP server. A proposal is inert by declaration:
// `autoEnable` is always false, every server entry is `enabled: false`, and a
// host marker (`disabled: true` / `enabled: false`) is emitted only for hosts
// whose documented config has a per-server disable switch - the same shapes
// render.mjs already emits for the Scopegrain server. Hosts without one get
// `manualOnly: true` and an explicit merge warning instead of a paste-ready
// enabled entry. Nothing here writes host roots, starts a server or registers
// one; the module imports no child-process or network API.
import { KNOWN_HOSTS } from '../core/config.mjs';
import { err } from '../core/errors.mjs';
import { parseEccDisabledMcps } from '../core/mcp-inventory.mjs';

export const EXTERNAL_MCP_PROPOSAL_KIND = 'mcp-external-proposal';
export const EXTERNAL_MCP_PROPOSAL_VERSION = 1;

// Per-host MCP surface, derived from the fragments render.mjs/native.mjs
// already document for the Scopegrain server itself. `disable` is the
// documented per-server switch that keeps a merged entry off; null means the
// host has no such switch, so a proposal for it must stay manual-merge only.
// A null HOST entry declares that the host has no verified MCP surface at
// all: renderExternalMcpProposals fails closed instead of guessing a shape.
export const EXTERNAL_MCP_HOST_SURFACES = Object.freeze({
  claude: Object.freeze({
    format: 'json', container: 'mcpServers', disable: null,
  }),
  codex: Object.freeze({
    format: 'toml', container: 'mcp_servers', disable: null,
  }),
  opencode: Object.freeze({
    format: 'json', container: 'mcp.servers',
    disable: Object.freeze({ key: 'disabled', value: true }),
  }),
  devin: Object.freeze({
    format: 'json', container: 'mcpServers', disable: null,
  }),
  antigravity: Object.freeze({
    format: 'json', container: 'mcpServers',
    disable: Object.freeze({ key: 'disabled', value: true }),
  }),
  hermes: Object.freeze({
    format: 'json-yaml', container: 'fragment.mcp_servers',
    disable: Object.freeze({ key: 'enabled', value: false }),
  }),
  copilot: Object.freeze({
    format: 'json', container: 'servers', disable: null,
  }),
  cursor: Object.freeze({
    format: 'json', container: 'mcpServers', disable: null,
  }),
  cline: Object.freeze({
    format: 'json', container: 'mcpServers',
    disable: Object.freeze({ key: 'disabled', value: true }),
  }),
  roo: Object.freeze({
    format: 'json', container: 'mcpServers',
    disable: Object.freeze({ key: 'disabled', value: true }),
  }),
  kilo: Object.freeze({
    format: 'json', container: 'mcp',
    disable: Object.freeze({ key: 'enabled', value: false }),
  }),
  'gemini-cli': Object.freeze({
    format: 'json', container: 'mcpServers', disable: null,
  }),
  windsurf: Object.freeze({
    format: 'json', container: 'mcpServers',
    disable: Object.freeze({ key: 'disabled', value: true }),
  }),
  generic: Object.freeze({
    format: 'json', container: 'mcpServers',
    disable: Object.freeze({ key: 'disabled', value: true }),
  }),
  // Task 590: Zed is a minimal-profile host - no project-level MCP surface is
  // verified, so none is proposed (null is a declaration of absence, not a
  // shape guess). The settings file is host policy and is never written.
  zed: null,
  // Task 594: same declaration for CodeBuddy and JoyCode - no project-level
  // MCP surface is verified for either, so the renderer fails closed.
  codebuddy: null,
  joycode: null,
});

const MERGE_WARNING = 'host has no documented per-server disable key: merging '
  + 'this entry would ENABLE the server, so the owner must decide before any '
  + 'merge';

function assertInventory(inventory) {
  if (inventory === null || typeof inventory !== 'object'
      || !Array.isArray(inventory.entries)) {
    throw err('INVALID_ARGS',
      'inventory must be a buildExternalMcpInventory result');
  }
  return inventory;
}

function selection(selected, inventory) {
  const list = selected === undefined
    ? [inventory.defaultConnector] : selected;
  if (!Array.isArray(list)
      || !list.every((id) => typeof id === 'string' && id !== '')) {
    throw err('INVALID_ARGS', 'selected must be a string array');
  }
  const ids = [...new Set(list)];
  const known = new Set(inventory.entries.map((e) => e.id));
  for (const id of ids) {
    if (!known.has(id)) {
      throw err('INVALID_ARGS',
        `selected server '${id}' is not in the inventory`);
    }
  }
  return ids;
}

// renderExternalMcpProposals(inventory, {host, selected?, disabled?}) ->
//   {kind, schemaVersion, host, format, container, file, activation,
//    autoEnable, defaultConnector, note, servers, skipped}
// `selected` defaults to the single default connector; `disabled` accepts the
// raw ECC_DISABLED_MCPS value or a parsed array. A selected id excluded by
// ECC_DISABLED_MCPS - passed here or already recorded on the inventory entry
// (`excluded`) - is reported in `skipped`, never silently dropped and never
// proposed. The result is a review document: no host file is written and no
// server is started or registered.
/**
 * @param {any} inventory
 * @param {{ host?: string, selected?: any, disabled?: any }} [options]
 */
export function renderExternalMcpProposals(inventory, {
  host, selected, disabled = [],
} = {}) {
  assertInventory(inventory);
  if (typeof host !== 'string' || !KNOWN_HOSTS.includes(host)) {
    throw err('UNKNOWN_HOST', `unknown host '${host}'`);
  }
  const surface = EXTERNAL_MCP_HOST_SURFACES[host];
  if (!surface) {
    throw err('INVALID_ARGS', `no MCP surface declared for host '${host}'`);
  }
  const disabledIds = parseEccDisabledMcps(disabled);
  const disabledSet = new Set(disabledIds);
  const byId = new Map(inventory.entries.map((e) => [e.id, e]));
  const servers = [];
  const skipped = [];
  for (const id of selection(selected, inventory)) {
    const entry = byId.get(id);
    if (disabledSet.has(id)) {
      skipped.push(Object.freeze({
        id, reason: 'excluded by ECC_DISABLED_MCPS',
      }));
      continue;
    }
    if (entry.excluded) {
      skipped.push(Object.freeze({
        id, reason: `excluded by ${entry.excluded.by}`,
      }));
      continue;
    }
    servers.push(Object.freeze({
      id,
      enabled: false,
      manualOnly: surface.disable === null,
      hostMarker: surface.disable === null
        ? null
        : Object.freeze({ [surface.disable.key]: surface.disable.value }),
      launch: entry.launch,
      envKeys: entry.envKeys,
      pin: entry.pin,
      ...(surface.disable === null ? { mergeWarning: MERGE_WARNING } : {}),
    }));
  }
  return Object.freeze({
    kind: EXTERNAL_MCP_PROPOSAL_KIND,
    schemaVersion: EXTERNAL_MCP_PROPOSAL_VERSION,
    host,
    format: surface.format,
    container: surface.container,
    file: `integrations/external-mcp/${host}-mcp-proposal.json`,
    activation: 'manual-review-only',
    autoEnable: false,
    defaultConnector: inventory.defaultConnector,
    note: 'Review document only. Nothing here is written to a host root, '
      + 'started or registered; a merged entry stays the owner\'s decision.',
    servers: Object.freeze(servers),
    skipped: Object.freeze(skipped),
  });
}
