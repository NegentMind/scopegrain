# Códigos de error y exit codes

> Estado: **propuesta por defecto**, pendiente de aprobación del owner. El
> contrato *actual* implementado está al final. El `code` (por ejemplo
> `JOURNAL_MALFORMED`) es el contrato fino y estable; el exit code es la
> clase grosera que consumen los scripts.

## Hoy (comportamiento real)

- `0` éxito.
- `2` error de uso: **solo** `INVALID_ARGS` (`src/cli.mjs`).
- `1` cualquier otro fallo.
- `task gate` (canal de gate para hooks de host) añade en su ruta de éxito:
  `0` allow, `2` deny, `3` require-gate, `1` error (fail-closed). Este
  contrato es propio del gate y no participa de la tabla siguiente.

- En la ruta de éxito, un comando puede fijar `io.exitCode` (`src/cli.mjs:630`): además de `task gate`, `verify run --fail-on-error` propaga el código hijo si es > 0 (o `1` en timeout, señal o assert fallido; `src/cli/verify.mjs:81-86`), `journal verify|verify-anchor|verify-telemetry --fail-on-error` sale con `1` si el resultado no es `ok` (`src/cli/journal.mjs:78,86,173`), y `plan merge-step --apply` sale con `1` si el paso se revierte o entra en conflicto (`src/cli/plan.mjs:77-80`). Esto no cambia el mapeo de la ruta de error.

## Inventario actual (descriptivo)

A 2026-12-12, sobre `src/` de este repo, hay **371 códigos de error distintos** que un error lanzado puede llevar como `code`: 284 aparecen como literal `err('CODE', ...)` (1.977 sitios) y 87 más se resuelven desde constantes o helpers que los lanzan (`err(CONSTANTE)`, ternarios, valores de `*_CODE`/`*_ERROR_CODES` exportados como `SECRET_INGEST_CODE`, `SANDBOX_ERROR_CODES` o `BACKEND_ROUTING_ERROR_CODES`, constantes locales, mapas `PROOF_CODES`/`SPEC` y campos `*Code` del almacén owned, y los códigos pasados a `acquireVerifiedLock`, `decodeUtf8Strict` cuando propaga, `readBytes`, `migrationError` y `retentionError`/`policyError`).

Familia = primer segmento antes del primer `_`, con siete prefijos compuestos como familia propia (`BACKEND_ROUTING_`, `SESSION_GOAL_`, `INIT_SESSION_`, `INTEGRITY_KEY_`, `MERGE_STEP_`, `PROVENANCE_PACKET_`, `SECRET_INGEST_`): **92 familias**, 50 con al menos dos códigos (327) y 42 de un solo código (lista tras la tabla). El significado de un código concreto se compone de su familia (esta tabla) y su sufijo (glosario siguiente).

> Nota 2026-12-17 (tarea 760): con la retirada de `src/runner`, las familias `BACKEND_ROUTING_`, `SANDBOX_` y `SESSION_GOAL_` (y sus códigos) ya no se emiten. Este inventario es un snapshot fechado del 2026-12-12; los totales vigentes se obtienen regenerándolo sobre `src/`.

**Reintentable.** Solo lo declara `RETRYABLE_CODES` en `src/core/errors.mjs`: de ese conjunto, `REVISION_MISMATCH` y `WRITE_FAILED` sí se emiten en este inventario (reintentables tras refrescar estado); `CAS_MISMATCH`, `STATE_CONFLICT`, `JOURNAL_BUSY`, `LOCKED`, `ETIMEDOUT`, `EBUSY` y `EAGAIN` están declarados pero no aparecen como `err('CODE')` en `src/` (los tres últimos son códigos errno de Node). Todo lo demás es abortivo (rechazo semántico final). Los descriptores de operaciones de `src/core/operations.mjs` también nombran `FORBIDDEN_PATH` y `APPROVAL_REQUIRED`, códigos de descriptor no emitidos vía `err()` en `src/`.

**Fuera del inventario.** Esto cuenta el `code` de un error *lanzado*. No cuenta los códigos de hallazgos que viajan en resultados (`issues` de metodología, `findings` de doctor/checklists/discovery/analyze/converge, warnings de scan, estados de verify-runs/review), ni los códigos HTTP de la API del visor (`WRITE_TOKEN_REQUIRED`, `WRITE_TOKEN_INVALID`, `MISDIRECTED_REQUEST`, documentados en `viewer.md`/`tutorial.md`), ni los fallbacks en campos de resultado (p. ej. `SPAWN_ERROR`). La subsección «Superficie separada» tras el glosario los documenta sin sumarlos a esta tabla: el conteo de lanzados (371) queda intacto.

