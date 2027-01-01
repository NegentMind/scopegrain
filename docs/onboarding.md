# Incorporacion y personalizacion

Guia para incorporar un proyecto a Scopegrain. Todo comando se ejecuta
manualmente; el harness propone, el propietario decide. Para el camino mínimo
verificado hasta la primera tarea cerrada, ver el [quickstart](quickstart.md).

## Prerequisito e instalacion

Node.js 22 o posterior. No hace falta instalar dependencias para usar el
CLI; el servidor MCP si requiere las dependencias declaradas en
`package.json` (`npm install` previo, bajo decision del propietario).

Opciones de instalacion del binario `scopegrain`:

```powershell
# Desde un clon local (hace `scopegrain` disponible globalmente en PATH):
npm install
npm link
scopegrain --version

# O sin instalar globalmente, desde la raiz del clon:
node ./bin/scopegrain.mjs --version
```

## Configuracion global vs configuracion de workspace

Scopegrain separa **preferencias globales de onboarding** (nivel usuario) de
la **autoridad operativa del proyecto** (nivel workspace):

- **Global de usuario (opcional):** `~/.config/scopegrain/config.json`
  (sobrescribible con `XDG_CONFIG_HOME` o `SCOPEGRAIN_USER_CONFIG`; usar
  `SCOPEGRAIN_USER_CONFIG=none` para ignorarla). Solo guarda defaults de
  onboarding (`locale`, `hosts`, `methodology`, `versioning`). Rechaza
  permisos, comandos de verificacion o rutas absolutas de proyecto.
- **Workspace (autoritativa):** `.scopegrain/config.json`. Una vez
  inicializado un proyecto, el runtime
  lee **100% del workspace** y nunca mezcla cambios globales.

Orden estricto de precedencia durante `init` (respuestas efectivas):
`workspace existente > --answers FILE > senales del repo (hosts) > config global de usuario > policy/onboarding-defaults.json`.
El nivel "senales del repo" se consume solo en la via no interactiva
(`--defaults`); el asistente interactivo propone por pregunta desde
`workspace existente > config global de usuario > defaults autorados`
(nombre del directorio, lista completa de hosts, propuestas de policy)
y deja la deteccion a `inspect`/`investigate` — las sugerencias nunca
se imponen sobre una respuesta humana.

```powershell
scopegrain config path
scopegrain config show
scopegrain config set --input user-defaults.json --apply
```

## Flujo recomendado

1. **Inspeccionar** (solo lectura):

   ```powershell
   node .\bin\scopegrain.mjs inspect --project "C:\ruta\mi-proyecto"
   ```

   El JSON resultante muestra stacks detectados por manifiestos, evidencia
   (rutas relativas), comandos propuestos con `approved:false`, fingerprint
   y advertencias. Nada se ejecuta ni se escribe.

