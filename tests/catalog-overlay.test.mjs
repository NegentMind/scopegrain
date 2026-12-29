// SPDX-License-Identifier: Apache-2.0
// Local rules overlay: rules/local/*.md merge into the workspace
// catalog as un-pinned entries (overlay:'local'), Status header or
// frontmatter governs lifecycle, collisions fail loudly, doctor
// reports the count.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { getResource, loadWorkspaceCatalog } from '../src/core/catalog.mjs';
import { runDoctor } from '../src/core/doctor.mjs';
import {
  bootstrappedCtx, cleanup, makeTempDir, VALID_ANSWERS, writeFile,
  writeJson,
} from './helpers.mjs';

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Minimal snapshot workspace: catalog.json + one canonical rule + one
// command, everything sha-pinned like a real projection.
function fixture({ local = {}, aliases = [] } = {}) {
  const dir = makeTempDir('catalog-overlay');
  const conf = path.join(dir, '.scopegrain');
  const canonBody = '# Canonical rule\n> **Status:** Active\n';
  const cmdBody = '---\nname: cmd\n---\n# cmd\n';
  writeFile(conf, 'rules/canon.md', canonBody);
  writeFile(conf, 'commands/cmd.md', cmdBody);
  for (const [name, body] of Object.entries(local)) {
    writeFile(conf, `rules/local/${name}`, body);
  }
  writeJson(conf, 'catalog.json', {
    schemaVersion: 2,
    entries: [
      { kind: 'rule', id: 'canon', path: 'rules/canon.md',
        description: 'canonical', sha256: sha(canonBody) },
      { kind: 'command', id: 'cmd', path: 'commands/cmd.md',
        description: 'cmd', modes: ['default'], rules: ['canon'],
        sha256: sha(cmdBody) },
    ],
    aliases,
  });
  return { dir, ctx: { projectRoot: dir, configDir: '.scopegrain' } };
}

test('local rule merges as overlay entry with local origin defaults', () => {
  const { dir, ctx } = fixture({
    local: { 'mine.md': '# My local rule\n> **Status:** Active\n' },
  });
  try {
    const cat = loadWorkspaceCatalog(ctx);
    assert.equal(cat.localRules, 1);
    const r = getResource('rule', 'mine', { catalog: cat });
    assert.equal(r.overlay, 'local');
    assert.equal(r.meta.origin.source, 'local');
    assert.equal(r.meta.status, 'active');
    assert.equal(r.description, 'My local rule');
  } finally { cleanup(dir); }
});

test('no rules/local dir: catalog loads, localRules is 0', () => {
  const { dir, ctx } = fixture();
  try {
    const cat = loadWorkspaceCatalog(ctx);
    assert.equal(cat.localRules, 0);
  } finally { cleanup(dir); }
});

test('Status header governs lifecycle when no frontmatter declares', () => {
  const { dir, ctx } = fixture({ local: {
    'in-review.md': '# WIP\n> **Status:** In review\n',
    'deprecated.md': '# Old\n> **Status:** Deprecated\n',
    'draft.md': '# Idea\n> **Status:** Draft\n',
  } });
  try {
    const cat = loadWorkspaceCatalog(ctx);
    assert.equal(cat.localRules, 3);
    for (const [id, want] of [['in-review', 'proposed'],
      ['deprecated', 'archived'], ['draft', 'proposed']]) {
      const r = getResource('rule', id, { catalog: cat });
      assert.equal(r.meta.status, want, id);
    }
  } finally { cleanup(dir); }
});

test('frontmatter status wins over the Status header', () => {
  const { dir, ctx } = fixture({ local: {
    'fm.md': '---\nstatus: archived\n---\n# R\n> **Status:** Active\n',
  } });
  try {
    const cat = loadWorkspaceCatalog(ctx);
    const r = getResource('rule', 'fm', { catalog: cat });
    assert.equal(r.meta.status, 'archived');
    assert.equal(r.meta.origin.source, 'local'); // placement default
  } finally { cleanup(dir); }
});

test('explicit origin.source survives the local placement default', () => {
  const { dir, ctx } = fixture({ local: {
    'imported.md': '---\norigin.source: imported\n---\n# Imported\n',
  } });
  try {
    const cat = loadWorkspaceCatalog(ctx);
    const r = getResource('rule', 'imported', { catalog: cat });
    assert.equal(r.meta.origin.source, 'imported');
  } finally { cleanup(dir); }
});

