// SPDX-License-Identifier: Apache-2.0
// Project tools registry (f2-tools-registry): closed store validation,
// hash-from-real-bytes, atomic writes, discovery, the CLI verbs and the
// MCP mirror (including the allowWrite gate).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_TOOLS, applyDiscoveredTools, applyRegisterTool, applyRemoveTool,
  discoverTools, listTools, prepareRegisterTool, prepareRemoveTool,
  showTool, toolNameFromEntry, toolsRegistryRel, validateToolRecord,
  validateToolsStore,
} from '../src/core/tools-registry.mjs';
import { run } from '../src/cli.mjs';
import {
  bootstrappedMiniCtx, cleanup, fakeIO, trySymlink, writeFile,
} from './helpers.mjs';

const sha256 = (text) => crypto.createHash('sha256')
  .update(Buffer.from(text)).digest('hex');
const STORE = '.scopegrain/tools/tools.json';
const storeAbs = (dir) => path.join(dir, ...STORE.split('/'));
const readStore = (dir) => JSON.parse(fs.readFileSync(storeAbs(dir), 'utf8'));

function withProject(name, fn) {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    return fn(dir, ctx);
  } finally {
    cleanup(dir);
  }
}

// --- store -----------------------------------------------------------------

test('register previews without writing and pins the real file hash', () => {
  withProject('tools-preview', (dir, ctx) => {
    const body = 'console.log("hello")\n';
    writeFile(dir, 'scripts/hello.mjs', body);
    const preview = prepareRegisterTool(ctx, {
      name: 'hello', purpose: 'smoke helper', entry: 'scripts/hello.mjs',
    });
    assert.equal(preview.store, STORE);
    assert.equal(preview.file.action, 'create');
    assert.equal(preview.tool.sha256, sha256(body));
    assert.equal(preview.tool.language, 'javascript');
    assert.match(preview.tool.id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    // The preview is a plan, never a reservation: nothing was written.
    assert.equal(fs.existsSync(storeAbs(dir)), false);
    assert.deepEqual(listTools(ctx).tools, []);
  });
});

test('register applies, lists and shows by id and name', () => {
  withProject('tools-apply', (dir, ctx) => {
    writeFile(dir, 'scripts/hello.mjs', 'console.log(1)\n');
    const applied = applyRegisterTool(ctx, {
      name: 'hello', purpose: 'smoke helper', entry: 'scripts/hello.mjs',
    });
    assert.equal(applied.added, true);
    assert.equal(applied.file.action, 'create');
    const doc = readStore(dir);
    assert.equal(doc.schemaVersion, 1);
    assert.equal(doc.tools.length, 1);
    const listed = listTools(ctx);
    assert.equal(listed.exists, true);
    assert.equal(listed.tools[0].name, 'hello');
    const byName = showTool(ctx, 'hello');
    assert.equal(byName.tool.id, applied.tool.id);
    assert.deepEqual(byName.entryStatus.changed, false);
    assert.equal(byName.entryStatus.currentSha256, applied.tool.sha256);
    assert.equal(showTool(ctx, applied.tool.id).tool.name, 'hello');
    // Atomic publication: no temp/lock leftovers beside the store.
    assert.deepEqual(fs.readdirSync(path.dirname(storeAbs(dir))).sort(),
      ['tools.json']);
  });
});

test('register rejects duplicate names, missing entries, outside paths and caller hashes', () => {
  withProject('tools-reject', (dir, ctx) => {
    writeFile(dir, 'scripts/a.mjs', 'a\n');
    writeFile(dir, 'scripts/b.mjs', 'b\n');
    applyRegisterTool(ctx, { name: 'a', purpose: 'p', entry: 'scripts/a.mjs' });
    assert.throws(() => applyRegisterTool(ctx,
      { name: 'a', purpose: 'p', entry: 'scripts/b.mjs' }),
    (e) => e.code === 'TOOL_EXISTS');
    assert.throws(() => applyRegisterTool(ctx,
      { name: 'missing', purpose: 'p', entry: 'scripts/nope.mjs' }),
    (e) => e.code === 'TOOL_ENTRY_NOT_FOUND');
    for (const entry of ['../outside.mjs', '/abs/outside.mjs',
      'C:/outside.mjs']) {
      assert.throws(() => applyRegisterTool(ctx,
        { name: 'outside', purpose: 'p', entry }),
      (e) => e.code === 'INVALID_TOOL_INPUT', entry);
    }
    // The hash is never an input: the closed option set rejects it.
    assert.throws(() => applyRegisterTool(ctx, {
      name: 'a2', purpose: 'p', entry: 'scripts/b.mjs', sha256: 'f'.repeat(64),
    }), (e) => e.code === 'INVALID_TOOL_INPUT' && /sha256/.test(e.message));
    assert.throws(() => applyRegisterTool(ctx,
      { name: 'Bad Name', purpose: 'p', entry: 'scripts/b.mjs' }),
    (e) => e.code === 'INVALID_TOOL_INPUT');
    assert.throws(() => applyRegisterTool(ctx,
      { name: 'b', purpose: '  ', entry: 'scripts/b.mjs' }),
    (e) => e.code === 'INVALID_TOOL_INPUT');
    // Every rejection left the store with exactly the first record.
    assert.equal(readStore(dir).tools.length, 1);
  });
});

test('a linked entry is rejected, never hashed through', (t) => {
  withProject('tools-link', (dir, ctx) => {
    writeFile(dir, 'scripts/real.mjs', 'real\n');
    const link = path.join(dir, 'scripts', 'link.mjs');
    if (!trySymlink(path.join(dir, 'scripts', 'real.mjs'), link, 'file')) {
      t.skip('symlinks unavailable on this platform');
      return;
    }
    assert.throws(() => applyRegisterTool(ctx,
      { name: 'link', purpose: 'p', entry: 'scripts/link.mjs' }),
    (e) => e.code === 'TOOL_ENTRY_REJECTED' || e.code === 'SYMLINK_REJECTED');
  });
});

test('a changed entry is reported by show and discover, never silently adopted', () => {
  withProject('tools-changed', (dir, ctx) => {
    writeFile(dir, 'scripts/hello.mjs', 'one\n');
    const { tool } = applyRegisterTool(ctx,
      { name: 'hello', purpose: 'p', entry: 'scripts/hello.mjs' });
    writeFile(dir, 'scripts/hello.mjs', 'two\n');
    const shown = showTool(ctx, 'hello');
    assert.equal(shown.entryStatus.exists, true);
    assert.equal(shown.entryStatus.changed, true);
    assert.equal(shown.entryStatus.currentSha256, sha256('two\n'));
    assert.equal(shown.tool.sha256, tool.sha256); // stored pin unchanged
    const scanned = discoverTools(ctx);
    assert.deepEqual(scanned.changed.map((c) => [c.name, c.storedSha256,
      c.currentSha256]), [['hello', tool.sha256, sha256('two\n')]]);
    // discover writes nothing.
    assert.equal(readStore(dir).tools[0].sha256, tool.sha256);
    const refreshed = applyDiscoveredTools(ctx);
    assert.equal(refreshed.refreshed.length, 1);
    assert.equal(readStore(dir).tools[0].sha256, sha256('two\n'));
  });
});

test('discover finds scratch and scripts candidates and apply registers them', () => {
  withProject('tools-discover', (dir, ctx) => {
    const scratch = ctx.config.paths.scratch;
    writeFile(dir, `${scratch}/scripts/deploy.ps1`, 'Write-Host ok\n');
    writeFile(dir, 'scripts/count.py', 'print(1)\n');
    writeFile(dir, 'scripts/notes.md', '# not executable\n');
    const preview = discoverTools(ctx);
    assert.deepEqual(preview.unregistered.map((c) => c.entry).sort(),
      [`${scratch}/scripts/deploy.ps1`, 'scripts/count.py']);
    assert.deepEqual(
      preview.unregistered.map((c) => c.language).sort(),
      ['powershell', 'python']);
    // Preview writes nothing.
    assert.equal(fs.existsSync(storeAbs(dir)), false);
    const applied = applyDiscoveredTools(ctx);
    assert.equal(applied.registered.length, 2);
    const listed = listTools(ctx).tools;
    assert.deepEqual(listed.map((t) => t.name), ['count', 'deploy']);
    for (const t of listed) {
      assert.equal(t.purpose, 'discovered');
      assert.equal(t.sha256, sha256(fs.readFileSync(
        path.join(dir, ...t.entry.split('/')), 'utf8')));
    }
    // A second apply is a no-op.
    const again = applyDiscoveredTools(ctx);
    assert.equal(again.registered.length, 0);
    assert.equal(again.refreshed.length, 0);
    assert.equal(again.unchanged, 2);
  });
});

test('discover apply skips a derived-name conflict instead of overwriting', () => {
  withProject('tools-conflict', (dir, ctx) => {
    writeFile(dir, 'scripts/a/util.mjs', 'a\n');
    writeFile(dir, 'scripts/b/util.mjs', 'b\n');
    const applied = applyDiscoveredTools(ctx);
    assert.equal(applied.registered.length, 1);
    assert.equal(applied.skipped.length, 1);
    assert.equal(applied.skipped[0].reason, 'name-conflict');
    assert.equal(listTools(ctx).tools.length, 1);
  });
});

test('remove previews then applies by id or name', () => {
  withProject('tools-remove', (dir, ctx) => {
    writeFile(dir, 'scripts/x.mjs', 'x\n');
    const { tool } = applyRegisterTool(ctx,
      { name: 'x', purpose: 'p', entry: 'scripts/x.mjs' });
    const preview = prepareRemoveTool(ctx, 'x');
    assert.equal(preview.tool.id, tool.id);
    assert.equal(listTools(ctx).tools.length, 1); // preview wrote nothing
    const removed = applyRemoveTool(ctx, tool.id);
    assert.equal(removed.removed, true);
    assert.deepEqual(listTools(ctx).tools, []);
    assert.throws(() => showTool(ctx, 'x'), (e) => e.code === 'TOOL_NOT_FOUND');
    assert.throws(() => applyRemoveTool(ctx, 'x'),
      (e) => e.code === 'TOOL_NOT_FOUND');
  });
});

test('store validation fails closed on unknown keys, bad hashes and duplicates', () => {
  const record = {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'x',
    purpose: 'p',
    entry: 'scripts/x.mjs',
    sha256: 'a'.repeat(64),
    language: 'javascript',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  assert.equal(validateToolRecord({ ...record }).name, 'x');
  for (const bad of [
    { ...record, extra: true },
    { ...record, sha256: 'not-a-hash' },
    { ...record, name: 'Bad Name' },
    { ...record, entry: '../escape.mjs' },
    { ...record, language: 'python' },
    { ...record, updatedAt: '2025-01-01T00:00:00.000Z' },
  ]) {
    assert.throws(() => validateToolRecord(bad),
      (e) => e.code === 'TOOLS_STORE_MALFORMED');
  }
  const store = { schemaVersion: 1, tools: [record] };
  assert.equal(validateToolsStore(store).tools.length, 1);
  assert.throws(() => validateToolsStore({ ...store, schemaVersion: 2 }),
    (e) => e.code === 'TOOLS_STORE_MALFORMED');
  assert.throws(() => validateToolsStore({ ...store, extra: 1 }),
    (e) => e.code === 'TOOLS_STORE_MALFORMED');
  assert.throws(() => validateToolsStore({ schemaVersion: 1,
    tools: [record, { ...record }] }),
  (e) => e.code === 'TOOLS_STORE_MALFORMED');
  assert.throws(() => validateToolsStore({ schemaVersion: 1,
    tools: Array.from({ length: MAX_TOOLS + 1 }, (_, i) => ({
      ...record, id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      name: `t${i}`,
    })) }),
  (e) => e.code === 'TOOLS_STORE_MALFORMED');
});

test('the store path follows configDir and a malformed store is a typed error', () => {
  withProject('tools-malformed', (dir, ctx) => {
    assert.equal(toolsRegistryRel(ctx), STORE);
    writeFile(dir, STORE, '{not json');
    assert.throws(() => listTools(ctx),
      (e) => e.code === 'TOOLS_STORE_MALFORMED');
    writeFile(dir, STORE, JSON.stringify({ schemaVersion: 1, tools: [{}] }));
    assert.throws(() => listTools(ctx),
      (e) => e.code === 'TOOLS_STORE_MALFORMED');
  });
});

test('tool names derive from the entry basename as slugs', () => {
  assert.equal(toolNameFromEntry('scripts/Count-Tests.mjs'), 'count-tests');
  assert.equal(toolNameFromEntry('a/b/my_tool.py'), 'my_tool');
  assert.equal(toolNameFromEntry('scripts/.hidden.sh'), 'hidden');
  assert.equal(toolNameFromEntry('scripts/@@@.mjs'), 'tool');
});

// --- CLI -------------------------------------------------------------------

function cliJSON(io) {
  return JSON.parse(io.out.stdout.join(''));
}

test('CLI: list/register/show/remove with preview vs apply', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    writeFile(dir, 'scripts/hello.mjs', 'hi\n');
    let io = fakeIO();
    assert.equal(await run(['tools', 'list', '--project', dir], io), 0);
    assert.deepEqual(cliJSON(io).tools, []);
    io = fakeIO();
    assert.equal(await run(['tools', 'register', '--project', dir,
      '--entry', 'scripts/hello.mjs', '--name', 'hello',
      '--purpose', 'smoke'], io), 0);
    const preview = cliJSON(io);
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.applied, false);
    assert.equal(fs.existsSync(storeAbs(dir)), false);
    io = fakeIO();
    assert.equal(await run(['tools', 'register', '--project', dir,
      '--entry', 'scripts/hello.mjs', '--name', 'hello',
      '--purpose', 'smoke', '--apply'], io), 0);
    const applied = cliJSON(io);
    assert.equal(applied.mode, 'applied');
    assert.equal(applied.added, true);
    io = fakeIO();
    assert.equal(await run(['tools', 'show', 'hello', '--project', dir], io), 0);
    assert.equal(cliJSON(io).tool.name, 'hello');
    io = fakeIO();
    assert.equal(await run(['tools', 'remove', 'hello', '--project', dir], io), 0);
    assert.equal(cliJSON(io).mode, 'dry-run');
    assert.equal(listTools(ctx).tools.length, 1);
    io = fakeIO();
    assert.equal(await run(['tools', 'remove', 'hello', '--project', dir,
      '--apply'], io), 0);
    assert.equal(cliJSON(io).removed, true);
    io = fakeIO();
    assert.equal(await run(['tools', 'list', '--project', dir], io), 0);
    assert.deepEqual(cliJSON(io).tools, []);
  } finally { cleanup(dir); }
});

