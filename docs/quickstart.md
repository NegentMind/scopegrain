# Quickstart: de cero a primera tarea cerrada

Los comandos siguientes funcionan en bash/zsh y PowerShell 7+; en Windows usa `node ./bin/scopegrain.mjs` o el shim `scopegrain` enlazado.

Objetivo medible: **menos de 10 minutos** desde la instalación hasta una
primera tarea en `CLOSE` con evidencia verificable.

Este documento es la **fuente única** del camino de primera tarea
(instalación, init, workspace, visor y primera tarea en `CLOSE`).
[Primeros pasos](getting-started.md) y [el tutorial](tutorial.md) amplían el
ciclo de vida con detalle de cada gate sin duplicar este camino. Para
incorporar un proyecto existente y personalizar las decisiones de onboarding
(precedencia de configuración, `--answers`, `--guided --personal`, versionado y
re-init), usa [incorporación y personalización](onboarding.md); este quickstart
fija el camino mínimo a la primera tarea.

## Antes de empezar: qué necesitas de verdad

No leas ni ejecutes todo: elige la ruta mínima que te lleve a tu objetivo y
ignora el resto hasta que lo necesites.

| Quieres... | Ruta | No necesitas |
| --- | --- | --- |
| Tu primera tarea en `CLOSE` | este quickstart (3 pasos + tarea) | `--guided`, workspace, visor ni MCP |
| Personalizar decisiones de incorporación | [onboarding](onboarding.md) (`init --guided --personal`, `--answers`, versionado) | leer el catálogo |
| Trabajar con OpenCode V2 | [guía OpenCode](opencode-quickstart.md) | instalar nada en el destino |

**Menos ruido por defecto (divulgación progresiva):**

- La salida aplicada de `init` termina con `nextSteps`: los cinco comandos
  siguientes ya resueltos (`doctor`, `context`, primera tarea, visor y perfil
  MCP `core`). `--defaults` además devuelve las `answers` elegidas.
- `doctor` añade `nextSteps` con el `fix` de cada check no-ok, primero los
  fallos y después los avisos (máximo 8). Un `status` `needs-attention` con
  `failures: 0` no bloquea.
- El servidor MCP usa el perfil `full` por defecto; `--tools core` anuncia solo
  el subconjunto diario más `scopegrain_find_tool` para activar el resto por
  sesión (conteos y detalles en [MCP](mcp.md)). El flujo ligero de este
  quickstart no necesita MCP.
- El visor abre con las vistas por defecto y oculta la vista experimental
  GitHub/Repo salvo `experimental.viewer.repo: true` (ver [visor](viewer.md)).
- Si dudas del comando, `scopegrain help` (con o sin palabras) propone los
  verbos por intención; `scopegrain <verbo> --help` es breve y `--full` añade
  esquema, ejemplo y notas.

## Los 3 pasos

### 1. Instalar (en el directorio de ORIGEN: el clon del harness)

Hay dos directorios, con roles distintos. No los confundas:

- **Origen** = tu clon local del harness Scopegrain. Ahí se instala y se
  enlaza el CLI (`npm install`, `npm link`), una sola vez.
- **Destino** = el proyecto del usuario donde vas a trabajar (donde correrá
  `scopegrain init` en el paso 2). Ahí **no** se instala nada de Scopegrain.

```bash
git clone https://github.com/NegentMind/scopegrain.git   # solo la primera vez
cd scopegrain                                             # ORIGEN
node --version                                            # esperado: v22 o superior
npm install
npm --prefix viewer install
npm run build:viewer
npm link
scopegrain --version                                      # esperado: version 0.3.2
```

> **¿Usas OpenCode V2?** La [guía OpenCode](opencode-quickstart.md) recorre
> este mismo camino con la activación del host (`.opencode/opencode.json` con
> el MCP activo, fusionado con la raíz sin sobrescribirla), la verificación
> con `opencode debug config`/`opencode mcp list` y el reinicio del anfitrión.

> **Aviso:** no ejecutes `npm install` ni `npm link` dentro del proyecto
> destino. En un directorio vacío sin manifiesto, `npm install` audita
> paquetes y no crea ningún archivo de Scopegrain, y `npm link` falla sin
> manifiesto. Toda la instalación ocurre en el origen.

