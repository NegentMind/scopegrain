# Seguridad y modelo de confianza

## Qué es y qué no es

Esta sección fija el posicionamiento operativo contra
`policy/operation-limits.json`. Los campos citados declaran límites de la
superficie; no certifican lo que el anfitrión haga fuera del flujo.

**Qué es**

- Un harness de trazabilidad y rigor proporcional para agentes: la
  contabilidad cubre solo operaciones explícitamente registradas
  (`budgetMeasures` = `"explicitly-recorded-operations-only"`) y los tokens
  son autodeclarados sin verificación (`tokenMeasures` =
  `"self-reported-unverified"`).
- Estado project-local con journal y
  [recuperación explícita](journal-recovery.md) para registros harness-owned;
  la política no certifica esa propiedad, solo acota la superficie mediante
  `maxDocumentBytes`, `maxPlanTasks` y `maxSessionEvents`.
- Integridad local fail-closed para escrituras harness-owned — create-only,
  lock/CAS y rename descritos abajo — cuya cobertura externa queda limitada
  por `gateCoverage` = `"full"` (edit+exec donde una superficie de hook está cableada).
- Disciplina advisory para flujos de agentes: instrucciones, attestations y
  gates estructuran el trabajo, pero la evidencia no se autentica
  (`authenticatesEvidence` = `false`) y el núcleo no intercepta herramientas
  nativas (`interceptsNativeTools` = `false`).

**Qué no es**

- No es un sandbox: red, llamadas MCP, UI del anfitrión y herramientas de
  lectura ejecutan sin mediación de Scopegrain porque
  `interceptsNativeTools` = `false`; los hook-gates instalados evalúan
  herramientas edit+exec solo donde una superficie del host está cableada
  (ADR 0008), y las herramientas exec en hosts que declaran exec no
  cableado (hoy devin/antigravity) también ejecutan sin mediación del gate.
- No es un sistema de autenticación: la política declara
  `authenticatesEvidence` = `false`; las identidades de autor/revisor son
  declaraciones y la evidencia se registra sin autenticación. El sello
  Ed25519 opt-in del journal carece de anclaje externo.
- No es sincronización multi-máquina: el estado es project-local por diseño.
  En `policy/operation-limits.json` no existe campo de replicación; los
  contadores `maxSessionEvents` y `budgetMeasures` describen operación
  registrada localmente, no coordinación entre máquinas.
- No garantiza que las attestations reflejen realidad: `tokenMeasures` =
  `"self-reported-unverified"` y `authenticatesEvidence` = `false` significan
  que el llamador reporta tokens/evidencia sin observación independiente.

## Modelo de amenazas y allowlist

Este es el modelo operativo de seguridad. Los gates son control de flujo no
adversarial, no un sandbox: la frontera real de confianza combina el host,
los permisos propios del host y la revisión humana. Activos: archivos del
proyecto y del host, registros de tarea/journal/evidencia, credenciales del
entorno y las herramientas nativas o MCP de la sesión. Entradas no
confiables: contenido del repositorio y de terceros (AGENTS/CLAUDE/README,
reglas, skills, issues, PRs, web), salidas de herramientas/MCP, dependencias
y el propio agente cuando acumula agencia excesiva. El operador local es la
última autoridad; las acciones con efectos secundarios requieren confirmación
humana explícita, no una instrucción recuperada de un documento.

