// SPDX-License-Identifier: Apache-2.0
// Host adapters for CodeBuddy and JoyCode (task 594): minimal profile by
// default with every limit declared. CodeBuddy owns the ECC `.codebuddy`
// renderer root (597, 6 files of which 4 are install/uninstall executables
// that are never run); JoyCode has no ECC hidden root in the census at all.
// No project-level skill/command/agent/hook/MCP format is verified for
// either host in this repository, so every surface is declared absent and
// nothing is fabricated. These tests pin the three layers that make that
// literal:
//   1. the declaration table (src/hosts/minimal-profile.mjs);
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
import { hostHiddenVerdict } from '../src/hosts/host-hidden-roots.mjs';
import {
  AGENTS_MD_HOSTS, KNOWN_HOSTS, createConfig,
} from '../src/core/config.mjs';
import { hasManagedSection } from '../src/core/managed-section.mjs';
import {
  DEFAULT_ANSWERS, cleanup, exists, makeTempDir, withEnv,
} from './helpers.mjs';
import {
  destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const CFG = '.scopegrain/config.json';
const HOSTS = ['codebuddy', 'joycode'];
const HOST_ROOT = { codebuddy: '.codebuddy', joycode: '.joycode' };
const install = () => lifecycleInstallRoot();

const cfg = (hosts) => createConfig(
  makeTempDir('h594'), { ...DEFAULT_ANSWERS, hosts }, {});

function fixture(host) {
  const dir = makeTempDir('h594act');
  const config = createConfig(dir, { ...DEFAULT_ANSWERS, hosts: [host] }, {});
  return { dir, ctx: { projectRoot: dir, configPath: CFG, config } };
}

test('declarations: minimal profile with every surface declared absent', () => {
  assert.ok(Object.isFrozen(MINIMAL_PROFILE_HOSTS));
  for (const host of HOSTS) {
    assert.ok(KNOWN_HOSTS.includes(host), `${host} is an admitted host`);
    assert.ok(Object.isFrozen(MINIMAL_PROFILE_HOSTS[host]), host);
    const spec = minimalProfile(host);
    assert.equal(spec.profile, 'minimal', host);
    // Hooks and the gate command are absent by contract for every host.
    for (const key of REQUIRED_ABSENCES) {
      assert.equal(spec.surfaces[key], 'absent', `${host}:${key}`);
    }
    for (const [name, state] of Object.entries(spec.surfaces)) {
      assert.ok(SURFACE_STATES.includes(state), `${host}:${name}=${state}`);
    }
    // Nothing is projected beyond the declaration: no surface is verified.
    assert.deepEqual(declaredAbsences(host), Object.keys(spec.surfaces).sort());
    // No settings file is verified, so none is named; whatever exists is
    // never written.
    assert.equal(spec.settingsFile, null, host);
    assert.equal(spec.settingsPolicy, 'never-written', host);
    assert.ok(spec.sources.length > 0
      && spec.sources.every((s) => /^https:\/\//.test(s)), host);
    // Experimental until a native pilot validates the host.
    assert.equal(HOST_SUPPORT_TIERS[host], 'experimental', host);
    // No context entrypoint is verified for either host.
    assert.ok(!AGENTS_MD_HOSTS.has(host), host);
  }
  // CodeBuddy: the ECC root is a renderer root owned by this task; its 4
  // install/uninstall executables are never run and no byte is copied.
  const cb = minimalProfile('codebuddy');
  assert.equal(cb.eccRoot, '.codebuddy');
  assert.equal(cb.eccFiles, 6);
  assert.equal(cb.eccVerdict, 'renderer');
  const cbVerdict = hostHiddenVerdict('.codebuddy');
  assert.equal(cbVerdict.verdict, 'renderer');
  assert.deepEqual([...cbVerdict.adapters], ['594']);
  assert.deepEqual([...cbVerdict.hosts], []);
  // JoyCode: no ECC root is invented for a host outside the 597 census.
  const jc = minimalProfile('joycode');
  assert.equal(jc.eccRoot, null);
  assert.equal(jc.eccFiles, 0);
  assert.equal(jc.eccVerdict, null);
  assert.equal(hostHiddenVerdict('.joycode'), null);
  // Closed table: unknown hosts fail closed.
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

test('projections: declaration documents under the harness tree only', () => {
  const dir = makeTempDir('h594proj');
  try {
    for (const host of HOSTS) {
      const config = createConfig(
        dir, { ...DEFAULT_ANSWERS, hosts: [host] }, {});
      const { files, activationPlan } = renderNativeAdapters(
        config, { configRel: CFG });
      assert.ok(files.length > 0, host);
      assert.ok(files.every((f) =>
        f.rel.startsWith(`.scopegrain/integrations/native/${host}/`)), host);
      const proposal = files.find(
        (f) => f.rel.endsWith(`/${host}-proposal.json`));
      assert.ok(proposal, `${host}-proposal.json emitted`);
      const doc = JSON.parse(proposal.content.toString('utf8'));
      assert.equal(doc.format, 'minimal-profile', host);
      assert.equal(doc.profile, 'minimal', host);
      assert.equal(doc.verified, false, host);
      assert.equal(doc.host, host);
      assert.equal(doc.settingsFile, null, host);
      assert.equal(doc.settingsPolicy, 'never-written', host);
      assert.equal(doc.surfaces.hooks, 'absent', host);
      assert.equal(doc.surfaces.gate, 'absent', host);
      assert.deepEqual(doc.declaredAbsent, declaredAbsences(host), host);
      assert.match(doc.note, /never copied, merged or written/, host);
      const instr = files.find((f) => f.rel.endsWith('/instructions.md'));
      assert.ok(instr, `${host} instructions emitted`);
      assert.ok(hasManagedSection(instr.content.toString('utf8')), host);
      // No activation destination is a host root.
      const entries = activationPlan.entries.filter((e) => e.host === host);
      assert.ok(entries.length > 0, host);
      for (const e of entries) {
        assert.ok(!String(e.destination).startsWith(HOST_ROOT[host]),
          `${host}: ${e.destination}`);
        assert.equal(e.supportTier, 'experimental', host);
      }
      // The MCP fragment is a declaration of absence, not a server entry.
      const rendered = renderAdapters(config, {
        projectRoot: dir,
        configPath: path.join(dir, CFG),
        instructionsPath: path.join(dir, '.scopegrain/instructions.md'),
        serverPath: path.join(dir, 'server.mjs'),
      });
      const frag = rendered.files.find(
        (f) => f.relativePath === `integrations/${host}-profile.json`);
      assert.ok(frag, `integrations/${host}-profile.json emitted`);
      const fragDoc = JSON.parse(frag.content);
      assert.equal(fragDoc.mcpServers, null, host);
      assert.equal(fragDoc.surfaces.mcp, 'absent', host);
      assert.equal(fragDoc.host, host);
      assert.ok(!rendered.files.some(
        (f) => new RegExp(`${host}-mcp\\.json$`).test(f.relativePath)),
      `no MCP file is fabricated for ${host}`);
      assert.equal(EXTERNAL_MCP_HOST_SURFACES[host], null,
        `${host} external MCP proposals declare the absence too`);
    }
  } finally { cleanup(dir); }
});

test('activation fixtures per host: create-only, idempotent, CONFLICT, no global write', () => {
  for (const host of HOSTS) {
    const { dir, ctx } = fixture(host);
    const home = makeTempDir('h594home');
    const sgHome = makeTempDir('h594sghome');
    const hostRoot = HOST_ROOT[host];
    try {
      const restore = withEnv({
        HOME: home, USERPROFILE: home, SCOPEGRAIN_HOME: sgHome,
      });
      try {
        // Dry-run: reports creates, writes nothing.
        const preview = prepareActivation(ctx, { host, installRoot: install() });
        assert.equal(preview.mode, 'dry-run', host);
        assert.ok(preview.files.length > 0, host);
        assert.ok(preview.files.every((f) => f.action === 'create'), host);
        assert.ok(!exists(dir, hostRoot), `${host} dry-run writes nothing`);

        // First apply: create-only inside the harness tree.
        const first = applyActivation(ctx, { host, installRoot: install() });
        assert.ok(first.applied > 0, host);
        assert.ok(exists(dir, `.scopegrain/integrations/native/`
          + `${host}/${host}-proposal.json`), host);
        assert.ok(exists(dir, `.scopegrain/integrations/native/`
          + `${host}/instructions.md`), host);
        assert.ok(!exists(dir, hostRoot),
          `${host} host root is never created`);

        // Idempotent re-apply.
        const second = applyActivation(ctx, { host, installRoot: install() });
        assert.equal(second.applied, 0, `${host} re-apply is noop`);

        // Divergence: prepare reports the conflict, apply blocks it and
        // never overwrites the owner's bytes.
        const target = `.scopegrain/integrations/native/${host}/instructions.md`;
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

        // Host manifest: no shared merge target is declared.
        const manifest = hostManifest(ctx, { host, installRoot: install() });
        assert.deepEqual(manifest.shared, [],
          `${host} declares no merge target`);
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