test('CLI: discover preview then apply', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    writeFile(dir, `${ctx.config.paths.scratch}/scripts/task.sh`, 'echo hi\n');
    let io = fakeIO();
    assert.equal(await run(['tools', 'discover', '--project', dir], io), 0);
    const preview = cliJSON(io);
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.unregistered.length, 1);
    assert.equal(fs.existsSync(storeAbs(dir)), false);
    io = fakeIO();
    assert.equal(await run(['tools', 'discover', '--project', dir,
      '--apply'], io), 0);
    assert.equal(cliJSON(io).registered.length, 1);
    io = fakeIO();
    assert.equal(await run(['tools', 'list', '--project', dir], io), 0);
    assert.equal(cliJSON(io).tools[0].name, 'task');
  } finally { cleanup(dir); }
});

test('CLI: usage errors stay typed and preview writes nothing', async () => {
  const { dir } = bootstrappedMiniCtx();
  try {
    let io = fakeIO();
    assert.equal(await run(['tools', 'register', '--project', dir], io), 2);
    assert.match(io.out.stderr.join(''), /--entry is required/);
    io = fakeIO();
    assert.equal(await run(['tools', 'bogus', '--project', dir], io), 2);
    assert.match(io.out.stderr.join(''), /INVALID_ARGS/);
    io = fakeIO();
    assert.equal(await run(['tools', 'remove', '--project', dir], io), 2);
    io = fakeIO();
    assert.equal(await run(['tools', 'register', '--project', dir,
      '--entry', 'scripts/nope.mjs', '--name', 'nope',
      '--purpose', 'p'], io), 1);
    assert.match(io.out.stderr.join(''), /TOOL_ENTRY_NOT_FOUND/);
    assert.equal(fs.existsSync(storeAbs(dir)), false);
  } finally { cleanup(dir); }
});

