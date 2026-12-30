// SPDX-License-Identifier: Apache-2.0
// G-01: discovery, semantic probes and the structure index honor the
// project-root .gitignore, so ignored/untracked-local content cannot leak
// into manifests, command proposals, fingerprints or the structural index.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { inspectProject } from '../src/discovery/inspect.mjs';
import { scanStructure } from '../src/discovery/structure.mjs';
import { investigateProject, suggestAnswers } from '../src/discovery/semantic.mjs';
import { loadGitignore, parseGitignore } from '../src/discovery/gitignore.mjs';
import {
  cleanup, makeTempDir, writeFile, writeJson,
} from './helpers.mjs';

function writesNothingUnder(paths, prefixes) {
  return !paths.some((p) => prefixes.some(
    (prefix) => p === prefix || p.startsWith(`${prefix}/`)));
}

test('ignored directories are excluded from discovery, structure and host proposals', () => {
  const dir = makeTempDir('gitignore-discovery');
  try {
    writeFile(dir, '.gitignore', [
      '# local simulation workspaces and artifacts',
      '/simulacion/',
      'ignored-dir/',
      '*.log',
      'requirements.txt',
      '',
    ].join('\n'));
    writeJson(dir, 'package.json', { name: 'root', scripts: { test: 't', lint: 'l' } });
    writeFile(dir, 'package-lock.json', '{}');
    writeFile(dir, 'requirements.txt', 'pytest\n');
    writeFile(dir, 'src/main.js', 'export const main = 1;\n');
    writeFile(dir, 'app.log', 'noise\n');

    writeJson(dir, 'simulacion/MiroFish/package.json',
      { name: 'local', scripts: { test: 't', build: 'b' } });
    writeFile(dir, 'simulacion/MiroFish/package-lock.json', '{}');
    writeFile(dir, 'simulacion/MiroFish/pyproject.toml',
      '[project]\nname = "local"\n[tool.pytest.ini_options]\n');
    writeJson(dir, 'ignored-dir/package.json',
      { name: 'ghost', scripts: { test: 't' } });
    writeFile(dir, 'ignored-dir/README.md', '# ignored instructions\n');

    const r = inspectProject(dir);
    assert.deepEqual(r.stacks.map((s) => s.name), ['node']);
    assert.ok(r.commands.length > 0);
    assert.ok(r.commands.every((c) => c.cwd === '.'));
    assert.ok(!r.commands.some((c) => /simulacion|ignored-dir/.test(c.cwd)));
    assert.ok(writesNothingUnder(
      r.evidence.map((e) => e.path),
      ['simulacion', 'ignored-dir', 'app.log', 'requirements.txt']));
    const areas = r.projectSummary.modules.areas.map((a) => a.path);
    assert.ok(areas.includes('src'));
    assert.ok(!areas.includes('simulacion'));
    assert.ok(!areas.includes('ignored-dir'));

    const idx = scanStructure(dir);
    const rels = idx.files.map((f) => f[0]);
    assert.ok(rels.includes('src/main.js'));
    assert.equal(idx.languages.python, undefined);
    assert.ok(writesNothingUnder(rels,
      ['simulacion', 'ignored-dir', 'app.log', 'requirements.txt']));

    const inv = investigateProject(dir);
    assert.deepEqual(inv.stacks.map((s) => s.name), ['node']);
    assert.ok(inv.commands.every((c) => c.cwd === '.'));
    assert.ok(!inv.commands.some((c) => c.command === 'pytest'));
    assert.ok(!inv.topology.memberRoots.includes('simulacion/MiroFish'));
    assert.ok(!inv.topology.memberRoots.includes('ignored-dir'));
    const proposed = suggestAnswers(inv).verification.value.commands;
    assert.ok(proposed.every((c) => c.cwd === '.'));
    assert.ok(!proposed.some((c) => c.command === 'pytest'));
  } finally { cleanup(dir); }
});

