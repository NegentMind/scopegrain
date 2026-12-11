// SPDX-License-Identifier: Apache-2.0
// Native gate channel: `task gate` exit contract for host hooks and
// `host gate` read-only merge proposals. Nothing installs: proposals
// stay owner-merge documents and documented-only hosts emit no fragment.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { run } from '../src/cli.mjs';
import {
  bridgeHookCommand, claudeGateCommand, gateProposal, gateTimeoutMargin,
  renderGateArtifacts,
} from '../src/hosts/gate-proposal.mjs';
import { INSTALL_ROOT } from '../src/core/catalog.mjs';
import {
  applyActivation as applyActivationImpl,
  prepareActivation as prepareActivationImpl,
} from '../src/hosts/activation.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { clearActiveTask, setActiveTask } from '../src/core/active.mjs';
import {
  DEFAULT_ANSWERS, cleanup, fakeIO, makeTempDir, writeJson,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const IS_WIN = process.platform === 'win32';
const withMini = (opts) => ({ installRoot: lifecycleInstallRoot(), ...opts });
function prepareActivation(ctx, opts) {
  return prepareActivationImpl(ctx, withMini(opts));
}
function applyActivation(ctx, opts) {
  return applyActivationImpl(ctx, withMini(opts));
}
function bootstrappedCtx(answers) {
  return bootstrappedMiniCtx(answers);
}

function lastJson(io) {
  return JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
}

test('task gate exits 0 allow when the action is permitted', async () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    const task = createTask(ctx, {
      title: 'gate', contract: 'C', authorContext: 'a', scope: [],
    });
    const io = fakeIO();
    const code = await run(
      ['task', 'gate', '--project', dir, task.id, 'read'], io);
    assert.equal(code, 0);
    const out = lastJson(io);
    assert.equal(out.decision, 'allow');
    assert.equal(out.exitCode, 0);
    assert.equal(out.check.allowed, true);
  } finally { cleanup(dir); }
});

test('task gate exits 2 deny when the action is not permitted', async () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    // PLAN permits read|research|propose — edit is denied.
    const task = createTask(ctx, {
      title: 'gate', contract: 'C', authorContext: 'a', scope: [],
    });
    const io = fakeIO();
    const code = await run(
      ['task', 'gate', '--project', dir, task.id, 'edit'], io);
    assert.equal(code, 2);
    const out = lastJson(io);
    assert.equal(out.decision, 'deny');
    assert.equal(out.exitCode, 2);
    assert.equal(out.check.allowed, false);
  } finally { cleanup(dir); }
});

test('task gate "-" resolves the active task via env or pointer', async () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    const task = createTask(ctx, {
      title: 'gate', contract: 'C', authorContext: 'a', scope: [],
    });
    setActiveTask(ctx, task.id);
    const io = fakeIO();
    const code = await run(
      ['task', 'gate', '--project', dir, '-', 'read'], io);
    assert.equal(code, 0);
    assert.equal(lastJson(io).check.id, task.id);
  } finally { cleanup(dir); }
});

test('task gate errors fail closed: bad task or action is non-zero', async () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    const task = createTask(ctx, {
      title: 'gate', contract: 'C', authorContext: 'a', scope: [],
    });
    for (const [args, expected] of [
      [['task', 'gate', '--project', dir, task.id, 'nonsense'], 1],
      [['task', 'gate', '--project', dir, 'no-such-slug', 'read'], 1],
      // `-` unresolved is INVALID_ARGS -> usage exit 2 (still fail-closed).
      [['task', 'gate', '--project', dir, '-', 'read'], 2],
    ]) {
      const io = fakeIO();
      const code = await run(args, io);
      assert.equal(code, expected, `args ${args.join(' ')} must fail closed`);
    }
  } finally { cleanup(dir); }
});

