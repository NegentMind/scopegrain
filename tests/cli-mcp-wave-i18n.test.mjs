// SPDX-License-Identifier: Apache-2.0
// i18n translation anchors: canonical hash pinning, stale detection and the
// fallback policy (serve canonical EN when a translation is stale or
// unanchored), without duplicating canonical content inside i18n.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  anchorsRel, buildI18nAnchors, canonicalRelMap, checkI18nAnchors,
  loadI18nAnchors, resolveI18nTranslation,
} from '../src/core/i18n-anchors.mjs';
import { cleanup, makeTempDir, writeFile, writeJson } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('real repo translations are fresh against their canonical anchors', () => {
  const result = checkI18nAnchors({ installRoot: ROOT, locale: 'es' });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(result.total >= 150, `expected translations, got ${result.total}`);
  assert.equal(result.total, result.fresh);
  assert.deepEqual(result.stale, []);
  assert.deepEqual(result.missingAnchors, []);
  assert.deepEqual(result.orphanTranslations, []);
  // Anchors live outside the locale tree and are not counted as catalog
  // entries or translations.
  assert.ok(fs.existsSync(path.join(ROOT, anchorsRel('es'))));
  assert.ok(!fs.existsSync(
    path.join(ROOT, 'resources', 'i18n', 'es', 'anchors.json')));
});

test('changing a canonical resource marks its translation stale and falls back to canonical', () => {
  const dir = makeTempDir('i18n-anchor');
  try {
    writeFile(dir, 'resources/core/agents/alpha.md', '# Alpha\nbody\n');
    writeFile(dir, 'resources/i18n/es/agents/alpha.md', '# Alfa\ncuerpo\n');
    writeJson(dir, 'resources/manifest.json', {
      schemaVersion: 1, version: '0.0.1',
      entries: [{
        kind: 'agent', id: 'alpha', path: 'resources/core/agents/alpha.md',
        tier: 'core',
      }],
      aliases: [],
    });
    const anchors = buildI18nAnchors({
      installRoot: dir, locale: 'es', manifestVersion: '0.0.1',
    });
    writeJson(dir, anchorsRel('es'), anchors);
    const fresh = checkI18nAnchors({ installRoot: dir, locale: 'es' });
    assert.equal(fresh.ok, true);
    assert.equal(fresh.fresh, 1);
    const before = resolveI18nTranslation({
      installRoot: dir, locale: 'es', rel: 'agents/alpha.md',
    });
    assert.equal(before.kind, 'translation');
    assert.equal(before.stale, false);

    // Canonical content changes: translation becomes stale, never silently
    // fresh, and resolution falls back to the canonical file with a warning.
    writeFile(dir, 'resources/core/agents/alpha.md', '# Alpha\nbody v2\n');
    const stale = checkI18nAnchors({ installRoot: dir, locale: 'es' });
    assert.equal(stale.ok, false);
    assert.equal(stale.stale.length, 1);
    assert.equal(stale.stale[0].rel, 'agents/alpha.md');
    assert.equal(stale.stale[0].sourcePath,
      'resources/core/agents/alpha.md');
    assert.notEqual(stale.stale[0].anchoredSha256,
      stale.stale[0].currentSha256);
    const fallback = resolveI18nTranslation({
      installRoot: dir, locale: 'es', rel: 'agents/alpha.md',
    });
    assert.equal(fallback.kind, 'canonical-fallback');
    assert.equal(fallback.stale, true);
    assert.equal(fallback.warning.code, 'TRANSLATION_STALE');
    assert.equal(fallback.path,
      path.join(dir, 'resources/core/agents/alpha.md'));

    // Missing anchor: also fails closed to canonical with a warning.
    writeJson(dir, anchorsRel('es'), { ...anchors, entries: {} });
    const unanchored = checkI18nAnchors({
      installRoot: dir, locale: 'es',
    });
    assert.deepEqual(unanchored.missingAnchors, ['agents/alpha.md']);
    const fallback2 = resolveI18nTranslation({
      installRoot: dir, locale: 'es', rel: 'agents/alpha.md',
    });
    assert.equal(fallback2.kind, 'canonical-fallback');
    assert.equal(fallback2.warning.code, 'TRANSLATION_UNANCHORED');

    // Refreshing anchors after retranslating restores freshness.
    const refreshed = buildI18nAnchors({ installRoot: dir, locale: 'es' });
    writeJson(dir, anchorsRel('es'), refreshed);
    assert.equal(checkI18nAnchors({ installRoot: dir, locale: 'es' }).ok,
      true);
    const loaded = loadI18nAnchors({ installRoot: dir, locale: 'es' });
    assert.equal(loaded.entries['agents/alpha.md'].sourceSha256,
      refreshed.entries['agents/alpha.md'].sourceSha256);
    assert.ok(canonicalRelMap({ installRoot: dir })
      .has('agents/alpha.md'));
  } finally { cleanup(dir); }
});
