// SPDX-License-Identifier: Apache-2.0
// Inbox flow (plan daily-flow f1-inbox-notes): a capture and a free-form note
// are stored, listed and found by text search -- the "save an idea, look it up
// later" path, exercised end to end over the real CLI surface.
import test from 'node:test';
import assert from 'node:assert/strict';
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

function fixture() {
  const dir = makeTempDir('inbox-flow');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(dir, [prepared.file]);
  const [a] = prepared.workspace.areas.map((area) => area.id);
  return { dir, a };
}

async function call(args) {
  const io = fakeIO();
  const code = await run(args, io);
  return {
    code,
    output: code === 0 ? JSON.parse(io.out.stdout.at(-1))
      : JSON.parse(io.out.stderr.at(-1)).error,
  };
}

test('inbox: capture and note are stored, listed and found by search', async () => {
  const f = fixture();
  try {
    const capFile = path.join(f.dir, 'capture.json');
    fs.writeFileSync(capFile, JSON.stringify({
      category: 'decision', title: 'Investigar benchmarks de continuidad',
      summary: 'Tema guardado en el inbox', areaIds: [f.a],
      basis: 'declared', subjectId: null, supersedes: null,
    }));
    const cap = await call(['capture', 'create', '--project', f.dir,
      '--input', capFile, '--apply']);
    assert.equal(cap.code, 0, JSON.stringify(cap.output));
    assert.equal(cap.output.mode, 'applied');
    assert.match(cap.output.record.id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

    const noteFile = path.join(f.dir, 'note.json');
    fs.writeFileSync(noteFile, JSON.stringify({
      title: 'Idea suelta', body: 'Probar el indice de tareas a 20k',
      areaIds: [f.a], tags: ['inbox'],
    }));
    const note = await call(['note', 'create', '--project', f.dir,
      '--input', noteFile, '--apply']);
    assert.equal(note.code, 0, JSON.stringify(note.output));
    const noteId = note.output.record.id;

    const listed = await call(['note', 'list', '--project', f.dir]);
    assert.equal(listed.code, 0);
    assert.deepEqual(listed.output.notes.map((n) => n.record.id), [noteId]);

    const found = await call(['note', 'search', 'indice', '--project', f.dir]);
    assert.equal(found.code, 0);
    assert.deepEqual(found.output.notes.map((n) => n.record.id), [noteId],
      'search matches the note body');

    const miss = await call(['note', 'search', 'zzz-no-existe', '--project', f.dir]);
    assert.equal(miss.code, 0);
    assert.deepEqual(miss.output.notes, []);
  } finally { cleanup(f.dir); }
});