test('host gate emits a claude PreToolUse command-hook proposal', () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    const p = gateProposal(ctx, { host: 'claude' });
    assert.equal(p.status, 'proposal');
    assert.equal(p.installed, false);
    assert.equal(p.interceptsNativeTools, false);
    assert.equal(p.gateKind, 'executable');
    const hook = p.fragment.hooks.PreToolUse[0];
    assert.equal(hook.matcher, 'Edit|Write|MultiEdit|NotebookEdit');
    // The emitted command must remap every non-zero gate exit to 2 —
    // Claude Code treats only exit 2 as blocking (fail-closed P0 fix).
    // The wrapper grammar follows the platform that rendered it, and the
    // proposal says which one, so it is never read as shell-agnostic.
    const posix = claudeGateCommand(ctx.projectRoot, 'edit', 'posix');
    const cmd = claudeGateCommand(ctx.projectRoot, 'edit', 'cmd');
    assert.match(posix,
      /task gate .* - edit; s=\$\?; \[ "\$s" -eq 0 \] \|\| exit 2$/);
    assert.match(cmd, /task gate .* - edit \|\| exit \/b 2$/);
    assert.ok(!cmd.includes('$?'), 'cmd.exe has no $? expansion');
    assert.equal(p.shell, IS_WIN ? 'cmd' : 'posix');
    assert.equal(hook.hooks[0].command, IS_WIN ? cmd : posix);
    assert.match(p.note, /No PowerShell variant/);
    assert.equal(p.mergeTarget, '.claude/settings.json');
    assert.equal(p.exitContract[2], 'deny');
  } finally { cleanup(dir); }
});

test('claude wrapper fails closed per shell grammar', (t) => {
  const { dir, ctx } = bootstrappedCtx();
  const installRoot = makeTempDir('claude-gate-bin');
  try {
    // A stub `scopegrain` that exits with a controlled code proves the
    // wrapper mapping without depending on real task state.
    const bin = path.join(installRoot, 'bin');
    fs.mkdirSync(bin, { recursive: true });
    const stub = path.join(bin, 'scopegrain.mjs');
    fs.writeFileSync(stub,
      'process.exit(Number(process.env.SCOPEGRAIN_STUB_EXIT || 0));\n');
    const runCase = (command, code) => {
      const env = { ...process.env, SCOPEGRAIN_STUB_EXIT: String(code) };
      return IS_WIN
        ? spawnSync(command, { shell: true, encoding: 'utf8', env })
        : spawnSync('sh', ['-c', command], { encoding: 'utf8', env });
    };
    if (!IS_WIN) {
      const probe = spawnSync('sh', ['-c', 'true']);
      if (probe.error) {
        t.skip('sh unavailable');
        return;
      }
    }
    const platform = IS_WIN ? 'win32' : 'posix';
    for (const code of [0, 1, 2, 3]) {
      const command = claudeGateCommand(
        ctx.projectRoot, 'edit', platform, installRoot);
      const r = runCase(command, code);
      assert.equal(r.status, code === 0 ? 0 : 2,
        `gate exit ${code} must map to hook exit ${code === 0 ? 0 : 2}: ${r.stderr}`);
    }
  } finally { cleanup(dir); cleanup(installRoot); }
});

test('host gate exposes real proposals for the three validated hook hosts', () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    const devin = gateProposal(ctx, { host: 'devin' });
    assert.equal(devin.status, 'proposal');
    assert.equal(devin.gateKind, 'executable');
    assert.equal(devin.shell, IS_WIN ? 'cmd' : 'posix');
    assert.equal(devin.mergeTarget, '.devin/hooks.v1.json');
    assert.equal(devin.fragment.PreToolUse[0].matcher,
      '^(edit|write|multi_edit|notebook_edit)$');
    assert.equal(devin.fragment.PreToolUse[0].hooks[0].timeout, 15);
    assert.match(devin.fragment.PreToolUse[0].hooks[0].command,
      /scopegrain-gate-bridge\.mjs.* devin/);
    assert.match(devin.fragment.PreToolUse[0].hooks[0].command,
      /decision.*block/);

    const anti = gateProposal(ctx, { host: 'antigravity' });
    assert.equal(anti.status, 'proposal');
    assert.equal(anti.gateKind, 'executable');
    assert.equal(anti.shell, IS_WIN ? 'cmd' : 'posix');
    assert.equal(anti.mergeTarget, '.agents/hooks.json');
    const group = anti.fragment['scopegrain-gate'].PreToolUse[0];
    assert.equal(group.matcher,
      '^(write_file|edit_file|replace_file_content|write_to_file)$');
    assert.match(group.hooks[0].command,
      /scopegrain-gate-bridge\.mjs.* antigravity/);
    assert.match(group.hooks[0].command, /decision.*deny/);

    const oc = gateProposal(ctx, { host: 'opencode' });
    assert.equal(oc.status, 'proposal');
    assert.equal(oc.gateKind, 'executable');
    // The plugin spawns node directly: no shell grammar is involved.
    assert.equal(oc.shell, null);
    // The plugin returns JSON decisions; it never sets a process exit code,
    // so the command-hook exit contract must not be advertised here.
    assert.equal(oc.exitContract, null);
    // Nothing is installed on a fresh project, and the field is derived
    // from the real destinations rather than hardcoded.
    assert.equal(oc.installed, false);
    assert.equal(oc.mergeTarget, '.opencode/plugins/scopegrain-gate.js');
    assert.match(oc.fragment.plugin, /permission\?\.hook/);
    assert.match(oc.fragment.plugin, /execute\.before/);

    const cx = gateProposal(ctx, { host: 'codex' });
    assert.equal(cx.gateKind, 'declarative');
    assert.equal(cx.shell, null);
    assert.match(cx.fragment, /approval_policy = "on-request"/);
    assert.match(cx.note, /does not call `task gate`/);
  } finally { cleanup(dir); }
});

