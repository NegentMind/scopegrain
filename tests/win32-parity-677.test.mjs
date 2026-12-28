// SPDX-License-Identifier: Apache-2.0
// Task 677: Windows parity for the host layer. Covers what an ECC install
// resolves by hand and Scopegrain must replicate without breaking POSIX:
// - host HOME roots (%USERPROFILE% vs MSYS HOME) through one helper;
// - global host path spellings classified manual-only BEFORE canonicalization;
// - hook path rewriting for pwsh/JSON (spaces, backslashes, drives, quotes);
// - CRLF/BOM config, hook and template reads without changing byte identity;
// - junction rejection at host activation roots (existing containment reused);
// - real-PowerShell fixtures for install+hooks and doctor.
// The skip pattern mirrors wizard-guided.test.mjs: pwsh is probed and the
// coverage is DECLARED skipped (never silently passed) when unavailable.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  HOST_HOME_ROOTS, canonicalHomeToken, isHostHomeToken, renderHostHome,
  resolveHostHome,
} from '../src/hosts/home.mjs';
import {
  normalizeEol, parseHostJson, stripBom,
} from '../src/hosts/host-text.mjs';
import {
  appendRiskHold, bridgeHookCommand, claudeGateCommand, gateProposal,
  gateTimeoutMargin, listRiskHolds, renderGateArtifacts,
} from '../src/hosts/gate-proposal.mjs';
import {
  applyActivation, prepareActivation,
} from '../src/hosts/activation.mjs';
import {
  renderNativeAdapters,
} from '../src/hosts/native.mjs';
import { resolveScopegrainShimOnPath } from '../src/hosts/render.mjs';
import { runDoctor } from '../src/core/doctor.mjs';
import { detectHostClis } from '../src/core/host-cli.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { clearActiveTask, setActiveTask } from '../src/core/active.mjs';
import {
  cleanup, makeTempDir, trySymlink, writeFile,
} from './helpers.mjs';
import {
  MINI_ANSWERS, bootstrappedMiniCtx, destroyLifecycleInstall,
  lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const IS_WIN = process.platform === 'win32';
const CFG = '.scopegrain/config.json';

// Probe pwsh once per file; each PowerShell test declares its skip.
function pwshAvailable() {
  const probe = spawnSync(
    'pwsh', ['-NoProfile', '-Command', '$PSVersionTable'],
    { encoding: 'utf8' });
  return !probe.error && probe.status === 0;
}

function runPwsh(command, env = {}) {
  return spawnSync('pwsh', ['-NoProfile', '-Command', command],
    { encoding: 'utf8', env: { ...process.env, ...env } });
}

// Private copy of the minimal installation so a policy edit stays isolated
// from the shared immutable root.
function patchedInstall(patch) {
  const root = makeTempDir('win677-install');
  fs.cpSync(lifecycleInstallRoot(), root, { recursive: true });
  const file = path.join(root, 'policy', 'native-adapters.json');
  const policy = JSON.parse(fs.readFileSync(file, 'utf8'));
  patch(policy);
  fs.writeFileSync(file, JSON.stringify(policy, null, 2));
  return root;
}

// --- Host HOME roots -------------------------------------------------------

test('677 home root: USERPROFILE wins on win32, HOME on POSIX, injectable seam', () => {
  // The Git Bash/MSYS case: HOME is a POSIX-looking root that win32 cannot
  // open; USERPROFILE is the native authority.
  assert.equal(resolveHostHome(
    { USERPROFILE: 'C:\\Users\\Eros', HOME: '/c/Users/Eros' }, 'win32'),
  'C:\\Users\\Eros');
  // Native cmd fallback when USERPROFILE is absent.
  assert.equal(resolveHostHome(
    { HOMEDRIVE: 'D:', HOMEPATH: '\\home\\e' }, 'win32'), 'D:\\home\\e');
  // HOME is only a win32 fallback, after the native roots.
  assert.equal(resolveHostHome({ HOME: 'C:\\msys\\home' }, 'win32'),
    'C:\\msys\\home');
  // POSIX keeps HOME first (USERPROFILE is a Windows variable).
  assert.equal(resolveHostHome(
    { HOME: '/home/e', USERPROFILE: 'C:\\Users\\Eros' }, 'linux'), '/home/e');
  // Existing test seam: lowercase env.home wins on any platform.
  assert.equal(resolveHostHome({ home: 'E:\\fixture', USERPROFILE: 'C:\\x' },
    'win32'), 'E:\\fixture');
});

test('677 home tokens: every documented spelling recognized, one canonical form', () => {
  for (const token of ['~', '~/x', '~\\x', '%USERPROFILE%', '%userprofile%\\x',
    '%USERPROFILE%/x', '$HOME/x', '${HOME}/x', '$env:USERPROFILE\\x',
    '$env:HOME/x']) {
    assert.equal(isHostHomeToken(token), true, token);
  }
  for (const token of ['', 'x', 'C:\\Users\\x',
    '.hermes/config.yaml', 'x/~/y', '~x', '%USERPROFILE', null, 42]) {
    assert.equal(isHostHomeToken(token), false, String(token));
  }
  assert.equal(canonicalHomeToken('%USERPROFILE%\\.claude\\skills'),
    '~/.claude/skills');
  assert.equal(canonicalHomeToken('${HOME}/a/./b'), '~/a/b');
  // Display boundary: canonical stored form, platform spelling on win32.
  assert.equal(renderHostHome('~/.claude', 'linux'), '~/.claude');
  assert.equal(renderHostHome('~/.claude', 'win32'),
    '%USERPROFILE%\\.claude');
  assert.equal(renderHostHome('~', 'win32'), '%USERPROFILE%');
  assert.equal(renderHostHome('~', 'darwin'), '~');
  // The documented root table is closed and carries only home tokens.
  assert.ok(Object.isFrozen(HOST_HOME_ROOTS));
  for (const [name, root] of Object.entries(HOST_HOME_ROOTS)) {
    assert.equal(isHostHomeToken(root), true, name);
  }
});

// --- Host CLI discovery ---------------------------------------------------

test('677 host CLI: win32 probes USERPROFILE roots, not an MSYS HOME root', () => {
  const home = makeTempDir('win677-hostcli');
  const msys = path.join(home, 'msys-home');
  try {
    // A home-derived well-known dir (knownDirs joins the resolved home).
    writeFile(home, '.local/bin/fakehost', '#!/bin/sh\n');
    fs.mkdirSync(msys, { recursive: true });
    const found = detectHostClis(['fakehost'], {
      path: '',
      // Git Bash/MSYS export HOME as a POSIX-looking root: USERPROFILE must
      // win on win32 or every home-derived probe lands in the wrong tree.
      HOME: msys, USERPROFILE: home,
      APPDATA: path.join(home, 'AppData', 'Roaming'),
      LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
      platform: 'win32',
    });
    assert.equal(found.fakehost.found, true);
    assert.equal(found.fakehost.location, path.join(home, '.local', 'bin'));
    // POSIX keeps HOME: the same binary is invisible under a foreign home.
    const posix = detectHostClis(['fakehost'], {
      path: '', HOME: msys, USERPROFILE: home, platform: 'linux',
    });
    assert.equal(posix.fakehost.found, false);
  } finally { cleanup(home); }
});

// --- Global destinations ---------------------------------------------------

test('677 activation: Windows global spellings are manual-only, never project paths', () => {
  // Without the shared recognizer each of these is a syntactically valid
  // PROJECT-relative path, so a win32-spelled global root could be created
  // inside the project. The policy root is the injection point; the value is
  // canonical by toCanonicalRelative's rules (no colon), as policy requires.
  const spellings = [
    '%USERPROFILE%/.claude/skills',
    '$HOME/.claude/skills',
    '${HOME}/.claude/skills',
  ];
  const { dir, ctx } = bootstrappedMiniCtx({ ...MINI_ANSWERS, hosts: ['claude'] });
  try {
    for (const spelling of spellings) {
      const installRoot = patchedInstall((p) => {
        p.hosts.claude.skillRoot = spelling;
      });
      try {
        const preview = prepareActivation(
          ctx, { host: 'claude', installRoot });
        const skipped = preview.skipped.filter(
          (s) => String(s.destination).startsWith(`${spelling}/`));
        assert.ok(skipped.length > 0, spelling);
        assert.ok(skipped.every((s) => /global host path/.test(s.reason)),
          spelling);
        assert.ok(preview.files.every(
          (f) => !f.rel.startsWith(spelling.split('/')[0])), spelling);
        assert.ok(!fs.existsSync(
          path.join(dir, spelling.split('/')[0])),
        `${spelling} must never create a project directory`);
      } finally { cleanup(installRoot); }
    }
    // A plain project-relative root still applies: the recognizer must not
    // swallow ordinary destinations.
    const installRoot = patchedInstall((p) => {
      p.hosts.claude.skillRoot = '.claude/skills';
    });
    try {
      const preview = prepareActivation(ctx, { host: 'claude', installRoot });
      assert.ok(preview.files.some(
        (f) => f.rel.startsWith('.claude/skills/') && f.action === 'create'));
    } finally { cleanup(installRoot); }
  } finally { cleanup(dir); }
});

test('677 shim ownership: win32 matches case-insensitively, POSIX stays exact', () => {
  const holder = makeTempDir('win677-shim');
  try {
    const pkg = path.join(
      holder, 'pre fix', 'Node_Modules', '@NeGent-Mind', 'Scopegrain');
    writeFile(pkg, path.join('bin dir', 'scopegrain.cmd'), '@echo off\n');
    writeFile(pkg, path.join('bin dir', 'scopegrain'), '#!/bin/sh\n');
    const serverPath = path.join(pkg, 'src', 'mcp', 'server.mjs');
    const shimDir = path.join(pkg, 'bin dir');
    assert.ok(resolveScopegrainShimOnPath(
      { serverPath, env: { PATH: shimDir }, platform: 'win32' }),
    'win32 compares package roots case-insensitively');
    assert.equal(resolveScopegrainShimOnPath(
      { serverPath, env: { PATH: shimDir }, platform: 'linux' }), null,
    'POSIX must not accept a differently-cased root as the same package');
  } finally { cleanup(holder); }
});

// --- Hook path rewriting ---------------------------------------------------

test('677 hooks JSON: win32 paths round-trip as single tokens (spaces, $, quote)', () => {
  const holder = makeTempDir('win677-hooks');
  try {
    const projectRoot = path.join(
      holder, 'proj with spaces', '$dollar', "o'brien");
    fs.mkdirSync(projectRoot, { recursive: true });
    const out = renderGateArtifacts({
      configRel: CFG, projectRoot, hosts: ['devin', 'antigravity'],
      shell: 'powershell',
    });
    const read = (suffix) => {
      const file = out.files.find((f) => f.rel.endsWith(suffix));
      assert.ok(file, suffix);
      // JSON escaping of backslashes/quotes must round-trip exactly.
      return JSON.parse(file.content);
    };
    const devin = read('.devin/hooks.v1.json');
    const devinCmd = devin.PreToolUse[0].hooks[0].command;
    const anti = read('.agents/hooks.json');
    const antiCmd = anti['scopegrain-gate'].PreToolUse[0].hooks[0].command;
    const expected = (bridge, host) => {
      const quoted = (v) => `'${v.replace(/'/g, "''")}'`;
      const primary = `${quoted(process.execPath)} ${quoted(bridge)} ${host}`;
      const decision = host === 'devin' ? 'block' : 'deny';
      const json = `{"decision":"${decision}","reason":"scopegrain gate bridge failed"}`;
      return `$sgOut = & ${primary}; if ($LASTEXITCODE -ne 0 -or -not $sgOut) { '${json}' } else { $sgOut }`;
    };
    const devinBridge = path.join(
      projectRoot, '.devin', 'scopegrain-gate-bridge.mjs');
    const antiBridge = path.join(
      projectRoot, '.agents', 'scopegrain-gate-bridge.mjs');
    assert.equal(devinCmd, expected(devinBridge, 'devin'));
    assert.equal(antiCmd, expected(antiBridge, 'antigravity'));
    // The doubled single quote is what makes the path one literal in pwsh.
    assert.ok(devinCmd.includes("o''brien"), devinCmd);
    assert.ok(devinCmd.includes('$dollar'), 'single quotes keep $ literal');
    assert.ok(!devinCmd.includes('|| echo'), 'no cmd.exe fallback in pwsh');
  } finally { cleanup(holder); }
});

test('677 pwsh exec-form: quoted win32 paths with $ and a quote run fail-closed', (t) => {
  if (!pwshAvailable()) {
    t.skip('pwsh unavailable; PowerShell hook coverage skipped (not executed)');
    return;
  }
  const holder = makeTempDir('win677-pwsh');
  try {
    const root = path.join(holder, 'proj with spaces', '$dollar', "o'brien");
    fs.mkdirSync(root, { recursive: true });
    const approve = path.join(root, 'approve bridge.mjs');
    const silent = path.join(root, 'silent bridge.mjs');
    const deny = path.join(root, 'deny bridge.mjs');
    fs.writeFileSync(approve,
      'console.log(JSON.stringify({decision:"approve"}));\n');
    fs.writeFileSync(silent, 'process.exit(0);\n');
    fs.writeFileSync(deny,
      'console.log(JSON.stringify({decision:"block"}));process.exit(1);\n');

    const ok = runPwsh(bridgeHookCommand(approve, 'devin', 'powershell'));
    assert.equal(JSON.parse(ok.stdout.trim()).decision, 'approve', ok.stderr);
    // Silent success and a decision followed by a non-zero exit are both
    // fail-closed: the wrapper cannot trust either.
    const empty = runPwsh(bridgeHookCommand(silent, 'devin', 'powershell'));
    assert.equal(JSON.parse(empty.stdout.trim()).decision, 'block', empty.stderr);
    const denied = runPwsh(bridgeHookCommand(deny, 'antigravity', 'pwsh'));
    assert.equal(JSON.parse(denied.stdout.trim()).decision, 'deny', denied.stderr);

    // The claude wrapper remaps every non-zero gate exit to blocking 2.
    const installRoot = path.join(holder, 'install with spaces');
    fs.mkdirSync(path.join(installRoot, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(installRoot, 'bin', 'scopegrain.mjs'),
      'process.exit(Number(process.env.SCOPEGRAIN_STUB_EXIT || 0));\n');
    const claude = claudeGateCommand(root, 'edit', 'powershell', installRoot);
    for (const code of [0, 1, 2, 3]) {
      const r = runPwsh(claude, { SCOPEGRAIN_STUB_EXIT: String(code) });
      assert.equal(r.status, code === 0 ? 0 : 2,
        `gate exit ${code} must map to ${code === 0 ? 0 : 2}: ${r.stderr}`);
    }
  } finally { cleanup(holder); }
});

test('677 cmd quoting: a trailing-backslash root is rejected, not misquoted', () => {
  const root = `${process.env.SystemDrive || 'C:'}\\`;
  // "C:\" would parse as C:" in a child's C runtime: reject it typed.
  assert.throws(() => bridgeHookCommand(root, 'devin', 'cmd'),
    (e) => e.code === 'INVALID_ADAPTER_INPUT'
      && /backslash/.test(e.message));
  // The same root is legal in PowerShell's single-quoted grammar.
  assert.ok(bridgeHookCommand(root, 'devin', 'powershell')
    .includes(`'${root}'`));
});

// --- CRLF / BOM reads ------------------------------------------------------

test('677 CRLF/BOM: host JSON parses, byte identity keeps raw bytes', () => {
  assert.equal(parseHostJson(
    Buffer.from('\uFEFF{"hosts":["a"],"n":1}\r\n', 'utf8'),
    'MALFORMED', 'hooks').n, 1);
  assert.equal(parseHostJson(
    Buffer.from('{"a":\r\n[1,2]}\r\n', 'utf8'), 'MALFORMED', 'hooks').a[1], 2);
  assert.throws(() => parseHostJson(
    Buffer.from('\uFEFF{"a":', 'utf8'), 'MALFORMED', 'hooks'),
  (e) => e.code === 'MALFORMED');
  // A BOM is only stripped at position 0; inner U+FEFF stays content.
  assert.equal(stripBom('\uFEFF\uFEFFx'), '\uFEFFx');
  assert.equal(stripBom('x'), 'x');
  assert.equal(normalizeEol('a\r\nb\rc\nd'), 'a\nb\nc\nd');
  assert.equal(normalizeEol(normalizeEol('a\r\nb')), 'a\nb');
  // Byte identity is untouched by the parsing tolerance: the UTF-8 BOM
  // bytes survive in the buffer a hash would see.
  const raw = Buffer.from('\uFEFF{"a":1}', 'utf8');
  assert.equal(raw[0], 0xef);
  assert.equal(parseHostJson(raw, 'MALFORMED', 'x').a, 1);
});

test('677 CRLF template: gate margin and generated bridge stay executable', () => {
  const template = fs.readFileSync(path.join(
    lifecycleInstallRoot(), 'templates', 'hosts', 'gate-bridge.mjs'), 'utf8');
  const crlf = template.replace(/\n/g, '\r\n');
  assert.ok(crlf.includes('\r\n'));
  // The margin scan is line-anchored on the declaration, not on LF bytes.
  const margin = gateTimeoutMargin(crlf);
  assert.equal(margin.marginMs, 7000);
  const holder = makeTempDir('win677-crlf');
  try {
    const projectRoot = path.join(holder, 'proj');
    fs.mkdirSync(projectRoot, { recursive: true });
    const rendered = renderGateArtifacts({
      configRel: CFG, projectRoot, hosts: ['devin'], shell: 'powershell',
    }).files.find((f) => f.rel.endsWith('gate-bridge.mjs')).content;
    assert.ok(!rendered.includes('{{'), 'bridge is fully rendered');
    // A CRLF copy of the GENERATED artifact (what a Windows editor or
    // core.autocrlf checkout produces) still parses as ESM.
    const file = path.join(holder, 'bridge-crlf.mjs');
    fs.writeFileSync(file, rendered.replace(/\n/g, '\r\n'));
    const checked = spawnSync(
      process.execPath, ['--check', file], { encoding: 'utf8' });
    assert.equal(checked.status, 0, checked.stderr);
  } finally { cleanup(holder); }
});

test('677 BOM policy: native policy with a UTF-8 BOM still loads', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const installRoot = patchedInstall(() => {});
  try {
    const file = path.join(installRoot, 'policy', 'native-adapters.json');
    fs.writeFileSync(file, `\uFEFF${fs.readFileSync(file, 'utf8')}`);
    const out = renderNativeAdapters(ctx.config,
      { configRel: CFG, projectRoot: dir, installRoot });
    assert.ok(out.files.length > 0);
  } finally { cleanup(dir); cleanup(installRoot); }
});

test('677 BOM+CRLF risk-hold queue: records still list', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const held = appendRiskHold(ctx, {
      actor: 'host:win677', level: 'medium', holdToken: 'win677-token',
      reasons: ['shell-class'], paths: ['src\\x.txt'],
    });
    const file = path.join(dir, '.scopegrain', 'state', 'gate-holds.jsonl');
    const text = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file,
      `\uFEFF${text.replace(/\n/g, '\r\n')}`, 'utf8');
    const listed = listRiskHolds(ctx);
    assert.equal(listed.count, 1);
    assert.equal(listed.entries[0].id, held.id);
  } finally { cleanup(dir); }
});

