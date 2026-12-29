// SPDX-License-Identifier: Apache-2.0
// Structure slice in the context packet: with an active task, only the
// indexed files under its declared scope are carried; without one, the
// structure section keeps its default shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assembleContextPacket } from '../src/core/context-packet.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { setActiveTask } from '../src/core/active.mjs';
import { scanStructure, writeStructureIndex }
  from '../src/discovery/structure.mjs';
import { bootstrappedMiniCtx, cleanup, writeFile } from './helpers.mjs';

function withWorkspace() {
  const { dir, ctx } = bootstrappedMiniCtx();
  const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
  applyPlan(dir, [ws.file]);
  return { dir, ctx };
}

test('structure.relevant carries only active-task scope files', async () => {
  const { dir, ctx } = withWorkspace();
  try {
    writeFile(dir, 'src/x/a.mjs', 'export const a = 1;\n');
    writeFile(dir, 'src/y/b.mjs', 'export const b = 1;\n');
    writeStructureIndex(ctx, scanStructure(dir));
    const task = createTask(ctx, {
      title: 'Scoped', contract: 'C', authorContext: 'a', scope: ['src/x'],
    });
    setActiveTask(ctx, task.id);
    const packet = await assembleContextPacket(ctx, { noStructure: true });
    assert.equal(packet.activeTask.id, task.id);
    const rel = packet.structure.relevant;
    assert.ok(rel, 'relevant slice present');
    assert.equal(rel.activeTaskId, task.id);
    assert.deepEqual(rel.scope, ['src/x']);
    const paths = rel.files.map((f) => f.path);
    assert.ok(paths.includes('src/x/a.mjs'), paths.join(','));
    assert.ok(!paths.some((p) => p.startsWith('src/y/')), paths.join(','));
  } finally { cleanup(dir); }
});

test('without an active task the structure section is unchanged', async () => {
  const { dir, ctx } = withWorkspace();
  try {
    const packet = await assembleContextPacket(ctx, { noStructure: true });
    assert.equal(packet.activeTask, null);
    assert.equal(packet.structure.relevant, undefined);
  } finally { cleanup(dir); }
});