2. **Inicializar** (interactivo o con respuestas):

   ```powershell
   node .\bin\scopegrain.mjs init --project "C:\ruta\mi-proyecto"
   node .\bin\scopegrain.mjs init --project "C:\ruta\mi-proyecto" --answers "C:\ruta\answers.json"
   node .\bin\scopegrain.mjs init --project "C:\ruta\mi-proyecto" --answers "C:\ruta\answers.json" --apply
   ```

   - Interactivo: la primera pregunta es el idioma (`locale`, `es`/`en`)
     y el asistente es bilingue — todos los prompts siguientes se emiten
     en el idioma elegido. Pregunta nombre, anfitriones, metodologia,
     ruta de configuracion, las catorce rutas (siete de artefactos, seis de
     workspace f2-folders y el area scratch) y ocho decisiones de versionado
     (incluida la subcategoria reviews);
     muestra el plan de archivos completo y pide confirmacion
     (`Crear estos archivos?` / `Create these files?`, defecto `no`).
     Responder `no` aborta sin escrituras: la sesion del asistente
     que el run creo (para reanudar interrupciones) se descarta junto a
     sus directorios vacios; una sesion preexistente se conserva.
   - Con `--answers`: sin `--apply` es solo vista previa (dry-run);
     `--apply` autoriza exclusivamente la creacion de archivos nuevos.
     Una lista de anfitriones vacia (`hosts: []`) es valida y declara un
     proyecto sin superficie de agente: no se emiten archivos por host.
     No equivale al anfitrión `generic` (scaffold MCP explicito), que
     `--defaults` usa como minimo declarado cuando no detecta ninguno.
   - Con `--defaults`: init no interactivo — las respuestas son las
     sugerencias de `investigate` mas los valores por defecto del
     asistente, de punta a punta (el flag ES el consentimiento). En un
     proyecto ya inicializado se replica la config existente y resulta
     el re-init no-op habitual. `--apply` sigue siendo el gate de
     escritura; `--defaults` es mutuamente excluyente con `--answers`
     y no crea ni reanuda sesiones del asistente.
   - No existen `--yes` ni `--force`; se rechazan explicitamente.
   - Ejemplo de respuestas: `examples/answers.json`; estructura:
     `schemas/answers.schema.json`. El esquema solo documenta forma; la
     contencion y los symlinks se validan en runtime.

3. **Archivos generados** (junto a la config, por defecto `.scopegrain/`):

   | Archivo | Origen |
   | --- | --- |
   | `config.json` | Respuestas validadas + resumen de discovery |
   | `instructions.md` | `templates/project-instructions.md` |
   | `agent-manual.md` | `templates/agent-manual.md` (manual interno de uso por agentes: MCP, skills, prompts, workflow packets, ciclo de tarea y gate) |
   | `discovery.json` | Resultado completo de inspect |
   | `task-contract.md` | `templates/task-contract.md` (verbatim) |
   | `integrations/<host>-mcp.json` o `.toml` | `src/hosts/render.mjs` |
   | `catalog.json` | Manifest proyectado con rutas del espacio generado |
   | `commands/`, `agents/`, `skills/`, `rules/`, `references/`, `profiles/` | Fuentes canonicas del catalogo activo |
   | `policy/workflow.json`, `policy/operation-limits.json`, `policy/methodology.json` | Politicas canonicas de referencia, no overrides del runtime |
   | `.gitignore`, `integrations/gitignore-proposal.txt` | Preferencias por categoria; no alteran el ignore de raiz |
   | `integrations/native/` | Puentes nativos y plan de activacion manual |
   | `AGENTS.md` (raiz) | `templates/entrypoint.md`, segun anfitriones seleccionados; declara `agent-manual.md` y la obligacion de leerlo antes de trabajar |
   | `CLAUDE.md` (raiz) | `templates/entrypoint.md`, si hay host claude |

   `update` refresca el bloque gestionado de `AGENTS.md`/`CLAUDE.md` y crea o
   reconcilia `agent-manual.md` como cualquier archivo generado (idempotente).
   Los fragmentos en `integrations/` son propuestas machine-local para
   revisar y fusionar manualmente en la configuracion del anfitrion; las
   skills portables se instalan como copias bajo el directorio de la config,
   no se registran en directorios nativos del anfitrion.
   Los puentes nativos tambien permanecen dentro de `integrations/native/`
   hasta su revision y activacion manual; no se copian a raices de host.

4. **Verificar estado**: `doctor` valida config, rutas, archivos generados y
   vigencia del fingerprint sin ejecutar nada. Cada check fallido lleva un
   campo `fix` con el comando o la acción de reparación — proponlo al owner
   en lugar de ejecutar escrituras sin autorización.

   ```powershell
   node .\bin\scopegrain.mjs doctor --project "C:\ruta\mi-proyecto"
   ```

## Divulgacion progresiva: defaults visibles y proximo paso

Cada salida del CLI es JSON y añade solo lo necesario para el paso siguiente:

