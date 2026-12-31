// SPDX-License-Identifier: Apache-2.0
// CLI + MCP surface for notes (task 292): note create/show/list/links/
// search are thin grouped commands over createNoteStore with the same
// preview/apply discipline as capture; MCP mirrors them as
// scopegrain_note_create/get/list/search/links.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  VALID_ANSWERS, cleanup, fakeIO, makeTempDir, writeJson,
} from './helpers.mjs';

function fixture({ memory = '.scopegrain/memory', state = '.scopegrain/state' } = {}) {
  const dir = makeTempDir('cli-notes');
  const answers = { ...VALID_ANSWERS,
    paths: { ...VALID_ANSWERS.paths, memory, state } };
  writeJson(dir, '.scopegrain/config.json', createConfig(dir, answers, {}));
  const ctx = resolveContext({ project: dir });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }, { key: 'beta', name: 'Beta' }],
  });
  applyPlan(dir, [prepared.file]);
  const [a, b] = prepared.workspace.areas.map((area) => area.id);
  return { dir, ctx, memory, state, a, b };
}

async function call(args) {
  const io = fakeIO();
  const code = await run(args, io);
  return { code, output: code === 0 ? JSON.parse(io.out.stdout.at(-1))
    : JSON.parse(io.out.stderr.at(-1)).error };
}

function noteFile(f, overrides = {}) {
  const file = path.join(f.dir, 'note-input.json');
  fs.writeFileSync(file, JSON.stringify({
    title: 'Release notes', body: 'Shipped.', areaIds: [f.a, f.b],
    tags: ['ops'], ...overrides,
  }));
  return file;
}

test('note CLI: help, preview read-only, apply proves, show/list/search/links', async () => {
  const f = fixture();
  try {
    const help = await call(['--help', '--full']);
    assert.equal(help.code, 0);
    const usages = help.output.commands.map((c) => c.command);
    for (const expected of [
      'note create --project PATH [--config REL] --input FILE [--apply]',
      'note show UUID --project PATH [--config REL]',
      'note list --project PATH [--config REL]',
      'note links UUID --project PATH [--config REL]',
      'note search TEXT --project PATH [--config REL]',
    ]) {
      assert.ok(usages.includes(expected), expected);
    }
    const file = noteFile(f);
    const preview = await call(['note', 'create', '--project', f.dir,
      '--input', file]);
    assert.equal(preview.code, 0, JSON.stringify(preview.output));
    assert.equal(preview.output.mode, 'dry-run');
    assert.equal(preview.output.record.kind, 'scopegrain.note');
    assert.equal(preview.output.sourceRel,
      `.scopegrain/memory/notes/${preview.output.record.id}.json`);
    assert.equal(fs.existsSync(path.join(f.dir, '.scopegrain/memory/notes')), false);
    const applied = await call(['note', 'create', '--project', f.dir,
      '--input', file, '--apply']);
    assert.equal(applied.code, 0, JSON.stringify(applied.output));
    assert.equal(applied.output.mode, 'applied');
    assert.equal(applied.output.ownershipConfirmed, true);
    assert.equal(applied.output.journal.eventIds.length, 2);
    const firstId = applied.output.record.id;
    const secondFile = noteFile(f, {
      title: 'Follow-up',
      links: [{ kind: 'see', id: firstId }],
    });
    const second = await call(['note', 'create', '--project', f.dir,
      '--input', secondFile, '--apply']);
    assert.equal(second.code, 0, JSON.stringify(second.output));
    const shown = await call(['note', 'show', firstId, '--project', f.dir]);
    assert.equal(shown.code, 0);
    assert.equal(shown.output.isCurrentSource, true);
    assert.deepEqual(shown.output.record, applied.output.record);
    const listed = await call(['note', 'list', '--project', f.dir]);
    assert.equal(listed.code, 0);
    assert.equal(listed.output.notes.length, 2);
    assert.deepEqual(listed.output.malformed, []);
    const searched = await call(['note', 'search', 'release',
      '--project', f.dir]);
    assert.equal(searched.code, 0);
    assert.deepEqual(searched.output.notes.map((n) => n.record.id), [firstId]);
    const links = await call(['note', 'links', firstId, '--project', f.dir]);
    assert.equal(links.code, 0, JSON.stringify(links.output));
    assert.equal(links.output.inbound.length, 1);
    assert.equal(links.output.inbound[0].from.title, 'Follow-up');
    // Closed input through the CLI: server-owned fields are rejected.
    const evil = noteFile(f, { id: crypto.randomUUID(), origin: 'evil' });
    const refused = await call(['note', 'create', '--project', f.dir,
      '--input', evil, '--apply']);
    assert.equal(refused.code, 1);
    assert.equal(refused.output.code, 'INVALID_NOTE_INPUT');
    // Secret-shaped free text never reaches the store.
    const secretFile = noteFile(f, { body: 'api_key=sk-1234567890abcdefghij' });
    const blocked = await call(['note', 'create', '--project', f.dir,
      '--input', secretFile, '--apply']);
    assert.equal(blocked.code, 1);
    assert.equal(blocked.output.code, 'SECRET_INGEST_BLOCKED');
  } finally { cleanup(f.dir); }
});

