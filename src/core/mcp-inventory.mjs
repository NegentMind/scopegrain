// SPDX-License-Identifier: Apache-2.0
// Formal MCP tool inventory (spec-kit parity): every registered tool gets
// an explicit contract entry with disposition, contract version,
// capability metadata and network posture. The inventory is derived from
// the live tool descriptors, so it can never drift from what the server
// actually registers.

import { operationDescriptor } from './operations.mjs';
import { err } from './errors.mjs';

export const MCP_CONTRACT_VERSION = '1';

const disposition = (t) =>
  t.config?.annotations?.readOnlyHint === true ? 'read-only' : 'local-write';

// `tools` is the array returned by createMCPTools (post-strictify).
// Each entry embeds the shared-operation descriptor (typed request /
// result / capabilities / retryable errors) so the inventory doubles as
// the transport-neutral contract surface for CLI and MCP consumers.
export function buildMcpInventory(tools) {
  return tools.map((t) => {
    const op = operationDescriptor(t);
    return Object.freeze({
      name: t.name,
      disposition: disposition(t),
      contract_version: MCP_CONTRACT_VERSION,
      capabilities: {
        arguments: Object.keys(t.config?.inputSchema ?? {}),
        destructive: t.config?.annotations?.destructiveHint === true,
        open_world: t.config?.annotations?.openWorldHint === true,
      },
      // Honest posture per class: closed-world tools never leave the
      // process; openWorldHint tools spawn the enrolled vantadb-server
      // and send data to the configured memory backend — local, not
      // 'never'.
      network: t.config?.annotations?.openWorldHint === true
        ? 'local' : 'never',
      // idempotentHint:false marks non-idempotent writes (CAS patches,
      // appends, creates): a blind retry can double-apply, so they are
      // honestly non-retryable.
      retryable: t.config?.annotations?.idempotentHint !== false,
      operation: op,
    });
  });
}

// ---------------------------------------------------------------------------
// External MCP server inventory (declarative data, never executed)
//
// The live inventory above describes THIS server's tools. The functions below
// normalize an external, reviewed catalog (mcp-configs/ecc-mcp-servers.json)
// into reviewable entries: launch classification, exact-pin status and
// declared exclusions (ECC_DISABLED_MCPS). Nothing here spawns, installs,
// registers or connects to a server - this module imports no child-process,
// network or host-activation API, and every entry it returns is declared
// `enabled: false` with `activation: 'manual-review-only'`, including the one
// default connector.
// ---------------------------------------------------------------------------

export const MCP_SERVER_INVENTORY_VERSION = 1;

// Exact upstream variable read by ECC's install/sync to exclude bundled MCPs.
export const MCP_DISABLED_ENV = 'ECC_DISABLED_MCPS';

export const MCP_PIN_STATUSES = Object.freeze([
  'exact', 'latest', 'range', 'none', 'path', 'not-applicable',
]);

const SERVER_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const EXACT_SEMVER = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const NPX_PACKAGE_FLAGS = new Set(['-p', '--package']);

function serverId(value, where) {
  if (typeof value !== 'string' || !SERVER_ID_RE.test(value)) {
    throw err('INVALID_ARGS', `${where} must match ${SERVER_ID_RE}`);
  }
  return value;
}

function stringList(value, where) {
  if (value === undefined) return [];
  if (!Array.isArray(value)
      || !value.every((v) => typeof v === 'string' && v !== '')) {
    throw err('INVALID_ARGS', `${where} must be a string array`);
  }
  return [...new Set(value)].sort();
}

// npm-style spec -> pin status. '@scope/name@1.2.3' is exact, '@latest' floats,
// a bare name carries no version, anything else (range/tag) is not exact.
function npmPin(spec) {
  if (spec === null) return Object.freeze({ status: 'none', ref: null });
  const at = spec.lastIndexOf('@');
  if (at <= 0) return Object.freeze({ status: 'none', ref: spec });
  const version = spec.slice(at + 1);
  const status = version === 'latest'
    ? 'latest'
    : (EXACT_SEMVER.test(version) ? 'exact' : 'range');
  return Object.freeze({ status, ref: spec });
}

// PEP 440 style: 'name==1.2.3' is exact; any other operator is a range.
function uvxPin(spec) {
  if (spec === null) return Object.freeze({ status: 'none', ref: null });
  const m = /^([A-Za-z0-9_.-]+)==(.+)$/.exec(spec);
  if (m) {
    return Object.freeze({
      status: EXACT_SEMVER.test(m[2]) ? 'exact' : 'range', ref: spec,
    });
  }
  return Object.freeze({ status: 'none', ref: spec });
}

