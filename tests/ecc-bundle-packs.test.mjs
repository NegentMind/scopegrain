// SPDX-License-Identifier: Apache-2.0
// ECC packs (568): pinned file:// packs by domain under the current
// bundle-install cap (256 files / 16 MiB, split never raised), sha256
// pins per file and per pack, per-pack NOTICE/provenance, zero
// executable payload, secret-shaped pieces excluded whole. Fixtures are
// synthetic ECC-shaped trees converted through the real 566 converter;
// nothing from any source tree is executed.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { convertEccSnapshot } from '../src/core/ecc-converter.mjs';
import {
  ECC_PACK_LIMITS, installBundle, packEccSnapshot, planEccPacks,
  validateBundle,
} from '../src/core/distribution.mjs';
import { cleanup, makeTempDir, writeFile, writeJson } from './helpers.mjs';
import { bootstrappedMiniCtx } from './helpers/lifecycle-fixture.mjs';

const PIN = '4adeee6732a12d1540f49a4d50a38ce8c97f9a53';
const dirs = [];
test.after(() => { for (const d of dirs) cleanup(d); });

const agentMd = (name) =>
  `---\nname: ${name}\ndescription: Agent ${name}.\n---\n\n# ${name}\n\nBody.\n`;
const skillMd = (name, body = '') =>
  `---\nname: ${name}\ndescription: Skill ${name}.\n---\n\n# ${name}\n\n${body}\n`;
const commandMd = () =>
  '---\ndescription: A command.\n---\n\n# Command\n\nRun it.\n';

function eccTree(files) {
  const dir = makeTempDir('eccpack');
  dirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    writeFile(dir, rel, content);
  }
  return dir;
}

function baseTree() {
  return eccTree({
    'agents/alpha.md': agentMd('alpha'),
    'commands/alpha-cmd.md': commandMd(),
    'skills/beta/SKILL.md': skillMd('beta'),
    'skills/beta/references/note.md': '# Note\n',
    'skills/beta/scripts/run.py': 'print(1)\n',
    'skills/osint-investigation/SKILL.md': skillMd('osint-investigation'),
  });
}

function convert(root) {
  return convertEccSnapshot({
    sourceRoot: root, catalog: { entries: [], aliases: [] }, pinnedSha: PIN,
  });
}

function treeBytes(root) {
  const out = new Map();
  const walk = (abs, rel) => {
    for (const name of fs.readdirSync(abs).sort()) {
      const child = path.join(abs, name);
      const childRel = rel ? `${rel}/${name}` : name;
      if (fs.lstatSync(child).isDirectory()) walk(child, childRel);
      else out.set(childRel, fs.readFileSync(child));
    }
  };
  walk(root, '');
  return out;
}

test('packs by domain within the decided cap, with per-pack provenance', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  dirs.push(dir);
  const root = baseTree();
  const dry = packEccSnapshot(ctx, { sourceRoot: root, pinnedSha: PIN });
  assert.equal(dry.mode, 'dry-run');
  assert.equal(dry.applied, false);
  assert.equal(fs.existsSync(path.join(dir, ctx.configDir, 'ecc-packs')),
    false, 'dry-run writes nothing');
  const done = packEccSnapshot(ctx,
    { sourceRoot: root, pinnedSha: PIN, apply: true });
  assert.equal(done.mode, 'applied');
  assert.deepEqual(done.packs.map((p) => p.id),
    ['ecc-agent', 'ecc-command', 'ecc-skill']);
  for (const pack of done.packs) {
    assert.ok(pack.fileCount <= ECC_PACK_LIMITS.maxFiles);
    assert.ok(pack.totalBytes <= ECC_PACK_LIMITS.maxTotalBytes);
    assert.match(pack.packSha256, /^[0-9a-f]{64}$/);
  }
  const skillPack = done.packs.find((p) => p.id === 'ecc-skill');
  const provenance = JSON.parse(fs.readFileSync(
    path.join(dir, skillPack.provenance), 'utf8'));
  assert.equal(provenance.source.pinnedSha, PIN);
  assert.equal(provenance.packSha256, skillPack.packSha256);
  // Primary + declarative support travel; the embedded executable and
  // the excluded-558 piece are absent everywhere.
  const rels = provenance.files.map((f) => f.rel);
  assert.ok(rels.includes('resources/advanced/skills/beta/SKILL.md'));
  assert.ok(rels.includes(
    'resources/advanced/skills/beta/references/note.md'));
  assert.ok(!rels.some((r) => r.endsWith('.py')));
  assert.ok(!JSON.stringify(provenance).includes('osint-investigation'));
  for (const f of provenance.files) {
    assert.match(f.sha256, /^[0-9a-f]{64}$/);
    assert.equal(f.licenseState, 'incluida');
    assert.ok(f.sourcePath.startsWith('skills/beta/'));
  }
  const notice = fs.readFileSync(path.join(dir, skillPack.notice), 'utf8');
  assert.match(notice, /Affaan Mustafa - MIT/);
  assert.match(notice, /skill\/beta/);
  assert.match(notice, new RegExp(PIN));
});

