<!-- translated-from: docs/internal/hybrid-projection-design.md @ 2027-01-01 -->
# Design: hybrid projection of native bridges

> English translation. The canonical Spanish document is
> [`../hybrid-projection-design.md`](../hybrid-projection-design.md); the
> Spanish text prevails if they diverge.

Tracked phase document (task `9dd442a8-fcd4-47ac-9cc8-08e2d20f5217`). The
state contract and formal spec live in `.scopegrain/specs/` and
`.scopegrain/design/` (gitignored); the tracked spec is
[hybrid-projection-spec.md](hybrid-projection-spec.md).

## Surface classification

| Surface | Criterion | Render |
| --- | --- | --- |
| `skill` | safe body | inline (`native-inline.md` + body) |
| `skill` | body with interpolation sequence | generic bridge + reason note |
| `agent` | safe body | inline (`native-agent.md` + body) |
| `agent` | body with interpolation sequence | generic bridge + note |
| `command` | dynamic multi-mode | smart bridge (`native-bridge.md`) |
| `command` | non-dynamic and safe body | inline |
| `command` | non-dynamic and interpolated body | generic bridge + note |
| `command-alias` | multi-mode or dynamic target | smart bridge with mode -> fallback table |
| `command-alias` | single mode and simple safe target | inline target body |
| `prompt` | Copilot surface | generic bridge (unchanged surface) |

Dynamic multi-mode = `e.modes.length > 1`, or id in `{implement-task,
coordinate-plan}`, or an alias with more than one mode or whose target command
is dynamic.

## Flow in `src/hosts/native.mjs`

1. **Canonical content cache** (`canonicalContentFor(e)`): one `getResource`
   read per resource and render (shared with the description pre-gate and
   across hosts/variants), `decodeUtf8Strict`, `sha256(bytes)`, body
   extraction (`resourceInlineBody`: strips BOM and leading frontmatter fence,
   keeps the rest byte-for-byte) and `unsafe = UNSAFE_LITERAL.test(body)`.
   The manifest/frontmatter comparison (`CATALOG_DESCRIPTION_MISMATCH`) is
   preserved.
2. **Provenance**: `metadata` frontmatter with `generated-by`,
   `scopegrain-version`, `source` and `sha256`; TOML uses `# generated-by`,
   `# source:`, `# sha256:` lines; Devin/OpenCode agents use the HTML comment
   `<!-- generated-by: ... -->` plus `<!-- scopegrain-source-sha256: "..." -->`.
   The comment's first line is unchanged so `fileSource`/parity keep working.
3. **Brief header**: `native-inline.md` and `native-agent.md` render title,
   `resourcePath`, `source`, version, `sha256`, project paths and
   data/generated-file notices. The canonical body is appended outside
   `renderTemplate` so the resource's own `{{...}}` text is not interpreted
   (`skill/unified-review` case).
4. **Smart bridge**: `native-bridge.md` lists modes, instructs
   `scopegrain_workflow_packet` and groups mode -> `.scopegrain/commands/
   <target>.md` snapshot paths. It never uses `catalog.json` as fallback.
5. **Generic bridge** (`native-resource.md`): project pointers, `Projected
   resource path`, alias/mode resolution and no-invented-tool/hash rules;
   `{{bridgeNote}}` declares why a body was not inlined.
6. **Safe literals**: every template var and `bridgeNote` passes through
   `assertSafeLiteral`; inlined bodies are already filtered by `unsafe`.

## Activation, doctor and reconciliation

- `buildActivation` renders from `loadWorkspaceCatalog` (snapshot `sha256`
  verified by `getResource`); inlining inherits integrity verification.
- `doctor` `host-fragments` algorithm is unchanged: it re-renders with
  `prepareActivation` and any differing byte is `conflict`/divergent.
  `hosts/native-inline.md` and `hosts/native-bridge.md` join
  `REQUIRED_TEMPLATES`.
- `update --reconcile`: `hostBridgePlan` re-renders applyable surfaces and
  compares bytes; a canonical body change in the snapshot (with `sha256`
  updated in `catalog.json`) turns the bridge divergent and `applyUpdate`
  rewrites it with unlink + exclusive write. Because bridges inline bodies,
  `hostBridgePlan` receives the generated plan and builds a prospective
  catalog: `loadCatalog`/`loadWorkspaceCatalog` accept `virtualFiles` (rel ->
  bytes map from the plan) to read the incoming snapshot manifest and
  resources without touching disk, and `buildActivation` accepts an injected
  `catalog`. Bridges are therefore rendered against the snapshot the update is
  about to write instead of the stale on-disk one.

## Phases and implementation status

- F0 formal spec + design (state and tracked ES/EN): done.
- F1 inline core + content/hash cache + headers + templates: done.
- F2 smart multi-mode bridge + safety fallback: done.
- F3 byte-for-byte doctor validation and reconcile regeneration with tests:
  done.
- F4 public ES/EN docs + evidence + local commit on the spike branch:
  done.

## Planned tests

- `tests/native-adapters.test.mjs`: inline skill/agent/command with resource
  `sha256`; simple alias inline; smart bridge for `pipeline`, `audit`,
  `implement-task`, `coordinate-plan` and manifest multi-mode commands;
  fallback without `catalog.json`; safety fallback; no interpolation sequences
  in any output.
- `tests/host-activation.test.mjs`: activation materializes inlined bodies and
  doctor detects a tampered byte.
- `tests/host-reconcile.test.mjs`: `update --reconcile` regenerates after a
  canonical snapshot body change.
- Representative hosts/activation/parity/doctor/performance suite.

## Risks and mitigations

- Unverified bytes inlined: `getResource` + fail-closed `sha256` check.
- Host interpolation in canonical body: conservative textual detection and
  declared fallback.
- `{{...}}` in body: concatenated outside `renderTemplate`; the test allows
  `{{` only in canonical bodies.
- Documentation drift: `docs:generate --check`, `docs:claims` and docs tests.

## Rollback

Revert `src/hosts/native.mjs`, `src/hosts/activation.mjs`,
`src/core/catalog.mjs`, `src/core/lifecycle.mjs`, the `doctor.mjs` template
list, templates and docs; regenerate with `host activate --apply`. No data or
snapshot format changes. Hybrid-version bridges diverge for the previous
version (create-only) and require review or `update --reconcile` from the
previous version.
