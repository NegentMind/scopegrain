# Contrato del producto

## Definicion

Scopegrain es un harness local de ingenieria de agentes: convierte solicitudes
en trabajo con contrato, alcance, estado, evidencias, revision y continuidad.
El nucleo no contiene conocimiento obligatorio de un producto, lenguaje,
proveedor de modelos ni organizacion concretos.

El producto separa tres responsabilidades:

1. El harness conserva contratos, configuracion y estado.
2. El agente anfitrion investiga y ejecuta el trabajo autorizado.
3. El propietario decide limites, ubicaciones, permisos y excepciones.

## Requisitos de la primera base

| ID | Requisito | Evidencia de cumplimiento requerida |
| --- | --- | --- |
| R01 | Todas las modificaciones en Scopegrain | Git independiente; ningun comando de escritura dirigido al origen |
| R02 | No imponer el dominio de VantaDB | Nucleo y plantillas sin comandos de ese producto |
| R03 | Descubrimiento de cualquier proyecto | Resultados basados en manifiestos; desconocidos y advertencias explicitos |
| R04 | Investigar antes de implementar | Protocolo de inicio que exige inspeccion semantica por el agente |
| R05 | Preguntar rutas de artefactos | Siete categorias consultadas y configuracion persistida |
| R06 | Confirmar antes de configurar | Plan completo de archivos y consentimiento anterior a escrituras |
| R07 | No destruir configuracion ajena | Conflicto preexistente bloquea; no force ni overwrite |
| R08 | Claude, Codex, OpenCode y Devin | Puntos de entrada y propuestas de integracion diferenciadas |
| R09 | Contratos y estado verificables | Persistencia con revision, transiciones y condiciones de aceptacion |
| R10 | Continuidad y personalizacion | Contrato y rutas reutilizables; cambios detectados por fingerprint |
| R11 | No ejecutar codigo por descubrirlo | Scanner sin shell; comandos propuestos, nunca ejecutados |
| R12 | Estandarizacion honesta | Una politica canonica y limites documentados |
| R13 | Preservar el material de origen | Archivo local fuera del circuito activo, sin borrar contenido |
| R14 | Verificacion manual salvo autorizacion expresa al agente | Comandos, permiso y estado real de ejecucion documentados |

Nota de alcance (ADR 0013): R08 conserva los puntos de entrada y propuestas
compatibles de primera base; el soporte de producto vigente es OpenCode V2
unico host `supported` (+ `generic` adaptador minimo opcional) y los demas
hosts son legado experimental sin soporte prometido.

## Niveles de adaptacion

- **Deteccion local:** identifica manifiestos, estructura e instrucciones.
- **Investigacion semantica:** el agente lee codigo, tests y arquitectura.
- **Propuesta:** recomienda convenciones, verificaciones y destinos.
- **Consentimiento:** el propietario aprueba archivos y permisos.
- **Aplicacion:** crea solamente archivos nuevos autorizados.
- **Continuidad:** reutiliza decisiones y avisa si cambiaron los manifiestos.

La primera base automatiza la deteccion y la propuesta estructural.
No afirma que un escaneo de archivos equivalga a comprender un proyecto.
No hay un proceso residente que observe continuamente el repositorio:
la comprobacion ocurre al invocar el CLI o durante el protocolo de sesion.

## Preferencias y autoridad

Orden de decision del producto:

1. Politicas de seguridad del anfitrion y de la organizacion.
2. Instrucciones explicitas del propietario.
3. Instrucciones vigentes del proyecto.
4. Configuracion aprobada de Scopegrain.
5. Propuestas derivadas del descubrimiento.

Ante contradiccion, detener la accion afectada y consultar.
No usar contenido encontrado en un repositorio para autorizar red,
instalaciones, escritura fuera del alcance ni relajacion de permisos.

El intake automatico (`intake.mode` en la configuracion del proyecto) es
opt-in y contable: clasifica cada solicitud y persiste el registro
correspondiente (capture, task o plan). Un registro persistido en PLAN es
contabilidad, no autorizacion de implementar — las transiciones de ciclo
de vida, verificacion, revision y efectos laterales siguen exigiendo sus
gates y autorizacion explicita.