// --- Junctions ------------------------------------------------------------

test('677 junction at a host activation root is refused unread', (t) => {
  const { dir, ctx } = bootstrappedMiniCtx({ ...MINI_ANSWERS, hosts: ['devin'] });
  const outside = makeTempDir('win677-outside');
  try {
    const sentinel = path.join(outside, 'sentinel.txt');
    fs.writeFileSync(sentinel, 'outside\n');
    if (!trySymlink(outside, path.join(dir, '.devin'), 'junction')) {
      t.skip('junction creation unavailable');
      return;
    }
    const preview = prepareActivation(ctx, { host: 'devin' });
    assert.ok(preview.files.length > 0);
    assert.ok(preview.files.every((f) => f.action === 'conflict'),
      'a junction at the host root must classify every destination conflict');
    // apply re-runs the throwing preflight: the existing chain check
    // (resolveInside -> assertNoSymlinkChain) refuses the junction with its
    // own typed code rather than writing through it.
    assert.throws(() => applyActivation(ctx, { host: 'devin' }),
      (e) => e.code === 'SYMLINK_REJECTED' && /symlink\/junction/.test(e.message));
    assert.equal(fs.readFileSync(sentinel, 'utf8'), 'outside\n');
    assert.deepEqual(fs.readdirSync(outside).sort(), ['sentinel.txt'],
      'nothing may be written through the junction');
  } finally { cleanup(dir); cleanup(outside); }
});

