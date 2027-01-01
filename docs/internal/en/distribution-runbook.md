<!-- translated-from: docs/internal/distribution-runbook.md @ 2026-12-31 -->
# External distribution runbook (skills.sh, MCP Registry, awesome-opencode)

> Status 2027-01-01 (published with owner authorization): the public mirror
> `NegentMind/scopegrain-skills` exists with `Validate skills` green and
> `npx skills add` verified; npm published `@negent-mind/scopegrain` at
> `0.3.0`, `0.3.1` and `0.3.2` (OIDC provenance); the MCP Registry shows
> `io.github.NegentMind/scopegrain` `0.3.2` active (workflow
> `.github/workflows/publish-mcp-registry.yml`, OIDC); GitHub Pages serves
> `https://negentmind.github.io/scopegrain/` with `llms.txt`. The
> awesome-opencode PR has not been executed: the repo requires >=25 stars
> and this project has 0, so a PR would be rejected automatically.

## Status and decision

- The [skills-distribution-eval.md](skills-distribution-eval.md) evaluation
  recommends C short term (the binary already projects the skills) and B
  if skills.sh presence is wanted (mirror repository
  `NegentMind/scopegrain-skills` with a `skills/` root).
- The owner asked to prepare skills.sh/MCP Registry distribution with
  release 0.3.0 and publish once credentials/remote are confirmed. The
  public benchmark is not published yet.
- The owner chose to execute external distribution with the release
  (2026-12-31): mirror B (`NegentMind/scopegrain-skills`) was published and C
  remains the documented native channel. External publication executed on
  2027-01-01 with confirmed credentials.
- The evaluation carries historical figures (2026-11-24: 44 skills under
  `resources/skills/`). The current state is in section 6 of the
  evaluation: 316 skills across tiers, 15 portable core skills selected
  for the mirror.

## Version and package/listing correlation

`package.json` is the single release-version source; `server.json`
(version and `packages[].version`), `package-lock.json` and
`viewer/package.json` are synchronized by the script;
`resources/manifest.json` is versioned independently and only bumps when
the release touches `resources/`.

```bash
node scripts/check-release-versions.mjs --check
node scripts/check-release-versions.mjs --write
node scripts/check-release-versions.mjs --check --tag v0.3.0
```

`--write` does not touch `package.json`. Before publishing, `verify.yml`
runs `--check` and `release.yml` runs `--check --tag "$GITHUB_REF_NAME"`;
the MCP Registry listing publishes whatever `server.json` declares, so the
listing version is tied to the npm package version by those gates.

## Option C (native channel, no external publication)

Requires no artifacts or network: `scopegrain init`/`host activate`
project catalog skills into each host. It is the default option if the
owner does not confirm creating the public mirror.

## Option B: skills mirror for skills.sh

The `scripts/build-skills-mirror.mjs` generator builds a ready-to-push
tree for a new repository, offline and deterministically:

- selects skills under `resources/core/skills/` with no harness coupling
  (no `scopegrain`, `.scopegrain`, `scopegrain_` or `resources/*`
  references): 15 of 29 core; 14 coupled ones are excluded;
- leaves out the 287 `resources/advanced/skills/` skills (ECC import)
  pending curation and provenance/license review;
- adds `license: Apache-2.0` to each `SKILL.md` frontmatter, copies extra
  skill files when present, and adds `README.md`, `LICENSE`, `NOTICE`,
  `AUTHORS`, `scripts/validate-skills.mjs`, `.github/workflows/validate.yml`
  and `.gitignore` to the mirror tree.

Local preparation and verification (offline):

```bash
node scripts/build-skills-mirror.mjs --check
node scripts/build-skills-mirror.mjs --out skills-mirror-dist
node skills-mirror-dist/scripts/validate-skills.mjs
node --test tests/skills-mirror.test.mjs
```

After the release bump, regenerate so the mirror README declares version
0.3.0; the generator reads `package.json` by default.