Sin `npm link`, usa `node ./bin/scopegrain.mjs` en todos los comandos
(equivalente al binario enlazado), desde la raíz del origen.

### 2. Inicializar con consentimiento de hooks

```bash
scopegrain init --project . --defaults --install-hooks --apply
```

- `--defaults` acepta las respuestas propuestas; `--apply` autoriza las
  escrituras del proyecto.
- `--install-hooks` es el consentimiento explícito para proyectar los
  artefactos de gate de los hosts configurados. Sin `--apply` solo
  previsualiza; con `--apply` instala **solo** los archivos de hook-gate,
  nunca MCP, skills ni configuración global del host.
- Los hosts que no exponen un gate utilizable se reportan en
  `nativeGateInstall.hosts` con su razón; no se simula una instalación.

Comprueba el estado:

```bash
scopegrain doctor --project .
```

La salida aplicada de `init` incluye `nextSteps` con lo que sigue; la de
`doctor` incluye `nextSteps` con el `fix` de cada check no-ok (primero fallos,
después avisos). Ante un aviso o fallo, ejecuta el comando que indica en vez
de adivinar.

`context` (el paquete de inicio de sesion que los anfitriones invocan segun
la instruccion generada en `AGENTS.md`/`CLAUDE.md`) funciona sin workspace:
si falta `.scopegrain/state/workspace.json`, la seccion `workspace` es un
marcador declarado (`enrolled:false`, `reason:"WORKSPACE_NOT_FOUND"` y el
`fix`) en vez de abortar el paquete. Enrolar el workspace es opcional para
el flujo ligero de tareas de este quickstart y necesario antes de registros
owned (`capture`, `specification`, `design`, `outcome`), savepoints u
operaciones de journal:

```bash
scopegrain workspace init --project . --apply
```

Sin `--apply` solo previsualiza. Escribe el descriptor con **cero areas**
por defecto; las areas son opcionales/opt-in y se declaran con
`--input FILE` (`{"areas":[{"key":"...","name":"..."}]}`). Las areas son
scopes logicos, no ACL ni sandbox. La vista experimental GitHub/Repo del
visor permanece oculta salvo que configures `experimental.viewer.repo: true`
en `.scopegrain/config.json` (por defecto el visor tiene 18 vistas).

### 3. Abrir el visor

```bash
scopegrain view --project .
```

Abre la API local y el visor; `Ctrl+C` lo detiene. El visor es de solo
lectura por defecto: la API conserva **cuatro PUT opt-in acotados**
(`--allow-write` para documentos del catálogo, `--allow-config-write` para
el editor gobernado de la configuración del proyecto, `--allow-data-write`
para el editor gobernado de datos del proyecto y
`--allow-global-config-write` para la configuración global del usuario,
que nunca toca workspaces); el visor usa los editores de configuración del
proyecto, configuración global y datos desde la vista Sistema.

## Primera tarea cerrada (métrica de éxito)

Crea `task.json`:

```json
{
  "title": "Primera tarea del quickstart",
  "contract": "La tarea se cierra con verificacion y review aprobados",
  "authorContext": "quickstart",
  "scope": ["docs/quickstart.md"],
  "methodology": {
    "schemaVersion": 1,
    "request": "Primera tarea del quickstart",
    "intent": "change",
    "authorization": {
      "status": "authorized",
      "actor": "owner",
      "reference": "quickstart"
    },
    "understanding": "sufficient",
    "uncertainty": "resolved",
    "risk": "contained",
    "riskCategories": [],
    "continuity": "diff-sufficient",
    "evidence": ["docs/quickstart.md"],
    "preferredRoute": "auto"
  }
}
```

Crea `evidence.json` en la raíz del destino. Este es el mínimo válido
completo (verificado contra `src/core/evidence.mjs`): sustituye
`command`/`evidence` por un check que hayas ejecutado de verdad en tu
proyecto y conserva el resto de la forma.