function packageToken(launcher, args) {
  if (launcher === 'npx') {
    for (let i = 0; i < args.length; i += 1) {
      if (NPX_PACKAGE_FLAGS.has(args[i])) return args[i + 1] ?? null;
    }
    return args.find((a) => !a.startsWith('-')) ?? null;
  }
  if (launcher === 'uvx') return args.find((a) => !a.startsWith('-')) ?? null;
  if (launcher === 'python') {
    const i = args.indexOf('-m');
    return i >= 0 ? args[i + 1] ?? null : null;
  }
  return null;
}

// Classify a launch spec without running it: which launcher would start the
// server, which package spec it names, and whether that spec is an exact pin.
// http endpoints have no local pin ('not-applicable'); a `node <path>` launch
// pins a path, not a version ('path'); a bare binary declares no version.
export function classifyMcpLaunch(launch) {
  if (launch === null || typeof launch !== 'object' || Array.isArray(launch)) {
    throw err('INVALID_ARGS', 'launch must be an object');
  }
  const transport = launch.transport ?? 'stdio';
  if (transport !== 'stdio' && transport !== 'http') {
    throw err('INVALID_ARGS',
      `unsupported MCP transport '${transport}' (stdio|http)`);
  }
  if (transport === 'http') {
    if (typeof launch.url !== 'string' || !/^https?:\/\//.test(launch.url)) {
      throw err('INVALID_ARGS', 'http launch requires an http(s) url');
    }
    return Object.freeze({
      transport, launcher: 'http', packageSpec: null,
      pin: Object.freeze({ status: 'not-applicable', ref: null }),
    });
  }
  if (typeof launch.command !== 'string' || launch.command === '') {
    throw err('INVALID_ARGS', 'stdio launch requires a command');
  }
  const args = launch.args === undefined ? [] : launch.args;
  if (!Array.isArray(args) || !args.every((a) => typeof a === 'string')) {
    throw err('INVALID_ARGS', 'launch.args must be a string array');
  }
  const base = launch.command
    .replace(/\.(cmd|exe|mjs|js)$/i, '').split(/[\\/]/).pop();
  let launcher = 'binary';
  if (base === 'npx') launcher = 'npx';
  else if (base === 'uvx') launcher = 'uvx';
  else if (/^python(\d+(\.\d+)?)?$/.test(base)) launcher = 'python';
  else if (base === 'node') launcher = 'node';
  const packageSpec = packageToken(launcher, args);
  let pin;
  if (launcher === 'npx') pin = npmPin(packageSpec);
  else if (launcher === 'uvx') pin = uvxPin(packageSpec);
  else if (launcher === 'node') {
    pin = Object.freeze({ status: 'path', ref: args[0] ?? null });
  } else if (launcher === 'python') {
    pin = Object.freeze({
      status: 'none', ref: packageSpec ? `module:${packageSpec}` : null,
    });
  } else pin = Object.freeze({ status: 'none', ref: null });
  return Object.freeze({ transport, launcher, packageSpec, pin });
}

// Normalize one catalog row. Env/header VALUES are never read: only their key
// names are carried, so a credential placeholder cannot leak into the record.
export function normalizeExternalMcpServer(row) {
  if (row === null || typeof row !== 'object' || Array.isArray(row)) {
    throw err('INVALID_ARGS', 'server row must be an object');
  }
  const id = serverId(row.id, 'server id');
  if (row.source !== undefined
      && (typeof row.source !== 'string' || row.source === '')) {
    throw err('INVALID_ARGS', `server '${id}' source must be a string`);
  }
  const launch = classifyMcpLaunch(row.launch);
  const launchSpec = launch.transport === 'http'
    ? Object.freeze({ transport: 'http', url: row.launch.url })
    : Object.freeze({
      transport: 'stdio',
      command: row.launch.command,
      args: Object.freeze(
        row.launch.args === undefined ? [] : [...row.launch.args]),
    });
  const description = row.description ?? null;
  if (description !== null && typeof description !== 'string') {
    throw err('INVALID_ARGS', `server '${id}' description must be a string`);
  }
  return Object.freeze({
    id,
    source: row.source ?? null,
    launch: launchSpec,
    transport: launch.transport,
    launcher: launch.launcher,
    packageSpec: launch.packageSpec,
    pin: launch.pin,
    envKeys: Object.freeze(stringList(row.envKeys, `server '${id}' envKeys`)),
    headerKeys: Object.freeze(
      stringList(row.headerKeys, `server '${id}' headerKeys`)),
    description,
  });
}