// --- Doctor fixture -------------------------------------------------------

test('677 doctor fixture: CRLF host surfaces scan clean', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    // What a CRLF checkout or `Set-Content` without a BOM produces: every
    // line ends CRLF. JSON tolerates it as whitespace, so both structured
    // surfaces must be scanned, never reported unscanned.
    const settings = JSON.stringify({
      hooks: { PreToolUse: [] }, permissions: { deny: ['Read(.env)'] },
    }, null, 2).replace(/\n/g, '\r\n');
    writeFile(dir, '.claude/settings.json', `${settings}\r\n`);
    writeFile(dir, 'hooks/pre_tool.json',
      '{"hooks":{"PreToolUse":[],"Stop":[]}}\r\n'.replace(/\n/g, '\r\n'));
    const report = runDoctor(ctx, { installRoot: lifecycleInstallRoot() });
    const shield = report.checks.find((c) => c.name === 'agentshield-diagnostic');
    assert.ok(shield, 'agentshield-diagnostic check exists');
    assert.deepEqual(shield.unscanned, [],
      `CRLF surfaces must be scanned: ${shield.detail}`);
    const hostCli = report.checks.find((c) => c.name === 'host-cli');
    assert.ok(hostCli && hostCli.ok);
  } finally { cleanup(dir); }
});