| Familia | n | Significado | Códigos |
|---|---|---|---|
| `ACCEPT_` | 3 | Aceptación de tarea bloqueada por checklist abierto, evidencia o revisión pendientes. | `ACCEPT_CHECKLIST_OPEN`, `ACCEPT_REQUIRES_EVIDENCE`, `ACCEPT_REQUIRES_REVIEW` |
| `APPROVAL_` | 7 | Aprobaciones: objetivo obsoleto o divergente, registro ausente o malformado, reloj regresivo o recurso bloqueado por otro escritor. | `APPROVAL_CLOCK_REGRESSION`, `APPROVAL_INVALID`, `APPROVAL_LOCKED`, `APPROVAL_MALFORMED`, `APPROVAL_NOT_FOUND`, `APPROVAL_OPEN_QUESTIONS`, `APPROVAL_STALE_TARGET` |
| `ARTIFACT_` | 4 | Artefactos: documento o registro no encontrado, malformado o con deriva respecto a su fuente. | `ARTIFACT_DOC_NOT_FOUND`, `ARTIFACT_DRIFT`, `ARTIFACT_MALFORMED`, `ARTIFACT_NOT_FOUND` |
| `BACKEND_ROUTING_` | 3 | Enrutado al backend de ejecución: regla inválida, backend no disponible o proveedor no implementado. | `BACKEND_ROUTING_BACKEND_UNAVAILABLE`, `BACKEND_ROUTING_INVALID_RULE`, `BACKEND_ROUTING_PROVIDER_NOT_IMPLEMENTED` |
| `BACKUP_` | 6 | Copias de seguridad: artefacto malformado o alterado, clave o destinatario inválidos, capacidad superada o destino solapado, alteración detectada. | `BACKUP_ARTIFACT_MALFORMED`, `BACKUP_CAPACITY`, `BACKUP_DESTINATION_OVERLAP`, `BACKUP_KEY_INVALID`, `BACKUP_RECIPIENT_MISMATCH`, `BACKUP_TAMPERED` |
| `BRAIN_` | 9 | Backend de memoria Brain/VantaDB: respuesta inválida, conflicto o incertidumbre remota/local, secreto bloqueado al salir y sincronización bloqueada. | `BRAIN_BACKEND_ERROR`, `BRAIN_INVALID_INPUT`, `BRAIN_INVALID_RESPONSE`, `BRAIN_LOCAL_ACK_UNCERTAIN`, `BRAIN_REMOTE_CONFLICT`, `BRAIN_REMOTE_UNCERTAIN`, `BRAIN_RESPONSE_TOO_LARGE`, `BRAIN_SECRET_EGRESS_BLOCKED`, `BRAIN_SYNC_LOCKED` |
| `BUDGET_` | 4 | Presupuesto: cupo agotado, libro malformado, configuración inválida o auto-elevación rechazada. | `BUDGET_CONFIG_INVALID`, `BUDGET_EXHAUSTED`, `BUDGET_LEDGER_MALFORMED`, `BUDGET_SELF_ELEVATION` |
| `CAPTURE_` | 5 | Capturas (registros owned): ausente, malformada, no confirmada, cambiada en origen o supersesión en conflicto. | `CAPTURE_MALFORMED`, `CAPTURE_NOT_COMMITTED`, `CAPTURE_NOT_FOUND`, `CAPTURE_SOURCE_CHANGED`, `CAPTURE_SUPERSESSION_CONFLICT` |
| `CATALOG_` | 9 | Catálogo de recursos: manifiesto o fichero ausente, malformado o inválido, duplicado, dependencia ausente o identificador/tipo desconocido. | `CATALOG_DUPLICATE`, `CATALOG_INVALID`, `CATALOG_INVALID_FILE`, `CATALOG_MALFORMED`, `CATALOG_MISSING_DEP`, `CATALOG_MISSING_FILE`, `CATALOG_NOT_FOUND`, `CATALOG_UNKNOWN_ID`, `CATALOG_UNKNOWN_KIND` |
| `CONFIG_` | 3 | Configuración del proyecto: no es un fichero, no encontrada o versión no soportada. | `CONFIG_NOT_FILE`, `CONFIG_NOT_FOUND`, `CONFIG_VERSION` |
| `GATE_` | 2 | Decisiones de gate y su registro: malformado o bloqueado por otro escritor. | `GATE_DECISIONS_MALFORMED`, `GATE_DECISION_LOCKED` |
| `GIT_` | 3 | Git externo: fallo, repositorio/binario no encontrado o tiempo agotado. | `GIT_FAILED`, `GIT_NOT_FOUND`, `GIT_TIMEOUT` |
| `GOAL_` | 2 | Registro de goals de sesión: truncado o bloqueado por otra operación. | `GOAL_LOCKED`, `GOAL_LOG_TRUNCATED` |
| `INIT_SESSION_` | 6 | Sesión interactiva de init: incompleta, inválida o malformada, obsoleta, en conflicto o con pregunta desconocida. | `INIT_SESSION_CONFLICT`, `INIT_SESSION_INCOMPLETE`, `INIT_SESSION_INVALID`, `INIT_SESSION_MALFORMED`, `INIT_SESSION_STALE`, `INIT_SESSION_UNKNOWN_QUESTION` |
| `INPUT_` | 2 | Entrada leída de un fichero: no encontrada o demasiado grande. | `INPUT_NOT_FOUND`, `INPUT_TOO_LARGE` |
| `INTEGRITY_KEY_` | 4 | Clave de integridad del journal: ausente, malformada, no coincidente o rotación inválida. | `INTEGRITY_KEY_MALFORMED`, `INTEGRITY_KEY_MISMATCH`, `INTEGRITY_KEY_NOT_FOUND`, `INTEGRITY_KEY_ROTATION_INVALID` |
| `INVALID_` | 46 | Entrada, argumentos u opciones rechazados por forma o valor antes de ejecutar; incluye INVALID_ARGS, el único con exit 2 hoy en la ruta de error. | `INVALID_ACTION`, `INVALID_ADAPTER_INPUT`, `INVALID_ANSWERS`, `INVALID_ARGS`, `INVALID_ARTIFACT`, `INVALID_BODY`, `INVALID_BUDGET_INPUT`, `INVALID_CAPTURE_INPUT`, `INVALID_EVIDENCE`, `INVALID_HOST`, `INVALID_HOSTS`, `INVALID_ID`, `INVALID_JOURNAL_INPUT`, `INVALID_JSON_VALUE`, `INVALID_KIND`, `INVALID_LOCALE`, `INVALID_METHODOLOGY`, `INVALID_METHODOLOGY_MODE`, `INVALID_MIGRATION_INPUT`, `INVALID_MODE`, `INVALID_OP`, `INVALID_OWNED_APPROVAL_INPUT`, `INVALID_OWNED_DESIGN_INPUT`, `INVALID_OWNED_OUTCOME_INPUT`, `INVALID_OWNED_PLAN_INPUT`, `INVALID_OWNED_SESSION_INPUT`, `INVALID_OWNED_SPEC_INPUT`, `INVALID_OWNED_TASK_INPUT`, `INVALID_OWNED_WORKSPACE_INPUT`, `INVALID_PATH`, `INVALID_PATHS`, `INVALID_PILOT_TELEMETRY_INPUT`, `INVALID_PLAN`, `INVALID_PROFILE`, `INVALID_PROJECT`, `INVALID_PROPOSAL`, `INVALID_QUERY`, `INVALID_SAVEPOINT_INPUT`, `INVALID_SCENARIO_REFS`, `INVALID_SESSION`, `INVALID_STATE`, `INVALID_TRANSITION`, `INVALID_VALUE`, `INVALID_VERIFY_COMMAND`, `INVALID_VERIFY_INPUT`, `INVALID_WORKSPACE` |
| `INVESTIGATION_` | 3 | Investigación y descubrimiento: configuración, entrada u opciones inválidas. | `INVESTIGATION_INVALID_CONFIG`, `INVESTIGATION_INVALID_INPUT`, `INVESTIGATION_INVALID_OPTIONS` |
| `JOURNAL_` | 20 | Journal interno: malformado, no confirmado, checkpoint o snapshot ausente/no confiable, legal hold, ack o fuente en conflicto, capacidad o secuencia agotadas, o bloqueo por otro escritor. | `JOURNAL_ACK_CONFLICT`, `JOURNAL_ANCHOR_UNAVAILABLE`, `JOURNAL_CAPACITY`, `JOURNAL_CHECKPOINT_MISSING`, `JOURNAL_CHECKPOINT_UNTRUSTED`, `JOURNAL_INTERNAL`, `JOURNAL_LEGAL_HOLD_CONFLICT`, `JOURNAL_LEGAL_HOLD_EXISTS`, `JOURNAL_LEGAL_HOLD_NOT_FOUND`, `JOURNAL_LOCKED`, `JOURNAL_MALFORMED`, `JOURNAL_NOT_COMMITTED`, `JOURNAL_NOT_FOUND`, `JOURNAL_RECOVERY_CONFLICT`, `JOURNAL_RECOVERY_REQUIRED`, `JOURNAL_SEQUENCE_EXHAUSTED`, `JOURNAL_SNAPSHOT_MISMATCH`, `JOURNAL_SNAPSHOT_MISSING`, `JOURNAL_SOURCE_CONFLICT`, `JOURNAL_SOURCE_UNCONFIRMED` |
| `LEGACY_` | 2 | Registros legacy: malformados o no encontrados al leerlos o migrarlos. | `LEGACY_MALFORMED`, `LEGACY_NOT_FOUND` |
| `MALFORMED (genérico)` | 3 | Códigos genéricos sin dominio: documento, diff o JSON malformados. | `MALFORMED`, `MALFORMED_DIFF`, `MALFORMED_JSON` |
| `MERGE_STEP_` | 10 | Paso de merge de un plan: rama, fuente o verificación inválidas, ausentes o sucias, integración ya checked out, revisión pendiente o tarea fuera del plan; también bloqueado por otro ejecutor. | `MERGE_STEP_INTEGRATION_CHECKED_OUT`, `MERGE_STEP_INVALID_BRANCH`, `MERGE_STEP_INVALID_VERIFY_COMMAND`, `MERGE_STEP_LOCKED`, `MERGE_STEP_NO_SOURCE_BRANCH`, `MERGE_STEP_NO_VERIFY_COMMAND`, `MERGE_STEP_REQUIRES_REVIEW_APPROVED`, `MERGE_STEP_SOURCE_BRANCH_NOT_FOUND`, `MERGE_STEP_SOURCE_DIRTY`, `MERGE_STEP_TASK_NOT_IN_PLAN` |
| `METHODOLOGY_` | 2 | Gate de metodología: bloqueado o requiere la evaluación/metadatos de metodología aplicables. | `METHODOLOGY_BLOCKED`, `METHODOLOGY_REQUIRED` |
| `MIGRATION_` | 13 | Migración a registros owned/formales: deriva de binding, linaje inválido, tarea no pristina, aprobación o metodología requeridas, pertenencia al plan inválida o desconocida, o alcance fuera de la spec. | `MIGRATION_APPROVAL_REQUIRED`, `MIGRATION_BINDING_DRIFT`, `MIGRATION_COMMITTED_RACE`, `MIGRATION_DATA_INCONSISTENT`, `MIGRATION_DATA_MALFORMED`, `MIGRATION_LINEAGE_INVALID`, `MIGRATION_METHODOLOGY_REQUIRED`, `MIGRATION_OWNED_TASK_UNSUPPORTED`, `MIGRATION_PLAN_MEMBERSHIP`, `MIGRATION_PLAN_MEMBERSHIP_UNKNOWN`, `MIGRATION_SCOPE_OUTSIDE_SPEC`, `MIGRATION_TASK_DRIFT`, `MIGRATION_TASK_NOT_PRISTINE` |
| `NOT_` | 2 | Ausencia genérica: no encontrado o no es un repositorio git. | `NOT_A_GIT_REPO`, `NOT_FOUND` |
| `OUTCOME_` | 2 | Outcomes/evaluaciones: datos malformados o inválidos. | `OUTCOME_DATA_MALFORMED`, `OUTCOME_INVALID` |
| `OWNED_` | 33 | Registros owned (approval, design, outcome, plan, session, spec, task, workspace): ausente, malformado, no confirmado en el journal o fuente cambiada tras la prueba de propiedad; los de plan también pueden entrar en conflicto. | `OWNED_APPROVAL_MALFORMED`, `OWNED_APPROVAL_NOT_COMMITTED`, `OWNED_APPROVAL_NOT_FOUND`, `OWNED_APPROVAL_SOURCE_CHANGED`, `OWNED_DESIGN_MALFORMED`, `OWNED_DESIGN_NOT_COMMITTED`, `OWNED_DESIGN_NOT_FOUND`, `OWNED_DESIGN_SOURCE_CHANGED`, `OWNED_OUTCOME_MALFORMED`, `OWNED_OUTCOME_NOT_COMMITTED`, `OWNED_OUTCOME_NOT_FOUND`, `OWNED_OUTCOME_SOURCE_CHANGED`, `OWNED_PLAN_CONFLICT`, `OWNED_PLAN_MALFORMED`, `OWNED_PLAN_NOT_COMMITTED`, `OWNED_PLAN_NOT_FOUND`, `OWNED_PLAN_SOURCE_CHANGED`, `OWNED_SESSION_MALFORMED`, `OWNED_SESSION_NOT_COMMITTED`, `OWNED_SESSION_NOT_FOUND`, `OWNED_SESSION_SOURCE_CHANGED`, `OWNED_SPEC_MALFORMED`, `OWNED_SPEC_NOT_COMMITTED`, `OWNED_SPEC_NOT_FOUND`, `OWNED_SPEC_SOURCE_CHANGED`, `OWNED_TASK_MALFORMED`, `OWNED_TASK_NOT_COMMITTED`, `OWNED_TASK_NOT_FOUND`, `OWNED_TASK_SOURCE_CHANGED`, `OWNED_WORKSPACE_MALFORMED`, `OWNED_WORKSPACE_NOT_COMMITTED`, `OWNED_WORKSPACE_NOT_FOUND`, `OWNED_WORKSPACE_SOURCE_CHANGED` |
| `PATH_` | 2 | Rutas: colisión o solape entre destinos. | `PATH_COLLISION`, `PATH_OVERLAP` |
| `PILOT_` | 2 | Telemetría piloto: artefacto malformado o demasiado grande. | `PILOT_TELEMETRY_MALFORMED`, `PILOT_TELEMETRY_TOO_LARGE` |
| `PLAN_` | 10 | Planes: no encontrado, no terminal, malformado, en conflicto, gobernanza ausente o ilegible, pertenencia inválida, o ejecución bloqueada/malformada. | `PLAN_CONFLICT`, `PLAN_DOC_NOT_FOUND`, `PLAN_GOVERNANCE_MISSING`, `PLAN_GOVERNANCE_UNREADABLE`, `PLAN_MALFORMED`, `PLAN_MEMBERSHIP_INVALID`, `PLAN_NOT_FOUND`, `PLAN_NOT_TERMINAL`, `PLAN_RUN_LOCKED`, `PLAN_RUN_MALFORMED` |
| `POLICY_` | 4 | Política/hooks: inválida, malformada, no encontrada o bloqueada por otro escritor. | `POLICY_INVALID`, `POLICY_LOCKED`, `POLICY_MALFORMED`, `POLICY_NOT_FOUND` |
| `PROJECT_` | 2 | Proyecto: no es un directorio o no encontrado. | `PROJECT_NOT_DIR`, `PROJECT_NOT_FOUND` |
| `RESOURCE_` | 4 | Recursos del catálogo: integridad no coincidente, restauración en conflicto, sin pin fijado o versión no disponible. | `RESOURCE_INTEGRITY_MISMATCH`, `RESOURCE_RESTORE_CONFLICT`, `RESOURCE_UNPINNED`, `RESOURCE_VERSION_UNAVAILABLE` |
| `RESTORE_` | 5 | Restauración desde bundle: bundle ausente o no directorio, manifiesto ausente o malformado, o entrada inválida. | `RESTORE_BUNDLE_MISSING`, `RESTORE_BUNDLE_NOT_DIR`, `RESTORE_ENTRY_INVALID`, `RESTORE_MANIFEST_MALFORMED`, `RESTORE_MANIFEST_MISSING` |
| `RETENTION_` | 5 | Retención de telemetría: política inválida, esquema no soportado, node:sqlite no disponible, verificación del rollup fallida o backup ya existente. | `RETENTION_BACKUP_EXISTS`, `RETENTION_POLICY_INVALID`, `RETENTION_SCHEMA_UNSUPPORTED`, `RETENTION_SQLITE_UNAVAILABLE`, `RETENTION_VERIFY_FAILED` |
| `RISK_` | 6 | Risk holds: no mantenido, expirado, malformado o bloqueado; credencial no separada del canal de riesgo. | `RISK_HOLD_CREDENTIAL_NOT_SEPARATE`, `RISK_HOLD_EXPIRED`, `RISK_HOLD_LOCKED`, `RISK_HOLD_MALFORMED`, `RISK_HOLD_NOT_FOUND`, `RISK_HOLD_NOT_HELD` |
| `RULE_` | 5 | Reglas: ya existe, meta malformada, no encontrada, o conflicto de revisión/estado. | `RULE_ALREADY_EXISTS`, `RULE_META_MALFORMED`, `RULE_NOT_FOUND`, `RULE_REVISION_CONFLICT`, `RULE_STATUS_CONFLICT` |
| `SANDBOX_` | 8 | Sandbox local de ejecución: spec o job inválidos, workspace ausente o no directorio, handle ausente o duplicado, proveedor no implementado u operación no soportada. | `SANDBOX_HANDLE_EXISTS`, `SANDBOX_HANDLE_NOT_FOUND`, `SANDBOX_INVALID_JOB`, `SANDBOX_INVALID_SPEC`, `SANDBOX_OPERATION_NOT_SUPPORTED`, `SANDBOX_PROVIDER_NOT_IMPLEMENTED`, `SANDBOX_WORKSPACE_NOT_DIRECTORY`, `SANDBOX_WORKSPACE_NOT_FOUND` |
| `SESSION_` | 6 | Sesiones: acción denegada, malformada, no encontrada o bloqueada; límites de sesión o de tokens agotados. | `SESSION_ACTION_DENIED`, `SESSION_LIMIT_EXHAUSTED`, `SESSION_LOCKED`, `SESSION_MALFORMED`, `SESSION_NOT_FOUND`, `SESSION_TOKEN_BUDGET_EXHAUSTED` |
| `SESSION_GOAL_` | 4 | Goals de sesión del runner: goal o store inválidos, turno fuera de orden o store corrupto. | `SESSION_GOAL_INVALID_GOAL`, `SESSION_GOAL_INVALID_STORE`, `SESSION_GOAL_STORE_CORRUPT`, `SESSION_GOAL_TURN_OUT_OF_ORDER` |
| `SPEC_` | 2 | Specifications: datos malformados o se requiere la forma estructurada. | `SPEC_DATA_MALFORMED`, `SPEC_STRUCTURED_REQUIRED` |
| `TASK_` | 4 | Tareas: conflicto, malformada, no encontrada o bloqueada por otro escritor. | `TASK_CONFLICT`, `TASK_LOCKED`, `TASK_MALFORMED`, `TASK_NOT_FOUND` |
| `TEMPLATE_` | 4 | Plantillas: malformadas, ausentes, demasiado grandes o con placeholders sin resolver. | `TEMPLATE_MALFORMED`, `TEMPLATE_MISSING`, `TEMPLATE_TOO_LARGE`, `TEMPLATE_UNRESOLVED` |
| `UNKNOWN_` | 2 | Clave u host desconocido en una estructura cerrada. | `UNKNOWN_HOST`, `UNKNOWN_KEY` |
| `USER_CONFIG_` | 3 | Configuración de usuario: deshabilitada, inválida o malformada. | `USER_CONFIG_DISABLED`, `USER_CONFIG_INVALID`, `USER_CONFIG_MALFORMED` |
| `VANTADB_` | 15 | Backend VantaDB externo: binario o configuración malformada/ausente, descarga, extracción, spawn o RPC fallidos, hash no coincidente, proceso caído, protocolo o versión inválidos, o plataforma no soportada. | `VANTADB_BINARY_MISSING`, `VANTADB_BINARY_UNTRUSTED`, `VANTADB_CONFIG_MALFORMED`, `VANTADB_DOWNLOAD_FAILED`, `VANTADB_EXTRACT_FAILED`, `VANTADB_HASH_MISMATCH`, `VANTADB_INVALID_INPUT`, `VANTADB_INVALID_VERSION`, `VANTADB_NOT_CONFIGURED`, `VANTADB_PROCESS_EXIT`, `VANTADB_PROTOCOL`, `VANTADB_RPC_ERROR`, `VANTADB_SPAWN_FAILED`, `VANTADB_TIMEOUT`, `VANTADB_UNSUPPORTED_PLATFORM` |
| `VERIFY_` | 12 | Verificación de comandos: no aprobado o no encontrado, ejecución rechazada/fallida, pin cambiado o ausente, cwd rechazado, store o run malformados, límite superado o store bloqueado. | `VERIFY_BULK_REQUIRES_ALL`, `VERIFY_COMMAND_LIMIT`, `VERIFY_COMMAND_NOT_APPROVED`, `VERIFY_COMMAND_NOT_FOUND`, `VERIFY_CWD_REJECTED`, `VERIFY_EXEC_FAILED`, `VERIFY_EXEC_PIN_CHANGED`, `VERIFY_EXEC_PIN_MISSING`, `VERIFY_EXEC_REJECTED`, `VERIFY_LOCKED`, `VERIFY_RUN_MALFORMED`, `VERIFY_STORE_MALFORMED` |
| `WORKSPACE_` | 6 | Workspaces: no encontrado, no es un fichero, malformado, en conflicto, obsoleto o sin su catálogo. | `WORKSPACE_CATALOG_MISSING`, `WORKSPACE_CONFLICT`, `WORKSPACE_MALFORMED`, `WORKSPACE_NOT_FILE`, `WORKSPACE_NOT_FOUND`, `WORKSPACE_STALE` |
| `WORKTREE_` | 6 | Worktrees git: bloqueado, ya existe, es el worktree principal, registro malformado, demasiado grande o bloqueado por lock. | `WORKTREE_BLOCKED`, `WORKTREE_EXISTS`, `WORKTREE_LOCKED`, `WORKTREE_MAIN`, `WORKTREE_REGISTRY_MALFORMED`, `WORKTREE_TOO_LARGE` |
| `WRITE_` | 4 | Escritura: fallida (reintentable), en conflicto, deshabilitada o con el pin de escritura fallido. | `WRITE_CONFLICT`, `WRITE_DISABLED`, `WRITE_FAILED`, `WRITE_PIN_FAILED` |

