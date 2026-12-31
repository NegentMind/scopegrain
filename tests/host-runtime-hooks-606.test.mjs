// SPDX-License-Identifier: Apache-2.0
// Runtime hook coverage (task 606, owner decision 605 as corrected by
// 605-R1/R2/R3): edit+exec delegating always in `task gate`, reads
// ungated, SessionStart context-only, post-tool record-only. Per-host
// declarations are pinned against KNOWN_HOSTS; exec behavior is proven
// through the real generated bridge/plugin; timeout/disable degradation
// is asserted as declared no-guarantee plus fail-closed paths, never as
// a promise the host cannot keep.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { applyActivation } from '../src/hosts/activation.mjs';
import {
  classifyHookTool, HOOK_GATE_ACTIONS, runtimeHookHosts,
  runtimeHookSurface,
} from '../src/core/hooks-policy.mjs';
import { KNOWN_HOSTS } from '../src/core/config.mjs';
import {
  claudeExecGateCommand, claudeSessionStartCommand, gateProposal,
} from '../src/hosts/gate-proposal.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { setActiveTask } from '../src/core/active.mjs';
import { cleanup, DEFAULT_ANSWERS, makeTempDir } from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const IS_WIN = process.platform === 'win32';

function decisionLines(dir) {
  const file = path.join(dir, '.scopegrain', 'state', 'gate-decisions.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
    .map((l) => JSON.parse(l));
}

test('606 classifier: host tool names map to edit/exec/read/host/other', () => {
  for (const name of ['edit', 'Edit', 'write', 'patch', 'multi_edit',
    'MultiEdit', 'NotebookEdit', 'write_file', 'edit_file',
    'replace_file_content', 'apply_patch']) {
    assert.equal(classifyHookTool(name), 'edit', name);
  }
  for (const name of ['bash', 'Bash', 'shell', 'sh', 'powershell', 'pwsh',
    'exec', 'run_command']) {
    assert.equal(classifyHookTool(name), 'exec', name);
  }
  for (const name of ['read', 'Read', 'grep', 'glob', 'view']) {
    assert.equal(classifyHookTool(name), 'read', name);
  }
  for (const name of ['question', 'subagent', 'task', 'todowrite',
    'todoread', 'skill', 'webfetch', 'websearch', 'list', 'lsp',
    'ast_grep', 'fetch']) {
    assert.equal(classifyHookTool(name), 'host', name);
  }
  for (const name of ['', null, undefined, 'frobnicate', 'unknown_tool']) {
    assert.equal(classifyHookTool(name), 'other', String(name));
  }
  assert.deepEqual(HOOK_GATE_ACTIONS, {
    edit: ['edit'], exec: ['edit', 'verify'], read: [], host: [],
  });
});

test('606 declarations: table covers exactly KNOWN_HOSTS, no silent inheritance', () => {
  assert.deepEqual(new Set(runtimeHookHosts()), new Set(KNOWN_HOSTS));
  assert.equal(runtimeHookHosts().length, KNOWN_HOSTS.length);
  assert.throws(() => runtimeHookSurface('bogus-host'),
    (e) => e.code === 'INVALID_VALUE');
});

test('606 declarations: per-host wired surfaces and honest tiers (605-R1)', () => {
  const opencode = runtimeHookSurface('opencode');
  assert.equal(opencode.tier, 'supported');
  assert.equal(opencode.preToolUse.edit.wired, true);
  assert.equal(opencode.preToolUse.exec.wired, true);
  assert.equal(opencode.sessionStart.wired, false);
  assert.equal(opencode.sessionStart.surface, null);

  const claude = runtimeHookSurface('claude');
  assert.equal(claude.tier, 'experimental',
    '640 GA target is not claimed for claude without pilot evidence');
  assert.equal(claude.sessionStart.wired, true);
  assert.equal(claude.sessionStart.permissionDecision, 'none');
  assert.equal(claude.preToolUse.edit.wired, true);
  assert.equal(claude.preToolUse.exec.wired, true);

  for (const host of ['devin', 'antigravity']) {
    const s = runtimeHookSurface(host);
    assert.equal(s.tier, 'supported', host);
    assert.equal(s.preToolUse.edit.wired, true, host);
    assert.equal(s.preToolUse.exec.wired, false, host);
    assert.match(s.preToolUse.exec.reason, /not verified|never a guess/, host);
    assert.equal(s.sessionStart.wired, false, host);
    assert.equal(s.sessionStart.surface, null, host);
  }

  const codex = runtimeHookSurface('codex');
  assert.equal(codex.tier, 'experimental');
  assert.match(codex.preToolUse.edit.reason, /never calls task gate/);
  assert.match(codex.preToolUse.exec.reason, /never calls task gate/);

  const cursor = runtimeHookSurface('cursor');
  assert.equal(cursor.sessionStart.wired, false);
  assert.match(cursor.sessionStart.surface, /documented/);
  assert.match(cursor.preToolUse.exec.reason, /never written/);

  for (const host of ['copilot', 'hermes', 'generic', 'cline', 'roo',
    'kilo', 'gemini-cli', 'windsurf', 'zed', 'codebuddy', 'joycode']) {
    const s = runtimeHookSurface(host);
    assert.equal(s.tier, 'experimental', host);
    assert.equal(s.sessionStart.surface, null, host);
    assert.equal(s.preToolUse.edit.wired, false, host);
    assert.equal(s.preToolUse.exec.wired, false, host);
    assert.match(s.preToolUse.exec.reason,
      /declared, never fabricated/, host);
  }

  // Every surface declares post-tool as record-only and the degradation
  // limits without false guarantee (timeout/disable).
  for (const host of KNOWN_HOSTS) {
    const s = runtimeHookSurface(host);
    assert.equal(s.reads, 'ungated-by-design', host);
    assert.equal(s.postToolUse.enforcement, 'none', host);
    assert.match(s.degradation.timeout, /No guarantee/, host);
    assert.match(s.degradation.hostDisabled, /No guarantee/, host);
    assert.match(s.degradation.hostDisabled, /intercepts nothing/, host);
    assert.match(s.degradation.bridgeFailure, /never authorizes/, host);
    assert.match(s.delegation, /never authorizes by itself/, host);
    // O3: the delegation sentence names only wired classes; a host
    // with nothing wired must not read as if `task gate` were consulted.
    const wired = ['edit', 'exec']
      .filter((klass) => s.preToolUse[klass].wired === true);
    if (wired.length === 0) {
      assert.match(s.delegation, /not consulted and decides nothing/, host);
    } else {
      assert.match(s.delegation,
        new RegExp(`always decides for wired classes \\(${wired.join('\\+')}\\)`),
        host);
    }
  }
});

test('606 gateProposal: every host carries hookRuntime/coverage/degradation', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    for (const host of KNOWN_HOSTS) {
      const p = gateProposal(ctx, { host });
      assert.equal(p.hookRuntime.host, host, host);
      assert.equal(p.coverage.read, 'ungated-by-design', host);
      assert.match(p.degradation.timeout, /No guarantee/, host);
      assert.match(p.degradation.hostDisabled, /No guarantee/, host);
      assert.equal(p.actionMapping['read-class host tools'],
        'ungated by design', host);
    }

    const oc = gateProposal(ctx, { host: 'opencode' });
    assert.equal(oc.coverage.edit, 'task gate (edit)');
    assert.equal(oc.coverage.exec, 'task gate (edit+verify)');
    assert.equal(oc.coverage.read, 'ungated-by-design');
    assert.equal(oc.coverage.host, 'ungated-by-design');
    assert.equal(oc.coverage.sessionStart, 'absent-or-unwired');
    assert.equal(
      oc.actionMapping['host-class tools (question/subagent/todo/skill/web)'],
      'ungated by design; unknown/unclassified names fail closed');

    const devin = gateProposal(ctx, { host: 'devin' });
    assert.equal(devin.coverage.edit, 'task gate (edit)');
    assert.equal(devin.coverage.exec, 'not-wired');

    const hermes = gateProposal(ctx, { host: 'hermes' });
    assert.equal(hermes.status, 'documented-only');
    assert.equal(hermes.coverage.exec, 'not-wired');
    assert.equal(hermes.hookRuntime.tier, 'experimental');
  } finally { cleanup(dir); }
});