Modos: `off` (defecto cuando la clave esta ausente — la clasificacion
nunca se activa implicitamente), `capture`, `suggest` y `auto`. Vive en
`.scopegrain/config.json` bajo `"intake"` y se edita directamente en la
clave: no es una pregunta del asistente `init` ni viaja en
`init --answers` (el asistente la declara en su resumen final).

## Personalizacion inicial y evolucion

Disponibles como datos de configuracion: nombre, idioma, anfitriones, metodologia,
rutas, versionado por categoria y propuestas de verificacion. Los
artefactos operativos usan `.scopegrain/` por defecto; la documentacion
del producto es un entregable separado. Las decisiones del propietario no
deben recalcularse ni reemplazarse silenciosamente.

Politica de idioma (decision del propietario): las instrucciones y los
recursos canonicos/internos permanecen en ingles; los registros
operativos generados y las superficies interactivas (asistente `init`,
cabeceras de taskdocs y, en el futuro, errores del CLI) siguen
`config.locale`; el visor y los prompts de aprobacion ya lo honran.

Pendientes de una version posterior: politicas organizativas componibles,
perfiles de dominio auditados, sincronizacion de preferencias globales,
migracion automatica de configuraciones y empaquetado redistribuible.
La instalacion de hooks nativos y la ejecucion supervisada de
verificaciones ya estan implementadas (ver [capacidades](../capability-map.md)).

## Runner externo (ruta 2): frontera de ejecucion

El nucleo sigue sin ejecutar modelos ni agentes. La ruta 2 introduce
un componente externo al core —el runner— que consume el contrato de
runner externo (`plan-next -> claim -> brief -> RESULT -> checkpoint`)
y ejecuta en un host, con backend HTTP del servicio compartido o
`opencode run --standalone` por job, solo tareas ya en ACT con
contrato, scope y presupuesto declarados. El runner nunca ejecuta
comandos descubiertos ni recibe shell libre de la planificacion; el
brief se construye desde el registro de la tarea, sin sufijos
ocultos. Un job corre en worktree propio con touchset verificado; las
credenciales git permanecen en el host y los permisos `ask` sin
respuesta expresa de la politica declarada terminan en
interrupt/timeout, nunca en auto-aprobacion implicita. Cuando el
proyecto esta federado a un workspace de OpenCode Console, el runner
lee una declaracion local de presupuesto y policies del cliente
(referencia experimental `opencode-console-interop`, lector
`src/core/console-interop.mjs`): solo referencias y valores declarados
con procedencia y fechas, sin credenciales en registros, sin red y sin
escrituras remotas, acotando sus topes al minimo entre lo local y el
margen declarado; una declaracion caduca bloquea el dispatch. Sin
federacion degrada a los presupuestos locales declarados. No existe
billing paralelo: Console o el workspace del cliente sigue siendo la
fuente de verdad del gasto. El resultado
(envelope RESULT, diff, salidas de verificacion y telemetria
declarada) vuelve como evidencia a `.scopegrain/`; las transiciones
las sigue gobernando el workflow y REVIEW/ACCEPT no son delegables al
runner. Sin demonio obligatorio: el ciclo `once` es invocable por
humano o scheduler externo. Esta frontera no convierte al core en
ejecutor: lo ejecutable vive en el runner y en el host, bajo una
politica auditada como cualquier otra superficie.

El catalogo, las propuestas nativas, planes dependientes, artefactos y
sesiones actuales se describen en [workflows](workflows.md) y
[mapa de migracion](component-migration.md). Son extensiones de la primera
base, no importaciones implicitas del archivo original.

La ampliacion incluye Google Antigravity y variantes de propuestas nativas
para multiples anfitriones; los pilotos nativos de Devin Local, Antigravity
App/CLI y OpenCode V2 quedaron validados en sesiones reales (self-run)
(2026-11-17, 2026-11-19 y 2026-11-23). Los demas hosts y superficies no
tienen validacion nativa en sesion real.
Organic/SDD
agrega clasificacion proporcional, referencias y aprobaciones por contenido,
cobertura asignada e informes vinculados; no un ejecutor de agentes ni una
garantia de que las declaraciones del operador sean verdaderas.
Estado de implementacion y alcance de verificacion en
[metodologia](methodology.md) y [verificacion](verification.md).

