// SPDX-License-Identifier: Apache-2.0
// Windows transient rename failures: an atomic rewrite can hit EPERM/EBUSY/
// EACCES while a scanner or backup agent holds the destination. The helper
// retries briefly and propagates everything else unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renameSyncWithRetry } from '../src/core/fsx.mjs';

function withRename(impl, fn) {
  const original = fs.renameSync;
  fs.renameSync = impl;
  try { return fn(); } finally { fs.renameSync = original; }
}

test('transient Windows rename errors are retried until the move succeeds', () => {
  let calls = 0;
  withRename((from, to) => {
    calls += 1;
    if (calls <= 2) {
      throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    }
    assert.equal(from, 'a.tmp');
    assert.equal(to, 'a.json');
  }, () => {
    renameSyncWithRetry('a.tmp', 'a.json');
  });
  assert.equal(calls, 3);
});

test('EBUSY and EACCES are treated as transient too', () => {
  for (const code of ['EBUSY', 'EACCES']) {
    let calls = 0;
    withRename(() => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error(code), { code });
    }, () => renameSyncWithRetry('b.tmp', 'b.json'));
    assert.equal(calls, 2, code);
  }
});

test('a non-transient error propagates immediately without retrying', () => {
  let calls = 0;
  assert.throws(() => withRename(() => {
    calls += 1;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }, () => renameSyncWithRetry('c.tmp', 'c.json')), (e) => e.code === 'ENOENT');
  assert.equal(calls, 1);
});

test('the pre-rename hook runs immediately before every attempt', () => {
  const order = [];
  let calls = 0;
  withRename(() => {
    order.push('rename');
    calls += 1;
    if (calls <= 2) {
      throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    }
  }, () => {
    renameSyncWithRetry('e.tmp', 'e.json', 20, (tmp, dest) => {
      order.push('hook');
      assert.equal(tmp, 'e.tmp');
      assert.equal(dest, 'e.json');
    });
  });
  assert.deepEqual(order,
    ['hook', 'rename', 'hook', 'rename', 'hook', 'rename']);
});

test('a throwing pre-rename hook aborts before any rename attempt', () => {
  let calls = 0;
  const blocked = Object.assign(new Error('blocked'), { code: 'SYMLINK_REJECTED' });
  assert.throws(() => withRename(() => {
    calls += 1;
  }, () => renameSyncWithRetry('f.tmp', 'f.json', 20, () => { throw blocked; })),
    (e) => e === blocked);
  assert.equal(calls, 0);
});

test('the retry budget is bounded and the last error surfaces unchanged', () => {
  let calls = 0;
  assert.throws(() => withRename(() => {
    calls += 1;
    throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
  }, () => renameSyncWithRetry('d.tmp', 'd.json', 3)), (e) => e.code === 'EPERM');
  assert.equal(calls, 3);
});