test('606 claude proposal: SessionStart context-only, Bash exec via bridge, experimental tier', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const p = gateProposal(ctx, { host: 'claude' });
    assert.equal(p.hookRuntime.tier, 'experimental');
    assert.equal(p.coverage.exec, 'task gate (edit+verify)');
    assert.equal(p.coverage.sessionStart,
      'context-only (no permission decision)');

    const session = p.fragment.hooks.SessionStart[0].hooks[0];
    assert.match(session.command, /context/);
    assert.match(session.command, /--compact/);
    assert.match(session.command, /--no-vantadb/);
    assert.ok(!session.command.includes('task gate'),
      'SessionStart carries no permission decision');
    assert.equal(session.timeout, 30);

    const groups = p.fragment.hooks.PreToolUse;
    assert.equal(groups[0].matcher, 'Edit|Write|MultiEdit|NotebookEdit');
    assert.equal(groups[1].matcher, 'Bash');
    assert.equal(groups[1].hooks[0].timeout, 15);
    assert.match(groups[1].hooks[0].command, /scopegrain-gate-bridge\.mjs/);
    assert.match(groups[1].hooks[0].command, /claude exec/);

    assert.equal(p.fragment.bridge.path,
      '.claude/scopegrain-gate-bridge.mjs');
    assert.match(p.fragment.bridge.content, /function classifyHookTool/);
    assert.match(p.fragment.bridge.content, /function evaluateExec/);
    assert.match(p.fragment.bridge.content, /const TIMEOUT_MS = 8000;/);

    assert.match(p.note, /tier experimental/);
    assert.match(p.note, /hooks\.json is prohibited/);
    assert.match(p.note, /no guarantee/i);
    assert.match(p.note, /fail-open/);
  } finally { cleanup(dir); }
});