// ECC_DISABLED_MCPS: comma/space separated ids (ECC's own syntax), or an
// already-split array. Deduplicated and sorted; malformed ids fail closed.
export function parseEccDisabledMcps(value) {
  if (value === undefined || value === null || value === '') return [];
  let tokens;
  if (Array.isArray(value)) tokens = value;
  else if (typeof value === 'string') tokens = value.split(/[,\s]+/);
  else throw err('INVALID_ARGS',
    `${MCP_DISABLED_ENV} must be a string or array`);
  const ids = tokens.filter((t) => t !== '');
  if (!ids.every((t) => typeof t === 'string')) {
    throw err('INVALID_ARGS', `${MCP_DISABLED_ENV} entries must be strings`);
  }
  for (const id of ids) serverId(id, `${MCP_DISABLED_ENV} entry`);
  return [...new Set(ids)].sort();
}

function countBy(items, keyOf) {
  const out = {};
  for (const item of items) {
    const key = keyOf(item);
    if (key === null || key === undefined) continue;
    out[key] = (out[key] ?? 0) + 1;
  }
  return Object.fromEntries(
    Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

// Build the declarative inventory from the mcp-configs catalog document.
// Every entry is inert by construction: `enabled` is ALWAYS false (the single
// default connector is the one a host proposal may offer by default, never an
// enabled server), activation is manual-review-only, and an id listed in
// ECC_DISABLED_MCPS is marked as a declared exclusion. Unknown disabled ids
// are reported, not invented as entries.
export function buildExternalMcpInventory(catalog, { disabled = [] } = {}) {
  if (catalog === null || typeof catalog !== 'object'
      || Array.isArray(catalog)) {
    throw err('INVALID_ARGS', 'catalog must be an object');
  }
  if (catalog.schemaVersion !== MCP_SERVER_INVENTORY_VERSION) {
    throw err('INVALID_ARGS',
      `catalog schemaVersion must be ${MCP_SERVER_INVENTORY_VERSION}`);
  }
  if (catalog.kind !== 'mcp-server-inventory') {
    throw err('INVALID_ARGS', 'catalog kind must be mcp-server-inventory');
  }
  if (!Array.isArray(catalog.servers) || catalog.servers.length === 0) {
    throw err('INVALID_ARGS', 'catalog.servers must be a non-empty array');
  }
  const disabledIds = parseEccDisabledMcps(disabled);
  const disabledSet = new Set(disabledIds);
  const entries = catalog.servers.map(normalizeExternalMcpServer);
  const ids = entries.map((e) => e.id);
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup !== undefined) {
    throw err('INVALID_ARGS', `catalog duplicates server '${dup}'`);
  }
  const defaultConnector = serverId(
    catalog.defaultConnector, 'catalog.defaultConnector');
  if (!ids.includes(defaultConnector)) {
    throw err('INVALID_ARGS',
      `default connector '${defaultConnector}' is not in catalog.servers`);
  }
  const decided = entries.map((e) => Object.freeze({
    ...e,
    enabled: false,
    activation: 'manual-review-only',
    defaultConnector: e.id === defaultConnector,
    optIn: e.id !== defaultConnector,
    excluded: disabledSet.has(e.id)
      ? Object.freeze({ by: MCP_DISABLED_ENV })
      : null,
    ownerDecision: 'pending',
  }));
  const summary = Object.freeze({
    total: decided.length,
    enabled: 0,
    defaultConnector,
    byTransport: Object.freeze(countBy(decided, (e) => e.transport)),
    byLauncher: Object.freeze(countBy(decided, (e) => e.launcher)),
    // Every status is reported, zero included: an unpinned launch is named,
    // not omitted from the counts.
    pin: Object.freeze(Object.fromEntries(MCP_PIN_STATUSES.map((status) => [
      status, decided.filter((e) => e.pin.status === status).length,
    ]))),
    excluded: Object.freeze(
      decided.filter((e) => e.excluded).map((e) => e.id).sort()),
    unknownDisabled: Object.freeze(
      disabledIds.filter((id) => !ids.includes(id))),
    ownerPending: decided.length,
  });
  return Object.freeze({
    schemaVersion: MCP_SERVER_INVENTORY_VERSION,
    defaultConnector,
    entries: Object.freeze(decided),
    summary,
  });
}
