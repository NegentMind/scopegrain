// SPDX-License-Identifier: Apache-2.0
// i18n parity: every translation under resources/i18n/<locale>/ must mirror a
// canonical resource in exactly one tier (core|advanced|experimental). An
// orphan translation (no canonical source) is drift: it has outlived the
// content it translated. A translation mirrored in two tiers is ambiguous:
// the canonical path is no longer unique. English is canonical in the tiers;
// resources/i18n only holds the translated locales.
//
// The canonical source of truth is resources/manifest.json: its `entries`
// are the canonical resources grouped by tier (see resources/README.md), and
// each entry declares both its `tier` and its `resources/<tier>/...` path.
// A file that merely exists on disk under a tier is NOT a canonical resource
// until the manifest declares it, so parity is checked against the manifest,
// not against a filesystem walk of the tiers (the walk would let a
// translation mirror an undeclared disk file and mask the drift).
//
// The ES locale is pinned to exist with at least one translation: deriving
// the per-locale tests only from directories present on disk passes
// vacuously (registering no test at all) when the locale disappears. Which
// canonical resources have an ES translation (coverage) is deliberately NOT
// pinned here; that decision is deferred (task 257) and out of this scope.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RESOURCES = path.join(ROOT, 'resources');
const I18N = path.join(RESOURCES, 'i18n');
const MANIFEST = path.join(RESOURCES, 'manifest.json');
const TIERS = ['core', 'advanced', 'experimental'];
const LOCALE_META = 'README.md'; // top-level locale meta, not a translation

function walkFiles(root, rel = '') {
  const out = [];
  const dir = path.join(root, rel);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const next = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walkFiles(root, next));
    // Symlinks are listed as leaves too: silently skipping them would let a
    // symlinked translation (or canonical file) evade parity entirely.
    else if (entry.isFile() || entry.isSymbolicLink()) out.push(next);
  }
  return out;
}

// Manifest entries grouped by rel path (relative to a tier root):
// rel -> entries declaring it. An entry is well-formed for parity only when
// its path is resources/<tier>/<rel...> and the declared tier matches the
// path tier; anything else cannot prove a unique canonical tier.
function canonicalByRel() {
  const entries = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')).entries ?? [];
  const map = new Map();
  const malformed = [];
  for (const e of entries) {
    const seg = typeof e.path === 'string' ? e.path.split('/') : [];
    if (seg[0] !== 'resources' || !TIERS.includes(seg[1]) || seg.length < 3
      || e.tier !== seg[1]) {
      malformed.push(`${e.kind}/${e.id}: ${e.path} (declared tier ${e.tier})`);
      continue;
    }
    const rel = seg.slice(2).join('/');
    if (!map.has(rel)) map.set(rel, []);
    map.get(rel).push(e);
  }
  return { map, malformed, count: entries.length };
}

const LOCALES = fs.existsSync(I18N)
  ? fs.readdirSync(I18N, { withFileTypes: true })
    .filter((e) => e.isDirectory()).map((e) => e.name)
  : [];

// Registered unconditionally (not via the LOCALES loop below) so that a
// missing or emptied es locale fails instead of registering no test.
test('i18n/es: locale exists with at least one translation', () => {
  const root = path.join(I18N, 'es');
  assert.ok(fs.existsSync(root) && fs.lstatSync(root).isDirectory(),
    'missing locale directory: resources/i18n/es');
  const translations = walkFiles(root).filter((rel) => rel !== LOCALE_META);
  assert.ok(translations.length > 0,
    'locale es carries no translation (only README.md?)');
});

for (const locale of LOCALES) {
  test(`i18n/${locale}: every translation mirrors exactly one canonical resource`, () => {
    const { map: canonical, malformed, count } = canonicalByRel();
    assert.ok(count > 0, 'resources/manifest.json declares no entries');
    assert.deepEqual(malformed, [],
      'manifest entries whose path tier disagrees with the declared tier');
    const orphans = [];
    const ambiguous = [];
    const missingCanonical = [];
    for (const rel of walkFiles(path.join(I18N, locale))) {
      if (rel === LOCALE_META) continue; // locale meta, not a translation
      const entries = canonical.get(rel);
      if (!entries) orphans.push(rel);
      else if (entries.length > 1) {
        ambiguous.push(`${rel} (${entries.map((e) => e.tier).join(', ')})`);
      } else if (!fs.existsSync(path.join(ROOT, entries[0].path))) {
        missingCanonical.push(`${rel} -> ${entries[0].path}`);
      }
    }
    assert.deepEqual(orphans, [],
      `orphan ${locale} translations with no canonical source`);
    assert.deepEqual(ambiguous, [],
      `ambiguous ${locale} translations duplicated across tiers`);
    assert.deepEqual(missingCanonical, [],
      `${locale} translations whose canonical file is missing on disk`);
  });

  test(`i18n/${locale}: translations are non-empty UTF-8`, () => {
    const root = path.join(I18N, locale);
    // Fatal decoding: readFileSync(bytes, 'utf8') silently replaces invalid
    // sequences, so a lossy decode would pass corrupt translations. Every
    // translation file is checked (not only .md), so a future text format
    // (e.g. a .json locale descriptor) cannot evade the check by extension.
    const decoder = new TextDecoder('utf-8', { fatal: true });
    for (const rel of walkFiles(root)) {
      let text;
      try {
        text = decoder.decode(fs.readFileSync(path.join(root, rel)));
      } catch {
        assert.fail(`invalid UTF-8 translation: ${locale}/${rel}`);
      }
      assert.ok(text.trim().length > 0, `empty translation: ${locale}/${rel}`);
    }
  });
}
