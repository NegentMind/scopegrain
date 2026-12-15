// SPDX-License-Identifier: Apache-2.0
// 604: ECC hook profiles -> Scopegrain artifacts. The matrix is data pinned
// to an untrusted ECC ref; these tests prove every profile/host/event is
// mapped, that a profile never widens coverage nor installs a runtime, and
// that the real activation path writes nothing without consent and only
// Scopegrain gate artifacts with it.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ECC_HOOK_PROFILES, GATE_HOSTS, eccHookProjection, loadEccHookProfileMatrix,
  renderGateArtifacts,
} from '../src/hosts/gate-proposal.mjs';
import { applyActivation, prepareActivation } from '../src/hosts/activation.mjs';
import { KNOWN_HOSTS, createConfig } from '../src/core/config.mjs';
import { GATE_COVERAGE_DEFAULT, loadLimits } from '../src/core/policy.mjs';
import { cleanup, DEFAULT_ANSWERS, exists, makeTempDir } from './helpers.mjs';
import {
  destroyLifecycleInstall, lifecycleInstallRoot, snapshot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const CFG = '.scopegrain/config.json';
const mini = () => lifecycleInstallRoot();
const HOOKS_POLICY = new URL('../policy/hooks.json', import.meta.url);

function matrixInstall(patch) {
  const root = makeTempDir('ecc-matrix');
  fs.cpSync(mini(), root, { recursive: true });
  const file = path.join(root, 'policy', 'ecc-hook-profiles.json');
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  patch(doc);
  fs.writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
  return root;
}

test('the shipped matrix pins ECC as untrusted, non-executed content', () => {
  const m = loadEccHookProfileMatrix();
  assert.match(m.source.ref, /^[0-9a-f]{40}$/);
  assert.equal(m.source.trust, 'untrusted-content');
  assert.equal(m.source.execution, 'never');
  assert.equal(m.authority, 'scopegrain-decides-ecc-never-authorizes');
  assert.equal(new Set(m.source.files).size, m.source.files.length);
  assert.ok(m.source.files.includes('hooks/hooks.json'));
  assert.ok(m.source.files.includes('.cursor/hooks.json'));
  // Counts measured from the pinned tree: 28 command hooks across 8 Claude
  // Code events, 15 Cursor events and the 6 disclosed capability groups.
  assert.deepEqual(m.source.measured, {
    claudeCodeCommandHooks: 28,
    cursorHookEvents: 15,
    hookCapabilityGroups: 6,
  });
});

test('an ECC profile never widens SG coverage and off projects no gate', () => {
  const m = loadEccHookProfileMatrix();
  assert.deepEqual(Object.keys(m.profiles), [...ECC_HOOK_PROFILES]);
  // Shipped posture (606/ADR 0008): gateCoverage is `full` (edit+exec
  // where wired) — an ECC profile still never widens or narrows it; the
  // matrix projection below stays edit-class because ECC profiles map
  // only the edit-class gate, never the SG runtime surface.
  assert.equal(loadLimits().gateCoverage ?? GATE_COVERAGE_DEFAULT,
    'full');
  for (const profile of ECC_HOOK_PROFILES) {
    const p = m.profiles[profile];
    assert.equal(p.sg.widens, false, profile);
    assert.equal(p.sg.runtime, 'none', profile);
    assert.equal(p.sg.hooksPolicy, 'owner-declared-only', profile);
    if (profile === 'off') {
      assert.equal(p.ecc.hooksEnabled, false);
      assert.equal(p.sg.gate, 'none');
      assert.equal(p.sg.consent, 'not-requested');
    } else {
      assert.equal(p.ecc.hooksEnabled, true);
      assert.equal(p.sg.gate, 'edit-class');
      assert.equal(p.sg.consent, 'required');
    }
  }
});

test('ECC install controls never enable anything in SG', () => {
  const m = loadEccHookProfileMatrix();
  const effects = {};
  for (const [name, control] of Object.entries(m.installControls)) {
    effects[name] = control.sg;
  }
  assert.equal(effects['--enable-hooks'], 'confirm-intent-only');
  assert.equal(effects['--no-hooks'], 'same-as-off');
  assert.equal(effects['--consent-hooks'], 'no-effect');
  for (const env of ['ECC_HOOKS_ENABLED', 'ECC_HOOK_PROFILE',
    'ECC_DISABLED_HOOKS']) {
    assert.equal(effects[env], 'never-read', env);
  }
  assert.ok(!Object.values(effects).includes('enables'));
});

test('only the permission-gate capability group reaches the SG gate', () => {
  const m = loadEccHookProfileMatrix();
  const ids = Object.keys(m.capabilities);
  assert.equal(ids.length, m.source.measured.hookCapabilityGroups);
  assert.deepEqual(
    ids.filter((id) => m.capabilities[id].sgClass === 'gate-edit-class'),
    ['automatic-permission-gates']);
  for (const id of ids) {
    const c = m.capabilities[id];
    assert.ok(['gate-edit-class', 'declarative-record', 'out-of-scope']
      .includes(c.sgClass), id);
    assert.ok(c.ownerTask === null || /^\d{3}$/.test(c.ownerTask), id);
  }
});

test('host rows match the real gate artifacts; consent only where a native surface exists', () => {
  const m = loadEccHookProfileMatrix();
  const dir = makeTempDir('ecc-hosts');
  try {
    assert.deepEqual([...Object.keys(m.hosts)].sort(),
      [...KNOWN_HOSTS].sort());
    for (const host of GATE_HOSTS) {
      const row = m.hosts[host];
      assert.equal(row.activation, 'consent', host);
      const { entries } = renderGateArtifacts({
        configRel: CFG, projectRoot: dir, hosts: [host], shell: 'posix',
        installRoot: mini(),
      });
      assert.deepEqual([...row.gateArtifacts].sort(),
        entries.map((e) => e.kind).sort(), host);
      const destinations = {};
      for (const entry of entries) {
        if (entry.kind === 'hook-gate-bridge') destinations.bridge = entry.destination;
        if (entry.kind === 'hook-gate') destinations.config = entry.destination;
      }
      assert.deepEqual(row.destinations, destinations, host);
      assert.ok(row.command.includes(`--host ${host}`), host);
    }
    for (const host of [...KNOWN_HOSTS].filter((h) => !GATE_HOSTS.includes(h))) {
      const expected = ['claude', 'codex'].includes(host)
        ? 'manual' : 'documented-only';
      assert.equal(m.hosts[host].activation, expected, host);
    }
  } finally { cleanup(dir); }
});

test('every ECC hook event is mapped and the recorded counts are consistent', () => {
  const m = loadEccHookProfileMatrix();
  const cc = Object.values(m.events.claudeCode.events);
  const cursor = Object.values(m.events.cursor.events);
  assert.equal(cc.reduce((sum, e) => sum + e.entries, 0),
    m.source.measured.claudeCodeCommandHooks);
  assert.equal(cursor.reduce((sum, e) => sum + e.entries, 0),
    m.source.measured.cursorHookEvents);
  assert.equal(Object.keys(m.events.cursor.events).length,
    m.source.measured.cursorHookEvents);
  assert.equal(m.events.claudeCode.events.PreToolUse.class, 'gate-edit-class');
  const all = [...cc, ...cursor];
  assert.equal(all.filter((e) => e.class === 'gate-edit-class').length, 1);
  assert.ok(all.every((e) => !['', undefined].includes(e.sgCounterpart)));
  // future-runtime stays unused until 605/606 decide.
  assert.ok(all.every((e) => e.class !== 'future-runtime'));
});

test('no projection materializes artifacts or a runtime without explicit consent', () => {
  for (const profile of ECC_HOOK_PROFILES) {
    for (const host of KNOWN_HOSTS) {
      const denied = eccHookProjection({ profile, host });
      assert.equal(denied.materializes, false, `${profile} ${host}`);
      assert.deepEqual(denied.destinations, {}, `${profile} ${host}`);
      assert.equal(denied.consent, 'not-granted');
      assert.equal(denied.runtime.installed, false);
      assert.deepEqual(denied.runtime.requires, ['605', '606']);
      assert.equal(denied.authority, 'scopegrain');
      if (profile === 'off') {
        // No hooks: consent would still install nothing.
        const consented = eccHookProjection({ profile, host, consent: true });
        assert.equal(consented.materializes, false, host);
        assert.deepEqual(consented.destinations, {}, host);
        assert.deepEqual(consented.artifacts, [], host);
      }
    }
  }
  // Positive control: only a consented gate host materializes, and only its
  // declared gate artifacts.
  const ok = eccHookProjection({ profile: 'standard', host: 'devin', consent: true });
  assert.equal(ok.materializes, true);
  assert.deepEqual(ok.destinations, {
    bridge: '.devin/scopegrain-gate-bridge.mjs',
    config: '.devin/hooks.v1.json',
  });
  // Manual-proposal and documented-only hosts never materialize.
  for (const host of ['claude', 'codex', 'cursor']) {
    const p = eccHookProjection({ profile: 'strict', host, consent: true });
    assert.equal(p.materializes, false, host);
    assert.deepEqual(p.destinations, {}, host);
  }
});

test('unknown profile, unknown host and non-boolean consent fail closed', () => {
  assert.throws(() => eccHookProjection({ profile: 'yolo', host: 'devin' }),
    (e) => e.code === 'INVALID_VALUE');
  assert.throws(() => eccHookProjection({ profile: 'standard', host: 'nowhere' }),
    (e) => e.code === 'UNKNOWN_HOST');
  assert.throws(
    () => eccHookProjection({ profile: 'standard', host: 'devin', consent: 'yes' }),
    (e) => e.code === 'INVALID_VALUE');
});

test('a malformed matrix fails closed', () => {
  const cases = [
    ['unknown class', (d) => { d.events.cursor.events.stop.class = 'run-it'; }],
    ['off with a gate', (d) => {
      d.profiles.off.sg.gate = 'edit-class';
      d.profiles.off.sg.consent = 'required';
    }],
    ['runtime installed', (d) => { d.runtimeGate.installed = true; }],
    ['missing host row', (d) => { delete d.hosts.cursor; }],
    ['second gated capability', (d) => {
      d.capabilities['automatic-source-writes'].sgClass = 'gate-edit-class';
    }],
    ['widening profile', (d) => { d.profiles.strict.sg.widens = true; }],
    ['event count drift', (d) => { d.events.claudeCode.events.Stop.entries = 7; }],
  ];
  for (const [label, patch] of cases) {
    const root = matrixInstall(patch);
    try {
      assert.throws(() => loadEccHookProfileMatrix({ installRoot: root }),
        (e) => e.code === 'POLICY_MALFORMED', label);
    } finally { cleanup(root); }
  }
  const empty = makeTempDir('ecc-empty');
  try {
    assert.throws(() => loadEccHookProfileMatrix({ installRoot: empty }),
      (e) => e.code === 'POLICY_MALFORMED');
  } finally { cleanup(empty); }
});

test('the activation path writes nothing without consent and only SG gate artifacts with it', () => {
  const dir = makeTempDir('ecc-consent');
  try {
    const config = createConfig(dir,
      { ...DEFAULT_ANSWERS, hosts: [...GATE_HOSTS] }, {});
    const ctx = { projectRoot: dir, configPath: CFG, config };
    const before = snapshot(dir);
    for (const host of GATE_HOSTS) {
      const extra = host === 'antigravity' ? { surface: 'app-cli' } : {};
      const preview = prepareActivation(ctx,
        { host, ...extra, gateOnly: true, installRoot: mini() });
      assert.equal(preview.mode, 'dry-run', host);
      assert.ok(preview.files.length > 0, host);
      assert.deepEqual(snapshot(dir), before,
        `${host} preview must not write`);
      // The matrix agrees: a preview is not consent.
      assert.equal(eccHookProjection({ profile: 'standard', host })
        .materializes, false, host);
    }
    for (const host of GATE_HOSTS) {
      const extra = host === 'antigravity' ? { surface: 'app-cli' } : {};
      const applied = applyActivation(ctx,
        { host, ...extra, gateOnly: true, installRoot: mini() });
      assert.equal(applied.mode, 'applied', host);
      for (const rel of Object.values(
        loadEccHookProfileMatrix().hosts[host].destinations)) {
        assert.ok(exists(dir, rel), `${host}: ${rel}`);
      }
    }
    // What was written invokes the Scopegrain bridge, never an ECC hook.
    const devinHooks = fs.readFileSync(
      path.join(dir, '.devin', 'hooks.v1.json'), 'utf8');
    assert.match(devinHooks, /scopegrain-gate-bridge\.mjs/);
    assert.doesNotMatch(devinHooks, /CLAUDE_PLUGIN_ROOT/);
    // The declarative hooks policy is untouched by the whole flow.
    assert.deepEqual(JSON.parse(fs.readFileSync(HOOKS_POLICY, 'utf8')),
      { schemaVersion: 1, hooks: {}, preAction: [] });
  } finally { cleanup(dir); }
});
