// SPDX-License-Identifier: Apache-2.0
// Cross-surface parity and documentation drift gates for the CLI/MCP wave:
// exhaustive cliOnly coverage, alias collision guard, core profile shape,
// documented MCP tool names and repo docs-cli-drift green.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { z } from 'zod';
import { COMMAND_SPECS } from '../src/cli/surface.mjs';
import { loadCatalog } from '../src/core/catalog.mjs';
import {
  MCP_PARITY_CLI_ONLY, mcpParityForProfile,
} from '../src/core/mcp-parity.mjs';
import {
  CORE_TOOL_NAMES, createMCPTools,
} from '../src/mcp/server.mjs';
import { checkDocsCliDrift } from '../src/core/docs-cli-drift.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('mcpParity.cliOnly covers the CLI capabilities without an MCP tool', () => {
  const blob = MCP_PARITY_CLI_ONLY
    .map((e) => `${e.capability} ${e.command}`).join('\n');
  const required = [
    'plan create', 'session create', 'artifact add', 'design/outcome show',
    'host', 'journal recover', 'journal list', 'workspace show',
    'workspace init', 'capture create', 'capture review', 'rule list', 'propose',
    'report save', 'savepoint save', 'verify discover',
    'approve-discovered', 'hooks install', 'config path/show/set',
    'worktree create', 'dist run', 'mounted-list', 'view', 'eval replay',
    'catalog check', 'resource restore', 'skills index', 'migration list',
    'structure status', 'vantadb setup', 'constitution show',
    'activity record', 'specification clarify', 'validate', 'conclude',
    'merge-step', 'stories', 'plan create/list', 'artifact add/list',
  ];
  for (const token of required) {
    assert.ok(blob.includes(token), `cliOnly omits '${token}'`);
  }
  // Exhaustive coverage gate: every canonical CLI verb is covered by an
  // equally named MCP tool, an explicit equivalent mapping, or a cliOnly
  // entry (command or capability tokens).
  const { dir, ctx } = bootstrappedMiniCtx();
  let toolNames;
  try {
    toolNames = new Set(createMCPTools(ctx, z).map((t) => t.name));
  } finally { cleanup(dir); }
  const EQUIVALENT = new Map([
    ['doctor', ['scopegrain_status']],
    ['task show', ['scopegrain_get_task']],
    ['task list', ['scopegrain_list_tasks']],
    ['task note', ['scopegrain_task_meta']],
    ['task check-action', ['scopegrain_check_action']],
    ['task checklist', ['scopegrain_checklist_create',
      'scopegrain_checklist_get', 'scopegrain_checklist_list',
      'scopegrain_checklist_mark']],
    ['workflow', ['scopegrain_workflow_packet']],
    ['note show', ['scopegrain_note_get']],
    ['vantadb get', ['scopegrain_memory_get']],
    ['vantadb recall', ['scopegrain_memory_recall']],
    ['vantadb context', ['scopegrain_memory_context']],
    ['vantadb status', ['scopegrain_memory_status']],
    ['vantadb search', ['scopegrain_memory_search']],
    ['memory list', ['scopegrain_memory_read']],
    ['memory add', ['scopegrain_memory_add']],
    ['approval show', ['scopegrain_approval_get']],
    ['artifact show', ['scopegrain_artifact_get']],
    ['session show', ['scopegrain_session_get']],
    ['session resume', ['scopegrain_session_resume']],
    ['migration show', ['scopegrain_migration_get']],
  ]);
  // `mcp` starts the MCP server/transport itself; no tool can launch the
  // transport that would expose it.
  const EXEMPT = new Set(['mcp']);
  const missing = [];
  const lowerBlob = blob.toLowerCase();
  for (const key of Object.keys(COMMAND_SPECS)) {
    if (EXEMPT.has(key)) continue;
    const snake = `scopegrain_${key.replace(/ /g, '_').replace(/-/g, '_')}`;
    const eq = EQUIVALENT.get(key) ?? [];
    const hasTool = toolNames.has(snake)
      || eq.some((name) => toolNames.has(name));
    const tokens = key.toLowerCase().split(' ');
    const inCliOnly = lowerBlob.includes(key.toLowerCase())
      || tokens.every((t) => lowerBlob.includes(t));
    if (!hasTool && !inCliOnly) missing.push(key);
  }
  assert.deepEqual(missing, [],
    'CLI verbs missing both an MCP tool/equivalent and a cliOnly entry');
  const parity = mcpParityForProfile('full');
  assert.equal(parity.cliOnly.length, MCP_PARITY_CLI_ONLY.length);
  assert.equal(parity.shellFallbackRequired, true);
  // Docs must declare every capability (existing parity-flow test checks
  // exact list equality; this guards the added entries too).
  for (const rel of ['docs/mcp.md', 'docs/en/mcp.md']) {
    const doc = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const entry of MCP_PARITY_CLI_ONLY) {
      assert.ok(doc.includes(`\`${entry.capability}\``),
        `${rel} omits CLI-only capability ${entry.capability}`);
    }
  }
});

