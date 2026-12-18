// SPDX-License-Identifier: Apache-2.0
// CLI task list pagination (audit R-3): opt-in --limit/--cursor slices the
// same stable listing; without flags the response is byte-compatible with
// the pre-pagination shape.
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

function fixture() {
  const dir = makeTempDir('task-list-page');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir });
  for (let i = 0; i < 5; i++) {
    createTask(ctx, {
      title: `Page task ${i}`, contract: 'C', authorContext: 'a',
      scope: ['src/x'],
    });
  }
  return dir;
}

test('task list is unchanged without flags and pages with --limit/--cursor', async () => {
  const dir = fixture();
  try {
    const full = fakeIO();
    assert.equal(await run(['task', 'list', '--project', dir], full), 0);
    const all = lastJson(full);
    assert.equal(all.tasks.length, 5);
    assert.equal(all.nextCursor, undefined);
    assert.equal(all.total, undefined);
    assert.deepEqual(all.malformed, []);

    const first = fakeIO();
    assert.equal(await run(
      ['task', 'list', '--project', dir, '--limit', '2'], first), 0);
    const p1 = lastJson(first);
    assert.equal(p1.tasks.length, 2);
    assert.equal(p1.total, 5);
    assert.equal(p1.returned, 2);
    assert.equal(p1.nextCursor, '2');

    const second = fakeIO();
    assert.equal(await run(['task', 'list', '--project', dir,
      '--limit', '2', '--cursor', p1.nextCursor], second), 0);
    const p2 = lastJson(second);
    assert.equal(p2.tasks.length, 2);
    assert.equal(p2.nextCursor, '4');
    assert.equal(p2.tasks[0].id, all.tasks[2].id);

    const last = fakeIO();
    assert.equal(await run(['task', 'list', '--project', dir,
      '--limit', '2', '--cursor', '4'], last), 0);
    assert.equal(lastJson(last).tasks.length, 1);
    assert.equal(lastJson(last).nextCursor, null);

    const bad = fakeIO();
    assert.equal(await run(
      ['task', 'list', '--project', dir, '--cursor', 'x'], bad), 2);
    assert.equal(JSON.parse(bad.out.stderr[0]).error.code, 'INVALID_ARGS');
  } finally { cleanup(dir); }
});