test('staged packs are consumable: bundle-validate green + installBundle', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  dirs.push(dir);
  const root = baseTree();
  const done = packEccSnapshot(ctx,
    { sourceRoot: root, pinnedSha: PIN, apply: true });
  for (const pack of done.packs) {
    const bundleDoc = JSON.parse(fs.readFileSync(
      path.join(dir, pack.bundle), 'utf8'));
    const v = validateBundle(bundleDoc);
    assert.equal(v.id, pack.id);
    assert.deepEqual(v.missing, []);
    const inst = installBundle(ctx, bundleDoc,
      [{ uri: `file://${pack.catalog}` }], { apply: true });
    assert.equal(inst.mode, 'applied');
    assert.ok(inst.files.length >= 1);
  }
});

test('reproducible: two packs of the same pin are byte-identical', () => {
  const root = baseTree();
  const a = bootstrappedMiniCtx();
  const b = bootstrappedMiniCtx();
  dirs.push(a.dir, b.dir);
  const da = packEccSnapshot(a.ctx,
    { sourceRoot: root, pinnedSha: PIN, apply: true });
  const db = packEccSnapshot(b.ctx,
    { sourceRoot: root, pinnedSha: PIN, apply: true });
  assert.deepEqual(
    da.packs.map((p) => [p.id, p.packSha256]),
    db.packs.map((p) => [p.id, p.packSha256]));
  const treeA = treeBytes(path.join(a.dir, da.outRel));
  const treeB = treeBytes(path.join(b.dir, db.outRel));
  assert.deepEqual([...treeA.keys()], [...treeB.keys()]);
  for (const [rel, bytes] of treeA) {
    assert.ok(bytes.equals(treeB.get(rel)), `bytes differ: ${rel}`);
  }
  // Re-apply over the same staging is an idempotent no-op, not a conflict.
  const again = packEccSnapshot(a.ctx,
    { sourceRoot: root, pinnedSha: PIN, apply: true });
  assert.deepEqual(
    again.packs.map((p) => p.packSha256),
    da.packs.map((p) => p.packSha256));
});

test('secret-shaped piece is excluded whole, reported by tag only', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  dirs.push(dir);
  // Built at runtime: no credential-shaped literal ever lands in a file.
  const secretLine = ['api', '_key'].join('')
    + ' = "' + 'x'.repeat(24) + '"\n';
  const root = eccTree({
    'agents/alpha.md': agentMd('alpha'),
    'skills/leaky/SKILL.md': skillMd('leaky', secretLine),
  });
  const done = packEccSnapshot(ctx,
    { sourceRoot: root, pinnedSha: PIN, apply: true });
  assert.equal(done.excludedBySecret.length, 1);
  assert.equal(done.excludedBySecret[0].id, 'leaky');
  assert.match(done.excludedBySecret[0].tag, /^secret-pattern-\d+$/);
  assert.equal(done.excludedBySecret[0].sourcePath,
    'skills/leaky/SKILL.md');
  assert.ok(!done.packs.some((p) => p.id === 'ecc-skill'));
  const tree = treeBytes(path.join(dir, done.outRel));
  for (const [rel, bytes] of tree) {
    assert.ok(!bytes.includes('xxxx'), `secret bytes staged in ${rel}`);
  }
});