test('catalog command aliases never collide with CLI verbs or MCP tool names', async () => {
  const catalog = loadCatalog({});
  const { dir, ctx } = bootstrappedMiniCtx();
  let toolNames;
  try {
    toolNames = new Set(createMCPTools(ctx, z).map((t) => t.name));
  } finally { cleanup(dir); }
  const collisions = [];
  for (const alias of catalog.aliases.filter((a) => a.kind === 'command')) {
    const id = alias.id;
    if (Object.hasOwn(COMMAND_SPECS, id)) {
      collisions.push(`alias '${id}' equals CLI verb`);
    }
    if (toolNames.has(`scopegrain_${id}`)
        || toolNames.has(`scopegrain_${id.toLowerCase()}`)) {
      collisions.push(`alias '${id}' collides with MCP scopegrain_${id}`);
    }
  }
  assert.deepEqual(collisions, []);
  // The former ambiguous status alias was renamed to workflow-status.
  assert.ok(catalog.aliases.some((a) => a.kind === 'command'
    && a.id === 'workflow-status' && a.target === 'report-status'));
  assert.ok(!catalog.aliases.some((a) => a.kind === 'command'
    && a.id === 'status'));
});

test('core profile includes workflow_packet, skills_search and the verify flow', () => {
  for (const name of [
    'scopegrain_workflow_packet', 'scopegrain_skills_search',
    'scopegrain_verify_list', 'scopegrain_verify_add',
    'scopegrain_verify_approve', 'scopegrain_verify_run',
  ]) {
    assert.ok(CORE_TOOL_NAMES.includes(name), `core omits ${name}`);
  }
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const core = createMCPTools(ctx, z, { profile: 'core' });
    const names = new Set(core.map((t) => t.name));
    assert.equal(core.length, CORE_TOOL_NAMES.length + 1); // + find_tool
    assert.ok(names.has('scopegrain_find_tool'));
    assert.ok(!names.has('scopegrain_plan_update'));
    assert.ok(!names.has('scopegrain_approval_answer'));
  } finally { cleanup(dir); }
});

test('docs citing scopegrain_* tools name real registered tools', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  let names;
  try {
    names = new Set(createMCPTools(ctx, z).map((t) => t.name));
  } finally { cleanup(dir); }
  const allowed = new Set([...names, 'scopegrain_find_tool']);
  const nonTool = new Set(['scopegrain_signing']);
  const unknown = new Map();
  const scan = (rel, text) => {
    for (const m of text.matchAll(/scopegrain_[a-z][a-z0-9_]*/g)) {
      const name = m[0];
      if (allowed.has(name) || nonTool.has(name)) continue;
      if (name.endsWith('_')) continue; // family prefix in prose
      // OpenCode MCP permission action form: `<server>_<tool>` where the
      // tool name already carries the `scopegrain_` prefix.
      if (name.startsWith('scopegrain_scopegrain_')) continue;
      unknown.set(name, rel);
    }
  };
  scan('README.md', fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'));
  for (const dirRel of ['docs', 'docs/en']) {
    const dirAbs = path.join(ROOT, dirRel);
    for (const entry of fs.readdirSync(dirAbs)) {
      if (!entry.endsWith('.md')) continue;
      scan(`${dirRel}/${entry}`,
        fs.readFileSync(path.join(dirAbs, entry), 'utf8'));
    }
  }
  assert.deepEqual([...unknown.entries()], []);
});

test('repo docs-cli-drift check is green', () => {
  const catalog = loadCatalog({});
  // checkDocsCliDrift reads installRoot source and the repo docs tree.
  const r = checkDocsCliDrift({
    projectRoot: ROOT, installRoot: ROOT, catalog,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.stale, []);
  assert.deepEqual(r.undocumented, []);
  assert.deepEqual(r.flags, []);
  assert.deepEqual(r.counts, []);
  assert.deepEqual(r.links, []);
  // docs-cli-drift scans top-level docs/ and docs/en/ only; internal docs
  // live under docs/internal/ and stay out of the surface scan.
  assert.ok(r.scannedDocs >= 54);
});

test('direct MCP entrypoint uses a strict parser (unknown/missing flags exit 2)', () => {
  const server = path.join(ROOT, 'src', 'mcp', 'server.mjs');
  const cases = [
    ['--bogus', '--project', ROOT],
    ['--project', ROOT, '--tools', '--http'],
    ['--project'],
    [],
    ['--project', ROOT, '--yes'],
  ];
  for (const args of cases) {
    const out = spawnSync(process.execPath, [server, ...args], {
      encoding: 'utf8', timeout: 15000,
    });
    assert.equal(out.status, 2, `${args.join(' ')}: ${out.stderr}`);
    const payload = JSON.parse(out.stderr.trim());
    assert.equal(payload.error.code, 'INVALID_ARGS', args.join(' '));
  }
});
