// SPDX-License-Identifier: Apache-2.0
// Task 600: guided multi-host setup wizard (`init --guided`). Pins the
// contract: prior inventory, total preflight without writes (dry-run is
// byte-clean), a single confirmation gate, scopes bounded to
// project/local/user with global routes as manual proposals only, hook
// profiles that never widen coverage, idempotent create-only re-runs and
// the stacking prohibition stated in the wizard's own UX. Shell coverage
// runs through real pwsh (win32) and bash processes where available and
// declares a conditional skip where the shell is absent -- never a claim
// of unexecuted coverage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../src/cli.mjs';
import { KNOWN_HOSTS } from '../src/core/config.mjs';
import {
  cleanup, exists, fakeIO, makeTempDir, readJson, withEnv, writeFile,
} from './helpers.mjs';
import { snapshot } from './helpers/lifecycle-fixture.mjs';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const BIN = path.join(REPO_ROOT, 'bin', 'scopegrain.mjs');
const NO_USER_CFG = { SCOPEGRAIN_USER_CONFIG: 'none' };

function lastJson(io) {
  return JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
}

function lastError(io) {
  return JSON.parse(io.out.stderr.at(-1)).error;
}

const guidedArgs = (dir, extra = []) => [
  'init', '--project', dir, '--guided', ...extra,
];

test('guided dry-run is byte-clean and reports inventory plus stacking prohibition', async () => {
  const dir = makeTempDir('guided-dry');
  try {
    const before = snapshot(dir);
    await withEnv(NO_USER_CFG, async () => {
      const io = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'claude,devin', '--scope', 'project', '--hook-profile', 'off']), io), 0);
      const plan = lastJson(io);
      assert.equal(plan.mode, 'dry-run');
      assert.equal(plan.applied, false);
      assert.equal(plan.confirmed, false);
      assert.equal(plan.scope, 'project');
      assert.equal(plan.hookProfile, 'off');
      assert.equal(plan.preflight.ok, true);
      assert.ok(plan.scaffold.counts.create > 0);
      assert.deepEqual(plan.inventory.selectedHosts, ['claude', 'devin']);
      assert.equal(plan.inventory.config.exists, false);
      const claude = plan.hosts.find((h) => h.host === 'claude');
      assert.ok(claude.counts.create > 0, 'claude activation previewed');
      // Hook profile off: no gate file is planned for the devin host.
      const devin = plan.hosts.find((h) => h.host === 'devin');
      assert.ok(!devin.files.some((f) => f.kind === 'hook-gate'
        || f.kind === 'hook-gate-bridge'), 'off plans no gate artifacts');
      assert.equal(devin.hook.gate, 'none');
      // Manual proposals exist (shared merges) and are not written.
      assert.ok(plan.manualProposals.length > 0);
      // The stacking prohibition is part of the wizard UX itself.
      assert.match(plan.stackingProhibition, /Stacking is prohibited/);
      assert.match(plan.stackingProhibition, /never both \(562\)/);
      assert.match(plan.stackingProhibition, /never runs host CLIs/);
      assert.ok(plan.notices.some((n) => /global \(user\) destinations/.test(n)));
      // O-A: the guided result declares that apply never seeds the
      // structure index (unlike cmdInit), with the refresh remedy.
      assert.ok(plan.notices.some((n) => /does not seed the structure index/.test(n)
        && /structure refresh/.test(n)), plan.notices.join('\n'));
      // Catalog selection defaults to a declared no-op inventory.
      assert.equal(plan.catalogSelection.requested, false);
      assert.equal(plan.catalogSelection.appliedToScaffold, false);
    });
    assert.deepEqual(snapshot(dir), before, 'dry-run must not write a byte');
  } finally { cleanup(dir); }
});

