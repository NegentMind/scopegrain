# Contrato de subagente ACP (experimental)

Estado: **experimental, solo contrato**. Esta referencia documenta un patrón
de delegación observado —exponer un agente externo del Agent Client Protocol
(ACP) a un orquestador OpenCode como subagente cuya única herramienta es
`acp_run`— antes de que exista ninguna implementación de Scopegrain. No
autoriza ningún código, ninguna activación de host, ningún lanzamiento de
subproceso ni ningún routing de modelo. Una adopción futura solo se permite
mediante el piloto acotado de §Criterio de adopción.

Debajo aparecen dos clases de afirmaciones, etiquetadas como tales:

- **Observado** — verificado contra las fuentes de §Fuentes (`docs/acp-agents.md`
  de Slim en un clon local, y la documentación oficial ACP de OpenCode). Cada
  afirmación estructural lleva una cita inline.
- **Declarado (contrato Scopegrain)** — reglas normativas que este proyecto
  impondría a cualquier piloto futuro. Son propuestas a testar por el piloto,
  no hechos sobre ninguna de las dos implementaciones externas.

## Modelo exterior vs selector interior

Existen dos elecciones de modelo independientes y nunca deben confundirse
(Observado, Slim `docs/acp-agents.md:78-86`):

| Elección | Campo | Vive en | Significado |
|---|---|---|---|
| Modelo exterior | `wrapperModel` (o `subagent.model` nativo) | Config del agente OpenCode | El modelo OpenCode que corre el subagente wrapper y llama a `acp_run`. Fijo por agente wrapper; sin fijar, sigue al modelo primario del preset y luego al modelo de sesión (Slim:70). |
| Selector interior | `acp_run.model` | Una llamada a herramienta | La cadena de selector exacta anunciada por el servidor ACP externo para **esta invocación solamente**. No es un `provider/model` de OpenCode; no se lee ni se traduce ningún modelo de sesión del host (Slim:84-86). |

Consecuencias (Observado, Slim:88-99):

- Una llamada posterior puede aportar un selector anunciado distinto sin cambiar
  el modelo exterior del wrapper.
- Omitir `model` usa el default del propio agente externo: no hay selección
  recordada, ni estado de modelo global del proceso, ni mutación del entorno.
- Cada invocación arranca su propio subproceso/sesión ACP, incluidas las llamadas
  paralelas (Slim:97-99). El selector es por tanto estado por invocación, nunca
  configuración ambiental.
- La disponibilidad del selector depende del servidor/versión concretos: no
  adivines alias para otros modelos (Slim:94-96).

Declarado (contrato Scopegrain): los catálogos y los datos de routing siguen
usando solo los tiers abstractos de Scopegrain. Un selector ACP interior es
dato de runtime de un adaptador piloto, nunca una entrada de catálogo, nunca un
ID provider/model en el manifiesto y nunca se escribe de vuelta como estado
global.

## Superficie mínima del wrapper

Observado (Slim:11-14, 23-24, 176-184):

- Cada entrada habilitada en `acpAgents` crea un subagente wrapper ligero.
  Deshabilitar `acp_run` en `disabled_tools` retira la herramienta y sus agentes
  wrapper; deshabilitar un wrapper vía `disabled_agents` deja intactos los demás
  agentes ACP.
- El wrapper solo puede llamar a `acp_run`. Está aislado de las herramientas
  locales normales como `bash`, `edit`, `task`, `webfetch`, `grep` y `glob`.
- Solo el agente wrapper coincidente puede llamar a `acp_run`.
- El plugin pregunta antes de lanzar el subproceso configurado, y los secretos se
  mantienen en variables de entorno pasando solo el mínimo vía `env`
  (Slim:65, 178-184).

Declarado (contrato Scopegrain): la superficie del wrapper es exactamente
{`acp_run`}. Sin `bash`/`edit`/`task`/`grep`/`glob`/`webfetch` directos en el
proceso wrapper, y sin ningún fallback que dé silenciosamente al wrapper una
herramienta local cuando ACP no está disponible. El trabajo que necesita esas
herramientas corre como subagente nativo, no vía ACP (§Cuándo no usar ACP).

Advertencia (Observado, Slim:181-182): el agente ACP externo aún puede correr sus
propias herramientas según su propia implementación y flujo de permisos. El
sandbox del wrapper restringe al *wrapper*, no al proceso externo.

