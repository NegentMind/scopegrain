<!-- translated-from: docs/internal/docs-site.md @ 2026-12-31 -->
# Public documentation site (GitHub Pages)

> Static site generated from `docs/` (canonical Spanish + English
> translation) and served by GitHub Pages. Preparation is local and
> reproducible offline; enabling GitHub Pages and the first deployment
> require an owner action.

## What it generates

The generator `scripts/build-docs-site.mjs` reads:

- every Markdown file under `docs/` (root, `docs/en/`, `docs/internal/`,
  `docs/internal/en/`, `docs/adr/`), keeping a stable path per file:
  `docs/quickstart.md` -> `docs/quickstart.html`;
- the public root documents linked from them (`README.md`,
  `README.en.md`, `PRODUCT.md`, `DESIGN.md`, `CHANGELOG.md`, `SECURITY.md`,
  `CONTRIBUTING.md`);
- non-Markdown assets under `docs/` (images, videos, subtitles, JSON)
  and `LICENSE`, `NOTICE`, `AUTHORS` at the site root.

It also emits `index.html` at the site root (ES landing with ES/EN links),
`assets/site.css`, `assets/search.js`, `search-index.json` (static
client-side search index) and `llms.txt`, rewritten from the repository
`llms.txt` so its links point at the generated pages.

Relative links to other Markdown files are rewritten to `.html`. Links to
repository files that are not part of the site (`src/`, `.github/`,
`resources/`, etc.) are rewritten to GitHub URLs (`blob`/`tree` at `HEAD`
by default). External links and `#...` anchors stay untouched. Generation
uses no clock, network or machine state: two runs produce identical bytes.

## Local verification

```bash
node scripts/build-docs-site.mjs --check
node scripts/build-docs-site.mjs --out site-dist
node --test tests/docs-site.test.mjs
```

`--check` builds in memory, validates every internal link against the
generated file set and exits non-zero on any broken link. Build output is
written only with `--out` (default `site-dist/`, ignored by Git).
`npm run docs:site:check` and `npm run docs:site` are the equivalent
shortcuts.

## CI and deployment

`.github/workflows/pages.yml` runs on every push and pull request:

1. `node scripts/build-docs-site.mjs --check` (internal links);
2. `node scripts/build-docs-site.mjs --out _site` (static artifact);
3. `node --test tests/docs-site.test.mjs` (deterministic tests).

The `deploy` job publishes `_site` with `actions/deploy-pages` only for a
push to the repository's default branch (resolved at run time with
`github.event.repository.default_branch`) or a manual
`workflow_dispatch`. A pull request never deploys. The workflow does not
install npm dependencies: the generator uses Node 24 built-ins only.

## Activation (owner action)

Prerequisites: public repository and a default branch containing the
commit with `docs/` and `.github/workflows/pages.yml`.

1. On GitHub: Settings -> Pages -> Build and deployment -> Source:
   **GitHub Actions**. Without this step the `deploy` job fails when
   publishing.
2. Merge to the default branch (or run the workflow by hand from
   Actions -> Docs site (GitHub Pages) -> Run workflow on that branch).
3. Verify `https://negentmind.github.io/scopegrain/`, the bilingual
   landing page, a `docs/` page and `llms.txt` at the site root.
4. The ES/EN README links point to that URL. If the repository or
   organization is renamed, update `DEFAULT_SITE_URL` in
   `scripts/build-docs-site.mjs` and both READMEs in the same change.

The Pages URL is derived from repository `NegentMind/scopegrain`; it has
not been checked online because deployment has not run.

## Declared limits

- Anchors (`#section`) and in-page target existence are not validated;
  only linked files are.
- No syntax highlighting or Mermaid diagram rendering: blocks render as
  code.
- Search is a static client-side index; there is no host search server.
- Internal documents (`docs/internal/`, `docs/internal/en/`) are
  published alongside the rest because the site serves `docs/` in full.
- Links to files outside the site point at GitHub `HEAD`; on a private
  repository they would not be reachable for an anonymous visitor.
- External images and badges in the README need network to display.
- `pages.yml` uses the official `upload-pages-artifact@v3` and
  `deploy-pages@v4` actions by version tag; if repo policy requires SHA
  pinning like `verify.yml`/`release.yml`, pin them before activating.
- Enabling Pages, running the workflow and the first deployment have not
  been executed in this preparation.

## Rollback

If the published site must be withdrawn, set Settings -> Pages to None
(or revert `.github/workflows/pages.yml`); after a new merge the job no
longer deploys. The local site can be regenerated at any time with
`node scripts/build-docs-site.mjs --out site-dist`.