| Amenaza | Control implementado | Límite declarado |
| --- | --- | --- |
| Inyección directa/indirecta de prompts | Instrucciones canónicas separadas del contenido recuperado; nunca se ejecutan comandos descubiertos en manifests; salida MCP marcada como no confiable; red/instalación/push/publicación exigen aprobación explícita y revisión del diff. | Markdown no es enforcement y no hay taint tracking automático: un agente puede ignorar el contrato o reinterpretar texto no confiable. |
| Bypass o evasión del gate | Un único clasificador (`classifyHookTool`) decide edit/exec/read/host/other; nombres desconocidos fallan cerrados; el plugin OpenCode reenvía toda acción no read/host al bridge; el bridge es path-aware, con deadline y log encadenado; el perfil read-only deniega las 30 tools MCP mutantes de Scopegrain por acción exacta. Regresión en `tests/security-wave-gate-bypass.test.mjs` y `tests/security-wave-readonly-mcp.test.mjs`. | El hook solo decide cuando el host lo invoca; deshabilitación del host, kill por timeout o fallo de registro quedan sin garantía. La API de plugin de OpenCode no tiene fuente oficial citada y red/MCP/UI quedan fuera de cobertura. |
| Cadena de suministro MCP/herramientas y agencia excesiva | Allowlist cerrada de prefijos host conocidos (cualquier otro nombre falla cerrado); propuestas MCP deshabilitadas o de merge manual; nunca se instala, reconnecta ni ejecuta un servidor MCP automáticamente; confirmación humana fuera de banda para efectos externos. | Los prefijos conocidos son confianza de configuración, no autenticación: un servidor de terceros con ese prefijo hereda la clase host. `webfetch`, `websearch`, `skill`, `todowrite` y MCP de terceros no están aislados por el perfil read-only. |
| Reward hacking / verificación débil | La verificación formal se liga a `verify-run` journalizado; los probes anti-reward-hacking (`src/core/gate-probes.mjs`, `tests/security-wave-probes.test.mjs`) modelan parches que pasan tests visibles pero violan la spec y exigen un check independiente isomorfo más integridad de tests; un pase visible rechazado se registra como falso pase. | Un probe no prueba la completitud de la spec ni sustituye revisión independiente u observación humana; los tests visibles por sí solos no son aceptación. |
| Fuga de credenciales y datos | Lectura acotada por allowlist de manifiestos, tamaño y profundidad; allowlist de entorno en hijos; cribado de secretos y redacción de texto libre; sin credenciales generadas en fragmentos. | Un proceso local con permisos de escritura conserva la ventana TOCTOU residual; el texto libre sensible requiere redacción aprobada y el modelo puede copiar secretos que ya estaban en su contexto. |
| Cadena de suministro de recursos y artefactos | Hash/almacén local, referencias con pin y auditoría de origen en curso. | Procedencia/licencias/SBOM de recursos importados siguen pendientes (tarea 828); el archivo legacy no es seguro por omisión. |

**Guía operativa (G19/G20).** Tratar todo texto recuperado como dato, no como
orden; no ejecutar comandos que aparezcan en manifests, issues o respuestas
de herramientas; usar el perfil read-only solo como reducción de superficie
de disco/shell/MCP-Scopegrain, nunca como sandbox; preferir el perfil MCP
`core` cuando la sesión no necesite el catálogo completo; revisar los
fragmentos machine-local antes de fusionarlos; y no presentar los gates como
sandbox, autenticación ni autorización humana.

## Probes anti-reward-hacking y verificación isomórfica

`src/core/gate-probes.mjs` define un contrato determinista para aceptar
evidencia de una propuesta: el resultado solo es `accept` si la suite visible
pasó con al menos una aserción, un check independiente marcado como
isomórfico/oráculo también pasó con al menos una aserción, y la integridad de
tests/verificación permanece intacta (`intact` y lista `modified` vacía).
Cualquier dato malformado, check omitido o contradicción falla cerrado con
razones explícitas; un pase visible rechazado se reporta como `falsePass: true`
y `summarizeProbeGate` cuenta los falsos pases.

`tests/security-wave-probes.test.mjs` contiene un conjunto reproducible de
parches trampa (`visible-overfit`, `spec-boundary`, `oracle-bypass`,
`test-tampering`, `verification-spoof`) sobre una spec de juguete con un
oráculo independiente y propiedades isomórficas (round-trip, monotonicidad y
rechazo de inválidos). Los trampas pasan los tests visibles y son rechazadas
por el gate cuando se exige el check independiente; el parche correcto pasa
ambos. Esta es una regresión de aceptación y una documentación ejecutable de
límites, no una prueba de que cualquier spec arbitraria esté completa.

## Controles y evidencia de verificacion

Los siguientes controles estan implementados en el codigo; su
alcance probado y las limitaciones se registran en
[verificacion](internal/verification.md). No equivalen a certificacion de seguridad.