test('606 claude exec wrapper: observable bridge failures remap to blocking 2', (t) => {
  const dir = makeTempDir('claude-exec-bridge');
  try {
    const bridge = path.join(dir, 'stub-bridge.mjs');
    fs.writeFileSync(bridge,
      'process.exit(Number(process.env.SG_STUB_EXIT || 0));\n');
    const platform = IS_WIN ? 'win32' : 'posix';
    const command = claudeExecGateCommand(bridge, platform);
    assert.match(command, /scopegrain-gate-bridge|stub-bridge/);
    const runCase = (code) => {
      const env = { ...process.env, SG_STUB_EXIT: String(code) };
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
    for (const [code, expected] of [[0, 0], [1, 2], [2, 2]]) {
      const r = runCase(code);
      assert.equal(r.status, expected,
        `bridge exit ${code} must map to hook exit ${expected}: ${r.stderr}`);
    }

    const sessionCmd = claudeSessionStartCommand(
      dir, '.scopegrain/config.json', platform);
    assert.match(sessionCmd, /context/);
    assert.ok(!sessionCmd.includes('task gate'));
    assert.ok(!sessionCmd.includes('gate'));
  } finally { cleanup(dir); }
});

test('606 bridge exec: PLAN denies, ACT allows via edit, VERIFY allows via verify; reads skip the gate', () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['devin'] };
  const { dir, ctx } = bootstrappedMiniCtx(answers);
  try {
    applyActivation(ctx, { host: 'devin' });
    const bridge = path.join(dir, '.devin', 'scopegrain-gate-bridge.mjs');
    const env = { ...process.env, SCOPEGRAIN_TASK: '' };
    const call = (payload) => spawnSync(
      process.execPath, [bridge, 'devin', 'exec'],
      { encoding: 'utf8', env, input: JSON.stringify(payload) });
    const bash = { tool: 'bash', input: { command: 'ls src' } };

    // PLAN: neither edit nor verify is permitted -> exec denied by the
    // gate (both evaluations recorded; the hook authorizes nothing).
    const planned = createTask(ctx, {
      title: 'exec plan', contract: 'C', authorContext: 'a', scope: ['src'],
    });
    setActiveTask(ctx, planned.id);
    let before = decisionLines(dir).length;
    let out = call(bash);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(JSON.parse(out.stdout).decision, 'block');
    let lines = decisionLines(dir).slice(before);
    assert.equal(lines.length, 2);
    assert.deepEqual(lines.map((l) => l.action).sort(), ['edit', 'verify']);
    assert.ok(lines.every((l) => l.decision === 'deny' && l.host === 'devin'));

    // ACT: edit allows -> combined allow and verify is skipped, so no
    // noisy verify deny is evaluated/recorded for every ACT shell call.
    const task = createTask(ctx, {
      title: 'exec act', contract: 'C', authorContext: 'a', scope: ['src'],
    });
    transitionTask(ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
    setActiveTask(ctx, task.id);
    before = decisionLines(dir).length;
    out = call(bash);
    assert.equal(JSON.parse(out.stdout).decision, 'approve');
    lines = decisionLines(dir).slice(before);
    assert.equal(lines.length, 1);
    assert.deepEqual(
      lines.map((l) => [l.action, l.decision]),
      [['edit', 'allow']]);

    // VERIFY: edit denies, verify allows -> combined allow.
    transitionTask(ctx, { id: task.id, to: 'VERIFY', expectedRevision: 1 });
    out = call(bash);
    assert.equal(JSON.parse(out.stdout).decision, 'approve');

    // Read-class: ungated by design - allow with NO gate evaluation.
    before = decisionLines(dir).length;
    out = call({ tool: 'read', input: { file_path: path.join(dir, 'x') } });
    assert.equal(JSON.parse(out.stdout).decision, 'approve');
    assert.equal(decisionLines(dir).length, before);

    // Host-class tools outside edit+exec: ungated allow, no gate record.
    for (const tool of ['question', 'subagent', 'todowrite', 'skill',
      'webfetch']) {
      before = decisionLines(dir).length;
      out = call({ tool, input: {} });
      assert.equal(JSON.parse(out.stdout).decision, 'approve', tool);
      assert.equal(decisionLines(dir).length, before, tool);
    }
    // Action wins over a subtype/label tool field (subagent target name).
    before = decisionLines(dir).length;
    out = call({ action: 'subagent', tool: 'explore', input: {} });
    assert.equal(JSON.parse(out.stdout).decision, 'approve');
    assert.equal(decisionLines(dir).length, before);

    // Unclassifiable tool class: fail closed, never authorized by itself.
    out = call({ tool: 'frobnicate', input: {} });
    assert.equal(JSON.parse(out.stdout).decision, 'block');
  } finally { cleanup(dir); }
});

