// SPDX-License-Identifier: Apache-2.0
// OpenCode native usage telemetry prototype (worktree spike/opencode-native,
// task 1bfc4d1c-cdb0-451e-8ce2-fb0badfd249c).
//
// Verifies the opt-in bounded local log written by the generated OpenCode
// plugin through the real v2.7 hooks (tool.execute.before/after and
// session.hook("context")), its attribution in `metrics --usage`, its bounds,
// payload-free contract, opt-out and non-interference with the gate.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  OPENCODE_USAGE_LOG_ENV, OPENCODE_USAGE_LOG_MAX_BYTES,
  OPENCODE_USAGE_LOG_MAX_LINES, OPENCODE_USAGE_LOG_SIGNAL,
  OPENCODE_USAGE_MAX_CONTEXT_BYTES, OPENCODE_USAGE_MAX_DURATION_MS,
  OPENCODE_USAGE_MAX_LINE_BYTES, appendOpenCodeUsageRecord,
  isOpenCodeUsageLogEnabled, opencodeUsageLogRel, readOpenCodeUsageLog,
  recordOpenCodeUsageEvent,
} from '../src/core/surface-usage-opencode-log.mjs';
import {
  aggregateOpenCodeUsage, formatSurfaceUsageText, surfaceUsageReport,
} from '../src/core/surface-usage.mjs';
import { renderGateArtifacts } from '../src/hosts/gate-proposal.mjs';
import { run } from '../src/cli.mjs';
import { cleanup, DEFAULT_ANSWERS, fakeIO, withEnv } from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const CFG = '.scopegrain/config.json';
const TASK_ID = '123e4567-e89b-42d3-a456-426614174000';
const TASK_ID_2 = '123e4567-e89b-42d3-a456-426614174001';
const CATALOG = {
  cli: ['task gate', 'metrics'],
  mcp: ['scopegrain_context', 'scopegrain_list_tasks'],
};

function renderOpenCodePlugin(dir, installRoot) {
  const { files } = renderGateArtifacts({
    configRel: CFG, projectRoot: dir, installRoot, hosts: ['opencode'],
  });
  const pluginFile = files.find((f) =>
    f.rel.endsWith('scopegrain-gate.js'));
  assert.ok(pluginFile, 'opencode plugin artifact rendered');
  const pluginPath = path.join(
    dir, '.opencode', 'plugins', 'scopegrain-gate.js');
  fs.mkdirSync(path.dirname(pluginPath), { recursive: true });
  fs.writeFileSync(pluginPath, pluginFile.content);
  return { pluginPath, content: pluginFile.content };
}

async function loadPlugin(pluginPath, tag) {
  const url = `${pathToFileURL(pluginPath).href}?t=${tag}`;
  return (await import(url)).default;
}

function hookContext() {
  const registered = {};
  const push = (key, fn) => {
    if (!Array.isArray(registered[key])) registered[key] = [];
    registered[key].push(fn);
  };
  const ctx = {
    permission: {
      hook: async (name, fn) => push(`permission:${name}`, fn),
    },
    session: {
      hook: async (name, fn) => push(`session:${name}`, fn),
    },
    tool: {
      hook: async (name, fn) => push(`tool:${name}`, fn),
    },
  };
  return { ctx, registered };
}

function logPath(dir, ctx) {
  return path.join(dir, ...opencodeUsageLogRel(ctx).split('/'));
}

function readLines(abs) {
  if (!fs.existsSync(abs)) return [];
  return fs.readFileSync(abs, 'utf8').split('\n')
    .filter((l) => l.trim() !== '').map((l) => JSON.parse(l));
}

function writeActiveTask(dir, taskId) {
  fs.writeFileSync(path.join(dir, '.scopegrain', 'active-task'),
    `${taskId}\n`);
}