- `init --defaults` (sin terminal) imprime las `answers` efectivas que aceptó:
  hosts detectados (o el minimo declarado `generic`), metodologia `organic-sdd`,
  versionado en `false` y rutas bajo `.scopegrain/`. Tras `init --apply` la
  respuesta añade `nextSteps` con los cinco comandos siguientes (`doctor`,
  `context`, primera tarea, visor y perfil MCP `core`); el mismo bloque aplica
  a `init --guided --apply`.
- `doctor` añade `nextSteps`: cada check no-ok con su `fix`, primero fallos y
  despues avisos, con tope de 8. Con `status: "ready"` el array queda vacio.
  Los avisos con `severity: "warning"` (`failures: 0`) no bloquean.
- `scopegrain --help` y `<verbo> --help` son la via corta para descubrir flags
  (`--full` añade esquema de entrada, ejemplo, codigos de salida y notas).
- El servidor MCP anuncia el catalogo `full` por defecto; `--tools core` limita
  la superficie al subconjunto diario y activa el resto bajo demanda con
  `scopegrain_find_tool` (ver [MCP](mcp.md)).
- El visor abre con las vistas por defecto; la vista experimental GitHub/Repo
  solo aparece con `experimental.viewer.repo: true` (ver [visor](viewer.md)).
- Las preguntas personales (`init --guided --personal`) son opt-in: cada una
  explica sus opciones y propone un default recomendado; una respuesta vacia
  conserva el default.

## Siguientes pasos tras `doctor`

Con la configuracion y los archivos generados sanos, el orden habitual es:

1. **Paquete de contexto de sesion** — `context` es el punto de entrada
   read-only de cada sesion: devuelve instrucciones, config, `locale`,
   el archivo `.scopegrain/context.md` del propietario, resumen de
   tareas, metas abiertas, sesiones reanudables y eventos pendientes del
   journal. Los anfitriones activados lo invocan al inicio segun la
   instruccion generada en `AGENTS.md`/`CLAUDE.md`.

   ```powershell
   node .\bin\scopegrain.mjs context --project "C:\ruta\mi-proyecto"
   ```

   ```bash
   node ./bin/scopegrain.mjs context --project /ruta/mi-proyecto
   ```

2. **Activar puentes de anfitrion** — `init` solo genera propuestas bajo
   `integrations/` e `integrations/native/`; nada llega a las raices del
   anfitrion hasta que el propietario las revisa y ejecuta
   `host activate --apply`. Usarlo cuando se quiera que un host concreto
   cargue las skills, agentes o fragmentos MCP generados; es
   machine-local y escribe en raices del host fuera de `.scopegrain/`,
   por eso exige `--apply` explicito tras revisar la vista previa.
   OpenCode V2 es el anfitrion soportado principal: `host activate --apply`
   crea `.opencode/skills|agents|commands` y el archivo project-local
   `.opencode/opencode.json` con `mcp.servers.scopegrain` activo
   (`disabled: false`), que OpenCode fusiona junto a `opencode.jsonc` /
   `opencode.json` de la raiz sin que Scopegrain toque esos archivos raiz. El
   fragmento `.scopegrain/integrations/opencode-mcp.json` (`disabled: true`)
   queda solo como fusion manual opcional si prefieres configurar la raiz
   (ver [guia OpenCode](opencode-quickstart.md)).

   ```powershell
   node .\bin\scopegrain.mjs host activate --project "C:\ruta\mi-proyecto" --host opencode
   node .\bin\scopegrain.mjs host activate --project "C:\ruta\mi-proyecto" --host opencode --apply
   ```

   ```bash
   node ./bin/scopegrain.mjs host activate --project /ruta/mi-proyecto --host opencode --apply
   ```

3. **Identidad de workspace (opcional)** — `workspace init` enrola el
   descriptor de workspace (areas, bindings internos) que exigen los
   registros owned (`capture`, `specification`, `design`, `outcome`),
   los savepoints y las operaciones de journal. `context` no lo exige:
   sin descriptor declara `workspace.enrolled:false` con el `fix` en vez
   de fallar. Con solo tareas ligeras no hace falta; conviene crearlo
   antes de la primera captura o spec owned. Detalles en la seccion
   siguiente.