Publication (owner only, needs network and authenticated `gh`; not
executed):

```bash
cd skills-mirror-dist
git init -b main
git add .
git commit -m "chore: import portable Scopegrain skills 0.3.0"
gh repo create NegentMind/scopegrain-skills --public \
  --description "Portable Agent Skills curated from Scopegrain (Apache-2.0)" \
  --source . --remote origin --push
```

Post-verification:

```bash
# In a temporary directory, outside the repo:
DISABLE_TELEMETRY=1 npx skills add NegentMind/scopegrain-skills \
  --skill code-review-and-quality
```

- Confirm the CLI installs only the chosen skill and its frontmatter keeps
  `name`, `description` and `license`.
- Confirm presence on skills.sh by searching for `scopegrain-skills` on
  the site; the exact skills.sh URL/index pattern was not verified online
  in this preparation.
- The `npx skills add` CLI and the skills.sh listing have not been run:
  discovery behaviour and telemetry must be validated during that
  verification.

## MCP Registry

Prerequisite: package `@negent-mind/scopegrain@0.3.0` already published to
npm (see [release-runbook.md](release-runbook.md)) and `server.json`
synchronized with the release version.

Exact commands (owner only; need network; the official CLI and its current
version must be confirmed against the registry documentation at execution
time, not verifiable offline):

```bash
# Install/update mcp-publisher per the current official documentation
mcp-publisher login github
mcp-publisher publish
```

`mcp-publisher publish` validates `server.json` against `package.json`
(`mcpName: io.github.NegentMind/scopegrain`) and against the published npm
tarball; npm must go first. Post-verification: search for
`io.github.NegentMind/scopegrain` in the MCP Registry and check that the
listing version and the package version match `package.json`.

## PR to awesome-opencode

The exact repository and format of the `awesome-opencode` list must be
confirmed online at execution time (not verified offline). Procedure:

```bash
gh repo fork <owner>/awesome-opencode --clone
# Edit README/listing following the repository rules and add:
# - [Scopegrain](https://github.com/NegentMind/scopegrain) - Local-first,
#   project-neutral engineering harness for coding agents: contracted tasks,
#   local journal, bounded verification and optional MCP server (Apache-2.0).
git checkout -b add-scopegrain
git add README.md
git commit -m "Add Scopegrain"
gh pr create --title "Add Scopegrain" --body "Adds Scopegrain, a local-first engineering harness for coding agents. Public docs: https://negentmind.github.io/scopegrain/"
```

Verifiable description: only mechanisms present in the repository and
public documentation; no output-improvement, productivity or adoption
claims (there is no public benchmark or external evaluation). The PR has
not been opened.

## Post-verification (owner checklist)

- [x] `npm view @negent-mind/scopegrain version` returns 0.3.2 (`latest`)
      with OIDC provenance; clean installation verified.
- [x] The MCP Registry listing shows `io.github.NegentMind/scopegrain` at
      0.3.2 active with the correct npm package.
- [x] Mirror `NegentMind/scopegrain-skills` exists, its `Validate skills`
      workflow is green and `npx skills add` installed
      `code-review-and-quality` in a temporary directory.
- [ ] The awesome-opencode PR has not been executed: it requires >=25 stars
      and the repository has 0; no PR is opened that would be rejected.
- [x] Record links and date in task evidence; do not publish benchmark or
      adoption claims.

## Limits

- Published: npm 0.3.0/0.3.1/0.3.2, MCP Registry 0.3.2, GitHub Pages and skills
  mirror. The public benchmark remains unpublished; the awesome-opencode PR
  has not been executed because of the traction requirement (0 stars).
- The mirror is generated by `scripts/build-skills-mirror.mjs`; advanced
  skills (287) and coupled core skills (14) stay out.
- `mcp-publisher`, `npx skills add`, skills.sh and awesome-opencode syntax
  was checked against official documentation on 2027-01-01; the OIDC MCP
  Registry flow is pinned in `.github/workflows/publish-mcp-registry.yml`.