test('opt-in flag, disabled by default and plugin registers no telemetry hooks',
  async () => {
    for (const [env, expected] of [
      [{}, false], [{ [OPENCODE_USAGE_LOG_ENV]: '0' }, false],
      [{ [OPENCODE_USAGE_LOG_ENV]: '' }, false],
      [{ [OPENCODE_USAGE_LOG_ENV]: '1' }, true],
      [{ [OPENCODE_USAGE_LOG_ENV]: 'true' }, true],
      [{ [OPENCODE_USAGE_LOG_ENV]: 'ON' }, true],
    ]) {
      assert.equal(isOpenCodeUsageLogEnabled(env), expected,
        JSON.stringify(env));
    }
    assert.equal(isOpenCodeUsageLogEnabled(null), false);

    const { dir, ctx, installRoot } = bootstrappedMiniCtx({
      ...DEFAULT_ANSWERS, hosts: ['opencode'],
    });
    try {
      const { pluginPath } = renderOpenCodePlugin(dir, installRoot);
      const plugin = await loadPlugin(pluginPath, 'disabled');
      const { ctx: host, registered } = hookContext();
      await withEnv({
        [OPENCODE_USAGE_LOG_ENV]: null, SCOPEGRAIN_BOOTSTRAP: 'off',
      }, async () => {
        await plugin.setup(host);
      });
      assert.equal(registered['tool:execute.after'], undefined);
      assert.equal(registered['tool:execute.before'], undefined);
      assert.equal(registered['session:context'], undefined);
      assert.equal(typeof registered['permission:evaluate']?.[0], 'function');
      assert.equal(fs.existsSync(logPath(dir, ctx)), false);
    } finally { cleanup(dir); }
  });

