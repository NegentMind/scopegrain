// SPDX-License-Identifier: Apache-2.0
// External MCP proposals: per-host review documents, always disabled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { KNOWN_HOSTS } from '../src/core/config.mjs';
import { buildExternalMcpInventory } from '../src/core/mcp-inventory.mjs';
import {
  EXTERNAL_MCP_HOST_SURFACES,
  EXTERNAL_MCP_PROPOSAL_KIND,
  EXTERNAL_MCP_PROPOSAL_VERSION,
  renderExternalMcpProposals,
} from '../src/hosts/mcp-proposals.mjs';

const CATALOG = JSON.parse(fs.readFileSync(
  new URL('../mcp-configs/ecc-mcp-servers.json', import.meta.url), 'utf8'));

const inventory = (opts) => buildExternalMcpInventory(CATALOG, opts);

function pairs(value, out = []) {
  if (Array.isArray(value)) {
    for (const v of value) pairs(v, out);
  } else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.push([k, v]);
      pairs(v, out);
    }
  }
  return out;
}

test('every known host has a declared MCP surface', () => {
  assert.equal(KNOWN_HOSTS.length, 17);
  assert.deepEqual(Object.keys(EXTERNAL_MCP_HOST_SURFACES).sort(),
    [...KNOWN_HOSTS].sort());
});

test('the default proposal is one disabled default connector per host', () => {
  const inv = inventory();
  for (const host of KNOWN_HOSTS) {
    const surface = EXTERNAL_MCP_HOST_SURFACES[host];
    if (surface === null) {
      // Declared absence (zed, task 590): no host MCP shape is verified, so
      // none is guessed - the renderer fails closed instead.
      assert.throws(() => renderExternalMcpProposals(inv, { host }),
        (e) => e.code === 'INVALID_ARGS'
          && new RegExp(`no MCP surface declared for host '${host}'`)
            .test(e.message), host);
      continue;
    }
    const proposal = renderExternalMcpProposals(inv, { host });
    assert.equal(proposal.kind, EXTERNAL_MCP_PROPOSAL_KIND, host);
    assert.equal(proposal.schemaVersion, EXTERNAL_MCP_PROPOSAL_VERSION, host);
    assert.equal(proposal.host, host);
    assert.equal(proposal.activation, 'manual-review-only', host);
    assert.equal(proposal.autoEnable, false, host);
    assert.equal(proposal.defaultConnector, 'chrome-devtools', host);
    assert.equal(proposal.file,
      `integrations/external-mcp/${host}-mcp-proposal.json`, host);
    assert.equal(proposal.servers.length, 1, host);
    const [entry] = proposal.servers;
    assert.equal(entry.id, 'chrome-devtools', host);
    assert.equal(entry.enabled, false, host);
    if (surface.disable === null) {
      assert.equal(entry.manualOnly, true, host);
      assert.equal(entry.hostMarker, null, host);
      assert.match(entry.mergeWarning, /ENABLE/, host);
    } else {
      assert.equal(entry.manualOnly, false, host);
      assert.deepEqual(entry.hostMarker,
        { [surface.disable.key]: surface.disable.value }, host);
      assert.equal(entry.mergeWarning, undefined, host);
    }
  }
});

test('opt-in selection is explicit and preserves order', () => {
  const proposal = renderExternalMcpProposals(inventory(),
    { host: 'opencode', selected: ['memory', 'github'] });
  assert.deepEqual(proposal.servers.map((s) => s.id), ['memory', 'github']);
  for (const s of proposal.servers) assert.equal(s.enabled, false);
  assert.deepEqual(proposal.skipped, []);
});

test('a selected id excluded by ECC_DISABLED_MCPS is skipped, never proposed', () => {
  const inv = inventory({ disabled: 'github,context7' });
  assert.equal(inv.entries.length, 38);
  const one = renderExternalMcpProposals(inv,
    { host: 'claude', selected: ['github', 'memory'], disabled: 'github' });
  assert.deepEqual(one.servers.map((s) => s.id), ['memory']);
  assert.deepEqual(one.skipped,
    [{ id: 'github', reason: 'excluded by ECC_DISABLED_MCPS' }]);
  const both = renderExternalMcpProposals(inv,
    { host: 'claude', selected: ['github', 'context7'], disabled: 'github,context7' });
  assert.deepEqual(both.servers, []);
  assert.equal(both.skipped.length, 2);
});

test('an inventory entry marked excluded is skipped without repeating the disabled list', () => {
  const inv = inventory({ disabled: 'github' });
  assert.deepEqual(inv.entries.find((e) => e.id === 'github').excluded,
    { by: 'ECC_DISABLED_MCPS' });
  const proposal = renderExternalMcpProposals(inv,
    { host: 'claude', selected: ['github', 'memory'] });
  assert.deepEqual(proposal.servers.map((s) => s.id), ['memory']);
  assert.deepEqual(proposal.skipped,
    [{ id: 'github', reason: 'excluded by ECC_DISABLED_MCPS' }]);
  // Repeating the exclusion in `disabled` does not duplicate the skip.
  const repeated = renderExternalMcpProposals(inv,
    { host: 'claude', selected: ['github'], disabled: 'github' });
  assert.deepEqual(repeated.servers, []);
  assert.equal(repeated.skipped.length, 1);
});

test('unknown host, unknown server and missing inventory fail closed', () => {
  const code = (fn) => {
    try {
      fn();
      return null;
    } catch (e) {
      return e.code;
    }
  };
  assert.equal(code(() => renderExternalMcpProposals(inventory(),
    { host: 'not-a-host' })), 'UNKNOWN_HOST');
  assert.equal(code(() => renderExternalMcpProposals(inventory(),
    { host: 'claude', selected: ['not-a-server'] })), 'INVALID_ARGS');
  assert.equal(code(() => renderExternalMcpProposals(inventory(),
    { host: 'claude', selected: 'github' })), 'INVALID_ARGS');
  assert.equal(code(() => renderExternalMcpProposals(null,
    { host: 'claude' })), 'INVALID_ARGS');
});

test('proposal data is inert: no enabling key, no execution surface', () => {
  for (const host of KNOWN_HOSTS) {
    if (EXTERNAL_MCP_HOST_SURFACES[host] === null) continue;
    const proposal = renderExternalMcpProposals(inventory(), { host });
    assert.deepEqual(JSON.parse(JSON.stringify(proposal)), proposal, host);
    for (const [key, value] of pairs(proposal)) {
      if (key === 'enabled') assert.equal(value, false, `${host}:enabled`);
      if (key === 'disabled') assert.equal(value, true, `${host}:disabled`);
      if (key === 'autoEnable') assert.equal(value, false, host);
    }
    assert.match(proposal.note, /Nothing here is written/);
  }
  const src = fs.readFileSync(
    new URL('../src/hosts/mcp-proposals.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src,
    /from\s+'node:(child_process|net|http|https|dgram|tls|fs)'/);
  assert.doesNotMatch(src, /\b(spawn|execFile|execSync|fork|fetch)\s*\(/);
});
