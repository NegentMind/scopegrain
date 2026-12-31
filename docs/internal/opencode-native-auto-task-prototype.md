# Prototipo de auto-tarea al primer edit sin `active-task` (2026-12-31)

Rama/worktree `spike/auto-task-activation` (tarea `51956e8e`, plan
`opencode-native-experiments`). Objetivo: evitar que una edicion silenciosa
ocurra fuera de gobierno cuando no hay tarea activa, sin crear tareas fantasma
ni ensuciar el backlog, y medir la fricción y los falsos positivos del
prototipo.

## Opciones evaluadas

- **Hook `session.start`**: no existe en OpenCode v2.7 (verificado en
  `@opencode/plugin@2.0.15`); no se inventa. El primer punto de interposición
  real es `permission.hook("evaluate")` (y el fallback
  `tool.hook("execute.before")`).
- **`agent.transform`**: solo muta el prompt de sistema en memoria; no puede
  observar el path editado ni bloquear. Se mantiene solo como fallback de
  bootstrap, no como auto-tarea.
- **Interceptar en el bridge (`gate-bridge.mjs`)**: el bridge ya sabe cuando
  `task gate` devuelve "no active task", pero es un proceso efímero sin estado
  para inyectar guía en `session.hook("context")` ni para deduplicar drafts.
- **Interceptar en el plugin generado** (elegido): el plugin ya recibe el
  evento real `permission.evaluate` con `action: "edit"` y `resources` (paths),
  tiene acceso a `session.hook("context")` para inyectar la instrucción y al
  `projectRoot`/config para acotar el draft. El puente y `task gate` siguen
  decidiendo primero; la capa auto-task solo puede endurecer (ask/deny), nunca
  convertir en allow.

## Modos (`SCOPEGRAIN_AUTO_TASK`)

Default seguro: `off` (no cambia el comportamiento existente; el gate ya
responde `ask` en OpenCode cuando no hay tarea activa, nunca allow silencioso).

| Modo | Sin `active-task` ante edit-class | Escribe draft | Inyecta contexto |
| --- | --- | --- | --- |
| `off` | respuesta legacy del gate (`ask`/error) | no | no |
| `suggest` | `ask` (nunca allow) + scope deducido y remediación | no | sí, una parte idempotente |
| `block` | `deny` + scope deducido y remediación | no | sí |
| `draft` | `ask` + draft JSON bajo `auto-task-drafts/`; si el draft no se puede escribir, `deny` fail-closed | sí (solo aquí) | sí, con el path del draft |

- `1`/`true`/`on` equivalen a `suggest`; `0`/`false`/`disabled` y cualquier
  valor desconocido equivalen a `off`.
- Reversible: quitar la variable (o poner `off`) vuelve al comportamiento
  legacy y limpia la instrucción pendiente en `session.hook("context")`; no se
  modifica configuracion del propietario ni el registro de tareas.
- No bloquea lecturas: `classifyHookTool` devuelve `read`/`host` y el plugin
  retorna antes de cualquier evaluacion; `execute.before` tambien ignora
  `read`/`host`.
- La instruccion inyectada en `session.hook("context")` lleva el marcador
  `[SCOPEGRAIN_AUTO_TASK_V1]` y el scope/remediacion acotados; es idempotente
  por texto exacto en `event.system`.

## Scope deducido y draft

- El scope se deduce del path editado (relativo o absoluto dentro del
  `projectRoot`) y es el path relativo canonico exacto, sin ampliar a la
  carpeta padre ni a la raiz. Multiples paths se deduplican y ordenan (maximo
  16). Paths fuera del proyecto, travesias `..`, prefijos reservados
  (`.git`, `node_modules`, `legacy`) o caracteres de control dejan el scope
  `unresolved` y se falla cerrado (nunca se escribe un draft con scope vacio).
- `draft` escribe un JSON revisable en
  `<paths.state>/auto-task-drafts/<sha256(scope)>.json` (default
  `.scopegrain/state/auto-task-drafts/`), con `kind: "auto-task-draft"`,
  `paths`, `scope`, `taskInput` y una nota explicita de que no esta
  registrado. No contiene id de tarea, no toca `tasks/` ni el backlog; el
  operador lo promueve explicitamente con `scopegrain task create ... --apply`.