test('local id colliding with canonical fails loudly, no shadowing', () => {
  const { dir, ctx } = fixture({
    local: { 'canon.md': '# shadow attempt\n' },
  });
  try {
    assert.throws(() => loadWorkspaceCatalog(ctx),
      (e) => e.code === 'CATALOG_DUPLICATE'
        && /local rule/.test(e.message));
  } finally { cleanup(dir); }
});

test('invalid local filenames warn and skip, never crash the load', () => {
  const { dir, ctx } = fixture({ local: {
    'Not Slug!.md': '# bad name\n',
    'ok.md': '# fine\n',
  } });
  try {
    const cat = loadWorkspaceCatalog(ctx);
    assert.equal(cat.localRules, 1);
    assert.ok(cat.warnings.some((w) => w.includes('Not Slug!.md')));
  } finally { cleanup(dir); }
});

test('local id colliding with a mounted entry fails loudly too', () => {
  const mountedBody = '# mounted rule\n';
  const { dir, ctx } = fixture({ local: { 'x.md': '# local x\n' } });
  try {
    const conf = path.join(dir, '.scopegrain');
    writeFile(conf, 'bundles/b/rules/x.md', mountedBody);
    writeJson(conf, 'mounted-catalog.json', {
      entries: [{ kind: 'rule', id: 'x',
        path: 'bundles/b/rules/x.md', sha256: sha(mountedBody),
        bundle: 'b' }],
    });
    assert.throws(() => loadWorkspaceCatalog(ctx),
      (e) => e.code === 'CATALOG_DUPLICATE');
  } finally { cleanup(dir); }
});

test('mounted tiers default to advanced and invalid values fail closed', () => {
  const xBody = '# mounted x\n';
  const yBody = '# mounted y\n';
  const { dir, ctx } = fixture();
  try {
    const conf = path.join(dir, '.scopegrain');
    writeFile(conf, 'bundles/b/rules/x.md', xBody);
    writeFile(conf, 'bundles/b/rules/y.md', yBody);
    writeJson(conf, 'mounted-catalog.json', {
      entries: [
        { kind: 'rule', id: 'x', path: 'bundles/b/rules/x.md',
          sha256: sha(xBody), bundle: 'b' },
        { kind: 'rule', id: 'y', path: 'bundles/b/rules/y.md',
          sha256: sha(yBody), bundle: 'b', tier: 'experimental' },
      ],
    });
    const cat = loadWorkspaceCatalog(ctx);
    assert.equal(cat.byKey.get('rule/x').tier, 'advanced');
    assert.equal(cat.byKey.get('rule/y').tier, 'experimental');
  } finally { cleanup(dir); }

  const bad = fixture();
  try {
    const conf = path.join(bad.dir, '.scopegrain');
    writeFile(conf, 'bundles/b/rules/x.md', xBody);
    writeJson(conf, 'mounted-catalog.json', {
      entries: [{ kind: 'rule', id: 'x', path: 'bundles/b/rules/x.md',
        sha256: sha(xBody), bundle: 'b', tier: 'beta' }],
    });
    assert.throws(() => loadWorkspaceCatalog(bad.ctx),
      (e) => e.code === 'CATALOG_MALFORMED');
  } finally { cleanup(bad.dir); }
});

test('doctor reports overlay count; local rules are no upgrade signal', () => {
  const { dir, ctx } = bootstrappedCtx(VALID_ANSWERS);
  try {
    const before = runDoctor(ctx);
    writeFile(path.join(dir, '.scopegrain'),
      'rules/local/mine.md', '# Mine\n');
    const after = runDoctor(ctx);
    const check = after.checks.find((c) => c.name === 'rule-overlay');
    assert.ok(check, 'rule-overlay check is present');
    assert.equal(check.ok, true);
    assert.ok(check.detail.includes('1 local overlay rule'));
    // The overlay layer must not flip the snapshot-upgrade comparison.
    assert.equal(after.upgradeAvailable, before.upgradeAvailable);
  } finally { cleanup(dir); }
});

test('editing a local rule after load fails closed at serve', () => {
  const { dir, ctx } = fixture({ local: { 'hot.md': '# v1\n' } });
  try {
    const cat = loadWorkspaceCatalog(ctx);
    assert.ok(getResource('rule', 'hot', { catalog: cat }));
    // Drift between merge-time hash and serve-time bytes.
    fs.writeFileSync(path.join(
      dir, '.scopegrain', 'rules/local/hot.md'), '# v2 tampered\n');
    assert.throws(() => getResource('rule', 'hot', { catalog: cat }),
      (e) => e.code === 'RESOURCE_INTEGRITY_MISMATCH');
  } finally { cleanup(dir); }
});

