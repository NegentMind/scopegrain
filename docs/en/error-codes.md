<!-- translated-from: docs/error-codes.md @ 2026-12-21 -->
# Error codes and exit codes

> Status: **default proposal**, pending owner approval. The *currently
> implemented* contract is at the end. The `code` (for example
> `JOURNAL_MALFORMED`) is the fine, stable contract; the exit code is the
> coarse class consumed by scripts.

## Today (actual behavior)

- `0` success.
- `2` usage error: **only** `INVALID_ARGS` (`src/cli.mjs`).
- `1` any other failure.
- `task gate` (the gate channel for host hooks) adds on its success path:
  `0` allow, `2` deny, `3` require-gate, `1` error (fail-closed). This
  contract belongs to the gate and does not take part in the table below.

- On the success path, a command may set `io.exitCode` (`src/cli.mjs:630`): besides `task gate`, `verify run --fail-on-error` propagates the child code when it is > 0 (or `1` on timeout, signal, or a failed assert; `src/cli/verify.mjs:81-86`), `journal verify|verify-anchor|verify-telemetry --fail-on-error` exits `1` when the result is not `ok` (`src/cli/journal.mjs:78,86,173`), and `plan merge-step --apply` exits `1` when the step rolls back or conflicts (`src/cli/plan.mjs:77-80`). This does not change the error-path mapping.

## Current inventory (descriptive)

As of 2026-12-12, over `src/` in this repo, there are **371 distinct error codes** that a thrown error can carry as `code`: 284 appear as an `err('CODE', ...)` literal (1,977 sites) and 87 more resolve from constants or from helpers that throw them (`err(CONSTANT)`, ternaries, exported `*_CODE`/`*_ERROR_CODES` values such as `SECRET_INGEST_CODE`, `SANDBOX_ERROR_CODES`, or `BACKEND_ROUTING_ERROR_CODES`, local constants, `PROOF_CODES`/`SPEC` maps and `*Code` fields of the owned store, and the codes passed to `acquireVerifiedLock`, propagating `decodeUtf8Strict`, `readBytes`, `migrationError`, and `retentionError`/`policyError`).

Family = first segment before the first `_`, with seven compound prefixes as families of their own (`BACKEND_ROUTING_`, `SESSION_GOAL_`, `INIT_SESSION_`, `INTEGRITY_KEY_`, `MERGE_STEP_`, `PROVENANCE_PACKET_`, `SECRET_INGEST_`): **92 families**, 50 with at least two codes (327) and 42 single-code families (listed after the table). A concrete code's meaning is composed from its family (this table) and its suffix (glossary below).

> Note 2026-12-17 (task 760): with `src/runner` retired, the `BACKEND_ROUTING_`, `SANDBOX_` and `SESSION_GOAL_` families (and their codes) are no longer emitted. This inventory is a dated snapshot from 2026-12-12; current totals come from regenerating it over `src/`.

**Retryable.** Only `RETRYABLE_CODES` in `src/core/errors.mjs` declares it: of that set, `REVISION_MISMATCH` and `WRITE_FAILED` are emitted in this inventory (retryable after refreshing state); `CAS_MISMATCH`, `STATE_CONFLICT`, `JOURNAL_BUSY`, `LOCKED`, `ETIMEDOUT`, `EBUSY`, and `EAGAIN` are declared but do not appear as `err('CODE')` in `src/` (the last three are Node errno codes). Everything else is abortive (a final semantic rejection). The operation descriptors in `src/core/operations.mjs` also name `FORBIDDEN_PATH` and `APPROVAL_REQUIRED`, descriptor codes not emitted via `err()` in `src/`.

**Outside the inventory.** This counts the `code` of a *thrown* error. It does not count finding codes carried in results (methodology `issues`, doctor/checklist/discovery/analyze/converge `findings`, scan warnings, verify-run/review states), nor the viewer API HTTP codes (`WRITE_TOKEN_REQUIRED`, `WRITE_TOKEN_INVALID`, `MISDIRECTED_REQUEST`, documented in `viewer.md`/`tutorial.md`), nor fallbacks in result fields (e.g. `SPAWN_ERROR`). The "Separate surface" subsection after the glossary documents those codes without adding them to this table: the thrown-code count (371) stays intact.