test('guided apply is create-only and a re-run is a byte-identical noop', async () => {
  const dir = makeTempDir('guided-apply');
  try {
    await withEnv(NO_USER_CFG, async () => {
      const io = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'claude,devin', '--scope', 'project',
          '--hook-profile', 'off', '--apply']), io), 0);
      const first = lastJson(io);
      assert.equal(first.mode, 'applied');
      assert.equal(first.applied, true);
      assert.ok(first.createdTotal > 0);
      assert.deepEqual(first.errors, []);
      // O-A pinned on the applied result too, not only the dry-run plan.
      assert.ok(first.notices.some((n) => /does not seed the structure index/.test(n)
        && /structure refresh/.test(n)), first.notices.join('\n'));
      assert.ok(exists(dir, '.scopegrain/config.json'));
      assert.ok(exists(dir, '.claude/skills/scopegrain-plan-work/SKILL.md'));
      assert.ok(!exists(dir, '.devin/hooks.v1.json'),
        'hook profile off installs no gate artifacts');
      const afterFirst = snapshot(dir);

      const io2 = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'claude,devin', '--scope', 'project',
          '--hook-profile', 'off', '--apply']), io2), 0);
      const second = lastJson(io2);
      assert.equal(second.mode, 'applied');
      assert.equal(second.applied, false, 'second run creates nothing');
      assert.equal(second.createdTotal, 0);
      assert.equal(second.scaffoldResult.created, 0);
      assert.deepEqual(snapshot(dir), afterFirst,
        'idempotent re-run leaves the tree byte-identical');
    });
  } finally { cleanup(dir); }
});

test('guided preflight is total: a divergent host destination blocks the scaffold too', async () => {
  const dir = makeTempDir('guided-conflict');
  try {
    await withEnv(NO_USER_CFG, async () => {
      const io = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'claude', '--scope', 'project']), io), 0);
      const dry = lastJson(io);
      const target = dry.hosts[0].files.find((f) => f.action === 'create').rel;
      writeFile(dir, target, 'foreign bytes\n');

      const io2 = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'claude', '--scope', 'project', '--apply']), io2), 1);
      const error = lastError(io2);
      assert.equal(error.code, 'PLAN_CONFLICT');
      assert.ok(error.conflicts.some((c) => c.path === target),
        `conflict must name ${target}`);
      assert.ok(!exists(dir, '.scopegrain/config.json'),
        'total preflight: scaffold is not written when activation blocks');
      assert.equal(fs.readFileSync(path.join(dir, ...target.split('/')), 'utf8'),
        'foreign bytes\n', 'foreign file is never overwritten');
    });
  } finally { cleanup(dir); }
});

test('guided --scope local refreshes hooks on an initialized project only', async () => {
  const dir = makeTempDir('guided-local');
  try {
    await withEnv(NO_USER_CFG, async () => {
      const io = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'devin', '--scope', 'project', '--hook-profile', 'off', '--apply']), io), 0);
      assert.ok(!exists(dir, '.devin/hooks.v1.json'));
      const configBefore = fs.readFileSync(
        path.join(dir, '.scopegrain/config.json'));

      const io2 = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'devin', '--scope', 'local',
          '--hook-profile', 'standard', '--apply']), io2), 0);
      const local = lastJson(io2);
      assert.equal(local.scope, 'local');
      assert.equal(local.scaffold.skipped, true);
      assert.equal(local.createdTotal, 2,
        'standard grants exactly the devin gate bridge + config');
      assert.ok(exists(dir, '.devin/hooks.v1.json'));
      assert.ok(exists(dir, '.devin/scopegrain-gate-bridge.mjs'));
      assert.ok(fs.readFileSync(path.join(dir, '.scopegrain/config.json'))
        .equals(configBefore), 'local scope never touches the scaffold');
      assert.equal(local.hosts[0].hook.materializes, true);
      assert.equal(local.hosts[0].hook.activation, 'consent');

      const io3 = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'devin', '--scope', 'local',
          '--hook-profile', 'standard', '--apply']), io3), 0);
      assert.equal(lastJson(io3).createdTotal, 0, 'local re-run is a noop');
    });
  } finally { cleanup(dir); }
});