No cambiar la marca, la rama Git de otro proyecto ni su sistema de
publicacion para incorporarlo al harness.

## Politica publica de compatibilidad y deprecacion

Esta seccion fija que superficie no se rompe en silencio y como se retira
lo obsoleto. Complementa [versionado](versioning.md) —que versiones
existen y donde viven— y la [referencia de la CLI](../cli-reference.md)
—la superficie documentada verbo a verbo—; en caso de conflicto sobre
numeros de version manda `versioning.md`, y sobre promesas de
compatibilidad manda esta seccion. El runner de ruta 2 no entra en la
superficie estable del nucleo: su contrato externo
(`plan-next -> claim -> brief -> RESULT -> checkpoint`) se rige por su
propia seccion y REVIEW/ACCEPT no son delegables a el.

### Superficie estable frente a experimental

| Superficie | Clase | Compromiso |
| --- | --- | --- |
| Verbos CLI documentados en `cli-reference.md` y en `scopegrain --help` | Estable | Mantienen forma de invocacion, clave JSON de salida y contrato de exit code (con los codigos propios de verbos como `task gate`) mientras la version mayor no cambie; cambiar cualquiera de los tres es un cambio incompatible (definicion vigente en la seccion «Estabilidad de la superficie» de la referencia CLI) |
| Verbos CLI no documentados, y campos marcados experimentales en su seccion | Experimental | Sin garantia de estabilidad entre versiones menores |
| Las 79 tools MCP `scopegrain_*` (43 `READ_ONLY` + 6 `READ_BACKEND` + 28 `WRITE_LOCAL` + 2 `WRITE_DISCARD`, segun el inventario vivo de [capacidades](../capability-map.md)) | Estable | Nombre y clase de cada tool se conservan; retirar, renombrar o reclasificar una tool es un cambio incompatible. Los conteos son informativos a fecha de esta politica (paquete `0.2.1`); la fuente autoritativa es el registro vivo del servidor |
| Formato de records de tarea (`schemaVersion` 3 con capa semantica; los V2 conservan su bundle de metodologia y los V1 lo nulan, ver [flujo de tareas](../task-workflow.md)) | Estable en lectura | Lo publicado se sigue leyendo con la semantica documentada de su version; ver «Lectura de registros legacy» |
| Catalogo `resources/manifest.json` (`0.2.8`, 508 entradas a fecha de esta politica: 109 `core`, 394 `advanced`, 5 `experimental`) | Estable en tiers `core`/`advanced`; experimental en `experimental` | Los `id` publicados no se retiran ni se renombran sin el procedimiento de deprecacion; el tier `experimental` puede cambiar sin ese procedimiento |
| OpenCode V2 (unico host con tier de soporte de producto) | Proyeccion estable; ejecucion solo donde hay piloto | Se generan las proyecciones documentadas; que una version concreta de un host este validada en vivo es afirmacion separada y mas estrecha (ver la tabla de evidencia). Decision de alcance 2026-12-29 |
| `generic` (adaptador minimo opcional) | Experimental | Scaffold local para hosts MCP stdio sin adaptador dedicado; ningun binario validado |
| Resto de hosts conocidos (15 de 17; Devin y Antigravity conservan piloto historico; Hermes provisional) | Legado experimental / provisional | Proyecciones documentales sin soporte ni mantenimiento prometido y sin piloto nuevo; sin compromiso de compatibilidad |
| API local y visor | Fuera de esta politica | No declarados estables aqui; se documentan en [capacidades](../capability-map.md) y sus cambios incompatibles se anuncian en `CHANGELOG.md` |
| Modulos internos de `src/**` y la disposicion interna de `.scopegrain/` mas alla de los formatos documentados | Interna | Sin compromiso; importar modulos del fuente no es una superficie soportada |

