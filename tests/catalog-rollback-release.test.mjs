// SPDX-License-Identifier: Apache-2.0
// Contract regression for the post-release rollback execution resource:
// the catalog must expose it as a canonical advanced command and the
// resource must keep approval, evidence and communication boundaries explicit.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getResource, loadCatalog, resolveInvocation,
} from '../src/core/catalog.mjs';

test('rollback-release is registered as a canonical advanced command', () => {
  const catalog = loadCatalog({});
  const entry = catalog.entries.find(
    (e) => e.kind === 'command' && e.id === 'rollback-release');
  assert.ok(entry, 'command/rollback-release missing from manifest');
  assert.equal(entry.path, 'resources/advanced/commands/rollback-release.md');
  assert.equal(entry.tier, 'advanced');
  assert.deepEqual(entry.modes, ['default']);
  assert.deepEqual(entry.agents, ['release-engineer', 'resilience-tester']);

  const invocation = resolveInvocation(catalog, { command: 'rollback-release' });
  assert.equal(invocation.canonicalId, 'rollback-release');
  assert.equal(invocation.deprecated, false);
});

test('rollback-release pins execution authority, evidence and communication boundaries', () => {
  const catalog = loadCatalog({});
  const text = getResource('command', 'rollback-release', { catalog })
    .content.toString('utf8');

  for (const required of [
    'Execution counterpart of `plan-recovery`',
    'Invoking it is not authorization.',
    'personas never invoke personas',
    '## Step 1 — Freeze pre-state evidence',
    '## Step 2 — Confirm the revert strategy',
    '## Step 5 — Communicate',
    'rollback-execution-<YYYYMMDD>-<HHMMSS>.md',
    'machine-readable last-rollback record',
  ]) {
    assert.ok(text.includes(required), `missing contract fragment: ${required}`);
  }
});
