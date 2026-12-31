<!-- translated-from: docs/internal/distribution.md @ 2026-12-29 -->
# Declarative distribution (`dist`)

> English translation. The canonical Spanish document is
> [`../distribution.md`](../distribution.md); the Spanish text prevails if they diverge.

The `dist` family is the catalog's distribution machinery: multi-source
catalog stacks, installable bundles, resource-contributing extensions
and presets that layer over served resources. Everything is
declarative — validation, composition and planning; remote content is
never downloaded or executed.

**Remote boundary closed by design:** sources are limited to `file://`
URIs. An `http(s)` URI validates its shape but is refused at load with
`REMOTE_CATALOG_UNSUPPORTED`; no inert "future remote" flags exist.
Mutations are recorded in a dedicated CAS journal and serialized under
the subsystem lock.

## Physical and logical catalog layout

The canonical catalog is physically grouped by tier:
`resources/core/<component>/...`, `resources/advanced/<component>/...` and
`resources/experimental/<component>/...`. The tier is selection metadata in
`resources/manifest.json`, not part of the identifier a model should read.

When resources are projected into a workspace, the served path is the flat
logical form `<component>/...` (`references/...`, `prompts/...`,
`agents/...`). Model-facing bodies and cross-references therefore use that
form; physical `resources/` paths belong to the manifest, the canonical
installation and distribution tooling.

## Verb inventory (21)

### Declarative workflow runner

| Verb | What it does |
|---|---|
| `dist run --project PATH --input FILE [--no-resume]` | Runs a declarative workflow document with the whitelisted harness primitives (`task.transition`, `methodology.check`, `converge.*`, `analyze.task`, `checklist.*`, `noop`), closed per-op args. Atomic checkpoints under `<state>/workflow-runs/`; resumes without re-executing unless `--no-resume`. |

### Catalog composition and validation

| Verb | What it does |
|---|---|
| `dist stack --project PATH --input FILE` | Merges `file://` catalogs by priority from `{sources:[{uri,priority}]}`. |
| `dist compose --project PATH --input FILE` | Composes a base text with `{base, layers}` using the `replace`/`prepend`/`append`/`wrap`/`replace-section` ops. |
| `dist validate --project PATH --input FILE` | Validates a catalog submission: slug `id`, semver `version`, `source.uri`, mandatory `sha256` on remote sources. |
| `dist bundle-validate --project PATH --input FILE` | Validates a bundle document: `requires` with pins and missing-entry detection. |

### Bundles (install, mount, uninstall)

| Verb | What it does |
|---|---|
| `dist bundle-install --project PATH --input FILE [--apply]` | Preview by default; with `--apply` copies the required `file://` sources under `<configDir>/bundles/<id>/` (256-file / 16 MiB cap, create-only, idempotent, content-addressed provenance with per-pin sha256 verification). |
| `dist bundle-mount --project PATH ID` | Mounts an installed bundle into the workspace catalog. |
| `dist bundle-unmount --project PATH ID` | Unmounts a bundle from the catalog. |
| `dist bundle-uninstall --project PATH ID [--keep-files] [--apply]` | Removes the installed bundle; `--keep-files` keeps the copied files. Preview by default: without `--apply` it lists the unmount and the candidate files without deleting anything; `--apply` performs the removal (journaled). |
| `dist mounted-list --project PATH` | Lists the active mounted entries. |

Pinned packs from an external snapshot are produced by the core API
`packEccSnapshot(ctx, {sourceRoot, pinnedSha, apply})` (task 568): it
runs the ECC converter over a SHA-pinned `file://` source tree and
stages one pack per domain (destination kind) under
`<configDir>/ecc-packs/<pack-id>/`, splitting a domain into numbered
packs (`ecc-skill`, `ecc-skill-2`, ...) whenever the current
256-file / 16 MiB bundle cap would be exceeded -- the cap is never
raised to fit a domain. Each staged pack carries its payload files, a
per-pack `NOTICE.md`, a `catalog.json`, a `bundle.json` (green under
`dist bundle-validate`, consumable by `dist bundle-install` with a
sha256 pin per entry) and a `provenance.json` manifest (source pin,
per-file sha256 and license state, per-pack digest); a top-level
`manifest.json` indexes every pack. Packing is dry-run by default and
create-only on `--apply`; identical inputs restage byte-identical
packs. Pieces screened by the shared secret catalog are excluded
whole and reported by pattern tag and path only -- never waived and
never staged -- and no executable or auto-activated payload is packed.

Mounting those packs is verified end to end (task 569): pack catalog
entries carry `description` and `modes` (commands with no declared
mode axis map to the single conventional `default` mode, which the
mounted-catalog loader requires), bundle `requires` are
kind-qualified, and the bundle document retains the source snapshot
pin (`source.pinnedSha`), which install records in bundle provenance
and the dist journal (`sourcePin` beside the CAS sha256 anchors) and
mount records per mounted entry. `mountBundle` re-hashes and
re-screens **every** installed file -- mains and support pieces alike,
per `provenance.files` -- before persisting anything, and the bundle
directory itself is inventoried: the on-disk regular-file set must
equal `provenance.files` plus `provenance.json`, so a support record
deleted from the manifest while the support is replaced on disk, or
an extra file planted in the bundle dir, fails closed instead of
escaping the re-screen. The live `provenance.json` bytes must also
match the newest `bundle-install` CAS anchor recorded for that file
in the dist journal (no retained anchor fails closed), so a
provenance edited to bless drifted clean bytes cannot mount; a
tampered support file likewise fails closed with the previous
mounted state untouched. Precedence is fail-closed:
snapshot and other bundles keep their ids (`CATALOG_DUPLICATE` on
same-kind collisions, alias shadowing, and cross-domain bare-id
collisions -- including bare ids held by a snapshot alias of another
kind; the first mount wins a bare id across kinds, because
host projection flattens kinds), while re-mounting a bundle's own
entries refreshes them in place. Doctor's `mounted-bundles` check
audits the mounted layer against provenance (including the
bundle-install anchor above and symmetric source-pin agreement
across provenance, mounted entries and the journal mount/install
records) and the dist-journal chain, and reports a warning-level
upgrade signal when the staged
`ecc-packs/manifest.json` pin differs from a mounted bundle's pin;
host support tiers are never upgraded by mounting or by CLI presence
(`supported` remains only the native-pilot classification).