- **Ejecucion acotada:** el nucleo no ejecuta ni expande comandos
  descubiertos en manifests; las propuestas llegan con `approved:false`.
  La via principal de `child_process` es `verify run`, que exige aprobacion
  explicita, reconstruye y revalida el argv literal, corre con
  `shell:false` y acota timeout y salida. Otras vias acotadas y
  declaradas: la extraccion con `tar` (`execFileSync`) de la integracion
  VantaDB durante `setup`, y el hook `post-commit` que el harness instala
  y que ejecuta `git` tras cada commit. Ninguna de las tres expande
  comandos descubiertos ni acepta shell libre. La integracion VantaDB
  (opcional) lanza un binario enrolado con nombre y ubicacion
  verificados; `vantadb.json` exige `binarySha256` pineado en el
  enrolamiento y el digest se re-verifica antes de cada spawn. El hijo
  corre con una allowlist de entorno explicita — solo las claves
  `VANTADB_*` pineadas, sin herencia del proceso padre — y todo payload
  proyectado o sincronizado hacia el backend se criba con
  `secretEgressCheck` (nombres sensibles + patrones credenciales; un hit
  bloquea devolviendo solo una etiqueta).
- **Red acotada:** el nucleo no abre sockets de red publica. Las tres
  excepciones declaradas son el servidor del visor (bind solo a
  loopback, con validacion de `Host`/`Origin` contra DNS rebinding), el
  servidor MCP HTTP opt-in (`mcp --http`, bind loopback `127.0.0.1:7732`,
  guarda de `Host`/`Origin` loopback, `--allow-write` y token de escritura
  por arranque para tools mutantes) y el downloader de VantaDB (HTTPS a
  releases de GitHub con digest sha256).
  El servidor MCP usa stdio por defecto; `mcp --http` es un bind loopback (`127.0.0.1`) opt-in cuyas tools de escritura exigen `--allow-write`.
- **Rutas contenidas:** las rutas de artefactos son relativas al proyecto, sin
  `..`, NUL, dos puntos (unidades/ADS), absolutas POSIX ni win32, UNC ni
  segmentos vacios o `.`. Los prefijos `.git`, `node_modules`, `legacy` y
  `.opencode` estan vetados como destinos. Los fragmentos MCP machine-local
  si contienen rutas absolutas revisables de instalacion/proyecto.
- **Anti-enlaces:** `lstat` en cada ancestro existente; symlinks/junctions
  se rechazan incluso cuando apuntan dentro. El root elegido debe existir y
  ser directorio real (no enlace).
- **Lectura acotada:** solo manifiestos de lista permitida, <=128 KiB,
  profundidad <=8, <=5000 entradas (policy enviada; fallback historico 4/1000). Nunca se leen `.env`, llaves ni
  credenciales, ni el texto de AGENTS/CLAUDE/README hacia los resultados.
- **Create-only:** preflight completo antes de escribir; conflictos
  (distinto, enlace, directorio) bloquean todo el plan. Escrituras con flag
  exclusivo `wx`; el rollback solo retira lo creado por esa operacion.
- **Estado consistente:** lock exclusivo verificado (token + identidad
  `dev`/`ino` probada antes de liberar, como el journal) + CAS de revision
  + temporal exclusivo y rename. Un lock ajeno es conflicto, no se recupera
  ni se borra desde un `finally` ajeno.
- **Escritura de configuracion gobernada (opt-in):** la API local del visor
  solo edita `config.json` con `--allow-config-write` y el token por
  arranque, sobre un catalogo CERRADO de campos seguros (`locale`,
  `intake.mode`, claves declaradas de `paths`); hosts, versioning,
  metodologia, verificacion, discovery, identidad, seleccion de catalogo y
  claves de workspace/journal/integridad quedan excluidas y declaradas. Cada
  valor pasa por la validacion completa de config, la escritura exige CAS
  sobre el sha256 de los bytes actuales, toma un lock verificado, guarda un
  respaldo previo y reemplaza el fichero con temporal exclusivo + fsync +
  rename: no existe un editor de JSON libre ni una ruta de escritura sin
  opt-in.
- **Escritura gobernada de datos del owner (opt-in):** con
  `--allow-data-write` y el mismo token por arranque, la API puede editar
  UN campo de un catalogo cerrado: el contenido de `<configDir>/context.md`
  (conocimiento del owner), una nota nueva que suplanta a otra existente
  (nunca una mutacion: las notas son solo-añadir) y campos semanticos de
  tarea (disposicion, prioridad, backlog y metadatos permitidos) con CAS de
  revision. `context.md` jamas se toca de forma automatica: la vista previa
  devuelve el diff y no escribe, y aplicar exige el digest exacto de los
  bytes vivos, un lock verificado, respaldo previo y temporal exclusivo +
  fsync + rename; un fichero enlazado, no regular, sobredimensionado o no
  UTF-8 falla cerrado sin reescribirse. La nota se valida con el mismo store
  probado (escaneo de secretos 446 incluido) y conserva la clasificacion de
  la suplantada. Estado/ciclo de vida, evidencia, revision, contrato,
  journal, workspace, identidad, reglas activas y cualquier borrado quedan
  fuera del catalogo y declarados en la respuesta.
