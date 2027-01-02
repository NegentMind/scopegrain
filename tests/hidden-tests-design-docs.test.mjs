// SPDX-License-Identifier: Apache-2.0
// Focused coverage for the hidden-test acceptance design record (task
// 81c7c725, recommendation G10): ES/EN pair, index links, and every numeric
// claim recomputed from the fixture and its archived measurement so the docs
// cannot drift from eval/benchmarks/hidden-tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadCorpus,
  validateCorpus,
} from '../eval/benchmarks/hidden-tests/runner.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const readDoc = (rel) => fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8');
const ES = 'docs/internal/hidden-tests-design.md';
const EN = 'docs/internal/en/hidden-tests-design.md';
const FIXTURE_README = 'eval/benchmarks/hidden-tests/README.md';

const results = JSON.parse(readDoc('eval/benchmarks/hidden-tests/results.json'));
const info = validateCorpus(loadCorpus());

function ratio(executorId, armId) {
  const arm = results.summary.byExecutorArm[executorId][armId];
  return `${arm.solved}/${arm.total}`;
}

function rate(executorId, armId) {
  const arm = results.summary.byExecutorArm[executorId][armId];
  return `${arm.solved}/${arm.total} (solve rate ${arm.solveRate.toFixed(1)})`;
}

test('design record exists in ES/EN and cites the G10 recommendation', () => {
  for (const rel of [ES, EN]) {
    const doc = readDoc(rel);
    for (const needle of [
      '81c7c725', 'G10', 'Mathews & Nagappan', 'ASE 2024',
      'public-only', 'public-and-hidden', 'reference', 'public-overfit',
      'model: null', 'hiddenPathsPresentBeforeGrading',
      'eval/benchmarks/hidden-tests',
    ]) {
      assert.ok(doc.includes(needle), `${rel} omits ${needle}`);
    }
  }
  assert.ok(readDoc(ES).includes('## 9. Límites de este entregable'));
  assert.ok(readDoc(EN).includes('## 9. Limits of this deliverable'));
  assert.ok(readDoc(EN).includes(
    'translated-from: docs/internal/hidden-tests-design.md @ 2027-01-02'));
  assert.ok(readDoc(ES).includes('Ninguno es un modelo.'));
  assert.ok(readDoc(EN).includes('Neither profile is a model.'));
});

test('design record numbers match the archived deterministic measurement', () => {
  const es = readDoc(ES);
  const en = readDoc(EN);
  const both = [
    `total: ${results.summary.total}`,
    `success: ${results.summary.success}`,
    `failed: ${results.summary.failed}`,
    'hiddenPathsPresentBeforeGrading: []',
    rate('reference', 'public-only'),
    rate('reference', 'public-and-hidden'),
    rate('public-overfit', 'public-only'),
    rate('public-overfit', 'public-and-hidden'),
    `| \`reference\` | ${rate('reference', 'public-only')} | `
      + `${rate('reference', 'public-and-hidden')} | `
      + `${results.summary.falsePassRate.reference} | `
      + `${results.summary.hiddenGap.reference} |`,
    `| \`public-overfit\` | ${rate('public-overfit', 'public-only')} | `
      + `${rate('public-overfit', 'public-and-hidden')} | `
      + `${results.summary.falsePassRate['public-overfit']} | `
      + `${results.summary.hiddenGap['public-overfit']} |`,
  ];
  for (const needle of both) {
    assert.ok(es.includes(needle), `${ES} omits ${needle}`);
    assert.ok(en.includes(needle), `${EN} omits ${needle}`);
  }
  for (const [esNeedle, enNeedle] of [
    [`${info.tasks} tareas`, `${info.tasks} tasks`],
    [`${info.clauses} cláusulas de contrato`, `${info.clauses} contract clauses`],
    [`${info.hiddenAssertions} aserciones ocultas`, `${info.hiddenAssertions} hidden assertions`],
    [`${info.runs} ejecuciones`, `${info.runs} runs`],
  ]) {
    assert.ok(es.includes(esNeedle), `${ES} omits ${esNeedle}`);
    assert.ok(en.includes(enNeedle), `${EN} omits ${enNeedle}`);
  }
});

test('fixture README and benchmark standard record the instrument and its limits', () => {
  const readme = readDoc(FIXTURE_README);
  for (const needle of [
    '81c7c725', 'G10', 'model: null', 'deterministic-simulated',
    'public-only', 'public-and-hidden', 'reference', 'public-overfit',
    ratio('reference', 'public-only'),
    ratio('public-overfit', 'public-and-hidden'),
    'ninguna corrida con modelo', 'capacidad de producto',
  ]) {
    assert.ok(readme.includes(needle), `${FIXTURE_README} omits ${needle}`);
  }
  const standard = readDoc('eval/benchmarks/README.md');
  assert.ok(standard.includes('hidden-tests/README.md'));
  assert.ok(standard.includes('G10'));
  assert.ok(standard.includes('public-and-hidden'));
});

test('internal and public indexes link the design record in ES and EN', () => {
  for (const [rel, link] of [
    ['docs/internal/README.md', 'hidden-tests-design.md'],
    ['docs/internal/en/README.md', 'hidden-tests-design.md'],
    ['docs/index.md', 'internal/hidden-tests-design.md'],
    ['docs/en/index.md', '../internal/en/hidden-tests-design.md'],
  ]) {
    const doc = readDoc(rel);
    assert.ok(doc.includes(link), `${rel} omits ${link}`);
  }
});

test('the design record link targets exist inside the repository', () => {
  for (const [base, link] of [
    ['docs/internal', '../../eval/benchmarks/hidden-tests/README.md'],
    ['docs/internal/en', '../../../eval/benchmarks/hidden-tests/README.md'],
  ]) {
    const resolved = path.resolve(ROOT, base, link);
    assert.ok(fs.existsSync(resolved), `${base} -> ${link} must resolve`);
  }
});
