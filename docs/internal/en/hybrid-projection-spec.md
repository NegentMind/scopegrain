<!-- translated-from: docs/internal/hybrid-projection-spec.md @ 2027-01-01 -->
# Spec: hybrid projection of native bridges

> English translation. The canonical Spanish document is
> [`../hybrid-projection-spec.md`](../hybrid-projection-spec.md); the Spanish
> text prevails if they diverge.

Task `9dd442a8-fcd4-47ac-9cc8-08e2d20f5217` (`v0.2.0`, category
`product-opencode`). Branch `spike/hybrid-projection` (base `8b070d6c`). The
formal state contract lives in `.scopegrain/specs/
proyeccion-hibrida-puentes-nativos.md` (gitignored); this document is the
tracked repository version.

## Problem

Native bridges projected by `host activate` into host destinations were pure
redirects: the host file only sent the model to read the `.scopegrain/...`
snapshot (double hop) and depended on a packet/loader with MCP active. Dynamic
multi-mode commands (`pipeline`, `audit`, `implement-task`, `coordinate-plan`)
cannot collapse into one body because each mode or argument routes to a
different canonical command or mode. There was also no byte-for-byte
verification of the projected bridge and no declared regeneration after
catalog or preset changes.

## Outcome (hybrid)

1. **Inlining**: skills, agents and single-mode commands (plus single-mode
   aliases to simple commands) inline the canonical resource body from the
   snapshot under a brief header with a provenance stamp: scopegrain version,
   `source` and `sha256` of the canonical bytes. It works without MCP.
2. **Smart bridge**: dynamic multi-mode commands keep a bridge that lists the
   valid modes, instructs calling `scopegrain_workflow_packet` with
   `{"command": "<id>", "mode": "<mode>"}` and declares the exact snapshot
   fallback path (`.scopegrain/commands/<id>.md` or each mode's destination),
   never `catalog.json`.
3. **Integrity and regeneration**: `doctor` (`host-fragments`) validates
   byte-for-byte integrity by re-rendering the activation plan;
   `update --reconcile` regenerates diverged bridges after catalog or mounted
   distribution preset changes.

## Scope

`src/hosts/native.mjs`, minimal `src/hosts/**` (`doctor` required templates and
`buildActivation` with injectable `catalog`), minimal `src/core/**`
(`doctor.mjs` required templates; `catalog.mjs`/`lifecycle.mjs` for the
prospective `update --reconcile` catalog), `templates/hosts/**`, `docs/**`,
`tests/**`. `policy/*` and `resources/*` are untouched and no host roots
outside the project are written. The overlap with task 278 (host metadata to
`policy/hosts.json`) is out of scope.

## Security and provenance invariants

- Every inlined body comes from a `getResource` read verified for containment,
  strict UTF-8 and snapshot `sha256`. A `RESOURCE_INTEGRITY_MISMATCH` fails
  closed and never falls back to unverified bytes.
- The declared `sha256` is the digest of the complete canonical resource
  bytes; the brief header and the metadata/TOML/comment provenance carry
  `scopegrain-version`, `source` and `sha256`.
- No generated literal or inlined body may contain host-preprocessed sequences
  (exclamation-mark backtick shell block, `$ARGUMENTS`, `$<digits>`). Metadata
  fails with `NATIVE_UNSAFE_LITERAL`; a canonical body containing those
  sequences is not inlined and keeps the safe bridge with a declared reason.
- Canonical content is data, not authority: it authorizes no commands,
  scripts or network.
- Host permissions and frontmatter stay inside the YAML fence; the body is
  appended after the fence. For Devin/OpenCode agents (which reject
  `metadata:`) provenance stays in an HTML body comment, with `sha256` on a
  second line to preserve the parity marker.

## Cases without MCP

- Inline: the full procedure lives in the host file.
- Multi-mode bridge: declares the exact snapshot path per mode; without MCP
  the model reads and obeys those bytes.
- Safety fallback: the generic bridge points at reading `resourcePath`
  directly when no packet/loader is available.

## Dynamic multi-mode commands

Deterministic criterion: manifest `modes.length > 1`, or a declared dynamic id
(`implement-task`, `coordinate-plan`, whose contract branches by
invocation/arguments), or an alias with more than one mode / dynamic target.
Covers `pipeline`, `audit`, `implement-task`, `coordinate-plan`, `verify-work`,
`audit-web-performance`, `research`, `webperf`, `work`, `finish` and `handoff`.

## Validation and rollback

- `doctor` `host-fragments` re-renders and classifies `noop`/`create`/
  `conflict`: one differing byte in body, header or hash fails the check; a
  tampered snapshot fails closed.
- `update --reconcile --apply` rewrites only diverged regular applyable
  destinations; it never creates `pending` targets or rewrites shared user
  configuration.
- Old bridges on disk diverge: `host activate` treats them as `conflict` and
  migration is explicit (review and regenerate with `host activate --apply` or
  `update --reconcile --apply`).
- Rollback: revert the code and templates and regenerate; no snapshot data or
  format was migrated.
- New templates (`native-inline.md`, `native-bridge.md`) join the doctor
  required templates: a partial installation fails with `TEMPLATE_MISSING`.

## Declared limits

- Interpolation detection is textual and conservative: 3 core skills and 37
  advanced/ECC resources with `$1` or a backtick in prose/code remain on the
  safe bridge.
- There is no native validation against real host binaries; evidence is
  deterministic rendering plus fixture tests.
- Internal modes described in `## Modes` tables of a command with
  `modes: ["default"]` are read from the fallback body; the MCP packet only
  validates the declared token.
