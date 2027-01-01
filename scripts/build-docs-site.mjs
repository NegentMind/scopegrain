#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Static documentation site generator for GitHub Pages.
//
// Sources: every Markdown file under docs/ (Spanish canonical + English
// mirror + internal docs + ADRs) plus the public root documents linked from
// them (README.md, README.en.md, PRODUCT.md, DESIGN.md, CHANGELOG.md,
// SECURITY.md, CONTRIBUTING.md). Each source keeps a stable, path-preserving
// URL: docs/quickstart.md -> docs/quickstart.html. Non-Markdown files under
// docs/ and the root LICENSE/NOTICE/AUTHORS files are copied verbatim.
//
// Generated extras at the site root: index.html, assets/site.css,
// assets/search.js, search-index.json and llms.txt (rewritten from the
// repository llms.txt so its links resolve inside the site).
//
// The build is a pure function of the repository tree and options; it never
// reads the clock, the network or environment-specific state, so repeated
// runs are byte-identical. Internal links are validated against the
// generated file set and a non-empty broken-link report fails the build.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  escapeAttr, escapeHtml, extractMarkdownLinkTargets, renderMarkdown,
} from './docs-site-render.mjs';
import { SITE_CSS, SEARCH_JS } from './docs-site-assets.mjs';

export const DEFAULT_SITE_URL = 'https://negentmind.github.io/scopegrain/';
export const DEFAULT_REPO_URL = 'https://github.com/NegentMind/scopegrain';
export const DEFAULT_REPO_REF = 'HEAD';
const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT_PAGES = Object.freeze([
  'README.md', 'README.en.md', 'PRODUCT.md', 'DESIGN.md',
  'CHANGELOG.md', 'SECURITY.md', 'CONTRIBUTING.md',
]);
const ROOT_ASSETS = Object.freeze(['LICENSE', 'NOTICE', 'AUTHORS']);

export function parseArgs(argv) {
  const args = {
    root: DEFAULT_ROOT,
    out: null,
    siteUrl: DEFAULT_SITE_URL,
    repoUrl: DEFAULT_REPO_URL,
    repoRef: DEFAULT_REPO_REF,
    check: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--check') { args.check = true; continue; }
    if (flag === '--help' || flag === '-h') { args.help = true; continue; }
    if (flag === '--root' || flag === '--out' || flag === '--site-url'
      || flag === '--repo-url' || flag === '--repo-ref') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`${flag} requires a value`);
      }
      args[flag.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value;
      i += 1;
      continue;
    }
    throw new Error(`unknown argument: ${flag}`);
  }
  return args;
}