test('host gate CLI output carries the gateKind distinction', async () => {
  const { dir } = bootstrappedCtx();
  try {
    for (const [host, kind] of [['codex', 'declarative'],
      ['devin', 'executable'], ['hermes', null]]) {
      const io = fakeIO();
      assert.equal(await run(
        ['host', 'gate', '--project', dir, '--host', host], io), 0);
      assert.equal(lastJson(io).gateKind, kind, host);
    }
  } finally { cleanup(dir); }
});

test('host gate without a verified surface reports documented-only', () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    for (const host of ['hermes', 'generic']) {
      const p = gateProposal(ctx, { host });
      assert.equal(p.status, 'documented-only', host);
      assert.equal(p.fragment, undefined);
      assert.equal(p.gateKind, null, 'no gate may be claimed without a surface');
      assert.equal(p.shell, null);
      assert.match(p.reason, /pilot remains required/);
    }
    assert.throws(() => gateProposal(ctx, { host: 'bogus' }),
      (e) => e.code === 'UNKNOWN_HOST');
  } finally { cleanup(dir); }
});

test('gate hook deadline keeps a checked margin over the bridge deadline', () => {
  const template = fs.readFileSync(path.join(
    INSTALL_ROOT, 'templates', 'hosts', 'gate-bridge.mjs'), 'utf8');
  const margin = gateTimeoutMargin(template);
  assert.equal(margin.hookMs, 15000);
  assert.equal(margin.bridgeMs, 8000);
  assert.equal(margin.marginMs, 7000);
  // Generation fails when a template edit pushes the bridge past the host
  // deadline: a killed hook prints no decision, which is a fail-open allow.
  const root = makeTempDir('gate-tpl');
  const { dir, ctx } = bootstrappedCtx({ ...DEFAULT_ANSWERS, hosts: ['devin'] });
  try {
    const hosts = path.join(root, 'templates', 'hosts');
    fs.mkdirSync(hosts, { recursive: true });
    fs.writeFileSync(path.join(hosts, 'gate-bridge.mjs'),
      template.replace('const TIMEOUT_MS = 8000;', 'const TIMEOUT_MS = 14000;'));
    assert.throws(() => renderGateArtifacts({
      configRel: ctx.configPath, projectRoot: dir,
      installRoot: root, hosts: ['devin'],
    }), (e) => e.code === 'TEMPLATE_MALFORMED' && /14000/.test(e.message));
    fs.writeFileSync(path.join(hosts, 'gate-bridge.mjs'),
      template.replace('const TIMEOUT_MS = 8000;', 'const TIMEOUT_MS = LIMIT;'));
    assert.throws(() => renderGateArtifacts({
      configRel: ctx.configPath, projectRoot: dir,
      installRoot: root, hosts: ['devin'],
    }), (e) => e.code === 'TEMPLATE_MALFORMED'
      && /must declare/.test(e.message));
  } finally { cleanup(dir); cleanup(root); }
});