test('fingerprints stay stable across changes in ignored paths', () => {
  const dir = makeTempDir('gitignore-fingerprint');
  try {
    writeFile(dir, '.gitignore', '/simulacion/\nignored-dir/\n*.log\n');
    writeJson(dir, 'package.json', { name: 'root', scripts: { test: 't' } });
    writeFile(dir, 'package-lock.json', '{}');
    writeFile(dir, 'src/main.js', 'export const main = 1;\n');
    writeFile(dir, 'app.log', 'one\n');

    const discovery = inspectProject(dir).fingerprint;
    const structure = scanStructure(dir, { statOnly: true }).fingerprint;

    // Ignored content churns: manifests, instructions, logs and new files.
    writeJson(dir, 'simulacion/MiroFish/package.json',
      { name: 'local', scripts: { test: 't', build: 'b' } });
    writeFile(dir, 'simulacion/MiroFish/README.md', '# local\n');
    writeJson(dir, 'ignored-dir/package.json',
      { name: 'ghost', scripts: { test: 'changed' } });
    writeFile(dir, 'ignored-dir/deep/new.js', 'export const x = 1;\n');
    writeFile(dir, 'app.log', 'two\n');
    writeFile(dir, 'other.log', 'another\n');

    assert.equal(inspectProject(dir).fingerprint, discovery);
    assert.equal(scanStructure(dir, { statOnly: true }).fingerprint, structure);
    assert.equal(scanStructure(dir).fingerprint, structure);

    // A real manifest change still moves both fingerprints.
    writeJson(dir, 'package.json',
      { name: 'root', version: '2.0.0', scripts: { test: 't' } });
    assert.notEqual(inspectProject(dir).fingerprint, discovery);
    assert.notEqual(scanStructure(dir, { statOnly: true }).fingerprint, structure);
  } finally { cleanup(dir); }
});

test('comments, anchoring, directory-only patterns and negation are honored', () => {
  const dir = makeTempDir('gitignore-syntax');
  try {
    writeFile(dir, '.gitignore', [
      '# comment line',
      '',
      'ignored/',
      '*.log',
      '!keep.log',
      '/root-only.txt',
      'nested/thing.txt',
      '**/generated/**',
      '',
    ].join('\n'));
    writeFile(dir, 'normal.js', 'export const a = 1;\n');
    writeFile(dir, 'ignored/a.js', 'export const b = 2;\n');
    writeFile(dir, 'drop.log', 'x\n');
    writeFile(dir, 'keep.log', 'keep\n');
    writeFile(dir, 'root-only.txt', 'x\n');
    writeFile(dir, 'sub/root-only.txt', 'keep\n');
    writeFile(dir, 'nested/thing.txt', 'x\n');
    writeFile(dir, 'nested/other.txt', 'keep\n');
    writeFile(dir, 'src/generated/code.js', 'export const c = 3;\n');

    const idx = scanStructure(dir);
    const rels = idx.files.map((f) => f[0]);
    for (const kept of ['normal.js', 'keep.log', 'sub/root-only.txt',
      'nested/other.txt']) {
      assert.ok(rels.includes(kept), `${kept} must stay inventoried`);
    }
    for (const dropped of ['ignored/a.js', 'drop.log', 'root-only.txt',
      'nested/thing.txt', 'src/generated/code.js']) {
      assert.ok(!rels.includes(dropped), `${dropped} must be ignored`);
    }

    const matcher = loadGitignore(dir);
    assert.equal(matcher.isIgnored('ignored', true), true);
    assert.equal(matcher.isIgnored('root-only.txt', false), true);
    assert.equal(matcher.isIgnored('sub/root-only.txt', false), false);
    assert.equal(matcher.isIgnored('keep.log', false), false);
    assert.equal(parseGitignore('# only comments\n\n').length, 0);
  } finally { cleanup(dir); }
});

test('without a .gitignore the walk keeps its previous behavior', () => {
  const dir = makeTempDir('gitignore-absent');
  try {
    writeJson(dir, 'simulacion/package.json',
      { name: 'local', scripts: { test: 't' } });
    const r = inspectProject(dir);
    assert.deepEqual(r.stacks.map((s) => s.name), ['node']);
    assert.ok(r.commands.some((c) => c.cwd === 'simulacion'));

    const idx = scanStructure(dir);
    assert.ok(idx.files.some((f) => f[0] === 'simulacion/package.json'));
    assert.equal(loadGitignore(dir).rules.length, 0);
  } finally { cleanup(dir); }
});

