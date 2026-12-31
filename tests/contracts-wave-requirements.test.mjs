// SPDX-License-Identifier: Apache-2.0
// Requirement IDs, orphan detection and capability evidence traceability
// (task dd3c6ed8). The gate runs on the real docs and on synthetic fixtures
// that exercise each failure mode.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRequirements } from '../scripts/check-requirements.mjs';
import { cleanup, makeTempDir, writeFile } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const ES_TRACE = [
  '| ID | Requisito o capacidad | Estado | Test o verificador |',
  '| --- | --- | --- | --- |',
  '| R01 | Requisito uno | presente | `tests/example.test.mjs` |',
  '| MVP-01 | Capacidad mvp | presente | `tests/example.test.mjs` |',
  '| CAP-01 | Capacidad uno | presente | `tests/example.test.mjs` |',
].join('\n');
const EN_TRACE = [
  '| ID | Requirement or capability | Status | Test or verifier |',
  '| --- | --- | --- | --- |',
  '| R01 | Requirement one | present | `tests/example.test.mjs` |',
  '| MVP-01 | Mvp capability | present | `tests/example.test.mjs` |',
  '| CAP-01 | Capability one | present | `tests/example.test.mjs` |',
].join('\n');

function fixture(overrides = {}) {
  const root = makeTempDir('requirements');
  const files = {
    'docs/internal/product-contract.md': '| ID | Requisito | Evidencia |\n| --- | --- | --- |\n| R01 | Uno | Evidencia |\n',
    'docs/internal/en/product-contract.md': '| ID | Requirement | Evidence |\n| --- | --- | --- |\n| R01 | One | Evidence |\n',
    'docs/mvp.md': '# MVP\n\n- **MVP-01** — Una capacidad.\n',
    'docs/en/mvp.md': '# MVP\n\n- **MVP-01** — One capability.\n',
    'docs/capability-map.md': `# Mapa\n\n${ES_TRACE}\n`,
    'docs/en/capability-map.md': `# Map\n\n${EN_TRACE}\n`,
    'tests/example.test.mjs': "import test from 'node:test';\ntest('example', () => {});\n",
    'package.json': JSON.stringify({ scripts: { test: 'node --test tests/*.test.mjs' } }),
    '.github/workflows/verify.yml': 'name: verify\n',
  };
  for (const [rel, content] of Object.entries({ ...files, ...overrides })) {
    if (content === null) continue;
    writeFile(root, rel, content);
  }
  return root;
}

test('real repository requirement traceability passes and CI wires the gate', () => {
  const result = checkRequirements();
  assert.equal(result.ok, true, result.errors.join('\n'));
  assert.ok(result.counts.requirements >= 24);
  assert.ok(result.counts.capabilities >= 16);
  assert.ok(result.counts.evidenceLinks >= 40);
  const verify = fs.readFileSync(
    path.join(ROOT, '.github/workflows/verify.yml'), 'utf8');
  assert.match(verify, /scripts\/check-requirements\.mjs/);
});

test('a valid minimal fixture passes', () => {
  const root = fixture();
  try {
    const result = checkRequirements({ root });
    assert.equal(result.ok, true, result.errors.join('\n'));
  } finally { cleanup(root); }
});

test('a document citing an unknown ID fails', () => {
  const root = fixture({ 'docs/mvp.md': '# MVP\n\n- **MVP-01** — Ver R99.\n' });
  try {
    const result = checkRequirements({ root });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => e.includes("cites unknown ID 'R99'")),
      result.errors.join('\n'));
  } finally { cleanup(root); }
});

test('a requirement without a traceability row is an orphan', () => {
  const root = fixture({
    'docs/capability-map.md': `# Mapa\n\n${ES_TRACE
      .split('\n').filter((line) => !line.includes('MVP-01')).join('\n')}\n`,
  });
  try {
    const result = checkRequirements({ root });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => e.includes('orphan: requirement MVP-01')),
      result.errors.join('\n'));
  } finally { cleanup(root); }
});

test('a requirement missing from the EN pair is an orphan', () => {
  const root = fixture({ 'docs/en/mvp.md': '# MVP\n\nNo identified item.\n' });
  try {
    const result = checkRequirements({ root });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => e.includes('orphan: MVP-01')
      && e.includes('missing from docs/en/mvp.md')), result.errors.join('\n'));
  } finally { cleanup(root); }
});

test('a present capability without evidence fails and a missing test path fails', () => {
  const noEvidence = fixture({
    'docs/capability-map.md': `# Mapa\n\n${ES_TRACE.replace(
      '| CAP-01 | Capacidad uno | presente | `tests/example.test.mjs` |',
      '| CAP-01 | Capacidad uno | presente | — |')}\n`,
  });
  try {
    const result = checkRequirements({ root: noEvidence });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => e.includes('CAP-01')
      && e.includes('without test or verifier')), result.errors.join('\n'));
  } finally { cleanup(noEvidence); }

  const missingPath = fixture({
    'docs/capability-map.md': `# Mapa\n\n${ES_TRACE.replace(
      '| CAP-01 | Capacidad uno | presente | `tests/example.test.mjs` |',
      '| CAP-01 | Capacidad uno | presente | `tests/missing.test.mjs` |')}\n`,
  });
  try {
    const result = checkRequirements({ root: missingPath });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) =>
      e.includes('evidence file does not exist: tests/missing.test.mjs')),
    result.errors.join('\n'));
  } finally { cleanup(missingPath); }
});

test('a verifier script must exist and be wired into package.json or CI', () => {
  const baseOverrides = {
    'scripts/check-example.mjs': "console.log('ok');\n",
    'docs/capability-map.md': `# Mapa\n\n${ES_TRACE.replace(
      '| CAP-01 | Capacidad uno | presente | `tests/example.test.mjs` |',
      '| CAP-01 | Capacidad uno | presente | `scripts/check-example.mjs` |')}\n`,
  };
  const unwired = fixture(baseOverrides);
  try {
    const result = checkRequirements({ root: unwired });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) =>
      e.includes('verifier script is not wired')), result.errors.join('\n'));
  } finally { cleanup(unwired); }

  const wired = fixture({
    ...baseOverrides,
    'package.json': JSON.stringify({
      scripts: {
        test: 'node --test tests/*.test.mjs',
        'example:check': 'node scripts/check-example.mjs',
      },
    }),
  });
  try {
    const result = checkRequirements({ root: wired });
    assert.equal(result.ok, true, result.errors.join('\n'));
  } finally { cleanup(wired); }
});
