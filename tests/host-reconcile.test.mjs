// SPDX-License-Identifier: Apache-2.0
// Host-destination reconcile coverage (update --reconcile), the declared
// MCP merge targets for claude/codex, the honest activationMode metadata
// and doctor's visibility into manually-merged machine-local files.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { applyUpdate, prepareUpdate } from '../src/core/lifecycle.mjs';
import { runDoctor } from '../src/core/doctor.mjs';
import {
  applyActivation, prepareActivation,
} from '../src/hosts/activation.mjs';
import { renderNativeAdapters } from '../src/hosts/native.mjs';
import {
  cleanup, DEFAULT_ANSWERS, exists, makeTempDir, readJson, writeFile,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const CFG = '.scopegrain/config.json';
const miniInstall = () => lifecycleInstallRoot();

// Host-reconcile logic is independent of catalog size: the representative
// command/skills/agent set still exercises every host surface, while the real
// templates and adapter policies preserve the rendered formats.
function hostFixture(answers) {
  return bootstrappedMiniCtx(answers);
}

test('activation plan declares claude and codex MCP merge targets', () => {
  const { dir, ctx } = hostFixture();
  try {
    const config = readJson(dir, CFG);
    const { activationPlan } = renderNativeAdapters(
      { ...config, hosts: ['claude', 'codex'] },
      { configRel: CFG, projectRoot: dir, installRoot: miniInstall() });
    const claude = activationPlan.entries.find(
      (e) => e.host === 'claude' && e.kind === 'mcp');
    const codex = activationPlan.entries.find(
      (e) => e.host === 'codex' && e.kind === 'mcp');
    assert.ok(claude, 'claude declares an mcp merge entry');
    assert.ok(codex, 'codex declares an mcp merge entry');
    assert.equal(claude.destination, '.mcp.json');
    assert.equal(codex.destination, '.codex/config.toml');
    assert.equal(claude.machineLocal, true);
    assert.equal(codex.machineLocal, true);
    assert.ok(claude.source.endsWith('claude-mcp.json'));
    assert.ok(codex.source.endsWith('codex-mcp.toml'));
    // `host activate` discloses them as manual-merge skips like opencode.
    const skipped = prepareActivation(ctx, { host: 'claude', installRoot: miniInstall() }).skipped;
    assert.ok(skipped.some((s) => s.destination === '.mcp.json'));
  } finally { cleanup(dir); }
});

test('activationMode classifies every plan entry honestly', () => {
  const { dir } = hostFixture();
  try {
    const config = readJson(dir, CFG);
    const { activationPlan } = renderNativeAdapters(
      { ...config, hosts: [...config.hosts, 'devin', 'opencode', 'antigravity'] },
      { configRel: CFG, projectRoot: dir, installRoot: miniInstall() });
    assert.equal(activationPlan.schemaVersion, 2);
    assert.equal(activationPlan.entries.find((e) =>
      e.kind === 'hook-gate' && e.host === 'devin').sharedConfig, true);
    assert.equal(activationPlan.entries.find((e) =>
      e.kind === 'hook-gate-bridge' && e.host === 'devin').sharedConfig,
      undefined);
    const modes = new Set(['apply', 'merge', 'manual']);
    for (const e of activationPlan.entries) {
      assert.ok(modes.has(e.activationMode),
        `${e.host}/${e.kind} lacks a valid activationMode`);
    }
    const applyable = activationPlan.entries.filter(
      (e) => ['skill', 'command', 'command-alias', 'agent', 'mcp-config',
        'hook-gate', 'hook-gate-bridge'].includes(e.kind));
    assert.ok(applyable.length > 0);
    for (const e of applyable) {
      assert.equal(e.activationMode, 'apply');
    }
    for (const e of activationPlan.entries.filter(
      (x) => ['mcp', 'agent-declaration'].includes(x.kind))) {
      assert.equal(e.activationMode, 'merge');
    }
  } finally { cleanup(dir); }
});

test('update --reconcile previews and rewrites a diverged applied bridge', () => {
  const { dir, ctx } = hostFixture();
  try {
    applyActivation(ctx, { host: 'claude', installRoot: miniInstall() });
    const target = prepareActivation(ctx, { host: 'claude', installRoot: miniInstall() })
      .files[0].rel;
    const expected = fs.readFileSync(path.join(dir, target));
    writeFile(dir, target, 'user edited bridge');

    const preview = prepareUpdate(ctx, { reconcile: true, installRoot: miniInstall() });
    const entry = preview.hostBridges.files.find((f) => f.rel === target);
    assert.equal(entry.action, 'conflict');
    assert.equal(entry.reconcile, true);
    // Nothing else diverges in this fixture: every other bridge is noop.
    assert.ok(preview.hostBridges.counts.noop > 0);

    const res = applyUpdate(ctx, { reconcile: true, installRoot: miniInstall() });
    assert.ok(res.hostBridges.reconciled.some((r) => r.path === target));
    assert.ok(fs.readFileSync(path.join(dir, target)).equals(expected));
    // Second pass: the bridge is a clean noop again.
    const after = prepareUpdate(ctx, { reconcile: true, installRoot: miniInstall() });
    assert.equal(after.hostBridges.files.find(
      (f) => f.rel === target).action, 'noop');
  } finally { cleanup(dir); }
});

test('update --reconcile never rewrites a diverged shared hook config', () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['devin'] };
  const { dir, ctx } = hostFixture(answers);
  try {
    applyActivation(ctx, { host: 'devin', installRoot: miniInstall() });
    const shared = '.devin/hooks.v1.json';
    const bridge = '.devin/scopegrain-gate-bridge.mjs';
    const expectedBridge = fs.readFileSync(path.join(dir, bridge));
    writeFile(dir, shared, '{"userOwned":true}\n');
    writeFile(dir, bridge, 'user edited dedicated bridge');

    const preview = prepareUpdate(ctx, { reconcile: true, installRoot: miniInstall() });
    const sharedEntry = preview.hostBridges.files.find((f) => f.rel === shared);
    assert.equal(sharedEntry.action, 'conflict');
    assert.equal(sharedEntry.reconcile, false);
    assert.match(sharedEntry.reason, /shared host configuration/);
    const bridgeEntry = preview.hostBridges.files.find((f) => f.rel === bridge);
    assert.equal(bridgeEntry.action, 'conflict');
    assert.equal(bridgeEntry.reconcile, true);

    const res = applyUpdate(ctx, { reconcile: true, installRoot: miniInstall() });
    assert.equal(fs.readFileSync(path.join(dir, shared), 'utf8'),
      '{"userOwned":true}\n');
    assert.ok(!res.hostBridges.reconciled.some((r) => r.path === shared));
    assert.ok(res.hostBridges.conflicts.some((c) => c.path === shared));
    // Dedicated generated bridge files remain reconcilable; only the shared
    // configuration file is protected from wholesale rewrite.
    assert.ok(fs.readFileSync(path.join(dir, bridge)).equals(expectedBridge));
  } finally { cleanup(dir); }
});

