<!-- translated-from: docs/evidence-export.md @ 2026-12-31 -->
# Opt-in evidence export

Owner decision (2026-12-31): Scopegrain is **local-first and single-operator**.
Operational state lives in `.scopegrain/` and is not synchronized between
people or carried in a clone by default. Sharing evidence is an explicit
read-only **opt-in export**; there is no multi-user sync, shared server or
authenticated identity.

This document fixes the minimum design and portable bundle schema. The export
command is specified as a concrete child task (below) so the CLI surface is not
expanded without its own review; the format described here is the contract that
command and any importer must respect.

## What it exports

Only records already persisted under the project's configured paths:

- `tasks`: closed tasks or explicitly selected tasks (metadata and `history`,
  without unrelated free-form bodies).
- `verifyRuns`: recorded verification runs with their approved command and
  bounded output as stored in the journal.
- `outcomes`: V2 reports (`outcome create` / report V2) and their link to the
  task, spec, design and verification.
- `worklog`: progress entries related to the exported tasks.
- `journal`: references to exported operations/checkpoints (ids, digests and
  hashes), never private keys or secrets.

The export **excludes** by default: the entire `.scopegrain/state`, write
tokens, global configurations, signing keys, credentials, bodies marked as
sensitive and any path outside the declared stores. Output is deterministic
UTF-8 JSON (sorted keys, trailing `\n`) and may be saved outside the project
only with an explicit destination.

## Minimum schema (v1)

```json
{
  "format": "scopegrain-evidence-export",
  "schemaVersion": 1,
  "exportedAt": "2026-12-31T00:00:00.000Z",
  "source": {
    "projectName": "example",
    "toolVersion": "0.3.0",
    "workspaceId": null,
    "repositoryId": null,
    "localOnly": true
  },
  "selection": {
    "taskIds": ["00000000-0000-0000-0000-000000000000"],
    "includeJournalRefs": true
  },
  "records": {
    "tasks": [],
    "verifyRuns": [],
    "outcomes": [],
    "worklog": [],
    "journalRefs": []
  },
  "integrity": {
    "algorithm": "sha256",
    "recordsDigest": "0000000000000000000000000000000000000000000000000000000000000000",
    "authenticated": false
  },
  "trust": {
    "identity": "declared-not-authenticated",
    "provenance": "local-export-only",
    "note": "Hashes bind exported bytes; they do not authenticate the exporter or prove execution."
  }
}
```

Schema rules:

- `format` and `schemaVersion` are required and exact; an importer rejects
  unknown versions instead of guessing.
- `selection.taskIds` is explicit; an empty export is valid and declares empty
  `records`.
- `integrity.recordsDigest` is the SHA-256 of canonical JSON `records`;
  `authenticated: false` is mandatory in v1 (no signature or verified identity).
- `trust.identity` is always `declared-not-authenticated`: hashes and author
  names are declarations, not authenticated identity.
- Referenced journal ids must exist at the source; the export does not copy
  full snapshots unless the operator includes them via a future explicit option.

## Trust model and limits

- The bundle is **declared** evidence from one machine; it is not portable
  certification nor proof that verification ran in another environment.
- There is no merge, sync or write application from the bundle: a consumer
  reads and audits it and decides for itself.
- A bundle may contain sensitive data even if the export excludes known
  secrets: review it before sharing.
- The absence of multi-user sync is deliberate. Any future collaboration needs
  a new decision and ADR.

## Proposed child task (read-only command)

A future evidence-export command (read-only over the project, preview by
default, writing only the destination file with `--apply`, no network) stays a
concrete child task because it adds a new CLI verb and its help/contract
surface, outside this simplification wave. That task's acceptance criteria:
validate the schema above, produce deterministic bytes, never write inside
`.scopegrain/`, reject destinations inside operational stores, exclude secrets
and include JSON round-trip tests (export → parse → stable digest). Until then
this document is the specification and no command is announced as implemented.
The mentioned `--apply` already exists as the CLI's global convention; no new
export option is introduced in this wave.
