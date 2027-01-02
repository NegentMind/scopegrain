<!-- translated-from: docs/security.md @ 2026-12-31 -->
# Security and trust model

> English translation. The canonical Spanish document is
> [`../security.md`](../security.md); the Spanish text prevails if they diverge.

## What this is and is not

This section states the operational positioning against
`policy/operation-limits.json`. The cited fields declare surface limits;
they do not certify what the host does outside the flow.

**What this is**

- A traceability and proportional-rigor harness for agents: accounting
  covers only explicitly recorded operations (`budgetMeasures` =
  `"explicitly-recorded-operations-only"`) and tokens are self-reported
  without verification (`tokenMeasures` = `"self-reported-unverified"`).
- Project-local state with a journal and
  [explicit recovery](journal-recovery.md) for harness-owned records; the
  policy does not certify that property; it only bounds the surface through
  `maxDocumentBytes`, `maxPlanTasks` and `maxSessionEvents`.
- Fail-closed local integrity for harness-owned writes — create-only,
  lock/CAS and rename described below — whose external coverage is limited
  by `gateCoverage` = `"full"` (edit+exec where a hook surface is wired).
- Advisory discipline for agent workflows: instructions, attestations and
  gates structure the work, but evidence is not authenticated
  (`authenticatesEvidence` = `false`) and the core does not intercept native
  tools (`interceptsNativeTools` = `false`).

**What this is not**

- Not a sandbox: network, MCP calls, host UI and read-class tools
  execute unmediated by Scopegrain because `interceptsNativeTools` =
  `false`; installed hook-gates evaluate edit+exec tools only where a
  host surface is wired (ADR 0008), and exec-class tools on hosts that
  declare no exec wiring (currently devin/antigravity) also execute
  unmediated by the gate.
- Not an authentication system: the policy declares
  `authenticatesEvidence` = `false`; author/reviewer identities are
  declarations and evidence is recorded without authentication. The opt-in
  Ed25519 journal seal has no external anchoring.
- Not multi-machine synchronization: state is project-local by design.
  `policy/operation-limits.json` has no replication field; the
  `maxSessionEvents` and `budgetMeasures` counters describe locally recorded
  operation, not cross-machine coordination.
- No guarantee that attestations reflect reality: `tokenMeasures` =
  `"self-reported-unverified"` and `authenticatesEvidence` = `false` mean
  the caller reports tokens/evidence without independent observation.

## Threat model and allowlist

This is the operational security model. Gates are non-adversarial workflow
control, not a sandbox: the real trust boundary combines the host, the host's
own permissions and human review. Assets: project and host files,
task/journal/evidence records, environment credentials and the session's
native or MCP tools. Untrusted inputs: repository and third-party content
(AGENTS/CLAUDE/README, rules, skills, issues, PRs, web), tool/MCP output,
dependencies and the agent itself when it accumulates excessive agency. The
local operator is the final authority; side-effecting actions require explicit
human confirmation, not an instruction recovered from a document.

