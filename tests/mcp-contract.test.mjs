// SPDX-License-Identifier: Apache-2.0
// MCP tool descriptor contract: every registered tool must be self-describing
// (title, description), carry an outputSchema, and declare the four annotation
// hints the inventory and typed clients rely on. A tool without them is
// unusable in a typed client even if it runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { createMCPTools } from '../src/mcp/server.mjs';
import { bootstrappedCtx, cleanup, VALID_ANSWERS } from './helpers.mjs';

test('every MCP tool is self-describing and annotated', () => {
  const { dir, ctx } = bootstrappedCtx(VALID_ANSWERS);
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