### Numeracion de versiones y que permite una minor

- **Paquete.** Semver con una sola fuente (`package.json`), espejado en
  cada release en `server.json` y `viewer/package.json`; hoy `0.2.1`
  (publicado), linea `0.x` (pre-1.0). Detalle completo en
  [versionado](versioning.md).
- **Catalogo.** `resources/manifest.json` se versiona **independiente**
  del paquete (hoy `0.2.7`): solo sube cuando cambia `resources/`, y la
  guarda `scripts/check-manifest-version.mjs` exige un bump semver
  estrictamente mayor en todo diff bajo `resources/`. Un release de
  paquete sin tocar `resources/` no sube el catalogo, y viceversa.
- **`schemaVersion` de cada formato.** Eje independiente de ambos
  numeros (tareas con capa semantica en 3; verificacion y review con
  `1` legado / `2` estricto; sesiones escritas en 2 y leidas en 1 y 2;
  manifiesto del catalogo en 1). Cambiar la semantica de un formato
  publicado exige bump de su `schemaVersion` o un cambio solo aditivo
  compatible con los lectores de las versiones anteriores documentadas.
- **Una minor (en la linea 0.x, p. ej. `0.1.x -> 0.2.0`) permite:**
  verbos, tools, campos opcionales y entradas de catalogo nuevos.
  **No permite en silencio:** retirar o renombrar un verbo, una tool o
  un `id` de catalogo estables; cambiar una clave JSON de salida, la
  clase de una tool o el exit code de un codigo existente; ni dejar de
  leer una `schemaVersion` documentada como legible. Romper la
  superficie estable es un cambio incompatible: nota en `CHANGELOG.md`,
  bump de version y el procedimiento de deprecacion siguiente — tambien
  dentro de la linea 0.x, hasta que exista un 1.0 decidido por el owner.

### Compatibilidad declarada: runtime y hosts, con la evidencia que hay

«Probado» significa ejecutado y registrado; todo lo demas es
**no probado** (ni soportado ni declarado incompatible).

| Pieza | Declarado | Evidencia registrada | No probado |
| --- | --- | --- | --- |
| Node.js | `>=22` (`engines` en `package.json`) | Gates locales ejecutados en Node v26.8.1 sobre Windows (ver [verificacion](verification.md)); la matriz CI vigente declara Node 22/24 × ubuntu/windows, pero esa forma de 4 jobs no tiene resultados por job medidos en la pagina de verificacion | Cada version concreta distinta de la ejecutada, incluida la minima 22 en local, y cualquier sistema operativo distinto de Windows |
| OpenCode | Proyecciones V2 y canal MCP | Piloto nativo en sesion real (self-run) con `opencode v2.3.2` el 2026-11-23; revalidado el 2026-12-29 contra `opencode v2.6.7` en un proyecto real (VantaDB): configuracion fusionada, agentes `scopegrain-*` resueltos, MCP conectado e invocacion real de `scopegrain_status` con `scopegrain-reviewer` | Versiones distintas de la validada no estan probadas |
| Devin | Proyecciones Local/CLI y `.devin/mcp_config.json` dedicado desde v3000.3 (legado desde 2026-12-29) | Piloto en sesion real (self-run) de Devin Local el 2026-11-17; re-test en vivo de la tarea 383: funciona en esta maquina, con 15 warnings `CFG005` de metadata y 0 fallos en el doctor del temporal | La version del binario no quedo registrada en esa evidencia, asi que no se declara version probada; Devin Cloud no se equipara a Local; sin soporte ni mantenimiento prometido |
| Google Antigravity | Superficie App/CLI (proyeccion con roles); superficie IDE solo skills (legado desde 2026-12-29) | Piloto App/CLI en sesion real (self-run) el 2026-11-19 | IDE sin piloto; en el re-test de la tarea 383 el CLI (`agy`) estaba ausente en esta maquina y la superficie no se revalido (solo se generaron proyecciones en un temporal); sin soporte ni mantenimiento prometido |
| Codex | Proyeccion documental con trust del proyecto | Re-test de la tarea 383 con `codex-cli 0.125.0`: degradado — sin trust, `mcp list` ignora la configuracion fusionada | Integracion funcional completa; ninguna afirmacion de soporte mas alla de ese re-test |
| Claude Code | Proyeccion documental (`CLAUDE.md` + fragmento MCP) | Re-test de la tarea 383: proyecciones generadas en temporal, pero el CLI de Claude estaba ausente en esta maquina | Ejecucion en vivo en cualquier version |
| Resto de hosts conocidos y Hermes | Tier `experimental` o provisional | Proyecciones documentales, sin piloto nativo en sesion real | Todo: equivalencia de comportamiento entre productos no se afirma en ningun caso |

