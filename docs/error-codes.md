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

## Propuesta: clases de exit code

Un código pertenece a una clase; la clase fija el exit code. Los códigos
están namespaced por dominio (`JOURNAL_`, `VANTADB_`, `VERIFY_`, `CATALOG_`,
`PLAN_`, `TASK_`, `APPROVAL_`, `WORKSPACE_`, `MIGRATION_`, ...).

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

## Estado

Solo `2` y `1` están implementados hoy. La tabla de clases de arriba es una
propuesta para revisar antes de fijarla como contrato público.