| Family | n | Meaning | Codes |
|---|---|---|---|
| `ACCEPT_` | 3 | Task acceptance blocked by an open checklist, missing evidence, or a pending review. | `ACCEPT_CHECKLIST_OPEN`, `ACCEPT_REQUIRES_EVIDENCE`, `ACCEPT_REQUIRES_REVIEW` |
| `APPROVAL_` | 7 | Approvals: stale or divergent target, missing or malformed record, clock regression, or resource locked by another writer. | `APPROVAL_CLOCK_REGRESSION`, `APPROVAL_INVALID`, `APPROVAL_LOCKED`, `APPROVAL_MALFORMED`, `APPROVAL_NOT_FOUND`, `APPROVAL_OPEN_QUESTIONS`, `APPROVAL_STALE_TARGET` |
| `ARTIFACT_` | 4 | Artifacts: document or record not found, malformed, or drifted from its source. | `ARTIFACT_DOC_NOT_FOUND`, `ARTIFACT_DRIFT`, `ARTIFACT_MALFORMED`, `ARTIFACT_NOT_FOUND` |
| `BACKEND_ROUTING_` | 3 | Execution-backend routing: invalid rule, backend unavailable, or provider not implemented. | `BACKEND_ROUTING_BACKEND_UNAVAILABLE`, `BACKEND_ROUTING_INVALID_RULE`, `BACKEND_ROUTING_PROVIDER_NOT_IMPLEMENTED` |
| `BACKUP_` | 6 | Backups: malformed or tampered artifact, invalid key or recipient, capacity exceeded, or overlapping destination. | `BACKUP_ARTIFACT_MALFORMED`, `BACKUP_CAPACITY`, `BACKUP_DESTINATION_OVERLAP`, `BACKUP_KEY_INVALID`, `BACKUP_RECIPIENT_MISMATCH`, `BACKUP_TAMPERED` |
| `BRAIN_` | 9 | Brain/VantaDB memory backend: invalid response, remote/local conflict or uncertainty, secret egress blocked, and sync locked. | `BRAIN_BACKEND_ERROR`, `BRAIN_INVALID_INPUT`, `BRAIN_INVALID_RESPONSE`, `BRAIN_LOCAL_ACK_UNCERTAIN`, `BRAIN_REMOTE_CONFLICT`, `BRAIN_REMOTE_UNCERTAIN`, `BRAIN_RESPONSE_TOO_LARGE`, `BRAIN_SECRET_EGRESS_BLOCKED`, `BRAIN_SYNC_LOCKED` |
| `BUDGET_` | 4 | Budget: quota exhausted, malformed ledger, invalid configuration, or rejected self-elevation. | `BUDGET_CONFIG_INVALID`, `BUDGET_EXHAUSTED`, `BUDGET_LEDGER_MALFORMED`, `BUDGET_SELF_ELEVATION` |
| `CAPTURE_` | 5 | Captures (owned records): missing, malformed, not committed, source changed, or supersession conflict. | `CAPTURE_MALFORMED`, `CAPTURE_NOT_COMMITTED`, `CAPTURE_NOT_FOUND`, `CAPTURE_SOURCE_CHANGED`, `CAPTURE_SUPERSESSION_CONFLICT` |
| `CATALOG_` | 9 | Resource catalog: manifest or file missing, malformed, or invalid, duplicate, missing dependency, or unknown id/kind. | `CATALOG_DUPLICATE`, `CATALOG_INVALID`, `CATALOG_INVALID_FILE`, `CATALOG_MALFORMED`, `CATALOG_MISSING_DEP`, `CATALOG_MISSING_FILE`, `CATALOG_NOT_FOUND`, `CATALOG_UNKNOWN_ID`, `CATALOG_UNKNOWN_KIND` |
| `CONFIG_` | 3 | Project configuration: not a file, not found, or unsupported version. | `CONFIG_NOT_FILE`, `CONFIG_NOT_FOUND`, `CONFIG_VERSION` |
| `GATE_` | 2 | Gate decisions and their log: malformed or locked by another writer. | `GATE_DECISIONS_MALFORMED`, `GATE_DECISION_LOCKED` |
| `GIT_` | 3 | External git: failure, not found, or timeout. | `GIT_FAILED`, `GIT_NOT_FOUND`, `GIT_TIMEOUT` |
| `GOAL_` | 2 | Session goals log: truncated or locked by another operation. | `GOAL_LOCKED`, `GOAL_LOG_TRUNCATED` |
| `INIT_SESSION_` | 6 | Interactive init session: incomplete, invalid, or malformed, stale, in conflict, or unknown question. | `INIT_SESSION_CONFLICT`, `INIT_SESSION_INCOMPLETE`, `INIT_SESSION_INVALID`, `INIT_SESSION_MALFORMED`, `INIT_SESSION_STALE`, `INIT_SESSION_UNKNOWN_QUESTION` |
| `INPUT_` | 2 | Input read from a file: not found or too large. | `INPUT_NOT_FOUND`, `INPUT_TOO_LARGE` |
| `INTEGRITY_KEY_` | 4 | Journal integrity key: missing, malformed, mismatched, or invalid rotation. | `INTEGRITY_KEY_MALFORMED`, `INTEGRITY_KEY_MISMATCH`, `INTEGRITY_KEY_NOT_FOUND`, `INTEGRITY_KEY_ROTATION_INVALID` |
| `INVALID_` | 46 | Caller input, arguments, or options rejected for shape or value before execution; includes INVALID_ARGS, the only exit-2 code today on the error path. | `INVALID_ACTION`, `INVALID_ADAPTER_INPUT`, `INVALID_ANSWERS`, `INVALID_ARGS`, `INVALID_ARTIFACT`, `INVALID_BODY`, `INVALID_BUDGET_INPUT`, `INVALID_CAPTURE_INPUT`, `INVALID_EVIDENCE`, `INVALID_HOST`, `INVALID_HOSTS`, `INVALID_ID`, `INVALID_JOURNAL_INPUT`, `INVALID_JSON_VALUE`, `INVALID_KIND`, `INVALID_LOCALE`, `INVALID_METHODOLOGY`, `INVALID_METHODOLOGY_MODE`, `INVALID_MIGRATION_INPUT`, `INVALID_MODE`, `INVALID_OP`, `INVALID_OWNED_APPROVAL_INPUT`, `INVALID_OWNED_DESIGN_INPUT`, `INVALID_OWNED_OUTCOME_INPUT`, `INVALID_OWNED_PLAN_INPUT`, `INVALID_OWNED_SESSION_INPUT`, `INVALID_OWNED_SPEC_INPUT`, `INVALID_OWNED_TASK_INPUT`, `INVALID_OWNED_WORKSPACE_INPUT`, `INVALID_PATH`, `INVALID_PATHS`, `INVALID_PILOT_TELEMETRY_INPUT`, `INVALID_PLAN`, `INVALID_PROFILE`, `INVALID_PROJECT`, `INVALID_PROPOSAL`, `INVALID_QUERY`, `INVALID_SAVEPOINT_INPUT`, `INVALID_SCENARIO_REFS`, `INVALID_SESSION`, `INVALID_STATE`, `INVALID_TRANSITION`, `INVALID_VALUE`, `INVALID_VERIFY_COMMAND`, `INVALID_VERIFY_INPUT`, `INVALID_WORKSPACE` |
| `INVESTIGATION_` | 3 | Investigation and discovery: invalid config, input, or options. | `INVESTIGATION_INVALID_CONFIG`, `INVESTIGATION_INVALID_INPUT`, `INVESTIGATION_INVALID_OPTIONS` |
| `JOURNAL_` | 20 | Internal journal: malformed, not committed, checkpoint or snapshot missing/untrusted, legal-hold, ack or source conflicts, exhausted capacity/sequence, or locked by another writer. | `JOURNAL_ACK_CONFLICT`, `JOURNAL_ANCHOR_UNAVAILABLE`, `JOURNAL_CAPACITY`, `JOURNAL_CHECKPOINT_MISSING`, `JOURNAL_CHECKPOINT_UNTRUSTED`, `JOURNAL_INTERNAL`, `JOURNAL_LEGAL_HOLD_CONFLICT`, `JOURNAL_LEGAL_HOLD_EXISTS`, `JOURNAL_LEGAL_HOLD_NOT_FOUND`, `JOURNAL_LOCKED`, `JOURNAL_MALFORMED`, `JOURNAL_NOT_COMMITTED`, `JOURNAL_NOT_FOUND`, `JOURNAL_RECOVERY_CONFLICT`, `JOURNAL_RECOVERY_REQUIRED`, `JOURNAL_SEQUENCE_EXHAUSTED`, `JOURNAL_SNAPSHOT_MISMATCH`, `JOURNAL_SNAPSHOT_MISSING`, `JOURNAL_SOURCE_CONFLICT`, `JOURNAL_SOURCE_UNCONFIRMED` |
| `LEGACY_` | 2 | Legacy records: malformed or not found when read or migrated. | `LEGACY_MALFORMED`, `LEGACY_NOT_FOUND` |
| `MALFORMED (generic)` | 3 | Generic codes without a domain: malformed document, diff, or JSON. | `MALFORMED`, `MALFORMED_DIFF`, `MALFORMED_JSON` |
| `MERGE_STEP_` | 10 | Plan merge step: invalid, missing, or dirty branch/source/verify command, integration already checked out, review approval pending, or task not in the plan; also locked by another runner. | `MERGE_STEP_INTEGRATION_CHECKED_OUT`, `MERGE_STEP_INVALID_BRANCH`, `MERGE_STEP_INVALID_VERIFY_COMMAND`, `MERGE_STEP_LOCKED`, `MERGE_STEP_NO_SOURCE_BRANCH`, `MERGE_STEP_NO_VERIFY_COMMAND`, `MERGE_STEP_REQUIRES_REVIEW_APPROVED`, `MERGE_STEP_SOURCE_BRANCH_NOT_FOUND`, `MERGE_STEP_SOURCE_DIRTY`, `MERGE_STEP_TASK_NOT_IN_PLAN` |
| `METHODOLOGY_` | 2 | Methodology gate: blocked, or requires the applicable methodology assessment/metadata. | `METHODOLOGY_BLOCKED`, `METHODOLOGY_REQUIRED` |
| `MIGRATION_` | 13 | Migration to owned/formal records: binding drift, invalid lineage, non-pristine task, required approval or methodology, invalid or unknown plan membership, or scope outside the spec. | `MIGRATION_APPROVAL_REQUIRED`, `MIGRATION_BINDING_DRIFT`, `MIGRATION_COMMITTED_RACE`, `MIGRATION_DATA_INCONSISTENT`, `MIGRATION_DATA_MALFORMED`, `MIGRATION_LINEAGE_INVALID`, `MIGRATION_METHODOLOGY_REQUIRED`, `MIGRATION_OWNED_TASK_UNSUPPORTED`, `MIGRATION_PLAN_MEMBERSHIP`, `MIGRATION_PLAN_MEMBERSHIP_UNKNOWN`, `MIGRATION_SCOPE_OUTSIDE_SPEC`, `MIGRATION_TASK_DRIFT`, `MIGRATION_TASK_NOT_PRISTINE` |
| `NOT_` | 2 | Generic absence: not found, or not a git repository. | `NOT_A_GIT_REPO`, `NOT_FOUND` |
| `OUTCOME_` | 2 | Outcomes: malformed or invalid data. | `OUTCOME_DATA_MALFORMED`, `OUTCOME_INVALID` |
| `OWNED_` | 33 | Owned records (approval, design, outcome, plan, session, spec, task, workspace): missing, malformed, not committed in the journal, or source changed after the ownership proof; plan records may also conflict. | `OWNED_APPROVAL_MALFORMED`, `OWNED_APPROVAL_NOT_COMMITTED`, `OWNED_APPROVAL_NOT_FOUND`, `OWNED_APPROVAL_SOURCE_CHANGED`, `OWNED_DESIGN_MALFORMED`, `OWNED_DESIGN_NOT_COMMITTED`, `OWNED_DESIGN_NOT_FOUND`, `OWNED_DESIGN_SOURCE_CHANGED`, `OWNED_OUTCOME_MALFORMED`, `OWNED_OUTCOME_NOT_COMMITTED`, `OWNED_OUTCOME_NOT_FOUND`, `OWNED_OUTCOME_SOURCE_CHANGED`, `OWNED_PLAN_CONFLICT`, `OWNED_PLAN_MALFORMED`, `OWNED_PLAN_NOT_COMMITTED`, `OWNED_PLAN_NOT_FOUND`, `OWNED_PLAN_SOURCE_CHANGED`, `OWNED_SESSION_MALFORMED`, `OWNED_SESSION_NOT_COMMITTED`, `OWNED_SESSION_NOT_FOUND`, `OWNED_SESSION_SOURCE_CHANGED`, `OWNED_SPEC_MALFORMED`, `OWNED_SPEC_NOT_COMMITTED`, `OWNED_SPEC_NOT_FOUND`, `OWNED_SPEC_SOURCE_CHANGED`, `OWNED_TASK_MALFORMED`, `OWNED_TASK_NOT_COMMITTED`, `OWNED_TASK_NOT_FOUND`, `OWNED_TASK_SOURCE_CHANGED`, `OWNED_WORKSPACE_MALFORMED`, `OWNED_WORKSPACE_NOT_COMMITTED`, `OWNED_WORKSPACE_NOT_FOUND`, `OWNED_WORKSPACE_SOURCE_CHANGED` |
| `PATH_` | 2 | Paths: collision or overlap between destinations. | `PATH_COLLISION`, `PATH_OVERLAP` |
| `PILOT_` | 2 | Pilot telemetry: malformed artifact or too large. | `PILOT_TELEMETRY_MALFORMED`, `PILOT_TELEMETRY_TOO_LARGE` |
| `PLAN_` | 10 | Plans: not found, not terminal, malformed, in conflict, missing or unreadable governance, invalid membership, or locked/malformed run. | `PLAN_CONFLICT`, `PLAN_DOC_NOT_FOUND`, `PLAN_GOVERNANCE_MISSING`, `PLAN_GOVERNANCE_UNREADABLE`, `PLAN_MALFORMED`, `PLAN_MEMBERSHIP_INVALID`, `PLAN_NOT_FOUND`, `PLAN_NOT_TERMINAL`, `PLAN_RUN_LOCKED`, `PLAN_RUN_MALFORMED` |
| `POLICY_` | 4 | Policy/hooks: invalid, malformed, not found, or locked by another writer. | `POLICY_INVALID`, `POLICY_LOCKED`, `POLICY_MALFORMED`, `POLICY_NOT_FOUND` |
| `PROJECT_` | 2 | Project: not a directory or not found. | `PROJECT_NOT_DIR`, `PROJECT_NOT_FOUND` |
| `RESOURCE_` | 4 | Catalog resources: integrity mismatch, restore conflict, unpinned, or version unavailable. | `RESOURCE_INTEGRITY_MISMATCH`, `RESOURCE_RESTORE_CONFLICT`, `RESOURCE_UNPINNED`, `RESOURCE_VERSION_UNAVAILABLE` |
| `RESTORE_` | 5 | Restore from a bundle: bundle missing or not a directory, manifest missing or malformed, or invalid entry. | `RESTORE_BUNDLE_MISSING`, `RESTORE_BUNDLE_NOT_DIR`, `RESTORE_ENTRY_INVALID`, `RESTORE_MANIFEST_MALFORMED`, `RESTORE_MANIFEST_MISSING` |
| `RETENTION_` | 5 | Telemetry retention: invalid policy, unsupported schema, node:sqlite unavailable, rollup verification failed, or backup already exists. | `RETENTION_BACKUP_EXISTS`, `RETENTION_POLICY_INVALID`, `RETENTION_SCHEMA_UNSUPPORTED`, `RETENTION_SQLITE_UNAVAILABLE`, `RETENTION_VERIFY_FAILED` |
| `RISK_` | 6 | Risk holds: not held, expired, malformed, or locked; credential not separate from the risk channel. | `RISK_HOLD_CREDENTIAL_NOT_SEPARATE`, `RISK_HOLD_EXPIRED`, `RISK_HOLD_LOCKED`, `RISK_HOLD_MALFORMED`, `RISK_HOLD_NOT_FOUND`, `RISK_HOLD_NOT_HELD` |
| `RULE_` | 5 | Rules: already exists, malformed meta, not found, or revision/status conflict. | `RULE_ALREADY_EXISTS`, `RULE_META_MALFORMED`, `RULE_NOT_FOUND`, `RULE_REVISION_CONFLICT`, `RULE_STATUS_CONFLICT` |
| `SANDBOX_` | 8 | Local execution sandbox: invalid spec or job, workspace missing or not a directory, handle missing or duplicate, provider not implemented, or operation not supported. | `SANDBOX_HANDLE_EXISTS`, `SANDBOX_HANDLE_NOT_FOUND`, `SANDBOX_INVALID_JOB`, `SANDBOX_INVALID_SPEC`, `SANDBOX_OPERATION_NOT_SUPPORTED`, `SANDBOX_PROVIDER_NOT_IMPLEMENTED`, `SANDBOX_WORKSPACE_NOT_DIRECTORY`, `SANDBOX_WORKSPACE_NOT_FOUND` |
| `SESSION_` | 6 | Sessions: action denied, malformed, not found, or locked; session or token limits exhausted. | `SESSION_ACTION_DENIED`, `SESSION_LIMIT_EXHAUSTED`, `SESSION_LOCKED`, `SESSION_MALFORMED`, `SESSION_NOT_FOUND`, `SESSION_TOKEN_BUDGET_EXHAUSTED` |
| `SESSION_GOAL_` | 4 | Runner session goals: invalid goal or store, out-of-order turn, or corrupt store. | `SESSION_GOAL_INVALID_GOAL`, `SESSION_GOAL_INVALID_STORE`, `SESSION_GOAL_STORE_CORRUPT`, `SESSION_GOAL_TURN_OUT_OF_ORDER` |
| `SPEC_` | 2 | Specifications: malformed data, or the structured form is required. | `SPEC_DATA_MALFORMED`, `SPEC_STRUCTURED_REQUIRED` |
| `TASK_` | 4 | Tasks: conflict, malformed, not found, or locked by another writer. | `TASK_CONFLICT`, `TASK_LOCKED`, `TASK_MALFORMED`, `TASK_NOT_FOUND` |
| `TEMPLATE_` | 4 | Templates: malformed, missing, too large, or with unresolved placeholders. | `TEMPLATE_MALFORMED`, `TEMPLATE_MISSING`, `TEMPLATE_TOO_LARGE`, `TEMPLATE_UNRESOLVED` |
| `UNKNOWN_` | 2 | Unknown key or host in a closed structure. | `UNKNOWN_HOST`, `UNKNOWN_KEY` |
| `USER_CONFIG_` | 3 | User configuration: disabled, invalid, or malformed. | `USER_CONFIG_DISABLED`, `USER_CONFIG_INVALID`, `USER_CONFIG_MALFORMED` |
| `VANTADB_` | 15 | External VantaDB backend: missing/untrusted binary or malformed config, download/extract/spawn/RPC failure, hash mismatch, process exit, invalid protocol or version, or unsupported platform. | `VANTADB_BINARY_MISSING`, `VANTADB_BINARY_UNTRUSTED`, `VANTADB_CONFIG_MALFORMED`, `VANTADB_DOWNLOAD_FAILED`, `VANTADB_EXTRACT_FAILED`, `VANTADB_HASH_MISMATCH`, `VANTADB_INVALID_INPUT`, `VANTADB_INVALID_VERSION`, `VANTADB_NOT_CONFIGURED`, `VANTADB_PROCESS_EXIT`, `VANTADB_PROTOCOL`, `VANTADB_RPC_ERROR`, `VANTADB_SPAWN_FAILED`, `VANTADB_TIMEOUT`, `VANTADB_UNSUPPORTED_PLATFORM` |
| `VERIFY_` | 12 | Command verification: not approved or not found, execution rejected/failed, pin changed or missing, rejected cwd, malformed store/run, exceeded limit, or locked store. | `VERIFY_BULK_REQUIRES_ALL`, `VERIFY_COMMAND_LIMIT`, `VERIFY_COMMAND_NOT_APPROVED`, `VERIFY_COMMAND_NOT_FOUND`, `VERIFY_CWD_REJECTED`, `VERIFY_EXEC_FAILED`, `VERIFY_EXEC_PIN_CHANGED`, `VERIFY_EXEC_PIN_MISSING`, `VERIFY_EXEC_REJECTED`, `VERIFY_LOCKED`, `VERIFY_RUN_MALFORMED`, `VERIFY_STORE_MALFORMED` |
| `WORKSPACE_` | 6 | Workspaces: not found, not a file, malformed, in conflict, stale, or missing its catalog. | `WORKSPACE_CATALOG_MISSING`, `WORKSPACE_CONFLICT`, `WORKSPACE_MALFORMED`, `WORKSPACE_NOT_FILE`, `WORKSPACE_NOT_FOUND`, `WORKSPACE_STALE` |
| `WORKTREE_` | 6 | Git worktrees: blocked, already exists, is the main worktree, malformed registry, too large, or locked. | `WORKTREE_BLOCKED`, `WORKTREE_EXISTS`, `WORKTREE_LOCKED`, `WORKTREE_MAIN`, `WORKTREE_REGISTRY_MALFORMED`, `WORKTREE_TOO_LARGE` |
| `WRITE_` | 4 | Writes: failed (retryable), in conflict, disabled, or write pin failed. | `WRITE_CONFLICT`, `WRITE_DISABLED`, `WRITE_FAILED`, `WRITE_PIN_FAILED` |

