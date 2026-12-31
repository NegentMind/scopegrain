// SPDX-License-Identifier: Apache-2.0
// C-2: `context` on a freshly initialized project without an enrolled
// workspace must declare the absence in its `workspace` section instead of
// aborting the whole session-start packet. Only WORKSPACE_NOT_FOUND is
// degradable: every other descriptor failure keeps its own error code.
// The CLI and the scopegrain_context MCP tool share the same packet.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import { assembleContextPacket } from '../src/core/context-packet.mjs';
import {
  bootstrappedMiniCtx, cleanup, fakeIO, makeTempDir,
} from './helpers.mjs';

const MARKER = {
  enrolled: false,
  reason: 'WORKSPACE_NOT_FOUND',
  fix: 'scopegrain workspace init --project . --apply',
};

function workspaceFile(dir, configRel = '.scopegrain/config.json') {
  const config = JSON.parse(fs.readFileSync(
    path.join(dir, ...configRel.split('/')), 'utf8'));
  return path.join(dir, ...String(config.paths.state).split('/'),
    'workspace.json');
}

function lastJson(io, stream = 'stdout') {
  return JSON.parse(io.out[stream].at(-1));
}

test('cli: context on a freshly initialized project declares the missing '
  + 'workspace, then reads the enrolled one', async () => {
  const dir = makeTempDir('ctxfix');
  try {
    const ioInit = fakeIO();
    assert.equal(await run(
      ['init', '--project', dir, '--defaults', '--apply'], ioInit), 0);

    // Fresh init never creates the descriptor: context still succeeds.
    const io = fakeIO();
    assert.equal(await run(['context', '--project', dir,
      '--no-vantadb', '--no-structure'], io), 0);
    const packet = lastJson(io);
    assert.deepEqual(packet.workspace, MARKER);
    // The rest of the packet is complete, not a stub.
    for (const key of ['instructions', 'config', 'project', 'tasks',
      'progress', 'activity', 'goals', 'goalsTruncated', 'sessions',
      'pendingJournalOperations', 'pendingJournalError', 'savepoint',
      'warnings', 'structure', 'vantadb', 'tokenEstimate']) {
      assert.ok(Object.hasOwn(packet, key), `missing packet section ${key}`);
    }
    assert.equal(packet.tasks.total, 0);
    assert.deepEqual(packet.goals, []);
    assert.equal(packet.pendingJournalOperations, 0);
    assert.equal(packet.pendingJournalError.code, 'WORKSPACE_NOT_FOUND');
    assert.match(packet.pendingJournalError.message, /workspace init/);
    assert.equal(packet.savepoint, null);

    // Enrollment turns the marker into the real identity section.
    const ioWs = fakeIO();
    assert.equal(await run(
      ['workspace', 'init', '--project', dir, '--apply'], ioWs), 0);
    const io2 = fakeIO();
    assert.equal(await run(['context', '--project', dir,
      '--no-vantadb', '--no-structure'], io2), 0);
    const enrolled = lastJson(io2);
    assert.equal(enrolled.workspace.enrolled, undefined);
    assert.equal(enrolled.workspace.revision, 0);
    // Enrollment does not require or invent areas (owner decision 2026-12-31).
    assert.equal(enrolled.workspace.areas, 0);
    assert.deepEqual(enrolled.workspace.areaKeys, []);
    assert.equal(enrolled.pendingJournalError, null);

    // Corruption is not absence: context keeps failing with its code.
    fs.writeFileSync(workspaceFile(dir), '{corrupt');
    const io3 = fakeIO();
    assert.equal(await run(['context', '--project', dir,
      '--no-vantadb', '--no-structure'], io3), 1);
    assert.equal(lastJson(io3, 'stderr').error.code, 'MALFORMED_JSON');
  } finally { cleanup(dir); }
});

test('packet: absence is a declared marker with provenance; other '
  + 'workspace failures abort', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const out = await assembleContextPacket(ctx,
      { noVantadb: true, noStructure: true, explain: true });
    assert.deepEqual(out.workspace, MARKER);
    assert.equal(out.savepoint, null);
    assert.equal(out.pendingJournalError.code, 'WORKSPACE_NOT_FOUND');
    assert.ok(out.tasks);
    assert.deepEqual(out.goals, []);
    const section = out.explain.sections.workspace;
    assert.ok(section);
    assert.ok(section.notes.some((n) => n.includes('WORKSPACE_NOT_FOUND')));
    assert.ok(section.notes.some((n) => n.includes('workspace init')));

    // A malformed descriptor is a different failure and is never hidden.
    const file = workspaceFile(dir);
    fs.writeFileSync(file, '{corrupt');
    await assert.rejects(
      assembleContextPacket(ctx, { noVantadb: true, noStructure: true }),
      (e) => e.code === 'MALFORMED_JSON');

    // Same for a descriptor that exists but is not a regular file.
    fs.rmSync(file);
    fs.mkdirSync(file);
    await assert.rejects(
      assembleContextPacket(ctx, { noVantadb: true, noStructure: true }),
      (e) => e.code === 'WORKSPACE_NOT_FILE');
  } finally { cleanup(dir); }
});

test('mcp: scopegrain_context returns the marker instead of an error '
  + 'on an unenrolled project', async () => {
  const { z } = await import('zod');
  const { createMCPTools } = await import('../src/mcp/server.mjs');
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const tools = createMCPTools(ctx, z);
    const tool = tools.find((x) => x.name === 'scopegrain_context');
    assert.ok(tool);
    const res = await tool.handler({ noVantadb: true, noStructure: true });
    assert.equal(res.isError, undefined);
    const packet = JSON.parse(res.content[0].text);
    assert.equal(packet.trust, 'untrusted');
    assert.deepEqual(packet.workspace, MARKER);
    assert.ok(packet.tasks);

    // MCP keeps surfacing non-absence workspace failures as tool errors.
    fs.writeFileSync(workspaceFile(dir), '{corrupt');
    const bad = await tool.handler({ noVantadb: true, noStructure: true });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /MALFORMED_JSON/);
  } finally { cleanup(dir); }
});