test('guided --scope local|user on an uninitialized project fails closed without writes', async () => {
  const dir = makeTempDir('guided-uninit');
  try {
    const before = snapshot(dir);
    for (const scope of ['local', 'user']) {
      const io = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'claude', '--scope', scope, '--apply']), io), 1);
      assert.equal(lastError(io).code, 'CONFIG_NOT_FOUND');
    }
    // R1 (task 600 review): WITHOUT --hosts the hosts derivation must
    // not dereference the absent config -- the declared
    // CONFIG_NOT_FOUND check fires, with zero writes either way.
    for (const scope of ['local', 'user']) {
      const io = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--scope', scope, '--apply']), io), 1, scope);
      assert.equal(lastError(io).code, 'CONFIG_NOT_FOUND', scope);
    }
    assert.deepEqual(snapshot(dir), before);
  } finally { cleanup(dir); }
});

test('guided --scope user writes nothing and lists global routes as manual proposals', async () => {
  const dir = makeTempDir('guided-user');
  try {
    await withEnv(NO_USER_CFG, async () => {
      const io = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'antigravity,cline', '--surface', 'app-cli',
          '--scope', 'project', '--hook-profile', 'off', '--apply']), io), 0);
      const before = snapshot(dir);

      const io2 = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'antigravity,cline', '--surface', 'app-cli',
          '--scope', 'user', '--hook-profile', 'off', '--apply']), io2), 0);
      const user = lastJson(io2);
      assert.equal(user.mode, 'manual-only');
      assert.equal(user.applied, false);
      assert.equal(user.writes, 0);
      const globals = user.manualProposals
        .filter((m) => m.scopeClass === 'user').map((m) => m.destination);
      assert.ok(globals.includes('~/.gemini/config/plugins/scopegrain'), globals.join(', '));
      assert.ok(globals.includes('~/.cline/data/settings/cline_mcp_settings.json'), globals.join(', '));
      assert.deepEqual(snapshot(dir), before,
        'user scope is inventory-only: zero automatic writes');
    });
  } finally { cleanup(dir); }
});

test('guided --scope user delivers manual proposals despite a local conflict and a failed host preview (O-B)', async () => {
  const dir = makeTempDir('guided-user-conflict');
  try {
    await withEnv(NO_USER_CFG, async () => {
      const io = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'antigravity,cline', '--surface', 'app-cli',
          '--scope', 'project', '--hook-profile', 'off', '--apply']), io), 0);
      // A divergent project-local destination: a conflict for any
      // project/local apply, but irrelevant to user-scope inventory.
      const target = '.cline/skills/scopegrain-plan-work/SKILL.md';
      writeFile(dir, target, 'foreign bytes\n');
      const before = snapshot(dir);

      // A local PLAN_CONFLICT must not bury the manual proposals:
      // user --apply still returns manual-only with zero writes.
      const io2 = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'antigravity,cline', '--surface', 'app-cli',
          '--scope', 'user', '--hook-profile', 'off', '--apply']), io2), 0);
      const conflicted = lastJson(io2);
      assert.equal(conflicted.mode, 'manual-only');
      assert.equal(conflicted.writes, 0);
      assert.equal(conflicted.preflight.ok, false);
      assert.ok(conflicted.preflight.conflicts.some((c) => c.path === target),
        JSON.stringify(conflicted.preflight));
      let globals = conflicted.manualProposals
        .filter((m) => m.scopeClass === 'user').map((m) => m.destination);
      assert.ok(globals.includes('~/.gemini/config/plugins/scopegrain'), globals.join(', '));
      assert.ok(globals.includes('~/.cline/data/settings/cline_mcp_settings.json'), globals.join(', '));
      assert.deepEqual(snapshot(dir), before, 'user scope wrote nothing');

      // A failed host preview (antigravity without --surface) must
      // not drop that host's global proposals either: they are
      // harvested from the declared-surface previews, while the
      // argv error stays declared in preflight/hosts.
      const io3 = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'antigravity,cline',
          '--scope', 'user', '--hook-profile', 'off', '--apply']), io3), 0);
      const previewFailed = lastJson(io3);
      assert.equal(previewFailed.mode, 'manual-only');
      assert.equal(previewFailed.writes, 0);
      assert.equal(previewFailed.preflight.ok, false);
      assert.ok(previewFailed.preflight.argvErrors.some(
        (a) => a.host === 'antigravity' && a.code === 'INVALID_ARGS'),
      JSON.stringify(previewFailed.preflight));
      const anti = previewFailed.hosts.find((h) => h.host === 'antigravity');
      assert.equal(anti.error.code, 'INVALID_ARGS');
      globals = previewFailed.manualProposals
        .filter((m) => m.scopeClass === 'user').map((m) => m.destination);
      assert.ok(globals.includes('~/.gemini/config/plugins/scopegrain'), globals.join(', '));
      assert.ok(globals.includes('~/.cline/data/settings/cline_mcp_settings.json'), globals.join(', '));
      assert.deepEqual(snapshot(dir), before, 'user scope wrote nothing');
    });
  } finally { cleanup(dir); }
});