**Single-code families (42).** Each code means what its domain plus the suffix in the glossary below name; `REVISION_MISMATCH` is also retryable: `BUNDLE_TOO_LARGE`, `CHECKLIST_LOCKED`, `CLOSE_CONTRACT_BLOCKED`, `CONFLICT`, `CONTEXT_TOO_LARGE`, `DECISIONS_MALFORMED`, `DISPOSITION_BLOCKS`, `DIST_LOCKED`, `DOCUMENT_TOO_LARGE`, `EADDRINUSE`, `EVAL_MALFORMED`, `FILE_ANCESTOR`, `HASH_MISMATCH`, `HOST_NOT_SELECTED`, `INIT_CONFLICT`, `INTERACTIVE_REQUIRED`, `INTERNAL`, `LIFECYCLE_INVALID_INPUT`, `MANAGED_MALFORMED`, `NATIVE_UNSAFE_LITERAL`, `OUTSIDE_ROOT`, `OWNER_DECISION_REQUIRED`, `PIN_REQUIRED`, `POINTER_MALFORMED`, `PROFILE_MALFORMED`, `PROPOSAL_ALREADY_REVIEWED`, `PROVENANCE_PACKET_MALFORMED`, `READ_FAILED`, `REMOTE_CATALOG_UNSUPPORTED`, `RESEARCH_INVALID_RECORD`, `RESERVED_PATH`, `REVISION_MISMATCH`, `SAVEPOINT_MALFORMED`, `SCOPE_DENIED`, `SECRET_INGEST_BLOCKED`, `STALL_GATE_BLOCKED`, `STRUCTURE_MALFORMED`, `SYMLINK_REJECTED`, `UNRESOLVED_PLACEHOLDER`, `VERSION_INVALID`, `VIEW_WORKER_EXIT`, `WORKFLOW_RUN_LOCKED`.

