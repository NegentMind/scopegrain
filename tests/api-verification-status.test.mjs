// SPDX-License-Identifier: Apache-2.0
// Task 492: `verificationStatus` in the task summary must represent
// something real or not exist. The stored verification record has no
// `status` key (src/core/evidence.mjs VERIFICATION_KEYS); summary
// derivation rule (taskSummary in src/api/queries/index.mjs):
//   - no verification / no checks            -> null
//   - every check status is 'pass'           -> 'pass'
//   - any check is not 'pass' (fail|error)   -> 'fail'   (coarse summary;
//     the detail payload keeps the exact per-check statuses)
// Schema-2 bound checks carry the same `status` field; binding resolution
// stays an ACCEPT/CLOSE gate (asserted bound below), derivation reads the
// declared check statuses only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApiQueries } from '../src/api/queries/index.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import {
  applyAddCommand, applyApproveCommand, runVerifyCommand,
} from '../src/core/verify-commands.mjs';
import { inspectVerifyRunBinding } from '../src/core/verify-runs.mjs';
import {
  bootstrappedMiniCtx, cleanup, readJson, writeFile, writeJson,
} from './helpers.mjs';

const check = (status) => ({
  command: 'node scripts/check.mjs', cwd: '.', status, evidence: 'fixture',
});

// Clone the created template record with a new id/title/verification.
// Stored records read back through validateTaskShape, so every fixture
// below is shape-valid evidence (legacy v1 declared or schema-2 bound).
function cloneWithVerification(dir, ctx, template, title, verification) {
  const id = randomUUID();
  const rec = {
    ...readJson(dir, `${ctx.config.paths.tasks}/${template.id}.json`),
    id, title, verification,
  };
  writeJson(dir, `${ctx.config.paths.tasks}/${id}.json`, rec);
  return id;
}

function summaryByTitle(api, title) {
  const listed = api.tasks({ limit: 50, offset: 0 });
  const found = listed.tasks.find((t) => t.title === title);
  assert.ok(found, `summary not found for ${title}`);
  return found;
}

test('verificationStatus: no checks -> null; legacy declared pass -> pass', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const template = createTask(ctx, {
      title: 'tpl', contract: 'c', authorContext: 'a', scope: [],
    });
    const api = createApiQueries(ctx);

    const plain = cloneWithVerification(dir, ctx, template, 'no-checks', null);
    assert.equal(summaryByTitle(api, 'no-checks').id, plain);
    assert.equal(summaryByTitle(api, 'no-checks').verificationStatus, null);

    cloneWithVerification(dir, ctx, template, 'legacy-pass', {
      checks: [check('pass')],
    });
    assert.equal(summaryByTitle(api, 'legacy-pass').verificationStatus, 'pass');

    cloneWithVerification(dir, ctx, template, 'legacy-pass-v1', {
      schemaVersion: 1,
      checks: [check('pass'), check('pass')],
    });
    assert.equal(
      summaryByTitle(api, 'legacy-pass-v1').verificationStatus, 'pass');
  } finally { cleanup(dir); }
});

test('verificationStatus: any failing or error check -> fail', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const template = createTask(ctx, {
      title: 'tpl', contract: 'c', authorContext: 'a', scope: [],
    });
    const api = createApiQueries(ctx);

    cloneWithVerification(dir, ctx, template, 'mixed-fail', {
      checks: [check('pass'), check('fail')],
    });
    const mixed = summaryByTitle(api, 'mixed-fail');
    assert.equal(mixed.verificationStatus, 'fail');
    // Rest of the summary shape is untouched by the derivation.
    assert.equal(mixed.state, 'PLAN');
    assert.equal(mixed.reviewVerdict, null);
    assert.equal(mixed.scopeCount, 0);

    cloneWithVerification(dir, ctx, template, 'error-only', {
      checks: [check('error')],
    });
    assert.equal(summaryByTitle(api, 'error-only').verificationStatus, 'fail');
  } finally { cleanup(dir); }
});

test('verificationStatus: schema-2 bound pass checks -> pass', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const prepared = prepareWorkspace(ctx, {
      areas: [{ key: 'project', name: 'Project' }],
    });
    applyPlan(dir, [prepared.file]);
    writeFile(dir, 'scripts/ok.mjs', "console.log('binding-ok');\n");
    const { record } = applyAddCommand(ctx, { command: 'node scripts/ok.mjs' });
    applyApproveCommand(ctx, record.id);
    const run = await runVerifyCommand(ctx, record.id);
    assert.equal(run.runEvidence.state, 'journaled');
    const ref = run.runEvidence.reference;
    assert.ok(ref);

    const boundCheck = {
      command: run.command, cwd: run.cwd, status: 'pass',
      evidence: 'journaled verify-run artifact', verifyRun: ref,
    };
    // Prove the binding really resolves before deriving from it.
    assert.equal(inspectVerifyRunBinding(ctx, boundCheck).state, 'bound');

    const template = createTask(ctx, {
      title: 'tpl', contract: 'c', authorContext: 'a', scope: [],
    });
    cloneWithVerification(dir, ctx, template, 'bound-pass', {
      schemaVersion: 2, checks: [boundCheck],
    });

    const api = createApiQueries(ctx);
    assert.equal(summaryByTitle(api, 'bound-pass').verificationStatus, 'pass');
  } finally { cleanup(dir); }
});