4. **Primera tarea** — `task create` (vista previa, luego `--apply`)
   crea el registro en `PLAN`, revision 0. Las transiciones avanzan el
   ciclo `PLAN -> ACT -> VERIFY -> EVALUATE -> REVIEW -> ACCEPT -> CLOSE`
   con CAS por `--revision`; las aristas, la evidencia y las
   disposiciones estan en [flujo de tareas](task-workflow.md) y el
   recorrido completo en [primeros pasos](getting-started.md).

   ```powershell
   node .\bin\scopegrain.mjs task create --project "C:\ruta\mi-proyecto" --input task.json --apply
   ```

   ```bash
   node ./bin/scopegrain.mjs task create --project /ruta/mi-proyecto --input task.json --apply
   ```

5. **Verificacion acotada** — `verify discover` infiere candidatos
   desde los manifiestos reales; `verify add`/`approve` los ponen en
   lista blanca y `verify run` solo ejecuta aprobados (argv literal,
   nunca shell). Registrar aqui el comando de pruebas del proyecto lo
   deja disponible como evidencia en las transiciones.

   ```powershell
   node .\bin\scopegrain.mjs verify discover --project "C:\ruta\mi-proyecto"
   ```

## Identidad de workspace

Tras crear la config, el enrolamiento es explicito y separado de `init`:

```powershell
node .\bin\scopegrain.mjs workspace init --project "C:\ruta\mi-proyecto"
node .\bin\scopegrain.mjs workspace init --project "C:\ruta\mi-proyecto" --apply
node .\bin\scopegrain.mjs workspace show --project "C:\ruta\mi-proyecto"
```

Sin `--apply`, `workspace init` solo presenta un plan y sus IDs no quedan
reservados. Las areas son opcionales/opt-in: sin `--input` el descriptor se
crea con **cero areas**; para declararlas, `--input FILE` acepta un archivo
JSON como `{"areas":[{"key":"api","name":"API"}]}`. El descriptor se guarda en `paths.state/workspace.json`,
incluida una ruta de estado personalizada. `show` no lo crea.

Si ya existe, una solicitud vacia o con las mismas areas por clave y nombre
conserva sus bytes; una especificacion distinta produce `WORKSPACE_CONFLICT`.
`WORKSPACE_NOT_FOUND` indica ausencia (el paquete `context` la declara como
marcador; los comandos que exigen binding fallan con el codigo); un binding
interno cuya metadata haya cambiado o desaparecido falla con
`WORKSPACE_STALE`. Los IDs y las areas son declaraciones de alcance, no
identidad autenticada ni permisos del sistema.
Este bloque no conecta VantaDB, journal, sincronizacion o autorizacion MCP.

## Personalizacion

- La metodologia se pregunta despues de los anfitriones y antes de la ruta
  de configuracion. Para un proyecto interactivo nuevo se propone
  `organic-sdd`; una seleccion invalida se vuelve a preguntar y cancelar la
  confirmacion final no aplica archivos.
- Modos: `manual`, `organic-sdd`, `sdd`. Respuestas/config antiguas sin campo
  se normalizan a `manual` sin reescribir bytes. No se deben omitir respuestas
  para degradar un proyecto que ya usa otro modo: la diferencia es conflicto.
  Ver [Organic y SDD](internal/methodology.md).

- Todos los artefactos operativos se proponen dentro de `.scopegrain/`:
  planes, task files, reports/reviews, research, decisions, memory y state.
  La documentacion destinada a usuarios del producto es un entregable
  distinto y conserva las convenciones de ese proyecto.
- Se pregunta por separado si versionar plans, tasks, reports, reviews,
  research, decisions, memory y state. La propuesta conservadora es no.
  El formato de respuestas usa ocho booleanos en `versioning`; los
  archivos antiguos sin ese campo siguen siendo validos con valores false.