Glossary of frequent suffixes:

| Suffix / pattern | Meaning |
|---|---|
| `*_MALFORMED` | Stored or byte-read content does not match the expected shape (JSON, schema, UTF-8). |
| `*_NOT_FOUND`, `*_MISSING` | The referenced record, file, or key does not exist. |
| `*_CONFLICT`, `*_MISMATCH`, `*_CHANGED`, `*_STALE`, `*_DRIFT` | Current state differs from the expected state (revision, digest, source, or destination). |
| `*_LOCKED` | Another writer or process holds the resource lock. |
| `INVALID_*`, `*_INVALID_INPUT` | Caller input is rejected before execution. |
| `*_NOT_COMMITTED` | The record exists, but its ownership operation is not committed in the journal. |
| `*_TOO_LARGE`, `*_EXHAUSTED`, `*_CAPACITY` | A size, budget, or capacity limit is exceeded. |
| `*_BLOCKED`, `*_DENIED`, `*_REQUIRED` | A policy, a gate, or the owner blocks progress until the requirement is supplied. |
| `*_FAILED`, `*_ERROR`, `*_EXIT`, `*_UNAVAILABLE`, `*_UNSUPPORTED` | Execution, read/write, or external-process failure, or a capability that is unavailable/unsupported. |

### Separate surface: diagnostic, result, and API codes

