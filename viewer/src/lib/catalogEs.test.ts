import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CATALOG_DESC_ES } from './catalogEs';

// The ES overlay must cover every curated manifest entry exactly; imported
// ECC resources (f5-agents-skills) ship in their English source language as
// a neutral catalog and intentionally fall back to the canonical description.
const manifest = JSON.parse(
  readFileSync(resolve(__dirname, '../../../resources/manifest.json'), 'utf8'),
) as { entries: { kind: string; id: string; path?: string }[] };
const importedInventory = JSON.parse(
  readFileSync(
    resolve(__dirname, '../../../docs/ecc-agents-skills-inventory.json'),
    'utf8',
  ),
) as { entries: { kind: string; status: string; finalId?: string }[] };
const importedKeys = new Set(importedInventory.entries
  .filter((e) => e.status === 'imported' && e.finalId)
  .map((e) => `${e.kind}:${e.finalId}`));
const importedPaths = new Set(manifest.entries
  .filter((e) => importedKeys.has(`${e.kind}:${e.id}`))
  .map((e) => e.path)
  .filter((p): p is string => typeof p === 'string'));

describe('catalog ES description overlay', () => {
  it('covers every curated manifest entry exactly once', () => {
    const expected = new Set(
      manifest.entries
        .map((e) => `${e.kind}:${e.id}`)
        .filter((k) => !importedKeys.has(k)),
    );
    expect(Object.keys(CATALOG_DESC_ES).sort())
      .toEqual([...expected].sort());
  });

  it('has non-empty Spanish values', () => {
    for (const [k, v] of Object.entries(CATALOG_DESC_ES)) {
      expect(v.trim().length, k).toBeGreaterThan(0);
    }
  });
});

// The catalog-doc endpoint serves resources/i18n/es/<flat path> when the
// viewer asks for locale=es. Canonical entries are tiered
// (resources/core/commands/x.md) while translations keep the flat layout
// (resources/i18n/es/commands/x.md), so the tier segment is dropped.
describe('catalog ES doc variants', () => {
  it('has a Spanish variant for every curated manifest entry path', () => {
    const missing = manifest.entries
      .map((e) => e.path)
      .filter((p): p is string => typeof p === 'string' && p.endsWith('.md'))
      .filter((p) => !importedPaths.has(p))
      .map((p) => p.replace(/^resources\//, '')
        .replace(/^(?:core|advanced|experimental)\//, ''))
      .filter((p) =>
        !existsSync(resolve(__dirname, '../../../resources/i18n/es', p)));
    expect(missing).toEqual([]);
  });
});