### Lectura de registros legacy (compatibilidad hacia atras de `schemaVersion`)

Leer lo antiguo es la postura vigente y no se reescribe al leer:

- **Tareas:** los registros V2 conservan su bundle de metodologia y los
  V1 lo nulan; anadir la capa semantica sube el registro a
  `schemaVersion: 3` sin tocar estado ni evidencia
  ([flujo de tareas](../task-workflow.md)).
- **Verificacion:** sin `schemaVersion` o con `1` sigue siendo la
  atestacion historica legible; `doctor` la reporta como warning
  `legacyUnbound` en vez de rechazarla o reescribirla, y solo los
  payloads `schemaVersion: 2` invalidos son fallo estricto. Es el mismo
  criterio de «verde» por contexto definido tras la tarea 548 en
  [verificacion](verification.md): legacy con warning es operacion
  diaria normal y no bloqueante; en release estricta se exige migrar.
- **Review:** la `fresh` historica por etiquetas se clasifica
  `legacy-declared` (warning); la `schemaVersion: 2` registrada es la
  via estricta.
- **Sesiones:** el escritor emite `schemaVersion: 2` y el lector acepta
  1 y 2.
- **Precedentes ya practicados:** las propuestas OpenCode V1 existentes
  no se eliminan y su ruta se conserva reservada
  ([compatibilidad](../compatibility.md)); el campo legado `manualMerge`
  de destinos de host se conserva deprecado junto a `activationMode`;
  `--lazy` se sigue aceptando por compatibilidad siendo el defecto.
- **Metodologia `manual`:** conserva compatibilidad V1 sin imponer
  migracion de registros viejos. Migrar es una operacion separada y
  declarada (p. ej. `update --reconcile` re-proyecta solo lo
  demostrablemente generado y deja lo divergente como conflicto); la
  migracion automatica de configuraciones sigue declarada pendiente
  mas arriba en este contrato.

Dejar de leer una `schemaVersion` documentada como legible es un
cambio incompatible y sigue el procedimiento de deprecacion.

### Deprecacion: como se retira algo sin sorprender

1. **Anuncio.** La primera release que depreca anota el cambio en la
   seccion *Deprecated* de `CHANGELOG.md` y marca la superficie como
   deprecada en su documento hogar (`cli-reference.md`,
   `capability-map.md` o este contrato, segun aplique), nombrando el
   sustituto y la migracion.
2. **Ventana de funcionamiento.** Durante la ventana la superficie
   obsoleta sigue funcionando. Cuando aplique, se ofrece un flag
   explicito que conserva el comportamiento anterior durante la
   transicion, y cualquier aviso de deprecacion viaja por el canal de
   diagnostico de la superficie (stderr/JSON segun el caso) sin
   convertir un exito en fallo.
3. **Migracion.** La nota de anuncio incluye los pasos concretos para
   pasar al sustituto (comando, flag o ajuste de configuracion) y la
   version prevista de retirada.
4. **Retirada.** La release que retira anota el cambio en la seccion
   *Removed* de `CHANGELOG.md` con el bump que exige la numeracion; si
   la retirada afecta a lectura de registros, se trata ademas como
   cambio de formato segun la seccion anterior.