**Familias de un solo código (42).** Cada código significa lo que nombran su dominio y el sufijo del glosario siguiente; `REVISION_MISMATCH` es además reintentable: `BUNDLE_TOO_LARGE`, `CHECKLIST_LOCKED`, `CLOSE_CONTRACT_BLOCKED`, `CONFLICT`, `CONTEXT_TOO_LARGE`, `DECISIONS_MALFORMED`, `DISPOSITION_BLOCKS`, `DIST_LOCKED`, `DOCUMENT_TOO_LARGE`, `EADDRINUSE`, `EVAL_MALFORMED`, `FILE_ANCESTOR`, `HASH_MISMATCH`, `HOST_NOT_SELECTED`, `INIT_CONFLICT`, `INTERACTIVE_REQUIRED`, `INTERNAL`, `LIFECYCLE_INVALID_INPUT`, `MANAGED_MALFORMED`, `NATIVE_UNSAFE_LITERAL`, `OUTSIDE_ROOT`, `OWNER_DECISION_REQUIRED`, `PIN_REQUIRED`, `POINTER_MALFORMED`, `PROFILE_MALFORMED`, `PROPOSAL_ALREADY_REVIEWED`, `PROVENANCE_PACKET_MALFORMED`, `READ_FAILED`, `REMOTE_CATALOG_UNSUPPORTED`, `RESEARCH_INVALID_RECORD`, `RESERVED_PATH`, `REVISION_MISMATCH`, `SAVEPOINT_MALFORMED`, `SCOPE_DENIED`, `SECRET_INGEST_BLOCKED`, `STALL_GATE_BLOCKED`, `STRUCTURE_MALFORMED`, `SYMLINK_REJECTED`, `UNRESOLVED_PLACEHOLDER`, `VERSION_INVALID`, `VIEW_WORKER_EXIT`, `WORKFLOW_RUN_LOCKED`.

