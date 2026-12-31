// SPDX-License-Identifier: Apache-2.0
// Named edge checks for src/core/pagination.mjs derived from the clean-room
// regeneration exercise (.scopegrain/reports/2026-12-30-regeneracion-limpia-pagination.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PAGE, paginate } from '../src/core/pagination.mjs';

const INVALID = (e) => e && e.code === 'INVALID_ARGS';

test('pagination limit bounds: positive integer, edge 1 and default 100', () => {
  assert.equal(DEFAULT_PAGE, 100);
  const items = Array.from({ length: 120 }, (_, i) => i);
  for (const limit of [0, -1, 2.5, '3', Number.NaN]) {
    assert.throws(() => paginate(items, { limit }), INVALID,
      `limit ${String(limit)} must fail INVALID_ARGS`);
  }
  assert.equal(paginate(items, { limit: 1 }).page.length, 1);
  assert.equal(paginate(items).page.length, 100);
  assert.equal(paginate(items).nextCursor, '100');
});

test('pagination rejects malformed cursors', () => {
  const items = [1, 2, 3];
  for (const cursor of ['', -1, '+1', '1.5', 'abc', ' 1', 1]) {
    assert.throws(() => paginate(items, { cursor }), INVALID,
      `cursor ${JSON.stringify(cursor)} must fail INVALID_ARGS`);
  }
});

test('pagination rejects cursors past Number.MAX_SAFE_INTEGER', () => {
  const items = [1, 2, 3];
  for (const cursor of ['9007199254740992', '9007199254740993',
    '99999999999999999999']) {
    assert.throws(() => paginate(items, { cursor }), INVALID,
      `cursor ${cursor} must not round into an empty page`);
  }
});

test('pagination cursor at or past the end yields an empty page without resurrection', () => {
  const items = Array.from({ length: 25 }, (_, i) => i);
  const atEnd = paginate(items, { cursor: '25', limit: 100 });
  assert.deepEqual(atEnd.page, []);
  assert.equal(atEnd.nextCursor, null);
  const pastEnd = paginate(items, { cursor: '100', limit: 100 });
  assert.deepEqual(pastEnd.page, []);
  assert.equal(pastEnd.nextCursor, null);
  // The last valid single-item cursor returns the last item, once.
  const last = paginate(items, { cursor: '24', limit: 1 });
  assert.deepEqual(last.page, [24]);
  assert.equal(last.nextCursor, null);
  const onePast = paginate(items, { cursor: '25', limit: 1 });
  assert.deepEqual(onePast.page, []);
  assert.equal(onePast.nextCursor, null);
});

test('pagination exact last page and partial page nextCursor contract', () => {
  const items = Array.from({ length: 5 }, (_, i) => i);
  const exact = paginate(items, { limit: 5 });
  assert.deepEqual(exact.page, [0, 1, 2, 3, 4]);
  assert.equal(exact.nextCursor, null);
  const partial = paginate(items, { limit: 2, cursor: '2' });
  assert.deepEqual(partial.page, [2, 3]);
  assert.equal(partial.nextCursor, '4');
  const last = paginate(items, { limit: 2, cursor: '4' });
  assert.deepEqual(last.page, [4]);
  assert.equal(last.nextCursor, null);
});

test('pagination defaultLimit is used when absent and limit wins over it', () => {
  const items = Array.from({ length: 10 }, (_, i) => i);
  const withDefault = paginate(items, { defaultLimit: 3 });
  assert.deepEqual(withDefault.page, [0, 1, 2]);
  assert.equal(withDefault.nextCursor, '3');
  const overridden = paginate(items, { defaultLimit: 3, limit: 1 });
  assert.deepEqual(overridden.page, [0]);
  assert.equal(overridden.nextCursor, '1');
  assert.throws(() => paginate(items, { defaultLimit: 0 }), INVALID);
  assert.throws(() => paginate(items, { defaultLimit: -2 }), INVALID);
});