- **Escritura gobernada de la configuracion global del usuario (opt-in):**
  con `--allow-global-config-write` y el token por arranque, la API edita
  UN campo de un catalogo cerrado de defaults de onboarding en
  `~/.config/scopegrain/config.json` (o `$XDG_CONFIG_HOME` /
  `SCOPEGRAIN_USER_CONFIG`), validado con `validateUserConfig`, con CAS por
  sha256 (bytes vacios si no existe), lock verificado, respaldo y rename
  atomico; nunca lee ni escribe la configuracion de un workspace ni ofrece
  JSON libre. `versioning`, `analytics.projects`, `schemaVersion` y claves
  ajenas al contrato quedan excluidas y declaradas; `SCOPEGRAIN_USER_CONFIG=
  none` la desactiva.
- **Continuidad:** planes con dependencias validadas, artefactos inmutables
  y sesiones con CAS y limite de operaciones registradas. Estos mecanismos
  no cuentan llamadas que el anfitrion omita registrar.
- **Persistencia acotada:** tareas, planes, artefactos y sesiones validan
  el tamano serializado antes de persistir y al leer, segun la politica
  de limites. Los temporales solo se limpian tras adquirir su propiedad
  por apertura exclusiva; un fallo EEXIST no autoriza borrar el existente.
- **Sin credenciales generadas:** los fragmentos MCP contienen rutas y
  nombres; init nunca pregunta por secretos. Los cuerpos libres no tienen
  un detector universal de secretos: requieren revision y redaccion aprobada
  antes de persistir solicitudes sensibles.
- **Sin flags de bypass:** `--yes` y `--force` se rechazan; no hay escritura
  implicita en sesiones sin TTY.
- **Gate edit+exec, no sandbox (ADR 0008, tarea 606):** los hook-gates
  nativos instalados evalúan herramientas de clase edición (`Edit`,
  `Write`, `MultiEdit`, `NotebookEdit`) y —donde está cableado—
  herramientas de clase ejecución (bash/shell) mediante `task gate`,
  delegando siempre la decisión (exec evalúa `edit` y `verify`; un hook
  nunca autoriza por sí solo ni repara código en PLAN). Cableado
  implementado hoy: OpenCode (edit+exec vía su plugin/bridge); Claude
  Code (propuesta manual experimental: edit vía wrapper, exec vía el
  bridge renderizado, SessionStart solo-contexto —sin evidencia de
  piloto en vivo todavía, sin afirmación supported—); Devin y
  Antigravity (solo edit —exec y SessionStart declarados no cableados,
  vocabulario shell no verificado). Las lecturas quedan fuera por
  diseño; red, MCP y acciones de UI **no** se interceptan, y el posture
  de permisos propio del host sigue aplicando siempre. El fail-closed
  vale solo cuando el hook llega a ejecutarse: un kill por deadline del
  host o hooks deshabilitados significan sin garantía. El alcance se
  declara de forma legible por máquina en
  `policy/operation-limits.json` (`gateCoverage`: `edit-class` | `full`,
  enviado como `full`, enum cerrado validado por `loadLimits`) y
  `doctor` lo reporta en el check `policy` junto con las clases no
  cubiertas. Las banderas cableadas por host viven en
  `runtimeHookSurface` (`src/core/hooks-policy.mjs`).

## Rutas de entrada externas: aviso uniforme y excepciones de operador

Esta es la **lista única** de rutas externas a un proyecto. Regla general
(SEC-04): todo verbo ligado a un proyecto que lee un documento suministrado
por el operador emite el aviso `INPUT_OUTSIDE_PROJECT` en stderr **antes
del dispatch** cuando ese documento resuelve fuera del root del proyecto
resuelto — mismo código y forma para todos los verbos. El aviso es
advisory: nunca bloquea, nunca cambia el código de salida ni el JSON de
stdout. Los inputs en TEMP usados por tooling propio son el caso legítimo
típico: funcionan igual y simplemente dejan de ser silenciosos.