test('chunking: a domain over the cap splits into numbered packs', () => {
  const root = makeTempDir('eccpack-chunk');
  dirs.push(root);
  // Synthetic converted plan: 300 one-file skills (no support reads).
  const entries = [];
  const files = [];
  const rows = [];
  for (let i = 0; i < 300; i += 1) {
    const id = `skill-${String(i).padStart(3, '0')}`;
    const rel = `resources/advanced/skills/${id}/SKILL.md`;
    const content = `body ${id}\n`;
    const sha256 = crypto.createHash('sha256').update(content).digest('hex');
    const entry = { kind: 'skill', id, path: rel, sha256 };
    entries.push(entry);
    files.push({ rel, content, sourcePath: `skills/${id}/SKILL.md` });
    rows.push({
      entry, sourcePath: `skills/${id}/SKILL.md`,
      licenseState: 'incluida', supportFiles: [],
    });
  }
  const converted = { entries, files, rows, source: { uri: 'file:///synthetic' } };
  const plan = planEccPacks({ converted, sourceRoot: root, pinnedSha: PIN });
  assert.equal(plan.packs.length, 2);
  assert.equal(plan.packs[0].id, 'ecc-skill');
  assert.equal(plan.packs[0].fileCount, 256);
  assert.equal(plan.packs[1].id, 'ecc-skill-2');
  assert.equal(plan.packs[1].fileCount, 44);
  for (const p of plan.packs) {
    assert.ok(p.fileCount <= ECC_PACK_LIMITS.maxFiles);
    assert.ok(p.totalBytes <= ECC_PACK_LIMITS.maxTotalBytes);
  }
});

test('fail-closed: pin required and well-formed, hash mismatch, oversized entry', () => {
  const root = baseTree();
  const converted = convert(root);
  assert.throws(
    () => planEccPacks({ converted, sourceRoot: root }),
    (e) => e.code === 'PIN_REQUIRED');
  assert.throws(
    () => planEccPacks({ converted, sourceRoot: root, pinnedSha: 'main' }),
    (e) => e.code === 'INVALID_VALUE');
  // In-place on the shared entry object so the row identity stays intact
  // and the failure is the hash pin, not the row lookup.
  converted.entries[0].sha256 = '0'.repeat(64);
  const tampered = converted;
  assert.throws(
    () => planEccPacks({ converted: tampered, sourceRoot: root, pinnedSha: PIN }),
    (e) => e.code === 'HASH_MISMATCH');
  const huge = {
    entries: [{
      kind: 'skill', id: 'huge',
      path: 'resources/advanced/skills/huge/SKILL.md',
      sha256: crypto.createHash('sha256')
        .update(Buffer.alloc(ECC_PACK_LIMITS.maxTotalBytes + 1))
        .digest('hex'),
    }],
    files: [{
      rel: 'resources/advanced/skills/huge/SKILL.md',
      content: Buffer.alloc(ECC_PACK_LIMITS.maxTotalBytes + 1).toString('utf8'),
      sourcePath: 'skills/huge/SKILL.md',
    }],
    rows: [],
    source: { uri: 'file:///synthetic' },
  };
  huge.rows = [{
    entry: huge.entries[0], sourcePath: 'skills/huge/SKILL.md',
    licenseState: 'incluida', supportFiles: [],
  }];
  assert.throws(
    () => planEccPacks({ converted: huge, sourceRoot: root, pinnedSha: PIN }),
    (e) => e.code === 'BUNDLE_TOO_LARGE' && /huge/.test(e.message));
});

// ---- R1 injection re-verification --------------------------------------
// `converted` is a public parameter of planEccPacks/packEccSnapshot, so
// the packer must re-derive licenseState from the source path (never
// trust the row), apply the converter header sniff to extensionless
// support, and require the entry sha256 pin.
const shaOf = (content) =>
  crypto.createHash('sha256').update(content).digest('hex');

function syntheticConverted({
  id, sourcePath, content, kind = 'skill', rowLicenseState = 'incluida',
  supportFiles = [],
}) {
  const rel = `resources/advanced/skills/${id}/SKILL.md`;
  const entry = { kind, id, path: rel, sha256: shaOf(content) };
  const row = { entry, sourcePath, licenseState: rowLicenseState, supportFiles };
  return {
    entries: [entry],
    files: [{ rel, content, sourcePath }],
    rows: [row],
    source: { uri: 'file:///synthetic' },
  };
}