function walkFiles(root, relDir, out = []) {
  const absDir = path.join(root, ...relDir.split('/'));
  if (!fs.existsSync(absDir)) return out;
  const entries = fs.readdirSync(absDir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const rel = `${relDir}/${entry.name}`;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) walkFiles(root, rel, out);
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

export function pageOutputPath(sourceRel) {
  return sourceRel.endsWith('.md')
    ? `${sourceRel.slice(0, -3)}.html`
    : null;
}

export function pageLanguage(sourceRel) {
  if (sourceRel === 'README.en.md') return 'en';
  if (sourceRel.startsWith('docs/en/') || sourceRel.startsWith('docs/internal/en/')) {
    return 'en';
  }
  return 'es';
}

export function languageCounterpart(sourceRel) {
  if (sourceRel === 'README.md') return 'README.en.md';
  if (sourceRel === 'README.en.md') return 'README.md';
  if (sourceRel.startsWith('docs/internal/en/')) {
    return `docs/internal/${sourceRel.slice('docs/internal/en/'.length)}`;
  }
  if (sourceRel.startsWith('docs/internal/')) {
    return `docs/internal/en/${sourceRel.slice('docs/internal/'.length)}`;
  }
  if (sourceRel.startsWith('docs/en/')) {
    return `docs/${sourceRel.slice('docs/en/'.length)}`;
  }
  if (sourceRel.startsWith('docs/')) {
    return `docs/en/${sourceRel.slice('docs/'.length)}`;
  }
  return null;
}

function posixRelative(fromFile, toFile) {
  const rel = path.posix.relative(path.posix.dirname(fromFile), toFile);
  return rel === '' ? path.posix.basename(toFile) : rel;
}

function joinUrlPath(siteUrl, outPath) {
  const base = siteUrl.endsWith('/') ? siteUrl : `${siteUrl}/`;
  return `${base}${outPath.replace(/^\/+/, '')}`;
}

function decodeEntities(value) {
  return String(value)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function makeLinkRewriter({ root, sourceRel, outPath, pageBySource, siteFiles, repoUrl, repoRef }) {
  const repoBase = repoUrl.replace(/\/+$/, '');
  return (rawUrl) => {
    if (!rawUrl) return rawUrl;
    const url = String(rawUrl);
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(url)) return url;
    const split = /^([^#?]*)([?#][\s\S]*)?$/.exec(url);
    if (!split || split[1] === '') return url;
    const rawTarget = split[1];
    const suffix = split[2] || '';
    let target = rawTarget;
    try { target = decodeURIComponent(rawTarget); } catch { /* keep raw */ }
    const resolved = path.posix.normalize(
      path.posix.join(path.posix.dirname(sourceRel), target));
    if (resolved.startsWith('../') || resolved === '..') return url;
    if (resolved.endsWith('.md')) {
      const pageOut = pageBySource.get(resolved);
      if (pageOut) return `${posixRelative(outPath, pageOut)}${suffix}`;
      const absRepo = path.join(root, ...resolved.split('/'));
      if (fs.existsSync(absRepo)) {
        const stat = fs.statSync(absRepo);
        const kind = stat.isDirectory() ? 'tree' : 'blob';
        return `${repoBase}/${kind}/${repoRef}/${resolved}${suffix}`;
      }
      return url;
    }
    if (siteFiles.has(resolved)) {
      return `${posixRelative(outPath, resolved)}${suffix}`;
    }
    const absRepo = path.join(root, ...resolved.split('/'));
    if (fs.existsSync(absRepo)) {
      const stat = fs.statSync(absRepo);
      const kind = stat.isDirectory() ? 'tree' : 'blob';
      return `${repoBase}/${kind}/${repoRef}/${resolved}${suffix}`;
    }
    return url;
  };
}

function plainTextFromHtml(html) {
  return decodeEntities(String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function pageShell({ title, lang, outPath, content, siteUrl, repoUrl, counterpartOut }) {
  const cssHref = posixRelative(outPath, 'assets/site.css');
  const scriptSrc = posixRelative(outPath, 'assets/search.js');
  const indexHref = posixRelative(outPath, 'search-index.json');
  const rootHref = posixRelative(outPath, 'index.html');
  const llmsHref = posixRelative(outPath, 'llms.txt');
  const es = lang === 'es';
  const homeLabel = es ? 'Inicio' : 'Home';
  const searchLabel = es ? 'Buscar en la documentación' : 'Search the documentation';
  const repoLabel = es ? 'Repositorio' : 'Repository';
  const docsEs = posixRelative(outPath, 'docs/index.html');
  const docsEn = posixRelative(outPath, 'docs/en/index.html');
  const switchLabel = es ? 'English' : 'Español';
  const switchHref = counterpartOut
    ? posixRelative(outPath, counterpartOut)
    : posixRelative(outPath, es ? 'docs/en/index.html' : 'docs/index.html');
  const footerText = es
    ? 'Sitio estático generado desde docs/ (ES canónico, EN espejo). Licencia Apache-2.0.'
    : 'Static site generated from docs/ (canonical ES, EN mirror). Apache-2.0 license.';
  const canonical = siteUrl ? `<link rel="canonical" href="${escapeAttr(joinUrlPath(siteUrl, outPath))}">\n` : '';
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · Scopegrain</title>
${canonical}<link rel="stylesheet" href="${escapeAttr(cssHref)}">
</head>
<body>
<a class="skip-link" href="#content">${es ? 'Saltar al contenido' : 'Skip to content'}</a>
<header class="site-header">
  <a class="brand" href="${escapeAttr(rootHref)}">Scopegrain</a>
  <nav aria-label="Site">
    <a href="${escapeAttr(rootHref)}">${homeLabel}</a>
    <a href="${escapeAttr(docsEs)}">Docs (ES)</a>
    <a href="${escapeAttr(docsEn)}">Docs (EN)</a>
    <a href="${escapeAttr(switchHref)}" hreflang="${es ? 'en' : 'es'}">${switchLabel}</a>
    <a href="${escapeAttr(repoUrl)}" rel="noopener">${repoLabel}</a>
  </nav>
  <form class="search" role="search" onsubmit="return false">
    <label class="skip-link" for="site-search">${searchLabel}</label>
    <input id="site-search" type="search" autocomplete="off" placeholder="${escapeAttr(searchLabel)}">
    <ul id="search-results" class="search-results" aria-live="polite"></ul>
  </form>
</header>
<main id="content">
${content}
</main>
<footer class="site-footer">
  <p>${footerText} <a href="${escapeAttr(llmsHref)}">llms.txt</a></p>
</footer>
<script src="${escapeAttr(scriptSrc)}" data-index="${escapeAttr(indexHref)}" data-root="${escapeAttr(rootHref)}" defer></script>
</body>
</html>
`;
}

function landingHtml(repoUrl) {
  const repoLabel = repoUrl.replace(/^https?:\/\//, '');
  return `<section class="landing">
<h1>Scopegrain</h1>
<p>Documentación pública del harness de ingeniería para agentes de código.</p>
<ul>
  <li><a href="docs/index.html">Documentación (Español, canónica)</a></li>
  <li><a href="docs/en/index.html">Documentation (English translation)</a></li>
  <li><a href="README.html">README (Español)</a> · <a href="README.en.html">README (English)</a></li>
  <li><a href="llms.txt">llms.txt</a> — índice para agentes y buscadores</li>
  <li><a href="${escapeAttr(repoUrl)}">${escapeHtml(repoLabel)}</a></li>
</ul>
</section>`;
}

export function buildSite({
  root = DEFAULT_ROOT,
  siteUrl = DEFAULT_SITE_URL,
  repoUrl = DEFAULT_REPO_URL,
  repoRef = DEFAULT_REPO_REF,
} = {}) {
  const files = new Map();
  const pageBySource = new Map();
  const sourceByPage = new Map();
  const sources = [];

  for (const rel of walkFiles(root, 'docs')) {
    if (rel.endsWith('.md')) sources.push(rel);
    else files.set(rel, fs.readFileSync(path.join(root, ...rel.split('/'))));
  }
  for (const rel of ROOT_PAGES) {
    if (fs.existsSync(path.join(root, rel))) sources.push(rel);
  }
  for (const rel of ROOT_ASSETS) {
    const abs = path.join(root, rel);
    if (fs.existsSync(abs)) files.set(rel, fs.readFileSync(abs));
  }
  sources.sort();
  for (const sourceRel of sources) {
    const outPath = pageOutputPath(sourceRel);
    pageBySource.set(sourceRel, outPath);
    sourceByPage.set(outPath, sourceRel);
  }
  const siteFiles = new Set(files.keys());
  for (const outPath of pageBySource.values()) siteFiles.add(outPath);

  const searchEntries = [];
  const pageMeta = new Map();
  for (const sourceRel of sources) {
    const outPath = pageBySource.get(sourceRel);
    const source = fs.readFileSync(path.join(root, ...sourceRel.split('/')), 'utf8');
    const lang = pageLanguage(sourceRel);
    const rewriteUrl = makeLinkRewriter({
      root, sourceRel, outPath, pageBySource, siteFiles, repoUrl, repoRef,
    });
    const rendered = renderMarkdown(source, { rewriteUrl });
    const title = rendered.title || path.posix.basename(sourceRel, '.md');
    pageMeta.set(outPath, { sourceRel, outPath, lang, title });
    const html = rendered.html;
    files.set(outPath, html);
    searchEntries.push({
      title,
      path: outPath,
      lang,
      headings: rendered.headings.map((heading) => heading.text).slice(0, 80),
      text: plainTextFromHtml(html).slice(0, 1200),
    });
  }

  for (const [outPath, meta] of pageMeta.entries()) {
    const counterpartSource = languageCounterpart(meta.sourceRel);
    const counterpartOut = counterpartSource
      ? pageBySource.get(counterpartSource) ?? null
      : null;
    const body = files.get(outPath);
    files.set(outPath, pageShell({
      title: meta.title,
      lang: meta.lang,
      outPath,
      content: body,
      siteUrl,
      repoUrl,
      counterpartOut,
    }));
  }

  files.set('index.html', pageShell({
    title: 'Documentación',
    lang: 'es',
    outPath: 'index.html',
    content: landingHtml(repoUrl),
    siteUrl,
    repoUrl,
    counterpartOut: 'docs/en/index.html',
  }));
  files.set('assets/site.css', SITE_CSS);
  files.set('assets/search.js', SEARCH_JS);
  searchEntries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  files.set('search-index.json', `${JSON.stringify(searchEntries)}\n`);

  const llmsSource = fs.existsSync(path.join(root, 'llms.txt'))
    ? fs.readFileSync(path.join(root, 'llms.txt'), 'utf8')
    : `# Scopegrain\n\n> Static documentation site index.\n\n${searchEntries
      .map((entry) => `- [${entry.title}](${entry.path})`).join('\n')}\n`;
  const rewriteLlms = makeLinkRewriter({
    root,
    sourceRel: 'llms.txt',
    outPath: 'llms.txt',
    pageBySource,
    siteFiles,
    repoUrl,
    repoRef,
  });
  const rewrittenLlms = llmsSource.replace(
    /\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g,
    (full, target) => `](${rewriteLlms(target)})`);
  files.set('llms.txt', rewrittenLlms);

  const sorted = new Map([...files.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const validation = validateSiteLinks(sorted);
  return {
    files: sorted,
    pages: [...pageMeta.values()],
    searchEntries,
    validation,
    stats: {
      pages: pageMeta.size,
      assets: [...sorted.keys()].filter((key) => !key.endsWith('.html')
        && key !== 'llms.txt' && key !== 'search-index.json'
        && key !== 'assets/site.css' && key !== 'assets/search.js').length,
      files: sorted.size,
      checkedLinks: validation.checked,
      brokenLinks: validation.broken.length,
    },
  };
}

function checkTarget(raw, fromPath, fileSet) {
  if (!raw) return null;
  const value = decodeEntities(raw).trim();
  if (!value) return null;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(value)) return null;
  let clean = value.split('#')[0].split('?')[0];
  if (!clean) return null;
  try { clean = decodeURIComponent(clean); } catch { /* keep raw */ }
  let resolved;
  if (clean.startsWith('/')) {
    resolved = path.posix.normalize(clean.replace(/^\/+/, ''));
  } else {
    resolved = path.posix.normalize(path.posix.join(path.posix.dirname(fromPath), clean));
  }
  if (resolved.startsWith('../') || resolved === '..') {
    return { broken: `${fromPath}: escapes site root '${value}'` };
  }
  const target = resolved === '.' ? '' : resolved;
  const exists = target === ''
    ? fileSet.has('index.html')
    : fileSet.has(target) || fileSet.has(`${target.replace(/\/+$/, '')}/index.html`);
  if (!exists) return { broken: `${fromPath}: broken internal link '${value}'` };
  return { ok: true };
}

export function validateSiteLinks(files) {
  const fileSet = new Set(files.keys());
  const broken = [];
  let checked = 0;
  for (const [filePath, content] of files.entries()) {
    if (filePath.endsWith('.html')) {
      const html = Buffer.isBuffer(content) ? content.toString('utf8') : content;
      const re = /\b(?:href|src)="([^"]*)"/g;
      let match = re.exec(html);
      while (match) {
        checked += 1;
        const result = checkTarget(match[1], filePath, fileSet);
        if (result?.broken) broken.push(result.broken);
        match = re.exec(html);
      }
    } else if (filePath === 'llms.txt') {
      const text = String(content);
      for (const target of extractMarkdownLinkTargets(text)) {
        checked += 1;
        const result = checkTarget(target, filePath, fileSet);
        if (result?.broken) broken.push(result.broken);
      }
    }
  }
  if (files.has('search-index.json')) {
    try {
      const parsed = JSON.parse(String(files.get('search-index.json')));
      for (const entry of parsed) {
        checked += 1;
        if (!entry || typeof entry.path !== 'string' || !fileSet.has(entry.path)) {
          broken.push(`search-index.json: missing page '${entry?.path}'`);
        }
      }
    } catch {
      broken.push('search-index.json: invalid JSON');
    }
  }
  const unique = [...new Set(broken)].sort();
  return { ok: unique.length === 0, broken: unique, checked };
}

function assertSafeOutDir(outDir, root) {
  const absOut = path.resolve(outDir);
  const absRoot = path.resolve(root);
  const parsed = path.parse(absOut);
  if (absOut === parsed.root) throw new Error(`refusing to use filesystem root as --out: ${absOut}`);
  if (absOut === absRoot || absRoot.startsWith(`${absOut}${path.sep}`)) {
    throw new Error(`--out must not contain the repository root: ${absOut}`);
  }
  return absOut;
}

export function writeSite(files, outDir, root = DEFAULT_ROOT) {
  const absOut = assertSafeOutDir(outDir, root);
  fs.rmSync(absOut, { recursive: true, force: true });
  fs.mkdirSync(absOut, { recursive: true });
  for (const [rel, content] of files.entries()) {
    const abs = path.join(absOut, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return absOut;
}

function usage() {
  return [
    'usage: node scripts/build-docs-site.mjs [options]',
    '  --out DIR        write the generated site to DIR (default: site-dist)',
    '  --check          validate in memory; do not write output',
    '  --root DIR       repository root (default: this checkout)',
    '  --site-url URL   canonical site base URL',
    '  --repo-url URL   repository URL used for links outside the site',
    '  --repo-ref REF   git ref used in repository links (default: HEAD)',
  ].join('\n');
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n${usage()}\n`);
    process.exit(2);
  }
  if (args.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  let result;
  try {
    result = buildSite({
      root: args.root,
      siteUrl: args.siteUrl,
      repoUrl: args.repoUrl,
      repoRef: args.repoRef,
    });
  } catch (error) {
    process.stderr.write(`docs site build failed: ${error.message}\n`);
    process.exit(1);
  }
  if (!result.validation.ok) {
    process.stderr.write(`docs site has broken internal links (${result.validation.broken.length}):\n`);
    for (const line of result.validation.broken.slice(0, 40)) {
      process.stderr.write(`- ${line}\n`);
    }
    process.exit(1);
  }
  if (args.check) {
    process.stdout.write(`docs site check ok: ${result.stats.pages} pages, `
      + `${result.stats.files} files, ${result.stats.checkedLinks} links checked\n`);
    return;
  }
  const out = args.out ?? path.join(args.root, 'site-dist');
  const absOut = writeSite(result.files, out, args.root);
  process.stdout.write(`docs site built: ${absOut} (${result.stats.pages} pages, `
    + `${result.stats.files} files, ${result.stats.checkedLinks} links checked)\n`);
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