test('plugin records classified tool, duration, task and context bytes without payloads',
  async () => {
    const { dir, ctx, installRoot } = bootstrappedMiniCtx({
      ...DEFAULT_ANSWERS, hosts: ['opencode'],
    });
    try {
      writeActiveTask(dir, TASK_ID);
      const { pluginPath, content } = renderOpenCodePlugin(dir, installRoot);
      assert.match(content, /toolHook\.call\(ctx\.tool, 'execute\.after'/);
      assert.match(content, /'execute\.before'/);
      const plugin = await loadPlugin(pluginPath, 'telemetry');
      const { ctx: host, registered } = hookContext();
      await withEnv({
        [OPENCODE_USAGE_LOG_ENV]: '1',
        SCOPEGRAIN_BOOTSTRAP: 'off',
      }, async () => {
        await plugin.setup(host);
        assert.equal(typeof registered['tool:execute.before']?.[0],
          'function');
        assert.equal(typeof registered['tool:execute.after']?.[0],
          'function');
        // Telemetry needs the context hook even when bootstrap is off.
        assert.equal(typeof registered['session:context']?.[0], 'function');
        const before = registered['tool:execute.before'][0];
        const after = registered['tool:execute.after'][0];
        const contextCb = registered['session:context'][0];

        const realNow = Date.now;
        let clock = 1_700_000_000_000;
        Date.now = () => clock;
        try {
          await before({ id: 'call-1', tool: 'read',
            input: { filePath: 'SECRET-PATH-1.txt' } });
          clock += 25;
          await after({ id: 'call-1', tool: 'read', status: 'completed',
            input: { filePath: 'SECRET-PATH-1.txt' },
            result: { content: 'SECRET-TOKEN-1' } });

          await before({ id: 'call-2', tool: 'execute', input: {} });
          clock += 10;
          await after({ id: 'call-2', tool: 'execute', status: 'completed',
            input: { code: 'return await tools.scopegrain.scopegrain_context({});' },
            result: { content: 'SECRET-TOKEN-2' } });

          await before({ id: 'call-3', tool: 'bash', input: {} });
          clock += 7;
          await after({ id: 'call-3', tool: 'bash', status: 'completed',
            input: { command: 'scopegrain task gate --project . --input /secret-SECRET-TOKEN-3.json' },
            result: { content: 'ok' } });

          await before({ id: 'call-4', tool: 'bash', input: {} });
          await after({ id: 'call-4', tool: 'bash', status: 'completed',
            input: { command: 'echo SECRET-TOKEN-4' }, result: {} });

          await before({ id: 'call-5', tool: 'mcp__scopegrain_list_tasks',
            input: {} });
          await after({ id: 'call-5', tool: 'mcp__scopegrain_list_tasks',
            status: 'error', input: {}, error: { message: 'SECRET-ERR' } });

          // Missing before: recorded without duration rather than invented.
          await after({ id: 'call-6', tool: 'glob', status: 'completed',
            input: { pattern: '**/*.md' }, result: {} });

          const messages = [{ role: 'user', content: 'PROMPT-SECRET-5' }];
          const tools = { x: { description: 'TOOL-DESC-SECRET-6' } };
          await contextCb({
            system: [{ type: 'text', text: 'SYSTEM-SECRET-7' }],
            messages, tools,
          });
          // Odd shapes never throw and never write a record.
          await contextCb(null);
          await contextCb({});
          await contextCb({ system: 'not-an-array' });
        } finally {
          Date.now = realNow;
        }
      });
      const abs = logPath(dir, ctx);
      assert.equal(fs.existsSync(abs), true);
      const raw = fs.readFileSync(abs, 'utf8');
      for (const secret of [
        'SECRET-PATH', 'SECRET-TOKEN', 'SECRET-ERR', 'SECRET-PATH-1.txt',
        'PROMPT-SECRET', 'TOOL-DESC-SECRET', 'SYSTEM-SECRET', 'secret-SECRET',
      ]) {
        assert.equal(raw.includes(secret), false,
          `payload leaked into log: ${secret}`);
      }
      const records = readLines(abs);
      const tools = records.filter((r) => r.kind === 'tool');
      const contexts = records.filter((r) => r.kind === 'context');
      const byTool = new Map(tools.map((r) => [r.tool, r]));
      assert.deepEqual([...byTool.keys()].sort(), [
        'bash', 'glob', 'read', 'scopegrain_context',
        'scopegrain_list_tasks', 'task gate',
      ]);
      assert.equal(byTool.get('read').surface, 'native');
      assert.equal(byTool.get('read').durationMs, 25);
      assert.equal(byTool.get('read').task, TASK_ID);
      assert.equal(byTool.get('scopegrain_context').surface, 'mcp');
      assert.equal(byTool.get('scopegrain_context').durationMs, 10);
      assert.equal(byTool.get('scopegrain_context').task, TASK_ID);
      assert.equal(byTool.get('scopegrain_list_tasks').surface, 'mcp');
      const taskGate = tools.find((r) => r.tool === 'task gate');
      assert.ok(taskGate, 'CLI verb extracted from shell command');
      assert.equal(taskGate.surface, 'cli');
      assert.equal(taskGate.durationMs, 7);
      assert.equal(byTool.get('bash').surface, 'native');
      assert.equal(byTool.get('bash').durationMs, 0);
      assert.ok(tools.some((r) =>
        r.surface === 'native' && r.tool === 'bash'),
      'non-scopegrain bash stays native');
      assert.equal(byTool.get('glob').durationMs, undefined);
      assert.equal(contexts.length, 1);
      const expectedBytes = Buffer.byteLength('SYSTEM-SECRET-7', 'utf8')
        + Buffer.byteLength(JSON.stringify([
          { role: 'user', content: 'PROMPT-SECRET-5' },
        ]), 'utf8')
        + Buffer.byteLength(JSON.stringify({
          x: { description: 'TOOL-DESC-SECRET-6' },
        }), 'utf8');
      assert.equal(contexts[0].contextBytes, expectedBytes);
      assert.equal(contexts[0].task, TASK_ID);
      assert.deepEqual(Object.keys(contexts[0]).sort(),
        ['at', 'contextBytes', 'kind', 'schemaVersion', 'task']);
      // Reader validates the plugin-written file end to end.
      const read = readOpenCodeUsageLog(ctx);
      assert.equal(read.status, 'ok');
      assert.equal(read.malformed, 0);
      assert.equal(read.entries.length, records.length);
      // Events attribute to the catalog and to the opencode summary.
      const report = surfaceUsageReport(ctx, { catalog: CATALOG });
      const mcpRow = report.mcp.top.find((r) =>
        r.name === 'scopegrain_context');
      assert.equal(mcpRow?.uses, 1);
      assert.ok(mcpRow?.signals.includes(OPENCODE_USAGE_LOG_SIGNAL));
      const cliRow = report.cli.top.find((r) => r.name === 'task gate');
      assert.equal(cliRow?.uses, 1);
      assert.ok(cliRow?.signals.includes(OPENCODE_USAGE_LOG_SIGNAL));
      assert.equal(report.opencode.toolCalls.total, 6);
      assert.deepEqual(report.opencode.toolCalls.bySurface,
        { mcp: 2, cli: 1, native: 3 });
      assert.equal(report.opencode.context.requests, 1);
      assert.equal(report.opencode.context.bytesTotal, expectedBytes);
      assert.equal(report.opencode.tasks[0].task, TASK_ID);
      assert.equal(report.opencode.tasks[0].entries, 7);
      assert.equal(report.opencode.tasks[0].contextRequests, 1);
      assert.equal(report.reader.opencodeUsageLog.status, 'ok');
      assert.match(formatSurfaceUsageText(report),
        /opencode usage signal=opencode-usage-log status=ok entries=7/u);
    } finally { cleanup(dir); }
  });

test('log and plugin writer are bounded, reject invalid records and tolerate malformed lines',
  () => {
    const { dir, ctx } = bootstrappedMiniCtx();
    try {
      const now = '2026-12-16T09:00:00.000Z';
      for (let i = 0; i < 6; i += 1) {
        appendOpenCodeUsageRecord(ctx, {
          kind: 'tool', surface: 'native', tool: `read_${i}`,
          task: null, durationMs: i,
        }, { now, maxLines: 3, maxBytes: 600 });
      }
      const read = readOpenCodeUsageLog(ctx);
      assert.equal(read.status, 'ok');
      assert.deepEqual(read.entries.map((e) => e.tool),
        ['read_3', 'read_4', 'read_5']);
      assert.ok(Buffer.byteLength(fs.readFileSync(logPath(dir, ctx)))
        <= 600);

      const invalid = [
        { kind: 'nope' },
        { kind: 'tool', surface: 'carrier', tool: 'x' },
        { kind: 'tool', surface: 'mcp', tool: 'bad\tname' },
        { kind: 'tool', surface: 'mcp', tool: 'ok', task: 'not-uuid' },
        { kind: 'tool', surface: 'mcp', tool: 'ok',
          durationMs: OPENCODE_USAGE_MAX_DURATION_MS + 1 },
        { kind: 'tool', surface: 'mcp', tool: 'ok', durationMs: -1 },
        { kind: 'context', contextBytes: -1 },
        { kind: 'context',
          contextBytes: OPENCODE_USAGE_MAX_CONTEXT_BYTES + 1 },
        { kind: 'context', contextBytes: 1, prompt: 'forbidden' },
      ];
      for (const record of invalid) {
        assert.throws(() => appendOpenCodeUsageRecord(ctx, record, { now }),
          (e) => e.code === 'INVALID_ARGS', JSON.stringify(record));
      }
      assert.throws(() => appendOpenCodeUsageRecord(ctx, {
        kind: 'context', contextBytes: 1,
      }, { now: 'junk' }), (e) => e.code === 'INVALID_ARGS');
      assert.throws(() => appendOpenCodeUsageRecord(ctx, {
        kind: 'context', contextBytes: 1,
      }, { now, maxBytes: 10 }), (e) => e.code === 'INVALID_ARGS');

      // Forged/malformed/extra-field lines are skipped and counted, never
      // attributed. Extra keys violate the closed payload-free shape.
      fs.writeFileSync(logPath(dir, ctx),
        'not json\n'
        + '{"schemaVersion":1,"at":"2026-12-16T09:00:00.000Z",'
        + '"kind":"tool","surface":"mcp","tool":"scopegrain_context",'
        + '"task":null,"prompt":"secret"}\n'
        + '{"schemaVersion":1,"at":"junk","kind":"context",'
        + '"contextBytes":10,"task":null}\n'
        + '{"schemaVersion":1,"at":"2026-12-16T09:10:00.000Z",'
        + '"kind":"tool","surface":"mcp","tool":"scopegrain_context",'
        + '"task":null,"durationMs":3}\n');
      const mixed = readOpenCodeUsageLog(ctx);
      assert.equal(mixed.malformed, 3);
      assert.deepEqual(mixed.entries.map((e) => e.tool),
        ['scopegrain_context']);
      const report = surfaceUsageReport(ctx, { catalog: CATALOG });
      assert.equal(report.mcp.usedCount, 1);
      assert.equal(report.reader.opencodeUsageLog.malformed, 3);

      assert.equal(recordOpenCodeUsageEvent(ctx, {
        kind: 'context', contextBytes: 1,
      }, { env: {} }), false);
      assert.equal(recordOpenCodeUsageEvent(ctx, {
        kind: 'context', contextBytes: 1,
      }, { env: { [OPENCODE_USAGE_LOG_ENV]: '1' }, now }), true);
    } finally { cleanup(dir); }
  });

test('plugin compacts an oversized log and skips unsafe/odd events best-effort',
  async () => {
    const { dir, ctx, installRoot } = bootstrappedMiniCtx({
      ...DEFAULT_ANSWERS, hosts: ['opencode'],
    });
    try {
      const { pluginPath } = renderOpenCodePlugin(dir, installRoot);
      const plugin = await loadPlugin(pluginPath, 'bounds');
      const { ctx: host, registered } = hookContext();
      const abs = logPath(dir, ctx);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      // Preload an oversized log written outside the plugin writer.
      const filler = JSON.stringify({
        schemaVersion: 1, at: '2026-12-16T09:00:00.000Z',
        kind: 'tool', surface: 'native', tool: 'read', task: null,
      });
      const count = Math.ceil((OPENCODE_USAGE_LOG_MAX_BYTES + 5000)
        / (Buffer.byteLength(filler) + 1));
      fs.writeFileSync(abs, `${Array.from({ length: count },
        () => filler).join('\n')}\n`);
      assert.ok(fs.statSync(abs).size > OPENCODE_USAGE_LOG_MAX_BYTES);
      await withEnv({
        [OPENCODE_USAGE_LOG_ENV]: '1', SCOPEGRAIN_BOOTSTRAP: 'off',
      }, async () => {
        await plugin.setup(host);
        const after = registered['tool:execute.after'][0];
        await after({ id: 'x', tool: 'write', status: 'completed',
          input: {} });
        // Unsafe names and odd shapes are skipped without throwing.
        await after({ id: 'y', tool: 'bad\ntool', status: 'completed',
          input: {} });
        await after(null);
        await after({ tool: 42 });
      });
      assert.ok(fs.statSync(abs).size <= OPENCODE_USAGE_LOG_MAX_BYTES);
      const lines = readLines(abs);
      assert.ok(lines.length <= OPENCODE_USAGE_LOG_MAX_LINES);
      assert.equal(lines.at(-1).tool, 'write');
      assert.equal(lines.at(-1).surface, 'native');
      assert.equal(lines.at(-1).task, null);
      assert.equal(lines.some((r) => r.tool === 'bad\ntool'), false);
    } finally { cleanup(dir); }
  });

test('opencode aggregation windows deterministically and reports totals honestly',
  () => {
    const entries = [
      { at: '2026-12-09T11:59:59.999Z', kind: 'tool', surface: 'mcp',
        tool: 'scopegrain_context', task: null, durationMs: 5 },
      { at: '2026-12-09T12:00:00.000Z', kind: 'tool', surface: 'mcp',
        tool: 'scopegrain_context', task: TASK_ID, durationMs: 7 },
      { at: '2026-12-10T12:00:00.000Z', kind: 'tool', surface: 'native',
        tool: 'read', task: TASK_ID },
      { at: '2026-12-11T12:00:00.000Z', kind: 'context',
        task: TASK_ID, contextBytes: 100 },
      { at: '2026-12-11T12:00:00.000Z', kind: 'context',
        task: TASK_ID_2, contextBytes: 250 },
      { at: '2026-12-17T12:00:00.000Z', kind: 'tool', surface: 'cli',
        tool: 'metrics', task: null },
    ];
    const now = '2026-12-16T12:00:00.000Z';
    const report = aggregateOpenCodeUsage(entries, { now, days: 7 });
    assert.equal(report.coverage.beforeWindow, 1);
    assert.equal(report.coverage.afterNow, 1);
    assert.equal(report.coverage.inWindow, 4);
    assert.deepEqual(report.toolCalls, {
      total: 2, bySurface: { mcp: 1, cli: 0, native: 1 },
    });
    assert.deepEqual(report.durationMs, {
      samples: 1, totalMs: 7, maxMs: 7,
    });
    assert.equal(report.context.requests, 2);
    assert.equal(report.context.bytesTotal, 350);
    assert.equal(report.context.bytesMax, 250);
    assert.equal(report.context.lastBytes, 250);
    assert.equal(report.toolsTotal, 2);
    assert.equal(report.tools[0].tool, 'scopegrain_context');
    assert.equal(report.tools[0].uses, 1);
    assert.equal(report.tools[0].durationTotalMs, 7);
    assert.equal(report.tasksTotal, 2);
    assert.ok(report.tasks.some((r) => r.task === TASK_ID));
    assert.ok(report.tasks.some((r) => r.task === TASK_ID_2));

    const tailed = aggregateOpenCodeUsage(entries, { now, tail: 2 });
    assert.equal(tailed.coverage.afterNow, 1);
    assert.equal(tailed.coverage.droppedByTail, 3);
    assert.equal(tailed.coverage.inWindow, 2);
    assert.deepEqual(aggregateOpenCodeUsage([...entries].reverse(),
      { now, days: 7 }), report);
    assert.throws(() => aggregateOpenCodeUsage('nope'),
      (e) => e.code === 'INVALID_ARGS');
  });

test('metrics --usage attributes the OpenCode log and reports host token limits',
  async () => {
    const { dir, ctx } = bootstrappedMiniCtx();
    try {
      writeActiveTask(dir, TASK_ID);
      const at = '2026-12-16T10:00:00.000Z';
      appendOpenCodeUsageRecord(ctx, {
        kind: 'tool', surface: 'mcp', tool: 'scopegrain_context',
        task: TASK_ID, durationMs: 12,
      }, { now: at });
      appendOpenCodeUsageRecord(ctx, {
        kind: 'tool', surface: 'mcp', tool: 'scopegrain_context',
        task: TASK_ID, durationMs: 20,
      }, { now: at });
      appendOpenCodeUsageRecord(ctx, {
        kind: 'tool', surface: 'cli', tool: 'task gate',
        task: TASK_ID, durationMs: 4,
      }, { now: at });
      appendOpenCodeUsageRecord(ctx, {
        kind: 'tool', surface: 'native', tool: 'read', task: null,
      }, { now: at });
      appendOpenCodeUsageRecord(ctx, {
        kind: 'context', task: TASK_ID, contextBytes: 180,
      }, { now: at });

      const io = fakeIO();
      assert.equal(await run(
        ['metrics', '--project', dir, '--usage'], io), 0);
      const result = JSON.parse(io.out.stdout.join(''));
      const su = result.surfaceUsage;
      assert.equal(su.mcp.top.find((r) =>
        r.name === 'scopegrain_context')?.uses, 2);
      assert.equal(su.cli.top.find((r) =>
        r.name === 'task gate')?.uses, 1);
      assert.equal(su.opencode.toolCalls.total, 4);
      assert.deepEqual(su.opencode.toolCalls.bySurface,
        { mcp: 2, cli: 1, native: 1 });
      assert.equal(su.opencode.context.requests, 1);
      assert.equal(su.opencode.context.bytesTotal, 180);
      assert.equal(su.opencode.tasks[0].task, TASK_ID);
      assert.equal(su.opencode.tasks[0].entries, 4);
      assert.equal(su.reader.opencodeUsageLog.status, 'ok');
      assert.equal(su.reader.opencodeUsageLog.entries, 5);
      assert.match(su.reader.opencodeUsageLog.hint,
        /opencode-usage\.jsonl/u);
      assert.match(su.reader.opencodeUsageLog.hint,
        /not a token count|not tokens/iu);
      assert.ok(su.limits.some((l) => l.includes(OPENCODE_USAGE_LOG_ENV)));
      assert.ok(su.limits.some((l) => /token/u.test(l)
        && /opencode\.db|session store/iu.test(l)));
      assert.ok(su.limits.some((l) => l.includes('payload-free')));
      assert.ok(su.limits.some((l) =>
        l.includes(String(OPENCODE_USAGE_LOG_MAX_LINES))));
      assert.ok(su.limits.some((l) =>
        l.includes(String(OPENCODE_USAGE_LOG_MAX_BYTES))));
    } finally { cleanup(dir); }
  });

test('telemetry never breaks the gate, even when the log cannot be written',
  async () => {
    const { dir, ctx, installRoot } = bootstrappedMiniCtx({
      ...DEFAULT_ANSWERS, hosts: ['opencode'],
    });
    try {
      const { pluginPath } = renderOpenCodePlugin(dir, installRoot);
      const plugin = await loadPlugin(pluginPath, 'gate-safe');
      const { ctx: host, registered } = hookContext();
      const abs = logPath(dir, ctx);
      // Make the cache path a directory where the log file should be.
      fs.mkdirSync(abs, { recursive: true });
      await withEnv({
        [OPENCODE_USAGE_LOG_ENV]: '1', SCOPEGRAIN_BOOTSTRAP: 'off',
      }, async () => {
        await plugin.setup(host);
        const before = registered['tool:execute.before'][0];
        const after = registered['tool:execute.after'][0];
        // Best-effort: write failure is swallowed; callbacks do not throw.
        await before({ id: 'fail-1', tool: 'read', input: {} });
        await after({ id: 'fail-1', tool: 'read', status: 'completed',
          input: {}, result: {} });
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
      // Gate evaluate still enforces instead of allowing the edit.
      const evaluate = registered['permission:evaluate'][0];
      const event = { action: 'edit', effect: 'allow',
        resources: ['src/x.mjs'] };
      await evaluate(event);
      assert.notEqual(event.effect, 'allow');

      // Host without session/tool hooks still rejects as before.
      await withEnv({ [OPENCODE_USAGE_LOG_ENV]: '1' }, async () => {
        await assert.rejects(() => plugin.setup({}),
          /hook surface unavailable/);
      });
    } finally { cleanup(dir); }
  });

test('ES/EN docs document the telemetry contract, bounds and host token limits',
  () => {
    const read = (rel) => fs.readFileSync(
      new URL(`../${rel}`, import.meta.url), 'utf8');
    for (const [rel, needle] of [
      ['docs/internal/opencode-adoption-diagnosis.md', 'Telemetr'],
      ['docs/internal/en/opencode-adoption-diagnosis.md', 'Telemetry'],
    ]) {
      const text = read(rel);
      for (const expected of [
        'SCOPEGRAIN_OPENCODE_USAGE_LOG', 'opencode-usage.jsonl',
        'execute.before', 'execute.after',
        'session.hook("context"', 'contextBytes', 'durationMs',
        'metrics --usage', 'opencode.db', 'token',
        String(OPENCODE_USAGE_LOG_MAX_LINES),
        String(OPENCODE_USAGE_LOG_MAX_BYTES),
      ]) {
        assert.ok(text.includes(expected), `${rel} omits ${expected}`);
      }
      assert.ok(text.includes(needle), `${rel} omits ${needle}`);
    }
    for (const rel of ['docs/opencode-quickstart.md',
      'docs/en/opencode-quickstart.md']) {
      const text = read(rel);
      for (const expected of [
        'SCOPEGRAIN_OPENCODE_USAGE_LOG', 'opencode-usage.jsonl',
        'metrics --usage', 'contextBytes',
      ]) {
        assert.ok(text.includes(expected), `${rel} omits ${expected}`);
      }
    }
    for (const rel of ['docs/cli-reference.md', 'docs/en/cli-reference.md']) {
      const text = read(rel);
      for (const expected of [
        'SCOPEGRAIN_OPENCODE_USAGE_LOG', 'opencode-usage.jsonl',
        'opencode', 'contextBytes', 'token',
      ]) {
        assert.ok(text.includes(expected), `${rel} omits ${expected}`);
      }
    }
  });