test('update --reconcile never creates pending host destinations', () => {
  const { dir, ctx } = hostFixture({ ...DEFAULT_ANSWERS });
  try {
    // Nothing applied: every declared bridge is 'pending', never written.
    const preview = prepareUpdate(ctx, { reconcile: true, installRoot: miniInstall() });
    const pending = preview.hostBridges.files.filter(
      (f) => f.action === 'pending');
    assert.ok(pending.length > 0);
    assert.ok(pending.every((f) => f.reason.includes('host activate')));
    const res = applyUpdate(ctx, { reconcile: true, installRoot: miniInstall() });
    assert.equal(res.hostBridges.reconciled.length, 0);
    assert.ok(!exists(dir, '.claude'));
    assert.ok(!exists(dir, '.devin'));
    assert.ok(!exists(dir, '.codex'));
    assert.ok(!exists(dir, '.agents'));
    assert.ok(!exists(dir, '.opencode'));
  } finally { cleanup(dir); }
});

test('update --reconcile refuses non-file host destinations', () => {
  const { dir, ctx } = hostFixture();
  try {
    applyActivation(ctx, { host: 'claude', installRoot: miniInstall() });
    const target = prepareActivation(ctx, { host: 'claude', installRoot: miniInstall() })
      .files[0].rel;
    fs.rmSync(path.join(dir, target));
    fs.mkdirSync(path.join(dir, target));
    const preview = prepareUpdate(ctx, { reconcile: true, installRoot: miniInstall() });
    const entry = preview.hostBridges.files.find((f) => f.rel === target);
    assert.equal(entry.action, 'conflict');
    assert.equal(entry.reconcile, false);
    const res = applyUpdate(ctx, { reconcile: true, installRoot: miniInstall() });
    assert.ok(res.hostBridges.conflicts.some((c) => c.path === target));
    assert.ok(fs.statSync(path.join(dir, target)).isDirectory());
  } finally { cleanup(dir); }
});

test('update without --reconcile exposes no hostBridges section', () => {
  const { dir, ctx } = hostFixture();
  try {
    applyActivation(ctx, { host: 'claude', installRoot: miniInstall() });
    writeFile(dir, prepareActivation(ctx, { host: 'claude', installRoot: miniInstall() }).files[0].rel,
      'user edited bridge');
    const plain = prepareUpdate(ctx, { installRoot: miniInstall() });
    assert.equal(plain.hostBridges, undefined);
  } finally { cleanup(dir); }
});