test('guided missing --surface is INVALID_ARGS on --apply, not PLAN_CONFLICT (O-C)', async () => {
  const dir = makeTempDir('guided-surface-args');
  try {
    const before = snapshot(dir);
    await withEnv(NO_USER_CFG, async () => {
      // Dry-run keeps the distinction visible in the plan: the argv
      // error is listed under preflight.argvErrors, never folded
      // into the destination-conflict aggregate.
      const dryIo = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'antigravity', '--scope', 'project']), dryIo), 0);
      const dry = lastJson(dryIo);
      assert.equal(dry.preflight.ok, false);
      assert.ok(dry.preflight.argvErrors.some((a) => a.host === 'antigravity'
        && a.code === 'INVALID_ARGS' && /requires --surface/.test(a.message)),
      JSON.stringify(dry.preflight));
      assert.ok(!dry.preflight.conflicts.some((c) => /requires --surface/.test(c.reason)),
        JSON.stringify(dry.preflight.conflicts));

      // Apply re-throws the argv error as-is (exit 2): an operator
      // omission is not a destination conflict, and nothing is written.
      const io = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'antigravity', '--scope', 'project', '--apply']), io), 2);
      const error = lastError(io);
      assert.equal(error.code, 'INVALID_ARGS');
      assert.match(error.message, /requires --surface/);
      assert.ok(!exists(dir, '.scopegrain/config.json'));
    });
    assert.deepEqual(snapshot(dir), before, 'invalid argv writes nothing');
  } finally { cleanup(dir); }
});

test('guided manual/documented-only hook hosts stay proposals under a hook profile', async () => {
  const dir = makeTempDir('guided-hookmanual');
  try {
    await withEnv(NO_USER_CFG, async () => {
      const io = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'claude,cursor', '--scope', 'project',
          '--hook-profile', 'strict', '--apply']), io), 0);
      const applied = lastJson(io);
      assert.deepEqual(applied.errors, []);
      const byHost = Object.fromEntries(applied.hosts.map((h) => [h.host, h]));
      assert.equal(byHost.claude.hook.activation, 'manual');
      assert.equal(byHost.claude.hook.materializes, false);
      assert.equal(byHost.cursor.hook.activation, 'documented-only');
      const proposals = applied.manualProposals;
      assert.ok(proposals.some((m) => m.host === 'claude'
        && /host gate --project/.test(m.reason)), JSON.stringify(proposals));
      assert.ok(proposals.some((m) => m.host === 'cursor'
        && /documented-only/.test(m.reason)));
      // No settings file was written for the manual claude gate.
      assert.ok(!exists(dir, '.claude/settings.json'));
      // A profile never widens coverage (606 matrix posture).
      assert.equal(byHost.claude.hook.coverage, 'full');
    });
  } finally { cleanup(dir); }
});

