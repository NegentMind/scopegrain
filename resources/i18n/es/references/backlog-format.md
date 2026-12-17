# Backlog portable

Un ítem útil declara identidad, objetivo, alcance, aceptación,
dependencias y estado. El backlog del owner puede usar una representación
distinta. Los planes de Scopegrain usan claves de tarea estables mapeadas a
registros de tarea UUID. La disponibilidad se deriva de las dependencias
actuales; CLOSE no se infiere de un resumen en prosa. La prioridad y la
disponibilidad por dependencias son cosas distintas.

## Capa semántica de tareas (schemaVersion 3)

Los registros de tarea pueden llevar una capa semántica opcional.
Cualquier campo semántico en la creación, o cualquier escritura de
`task meta`/`task disposition`/`task note`/`task step`, actualiza el
registro almacenado a `schemaVersion: 3`. Los registros V1/V2 siguen
válidos para siempre; la capa es ortogonal al ciclo de vida
(`PLAN -> ACT -> VERIFY -> REVIEW -> CLOSE`) y nunca cambia `state`.

| Campo | Tipo | Significado |
|---|---|---|
| `backlog` | slug o null | Backlog nombrado (`[a-z0-9][a-z0-9-]{0,63}`); `null` = `default`. Un proyecto puede tener varios backlogs nombrados. |
| `disposition` | object o null | Estado fuera del ciclo de vida: `{kind: deferred|icebox|future|discarded|cancelled, reason, at, by}`; `null` = activo. Se fija vía `task disposition` (o `active` para limpiar). |
| `priority` | `p0|p1|p2|p3|backlog` o null | Prioridad declarada por el owner. |
| `severity` | `critical|high|medium|low|info` o null | Gradación de impacto. |
| `type` | `bug|feature|refactor|research|docs|ops|mixed` o null | Tipo de trabajo. |
| `effort` | `hours|day|days|weeks` o null | Bucket de esfuerzo dimensionado. |
| `estimate` | `{turns: int>=0, appetite: <effort>}` o null | Turnos estimados más bucket de appetite. |
| `source` | string o null | Procedencia (id de hallazgo, auditoría, plan). |
| `dependsOn` | `[id]` o null | Otros registros de tarea de los que este depende. |
| `relations` | `{see?: [id], supersedes?: [id], duplicateOf?: [id], blocks?: [id]}` o null | Aristas tipadas hacia otras tareas o refs externas. |
| `goalIds` | `[UUID]` o null | Enlaces al log de goals (`goal *`). |
| `analysis` | `{blastRadius?, impact?, invariants?, debt?, debugEvidence?, security?, performance?}` o null | Contexto profundo, cada uno un string. |
| `steps` | `[{name, status: pending|done|skipped, verify?, files?, action?}]` o null | Descomposición atómica; `task step` muta una entrada por índice. |
| `notes` | `[string]` o null | Narrativa append-only (`task note`). |
| `skills` | `[string]` o null | Nombres de capacidades ejercitadas. |
| `uncertainty` | `{uphill: int, downhill: int}` o null | División entre trabajo known-unknown y trabajo resuelto. |

## Paquete de procedencia de disparadores (registros nacidos en intake)

Cuando una solicitud llega a intake desde un disparador automático o
delegado y no desde un prompt humano directo en la sesión —un comando
loop, una delegación, un horario, un evento (chat de proyecto, issue,
webhook) o un registro derivado de otro—, intake ensambla un paquete
de procedencia antes de crear cualquier registro. El paquete es un
sobre en tiempo de intake, **no un campo almacenado ni un esquema
nuevo**: cada elemento se transcribe a mecanismos que ya existen (las
anclas de la tabla siguiente), y hoy no existe ningún registro con un
campo almacenado `provenancePacket`. El paquete convierte la solicitud
en un registro normal en `PLAN` bajo las mismas puertas que cualquier
otra tarea; ningún disparador, por bien formado que esté, crea trabajo
directamente en `ACT`.

```json
{
  "packetVersion": 1,
  "originKind": "human|loop-command|delegation|scheduled|event|derived",
  "actor": "<quién originó la solicitud, etiqueta no vacía>",
  "actorSessionId": "<UUID de sesión registrada o null>",
  "context": "<authorContext que se almacenará en el registro destino>",
  "channelRef": "<ref enlazable a issue/PR/mensaje/horario/padre, o null>",
  "occurredAt": "<timestamp ISO canónico del disparador, declarado>",
  "authorization": {
    "status": "authorized|missing|declined",
    "actor": "<actor autorizante declarado, o null si missing>",
    "reference": "<ref de decisión/sesión/mensaje, o null si missing>"
  },
  "target": {
    "kind": "task|plan",
    "id": null,
    "slugOrKey": null,
    "createKey": null,
    "state": "PLAN"
  }
}
```

