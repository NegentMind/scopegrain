// SPDX-License-Identifier: Apache-2.0
// Hardening residual tests (task ffae3803 / P-11): controlled spawn env
// for ghAvailable, verified-mkdir junction rejection for helpers, and the
// rename retry counter metric.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ghAvailable } from '../src/core/merge-step.mjs';
import { installHelper } from '../src/core/helpers.mjs';
import {
  renameRetryStats, renameSyncWithRetry, resetRenameRetryStats,
} from '../src/core/fsx.mjs';
import {
  cleanup, makeTempDir, trySymlink, withEnv,
} from './helpers.mjs';

test('S-05: ghAvailable passes the controlled spawn environment', () => {
  withEnv({ SG_SECRET_TOKEN: 'secret-value' }, () => {
    let captured = null;
    const ok = ghAvailable((cmd, args, opts) => {
      captured = { cmd, args, opts };
      return { status: 0, error: null };
    });
    assert.equal(ok, true);
    assert.equal(captured.cmd, 'gh');
    assert.deepEqual(captured.args, ['--version']);
    assert.equal(captured.opts.shell, false);
    assert.equal(captured.opts.env.SG_SECRET_TOKEN, undefined);
    if (typeof process.env.PATH === 'string') {
      assert.equal(captured.opts.env.PATH, process.env.PATH);
    }
    assert.equal(ghAvailable(() => ({ status: 1 })), false);
    assert.equal(ghAvailable(() => ({
      status: null, error: Object.assign(new Error('missing'), { code: 'ENOENT' }),
    })), false);
  });
});

test('S-07: helpers reject a junctioned helpers directory without writing outside', (t) => {
  const dir = makeTempDir('helpers-junction');
  const outside = makeTempDir('helpers-outside');
  try {
    fs.mkdirSync(path.join(dir, '.scopegrain'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'helper.js'),
      'console.log("hi");\n');
    const link = path.join(dir, '.scopegrain', 'helpers');
    if (!trySymlink(outside, link, 'junction')) {
      t.skip('junctions unavailable in this environment');
      return;
    }
    const ctx = { projectRoot: dir, configDir: '.scopegrain' };
    assert.throws(() => installHelper(ctx, {
      id: 'h1', source: 'src/helper.js', runtime: 'node',
    }), (e) => e.code === 'SYMLINK_REJECTED');
    assert.deepEqual(fs.readdirSync(outside), []);
  } finally { cleanup(dir); cleanup(outside); }
});

test('P-11: rename retry counter reports attempts and transient retries', () => {
  const dir = makeTempDir('rename-stats');
  const orig = fs.renameSync;
  try {
    resetRenameRetryStats();
    const from = path.join(dir, 'from');
    const to = path.join(dir, 'to');
    fs.writeFileSync(from, 'x');
    let failures = 1;
    fs.renameSync = function (a, b, ...args) {
      if (failures > 0) {
        failures -= 1;
        const e = new Error('transient');
        e.code = 'EPERM';
        throw e;
      }
      return orig.call(this, a, b, ...args);
    };
    renameSyncWithRetry(from, to, 5);
    assert.deepEqual(renameRetryStats(), { attempts: 2, retries: 1 });
    assert.equal(fs.readFileSync(to, 'utf8'), 'x');
    resetRenameRetryStats();
    assert.deepEqual(renameRetryStats(), { attempts: 0, retries: 0 });
  } finally {
    fs.renameSync = orig;
    cleanup(dir);
  }
});