test('guided catalog --profile bounds the scaffold and persists the preset (750)', async () => {
  const dir = makeTempDir('guided-catalog');
  try {
    await withEnv(NO_USER_CFG, async () => {
      const plain = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'claude', '--scope', 'project']), plain), 0);
      const withProfile = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'claude', '--scope', 'project', '--profile', 'core']), withProfile), 0);
      const selected = lastJson(withProfile);
      assert.equal(selected.catalogSelection.requested, true);
      assert.equal(selected.catalogSelection.profile, 'core');
      assert.ok(selected.catalogSelection.counts.total > 0);
      assert.ok(selected.catalogSelection.bytes > 0);
      // The 750 wiring: the preset is no longer inventory-only.
      assert.equal(selected.catalogSelection.appliedToScaffold, true);
      assert.equal(selected.catalogSelection.frontier, undefined);
      assert.ok(selected.notices.some((n) =>
        /bounds the scaffold projection/.test(n)), selected.notices.join('\n'));
      assert.ok(selected.scaffold.files.length
        < lastJson(plain).scaffold.files.length,
      'a preset must shrink the scaffold projection');
      // Dry-run: nothing written, so the persisted preset is asserted where
      // the scaffold is applied (cli test) and update/doctor re-read it.
      assert.ok(!exists(dir, '.scopegrain/config.json'));
    });
  } finally { cleanup(dir); }
});

test('guided --profile minimal applies with no host errors (750)', async () => {
  const dir = makeTempDir('guided-minimal');
  try {
    await withEnv(NO_USER_CFG, async () => {
      const io = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--hosts', 'claude', '--scope', 'project',
          '--profile', 'minimal', '--apply']), io), 0);
      const applied = lastJson(io);
      assert.equal(applied.mode, 'applied');
      // R1: the post-scaffold preflight runs against the live context, so
      // the policy omissions of a partial mount never turn into host errors.
      assert.deepEqual(applied.errors, [], JSON.stringify(applied.errors));
      assert.deepEqual(readJson(dir, '.scopegrain/config.json').catalog,
        { selection: { profile: 'minimal', with: [] } });
      const claude = applied.hostResults.find((h) => h.host === 'claude');
      assert.equal(claude.error, undefined);
      assert.ok(claude.applied > 0, 'host activation applies the mounted subset');
      assert.ok((claude.readOnlyOmitted ?? []).length > 0,
        'unmounted read-only ids are declared in the activation output');
    });
  } finally { cleanup(dir); }
});

test('guided rejects conflicting/unknown selections without writes', async () => {
  const dir = makeTempDir('guided-invalid');
  try {
    const cases = [
      // O-D: --yes is rejected by the global parser; pinned here so the
      // guided surface never silently grows an auto-confirm flag.
      [['--guided', '--yes'], 2, 'INVALID_ARGS'],
      [['--guided', '--defaults'], 2, 'INVALID_ARGS'],
      [['--guided', '--answers', path.join(dir, 'a.json')], 2, 'INVALID_ARGS'],
      [['--guided', '--install-hooks'], 2, 'INVALID_ARGS'],
      [['--guided', '--scope', 'moon'], 2, 'INVALID_ARGS'],
      [['--guided', '--hook-profile', 'yolo'], 2, 'INVALID_ARGS'],
      [['--guided', '--hosts', 'nowhere'], 1, 'UNKNOWN_HOST'],
      [['--guided', '--profile', 'nope'], 2, 'INVALID_ARGS'],
    ];
    for (const [extra, wantExit, wantCode] of cases) {
      const io = fakeIO();
      assert.equal(await run(guidedArgs(dir, extra), io), wantExit,
        JSON.stringify(extra));
      assert.equal(lastError(io).code, wantCode, JSON.stringify(extra));
      assert.ok(!exists(dir, '.scopegrain/config.json'), JSON.stringify(extra));
    }
    // Guided-only selection flags without --guided fail closed as argv.
    const unguided = fakeIO();
    assert.equal(await run(['init', '--project', dir, '--scope', 'project'], unguided), 2);
    assert.equal(lastError(unguided).code, 'INVALID_ARGS');
    assert.ok(!exists(dir, '.scopegrain/config.json'));
    // The verb help carries the guided surface.
    const io = fakeIO();
    assert.equal(await run(['init', '--help'], io), 0);
    assert.match(lastJson(io).usage, /--guided/);
    assert.match(lastJson(io).usage, /--hook-profile/);
  } finally { cleanup(dir); }
});

