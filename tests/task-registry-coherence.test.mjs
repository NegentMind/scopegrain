// SPDX-License-Identifier: Apache-2.0
// Task registry index coherence: a cached record is never served for changed
// bytes, even when a same-size rewrite is followed by forcing the old mtime
// back (the filesystem-timestamp-granularity hazard). The index signature
// carries ctime/inode in addition to size/mtime, and every Scopegrain writer
// invalidates the entry explicitly.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  createTask, listTasks, taskFilePath,
} from '../src/core/tasks.mjs';
import { updateTaskMeta } from '../src/core/transition.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

const BASE = { title: 'Coherence', contract: 'C', authorContext: 'a',
  scope: ['src/x'] };

test('same-size rewrite with a forced identical mtime is not served stale', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = createTask(ctx, BASE);
    const file = taskFilePath(ctx, task.id);
    // Pin a fixed timestamp FIRST, then prime the index: the cached signature
    // and every later stat share the exact same mtime value (utimes rounds to
    // the filesystem's precision, so comparing against a pre-write stat would
    // differ by rounding, not by the hazard under test).
    const fixed = new Date(2020, 0, 1);
    fs.utimesSync(file, fixed, fixed);
    assert.equal(listTasks(ctx).tasks.find((t) => t.id === task.id).title,
      'Coherence');
    const primed = fs.statSync(file);
    const original = fs.readFileSync(file, 'utf8');
    // Same byte length, different content: swap the title for one of equal
    // length. A size:mtime signature alone cannot see this.
    const rewritten = original.replace('"Coherence"', '"CoherencX"');
    assert.equal(rewritten.length, original.length);
    // Advance ctime past the primed tick before asserting the signature
    // check; same-tick write+utimes can leave ctimeMs unchanged on Windows.
    // Retry bounded instead of a fixed sleep so a coarse clock cannot make
    // this test flake.
    const deadline = Date.now() + 2000;
    let after = fs.statSync(file);
    while (after.ctimeMs === primed.ctimeMs && Date.now() <= deadline) {
      fs.writeFileSync(file, rewritten);
      fs.utimesSync(file, fixed, fixed);
      after = fs.statSync(file);
      if (after.ctimeMs !== primed.ctimeMs) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(after.size, primed.size);
    assert.equal(after.mtimeMs, primed.mtimeMs,
      'the hazard requires an identical mtime');
    assert.notEqual(after.ctimeMs, primed.ctimeMs,
      'could not advance ctime within 2s; the hazard precondition is unmet');
    assert.equal(listTasks(ctx).tasks.find((t) => t.id === task.id).title,
      'CoherencX', 'changed bytes must never be answered from the index');
  } finally { cleanup(dir); }
});

test('a real writer invalidates its entry: meta update is listed immediately', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = createTask(ctx, { ...BASE, priority: 'p1' });
    const file = taskFilePath(ctx, task.id);
    assert.equal(listTasks(ctx).tasks.find((t) => t.id === task.id).priority,
      'p1');
    const st = fs.statSync(file);
    const updated = updateTaskMeta(ctx, {
      id: task.id, expectedRevision: task.revision, set: { priority: 'p2' },
    });
    // Force the pre-write mtime back: invalidation, not the timestamp, is
    // what guarantees the fresh read.
    fs.utimesSync(file, st.atime, st.mtime);
    const listed = listTasks(ctx).tasks.find((t) => t.id === task.id);
    assert.equal(listed.priority, 'p2');
    assert.equal(listed.revision, updated.revision);
  } finally { cleanup(dir); }
});
