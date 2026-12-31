// SPDX-License-Identifier: Apache-2.0
// Translation provenance anchors: each resources/i18n/<locale>/ file is
// pinned to the sha256 of the canonical resource it mirrored at translation
// time. Metadata lives in src/i18n/anchors/<locale>.json (outside the
// locale tree, so i18n parity never mistakes it for a translation and the
// canonical catalog count stays unchanged). Nothing here changes resource
// resolution: it is a read-only audit plus an explicit fallback helper.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { err } from './errors.mjs';

const TIERS = ['core', 'advanced', 'experimental'];
const LOCALE_META = 'README.md';

export function anchorsRel(locale = 'es') {
  return `src/i18n/anchors/${locale}.json`;
}

function sha256Hex(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function walkFiles(rootDir, rel = '') {
  const abs = path.join(rootDir, rel);
  const out = [];
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const next = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walkFiles(rootDir, next));
    else if (entry.isFile() || entry.isSymbolicLink()) out.push(next);
  }
  return out;
}

// Canonical resource rel (tier-root relative) -> manifest path, identical to
// the mapping i18n-parity uses.
export function canonicalRelMap({ installRoot = process.cwd() } = {}) {
  const manifestAbs = path.join(installRoot, 'resources', 'manifest.json');
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestAbs, 'utf8'));
  } catch (e) {
    throw err('MALFORMED_JSON', `i18n anchors: cannot read ${manifestAbs}`);
  }
  const map = new Map();
  for (const e of manifest.entries ?? []) {
    const seg = typeof e.path === 'string' ? e.path.split('/') : [];
    if (seg[0] !== 'resources' || !TIERS.includes(seg[1]) || seg.length < 3
        || e.tier !== seg[1]) continue;
    const rel = seg.slice(2).join('/');
    if (!map.has(rel)) map.set(rel, e.path);
  }
  return map;
}

export function loadI18nAnchors({ installRoot = process.cwd(), locale = 'es',
  anchors = null } = {}) {
  if (anchors !== null) return anchors;
  const abs = path.join(installRoot, anchorsRel(locale));
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (e) {
    throw err('I18N_ANCHOR_MALFORMED',
      `i18n anchors for '${locale}' are missing or malformed: ${abs}`);
  }
  if (parsed === null || typeof parsed !== 'object'
      || parsed.schemaVersion !== 1 || parsed.locale !== locale
      || parsed.entries === null || typeof parsed.entries !== 'object'
      || Array.isArray(parsed.entries)) {
    throw err('I18N_ANCHOR_MALFORMED',
      `i18n anchors for '${locale}' have an unexpected shape`);
  }
  return parsed;
}

// Audit every translation of one locale against its canonical source hash.
// Read-only: a changed canonical file marks the translation STALE, never
// silently fresh. Stale or unanchored translations are reported, not
// deleted (existing resolution keeps working unchanged).
export function checkI18nAnchors({ installRoot = process.cwd(), locale = 'es',
  anchors = null } = {}) {
  const doc = loadI18nAnchors({ installRoot, locale, anchors });
  const canonical = canonicalRelMap({ installRoot });
  const localeRoot = path.join(installRoot, 'resources', 'i18n', locale);
  if (!fs.existsSync(localeRoot)) {
    return { ok: false, locale, total: 0, fresh: 0, stale: [],
      missingAnchors: [], orphanTranslations: [], missingCanonical: [],
      orphanAnchors: [], detail: `missing locale directory: resources/i18n/${locale}` };
  }
  const translations = walkFiles(localeRoot).filter((r) => r !== LOCALE_META);
  const seen = new Set(translations);
  const stale = [];
  const missingAnchors = [];
  const orphanTranslations = [];
  const missingCanonical = [];
  let fresh = 0;
  for (const rel of translations) {
    const canonicalPath = canonical.get(rel);
    if (!canonicalPath) { orphanTranslations.push(rel); continue; }
    const anchor = doc.entries[rel];
    if (!anchor) { missingAnchors.push(rel); continue; }
    const sourcePath = anchor.sourcePath ?? canonicalPath;
    const abs = path.join(installRoot, sourcePath);
    let currentSha256;
    try {
      currentSha256 = sha256Hex(fs.readFileSync(abs));
    } catch {
      missingCanonical.push(`${rel} -> ${sourcePath}`);
      continue;
    }
    if (currentSha256 !== anchor.sourceSha256) {
      stale.push({ rel, sourcePath,
        anchoredSha256: anchor.sourceSha256 ?? null,
        currentSha256 });
    } else {
      fresh += 1;
    }
  }
  const orphanAnchors = Object.keys(doc.entries)
    .filter((rel) => !seen.has(rel)).sort();
  const ok = stale.length === 0 && missingAnchors.length === 0
    && orphanTranslations.length === 0 && missingCanonical.length === 0
    && orphanAnchors.length === 0;
  return {
    ok, locale, total: translations.length, fresh, stale,
    missingAnchors: missingAnchors.sort(),
    orphanTranslations: orphanTranslations.sort(),
    missingCanonical: missingCanonical.sort(),
    orphanAnchors,
    detail: ok ? `${translations.length} translations fresh against canonical hashes`
      : `stale ${stale.length}, unanchored ${missingAnchors.length}, `
        + `orphan ${orphanTranslations.length}, missing canonical ${missingCanonical.length}`,
  };
}