// Interactive labels (es) pinned by the wizard strings: bounded env makes
// the locale deterministic ('es' when no user-global config is loaded).
const ES_HOSTS_LABEL = `Anfitriones (${KNOWN_HOSTS.join(',')})`;
const ES_CONFIRM_LABEL = 'Aplicar esta configuracion guiada? (yes/no)';

test('guided interactive decline writes nothing and asks exactly one confirmation', async () => {
  const dir = makeTempDir('guided-decline');
  try {
    const before = snapshot(dir);
    await withEnv(NO_USER_CFG, async () => {
      const io = fakeIO({ tty: true, replies: {
        [ES_HOSTS_LABEL]: 'claude',
        [ES_CONFIRM_LABEL]: 'no',
      } });
      assert.equal(await run(guidedArgs(dir), io), 0);
      const declined = lastJson(io);
      assert.equal(declined.mode, 'dry-run');
      assert.equal(declined.confirmed, false);
      const confirms = io.out.asked.filter((a) => a.label === ES_CONFIRM_LABEL);
      assert.equal(confirms.length, 1, 'exactly one confirmation gate');
      assert.equal(confirms[0].def, 'no', 'default answer is no-write');
      assert.ok(io.out.stderr.some((s) => /Stacking is prohibited/.test(s)),
        'stacking prohibition reaches the interactive UX stream');
    });
    assert.deepEqual(snapshot(dir), before, 'decline leaves no writes');
  } finally { cleanup(dir); }
});

test('guided interactive accept applies after the single confirmation', async () => {
  const dir = makeTempDir('guided-accept');
  try {
    await withEnv(NO_USER_CFG, async () => {
      const io = fakeIO({ tty: true, replies: {
        [ES_HOSTS_LABEL]: 'claude',
        [ES_CONFIRM_LABEL]: 'yes',
      } });
      assert.equal(await run(guidedArgs(dir), io), 0);
      const applied = lastJson(io);
      assert.equal(applied.mode, 'applied');
      assert.equal(applied.confirmed, true);
      assert.deepEqual(applied.inventory.selectedHosts, ['claude']);
      assert.ok(exists(dir, '.scopegrain/config.json'));
      const confirms = io.out.asked.filter((a) => a.label === ES_CONFIRM_LABEL);
      assert.equal(confirms.length, 1);
    });
  } finally { cleanup(dir); }
});

