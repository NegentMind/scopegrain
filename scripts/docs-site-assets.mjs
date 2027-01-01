// SPDX-License-Identifier: Apache-2.0
// Static assets embedded in the generated documentation site. Keeping them
// here makes the build self-contained and offline-reproducible: no CDN, no
// external font, no third-party script.

export const SITE_CSS = `:root {
  color-scheme: light dark;
  --bg: #ffffff;
  --fg: #1f2328;
  --muted: #59636e;
  --border: #d1d9e0;
  --panel: #f6f8fa;
  --accent: #0969da;
  --code-bg: #f6f8fa;
  --max: 980px;
  --font: system-ui, -apple-system, "Segoe UI", roboto, "Helvetica Neue", arial, sans-serif;
  --mono: ui-monospace, "SFMono-Regular", "SF Mono", menlo, consolas, "Liberation Mono", monospace;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0d1117;
    --fg: #e6edf3;
    --muted: #8d96a0;
    --border: #30363d;
    --panel: #161b22;
    --accent: #58a6ff;
    --code-bg: #161b22;
  }
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--fg);
  font-family: var(--font);
  line-height: 1.6;
  font-size: 16px;
}
.site-header {
  border-bottom: 1px solid var(--border);
  background: var(--panel);
  padding: 0.6rem 1rem;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem 1.25rem;
  position: sticky;
  top: 0;
  z-index: 10;
}
.site-header .brand { font-weight: 700; text-decoration: none; color: var(--fg); font-size: 1.05rem; }
.site-header nav { display: flex; flex-wrap: wrap; gap: 0.9rem; font-size: 0.92rem; }
.site-header nav a { color: var(--accent); text-decoration: none; }
.site-header nav a:hover { text-decoration: underline; }
.search { margin-left: auto; position: relative; min-width: min(20rem, 100%); }
.search input {
  width: 100%;
  padding: 0.4rem 0.6rem;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  color: var(--fg);
  font: inherit;
  font-size: 0.9rem;
}
.search-results {
  list-style: none;
  margin: 0.35rem 0 0;
  padding: 0;
  position: absolute;
  left: 0;
  right: 0;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 6px;
  max-height: 60vh;
  overflow: auto;
  box-shadow: 0 8px 24px rgb(0 0 0 / 15%);
}
.search-results:empty { display: none; }
.search-results li { padding: 0.35rem 0.6rem; border-bottom: 1px solid var(--border); }
.search-results li:last-child { border-bottom: 0; }
.search-results a { color: var(--fg); text-decoration: none; display: block; font-size: 0.9rem; }
.search-results a:hover { color: var(--accent); }
main { max-width: var(--max); margin: 0 auto; padding: 1.5rem 1.1rem 4rem; }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 2rem 0 0.6rem; scroll-margin-top: 5rem; }
h1 { font-size: 2rem; border-bottom: 1px solid var(--border); padding-bottom: 0.35rem; }
h2 { font-size: 1.5rem; border-bottom: 1px solid var(--border); padding-bottom: 0.25rem; }
h3 { font-size: 1.2rem; }
p, ul, ol, blockquote, table, pre { margin: 0.8rem 0; }
a { color: var(--accent); }
code {
  font-family: var(--mono);
  font-size: 0.88em;
  background: var(--code-bg);
  padding: 0.12em 0.34em;
  border-radius: 4px;
}
pre {
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 0.85rem 1rem;
  overflow: auto;
  font-size: 0.86rem;
  line-height: 1.5;
}
pre code { background: transparent; padding: 0; font-size: inherit; }
blockquote {
  border-left: 4px solid var(--border);
  margin-left: 0;
  padding: 0.1rem 0.9rem;
  color: var(--muted);
}
.table-wrap { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; font-size: 0.92rem; }
th, td { border: 1px solid var(--border); padding: 0.4rem 0.6rem; vertical-align: top; }
th { background: var(--panel); text-align: left; }
img { max-width: 100%; height: auto; }
hr { border: 0; border-top: 1px solid var(--border); margin: 1.6rem 0; }
ul, ol { padding-left: 1.5rem; }
li > p { margin: 0.35rem 0; }
li > input[type="checkbox"] { margin-right: 0.35rem; }
.site-footer {
  border-top: 1px solid var(--border);
  color: var(--muted);
  padding: 1rem 1.1rem 2rem;
  font-size: 0.85rem;
  text-align: center;
}
.site-footer a { color: var(--accent); }
.landing { max-width: 720px; margin: 3rem auto; padding: 0 1.1rem; }
.landing ul { line-height: 2; }
.skip-link { position: absolute; left: -999px; }
.skip-link:focus { left: 1rem; top: 0.5rem; z-index: 20; background: var(--bg); padding: 0.3rem 0.6rem; }
`;

export const SEARCH_JS = `(function () {
  'use strict';
  var script = document.currentScript;
  if (!script) return;
  var indexUrl = script.getAttribute('data-index');
  var root = script.getAttribute('data-root') || '';
  var input = document.getElementById('site-search');
  var list = document.getElementById('search-results');
  if (!indexUrl || !input || !list) return;
  var entriesPromise = null;
  function load() {
    if (!entriesPromise) {
      entriesPromise = fetch(indexUrl, { credentials: 'same-origin' })
        .then(function (response) {
          if (!response.ok) throw new Error('search index unavailable');
          return response.json();
        })
        .catch(function () { return []; });
    }
    return entriesPromise;
  }
  function normalize(value) { return String(value || '').toLowerCase(); }
  function clear() { while (list.firstChild) list.removeChild(list.firstChild); }
  function render(results) {
    clear();
    results.forEach(function (item) {
      var li = document.createElement('li');
      var a = document.createElement('a');
      a.href = root + item.path;
      a.textContent = item.title;
      li.appendChild(a);
      list.appendChild(li);
    });
  }
  input.addEventListener('input', function () {
    var query = normalize(input.value.trim());
    if (query.length < 2) { clear(); return; }
    load().then(function (entries) {
      if (!Array.isArray(entries)) { clear(); return; }
      var results = [];
      for (var i = 0; i < entries.length; i += 1) {
        var item = entries[i];
        var haystack = normalize(item.title + ' ' + (item.headings || []).join(' ') + ' ' + (item.text || ''));
        if (haystack.indexOf(query) !== -1) results.push(item);
        if (results.length >= 20) break;
      }
      render(results);
    });
  });
})();
`;