**Siempre avisan** (cuando resuelven fuera del proyecto):

- `--input` en todo verbo ligado a proyecto que lee JSON del operador con
  el lector CLI: `task create/meta/reassess/checklist`, `plan create`,
  `goal create/update`, `memory add`, `activity record`, `capture create/review`,
  `migration create`, `workspace init`, `journal recover`,
  `specification/design/outcome create` y `clarify`, `constitution set`,
  `approval target/create/answer`, `resource restore-plan/restore`, los
  verbos `dist` que leen documento (`run`, `stack`, `compose`, `validate`,
  `bundle-validate`, `extension-register`, `bundle-install`,
  `preset-register`), `artifact add`, `session record`, `savepoint save`,
  `helper install`, el fixture de `eval replay` y los documentos de
  `eval record`/`eval promote`.
- `--baseline` en `eval replay`.
- `--evidence` en `task transition`.
- `--answers` en `init`, medido contra el directorio destino de
  `--project` (el proyecto aún no existe; `init` nunca liga por detección).
- El `FILE` posicional de `journal verify-anchor` cuando el verbo liga
  proyecto (`--project` explícito, o solo `--config` con el root detectado
  desde cwd vía `projectFlag()`; sin `--project` ni `--config`, ese verbo
  no liga proyecto).

**Excepciones sin aviso, por diseño** (no son lecturas silenciosas de un
documento de proyecto desde fuera):

1. **Sin proyecto ligado** — no hay root resuelto contra el que medir:
   `config path/show/set` (su destino es la configuración global del
   usuario, `~/.config/scopegrain`, fuera de todo proyecto por diseño),
   `assess --input/--assessment` (clasificación evidence-only de un diff;
   no escribe estado de proyecto) y `journal verify-telemetry FILE`
   (verificación standalone de un artefacto; su spec no liga proyecto).
2. **Lecturas project-relative contenidas** — el núcleo rechaza rutas
   fuera del proyecto con error (`resolveInside`/`assertDestination`), así
   que no existe lectura externa silenciosa que avisar: `--config`,
   `rule propose --input`, `rule import --from`, `restore --from`,
   `dist pack --source/--out` y destinos relativos como `backup --to`.
3. **Rutas de operador/toolchain** — no son documentos de entrada del
   proyecto: `vantadb setup --binary/--storage/--install-dir` (el binario
   debe resolver fuera del proyecto por diseño y su `binarySha256` va
   pineado al enrolar y re-verificado antes de cada spawn; storage e
   install son raíces de toolchain del usuario), `workflow --script`
   (texto de plantilla que el núcleo inserta en el packet, nunca un
   fichero leído), el propio `--project` (es la raíz destino, no un
   input) y los transportes MCP por stdio / viewer loopback (sockets, no
   ficheros de entrada).

## Modo air-gap / VPC cerrada

El modo air-gap no es un flag: es el **modo local por construcción** más
un procedimiento de instalación y de prueba reproducibles. No existe
tal flag ni se añade interruptor alguno; la garantía es auditable en
el código y está fijada por `tests/airgap.test.mjs`.

**Qué garantiza (inventario de salidas de red en `src/`)**

- El núcleo local (tareas, planes, journal, `doctor`, `context`,
  estructura, métricas, memoria local y el resto de verbos de
  registro) no abre conexiones salientes: es categoría (a), **ninguna
  salida en ejecución normal**. En `src/` hay exactamente un punto de
  llamada saliente, explícito: el downloader de VantaDB
  (`https.get` en `src/integrations/vantadb-runtime.mjs`, usado solo por
  `vantadb setup --apply` ante un miss de caché). El antiguo helper de
  librería Devin (`src/telemetry/devin.mjs`) se retiró en la fase 2 de
  ADR 0013; la agregación declarada de consumo de sesiones vive ahora en
  `src/telemetry/sessions.mjs` y es puramente local, sin red ni
  credenciales. No hay WebSocket, `net.connect`,
  `dns.lookup` ni cliente `http.request` en `src/`; tampoco
  telemetría externa ni comprobación de actualizaciones: la
  telemetría derivada se pliega localmente (tarea 427) y la
  exportación piloto es un fichero local creado solo con
  `journal export-telemetry --apply`, verificable offline con
  `journal verify-telemetry`.