```json
{
  "verification": {
    "schemaVersion": 1,
    "checks": [
      {
        "command": "scopegrain doctor --project .",
        "cwd": ".",
        "status": "pass",
        "evidence": "doctor termina con estado ready y 0 failures en la raíz del proyecto"
      }
    ]
  },
  "review": {
    "mode": "fresh",
    "reviewer": "independent-reviewer",
    "authorContext": "quickstart",
    "reviewerContext": "fresh-review-session",
    "verdict": "approve"
  }
}
```

Reglas que valida el CLI (sin inventar campos: cualquier clave desconocida
es rechazada):

- Nivel superior: solo `verification` y `review`. `verification.checks` no
  puede estar vacío y cada check exige `command`, `cwd`, `status` y
  `evidence` no vacíos; `cwd: "."` significa la raíz del proyecto.
  `status:"pass"` es el único que acepta `ACCEPT` (`fail`/`error` se pueden
  registrar, pero no aceptan). Con `schemaVersion: 1` no añadas `verifyRun`
  (eso exige `schemaVersion: 2` y una corrida de `verify run` enrolada).
- `review.mode:"fresh"` (el ejemplo de arriba): `reviewer`,
  `authorContext` y `reviewerContext` no vacíos; `authorContext` debe
  coincidir **exactamente** con el `authorContext` de la tarea
  (`"quickstart"` en el `task.json` anterior) y `reviewerContext` debe ser
  distinto.
- Variante `waived`: si no hay revisor independiente, sustituye el objeto
  `review` por este (sin `schemaVersion` ni ids de contexto), con valores
  reales de tu proyecto:
  `"review": { "mode": "waived", "owner": "<owner>", "reference": "<referencia de la decisión>", "reason": "<motivo>", "verdict": "approve" }`.
  `owner`, `reference` y `reason` son obligatorios y no vacíos.

El fichero se adjunta en el paso `VERIFY`; los pasos siguientes sin
`--evidence` conservan esa verificación y review, y `ACCEPT` los
revalida (todos los checks en `pass` y `verdict:"approve"`). Adjunta
siempre verificación y review juntos en el mismo fichero: una
verificación nueva sin review anula la review previa.

Guarda `task.json` y `evidence.json` en la raíz del destino. En bash/zsh este
bloque copiable crea la tarea, captura el UUID de la salida y la lleva hasta
`CLOSE` (cada comando imprime su JSON; actúa en el archivo del alcance entre
`ACT` y `VERIFY`, aquí `docs/quickstart.md` — sustituye el check del ejemplo
por uno que hayas ejecutado de verdad):

```bash
TASK_ID=$(scopegrain task create --project . --input task.json --apply \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).task.id))")
scopegrain task transition --project . "$TASK_ID" ACT --revision 0 --apply
scopegrain task transition --project . "$TASK_ID" VERIFY --revision 1 --evidence evidence.json --apply
scopegrain task transition --project . "$TASK_ID" EVALUATE --revision 2 --apply
scopegrain task transition --project . "$TASK_ID" REVIEW --revision 3 --apply
scopegrain task transition --project . "$TASK_ID" ACCEPT --revision 4 --apply
scopegrain task transition --project . "$TASK_ID" CLOSE --revision 5 --apply
```

En PowerShell 7+ los mismos comandos funcionan cambiando solo la captura del
id: `$TASK_ID = (scopegrain task create --project . --input task.json --apply
| ConvertFrom-Json).task.id`, y usando `$TASK_ID` en lugar de `"$TASK_ID"`.

Si prefieres ejecutar paso a paso, cada transición es una línea con el UUID
de la tarea y su `--revision` actual (`0` a `5` en este orden):

```bash
scopegrain task create --project . --input task.json --apply
scopegrain task transition --project . <UUID> ACT --revision 0 --apply
scopegrain task transition --project . <UUID> VERIFY --revision 1 --evidence evidence.json --apply
scopegrain task transition --project . <UUID> EVALUATE --revision 2 --apply
scopegrain task transition --project . <UUID> REVIEW --revision 3 --apply
scopegrain task transition --project . <UUID> ACCEPT --revision 4 --apply
scopegrain task transition --project . <UUID> CLOSE --revision 5 --apply
```

Sin esa evidencia `ACCEPT` falla cerrado.

