<!-- translated-from: docs/known-limitations.md @ 2026-12-30 -->
# Known limitations (consolidated register)

> English translation. The canonical Spanish document is
> [`../known-limitations.md`](../known-limitations.md); the Spanish text prevails if they diverge.

> Register of the harness's **declared** residuals: what the system
> knowingly does not guarantee. Each entry's nature:
> `design` (deliberate invariant or decision), `declared` (limit
> honestly documented in the contract), `debt` (known inconsistency
> pending resolution), `resolved` (the residual no longer applies to
> the current code; the entry is kept with the evidence that proves it
> and the condition that bounds it) or `partially-resolved` (the
> mitigation exists and is verified, but full closure is still pending;
> the entry states the exact condition that would close it). The fixable
> defects catalogued in the audit (P0/P1) are not repeated here — this
> covers residuals, not bugs.

| # | Limitation | Nature | Reference |
|---|---|---|---|
| 1 | **`task gate` covers edit+exec only where a surface is wired** (`Edit/Write/MultiEdit/NotebookEdit` → `edit`; exec → dual `edit`+`verify` evaluation always delegating in the gate, ADR 0008/task 606); OpenCode wires both, Claude is an experimental manual proposal without a live pilot, Devin/Antigravity wire edit only (exec declared not-wired), and network/MCP/UI/reads stay outside | `declared` (residual debt: Claude pilot and devin/antigravity exec vocabulary unverified; the audit's P1 Bash gap is closed only on wired hosts) | `src/core/hooks-policy.mjs` (`runtimeHookSurface`), `src/hosts/gate-proposal.mjs`, `docs/en/security.md` "Edit+exec gate, not a sandbox", `docs/internal/audit-2026-11-24.md:110` |
| 2 | **`VERIFY→STALL→PLAN→ACT` does not accumulate rework.** `FORWARD_SOURCES = {STALL, PLAN, RESEARCH}`: entering `ACT` from those states counts as forward progress or the sanctioned research escape, never as rework — with one refinement: `PLAN→ACT` does count as rework once the task already reached a progress state (`VERIFY`/`EVALUATE`/`REVIEW`/`ACCEPT`/`COLLATERAL`), i.e. the `STALL` re-entry; a deliberate semantic decision of the escalation counter | `design` | `src/core/methodology.mjs:22-23` and the semantics comment `~:224-239` |
| 3 | **Evidence is attested, not executed.** A recorded `pass` check does not prove execution; `classificationBasis:'operator-attestation'`, `authenticatesEvidence:false`. Trust comes from the human process | `declared` | `src/core/methodology.mjs:192-193`, `docs/security.md` "Declared scope and evidence", `docs/internal/audit-2026-11-24.md:96` |
| 4 | **`authorContext`/`reviewerContext` are attestations, not authenticated identities.** No cryptographic authentication of who authored or reviewed; the only control is that a `fresh` review requires distinct contexts | `declared` | `src/core/evidence.mjs:142-158`, `src/core/methodology.mjs:193`, `docs/security.md` "Attestations, not identity" |
| 5 | **`writeHostRoots:false` is a deliberate security invariant**: state stays project-local; the harness never writes global host roots or configuration (`~/...` destinations are never auto-applied), although `host activate --apply` does create project-local host roots (`.claude/`, `.codex/`, `.opencode/`, etc. inside the project) after explicit review | `design` | `policy/native-adapters.json:5`, `src/hosts/native.mjs:237-239`, `src/hosts/activation.mjs:42,322-325` (`GLOBAL_DEST` guard), `docs/en/native-hosts.md` ("Applying activation creates host roots inside the project only"), audit §1 ("design decision — document, do not fix"): `docs/internal/audit-2026-11-24.md:33` |
| 6 | **`session resume` restores operational state (`used` counter, CAS, bindings), not the agent's conversation.** The naming is misleading: there is no conversational context replay | `declared` | `src/core/sessions.mjs:415-430`, audit §3: `docs/internal/audit-2026-11-24.md:101` |
| 7 | **`interceptsNativeTools:false`**: the harness does not intercept the host's native tools; gates are consultable record discipline (`checkAction`), not runtime enforcement | `declared` | `policy/operation-limits.json:24`, `src/core/methodology.mjs:193`, `src/hosts/gate-proposal.mjs:461` |
| 8 | **Residual TOCTOU window**: validation is re-run just before writing, but a local process with write access can interleave between check and write (links, files, post-symlink-check mkdir) | `declared` | `docs/internal/architecture.md:463-476` (TOCTOU limits), `docs/security.md` "Containment vs in-situ writing", `src/api/queries/index.mjs:1335-1353` (CAS + re-lstat before replacement) |
| 9 | **`scopegrain_context` can write cache under `readOnlyHint`**: `structureDebounceMs` refreshes a record under `<state>/cache` (small derived write) while the tool is annotated `readOnlyHint:true` — declared in the tool's own description | `declared` | `src/mcp/server.mjs:307-311` (`structureDebounceMs` description), `:316` (`READ_BACKEND` annotation) |
| 10 | **`dist` local registry without preview**: `extension-register`/`activate`/`deactivate`, `bundle-mount`/`unmount` and `preset-register` mutate the registry immediately, without `--apply` or preview — bounded, non-destructive appends/flips (duplicates conflict with `CONFLICT`), not file-tree mutations. The destructive `dist` verbs (`bundle-uninstall`, `extension-remove`, `preset-remove`) and the record verbs (`helper install`, `report save`, `task doc`, `task activate`/`deactivate`, `journal checkpoint`) already preview by default | `declared` (documented exception; audit `--apply` asymmetry P1-12 is resolved) | `docs/en/cli-reference.md:21-36` (conventions), `docs/internal/en/distribution.md:54-72` (verb table), `docs/internal/audit-2026-11-24.md:66-79` |
| 11 | **Journal signing exists, but it is opt-in.** The journal seals append-only Ed25519 checkpoints in `checkpoints.jsonl` (`head.json` accumulates `chainHead`) and `journal verify` recomputes the chain, signatures and head sequence; automatic sealing is only armed once the key pair exists under `<state>/integrity`, which `journal checkpoint --apply` generates. Unarmed, integrity stays internal provenance: tail truncation, `head.json` rollback and fabricated intents go unnoticed, and rollback detection additionally requires an external anchor (`journal verify --expect-digest`) | `resolved` (opt-in; verified against the code) | `src/core/integrity/checkpoints.mjs:1-19`, `src/core/journal/index.mjs:938-980` (auto-seal in `finalizeOperation`), `src/cli/journal.mjs:13-31`, `docs/journal-recovery.md:135-160`; design: [records-integrity-design.md](../internal/records-integrity-design.md) |
| 12 | **Tokens are declared, not measured**: per-event `tokens` and `tokenLimit` are caller attestations (`tokenMeasures:self-reported-unverified`); the harness does not observe the host's real consumption | `declared` | `policy/operation-limits.json:21`, `docs/security.md` "Declared, not measured, tokens", `src/core/sessions.mjs:179-191` |
| 13 | **Journal CAS is cooperative, not OS isolation**: writers bypassing the journal can interleave in the check→rename window; locks do not stop foreign processes | `declared` | `docs/journal-recovery.md` (CAS section), `src/core/journal/index.mjs:1164-1177,1258-1263` |
| 14 | **`memory_recall` with explicit scope leaves per-project isolation** (`agent`/`team` are machine-global pools): hits can include memories from OTHER projects — marked `untrusted` in the tool | `declared` | `src/mcp/server.mjs:676-700` (explicit WARNING in description), audit P1-17 |
| 15 | **No product evaluation exists for improvement of agent outputs.** Current verification covers internal harness mechanics; it does not measure output quality, productivity, correctness or end-user outcomes | `declared` | `docs/internal/en/verification.md:29-32`, `README.en.md` (EN)/`README.md` (ES) "Verification"/"Verificación", `docs/internal/pilots/` |
| 17 | **Discovery/structure `.gitignore` exclusion covers only the root file.** It does not read nested `.gitignore` files, `.git/info/exclude` or git global excludes, and never runs git; a missing, unreadable, oversized (>64 KiB) or invalid file degrades to the walk's static exclusions. Supported syntax is comments, blank lines, `!` negation, directory-only patterns, `/` anchoring and `*`, `?`, `[...]`, `**` globs; malformed patterns are skipped; each pattern has length (512), wildcard (32) and regex (2048) caps that skip it when exceeded. A tracked file that still matches `.gitignore` is excluded too (the git index is not consulted) | `declared` | `src/discovery/gitignore.mjs`, `src/discovery/inspect.mjs`, `src/discovery/structure.mjs`, `src/discovery/semantic.mjs` |
| 16 | **ENOSPC coverage is simulated injection on `fs.writeSync`, not a real-filesystem reproduction.** `tests/enospc.test.mjs` injects the error code at the syscall that returns ENOSPC and pins the journal's fail-closed behavior across the four write windows (head reservation, intent write, source publish and commit marker); the root cause of the host ENOSPC of 2026-11-26 is still not established. Falsifiable closure condition: a real reproduction would require filling the host disk (destructive, out of scope) or, non-destructively, a bounded filesystem on Linux CI — a fixed-size tmpfs or loop device, or a project quota — filled to exhaustion while the journal writes; neither exists today | `partially-resolved` | `tests/enospc.test.mjs:1-8` (limitation declared in the header) and `:75,101,144,173` (the four windows), `docs/internal/en/verification.md` "ENOSPC of 2026-11-26: investigation status" |

## Maintenance notes

- Entry 11 is **resolved with an opt-in**: the Ed25519 signature exists
  and `journal verify` checks it, but automatic sealing is only armed
  when the key pair is created through `journal checkpoint`. Unarmed,
  integrity stays internal provenance.
- Nothing here is a bug: these are the limits the contract declares
  (`docs/security.md` "What the code does NOT guarantee" is the
  canonical source of the `declared` class). Any change of nature
  (from `declared` to `design`, or closure) is recorded here with the
  resolving reference.
- The audit (`docs/internal/audit-2026-11-24.md`) is a historical snapshot: its
  `file:line` references are not kept current. This table's references
  are verified against the current code and updated with it.
- The OpenCode V2 local smoke (`scripts/opencode-smoke.mjs`, v2.7.0,
  2026-12-31) validates config merge, read-only agents with 30 MCP `deny`
  rules, the connected MCP server and
  `scopegrain_find_tool`/`tools/list_changed` without network or model. On
  2026-12-31 a live check with `opencode v2.7.0` and a free model in
  disposable fixtures was also recorded: real `permission.evaluate`,
  `event.effect` mutability, `tool.execute.before`,
  `session.hook("context")`, `--min-risk` in the installed bridge, and
  effective denial of the 30 mutating MCP tools with the prefixed
  `scopegrain_scopegrain_*` rules; it also observed that a `setup()` that
  throws leaves the plugin unloaded while the session continues
  (plugin-startup fail-open). Evidence and limits in
  [docs/internal/en/opencode-host-harden-validation.md](../internal/en/opencode-host-harden-validation.md);
  `v2.6.7` hooks and off-Windows remain pending.