- El nombre es determinista por scope: re-ejecutar el mismo edit reescribe el
  mismo draft en vez de acumular archivos; el contenido esta acotado a 64 KiB.

## Evidencia local

- `tests/opencode-native-auto-task.test.mjs` usa el plugin generado real, el
  bridge generado real y `task gate` real sobre un fixture desechable (sin
  mocks, sin red, sin VantaDB):
  - `off`/default conserva la respuesta legacy (`ask`, mensaje "no active
    task", sin draft ni contexto);
  - `suggest`/`block`/`draft` dan `ask`/`deny`/`ask` respectivamente, con el
    path exacto en el mensaje; `draft` crea exactamente un archivo
    `auto-task-draft` con scope acotado;
  - ningun modo crea tareas (`listTasks` permanece vacio o igual al baseline);
    una tarea PLAN preexistente no cambia de estado ni revision; una tarea
    activa existente sigue autorizando su scope y denegando fuera de scope
    sin mensajes auto-task;
  - un path fuera del proyecto/`../` falla cerrado y no escribe draft;
  - lecturas y tools host siguen `allow` en todos los modos;
  - el fallback `execute.before` lanza error con la guia auto-task (fail-closed)
    y no bloquea `read`;
  - la instruccion de `session.hook("context")` es idempotente y se limpia al
    volver a `off`.
- Matriz unitaria de deduccion de scope: paths relativos, absolutos, con
  backslashes, duplicados y fuera de proyecto. Los paths fuera de proyecto y
  reservados se rechazan (0 falsos positivos de aceptacion en la matriz);
  lecturas/test commands no entran en la capa auto-task.

## Limites

- No es un sandbox: es control de flujo del host. Si el host no carga el
  plugin, deshabilita hooks o mata el hook por timeout, no hay garantia. El
  bridge y `task gate` siguen siendo la unica fuente de decision; auto-task
  solo endurece.
- Solo cubre `permission.evaluate` (primario) y `execute.before` (fallback)
  para clase edit; el shell/exec sigue delegando en el gate existente y su
  escaneo heuristico de escrituras (no es un sandbox). No se interceptan
  herramientas MCP que escriban por su cuenta.
- La instruccion de contexto depende de que `session.hook("context")` exista
  en el host al cargar el plugin (se registra si el modo no es `off` en ese
  momento); si falta, el mensaje del permiso sigue llevando scope y
  remediacion.
- `draft` deja un archivo de estado por scope y no lo limpia automaticamente;
  el operador lo revisa/promueve/borra. No hay promocion automatica a tarea.
- Prueba local con `opencode v2.7.0` en fixture desechable
  `sg-oc-auto-task-fixture` (fuera del repo, modelo gratuito
  `opencode/deepseek-v4.1-flash-free`, coste 0, sin 402):
  - control: con la instruccion normal el modelo creo una tarea via MCP y su
    edit dentro de scope fue permitido (`001-create-src-probe-txt`); no es la
    ruta auto-task;
  - `block` con orden explicita de no crear tarea: el `write` real fue
    rechazado con `scopegrain auto-task (block): no active task for edit
    "src/probe2.txt"; suggested scope: src/probe2.txt...`, el archivo no se
    creo y no se anadio tarea (el registro quedo en la tarea previa);
  - `draft`: el `write` fue rechazado por `ask` en modo no interactivo (el
    host muestra un rechazo generico de permiso al modelo), se escribio
    `.scopegrain/state/auto-task-drafts/b148458a1c5dcd6a.json` (732 bytes)
    con scope `["src/probe3.txt"]`, no se creo tarea ni archivo objetivo;
    en sesion interactiva el mensaje auto-task es el que ve el operador en el
    prompt de permiso, y la instruccion pendiente llega por
    `session.hook("context")` en el siguiente request.
- En modo no interactivo (`opencode run`), un `ask` se auto-rechaza con un
  mensaje generico del host antes de mostrar `event.message`; para
  verificacion automatica usar `block`/`draft` (draft) y para friccion humana
  medir en sesion interactiva. La tasa de aceptacion/friccion en produccion
  queda pendiente de una corrida controlada con varios prompts.
