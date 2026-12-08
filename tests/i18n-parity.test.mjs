// SPDX-License-Identifier: Apache-2.0
// i18n parity: every translation under resources/i18n/<locale>/ must mirror a
// canonical resource in exactly one tier (core|advanced|experimental). An
// orphan translation (no canonical source) is drift: it has outlived the
// content it translated. A translation mirrored in two tiers is ambiguous:
// the canonical path is no longer unique. English is canonical in the tiers;
// resources/i18n only holds the translated locales.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RESOURCES = path.join(ROOT, 'resources');
const I18N = path.join(RESOURCES, 'i18n');
const TIERS = ['core', 'advanced', 'experimental'];

function walkFiles(root, rel = '') {
  const out = [];
  const dir = path.join(root, rel);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const next = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walkFiles(root, next));
    else if (entry.isFile()) out.push(next);
  }
  return out;
}

// rel path (relative to a tier root) -> list of tiers that declare it.
function canonicalTiers() {
  const map = new Map();
  for (const tier of TIERS) {
    const root = path.join(RESOURCES, tier);
    if (!fs.existsSync(root)) continue;
    for (const rel of walkFiles(root)) {
      if (!map.has(rel)) map.set(rel, []);
      map.get(rel).push(tier);
    }
  }
  return map;
}

const LOCALES = fs.existsSync(I18N)
  ? fs.readdirSync(I18N, { withFileTypes: true })
    .filter((e) => e.isDirectory()).map((e) => e.name)
  : [];

for (const locale of LOCALES) {
  test(`i18n/${locale}: every translation mirrors exactly one canonical resource`, () => {
    const canonical = canonicalTiers();
    const orphans = [];
    const ambiguous = [];
    for (const rel of walkFiles(path.join(I18N, locale))) {
      if (rel === 'README.md') continue; // locale meta, not a translation
      const tiers = canonical.get(rel);
      if (!tiers) orphans.push(rel);
      else if (tiers.length > 1) ambiguous.push(`${rel} (${tiers.join(', ')})`);
    }
    assert.deepEqual(orphans, [],
      `orphan ${locale} translations with no canonical source`);
    assert.deepEqual(ambiguous, [],
      `ambiguous ${locale} translations duplicated across tiers`);
  });

  test(`i18n/${locale}: translations are non-empty UTF-8`, () => {
    const root = path.join(I18N, locale);
    for (const rel of walkFiles(root)) {
      if (!rel.endsWith('.md')) continue;
      const text = fs.readFileSync(path.join(root, rel), 'utf8');
      assert.ok(text.trim().length > 0, `empty translation: ${locale}/${rel}`);
    }
  });
}