// --- MCP -------------------------------------------------------------------

async function mcpTools(dir, options) {
  const { z } = await import('zod');
  const { createMCPTools } = await import('../src/mcp/server.mjs');
  const { resolveContext } = await import('../src/core/context.mjs');
  const ctx = resolveContext({ project: dir });
  return {
    ctx,
    tools: new Map(createMCPTools(ctx, z, options).map((t) => [t.name, t])),
  };
}

const payload = (res) => JSON.parse(res.content[0].text);

test('MCP: full profile exposes the five tools_registry tools', async () => {
  const { dir } = bootstrappedMiniCtx();
  try {
    const { tools } = await mcpTools(dir, { profile: 'full' });
    for (const name of ['scopegrain_tools_list', 'scopegrain_tools_show',
      'scopegrain_tools_register', 'scopegrain_tools_remove',
      'scopegrain_tools_discover']) {
      assert.ok(tools.has(name), `missing ${name}`);
    }
    const core = await mcpTools(dir, { profile: 'core' });
    assert.ok(!core.tools.has('scopegrain_tools_register'));
  } finally { cleanup(dir); }
});

test('MCP: register/list/show/remove round-trip through handlers', async () => {
  const { dir } = bootstrappedMiniCtx();
  try {
    writeFile(dir, 'scripts/mcp-helper.mjs', 'export default 1\n');
    const { tools } = await mcpTools(dir, { profile: 'full' });
    const registered = await tools.get('scopegrain_tools_register')
      .handler({ name: 'mcp-helper', purpose: 'mcp smoke',
        entry: 'scripts/mcp-helper.mjs', apply: true });
    assert.notEqual(registered.isError, true, registered.content[0].text);
    assert.equal(payload(registered).tool.sha256, sha256('export default 1\n'));
    const listed = payload(await tools.get('scopegrain_tools_list')
      .handler({}));
    assert.deepEqual(listed.tools.map((t) => t.name), ['mcp-helper']);
    const shown = payload(await tools.get('scopegrain_tools_show')
      .handler({ idOrName: 'mcp-helper' }));
    assert.equal(shown.entryStatus.changed, false);
    const removed = payload(await tools.get('scopegrain_tools_remove')
      .handler({ idOrName: 'mcp-helper', apply: true }));
    assert.equal(removed.removed, true);
  } finally { cleanup(dir); }
});

test('MCP: allowWrite false blocks register/remove but keeps discover', async () => {
  const { dir } = bootstrappedMiniCtx();
  try {
    writeFile(dir, 'scripts/locked.mjs', 'x\n');
    const { tools } = await mcpTools(dir,
      { profile: 'full', allowWrite: false });
    for (const [name, args] of [
      ['scopegrain_tools_register',
        { name: 'locked', purpose: 'p', entry: 'scripts/locked.mjs',
          apply: true }],
      ['scopegrain_tools_remove', { idOrName: 'locked', apply: true }],
    ]) {
      const res = await tools.get(name).handler(args);
      assert.equal(res.isError, true, name);
      assert.match(res.content[0].text, /WRITE_DISABLED/, name);
    }
    assert.equal(fs.existsSync(storeAbs(dir)), false);
    const discovered = await tools.get('scopegrain_tools_discover')
      .handler({});
    assert.notEqual(discovered.isError, true);
    assert.equal(payload(discovered).unregistered.length, 1);
  } finally { cleanup(dir); }
});