test('ignored parent directories hide nested semantic probes and summary goal sources', () => {
  const dir = makeTempDir('gitignore-ancestors');
  try {
    writeFile(dir, '.gitignore', [
      '.cursor/', '.github/', 'src-tauri/', 'README.md', '',
    ].join('\n'));
    writeJson(dir, 'package.json', { name: 'root', scripts: { test: 't' } });
    writeFile(dir, 'README.md', '# Ignored goal statement\n');
    writeFile(dir, 'PRODUCT.md', '# Real goal statement\n');
    writeJson(dir, '.cursor/mcp.json', { mcpServers: { ghost: { command: 'x' } } });
    writeFile(dir, '.github/workflows/ci.yml', 'name: ghost\n');
    writeFile(dir, 'src-tauri/tauri.conf.json', '{}\n');
    writeFile(dir, 'src/main.js', 'export const a = 1;\n');

    const matcher = loadGitignore(dir);
    assert.equal(matcher.isIgnored('.cursor/mcp.json', false), true);
    assert.equal(matcher.isIgnored('.github/workflows', true), true);
    assert.equal(matcher.isIgnored('src-tauri/tauri.conf.json', false), true);

    const before = inspectProject(dir);
    assert.ok(!JSON.stringify(investigateProject(dir)).includes('.cursor/mcp.json'));
    assert.ok(!JSON.stringify(investigateProject(dir)).includes('.github/workflows'));
    assert.ok(!JSON.stringify(investigateProject(dir)).includes('src-tauri'));
    assert.ok(!JSON.stringify(before).includes('Ignored goal statement'));
    assert.equal(before.projectSummary.goal.source, 'PRODUCT.md');
    assert.match(before.projectSummary.goal.text, /Real goal statement/);

    // A change in the gitignored README moves neither fingerprint nor goal.
    writeFile(dir, 'README.md', '# Changed ignored goal\n');
    const after = inspectProject(dir);
    assert.equal(after.fingerprint, before.fingerprint);
    assert.equal(after.projectSummary.goal.source, 'PRODUCT.md');
    assert.match(after.projectSummary.goal.text, /Real goal statement/);
  } finally { cleanup(dir); }
});

test('parser bounds pathological rules and degrades safely on edges', () => {
  const many = Array.from({ length: 600 }, (_, i) => `f${i}.txt`).join('\n');
  assert.equal(parseGitignore(many).length, 512);
  assert.equal(parseGitignore(`${'**/'.repeat(200)}x\n`).length, 0);
  assert.equal(parseGitignore(`${'a'.repeat(600)}\n`).length, 0);
  assert.equal(parseGitignore('**/**/**/x\n').length, 1);
  assert.equal(parseGitignore('ok/\n').length, 1);

  const dir = makeTempDir('gitignore-edges');
  try {
    writeFile(dir, '.gitignore', [
      '# comment', '\\#hash.txt', '\\!bang.txt', 'onlydir/', 'trail\\ ',
    ].join('\n'));
    const matcher = loadGitignore(dir);
    assert.equal(matcher.isIgnored('#hash.txt', false), true);
    assert.equal(matcher.isIgnored('!bang.txt', false), true);
    assert.equal(matcher.isIgnored('onlydir', false), false);
    assert.equal(matcher.isIgnored('onlydir', true), true);
    assert.equal(matcher.isIgnored('trail ', false), true);
    assert.equal(matcher.isIgnored('trail', false), false);

    // Oversized ignore file degrades to static exclusions.
    writeFile(dir, '.gitignore', `${'#'.repeat(70 * 1024)}\n/x/\n`);
    assert.equal(loadGitignore(dir).rules.length, 0);

    // A symlinked .gitignore is never followed.
    writeFile(dir, 'real-ignore', '/secret/\n');
    fs.rmSync(path.join(dir, '.gitignore'));
    try {
      fs.symlinkSync('real-ignore', path.join(dir, '.gitignore'));
    } catch { /* platform without symlink privileges */ }
    const st = fs.existsSync(path.join(dir, '.gitignore'))
      ? fs.lstatSync(path.join(dir, '.gitignore')) : null;
    if (st?.isSymbolicLink()) {
      assert.equal(loadGitignore(dir).rules.length, 0);
    }
  } finally { cleanup(dir); }
});

test('an unreadable .gitignore fails safe without aborting the scan', () => {
  const dir = makeTempDir('gitignore-unreadable');
  const orig = fs.openSync;
  try {
    writeFile(dir, '.gitignore', '/simulacion/\n');
    writeFile(dir, 'src/main.js', 'export const a = 1;\n');
    fs.openSync = (p, ...args) => {
      if (path.basename(String(p)) === '.gitignore') {
        const e = new Error('denied');
        e.code = 'EACCES';
        throw e;
      }
      return orig(p, ...args);
    };
    const idx = scanStructure(dir);
    assert.ok(idx.files.some((f) => f[0] === 'src/main.js'));
  } finally {
    fs.openSync = orig;
    cleanup(dir);
  }
});