`originKind` es un vocabulario del paquete, mapeado al enum existente
del plan `trigger.kind` (`manual|scheduled|event|derived`) cuando el
destino es un plan: `human` mapea a `manual`, `scheduled` a
`scheduled`, `event` a `event`, y `loop-command`, `delegation` y
`derived` a `derived` con `trigger.ref` nombrando la invocación del
loop, la tarea padre o el registro fuente. En una tarea no hay hoy
ningún campo almacenado de disparador: el origen sobrevive solo como
texto transcrito (ver anclas), así que a nivel de tarea el tipo es
declarado, no comprobado por máquina.

Cada campo se ancla a un mecanismo que hoy existe. «Verificable»
significa que el valor puede contrastarse contra el registro vivo o el
journal en lectura; nunca significa que la identidad o el consentimiento
subyacentes estén autenticados —los contextos y las referencias siguen
siendo declaraciones—.

| Campo del paquete | Ancla almacenada hoy | Clase |
|---|---|---|
| `originKind` | Plan: enum `trigger.kind` más `trigger.ref` anulable, validados en `plan create`. Tarea: ninguno —solo texto en `source` y `methodology.request`—. | Verificable en planes; declarado en tareas |
| `actor` | `methodology.authorization.actor` (texto no vacío salvo status `missing`, donde actor/reference deben ser null); plan `standingAuthorizations[].actor`. Distinto de `authorContext`, que es una etiqueta de contexto, no una identidad. | Forma e igualdad almacenada verificables; verdad declarada |
| `actorSessionId` | Registro de sesión registrada bajo la ruta de sesiones del estado; la revisión schemaVersion 2 resuelve los ids de contexto de autor/revisor contra sesiones registradas y vincula la sesión del autor a la tarea revisada. | Existencia (y luego vínculo a la tarea) verificable; identidad declarada, nunca autenticada |
| `context` | `authorContext` almacenado y requerido en tarea y plan; la evidencia de revisión fresh debe igualarlo exactamente. | Igualdad verificable |
| `channelRef` | Tarea: `source`, `methodology.request`, `authorization.reference` (texto libre no vacío). Plan: `trigger.ref` (string o null) y `standingAuthorizations[].reference`. Bandeja capture: slug `provenance.origin` con `provenance.basis` `declared|inferred`. | Forma verificable; existencia y contenido del destino externo declarados —el harness nunca lo descarga— |
| `occurredAt` | `createdAt` / `history[0].at` de la tarea son timestamps ISO canónicos, pero sellan la persistencia en intake, no el instante del disparador. | Declarado (instante distinto del `createdAt` verificable) |
| `authorization` | `methodology.authorization`, forma cerrada validada al escribir y fijable vía `task authorize`; las `standingAuthorizations` del plan portan `actor`/`reference` más un enlace opcional `approvalId` sha256. El `owner`/`reference`/`reason` de la revisión waived son una puerta posterior de revisión, no la autorización del disparador. | Forma e igualdad almacenada verificables; verdad del consentimiento declarada |
| `target.id`, `target.slugOrKey`, `target.state` | Identidad del registro almacenado: `id` UUID, slug `NNN-slug` o clave de plan, `state`, `revision`, devueltos por `task show`/`task list`/`plan show`. | Verificable |
| `target.createKey` | Clave de idempotencia solo de entrada de creación, almacenada cuando se suministra (`task create`/`plan create`); una segunda creación con una clave activa falla (`TASK_CONFLICT`/`PLAN_CONFLICT`). Nunca fijable por meta tras la creación. | Verificable cuando está presente; `null` significa no suministrada, no un mismatch |
| Correlación de creación | `history[0].runId`: en escrituras journaled (owned) ES el `operationId` del journal, resoluble vía `journal show`; las escrituras legacy portan un UUID fresco por llamada sin contrapartida en el journal. | Verificable en escrituras journaled; declarado en legacy |

El bloque `target` se completa desde el resultado de la creación tras
persistir: un paquete que aún declara `id: null` nunca se persistió, y
`target.state` debe leerse `PLAN` al nacer. Tras la creación,
`context` debe igualar al `authorContext` almacenado,
`target.createKey` debe igualar al `createKey` almacenado cuando se
suministró uno, y `occurredAt` no debe ser posterior al `createdAt`
almacenado; cualquier mismatch vuelve malformado el paquete (el
registro almacenado es la verdad —`createKey` no puede repararse en
sitio—, así que se corrige o se descarta el paquete, no el registro).