test('677 doctor fixture: a BOM-prefixed surface is declared unscanned, never a false clean', () => {
  // PowerShell 5 `Set-Content -Encoding utf8` writes a UTF-8 BOM. The
  // diagnostic's JSON parse is byte-anchored, so a BOM surface is reported
  // unscanned (conservative, warning-only) instead of being pattern-guessed
  // or counted as clean. The hosts layer strips the BOM for its own policy/
  // template reads (host-text.mjs); doctor's diagnostic is out of this task's
  // scope and keeps its safe degradation, pinned here.
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    writeFile(dir, '.claude/settings.json',
      `\uFEFF${JSON.stringify({ permissions: { deny: [] } })}\r\n`);
    const report = runDoctor(ctx, { installRoot: lifecycleInstallRoot() });
    const shield = report.checks.find((c) => c.name === 'agentshield-diagnostic');
    assert.ok(shield);
    assert.deepEqual(shield.unscanned, ['.claude/settings.json']);
    assert.equal(shield.severity, 'warning');
    assert.equal(shield.ok, false, 'never renders as a clean scan');
  } finally { cleanup(dir); }
});

// --- Install + hooks fixture through real shells ---------------------------

test('677 install fixture: activated cmd hook blocks in PLAN, allows in ACT', (t) => {
  if (!IS_WIN) {
    t.skip('cmd.exe hook grammar only executes on win32');
    return;
  }
  const { dir, ctx } = bootstrappedMiniCtx({ ...MINI_ANSWERS, hosts: ['devin'] });
  try {
    applyActivation(ctx, { host: 'devin', gateOnly: true });
    const hooks = JSON.parse(fs.readFileSync(
      path.join(dir, '.devin', 'hooks.v1.json'), 'utf8'));
    const command = hooks.PreToolUse[0].hooks[0].command;
    // Platform default on win32 is the cmd.exe grammar; the PowerShell
    // variant is only emitted on explicit request (gate-channel tests).
    assert.ok(command.includes('|| echo {"decision":"block"'), command);
    assert.ok(!command.startsWith('$sgOut'));

    const task = createTask(ctx, {
      title: 'win cmd gate', contract: 'C', authorContext: 'a',
      scope: ['src'],
    });
    setActiveTask(ctx, task.id);
    const call = () => spawnSync(command, {
      shell: true, encoding: 'utf8', env: { ...process.env, SCOPEGRAIN_TASK: '' },
    });
    // PLAN: edit is not permitted -> the hook prints an explicit block.
    const denied = call();
    assert.equal(JSON.parse(denied.stdout.trim()).decision, 'block',
      denied.stderr);
    // ACT: the same installed hook allows.
    transitionTask(ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
    const allowed = call();
    assert.equal(JSON.parse(allowed.stdout.trim()).decision, 'approve',
      allowed.stderr);
  } finally {
    try { clearActiveTask(ctx); } catch { /* fixture cleanup */ }
    cleanup(dir);
  }
});

test('677 install fixture: PowerShell gate proposal blocks in PLAN, allows in ACT', (t) => {
  if (!pwshAvailable()) {
    t.skip('pwsh unavailable; PowerShell install fixture skipped (not executed)');
    return;
  }
  const { dir, ctx } = bootstrappedMiniCtx({ ...MINI_ANSWERS, hosts: ['devin'] });
  try {
    // Same installed bridge as the cmd fixture; the proposal is rendered with
    // the explicit PowerShell grammar an owner would merge on Windows.
    applyActivation(ctx, { host: 'devin', gateOnly: true });
    const proposal = gateProposal(ctx, { host: 'devin', shell: 'powershell' });
    assert.equal(proposal.shell, 'powershell');
    const command = proposal.fragment.PreToolUse[0].hooks[0].command;
    assert.ok(command.startsWith('$sgOut = & '), command);

    const task = createTask(ctx, {
      title: 'win pwsh gate', contract: 'C', authorContext: 'a',
      scope: ['src'],
    });
    setActiveTask(ctx, task.id);
    const call = () => runPwsh(command, { SCOPEGRAIN_TASK: '' });
    const denied = call();
    assert.equal(denied.status, 0, denied.stderr);
    assert.equal(JSON.parse(denied.stdout.trim()).decision, 'block');
    transitionTask(ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
    const allowed = call();
    assert.equal(allowed.status, 0, allowed.stderr);
    assert.equal(JSON.parse(allowed.stdout.trim()).decision, 'approve');
  } finally {
    try { clearActiveTask(ctx); } catch { /* fixture cleanup */ }
    cleanup(dir);
  }
});
