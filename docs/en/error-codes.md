# Error codes and exit codes

> Status: inventory **generated** from `src/` (2026-12-31). The `code` (for example `JOURNAL_MALFORMED`) is the fine, stable contract; the exit code is the coarse class consumed by scripts.

## Today (actual behavior)

- `0` success.
- `2` usage error: **only** `INVALID_ARGS` (`src/cli.mjs`).
- `1` any other failure.
- `task gate` adds on its success path: `0` allow, `2` deny, `3` require-gate, `1` error (fail-closed). It does not take part in the table below.
- On the success path a command may set `io.exitCode` (`verify run --fail-on-error`, `journal verify|verify-anchor|verify-telemetry --fail-on-error`, `plan merge-step --apply`).

## Live error-code inventory

Extracted from literal `err('CODE', ...)` calls in `src/`: **345 distinct codes** across **2898 sites**. A code listed here is live in source; if a code stops being emitted, the parity test `tests/cli-mcp-wave-errors.test.mjs` requires this document to be regenerated.

| Family | n | Meaning | Codes |
|---|---|---|---|
| `ACCEPT_` | 3 | Task acceptance blocked by an open checklist, missing evidence, or a pending review. | `ACCEPT_CHECKLIST_OPEN`, `ACCEPT_REQUIRES_EVIDENCE`, `ACCEPT_REQUIRES_REVIEW` |
| `APPROVAL_` | 6 | Approvals: stale or divergent target, missing or malformed record, clock regression, or resource locked by another writer. | `APPROVAL_CLOCK_REGRESSION`, `APPROVAL_INVALID`, `APPROVAL_MALFORMED`, `APPROVAL_NOT_FOUND`, `APPROVAL_OPEN_QUESTIONS`, `APPROVAL_STALE_TARGET` |
| `ARCHIVE_` | 6 | Codes emitted by this domain. | `ARCHIVE_BACKUP_FAILED`, `ARCHIVE_CONFLICT`, `ARCHIVE_INTEGRITY`, `ARCHIVE_MALFORMED`, `ARCHIVE_NOT_FOUND`, `ARCHIVE_SOURCE_CHANGED` |
| `ARTIFACT_` | 4 | Artifacts: document or record not found, malformed, or drifted from its source. | `ARTIFACT_DOC_NOT_FOUND`, `ARTIFACT_DRIFT`, `ARTIFACT_MALFORMED`, `ARTIFACT_NOT_FOUND` |
| `BACKLOG_` | 1 | Codes emitted by this domain. | `BACKLOG_CREATION_FROZEN` |
| `BACKUP_` | 6 | Backups: malformed or tampered artifact, invalid key or recipient, capacity exceeded, or overlapping destination. | `BACKUP_ARTIFACT_MALFORMED`, `BACKUP_CAPACITY`, `BACKUP_DESTINATION_OVERLAP`, `BACKUP_KEY_INVALID`, `BACKUP_RECIPIENT_MISMATCH`, `BACKUP_TAMPERED` |
| `BRAIN_` | 9 | Brain/VantaDB memory backend: invalid response, remote/local conflict or uncertainty, secret egress blocked, and sync locked. | `BRAIN_BACKEND_ERROR`, `BRAIN_INVALID_INPUT`, `BRAIN_INVALID_RESPONSE`, `BRAIN_LOCAL_ACK_UNCERTAIN`, `BRAIN_REMOTE_CONFLICT`, `BRAIN_REMOTE_UNCERTAIN`, `BRAIN_RESPONSE_TOO_LARGE`, `BRAIN_SECRET_EGRESS_BLOCKED`, `BRAIN_SYNC_LOCKED` |
| `BUDGET_` | 4 | Budget: quota exhausted, malformed ledger, invalid configuration, or rejected self-elevation. | `BUDGET_CONFIG_INVALID`, `BUDGET_EXHAUSTED`, `BUDGET_LEDGER_MALFORMED`, `BUDGET_SELF_ELEVATION` |
| `BUNDLE_` | 1 | Codes emitted by this domain. | `BUNDLE_TOO_LARGE` |
| `CAPTURE_` | 2 | Captures (owned records): missing, malformed, not committed, source changed, or supersession conflict. | `CAPTURE_MALFORMED`, `CAPTURE_SUPERSESSION_CONFLICT` |
| `CATALOG_` | 10 | Resource catalog: manifest or file missing, malformed, or invalid, duplicate, missing dependency, or unknown id/kind. | `CATALOG_DESCRIPTION_MISMATCH`, `CATALOG_DUPLICATE`, `CATALOG_INVALID`, `CATALOG_INVALID_FILE`, `CATALOG_MALFORMED`, `CATALOG_MISSING_DEP`, `CATALOG_MISSING_FILE`, `CATALOG_UNKNOWN_BUNDLE`, `CATALOG_UNKNOWN_ID`, `CATALOG_UNKNOWN_KIND` |
| `CLASSIFICATION_` | 1 | Codes emitted by this domain. | `CLASSIFICATION_DOWNGRADE` |
| `CLOSE_` | 1 | Codes emitted by this domain. | `CLOSE_CONTRACT_BLOCKED` |
| `CONFIG_` | 3 | Project configuration: not a file, not found, or unsupported version. | `CONFIG_NOT_FILE`, `CONFIG_NOT_FOUND`, `CONFIG_VERSION` |
| `CONTEXT_` | 1 | Codes emitted by this domain. | `CONTEXT_TOO_LARGE` |
| `DATA_` | 1 | Codes emitted by this domain. | `DATA_NOT_FILE` |
| `DISPOSITION_` | 1 | Codes emitted by this domain. | `DISPOSITION_BLOCKS` |
| `DOCUMENT_` | 1 | Codes emitted by this domain. | `DOCUMENT_TOO_LARGE` |
| `ECC_` | 8 | Codes emitted by this domain. | `ECC_CATALOG_INVALID`, `ECC_FILE_MALFORMED`, `ECC_FILE_TOO_LARGE`, `ECC_FRONTMATTER_MALFORMED`, `ECC_INVALID_PARAM`, `ECC_MOUNTED_PATH_INVALID`, `ECC_SNAPSHOT_TOO_LARGE`, `ECC_SOURCE_INVALID` |
| `EVAL_` | 1 | Codes emitted by this domain. | `EVAL_MALFORMED` |
| `FILE_` | 1 | Codes emitted by this domain. | `FILE_ANCESTOR` |
| `GATE_` | 1 | Gate decisions and their log: malformed or locked by another writer. | `GATE_DECISIONS_MALFORMED` |
| `GIT_` | 3 | External git: failure, not found, or timeout. | `GIT_FAILED`, `GIT_NOT_FOUND`, `GIT_TIMEOUT` |
| `GLOBAL_STATE_` | 5 | Codes emitted by this domain. | `GLOBAL_STATE_CONFLICT`, `GLOBAL_STATE_DIVERGED`, `GLOBAL_STATE_MALFORMED`, `GLOBAL_STATE_NOT_CONFIGURED`, `GLOBAL_STATE_ROOT_INVALID` |
| `GOAL_` | 1 | Session goals log: truncated or locked by another operation. | `GOAL_LOG_TRUNCATED` |
| `HASH_` | 1 | Codes emitted by this domain. | `HASH_MISMATCH` |
| `HOST_` | 1 | Codes emitted by this domain. | `HOST_NOT_SELECTED` |
| `I18N_ANCHOR_` | 2 | Codes emitted by this domain. | `I18N_ANCHOR_MALFORMED`, `I18N_ANCHOR_ORPHAN` |
| `INIT_` | 1 | Codes emitted by this domain. | `INIT_CONFLICT` |
| `INIT_SESSION_` | 5 | Interactive init session: incomplete, invalid, or malformed, stale, in conflict, or unknown question. | `INIT_SESSION_CONFLICT`, `INIT_SESSION_INCOMPLETE`, `INIT_SESSION_INVALID`, `INIT_SESSION_STALE`, `INIT_SESSION_UNKNOWN_QUESTION` |
| `INPUT_` | 2 | Input read from a file: not found or too large. | `INPUT_NOT_FOUND`, `INPUT_TOO_LARGE` |
| `INTEGRITY_KEY_` | 4 | Journal integrity key: missing, malformed, mismatched, or invalid rotation. | `INTEGRITY_KEY_MALFORMED`, `INTEGRITY_KEY_MISMATCH`, `INTEGRITY_KEY_NOT_FOUND`, `INTEGRITY_KEY_ROTATION_INVALID` |
| `INTERACTIVE_` | 1 | Codes emitted by this domain. | `INTERACTIVE_REQUIRED` |
| `INVALID_` | 46 | Caller input, arguments, or options rejected for shape or value before execution; includes INVALID_ARGS, the only exit-2 code today on the error path. | `INVALID_ACTION`, `INVALID_ADAPTER_INPUT`, `INVALID_ANSWERS`, `INVALID_ARGS`, `INVALID_ARTIFACT`, `INVALID_BODY`, `INVALID_BUDGET_INPUT`, `INVALID_CAPTURE_INPUT`, `INVALID_EVIDENCE`, `INVALID_EVIDENCE_FILE`, `INVALID_FIELD`, `INVALID_HOST`, `INVALID_HOSTS`, `INVALID_ID`, `INVALID_JOURNAL_INPUT`, `INVALID_JSON`, `INVALID_JSON_VALUE`, `INVALID_KIND`, `INVALID_LEARNING_GATE`, `INVALID_LOCALE`, `INVALID_METHODOLOGY`, `INVALID_METHODOLOGY_MODE`, `INVALID_MIGRATION_INPUT`, `INVALID_MODE`, `INVALID_NOTE_INPUT`, `INVALID_OP`, `INVALID_OPERATION_ID`, `INVALID_PATH`, `INVALID_PATHS`, `INVALID_PILOT_TELEMETRY_INPUT`, `INVALID_PLAN`, `INVALID_PROFILE`, `INVALID_PROJECT`, `INVALID_QUERY`, `INVALID_RECORD_ID`, `INVALID_SAVEPOINT_INPUT`, `INVALID_SCENARIO_REFS`, `INVALID_SESSION`, `INVALID_SOURCE_REL`, `INVALID_STATE`, `INVALID_TOOL_INPUT`, `INVALID_TRANSITION`, `INVALID_VALUE`, `INVALID_VERIFY_COMMAND`, `INVALID_VERIFY_INPUT`, `INVALID_WORKSPACE` |
| `INVESTIGATION_` | 3 | Investigation and discovery: invalid config, input, or options. | `INVESTIGATION_INVALID_CONFIG`, `INVESTIGATION_INVALID_INPUT`, `INVESTIGATION_INVALID_OPTIONS` |
| `JOURNAL_` | 20 | Internal journal: malformed, not committed, checkpoint or snapshot missing/untrusted, legal-hold, ack or source conflicts, exhausted capacity/sequence, or locked by another writer. | `JOURNAL_ACK_CONFLICT`, `JOURNAL_ANCHOR_UNAVAILABLE`, `JOURNAL_CAPACITY`, `JOURNAL_CHECKPOINT_MISSING`, `JOURNAL_CHECKPOINT_UNTRUSTED`, `JOURNAL_INTERNAL`, `JOURNAL_LEGAL_HOLD_CONFLICT`, `JOURNAL_LEGAL_HOLD_EXISTS`, `JOURNAL_LEGAL_HOLD_NOT_FOUND`, `JOURNAL_MALFORMED`, `JOURNAL_NOT_COMMITTED`, `JOURNAL_NOT_FOUND`, `JOURNAL_RECOVERY_CONFLICT`, `JOURNAL_RECOVERY_REQUIRED`, `JOURNAL_SEQUENCE_EXHAUSTED`, `JOURNAL_SIEM_TOO_LARGE`, `JOURNAL_SNAPSHOT_MISMATCH`, `JOURNAL_SNAPSHOT_REF_INVALID`, `JOURNAL_SOURCE_CONFLICT`, `JOURNAL_SOURCE_UNCONFIRMED` |
| `LEARNING_` | 2 | Codes emitted by this domain. | `LEARNING_NOT_FOUND`, `LEARNING_TRANSITION_REFUSED` |
| `LEGACY_` | 2 | Legacy records: malformed or not found when read or migrated. | `LEGACY_MALFORMED`, `LEGACY_NOT_FOUND` |
| `LIFECYCLE_` | 1 | Codes emitted by this domain. | `LIFECYCLE_INVALID_INPUT` |
| `MALFORMED_` | 1 | Codes emitted by this domain. | `MALFORMED_JSON` |
| `MCP_` | 2 | Codes emitted by this domain. | `MCP_PIN_NOT_EXACT`, `MCP_USAGE_LOG_MALFORMED` |
| `MERGE_STEP_` | 9 | Plan merge step: invalid, missing, or dirty branch/source/verify command, integration already checked out, review approval pending, or task not in the plan; also locked by another runner. | `MERGE_STEP_INTEGRATION_CHECKED_OUT`, `MERGE_STEP_INVALID_BRANCH`, `MERGE_STEP_INVALID_VERIFY_COMMAND`, `MERGE_STEP_NO_SOURCE_BRANCH`, `MERGE_STEP_NO_VERIFY_COMMAND`, `MERGE_STEP_REQUIRES_REVIEW_APPROVED`, `MERGE_STEP_SOURCE_BRANCH_NOT_FOUND`, `MERGE_STEP_SOURCE_DIRTY`, `MERGE_STEP_TASK_NOT_IN_PLAN` |
| `METHODOLOGY_` | 2 | Methodology gate: blocked, or requires the applicable methodology assessment/metadata. | `METHODOLOGY_BLOCKED`, `METHODOLOGY_REQUIRED` |
| `MIGRATION_` | 11 | Migration to owned/formal records: binding drift, invalid lineage, non-pristine task, required approval or methodology, invalid or unknown plan membership, or scope outside the spec. | `MIGRATION_APPROVAL_REQUIRED`, `MIGRATION_BINDING_DRIFT`, `MIGRATION_COMMITTED_RACE`, `MIGRATION_DATA_INCONSISTENT`, `MIGRATION_DATA_MALFORMED`, `MIGRATION_METHODOLOGY_REQUIRED`, `MIGRATION_OWNED_TASK_UNSUPPORTED`, `MIGRATION_PLAN_MEMBERSHIP`, `MIGRATION_PLAN_MEMBERSHIP_UNKNOWN`, `MIGRATION_SCOPE_OUTSIDE_SPEC`, `MIGRATION_TASK_DRIFT` |
| `NATIVE_` | 1 | Codes emitted by this domain. | `NATIVE_UNSAFE_LITERAL` |
| `NOT_` | 2 | Generic absence: not found, or not a git repository. | `NOT_A_GIT_REPO`, `NOT_FOUND` |
| `NOTE_` | 1 | Codes emitted by this domain. | `NOTE_MALFORMED` |
| `OPENCODE_` | 1 | Codes emitted by this domain. | `OPENCODE_USAGE_LOG_MALFORMED` |
| `OTROS_` | 4 | Codes emitted by this domain. | `CONFLICT`, `EADDRINUSE`, `INTERNAL`, `MALFORMED` |
| `OUTCOME_` | 2 | Outcomes: malformed or invalid data. | `OUTCOME_DATA_MALFORMED`, `OUTCOME_INVALID` |
| `OUTSIDE_` | 1 | Codes emitted by this domain. | `OUTSIDE_ROOT` |
| `OWNED_` | 7 | Owned records (approval, design, outcome, plan, session, spec, task, workspace): missing, malformed, not committed in the journal, or source changed after the ownership proof; plan records may also conflict. | `OWNED_DESIGN_MALFORMED`, `OWNED_OUTCOME_MALFORMED`, `OWNED_PLAN_CONFLICT`, `OWNED_PLAN_MALFORMED`, `OWNED_PLAN_SOURCE_CHANGED`, `OWNED_SPEC_MALFORMED`, `OWNED_TASK_REPAIR_UNSUPPORTED` |
| `OWNER_` | 1 | Codes emitted by this domain. | `OWNER_DECISION_REQUIRED` |
| `PATH_` | 2 | Paths: collision or overlap between destinations. | `PATH_COLLISION`, `PATH_OVERLAP` |
| `PERSONAL_TELEMETRY_` | 2 | Codes emitted by this domain. | `PERSONAL_TELEMETRY_OFF`, `PERSONAL_TELEMETRY_SIGNING_UNIMPLEMENTED` |
| `PILOT_` | 2 | Pilot telemetry: malformed artifact or too large. | `PILOT_TELEMETRY_MALFORMED`, `PILOT_TELEMETRY_TOO_LARGE` |
| `PIN_` | 1 | Codes emitted by this domain. | `PIN_REQUIRED` |
| `PLAN_` | 11 | Plans: not found, not terminal, malformed, in conflict, missing or unreadable governance, invalid membership, or locked/malformed run. | `PLAN_CONFLICT`, `PLAN_DOC_NOT_FOUND`, `PLAN_GOVERNANCE_MISSING`, `PLAN_GOVERNANCE_UNREADABLE`, `PLAN_MALFORMED`, `PLAN_MEMBERSHIP_INVALID`, `PLAN_MIRROR_CLEANUP_FAILED`, `PLAN_MIRROR_REFRESH_FAILED`, `PLAN_NOT_FOUND`, `PLAN_NOT_TERMINAL`, `PLAN_RUN_MALFORMED` |
| `POLICY_` | 3 | Policy/hooks: invalid, malformed, not found, or locked by another writer. | `POLICY_INVALID`, `POLICY_MALFORMED`, `POLICY_NOT_FOUND` |
| `PROFILE_` | 1 | Codes emitted by this domain. | `PROFILE_MALFORMED` |
| `PROGRAMMED_` | 1 | Codes emitted by this domain. | `PROGRAMMED_STATE_WRITE_FAILED` |
| `PROJECT_` | 2 | Project: not a directory or not found. | `PROJECT_NOT_DIR`, `PROJECT_NOT_FOUND` |
| `PROPOSAL_` | 1 | Codes emitted by this domain. | `PROPOSAL_ALREADY_REVIEWED` |
| `PROVENANCE_PACKET_` | 1 | Codes emitted by this domain. | `PROVENANCE_PACKET_MALFORMED` |
| `READ_` | 1 | Codes emitted by this domain. | `READ_FAILED` |
| `REMOTE_` | 1 | Codes emitted by this domain. | `REMOTE_CATALOG_UNSUPPORTED` |
| `RESEARCH_` | 1 | Codes emitted by this domain. | `RESEARCH_INVALID_RECORD` |
| `RESERVED_` | 1 | Codes emitted by this domain. | `RESERVED_PATH` |
| `RESOURCE_` | 4 | Catalog resources: integrity mismatch, restore conflict, unpinned, or version unavailable. | `RESOURCE_INTEGRITY_MISMATCH`, `RESOURCE_RESTORE_CONFLICT`, `RESOURCE_UNPINNED`, `RESOURCE_VERSION_UNAVAILABLE` |
| `RESTORE_` | 6 | Restore from a bundle: bundle missing or not a directory, manifest missing or malformed, or invalid entry. | `RESTORE_BUNDLE_MISSING`, `RESTORE_BUNDLE_NOT_DIR`, `RESTORE_CONFLICT`, `RESTORE_ENTRY_INVALID`, `RESTORE_MANIFEST_MALFORMED`, `RESTORE_MANIFEST_MISSING` |
| `REVISION_` | 1 | Codes emitted by this domain. | `REVISION_MISMATCH` |
| `RISK_` | 5 | Risk holds: not held, expired, malformed, or locked; credential not separate from the risk channel. | `RISK_HOLD_CREDENTIAL_NOT_SEPARATE`, `RISK_HOLD_EXPIRED`, `RISK_HOLD_MALFORMED`, `RISK_HOLD_NOT_FOUND`, `RISK_HOLD_NOT_HELD` |
| `RULE_` | 5 | Rules: already exists, malformed meta, not found, or revision/status conflict. | `RULE_ALREADY_EXISTS`, `RULE_META_MALFORMED`, `RULE_NOT_FOUND`, `RULE_REVISION_CONFLICT`, `RULE_STATUS_CONFLICT` |
| `SAVEPOINT_` | 1 | Codes emitted by this domain. | `SAVEPOINT_MALFORMED` |
| `SCOPE_` | 1 | Codes emitted by this domain. | `SCOPE_DENIED` |
| `SESSION_` | 5 | Sessions: action denied, malformed, not found, or locked; session or token limits exhausted. | `SESSION_ACTION_DENIED`, `SESSION_LIMIT_EXHAUSTED`, `SESSION_MALFORMED`, `SESSION_NOT_FOUND`, `SESSION_TOKEN_BUDGET_EXHAUSTED` |
| `SKILLS_` | 2 | Codes emitted by this domain. | `SKILLS_INDEX_MALFORMED`, `SKILLS_ROOTS_MALFORMED` |
| `SPEC_` | 2 | Specifications: malformed data, or the structured form is required. | `SPEC_DATA_MALFORMED`, `SPEC_STRUCTURED_REQUIRED` |
| `STALL_` | 1 | Codes emitted by this domain. | `STALL_GATE_BLOCKED` |
| `STRUCTURE_` | 1 | Codes emitted by this domain. | `STRUCTURE_MALFORMED` |
| `SYMLINK_` | 1 | Codes emitted by this domain. | `SYMLINK_REJECTED` |
| `TASK_` | 3 | Tasks: conflict, malformed, not found, or locked by another writer. | `TASK_CONFLICT`, `TASK_MALFORMED`, `TASK_NOT_FOUND` |
| `TEMPLATE_` | 4 | Templates: malformed, missing, too large, or with unresolved placeholders. | `TEMPLATE_MALFORMED`, `TEMPLATE_MISSING`, `TEMPLATE_TOO_LARGE`, `TEMPLATE_UNRESOLVED` |
| `TOOL_` | 6 | Codes emitted by this domain. | `TOOL_ENTRY_NOT_FOUND`, `TOOL_ENTRY_REJECTED`, `TOOL_ENTRY_TOO_LARGE`, `TOOL_EXISTS`, `TOOL_LIMIT`, `TOOL_NOT_FOUND` |
| `TOOLS_` | 1 | Codes emitted by this domain. | `TOOLS_STORE_MALFORMED` |
| `UNKNOWN_` | 2 | Unknown key or host in a closed structure. | `UNKNOWN_HOST`, `UNKNOWN_KEY` |
| `UNRESOLVED_` | 1 | Codes emitted by this domain. | `UNRESOLVED_PLACEHOLDER` |
| `USER_CONFIG_` | 3 | User configuration: disabled, invalid, or malformed. | `USER_CONFIG_DISABLED`, `USER_CONFIG_INVALID`, `USER_CONFIG_MALFORMED` |
| `VANTADB_` | 15 | External VantaDB backend: missing/untrusted binary or malformed config, download/extract/spawn/RPC failure, hash mismatch, process exit, invalid protocol or version, or unsupported platform. | `VANTADB_BINARY_MISSING`, `VANTADB_BINARY_UNTRUSTED`, `VANTADB_CONFIG_MALFORMED`, `VANTADB_DOWNLOAD_FAILED`, `VANTADB_EXTRACT_FAILED`, `VANTADB_HASH_MISMATCH`, `VANTADB_INVALID_INPUT`, `VANTADB_INVALID_VERSION`, `VANTADB_NOT_CONFIGURED`, `VANTADB_PROCESS_EXIT`, `VANTADB_PROTOCOL`, `VANTADB_RPC_ERROR`, `VANTADB_SPAWN_FAILED`, `VANTADB_TIMEOUT`, `VANTADB_UNSUPPORTED_PLATFORM` |
| `VERIFY_` | 12 | Command verification: not approved or not found, execution rejected/failed, pin changed or missing, rejected cwd, malformed store/run, exceeded limit, or locked store. | `VERIFY_BULK_REQUIRES_ALL`, `VERIFY_COMMAND_LIMIT`, `VERIFY_COMMAND_NOT_APPROVED`, `VERIFY_COMMAND_NOT_FOUND`, `VERIFY_CWD_REJECTED`, `VERIFY_EXEC_FAILED`, `VERIFY_EXEC_PIN_CHANGED`, `VERIFY_EXEC_PIN_MISSING`, `VERIFY_EXEC_REJECTED`, `VERIFY_RUN_MALFORMED`, `VERIFY_RUN_NOT_JOURNALED`, `VERIFY_STORE_MALFORMED` |
| `VERSION_` | 1 | Codes emitted by this domain. | `VERSION_INVALID` |
| `VIEW_` | 1 | Codes emitted by this domain. | `VIEW_WORKER_EXIT` |
| `WORKFLOW_STEP_` | 1 | Codes emitted by this domain. | `WORKFLOW_STEP_AMBIGUOUS` |
| `WORKSPACE_` | 4 | Workspaces: not found, not a file, malformed, in conflict, stale, or missing its catalog. | `WORKSPACE_CONFLICT`, `WORKSPACE_NOT_FILE`, `WORKSPACE_NOT_FOUND`, `WORKSPACE_STALE` |
| `WORKTREE_` | 5 | Git worktrees: blocked, already exists, is the main worktree, malformed registry, too large, or locked. | `WORKTREE_BLOCKED`, `WORKTREE_EXISTS`, `WORKTREE_MAIN`, `WORKTREE_REGISTRY_MALFORMED`, `WORKTREE_TOO_LARGE` |
| `WRITE_` | 4 | Writes: failed (retryable), in conflict, disabled, or write pin failed. | `WRITE_CONFLICT`, `WRITE_DISABLED`, `WRITE_FAILED`, `WRITE_PIN_FAILED` |