Glosario de sufijos frecuentes:

| Sufijo / patrón | Significado |
|---|---|
| `*_MALFORMED` | Lo almacenado o leído en bytes no cumple la forma esperada (JSON, esquema, UTF-8). |
| `*_NOT_FOUND`, `*_MISSING` | El registro, fichero o clave referenciado no existe. |
| `*_CONFLICT`, `*_MISMATCH`, `*_CHANGED`, `*_STALE`, `*_DRIFT` | El estado actual difiere del esperado (revisión, digest, fuente o destino). |
| `*_LOCKED` | Otro escritor o proceso mantiene el bloqueo del recurso. |
| `INVALID_*`, `*_INVALID_INPUT` | La entrada del llamante se rechaza antes de ejecutar. |
| `*_NOT_COMMITTED` | El registro existe, pero su operación de propiedad no está confirmada en el journal. |
| `*_TOO_LARGE`, `*_EXHAUSTED`, `*_CAPACITY` | Se supera un límite de tamaño, presupuesto o capacidad. |
| `*_BLOCKED`, `*_DENIED`, `*_REQUIRED` | Una política, un gate o el owner impiden continuar hasta aportar lo requerido. |
| `*_FAILED`, `*_ERROR`, `*_EXIT`, `*_UNAVAILABLE`, `*_UNSUPPORTED` | Fallo de ejecución, lectura/escritura o proceso externo, o capacidad no disponible/no soportada. |

