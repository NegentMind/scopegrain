// SPDX-License-Identifier: Apache-2.0
// Task 454: Windows ACL restriction for the Ed25519 journal integrity
// key. Unit tests inject the platform/spawn seam so no real ACL outside
// the test temp dir is ever touched; the live win32 test creates a key
// in a disposable fixture and reads its ACL back.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { applyJournaledCreation } from '../src/core/journal.mjs';
import {
  createJournalCheckpoint, verifyJournalIntegrity,
} from '../src/core/integrity/checkpoints.mjs';
import * as checkpoints from '../src/core/integrity/checkpoints.mjs';
import { runDoctor as runDoctorImpl } from '../src/core/doctor.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeFile, writeJson,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

function fixture() {
  const dir = makeTempDir('integrity-key-acl');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir, config: '.scopegrain/config.json' });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(dir, [prepared.file]);
  const [a] = prepared.workspace.areas.map((area) => area.id);
  return {
    dir, ctx, a,
    bound: bindWorkspace(ctx, { areaIds: [a] }),
    integrity: path.join(dir, '.scopegrain/state/integrity'),
  };
}

const WHOAMI_OK = {
  status: 0,
  stdout: 'TESTBOX\\tester  S-1-5-21-1-2-3-1001\n',
  stderr: '',
};

function fakeSpawn({ icaclsResult, whoamiResult = WHOAMI_OK }) {
  return (file, args) => {
    if (file === 'whoami') return { error: null, signal: null, ...whoamiResult };
    if (file === 'icacls') return { error: null, signal: null, ...icaclsResult };
    throw new Error(`unexpected spawn: ${file}`);
  };
}

test('inspect classifies a canned Everyone ACE as lax (win32 seam)', () => {
  assert.equal(typeof checkpoints.inspectIntegrityKeyAcl, 'function');
  const dir = makeTempDir('acl-lax');
  try {
    const abs = path.join(dir, 'journal-ed25519.key');
    fs.writeFileSync(abs, 'not-a-real-key');
    const spawnImpl = fakeSpawn({
      icaclsResult: {
        status: 0,
        stdout: `${abs}\n`
          + '  TESTBOX\\tester:(I)(F)\n'
          + '  Everyone:(I)(F)\n'
          + '\nSuccessfully processed 1 files\n',
        stderr: '',
      },
    });
    const result = checkpoints.inspectIntegrityKeyAcl(abs, {
      platform: 'win32', spawnImpl,
    });
    assert.equal(result.status, 'lax');
    assert.deepEqual(result.readableByOthers, ['Everyone']);
    assert.equal(result.inherited, true);
  } finally { cleanup(dir); }
});

test('inspect classifies owner+SYSTEM only as restricted (win32 seam)', () => {
  const dir = makeTempDir('acl-restricted');
  try {
    const abs = path.join(dir, 'journal-ed25519.key');
    fs.writeFileSync(abs, 'not-a-real-key');
    const spawnImpl = fakeSpawn({
      icaclsResult: {
        status: 0,
        stdout: `${abs}\n`
          + '  NT AUTHORITY\\SYSTEM:(F)\n'
          + '  TESTBOX\\tester:(F)\n'
          + '\nSuccessfully processed 1 files\n',
        stderr: '',
      },
    });
    const result = checkpoints.inspectIntegrityKeyAcl(abs, {
      platform: 'win32', spawnImpl,
    });
    assert.equal(result.status, 'restricted');
    assert.deepEqual(result.readableByOthers, []);
    assert.equal(result.inherited, false);
  } finally { cleanup(dir); }
});

test('restrict degrades typed and never throws when icacls fails', () => {
  assert.equal(typeof checkpoints.restrictIntegrityKeyAcl, 'function');
  const dir = makeTempDir('acl-degraded');
  try {
    const abs = path.join(dir, 'journal-ed25519.key');
    fs.writeFileSync(abs, 'keep-me');
    const spawnImpl = fakeSpawn({
      icaclsResult: { status: 1, stdout: '', stderr: 'Access is denied.' },
    });
    const result = checkpoints.restrictIntegrityKeyAcl(abs, {
      platform: 'win32', spawnImpl,
    });
    assert.equal(result.applied, false);
    assert.equal(result.status, 'degraded');
    assert.match(result.reason, /denied/i);
    assert.equal(fs.readFileSync(abs, 'utf8'), 'keep-me');
  } finally { cleanup(dir); }
});

test('restrict degrades typed when the current user cannot be resolved', () => {
  const dir = makeTempDir('acl-nouser');
  try {
    const abs = path.join(dir, 'journal-ed25519.key');
    fs.writeFileSync(abs, 'keep-me');
    const spawnImpl = fakeSpawn({
      icaclsResult: { status: 0, stdout: 'ok\n', stderr: '' },
      whoamiResult: { status: 1, stdout: '', stderr: 'no whoami' },
    });
    const result = checkpoints.restrictIntegrityKeyAcl(abs, {
      platform: 'win32', spawnImpl,
    });
    assert.equal(result.applied, false);
    assert.equal(result.status, 'degraded');
  } finally { cleanup(dir); }
});