test('606 bridge exec deadline: budget exhaustion mid-evaluation denies fail-closed', async () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['devin'] };
  const { dir, ctx } = bootstrappedMiniCtx(answers);
  try {
    // PLAN: edit denies, verify still has to be evaluated (VERIFY allows
    // via verify); the deadline fires before that second evaluation.
    const task = createTask(ctx, {
      title: 'exec deadline', contract: 'C', authorContext: 'a', scope: ['src'],
    });
    setActiveTask(ctx, task.id);
    applyActivation(ctx, { host: 'devin' });
    const bridge = path.join(dir, '.devin', 'scopegrain-gate-bridge.mjs');
    const bridgeModule = await import(pathToFileURL(bridge).href);
    assert.equal(typeof bridgeModule.evaluateExec, 'function');
    const before = decisionLines(dir).length;
    const t0 = 2000000;
    let calls = 0;
    // First clock read starts the budget; the edit evaluation really
    // runs (PLAN deny, one decision line); the next read jumps past the
    // deadline -> error kind, verify never evaluates, nothing approves
    // an unevaluated exec class.
    const fakeNow = () => {
      calls += 1;
      return calls <= 1 ? t0 : t0 + 9000;
    };
    const result = bridgeModule.evaluateExec('devin', 8000, fakeNow);
    assert.equal(result.kind, 'error');
    assert.match(result.reason, /deadline exceeded/);
    assert.equal(decisionLines(dir).length, before + 1);
  } finally { cleanup(dir); }
});