### Superficie separada: códigos de diagnóstico, resultado y API

Estos códigos **no** se lanzan vía `err()` como error principal (salvo los internos capturados, abajo) y **no suman** al inventario lanzado de arriba: el conteo de 371 sigue siendo el de errores lanzados, sin cambios. Viajan en campos `code` de los resultados JSON (`issues`, `findings`, `warnings`, estados), en objetos `error` de integraciones, en respuestas HTTP del visor o en fallbacks al propagar un error capturado. Contrastado sobre `src/` a 2026-12-12: **113 códigos vivos** en esta superficie separada, más **1 default muerto** declarado al final. Ninguno pertenece al inventario lanzado; un código que aparece en dos grupos se cuenta una sola vez. De estos, 56 son literales `code:` en objetos de resultado; el resto viaja por los helpers locales `issue`/`finding`/`warn`/`push`, por argumentos internos capturados, por fallbacks o por `sendError`. Quedan fuera a propósito: los errno de Node que el código solo compara sin emitirlos (p. ej. `EEXIST`, `ENOENT`, `EINVAL`, `ENOTDIR`, `EPERM`, `EPIPE`) y los códigos ya citados en el párrafo de reintentables de arriba.

| Grupo portador | n | Cuándo aparece | Códigos |
|---|---|---|---|
| Issues de metodología | 22 | Comprobaciones previas de transición y cierre: aprobación ausente, denegada, obsoleta o con el alcance cambiado; contrato de cierre sin verificación, sin resultado válido o sin revisión independiente; binding formal o de resultado ausente o divergente; escenario sin cobertura; dependencia de plan abierta; intención de solo lectura; escalada de investigación; autorización o comprensión insuficientes; incertidumbre sin resolver; riesgo desconocido; bloqueo de spec incompleto. | `APPROVAL_NOT_APPROVED`, `APPROVAL_SCOPE_CHANGED`, `APPROVAL_STALE`, `AUTHORIZATION_DECLINED`, `AUTHORIZATION_MISSING`, `CLOSE_CONTRACT_INDEPENDENT_REVIEW_REQUIRED`, `CLOSE_CONTRACT_OUTCOME_INVALID`, `CLOSE_CONTRACT_OUTCOME_REQUIRED`, `CLOSE_CONTRACT_VERIFICATION_REQUIRED`, `FORMAL_BINDING_MISMATCH`, `OUTCOME_BINDING_MISMATCH`, `OUTCOME_REQUIRED`, `PLAN_DEPENDENCY_OPEN`, `PLAN_SCENARIO_GAP`, `READ_ONLY_INTENT`, `RESEARCH_ESCALATION_REQUIRED`, `RISK_UNKNOWN`, `SCENARIO_COVERAGE_MISMATCH`, `SCOPE_OUTSIDE_SPEC`, `SPEC_LOCK_INCOMPLETE`, `UNCERTAINTY_UNRESOLVED`, `UNDERSTANDING_INSUFFICIENT` |
| Findings de analyze/converge y checklists | 17 | Análisis de cobertura tarea-spec-diseño-plan (spec, diseño o plan ausentes, escenarios o requisitos sin cubrir, referencias colgantes, preguntas abiertas, alcance ausente o inseguro, tarea abierta, pasos pendientes, verificación ausente) y estado de los checklists de la tarea (ítem fallido, abierto o checklist malformado). | `CHECKLIST_FAIL`, `CHECKLIST_MALFORMED`, `CHECKLIST_OPEN`, `DESIGN_MISSING`, `NO_FORMAL_PAIR`, `OPEN_QUESTIONS`, `PLAN_MISSING`, `REF_DANGLING`, `REQUIREMENT_UNCOVERED`, `SCENARIO_UNCOVERED`, `SCOPE_ABSENT`, `SCOPE_PATH_UNSAFE`, `SCOPE_SYMLINK`, `SPEC_MISSING`, `STEPS_PENDING`, `TASK_OPEN`, `VERIFICATION_ABSENT` |
| Validación de planes | 11 | Grafo y waves de un plan candidato: ciclo de dependencias, tarea duplicada (por clave o por id), wave duplicada o incoherente, plan vacío, tarea o dependencia malformadas, clave de plan no coincidente, auto-dependencia o dependencia desconocida. `PLAN_DEPENDENCY_OPEN` (grupo anterior) comparte esta superficie y no se repite. | `DEPENDENCY_CYCLE`, `DUPLICATE_TASK_ID`, `DUPLICATE_TASK_KEY`, `DUPLICATE_WAVE`, `EMPTY_PLAN`, `MALFORMED_DEPENDENCY`, `MALFORMED_TASK`, `PLAN_KEY_MISMATCH`, `SELF_DEPENDENCY`, `UNKNOWN_DEPENDENCY`, `WAVE_INCOHERENT` |
| Discovery y scan | 19 | Inspección de proyecto (gestor de paquetes desconocido, contradictorio o sin confirmar; manifiesto ilegible, demasiado grande, malformado o inválido; directorio ilegible; stack, tests, CI o señales de host ausentes; escaneo truncado o con profundidad parcial) y warnings acotados del escaneo estructural (presupuesto alcanzado, profundidad superada, directorio ilegible, fichero ilegible, lista de warnings truncada). | `CONTRADICTORY_PM`, `DIR_UNREADABLE`, `INVALID_MANIFEST`, `INVESTIGATION_NO_CI`, `INVESTIGATION_NO_HOST_SIGNALS`, `INVESTIGATION_NO_TEST_FRAMEWORK`, `INVESTIGATION_UNKNOWN_STACK`, `MANIFEST_MALFORMED`, `MANIFEST_TOO_LARGE`, `MANIFEST_UNREADABLE`, `PACKAGE_MANAGER_UNCONFIRMED`, `SCAN_BUDGET`, `SCAN_DEPTH`, `SCAN_DIR_UNREADABLE`, `SCAN_PARTIAL_DEPTH`, `SCAN_READ`, `SCAN_TRUNCATED`, `SCAN_WARNINGS`, `UNKNOWN_PACKAGE_MANAGER` |
| Estados de verify-runs y revisión | 12 | Campos `state`/`code`/`ok` de la inspección de bindings de evidencia y de independencia de revisión: run no referenciado, no confirmado, con hash o evento no coincidentes, binding divergente o vinculado; revisión ausente, en modo inválido, dispensada por el owner, del mismo contexto, con contextos legacy sin registrar o con contextos registrados distintos. | `REVIEW_ABSENT`, `REVIEW_CONTEXTS_REGISTERED`, `REVIEW_CONTEXTS_UNREGISTERED`, `REVIEW_MODE_INVALID`, `REVIEW_SAME_CONTEXT`, `REVIEW_WAIVED`, `VERIFY_RUN_BINDING_ABSENT`, `VERIFY_RUN_BINDING_MISMATCH`, `VERIFY_RUN_BOUND`, `VERIFY_RUN_EVENT_MISMATCH`, `VERIFY_RUN_HASH_MISMATCH`, `VERIFY_RUN_UNCOMMITTED` |
| Outcomes, lifecycle y backup | 7 | Resultado de outcomes sin workspace, sin journal, sin transición terminal o con duración inválida; issues de lifecycle/backup cuando una fuente se omite o una entrada de backup queda excluida. | `BACKUP_ENTRY_EXCLUDED`, `BACKUP_SOURCE_SKIPPED`, `LIFECYCLE_SOURCE_SKIPPED`, `OUTCOME_INVALID_DURATION`, `OUTCOME_NO_JOURNAL`, `OUTCOME_NO_TERMINAL_TRANSITION`, `OUTCOME_NO_WORKSPACE` |
| Descriptores de operación | 4 | Tabla `{code, retryable}` de `operationErrors` en `src/core/operations.mjs`. No se emiten vía `err()`; `REVISION_MISMATCH` y `WRITE_FAILED` de la misma tabla sí pertenecen al inventario lanzado y no se repiten aquí. | `APPROVAL_REQUIRED`, `CAS_MISMATCH`, `FORBIDDEN_PATH`, `STATE_CONFLICT` |
| Fallbacks de resultado y externo reconocido | 9 | Valor por defecto cuando un error capturado no trae `code` (error de spawn sin código, captura no probada al leerla, escritura en journal fallida al registrar un verify-run, workspace unavailable al obtener la grant, run inválido al inspeccionar el binding, sondeo de VantaDB fallido, conflicto remoto al verificar la lectura de vuelta) y el genérico `ERROR` de los objetos de error de worker/distribución. `VANTADB_NOT_FOUND` no lo emite este repo: se reconoce en la respuesta remota (con reintentable falso) para tratarla como ausencia. | `CAPTURE_UNPROVED`, `ERROR`, `JOURNAL_WRITE_FAILED`, `SPAWN_ERROR`, `VANTADB_NOT_FOUND` (reconocido, no emitido), `VANTADB_PROBE_FAILED`, `VANTADB_REMOTE_CONFLICT`, `VERIFY_RUN_INVALID`, `WORKSPACE_UNAVAILABLE` |
| Internos capturados | 5 | Códigos pasados a `decodeUtf8Strict` o al validador de waves declaradas: se lanzan dentro del helper y el llamante los captura en el acto, convirtiéndolos en un hallazgo de doctor, un warning de scan (`SCAN_DECODE` pasa a `SCAN_READ`), una lista de malformados o el issue `WAVE_INCOHERENT`. Nunca llegan como error principal. | `INVALID_UTF8`, `OWNERSHIP_MALFORMED`, `PLAN_INVALID_WAVE`, `SCAN_DECODE`, `WORKLOG_MALFORMED` |
| API del visor y consultas | 6 | Respuestas HTTP del visor (método no permitido en rutas estáticas o de API, URI demasiado larga; token de escritura ausente o inválido y petición mal dirigida ya documentados en `viewer.md`/`tutorial.md`, con el mismo código de petición mal dirigida en el endpoint MCP) y código de error de la capa de consultas del visor cuando un nombre no es un id válido. | `MALFORMED_NAME`, `METHOD_NOT_ALLOWED` (405), `MISDIRECTED_REQUEST` (421), `URI_TOO_LONG` (414), `WRITE_TOKEN_INVALID` (403), `WRITE_TOKEN_REQUIRED` (403) |
| Aviso de CLI | 1 | Aviso JSON por stderr cuando un fichero de entrada resuelve fuera de la raíz del proyecto. | `INPUT_OUTSIDE_PROJECT` |