## Flujo stdio por invocación

Secuencia observada del puente (Slim:14-21, 131-145):

1. Comprueba el agente llamante y pide permiso de lanzamiento.
2. Arranca el subproceso ACP configurado vía stdio y envía `initialize`. El puente
   puede intentar la primera entrada anunciada de `authMethods` si el agente
   reporta un error de auth requerida antes de `session/new` (Slim:153-157);
   algunos agentes aún necesitan una configuración manual previa, p. ej. el comando
   de login del propio servidor (Slim:159-166).
3. Crea una sesión con `session/new`. Si se aportó `acp_run.model`, valida el
   selector anunciado y confírmalo con `session/set_config_option`.
4. Envía la tarea con `session/prompt` solo tras una selección exitosa.
5. Recoge el texto `agent_message_chunk` de `session/update` y devuelve el mensaje
   final como resultado de la herramienta. El progreso se emite al host como
   metadato vivo de la herramienta mientras el agente externo trabaja
   (Slim:168-174).

Reglas de validación exacta (Observado, Slim:133-140):

- La respuesta a `session/new` debe anunciar exactamente una opción de
  configuración de selección de modelo (por ID o categoría `model`) que contenga
  el valor exacto solicitado en sus opciones planas o agrupadas.
- Antes de enviar el prompt, `session/set_config_option` debe devolver ese mismo
  ID de opción con exactamente el `currentValue` solicitado.
- Las opciones ausentes o ambiguas, los valores no soportados, los errores del
  setter o las confirmaciones desajustadas detienen la ejecución **sin enviar un
  prompt**. Los protocolos antiguos no se emulan con `session/set_model`, y no hay
  fallback silencioso por defecto.
- La omisión no requiere opciones de configuración de modelo y no envía ningún
  setter.

Timeout/limpieza (Observado, Slim:142-145): el presupuesto de timeout empieza tras
el permiso de lanzamiento y cubre arranque ACP, selección y prompting; abortar
antes del spawn evita el lanzamiento, y un timeout/aborto durante la selección
evita que incluso un acuse tardío dispare un prompt. Todos los caminos esperan la
limpieza del subproceso.

