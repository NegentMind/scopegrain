// SPDX-License-Identifier: Apache-2.0
// Host support tiers: machine-readable supported|experimental metadata in
// the native activation plan (hosts + entries), the host activate
// prepare/apply responses and the doctor host-fragments structured check.
// Tiers classify pilot validation only: `supported` means a native pilot
// was validated in a real session; `experimental` means documented-only
// projection with no validated pilot. Tiers never change activation
// behavior, permission scope or write authority.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HOST_SUPPORT_TIERS, effectiveSupportTier, renderNativeAdapters,
} from '../src/hosts/native.mjs';
import {
  prepareActivation, applyActivation,
} from '../src/hosts/activation.mjs';
import { runDoctor } from '../src/core/doctor.mjs';
import { KNOWN_HOSTS, createConfig } from '../src/core/config.mjs';
import {
  DEFAULT_ANSWERS, bootstrappedMiniCtx, cleanup, makeTempDir,
} from './helpers.mjs';

const CFG = '.scopegrain/config.json';

// The authoritative classification (task contract): devin, opencode and
// the antigravity app-cli surface are supported; every other host —
// including copilot and cursor — is experimental.
const EXPECTED = {
  devin: 'supported',
  opencode: 'supported',
  antigravity: 'supported',
  claude: 'experimental',
  codex: 'experimental',
  copilot: 'experimental',
  cursor: 'experimental',
  hermes: 'experimental',
  generic: 'experimental',
  cline: 'experimental',
  roo: 'experimental',
  kilo: 'experimental',
  'gemini-cli': 'experimental',
  windsurf: 'experimental',
  zed: 'experimental',
  codebuddy: 'experimental',
  joycode: 'experimental',
};

function cfg(hosts) {
  return createConfig(makeTempDir('tier'), { ...DEFAULT_ANSWERS, hosts }, {});
}

function fixture(hosts) {
  const dir = makeTempDir('tieract');
  const config = createConfig(dir, { ...DEFAULT_ANSWERS, hosts }, {});
  return { dir, ctx: { projectRoot: dir, configPath: CFG, config } };
}

test('every known host has an explicit tier; unknown falls back experimental', () => {
  for (const host of KNOWN_HOSTS) {
    assert.equal(HOST_SUPPORT_TIERS[host], EXPECTED[host],
      `HOST_SUPPORT_TIERS must classify '${host}' explicitly`);
    assert.equal(effectiveSupportTier(host), EXPECTED[host]);
  }
  assert.equal(effectiveSupportTier('no-such-host'), 'experimental',
    'unmapped hosts resolve conservatively to experimental');
  assert.equal(effectiveSupportTier('copilot'), 'experimental');
  assert.equal(effectiveSupportTier('cursor'), 'experimental');
});

test('effectiveSupportTier resolves antigravity surface overrides', () => {
  assert.equal(effectiveSupportTier('antigravity'), 'supported');
  assert.equal(effectiveSupportTier('antigravity', 'app-cli'), 'supported');
  assert.equal(effectiveSupportTier('antigravity', 'app'), 'supported');
  assert.equal(effectiveSupportTier('antigravity', 'cli'), 'supported');
  assert.equal(effectiveSupportTier('antigravity', 'ide'), 'experimental');
  // Overrides never leak across hosts: ide is not an opencode surface.
  assert.equal(effectiveSupportTier('opencode', 'v2'), 'supported');
  assert.equal(effectiveSupportTier('opencode', 'ide'), 'supported');
  assert.equal(effectiveSupportTier('copilot', 'ide'), 'experimental');
});

test('activationPlan.hosts exposes host-level tier and surface overrides', () => {
  const hosts = ['devin', 'opencode', 'antigravity', 'copilot', 'cursor'];
  const { activationPlan } = renderNativeAdapters(cfg(hosts),
    { configRel: CFG, projectRoot: makeTempDir('tier') });
  for (const host of hosts) {
    assert.equal(activationPlan.hosts[host].supportTier, EXPECTED[host],
      `hosts.${host}.supportTier`);
  }
  assert.equal(activationPlan.hosts.antigravity.supportTier, 'supported');
  assert.deepEqual(activationPlan.hosts.antigravity.surfaceSupportTiers,
    { ide: 'experimental' },
    'the ide downgrade is machine-readable at host level');
  assert.ok(!('surfaceSupportTiers' in activationPlan.hosts.devin),
    'hosts without overrides carry no surfaceSupportTiers key');
  assert.ok(!('surfaceSupportTiers' in activationPlan.hosts.opencode),
    'opencode v2 inherits the supported host tier — no override');
});