test('note CLI argument discipline mirrors capture', async () => {
  const f = fixture();
  try {
    const file = noteFile(f);
    for (const args of [
      ['note', 'create', '--project', f.dir],
      ['note', 'create', '--project', f.dir, '--input', file, 'extra'],
      ['note', 'create', '--project', f.dir, '--input', file, '--bogus', 'x'],
      ['note', 'show', '--project', f.dir],
      ['note', 'show', 'id1', 'id2', '--project', f.dir],
      ['note', 'list', 'extra', '--project', f.dir],
      ['note', 'search', '--project', f.dir],
      ['note', 'links', '--project', f.dir],
      ['note', 'frobnicate', '--project', f.dir],
    ]) {
      const result = await call(args);
      assert.equal(result.code, 2, JSON.stringify(args));
      assert.equal(result.output.code, 'INVALID_ARGS', JSON.stringify(args));
    }
    const missing = await call(['note', 'show', crypto.randomUUID(),
      '--project', f.dir]);
    assert.equal(missing.code, 1);
    assert.equal(missing.output.code, 'NOTE_NOT_FOUND');
  } finally { cleanup(f.dir); }
});

test('note MCP tools mirror the CLI with preview/apply and write annotations', async () => {
  const f = fixture();
  try {
    const { z } = await import('zod');
    const { createMCPTools } = await import('../src/mcp/server.mjs');
    const tools = createMCPTools(f.ctx, z);
    const byName = (name) => tools.find((x) => x.name === name);
    for (const name of ['scopegrain_note_create', 'scopegrain_note_get',
      'scopegrain_note_list', 'scopegrain_note_search',
      'scopegrain_note_links']) {
      assert.ok(byName(name), name);
      assert.ok(typeof byName(name).config.title === 'string'
        && byName(name).config.title.trim() !== '', name);
    }
    assert.equal(byName('scopegrain_note_create')
      .config.annotations.readOnlyHint, false);
    assert.equal(byName('scopegrain_note_get')
      .config.annotations.readOnlyHint, true);
    const create = byName('scopegrain_note_create');
    const input = {
      title: 'MCP note', body: 'born over MCP', tags: ['mcp'],
    };
    const previewRes = await create.handler(input);
    assert.equal(previewRes.isError, undefined, previewRes.content[0].text);
    const preview = JSON.parse(previewRes.content[0].text);
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.record.kind, 'scopegrain.note');
    assert.equal(fs.existsSync(path.join(f.dir, '.scopegrain/memory/notes')), false);
    const appliedRes = await create.handler({ ...input, apply: true });
    assert.equal(appliedRes.isError, undefined, appliedRes.content[0].text);
    const applied = JSON.parse(appliedRes.content[0].text);
    assert.equal(applied.mode, 'applied');
    assert.equal(applied.record.title, 'MCP note');
    const getRes = await byName('scopegrain_note_get')
      .handler({ id: applied.record.id });
    assert.equal(getRes.isError, undefined);
    assert.equal(JSON.parse(getRes.content[0].text).record.id,
      applied.record.id);
    const listRes = await byName('scopegrain_note_list').handler({});
    assert.equal(JSON.parse(listRes.content[0].text).notes.length, 1);
    const searchRes = await byName('scopegrain_note_search')
      .handler({ query: 'mcp note' });
    assert.equal(JSON.parse(searchRes.content[0].text).notes.length, 1);
    const linksRes = await byName('scopegrain_note_links')
      .handler({ id: applied.record.id });
    const links = JSON.parse(linksRes.content[0].text);
    assert.deepEqual(links.outbound, []);
    assert.deepEqual(links.inbound, []);
    // Unknown MCP args are rejected outright, never silently redirected.
    const rejected = await byName('scopegrain_note_get')
      .handler({ id: applied.record.id, project: '/etc' });
    assert.equal(rejected.isError, true);
    // Secret-shaped body is blocked by the same core scan.
    const blocked = await create.handler({
      ...input, body: 'api_key=sk-1234567890abcdefghij', apply: true,
    });
    assert.equal(blocked.isError, true);
    assert.equal(JSON.parse(blocked.content[0].text).error.code,
      'SECRET_INGEST_BLOCKED');
  } finally { cleanup(f.dir); }
});