### Extensions

| Verb | What it does |
|---|---|
| `dist extension-register --project PATH --input FILE` | Create-only registration: `id`, semver `version`, `source`, `lifecycle` (`onInstall`/`onActivate`/`onRemove`) and `contributes` in `<kind>/<id>` form. |
| `dist extension-list --project PATH` | Lists the extension registry. |
| `dist extension-activate --project PATH ID` / `dist extension-deactivate --project PATH ID` | `registered -> active <-> disabled` lifecycle; activation validates `contributes` against the workspace catalog. Active extensions contribute their declared resources into workflow packets. |
| `dist extension-remove --project PATH ID [--apply]` | Removes an extension; it must be `disabled` first. Preview by default; `--apply` performs the removal (journaled). |

### Presets

| Verb | What it does |
|---|---|
| `dist preset-register --project PATH --input FILE` | Create-only registration of a preset `{id, priority, overrides:[]}`; each override carries a `target` (`*`, `<kind>/*` or `<kind>/<id>`) and an `op`. |
| `dist preset-list --project PATH` | Lists registered presets. |
| `dist preset-remove --project PATH ID [--apply]` | Removes a preset. Preview by default; `--apply` performs the removal (journaled). |

### Maintenance and trail

| Verb | What it does |
|---|---|
| `dist selftest --project PATH` | Subsystem self-check. |
| `dist journal --project PATH [--tail N] [--registry R] [--op O] [--id I]` | Reads the CAS mutation trail (bundle/extension/preset) with optional filters. |
| `dist pack --project PATH --source DIR --out FILE` | Packs a directory into a deterministic bundle file. |

## How presets are consumed

A preset's overrides apply when catalog resources are served inside
workflow packets (`workflow` and the catalog aliases such as
`pipeline`/`status`): `buildWorkflowPacket` selects the layers of
registered presets matching `target` in ascending `priority` order (the
highest priority applies last), composes the resource text with
`composeResource` and leaves an auditable trace on
`packet.presets.applied` (or on the deferred list when the packet is
lazy). `dist compose` lets you test the composition over any base text
without writing anything.

Layer ops: `replace` (substitutes the whole text), `prepend`, `append`,
`wrap` (mandatory `{{BODY}}`) and `replace-section` (replaces the body
under the Markdown heading whose lowercase anchor matches `selector`;
no match leaves the text unchanged).

## Guide to `examples/preset-yagni.json`

`examples/preset-yagni.json` is a ready-to-register preset: the portable
YAGNI ladder and concise execution discipline, the host-agnostic
equivalent of the legacy "ponytail mode". Its content:

```json
{
  "id": "yagni-concise",
  "version": "1.0.0",
  "priority": 10,
  "description": "Portable YAGNI ladder and concise execution preset (host-agnostic equivalent of legacy ponytail mode).",
  "overrides": [
    {
      "target": "command/*",
      "op": "append",
      "content": "\n\n## Concise / YAGNI discipline (preset: yagni-concise)\n\nPrefer the smallest verified change that satisfies the stated contract:\nreuse existing abstractions > stdlib > installed dependencies > minimal new code.\nAvoid speculative generality, unnecessary wrappers and unrelated edits.\n"
    }
  ]
}
```

- `target: "command/*"` applies the override to every catalog command;
  `op: "append"` appends the YAGNI discipline to the body.
- `priority: 10` orders the layer against other presets (lower = earlier).

Register it and check it:

```powershell
node .\bin\scopegrain.mjs dist preset-register --project . --input examples/preset-yagni.json
node .\bin\scopegrain.mjs dist preset-list --project .
```

```bash
node ./bin/scopegrain.mjs dist preset-register --project . --input examples/preset-yagni.json
node ./bin/scopegrain.mjs dist preset-list --project .
```

Effect: when a workflow packet is built, every served command carries
the appended "Concise / YAGNI discipline" section, and the packet
declares the override on `packet.presets.applied`. To remove it:

```powershell
node .\bin\scopegrain.mjs dist preset-remove --project . yagni-concise
```

Extension and preset registries live under the project's config
directory; mutations go through the `dist` CAS journal, queryable with
`dist journal`.

## Related documents

- [release-runbook.md](release-runbook.md) — npm package release
  process (distinct from the `dist` subsystem, which moves catalogs
  between projects).
- [skills-distribution-eval.md](skills-distribution-eval.md) —
  evaluation of distributing the `resources/<tier>/skills/` directories
  through the Agent Skills ecosystem (`npx skills add`), an alternative
  channel to per-host projection.