test('activation entries carry the effective tier, esp. antigravity variants', () => {
  const hosts = ['devin', 'opencode', 'antigravity', 'copilot', 'cursor'];
  const { activationPlan } = renderNativeAdapters(cfg(hosts),
    { configRel: CFG, projectRoot: makeTempDir('tier') });
  for (const e of activationPlan.entries) {
    assert.ok(e.supportTier === 'supported' || e.supportTier === 'experimental',
      `entry ${e.host}/${e.kind}/${e.id} carries a machine-readable tier`);
  }
  const byVariant = (v) => activationPlan.entries.filter(
    (e) => e.variant === v);
  for (const e of byVariant('app-cli')) {
    assert.equal(e.supportTier, 'supported',
      `app-cli entry ${e.kind}/${e.id}`);
  }
  assert.ok(byVariant('app-cli').length > 0);
  for (const e of byVariant('ide')) {
    assert.equal(e.supportTier, 'experimental',
      `ide entry ${e.kind}/${e.id}`);
  }
  assert.ok(byVariant('ide').length > 0);
  for (const e of byVariant('v2')) {
    assert.equal(e.supportTier, 'supported', `opencode v2 entry ${e.kind}/${e.id}`);
  }
  assert.ok(byVariant('v2').length > 0);
  for (const e of activationPlan.entries.filter(
    (x) => x.host === 'copilot' || x.host === 'cursor')) {
    assert.equal(e.supportTier, 'experimental',
      `${e.host} entry ${e.kind}/${e.id}`);
  }
});

test('prepareActivation exposes the effective tier for host and surface', () => {
  const { dir, ctx } = fixture(['devin', 'copilot', 'antigravity']);
  try {
    assert.equal(prepareActivation(ctx, { host: 'devin' }).supportTier,
      'supported');
    assert.equal(prepareActivation(ctx, { host: 'copilot' }).supportTier,
      'experimental');
    assert.equal(prepareActivation(ctx,
      { host: 'antigravity', surface: 'app-cli' }).supportTier, 'supported');
    assert.equal(prepareActivation(ctx,
      { host: 'antigravity', surface: 'ide' }).supportTier, 'experimental');
    // A surface NAME (not the variant id) resolves through the same override.
    assert.equal(prepareActivation(ctx,
      { host: 'antigravity', surface: 'ide' }).surface, 'ide');
  } finally { cleanup(dir); }
});

test('applyActivation exposes the effective tier for host and surface', () => {
  const { dir, ctx } = fixture(['copilot', 'antigravity']);
  try {
    const copilot = applyActivation(ctx, { host: 'copilot' });
    assert.equal(copilot.supportTier, 'experimental');
    assert.equal(copilot.mode, 'applied');
    const ide = applyActivation(ctx,
      { host: 'antigravity', surface: 'ide' });
    assert.equal(ide.supportTier, 'experimental');
    const appCli = applyActivation(ctx,
      { host: 'antigravity', surface: 'app-cli' });
    assert.equal(appCli.supportTier, 'supported');
  } finally { cleanup(dir); }
});

test('doctor host-fragments exposes structured per-surface supportTiers', () => {
  const hosts = ['devin', 'opencode', 'antigravity', 'copilot', 'cursor'];
  const { dir, ctx } = bootstrappedMiniCtx({ ...DEFAULT_ANSWERS, hosts });
  try {
    const report = runDoctor(ctx);
    const check = report.checks.find((c) => c.name === 'host-fragments');
    assert.ok(check, 'host-fragments check exists');
    assert.equal(typeof check.supportTiers, 'object',
      'supportTiers is a structured field, not only detail text');
    assert.equal(check.supportTiers.devin, 'supported');
    assert.equal(check.supportTiers['opencode:v2'], 'supported');
    assert.equal(check.supportTiers['antigravity:app-cli'], 'supported');
    assert.equal(check.supportTiers['antigravity:ide'], 'experimental');
    assert.equal(check.supportTiers.copilot, 'experimental');
    assert.equal(check.supportTiers.cursor, 'experimental');
  } finally { cleanup(dir); }
});
