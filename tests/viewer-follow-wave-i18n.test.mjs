// SPDX-License-Identifier: Apache-2.0
// Follow-wave ES i18n coverage (tasks 5eb20388 / 8feec8c7):
// - every curated (non-ECC-imported) manifest entry has an ES variant,
//   including the JSON profiles and the MCP descriptor;
// - translated JSON keeps canonical structure and localizes only the
//   human-readable fields;
// - glossary terms use preparacion / capturas de pantalla in ES resources.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MANIFEST = JSON.parse(fs.readFileSync(
  path.join(ROOT, 'resources', 'manifest.json'), 'utf8'));
const INVENTORY = JSON.parse(fs.readFileSync(
  path.join(ROOT, 'docs', 'ecc-agents-skills-inventory.json'), 'utf8'));
const CMD_RULE_INVENTORY = JSON.parse(fs.readFileSync(
  path.join(ROOT, 'docs', 'ecc-commands-rules-inventory.json'), 'utf8'));
const importedKeys = new Set([
  ...INVENTORY.entries,
  ...CMD_RULE_INVENTORY.entries,
]
  .filter((e) => e.status === 'imported' && e.finalId)
  .map((e) => `${e.kind}:${e.finalId}`));
const curated = MANIFEST.entries.filter(
  (e) => !importedKeys.has(`${e.kind}:${e.id}`));

function flatPath(manifestPath) {
  return manifestPath.replace(/^resources\//, '')
    .replace(/^(?:core|advanced|experimental)\//, '');
}

function esPath(entry) {
  return path.join(ROOT, 'resources', 'i18n', 'es', flatPath(entry.path));
}

test('curated manifest entries all have an ES translation (md + profiles/mcp JSON)', () => {
  assert.ok(curated.length >= 150, `expected curated catalog, got ${curated.length}`);
  const missing = curated
    .filter((e) => typeof e.path === 'string')
    .filter((e) => !fs.existsSync(esPath(e)))
    .map((e) => `${e.kind}:${e.id} -> ${flatPath(e.path)}`);
  assert.deepEqual(missing, []);
  assert.ok(curated.some((e) => e.kind === 'profile'));
  assert.ok(curated.some((e) => e.kind === 'mcp'));
});

test('translated profiles/mcp keep canonical structure and differ only in prose fields', () => {
  const jsonEntries = curated.filter(
    (e) => typeof e.path === 'string' && e.path.endsWith('.json'));
  assert.ok(jsonEntries.length >= 6);
  for (const entry of jsonEntries) {
    const canonical = JSON.parse(fs.readFileSync(
      path.join(ROOT, entry.path), 'utf8'));
    const translated = JSON.parse(fs.readFileSync(esPath(entry), 'utf8'));
    const localizable = entry.kind === 'profile' ? 'description' : 'notes';
    const rest = (doc) => {
      const copy = { ...doc };
      delete copy[localizable];
      return copy;
    };
    assert.deepEqual(rest(translated), rest(canonical),
      `${entry.kind}:${entry.id} ES JSON must keep canonical structure`);
    assert.equal(typeof translated[localizable], 'string');
    assert.ok(translated[localizable].trim().length > 0);
    assert.notEqual(translated[localizable], canonical[localizable],
      `${entry.kind}:${entry.id} ${localizable} must be translated`);
  }
});

test('glossary terms preparacion and capturas de pantalla are used in ES resources', () => {
  const read = (rel) => fs.readFileSync(
    path.join(ROOT, 'resources', 'i18n', 'es', rel), 'utf8');
  assert.match(read('references/backlog-format.md'),
    /preparación por dependencias/);
  assert.doesNotMatch(read('references/backlog-format.md'),
    /disponibilidad por dependencias/);
  assert.doesNotMatch(read('references/reference-maintenance.md'),
    /ship-readiness/);
  assert.match(read('references/reference-maintenance.md'),
    /preparación para release/);

  for (const rel of [
    'prompts/research-brief.md',
    'references/agentic-security-guide.md',
    'references/ocr-review.md',
    'references/mcp-tools.md',
    'references/model-routing-categories.md',
    'commands/audit-web-performance.md',
  ]) {
    const text = read(rel);
    assert.match(text, /capturas? de pantalla/,
      `${rel} must name screenshot as captura de pantalla`);
  }
  assert.doesNotMatch(read('prompts/research-brief.md'),
    /capturas vía/);
  assert.doesNotMatch(read('references/ocr-review.md'),
    /\bcapturas?\b(?! de pantalla)/i);
});

test('ES resource anchors cover the new JSON translations and manifest bump', () => {
  const manifest = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'resources', 'manifest.json'), 'utf8'));
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.notEqual(manifest.version, '0.2.5');
  const anchors = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'src', 'i18n', 'anchors', 'es.json'), 'utf8'));
  for (const rel of [
    'profiles/core.json', 'profiles/web.json', 'profiles/rust.json',
    'profiles/python.json', 'profiles/database.json', 'mcps/scopegrain.json',
  ]) {
    assert.ok(anchors.entries[rel], `missing anchor for ${rel}`);
    assert.match(anchors.entries[rel].sourceSha256, /^[0-9a-f]{64}$/);
  }
  assert.equal(anchors.manifestVersion, manifest.version);
});
