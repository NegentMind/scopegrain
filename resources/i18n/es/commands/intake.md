---
name: intake
description: Clasifica cada solicitud del usuario en no-registro, captura, tarea o plan según el intake.mode del proyecto.
---
# Intake

Enrutamiento de prompt a registro. Este comando se activa solo cuando
el `intake.mode` del proyecto no es `off`. Lee el modo del campo
`intake.mode` del paquete de inicio de sesión (`scopegrain context` o
la herramienta MCP `scopegrain_context`); si el campo está ausente o es
`off`, detente — no registres solicitudes implícitamente.

Carga `clarify-intent`, `organic-driven-development` y
`planning-and-task-breakdown` para la clasificación; una solicitud
ambigua se pregunta, no se adivina (`prompts/decision-request`).
Semántica de registros de tareas: `references/task-domain`. Reglas
rectoras: `rules/workflow`, `rules/methodology`,
`rules/human-decisions`. Rol: `lead`.

## Paso 1 — Clasificar la solicitud

Para cada solicitud del usuario, clasifica una vez, antes de actuar:

| Solicitud | Registro |
|---------|--------|
| Pregunta pura, explicación, revisión, inspección de solo lectura | **None** — responde directamente. No registres preguntas. |
| Un cambio de implementación acotado (un solo asunto, ámbito identificable) | **Task** — una entrada `task create` |
| Solicitud multiparte o ambiciosa (varios entregables, fases o un DAG) | **Plan** — una entrada `plan create` con aristas `dependsOn` |
| Ámbito ambiguo o autorización poco clara | **Ask first** — nunca adivines una tarea dentro del backlog |

Ante la duda entre «task» y «plan»: prefiere una task. Un plan con una
sola tarea es ceremonia; una tarea que luego genera un plan es
evolución honesta.

## Paso 2 — Aplicar el modo configurado

| Modo | Comportamiento |
|---|---|
| `off` | Nada de este comando aplica. |
| `capture` | Además, persiste una nota `capture create` registrando la solicitud de ingeniería (categoría `event`). Las capturas son una bandeja de entrada, no un compromiso; el humano decide si promoverlas. |
| `suggest` | Redacta el JSON de entrada `task create` / `plan create` y muéstralo con el comando exacto. Aplica solo tras aprobación explícita. |
| `auto` | Ejecuta el comando `create` con `--apply` para persistir el registro. Esto registra solo contabilidad. |

## Límite de autoridad (invariante)

Una tarea o plan persistido en estado `PLAN` es un **registro de
intención, no una licencia para implementar**. Independientemente del
modo — incluido `auto` — las puertas normales siguen aplicando: las
transiciones siguen el ciclo de vida, `VERIFY`/`REVIEW`/`ACCEPT`
requieren su evidencia, y el acceso a red, las instalaciones, las
acciones destructivas y la publicación siguen necesitando autorización
explícita. `auto` automatiza la clasificación y la creación del
registro; nunca automatiza la implementación ni la aprobación.

## Paso 2a — Disparadores externos/automáticos: paquete de procedencia

Cuando la solicitud llega desde un disparador no directo —comando
loop, delegación, horario, evento (chat de proyecto, issue, webhook)
o un registro derivado de otro registro—, ensambla el paquete de
procedencia de disparadores definido en
`references/backlog-format` (§ Paquete de procedencia de disparadores)
**antes** de crear cualquier registro, y transcríbelo a los campos
existentes: `context` a `authorContext`, `authorization` a
`methodology.authorization` (organic-sdd), `channelRef` a `source`
(tarea) o `trigger.ref` (plan), y `createKey` a la entrada de creación
siempre que el mismo disparador pueda repetirse, para que una
repetición conflicte en vez de duplicar la tarea. Un paquete
malformado (origen ausente o fuera de vocabulario, actor/contexto
vacíos, autorización `missing`/`declined` para un disparador
automático, referencia de canal vacía para un origen no humano,
`occurredAt` no canónico, id de sesión no registrado o petición de
nacer fuera de `PLAN`) no se convierte: no ejecutes `create --apply`;
pide los campos que faltan (Paso 1, Ask first), o en modo `capture`
deja una nota de bandeja `basis: declared`. Un paquete bien formado
sigue produciendo solo un registro en `PLAN` bajo las puertas
habituales —el paquete es contabilidad y procedencia declarada, no
autorización de implementación. Un validador de código impone ahora
las reglas de malformado al crear la tarea cuando el paquete viaja en
la entrada de creación (`provenancePacket`, CLI `task create --input`
/ `input` MCP, tarea 655); este paso sigue siendo el requisito
procedimental de ensamblar el paquete antes de crear nada—. Tras la creación,
completa el bloque `target` del paquete desde el resultado y contrasta
`context`/createKey contra el registro almacenado antes de plantear
nunca el paso a ACT.