- El `.gitignore` del espacio propio cubre categorias locales internas.
  Las rutas custom fuera del espacio producen propuestas para aplicar
  manualmente. Un ignore anidado no deshace un ignore del padre ni
  retira archivos que Git ya seguia; eso requiere decision del propietario.
- El versionado de raices de host y de `.scopegrain/` debe decidirse de
  forma consistente: los puentes activados referencian recursos bajo
  `.scopegrain/`, asi que versionar los puentes ignorando `.scopegrain/`
  deja un clon limpio con referencias colgadas. Las opciones coherentes
  son versionar ambos o ninguno (los puentes se regeneran con
  `host activate`). Los merge targets machine-local (`.mcp.json`,
  `.codex/config.toml`, `opencode.jsonc`, `.devin/config.json`,
  `.agents/mcp_config.json`, `.devin/mcp_config.json`) llevan rutas
  absolutas y se ignoran siempre. La eleccion auto-hospedada de este
  repositorio — raices de host versionadas, `.scopegrain/` ignorado —
  es deliberada: quien contribuye regenera el estado con
  `init`/`update`/`host activate`; no copiarla a ciegas a proyectos
  huesped.
- Config fuera de la ruta por defecto: `--config "ruta/relativa/config.json"`
  en `init` (pregunta interactiva o flag) y en los comandos posteriores.
- Sin `--config`, se usa `.scopegrain/config.json`. Una seleccion
  explicita ausente o invalida no recurre a otra config; directorios sin
  entrada `config.json` no cuentan como config.
- Las rutas de artefactos son relativas al proyecto; no se aceptan destinos
  reservados (`.git`, `node_modules`, `legacy`, `.opencode`). Los fragmentos
  MCP machine-local si pueden contener rutas absolutas de la instalacion y
  del proyecto. Moverlos requiere revision/rebind explicito, no sustitucion
  silenciosa ni una promesa de portabilidad de esas rutas.
- Cambiar respuestas despues de init requiere reconciliacion manual: una
  config existente con respuestas distintas produce error explicito.

## Decisiones personales guiadas (`init --guided --personal`)

El onboarding guiado puede preguntar, de forma **opt-in**, las ocho
decisiones personales que antes vivian dispersas en la configuracion legacy
del harness. Cada pregunta explica sus 2-4 opciones y propone un default
recomendado derivado de la politica del repositorio (no inventado por el
asistente). Una respuesta vacia conserva el default.

| Familia (`family`) | Opciones | Default recomendado | Destino |
| --- | --- | --- | --- |
| Roster y permisos por rol (`roster-permissions`) | `owner-led`, `domain-scoped`, `shared-surface` | `owner-led` (tabla de roles legacy + `policy/auto-approve.json` vacio) | `config.personal` + registro JSONL |
| Pines de modelo (`model-pins`) | `tiered-escalation`, `single-pin`, `per-role` | `tiered-escalation` (`policy/agent-routing.json`) | `config.personal` + registro JSONL |
| Plugins y estilo (`plugins-style`) | `scopegrain-only`, `host-plugin`, `manual-merge` | `scopegrain-only` (plugins legacy vacio + prohibicion de stacking) | `config.personal` + registro JSONL |
| Sandbox de ejecucion (`sandbox`) | `read-only-specialists`, `workspace-write`, `host-default` | `read-only-specialists` (adaptadores nativos + tabla de roles) | `config.personal` + registro JSONL |
| Scoring de skills (`skill-scoring`) | `declared-tiers`, `relevance-only`, `project-tuned` | `declared-tiers` (tiers/prioridad del catalogo) | `config.personal` + registro JSONL |
| Memoria y rotacion (`memory-rotation`) | `bounded-archive`, `retention-bands`, `keep-all` | `bounded-archive` (`ROTATION.md` + bandas de retencion) | `<configDir>/policy/personal.json` + registro JSONL |
| Checkpoints de pipeline (`pipeline-checkpoints`) | `every-transition`, `per-wave`, `manual` | `every-transition` (transiciones con CAS y evidencia del journal) | `<configDir>/policy/personal.json` + registro JSONL |
| Telemetria (`telemetry`) | `local-derived`, `signed-export`, `off` | `local-derived` (default seguro de retencion: el journal es evidencia) | `config.personal` + registro JSONL |

