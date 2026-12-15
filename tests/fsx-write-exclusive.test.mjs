// SPDX-License-Identifier: Apache-2.0
// Exclusive create-only writes (fsx.writeFileExclusive): a brand-new file is
// written completely and reaches stable storage before close; an existing
// file is never clobbered; and a write that fails halfway leaves nothing
// behind. Fixtures are private temp directories; fault injection is local.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeFileExclusive } from '../src/core/fsx.mjs';

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-fsx-exclusive-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function withPatched(name, impl, fn) {
  const original = fs[name];
  fs[name] = impl(original);
  try { return fn(); } finally { fs[name] = original; }
}

test('creates the file with the exact bytes', (t) => {
  const file = path.join(tempDir(t), 'entry.txt');
  assert.equal(writeFileExclusive(file, 'payload\n'), undefined);
  assert.equal(fs.readFileSync(file, 'utf8'), 'payload\n');
});

test('never clobbers an existing file', (t) => {
  const file = path.join(tempDir(t), 'entry.txt');
  fs.writeFileSync(file, 'user bytes');
  assert.throws(() => writeFileExclusive(file, 'agent bytes'),
    (e) => e.code === 'EEXIST');
  assert.equal(fs.readFileSync(file, 'utf8'), 'user bytes');
});

test('accepts buffers, including an empty one', (t) => {
  const dir = tempDir(t);
  const empty = path.join(dir, 'empty.bin');
  writeFileExclusive(empty, Buffer.alloc(0));
  assert.equal(fs.statSync(empty).size, 0);
  const binary = path.join(dir, 'binary.bin');
  writeFileExclusive(binary, Buffer.from([0, 1, 2, 255]));
  assert.deepEqual(fs.readFileSync(binary), Buffer.from([0, 1, 2, 255]));
});

test('short writes are completed', (t) => {
  const file = path.join(tempDir(t), 'short.txt');
  withPatched('writeSync',
    (original) => (fd, buf, off, len) => original(fd, buf, off, Math.min(len, 2)),
    () => writeFileExclusive(file, 'abcdef'));
  assert.equal(fs.readFileSync(file, 'utf8'), 'abcdef');
});

test('a failed write removes the file it created', (t) => {
  const file = path.join(tempDir(t), 'partial.txt');
  assert.throws(() => withPatched('writeSync',
    () => () => { throw new Error('disk full'); },
    () => writeFileExclusive(file, 'abcdef')), /disk full/);
  assert.equal(fs.existsSync(file), false);
});

test('a failed fsync removes the file it created', (t) => {
  const file = path.join(tempDir(t), 'unsynced.txt');
  assert.throws(() => withPatched('fsyncSync',
    () => () => { throw new Error('fsync failed'); },
    () => writeFileExclusive(file, 'abcdef')), /fsync failed/);
  assert.equal(fs.existsSync(file), false);
});
