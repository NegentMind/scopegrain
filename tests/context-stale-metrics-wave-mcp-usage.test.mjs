// SPDX-License-Identifier: Apache-2.0
// Opt-in bounded MCP invocation log + honest surface-usage reporting:
// real server-handled MCP calls light up `mcp` rows only when
// SCOPEGRAIN_MCP_USAGE_LOG=1; without it the report declares the absence
// explicitly. Counts are invocation-only (no tokens invented).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MCP_USAGE_LOG_ENV,
  MCP_USAGE_LOG_SIGNAL,
  appendMcpUsageRecord,
  isMcpUsageLogEnabled,
  mcpUsageLogRel,
  readMcpUsageLog,
  recordMcpToolUse,
} from '../src/core/surface-usage-mcp-log.mjs';
import {
  formatSurfaceUsageText,
  surfaceUsageReport,
} from '../src/core/surface-usage.mjs';
import { run } from '../src/cli.mjs';
import {
  bootstrappedMiniCtx, cleanup, fakeIO, withEnv,
} from './helpers.mjs';

const CATALOG = {
  cli: ['metrics', 'task gate'],
  mcp: ['scopegrain_context', 'scopegrain_list_tasks'],
};

function logAbs(dir, ctx) {
  return path.join(dir, ...mcpUsageLogRel(ctx).split('/'));
}

async function callToolsOverTransport(created, calls) {
  const { InMemoryTransport } =
    await import('@modelcontextprotocol/sdk/inMemory.js');
  const { Client } =
    await import('@modelcontextprotocol/sdk/client/index.js');
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'mcp-usage-probe', version: '0.0.0' });
  await Promise.all([created.server.connect(serverT), client.connect(clientT)]);
  const results = [];
  try {
    for (const { name, args = {} } of calls) {
      const res = await client.callTool({ name, arguments: args });
      assert.notEqual(res.isError, true, JSON.stringify(res));
      results.push(res);
    }
    return results;
  } finally {
    await client.close().catch(() => {});
  }
}

test('opt-in flag parsing accepts only explicit truthy tokens', () => {
  assert.equal(isMcpUsageLogEnabled({}), false);
  assert.equal(isMcpUsageLogEnabled({ [MCP_USAGE_LOG_ENV]: '0' }), false);
  assert.equal(isMcpUsageLogEnabled({ [MCP_USAGE_LOG_ENV]: '' }), false);
  assert.equal(isMcpUsageLogEnabled({ [MCP_USAGE_LOG_ENV]: '1' }), true);
  assert.equal(isMcpUsageLogEnabled({ [MCP_USAGE_LOG_ENV]: 'true' }), true);
  assert.equal(isMcpUsageLogEnabled({ [MCP_USAGE_LOG_ENV]: 'ON' }), true);
  assert.equal(isMcpUsageLogEnabled(null), false);
});

test('disabled by default: no file, no MCP rows, report declares the limit', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    assert.equal(recordMcpToolUse(ctx, 'scopegrain_context',
      { env: {} }), false);
    assert.equal(fs.existsSync(logAbs(dir, ctx)), false);

    await withEnv({ [MCP_USAGE_LOG_ENV]: null }, async () => {
      const { createMCPServer } = await import('../src/mcp/server.mjs');
      const created = await createMCPServer({ project: dir });
      try {
        await callToolsOverTransport(created,
          [{ name: 'scopegrain_list_tasks' }]);
      } finally {
        await created.server.close().catch(() => {});
      }
      assert.equal(fs.existsSync(logAbs(dir, ctx)), false,
        'opt-in off must not write the usage log');
      const report = surfaceUsageReport(ctx, { catalog: CATALOG });
      assert.equal(report.mcp.usedCount, 0);
      assert.equal(report.reader.mcpUsageLog.status, 'absent');
      assert.equal(report.reader.mcpUsageLog.signal, MCP_USAGE_LOG_SIGNAL);
      assert.equal(report.reader.mcpUsageLog.entries, 0);
      assert.match(report.reader.mcpUsageLog.hint, /SCOPEGRAIN_MCP_USAGE_LOG=1/u);
      assert.match(report.reader.mcpUsageLog.hint, /token usage per task is not/iu);
      assert.ok(report.limits.some((l) => l.includes('SCOPEGRAIN_MCP_USAGE_LOG=1')));
      assert.ok(report.limits.some((l) => l.includes('MCP rows are zero')));
      assert.ok(report.limits.some((l) => l.includes('LLM tokens per task')));
    });
  } finally { cleanup(dir); }
});

