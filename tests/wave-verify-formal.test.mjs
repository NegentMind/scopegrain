// SPDX-License-Identifier: Apache-2.0
// Task 0517d601 (B4/G09): doctor surfaces legacy verification evidence on
// formal-route tasks separately, keeps it non-blocking and states the safe
// backfill rule (new executed verify-run, never a synthesized binding).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { runDoctor } from '../src/core/doctor.mjs';
import {
  formalFixture, seedState, verification,
} from './methodology-fixtures.mjs';
import { cleanup } from './helpers.mjs';
import {
  destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

test('doctor: formal-route legacy checks are reported separately and safely',
  () => {
    const f = formalFixture({ mini: true });
    try {
      // Formal fixture carries specId + designId (formal route) and legacy
      // schema-1 verification (declared, no verify-run binding).
      seedState(f, f.task, 'REVIEW', verification());
      const report = runDoctor(f.ctx,
        { installRoot: lifecycleInstallRoot() });
      const check = report.checks.find(
        (c) => c.name === 'verification-evidence');
      assert.ok(check);
      assert.equal(check.ok, false);
      assert.equal(check.severity, 'warning');
      assert.equal(check.legacyUnbound, 1);
      assert.equal(check.legacyUnboundFormal, 1);
      assert.deepEqual(check.formalLegacyTasks, [f.task.id]);
      assert.equal(check.checks, 1);
      assert.equal(check.bound, 0);
      assert.equal(check.boundOfChecks, 0);
      assert.match(check.detail, /formal-route task/);
      assert.match(check.detail, /safe backfill requires a new/);
      assert.match(check.detail, /verify run/);
      assert.match(check.fix, /never synthesize a verifyRun binding/);
      // Non-blocking: the legacy warning never counts as a failure.
      assert.ok(!report.checks.some((c) => c.name === 'verification-evidence'
        && c.severity !== 'warning'));
    } finally { cleanup(f.dir); }
  });
