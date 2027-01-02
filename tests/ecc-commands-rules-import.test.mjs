// SPDX-License-Identifier: Apache-2.0
// Tasks 4f5a6e13 & 3640160f: neutral import of ECC's 99 commands (+ 12 legacy
// shims) and 121 rules across 22 directories from the pinned snapshot
// (ECC@4adeee67) into the canonical catalog.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  catalogFiles, catalogDestRel, loadCatalog, resolveEccSelection,
} from '../src/core/catalog.mjs';
import { findEccPlaceholder } from '../src/core/ecc-converter.mjs';
import { findPlaceholders } from '../src/core/placeholders.mjs';
import { parseRuleMeta, ruleMatchesStack } from '../src/core/rule-meta.mjs';
import { secretPatternTag } from '../src/core/secret-patterns.mjs';
import { createConfig } from '../src/core/config.mjs';
import { renderNativeAdapters } from '../src/hosts/native.mjs';
import { opencodeEccAdapter } from '../src/hosts/opencode-ecc.mjs';
import {
  DEFAULT_ANSWERS, cleanup, makeTempDir,
} from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const INVENTORY_REL = 'docs/ecc-commands-rules-inventory.json';
const ECC_PIN = '4adeee6732a12d1540f49a4d50a38ce8c97f9a53';

const readJson = (rel) => JSON.parse(
  fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8'));
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const inventory = readJson(INVENTORY_REL);

function importedRows(kind = null) {
  return inventory.entries.filter(
    (e) => e.status === 'imported' && (kind === null || e.kind === kind));
}

function excludedRows(kind = null) {
  return inventory.entries.filter(
    (e) => e.status === 'excluded' && (kind === null || e.kind === kind));
}

test('inventory reconciles all 99 ECC commands, 12 legacy shims and 121 rules across 22 directories', () => {
  assert.equal(inventory.schemaVersion, 1);
  assert.equal(inventory.source.pinnedSha, ECC_PIN);
  assert.equal(inventory.entries.length, 99 + 12 + 121);

  const commands = inventory.entries.filter(
    (e) => e.kind === 'command' && e.sourceType === 'command');
  const shims = inventory.entries.filter(
    (e) => e.kind === 'command' && e.sourceType === 'legacy-command-shim');
  const rules = inventory.entries.filter((e) => e.kind === 'rule');

  assert.equal(commands.length, 99);
  assert.equal(shims.length, 12);
  assert.equal(rules.length, 121);

  assert.equal(importedRows('command').length, 111);
  assert.equal(excludedRows('command').length, 0);
  assert.equal(importedRows('rule').length, 112);
  assert.equal(excludedRows('rule').length, 9);

  const ruleDirs = new Set(rules.map((r) => r.sourcePath.split('/')[1]));
  assert.equal(ruleDirs.size, 22);
  for (const e of excludedRows('rule')) {
    assert.equal(e.reason, 'secret-gate');
    assert.match(e.tag, /^secret-pattern-\d+$/);
  }
});

test('manifest, hashes, placeholders and rule-meta match the commands/rules inventory', () => {
  const manifest = readJson('resources/manifest.json');
  assert.equal(manifest.entries.length, 730);
  const byKey = new Map(manifest.entries.map(
    (e) => [`${e.kind}/${e.id}`.toLowerCase(), e]));
  const nativeCmdAliases = new Set(manifest.aliases
    .filter((a) => a.kind === 'command')
    .map((a) => a.id.toLowerCase()));

  for (const row of importedRows()) {
    const key = `${row.kind}/${row.finalId}`;
    const entry = byKey.get(key.toLowerCase());
    assert.ok(entry, `missing manifest entry ${key}`);
    assert.equal(entry.path, row.manifestPath);
    assert.equal(entry.tier, 'advanced');
    if (row.kind === 'command') {
      assert.deepEqual(entry.modes, ['default']);
      assert.ok(!nativeCmdAliases.has(entry.id.toLowerCase()),
        `imported command/${entry.id} collides with native alias`);
    }
    const abs = path.join(ROOT, ...row.manifestPath.split('/'));
    const bytes = fs.readFileSync(abs);
    assert.equal(sha256(bytes), row.sha256, `sha mismatch for ${row.manifestPath}`);
    const text = bytes.toString('utf8');
    assert.equal(secretPatternTag(text, row.manifestPath), null);
    assert.equal(findEccPlaceholder(text), null);
    if (row.kind === 'command') {
      assert.equal(findPlaceholders(text).script, false,
        `${row.manifestPath} must not carry unresolved {SCRIPT}`);
    } else if (row.kind === 'rule') {
      const meta = parseRuleMeta(text, row.manifestPath);
      assert.equal(meta.origin.source, 'imported');
      assert.ok(['active', 'proposed', 'archived'].includes(meta.status));
      const dir = row.sourcePath.split('/')[1];
      if (dir === 'common') {
        assert.equal(ruleMatchesStack(meta, {}), true);
      } else {
        assert.equal(ruleMatchesStack(meta, {}), false);
        assert.equal(
          ruleMatchesStack(meta, { stacks: [dir], languages: [dir] }),
          true,
          `${row.manifestPath} must match its directory '${dir}'`,
        );
      }
    }
  }
});

test('imported commands/rules stay out of minimal/core, mount in full, and rules never copy to OpenCode plugin', () => {
  const catalog = loadCatalog({});
  const importedKeys = new Set(
    importedRows().map((r) => `${r.kind}/${r.finalId}`.toLowerCase()));
  assert.equal(importedKeys.size, 223);

  for (const profile of ['minimal', 'core']) {
    const sel = resolveEccSelection(catalog, { profile });
    for (const e of sel.entries) {
      assert.ok(!importedKeys.has(`${e.kind}/${e.id}`.toLowerCase()),
        `${profile} must not mount imported ${e.kind}/${e.id}`);
    }
  }

  const full = resolveEccSelection(catalog, { profile: 'full' });
  assert.equal(full.counts.total, 730);
  const files = catalogFiles({ catalog, selection: full });
  assert.equal(files.length, 731, '730 entries plus catalog.json');
  const rels = new Set(files.map((f) => f.rel));
  for (const row of importedRows()) {
    const entry = catalog.byKey.get(`${row.kind}/${row.finalId}`.toLowerCase());
    assert.ok(rels.has(catalogDestRel(entry)),
      `full projection misses ${catalogDestRel(entry)}`);
  }

  const dir = makeTempDir('ecc-cmd-rule-hosts');
  try {
    const cfg = createConfig(dir,
      { ...DEFAULT_ANSWERS, hosts: ['claude', 'codex', 'opencode', 'devin'] }, {});
    const out = renderNativeAdapters(cfg, {
      configRel: '.scopegrain/config.json',
      installRoot: ROOT, projectRoot: dir, catalog,
    });
    const paths = new Set(out.files.map((f) => f.rel));
    assert.equal(paths.size, out.files.length);
    const proposedCommands = new Set(
      out.activationPlan.entries
        .filter((e) => e.kind === 'command')
        .map((e) => e.id),
    );
    for (const row of importedRows('command')) {
      assert.ok(proposedCommands.has(row.finalId),
        `host proposals miss command/${row.finalId}`);
    }
    const ocRules = opencodeEccAdapter(
      importedRows('rule').map((r) => ({ kind: 'rule', id: r.finalId, destination: null })),
    );
    assert.equal(ocRules.projected.length, 0);
    assert.equal(ocRules.notProjected.length, importedRows('rule').length);
  } finally {
    cleanup(dir);
  }
});
