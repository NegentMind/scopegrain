# Canonical resource bundle

`manifest.json` is the catalog contract: `entries` are the canonical
resources grouped physically by `tier` (`core`, `advanced`, `experimental`),
`aliases` map deprecated identifiers onto canonical targets,
and `version` is a content semver that must be bumped strictly whenever
anything under `resources/` changes (enforced by
`scripts/check-manifest-version.mjs`).

## Provenance, optional bundles and SBOM metadata

- `provenance.json` assigns every manifest entry an `origin`, `owner`,
  `license`, `bundle` and pinned `sha256` (plus ECC source path/hash for
  imported entries). It is the per-entry provenance/SBOM inventory for the
  whole catalog, including the base catalog and the optional ECC bundle.
- `bundles/<id>.json` declares an optional bundle manifest: source
  repository/pinned commit SHA/license, owner, entry list with sha256 pins
  and support-file pins. Load with
  `loadCatalog({ bundles: [] })` for the base catalog only or
  `loadCatalog({ bundles: ['ecc-integration'] })` to add the optional ECC
  bundle; the default `loadCatalog()` stays backward compatible and returns
  all entries. `checkCatalog`/`catalogFiles` accept the same option.
- `scripts/provenance-audit.mjs` verifies every hash, bundle assignment,
  license field, support file, ECC pin registry (`provenance/ecc-pin.json`)
  and the Python packaging guard (`pyproject.toml` without `.py` sources
  fails). Controls are documented in `provenance/provenance-controls.md`.
- Re-pin/sync procedure and offline rehearsal tooling:
  `provenance/ecc-resync-policy.md`, `scripts/ecc-resync.mjs`.

## File format per kind

| Kind | Location (under `resources/<tier>/`) | File format |
|---|---|---|
| `command` | `commands/*.md` | YAML frontmatter (`name`, `description`) + Markdown body |
| `skill` | `skills/<id>/SKILL.md` | YAML frontmatter (`name`, `description`) + Markdown body |
| `agent` | `agents/*.md` | YAML frontmatter (`name`, `description`) + Markdown body |
| `prompt` | `prompts/*.md` | YAML frontmatter (`name`, `description`) + Markdown body |
| `rule` | `rules/*.md` | Flat Markdown; optional bounded rule-meta frontmatter (below) |
| `reference` | `references/*.md` | Flat Markdown, **no frontmatter** |
| `mcp` | `mcps/*.json` | JSON descriptor (`schemaVersion`, `id`, transport) |
| `profile` | `profiles/*.json` | JSON descriptor (`schemaVersion`, `id`, dependency lists) |

## Why rules and references carry no descriptive frontmatter

Flat format is deliberate, not an omission. Rules and references are
never individually selectable host units: they are bundled as body text
into commands, skills and agents through the manifest dependency keys
(`rules:`, `references:`). Their human-readable `description` lives only
in `manifest.json`. The native renderer reads file frontmatter
exclusively for `skill` and `command` entries (`descFor` in
`src/hosts/native.mjs`); duplicating descriptions into rule/reference
files would create a second source of truth with no consumer — the same
drift hazard the loader comment already records for skills and commands.

## Optional rule metadata frontmatter

`rule` files are the single exception: they may open with a `---`
fenced block of flat `key: value` lines (dotted keys address nested
fields — the same line grammar as the queries frontmatter peek, never
nested YAML) declaring activation and lifecycle metadata. The closed
key set is `category`, `status` (`active|proposed|archived`),
`origin.source`, `origin.evidenceRefs`, `activation.globs`,
`activation.stacks`, `activation.languages`, `enforcement.level`
(`advisory|strict`), `enforcement.verificationRef`, `examples.good`
and `examples.bad`, defined in `src/core/rule-meta.mjs` and exposed on
`kind=rule` resources as `meta` through `getResource` after the
integrity check. When no `status` key is declared, the file's human
`> **Status:**` header is the fallback (`Active | In review | Draft |
Deprecated` map to `active | proposed | proposed | archived`).
Files without a block get the declared defaults
(`status: active`, `origin.source: canonical`,
`enforcement.level: advisory`); a malformed block fails closed.
Bounds: scalar values ≤300 chars, comma-separated list values ≤32
items of ≤160 chars each (evidence refs ≤120), and the block must
close within the file's first 8 KiB. The block carries
machine-consumable metadata only:
no `name`, no `description` (that stays in `manifest.json`) and never
executable commands — `enforcement.verificationRef` is an id
reference into `verification.commands`, nothing more. The full
contract (activation, lifecycle, provenance, non-goals) lives in
`references/rules-format.md`.

## Profile `selection` map (optional)

A `profile` JSON document may declare a `selection` object: named presets
(`profiles`) and component capabilities (`capabilities`) that
`catalog select --profile <preset> --with <family>:<name>` resolves over
this catalog. Each target declares at least one of `tiers` (`core`,
`advanced`, `experimental`), `profiles` (profile ids) or `resources`
(`kind/id`). Names are global — the same preset or capability declared by
two profiles is a `CATALOG_DUPLICATE` — and every referenced profile or
resource must resolve in the same catalog (`CATALOG_MISSING_DEP`), so a
declared map can never half-load.

```json
{
  "selection": {
    "profiles": {
      "minimal": { "profiles": ["core"] },
      "full": { "tiers": ["core", "advanced", "experimental"] }
    },
    "capabilities": {
      "capability:database": { "profiles": ["database"] }
    }
  }
}
```

Resolution is dependency-closed and bounded by the catalog it runs
against: a preset never loads content from another source, and `full`
means every entry of that catalog, never an upstream skill count. The
map is validated against the signed snapshot catalog at load time,
before the mounted-bundle layer and the local-rule overlay are merged:
those layers extend the catalog, never the selection namespace.
