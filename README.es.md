# Scopegrain

Harness portable de ingenieria proporcional para agentes de IA.

Version documentada por este README: Scopegrain 0.2.0 (`package.json`; Node.js 22 o posterior).

## Que es Scopegrain

Scopegrain es un harness local de ingenieria, neutral respecto del proyecto, para agentes de codigo: convierte solicitudes en trabajo con contrato, alcance, estado, evidencias, revision y continuidad, guardado localmente bajo `.scopegrain/`. El nucleo no ejecuta modelos ni agentes: el agente anfitrion investiga y ejecuta el trabajo autorizado, y el propietario decide limites, ubicaciones, permisos y excepciones. Ver el [contrato del producto](docs/product-contract.md) y el [mapa de capacidades](docs/capability-map.md).

Scopegrain ayuda a equipos y operadores que usan agentes de codigo a
organizar trabajo entre proyectos y sesiones sin depender de un unico
anfitrion. Separa el contexto y los contratos de trabajo de las
convenciones de cada herramienta, y ofrece una ruta ligera o formal segun
los hechos y riesgos declarados.

## Para quien es y para quien no es

- **Para:** equipos y operadores que usan agentes de codigo en varios proyectos y sesiones y quieren contratos neutrales respecto del anfitrion, estado local y gates explicitos de evidencia/revision.
- **No para:** quien espere que Scopegrain ejecute modelos o agentes de forma autonoma o actue como sandbox; no hay ejecutor de modelos y ninguna evaluacion de producto afirma que Scopegrain mejore los outputs de los agentes (ver [anfitriones y limites de confianza](#anfitriones-y-limites-de-confianza) y [Verificacion](#verificacion)).

## Inicio

Se requiere Node.js 22 o posterior. El CLI usa modulos nativos; el servidor
MCP opcional requiere las dependencias declaradas en `package.json`.

### Instalacion global (desde un clon local) — origen vs destino

Dos directorios, con roles distintos:

- **Origen** = tu clon local del harness Scopegrain. Ahi se instala y se
  enlaza el CLI, una sola vez.
- **Destino** = el proyecto del usuario donde vas a trabajar (donde
  correra `init` mas abajo). Ahi no se instala nada de Scopegrain: **no**
  ejecutes `npm install` ni `npm link` en el destino — en un directorio
  vacio `npm install` audita paquetes y no crea ningun archivo de
  Scopegrain, y `npm link` falla sin manifiesto.

```powershell
# Directorio de ORIGEN (el clon del harness; clone solo la primera vez)
git clone https://github.com/NegentMind/scopegrain.git
cd scopegrain
node --version                                            # esperado: v22 o superior
npm install
npm --prefix viewer install
npm run build:viewer
npm link
scopegrain --version                                      # esperado: version 0.2.0
```

En Unix (bash/zsh) la secuencia de origen es identica:

```bash
# Directorio de ORIGEN (el clon del harness; clone solo la primera vez)
git clone https://github.com/NegentMind/scopegrain.git
cd scopegrain
node --version                                            # esperado: v22 o superior
npm install
npm --prefix viewer install
npm run build:viewer
npm link
scopegrain --version                                      # esperado: version 0.2.0
```

El build del visor es necesario para que `view` sirva la interfaz
(sin el, solo responde la API). El paquete aun no esta publicado en
npm: instala desde un clon hasta que haya una release publicada (ver
el [runbook de release](docs/release-runbook.md)).

### Inicio rapido en cualquier proyecto (4 comandos, directorio de destino)

```powershell
scopegrain init --project "C:\ruta\mi-proyecto" --defaults --install-hooks --apply
scopegrain doctor --project "C:\ruta\mi-proyecto"
scopegrain workspace init --project "C:\ruta\mi-proyecto" --apply
scopegrain view --project "C:\ruta\mi-proyecto"
```

En Unix (bash/zsh), desde el proyecto de destino:

```bash
scopegrain init --project "path/to/my-project" --defaults --install-hooks --apply
scopegrain doctor --project "path/to/my-project"
scopegrain workspace init --project "path/to/my-project" --apply
scopegrain view --project "path/to/my-project"
```

Resultado esperado en un destino limpio: `scopegrain --version` reporta `0.2.0`, y el `doctor` ejecutado justo despues de `init` termina con resumen `"status": "ready"` y `"failures": 0`. Despues, `doctor` puede reportar `needs-attention` con `"failures": 0` por warnings legacy: ese estado no bloquea la operacion diaria, no es un fallo. La definicion exacta de verde por contexto esta en [Verificacion](docs/verification.md#verde-por-contexto-ready-frente-a-needs-attention-por-legacy), y el ejemplo ejecutado de `evidence.json` para la primera tarea cerrada esta en [Quickstart](docs/quickstart.md).

`--install-hooks` es consentimiento explicito para artefactos hook-gate de
anfitrion; nunca instala MCP, skills ni configuracion global del anfitrion.
Ver [Quickstart](docs/quickstart.md) para la primera tarea cerrada y la
metrica de exito de menos de 10 minutos.

Sin enlace global, invoca `node ./bin/scopegrain.mjs ...` desde la raiz del
repositorio. Puedes guardar defaults globales opcionales de onboarding en
`~/.config/scopegrain/config.json` con `scopegrain config set --input FILE --apply`
(solo `locale`, `hosts`, `methodology`, `versioning`); **la configuracion del
workspace siempre prevalece** en runtime y re-init. Ver
[Incorporacion y personalizacion](docs/onboarding.md).

`inspect` no escribe ni ejecuta los comandos que descubre: es la
instantanea acotada de manifiestos que `init` guarda como
`discovery.json`. `investigate` es el analisis semantico profundo
(topologia, plataformas, pruebas, senales de anfitrion) que ademas
propone respuestas de init. `init` interactivo
pregunta por la configuracion, muestra los archivos propuestos y solicita
confirmacion explicita; la respuesta por defecto es no. `doctor` revisa el
estado de la configuracion y los archivos generados.

Tambien se puede usar un archivo de respuestas:

```powershell
node ./bin/scopegrain.mjs init --project "C:\ruta\mi-proyecto" --answers "C:\ruta\respuestas.json"
```

Con `--answers` y sin `--apply`, `init` solo presenta el plan. Agregar
`--apply` autoriza la creacion de los archivos propuestos, no la ejecucion
de comandos ni el reemplazo de contenido existente. `--yes` y `--force` no
son opciones de bypass. Las rutas de artefactos deben permanecer dentro del
proyecto; una configuracion alternativa se indica con `--config`.
La config predeterminada es `.scopegrain/config.json`; si solo existe
`.scopegrain/config.json`, se usa sin migrarla. Si existen ambas entradas,
se requiere `--config` explicito; una ruta explicita no tiene fallback.
Consultar el [ejemplo de respuestas](examples/answers.json) y su
[esquema](schemas/answers.schema.json).

Para operaciones del journal, consulte la
[guia de recuperacion explicita](docs/journal-recovery.md). Para notas de
captura tipadas con ownership probado, consulte
[capturas selectivas](docs/captures.md). Para la prueba de ownership
compartida de creaciones (`capture`, `spec`, `design` y `report`, todos
revision 0), consulte
[creacion con ownership probado](docs/record-ownership.md).
El CLI `specification create|show --owned` es opt-in explicito y conserva
el modo legacy por defecto. `design create` y `outcome create` tambien
aceptan `--owned` opcional; `design show` y `outcome show` lo requieren.
Sin ese flag, las creaciones conservan sus entradas y resultados legacy,
sin autodeteccion ni enrolamiento implicito. Las lecturas genericas
`artifact show design UUID` y `artifact show report UUID` siguen siendo
estructurales, no pruebas de ownership.

Los stores tipados `createOwnedDesignStore(ctx, { areaIds })` y
`createOwnedOutcomeStore(ctx, { areaIds })` reciben respectivamente
`{ areaIds, design }` y `{ areaIds, outcome }` y exponen `prepare`, `create`
y `get`. Requieren workspace enrolado y areas solicitadas explicitamente;
los grants locales para todas las areas no sustituyen la autorizacion
all-of. El design exige una spec V2 estructurada con binding de hash
valido, no ownership del padre. Crear un outcome exige una tarea formal
real en REVIEW, verification y bindings sanos; leer su report probado no
revalida la elegibilidad actual para ACCEPT. Los gates siguen evaluando
vigencia. No se activan productores, hooks ni integraciones nativas.

> Traducción al español del README canónico en inglés (`README.md`). La
> versión en inglés prevalece.
> Pareja de docs: el inglés en `docs/en/` es canónico (decisión 672);
> `docs/` mantiene la traducción al español del núcleo de usuario (producto
> y operador), y los espejos españoles restantes se conservan como
> traducciones declaradas mientras el gate de paridad bilingüe los exija.
> Los ADR bajo `docs/adr/` siguen siendo canónicos en español por excepción
> declarada. Las instrucciones internas/canónicas se mantienen en inglés;
> los registros operacionales generados siguen `config.locale`.

## Por que Scopegrain

- **Portable entre agentes de codigo:** mantiene reglas del proyecto,
  historial de tareas y contratos de verificacion neutrales respecto del
  anfitrion; las integraciones reales quedan acotadas por la matriz de
  soporte inferior.
- **Rigor proporcional (ODD):** los cambios acotados siguen una ruta ligera;
  los cambios riesgosos o ambiguos exigen automaticamente especificacion,
  diseno, aprobaciones HITL e informe de resultado.
- **Autoridad explicita e integridad fail-closed:** nada escribe sin
  `--apply`, los comandos descubiertos nunca se autoejecutan, locks/CAS y el
  journal local evitan corrupcion silenciosa y toda mutacion deja traza. Los
  gates instalados en el anfitrion cubren tools edit+exec donde una
  superficie del anfitrion esta cableada (`gateCoverage` en
  `policy/operation-limits.json`, ADR 0008); red, MCP y UI del anfitrion
  quedan fuera del gate y las lecturas fuera por diseño.
<!-- GENERATED:readme-visibility -->
- **Visibilidad inmediata:** un visor web local
  (`scopegrain view`, 19 vistas, ES/EN) y un servidor MCP de 56 tools
  mantienen alineados a operadores y agentes sin salir del repositorio.
<!-- /GENERATED:readme-visibility -->

El producto se llama Scopegrain. `scopegrain` es la entrada CLI y el
nombre del servidor MCP (tools `scopegrain_*`). La configuracion del
proyecto vive en `.scopegrain/config.json`; no se honran rutas legadas.

## Para el operador humano

Scopegrain esta pensado para el agente: el agente de codigo consume el
paquete de sesion (`context`), las tools MCP y el resto de los verbos
CLI internamente. El operador humano no necesita aprender toda la
superficie de comandos — solo los verbos siguientes.

| Momento | Comando | Que hace |
|---|---|---|
| Defaults globales | `config show` / `config set` | Defaults globales opcionales de onboarding (`~/.config/scopegrain/config.json`); la config del workspace siempre prevalece |
| Primera adopcion | `init` | Onboarding interactivo: detecta el stack, pregunta donde ubicar cada categoria de archivos generados y muestra cada archivo antes de escribirlo |
| Chequeo de salud | `doctor` | Diagnostica configuracion, archivos generados, journal, stores, hooks, deps MCP, artefactos de usuario e integraciones — solo lectura, nunca repara en silencio |
| Reinvestigacion | `investigate --diff` | Compara la evidencia actual del proyecto con las decisiones de descubrimiento registradas y reporta que cambio |
| Estructura del codigo | `structure status` / `refresh` | Comprueba frescura stat-only o reconstruye el indice estructural solo si esta obsoleto (`context` sigue siendo solo lectura) |
| Panel | `view` | Lanza el dashboard web local (<!-- GENERATED:readme-viewer-count -->19<!-- /GENERATED:readme-viewer-count --> vistas, ES/EN); de solo lectura por defecto — sus escrituras opt-in son los editores gobernados de configuración del proyecto, configuración global del usuario (solo defaults de onboarding, nunca un workspace) y datos del proyecto en la vista Sistema (`--allow-config-write`, `--allow-global-config-write`, `--allow-data-write`), y los recursos del catálogo se editan desde la CLI |
| Verificacion | `verify approve` + `verify run` | Pone un comando de verificacion en lista blanca y luego ejecuta solo comandos aprobados con salida acotada |
| Decisiones | `approval answer` | Resuelve aprobaciones humanas pendientes |
| Intake de solicitudes | `intake.mode` en `.scopegrain/config.json` | `off\|capture\|suggest\|auto` — clasifica cada solicitud y persiste un registro; edita la clave `"intake"` directamente (no es pregunta del asistente ni llega por `--answers`) |

## Visor web de solo lectura por defecto

Ejecuta `scopegrain view --project .` para inspeccionar tareas, planes DAG,
olas de ejecucion persistidas, metas, sesiones, aprobaciones, artefactos,
diario y salud del sistema en espanol o ingles. Consulta
[Visor y API](docs/viewer.md) para la matriz completa de que
puede/no puede hacer el usuario y los endpoints.

- Video recorrido completo (EN + ES): [`docs/assets/viewer-walkthrough.webm`](docs/assets/viewer-walkthrough.webm)

> Pendiente de recaptura: las capturas y el video siguientes son anteriores al rediseño del visor del 2026-12-16; los ficheros se conservan como evidencia histórica.

![Visor de Scopegrain — Espacio de trabajo](docs/assets/viewer-workspace-es.png)

![Visor de Scopegrain — Tareas](docs/assets/viewer-tasks-es.png)

Todo lo demas es maquinaria del agente. Limites que conviene conocer:

- Nada escribe sin `--apply` o una confirmacion explicita; no existe
  bypass `--yes`/`--force`.
- Los comandos descubiertos en los manifiestos del proyecto nunca se
  ejecutan.
- El acceso a red, `git push` y la activacion de fragmentos de host
  siempre requieren consentimiento explicito.
- El estado operativo vive bajo `.scopegrain/` por defecto;
  `context.md`
  ahi es el archivo de notas persistentes del owner — los agentes lo
  leen, no lo editan.
- El visor es de solo lectura por defecto; sus escrituras opt-in son los
  editores gobernados de configuración del proyecto, configuración global del
  usuario y datos del proyecto (la API conserva cuatro PUT opt-in: catálogo
  tras `--allow-write`, campos de configuración del proyecto tras
  `--allow-config-write`, datos del proyecto tras `--allow-data-write` y
  defaults de onboarding globales del usuario tras
  `--allow-global-config-write`, que nunca tocan un workspace).
  Las mutaciones de catálogo pasan por la CLI, y el resto por la CLI o las
  tools MCP bajo los gates del workflow.

## Flujo de trabajo

1. **Descubrimiento de solo lectura.** Inspeccionar manifiestos e
   instrucciones con limites de lectura; los comandos encontrados se
   presentan como propuestas y no se ejecutan automaticamente.
2. **Incorporacion y aprobacion.** Elegir anfitriones, metodologia, rutas y
   preferencias de versionado. Revisar la vista previa y confirmar antes de
   crear archivos. La aprobacion de archivos no autoriza otras operaciones.
3. **Contexto y snapshots.** Consultar el catalogo de procedimientos, roles,
   skills, reglas y perfiles. El proyecto conserva un snapshot de recursos
   para construir paquetes de contexto sin activar agentes.
4. **Tareas y planes proporcionales.** Registrar contratos, alcance y estado;
   organizar dependencias en un DAG. Organic Driven Development (ODD) usa
   una ruta ligera o SDD formal segun los hechos declarados.
5. **Evidencia, revision y aceptacion.** Registrar verificaciones y review
   o waiver. La ruta formal vincula especificacion, design, asignaciones,
   aprobaciones e informe vigente antes de aceptar una tarea.
6. **Continuidad y recuperacion.** Consultar el estado, reanudar sesiones
   registradas y diagnosticar recursos del snapshot sin repetir comandos ni
   activar trabajo automaticamente.

El descubrimiento no demuestra comprension semantica del codigo. La persona
o el agente debe investigar y decidir que verificaciones son apropiadas.
Las reglas del proyecto y los permisos del propietario prevalecen sobre las
sugerencias del harness.

## Organic y SDD

La metodologia se selecciona al incorporar el proyecto:

| Modo | Uso |
| --- | --- |
| `manual` | Compatibilidad con tareas V1, sin migracion implicita. |
| `organic-sdd` | Ruta ligera o formal segun los hechos declarados. |
| `sdd` | Referencias formales para trabajo de cambio. |

Una configuracion antigua sin metodologia se interpreta como `manual` sin
reescribir sus bytes. En un proyecto interactivo nuevo se propone
`organic-sdd`, sujeto a confirmacion. Los controles de una tarea V2 no se
desactivan por cambiar el modo del proyecto a `manual`.

La clasificacion considera intencion, autorizacion, comprension,
incertidumbre, riesgo y continuidad declarados; no se basa en el numero de
lineas del diff. Una consulta de solo lectura no autoriza cambios. La
autorizacion ausente o rechazada, la comprension insuficiente, la
incertidumbre pendiente o el riesgo desconocido bloquean la ruta de cambio.
Una tarea ligera no requiere inventar artefactos formales.

En SDD, cada tarea formal, incluidas las preparatorias, necesita al menos un
escenario asignado. Un plan debe cubrir todos los escenarios de su
especificacion; las tareas comprueban sus propias asignaciones y sus
dependencias. ACT y ACCEPT revalidan las condiciones y aprobaciones
aplicables. Una consulta metodologica no sustituye permisos humanos ni
permisos del anfitrion. Ver [Organic y SDD](docs/methodology.md).

## Comandos y continuidad

```powershell
node ./bin/scopegrain.mjs catalog list command
node ./bin/scopegrain.mjs pipeline --project "C:\ruta\mi-proyecto" --mode plan
node ./bin/scopegrain.mjs plan create --project "C:\ruta\mi-proyecto" --input plan.json
node ./bin/scopegrain.mjs plan next entrega --project "C:\ruta\mi-proyecto"
```

La misma secuencia en Unix (bash/zsh):

```bash
node ./bin/scopegrain.mjs catalog list command
node ./bin/scopegrain.mjs pipeline --project "path/to/my-project" --mode plan
node ./bin/scopegrain.mjs plan create --project "path/to/my-project" --input plan.json
node ./bin/scopegrain.mjs plan next entrega --project "path/to/my-project"
```

Los aliases de workflow, como `pipeline`, `spec`, `audit` o `research`,
entregan procedimientos y contexto; no ejecutan modelos, agentes ni scripts.
Los planes guardan dependencias; los artefactos conservan especificaciones,
designs, informes y otros registros. Las sesiones registran operaciones y
presupuesto explicito; reanudarlas recupera contexto, no repite acciones.
Las creaciones JSON usan vista previa por defecto y requieren `--apply`;
todo verbo mutante previsualiza en seco salvo `--apply` — incluido
`task create` en ambas formas, meta/disposition/note/step/transition,
goal create/transition/update, memory add, journal compact, constitution set y
los verbos VantaDB.

La superficie CLI completa de un vistazo — cada verbo usa vista previa
por defecto y solo escribe con `--apply` (detalle: [referencia CLI](docs/cli-reference.md)):

| Area | Verbos |
|---|---|
| Descubrimiento y ciclo de vida | `inspect`, `investigate`, `init`, `adopt`, `update`, `backup`, `restore`, `uninstall`, `doctor` |
| Registros owned | `task *`, `plan *`, `session *`, `approval *`, `capture *`, `specification *`, `design *`, `outcome *`, `artifact *`, `workspace *`, `journal *` |
| Verificacion | `verify list`, `add`, `approve`, `approve-discovered`, `discover` (`--approve`), `run` (`--fail-on-error`) |
| Catalogo y recursos | `catalog list|show|check|legacy`, `resource search|diagnose|restore-plan|restore`, `methodology check`, `workflow` |
| Anfitriones y superficie | `host activate`, `view`, `mcp` |
| Evaluacion, estructura y migraciones | `assess`, `structure`, `migration`, `rule`, `config`, `savepoint` |
| Superficies de ejecucion declaradas | `dist`, `hooks`, `vantadb`, `eval replay` |
| Aliases de catalogo | `pipeline`, `spec`, `audit`, `research`, `status`, `backlog`, `ship`, `rollback`, `harness`, `webperf`, `cleanCA`, `codeGraph`, `code-simplify` |

Los ejemplos antiguos de tareas y planes sin referencias formales
corresponden a `manual`; el ejemplo de respuestas incluido selecciona
`organic-sdd`. Consultar [workflows y continuidad](docs/workflows.md) y
[flujo de tareas](docs/task-workflow.md) antes de aplicar operaciones.

## Anfitriones y limites de confianza

El soporte de anfitriones es mas estrecho que la cobertura de proyecciones.
Esta matriz declara soporte de producto, no la mera existencia de codigo de
proyeccion. `supported` significa solo que la superficie/version nombrada fue
validada en una sesion real (self-run); no es certificacion independiente,
aval del proveedor ni garantia de equivalencia de permisos o comportamiento.
`self-run` significa que el equipo del proyecto ejecuto el piloto, no un
revisor independiente ni el proveedor del anfitrion. `experimental` significa
que las proyecciones se exponen para evaluacion del owner sin piloto nativo
en sesion real; ninguna proyeccion borrador debe tratarse como soporte
validado. Toda superficie de anfitrion admitida se clasifica exactamente en
uno de estos dos tiers — no existe un tercer estado `absent`: el scaffolding
de adaptador presente en el repositorio se declara `experimental`, nunca
soporte implicito. La misma clasificacion es machine-readable como
`supportTier` en el plan de activacion nativo (`activationPlan.hosts`, por
entrada), en las respuestas prepare/apply de `host activate` y en el check
`host-fragments` de doctor; ver [formatos nativos](docs/native-hosts.md).

| Anfitrion/superficie | Estado | Evidencia y limite |
|---|---|---|
| Devin Local/CLI | `supported` | Validado en una sesion real (self-run) el 2026-11-17; Devin Cloud no es equivalente |
| Antigravity App/CLI | `supported` | Validado en una sesion real (self-run) el 2026-11-19 |
| OpenCode V2 | `supported` | Validado en una sesion real (self-run) el 2026-11-23 contra `opencode v2.3.2` |
| Claude Code | `experimental` | Solo proyecciones/propuestas; sin piloto nativo en sesion real |
| Codex | `experimental` | Solo proyecciones/propuestas; sin piloto nativo en sesion real |
| Antigravity IDE | `experimental` | Propuesta solo de skills; sin piloto nativo en sesion real ni agentes personalizados asumidos |
| Hermes Agent | `experimental` | Solo artefactos provisionales de revision; formato sin verificar y sin piloto nativo en sesion real |
| scaffold MCP `generic` | `experimental` | Solo scaffold local de proyecto; ningun binario de anfitrion validado |
| Cline | `experimental` | Solo proyecciones de adaptador; sin piloto nativo en sesion real |
| Roo Code | `experimental` | Solo proyecciones de adaptador; sin piloto nativo en sesion real |
| Kilo Code | `experimental` | Solo proyecciones de adaptador; sin piloto nativo en sesion real |
| Gemini CLI | `experimental` | Solo proyecciones de adaptador; sin piloto nativo en sesion real |
| Windsurf (Cascade legacy) | `experimental` | Solo proyecciones de adaptador; sin piloto nativo en sesion real |
| GitHub Copilot | `experimental` | Solo proyecciones de adaptador; sin piloto nativo en sesion real — el scaffolding no es soporte de producto validado |
| Cursor | `experimental` | Solo proyecciones de adaptador; sin piloto nativo en sesion real — el scaffolding no es soporte de producto validado |

Los puentes nativos y fragmentos MCP siguen siendo propuestas que requieren
activacion explicita del owner, no una garantia de equivalencia de permisos o
comportamiento. Devin Cloud no se considera equivalente a Local/CLI. Ver
[formatos nativos](docs/native-hosts.md).

- No hay ejecutor de modelos ni ejecucion automatica de agentes o SDK de
  anfitriones. Las instrucciones no son un sandbox ni interceptan todas las
  herramientas nativas.
- Los hook-gates instalados explicitamente evaluan tools de clase edicion
  mediante `task gate` y —donde esta cableado (hoy OpenCode; Claude como
  propuesta manual experimental)— tools de clase ejecucion, delegando
  siempre la decision en el gate. Son control de workflow no adversarial,
  no sandbox: las tools de lectura quedan fuera, red, MCP y UI del
  anfitrion no se interceptan, y los artefactos de Devin/Antigravity hoy
  cablean solo edit (exec declarado no cableado).
- El MCP opcional es mayoritariamente de lectura: consultas mas un conjunto
  acotado de mutaciones journaled (creacion/transicion/meta/disposicion de
  tareas, creacion/transicion de metas, anadidos de memoria, claim de la
  siguiente tarea y creacion/aplicacion de migraciones). No ejecuta shell. Los presupuestos cuentan operaciones
  registradas, no todas las llamadas del anfitrion, tokens ni gasto.
- Los hashes vinculan registros y evidencia declarada; no prueban ejecucion
  real, identidad de actores o revisores, ni el contenido completo del
  worktree. Una review independiente o waiver es una declaracion del proceso.
- Las comprobaciones de rutas y locks no constituyen una transaccion
  serializable entre todos los archivos ni aislamiento del sistema operativo.
  Los cuerpos libres pueden contener datos sensibles y deben revisarse antes
  de persistirse o compartirse.
- No se ejecutan automaticamente comandos descubiertos, instalaciones,
  publicaciones u operaciones Git. Ver el
  [modelo de seguridad](docs/security.md).

## Verificacion

No existe una evaluacion de producto que demuestre que Scopegrain mejora los
outputs de agentes. La evidencia siguiente cubre mecanismos internos del
harness y verificaciones acotadas; no mide calidad de outputs, productividad,
correccion ni resultados para usuarios finales.

La evidencia posterior al roadmap es **evidencia operativa local**, no un
artefacto reproducible distribuido con el repositorio: los originales viven
bajo `.scopegrain/reports/`, ignorado por Git. El resumen verificado combina
ejecuciones locales separadas: `npm run test:fast` termino **1995/1995 en verde** (misma glob
`tests/*.test.mjs` de la suite Node, pero concurrencia 2 — no es el gate
serial `npm test` de release ni el carril completo del viewer); `doctor`
local reporto **38 ok / 2 warnings / 0 failures**; y el quickstart E2E
scriptado cerro su tarea en **8.17 s**. La cifra de quickstart es una
ejecucion scriptada en fixture, no evidencia de onboarding humano. El
benchmark pareado v1 sigue bloqueado sin resultado empirico y el piloto
externo sigue inconcluso: no hay participantes externos ni metricas de
campo. Las integrales intermedias y las tandas anteriores son ejecuciones
separadas; su alcance y resultados historicos estan en
[verificacion](docs/verification.md).
El piloto nativo de Devin Local quedo validado en una sesion fresca
real (self-run) el 2026-11-17 (42 skills `scopegrain-*` y 15 subagentes auto-cargados,
MCP `scopegrain` activo desde `.devin/mcp_config.json`); Antigravity se
piloto primero el 2026-11-18 (activacion `.agents/` aplicada y consumida
por su sesion de agente) y su superficie App/CLI completo el piloto
nativo validado en una sesion fresca real (self-run) el 2026-11-19 (72 skills
`scopegrain-*` y 15 subagentes auto-descubiertos, MCP `scopegrain`
activo desde `.agents/mcp_config.json`, con invocaciones en vivo de
`scopegrain_status` y `scopegrain_catalog_list`). El piloto nativo de
OpenCode V2 quedo validado en una sesion
fresca real (self-run) el 2026-11-23 contra `opencode v2.3.2`: 15/15 subagentes
`scopegrain-*` resueltos, 74 IDs de skill `scopegrain-*` deduplicados con
`.opencode/skills` ganando precedencia sobre `.agents/skills`,
`/scopegrain-status` expandiendo en el composer TUI, el MCP `scopegrain`
exponiendo el inventario de tools registrado entonces (snapshot observado 2026-11-23,
no la superficie actual: la cifra exacta y su reparto read-only/local-write
dependen del inventario de esa fecha y quedan registrados en
[verificacion](docs/verification.md) en lugar de repetirse aqui) con
`scopegrain_status`/`catalog_list`/`list_tasks` invocados en vivo, el rol
read-only bloqueando `edit`/`shell` por ausencia de tool, la
interrupcion/reanudacion sin repetir efectos y la limpieza sin rastros en
la configuracion global de OpenCode. Todas las demas integraciones de
anfitrion permanecen `experimental` segun la matriz de soporte.
Las pruebas no validan todos los anfitriones ni una ejecucion real del
trabajo declarado.
El [workflow de GitHub Actions](.github/workflows/verify.yml) se activa
por despacho manual, por pushes a `develop`/`main` y por PRs hacia
`develop`; su primera ejecucion remota completo con exito el 2026-11-18.

## Codigo y licencia

Licenciado bajo Apache License, Version 2.0 — ver [LICENSE](LICENSE),
[NOTICE](NOTICE) y [AUTHORS](AUTHORS). `package.json` declara los binarios
CLI instalable (`scopegrain`) y una lista acotada de archivos
(incluye `viewer/dist`; excluye `docs/assets` del tarball npm para mantener
el paquete ligero — las imagenes de la documentacion se renderizan en
GitHub, no en npmjs). Cualquier publicacion en registros externos
requiere autorizacion explicita del propietario. La copia heredada bajo
`legacy/opencode/` no esta rastreada y permanece fuera de la distribucion
a la espera de una revision de licencias por pieza (solo estan rastreados
los stubs de procedencia `legacy/README.md` y `legacy/provenance/`).

## Documentacion

- [Índice documental](docs/index.md) — todos los documentos públicos de
  `docs/`, organizados por audiencia (operador, contribuidor, evaluador).
- [MVP: el mínimo producto usable](docs/mvp.md) — qué está soportado de
  verdad, qué es experimental y qué no se promete.
- [Arquitectura](docs/architecture.md)
- [Mapa de capacidades](docs/capability-map.md)
- [Primeros pasos: tutorial de punta a punta](docs/getting-started.md)
- [Incorporacion y personalizacion](docs/onboarding.md)
- [Compatibilidad y fuentes oficiales](docs/compatibility.md)
- [Seguridad y modelo de confianza](docs/security.md)
- [Stack global instalado (ecosistema)](docs/ecosystem.md)
- [Migracion y limitaciones conocidas](docs/migration.md)
- [Destino de comandos, agentes, skills, reglas y referencias](docs/component-migration.md)
- [Flujo de tareas y evidencias](docs/task-workflow.md)
- [Organic, SDD, aprobaciones y limites de evidencia](docs/methodology.md)
- [Workflows y continuidad](docs/workflows.md)
- [Verificacion y reproduccion](docs/verification.md)
- [Capturas selectivas tipadas](docs/captures.md)
- [Creacion con ownership probado](docs/record-ownership.md)
- [Informe completo del sistema](docs/system-report.md)
- [Contrato del producto](docs/product-contract.md)
- [Contrato de implementacion](docs/implementation.md)
- [Ciclo de vida: adopt, update, backup, restore, uninstall](docs/lifecycle.md)
- [Referencia de la superficie CLI](docs/cli-reference.md)
- [Distribucion declarativa: bundles, extensiones y presets](docs/distribution.md)
- [Investigacion semantica acotada](docs/semantic-discovery.md)
- [Visor y API](docs/viewer.md)
- [Procedencia y atestacion del catalogo](docs/provenance.md)