- `--personal` exige `--guided --scope project`: el registro es parte del
  andamio de init. En `--scope local|user` se rechaza con `INVALID_ARGS`.
- Sin terminal, el conjunto usa el default recomendado (o la decision ya
  registrada); con terminal, cada pregunta se repite hasta recibir una
  opcion valida (id o numero).
- **Personalizacion efectiva:** las seis familias de configuracion se
  persisten validadas en `config.personal`; memoria y checkpoints se
  persisten en `.scopegrain/policy/personal.json`. El registro JSONL
  (`<paths.decisions>/onboarding-personal.jsonl`) queda como procedencia
  append-only. Cada familia cambia comportamiento real: `modelPins` en
  `resolveAgentRouting`; `skillScoring` en `task suggest`/packets;
  `memoryRotation` + `limits.memoryRotation` en la rotacion de worklogs;
  `limits.budgetDefaults` en `effectiveBudgetLimits`; `rosterPermissions` y
  `sandbox` en el frontmatter read-only de agentes nativos; `pluginsStyle`
  en `host activate`; `telemetry=off` bloquea `journal export-telemetry`;
  `signed-export` falla cerrado con `PERSONAL_TELEMETRY_SIGNING_UNIMPLEMENTED`
  porque la firma criptografica por release no esta implementada en este
  runtime; y `pipelineCheckpoints` se expone en los packets
  `context`/`workflow` (la evidencia CAS/journal de transiciones no se puede
  desactivar).
- `policy/personal.json` admite ademas `limits.budgetDefaults` (defaults de
  presupuesto para registros enrolados, siempre topados por el budget de
  tarea/plan), `limits.memoryRotation` (bytes, lineas, TTL en minutos) y
  `skillOverrides` (delta -10..10 por skill para `project-tuned`); es un
  archivo opcional validador cerrado y su ausencia conserva el comportamiento
  historico. `paths.memory` y `versioning.memory` siguen siendo preguntas base
  de init.
- Un archivo de respuestas puede declarar el objeto opcional `personal`
  (las ocho familias son obligatorias si el objeto aparece); `--defaults`
  nunca lo activa.
- El registro JSONL es append-only por convencion: una re-ejecucion con las
  mismas decisiones es no-op y una decision distinta falla con
  `INIT_CONFLICT` en vez de reescribir la decision del propietario.
- Nunca se escribe en el inventario legacy ni en `.opencode/`: los destinos
  son la configuracion y la politica del proyecto.

## Re-init y cambios de manifiestos

- Reejecutar `init` con la misma config y respuestas es no-op si todos los
  contenidos generados coinciden. El resultado es honesto: `applied:false`
  cuando nada se escribio, `files` lista solo los destinos escritos y
  `counts` reporta `{create,noop,conflict}` con la misma forma que
  `update`.
- Esa propiedad supone las mismas fuentes canonicas del harness.
  Al actualizar Scopegrain pueden aparecer conflictos de contenido
  generado; no existe `--force` para sobrescribirlos ni migracion automatica.
  Un snapshot OpenCode V1/V2 anterior puede bloquearse con `PLAN_CONFLICT`;
  se conservan todos sus bytes y archivos V1.
  Para archivos generados divergentes bajo el directorio de la config,
  `update --reconcile` reescribe solo ese conjunto y re-pinea discovery;
  nunca toca el resto de la config, los archivos de raiz ni contenido ajeno
  (ver [ciclo de vida](lifecycle.md)).
- Si los manifiestos cambiaron (fingerprint distinto), `init` se detiene con
  conflicto sobre `config.json`/`discovery.json`; `doctor` ademas reporta
  `changedDiscovery:true` para avisar antes.