test('R1(i): injected excluded-558 primary is rejected despite an incluida row', () => {
  const root = makeTempDir('eccpack-inject');
  dirs.push(root);
  const converted = syntheticConverted({
    id: 'osint-investigation',
    sourcePath: 'skills/osint-investigation/SKILL.md',
    content: skillMd('osint-investigation'),
    rowLicenseState: 'incluida',
  });
  assert.throws(
    () => planEccPacks({ converted, sourceRoot: root, pinnedSha: PIN }),
    (e) => e.code === 'CONFLICT'
      && /skills\/osint-investigation\/SKILL\.md/.test(e.message));
  // A merely divergent declaration on an included path also fails closed.
  const divergent = syntheticConverted({
    id: 'beta',
    sourcePath: 'skills/beta/SKILL.md',
    content: skillMd('beta'),
    rowLicenseState: 'incluida-condicionada-NOTICE',
  });
  assert.throws(
    () => planEccPacks({ converted: divergent, sourceRoot: root, pinnedSha: PIN }),
    (e) => e.code === 'CONFLICT'
      && /licenseState mismatch/.test(e.message)
      && /skills\/beta\/SKILL\.md/.test(e.message));
});

test('R1(ii): injected conditioned primary without its NOTICE group does not pack', () => {
  const root = makeTempDir('eccpack-inject');
  dirs.push(root);
  const converted = syntheticConverted({
    id: 'postgres-patterns',
    sourcePath: 'skills/postgres-patterns/SKILL.md',
    content: skillMd('postgres-patterns'),
    // Honest declaration: isolates the NOTICE-group gate itself (a lying
    // 'incluida' declaration is already covered by the mismatch above).
    rowLicenseState: 'incluida-condicionada-NOTICE',
  });
  assert.throws(
    () => planEccPacks({ converted, sourceRoot: root, pinnedSha: PIN }),
    (e) => e.code === 'CONFLICT'
      && /without NOTICE group 'supabase'/.test(e.message)
      && /skills\/postgres-patterns\/SKILL\.md/.test(e.message));
  // Positive control: with the NOTICE group allowed, the same piece
  // packs and carries the derived conditioned state.
  const plan = planEccPacks({
    converted, sourceRoot: root, pinnedSha: PIN, noticeGroups: ['supabase'],
  });
  assert.equal(plan.packs.length, 1);
  assert.equal(plan.packs[0].entries[0].licenseState,
    'incluida-condicionada-NOTICE');
  assert.equal(plan.packs[0].entries[0].files[0].licenseState,
    'incluida-condicionada-NOTICE');
});

test('R1(ii): injected conditioned support without its NOTICE group does not pack', () => {
  const root = eccTree({
    'skills/beta/SKILL.md': skillMd('beta'),
    'skills/context-and-decisions/references/source.md': '# Source\n',
  });
  const converted = syntheticConverted({
    id: 'beta',
    sourcePath: 'skills/beta/SKILL.md',
    content: skillMd('beta'),
    supportFiles: [{
      rel: 'resources/advanced/skills/beta/references/source.md',
      sourcePath: 'skills/context-and-decisions/references/source.md',
      sha256: shaOf('# Source\n'),
    }],
  });
  assert.throws(
    () => planEccPacks({ converted, sourceRoot: root, pinnedSha: PIN }),
    (e) => e.code === 'CONFLICT'
      && /without NOTICE group 'matt-pocock'/.test(e.message)
      && /skills\/context-and-decisions\/references\/source\.md/
        .test(e.message));
  const plan = planEccPacks({
    converted, sourceRoot: root, pinnedSha: PIN,
    noticeGroups: ['matt-pocock'],
  });
  const sup = plan.packs[0].entries[0].files
    .find((f) => f.rel.endsWith('references/source.md'));
  assert.equal(sup.licenseState, 'incluida-condicionada-NOTICE');
});