These codes are **not** thrown via `err()` as a primary error (except the captured internals below) and **do not add** to the thrown inventory above: the 371 count remains the count of thrown codes, unchanged. They travel in `code` fields of JSON results (`issues`, `findings`, `warnings`, states), in integration `error` objects, in viewer HTTP responses, or as fallbacks when propagating a caught error. Checked against `src/` at 2026-12-12: **113 live codes** on this separate surface, plus **1 declared dead default** at the end. None of them belongs to the thrown inventory; a code appearing in two groups is counted once. Of these, 56 are `code:` literals in result objects; the rest travel through the local `issue`/`finding`/`warn`/`push` helpers, through captured internal arguments, through fallbacks, or through `sendError`. Deliberately excluded: Node errno codes that the code only compares without emitting (e.g. `EEXIST`, `ENOENT`, `EINVAL`, `ENOTDIR`, `EPERM`, `EPIPE`) and the codes already named in the retryable paragraph above.

| Carrying group | n | When it appears | Codes |
|---|---|---|---|
| Methodology `issues` | 22 | Pre-transition and close checks: approval missing, declined, stale, or scope-changed; close contract without verification, without a valid outcome, or without independent review; missing or divergent formal/outcome binding; uncovered scenario; open plan dependency; read-only intent; research escalation; insufficient authorization or understanding; unresolved uncertainty; unknown risk; incomplete spec lock. | `APPROVAL_NOT_APPROVED`, `APPROVAL_SCOPE_CHANGED`, `APPROVAL_STALE`, `AUTHORIZATION_DECLINED`, `AUTHORIZATION_MISSING`, `CLOSE_CONTRACT_INDEPENDENT_REVIEW_REQUIRED`, `CLOSE_CONTRACT_OUTCOME_INVALID`, `CLOSE_CONTRACT_OUTCOME_REQUIRED`, `CLOSE_CONTRACT_VERIFICATION_REQUIRED`, `FORMAL_BINDING_MISMATCH`, `OUTCOME_BINDING_MISMATCH`, `OUTCOME_REQUIRED`, `PLAN_DEPENDENCY_OPEN`, `PLAN_SCENARIO_GAP`, `READ_ONLY_INTENT`, `RESEARCH_ESCALATION_REQUIRED`, `RISK_UNKNOWN`, `SCENARIO_COVERAGE_MISMATCH`, `SCOPE_OUTSIDE_SPEC`, `SPEC_LOCK_INCOMPLETE`, `UNCERTAINTY_UNRESOLVED`, `UNDERSTANDING_INSUFFICIENT` |
| analyze/converge `findings` and checklists | 17 | Task-spec-design-plan coverage analysis (missing spec, design, or plan; uncovered scenarios or requirements; dangling references; open questions; absent or unsafe scope; open task; pending steps; absent verification) and the task's checklist state (failed or open item, malformed checklist). | `CHECKLIST_FAIL`, `CHECKLIST_MALFORMED`, `CHECKLIST_OPEN`, `DESIGN_MISSING`, `NO_FORMAL_PAIR`, `OPEN_QUESTIONS`, `PLAN_MISSING`, `REF_DANGLING`, `REQUIREMENT_UNCOVERED`, `SCENARIO_UNCOVERED`, `SCOPE_ABSENT`, `SCOPE_PATH_UNSAFE`, `SCOPE_SYMLINK`, `SPEC_MISSING`, `STEPS_PENDING`, `TASK_OPEN`, `VERIFICATION_ABSENT` |
| Plan validation | 11 | Candidate plan graph and waves: dependency cycle, duplicated task (by key or by id), duplicated or incoherent wave, empty plan, malformed task or dependency, mismatched plan key, self-dependency, or unknown dependency. `PLAN_DEPENDENCY_OPEN` (previous group) shares this surface and is not repeated. | `DEPENDENCY_CYCLE`, `DUPLICATE_TASK_ID`, `DUPLICATE_TASK_KEY`, `DUPLICATE_WAVE`, `EMPTY_PLAN`, `MALFORMED_DEPENDENCY`, `MALFORMED_TASK`, `PLAN_KEY_MISMATCH`, `SELF_DEPENDENCY`, `UNKNOWN_DEPENDENCY`, `WAVE_INCOHERENT` |
| Discovery and scan | 19 | Project inspection (unknown, contradictory, or unconfirmed package manager; unreadable, oversized, malformed, or invalid manifest; unreadable directory; missing stack, tests, CI, or host signals; truncated or depth-limited scan) and bounded structural-scan warnings (budget reached, depth exceeded, unreadable directory or file, truncated warning list). | `CONTRADICTORY_PM`, `DIR_UNREADABLE`, `INVALID_MANIFEST`, `INVESTIGATION_NO_CI`, `INVESTIGATION_NO_HOST_SIGNALS`, `INVESTIGATION_NO_TEST_FRAMEWORK`, `INVESTIGATION_UNKNOWN_STACK`, `MANIFEST_MALFORMED`, `MANIFEST_TOO_LARGE`, `MANIFEST_UNREADABLE`, `PACKAGE_MANAGER_UNCONFIRMED`, `SCAN_BUDGET`, `SCAN_DEPTH`, `SCAN_DIR_UNREADABLE`, `SCAN_PARTIAL_DEPTH`, `SCAN_READ`, `SCAN_TRUNCATED`, `SCAN_WARNINGS`, `UNKNOWN_PACKAGE_MANAGER` |
| Verify-run and review states | 12 | `state`/`code`/`ok` fields of evidence-binding and review-independence inspection: unbound, uncommitted, hash- or event-mismatched, or divergent binding, or a bound run; review absent, in an invalid mode, waived by the owner, same-context, with unregistered legacy contexts, or with distinct registered contexts. | `REVIEW_ABSENT`, `REVIEW_CONTEXTS_REGISTERED`, `REVIEW_CONTEXTS_UNREGISTERED`, `REVIEW_MODE_INVALID`, `REVIEW_SAME_CONTEXT`, `REVIEW_WAIVED`, `VERIFY_RUN_BINDING_ABSENT`, `VERIFY_RUN_BINDING_MISMATCH`, `VERIFY_RUN_BOUND`, `VERIFY_RUN_EVENT_MISMATCH`, `VERIFY_RUN_HASH_MISMATCH`, `VERIFY_RUN_UNCOMMITTED` |
| Outcomes, lifecycle, and backup | 7 | Outcome results with no workspace, no journal, no terminal transition, or an invalid duration; lifecycle/backup issues when a source is skipped or a backup entry is excluded. | `BACKUP_ENTRY_EXCLUDED`, `BACKUP_SOURCE_SKIPPED`, `LIFECYCLE_SOURCE_SKIPPED`, `OUTCOME_INVALID_DURATION`, `OUTCOME_NO_JOURNAL`, `OUTCOME_NO_TERMINAL_TRANSITION`, `OUTCOME_NO_WORKSPACE` |
| Operation descriptors | 4 | The `{code, retryable}` table of `operationErrors` in `src/core/operations.mjs`. Not emitted via `err()`; `REVISION_MISMATCH` and `WRITE_FAILED` from the same table do belong to the thrown inventory and are not repeated here. | `APPROVAL_REQUIRED`, `CAS_MISMATCH`, `FORBIDDEN_PATH`, `STATE_CONFLICT` |
| Result fallbacks and recognized external | 9 | Default value when a caught error carries no `code` (codeless spawn error, unproved capture on read, journal write failure while recording a verify run, unavailable workspace while obtaining the grant, invalid run while inspecting the binding, failed VantaDB probe, remote conflict on read-back verification) and the generic `ERROR` of worker/distribution error objects. `VANTADB_NOT_FOUND` is not emitted by this repo: it is recognized in the remote response (with retriable false) and treated as absence. | `CAPTURE_UNPROVED`, `ERROR`, `JOURNAL_WRITE_FAILED`, `SPAWN_ERROR`, `VANTADB_NOT_FOUND` (recognized, not emitted), `VANTADB_PROBE_FAILED`, `VANTADB_REMOTE_CONFLICT`, `VERIFY_RUN_INVALID`, `WORKSPACE_UNAVAILABLE` |
| Captured internals | 5 | Codes passed to `decodeUtf8Strict` or to the declared-wave validator: thrown inside the helper and caught on the spot by the caller, turned into a doctor finding, a scan warning (`SCAN_DECODE` becomes `SCAN_READ`), a malformed list, or the `WAVE_INCOHERENT` issue. They never surface as a primary error. | `INVALID_UTF8`, `OWNERSHIP_MALFORMED`, `PLAN_INVALID_WAVE`, `SCAN_DECODE`, `WORKLOG_MALFORMED` |
| Viewer API and queries | 6 | Viewer HTTP responses (method not allowed on static or API routes, over-long URI; missing or invalid write token and misdirected request already documented in `viewer.md`/`tutorial.md`, with the same misdirected-request code on the MCP endpoint) and the viewer query layer's error code when a name is not a valid id. | `MALFORMED_NAME`, `METHOD_NOT_ALLOWED` (405), `MISDIRECTED_REQUEST` (421), `URI_TOO_LONG` (414), `WRITE_TOKEN_INVALID` (403), `WRITE_TOKEN_REQUIRED` (403) |
| CLI warning | 1 | JSON warning on stderr when an input file resolves outside the project root. | `INPUT_OUTSIDE_PROJECT` |

