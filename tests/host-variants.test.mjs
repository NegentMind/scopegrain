// SPDX-License-Identifier: Apache-2.0
// Host variants: opencode V2, antigravity app-cli/ide, emitAgents,
// selectionRequired metadata, no host-root writes, alias bridges.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderNativeAdapters } from '../src/hosts/native.mjs';
import { createConfig } from '../src/core/config.mjs';
import { KNOWN_HOSTS } from '../src/core/config.mjs';
import { DEFAULT_ANSWERS, cleanup, makeTempDir } from './helpers.mjs';

const CFG = '.scopegrain/config.json';

function cfg(hosts) {
  return createConfig(makeTempDir('h'),
    { ...DEFAULT_ANSWERS, hosts }, {});
}

test('opencode emits only the documented V2 variant', () => {
  const dir = makeTempDir('h');
  const { files, activationPlan } = renderNativeAdapters(
    createConfig(dir, { ...DEFAULT_ANSWERS, hosts: ['opencode'] }, {}),
    { configRel: CFG, projectRoot: dir });
  const v2 = files.find((f) => f.rel.includes('/opencode/v2/'));
  assert.ok(v2);
  assert.ok(!files.some((f) => f.rel.includes('/opencode/v1/')));
  const v2agent = files.find((f) =>
    f.rel.includes('/opencode/v2/') && f.rel.endsWith('reviewer.md'));
  assert.ok(v2agent.content.toString('utf8').includes('effect: deny'));
  const ve = activationPlan.entries.filter((e) => e.host === 'opencode');
  assert.ok(ve.length > 0);
  assert.ok(ve.every((e) => e.selectionRequired === false && e.variant === 'v2'));
  assert.ok(ve.every((e) => e.compatibility === 'documented-only'));
  cleanup(dir);
});

test('antigravity: app-cli emits agents, ide skills-only, mcp proposal', () => {
  const { files, activationPlan } = renderNativeAdapters(
    cfg(['antigravity']),
    { configRel: CFG, projectRoot: makeTempDir('ag') });
  assert.ok(KNOWN_HOSTS.includes('antigravity'));
  const cliAgent = files.find((f) =>
    f.rel.includes('/antigravity/app-cli/')
      && f.rel.endsWith('scopegrain-reviewer.md'));
  assert.ok(cliAgent, 'app-cli must emit agents');
  const fm = cliAgent.content.toString('utf8').split(/^---$/m)[1];
  assert.ok(fm.includes('view_file'));
  assert.ok(!files.some((f) =>
    f.rel.includes('/antigravity/ide/')
      && f.rel.includes('/agents/scopegrain-')),
    'ide variant must not emit agents');
  const mcp = files.find((f) =>
    f.rel.endsWith('/antigravity/.agents/mcp_config.json'));
  assert.ok(mcp);
  const mcpJson = JSON.parse(mcp.content.toString('utf8'));
  const srv = mcpJson.mcpServers.scopegrain;
  assert.equal(srv.command, 'node');
  assert.ok(!('disabled' in srv),
    'the dedicated file is the active config, not a disabled proposal');
  const entry = activationPlan.entries.find(
    (e) => e.destination === '.agents/mcp_config.json');
  assert.equal(entry.kind, 'mcp-config');
  assert.equal(entry.manualMerge, true);
  assert.equal(entry.machineLocal, true);
});

test('devin emits dedicated mcp_config file plus legacy merge fragment', () => {
  const dir = makeTempDir('h');
  try {
    const { files, activationPlan } = renderNativeAdapters(
      cfg(['devin']), { configRel: CFG, projectRoot: dir });
    const mcp = files.find((f) =>
      f.rel.endsWith('/devin/.devin/mcp_config.json'));
    assert.ok(mcp);
    const srv = JSON.parse(mcp.content.toString('utf8'))
      .mcpServers.scopegrain;
    assert.equal(srv.command, 'node');
    assert.ok(!('disabled' in srv),
      'the dedicated file is the active config, not a disabled proposal');
    const dests = new Map(activationPlan.entries
      .filter((e) => e.host === 'devin'
        && String(e.destination).startsWith('.devin/'))
      .map((e) => [e.destination, e.kind]));
    assert.equal(dests.get('.devin/mcp_config.json'), 'mcp-config');
    assert.equal(dests.get('.devin/config.json'), 'mcp');
    assert.ok(files.some((f) =>
      f.rel.endsWith('/devin/.devin/config.json')),
      'legacy merge fragment file must exist');
  } finally { cleanup(dir); }
});

test('codex TOML includes name; alias bridges exist per alias id', () => {
  const { files } = renderNativeAdapters(cfg(['codex', 'claude']),
    { configRel: CFG });
  const role = files.find((f) =>
    f.rel.endsWith('/codex/.codex/agents/scopegrain-reviewer.toml'));
  assert.ok(role.content.toString('utf8')
    .includes('name = "scopegrain-reviewer"'));
  const alias = files.find((f) =>
    f.rel.includes('/claude/') && f.rel.includes('scopegrain-pipeline'));
  assert.ok(alias, 'alias bridge for pipeline must exist');
  const ab = alias.content.toString('utf8');
  assert.ok(ab.split(/^---$/m)[1].includes('scopegrain-pipeline'));
});

test('all outputs confined to cfgDir; no host roots written', () => {
  const dir = makeTempDir('conf');
  const { files } = renderNativeAdapters(
    createConfig(dir, { ...DEFAULT_ANSWERS, hosts: KNOWN_HOSTS }, {}),
    { configRel: CFG, projectRoot: dir });
  for (const f of files) {
    assert.ok(f.rel.startsWith('.scopegrain/integrations/native/'),
      f.rel);
  }
  for (const root of ['.claude', '.codex', '.opencode', '.devin', '.agents']) {
    assert.ok(!fs.existsSync(`${dir}/${root}`));
  }
  cleanup(dir);
});
