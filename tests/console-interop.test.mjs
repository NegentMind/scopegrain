// SPDX-License-Identifier: Apache-2.0
// OpenCode Console interop (task b1ea69ee): the experimental reference field
// matrix matches the reader, fixtures resolve without network or credentials,
// a fresh declaration clamps local budgets to the declared client headroom,
// and absence of federation degrades to local declared budgets.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import {
  consoleDeclarationFields, consoleDeclarationRel, loadConsoleDeclaration,
  resolveConsoleBudget, validateConsoleDeclaration,
} from '../src/core/console-interop.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, trySymlink, writeFile, writeJson,
} from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIXTURES_DIR = path.join(ROOT, 'tests', 'fixtures', 'console-interop');
const REFERENCE_EN = path.join(ROOT, 'resources', 'experimental', 'references',
  'opencode-console-interop.md');
const REFERENCE_ES = path.join(ROOT, 'resources', 'i18n', 'es', 'references',
  'opencode-console-interop.md');
const SOURCE = path.join(ROOT, 'src', 'core', 'console-interop.mjs');
const DECL_REL = '.scopegrain/state/console/workspace-budget.json';
const FRESH_NOW = '2027-01-01T10:30:00.000Z';

function fixtureText(name) {
  return fs.readFileSync(path.join(FIXTURES_DIR, name), 'utf8');
}
function fixtureJson(name) {
  return JSON.parse(fixtureText(name));
}

function projectFixture() {
  const dir = makeTempDir('console-interop');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir });
  return { dir, ctx };
}

function installFixture(dir, name) {
  const target = path.join(dir, ...DECL_REL.split('/'));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, fixtureText(name));
}