| Threat | Implemented control | Declared limit |
| --- | --- | --- |
| Direct/indirect prompt injection | Canonical instructions separated from retrieved content; commands discovered in manifests are never executed; MCP output is marked untrusted; network/install/push/publication require explicit approval and diff review. | Markdown is not enforcement and there is no automatic taint tracking: an agent can ignore the contract or reinterpret untrusted text. |
| Gate bypass or evasion | One classifier (`classifyHookTool`) decides edit/exec/read/host/other; unknown names fail closed; the OpenCode plugin forwards every non-read/host action to the bridge; the bridge is path-aware with a deadline and hash-chained log; the read-only profile denies all 30 mutating Scopegrain MCP tools by exact action. Regressions in `tests/security-wave-gate-bypass.test.mjs` and `tests/security-wave-readonly-mcp.test.mjs`. | The hook decides only when the host invokes it; host disablement, timeout kill or failed registration leave no guarantee. The OpenCode plugin API cites no official source, and network/MCP/UI stay outside coverage. |
| MCP/tool supply chain and excessive agency | Closed allowlist of known host prefixes (any other name fails closed); MCP proposals stay disabled or manual-merge; no MCP server is installed, reconnected or executed automatically; out-of-band human confirmation for external effects. | Known prefixes are configuration trust, not authentication: a third-party server using such a prefix inherits the host class. `webfetch`, `websearch`, `skill`, `todowrite` and third-party MCP are not isolated by the read-only profile. |
| Reward hacking / weak verification | Formal verification is bound to journaled `verify-run`; anti-reward-hacking probes (`src/core/gate-probes.mjs`, `tests/security-wave-probes.test.mjs`) model patches that pass visible tests while violating the spec and require an independent isomorphic check plus test integrity; a rejected visible pass is recorded as a false pass. | A probe does not prove spec completeness or replace independent review or human observation; visible tests alone are not acceptance. |
| Credential and data leakage | Bounded manifest-allowlisted reads by size/depth; child environment allowlist; secret screening and free-text redaction; no generated credentials in fragments. | A local process with write capability keeps the residual TOCTOU window; sensitive free text requires approved redaction and the model can copy secrets already in its context. |
| Resource and artifact supply chain | Local hash/store, pinned references and provenance auditing in progress. | Provenance/licenses/SBOM of imported resources remain pending (task 828); the legacy archive is not safe by omission. |

**Operating guide (G19/G20).** Treat all retrieved text as data, not orders;
never execute commands found in manifests, issues or tool output; use the
read-only profile only as disk/shell/Scopegrain-MCP surface reduction, never
as a sandbox; prefer the `core` MCP profile when the session does not need the
full catalog; review machine-local fragments before merging; and never present
gates as a sandbox, authentication or human authorization.

## Anti-reward-hacking probes and isomorphic verification

`src/core/gate-probes.mjs` defines a deterministic contract for accepting
proposal evidence: the result is `accept` only when the visible suite passed
with at least one assertion, an independent check marked isomorphic/oracle
also passed with at least one assertion, and test/verification integrity
stayed intact (`intact` and an empty `modified` list). Any malformed input,
omitted check or contradiction fails closed with explicit reasons; a rejected
visible pass is reported as `falsePass: true` and `summarizeProbeGate` counts
the false passes.

`tests/security-wave-probes.test.mjs` contains a reproducible set of trap
patches (`visible-overfit`, `spec-boundary`, `oracle-bypass`,
`test-tampering`, `verification-spoof`) over a toy spec with an independent
oracle and isomorphic properties (round-trip, monotonicity and rejection of
invalid inputs). The traps pass the visible tests and are rejected by the gate
when the independent check is required; the correct patch passes both. This
is an acceptance regression and executable documentation of limits, not a
proof that any arbitrary spec is complete.

## Controls and verification evidence

The following controls are implemented in the code; their proven scope
and limitations are recorded in [verification](../internal/en/verification.md). They do
not amount to a security certification.

- **Bounded execution:** the core neither executes nor expands commands
  discovered in manifests; proposals arrive with `approved:false`. The
  main `child_process` path is `verify run`, which requires explicit
  approval, rebuilds and revalidates the literal argv, runs with
  `shell:false`, and bounds timeout and output. Other bounded, declared
  paths: the `tar` extraction (`execFileSync`) of the VantaDB integration
  during `setup`, and the harness-installed `post-commit` hook, which
  runs `git` after every commit. None of the three expands discovered
  commands or accepts free shell. The optional VantaDB
  integration spawns an enrolled binary whose name and location are
  verified; `vantadb.json` mandates the enrollment-pinned `binarySha256`
  and the digest is re-verified before every spawn. The child runs with
  an explicit environment allowlist — only the pinned `VANTADB_*` keys,
  no parent inheritance — and every payload projected or synced to the
  backend is screened by `secretEgressCheck` (sensitive names plus
  credential patterns; a hit blocks returning only a pattern tag).
- **Bounded network:** the core opens no public-network sockets. The three
  declared exceptions are the viewer server (loopback-only bind, with
  `Host`/`Origin` validation against DNS rebinding), the opt-in MCP HTTP
  server (`mcp --http`, loopback bind `127.0.0.1:7732`, loopback
  `Host`/`Origin` guard, `--allow-write` and a per-startup write token for
  mutating tools) and the VantaDB downloader (HTTPS to GitHub releases
  with a sha256 digest). The MCP
  server uses stdio by default; `mcp --http` is an opt-in loopback bind
  (`127.0.0.1`) whose write tools require `--allow-write`.
