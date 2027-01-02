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
const importedCmdRuleInventory = JSON.parse(
  readFileSync(
    resolve(__dirname, '../../../docs/ecc-commands-rules-inventory.json'),
    'utf8',
  ),
) as { entries: { kind: string; status: string; finalId?: string }[] };
const importedKeys = new Set([
  ...importedInventory.entries,
  ...importedCmdRuleInventory.entries,
]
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
      .filter((p): p is string => typeof p === 'string')
      .filter((p) => !importedPaths.has(p))
      .map((p) => p.replace(/^resources\//, '')
        .replace(/^(?:core|advanced|experimental)\//, ''))
      .filter((p) =>
        !existsSync(resolve(__dirname, '../../../resources/i18n/es', p)));
    expect(missing).toEqual([]);
  });
});

// Task 5eb20388: the catalog description overlay used to diverge from the
// ES translation frontmatter (two ES sources). Every resource whose ES
// translation carries a `description` frontmatter field must match the
// overlay verbatim — the translation file is the single source of truth.
describe('catalog ES description parity with i18n frontmatter', () => {
  function frontmatterDescription(text: string): string | null {
    const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!fm) return null;
    const line = fm[1].match(/^description:\s*(.+)$/m);
    if (!line) return null;
    let value = line[1].trim();
    if ((value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    return value;
  }

  it('matches every translated frontmatter description exactly', () => {
    const mismatches: string[] = [];
    for (const e of manifest.entries) {
      if (typeof e.path !== 'string' || !e.path.endsWith('.md')) continue;
      const flat = e.path.replace(/^resources\//, '')
        .replace(/^(?:core|advanced|experimental)\//, '');
      const file = resolve(__dirname, '../../../resources/i18n/es', flat);
      if (!existsSync(file)) continue;
      const desc = frontmatterDescription(readFileSync(file, 'utf8'));
      if (desc === null) continue;
      const key = `${e.kind}:${e.id}`;
      if (CATALOG_DESC_ES[key] !== desc) {
        mismatches.push(`${key}\n  overlay: ${CATALOG_DESC_ES[key]}\n  es:      ${desc}`);
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('matches every translated JSON profile description exactly', () => {
    const mismatches: string[] = [];
    for (const e of manifest.entries) {
      if (e.kind !== 'profile' || typeof e.path !== 'string') continue;
      const flat = e.path.replace(/^resources\//, '')
        .replace(/^(?:core|advanced|experimental)\//, '');
      const file = resolve(__dirname, '../../../resources/i18n/es', flat);
      if (!existsSync(file)) continue;
      const doc = JSON.parse(readFileSync(file, 'utf8')) as {
        description?: unknown;
      };
      if (typeof doc.description !== 'string') continue;
      const key = `${e.kind}:${e.id}`;
      if (CATALOG_DESC_ES[key] !== doc.description) {
        mismatches.push(`${key}\n  overlay: ${CATALOG_DESC_ES[key]}\n  es:      ${doc.description}`);
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('keeps the wave reference in plain Spanish (ola, never oleada)', () => {
    expect(CATALOG_DESC_ES['reference:wave-gate']).toMatch(/\bola\b/);
    expect(CATALOG_DESC_ES['reference:wave-gate']).not.toMatch(/oleada/i);
  });
});
