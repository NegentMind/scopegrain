// SPDX-License-Identifier: Apache-2.0
// CLI task list pagination (audit R-3): opt-in --limit/--cursor slices the
// same stable listing; without flags the response is byte-compatible with
// the pre-pagination shape. Edge behavior is pinned: empty registry, cursor
// at the end, cursor past the end and unusable cursors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../src/cli.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { createTask } from '../src/core/tasks.mjs';
import {
  VALID_ANSWERS, cleanup, fakeIO, makeTempDir, writeJson,
} from './helpers.mjs';

const lastJson = (io) => JSON.parse(io.out.stdout[io.out.stdout.length - 1]);

function fixture(count = 5) {
  const dir = makeTempDir('task-list-page');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir });
  for (let i = 0; i < count; i++) {
    createTask(ctx, {
      title: `Page task ${i}`, contract: 'C', authorContext: 'a',
      scope: ['src/x'],
    });
  }
  return dir;
}

const runList = async (dir, extra = []) => {
  const io = fakeIO();
  const code = await run(['task', 'list', '--project', dir, ...extra], io);
  return { code, io, out: code === 0 ? lastJson(io) : null };
};

test('task list is unchanged without flags and pages with --limit/--cursor', async () => {
  const dir = fixture();
  try {
    const full = await runList(dir);
    assert.equal(full.code, 0);
    const all = full.out;
    assert.equal(all.tasks.length, 5);
    assert.equal(all.nextCursor, undefined);
    assert.equal(all.total, undefined);
    assert.deepEqual(all.malformed, []);

    const first = await runList(dir, ['--limit', '2']);
    const p1 = first.out;
    assert.equal(p1.tasks.length, 2);
    assert.equal(p1.total, 5);
    assert.equal(p1.returned, 2);
    assert.equal(p1.nextCursor, '2');

    const second = await runList(dir, ['--limit', '2', '--cursor', p1.nextCursor]);
    const p2 = second.out;
    assert.equal(p2.tasks.length, 2);
    assert.equal(p2.nextCursor, '4');
    assert.equal(p2.tasks[0].id, all.tasks[2].id);

    const last = await runList(dir, ['--limit', '2', '--cursor', '4']);
    assert.equal(last.out.tasks.length, 1);
    assert.equal(last.out.nextCursor, null);
  } finally { cleanup(dir); }
});

test('pagination edges: empty registry, cursor at end, cursor past end', async () => {
  const empty = fixture(0);
  try {
    const out = (await runList(empty, ['--limit', '10'])).out;
    assert.deepEqual(out.tasks, []);
    assert.equal(out.total, 0);
    assert.equal(out.nextCursor, null);
  } finally { cleanup(empty); }
  const dir = fixture();
  try {
    // Exactly at the end: a legitimate empty final page, not an error.
    const atEnd = (await runList(dir, ['--cursor', '5'])).out;
    assert.deepEqual(atEnd.tasks, []);
    assert.equal(atEnd.total, 5);
    assert.equal(atEnd.nextCursor, null);
    // Past the end (e.g. a stale cursor after deletions): empty, no wrap,
    // no earlier items resurrected.
    const past = (await runList(dir, ['--cursor', '99'])).out;
    assert.deepEqual(past.tasks, []);
    assert.equal(past.total, 5);
    assert.equal(past.nextCursor, null);
  } finally { cleanup(dir); }
});

test('pagination rejects cursors that cannot be a safe offset', async () => {
  const dir = fixture(1);
  try {
    for (const cursor of ['x', '-1', '1.5', '9007199254740993',
      '99999999999999999999']) {
      const { code, io } = await runList(dir, ['--cursor', cursor]);
      assert.equal(code, 2, `cursor ${cursor} must fail closed`);
      assert.equal(JSON.parse(io.out.stderr[0]).error.code, 'INVALID_ARGS');
    }
    const badLimit = await runList(dir, ['--limit', '0']);
    assert.equal(badLimit.code, 2);
    assert.equal(
      JSON.parse(badLimit.io.out.stderr[0]).error.code, 'INVALID_ARGS');
  } finally { cleanup(dir); }
});