Un paquete es **malformado** —y intake debe negarse a convertirlo en
tarea o plan— cuando ocurre cualquiera de estas cosas: falta
`originKind` o está fuera del vocabulario anterior; `actor` o
`context` están vacíos; `authorization.status` es `missing` o
`declined` para un disparador automático o delegado (la autorización
poco clara se pregunta, nunca se adivina —ver intake Paso 1—), o
`authorized` con actor o referencia vacíos; `channelRef` está vacío o
es `null` para un origen distinto de `human` (un horario nombra su
horario/job, una delegación su tarea padre o sesión de spawn, un
comando loop su invocación o registro padre, un evento su
issue/PR/mensaje); falta `occurredAt` o no es un timestamp ISO
canónico; `actorSessionId` no es null pero no es un UUID ni una sesión
registrada; el paquete pide creación directa en `ACT` o en cualquier
estado distinto de `PLAN`; o el paquete incrusta secretos (las refs y
solicitudes se persisten, así que deben redactarse primero). Un
paquete malformado no crea nada —en modo `capture` puede dejarse como
nota de bandeja `capture create` (`basis: declared`) para que un
humano lo complete—, lo cual es un registro de bandeja, no una tarea.

Propuestas, deliberadamente **no** campos actuales: (FP1) un campo
almacenado de disparador/procedencia a nivel de tarea con su validador,
a imagen del `trigger` del plan, para que `originKind` sea comprobable
por máquina en tareas; (FP2) un validador CLI del paquete de intake
con tests que alimenten disparadores ficticios malformados —
implementado (tarea 655): el validador puro de
`src/core/trigger-provenance.mjs` corre dentro de la creación de tareas
cuando la entrada lleva la clave opcional `provenancePacket` (CLI
`task create --input` / documento `input` MCP), rechaza con
`PROVENANCE_PACKET_MALFORMED` nombrando el campo y no crea nada; el
paquete sigue siendo solo de creación y se transcribe a los anclajes
de arriba, nunca se almacena (`tests/trigger-provenance.test.mjs`);
(FP3) resolver `channelRef` contra el sistema externo. FP1 y FP3 no
los implementa este documento.

## Capa semántica de planes (schemaVersion 3)

Los registros de plan pueden llevar la semántica heredada del archivo de
plan. Cualquier clave semántica en `plan create` actualiza el plan
almacenado a `schemaVersion: 3`; `specId`/`designId` pasan a ser
presentes-pero-anulables (ambos null o ambos UUIDs). Cada entrada de tarea
del plan puede llevar además `triage` (`do|defer|skip|blocked`) +
`triageReason`, y cualquier campo semántico de tarea excepto `dependsOn`
(que dentro de un plan nombra claves del plan, el DAG).

| Campo | Tipo | Significado |
|---|---|---|
| `triage` | `{taskKey: {decision: do|defer|skip|blocked, reason?}}` o null | Puerta por ítem; las claves deben ser claves de tarea del plan. |
| `appetite` | `hours|day|days|weeks` o null | Presupuesto de tiempo estilo Shape-Up. |
| `cynefin` | `clear|complicated|complex|chaotic|confused` o null | Clasificación de dominio para elegir el enfoque. |
| `riskRegister` | `[{risk, likelihood?, impact?, mitigation?}]` o null | likelihood/impact: `low|medium|high`. |
| `premortem` | string o null | Análisis pre-mortem registrado. |
| `stopConditions` | `[string]` o null | Condiciones que detienen la ejecución. |
| `budget` | `{turns?: int>=0, notes?: string}` o null | Techo de turnos + notas. Precedencia tarea/plan: el techo efectivo es la declaracion mas restrictiva entre tarea y plan (loader `effectiveBudgetLimits`); la tarea no puede auto-elevarse por meta update (`BUDGET_SELF_ELEVATION`), y la configuracion invalida falla cerrada (`BUDGET_CONFIG_INVALID`). |

`plan next` es consciente del triage: las entradas triadas
`defer|skip|blocked` reportan estado `triaged` en lugar de
`ready`/`blocked`.

## Memoria operacional (`.scopegrain/memory/*.jsonl`)

Logs JSONL acotados append-only; `memory add --log X --input FILE`,
`memory list --log X [--tail N]`.

- `lessons.jsonl` — `{topic?, text, ref?, taskId?}` aprendizajes duraderos.
- `outcomes.jsonl` — `{taskId, outcome: ok|fail, skills[]}`; alimenta las
  tasas de éxito `skillOutcomes` en `metrics`.
- `progress.jsonl` — `{taskId, title, result, summary?, domain?, ref?}`
  escrito automáticamente cuando una tarea alcanza `CLOSE`.