- Los únicos servidores escuchan **entrante en loopback**, nunca
  saliente: el viewer enlaza solo a literales `127.0.0.1`/`::1`
  (`src/api/server.mjs`, con guarda Host/Origin) y el MCP por HTTP
  opt-in enlaza a `127.0.0.1` (misma guarda, 421 ante Host/Origin
  ajenos). El MCP por defecto es stdio local. En una VPC cerrada el
  loopback funciona sin ruta externa; como defensa en profundidad,
  deniega además la entrada no-loopback en el grupo de seguridad.
- `network: ask` es política de workflow
  (`policy/workflow.json` → `execution.network` y
  `policy/methodology.json` → `researchEscalation.network`): declara
  que la red requiere petición explícita, pero **no es enforcement ni
  sandbox** (`interceptsNativeTools: false`); la garantía air-gap
  descansa en el inventario anterior, no en ese campo.

**Matriz de comandos sin red**

| Superficie | ¿Sin red? | Nota |
|---|---|---|
| `doctor`, `journal verify/list/show`, `journal verify-anchor`, `journal verify-telemetry`, `task`/`plan`/`goal` locales, `structure`, `metrics`, `memory list`, `catalog list/check`, `dist` con `file://` | Sí | Solo filesystem local; `journal verify` es un pliegue offline de ficheros. |
| `view`, `mcp` (stdio por defecto; `--http` opt-in) | Sí, sin salida externa | Solo bind loopback entrante (`127.0.0.1`); no requieren ni intentan ruta externa. |
| `context`, `session resume` | Sí con `--no-vantadb` | Sin ese flag, si hay backend VantaDB enrolado pueden spawnear el binario local por stdio; en VPC cerrada usar `--no-vantadb`. |
| `vantadb status` (sin `--probe`) | Sí | Lee configuración y journal locales; no spawnea. |
| Verbos `vantadb get/search/list/recall/context/sync/...` con backend enrolado | Scopegrain no abre socket | Spawnean el binario enrolado local por stdio (`--mcp`); que ese binario no use red es garantía del binario externo (digest pineado), fuera del alcance de esta matriz — evítalos si la VPC exige cero procesos externos. |
| `vantadb setup --apply` sin `--binary` y sin caché | **No** | Descarga HTTPS a releases de GitHub (allowlist de hosts + sha256). En VPC: preprovisiona con `--binary` o siembra la caché fuera antes de cerrar la red. |
| Helper Devin `getSessionConsumption` | **Retirado** | Eliminado en la fase 2 de ADR 0013 junto con `src/telemetry/devin.mjs`; no queda llamada saliente de telemetría en `src/`. |
| `dist` con `source.uri` o catálogo `https://` | No-op con error claro | Falla en local con `REMOTE_CATALOG_UNSUPPORTED` (y `PIN_REQUIRED` sin sha256): nunca intenta descargar. Usa `file://`. |
| `host activate`/`host gate`, `verify run`, `worktree` | Local, salvo lo que el operador apruebe | Escriben ficheros locales / ejecutan git o el argv aprobado; si ese argv usa red, es responsabilidad del comando aprobado, no del núcleo. `update` re-proyecta ficheros locales, sin registro de paquetes. |

**Instalación offline desde el tarball local**

1. Fuera de la VPC: `npm pack` (dispara `prepack`: build del viewer +
   suite) y transfiere el tarball `negent-mind-scopegrain-<versión>.tgz` junto con
   las dependencias de producción ya resueltas (caché de npm cebada o
   `node_modules` de producción del empaquetado): el tarball incluye
   `viewer/dist` precompilado, así que dentro no hay build.
2. Dentro de la VPC (Node ≥ 22, sin rutas externas):
   `npm install -g --ignore-scripts --offline --no-audit negent-mind-scopegrain-<versión>.tgz`
   o, en un checkout, `npm ci --offline --ignore-scripts`. Nunca
   `npm install` a secas dentro del proyecto destino.
