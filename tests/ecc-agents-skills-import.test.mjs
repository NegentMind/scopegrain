// SPDX-License-Identifier: Apache-2.0
// f5-agents-skills: neutral import of ECC's 72 agents and 328 skills from the
// pinned snapshot (ECC@4adeee67) into the canonical catalog.
//
// The inventory is the portable reconciliation record: 72 + 328 source pieces
// with imported/excluded status and reason. Excluded reasons are the existing
// boundaries (558 license lists, 565 precedence/containment, placeholder
// guard, 616 shared secret catalog). This suite checks the committed catalog
// matches that inventory, the imported bytes stay declarative/secret-clean,
// the default core selection does not mount them, the full selection and
// native host proposals expose them, and the manifest version bump is real.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  catalogFiles, catalogDestRel, getResource, loadCatalog, resolveEccSelection,
} from '../src/core/catalog.mjs';
import { classifyEccNature } from '../src/core/ecc-converter.mjs';
import { secretPatternTag } from '../src/core/secret-patterns.mjs';
import { createConfig } from '../src/core/config.mjs';
import { renderNativeAdapters } from '../src/hosts/native.mjs';
import {
  DEFAULT_ANSWERS, cleanup, makeTempDir,
} from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const INVENTORY_REL = 'docs/ecc-agents-skills-inventory.json';
const ECC_PIN = '4adeee6732a12d1540f49a4d50a38ce8c97f9a53';
const EXCLUDED_REASONS = new Set([
  'conditioned-NOTICE', 'placeholder', 'excluded-license', 'secret-gate',
]);
const EXEC_EXT = /\.(?:c?js|mjs|ts|tsx|jsx|py|rb|sh|bash|ps1|psm1|bat|cmd|rs|go|swift|lua|php|pl|exe|dll|so|dylib|jar)$/i;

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