test('local overrides replace served bytes without touching the pinned snapshot', () => {
  const { dir, ctx } = fixture();
  try {
    const override = '---\nname: cmd\n---\n# overridden cmd\n';
    writeFile(path.join(dir, '.scopegrain'), 'overrides/commands/cmd.md', override);
    const cat = loadWorkspaceCatalog(ctx);
    assert.equal(cat.overrides, 1);
    const r = getResource('command', 'cmd', { catalog: cat });
    assert.equal(r.content.toString('utf8'), override);
    assert.equal(r.overridePath, 'overrides/commands/cmd.md');
    assert.equal(r.path, 'commands/cmd.md');
    // The snapshot entry itself stays pristine for upgrade comparison.
    const entry = cat.entries.find((e) => e.kind === 'command' && e.id === 'cmd');
    assert.equal(entry.overridePath, undefined);
    assert.equal(entry.overlay, undefined);
    assert.notEqual(entry.sha256, r.sha256);
    // The original snapshot bytes on disk are untouched.
    assert.match(fs.readFileSync(path.join(dir, '.scopegrain/commands/cmd.md'), 'utf8'),
      /# cmd/);
    // Unknown override paths warn and never fail the catalog.
    writeFile(path.join(dir, '.scopegrain'), 'overrides/prompts/missing.md', '# x\n');
    const cat2 = loadWorkspaceCatalog(ctx);
    assert.equal(cat2.overrides, 1);
    assert.ok(cat2.warnings.some((w) => w.includes('overrides/prompts/missing.md')));
  } finally { cleanup(dir); }
});

test('editing an override after load fails closed at serve', () => {
  const { dir, ctx } = fixture();
  try {
    writeFile(path.join(dir, '.scopegrain'), 'overrides/commands/cmd.md',
      '---\nname: cmd\n---\n# v1 override\n');
    const cat = loadWorkspaceCatalog(ctx);
    assert.match(getResource('command', 'cmd', { catalog: cat })
      .content.toString('utf8'), /v1 override/);
    fs.writeFileSync(path.join(dir,
      '.scopegrain/overrides/commands/cmd.md'), '# v2 tampered\n');
    assert.throws(() => getResource('command', 'cmd', { catalog: cat }),
      (e) => e.code === 'RESOURCE_INTEGRITY_MISMATCH');
  } finally { cleanup(dir); }
});

test('override content edits invalidate the verified cache and alias resolves target override', () => {
  const { dir, ctx } = fixture({ aliases: [{
    kind: 'command', id: 'legacy-cmd', mode: 'default', default: true,
    target: 'cmd', targetMode: 'default',
  }] });
  try {
    writeFile(path.join(dir, '.scopegrain'), 'overrides/commands/cmd.md',
      '---\nname: cmd\n---\n# first\n');
    const cat = loadWorkspaceCatalog(ctx);
    const r = getResource('command', 'legacy-cmd', { catalog: cat });
    assert.equal(r.resolvedVia, 'alias');
    assert.equal(r.overlay, 'override');
    assert.match(r.content.toString('utf8'), /# first/);
    // Same target, different content and size -> cache must serve the new bytes.
    writeFile(path.join(dir, '.scopegrain'), 'overrides/commands/cmd.md',
      '---\nname: cmd\n---\n# second override content\n');
    const cat2 = loadWorkspaceCatalog(ctx);
    const r2 = getResource('command', 'legacy-cmd', { catalog: cat2 });
    assert.match(r2.content.toString('utf8'), /# second override content/);
    assert.equal(cat2.overrides, 1);
  } finally { cleanup(dir); }
});

test('overrides targeting rules are ignored with a warning', () => {
  const { dir, ctx } = fixture();
  try {
    writeFile(path.join(dir, '.scopegrain'), 'overrides/rules/canon.md',
      '# hijacked rule\n> **Status:** Deprecated\n');
    const cat = loadWorkspaceCatalog(ctx);
    assert.equal(cat.overrides, 0);
    assert.ok(cat.warnings.some((w) => w.includes('targets a rule')));
    const r = getResource('rule', 'canon', { catalog: cat });
    assert.match(r.content.toString('utf8'), /# Canonical rule/);
    assert.equal(r.overlay, undefined);
  } finally { cleanup(dir); }
});