La métrica no es “init terminó”: es **la primera tarea en `CLOSE` con
evidencia**. El resultado medido del E2E de esta versión está en
`.scopegrain/reports/2026-11-30-quickstart-e2e.json`. Esa ruta es evidencia local de la máquina de mantenimiento y está ignorada por Git; no forma parte del artefacto reproducible desde un clon.

Nota (estado post-cierre): tras el `CLOSE`, `doctor` baja a
`needs-attention` con `failures: 0` por los warnings legacy de
`verification-evidence` (y, con review `fresh` por etiquetas,
`review-independence`): es el estado esperado y no bloqueante de la
operación diaria con evidencia declarada, no un fallo — el propio
`detail` de cada check lo dice. El éxito de este flujo es la tarea en
`CLOSE` con evidencia, como se definió arriba. La definición exacta de
«verde» por contexto (init: `ready` estricto; operación diaria:
`needs-attention` por legacy; release: `ready` exigido) está en
[verification](internal/verification.md#verde-por-contexto-ready-frente-a-needs-attention-por-legacy).

## Cómo se mide y qué límite tiene

```bash
node docs/internal/onboarding-measure/measure.mjs --label after
```

Ejecuta este mismo camino real en un fixture limpio aislado (`SCOPEGRAIN_HOME`
y `SCOPEGRAIN_USER_CONFIG=none`, borrado al terminar) y guarda tiempo,
invocaciones, pasos, tamaño de salidas y errores de novato en
`docs/internal/onboarding-measure/result-<label>.json`. Es una medición
**scriptada**: no mide comprensión, duda ni recuperación de una persona. El
protocolo breve para la sesión con una persona y los resultados antes/después
están en [onboarding medido](internal/onboarding-human-protocol.md).

## Demo

**Demo y texto equivalente (histórica, 0.2.0/2026-12-14).** La grabación de
~46 segundos de una versión anterior del quickstart, con subtítulos
incrustados en ES o EN y sin audio, está en [demo](internal/demo/README.md):
[ES](internal/demo/scopegrain-demo-es.webm) · [EN](internal/demo/scopegrain-demo-en.webm).
Es evidencia histórica anterior al rediseño del visor y al release actual
(0.2.x); la fuente vigente es este quickstart. Texto equivalente de la
grabación (los mismos comandos; observado el 2026-12-14):

1. `scopegrain init --project . --defaults --install-hooks --apply` → `"mode": "applied"`, 469 archivos creados en el proyecto de demo.
2. `scopegrain doctor --project .` → `"status": "ready"` (41 ok, 0 warnings, 0 failures) justo después de init en un proyecto vacío y sin docs propios (el fixture de la demo), sin estado global de Scopegrain o con el proyecto ya registrado y sincronizado. Si hay estado global configurado y el proyecto no está registrado, o los docs propios declaran una superficie desactualizada, el mismo init da `"needs-attention"` con 0 fallos y warnings (`global-state`, `docs-cli-drift`): son avisos, no fallos.
3. `scopegrain task create --project . --input task.json --apply` → tarea en `PLAN`, revisión 0.
4. `scopegrain task transition --project . <UUID> ACT --revision 0 --apply` → `ACT`, revisión 1; el agente anfitrión escribe el archivo del alcance.
5. `scopegrain doctor --project .` → `"needs-attention"` con `failures: 0` y un warning de `docs-cli-drift` en cuanto existe el `docs/en/quickstart.md` del alcance (ver [notas de la demo](internal/demo/README.md); es un warning, no un fallo).
6. `scopegrain task transition --project . <UUID> VERIFY --revision 1 --evidence evidence.json --apply` → `VERIFY`, revisión 2, un check en `pass` y una review aprobatoria.
7. EVALUATE, REVIEW, ACCEPT y CLOSE (`--revision 2`, `3`, `4` y `5` respectivamente) → `CLOSE`, revisión 6.

## Si algo falla

```bash
scopegrain doctor --project .
```

Cada check que falla incluye un `fix`. No ejecutes `--force` ni `--yes`:
no existen como bypass. Los conflictos de archivos generados se revisan
con `update --reconcile` y siguen siendo una decisión explícita.
