// SPDX-License-Identifier: Apache-2.0
// External MCP inventory: the ECC catalog replicated as declarative data.
// Every assertion here is about declarations - nothing starts a server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  MCP_DISABLED_ENV,
  MCP_PIN_STATUSES,
  MCP_SERVER_INVENTORY_VERSION,
  buildExternalMcpInventory,
  classifyMcpLaunch,
  normalizeExternalMcpServer,
  parseEccDisabledMcps,
} from '../src/core/mcp-inventory.mjs';

const CATALOG = JSON.parse(fs.readFileSync(
  new URL('../mcp-configs/ecc-mcp-servers.json', import.meta.url), 'utf8'));

const inventory = () => buildExternalMcpInventory(CATALOG);

test('the ECC catalog is declarative data with pinned provenance', () => {
  assert.equal(CATALOG.schemaVersion, MCP_SERVER_INVENTORY_VERSION);
  assert.equal(CATALOG.kind, 'mcp-server-inventory');
  assert.equal(CATALOG.defaultConnector, 'chrome-devtools');
  const { provenance } = CATALOG;
  assert.match(provenance.ref, /^[0-9a-f]{40}$/);
  assert.equal(provenance.license, 'MIT');
  assert.equal(provenance.sourceFiles.length, 2);
  for (const f of provenance.sourceFiles) {
    assert.match(f.sha256, /^[0-9a-f]{64}$/);
    assert.ok(f.bytes > 0, f.path);
  }
  assert.match(provenance.execution, /never/);
});

test('inventory declares 38 servers, none enabled, one default proposal', () => {
  const inv = inventory();
  assert.equal(inv.entries.length, 38);
  assert.equal(inv.summary.total, 38);
  assert.equal(inv.summary.enabled, 0);
  for (const e of inv.entries) {
    assert.equal(e.enabled, false, e.id);
    assert.equal(e.activation, 'manual-review-only', e.id);
    assert.equal(e.ownerDecision, 'pending', e.id);
  }
  const defaults = inv.entries.filter((e) => e.defaultConnector);
  assert.deepEqual(defaults.map((e) => e.id), ['chrome-devtools']);
  assert.equal(inv.entries.filter((e) => e.optIn).length, 37);
  assert.deepEqual(defaults[0].pin,
    { status: 'exact', ref: 'chrome-devtools-mcp@1.10.1' });
});

test('launcher, transport and pin counts are literal', () => {
  const { summary } = inventory();
  assert.deepEqual(summary.byTransport, { http: 12, stdio: 26 });
  assert.deepEqual(summary.byLauncher,
    { binary: 3, http: 12, node: 1, npx: 19, python: 1, uvx: 2 });
  assert.deepEqual(summary.pin, {
    exact: 4,
    latest: 3,
    range: 0,
    none: 18,
    path: 1,
    'not-applicable': 12,
  });
  assert.deepEqual(Object.keys(summary.pin).sort(),
    [...MCP_PIN_STATUSES].sort());
  // Coherent with the supply-chain audit (671): of the 18 npx launches
  // declared by mcp-servers.json, 16 carry no exact pin (13 bare + 3 latest);
  // the root .mcp.json connector is exactly pinned.
  const npxFromCatalog = inventory().entries.filter(
    (e) => e.source === 'mcp-configs/mcp-servers.json' && e.launcher === 'npx');
  assert.equal(npxFromCatalog.length, 18);
  assert.equal(npxFromCatalog.filter((e) => e.pin.status !== 'exact').length, 16);
  assert.equal(npxFromCatalog.filter((e) => e.pin.status === 'exact').length, 2);
  assert.equal(npxFromCatalog.filter((e) => e.pin.status === 'latest').length, 3);
});

test('env and header values are never carried, only key names', () => {
  const inv = inventory();
  const byId = new Map(inv.entries.map((e) => [e.id, e]));
  assert.deepEqual(byId.get('jira').envKeys,
    ['JIRA_API_TOKEN', 'JIRA_EMAIL', 'JIRA_URL']);
  assert.deepEqual(byId.get('github').envKeys,
    ['GITHUB_PERSONAL_ACCESS_TOKEN']);
  assert.deepEqual(byId.get('arcmira').headerKeys, ['Authorization']);
  for (const e of inv.entries) {
    assert.ok(!('env' in e), e.id);
    assert.ok(!('headers' in e), e.id);
    for (const k of [...e.envKeys, ...e.headerKeys]) {
      assert.match(k, /^[A-Za-z_][A-Za-z0-9_-]*$/, `${e.id}:${k}`);
    }
  }
  // A row that carried values still yields keys only: fields the inventory
  // does not declare (env/headers objects and anything else) are dropped.
  const probe = normalizeExternalMcpServer({
    id: 'probe',
    launch: { transport: 'stdio', command: 'npx', args: ['-y', 'pkg@1.0.0'] },
    env: { SECRET: 'YOUR_SECRET_HERE' },
    headers: { Authorization: 'Bearer YOUR_TOKEN_HERE' },
    envKeys: ['ONLY_KEY'],
    headerKeys: ['Authorization'],
    description: null,
  });
  assert.deepEqual(probe.envKeys, ['ONLY_KEY']);
  assert.deepEqual(probe.headerKeys, ['Authorization']);
  assert.ok(!('env' in probe));
  assert.ok(!('headers' in probe));
  assert.ok(!JSON.stringify(probe).includes('YOUR_SECRET_HERE'));
  assert.ok(!JSON.stringify(probe).includes('Bearer'));
  assert.deepEqual(Object.keys(probe).sort(), [
    'description', 'envKeys', 'headerKeys', 'id', 'launch', 'launcher',
    'packageSpec', 'pin', 'source', 'transport',
  ]);
});