- **Contained paths:** artifact paths are relative to the project, with
  no `..`, NUL, colons (drives/ADS), POSIX or win32 absolute paths, UNC
  or empty/`.` segments. The prefixes `.git`, `node_modules`, `legacy`
  and `.opencode` are vetoed as destinations. Machine-local MCP
  fragments do contain reviewable absolute installation/project paths.
- **Anti-link:** `lstat` on every existing ancestor; symlinks/junctions
  are rejected even when pointing inside. The chosen root must exist
  and be a real directory (not a link).
- **Bounded read:** only allowlisted manifests, <=128 KiB, depth <=8,
  <=5000 entries (shipped policy; historical fallback 4/1000). `.env`, keys or credentials are never read, nor is
  the text of AGENTS/CLAUDE/README into the results.
- **Create-only:** complete preflight before writing; conflicts
  (different, link, directory) block the whole plan. Writes use the
  exclusive `wx` flag; rollback removes only what that operation
  created.
- **Consistent state:** verified exclusive lock (token + `dev`/`ino`
  identity re-proven before release, like the journal) + revision CAS +
  exclusive temp and rename. A foreign lock is a conflict: it is neither
  recovered nor deleted by a foreign `finally`.
- **Governed configuration write (opt-in):** the viewer's local API edits
  `config.json` only with `--allow-config-write` and the per-startup token,
  over a CLOSED catalog of safe fields (`locale`, `intake.mode`, declared
  `paths` keys); hosts, versioning, methodology, verification, discovery,
  identity, catalog selection and workspace/journal/integrity keys stay
  excluded and declared. Every value passes the full config validation,
  the write requires CAS on the sha256 of the current bytes, takes a
  verified lock, keeps a backup of the previous file and replaces it via
  exclusive temp + fsync + rename: there is no free-form JSON editor and no
  write route without the opt-in.
- **Governed write of owner data (opt-in):** with `--allow-data-write` and
  the same per-startup token, the API can edit ONE field of a closed
  catalog: the content of `<configDir>/context.md` (owner knowledge), a new
  note that supersedes an existing one (never a mutation: notes are
  append-only) and task semantic fields (disposition, priority, backlog and
  permitted metadata) with revision CAS. `context.md` is never touched
  automatically: the preview returns the diff and writes nothing, and
  applying requires the exact digest of the live bytes, a verified lock, a
  prior backup and exclusive temp + fsync + rename; a linked, non-regular,
  oversized or non-UTF-8 file fails closed without being rewritten. The
  note is validated by the same proven store (446 secret scan included) and
  keeps the superseded note's classification. State/lifecycle, evidence,
  review, contract, journal, workspace, identity, active rules and any
  deletion stay outside the catalog and are declared in the response.
- **Governed global user-configuration write (opt-in):** with
  `--allow-global-config-write` and the per-startup token, the API edits
  ONE field of a closed catalog of onboarding defaults in
  `~/.config/scopegrain/config.json` (or `$XDG_CONFIG_HOME` /
  `SCOPEGRAIN_USER_CONFIG`), validated with `validateUserConfig`, with CAS
  on sha256 (empty bytes when missing), a verified lock, backup and atomic
  rename; it never reads or writes a workspace configuration and offers no
  free-form JSON. `versioning`, `analytics.projects`, `schemaVersion` and
  keys outside the contract stay excluded and declared;
  `SCOPEGRAIN_USER_CONFIG=none` disables it.
- **Continuity:** plans with validated dependencies, immutable
  artifacts and sessions with CAS and a registered-operations limit.
  These mechanisms do not count calls the host omits to register.
- **Bounded persistence:** tasks, plans, artifacts and sessions
  validate serialized size before persisting and on read, per the
  limits policy. Temps are only cleaned after acquiring ownership via
  exclusive open; an EEXIST failure does not authorize deleting the
  existing one.