test('606 opencode plugin: exec forwarded always (no risk opt-in needed); reads untouched', async () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['opencode'] };
  const { dir, ctx } = bootstrappedMiniCtx(answers);
  try {
    const planned = createTask(ctx, {
      title: 'oc exec plan', contract: 'C', authorContext: 'a', scope: ['src'],
    });
    const task = createTask(ctx, {
      title: 'oc exec act', contract: 'C', authorContext: 'a', scope: ['src'],
    });
    transitionTask(ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
    applyActivation(ctx, { host: 'opencode' });
    const pluginPath = path.join(dir, '.opencode', 'plugins', 'scopegrain-gate.js');
    const plugin = (await import(pathToFileURL(pluginPath).href)).default;
    let evaluate;
    await plugin.setup({
      permission: { hook: async (name, fn) => { evaluate = fn; } },
    });
    assert.equal(typeof evaluate, 'function');

    // PLAN: bash denied by the gate even with zero risk opt-in.
    setActiveTask(ctx, planned.id);
    const denied = {
      action: 'bash', effect: 'allow', resources: [],
      command: 'ls src', sessionID: 'ses606',
    };
    await evaluate(denied);
    assert.equal(denied.effect, 'deny');
    assert.match(denied.message, /scopegrain gate/i);

    // O1: `shell` actions take the same primary-surface path as `bash`
    // (the bridge classifier maps both names to exec).
    const shellDenied = {
      action: 'shell', effect: 'allow', resources: [],
      command: 'ls src', sessionID: 'ses606',
    };
    await evaluate(shellDenied);
    assert.equal(shellDenied.effect, 'deny');
    assert.match(shellDenied.message, /scopegrain gate/i);

    // ACT: exec allowed by the gate; the host's pre-existing ask posture
    // is preserved (allow never weakens it).
    setActiveTask(ctx, task.id);
    const allowed = {
      action: 'bash', effect: 'ask', resources: [],
      command: 'ls src', sessionID: 'ses606',
    };
    await evaluate(allowed);
    assert.equal(allowed.effect, 'ask');
    assert.equal(allowed.message, undefined);

    // Reads are never forwarded: host posture untouched, no message.
    const readEvent = { action: 'read', effect: 'ask', resources: ['x'] };
    await evaluate(readEvent);
    assert.equal(readEvent.effect, 'ask');
    assert.equal(readEvent.message, undefined);
  } finally { cleanup(dir); }
});

test('606 degradation: unspawnable bridge denies (same fail path as a spawnSync timeout kill); missing hook surface refuses setup', async () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['opencode'] };
  const { dir, ctx } = bootstrappedMiniCtx(answers);
  try {
    const task = createTask(ctx, {
      title: 'oc degraded', contract: 'C', authorContext: 'a', scope: ['src'],
    });
    transitionTask(ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
    setActiveTask(ctx, task.id);
    applyActivation(ctx, { host: 'opencode' });
    const pluginPath = path.join(dir, '.opencode', 'plugins', 'scopegrain-gate.js');
    const original = fs.readFileSync(pluginPath, 'utf8');
    const bogusNode = path.join(dir, 'no-such-node-606');
    const sabotaged = original.replace(
      /const NODE_PATH = ".*?";/,
      `const NODE_PATH = ${JSON.stringify(bogusNode)};`);
    assert.notEqual(sabotaged, original);
    fs.writeFileSync(pluginPath, sabotaged);
    const plugin = (await import(
      `${pathToFileURL(pluginPath).href}?node606=1`)).default;
    let evaluate;
    await plugin.setup({
      permission: { hook: async (name, fn) => { evaluate = fn; } },
    });
    const event = {
      action: 'bash', effect: 'allow', resources: [],
      command: 'ls src', sessionID: 'ses606',
    };
    await evaluate(event);
    assert.equal(event.effect, 'deny',
      'a bridge that cannot run (spawn failure / timeout kill) denies');
    assert.match(event.message, /scopegrain gate/i);

    // Without any hook surface the plugin refuses setup instead of
    // silently running ungated: host-disabled degrades to refused.
    await assert.rejects(() => plugin.setup({}), /hook surface unavailable/);
  } finally { cleanup(dir); }
});