**Declared dead default (not deleted here).** `RECORD_OWNERSHIP_MALFORMED` is the default code of `validateRecordOwnership` when the caller passes none. Every current caller passes its own code (the capture code, the corresponding owned-store malformed code, or the calling surface's malformed code), so the default is unreachable today: it is reported as dead code, not as a live surface, and removing it is out of scope for this task.

## Proposal: exit-code classes

A code belongs to a class; the class fixes the exit code. Codes are
namespaced by domain (`JOURNAL_`, `VANTADB_`, `VERIFY_`, `CATALOG_`,
`PLAN_`, `TASK_`, `APPROVAL_`, `WORKSPACE_`, `MIGRATION_`, `BACKEND_ROUTING_`,
`SANDBOX_`, `SESSION_GOAL_`, `BRAIN_`, `OWNED_`, `INIT_SESSION_`, ...).

| Exit | Class | Representative examples |
|---|---|---|
| 0 | success | — |
| 1 | internal or unknown failure | `INTERNAL`, `READ_FAILED`, `WRITE_FAILED`, `VIEW_WORKER_EXIT` |
| 2 | usage / invalid input | `INVALID_ARGS`, `INVALID_*`, `MALFORMED_JSON`, `CONFIG_*`, `*_INVALID_INPUT` |
| 3 | denied by policy or gate | `METHODOLOGY_BLOCKED`, `METHODOLOGY_REQUIRED`, `SESSION_ACTION_DENIED`, `SCOPE_DENIED`, `WRITE_DISABLED`, `APPROVAL_*`, `OWNER_DECISION_REQUIRED`, `DISPOSITION_BLOCKS` |
| 4 | not found | `*_NOT_FOUND`, `NOT_FOUND`, `ARTIFACT_DOC_NOT_FOUND` |
| 5 | conflict or stale state | `CONFLICT`, `*_CONFLICT`, `REVISION_MISMATCH`, `*_STALE`, `*_MISMATCH`, `TASK_CONFLICT`, `WORKSPACE_CONFLICT` |
| 6 | integrity / malformed | `*_MALFORMED`, `HASH_MISMATCH`, `*_INTEGRITY_*`, `RESOURCE_INTEGRITY_MISMATCH` |
| 7 | environment / external | `VANTADB_*`, `VERIFY_EXEC_*`, `EADDRINUSE` |

## Rules

- A new code must be assigned to a class; the default is `1` (unknown),
  never `0`.
- Changing an existing code's exit code is a breaking change: it requires a
  `CHANGELOG.md` note and a version bump.
- `task gate` keeps its own `0/2/3` contract and does not take part in this
  table.
- The authoritative source of codes is the code (`err('CODE', ...)`), not
  this table: if they diverge, the code wins and this table is corrected.
- The family inventory is descriptive and carries its count date: a new code
  must join its inventory family (and a class above) in the same change that
  emits it.

## Status

On the error path only `2` (`INVALID_ARGS`) and `1` (any other failure) are
implemented as a direct mapping; the success-path `io.exitCode` exceptions
are listed under "Today". The class table above is a proposal to review
before fixing it as a public contract, and the inventory does not make it
implemented.