Corroboración de transporte desde la documentación de OpenCode-como-servidor-ACP
(Observado, docs ACP de OpenCode, §Transport,
https://opencode.ai/docs/cli/acp/): el cliente arranca el agente como proceso hijo
y ambos intercambian mensajes JSON-RPC delimitados por newline vía
stdin/stdout, usando la versión 1 del protocolo ACP. Esa página también documenta
opciones de configuración en las respuestas a `session/new` — `model` (modelos
habilitados como `provider/model`, un sufijo opcional `/variant` que fija el
esfuerzo), `effort` y `mode` — fijadas vía `session/set_config_option` (§Config
options). Observa la distinta forma de despliegue: el propio servidor de OpenCode
corre un proceso sirviendo muchas sesiones tras un servidor privado sin puerto,
mientras que el puente Slim arranca un subproceso por invocación (Slim:97-99). No
transfieras las asunciones de ciclo de vida de una forma a la otra.

Honestidad de metadatos (Observado, Slim:147-151): en caso de éxito el puente hace
una llamada de metadatos best-effort con `requestedModel` y `acpModel`, ambos con
el selector ACP exacto solicitado/confirmado. Estos campos observan el acuse del
protocolo, no una prueba del routing final del proveedor; la visibilidad en UI
depende del host y la salida del backend no cambia aunque el callback de metadatos
lance una excepción.

## `permissionMode` ≠ `permission`

Distinción observada (Slim:71-76): son conceptos separados.

- **`permission`** (agentes OpenCode normales custom, built-in y de preset):
  reglas expresivas por herramienta forzadas por el SDK, con soporte de patrones,
  aceptando `ask`/`allow`/`deny`.
- **`permissionMode`** (solo agentes ACP): cómo responde el plugin a las
  solicitudes de permiso del subproceso ACP externo, con opciones más simples
  `ask`/`allow`/`reject`. Default `ask` (Slim:71).

Desde el lado del servidor, la documentación ACP de OpenCode muestra solicitudes
de permiso ofreciendo `allow_once` / `allow_always` / `reject`, y preguntas
enviadas como formularios `elicitation/create` solo cuando el cliente anuncia
`elicitation.form`; si una pregunta no puede mostrarse, se cancela y el modelo
continúa sin respuesta (docs ACP de OpenCode, §Permissions y §Questions). En el
puente Slim, las respuestas correspondientes del lado del host vienen de
`permissionMode` y de la comprobación de permiso de lanzamiento antes del spawn
(Slim:16, 71).

Precedencia declarada (contrato Scopegrain, para cualquier piloto futuro):

1. `permission` es la puerta exterior, del lado OpenCode: si el agente delegante
   puede invocar el wrapper y si el wrapper puede llamar a `acp_run` en absoluto.
   Un `deny`/una denegación `ask` ahí detiene la invocación antes de que exista
   ningún subproceso.
2. `permissionMode` es la política interior, del lado del puente: cómo se responde a
   cada solicitud de permiso que el proceso externo logre enviar tras el
   lanzamiento. No concede nada localmente.
3. Ninguna capa amplía a la otra. `permissionMode: allow` no da al wrapper
   herramientas locales, no salta la comprobación de permiso de lanzamiento y no
   sobrescribe una denegación de `permission`. A la inversa, un `permission`
   permisivo no fuerza al puente a auto-permitir solicitudes: `ask`/`reject`
   siguen aplicando por solicitud.
4. En conflicto, la denegación de cada capa es final dentro de esa capa (gana la
   más restrictiva, capa a capa, nunca una sobrescritura entre capas).

## Riesgo honesto: el selector interior está mediado por LLM

Observado (Slim:101-129): la guía generada para el orquestador pasa una elección
interior explícita dentro del **texto del prompt de delegación**, p. ej. una línea
`Inner ACP selector: <value>` seguida de la tarea. El prompt del wrapper lleva solo
su rol y la distinción exterior/interior; la descripción de la herramienta
`acp_run` posee la sintaxis de llamada. Slim lo dice claramente: la extracción es
**mediada por LLM — no hay un argumento nativo `subagent` ni un parser determinista
para el texto de delegación**. `subagent.model` nativo sigue seleccionando solo el
wrapper exterior y no debe usarse para elegir el modelo ACP interior
(Slim:112-117).

Reglas que el prompt del wrapper debe llevar (Observado, Slim:119-123): nunca
inferir un selector desde su propio modelo, una llamada previa o nombres de modelo
incidentes en el contenido de la tarea; pasar solo un selector interior solicitado
explícitamente; omitir el argumento solo cuando no se solicitó ningún selector
interior.

Superficie de fallo (Observado, Slim:125-129): las sobrescrituras custom de
`prompt` / `orchestratorPrompt` reemplazan las instrucciones generadas y saltan la
guía por defecto de extracción/routing. La herramienta no puede inferir que una
sobrescritura omitió una selección solicitada.

Así que la afirmación honesta es: **en el patrón observado no hay un canal
determinista desde la intención del delegante hasta `acp_run.model`** — un modelo
de lenguaje lee prosa y decide. Ese es el riesgo central de este contrato, y
cualquier piloto debe medirlo en lugar de asumir que desaparece.

Posibles mitigaciones y sus costes (propuestas Declaradas, no features
observadas):

| Mitigación | Qué compra | Coste / riesgo residual |
|---|---|---|
| Formato fijo de bloque de delegación (línea `Inner ACP selector: …`) | Convención barata; auditable en transcripciones | Sigue mediada por LLM; una paráfrasis, traducción o un prompt de sobrescritura custom pueden perder o duplicar la línea. |
| Validación exacta del selector anunciado (ya en el puente, Slim:133-140) | Los selectores no soportados/adivinados fallan cerrados antes de cualquier prompt | Requiere enumerar las opciones anunciadas de cada servidor; los selectores derivan por servidor/versión. |
| Fail-closed ante ambigüedad: múltiples nombres tipo-modelo, marcador ausente pero vocabulario de modelo presente → rechazar u omitir-y-reportar | Convierte ejecuciones silenciosas con modelo equivocado en rechazos visibles | Rechazos falsos; necesita un "vocabulario de modelo" declarado por servidor. |
| Omitir por defecto, nunca inferir (Slim:97-99, 119-121) | La ausencia de una solicitud es un estado definido, no una adivinación | El modelo por defecto puede no casar con la intención; el delegante debe decirlo explícitamente cada vez. |
| Registrar los metadatos `requestedModel`/`acpModel` como evidencia (Slim:147-151) | Auditoría post-hoc de lo confirmado a nivel de protocolo | Best-effort y dependiente del host; observa el acuse, no el routing final del proveedor. |
| Canal nativo tipado (futura API de host/plugin que lleve el selector como argumento real) | Retira la extracción de la prosa por completo | No disponible en el patrón observado; acopla el piloto a una versión concreta de API de host — ese acoplamiento es exactamente lo que debe tasar el piloto de adaptador provisional. |

## Cuándo no usar ACP

Prefiere un subagente OpenCode nativo cuando se cumple cualquiera de esto
(Declarado, derivado de las restricciones observadas anteriores):

- El modelo necesario está disponible nativamente en OpenCode: `subagent.model`
  ya lo selecciona determinísticamente, sin subproceso, sin segundo sistema de
  permisos y sin extracción mediada por LLM.
- La elección de modelo debe ser reproducible o auditable carácter a carácter: la
  selección ACP en el patrón observado depende de la prosa de delegación.
- La tarea necesita herramientas locales directas (`bash`, `edit`, `grep`, …) bajo
  las propias reglas `permission` del agente delegante: el wrapper ACP está
  deliberadamente despojado de ellas (Slim:14, 23-24).
- El servidor externo no anuncia una opción exacta de selección de modelo, requiere
  una auth manual no hecha o no puede lanzarse con el entorno mínimo
  (Slim:133-140, 153-166, 183-184).
- La latencia, el ciclo de vida del proceso o las garantías de limpieza importan más
  que alcanzar ese agente externo concreto: cada invocación paga un arranque de
  subproceso, un round-trip de selección y un teardown (Slim:142-145).

Usa ACP solo cuando el objetivo es precisamente alcanzar un agente externo
compatible con ACP (p. ej. el agente de codificación de otro proveedor) que no está
disponible como modelo OpenCode nativo (motivación Observada, Slim:3-7), y se
cumplen las puertas del piloto de §Criterio de adopción.

## Requisitos del host

Requisitos observados que un host/puente debe satisfacer (tabla de opciones de
Slim Slim:61-72 y flujo anterior; docs ACP de OpenCode §Sessions, §Transport):

- **Un subproceso por invocación** en el patrón puente, incluidas las llamadas
  paralelas; `command` contiene el ejecutable y los flags van en `args`; `env`
  lleva solo los secretos mínimos necesarios (Slim:63-65, 97-99, 183-184).
  (El propio servidor ACP de OpenCode es la forma contrastante: un proceso, muchas
  sesiones, servidor privado, sin puerto de red para ACP.)
- **Directorio de trabajo de la sesión**: `cwd` por defecto es el directorio del
  proyecto actual y puede sobrescribirse, con rutas ACP absolutas (Slim:66).
  OpenCode como servidor ACP igualmente requiere un `cwd` absoluto al crear la
  sesión y usa la configuración de ese directorio —modelos, agentes, comandos,
  skills, instrucciones, plugins, servidores MCP— para la sesión (§Sessions). Un
  piloto debe declarar en qué directorio corre cada sesión; nunca heredar uno
  ambiental en silencio.
- **Permisos y preguntas van al cliente/host ACP**: las solicitudes de permiso se
  responden según `permissionMode` por el puente (Slim:71-76), o, del lado del
  servidor, se ofrecen al cliente con opciones once/always/reject; las preguntas
  llegan al cliente solo vía capacidades anunciadas como `elicitation.form`, en
  caso contrario se cancelan (§Permissions, §Questions). El host debe por tanto
  poder mostrar o auto-responder estas solicitudes bajo política declarada — un
  host headless sin vía de respuesta debe defaultear a `ask`→mostrar o `reject`,
  nunca a permitir en silencio (Declarado).
- **Autenticación primero**: el agente externo puede anunciar `authMethods` y
  requerir auth antes de `session/new`; el login manual puede ser necesario
  (Slim:153-166). El propio servidor de OpenCode usa las credenciales de proveedor
  ya iniciadas vía `opencode auth login` (§Authentication). Declara el estado de
  auth por servidor antes de cualquier ejecución piloto.
- **Timeout y limpieza**: un `timeoutMs` declarado (default `0` = sin timeout en
  Slim, Slim:72) acota arranque + selección + prompting, y todos los caminos
  esperan la limpieza del subproceso (Slim:142-145). Un piloto debe fijar un
  timeout finito; `0` es una comodidad de configuración, no un default de contrato
  (Declarado).

## Criterio de adopción

Declarado (contrato Scopegrain). ACP-como-subagente **no está adoptado** por esta
referencia. Solo puede reconsiderarse tras un piloto acotado en el adaptador
OpenCode, marcado explícitamente como provisional, y solo cuando se cumpla todo lo
siguiente:

1. **Secuencia respetada.** El piloto se sitúa tras el contrato v2 de ejecutor
   externo (tarea 356, `external-runner-contract.md:19-24`: spike de ejecutor →
   este contrato → verificador independiente → CLI de worktree, antes de cualquier
   runner en primer plano). Los informes de ejecución ACP deben mapearse sobre los
   estados de informe de ese contrato; ACP no se convierte en un segundo runner.
2. **Verificación determinista.** Los resultados del piloto los juzga el verificador
   independiente con política determinista (tarea 369), sobre comprobaciones
   tipadas con evidencia acotada — exactitud del selector, casos fail-closed,
   respuestas de permiso, timeout/limpieza, fidelidad de salida— nunca por un juez
   LLM solo y nunca por la propia afirmación de éxito del wrapper.
3. **Frontera de producto respetada.** La frontera de producto Electron/desktop
   (tarea 407) mantiene la shell como un cliente desechable sobre activos existentes
   con **sin runtime de agente propio, sin nuevo relay y sin cambios en el core**:
   ACP pertenece a la capa de host/adaptador como cliente de procesos externos,
   nunca a la shell desktop y nunca al core. Un piloto que necesite cambios en el
   core o en la shell de producto está fuera de alcance por definición.
4. **El piloto sale con evidencia o no sale.** Un servidor ACP externo, `cwd` declarado,
   estado de auth, `permissionMode` y timeout finito; tasa de error de extracción de
   selector medida bajo la convención de bloque de delegación; comportamiento
   fail-closed medido para selectores ausentes/ambiguos/no soportados
   (Slim:133-140). Si la extracción no puede hacerse lo bastante fiable para la clase
   de riesgo elegida, el piloto se archiva y los subagentes nativos permanecen como
   mecanismo (ver también la tarea 431, que cruza esta referencia al evaluar hosts
   externos).

Hasta que ese piloto exista y pase, la postura correcta de Scopegrain es:
patrón documentado, sin implementación, sin promoción en el manifiesto más allá de
registrar esta propia referencia experimental.

## Fuentes

- Slim (oh-my-opencode-slim), `docs/acp-agents.md`, clon local
  `~/repos/oh-my-opencode-slim/docs/acp-agents.md` (examinado el
  2026-12-11): modelo y sandbox del wrapper/`acp_run` (líneas 11-24);
  opciones incl. `wrapperModel`, `permissionMode`, `cwd`, `timeoutMs`
  (61-72); `permission` vs `permissionMode` (74-76); independencia modelo
  exterior/interior, selector por invocación, sin estado global (78-99);
  extracción de delegación mediada por LLM y sus límites (101-129);
  validación exacta de selector y comportamiento fail-closed (131-145);
  honestidad de metadatos (147-151); autenticación (153-166); visibilidad
  de progreso (168-174); notas de seguridad (176-184).
- Documentación oficial de OpenCode, “ACP” (`https://opencode.ai/docs/cli/acp/`,
  consultada el 2026-12-11): comando `opencode acp` y configuración de cliente;
  §Authentication (`opencode auth login`, método `opencode-login`);
  §Transport (proceso hijo, JSON-RPC delimitado por newline vía
  stdin/stdout, versión 1 del protocolo ACP, servidor privado sin puerto);
  §Sessions (`cwd` absoluto, configuración por directorio, un prompt cada vez por sesión);
  §Config options (`model`/`effort`/`mode` vía
  `session/set_config_option`); §Permissions (once/always/reject);
  §Questions (formularios `elicitation.create` solo cuando se anuncian).
- Interno de Scopegrain: contrato de la tarea 365 (esta referencia);
  `references/external-runner-contract`
  (secuencia de la tarea 356, líneas 19-24); tarea 369 (verificador independiente con
  política determinista); tarea 407 (frontera de producto Electron: shell cliente
  desechable, sin runtime de agente propio, sin cambios en el core); tarea 431
  (evaluación de hosts externos que cruza esta referencia).
