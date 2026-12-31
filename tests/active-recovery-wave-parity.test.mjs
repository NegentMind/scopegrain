// SPDX-License-Identifier: Apache-2.0
// Active-task recovery wave (task ecb05991): declare/verify the CLI-only
// task verbs in mcpParity.cliOnly and pin the documented recovery flow.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMAND_SPECS } from '../src/cli/surface.mjs';
import {
  MCP_PARITY_CLI_ONLY, mcpParityForProfile,
} from '../src/core/mcp-parity.mjs';
import { createMCPTools } from '../src/mcp/server.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('cliOnly declares every real CLI-only task verb without adding MCP tools', async () => {
  const cliOnlyTaskVerbs = [
    'activate', 'active', 'deactivate', 'doc', 'gate',
    'analyze', 'converge', 'archive', 'restore',
  ];
  const { dir, ctx } = bootstrappedMiniCtx();
  let tools;
  try {
    const { z } = await import('zod');
    tools = createMCPTools(ctx, z);
  } finally { cleanup(dir); }
  const toolNames = new Set(tools.map((t) => t.name));
  assert.equal(tools.length, 79, 'no MCP tool was added in this wave');
  const parity = mcpParityForProfile('full');
  const tokens = parity.cliOnly.flatMap((entry) =>
    `${entry.capability} ${entry.command}`.split(/[\s/]+/));
  for (const verb of cliOnlyTaskVerbs) {
    assert.ok(Object.hasOwn(COMMAND_SPECS, `task ${verb}`),
      `missing CLI verb 'task ${verb}'`);
    assert.equal(toolNames.has(`scopegrain_task_${verb}`), false,
      `unexpected MCP tool for CLI-only 'task ${verb}'`);
    assert.ok(tokens.includes(verb),
      `mcpParity.cliOnly omits 'task ${verb}'`);
  }
  const taskEntry = MCP_PARITY_CLI_ONLY.find((e) =>
    e.capability.startsWith('task activate/active/deactivate'));
  assert.ok(taskEntry, 'task CLI-only entry missing');
  assert.equal(taskEntry.needsShell, true);
  assert.match(taskEntry.whenRequired, /active-task pointer/);
  assert.match(taskEntry.reason, /task activate\/deactivate/);
  // Existing MCP task surface stays the expected alternative, not a duplicate.
  for (const name of [
    'scopegrain_task_transition', 'scopegrain_task_meta',
    'scopegrain_get_task', 'scopegrain_list_tasks',
  ]) {
    assert.equal(toolNames.has(name), true, `missing MCP tool ${name}`);
  }
});

test('task-workflow docs document pointer release and explicit recovery (ES/EN)', () => {
  const es = fs.readFileSync(path.join(ROOT, 'docs/task-workflow.md'), 'utf8');
  const en = fs.readFileSync(
    path.join(ROOT, 'docs/en/task-workflow.md'), 'utf8');
  for (const [doc, heading, needle] of [
    [es, 'Puntero de tarea activa y recuperacion', 'recuperacion explicita'],
    [en, 'Active-task pointer and recovery', 'Explicit recovery'],
  ]) {
    assert.ok(doc.includes(heading), `missing heading: ${heading}`);
    assert.ok(doc.includes(needle), `missing recovery note: ${needle}`);
    for (const token of [
      'active-task', 'REVIEW', 'ACCEPT', 'CLOSE', 'VERIFY',
      'task activate', 'task deactivate', 'mcpParity.cliOnly',
    ]) {
      assert.ok(doc.includes(token), `docs omit '${token}'`);
    }
    assert.match(doc, /fail/);
  }
  // The MCP docs keep listing the same CLI-only task capability.
  for (const rel of ['docs/mcp.md', 'docs/en/mcp.md']) {
    const doc = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(doc.includes(
      '`task activate/active/deactivate/doc/gate/analyze/converge/archive/restore`'),
    `${rel} omits task CLI-only capability`);
  }
});