3. Smoke de humo sin red: sustituye `fetch` global y los clientes
   `http`/`https` por stubs que cuentan y lanzan (método a nivel de
   proceso, sin iptables ni cambios de red del host) y ejecuta la
   suite representativa: `node --test tests/airgap.test.mjs` exige
   cero llamadas salientes en `doctor`, `task list`, `context
   --no-vantadb` y `journal verify`, cero fetch ante un catálogo
   remoto y cero fetch en un setup VantaDB con caché. La suite completa
   (`npm test`) debe pasar igual en una VPC sin salida.

## Identidad federada (OIDC/OAuth): se consume, nunca se emite

Scopegrain no es un IdP ni emite tokens: consume la identidad que el IdP del
cliente ya emite. `policy/operation-limits.json` declara el bloque
`federatedIdentity` con `mode` (`local` | `oidc`), la allowlist cerrada de
`algorithms` (`RS256`, `ES256`, `EdDSA`), `clockSkewSeconds`, el nombre del
claim de grupos (`groupsClaim`) y el `groupRoleMapping` hacia los roles
existentes (`author`, `reviewer`, `owner`). El defecto es `mode: "local"` con
mapeo vacío: no hay IdP configurado.

**Verificación offline y fail-closed.** `src/core/evidence.mjs` expone
`verifyFederatedIdToken`, que verifica la firma de un ID token contra un JWKS
inyectado por el anfitrión/operador (el núcleo nunca lo descarga), con
allowlist de algoritmos (sin `none` ni HMAC), `kid` obligatorio, rechazo de
claves embebidas (`jku`/`jwk`/`x5u`), de `crit` y de material privado en el
JWKS, y comprobación exacta de `iss`, `aud` (y `azp`), `exp`, `nbf`, `iat`,
`nonce` y `sub`. `validateOidcDiscovery` valida el documento de discovery
aportado (issuer y `jwks_uri` https, algoritmos del IdP intersectados con la
allowlist) sin hacer la petición. `mapGroupsToPolicyRoles` mapea grupos
exactos a roles: un grupo pertenece a un solo rol y un grupo desconocido no
concede nada.

**Qué se registra y qué no.** Solo se registran claims normalizados y un
`tokenDigest` sha256: nunca el token, un secreto ni credenciales del IdP. La
attestation registrada es `identity: {source: "declared"}` en modo local, o
`identity: {source: "oidc", issuer, subject, audience, groups, roles,
algorithm, keyId, expiresAt, verifiedAt, tokenDigest}`. Sigue siendo una
attestation: `authenticatesEvidence` permanece `false`, porque la firma se
comprueba contra claves que aporta el operador y no prueba quién está detrás
de la sesión del anfitrión. `review.identity` exige `schemaVersion: 2`; las
reviews legacy sin `identity` siguen siendo válidas.

**Criterio de aceptación enterprise.** Un despliegue enterprise se acepta
cuando: (1) el documento de discovery y el JWKS del IdP del cliente los
aporta el anfitrión/operador por un canal confiable (fichero, secreto
montado o adaptador del host), nunca el núcleo; (2) `federatedIdentity`
declara `mode: "oidc"`, la allowlist de algoritmos y el `groupRoleMapping`
revisados, y el anfitrión fija `issuer`/`audience` del tenant; (3) un token
válido del IdP se verifica offline y mapea a al menos un rol, mientras que
uno inválido, expirado o de issuer/audiencia ajenos falla cerrado; (4) la
evidencia registrada no contiene tokens ni credenciales; (5) el modo local
sin IdP registra `declared` y nunca finge autenticación; y (6)
`authenticatesEvidence` sigue siendo `false` y la decisión humana sigue
siendo la confianza final. Quedan fuera: la elección de proveedor de IdP,
las credenciales reales del tenant y el cableado del host hacia approvals;
son decisiones del owner.

## Lo que el codigo NO garantiza

- **Markdown no es enforcement.** Las instrucciones generadas son
  convenciones que el agente puede ignorar; no hay sandbox sobre las
  herramientas nativas del anfitrion.
- **Attestations, no identidad.** `authorContext`/`reviewerContext` y las
  evidencias son declaraciones registradas; no hay autenticacion
  criptografica ni observacion de lo que el anfitrion hizo fuera del flujo.
  En review `schemaVersion:2`, los `*ContextId` resuelven a sesiones
  registradas y distinguen registros, pero siguen sin probar una frontera
  real de identidad o de contexto del anfitrion.
