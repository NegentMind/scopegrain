// SPDX-License-Identifier: Apache-2.0
// Documentation reconciliation gate for the 2026-12-31 product wave:
// local-first + opt-in export, optional areas, experimental hidden repo view,
// unified reports (outcome/report V2 + deprecated aliases) and clean policy.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('local-first single-operator positioning replaces team promises', () => {
  const es = read('README.md');
  const en = read('README.en.md');
  assert.match(es, /local-first.*operador único/is);
  assert.match(en, /local-first.*single.operator/is);
  assert.ok(!/^\s*- \*\*Para:\*\* equipos/m.test(es));
  assert.ok(!/^\s*- \*\*For:\*\* teams/m.test(en));
  assert.match(es, /evidence-export\.md/);
  assert.match(en, /evidence-export\.md/);
  const product = read('PRODUCT.md');
  assert.match(product, /CLOSEs verificados por operador y semana/);
  assert.ok(!product.includes('Outcomes verificados por equipo y semana'));
  assert.ok(!product.includes('se adapta a 17 herramientas'));
  assert.match(product, /export opt-in/);
  assert.match(product, /18 vistas/);
  assert.match(product, /experimental\.viewer\.repo/);
});

test('SECURITY declares the current 0.2.x line; stale 0.1.x claim is gone', () => {
  const security = read('SECURITY.md');
  assert.match(security, /`0\.2\.x` series/);
  assert.ok(!security.includes('`0.1.x` series'));
});

test('evidence export documents an opt-in read-only schema without sync promises', () => {
  for (const rel of ['docs/evidence-export.md', 'docs/en/evidence-export.md']) {
    const doc = read(rel);
    assert.match(doc, /scopegrain-evidence-export/);
    assert.match(doc, /"schemaVersion": 1/);
    assert.match(doc, /"authenticated": false/);
    assert.match(doc, /declared-not-authenticated/);
    assert.match(doc, /no multi-user sync|no existe\s+sincronización multiusuario/i);
    assert.match(doc, /export/);
    // The JSON example is valid JSON and closed at the schema level.
    const block = /```json\n([\s\S]*?)\n```/.exec(doc);
    assert.ok(block, `missing JSON example in ${rel}`);
    const example = JSON.parse(block[1]);
    assert.equal(example.format, 'scopegrain-evidence-export');
    assert.equal(example.schemaVersion, 1);
    assert.equal(example.integrity.authenticated, false);
    assert.equal(example.trust.identity, 'declared-not-authenticated');
    assert.ok(Array.isArray(example.records.tasks));
  }
});

test('product positioning records the verified landscape sources and next review criterion', () => {
  for (const [rel, marker] of [
    ['docs/internal/product-positioning.md', /2027-03-31/],
    ['docs/internal/en/product-positioning.md', /2027-03-31/],
  ]) {
    const doc = read(rel);
    assert.match(doc, /2026-12-31/);
    assert.match(doc, /acceso web|web access/i);
    assert.match(doc, /https:\/\//);
    assert.match(doc, /arXiv:2611\.05094/);
    assert.match(doc, marker);
    assert.match(doc, /checklist/i);
    assert.match(doc, /local-first/i);
    assert.match(doc, /export opt-in|opt-in read-only export/i);
    assert.match(doc, /ADR 0010/);
    assert.match(doc, /ADR 0011/);
  }
});

test('glossary, viewer and architecture stay coherent with the simplifications', () => {
  for (const rel of ['docs/glossary.md', 'docs/en/glossary.md']) {
    const doc = read(rel);
    assert.match(doc, /opcional|optional/i);
    assert.match(doc, /outcome \/ report V2/);
    assert.match(doc, /experimental\.viewer\.repo/);
  }
  for (const rel of ['docs/viewer.md', 'docs/en/viewer.md']) {
    const doc = read(rel);
    assert.match(doc, /18 vistas por defecto|18 default views/i);
    assert.match(doc, /experimental\.viewer\.repo/);
    assert.doesNotMatch(doc, /^### Que SI puede hacer el usuario en las 19 vistas$/m);
  }
  for (const rel of ['docs/internal/architecture.md', 'docs/internal/en/architecture.md']) {
    const doc = read(rel);
    assert.match(doc, /areas son opcionales|Areas are optional/i);
    assert.match(doc, /solo maquina|machine-only/i);
    assert.match(doc, /ADR 0010/);
    assert.match(doc, /ADR 0011/);
  }
  for (const rel of ['docs/internal/review-and-reports.md', 'docs/internal/en/review-and-reports.md']) {
    const doc = read(rel);
    assert.match(doc, /outcome create/);
    assert.match(doc, /report V2/);
    assert.match(doc, /report save/);
    assert.match(doc, /artifact add report/);
    assert.match(doc, /deprecat/i);
  }
});

test('ADR records exist and are indexed exactly once', () => {
  const index = read('docs/adr/README.md');
  for (const file of ['0010-product-simplifications.md',
    '0011-local-first-and-evidence-export.md']) {
    assert.ok(fs.existsSync(new URL(`../docs/adr/${file}`, import.meta.url)), file);
    const count = index.split(`](${file})`).length - 1;
    assert.equal(count, 1, `${file} must be indexed once`);
  }
  assert.match(read('docs/adr/0010-product-simplifications.md'),
    /^# ADR 0010:/);
  assert.match(read('docs/adr/0011-local-first-and-evidence-export.md'),
    /^# ADR 0011:/);
});

test('demo and MCP HTTP evaluation are marked historical, not current claims', () => {
  const demo = read('docs/internal/demo/README.md');
  assert.match(demo, /Evidencia histórica|Historical evidence/i);
  const transcript = read('docs/internal/demo/transcript.md');
  assert.match(transcript, /Nota histórica|Historical note/i);
  for (const rel of ['docs/internal/mcp-http-eval.md', 'docs/internal/en/mcp-http-eval.md']) {
    const doc = read(rel);
    assert.match(doc, /histórico|Historical document/i);
    assert.match(doc, /mcp --http/);
  }
});