## Retryable codes

Only `RETRYABLE_CODES` in `src/core/error-codes.mjs` declares retryability. Emitted today: `REVISION_MISMATCH`, `WRITE_FAILED`. Declared but not emitted: `CAS_MISMATCH`, `STATE_CONFLICT`, `JOURNAL_BUSY`, `LOCKED`, `ETIMEDOUT`, `EBUSY`, `EAGAIN` (errno values are Node noise). Everything else is a final semantic rejection.

## Operation-descriptor error codes

MCP descriptors (`src/core/operations.mjs`) derive their `{code, retryable}` table from `src/core/error-codes.mjs`; every advertised code exists as a live code:

| Set | n | Codes |
|---|---|---|
| Base (all operations) | 12 | `INVALID_ARGS`, `INVALID_VALUE`, `INVALID_STATE`, `MALFORMED`, `MALFORMED_JSON`, `NOT_FOUND`, `TASK_NOT_FOUND`, `TASK_MALFORMED`, `CATALOG_UNKNOWN_KIND`, `METHODOLOGY_REQUIRED`, `METHODOLOGY_BLOCKED`, `UNKNOWN_KEY` |
| Local write | 8 | `REVISION_MISMATCH`, `WRITE_FAILED`, `TASK_CONFLICT`, `INVALID_TRANSITION`, `INVALID_EVIDENCE`, `OWNED_TASK_REPAIR_UNSUPPORTED`, `VERIFY_COMMAND_NOT_FOUND`, `VERIFY_COMMAND_NOT_APPROVED` |

## Structured error fields

`toErrorPayload` returns `{code, message, retryable}` and adds structured fields when the error carries them: `expectedRevision`/`actualRevision` (`REVISION_MISMATCH`), `line`/`column`/`position` (`MALFORMED_JSON`), `issues`/`result`/`planKey`/`memberKey`/`decisionRef`/`blocking`/`details`. CLI writes `{error:{...}}` on stderr; MCP returns `{error:{...}}` in `content[0].text` and in `structuredContent`.

## Exit-code classes (proposal)

The implemented error path maps only `INVALID_ARGS` to `2` and every other failure to `1`. The wider classes (3 policy, 4 not found, 5 conflict, 6 integrity, 7 external) are a proposal, not implemented contract; `task gate` keeps `0/2/3`.