test('live win32: a created key gets a restricted ACL and still signs', {
  skip: process.platform !== 'win32' && 'win32 only',
}, () => {
  assert.equal(typeof checkpoints.inspectIntegrityKeyAcl, 'function');
  const f = fixture();
  try {
    applyJournaledCreation(f.bound, [{
      sourceKind: 'task', recordId: 'record-1', sourceRevision: 0,
      areaIds: [f.a], file: { rel: 'records/one', content: 'content' },
    }]);
    const first = createJournalCheckpoint(f.bound);
    // ACL outcome is declared on the creation result: applied+restricted
    // on a normal win32 host, typed degradation where icacls is denied.
    assert.ok(first.keyAcl, 'creation must declare the key ACL outcome');
    assert.ok(['restricted', 'degraded'].includes(first.keyAcl.status),
      JSON.stringify(first.keyAcl));
    const keyAbs = path.join(f.integrity, 'journal-ed25519.key');
    assert.equal(fs.existsSync(keyAbs), true);
    const inspected = checkpoints.inspectIntegrityKeyAcl(keyAbs);
    if (first.keyAcl.status === 'restricted') {
      assert.equal(first.keyAcl.applied, true);
      assert.equal(inspected.status, 'restricted', JSON.stringify(inspected));
      assert.equal(inspected.inherited, false);
    } else {
      assert.ok(['lax', 'unreadable'].includes(inspected.status),
        JSON.stringify(inspected));
    }
    const verified = verifyJournalIntegrity(f.bound);
    assert.equal(verified.ok, true);
    assert.equal(verified.signed, true);
  } finally { cleanup(f.dir); }
});

test('doctor flags a lax integrity key via the injected ACL reader, read-only', () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    writeFile(dir, '.scopegrain/state/integrity/journal-ed25519.key', 'fake-key');
    const lax = () => ({
      status: 'lax', platform: 'win32',
      currentUser: 'TESTBOX\\tester',
      entries: [{ principal: 'Everyone', rights: 'F', inherited: true, deny: false }],
      readableByOthers: ['Everyone'],
      inherited: true,
    });
    const report = runDoctorImpl(ctx, {
      installRoot: lifecycleInstallRoot(),
      keyAclReader: lax,
    });
    const check = report.checks.find((c) => c.name === 'integrity-key');
    assert.ok(check, 'doctor must expose an integrity-key check');
    assert.equal(check.ok, false);
    assert.equal(check.severity, undefined); // lax permissions are a failure
    assert.match(check.detail, /Everyone/);
    assert.match(check.fix, /icacls/);
    // Doctor is read-only: the key bytes are untouched.
    assert.equal(
      fs.readFileSync(path.join(dir,
        '.scopegrain/state/integrity/journal-ed25519.key'), 'utf8'),
      'fake-key');
  } finally { cleanup(dir); }
});

test('doctor warns (not fails) when the key ACL cannot be read', () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    writeFile(dir, '.scopegrain/state/integrity/journal-ed25519.key', 'fake-key');
    const unreadable = () => ({
      status: 'unreadable', platform: 'win32',
      entries: [], readableByOthers: [], inherited: false,
      reason: 'icacls unavailable',
    });
    const report = runDoctorImpl(ctx, {
      installRoot: lifecycleInstallRoot(),
      keyAclReader: unreadable,
    });
    const check = report.checks.find((c) => c.name === 'integrity-key');
    assert.ok(check, 'doctor must expose an integrity-key check');
    assert.equal(check.ok, false);
    assert.equal(check.severity, 'warning');
    assert.match(check.detail, /unreadable|icacls unavailable/);
    assert.ok(typeof check.fix === 'string' && check.fix.length > 0);
    assert.equal(report.summary.failures,
      report.checks.filter((c) => !c.ok && c.severity !== 'warning').length);
  } finally { cleanup(dir); }
});

test('doctor passes a restricted key and an absent key', () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    const absent = runDoctorImpl(ctx, {
      installRoot: lifecycleInstallRoot(),
      keyAclReader: () => { throw new Error('must not be called'); },
    });
    const absentCheck = absent.checks.find((c) => c.name === 'integrity-key');
    assert.ok(absentCheck && absentCheck.ok, absentCheck && absentCheck.detail);

    writeFile(dir, '.scopegrain/state/integrity/journal-ed25519.key', 'fake-key');
    const restricted = () => ({
      status: 'restricted', platform: 'win32',
      currentUser: 'TESTBOX\\tester',
      entries: [{ principal: 'TESTBOX\\tester', rights: 'F', inherited: false, deny: false }],
      readableByOthers: [],
      inherited: false,
    });
    const report = runDoctorImpl(ctx, {
      installRoot: lifecycleInstallRoot(),
      keyAclReader: restricted,
    });
    const check = report.checks.find((c) => c.name === 'integrity-key');
    assert.ok(check && check.ok, check && check.detail);
  } finally { cleanup(dir); }
});
