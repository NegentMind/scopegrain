# Recorrido diario de una tarea

> Ejercitado de punta a punta el 2026-12-20 sobre un proyecto desechable:
> `PLAN → ACT → VERIFY → EVALUATE → REVIEW → ACCEPT → CLOSE` (6 transiciones
> aplicadas, revisión final 6). Las suites existentes cubren las aristas del
> ciclo; este documento fija el camino canónico.

## Preparar el proyecto (una vez)

```powershell
scopegrain init --project . --defaults --install-hooks --apply
scopegrain workspace init --project . --apply
scopegrain doctor --project .
```

`workspace init` escribe el descriptor de enrolamiento del workspace (ids y
áreas). Es **opcional para el flujo ligero**; los savepoints y las operaciones
de journal son comandos aparte que sí requieren ese enrolamiento.

## Crear la tarea

```powershell
scopegrain task create --project . --input task.json --apply
```

`task.json` lleva título, contrato, `authorContext`, scope y la evaluación
`methodology`. En organic-sdd, cualquier evaluación aportada exige
**`evidence` no vacío** (`INVALID_METHODOLOGY` si falta). `preferredRoute` es
opcional: si se omite se normaliza a `auto`. Las rutas de `--input` se
resuelven contra el directorio de trabajo, no contra `--project`.

## Avanzar por el ciclo

```powershell
scopegrain task transition --project . <id> ACT --revision 0 --apply
scopegrain task transition --project . <id> VERIFY --revision 1 --evidence evidence.json --apply
scopegrain task transition --project . <id> EVALUATE --revision 2 --apply
scopegrain task transition --project . <id> REVIEW --revision 3 --apply
scopegrain task transition --project . <id> ACCEPT --revision 4 --evidence review.json --apply
scopegrain task transition --project . <id> CLOSE --revision 5 --apply
```

- `--revision` es la revisión actual de la tarea (`task show`): una transición
  fallida **no** la avanza.
- Si ACT no puede aplicarse, la respuesta es `METHODOLOGY_BLOCKED` y el motivo
  viaja en sus `issues`/mensaje: `UNCERTAINTY_UNRESOLVED` (reevalúa con
  `scopegrain task reassess --project . <id> --input methodology.json --revision <n> --apply`,
  solo para registros light sin bindings formales) o `PLAN_DEPENDENCY_OPEN`
  (la tarea pertenece a un plan con miembros abiertos: consulta `plan next` o
  `plan status`).

## El formato de `--evidence`

La bandera se llama siempre `--evidence`, también en ACCEPT. No existe una
bandera separada para la revisión (`INVALID_ARGS`), y el fichero debe
**envolver el contenido por clave**:

```json
{ "verification": { "checks": [ { "command": "node --test", "cwd": ".", "status": "pass", "evidence": "…" } ] } }
```

```json
{ "review": { "schemaVersion": 1, "mode": "fresh", "reviewer": "…",
  "authorContext": "…", "reviewerContext": "…", "verdict": "approve" } }
```

Un `{"checks": …}` suelto falla con `INVALID_EVIDENCE: evidence file may only
contain verification/review`. `review.authorContext` debe coincidir con el
autor almacenado de la tarea.

## Hallazgos de usabilidad registrados (f1-tasks, 2026-12-20)

1. **Evidencia con envoltura y sin bandera de revisión** (este documento lo
   cubre y la referencia CLI enlaza aquí). Corregido.
2. La metodología exige `evidence` no vacío al crear tarea: el error es claro,
   pero el camino rápido no lo anticipa. Registrado como candidato a mejora.
3. `--input` relativo se resuelve contra el cwd, no contra `--project`.
   Registrado.
4. Tras una transición fallida la revisión no cambia: hay que releerla.
   Registrado.
5. La ayuda de la familia de tareas: con `--help` junto a task se imprime la
   ayuda global en vez de la familia de subcomandos; sin `--help`, la familia
   sí se lista. Es un hueco de descubrimiento, no un bloqueo. Registrado.