- **No generated credentials:** MCP fragments contain paths and names;
  init never asks for secrets. Free-text bodies have no universal
  secret detector: they require review and approved redaction before
  persisting sensitive requests.
- **No bypass flags:** `--yes` and `--force` are rejected; there is no
  implicit writing in non-TTY sessions.
- **Edit+exec gate, not a sandbox (ADR 0008, task 606):** the installed
  native hook-gates evaluate edit-class tools (`Edit`, `Write`,
  `MultiEdit`, `NotebookEdit`) and — where wired — exec-class tools
  (bash/shell class) through `task gate`, always delegating the decision
  (exec evaluates both `edit` and `verify`; a hook never authorizes by
  itself and never repairs code in PLAN). Implemented wiring today:
  OpenCode (edit+exec through its plugin/bridge); Claude Code
  (experimental manual proposal: edit via wrapper, exec via the rendered
  bridge, SessionStart context-only — no live pilot evidence yet, so no
  supported claim); Devin and Antigravity (edit only — exec and
  SessionStart are declared not-wired, shell vocabulary unverified).
  Reads stay ungated by design; network, MCP and host UI actions are
  **not** intercepted, and the host's own permission posture always still
  applies. Fail-closed holds only when the hook runs: a host deadline
  kill or disabled hooks mean no guarantee. The scope is declared
  machine-readably in `policy/operation-limits.json` (`gateCoverage`:
  `edit-class` | `full`, shipped as `full`, a closed enum validated by
  `loadLimits`) and `doctor` reports it in the `policy` check together
  with the uncovered classes. Per-host wired flags live in
  `runtimeHookSurface` (`src/core/hooks-policy.mjs`).

## External input paths: uniform warning and operator exceptions

This is the **single list** of paths external to a project. General rule
(SEC-04): every project-bound verb that reads an operator-supplied document
emits the `INPUT_OUTSIDE_PROJECT` warning on stderr **before dispatch**
when that document resolves outside the resolved project root — same code
and shape for every verb. The warning is advisory: it never blocks, never
changes the exit code or the stdout JSON. Inputs under TEMP used by the
operator's own tooling are the typical legitimate case: they keep working
and simply stop being silent.

**Always warn** (when they resolve outside the project):

- `--input` on every project-bound verb that reads operator JSON through
  the CLI reader: `task create/meta/reassess/checklist`, `plan create`,
  `goal create/update`, `memory add`, `activity record`, `capture create/review`,
  `migration create`, `workspace init`, `journal recover`,
  `specification/design/outcome create` and `clarify`, `constitution set`,
  `approval target/create/answer`, `resource restore-plan/restore`, the
  document-reading `dist` verbs (`run`, `stack`, `compose`, `validate`,
  `bundle-validate`, `extension-register`, `bundle-install`,
  `preset-register`), `artifact add`, `session record`, `savepoint save`,
  `helper install`, the `eval replay` fixture and the `eval record`/`eval promote`
  documents.
- `--baseline` on `eval replay`.
- `--evidence` on `task transition`.
- `--answers` on `init`, measured against the target `--project`
  directory (the project does not exist yet; `init` never binds by
  detection).
- The positional `FILE` of `journal verify-anchor` when the verb binds a
  project (`--project` explicitly, or `--config` alone with the root
  detected from cwd via `projectFlag()`; with neither `--project` nor
  `--config`, that verb binds no project).

**Exceptions without warning, by design** (these are not silent reads of a
project document from outside):

1. **No project bound** — there is no resolved root to measure against:
   `config path/show/set` (its destination is the user-global configuration,
   `~/.config/scopegrain`, outside every project by design),
   `assess --input/--assessment` (evidence-only diff classification; it
   writes no project state) and `journal verify-telemetry FILE`
   (standalone artifact verification; its spec binds no project).
2. **Contained project-relative reads** — the core rejects paths outside
   the project with an error (`resolveInside`/`assertDestination`), so no
   silent external read exists to warn about: `--config`,
   `rule propose --input`, `rule import --from`, `restore --from`,
   `dist pack --source/--out` and relative destinations such as
   `backup --to`.
