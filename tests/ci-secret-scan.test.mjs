// SPDX-License-Identifier: Apache-2.0
// CI secret scan: shares the single secret-patterns catalog and reports
// only path+tag, never the matched value.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  scanDiff, scanFiles, walkTree,
} from '../scripts/secret-scan.mjs';
import { cleanup, makeTempDir, writeFile } from './helpers.mjs';

const join = (...parts) => parts.join('');
const repeat = (ch, n) => ch.repeat(n);

test('scanFiles reports path and tag only, never the matched bytes', () => {
  const dir = makeTempDir('secret-scan');
  try {
    const secret = join('AKIA', 'IOSFODNN7EXAMPLE');
    writeFile(dir, 'notes/clean.txt', 'ordinary prose\n');
    writeFile(dir, 'notes/leak.txt', `token ${secret}\n`);
    writeFile(dir, 'keys/id_rsa', 'harmless text\n');
    const { hits } = scanFiles(dir, ['notes/clean.txt', 'notes/leak.txt', 'keys/id_rsa']);
    assert.deepEqual(hits, [
      { path: 'notes/leak.txt', tag: 'secret-pattern-1' },
      { path: 'keys/id_rsa', tag: 'secret-filename' },
    ]);
    const rendered = JSON.stringify(hits);
    assert.ok(!rendered.includes(secret));
    assert.ok(!rendered.includes('IOSFODNN7EXAMPLE'));
  } finally { cleanup(dir); }
});

test('scanFiles skips binaries and oversized files by declared bounds', () => {
  const dir = makeTempDir('secret-scan-bounds');
  try {
    writeFile(dir, 'image.bin', Buffer.from([0, 1, 2, 3]));
    writeFile(dir, 'big.txt', 'x'.repeat(64));
    const result = scanFiles(dir, ['image.bin', 'big.txt'], { maxBytes: 16 });
    assert.deepEqual(result.hits, []);
    assert.deepEqual(result.skipped.map((s) => s.reason), ['binary', 'oversized']);
  } finally { cleanup(dir); }
});

test('walkTree skips node_modules/.git and finds nested files', () => {
  const dir = makeTempDir('secret-scan-walk');
  try {
    writeFile(dir, 'a.txt', 'a');
    writeFile(dir, 'sub/b.txt', 'b');
    writeFile(dir, 'node_modules/pkg/index.js', 'x');
    writeFile(dir, '.git/config', 'secret-ish');
    assert.deepEqual(walkTree(dir).sort(), ['a.txt', 'sub/b.txt']);
  } finally { cleanup(dir); }
});

test('diff scan scans added lines only and ignores existing fixture history', (t) => {
  const dir = makeTempDir('secret-scan-diff');
  const git = (...args) => spawnSync('git', args, {
    cwd: dir, encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.test',
      GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.test' },
  });
  try {
    if (git('init', '-q').status !== 0) return t.skip('git unavailable');
    writeFile(dir, 'history.txt', 'clean\n');
    assert.equal(git('add', 'history.txt').status, 0);
    assert.equal(git('commit', '-q', '-m', 'first').status, 0);
    const secret = join('ghp', '_', repeat('a', 36));
    writeFile(dir, 'history.txt', `clean\n${secret}\n`);
    const result = scanDiff(dir, { base: 'HEAD' });
    assert.ok(result);
    assert.equal(result.hits.length, 1);
    assert.equal(result.hits[0].path, 'history.txt');
    assert.equal(result.hits[0].tag, 'secret-pattern-2');
    assert.ok(!JSON.stringify(result.hits).includes(secret));
  } finally { cleanup(dir); }
});
