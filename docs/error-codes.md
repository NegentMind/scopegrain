# Códigos de error y exit codes

> Estado: inventario **generado** desde `src/` (2026-12-31). El `code` (por ejemplo `JOURNAL_MALFORMED`) es el contrato fino y estable; el exit code es la clase grosera que consumen los scripts.

## Hoy (comportamiento real)

- `0` éxito.
- `2` error de uso: **solo** `INVALID_ARGS` (`src/cli.mjs`).
- `1` cualquier otro fallo.
- `task gate` añade en su ruta de éxito: `0` allow, `2` deny, `3` require-gate, `1` error (fail-closed). No participa de la tabla siguiente.
- En la ruta de éxito un comando puede fijar `io.exitCode` (`verify run --fail-on-error`, `journal verify|verify-anchor|verify-telemetry --fail-on-error`, `plan merge-step --apply`).

## Inventario de códigos vivos

Extraído de los literales `err('CODE', ...)` de `src/`: **345 códigos distintos** en **2898 sitios**. Un código listado aquí está vivo en el código; si un código deja de emitirse, el test de paridad `tests/cli-mcp-wave-errors.test.mjs` obliga a regenerar este documento.

| Familia | n | Significado | Códigos |
|---|---|---|---|
| `ACCEPT_` | 3 | Aceptación de tarea bloqueada por checklist abierto, evidencia o revisión pendientes. | `ACCEPT_CHECKLIST_OPEN`, `ACCEPT_REQUIRES_EVIDENCE`, `ACCEPT_REQUIRES_REVIEW` |
| `APPROVAL_` | 6 | Aprobaciones: objetivo obsoleto o divergente, registro ausente o malformado, reloj regresivo o recurso bloqueado por otro escritor. | `APPROVAL_CLOCK_REGRESSION`, `APPROVAL_INVALID`, `APPROVAL_MALFORMED`, `APPROVAL_NOT_FOUND`, `APPROVAL_OPEN_QUESTIONS`, `APPROVAL_STALE_TARGET` |
| `ARCHIVE_` | 6 | Códigos emitidos por este dominio. | `ARCHIVE_BACKUP_FAILED`, `ARCHIVE_CONFLICT`, `ARCHIVE_INTEGRITY`, `ARCHIVE_MALFORMED`, `ARCHIVE_NOT_FOUND`, `ARCHIVE_SOURCE_CHANGED` |
| `ARTIFACT_` | 4 | Artefactos: documento o registro no encontrado, malformado o con deriva respecto a su fuente. | `ARTIFACT_DOC_NOT_FOUND`, `ARTIFACT_DRIFT`, `ARTIFACT_MALFORMED`, `ARTIFACT_NOT_FOUND` |
| `BACKLOG_` | 1 | Códigos emitidos por este dominio. | `BACKLOG_CREATION_FROZEN` |
| `BACKUP_` | 6 | Copias de seguridad: artefacto malformado o alterado, clave o destinatario inválidos, capacidad superada o destino solapado, alteración detectada. | `BACKUP_ARTIFACT_MALFORMED`, `BACKUP_CAPACITY`, `BACKUP_DESTINATION_OVERLAP`, `BACKUP_KEY_INVALID`, `BACKUP_RECIPIENT_MISMATCH`, `BACKUP_TAMPERED` |
| `BRAIN_` | 9 | Backend de memoria Brain/VantaDB: respuesta inválida, conflicto o incertidumbre remota/local, secreto bloqueado al salir y sincronización bloqueada. | `BRAIN_BACKEND_ERROR`, `BRAIN_INVALID_INPUT`, `BRAIN_INVALID_RESPONSE`, `BRAIN_LOCAL_ACK_UNCERTAIN`, `BRAIN_REMOTE_CONFLICT`, `BRAIN_REMOTE_UNCERTAIN`, `BRAIN_RESPONSE_TOO_LARGE`, `BRAIN_SECRET_EGRESS_BLOCKED`, `BRAIN_SYNC_LOCKED` |
| `BUDGET_` | 4 | Presupuesto: cupo agotado, libro malformado, configuración inválida o auto-elevación rechazada. | `BUDGET_CONFIG_INVALID`, `BUDGET_EXHAUSTED`, `BUDGET_LEDGER_MALFORMED`, `BUDGET_SELF_ELEVATION` |
| `BUNDLE_` | 1 | Códigos emitidos por este dominio. | `BUNDLE_TOO_LARGE` |
| `CAPTURE_` | 2 | Capturas (registros owned): ausente, malformada, no confirmada, cambiada en origen o supersesión en conflicto. | `CAPTURE_MALFORMED`, `CAPTURE_SUPERSESSION_CONFLICT` |
| `CATALOG_` | 10 | Catálogo de recursos: manifiesto o fichero ausente, malformado o inválido, duplicado, dependencia ausente o identificador/tipo desconocido. | `CATALOG_DESCRIPTION_MISMATCH`, `CATALOG_DUPLICATE`, `CATALOG_INVALID`, `CATALOG_INVALID_FILE`, `CATALOG_MALFORMED`, `CATALOG_MISSING_DEP`, `CATALOG_MISSING_FILE`, `CATALOG_UNKNOWN_BUNDLE`, `CATALOG_UNKNOWN_ID`, `CATALOG_UNKNOWN_KIND` |
| `CLASSIFICATION_` | 1 | Códigos emitidos por este dominio. | `CLASSIFICATION_DOWNGRADE` |
| `CLOSE_` | 1 | Códigos emitidos por este dominio. | `CLOSE_CONTRACT_BLOCKED` |
| `CONFIG_` | 3 | Configuración del proyecto: no es un fichero, no encontrada o versión no soportada. | `CONFIG_NOT_FILE`, `CONFIG_NOT_FOUND`, `CONFIG_VERSION` |
| `CONTEXT_` | 1 | Códigos emitidos por este dominio. | `CONTEXT_TOO_LARGE` |
| `DATA_` | 1 | Códigos emitidos por este dominio. | `DATA_NOT_FILE` |
| `DISPOSITION_` | 1 | Códigos emitidos por este dominio. | `DISPOSITION_BLOCKS` |
| `DOCUMENT_` | 1 | Códigos emitidos por este dominio. | `DOCUMENT_TOO_LARGE` |
| `ECC_` | 8 | Códigos emitidos por este dominio. | `ECC_CATALOG_INVALID`, `ECC_FILE_MALFORMED`, `ECC_FILE_TOO_LARGE`, `ECC_FRONTMATTER_MALFORMED`, `ECC_INVALID_PARAM`, `ECC_MOUNTED_PATH_INVALID`, `ECC_SNAPSHOT_TOO_LARGE`, `ECC_SOURCE_INVALID` |
| `EVAL_` | 1 | Códigos emitidos por este dominio. | `EVAL_MALFORMED` |
| `FILE_` | 1 | Códigos emitidos por este dominio. | `FILE_ANCESTOR` |
| `GATE_` | 1 | Decisiones de gate y su registro: malformado o bloqueado por otro escritor. | `GATE_DECISIONS_MALFORMED` |
| `GIT_` | 3 | Git externo: fallo, repositorio/binario no encontrado o tiempo agotado. | `GIT_FAILED`, `GIT_NOT_FOUND`, `GIT_TIMEOUT` |
| `GLOBAL_STATE_` | 5 | Códigos emitidos por este dominio. | `GLOBAL_STATE_CONFLICT`, `GLOBAL_STATE_DIVERGED`, `GLOBAL_STATE_MALFORMED`, `GLOBAL_STATE_NOT_CONFIGURED`, `GLOBAL_STATE_ROOT_INVALID` |
| `GOAL_` | 1 | Registro de goals de sesión: truncado o bloqueado por otra operación. | `GOAL_LOG_TRUNCATED` |
| `HASH_` | 1 | Códigos emitidos por este dominio. | `HASH_MISMATCH` |
| `HOST_` | 1 | Códigos emitidos por este dominio. | `HOST_NOT_SELECTED` |
| `I18N_ANCHOR_` | 2 | Códigos emitidos por este dominio. | `I18N_ANCHOR_MALFORMED`, `I18N_ANCHOR_ORPHAN` |
| `INIT_` | 1 | Códigos emitidos por este dominio. | `INIT_CONFLICT` |
| `INIT_SESSION_` | 5 | Sesión interactiva de init: incompleta, inválida o malformada, obsoleta, en conflicto o con pregunta desconocida. | `INIT_SESSION_CONFLICT`, `INIT_SESSION_INCOMPLETE`, `INIT_SESSION_INVALID`, `INIT_SESSION_STALE`, `INIT_SESSION_UNKNOWN_QUESTION` |
| `INPUT_` | 2 | Entrada leída de un fichero: no encontrada o demasiado grande. | `INPUT_NOT_FOUND`, `INPUT_TOO_LARGE` |
| `INTEGRITY_KEY_` | 4 | Clave de integridad del journal: ausente, malformada, no coincidente o rotación inválida. | `INTEGRITY_KEY_MALFORMED`, `INTEGRITY_KEY_MISMATCH`, `INTEGRITY_KEY_NOT_FOUND`, `INTEGRITY_KEY_ROTATION_INVALID` |
| `INTERACTIVE_` | 1 | Códigos emitidos por este dominio. | `INTERACTIVE_REQUIRED` |
| `INVALID_` | 46 | Entrada, argumentos u opciones rechazados por forma o valor antes de ejecutar; incluye INVALID_ARGS, el único con exit 2 hoy en la ruta de error. | `INVALID_ACTION`, `INVALID_ADAPTER_INPUT`, `INVALID_ANSWERS`, `INVALID_ARGS`, `INVALID_ARTIFACT`, `INVALID_BODY`, `INVALID_BUDGET_INPUT`, `INVALID_CAPTURE_INPUT`, `INVALID_EVIDENCE`, `INVALID_EVIDENCE_FILE`, `INVALID_FIELD`, `INVALID_HOST`, `INVALID_HOSTS`, `INVALID_ID`, `INVALID_JOURNAL_INPUT`, `INVALID_JSON`, `INVALID_JSON_VALUE`, `INVALID_KIND`, `INVALID_LEARNING_GATE`, `INVALID_LOCALE`, `INVALID_METHODOLOGY`, `INVALID_METHODOLOGY_MODE`, `INVALID_MIGRATION_INPUT`, `INVALID_MODE`, `INVALID_NOTE_INPUT`, `INVALID_OP`, `INVALID_OPERATION_ID`, `INVALID_PATH`, `INVALID_PATHS`, `INVALID_PILOT_TELEMETRY_INPUT`, `INVALID_PLAN`, `INVALID_PROFILE`, `INVALID_PROJECT`, `INVALID_QUERY`, `INVALID_RECORD_ID`, `INVALID_SAVEPOINT_INPUT`, `INVALID_SCENARIO_REFS`, `INVALID_SESSION`, `INVALID_SOURCE_REL`, `INVALID_STATE`, `INVALID_TOOL_INPUT`, `INVALID_TRANSITION`, `INVALID_VALUE`, `INVALID_VERIFY_COMMAND`, `INVALID_VERIFY_INPUT`, `INVALID_WORKSPACE` |
| `INVESTIGATION_` | 3 | Investigación y descubrimiento: configuración, entrada u opciones inválidas. | `INVESTIGATION_INVALID_CONFIG`, `INVESTIGATION_INVALID_INPUT`, `INVESTIGATION_INVALID_OPTIONS` |
| `JOURNAL_` | 20 | Journal interno: malformado, no confirmado, checkpoint o snapshot ausente/no confiable, legal hold, ack o fuente en conflicto, capacidad o secuencia agotadas, o bloqueo por otro escritor. | `JOURNAL_ACK_CONFLICT`, `JOURNAL_ANCHOR_UNAVAILABLE`, `JOURNAL_CAPACITY`, `JOURNAL_CHECKPOINT_MISSING`, `JOURNAL_CHECKPOINT_UNTRUSTED`, `JOURNAL_INTERNAL`, `JOURNAL_LEGAL_HOLD_CONFLICT`, `JOURNAL_LEGAL_HOLD_EXISTS`, `JOURNAL_LEGAL_HOLD_NOT_FOUND`, `JOURNAL_MALFORMED`, `JOURNAL_NOT_COMMITTED`, `JOURNAL_NOT_FOUND`, `JOURNAL_RECOVERY_CONFLICT`, `JOURNAL_RECOVERY_REQUIRED`, `JOURNAL_SEQUENCE_EXHAUSTED`, `JOURNAL_SIEM_TOO_LARGE`, `JOURNAL_SNAPSHOT_MISMATCH`, `JOURNAL_SNAPSHOT_REF_INVALID`, `JOURNAL_SOURCE_CONFLICT`, `JOURNAL_SOURCE_UNCONFIRMED` |
| `LEARNING_` | 2 | Códigos emitidos por este dominio. | `LEARNING_NOT_FOUND`, `LEARNING_TRANSITION_REFUSED` |
| `LEGACY_` | 2 | Registros legacy: malformados o no encontrados al leerlos o migrarlos. | `LEGACY_MALFORMED`, `LEGACY_NOT_FOUND` |
| `LIFECYCLE_` | 1 | Códigos emitidos por este dominio. | `LIFECYCLE_INVALID_INPUT` |
| `MALFORMED_` | 1 | Códigos emitidos por este dominio. | `MALFORMED_JSON` |
| `MCP_` | 2 | Códigos emitidos por este dominio. | `MCP_PIN_NOT_EXACT`, `MCP_USAGE_LOG_MALFORMED` |
| `MERGE_STEP_` | 9 | Paso de merge de un plan: rama, fuente o verificación inválidas, ausentes o sucias, integración ya checked out, revisión pendiente o tarea fuera del plan; también bloqueado por otro ejecutor. | `MERGE_STEP_INTEGRATION_CHECKED_OUT`, `MERGE_STEP_INVALID_BRANCH`, `MERGE_STEP_INVALID_VERIFY_COMMAND`, `MERGE_STEP_NO_SOURCE_BRANCH`, `MERGE_STEP_NO_VERIFY_COMMAND`, `MERGE_STEP_REQUIRES_REVIEW_APPROVED`, `MERGE_STEP_SOURCE_BRANCH_NOT_FOUND`, `MERGE_STEP_SOURCE_DIRTY`, `MERGE_STEP_TASK_NOT_IN_PLAN` |
| `METHODOLOGY_` | 2 | Gate de metodología: bloqueado o requiere la evaluación/metadatos de metodología aplicables. | `METHODOLOGY_BLOCKED`, `METHODOLOGY_REQUIRED` |
| `MIGRATION_` | 11 | Migración a registros owned/formales: deriva de binding, linaje inválido, tarea no pristina, aprobación o metodología requeridas, pertenencia al plan inválida o desconocida, o alcance fuera de la spec. | `MIGRATION_APPROVAL_REQUIRED`, `MIGRATION_BINDING_DRIFT`, `MIGRATION_COMMITTED_RACE`, `MIGRATION_DATA_INCONSISTENT`, `MIGRATION_DATA_MALFORMED`, `MIGRATION_METHODOLOGY_REQUIRED`, `MIGRATION_OWNED_TASK_UNSUPPORTED`, `MIGRATION_PLAN_MEMBERSHIP`, `MIGRATION_PLAN_MEMBERSHIP_UNKNOWN`, `MIGRATION_SCOPE_OUTSIDE_SPEC`, `MIGRATION_TASK_DRIFT` |
| `NATIVE_` | 1 | Códigos emitidos por este dominio. | `NATIVE_UNSAFE_LITERAL` |
| `NOT_` | 2 | Ausencia genérica: no encontrado o no es un repositorio git. | `NOT_A_GIT_REPO`, `NOT_FOUND` |
| `NOTE_` | 1 | Códigos emitidos por este dominio. | `NOTE_MALFORMED` |
| `OPENCODE_` | 1 | Códigos emitidos por este dominio. | `OPENCODE_USAGE_LOG_MALFORMED` |
| `OTROS_` | 4 | Códigos emitidos por este dominio. | `CONFLICT`, `EADDRINUSE`, `INTERNAL`, `MALFORMED` |
| `OUTCOME_` | 2 | Outcomes/evaluaciones: datos malformados o inválidos. | `OUTCOME_DATA_MALFORMED`, `OUTCOME_INVALID` |
| `OUTSIDE_` | 1 | Códigos emitidos por este dominio. | `OUTSIDE_ROOT` |
| `OWNED_` | 7 | Registros owned (approval, design, outcome, plan, session, spec, task, workspace): ausente, malformado, no confirmado en el journal o fuente cambiada tras la prueba de propiedad; los de plan también pueden entrar en conflicto. | `OWNED_DESIGN_MALFORMED`, `OWNED_OUTCOME_MALFORMED`, `OWNED_PLAN_CONFLICT`, `OWNED_PLAN_MALFORMED`, `OWNED_PLAN_SOURCE_CHANGED`, `OWNED_SPEC_MALFORMED`, `OWNED_TASK_REPAIR_UNSUPPORTED` |
| `OWNER_` | 1 | Códigos emitidos por este dominio. | `OWNER_DECISION_REQUIRED` |
| `PATH_` | 2 | Rutas: colisión o solape entre destinos. | `PATH_COLLISION`, `PATH_OVERLAP` |
| `PERSONAL_TELEMETRY_` | 2 | Códigos emitidos por este dominio. | `PERSONAL_TELEMETRY_OFF`, `PERSONAL_TELEMETRY_SIGNING_UNIMPLEMENTED` |
| `PILOT_` | 2 | Telemetría piloto: artefacto malformado o demasiado grande. | `PILOT_TELEMETRY_MALFORMED`, `PILOT_TELEMETRY_TOO_LARGE` |
| `PIN_` | 1 | Códigos emitidos por este dominio. | `PIN_REQUIRED` |
| `PLAN_` | 11 | Planes: no encontrado, no terminal, malformado, en conflicto, gobernanza ausente o ilegible, pertenencia inválida, o ejecución bloqueada/malformada. | `PLAN_CONFLICT`, `PLAN_DOC_NOT_FOUND`, `PLAN_GOVERNANCE_MISSING`, `PLAN_GOVERNANCE_UNREADABLE`, `PLAN_MALFORMED`, `PLAN_MEMBERSHIP_INVALID`, `PLAN_MIRROR_CLEANUP_FAILED`, `PLAN_MIRROR_REFRESH_FAILED`, `PLAN_NOT_FOUND`, `PLAN_NOT_TERMINAL`, `PLAN_RUN_MALFORMED` |
| `POLICY_` | 3 | Política/hooks: inválida, malformada, no encontrada o bloqueada por otro escritor. | `POLICY_INVALID`, `POLICY_MALFORMED`, `POLICY_NOT_FOUND` |
| `PROFILE_` | 1 | Códigos emitidos por este dominio. | `PROFILE_MALFORMED` |
| `PROGRAMMED_` | 1 | Códigos emitidos por este dominio. | `PROGRAMMED_STATE_WRITE_FAILED` |
| `PROJECT_` | 2 | Proyecto: no es un directorio o no encontrado. | `PROJECT_NOT_DIR`, `PROJECT_NOT_FOUND` |
| `PROPOSAL_` | 1 | Códigos emitidos por este dominio. | `PROPOSAL_ALREADY_REVIEWED` |
| `PROVENANCE_PACKET_` | 1 | Códigos emitidos por este dominio. | `PROVENANCE_PACKET_MALFORMED` |
| `READ_` | 1 | Códigos emitidos por este dominio. | `READ_FAILED` |
| `REMOTE_` | 1 | Códigos emitidos por este dominio. | `REMOTE_CATALOG_UNSUPPORTED` |
| `RESEARCH_` | 1 | Códigos emitidos por este dominio. | `RESEARCH_INVALID_RECORD` |
| `RESERVED_` | 1 | Códigos emitidos por este dominio. | `RESERVED_PATH` |
| `RESOURCE_` | 4 | Recursos del catálogo: integridad no coincidente, restauración en conflicto, sin pin fijado o versión no disponible. | `RESOURCE_INTEGRITY_MISMATCH`, `RESOURCE_RESTORE_CONFLICT`, `RESOURCE_UNPINNED`, `RESOURCE_VERSION_UNAVAILABLE` |
| `RESTORE_` | 6 | Restauración desde bundle: bundle ausente o no directorio, manifiesto ausente o malformado, o entrada inválida. | `RESTORE_BUNDLE_MISSING`, `RESTORE_BUNDLE_NOT_DIR`, `RESTORE_CONFLICT`, `RESTORE_ENTRY_INVALID`, `RESTORE_MANIFEST_MALFORMED`, `RESTORE_MANIFEST_MISSING` |
| `REVISION_` | 1 | Códigos emitidos por este dominio. | `REVISION_MISMATCH` |
| `RISK_` | 5 | Risk holds: no mantenido, expirado, malformado o bloqueado; credencial no separada del canal de riesgo. | `RISK_HOLD_CREDENTIAL_NOT_SEPARATE`, `RISK_HOLD_EXPIRED`, `RISK_HOLD_MALFORMED`, `RISK_HOLD_NOT_FOUND`, `RISK_HOLD_NOT_HELD` |
| `RULE_` | 5 | Reglas: ya existe, meta malformada, no encontrada, o conflicto de revisión/estado. | `RULE_ALREADY_EXISTS`, `RULE_META_MALFORMED`, `RULE_NOT_FOUND`, `RULE_REVISION_CONFLICT`, `RULE_STATUS_CONFLICT` |
| `SAVEPOINT_` | 1 | Códigos emitidos por este dominio. | `SAVEPOINT_MALFORMED` |
| `SCOPE_` | 1 | Códigos emitidos por este dominio. | `SCOPE_DENIED` |
| `SESSION_` | 5 | Sesiones: acción denegada, malformada, no encontrada o bloqueada; límites de sesión o de tokens agotados. | `SESSION_ACTION_DENIED`, `SESSION_LIMIT_EXHAUSTED`, `SESSION_MALFORMED`, `SESSION_NOT_FOUND`, `SESSION_TOKEN_BUDGET_EXHAUSTED` |
| `SKILLS_` | 2 | Códigos emitidos por este dominio. | `SKILLS_INDEX_MALFORMED`, `SKILLS_ROOTS_MALFORMED` |
| `SPEC_` | 2 | Specifications: datos malformados o se requiere la forma estructurada. | `SPEC_DATA_MALFORMED`, `SPEC_STRUCTURED_REQUIRED` |
| `STALL_` | 1 | Códigos emitidos por este dominio. | `STALL_GATE_BLOCKED` |
| `STRUCTURE_` | 1 | Códigos emitidos por este dominio. | `STRUCTURE_MALFORMED` |
| `SYMLINK_` | 1 | Códigos emitidos por este dominio. | `SYMLINK_REJECTED` |
| `TASK_` | 3 | Tareas: conflicto, malformada, no encontrada o bloqueada por otro escritor. | `TASK_CONFLICT`, `TASK_MALFORMED`, `TASK_NOT_FOUND` |
| `TEMPLATE_` | 4 | Plantillas: malformadas, ausentes, demasiado grandes o con placeholders sin resolver. | `TEMPLATE_MALFORMED`, `TEMPLATE_MISSING`, `TEMPLATE_TOO_LARGE`, `TEMPLATE_UNRESOLVED` |
| `TOOL_` | 6 | Códigos emitidos por este dominio. | `TOOL_ENTRY_NOT_FOUND`, `TOOL_ENTRY_REJECTED`, `TOOL_ENTRY_TOO_LARGE`, `TOOL_EXISTS`, `TOOL_LIMIT`, `TOOL_NOT_FOUND` |
| `TOOLS_` | 1 | Códigos emitidos por este dominio. | `TOOLS_STORE_MALFORMED` |
| `UNKNOWN_` | 2 | Clave u host desconocido en una estructura cerrada. | `UNKNOWN_HOST`, `UNKNOWN_KEY` |
| `UNRESOLVED_` | 1 | Códigos emitidos por este dominio. | `UNRESOLVED_PLACEHOLDER` |
| `USER_CONFIG_` | 3 | Configuración de usuario: deshabilitada, inválida o malformada. | `USER_CONFIG_DISABLED`, `USER_CONFIG_INVALID`, `USER_CONFIG_MALFORMED` |
| `VANTADB_` | 15 | Backend VantaDB externo: binario o configuración malformada/ausente, descarga, extracción, spawn o RPC fallidos, hash no coincidente, proceso caído, protocolo o versión inválidos, o plataforma no soportada. | `VANTADB_BINARY_MISSING`, `VANTADB_BINARY_UNTRUSTED`, `VANTADB_CONFIG_MALFORMED`, `VANTADB_DOWNLOAD_FAILED`, `VANTADB_EXTRACT_FAILED`, `VANTADB_HASH_MISMATCH`, `VANTADB_INVALID_INPUT`, `VANTADB_INVALID_VERSION`, `VANTADB_NOT_CONFIGURED`, `VANTADB_PROCESS_EXIT`, `VANTADB_PROTOCOL`, `VANTADB_RPC_ERROR`, `VANTADB_SPAWN_FAILED`, `VANTADB_TIMEOUT`, `VANTADB_UNSUPPORTED_PLATFORM` |
| `VERIFY_` | 12 | Verificación de comandos: no aprobado o no encontrado, ejecución rechazada/fallida, pin cambiado o ausente, cwd rechazado, store o run malformados, límite superado o store bloqueado. | `VERIFY_BULK_REQUIRES_ALL`, `VERIFY_COMMAND_LIMIT`, `VERIFY_COMMAND_NOT_APPROVED`, `VERIFY_COMMAND_NOT_FOUND`, `VERIFY_CWD_REJECTED`, `VERIFY_EXEC_FAILED`, `VERIFY_EXEC_PIN_CHANGED`, `VERIFY_EXEC_PIN_MISSING`, `VERIFY_EXEC_REJECTED`, `VERIFY_RUN_MALFORMED`, `VERIFY_RUN_NOT_JOURNALED`, `VERIFY_STORE_MALFORMED` |
| `VERSION_` | 1 | Códigos emitidos por este dominio. | `VERSION_INVALID` |
| `VIEW_` | 1 | Códigos emitidos por este dominio. | `VIEW_WORKER_EXIT` |
| `WORKFLOW_STEP_` | 1 | Códigos emitidos por este dominio. | `WORKFLOW_STEP_AMBIGUOUS` |
| `WORKSPACE_` | 4 | Workspaces: no encontrado, no es un fichero, malformado, en conflicto, obsoleto o sin su catálogo. | `WORKSPACE_CONFLICT`, `WORKSPACE_NOT_FILE`, `WORKSPACE_NOT_FOUND`, `WORKSPACE_STALE` |
| `WORKTREE_` | 5 | Worktrees git: bloqueado, ya existe, es el worktree principal, registro malformado, demasiado grande o bloqueado por lock. | `WORKTREE_BLOCKED`, `WORKTREE_EXISTS`, `WORKTREE_MAIN`, `WORKTREE_REGISTRY_MALFORMED`, `WORKTREE_TOO_LARGE` |
| `WRITE_` | 4 | Escritura: fallida (reintentable), en conflicto, deshabilitada o con el pin de escritura fallido. | `WRITE_CONFLICT`, `WRITE_DISABLED`, `WRITE_FAILED`, `WRITE_PIN_FAILED` |