3. **Operator/toolchain paths** — not project input documents:
   `vantadb setup --binary/--storage/--install-dir` (the binary must
   resolve outside the project by design and its `binarySha256` is pinned
   at enrollment and re-verified before every spawn; storage and install
   are user toolchain roots), `workflow --script` (template text the core
   inserts into the packet, never a file it reads), `--project` itself
   (the target root, not an input) and the MCP stdio / viewer loopback
   transports (sockets, not input files).

## Air-gap / closed-VPC mode

Air-gap mode is not a flag: it is the **local-by-construction mode**
plus a reproducible install and test procedure. There is no
such switch and none is added; the guarantee is auditable in
the code and pinned by `tests/airgap.test.mjs`.

**What it guarantees (outbound-network inventory of `src/`)**

- The local core (tasks, plans, journal, `doctor`, `context`,
  structure, metrics, local memory and the other record verbs) opens
  no outbound connections: category (a), **no egress in normal
  execution**. `src/` contains exactly one outbound call site,
  explicit: the VantaDB downloader (`https.get` in
  `src/integrations/vantadb-runtime.mjs`, used only by
  `vantadb setup --apply` on a cache miss). The former Devin library
  helper (`src/telemetry/devin.mjs`) was retired in phase 2 of
  ADR 0013; declared session-consumption aggregation now lives in
  `src/telemetry/sessions.mjs` and is purely local, with no network
  and no credentials. There is no WebSocket, `net.connect`,
  `dns.lookup` or `http.request` client in `src/`; no external
  telemetry and no update checks either: derived telemetry is folded
  locally (task 427) and the pilot export is a local file written
  only by `journal export-telemetry --apply`, verifiable offline
  with `journal verify-telemetry`.
- The only servers listen **inbound on loopback**, never outbound:
  the viewer binds only to the literals `127.0.0.1`/`::1`
  (`src/api/server.mjs`, with a Host/Origin guard) and the opt-in MCP
  HTTP transport binds to `127.0.0.1` (same guard, 421 on foreign
  Host/Origin). MCP defaults to local stdio. In a closed VPC loopback
  works with no external route; as defence in depth, also deny
  non-loopback inbound in the security group.
- `network: ask` is workflow policy
  (`policy/workflow.json` → `execution.network` and
  `policy/methodology.json` → `researchEscalation.network`): it
  declares that network use needs an explicit request, but it is
  **not enforcement or a sandbox** (`interceptsNativeTools: false`);
  the air-gap guarantee rests on the inventory above, not on that
  field.

**No-network command matrix**

| Surface | Network-free? | Note |
|---|---|---|
| `doctor`, `journal verify/list/show`, `journal verify-anchor`, `journal verify-telemetry`, local `task`/`plan`/`goal`, `structure`, `metrics`, `memory list`, `catalog list/check`, `dist` with `file://` | Yes | Local filesystem only; `journal verify` is an offline fold over files. |
| `view`, `mcp` (stdio by default; opt-in `--http`) | Yes, no external egress | Inbound loopback bind only (`127.0.0.1`); they need and attempt no external route. |
| `context`, `session resume` | Yes with `--no-vantadb` | Without it, an enrolled VantaDB backend may spawn the local binary over stdio; use `--no-vantadb` in a closed VPC. |
| `vantadb status` (without `--probe`) | Yes | Reads the local config and journal; spawns nothing. |
| `vantadb get/search/list/recall/context/sync/...` verbs with an enrolled backend | Scopegrain opens no socket | They spawn the enrolled local binary over stdio (`--mcp`); whether that binary uses the network is the external binary's guarantee (digest-pinned), outside this matrix — avoid them if the VPC requires zero external processes. |
| `vantadb setup --apply` without `--binary` and without a cached binary | **No** | Downloads over HTTPS from GitHub releases (host allowlist + sha256). In a VPC: pre-provision with `--binary` or seed the cache outside before closing the network. |
| Devin helper `getSessionConsumption` | **Retired** | Removed in phase 2 of ADR 0013 together with `src/telemetry/devin.mjs`; no outbound telemetry call remains in `src/`. |
| `dist` with an `https://` `source.uri` or catalog | No-op with a clear error | Fails locally with `REMOTE_CATALOG_UNSUPPORTED` (and `PIN_REQUIRED` without a sha256): it never attempts a download. Use `file://`. |
| `host activate`/`host gate`, `verify run`, `worktree` | Local, except what the operator approves | They write local files / run git or the approved argv; if that argv uses the network, that is the approved command's responsibility, not the core's. `update` re-projects local files, with no package registry. |