## Paso 3 — Plantillas de entrada

Persiste los registros a través del CLI siguiente. También existen
escritores MCP acotados por clase —herramientas
`WRITE_LOCAL`/`WRITE_DISCARD` como `task_create` y
`task_transition`— y las escrituras de intake siguen las mismas
puertas en ambas superficies: vista previa por defecto y solo una
aplicación explícita confirma (`--apply` en CLI, `apply: true` en MCP).

### Task (metodología manual)

```json
{
  "title": "<imperative title>",
  "contract": "<what done means, one paragraph>",
  "authorContext": "<host>-session-<date>",
  "scope": ["<paths the change may touch>"],
  "backlog": "<domain>",
  "priority": "p2"
}
```

### Task (metodología organic-sdd)

Mismos campos más la evaluación light; `methodology` sustituye al par
formal spec/design. La evaluación debe ser honesta — `risk: "named"` o
la clasificación `sdd` enruta de vuelta al trabajo formal.

```json
{
  "title": "<imperative title>",
  "contract": "<what done means>",
  "authorContext": "<host>-session-<date>",
  "scope": ["<paths>"],
  "methodology": {
    "schemaVersion": 1,
    "request": "<the user's request verbatim or faithfully compressed>",
    "intent": "change",
    "authorization": { "status": "authorized",
      "actor": "owner", "reference": "<decision or session>" },
    "understanding": "sufficient",
    "uncertainty": "resolved",
    "risk": "contained",
    "riskCategories": [],
    "continuity": "diff-sufficient",
    "evidence": ["<what grounds the classification>"],
    "preferredRoute": "auto"
  }
}
```

### Plan (DAG multitarea)

Cada entrada de tarea porta su propia evaluación `methodology` (ruta
light por tarea en organic-sdd) más aristas `dependsOn` por clave de
tarea. Los planes formales, en cambio, portan `specId` + `designId` en
el nivel superior.

```json
{
  "key": "<plan-key>",
  "title": "<plan title>",
  "authorContext": "<host>-session-<date>",
  "triage": {}, "appetite": null, "cynefin": null,
  "riskRegister": null, "premortem": null,
  "stopConditions": null, "budget": null,
  "tasks": [
    { "key": "<task-key>", "title": "...", "contract": "...",
      "scope": ["<paths>"], "dependsOn": [],
      "methodology": { "...": "same assessment shape as a task" } }
  ]
}
```

### Capture (modo `capture`, o registro de bandeja de baja implicación)

```json
{
  "category": "event",
  "title": "Intake: <request title>",
  "summary": "<what the user asked and how it was classified>",
  "areaIds": ["<workspace-area-uuid>"],
  "basis": "declared"
}
```

`areaIds` son UUID de áreas del workspace, no claves de área (el
paquete de sesión lista `areaKeys`, que el store de capturas
rechaza). Toma cada UUID del workspace enrolado —
`scopegrain workspace show --project .` devuelve `areas[].id`
junto a `key`/`name`— y nunca sustituyas una clave ni inventes un
UUID: el store exige UUID canónicos distintos pertenecientes a
ese workspace.

## Paso 4 — Persistir

```sh
scopegrain task create   --project . --input <file>.json --apply
scopegrain plan create   --project . --input <file>.plan.json --apply
scopegrain capture create --project . --input <file>.json --apply
```

## Contrato de salida

- Una decisión de clasificación por solicitud — reclasifica solo cuando
  la propia respuesta del usuario cambia la forma de la solicitud.
- Borradores de intake bajo las rutas de estado del proyecto
  (`.scopegrain/drafts/`), nunca en documentación del producto.
- Registros persistidos solo en estado `PLAN`; el modo `suggest` no
  persiste nada sin aprobación.

## Señales de alarma

- Registrar una pregunta pura como trabajo.
- Una tarea adivinada escrita en el backlog sobre ámbito ambiguo.
- `auto` tratado como licencia para implementar — la clasificación es
  contabilidad, no autorización.
- Una evaluación `methodology` inflada usada para mantener trabajo de
  riesgo nombrado en la ruta light — `risk: "named"` o `sdd` enruta de
  vuelta al trabajo formal.
- Un disparador automático/delegado convertido en tarea sin un paquete
  de procedencia completo, o nacido directamente en `ACT`.

## Entrega

Las tareas y planes persistidos permanecen en `PLAN`; `implement-task`
o `coordinate-plan` los recogen bajo sus propias puertas.