function matrixFields(markdown, heading) {
  const start = markdown.indexOf(heading);
  assert.notEqual(start, -1, `missing section ${heading}`);
  const rest = markdown.slice(start + heading.length);
  const end = rest.indexOf('\n## ');
  const block = end === -1 ? rest : rest.slice(0, end);
  const found = [];
  for (const line of block.split(/\r?\n/)) {
    const m = /^\|\s*`([^`]+)`\s*\|/.exec(line.trim());
    if (m) found.push(m[1]);
  }
  return found;
}

test('reference field matrix (ES/EN) equals the declared fields consumed by the reader', () => {
  const expected = consoleDeclarationFields();
  const en = matrixFields(fs.readFileSync(REFERENCE_EN, 'utf8'),
    '## Consumed field matrix');
  const es = matrixFields(fs.readFileSync(REFERENCE_ES, 'utf8'),
    '## Matriz de campos consumidos');
  assert.deepEqual(en, expected);
  assert.deepEqual(es, expected);
  for (const measure of ['maxIterations', 'maxRecordedOperations',
    'maxSubAgentDispatches', 'maxConsecutiveFails', 'maxDurationMinutes']) {
    assert.ok(en.includes(`remaining.${measure}`), `missing remaining.${measure}`);
    assert.ok(es.includes(`remaining.${measure}`), `missing ES remaining.${measure}`);
  }
  assert.equal(new Set(expected).size, expected.length);
});

test('fixtures are credential-free except the negative credential fixture', () => {
  const fields = new Set(consoleDeclarationFields()
    .map((f) => f.replace(/\[\]/g, '').split('.').pop()));
  for (const name of fs.readdirSync(FIXTURES_DIR)) {
    const doc = fixtureJson(name);
    const walk = (value, trail) => {
      if (Array.isArray(value)) {
        value.forEach((item, i) => walk(item, `${trail}[${i}]`));
        return;
      }
      if (value === null || typeof value !== 'object') return;
      for (const key of Object.keys(value)) {
        const at = trail === '' ? key : `${trail}.${key}`;
        if (name === 'workspace-budget.credential-field.json'
            && key === 'apiToken') continue;
        assert.doesNotMatch(key,
          /secret|token|password|passwd|api[-_]?key|authorization|cookie|credential|bearer/i,
          `${name} carries credential-like key ${at}`);
        walk(value[key], at);
      }
    };
    walk(doc, '');
  }
  // Positive fixtures validate; the credential fixture exists to trip the rule.
  for (const name of ['workspace-budget.fresh.json',
    'workspace-budget.zero.json', 'workspace-budget.stale.json']) {
    const doc = fixtureJson(name);
    validateConsoleDeclaration(doc);
    assert.ok(Object.keys(doc.remaining).every((k) =>
      consoleDeclarationFields().includes(`remaining.${k}`)), name);
  }
  assert.equal(typeof fixtureJson('workspace-budget.credential-field.json')
    .apiToken, 'string');
  assert.ok(fields.size > 0);
});

test('without federation the reader degrades to local declared budgets', () => {
  const { dir, ctx } = projectFixture();
  try {
    const local = resolveConsoleBudget({
      ctx,
      task: { budget: { maxRecordedOperations: 4 } },
      plan: { budget: { maxRecordedOperations: 6 } },
      usage: { maxRecordedOperations: 3 },
      now: FRESH_NOW,
    });
    assert.equal(local.mode, 'local-declared');
    assert.equal(local.federated, false);
    assert.equal(local.status, 'not-federated');
    assert.equal(local.degraded, true);
    assert.equal(local.degradedReason, 'not-federated');
    assert.equal(local.limits.maxRecordedOperations, 4,
      'most restrictive of task/plan budget wins without federation');
    assert.equal(local.exhausted.includes('maxRecordedOperations'), false);
    assert.equal(local.allowed, true);
    assert.equal(local.workspace, null);
    assert.equal(local.provenance, null);
    assert.equal(local.remaining, null);
    assert.equal(local.policies, null);
    assert.equal(local.declarationRel, null);

    const exhausted = resolveConsoleBudget({
      ctx,
      task: { budget: { maxRecordedOperations: 4 } },
      plan: { budget: { maxRecordedOperations: 6 } },
      usage: { maxRecordedOperations: 4 },
      now: FRESH_NOW,
    });
    assert.deepEqual(exhausted.exhausted, ['maxRecordedOperations']);
    assert.equal(exhausted.allowed, false);
    assert.equal(consoleDeclarationRel(ctx), DECL_REL);
  } finally { cleanup(dir); }
});

test('fresh declaration clamps local ceilings to declared client headroom', () => {
  const { dir, ctx } = projectFixture();
  try {
    installFixture(dir, 'workspace-budget.fresh.json');
    const loaded = loadConsoleDeclaration(ctx);
    assert.equal(loaded.present, true);
    assert.equal(loaded.rel, DECL_REL);

    const task = { budget: { maxRecordedOperations: 20, maxSubAgentDispatches: 8 } };
    const resolved = resolveConsoleBudget({
      ctx, task, usage: { maxRecordedOperations: 5, maxSubAgentDispatches: 1 },
      now: FRESH_NOW,
    });
    assert.equal(resolved.mode, 'workspace-declared');
    assert.equal(resolved.federated, true);
    assert.equal(resolved.status, 'fresh');
    assert.equal(resolved.degraded, false);
    assert.equal(resolved.allowed, true);
    assert.deepEqual(resolved.exhausted, []);
    // declared remaining (6, 2) clamps the local ceilings (20, 8)
    assert.equal(resolved.limits.maxRecordedOperations, 6);
    assert.equal(resolved.limits.maxSubAgentDispatches, 2);
    // undeclared measures keep the local/policy limits untouched
    assert.equal(resolved.limits.maxIterations, 10);
    assert.deepEqual(resolved.workspace,
      { workspaceId: 'ws_fixture_001', tenant: 'tenant-fixture' });
    assert.equal(resolved.provenance.source, 'console-export');
    assert.equal(resolved.provenance.ref,
      'console://workspace/ws_fixture_001/budgets');
    assert.equal(resolved.capturedAt, '2027-01-01T10:00:00.000Z');
    assert.equal(resolved.expiresAt, '2027-01-01T11:00:00.000Z');
    assert.deepEqual(resolved.policies, [
      { id: 'no-force-push', applies: true,
        ref: 'console://workspace/ws_fixture_001/policies/no-force-push' },
      { id: 'review-before-merge', applies: false },
    ]);
    assert.equal(resolved.declarationRel, DECL_REL);

    const exhausted = resolveConsoleBudget({
      ctx, task, usage: { maxRecordedOperations: 6, maxSubAgentDispatches: 1 },
      now: FRESH_NOW,
    });
    assert.deepEqual(exhausted.exhausted, ['maxRecordedOperations']);
    assert.equal(exhausted.allowed, false);

    // A local cap stricter than the declared headroom is never widened.
    const stricter = resolveConsoleBudget({
      ctx,
      task: { budget: { maxRecordedOperations: 2 } },
      usage: { maxRecordedOperations: 0 },
      now: FRESH_NOW,
    });
    assert.equal(stricter.limits.maxRecordedOperations, 2);
  } finally { cleanup(dir); }
});

test('zero remaining exhausts the declared measure', () => {
  const { dir, ctx } = projectFixture();
  try {
    installFixture(dir, 'workspace-budget.zero.json');
    const resolved = resolveConsoleBudget({
      ctx, task: { budget: { maxRecordedOperations: 30 } },
      usage: {}, now: FRESH_NOW,
    });
    assert.equal(resolved.status, 'fresh');
    assert.equal(resolved.limits.maxRecordedOperations, 0);
    assert.deepEqual(resolved.exhausted, ['maxRecordedOperations']);
    assert.equal(resolved.allowed, false);
  } finally { cleanup(dir); }
});

test('stale or future-captured declaration fails closed instead of widening to local', () => {
  const { dir, ctx } = projectFixture();
  try {
    installFixture(dir, 'workspace-budget.stale.json');
    const stale = resolveConsoleBudget({
      ctx, task: { budget: { maxRecordedOperations: 50 } },
      usage: {}, now: FRESH_NOW,
    });
    assert.equal(stale.mode, 'workspace-declared');
    assert.equal(stale.federated, true);
    assert.equal(stale.status, 'stale');
    assert.equal(stale.degraded, false);
    assert.equal(stale.allowed, false);
    assert.equal(stale.limits.maxRecordedOperations, 50,
      'local limits are reported only; dispatch stays blocked');
    assert.equal(stale.workspace.workspaceId, 'ws_fixture_003');

    installFixture(dir, 'workspace-budget.fresh.json');
    const future = resolveConsoleBudget({
      ctx, usage: {}, now: '2027-01-01T09:59:59.000Z',
    });
    assert.equal(future.status, 'stale');
    assert.equal(future.allowed, false);
  } finally { cleanup(dir); }
});

test('credential-bearing fields are rejected without echoing the value', () => {
  const { dir, ctx } = projectFixture();
  try {
    installFixture(dir, 'workspace-budget.credential-field.json');
    assert.throws(() => loadConsoleDeclaration(ctx), (e) => {
      assert.equal(e.code, 'POLICY_MALFORMED');
      assert.match(e.message, /credential-bearing field/);
      assert.match(e.message, /apiToken/);
      assert.equal(e.message.includes('fixture-value-must-never-be-echoed'), false,
        'error message must never echo the credential value');
      return true;
    });
    const nested = fixtureJson('workspace-budget.fresh.json');
    const value = 'placeholder-value-never-echoed';
    nested.provenance[['access', 'Token'].join('')] = value;
    assert.throws(() => validateConsoleDeclaration(nested), (e) => {
      assert.equal(e.code, 'POLICY_MALFORMED');
      assert.match(e.message, /credential-bearing field/);
      assert.equal(e.message.includes(value), false);
      return true;
    });
  } finally { cleanup(dir); }
});

test('unknown keys, invalid refs, bad measures and malformed files fail closed', () => {
  const { dir, ctx } = projectFixture();
  try {
    installFixture(dir, 'workspace-budget.unknown-key.json');
    assert.throws(() => loadConsoleDeclaration(ctx),
      (e) => e.code === 'POLICY_MALFORMED' && /unknown key/.test(e.message));

    installFixture(dir, 'workspace-budget.invalid-ref.json');
    assert.throws(() => loadConsoleDeclaration(ctx),
      (e) => e.code === 'POLICY_MALFORMED' && /provenance\.ref/.test(e.message));

    const negative = fixtureJson('workspace-budget.fresh.json');
    negative.remaining.maxIterations = -1;
    assert.throws(() => validateConsoleDeclaration(negative),
      (e) => e.code === 'POLICY_MALFORMED' && /maxIterations/.test(e.message));

    const unknownMeasure = fixtureJson('workspace-budget.fresh.json');
    unknownMeasure.remaining.maxWidgets = 10;
    assert.throws(() => validateConsoleDeclaration(unknownMeasure),
      (e) => e.code === 'POLICY_MALFORMED' && /unknown measure/.test(e.message));

    const badExpiry = fixtureJson('workspace-budget.fresh.json');
    badExpiry.expiresAt = badExpiry.capturedAt;
    assert.throws(() => validateConsoleDeclaration(badExpiry),
      (e) => e.code === 'POLICY_MALFORMED' && /expiresAt/.test(e.message));

    const wrongSchema = fixtureJson('workspace-budget.fresh.json');
    wrongSchema.schemaVersion = 2;
    assert.throws(() => validateConsoleDeclaration(wrongSchema),
      (e) => e.code === 'POLICY_MALFORMED' && /schemaVersion/.test(e.message));

    const target = path.join(dir, ...DECL_REL.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, '{ not json');
    assert.throws(() => loadConsoleDeclaration(ctx),
      (e) => e.code === 'POLICY_MALFORMED' && /not valid JSON/.test(e.message));
  } finally { cleanup(dir); }
});

test('declaration cannot be a symlink', (t) => {
  const { dir, ctx } = projectFixture();
  const sibling = `${dir}-declaration`;
  try {
    writeFile(sibling, 'workspace-budget.json',
      fixtureText('workspace-budget.fresh.json'));
    const target = path.join(dir, ...DECL_REL.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (!trySymlink(path.join(sibling, 'workspace-budget.json'), target)) {
      t.skip('symlinks unsupported');
      return;
    }
    assert.throws(() => loadConsoleDeclaration(ctx),
      (e) => ['SYMLINK_REJECTED', 'POLICY_MALFORMED'].includes(e.code));
  } finally {
    cleanup(dir);
    cleanup(sibling);
  }
});

test('reader has no network, child-process or write surface', () => {
  const source = fs.readFileSync(SOURCE, 'utf8');
  assert.doesNotMatch(source, /\bfetch\s*\(/);
  assert.doesNotMatch(source, /node:(?:https?|net|dns|tls|child_process)/);
  assert.doesNotMatch(source, /from ['"](?:node:)?child_process['"]/);
  assert.doesNotMatch(source, /\b(?:writeFile|appendFile|writeFileSync|appendFileSync|applyJournaled\w*)\b/);
});
