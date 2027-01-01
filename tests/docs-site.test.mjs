// SPDX-License-Identifier: Apache-2.0
// Deterministic contract for the static documentation site (GitHub Pages):
// generator output, stable URLs, llms.txt, link verification, workflow and
// README links.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_SITE_URL, buildSite, parseArgs, validateSiteLinks, writeSite,
} from '../scripts/build-docs-site.mjs';
import { renderMarkdown, slugify } from '../scripts/docs-site-render.mjs';
import { cleanup, makeTempDir, writeFile } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8');

test('generator builds the repo docs site with stable per-file URLs', () => {
  const result = buildSite({ root: ROOT });
  assert.equal(result.validation.ok, true,
    `broken links: ${result.validation.broken.slice(0, 10).join('; ')}`);
  assert.ok(result.stats.pages > 150, `unexpected page count ${result.stats.pages}`);
  for (const rel of [
    'docs/index.html', 'docs/en/index.html', 'docs/quickstart.html',
    'docs/en/quickstart.html', 'docs/internal/docs-site.html',
    'docs/internal/en/docs-site.html',
    'docs/adr/0001-journal-write-ahead-intent.html',
    'README.html', 'README.en.html', 'PRODUCT.html', 'DESIGN.html',
    'CHANGELOG.html', 'index.html', 'llms.txt', 'search-index.json',
    'assets/site.css', 'assets/search.js', 'LICENSE', 'NOTICE', 'AUTHORS',
    'docs/assets/viewer-workspace-es.png',
  ]) {
    assert.ok(result.files.has(rel), `missing generated file ${rel}`);
  }
  const quickstart = result.files.get('docs/quickstart.html');
  assert.match(quickstart, /<html lang="es">/);
  assert.match(quickstart, /<h1 id="quickstart-de-cero-a-primera-tarea-cerrada">/);
  assert.match(quickstart, /<title>.*Scopegrain<\/title>/);
  assert.doesNotMatch(quickstart, /href="[^"]*\.md(?:#|")/);
  assert.match(result.files.get('docs/en/quickstart.html'), /<html lang="en">/);
  assert.match(result.files.get('docs/en/quickstart.html'),
    /href="\.\.\/quickstart\.html" hreflang="es"/);
  assert.doesNotMatch(result.files.get('docs/en/quickstart.html'),
    /translated-from/);

  const index = result.files.get('docs/index.html');
  assert.match(index, /href="\.\.\/PRODUCT\.html"/);
  assert.match(index, /href="\.\.\/DESIGN\.html"/);
  const readme = result.files.get('README.html');
  assert.match(readme, /href="docs\/quickstart\.html"/);
  assert.match(readme, /https:\/\/negentmind\.github\.io\/scopegrain\//);
  assert.match(readme, /href="docs\/internal\/docs-site\.html"/);
  assert.match(result.files.get('README.en.html'),
    /https:\/\/negentmind\.github\.io\/scopegrain\//);

  const landing = result.files.get('index.html');
  assert.match(landing, /href="docs\/index\.html"/);
  assert.match(landing, /href="docs\/en\/index\.html"/);
  assert.match(landing, /href="llms\.txt"/);

  const llms = result.files.get('llms.txt');
  assert.match(llms, /^# Scopegrain/);
  assert.match(llms, /\[README\]\(README\.html\)/);
  assert.match(llms, /\[[ÍI]ndice documental \(ES\)\]\(docs\/index\.html\)/);
  assert.doesNotMatch(llms, /\]\(docs\/[^)]*\.md\)/);

  const search = JSON.parse(result.files.get('search-index.json'));
  assert.ok(Array.isArray(search) && search.length > 150);
  assert.ok(search.every((entry) => result.files.has(entry.path)));
  const es = search.find((entry) => entry.path === 'docs/quickstart.html');
  const en = search.find((entry) => entry.path === 'docs/en/quickstart.html');
  assert.equal(es.lang, 'es');
  assert.equal(en.lang, 'en');
  assert.ok(es.headings.length > 0);
  assert.ok(es.text.length > 50);
});

test('site build is deterministic across repeated runs', () => {
  const first = buildSite({ root: ROOT });
  const second = buildSite({ root: ROOT });
  assert.deepEqual([...first.files.keys()], [...second.files.keys()]);
  for (const [key, content] of first.files.entries()) {
    const other = second.files.get(key);
    if (Buffer.isBuffer(content)) assert.ok(content.equals(other), key);
    else assert.equal(content, other, key);
  }
});

test('links to repository files outside the site are rewritten to GitHub', () => {
  const result = buildSite({ root: ROOT });
  assert.match(result.files.get('README.html'),
    /https:\/\/github\.com\/NegentMind\/scopegrain\/blob\/HEAD\/package\.json/);
  assert.match(result.files.get('docs/en/system-report.html'),
    /https:\/\/github\.com\/NegentMind\/scopegrain\/blob\/HEAD\/\.github\/workflows\/verify\.yml/);
  assert.match(result.files.get('docs/internal/en/ecc-guides.html'),
    /https:\/\/github\.com\/NegentMind\/scopegrain\/blob\/HEAD\/resources\//);
});

test('markdown renderer covers tables, code spans, lists and escapes', () => {
  const out = renderMarkdown([
    '# Title',
    '',
    'Paragraph with `code <tag>` and **bold** and *em* and [link](a.md).',
    '',
    '| A | B |',
    '| --- | --- |',
    '| 1 | `x|y` |',
    '',
    '- item one',
    '  - nested',
    '- [x] done',
    '',
    '```bash',
    'echo <hello>',
    '```',
    '',
    '> quote',
  ].join('\n'), { rewriteUrl: (url) => (url === 'a.md' ? 'a.html' : url) });
  assert.equal(out.title, 'Title');
  assert.match(out.html, /<h1 id="title">Title<\/h1>/);
  assert.match(out.html, /<code>code &lt;tag&gt;<\/code>/);
  assert.match(out.html, /<strong>bold<\/strong>/);
  assert.match(out.html, /<a href="a\.html">link<\/a>/);
  assert.match(out.html, /<table>/);
  assert.match(out.html, /<td><code>x\|y<\/code><\/td>/);
  assert.match(out.html, /<ul>[\s\S]*nested[\s\S]*<\/ul>/);
  assert.match(out.html, /<input type="checkbox" disabled checked>/);
  assert.match(out.html, /<pre><code class="language-bash">echo &lt;hello&gt;<\/code><\/pre>/);
  assert.match(out.html, /<blockquote>/);
  assert.equal(slugify('Hola, mundo ¿qué? 1.2'), 'hola-mundo-qué-12');
});

test('broken internal links fail validation and the CLI --check exit code', () => {
  const dir = makeTempDir('docs-site-broken');
  try {
    writeFile(dir, 'README.md', '# Readme\n');
    writeFile(dir, 'docs/index.md', '# Inicio\n\n[ok](guide.md) [roto](missing.md)\n');
    writeFile(dir, 'docs/guide.md', '# Guia\n\n[volver](index.md)\n');
    const result = buildSite({ root: dir });
    assert.equal(result.validation.ok, false);
    assert.ok(result.validation.broken.some((line) =>
      line.includes("docs/index.html") && line.includes('missing.md')));
    const cli = spawnSync(process.execPath,
      [path.join(ROOT, 'scripts', 'build-docs-site.mjs'), '--root', dir, '--check'],
      { encoding: 'utf8' });
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, /broken internal link/);
  } finally { cleanup(dir); }
});

test('clean fixture passes --check and validation accepts assets/anchors', () => {
  const dir = makeTempDir('docs-site-good');
  try {
    writeFile(dir, 'README.md', '# Readme\n');
    writeFile(dir, 'README.en.md', '# Readme EN\n');
    writeFile(dir, 'docs/en/index.md', '# Index\n');
    writeFile(dir, 'docs/index.md', [
      '# Inicio',
      '',
      '[guia](guide.md#seccion) [externo](https://example.test/x) [ancla](#inicio)',
      '![img](assets/pic.png)',
      '',
    ].join('\n'));
    writeFile(dir, 'docs/guide.md', '# Guia\n\n[inicio](index.md)\n');
    writeFile(dir, 'docs/assets/pic.png', 'fakepng');
    const cli = spawnSync(process.execPath,
      [path.join(ROOT, 'scripts', 'build-docs-site.mjs'), '--root', dir, '--check'],
      { encoding: 'utf8' });
    assert.equal(cli.status, 0, cli.stderr);
    assert.match(cli.stdout, /docs site check ok/);
    const result = buildSite({ root: dir });
    assert.equal(result.validation.ok, true);
    assert.ok(result.files.has('docs/assets/pic.png'));
    assert.match(result.files.get('docs/index.html'), /href="guide\.html#seccion"/);
  } finally { cleanup(dir); }
});

test('validateSiteLinks rejects escaping targets and missing pages from search', () => {
  const files = new Map([
    ['index.html', '<a href="../outside.html">x</a><a href="https://x.test">y</a><a href="#a">z</a>'],
    ['search-index.json', JSON.stringify([{ path: 'missing.html' }])],
  ]);
  const result = validateSiteLinks(files);
  assert.equal(result.ok, false);
  assert.ok(result.broken.some((line) => line.includes('escapes site root')));
  assert.ok(result.broken.some((line) => line.includes('search-index.json')));
});

test('writeSite refuses to use the repository root as output', () => {
  assert.throws(() => writeSite(new Map(), ROOT, ROOT), /must not contain the repository root/);
  const dir = makeTempDir('docs-site-write');
  try {
    const out = path.join(dir, 'out');
    writeSite(new Map([['index.html', '<p>ok</p>']]), out, dir);
    assert.equal(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), '<p>ok</p>');
  } finally { cleanup(dir); }
});

test('parseArgs validates documented options', () => {
  const parsed = parseArgs(['--out', 'x', '--check', '--site-url', 'https://a.test/']);
  assert.equal(parsed.out, 'x');
  assert.equal(parsed.check, true);
  assert.equal(parsed.siteUrl, 'https://a.test/');
  assert.throws(() => parseArgs(['--nope']), /unknown argument/);
  assert.throws(() => parseArgs(['--out']), /requires a value/);
});

test('Pages workflow builds, checks, tests and deploys only from default branch', () => {
  const workflow = read('.github/workflows/pages.yml');
  assert.match(workflow, /name: Docs site \(GitHub Pages\)/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /node scripts\/build-docs-site\.mjs --check/);
  assert.match(workflow, /node scripts\/build-docs-site\.mjs --out _site/);
  assert.match(workflow, /node --test tests\/docs-site\.test\.mjs/);
  assert.match(workflow, /actions\/upload-pages-artifact@v3/);
  assert.match(workflow, /actions\/deploy-pages@v4/);
  assert.match(workflow, /github\.event\.repository\.default_branch/);
  assert.match(workflow, /pages: write/);
  assert.match(workflow, /id-token: write/);
  assert.match(workflow, /environment:\s*\n\s*name: github-pages/);
  const verify = read('.github/workflows/verify.yml');
  assert.match(verify, /node scripts\/build-docs-site\.mjs --check/);
});

test('README ES/EN link the public docs site matching the generator default', () => {
  assert.match(read('README.md'), /https:\/\/negentmind\.github\.io\/scopegrain\//);
  assert.match(read('README.en.md'), /https:\/\/negentmind\.github\.io\/scopegrain\//);
  assert.equal(DEFAULT_SITE_URL, 'https://negentmind.github.io/scopegrain/');
  assert.match(read('docs/internal/docs-site.md'), /GitHub Actions/);
  assert.match(read('docs/internal/en/docs-site.md'), /GitHub Actions/);
});