test('generated command hook fails closed when the bridge prints nothing', (t) => {
  const { dir } = bootstrappedCtx();
  try {
    const silent = path.join(dir, 'silent-bridge.mjs');
    fs.writeFileSync(silent, 'process.exit(0);\n');
    const approve = path.join(dir, 'approve-bridge.mjs');
    fs.writeFileSync(approve,
      'console.log(JSON.stringify({decision:"approve"}));\n');
    const deny = path.join(dir, 'deny-bridge.mjs');
    fs.writeFileSync(deny,
      'console.log(JSON.stringify({decision:"block"}));process.exit(1);\n');

    // cmd grammar: shape only (a killed host shell cannot be simulated).
    const cmd = bridgeHookCommand(silent, 'devin', 'win32');
    assert.match(cmd, /\|\| echo \{"decision":"block"/);
    assert.match(bridgeHookCommand(silent, 'antigravity', 'win32'),
      /\|\| echo \{"decision":"deny"/);

    if (IS_WIN) {
      t.skip('POSIX wrapper grammar is not executed on win32');
      return;
    }
    const probe = spawnSync('sh', ['-c', 'true']);
    if (probe.error) {
      t.skip('sh unavailable');
      return;
    }
    const call = (bridge, host) => spawnSync('sh', ['-c',
      bridgeHookCommand(bridge, host, 'posix')], { encoding: 'utf8' });
    // Silent bridge (exit 0, no decision) -> explicit deny/block.
    const empty = call(silent, 'devin');
    assert.equal(empty.status, 0, empty.stderr);
    assert.equal(JSON.parse(empty.stdout).decision, 'block');
    assert.equal(JSON.parse(call(silent, 'antigravity').stdout).decision, 'deny');
    // A decision followed by a non-zero exit is still fail-closed.
    assert.equal(JSON.parse(call(deny, 'devin').stdout).decision, 'block');
    // A healthy bridge decision is passed through untouched.
    const ok = call(approve, 'devin');
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(JSON.parse(ok.stdout).decision, 'approve');
  } finally { cleanup(dir); }
});

test('init exposes native gate offers but never installs them', async () => {
  const dir = makeTempDir('gate-init-offer');
  try {
    const answers = {
      ...DEFAULT_ANSWERS,
      hosts: ['devin', 'opencode', 'antigravity'],
    };
    const answersFile = writeJson(dir, 'gate-init-answers.json', answers);

    const io = fakeIO();
    assert.equal(await run(
      ['init', '--project', dir, '--answers', answersFile], io), 0);
    const dry = lastJson(io);
    assert.equal(dry.mode, 'dry-run');
    assert.equal(dry.nativeGateOffers.length, 3);
    const devin = dry.nativeGateOffers.find((o) => o.host === 'devin');
    assert.ok(devin);
    assert.deepEqual(devin.destinations, [
      '.devin/scopegrain-gate-bridge.mjs',
      '.devin/hooks.v1.json',
    ]);
    assert.deepEqual(devin.sharedConfigDestinations, ['.devin/hooks.v1.json']);
    assert.deepEqual(devin.activation.argv.slice(0, 3),
      ['scopegrain', 'host', 'activate']);
    assert.ok(devin.activation.argv.includes('--gate-only'));
    assert.ok(devin.activation.argv.includes('--apply'));
    assert.ok(devin.activation.argv.includes('--project'));
    assert.equal(devin.consent,
      'not installed by default; requires explicit init --install-hooks consent or later host activate --gate-only approval');
    const antigravity = dry.nativeGateOffers.find(
      (o) => o.host === 'antigravity');
    assert.equal(antigravity.surface, 'app-cli');
    assert.ok(antigravity.activation.argv.includes('--surface'));
    assert.ok(antigravity.activation.argv.includes('app-cli'));
    assert.ok(!fs.existsSync(path.join(dir, '.devin', 'hooks.v1.json')));
    assert.ok(!fs.existsSync(
      path.join(dir, '.opencode', 'plugins', 'scopegrain-gate.js')));

    const ioApply = fakeIO();
    assert.equal(await run(
      ['init', '--project', dir, '--answers', answersFile, '--apply'], ioApply), 0);
    const applied = lastJson(ioApply);
    assert.equal(applied.mode, 'applied');
    assert.equal(applied.nativeGateOffers.length, 3);
    assert.ok(!fs.existsSync(path.join(dir, '.devin', 'hooks.v1.json')));
    assert.ok(!fs.existsSync(
      path.join(dir, '.opencode', 'plugins', 'scopegrain-gate.js')));
  } finally { cleanup(dir); }
});

test('gate-only activation writes only native gate artifacts', () => {
  const cases = [
    ['devin', {}, [
      '.devin/hooks.v1.json',
      '.devin/scopegrain-gate-bridge.mjs',
    ], ['.devin/mcp_config.json']],
    ['opencode', {}, [
      '.opencode/plugins/scopegrain-gate.js',
      '.opencode/scopegrain-gate-bridge.mjs',
    ], ['opencode.jsonc']],
    ['antigravity', { surface: 'app-cli' }, [
      '.agents/hooks.json',
      '.agents/scopegrain-gate-bridge.mjs',
    ], ['.agents/mcp_config.json']],
  ];
  for (const [host, extra, expected, absent] of cases) {
    const answers = { ...DEFAULT_ANSWERS, hosts: [host] };
    const { dir, ctx } = bootstrappedCtx(answers);
    try {
      const preview = prepareActivation(ctx, { host, ...extra, gateOnly: true });
      assert.equal(preview.gateOnly, true);
      assert.deepEqual(preview.files.map((f) => f.rel).sort(), expected.sort());
      const applied = applyActivation(ctx, { host, ...extra, gateOnly: true });
      assert.equal(applied.gateOnly, true);
      for (const rel of expected) {
        assert.ok(fs.existsSync(path.join(dir, ...rel.split('/'))), rel);
      }
      for (const rel of absent) {
        assert.ok(!fs.existsSync(path.join(dir, ...rel.split('/'))), rel);
      }
    } finally { cleanup(dir); }
  }
});

test('generated runtime bridge translates allow, deny and errors fail-closed', () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['devin'] };
  const { dir, ctx } = bootstrappedCtx(answers);
  try {
    const task = createTask(ctx, {
      title: 'gate bridge', contract: 'C', authorContext: 'a', scope: [],
    });
    setActiveTask(ctx, task.id);
    // This test executes the generated bridge as a subprocess. Keep the
    // activation pointed at the real installation so its CLI shim exists;
    // the project fixture itself remains minimal.
    applyActivationImpl(ctx, { host: 'devin' });
    const bridge = path.join(dir, '.devin', 'scopegrain-gate-bridge.mjs');
    const env = { ...process.env, SCOPEGRAIN_TASK: '' };
    const call = (host, action) => spawnSync(
      process.execPath, [bridge, host, action], { encoding: 'utf8', env });

    // PLAN permits read/research/propose but not edit. Every protocol keeps
    // process exit 0 and carries its machine decision in stdout.
    const denied = call('devin', 'edit');
    assert.equal(denied.status, 0, denied.stderr);
    assert.equal(JSON.parse(denied.stdout).decision, 'block');
    const antiDenied = call('antigravity', 'edit');
    assert.equal(antiDenied.status, 0, antiDenied.stderr);
    assert.equal(JSON.parse(antiDenied.stdout).decision, 'deny');
    const ocDenied = call('opencode', 'edit');
    assert.equal(ocDenied.status, 0, ocDenied.stderr);
    assert.equal(JSON.parse(ocDenied.stdout).decision, 'deny');

    const allowed = call('devin', 'read');
    assert.equal(allowed.status, 0, allowed.stderr);
    assert.equal(JSON.parse(allowed.stdout).decision, 'approve');
    assert.equal(JSON.parse(call('antigravity', 'read').stdout).decision, 'allow');
    assert.equal(JSON.parse(call('opencode', 'read').stdout).decision, 'allow');

    clearActiveTask(ctx);
    const unresolved = call('devin', 'edit');
    assert.equal(unresolved.status, 0, unresolved.stderr);
    assert.equal(JSON.parse(unresolved.stdout).decision, 'block');
  } finally { cleanup(dir); }
});

