// SPDX-License-Identifier: Apache-2.0
// Task 9789c4ee (H-02): the opt-in tool-risk hold must be reachable through
// host activation/proposal, not only a direct renderGateArtifacts call.
// Covers explicit toolRisk API opts, the project-local opt-in policy file
// (.scopegrain/policy/tool-risk.json), installed-byte parity, explicit
// override/disable, and fail-closed handling of a malformed policy file.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyActivation, prepareActivation,
} from '../src/hosts/activation.mjs';
import {
  gateProposal, renderGateArtifacts, resolveToolRisk,
} from '../src/hosts/gate-proposal.mjs';
import { cmdHost } from '../src/cli/lifecycle.mjs';
import {
  cleanup, DEFAULT_ANSWERS, writeFile,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

function opencodeFixture() {
  return bootstrappedMiniCtx({ ...DEFAULT_ANSWERS, hosts: ['opencode'] });
}

function bridgeOf(files) {
  return files.find((f) => f.rel.endsWith('gate-bridge.mjs'));
}

test('tool risk hold defaults off and project policy file is absent-safe', () => {
  const { dir, ctx } = opencodeFixture();
  try {
    assert.deepEqual(resolveToolRisk({
      projectRoot: dir, configRel: ctx.configPath,
    }), { enabled: false, minRisk: null });
    const { files } = renderGateArtifacts({
      configRel: ctx.configPath, projectRoot: dir, hosts: ['opencode'],
    });
    assert.match(bridgeOf(files).content, /RISK_MIN_RISK = null/);
    const p = gateProposal(ctx, { host: 'opencode' });
    assert.deepEqual(p.toolRisk, { enabled: false, minRisk: null });
  } finally { cleanup(dir); }
});

test('explicit toolRisk option propagates through activation and gate proposal', () => {
  const { dir, ctx } = opencodeFixture();
  try {
    const preview = prepareActivation(ctx, {
      host: 'opencode', toolRisk: { minRisk: 'high' },
    });
    const bridge = preview.files.find(
      (f) => f.rel === '.opencode/scopegrain-gate-bridge.mjs');
    assert.ok(bridge, 'activation must plan the runtime bridge');
    assert.equal(bridge.action, 'create');
    // Preview writes nothing; apply renders the installed bytes next.
    assert.ok(!fs.existsSync(
      path.join(dir, '.opencode', 'scopegrain-gate-bridge.mjs')));

    applyActivation(ctx, {
      host: 'opencode', toolRisk: { minRisk: 'high' },
    });
    const installedBytes = fs.readFileSync(
      path.join(dir, '.opencode', 'scopegrain-gate-bridge.mjs'), 'utf8');
    assert.match(installedBytes, /RISK_MIN_RISK = "high"/);
    const installed = gateProposal(ctx, {
      host: 'opencode', toolRisk: { minRisk: 'high' },
    });
    assert.deepEqual(installed.toolRisk, { enabled: true, minRisk: 'high' });
    assert.equal(installed.installed, true,
      'gateProposal must compare the same explicit toolRisk render');

    // Invalid explicit values fail closed before planning any write.
    assert.throws(() => prepareActivation(ctx, {
      host: 'opencode', toolRisk: { minRisk: 'severe' },
    }), (e) => e.code === 'INVALID_VALUE');
  } finally { cleanup(dir); }
});

test('project opt-in policy file wires host activate/gate without a CLI flag', () => {
  const { dir, ctx } = opencodeFixture();
  try {
    writeFile(dir, '.scopegrain/policy/tool-risk.json',
      JSON.stringify({ schemaVersion: 1, minRisk: 'critical' }) + '\n');
    assert.deepEqual(resolveToolRisk({
      projectRoot: dir, configRel: ctx.configPath,
    }), { enabled: true, minRisk: 'critical' });

    const preview = prepareActivation(ctx, { host: 'opencode' });
    const bridge = preview.files.find(
      (f) => f.rel === '.opencode/scopegrain-gate-bridge.mjs');
    assert.equal(bridge.action, 'create');
    // Apply exactly as `host activate --host opencode --apply` does: the
    // host layer resolves the project policy file with no explicit option.
    applyActivation(ctx, { host: 'opencode' });
    const installedBytes = fs.readFileSync(
      path.join(dir, '.opencode', 'scopegrain-gate-bridge.mjs'), 'utf8');
    assert.match(installedBytes, /RISK_MIN_RISK = "critical"/);

    // Same path as `host gate --host opencode`: ctx carries projectRoot and
    // configPath; the resolver reads the opt-in file.
    const proposal = gateProposal(ctx, { host: 'opencode' });
    assert.deepEqual(proposal.toolRisk, { enabled: true, minRisk: 'critical' });
    assert.equal(proposal.installed, true);

    // An explicit null disables the hold even while the file opts in.
    assert.deepEqual(resolveToolRisk({
      toolRisk: null, projectRoot: dir, configRel: ctx.configPath,
    }), { enabled: false, minRisk: null });
  } finally { cleanup(dir); }
});

test('malformed project tool-risk policy fails closed typed', () => {
  const { dir, ctx } = opencodeFixture();
  try {
    writeFile(dir, '.scopegrain/policy/tool-risk.json', '{ not json');
    assert.throws(() => prepareActivation(ctx, { host: 'opencode' }),
      (e) => e.code === 'POLICY_MALFORMED');
    assert.throws(() => gateProposal(ctx, { host: 'opencode' }),
      (e) => e.code === 'POLICY_MALFORMED');
    assert.ok(!fs.existsSync(
      path.join(dir, '.opencode', 'scopegrain-gate-bridge.mjs')));

    writeFile(dir, '.scopegrain/policy/tool-risk.json',
      JSON.stringify({ schemaVersion: 1, minRisk: 'severe' }) + '\n');
    assert.throws(() => prepareActivation(ctx, { host: 'opencode' }),
      (e) => e.code === 'POLICY_MALFORMED');

    writeFile(dir, '.scopegrain/policy/tool-risk.json',
      JSON.stringify({ schemaVersion: 1, minRisk: 'high', extra: true })
      + '\n');
    assert.throws(() => gateProposal(ctx, { host: 'opencode' }),
      (e) => e.code === 'POLICY_MALFORMED');
  } finally { cleanup(dir); }
});

test('CLI --min-risk reaches host activate/gate and the installed bridge', async () => {
  const { dir, ctx } = opencodeFixture();
  try {
    const flags = {
      '--project': dir, '--config': ctx.configPath, '--host': 'opencode',
    };
    const preview = await cmdHost('activate', { ...flags, '--min-risk': 'high' });
    assert.equal(preview.mode, 'dry-run');
    assert.ok(!fs.existsSync(
      path.join(dir, '.opencode', 'scopegrain-gate-bridge.mjs')));

    const applied = await cmdHost('activate', {
      ...flags, '--min-risk': 'high', '--apply': true,
    });
    assert.equal(applied.mode, 'applied');
    const installedBytes = fs.readFileSync(
      path.join(dir, '.opencode', 'scopegrain-gate-bridge.mjs'), 'utf8');
    assert.match(installedBytes, /RISK_MIN_RISK = "high"/);

    const gate = await cmdHost('gate', { ...flags, '--min-risk': 'high' });
    assert.deepEqual(gate.toolRisk, { enabled: true, minRisk: 'high' });
    assert.equal(gate.installed, true,
      'host gate must compare the same --min-risk bridge');

    // An explicit flag wins over the project policy file (still supported).
    writeFile(dir, '.scopegrain/policy/tool-risk.json',
      JSON.stringify({ schemaVersion: 1, minRisk: 'critical' }) + '\n');
    const override = await cmdHost('gate', {
      ...flags, '--min-risk': 'medium',
    });
    assert.deepEqual(override.toolRisk, { enabled: true, minRisk: 'medium' });
    const fileOnly = await cmdHost('gate', flags);
    assert.deepEqual(fileOnly.toolRisk, { enabled: true, minRisk: 'critical' });

    for (const command of ['gate', 'activate']) {
      await assert.rejects(() => cmdHost(command, {
        ...flags, '--min-risk': 'severe',
      }), (e) => e.code === 'INVALID_ARGS');
    }
  } finally { cleanup(dir); }
});

test('unrelated config fixture still has no implicit risk opt-in', () => {
  // Guard against accidentally enabling the hold from the fixture config.
  const { dir, ctx } = opencodeFixture();
  try {
    assert.equal(ctx.config.hosts.includes('opencode'), true);
    const { files } = renderGateArtifacts({
      configRel: ctx.configPath, projectRoot: dir,
      hosts: ['opencode'], toolRisk: undefined,
    });
    assert.match(bridgeOf(files).content, /RISK_MIN_RISK = null/);
  } finally { cleanup(dir); }
});