**Default muerto declarado (no se borra aquí).** `RECORD_OWNERSHIP_MALFORMED` es el valor por defecto del código de `validateRecordOwnership` cuando el llamante no pasa uno explícito. Todos los llamantes actuales pasan un código propio (el de captura, el malformado del almacén owned correspondiente o el código malformed de la superficie llamante), así que el default es inalcanzable hoy: se reporta como código muerto, no como superficie viva, y su eliminación queda fuera de esta tarea.

## Propuesta: clases de exit code

Un código pertenece a una clase; la clase fija el exit code. Los códigos
están namespaced por dominio (`JOURNAL_`, `VANTADB_`, `VERIFY_`, `CATALOG_`,
`PLAN_`, `TASK_`, `APPROVAL_`, `WORKSPACE_`, `MIGRATION_`, `BACKEND_ROUTING_`,
`SANDBOX_`, `SESSION_GOAL_`, `BRAIN_`, `OWNED_`, `INIT_SESSION_`, ...).

| Exit | Clase | Ejemplos representativos |
|---|---|---|
| 0 | éxito | — |
| 1 | fallo interno o desconocido | `INTERNAL`, `READ_FAILED`, `WRITE_FAILED`, `VIEW_WORKER_EXIT` |
| 2 | uso / entrada inválida | `INVALID_ARGS`, `INVALID_*`, `MALFORMED_JSON`, `CONFIG_*`, `*_INVALID_INPUT` |
| 3 | denegado por política o gate | `METHODOLOGY_BLOCKED`, `METHODOLOGY_REQUIRED`, `SESSION_ACTION_DENIED`, `SCOPE_DENIED`, `WRITE_DISABLED`, `APPROVAL_*`, `OWNER_DECISION_REQUIRED`, `DISPOSITION_BLOCKS` |
| 4 | no encontrado | `*_NOT_FOUND`, `NOT_FOUND`, `ARTIFACT_DOC_NOT_FOUND` |
| 5 | conflicto o estado obsoleto | `CONFLICT`, `*_CONFLICT`, `REVISION_MISMATCH`, `*_STALE`, `*_MISMATCH`, `TASK_CONFLICT`, `WORKSPACE_CONFLICT` |
| 6 | integridad / malformado | `*_MALFORMED`, `HASH_MISMATCH`, `*_INTEGRITY_*`, `RESOURCE_INTEGRITY_MISMATCH` |
| 7 | entorno / externo | `VANTADB_*`, `VERIFY_EXEC_*`, `EADDRINUSE` |

## Reglas

- Un código nuevo debe asignarse a una clase; el default es `1` (desconocido),
  nunca `0`.
- Cambiar el exit code de un código existente es un cambio incompatible:
  requiere nota en `CHANGELOG.md` y bump de versión.
- `task gate` conserva su contrato `0/2/3` y no participa de esta tabla.
- La fuente autoritativa de códigos es el código (`err('CODE', ...)`), no
  esta tabla: si divergen, el código manda y esta tabla se corrige.
- El inventario por familia es descriptivo y lleva su fecha de conteo: un
  código nuevo debe entrar en su familia del inventario (y en una clase de
  arriba) en el mismo cambio que lo emite.

## Estado

En la ruta de error solo `2` (`INVALID_ARGS`) y `1` (cualquier otro fallo)
están implementados como mapeo directo; las excepciones `io.exitCode` de la
ruta de éxito están listadas en «Hoy». La tabla de clases de arriba es una
propuesta para revisar antes de fijarla como contrato público, y el
inventario no la convierte en implementada.