test('doctor host-merge-targets: pending, stale and diverged literals', () => {
  const { dir, ctx } = hostFixture();
  try {
    // No merge target on disk: declared but pending, still ok.
    let report = runDoctor(ctx, { installRoot: miniInstall() });
    let check = report.checks.find((c) => c.name === 'host-merge-targets');
    assert.ok(check.ok);
    assert.ok(check.detail.includes('pending merge'));

    // Correct merge (fragment bytes copied verbatim): ok.
    const fragment = fs.readFileSync(
      path.join(dir, '.scopegrain/integrations/claude-mcp.json'), 'utf8');
    writeFile(dir, '.mcp.json', fragment);
    report = runDoctor(ctx, { installRoot: miniInstall() });
    check = report.checks.find((c) => c.name === 'host-merge-targets');
    assert.ok(check.ok, check.detail);

    // Stale literal: an absolute path outside projectRoot that is not in
    // the generated fragment (a relocated install) fails the check.
    const stale = fragment.replace(/"args": \[\s*"[^"]+"/,
      '"args": [\n        "C:\\\\relocated\\\\install\\\\server.mjs"');
    assert.notEqual(stale, fragment);
    writeFile(dir, '.mcp.json', stale);
    report = runDoctor(ctx, { installRoot: miniInstall() });
    check = report.checks.find((c) => c.name === 'host-merge-targets');
    assert.equal(check.ok, false);
    assert.notEqual(check.severity, 'warning');

    // Hand-edited divergence that still resolves inside the project is a
    // warning, not a hard failure (the .devin/config.json class of drift).
    const m = fragment.match(/"([^"]*server\.mjs)"/);
    assert.ok(m, 'fragment carries the server path literal');
    const inside = fragment.replace(
      m[0], `"${dir.replace(/\\/g, '/')}/merged.mjs"`);
    assert.notEqual(inside, fragment);
    writeFile(dir, '.mcp.json', inside);
    report = runDoctor(ctx, { installRoot: miniInstall() });
    check = report.checks.find((c) => c.name === 'host-merge-targets');
    assert.equal(check.ok, false);
    assert.equal(check.severity, 'warning');
  } finally { cleanup(dir); }
});

test('update --reconcile regenerates inline bridges after a canonical body change (9dd442a8)', () => {
  const { dir, ctx } = hostFixture();
  const patched = makeTempDir('patched-install');
  try {
    applyActivation(ctx, { host: 'claude', installRoot: miniInstall() });
    const target = '.claude/skills/scopegrain-mini-skill/SKILL.md';
    const targetAbs = path.join(dir, ...target.split('/'));
    const oldText = fs.readFileSync(targetAbs, 'utf8');
    // A new installation carries a different canonical body for the skill.
    fs.cpSync(miniInstall(), patched, { recursive: true });
    const newBody = '# mini-skill v2\n';
    fs.writeFileSync(
      path.join(patched, 'resources', 'skills', 'mini-skill', 'SKILL.md'),
      newBody);
    const newSha = createHash('sha256').update(newBody).digest('hex');

    const preview = prepareUpdate(ctx,
      { reconcile: true, installRoot: patched });
    const previewEntry = preview.hostBridges.files.find(
      (f) => f.rel === target);
    assert.equal(previewEntry.action, 'conflict');
    assert.equal(previewEntry.reconcile, true);
    // The snapshot and the bridge both carry the incoming body: the
    // prospective catalog renders against the plan bytes, not the old
    // on-disk snapshot.
    const snapEntry = preview.files.find(
      (f) => f.rel === '.scopegrain/skills/mini-skill/SKILL.md');
    assert.equal(snapEntry.action, 'conflict');
    assert.equal(snapEntry.reconcile, true);

    const res = applyUpdate(ctx,
      { reconcile: true, installRoot: patched });
    assert.ok(res.hostBridges.reconciled.some((r) => r.path === target));
    assert.ok(res.reconciled.some(
      (r) => r.path === '.scopegrain/skills/mini-skill/SKILL.md'));
    const newText = fs.readFileSync(targetAbs, 'utf8');
    assert.notEqual(newText, oldText);
    assert.ok(newText.includes(newBody.trim()));
    assert.ok(newText.includes(`sha256: "${newSha}"`));

    const after = prepareUpdate(ctx,
      { reconcile: true, installRoot: patched });
    assert.equal(after.hostBridges.files.find(
      (f) => f.rel === target).action, 'noop');
    const check = runDoctor(ctx, { installRoot: patched })
      .checks.find((c) => c.name === 'host-fragments');
    assert.ok(check && check.ok, check?.detail);
  } finally {
    cleanup(dir);
    cleanup(patched);
  }
});