test('inventory reconciles all 72 ECC agents and 328 ECC skills with explicit reasons', () => {
  assert.equal(inventory.schemaVersion, 1);
  assert.equal(inventory.source.pinnedSha, ECC_PIN);
  assert.equal(inventory.entries.length, 72 + 328);
  assert.deepEqual(
    inventory.entries.map((e) => `${e.kind}/${e.sourceId}`).sort(),
    [...new Set(inventory.entries.map((e) => `${e.kind}/${e.sourceId}`))].sort(),
    'inventory rows are unique per kind/sourceId');

  for (const kind of ['agent', 'skill']) {
    const rows = inventory.entries.filter((e) => e.kind === kind);
    const imported = importedRows(kind);
    const excluded = excludedRows(kind);
    assert.equal(rows.length, kind === 'agent' ? 72 : 328);
    assert.equal(imported.length + excluded.length, rows.length);
    const byReason = {};
    for (const e of rows) {
      const k = e.status === 'imported' ? 'imported' : e.reason;
      byReason[k] = (byReason[k] ?? 0) + 1;
    }
    assert.deepEqual(inventory.totals[`${kind}s`], {
      source: rows.length,
      imported: imported.length,
      excluded: excluded.length,
      byReason,
    });
    for (const e of excluded) {
      assert.ok(EXCLUDED_REASONS.has(e.reason),
        `unknown exclusion reason '${e.reason}' for ${kind}/${e.sourceId}`);
      assert.ok(typeof e.sourcePath === 'string' && e.sourcePath.length > 0);
      if (e.reason === 'secret-gate') {
        assert.match(e.tag, /^secret-pattern-\d+$/);
        assert.ok(!/[:=]\s*["']?[A-Za-z0-9]{12}/.test(e.detail ?? ''),
          'inventory never echoes secret-shaped bytes, only the rel path');
      }
      if (e.reason === 'conditioned-NOTICE') {
        assert.ok(typeof e.noticeGroup === 'string' && e.noticeGroup.length > 0);
      }
    }
  }
  assert.equal(importedRows('agent').length, 67);
  assert.equal(excludedRows('agent').length, 5);
  assert.equal(importedRows('skill').length, 272);
  assert.equal(excludedRows('skill').length, 56);
});

test('manifest carries the imported entries with a semver bump and no excluded ids', () => {
  const manifest = readJson('resources/manifest.json');
  const [major, minor] = manifest.version.split('.').map(Number);
  // The import bumped 0.1.33 -> 0.2.0; later content tasks (f5-personalize
  // -> 0.2.1, opencode-console-interop + commands/rules -> 0.2.8) may raise
  // it further while keeping the 731-entry contract (730 ECC + console).
  assert.ok(major > 0 || minor >= 2,
    `manifest version must keep the import semver bump, got ${manifest.version}`);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.ok(manifest.entries.length === 731);
  const byKey = new Map(manifest.entries.map(
    (e) => [`${e.kind}/${e.id}`.toLowerCase(), e]));
  const excludedKeys = new Set(excludedRows().map(
    (e) => `${e.kind}/${e.sourceId}`.toLowerCase()));

  for (const row of importedRows()) {
    const key = `${row.kind}/${row.finalId}`;
    const entry = byKey.get(key.toLowerCase());
    assert.ok(entry, `missing manifest entry ${key}`);
    assert.equal(entry.path, row.manifestPath);
    assert.equal(entry.tier, 'advanced');
    assert.ok(typeof entry.description === 'string' && entry.description.length > 0);
    assert.equal(row.tier, 'advanced');
    if (row.finalId !== row.sourceId) {
      assert.equal(row.renamedFrom, row.sourceId,
        'renamed ids keep their source id as provenance');
      assert.equal(row.finalId, `ecc-${row.sourceId}`,
        '565 precedence namespaces colliding ids with ecc-');
    }
    assert.ok(!excludedKeys.has(key.toLowerCase()),
      `imported id ${key} must not be an excluded id`);
  }
  // Excluded source ids never enter the canonical catalog.
  for (const key of excludedKeys) {
    assert.ok(!byKey.has(key), `excluded ECC piece leaked into manifest: ${key}`);
  }
});

test('imported files match their inventory hashes and stay declarative/secret-clean', () => {
  const checkedFiles = new Set();
  for (const row of importedRows()) {
    const mainAbs = path.join(ROOT, ...row.manifestPath.split('/'));
    assert.ok(fs.existsSync(mainAbs), `missing imported file ${row.manifestPath}`);
    const mainBytes = fs.readFileSync(mainAbs);
    assert.equal(sha256(mainBytes), row.sha256,
      `hash mismatch ${row.manifestPath}`);
    assert.match(row.sourceSha256, /^[0-9a-f]{64}$/,
      `sourceSha256 missing for ${row.kind}/${row.finalId}`);
    assert.equal(secretPatternTag(mainBytes.toString('utf8'), row.manifestPath), null,
      `secret-gate hit in imported ${row.manifestPath}`);
    assert.equal(classifyEccNature(row.manifestPath), 'declarativo');
    checkedFiles.add(row.manifestPath);

    if (row.kind === 'agent') continue;
    const skillDirRel = `resources/advanced/skills/${row.finalId}`;
    const skillDirAbs = path.join(ROOT, ...skillDirRel.split('/'));
    const listed = new Set(['SKILL.md']);
    for (const sup of row.supportFiles ?? []) {
      const fullRel = `${skillDirRel}/${sup.rel}`;
      const supAbs = path.join(ROOT, ...fullRel.split('/'));
      assert.ok(fs.existsSync(supAbs), `missing support ${fullRel}`);
      const bytes = fs.readFileSync(supAbs);
      assert.equal(sha256(bytes), sup.sha256, `hash mismatch ${fullRel}`);
      assert.equal(secretPatternTag(bytes.toString('utf8'), fullRel), null,
        `secret-gate hit in support ${fullRel}`);
      assert.equal(classifyEccNature(fullRel), 'declarativo');
      assert.ok(!/\.(?:c?js|mjs|ts|tsx|jsx|py|rb|sh|bash|ps1|psm1|bat|cmd|rs|go|swift|lua|php|pl)$/i
        .test(sup.rel), `executable support extension ${fullRel}`);
      assert.ok(!bytes.subarray(0, 2).equals(Buffer.from('#!')),
        `shebang support payload ${fullRel}`);
      listed.add(sup.rel);
      checkedFiles.add(fullRel);
    }
    for (const skipped of row.supportSkipped ?? []) {
      const rel = skipped.sourcePath.slice(
        `skills/${row.sourceId}/`.length);
      assert.ok(!listed.has(rel), `skipped support unexpectedly listed ${rel}`);
      const target = path.join(ROOT, ...skillDirRel.split('/'), ...rel.split('/'));
      assert.ok(!fs.existsSync(target),
        `skipped support leaked to disk: ${target}`);
    }
    // No undeclared file inside an imported skill directory.
    if (fs.existsSync(skillDirAbs)) {
      const walk = (dir, rel = '') => {
        const out = [];
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const next = rel ? `${rel}/${e.name}` : e.name;
          if (e.isDirectory()) out.push(...walk(path.join(dir, e.name), next));
          else out.push(next);
        }
        return out;
      };
      for (const rel of walk(skillDirAbs)) {
        assert.ok(listed.has(rel),
          `undeclared file in imported skill ${row.finalId}: ${rel}`);
        assert.ok(!EXEC_EXT.test(rel), `executable file in skill ${row.finalId}: ${rel}`);
      }
    }
  }
  assert.ok(checkedFiles.size >= importedRows().length,
    'every imported entry contributes at least its main file');
});

