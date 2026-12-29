// SPDX-License-Identifier: Apache-2.0
// MCP tool descriptor contract: every registered tool must be self-describing
// (title, description), carry an outputSchema, and declare the four annotation
// hints the inventory and typed clients rely on. A tool without them is
// unusable in a typed client even if it runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { createMCPTools } from '../src/mcp/server.mjs';
import { bootstrappedMiniCtx, cleanup, VALID_ANSWERS } from './helpers.mjs';

test('every MCP tool is self-describing and annotated', () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    const tools = createMCPTools(ctx, z);
    assert.ok(tools.length > 0);
    const names = new Set();
    for (const t of tools) {
      assert.ok(!names.has(t.name), `duplicate tool name ${t.name}`);
      names.add(t.name);
      assert.match(t.name, /^scopegrain_/, t.name);
      const c = t.config;
      assert.ok(typeof c.title === 'string' && c.title.trim() !== '',
        `${t.name}: missing title`);
      assert.ok(typeof c.description === 'string' && c.description.trim() !== '',
        `${t.name}: missing description`);
      assert.ok(c.outputSchema, `${t.name}: missing outputSchema`);
      const a = c.annotations ?? {};
      for (const hint of
        ['readOnlyHint', 'openWorldHint', 'destructiveHint', 'idempotentHint']) {
        assert.equal(typeof a[hint], 'boolean',
          `${t.name}: annotation ${hint} must be boolean`);
      }
    }
  } finally {
    cleanup(dir);
  }
});

// The advertised description is part of the contract too: a typed client
// that reads it must learn every value the input schema accepts. The
// accepted logs are derived from the live enum (never a copied list), and
// the handler probe proves the omitted value is a real effect, not a
// schema accident.
test('memory_add description names every log its schema accepts', async () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    const tools = createMCPTools(ctx, z);
    const tool = tools.find((t) => t.name === 'scopegrain_memory_add');
    assert.ok(tool, 'scopegrain_memory_add registered');
    const accepted = tool.config.inputSchema.log.options;
    assert.ok(Array.isArray(accepted) && accepted.length > 0,
      'memory_add log schema must expose its enum options');
    const probeId = '00000000-0000-4000-8000-000000000001';
    const probes = {
      lessons: { text: 'contract probe' },
      outcomes: { taskId: probeId, outcome: 'ok', skills: ['probe'] },
      progress: { taskId: probeId, title: 'contract probe' },
      activity: { title: 'contract probe' },
    };
    for (const log of accepted) {
      if (!(log in probes)) continue;
      const res = await tool.handler({ log, entry: probes[log] });
      assert.equal(res.isError, undefined,
        `memory_add must really accept log '${log}'`);
    }
    for (const log of accepted) {
      assert.ok(tool.config.description.includes(log),
        `scopegrain_memory_add: description omits accepted log '${log}'`);
    }
  } finally {
    cleanup(dir);
  }
});