- `goals.jsonl` — meta/objetivos; `goal create|list|transition|update`, gana la
  última entrada por `id`; las tareas enlazan vía `goalIds`.

## Métricas derivadas

`metrics --project P` agrega el almacén en lectura: conteos por estado,
backlog, tipo, prioridad y disposición; tasas de pass/first-try de
verificación; p50/p95/p99 de tiempo de cierre; tasas de resultado por
skill.

## Esquema de backlog en tabla markdown (cuando el proyecto mantiene un backlog en tabla)

Si el owner mantiene backlogs como tablas markdown (un archivo o varios
backlogs nombrados), usa un único esquema de fila canónico para toda tabla
de tareas. Diez columnas, en este orden:

`| ID | Severity | Finding | File:line | Effort | Priority | Status | Description | Relations | Dependencies |`

| Columna | Contenido | Vocabulario |
|---|---|---|
| **ID** | `` `PREFIX-NN` `` en backticks en la primera celda | Los backticks permiten al tooling parsear filas de forma determinista. Los prefijos provienen de la taxonomía registrada del proyecto (p. ej. `FIND-*` para hallazgos derivados); los prefijos ad-hoc están prohibidos — regístralos primero |
| **Severity** | Impacto si NO se resuelve | `🔴 Critical` · `🟠 High` · `🟡 Medium` · `🟢 Low` · `ℹ️ Info` · `—` (n/a: features, decisiones, deuda menor) |
| **Finding** | Título corto en negrita, una línea | — |
| **File:line** | Ubicación exacta | `path:line`; varias separadas por ` · `; `—` si n/a |
| **Effort** | Estimación de trabajo | `🟢 1h` · `🟡 1d` · `🟠 2-3d` · `🔴 1-2wk` (o rangos explícitos) |
| **Priority** | Orden de ataque | `🔴 High` · `🟠 Medium` · `🟡 Low` · `🟢 Nice-to-have` · `🔵 Future` · `⬜ Unprioritized` (o un nivel `P0..P3` donde se use) |
| **Status** | Situación actual | `🆕 Pending` (opcional `(YYYY-MM-DD)`) · `⏳ In progress` · `⏸️ Blocked: <reason>` · `🧊 Icebox` · `🔮 Future: <trigger>` · `❌ Discarded: <reason>`. **`✅` no existe en tablas activas**: una fila completada se ELIMINA (queda registrada en el log de progreso; las filas eliminadas sin resolver van a un archivo de historia) |
| **Description** | Contexto: problema → acción → resultado; absorbe las antiguas columnas extra como fragmentos etiquetados (`Type: … · Source: …`) | — |
| **Relations** | Trazabilidad y enlaces | `Origin: <plan#task · commit · report · audit>` · `Source: <research/report>` · `See: <IDs>` · `Supersedes: <ID>` · `Duplicate of: <ID>` · `Owner: <agent/human>` |
| **Dependencies** | Bloqueos / prerequisitos | `Dep: <ID>` · `Requires: <condition>` · `—` |

### Reglas de fila

1. Una fila = una tarea/hallazgo, en UN solo backlog (sin duplicación entre
   archivos; referencia cruzada con `See:`).
2. Una columna sin datos → `—`, nunca una celda vacía (renderizado y parseo
   deterministas).
3. Los pipes dentro del contenido de celda se escapan `\|`.
4. Las tablas de resumen (exec summaries, notas de cierre, logs de
   migración completada) NO son tablas de tareas — fuera de este esquema.

### Filas de ejemplo

**Hallazgo:**
``| `FIND-213` | 🟠 High | **Thread-local pool grows unbounded** | `src/index/search/pool.rs` | 🟡 1d | 🟠 Medium | 🆕 Pending | The pool grows without limit under many search threads; drop doesn't reclaim retained buffers. | Origin: audit 2026-09-30 | — |``

**Tarea de fase:**
``| `SCH-09` | — | **Confidence: scheduled revalidation** | `src/sdk/…` | 🟠 2-3d | 🔴 High | 🆕 Pending | 🎯 OP: … · OS: … | Origin: external audit | Dep: SCH-04 |``

**Fila futura:**
``| `FUT-24` | — | **Deterministic seed in index build** | `src/index/ivf.rs` | 🟡 1d | 🔵 Future | 🔮 Future: use case | Randomized init without a fixed seed → non-reproducible indexes. | Origin: audit | — |``

**Fila de negocio (humana):**
``| `BIZ-16` | — | **Sign binaries (code-signing cert)** | — | 🟠 2-3d + cost | 🟠 Medium | 🆕 Pending | Cert + signing step in release + checksums. | Owner: owner | Dep: certificate |``

<!-- Cross-references: → see definition-of-done.md, task-domain.md, research-modules.md -->