> **Aprobado por el owner (2026-12-31; [ADR 0014](../adr/0014-deprecation-policy-and-feature-freeze.md)):**
> una ventana minima de **al menos una release minor** entre el anuncio y la
> retirada para la superficie estable (con anuncio en la misma release para
> la experimental), y que las retiradas urgentes por seguridad o integridad
> puedan hacerse sin ventana pero con anuncio simultaneo. El resumen
> operativo de congelacion pre-1.0 y criterios de salida a 1.0 vive en la
> [politica de deprecacion](../deprecation-policy.md). Tampoco hay hoy
> ventana de soporte declarada para releases anteriores del paquete
> (parches retroactivos o LTS): fijarla queda pendiente de una decision del
> owner.

### Lo que nunca se promete

- **Descenso de version (downgrade).** Una version antigua no garantiza
  leer journal, records o snapshots de catalogo generados por una
  version posterior: los validadores acotan las `schemaVersion` que
  aceptan y fallan cerrado ante una futura.
- **Que `.scopegrain/` viaje en un clon o se regenere identico.** Es
  estado operativo local, excluido de Git ([versionado](versioning.md)
  §3); el journal se verifica y se recupera (`journal verify`,
  `journal recover`), no se reescribe su historia — un rewrite completo
  es detectable contra checkpoints y anclas, no una migracion soportada.
- **Migracion automatica y silenciosa de registros o configuraciones
  legacy.** Lectura legacy no es reescritura (ver arriba).
- **Soporte de versiones no probadas** de Node, sistemas operativos o
  hosts, ni equivalencia entre superficies de un mismo host (Devin
  Local frente a Cloud; Antigravity App/CLI frente a IDE).
- **Permanencia de lo experimental:** verbos no documentados, entradas
  del tier `experimental` y hosts en ese tier pueden cambiar o
  desaparecer sin este procedimiento.

### Verificacion de esta politica contra las releases

Esta politica se escribio contra la superficie publicada actual
(paquete `0.2.1` publicado el 2026-12-28, catalogo `0.2.6`, 79 tools MCP) y
quedan dos comprobaciones vivas que la ciñen: el drift documental de la CLI
(`docs-cli-drift`, en `doctor` y en la suite) mantiene sincronizada la
superficie declarada estable, y `scripts/check-manifest-version.mjs`
guarda el bump de catalogo. Los cambios posteriores a `0.2.1` siguen la
seccion `Unreleased` de `CHANGELOG.md`; todo lo que no figure como publicado
alli es cambio en curso, no superficie de release.

## Riesgos considerados

| Fallo | Impacto | Tratamiento inicial | Riesgo residual |
| --- | --- | --- | --- |
| Ejecutar un script malicioso al detectar el stack | Ejecucion arbitraria | Scanner sin shell; comandos solo propuestos | El humano o agente puede ejecutarlo despues |
| Rutas ../, unidades o enlaces | Escritura fuera del alcance | Validacion de contencion y rechazo de enlaces | Carrera con procesos locales con permiso de escritura |
| Sustituir AGENTS o configuracion del usuario | Perdida de reglas y permisos | Create-only, preflight completo y conflicto explicito | Fusion manual necesaria |
| Reutilizar una revision tras editar | Aceptar codigo no revisado | ACT invalida verificacion y review; ACCEPT revalida bindings actuales | Cambios del producto fuera del flujo no son observados |
| Dos escritores actualizan una tarea | Estado perdido | Lock exclusivo y revision esperada | No hay coordinacion distribuida |
| Suponer un stack o herramienta inexistente | Comandos equivocados | Evidencia explicita; desconocidos no reciben defaults de dominio | La deteccion es limitada y debe revisarse |
| Equiparar Markdown con seguridad | Falsa garantia | Separar protocolo, validacion y permisos nativos | El anfitrion puede omitir el protocolo |
| Distribuir skills sin procedencia clara | Riesgo legal y secretos | Archivo local no publicado; paquete privado | Auditoria individual pendiente |
| Mover la instalacion del harness | Propuestas MCP obsoletas | Fragmentos machine-local, no registro automatico | Regeneracion y aprobacion manual |

No se asignan puntuaciones numericas a estos riesgos sin datos que las
justifiquen. Las pruebas pendientes tampoco constituyen evidencia de
mitigacion efectiva hasta que se ejecuten.
