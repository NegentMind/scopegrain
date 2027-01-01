// SPDX-License-Identifier: Apache-2.0
// Documentation gate for task 53259281 (ADR 0014): pre-1.0 surface freeze,
// deprecation window, experimental surfaces, 1.0 exit criteria and host
// application stay aligned between ES/EN policy, ADR index and public docs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const exists = (rel) => fs.existsSync(new URL(`../${rel}`, import.meta.url));

const ADR = 'docs/adr/0014-deprecation-policy-and-feature-freeze.md';
const POLICY = ['docs/deprecation-policy.md', 'docs/en/deprecation-policy.md'];

test('deprecation policy exists in ES and EN and covers freeze, window and 1.0 exit', () => {
  for (const rel of POLICY) {
    assert.ok(exists(rel), `${rel} must exist`);
  }
  const es = read('docs/deprecation-policy.md');
  const en = read('docs/en/deprecation-policy.md');
  for (const marker of [
    'congelacion', 'Excepciones', 'al menos una release minor',
    'ADR 0014', 'OpenCode Console', 'ECC', 'VantaDB',
    'experimental.viewer.repo', 'Criterios de salida a 1.0',
    'Aplicacion a hosts', 'docs-cli-drift', 'check-doc-claims',
    'OpenCode V2', 'generic',
  ]) {
    assert.ok(es.includes(marker), `ES policy missing ${marker}`);
  }
  for (const marker of [
    'feature freeze', 'Exceptions', 'at least one minor release',
    'ADR 0014', 'OpenCode Console', 'ECC', 'VantaDB',
    'experimental.viewer.repo', '1.0 exit criteria',
    'Hosts application', 'docs-cli-drift', 'check-doc-claims',
    'OpenCode V2', 'generic',
  ]) {
    assert.ok(en.includes(marker), `EN policy missing ${marker}`);
  }
  assert.match(read('docs/en/deprecation-policy.md'),
    /^<!-- translated-from: docs\/deprecation-policy\.md @ 2026-12-31 -->/);
});

test('ADR 0014 is recorded, indexed once and links to the policy', () => {
  assert.ok(exists(ADR), 'ADR 0014 must exist');
  const adr = read(ADR);
  assert.match(adr, /^# ADR 0014:/);
  assert.match(adr, /^- Status: accepted$/m);
  assert.match(adr, /^- Rationale: documented$/m);
  assert.match(adr, /docs\/deprecation-policy\.md/);
  const index = read('docs/adr/README.md');
  const link = '](' + '0014-deprecation-policy-and-feature-freeze.md)';
  assert.equal(index.split(link).length - 1, 1,
    'ADR 0014 must be indexed exactly once');
});

test('product contract no longer presents the window as a pending proposal', () => {
  const es = read('docs/internal/product-contract.md');
  const en = read('docs/internal/en/product-contract.md');
  assert.ok(!es.includes('Propuesta pendiente de aprobacion del owner'));
  assert.ok(!en.includes('Proposal pending owner approval'));
  for (const doc of [es, en]) {
    assert.match(doc, /ADR 0014/);
    assert.match(doc, /deprecation-policy\.md/);
  }
  assert.match(es, /Aprobado por el owner \(2026-12-31/);
  assert.match(en, /Approved by the owner \(2026-12-31/);
});

test('public docs link the policy and ADR without contradiction', () => {
  for (const rel of ['docs/index.md', 'docs/en/index.md']) {
    assert.match(read(rel), /deprecation-policy\.md/, `${rel} must list the policy`);
  }
  for (const rel of ['README.md', 'README.en.md']) {
    assert.match(read(rel), /deprecation-policy\.md/, `${rel} must link the policy`);
  }
  for (const rel of ['docs/cli-reference.md', 'docs/en/cli-reference.md']) {
    assert.match(read(rel), /deprecation-policy\.md/, `${rel} must link the policy`);
    assert.match(read(rel), /ADR 0014/);
  }
  for (const rel of [
    'docs/native-hosts.md', 'docs/en/native-hosts.md',
    'docs/compatibility.md', 'docs/en/compatibility.md',
  ]) {
    const doc = read(rel);
    assert.match(doc, /0014-deprecation-policy-and-feature-freeze\.md/, rel);
    assert.match(doc, /deprecation-policy\.md/, rel);
  }
});
