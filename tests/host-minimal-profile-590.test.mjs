// SPDX-License-Identifier: Apache-2.0
// Minimal host profiles (task 590): Gemini CLI (.gemini) and Zed (.zed).
// The contract is "minimal profiles by default; every surface declares that
// hooks/commands do not exist". These tests pin the three layers that make
// that literal:
//   1. the declaration table (src/hosts/minimal-profile.mjs) - absent
//      surfaces are named, never fabricated;
//   2. the closed policy rows (policy/ecc-hook-profiles.json + gate
//      proposal) - no hook artifact, no gate command, no materialization;
//   3. the projections and their activation fixtures - create-only,
//      idempotent, CONFLICT on divergence, and no global write.
// Fixtures are disposable project trees; HOME/USERPROFILE/SCOPEGRAIN_HOME
// point at disposable directories so a leaked global write fails the test
// instead of touching the user.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MINIMAL_PROFILE_HOSTS, REQUIRED_ABSENCES, SURFACE_STATES,
  declaredAbsences, minimalProfile,
} from '../src/hosts/minimal-profile.mjs';
import {
  HOST_SUPPORT_TIERS, renderNativeAdapters,
} from '../src/hosts/native.mjs';
import { renderAdapters } from '../src/hosts/render.mjs';
import {
  eccHookProjection, gateProposal, loadEccHookProfileMatrix,
} from '../src/hosts/gate-proposal.mjs';
import {
  applyActivation, prepareActivation,
} from '../src/hosts/activation.mjs';
import { hostManifest } from '../src/hosts/host-manifest.mjs';
import { EXTERNAL_MCP_HOST_SURFACES } from '../src/hosts/mcp-proposals.mjs';
import {
  AGENTS_MD_HOSTS, KNOWN_HOSTS, createConfig,
} from '../src/core/config.mjs';
import { hasManagedSection } from '../src/core/managed-section.mjs';
import {
  DEFAULT_ANSWERS, cleanup, exists, makeTempDir, withEnv, writeFile,
} from './helpers.mjs';
import {
  destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const CFG = '.scopegrain/config.json';
const HOSTS = ['gemini-cli', 'zed'];
const install = () => lifecycleInstallRoot();

const cfg = (hosts) => createConfig(
  makeTempDir('m590'), { ...DEFAULT_ANSWERS, hosts }, {});

function fixture(host) {
  const dir = makeTempDir('m590act');
  const config = createConfig(dir, { ...DEFAULT_ANSWERS, hosts: [host] }, {});
  return { dir, ctx: { projectRoot: dir, configPath: CFG, config } };
}

test('declarations: the minimal profile names every absent surface', () => {
  assert.ok(Object.isFrozen(MINIMAL_PROFILE_HOSTS));
  for (const host of HOSTS) {
    assert.ok(KNOWN_HOSTS.includes(host), `${host} is an admitted host`);
    assert.ok(Object.isFrozen(MINIMAL_PROFILE_HOSTS[host]), host);
    assert.ok(Object.isFrozen(MINIMAL_PROFILE_HOSTS[host].surfaces), host);
    const spec = minimalProfile(host);
    assert.equal(spec.profile, 'minimal', host);
    // Both hosts declare the two surfaces the 590 contract requires.
    for (const key of REQUIRED_ABSENCES) {
      assert.equal(spec.surfaces[key], 'absent', `${host}:${key}`);
    }
    for (const [name, state] of Object.entries(spec.surfaces)) {
      assert.ok(SURFACE_STATES.includes(state), `${host}:${name}=${state}`);
    }
    const absent = declaredAbsences(host);
    assert.deepEqual(absent, [...absent].sort(), host);
    for (const key of REQUIRED_ABSENCES) assert.ok(absent.includes(key), host);
    assert.equal(spec.settingsPolicy, 'never-written', host);
    assert.ok(spec.sources.length > 0 && spec.sources.every(
      (s) => /^https:\/\//.test(s)), host);
  }
  // Gemini keeps only its documented surfaces: skills + TOML commands, no
  // agents, no hooks, manual MCP merge.
  const gem = minimalProfile('gemini-cli');
  assert.equal(gem.surfaces.commands, 'documented-toml');
  assert.equal(gem.surfaces.skills, 'documented');
  assert.equal(gem.surfaces.agents, 'absent');
  assert.equal(gem.surfaces.hooks, 'absent');
  assert.equal(gem.surfaces.mcp, 'manual-merge');
  assert.equal(gem.eccRoot, '.gemini');
  // Zed is a pure minimal profile: nothing is projected beyond the
  // declaration, and its settings file is host policy.
  const zed = minimalProfile('zed');
  assert.ok(Object.values(zed.surfaces).every((s) => s === 'absent'),
    'every Zed surface is declared absent');
  assert.deepEqual(declaredAbsences('zed'),
    Object.keys(zed.surfaces).sort());
  assert.equal(zed.eccRoot, '.zed');
  // No AGENTS.md support is verified for Zed in this repository, so the
  // entrypoint is not fabricated.
  assert.ok(!AGENTS_MD_HOSTS.has('zed'));
  // Both are experimental until a native pilot ("experimental salvo piloto").
  for (const host of HOSTS) {
    assert.equal(HOST_SUPPORT_TIERS[host], 'experimental', host);
  }
  assert.throws(() => minimalProfile('not-a-host'),
    (e) => e.code === 'UNKNOWN_HOST');
  assert.throws(() => declaredAbsences(undefined),
    (e) => e.code === 'UNKNOWN_HOST');
});

test('policy rows: no hook artifact and no gate command for either host', () => {
  const matrix = loadEccHookProfileMatrix({ installRoot: install() });
  for (const host of HOSTS) {
    const row = matrix.hosts[host];
    assert.ok(row, `${host} has a closed matrix row`);
    assert.deepEqual([...row.gateArtifacts], [], host);
    assert.deepEqual(row.destinations, {}, host);
    assert.equal(row.activation, 'documented-only', host);
    assert.equal(row.command, null, `${host} declares no gate command`);
    // A consented projection still materializes nothing.
    for (const profile of ['off', 'minimal', 'standard', 'strict']) {
      const p = eccHookProjection({
        profile, host, consent: true, installRoot: install(),
      });
      assert.equal(p.materializes, false, `${profile} ${host}`);
      assert.deepEqual(p.artifacts, [], `${profile} ${host}`);
      assert.deepEqual(p.destinations, {}, `${profile} ${host}`);
    }
    const gate = gateProposal({}, { host });
    assert.equal(gate.status, 'documented-only', host);
    assert.equal(gate.gateKind, null, host);
    assert.match(gate.reason, /no verified pre-action hook surface/, host);
  }
});

test('projections: Zed declares absence, Gemini keeps documented surfaces', () => {
  const dir = makeTempDir('m590proj');
  try {
    // --- Zed: descriptor + instructions under the harness tree only.
    const config = createConfig(dir, { ...DEFAULT_ANSWERS, hosts: ['zed'] }, {});
    const { files, activationPlan } = renderNativeAdapters(
      config, { configRel: CFG });
    assert.ok(files.length > 0);
    assert.ok(files.every((f) =>
      f.rel.startsWith('.scopegrain/integrations/native/zed/')));
    const proposal = files.find(
      (f) => f.rel.endsWith('/zed-proposal.json'));
    assert.ok(proposal, 'zed-proposal.json emitted');
    const doc = JSON.parse(proposal.content.toString('utf8'));
    assert.equal(doc.format, 'minimal-profile');
    assert.equal(doc.profile, 'minimal');
    assert.equal(doc.verified, false);
    assert.equal(doc.host, 'zed');
    assert.equal(doc.settingsFile, '.zed/settings.json');
    assert.equal(doc.settingsPolicy, 'never-written');
    assert.equal(doc.surfaces.hooks, 'absent');
    assert.equal(doc.surfaces.gate, 'absent');
    assert.equal(doc.surfaces.commands, 'absent');
    assert.deepEqual(doc.declaredAbsent, declaredAbsences('zed'));
    assert.match(doc.note, /never copied, merged or written/);
    const instr = files.find((f) => f.rel.endsWith('/instructions.md'));
    assert.ok(instr, 'instructions emitted');
    assert.ok(hasManagedSection(instr.content.toString('utf8')),
      'instructions carry managed markers');
    // No activation destination is a Zed host root.
    const zedEntries = activationPlan.entries.filter((e) => e.host === 'zed');
    assert.ok(zedEntries.length > 0);
    for (const e of zedEntries) {
      assert.ok(!String(e.destination).startsWith('.zed'), e.destination);
      assert.equal(e.supportTier, 'experimental');
    }
    // The MCP fragment is a declaration of absence, not a server entry.
    const rendered = renderAdapters(config, {
      projectRoot: dir,
      configPath: path.join(dir, CFG),
      instructionsPath: path.join(dir, '.scopegrain/instructions.md'),
      serverPath: path.join(dir, 'server.mjs'),
    });
    const frag = rendered.files.find(
      (f) => f.relativePath === 'integrations/zed-profile.json');
    assert.ok(frag, 'integrations/zed-profile.json emitted');
    const fragDoc = JSON.parse(frag.content);
    assert.equal(fragDoc.mcpServers, null);
    assert.equal(fragDoc.surfaces.mcp, 'absent');
    assert.ok(!rendered.files.some((f) => /zed-mcp\.json$/.test(f.relativePath)),
      'no MCP file is fabricated for Zed');
    assert.equal(EXTERNAL_MCP_HOST_SURFACES.zed, null,
      'external MCP proposals declare the absence too');

    // --- Gemini: the ECC `.gemini` root projects through the adapter's
    // documented surfaces; nothing raw from ECC enters.
    const gemCfg = createConfig(dir, { ...DEFAULT_ANSWERS, hosts: ['gemini-cli'] }, {});
    const gem = renderNativeAdapters(gemCfg, { configRel: CFG });
    assert.ok(gem.files.every((f) =>
      f.rel.startsWith('.scopegrain/integrations/native/gemini-cli/')));
    const geminiMd = gem.files.find((f) => f.rel.endsWith('/GEMINI.md'));
    assert.ok(geminiMd, 'GEMINI.md managed entrypoint bridge');
    const md = geminiMd.content.toString('utf8');
    assert.ok(hasManagedSection(md));
    assert.ok(md.includes('`.scopegrain/instructions.md`'),
      'the bridge points at the canonical instructions, not ECC bytes');
    assert.ok(gem.files.some((f) => /\.gemini\/commands\/.*\.toml$/.test(f.rel)),
      'the documented TOML command dialect is projected');
    assert.ok(!gem.files.some((f) => f.rel.includes('/agents/')),
      'no agent bridge is fabricated');
    const gemEntries = gem.activationPlan.entries;
    assert.ok(gemEntries.some((e) =>
      e.destination === 'GEMINI.md' && e.kind === 'instructions'));
    assert.ok(gemEntries.some((e) =>
      e.destination === '.gemini/settings.json' && e.kind === 'mcp'),
    'MCP stays a disclosed manual merge');
  } finally { cleanup(dir); }
});

test('activation fixtures per host: create-only, idempotent, CONFLICT, no global write', () => {
  for (const host of HOSTS) {
    const { dir, ctx } = fixture(host);
    const home = makeTempDir('m590home');
    const sgHome = makeTempDir('m590sghome');
    const hostRoot = host === 'zed' ? '.zed' : '.gemini';
    try {
      const restore = withEnv({
        HOME: home, USERPROFILE: home, SCOPEGRAIN_HOME: sgHome,
      });
      try {
        // Dry-run: reports creates, writes nothing.
        const preview = prepareActivation(ctx, { host, installRoot: install() });
        assert.equal(preview.mode, 'dry-run');
        assert.ok(preview.files.length > 0, host);
        assert.ok(preview.files.every((f) => f.action === 'create'), host);
        assert.ok(!exists(dir, hostRoot), `${host} dry-run writes nothing`);

        // First apply: create-only inside the project.
        const first = applyActivation(ctx, { host, installRoot: install() });
        assert.ok(first.applied > 0, host);
        assert.ok(exists(dir, '.scopegrain/integrations/native/'
          + `${host}/${host}-proposal.json`), host);
        if (host === 'zed') {
          assert.ok(!exists(dir, '.zed'),
            'the Zed settings file is host policy - never created');
          assert.ok(exists(dir, '.scopegrain/integrations/native/'
            + 'zed/instructions.md'));
        } else {
          assert.ok(exists(dir, '.gemini/skills'), 'skill root applied');
          assert.ok(exists(dir, 'GEMINI.md'));
          assert.ok(!exists(dir, '.gemini/settings.json'),
            'shared MCP config is never written');
        }

        // Idempotent re-apply.
        const second = applyActivation(ctx, { host, installRoot: install() });
        assert.equal(second.applied, 0, `${host} re-apply is noop`);

        // Divergence: prepare reports the conflict, apply blocks it and
        // never overwrites the owner's bytes.
        const target = host === 'zed'
          ? '.scopegrain/integrations/native/zed/instructions.md'
          : 'GEMINI.md';
        const abs = path.join(dir, ...target.split('/'));
        const original = fs.readFileSync(abs, 'utf8');
        fs.writeFileSync(abs, `${original}\n<!-- owner edit -->\n`);
        const divergent = prepareActivation(
          ctx, { host, installRoot: install() });
        assert.ok(divergent.files.some((f) =>
          f.rel === target && f.action === 'conflict'),
        `${host} divergence is reported`);
        assert.throws(
          () => applyActivation(ctx, { host, installRoot: install() }),
          (e) => e.code === 'PLAN_CONFLICT'
            && String(e.message).includes(target),
          `${host} apply aborts on divergence`);
        assert.equal(fs.readFileSync(abs, 'utf8'),
          `${original}\n<!-- owner edit -->\n`,
          `${host} never overwrites a divergent destination`);

        // Host manifest: the never-written settings file / merge target is
        // disclosed as shared instead of silently dropped.
        const manifest = hostManifest(ctx, { host, installRoot: install() });
        if (host === 'gemini-cli') {
          assert.ok(manifest.shared.some(
            (s) => s.destination === '.gemini/settings.json'), host);
        } else {
          assert.deepEqual(manifest.shared, [],
            'Zed declares no merge target at all');
        }
        assert.ok(manifest.generated.every(
          (g) => g.ownership === 'whole' || g.ownership === 'partial'), host);

        // No global write: the disposable home roots stay empty.
        for (const root of [home, sgHome]) {
          assert.deepEqual(fs.readdirSync(root), [],
            `${host} writes nothing to a global/home root`);
        }
      } finally { restore(); }
    } finally {
      cleanup(dir); cleanup(home); cleanup(sgHome);
    }
  }
});