test('R1(iii): extensionless shebang support is rejected; plain extensionless packs', () => {
  const shebang = '#!/usr/bin/env node\nconsole.log(1);\n';
  const root = eccTree({
    'skills/beta/SKILL.md': skillMd('beta'),
    'skills/beta/scripts/run': shebang,
    'skills/beta/notes': 'plain note\n',
  });
  const evil = syntheticConverted({
    id: 'beta',
    sourcePath: 'skills/beta/SKILL.md',
    content: skillMd('beta'),
    supportFiles: [{
      rel: 'resources/advanced/skills/beta/scripts/run',
      sourcePath: 'skills/beta/scripts/run',
      sha256: shaOf(shebang),
    }],
  });
  assert.throws(
    () => planEccPacks({ converted: evil, sourceRoot: root, pinnedSha: PIN }),
    (e) => e.code === 'INVALID_VALUE'
      && /executable support payload/.test(e.message)
      && /scripts\/run/.test(e.message));
  const plain = syntheticConverted({
    id: 'beta',
    sourcePath: 'skills/beta/SKILL.md',
    content: skillMd('beta'),
    supportFiles: [{
      rel: 'resources/advanced/skills/beta/notes',
      sourcePath: 'skills/beta/notes',
      sha256: shaOf('plain note\n'),
    }],
  });
  const plan = planEccPacks({
    converted: plain, sourceRoot: root, pinnedSha: PIN,
  });
  assert.equal(plan.packs[0].entries[0].files.length, 2);
});

test('R1(iv): converted entry without sha256 pin fails naming the piece', () => {
  const root = makeTempDir('eccpack-inject');
  dirs.push(root);
  const converted = syntheticConverted({
    id: 'beta',
    sourcePath: 'skills/beta/SKILL.md',
    content: skillMd('beta'),
  });
  delete converted.entries[0].sha256;
  assert.throws(
    () => planEccPacks({ converted, sourceRoot: root, pinnedSha: PIN }),
    (e) => e.code === 'INVALID_VALUE'
      && /skill\/beta/.test(e.message)
      && /no sha256 pin/.test(e.message));
});

test('O1: a pack saturated at exactly 256 files stages and installs for real', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  dirs.push(dir);
  const root = makeTempDir('eccpack-saturated');
  dirs.push(root);
  const entries = [];
  const files = [];
  const rows = [];
  for (let i = 0; i < 256; i += 1) {
    const id = `skill-${String(i).padStart(3, '0')}`;
    const rel = `resources/advanced/skills/${id}/SKILL.md`;
    const content = `body ${id}\n`;
    const entry = { kind: 'skill', id, path: rel, sha256: shaOf(content) };
    entries.push(entry);
    files.push({ rel, content, sourcePath: `skills/${id}/SKILL.md` });
    rows.push({
      entry, sourcePath: `skills/${id}/SKILL.md`,
      licenseState: 'incluida', supportFiles: [],
    });
  }
  const converted = { entries, files, rows, source: { uri: 'file:///synthetic' } };
  const done = packEccSnapshot(ctx,
    { sourceRoot: root, pinnedSha: PIN, converted, apply: true });
  assert.equal(done.packs.length, 1);
  assert.equal(done.packs[0].id, 'ecc-skill');
  assert.equal(done.packs[0].fileCount, 256);
  const bundleDoc = JSON.parse(fs.readFileSync(
    path.join(dir, done.packs[0].bundle), 'utf8'));
  assert.equal(validateBundle(bundleDoc).id, 'ecc-skill');
  const inst = installBundle(ctx, bundleDoc,
    [{ uri: `file://${done.packs[0].catalog}` }], { apply: true });
  assert.equal(inst.mode, 'applied');
  assert.equal(inst.files.length, 256);
});

test('top-level manifest indexes every pack with its provenance digests', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  dirs.push(dir);
  const root = baseTree();
  const done = packEccSnapshot(ctx,
    { sourceRoot: root, pinnedSha: PIN, apply: true });
  const manifest = JSON.parse(fs.readFileSync(
    path.join(dir, done.manifest), 'utf8'));
  assert.equal(manifest.source.pinnedSha, PIN);
  assert.equal(manifest.packs.length, done.packs.length);
  assert.deepEqual(manifest.excludedBySecret, []);
  for (const mp of manifest.packs) {
    assert.match(mp.packSha256, /^[0-9a-f]{64}$/);
    const prov = JSON.parse(fs.readFileSync(
      path.join(dir, mp.provenance), 'utf8'));
    assert.equal(prov.packSha256, mp.packSha256);
    assert.equal(prov.fileCount, mp.fileCount);
    for (const f of prov.files) {
      const staged = fs.readFileSync(
        path.join(dir, ctx.configDir, 'ecc-packs', mp.id, 'payload', f.rel));
      assert.equal(
        crypto.createHash('sha256').update(staged).digest('hex'), f.sha256);
    }
  }
});