test('server-handled MCP calls are attributed when opt-in is enabled', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    await withEnv({ [MCP_USAGE_LOG_ENV]: '1' }, async () => {
      const { createMCPServer } = await import('../src/mcp/server.mjs');
      const created = await createMCPServer({ project: dir });
      try {
        await callToolsOverTransport(created, [
          { name: 'scopegrain_list_tasks' },
          { name: 'scopegrain_list_tasks' },
        ]);
        // Direct descriptor probe bypasses the server boundary: not counted.
        const { createMCPTools } = await import('../src/mcp/server.mjs');
        const { z } = await import('zod');
        const tools = new Map(createMCPTools(ctx, z)
          .map((t) => [t.name, t]));
        await tools.get('scopegrain_list_tasks').handler({});
      } finally {
        await created.server.close().catch(() => {});
      }
    });
    const abs = logAbs(dir, ctx);
    assert.ok(fs.existsSync(abs), 'usage log written under paths.state/cache');
    const raw = fs.readFileSync(abs, 'utf8');
    const lines = raw.trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.length, 2);
    for (const rec of lines) {
      assert.equal(rec.schemaVersion, 1);
      assert.equal(rec.tool, 'scopegrain_list_tasks');
      assert.ok(Number.isFinite(Date.parse(rec.at)));
      assert.deepEqual(Object.keys(rec).sort(), ['at', 'schemaVersion', 'tool']);
      assert.ok(!JSON.stringify(rec).includes('args'));
    }
    const report = surfaceUsageReport(ctx, { catalog: CATALOG });
    assert.equal(report.reader.mcpUsageLog.status, 'ok');
    assert.equal(report.reader.mcpUsageLog.entries, 2);
    assert.equal(report.reader.mcpUsageLog.malformed, 0);
    assert.equal(report.mcp.usedCount, 1);
    assert.equal(report.mcp.top[0].name, 'scopegrain_list_tasks');
    assert.equal(report.mcp.top[0].uses, 2);
    assert.equal(report.mcp.top[0].classification, 'occasional');
    assert.ok(report.mcp.top[0].signals.includes(MCP_USAGE_LOG_SIGNAL));
    assert.equal(report.cli.usedCount, 0, 'MCP log must not attribute CLI');
    assert.match(formatSurfaceUsageText(report),
      /mcp usage signal=mcp-usage-log status=ok entries=2/u);

    const io = fakeIO();
    assert.equal(await run(['metrics', '--project', dir, '--usage'], io), 0);
    const cli = JSON.parse(io.out.stdout.join(''));
    assert.equal(cli.surfaceUsage.mcp.top[0].name, 'scopegrain_list_tasks');
    assert.equal(cli.surfaceUsage.reader.mcpUsageLog.status, 'ok');
  } finally { cleanup(dir); }
});

test('log is bounded by lines and bytes, payload-free and tolerates malformed lines', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const now = '2026-12-16T09:00:00.000Z';
    for (let i = 0; i < 6; i += 1) {
      appendMcpUsageRecord(ctx, `scopegrain_t${i}`, {
        now, maxLines: 3, maxBytes: 600,
      });
    }
    const read = readMcpUsageLog(ctx);
    assert.equal(read.status, 'ok');
    assert.deepEqual(read.entries.map((e) => e.tool),
      ['scopegrain_t3', 'scopegrain_t4', 'scopegrain_t5']);
    assert.ok(Buffer.byteLength(fs.readFileSync(logAbs(dir, ctx))) <= 600);

    // Malformed and forged lines are skipped + counted, never attributed.
    fs.writeFileSync(logAbs(dir, ctx),
      'not json\n'
      + '{"schemaVersion":1,"at":"2026-12-16T09:00:00.000Z","tool":"bad tool name"}\n'
      + '{"schemaVersion":1,"at":"2026-12-16T09:10:00.000Z","tool":"scopegrain_context"}\n');
    const mixed = readMcpUsageLog(ctx);
    assert.equal(mixed.malformed, 2);
    assert.deepEqual(mixed.entries.map((e) => e.tool), ['scopegrain_context']);
    const report = surfaceUsageReport(ctx, { catalog: CATALOG });
    assert.equal(report.mcp.usedCount, 1);
    assert.equal(report.reader.mcpUsageLog.malformed, 2);

    assert.throws(() => appendMcpUsageRecord(ctx, 'bad tool\n', { now }),
      (e) => e.code === 'INVALID_ARGS');
    assert.equal(recordMcpToolUse(ctx, 'bad tool', { env: {} }), false);
    assert.throws(() => appendMcpUsageRecord(ctx, 'scopegrain_x',
      { now: 'junk' }), (e) => e.code === 'INVALID_ARGS');
    assert.throws(() => appendMcpUsageRecord(ctx, 'scopegrain_x',
      { now, maxBytes: 10 }), (e) => e.code === 'INVALID_ARGS');
  } finally { cleanup(dir); }
});