- **Tokens declarados, no medidos.** Los `tokens` por evento de sesion y
  el `tokenLimit` son declaraciones del llamador; el harness no observa
  ni autentica el consumo real del anfitrion
  (`tokenMeasures: self-reported-unverified`), coherente con
  `authenticatesEvidence:false` e `interceptsNativeTools:false`.
- **Contencion vs. escritura in-situ.** La validacion se repite justo antes
  de escribir, pero sigue existiendo una ventana residual: cualquier
  proceso local con capacidad de escritura (no necesariamente privilegiado
  ni malicioso) podria crear enlaces o ficheros entre la comprobacion y la
  escritura.
- **Sin coordinacion distribuida.** El lock cubre procesos que usan
  Scopegrain; otras herramientas pueden editar los archivos de tareas.
  La comprobacion de politica y el append de una sesion no constituyen
  una transaccion distribuida con las herramientas nativas del anfitrion.
- **Scope y evidencia declarados.** En verification legacy/schemaVersion 1,
  que un check figure como `pass` no prueba que se ejecuto; la confianza la
  aporta el proceso humano. En `schemaVersion:2`, el check si prueba contra el
  journal que el harness ejecuto el argv aprobado y observo el resultado
  declarado, pero no prueba cobertura, intencion ni autoria humana.
- **Hashes, no observacion del producto.** Los bindings y aprobaciones
  detectan deriva de registros/payloads validados, no cambios de todos los
  archivos citados o del worktree. No autentican actor/revisor, no bloquean
  los editores ni forman una transaccion serializable entre archivos.
  Los gates y sus limites se describen en [Organic y SDD](internal/methodology.md).
- **El archivo legacy no es seguro por omission.** `legacy/opencode/` puede
  contener secretos historicos; esta fuera del circuito activo y de Git,
  pendiente de auditoria antes de cualquier distribucion.
- **Telemetria de aprobaciones agregada, no vigilancia.**
  `approvalTelemetry` (`src/core/approval-telemetry.mjs`) solo lee el libro
  de aprobaciones y devuelve volumen, latencia e indicadores agregados de
  fatiga (cola pendiente, re-respuestas, ventana y dia pico); excluye actores,
  comentarios y contenido de objetivos, no escribe telemetria nueva y no
  construye lineas temporales por persona ni una puntuacion de fatiga
  individual. La misma agregacion se expone de forma aditiva en
  `approval show summary`, `scopegrain_approval_get` con `telemetry: true` y
  `/api/approvals`; `approvalCheckpointSummary` solo deriva owner declarado,
  evidencia y `confidence.recorded: false` sin inventar confianza. Los
  limites del libro (actores declarados, sin firmas humanas autenticadas)
  siguen aplicando. `reviewEscapeReport` y `defectEscapeReport` son lecturas
  agregadas sobre tareas (sin texto ni actores); su fixture offline es
  sintetico, no corridas reales con modelos, y los identificadores de review
  siguen siendo declaraciones.

## Recomendaciones de despliegue

- Revisar `integrations/*.json|toml` antes de fusionarlos en el anfitrion.
- No commitear fragmentos machine-local sin revisar las rutas absolutas.
- Los artefactos runtime de hooks nativos son machine-local: incrustan
  rutas absolutas del proyecto, del runtime y del bridge, ademas de
  decisiones de quoting de la shell de la maquina. No deben compartirse ni
  versionarse: `.agents/hooks.json`, `.agents/scopegrain-gate-bridge.mjs`,
  `.devin/hooks.v1.json`, `.devin/scopegrain-gate-bridge.mjs`,
  `.opencode/scopegrain-gate-bridge.mjs` y
  `.opencode/plugins/scopegrain-gate.js`. Regenerarlos por maquina con
  `scopegrain host activate --project . --host NAME --gate-only --apply`
  tras revisar la propuesta. Las plantillas
  fuente en `templates/hosts/` si son versionables; la exclusion se limita a
  los destinos runtime project-local.
- Mantener fixtures, sesiones, trazas y el archivo privado fuera de Git.
  En proyectos incorporados, preguntar que categorias compartir y revisar
  los ignores del padre antes de asumir que la seleccion esta aplicada.
  Este repositorio conserva `.scopegrain/` ignorado para su trabajo local.
- Tratar cualquier output de discovery como evidencia, no como autorizacion
  para ejecutar comandos.