test('guided wizard runs byte-clean and idempotent through pwsh (win32)', (t) => {
  const probe = spawnSync('pwsh', ['-NoProfile', '-Command', '$PSVersionTable'],
    { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) {
    t.skip('pwsh unavailable; guided wizard PowerShell coverage skipped (not executed)');
    return;
  }
  const dir = makeTempDir('guided-pwsh');
  try {
    const env = { ...process.env, SCOPEGRAIN_USER_CONFIG: 'none' };
    const runPs = (extra) => spawnSync('pwsh', ['-NoProfile', '-Command',
      `& '${process.execPath}' '${BIN}' init --project '${dir}' --guided `
      + `--hosts claude --scope project --hook-profile off ${extra}`],
      { encoding: 'utf8', env });
    const before = snapshot(dir);
    const dry = runPs('');
    assert.equal(dry.status, 0, dry.stderr);
    const dryJson = JSON.parse(dry.stdout);
    assert.equal(dryJson.mode, 'dry-run');
    assert.match(dryJson.stackingProhibition, /Stacking is prohibited/);
    assert.deepEqual(snapshot(dir), before, 'pwsh dry-run must be byte-clean');

    const applied = runPs('--apply');
    assert.equal(applied.status, 0, applied.stderr);
    assert.equal(JSON.parse(applied.stdout).applied, true);
    assert.ok(exists(dir, '.scopegrain/config.json'));
    const afterFirst = snapshot(dir);

    const again = runPs('--apply');
    assert.equal(again.status, 0, again.stderr);
    const againJson = JSON.parse(again.stdout);
    assert.equal(againJson.applied, false);
    assert.equal(againJson.createdTotal, 0);
    assert.deepEqual(snapshot(dir), afterFirst,
      'pwsh re-run through the shell is byte-identical');
  } finally { cleanup(dir); }
});

test('guided wizard runs byte-clean and applies through bash where available', (t) => {
  // Probe bash AND a node reachable from inside it. This machine's bash is
  // WSL bash: its PATH does not reliably carry the Windows node install
  // (bare `node` is not found from a Node-spawned bash), so the probe tries
  // the execPath under both WSL (/mnt/c/...) and Git-Bash (/c/...) mounts
  // and uses whichever answers --version. POSIX hosts use execPath as-is.
  // Arguments stay forward-slash C:/... spellings, which a Windows
  // node.exe opens directly. The probe, not the platform, decides whether
  // this coverage runs or is declared skipped.
  const candidates = process.platform === 'win32' ? [
    `/mnt/${process.execPath[0].toLowerCase()}${process.execPath.slice(2).replace(/\\/g, '/')}`,
    `/${process.execPath[0].toLowerCase()}${process.execPath.slice(2).replace(/\\/g, '/')}`,
  ] : [process.execPath];
  const probeScript = candidates.map((c) => `if [ -x "${c}" ]; then "${c}" --version >/dev/null 2>&1 && { printf '%s' "${c}"; exit 0; }; fi`).join('; ');
  const probe = spawnSync('bash', ['-c', `${probeScript}; exit 1`], { encoding: 'utf8' });
  const nodeForBash = probe.status === 0 ? probe.stdout.trim() : '';
  if (probe.error || !nodeForBash) {
    t.skip('bash with a reachable node unavailable; guided wizard bash coverage skipped (not executed)');
    return;
  }
  const dir = makeTempDir('guided-bash');
  try {
    const env = { ...process.env, SCOPEGRAIN_USER_CONFIG: 'none' };
    const toPosix = (p) => p.replace(/\\/g, '/');
    const runBash = (extra) => spawnSync('bash', ['-c',
      `"${nodeForBash}" "${toPosix(BIN)}" init --project "${toPosix(dir)}" --guided `
      + `--hosts claude --scope project --hook-profile off ${extra}`],
      { encoding: 'utf8', env });
    const before = snapshot(dir);
    const dry = runBash('');
    assert.equal(dry.status, 0, dry.stderr);
    const dryJson = JSON.parse(dry.stdout);
    assert.equal(dryJson.mode, 'dry-run');
    assert.equal(dryJson.preflight.ok, true);
    assert.match(dryJson.stackingProhibition, /Stacking is prohibited/);
    assert.deepEqual(snapshot(dir), before, 'bash dry-run must be byte-clean');

    const applied = runBash('--apply');
    assert.equal(applied.status, 0, applied.stderr);
    assert.equal(JSON.parse(applied.stdout).applied, true);
    assert.ok(exists(dir, '.scopegrain/config.json'));
    assert.ok(readJson(dir, '.scopegrain/config.json').hosts.includes('claude'));
  } finally { cleanup(dir); }
});