test('ECC_DISABLED_MCPS is a declared exclusion, not a removal', () => {
  assert.equal(MCP_DISABLED_ENV, 'ECC_DISABLED_MCPS');
  assert.deepEqual(parseEccDisabledMcps('github, context7 ,github'),
    ['context7', 'github']);
  assert.deepEqual(parseEccDisabledMcps(''), []);
  assert.deepEqual(parseEccDisabledMcps(undefined), []);
  assert.deepEqual(parseEccDisabledMcps(['memory', 'github']),
    ['github', 'memory']);
  const inv = buildExternalMcpInventory(CATALOG,
    { disabled: 'github,context7,not-a-server' });
  assert.equal(inv.entries.length, 38);
  assert.equal(inv.summary.enabled, 0);
  assert.deepEqual(inv.summary.excluded, ['context7', 'github']);
  assert.deepEqual(inv.summary.unknownDisabled, ['not-a-server']);
  const excluded = inv.entries.filter((e) => e.excluded);
  assert.equal(excluded.length, 2);
  for (const e of excluded) assert.equal(e.excluded.by, MCP_DISABLED_ENV);
});

test('malformed input fails closed', () => {
  const code = (fn) => {
    try {
      fn();
      return null;
    } catch (e) {
      return e.code;
    }
  };
  assert.equal(code(() => buildExternalMcpInventory(null)), 'INVALID_ARGS');
  assert.equal(code(() => buildExternalMcpInventory(
    { ...CATALOG, schemaVersion: 2 })), 'INVALID_ARGS');
  assert.equal(code(() => buildExternalMcpInventory(
    { ...CATALOG, kind: 'other-document' })), 'INVALID_ARGS');
  assert.equal(code(() => buildExternalMcpInventory(
    { ...CATALOG, servers: [] })), 'INVALID_ARGS');
  assert.equal(code(() => buildExternalMcpInventory(
    { ...CATALOG, servers: [CATALOG.servers[0], CATALOG.servers[0]] })),
  'INVALID_ARGS');
  assert.equal(code(() => buildExternalMcpInventory(
    { ...CATALOG, defaultConnector: 'nope' })), 'INVALID_ARGS');
  assert.equal(code(() => parseEccDisabledMcps('Bad Id')), 'INVALID_ARGS');
  assert.equal(code(() => parseEccDisabledMcps(42)), 'INVALID_ARGS');
});

test('classifyMcpLaunch names each launcher and its pin honestly', () => {
  const classify = (command, args) => classifyMcpLaunch(
    { transport: 'stdio', command, args });
  assert.deepEqual(classify('npx', ['-y', '@scope/pkg@1.2.3']).pin,
    { status: 'exact', ref: '@scope/pkg@1.2.3' });
  assert.equal(classify('npx', ['-y', 'pkg@latest']).pin.status, 'latest');
  assert.equal(classify('npx', ['-y', 'pkg']).pin.status, 'none');
  assert.equal(classify('npx', ['-y', 'pkg@^1.2']).pin.status, 'range');
  assert.equal(classify('npx', ['-y', '-p', '@mnemosyne_os/mcp@2.4.0', 'bin'])
    .packageSpec, '@mnemosyne_os/mcp@2.4.0');
  assert.equal(classify('uvx', ['mcp-atlassian==0.21.0']).pin.status, 'exact');
  assert.equal(classify('uvx', ['omega-memory', 'serve']).pin.status, 'none');
  const py = classify('python3', ['-m', 'evalview', 'mcp']);
  assert.equal(py.launcher, 'python');
  assert.deepEqual(py.pin, { status: 'none', ref: 'module:evalview' });
  const node = classify('node', ['/abs/it-mcp.js']);
  assert.equal(node.launcher, 'node');
  assert.deepEqual(node.pin, { status: 'path', ref: '/abs/it-mcp.js' });
  assert.equal(classify('nexus', ['mcp']).launcher, 'binary');
  assert.equal(classify('nexus', ['mcp']).pin.status, 'none');
  const http = classifyMcpLaunch(
    { transport: 'http', url: 'https://example.test/mcp' });
  assert.equal(http.launcher, 'http');
  assert.deepEqual(http.pin, { status: 'not-applicable', ref: null });
  assert.throws(() => classify('npx', 'not-an-array'), /args/);
  assert.throws(() => classifyMcpLaunch({ transport: 'sse', command: 'x' }),
    /transport/);
  assert.throws(() => classifyMcpLaunch(
    { transport: 'http', url: 'file:///etc/passwd' }), /http/);
});

test('the inventory module has no execution surface', () => {
  const src = fs.readFileSync(
    new URL('../src/core/mcp-inventory.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src,
    /from\s+'node:(child_process|net|http|https|dgram|tls|worker_threads)'/);
  assert.doesNotMatch(src, /\b(spawn|execFile|execSync|fork)\s*\(/);
  assert.doesNotMatch(src, /\bfetch\s*\(/);
  // No registration path: the inventory never imports the MCP server or the
  // host activation pipeline.
  assert.doesNotMatch(src, /from\s+'[^']*mcp\/server\.mjs'/);
  assert.doesNotMatch(src, /from\s+'[^']*hosts\/activation\.mjs'/);
});
