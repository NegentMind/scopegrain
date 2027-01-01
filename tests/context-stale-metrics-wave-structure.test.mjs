// SPDX-License-Identifier: Apache-2.0
// Stale-index compaction for the context packet structure section: when the
// stat-only fingerprint check proves the stored structure index stale, the
// packet keeps fingerprint/counts/state + recommendedCommand and omits the
// (untrustworthy and large) relevant file rows instead of dumping them.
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

function sectionSize(packet) {
  const bytes = Buffer.byteLength(JSON.stringify(packet.structure), 'utf8');
  return { bytes, estTok: Math.ceil(bytes / 4) };
}

test('stale structure section is compacted with counts and refresh command, fresh keeps the slice', async () => {
  const { dir, ctx } = withWorkspace();
  try {
    const files = 80;
    for (let i = 0; i < files; i += 1) {
      writeFile(dir, `src/x/f${String(i).padStart(3, '0')}.mjs`,
        `export const v${i} = ${i};\n`);
    }
    writeFile(dir, 'src/y/other.mjs', 'export const y = 1;\n');
    writeStructureIndex(ctx, scanStructure(dir));
    const task = createTask(ctx, {
      title: 'Scoped', contract: 'C', authorContext: 'a', scope: ['src/x'],
    });
    setActiveTask(ctx, task.id);

    const fresh = await assembleContextPacket(ctx, {
      structureDebounceMs: 0,
    });
    assert.equal(fresh.structure.stale, false);
    assert.equal(fresh.structure.relevant.matched, files);
    assert.equal(fresh.structure.relevant.files.length, files);
    assert.equal(fresh.structure.relevant.filesOmitted, undefined);
    assert.equal(fresh.structure.recommendedCommand, null);
    const freshSize = sectionSize(fresh);
    assert.ok(freshSize.bytes > 2000, `fresh slice should be large: ${freshSize.bytes}`);

    // Touch a scoped file so the stat-only fingerprint marks the index stale.
    writeFile(dir, 'src/x/f000.mjs', 'export const v0 = 999;\n');
    const stale = await assembleContextPacket(ctx, {
      structureDebounceMs: 0,
    });
    assert.equal(stale.structure.stale, true);
    assert.equal(stale.structure.indexed, true);
    assert.match(stale.structure.recommendedCommand,
      /structure refresh --project \. --apply/u);
    assert.ok(stale.structure.fingerprint.stored);
    assert.ok(stale.structure.fingerprint.actual);
    assert.notEqual(stale.structure.fingerprint.stored,
      stale.structure.fingerprint.actual);
    assert.equal(stale.structure.summary.files, files + 1);
    const rel = stale.structure.relevant;
    assert.ok(rel, 'relevant counts still present');
    assert.equal(rel.activeTaskId, task.id);
    assert.equal(rel.matched, files);
    assert.equal(rel.total, files + 1);
    assert.deepEqual(rel.files, []);
    assert.equal(rel.filesOmitted, true);
    assert.equal(rel.filesOmittedReason, 'structure-index-stale');
    assert.ok(stale.warnings.some((w) => w.includes('structure index stale')
      && w.includes('structure refresh --project . --apply')));
    const staleSize = sectionSize(stale);
    assert.ok(staleSize.bytes < 1500,
      `stale section must stay compact: ${staleSize.bytes}`);
    assert.ok(staleSize.bytes * 4 < freshSize.bytes,
      `stale ${staleSize.bytes} should be far smaller than fresh ${freshSize.bytes}`);
  } finally { cleanup(dir); }
});

test('unchecked stored view (--no-structure) keeps the existing slice shape', async () => {
  const { dir, ctx } = withWorkspace();
  try {
    writeFile(dir, 'src/x/a.mjs', 'export const a = 1;\n');
    writeFile(dir, 'src/x/b.mjs', 'export const b = 2;\n');
    writeStructureIndex(ctx, scanStructure(dir));
    const task = createTask(ctx, {
      title: 'Scoped', contract: 'C', authorContext: 'a', scope: ['src/x'],
    });
    setActiveTask(ctx, task.id);

    // --no-structure = unchecked stored view (stale:null): existing slice shape.
    const storedView = await assembleContextPacket(ctx, { noStructure: true });
    assert.equal(storedView.structure.stale, null);
    assert.equal(storedView.structure.checked, false);
    assert.equal(storedView.structure.relevant.files.length, 2);
  } finally { cleanup(dir); }
});

test('stale structure status without active task stays status-only', async () => {
  const { dir, ctx } = withWorkspace();
  try {
    writeFile(dir, 'src/x/a.mjs', 'export const a = 1;\n');
    writeStructureIndex(ctx, scanStructure(dir));
    writeFile(dir, 'src/x/a.mjs', 'export const a = 22;\n');
    const packet = await assembleContextPacket(ctx, {
      structureDebounceMs: 0,
    });
    assert.equal(packet.activeTask, null);
    assert.equal(packet.structure.stale, true);
    assert.equal(packet.structure.relevant, undefined);
    assert.match(packet.structure.recommendedCommand,
      /structure refresh --project \. --apply/u);
  } finally { cleanup(dir); }
});
