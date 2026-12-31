// SPDX-License-Identifier: Apache-2.0
// Policy hygiene gate (owner decision 2026-12-31): policy/workflow.json is
// machine-only. Narrative, prose and internal task/decision IDs live in
// docs/adr + docs/architecture; a regression fails here (and therefore CI).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadPolicy } from '../src/core/policy.mjs';
import { workflowConstraints } from '../src/core/workflow-constraints.mjs';

const SOURCE = fs.readFileSync(
  new URL('../policy/workflow.json', import.meta.url), 'utf8');
const POLICY = JSON.parse(SOURCE);
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/;
const PROSE_KEYS = new Set(['note', 'notes', 'description', 'comment',
  'comments', 'rationale', 'history', 'reason']);
const INTERNAL_ID = /\b(?:task|decision|tarea|decisi[oó]n)\s+\d+\b/i;

function violations(value, path = 'policy') {
  const out = [];
  if (typeof value === 'string') {
    if (value.length > 80 || !TOKEN.test(value)) {
      out.push(`${path} is prose/not a machine token: ${JSON.stringify(value)}`);
    }
    if (INTERNAL_ID.test(value)) {
      out.push(`${path} leaks an internal ID: ${JSON.stringify(value)}`);
    }
    return out;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => out.push(...violations(item, `${path}[${i}]`)));
    return out;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (PROSE_KEYS.has(key.toLowerCase())) {
        out.push(`${path}.${key} is a prose key`);
      }
      out.push(...violations(item, `${path}.${key}`));
    }
  }
  return out;
}

test('policy/workflow.json is machine-only with no narrative or internal IDs', () => {
  assert.deepEqual(violations(POLICY), []);
  assert.ok(!SOURCE.includes('task 353'));
  assert.ok(!SOURCE.includes('decision 605'));
  assert.ok(!SOURCE.includes('640 GA'));
  assert.equal(Object.hasOwn(POLICY.constraints, 'note'), false);
  assert.equal(Object.hasOwn(POLICY.execution.hookRuntime, 'note'), false);
  for (const key of ['delegation', 'sessionStart', 'postTool', 'degradation']) {
    assert.equal(Object.hasOwn(POLICY.execution.hookRuntime, key), false,
      `prose field hookRuntime.${key} returned`);
  }
});

test('the canonical policy still loads and pins exact machine fields', () => {
  const policy = loadPolicy();
  assert.equal(policy.initial, 'PLAN');
  assert.equal(policy.execution.shell, 'manual');
  assert.equal(policy.execution.network, 'ask');
  assert.equal(policy.execution.gitPush, 'ask');
  assert.equal(policy.execution.globalInterception, false);
  assert.deepEqual(policy.execution.hookRuntime.coverage, ['edit', 'exec']);
  assert.deepEqual([...workflowConstraints().specLockRequiredSections],
    ['purpose', 'scope', 'acceptanceCriteria', 'risksDependencies',
      'verification']);
});

test('a policy mutation carrying prose or extra constraint notes fails closed', async () => {
  const { mkdtempSync, mkdirSync, cpSync, writeFileSync, rmSync } = fs;
  const os = await import('node:os');
  const path = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  const root = mkdtempSync(path.join(os.tmpdir(), 'policy-machine-'));
  try {
    mkdirSync(path.join(root, 'src/core'), { recursive: true });
    mkdirSync(path.join(root, 'policy'), { recursive: true });
    for (const file of ['policy.mjs', 'errors.mjs', 'error-codes.mjs', 'fsx.mjs']) {
      cpSync(path.join('src/core', file), path.join(root, 'src/core', file));
    }
    const dirty = structuredClone(POLICY);
    dirty.constraints.note = 'Read and pinned by transition.mjs; task 353';
    writeFileSync(path.join(root, 'policy/workflow.json'),
      JSON.stringify(dirty, null, 2) + '\n');
    const mod = await import(
      pathToFileURL(path.join(root, 'src/core/policy.mjs')).href + '?dirty=1');
    assert.throws(() => mod.loadPolicy(), (e) => e.code === 'POLICY_INVALID');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