test('imported catalog is neutral: default core selection omits it, full selection serves it', () => {
  const catalog = loadCatalog({});
  const importedKeys = new Set(
    importedRows().map((r) => `${r.kind}/${r.finalId}`.toLowerCase()));
  assert.equal(importedKeys.size, 339);

  const minimal = resolveEccSelection(catalog, { profile: 'minimal' });
  const core = resolveEccSelection(catalog, { profile: 'core' });
  const full = resolveEccSelection(catalog, { profile: 'full' });
  for (const sel of [minimal, core]) {
    for (const e of sel.entries) {
      assert.ok(!importedKeys.has(`${e.kind}/${e.id}`.toLowerCase()),
        `${sel.profile} must not mount imported ${e.kind}/${e.id}`);
    }
  }
  assert.equal(full.counts.total, 731);
  const fullKeys = new Set(full.entries.map(
    (e) => `${e.kind}/${e.id}`.toLowerCase()));
  for (const key of importedKeys) {
    assert.ok(fullKeys.has(key), `full selection misses imported ${key}`);
  }
  const files = catalogFiles({ catalog, selection: full });
  assert.equal(files.length, 732, '731 entries plus catalog.json');
  const rels = new Set(files.map((f) => f.rel));
  for (const row of importedRows()) {
    const entry = catalog.byKey.get(`${row.kind}/${row.finalId}`.toLowerCase());
    assert.ok(entry, `catalog entry missing ${row.kind}/${row.finalId}`);
    assert.ok(rels.has(catalogDestRel(entry)),
      `full projection misses ${catalogDestRel(entry)}`);
  }
  // Serving an imported resource re-hashes the pinned bytes.
  const sampleAgent = importedRows('agent').find((r) => r.finalId !== r.sourceId)
    ?? importedRows('agent')[0];
  const served = getResource(sampleAgent.kind, sampleAgent.finalId, { catalog });
  assert.equal(sha256(served.content), sampleAgent.sha256);
});

test('imported agents and skills are exposed as host proposals on every main host', () => {
  const catalog = loadCatalog({});
  const hosts = ['claude', 'codex', 'opencode', 'devin'];
  const dir = makeTempDir('f5-host-projection');
  try {
    const cfg = createConfig(dir,
      { ...DEFAULT_ANSWERS, hosts }, {});
    const out = renderNativeAdapters(cfg, {
      configRel: '.scopegrain/config.json',
      installRoot: ROOT, projectRoot: dir, catalog,
    });
    const proposedAgents = new Set();
    const proposedSkills = new Set();
    for (const e of out.activationPlan.entries) {
      if (e.kind === 'agent') proposedAgents.add(e.id);
      else if (e.kind === 'skill') proposedSkills.add(e.id);
    }
    for (const row of importedRows('agent')) {
      assert.ok(proposedAgents.has(row.finalId),
        `host proposals miss imported agent/${row.finalId}`);
    }
    for (const row of importedRows('skill')) {
      assert.ok(proposedSkills.has(row.finalId),
        `host proposals miss imported skill/${row.finalId}`);
    }
  } finally {
    cleanup(dir);
  }
});
