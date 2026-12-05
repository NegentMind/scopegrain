// SPDX-License-Identifier: Apache-2.0
// Save point integration: the session-start context packet surfaces the
// journaled tip (or a degrading error marker, never an abort), and the
// savepoint save/show CLI verbs write and read the same chain.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { assembleContextPacket } from '../src/core/context-packet.mjs';
import { savepointRel, saveSavepoint } from '../src/core/savepoints.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  bootstrappedMiniCtx, cleanup, fakeIO, writeJson,
} from './helpers.mjs';

function fixture() {
  const { dir, ctx } = bootstrappedMiniCtx();
  const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
  applyPlan(dir, [ws.file]);
  const areaIds = ws.workspace.areas.map((area) => area.id);
  const bound = bindWorkspace(ctx, { areaIds });
  const task = createTask(ctx, {
    title: 'Packet task', contract: 'C', authorContext: 'fixture', scope: [],
  });
  return { dir, ctx, bound, task };
}

const INPUT = {
  hypotheses: ['hipotesis abierta'],
  pendingDecisions: ['decision pendiente'],
  nextStep: 'proximo paso concreto',
};

test('packet: absent save point surfaces as null, never an error', async () => {
  const f = fixture();
  try {
    const packet = await assembleContextPacket(f.ctx, { noVantadb: true });
    assert.equal(packet.savepoint, null);
  } finally { cleanup(f.dir); }
});

test('packet: saved tip surfaces with full working-state fields', async () => {
  const f = fixture();
  try {
    const saved = saveSavepoint(f.ctx, { ...INPUT, activeTask: f.task.id });
    const packet = await assembleContextPacket(f.ctx, { noVantadb: true });
    const sp = packet.savepoint;
    assert.equal(sp.id, saved.savepoint.id);
    assert.equal(sp.revision, 1);
    assert.equal(sp.activeTask, f.task.id);
    assert.deepEqual(sp.hypotheses, INPUT.hypotheses);
    assert.deepEqual(sp.pendingDecisions, INPUT.pendingDecisions);
    assert.equal(sp.nextStep, INPUT.nextStep);
    assert.equal(typeof sp.updatedAt, 'string');

    // A supersede is what the NEXT session start sees — the whole point.
    saveSavepoint(f.ctx, { ...INPUT, nextStep: 'paso corregido' });
    const second = await assembleContextPacket(f.ctx, { noVantadb: true });
    assert.equal(second.savepoint.revision, 2);
    assert.equal(second.savepoint.nextStep, 'paso corregido');
  } finally { cleanup(f.dir); }
});

test('packet: tampered tip degrades to an error marker, never aborts', async () => {
  const f = fixture();
  try {
    const saved = saveSavepoint(f.ctx, INPUT);
    const rel = savepointRel(f.ctx);
    fs.writeFileSync(path.join(f.dir, ...rel.split('/')),
      JSON.stringify({ ...saved.savepoint, nextStep: 'injected' }, null, 2)
        + '\n');
    const packet = await assembleContextPacket(f.ctx, { noVantadb: true });
    assert.equal(packet.savepoint.error.code, 'SAVEPOINT_MALFORMED');
    // The rest of the packet still assembled.
    assert.ok(packet.tasks);
    assert.equal(typeof packet.generatedAt, 'string');
  } finally { cleanup(f.dir); }
});

test('packet: explain layer registers savepoint provenance', async () => {
  const f = fixture();
  try {
    const out = await assembleContextPacket(f.ctx,
      { noVantadb: true, explain: true });
    const section = out.explain.sections.savepoint;
    assert.ok(section, 'savepoint section registered');
    assert.notEqual(section.basis, 'section without registered provenance');
    assert.ok(section.notes.some((n) => n.includes('no save point')));
    saveSavepoint(f.ctx, INPUT);
    const after = await assembleContextPacket(f.ctx,
      { noVantadb: true, explain: true });
    assert.ok(after.explain.sections.savepoint.notes.some(
      (n) => n.includes('revision 1')));
  } finally { cleanup(f.dir); }
});

test('cli: savepoint save is dry-run first and --apply writes the chain', async () => {
  const f = fixture();
  try {
    const inputFile = writeJson(f.dir, 'input-savepoint.json',
      { ...INPUT, activeTask: f.task.id });
    const io = fakeIO();
    const dryCode = await run(['savepoint', 'save', '--project', f.dir,
      '--input', inputFile], io);
    assert.equal(dryCode, 0);
    const dry = JSON.parse(io.out.stdout.join(''));
    assert.equal(dry.mode, 'dry-run');
    assert.equal(dry.applied, false);
    assert.equal(dry.supersedes, null);
    assert.equal(dry.prospective.revision, 1);
    // Dry-run wrote nothing.
    const rel = savepointRel(f.ctx);
    assert.equal(fs.existsSync(path.join(f.dir, ...rel.split('/'))), false);

    const io2 = fakeIO();
    const applyCode = await run(['savepoint', 'save', '--project', f.dir,
      '--input', inputFile, '--apply'], io2);
    assert.equal(applyCode, 0);
    const applied = JSON.parse(io2.out.stdout.join(''));
    assert.equal(applied.mode, 'applied');
    assert.equal(applied.applied, true);
    assert.equal(applied.savepoint.revision, 1);
    assert.equal(applied.savepoint.activeTask, f.task.id);
    assert.ok(fs.existsSync(path.join(f.dir, ...rel.split('/'))));

    // Supersede through the CLI: dry-run reports the revision it replaces.
    const io3 = fakeIO();
    await run(['savepoint', 'save', '--project', f.dir,
      '--input', inputFile], io3);
    const dry2 = JSON.parse(io3.out.stdout.join(''));
    assert.equal(dry2.supersedes, 1);
    assert.equal(dry2.prospective.revision, 2);
  } finally { cleanup(f.dir); }
});

test('cli: savepoint show reads the verified tip or null', async () => {
  const f = fixture();
  try {
    const io = fakeIO();
    const code = await run(['savepoint', 'show', '--project', f.dir], io);
    assert.equal(code, 0);
    assert.equal(JSON.parse(io.out.stdout.join('')).savepoint, null);

    saveSavepoint(f.ctx, INPUT);
    const io2 = fakeIO();
    await run(['savepoint', 'show', '--project', f.dir], io2);
    const shown = JSON.parse(io2.out.stdout.join('')).savepoint;
    assert.equal(shown.revision, 1);
    assert.equal(shown.nextStep, INPUT.nextStep);
  } finally { cleanup(f.dir); }
});

test('cli: invalid input fails with a structured error and writes nothing', async () => {
  const f = fixture();
  try {
    const badFile = writeJson(f.dir, 'input-bad.json', { hypotheses: [] });
    const io = fakeIO();
    const code = await run(['savepoint', 'save', '--project', f.dir,
      '--input', badFile, '--apply'], io);
    assert.equal(code, 1);
    const payload = JSON.parse(io.out.stderr.join(''));
    assert.equal(payload.error.code, 'INVALID_VALUE');
    const rel = savepointRel(f.ctx);
    assert.equal(fs.existsSync(path.join(f.dir, ...rel.split('/'))), false);
  } finally { cleanup(f.dir); }
});