// Fallback policy: serve the translation only while its anchor is fresh;
// otherwise return the canonical resource path with stale:true so callers
// warn and show the canonical content instead of silently stale text.
/**
 * @param {{ installRoot?: string, locale?: string, rel?: string, anchors?: any }} [options]
 */
export function resolveI18nTranslation({ installRoot = process.cwd(),
  locale = 'es', rel, anchors = null } = {}) {
  const canonical = canonicalRelMap({ installRoot });
  const sourcePath = canonical.get(rel);
  if (!sourcePath) {
    return { found: false, reason: 'NO_CANONICAL', rel };
  }
  const canonicalAbs = path.join(installRoot, sourcePath);
  const translationRel = `resources/i18n/${locale}/${rel}`;
  const translationAbs = path.join(installRoot, translationRel);
  if (!fs.existsSync(translationAbs)) {
    return { found: true, path: canonicalAbs, sourcePath, locale,
      kind: 'canonical', stale: false, warning: null };
  }
  const doc = loadI18nAnchors({ installRoot, locale, anchors });
  const anchor = doc.entries[rel];
  let currentSha256 = null;
  try {
    currentSha256 = sha256Hex(fs.readFileSync(canonicalAbs));
  } catch {
    return { found: false, reason: 'CANONICAL_MISSING', rel };
  }
  if (!anchor) {
    return { found: true, path: canonicalAbs, sourcePath, locale,
      kind: 'canonical-fallback', stale: true,
      warning: { code: 'TRANSLATION_UNANCHORED', rel } };
  }
  if (anchor.sourceSha256 !== currentSha256) {
    return { found: true, path: canonicalAbs, sourcePath, locale,
      kind: 'canonical-fallback', stale: true,
      warning: { code: 'TRANSLATION_STALE', rel,
        anchoredSha256: anchor.sourceSha256, currentSha256 } };
  }
  return { found: true, path: translationAbs, sourcePath, locale,
    kind: 'translation', stale: false, warning: null };
}

// Build a fresh anchors document from the current canonical bytes (used by
// the retranslation workflow after a translator updates a locale file).
export function buildI18nAnchors({ installRoot = process.cwd(), locale = 'es',
  manifestVersion = null } = {}) {
  const canonical = canonicalRelMap({ installRoot });
  const localeRoot = path.join(installRoot, 'resources', 'i18n', locale);
  const translations = fs.existsSync(localeRoot)
    ? walkFiles(localeRoot).filter((r) => r !== LOCALE_META).sort()
    : [];
  const entries = {};
  for (const rel of translations) {
    const sourcePath = canonical.get(rel);
    if (!sourcePath) {
      throw err('I18N_ANCHOR_ORPHAN',
        `translation resources/i18n/${locale}/${rel} has no canonical source`);
    }
    entries[rel] = {
      sourcePath,
      sourceSha256: sha256Hex(
        fs.readFileSync(path.join(installRoot, sourcePath))),
    };
  }
  return {
    schemaVersion: 1, locale, canonicalRoot: 'resources',
    ...(manifestVersion === null ? {} : { manifestVersion }),
    policy: {
      stale: 'warn-and-fall-back-to-canonical',
      note: 'Anchors pin the canonical resource hash each translation mirrored at translation time. Refresh after retranslating; never mark fresh without a verified hash.',
    },
    entries,
  };
}