## Reintentables

Solo lo declara `RETRYABLE_CODES` en `src/core/error-codes.mjs`. Emitidos hoy: `REVISION_MISMATCH`, `WRITE_FAILED`. Declarados pero no emitidos: `CAS_MISMATCH`, `STATE_CONFLICT`, `JOURNAL_BUSY`, `LOCKED`, `ETIMEDOUT`, `EBUSY`, `EAGAIN` (los errno son ruido de Node). Todo lo demás es rechazo semántico final.

## Códigos anunciados por descriptors de operación

Los descriptores MCP (`src/core/operations.mjs`) derivan su tabla `{code, retryable}` de `src/core/error-codes.mjs`; todos los códigos anunciados existen como códigos vivos:

| Conjunto | n | Códigos |
|---|---|---|
| Base (todas las operaciones) | 12 | `INVALID_ARGS`, `INVALID_VALUE`, `INVALID_STATE`, `MALFORMED`, `MALFORMED_JSON`, `NOT_FOUND`, `TASK_NOT_FOUND`, `TASK_MALFORMED`, `CATALOG_UNKNOWN_KIND`, `METHODOLOGY_REQUIRED`, `METHODOLOGY_BLOCKED`, `UNKNOWN_KEY` |
| Escritura local | 8 | `REVISION_MISMATCH`, `WRITE_FAILED`, `TASK_CONFLICT`, `INVALID_TRANSITION`, `INVALID_EVIDENCE`, `OWNED_TASK_REPAIR_UNSUPPORTED`, `VERIFY_COMMAND_NOT_FOUND`, `VERIFY_COMMAND_NOT_APPROVED` |

## Campos estructurados del error

`toErrorPayload` devuelve `{code, message, retryable}` y añade campos estructurados cuando el error los lleva: `expectedRevision`/`actualRevision` (`REVISION_MISMATCH`), `line`/`column`/`position` (`MALFORMED_JSON`), `issues`/`result`/`planKey`/`memberKey`/`decisionRef`/`blocking`/`details`. CLI escribe `{error:{...}}` en stderr; MCP devuelve `{error:{...}}` en `content[0].text` y en `structuredContent`.

## Clases de exit code (propuesta)

La ruta de error implementada mapea solo `INVALID_ARGS` a `2` y cualquier otro fallo a `1`. Las clases ampliadas (3 política, 4 no encontrado, 5 conflicto, 6 integridad, 7 externo) son una propuesta, no contrato implementado; `task gate` conserva `0/2/3`.