test('opencode plugin gates permission.evaluate without weakening host ask', async () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['opencode'] };
  const { dir, ctx } = bootstrappedCtx(answers);
  try {
    // Path-aware gate (552): the evaluate resources are contrasted
    // against the declared scope, so the allow case names an in-scope path.
    const task = createTask(ctx, {
      title: 'opencode gate', contract: 'C', authorContext: 'a', scope: ['src'],
    });
    transitionTask(ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
    setActiveTask(ctx, task.id);
    // The generated plugin/bridge is executed below, so use the real CLI
    // installation for this activation while retaining the minimal project.
    applyActivationImpl(ctx, { host: 'opencode' });
    // After explicit activation the proposal reports itself installed,
    // derived from the files actually on disk.
    assert.equal(gateProposal(ctx, { host: 'opencode' }).installed, true);
    const pluginPath = path.join(
      dir, '.opencode', 'plugins', 'scopegrain-gate.js');
    const plugin = (await import(pathToFileURL(pluginPath).href)).default;
    let evaluate;
    await plugin.setup({
      permission: {
        hook: async (name, fn) => {
          assert.equal(name, 'evaluate');
          evaluate = fn;
        },
      },
    });
    assert.equal(typeof evaluate, 'function');

    // ACT permits edit. The plugin leaves the host's existing ask posture
    // intact instead of converting it into an unconditional allow.
    const allowed = { action: 'edit', effect: 'ask', resources: ['src/x.txt'] };
    await evaluate(allowed);
    assert.equal(allowed.effect, 'ask');

    const deniedTask = createTask(ctx, {
      title: 'opencode gate denied', contract: 'C', authorContext: 'a', scope: [],
    });
    setActiveTask(ctx, deniedTask.id); // still PLAN: edit is denied
    const denied = { action: 'edit', effect: 'ask', resources: ['x'] };
    await evaluate(denied);
    assert.equal(denied.effect, 'deny');
    assert.match(denied.message, /scopegrain gate/i);

    const readEvent = { action: 'read', effect: 'ask', resources: ['x'] };
    await evaluate(readEvent);
    assert.equal(readEvent.effect, 'ask');
    assert.equal(readEvent.message, undefined);

    // A controlled require-gate/ask fixture: it tightens allow to ask but
    // must never weaken an already stricter host deny.
    const bridgePath = path.join(dir, '.opencode', 'scopegrain-gate-bridge.mjs');
    fs.writeFileSync(bridgePath,
      'console.log(JSON.stringify({decision:"ask",reason:"review required"}));\n');
    const askAllowed = { action: 'edit', effect: 'allow', resources: ['x'] };
    await evaluate(askAllowed);
    assert.equal(askAllowed.effect, 'ask');
    const hostDenied = { action: 'edit', effect: 'deny', resources: ['x'] };
    await evaluate(hostDenied);
    assert.equal(hostDenied.effect, 'deny');

    // A corrupt/non-zero bridge is fail-closed even if stdout says allow.
    fs.writeFileSync(bridgePath,
      'console.log(JSON.stringify({decision:"allow"})); process.exit(1);\n');
    const corrupt = { action: 'edit', effect: 'allow', resources: ['x'] };
    await evaluate(corrupt);
    assert.equal(corrupt.effect, 'deny');
    assert.match(corrupt.message, /bridge exited 1/);

    // Valid JSON that is not an object must fail closed inside the callback;
    // it must never escape as a TypeError and depend on host hook semantics.
    fs.writeFileSync(bridgePath, 'console.log("null");\n');
    const nullResponse = { action: 'edit', effect: 'allow', resources: ['x'] };
    await evaluate(nullResponse);
    assert.equal(nullResponse.effect, 'deny');
    assert.match(nullResponse.message, /invalid bridge response/);

    // If permission.evaluate exists but rejects registration, the documented
    // compatibility path is still used instead of leaving the gate unloaded.
    let before;
    await plugin.setup({
      permission: {
        hook: async () => { throw new Error('evaluate unavailable'); },
      },
      tool: {
        hook: async (name, fn) => {
          assert.equal(name, 'execute.before');
          before = fn;
        },
      },
    });
    assert.equal(typeof before, 'function');
    fs.writeFileSync(bridgePath,
      'console.log(JSON.stringify({decision:"deny",reason:"fallback deny"}));\n');
    assert.throws(() => before({ tool: 'write', input: {} }), /fallback deny/);

    await assert.rejects(() => plugin.setup({}), /hook surface unavailable/);
    await assert.rejects(() => plugin.setup({
      permission: {
        hook: async () => { throw new Error('evaluate unavailable'); },
      },
    }), /execute\.before is unavailable/);
  } finally { cleanup(dir); }
});