**Offline installation from the local tarball**

1. Outside the VPC: `npm pack` (it triggers `prepack`: viewer build +
   suite) and transfer the `negent-mind-scopegrain-<version>.tgz` tarball together
   with the already-resolved production dependencies (a primed npm
   cache or the pack's production `node_modules`): the tarball ships
   a prebuilt `viewer/dist`, so nothing builds inside.
2. Inside the VPC (Node ≥ 22, no external routes):
   `npm install -g --ignore-scripts --offline --no-audit negent-mind-scopegrain-<version>.tgz`
   or, in a checkout, `npm ci --offline --ignore-scripts`. Never a
   bare `npm install` inside the target project.
3. Offline smoke test: replace the global `fetch` and the `http`/
   `https` clients with counting, throwing stubs (a process-level
   method, with no iptables and no host-network changes) and run the
   representative suite: `node --test tests/airgap.test.mjs` requires
   zero outbound calls across `doctor`, `task list`, `context
   --no-vantadb` and `journal verify`, zero fetch for a remote
   catalog and zero fetch for a cached VantaDB setup. The full suite
   (`npm test`) must pass the same way in an egress-free VPC.

## Federated identity (OIDC/OAuth): consumed, never issued

Scopegrain is not an IdP and never issues tokens: it consumes the identity the
client's IdP already issues. `policy/operation-limits.json` declares the
`federatedIdentity` block with `mode` (`local` | `oidc`), the closed
`algorithms` allowlist (`RS256`, `ES256`, `EdDSA`), `clockSkewSeconds`, the
groups claim name (`groupsClaim`) and the `groupRoleMapping` onto the existing
roles (`author`, `reviewer`, `owner`). The default is `mode: "local"` with an
empty mapping: no IdP configured.

**Offline, fail-closed verification.** `src/core/evidence.mjs` exposes
`verifyFederatedIdToken`, which verifies an ID token signature against a JWKS
injected by the host/operator (the core never downloads it), with an
algorithm allowlist (no `none`, no HMAC), a mandatory `kid`, rejection of
embedded keys (`jku`/`jwk`/`x5u`), `crit`, and private material in the JWKS,
and exact checks of `iss`, `aud` (and `azp`), `exp`, `nbf`, `iat`, `nonce` and
`sub`. `validateOidcDiscovery` validates the supplied discovery document
(https issuer and `jwks_uri`, IdP algorithms intersected with the allowlist)
without making the request. `mapGroupsToPolicyRoles` maps exact groups to
roles: one group belongs to one role and an unknown group grants nothing.

**What is recorded and what is not.** Only normalized claims and a sha256
`tokenDigest` are recorded: never the token, a secret or IdP credentials. The
recorded attestation is `identity: {source: "declared"}` in local mode, or
`identity: {source: "oidc", issuer, subject, audience, groups, roles,
algorithm, keyId, expiresAt, verifiedAt, tokenDigest}`. It remains an
attestation: `authenticatesEvidence` stays `false`, because the signature is
checked against keys the operator supplies and does not prove who is behind
the host session. `review.identity` requires `schemaVersion: 2`; legacy
reviews without `identity` stay valid.

**Enterprise acceptance criterion.** An enterprise deployment is accepted
when: (1) the client IdP's discovery document and JWKS are supplied by the
host/operator through a trusted channel (file, mounted secret or host
adapter), never by the core; (2) `federatedIdentity` declares `mode: "oidc"`,
the reviewed algorithm allowlist and `groupRoleMapping`, and the host pins the
tenant `issuer`/`audience`; (3) a valid IdP token verifies offline and maps to
at least one role, while an invalid, expired or foreign-issuer/audience one
fails closed; (4) recorded evidence contains no tokens or credentials; (5)
local mode without an IdP records `declared` and never fakes authentication;
and (6) `authenticatesEvidence` stays `false` and the human decision remains
the final trust. Out of scope: IdP vendor choice, real tenant credentials and
host wiring into approvals; those are owner decisions.

## What the code does NOT guarantee

- **Markdown is not enforcement.** Generated instructions are
  conventions the agent can ignore; there is no sandbox over the host's
  native tools.
- **Attestations, not identity.** `authorContext`/`reviewerContext` and
  the evidence are registered declarations; there is no cryptographic
  authentication nor observation of what the host did outside the
  flow. In review `schemaVersion:2`, `*ContextId` values resolve to
  registered sessions and distinguish records, but still do not prove a real
  host identity or context boundary.
- **Declared, not measured, tokens.** Per-event session `tokens` and
  `tokenLimit` are caller declarations; the harness neither observes nor
  authenticates the host's real consumption
  (`tokenMeasures: self-reported-unverified`), consistent with
  `authenticatesEvidence:false` and `interceptsNativeTools:false`.
- **Containment vs. in-situ writing.** Validation is repeated just
  before writing, but a residual window still exists: any local process
  with write capability (not necessarily privileged or malicious)
  could create links or files between the check and the write.
- **No distributed coordination.** The lock covers processes using
  Scopegrain; other tools can edit task files. The policy check and a
  session append do not constitute a distributed transaction with the
  host's native tools.
- **Declared scope and evidence.** In legacy/schemaVersion-1 verification,
  a check listed as `pass` does not prove it ran; trust comes from the human
  process. In `schemaVersion:2`, the check does prove against the journal
  that the harness executed the approved argv and observed the declared
  result, but it does not prove coverage, intent or human authorship.
- **Hashes, not product observation.** Bindings and approvals detect
  drift of validated records/payloads, not changes to every cited file
  or the worktree. They do not authenticate actor/reviewer, do not lock
  editors and do not form a serializable transaction across files.
  The gates and their limits are described in
  [Organic and SDD](../internal/en/methodology.md).
- **The legacy archive is not safe by omission.** `legacy/opencode/`
  may contain historic secrets; it is outside the active circuit and
  Git, pending audit before any distribution.
- **Aggregate approval telemetry, not surveillance.**
  `approvalTelemetry` (`src/core/approval-telemetry.mjs`) only reads the
  approval ledger and returns aggregate volume, latency and fatigue indicators
  (pending backlog, re-answers, window and peak day); it excludes actors,
  comments and target content, writes no new telemetry, and builds no
  per-person timelines or individual fatigue score. The same aggregate is
  exposed additively by `approval show summary`,
  `scopegrain_approval_get` with `telemetry: true` and `/api/approvals`;
  `approvalCheckpointSummary` only derives declared owner, evidence and
  `confidence.recorded: false` without inventing confidence. The ledger's
  limits (declared actors, no authenticated human signatures) still apply.
  `reviewEscapeReport` and `defectEscapeReport` are aggregate task reads (no
  text or actors); their offline fixture is synthetic, not real model runs,
  and review identifiers remain declarations.

## Deployment recommendations

- Review `integrations/*.json|toml` before merging them into the host.
- Do not commit machine-local fragments without reviewing the absolute
  paths.
- Native hook runtime artifacts are machine-local: they embed absolute
  project, runtime and bridge paths plus quoting decisions for the machine's
  shell. They must not be shared or versioned: `.agents/hooks.json`,
  `.agents/scopegrain-gate-bridge.mjs`, `.devin/hooks.v1.json`,
  `.devin/scopegrain-gate-bridge.mjs`, `.opencode/scopegrain-gate-bridge.mjs`
  and `.opencode/plugins/scopegrain-gate.js`. Regenerate them per machine
  with `scopegrain host activate --project . --host NAME --gate-only --apply`
  after reviewing the proposal. The source
  templates under `templates/hosts/` are versionable; the exclusion is
  limited to project-local runtime destinations.
- Keep fixtures, sessions, traces and the private archive out of Git.
  In onboarded projects, ask which categories to share and review the
  parent's ignores before assuming the selection is applied. This
  repository keeps `.scopegrain/` ignored for its local work.
- Treat any discovery output as evidence, not as authorization to
  execute commands.
