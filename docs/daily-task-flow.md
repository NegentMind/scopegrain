# Recorrido diario de una tarea

> Verificado end-to-end el 2026-12-20 sobre un proyecto desechable: `PLAN → ACT → VERIFY → EVALUATE → REVIEW → ACCEPT → CLOSE` (revisión 6).

## Preparar el proyecto (una vez)

```powershell
scopegrain init --project . --defaults --install-hooks --apply
scopegrain workspace init --project . --apply   # owned records, savepoints y journal
scopegrain doctor --project .
```

## Crear la tarea

```powershell
scopegrain task create --project . --input task.json --apply
```

`task.json` lleva título, contrato, `authorContext`, scope y la evaluación `methodology`. En organic-sdd la evaluación light exige **`evidence` no vacío** (`INVALID_METHODOLOGY` si falta) y una ruta `preferredRoute` (`auto` basta). Las rutas de `--input` se resuelven contra el directorio de trabajo: usa rutas absolutas o ejecuta desde la raíz del proyecto.

## Avanzar por el ciclo

```powershell
scopegrain task transition --project . <id> ACT --revision 0 --apply
scopegrain task transition --project . <id> VERIFY --revision 1 --evidence evidence.json --apply
scopegrain task transition --project . <id> EVALUATE --revision 2 --apply
scopegrain task transition --project . <id> REVIEW --revision 3 --apply
scopegrain task transition --project . <id> ACCEPT --revision 4 --evidence review.json --apply
scopegrain task transition --project . <id> CLOSE --revision 5 --apply
```

- `--revision` es la revisión actual de la tarea (`task show`): una transición fallida **no** la avanza.
- Si ACT responde `UNCERTAINTY_UNRESOLVED`, reevalúa la metodología: `scopegrain task reassess --input <methodology.json> --apply`.
- Si ACT responde `PLAN_DEPENDENCY_OPEN`, la tarea pertenece a un plan con miembros abiertos: consulta `plan next` o la razón en `plan status`.

## El formato de `--evidence` (fricción real)

La bandera se llama siempre `--evidence`, incluso en ACCEPT, y el fichero debe envolver el contenido **por clave**:

```json
{ "verification": { "checks": [ { "command": "node --test", "cwd": ".", "status": "pass", "evidence": "…" } ] } }
```

```json
{ "review": { "schemaVersion": 1, "mode": "fresh", "reviewer": "…",
  "authorContext": "…", "reviewerContext": "…", "verdict": "approve" } }
```

Un `{"checks": …}` suelto falla con `INVALID_EVIDENCE: evidence file may only contain verification/review`. No existe `--review` como bandera (`INVALID_ARGS`). `review.authorContext` debe coincidir con el autor almacenado de la tarea.

## Hallazgos de usabilidad registrados (f1-tasks, 2026-12-20)

1. **`--evidence` sin `--review` y con envoltura obligatoria** (este documento lo cubre; falta enlazarlo desde la referencia CLI).
2. Metodología light exige `evidence` no vacío al crear: el error es claro, pero el camino rápido no lo anticipa.
3. `--input` relativo se resuelve contra el cwd, no contra `--project`: confunde con `INPUT_OUTSIDE_PROJECT`/no encontrado.
4. Tras una transición fallida, la revisión no cambia: hay que releerla (`task show`) en vez de asumir incremento.

Los cuatro quedan documentados aquí; el 1 se enlaza desde `docs/cli-reference.md` y el 2-4 son candidatos a mejora de mensajes de error.
