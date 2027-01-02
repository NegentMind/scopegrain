# Organic y SDD

ODD significa **Organic Driven Development** en Scopegrain. Los resultados
observables son criterios de aceptacion, no otra definicion de ODD.
Observability-Driven Development es una capacidad distinta y optativa.

El runtime clasifica hechos declarados; no deduce automaticamente que el
agente comprendio el codigo ni que un propietario autentico autorizo el
cambio. La inspeccion de manifiestos tampoco demuestra comprension semantica.

## Estado de implementacion

La clasificacion, tareas/planes V2, configuracion, aprobaciones, evidencia y
gates ACT/ACCEPT estan implementados. Los bloques de evidencia y gates tienen
pruebas acotadas registradas en [verificacion](verification.md).
La suite integral local de foundation se completo con un archivo de test a
la vez; el alcance y las ejecuciones separadas figuran en
[verificacion](verification.md). El piloto nativo de Devin Local quedo
validado en una sesion real (self-run) el 2026-11-17, el de Antigravity
App/CLI el 2026-11-19 y el de OpenCode V2 el 2026-11-23. Los demas hosts
y superficies proyectadas siguen sin piloto nativo en sesion real. Esta
guia no acredita comportamiento dentro de un anfitrion sin esa validacion.

## Modos

| Configuracion `methodology` | Comportamiento |
| --- | --- |
| `manual` | Compatibilidad V1; no impone una migracion de registros antiguos |
| `organic-sdd` | Registro ligero o cadena SDD segun los hechos declarados |
| `sdd` | Exige referencias formales para trabajo de cambio |

Una configuracion antigua sin el campo se normaliza a `manual` en memoria,
sin reescribir sus bytes. El onboarding interactivo nuevo propone
`organic-sdd` y pide confirmacion; no lo aplica silenciosamente.

Un registro V2 mantiene sus controles aunque se seleccione `manual`.
Cambiar un proyecto a un modo estricto no convierte sus tareas V1 en V2:
siguen siendo consultables, pero necesitan metadatos apropiados para pasar
los gates. No hay una actualizacion implicita del historial.

`intake.mode` es una configuracion aparte (`off` por defecto): controla
si el agente clasifica cada solicitud en un registro (capture, task o
plan) siguiendo el recurso `intake` del catalogo. No cambia la
metodologia ni relaja ningun gate.

## Clasificacion proporcional

La evaluacion usa intencion, autorizacion, comprension, incertidumbre,
riesgo y necesidad de continuidad. No usa el numero de lineas o archivos.

- Una pregunta o propuesta de solo lectura no autoriza ACT ni ACCEPT.
- Autorizacion ausente/rechazada, comprension insuficiente, incertidumbre
  pendiente o riesgo desconocido bloquean el cambio.
- Riesgos nombrados, continuidad que exige registro formal o eleccion
  explicita de SDD requieren la ruta formal.
- Trabajo acotado y comprendido puede usar la ruta ligera: una tarea con
  solicitud original, alcance, clasificacion, verificaciones y review.
  No necesita documentos formales ficticios.

MCP no registra ni reclasifica hechos; `scopegrain_methodology_check`
consulta gates sobre registros existentes y no autoriza herramientas.
El agente debe investigar y presentar las decisiones reales; no inventar
autorizacion ni reducir un riesgo para conseguir un resultado permitido.
La solicitud con secretos debe redactarse con aprobacion antes de guardarse.

El piloto offline de ODD (tarea 3f88fc6d, G16) audita esta clasificacion y
mide el overhead de la ruta formal frente a la ligera: 26/26 de acuerdo con
declaraciones honestas, escape 12/12 con un unico disparador infravalorado,
0/4 con doble disparador y 12/12 falsos positivos al sobre-declarar; la ruta
formal cuesta +18 pasos CLI, +8,5 registros de evidencia y +665,84 ms de
harness en proceso por escenario (IC bootstrap 631,88-702,32). El resultado
offline no autoriza v3 ni automatizaciones de rigor y mantiene la
clasificacion actual; detalle, diseno pre-registrado y limites en
[odd-pilot-2027-01-01.md](odd-pilot-2027-01-01.md).

## Cadena formal

1. Crear una especificacion estructurada con solicitud, resultado,
   requisitos, escenarios, alcance y preguntas pendientes.
2. Crear un design ligado al digest actual de esa especificacion.
3. Crear una tarea o plan con referencias reales y escenarios asignados.
4. Obtener aprobaciones actuales de especificacion, design y plan; sin
   plan, la aprobacion de la tarea representa su mini-plan.
5. Comprobar ACT, implementar dentro del alcance y recorrer el workflow.
6. Registrar checks y cobertura de los escenarios asignados.
7. En REVIEW, preparar un informe con evidencia aportada por el operador,
   aprobar ese informe y aportar review independiente o waiver explicito.
8. Comprobar ACCEPT y despues CLOSE conforme al workflow canonico.

Toda tarea formal tiene al menos un escenario, incluidas las preparatorias.
Si no hay uno verificable, se debe acordar un escenario tecnico o reagrupar
el trabajo; el sistema no inventa requisitos ni acepta una lista vacia.
El plan cubre la union completa de escenarios de la especificacion.
Cada tarea verifica solamente sus asignaciones: no debe esperar por el
trabajo de una sucesora para poder cerrar su propia contribucion.

Las dependencias transitivas deben estar en CLOSE. Aprobar un plan no
convierte sus tareas en ejecutadas ni inicia agentes.

### Migracion excepcional de primera vinculacion

Un artefacto `migration` solo repara una task legacy V3 que sigue pristine:
`PLAN`, sin eventos de transicion de ciclo de vida, verificacion/review/
disposition, referencias formales ni `scenarioRefs`, sin membresia en planes
y sin sidecar owned-task. Las entradas bookkeeping `created`, `meta-update`,
`authorized` y `reassessed` no son transiciones; quedan cubiertas por el
snapshot CAS. La operacion admitida es `bind-formal-task`; no existe
rebinding general ni migracion de planes.

`migration create` deriva snapshot, digests estaticos y scenarioRefs del
estado real. Valida revision CAS, scope contenido en la spec, ausencia de
preguntas abiertas, aprobaciones actuales de spec/design y una metodologia
final que clasifica exactamente como SDD. Es dry-run por defecto y la
escritura es create-only. `migration apply` no es una transicion PLAN/ACT:
exige una aprobacion individual aprobada del artefacto migration y escribe
la unica actualizacion CAS por journal con un evento historico
`formal-binding-migration`.

Despues de esa escritura, los gates metodologicos posteriores de ACT, ACCEPT
y CLOSE revalidan la lineage de cualquier task que cargue ese evento. La
comprobacion exige el artefacto migration actual y su digest, una aprobacion
migration vigente, la coherencia de `migrationKey` y revision, una operacion
journal committed viva o archivada, la preimage CAS y la postimage snapshot
con sus digests estaticos before/after. Cualquier inconsistencia se acumula
como `MIGRATION_LINEAGE_INVALID` y bloquea fail-closed. Si el evento fue
borrado pero la task formal sigue coincidiendo con el digest post-binding de
un artefacto migration, esa ausencia tambien es lineage invalida. Esta
comprobacion es adicional: no sustituye las aprobaciones normales de spec,
design o task.

La migracion no aprueba la task resultante. Como el digest de la task cambia,
el operador debe crear/responder despues la aprobacion de task/mini-plan que
exijan los gates normales. Una task no pristine, planificada, cerrada,
owned o fuera de scope sigue la ruta de supersedes-and-link; ninguna edicion
manual de JSON ni `task meta` puede sustituir este camino.

## Gates y permisos

ACT revalida referencias, digests, pertenencia al plan, escenarios,
contencion de alcance, ausencia de preguntas abiertas, aprobaciones actuales
y cierre de dependencias. ACCEPT repite esos controles y exige cobertura
exacta de esta tarea, verificacion, informe vigente aprobado y review/waiver.

Las rutas de alcance se comparan con su escritura canonica exacta y limites
de segmento, sin confundir `src/a` con `src/ab` o `SRC/a`. Los UUID se
resuelven sin distinguir mayusculas. Los enlaces y junctions se rechazan en
las comprobaciones de contencion.

Revocar consentimiento o cambiar registros invalida el siguiente gate.
Un bloqueo ocurre antes de crear el temporal de la transicion o reemplazar
la tarea; los locks propios se limpian sin recuperar locks ajenos.

Una consulta de metodologia es **solo un control metodologico**. No sustituye
la arista del workflow, `checkAction`, permisos nativos ni autorizacion para
red, instalaciones, publicacion o efectos destructivos.
Una tarea V2 con alcance vacio puede entrar en ACT, pero no recibe `edit`
en `checkAction` ni en el paquete de workflow.

### Aprobaciones como checkpoints de decision

Las aprobaciones se tratan como checkpoints de decision, no como un
formulario por accion: cada checkpoint declara owner (el actor que responde o
el dueno que delega), evidencia (objetivo ligado por digest: tarea, plan o
artefacto, con su alcance) y confianza declarada en la pregunta. El registro
actual no anade campos al esquema ni inventa confianza:
`approvalCheckpointSummary` (`src/core/approvals.mjs`) deriva el owner
declarado (el ultimo actor que respondio o `unassigned`), la evidencia
(target/digest/scope) y devuelve `confidence: { recorded: false, level: null }`
porque el registro no tiene campo de confianza. `approval show DIGEST` incluye
ese `checkpoint`; `approval show summary` devuelve el resumen agregado de solo
lectura; `scopegrain_approval_get` expone el mismo checkpoint y acepta
`telemetry: true`; la vista de Aprobaciones y `/api/approvals` muestran el
checkpoint con objetivo/digest y la telemetria agregada, sin historial por
persona. La telemetria
`approvalTelemetry` (`src/core/approval-telemetry.mjs`) es local, de solo
lectura y agregada: cuenta volumen por estado y tipo de objetivo, latencia
de primera respuesta y de pendientes, e indicadores agregados de fatiga (cola
pendiente, ratio de re-respuesta, ventana observada, decisiones por dia y dia
pico). No copia actores, comentarios ni contenido de objetivos, no escribe
telemetria nueva y no es vigilancia ni puntua fatiga individual. Sus limites:
no hay firmas humanas autenticadas ni medicion de fatiga individual.

## Evidencia e informe

`verification` conserva `checks` y puede incluir `coverage` y
`outcomeEvidenceId`. Cada cobertura contiene `requirementId`, `scenarioId`
y una lista no vacia de `checkIndexes` validos. Los pares no pueden repetirse
ignorando mayusculas. Los indices remiten a checks declarados, no ejecutados
por este validador.

El informe es un artefacto `report` V2, no un tipo adicional. Su `data` tiene
nueve campos: `schemaVersion`, `taskId`, `taskRevision`, `taskDigest`,
`specId`, `specDigest`, `designDigest`, `planDigest`, `verificationDigest`.
La version de `data` es 1; la version del artefacto es 2.
Sin plan, `planDigest` es null.

El digest de verificacion incluye checks y cobertura, excluyendo el
identificador del propio informe para evitar autorreferencia.
El informe vincula la revision REVIEW anterior a la transicion ACCEPT.
Una nueva ronda de implementacion requiere un informe vigente, aunque los
checks textuales coincidan con los de la ronda anterior.

Volver a ACT borra verificacion y review. Adjuntar una nueva verificacion
invalida la review anterior salvo que se aporte otra explicitamente en la
misma llamada. Incluir `outcomeEvidenceId` dentro de una nueva verificacion
en ACCEPT tampoco evita esta regla.

### Outcome V2 en tareas light bajo closeContract

Un `closeContract` con `outcome: "required"` aplica a todos los miembros,
incluidos los light. Desde la decision del owner del 2027-01-01 el gate exige
para ellos evidencia Outcome V2: en ACCEPT y en la revalidacion de CLOSE,
`verification.outcomeEvidenceId` debe resolver a un report V2 tipado,
aprobado y ligado a la tarea; si falta, `CLOSE_CONTRACT_OUTCOME_REQUIRED`; si
no resuelve o no liga, `CLOSE_CONTRACT_OUTCOME_INVALID`.

La factoria `outcome create` acepta una tarea light (V2/V3 sin `specId` ni
`designId`) solo cuando algun plan al que pertenece declara
`closeContract.outcome: "required"`; si no, falla con `OUTCOME_INVALID`
(mensaje "not a formal ..."). El `data` conserva los nueve campos con
`specId`, `specDigest`, `designDigest` y `planDigest` en `null`, y vincula
`taskId`, `taskRevision` (la revision REVIEW), `taskDigest` y
`verificationDigest`; las referencias incluyen la tarea y el JSON del plan
que impone el contrato. Un report light con campos formales no nulos se
rechaza (`OUTCOME_BINDING_MISMATCH`), y `validateOutcomeData` exige que
`specId`/`specDigest`/`designDigest` sean todos `null` o todos tipados
(`OUTCOME_DATA_MALFORMED`).

Limites declarados: el gate closeContract no compara spec/design/plan
digests reales ni cobertura de escenarios (no existen para light) y sigue
publicando `outcomeEnforced: "typed-task-binding"` con `outcomeNotEnforced`
(`specDigest`, `designDigest`, `planDigest`, `scenarioCoverage`) tanto en
`evaluateCloseContract` como en el resultado de `evaluateMethodology` cuando
hay contratos aplicables. Las tareas light sin un closeContract que exija
outcome mantienen el comportamiento previo: no se exige evidencia de outcome
y, si se aporta un locator en ACCEPT, se valida con el mismo subconjunto
task-bound y campos formales en `null`. El cuerpo del informe sigue siendo
declarado por el operador y la aprobacion es content-bound, no
autenticacion de verdad.

### Independencia de revision y defect escape

La revision independiente exige contexto, sesion o modelo distinto del autor;
el registro `schemaVersion: 2` resuelve dos sesiones registradas distintas y
cualquier ruta `fresh` con etiquetas declaradas o `waived` queda clasificada
como atestacion declarada, no como identidad autenticada. Para medir defect
escape se usa el proxy registrado `ACCEPT -> ACT` (retrabajo tras aceptar):
`defectEscapeReport` (`src/core/review-escape.mjs`) publica poblacion aceptada,
escapes y tasa por brazo (`fresh-registered`, `fresh-declared`, `waived`,
`same-context`, `absent`, `invalid`), y `reviewEscapeReport(ctx)` envuelve la
lectura del store con un marcador de error explicito. No hay etiquetas
semanticas de defecto en el registro: el proxy no es un conteo de defectos y
los identificadores de evidencia siguen siendo declaraciones. En alto riesgo
el protocolo exige ademas firma humana explicita en la revision (no solo un
segundo agente o etiqueta) y la autorrevision nunca es el unico gate; el
registro no impone un campo separado de firma humana, asi que queda como
obligacion declarada del protocolo. El waiver del owner es un estado
declarado, no una revision aprobada. Los fixtures de comparacion con y sin
revision independiente usan `compareReviewArms` con datos etiquetados, nunca
cifras inventadas. El fixture offline
`tests/fixtures/approvals-review-wave-review-escape.json` es sintetico y la
comparacion se reproduce con
`node --test tests/approvals-review-wave-review-escape.test.mjs`; no se
ejecutaron corridas reales con modelos distintos porque requieren red y gasto
de modelos con autorizacion explicita, de modo que esta evidencia offline no
afirma eficacia medida. `REVIEW_ESCAPE_PROTOCOL` publica protocolo y limites.

### Orden operativo para un ACCEPT formal

1. `REVIEW` (o `REVIEW -> REVIEW`): adjuntar la `verification`{checks,
   coverage} completa junto a un `review` valido en una sola llamada.
2. `outcome create`: el informe vincula la revision REVIEW vigente y
   `canonicalDigest({checks, coverage})` de la verificacion almacenada.
3. `approval create` + `approval answer` para el artefacto report
   (ligado por contenido a su digest).
4. `task transition ACCEPT --evidence` con `verification`{los mismos
   checks+coverage, `outcomeEvidenceId`: id del report} y `review`{...}.
   La atestacion se evalua sobre el candidato a `previousRevision` — la
   revision que el report vinculo — asi que el locator pertenece a la
   evidencia del propio ACCEPT.

Trampa a evitar: un `REVIEW -> REVIEW` posterior a `outcome create`
incrementa la revision; el report queda stale
(`OUTCOME_BINDING_MISMATCH`) y hay que recrearlo con una aprobacion
nueva. Nunca adjuntar `outcomeEvidenceId` mediante un auto-bucle.

## Interfaz y continuidad

La interfaz nueva distingue procedimientos de trabajo (`plan-work`,
`implement-task`) de operaciones de datos (`specification create`,
`design create`, `approval`, `outcome create`, `methodology check`).
Crear un registro PLAN o previsualizar una aprobacion no autoriza producto.
Las creaciones JSON tienen vista previa por defecto; `--apply` es explicito.
Los identificadores de una vista previa no quedan reservados.

Las respuestas de aprobacion usan revision y digest esperados bajo CAS;
no se aplican como una sustitucion generica de archivo.
Los ejemplos antiguos de tareas/planes sin referencias formales requieren
modo `manual`. El artefacto generico `spec` V1 no es una especificacion formal.

El contexto del runtime queda vinculado al cargar la configuracion o iniciar
el MCP. Tras cambiar configuracion/rutas hay que resolverlo de nuevo o
reiniciar el proceso; no hay watcher. Los snapshots del proyecto no
reemplazan las politicas del runtime instalado ni se actualizan en silencio.
No hay una operacion de reevaluacion de borradores bloqueados: no se deben
editar registros ocultamente para hacerlos pasar. Puede ser necesario crear
un registro explicito nuevo y conservar el anterior como historial.

### Presupuesto de contexto y memoria

El paquete de sesion admite un presupuesto derivado de la ventana usable
(`usableTokenBudget`: ventana declarada menos reserva, multiplicada por una
fraccion). Defaults documentados y exportados junto a los helpers:
`USABLE_BUDGET_DEFAULT_RESERVE_TOKENS=2048`,
`USABLE_BUDGET_DEFAULT_RATIO=0.6` y
`COMPRESS_LOG_DEFAULT_MAX_ENTRIES=6`; un `tokenBudget` explicito siempre gana
a la derivacion. La poda adaptativa sigue siendo opt-in (sin `tokenBudget` no
hay bloque `budget` ni recortes) y el techo advisory por defecto es
`packetBudgetTokens=16000` (`policy/operation-limits.json`). El indice de
catalogo usa ese mismo valor de politica como techo por defecto
(`scripts/context-cost.mjs` lo lee de operation limits en vez de duplicar un
numero) y declara truncado o warning cuando se excede.

Las alertas son visibles en `warnings[]`: el paquete avisa cuando la cifra
`wire` supera `packetBudgetTokens` aunque ya existan otros avisos (deuda de
outbox, indice obsoleto, docs derivados), avisa cuando un presupuesto
explicito o derivado de la ventana sigue excedido tras la poda (secciones
irreducibles) y el resumen de catalogo declara truncado o exceso en
`catalogBudget.warnings`. `tokenEstimate.wire` es la cifra honesta
auto-inclusiva y cubre tambien los bytes de los avisos.

La compresion de colas de worklog es opt-in (`compress: true`), determinista
(muestreo uniforme cabeza-cola de 6 entradas por defecto), no muta la
entrada y declara `compressed` con entradas leidas y guardadas. La poda
adaptativa respeta un orden de tiers declarado: rehidratacion VantaDB, resumen
de catalogo (`byKind` y luego la seccion), colas de `activity`/`progress`
(dejando al menos una entrada) y sesiones; `tasks` y la identidad del
workspace nunca se descartan y cada recorte queda marcado
(`droppedForBudget`, `summary`, `byKindDroppedForBudget`,
`sessionsDroppedForBudget`).

Cuando el chequeo por fingerprint demuestra que el indice de estructura
esta obsoleto (`structure.stale: true`), la seccion `structure` del paquete
se compacta: conserva `indexed`, `fingerprint` (stored/actual), `summary`,
`liveFiles`, `recommendedCommand` (`scopegrain structure refresh --project . --apply`)
y, si hay tarea activa con alcance, solo los conteos
`relevant.matched`/`relevant.total` con `files: []`, `filesOmitted: true` y
`filesOmittedReason: "structure-index-stale"`; no vuelca filas de un indice
obsoleto. Con el indice fresco la rodaja relevante acotada a 200 filas se
mantiene, y con `--no-structure` (vista almacenada sin chequeo,
`stale: null`) la forma previa no cambia. La prueba de frescura sigue siendo
un rescan stat-only de solo lectura: la compactacion reduce bytes del
paquete, no el tiempo de ese probe.

El reporte `metrics --usage` sigue derivando del estado operativo local y no
inventa consumo de tokens LLM por tarea (el host no lo expone; queda en sus
logs/sesiones). La unica senal de origen MCP es un log de invocaciones
opt-in y acotado: con `SCOPEGRAIN_MCP_USAGE_LOG=1` en el proceso del servidor
MCP, cada llamada manejada por el servidor agrega una linea sin payload
(`{schemaVersion:1, at, tool}`, sin argumentos ni resultados) en
`<paths.state>/cache/mcp-usage.jsonl`, con tope de 2000 lineas / 256 KiB y
recorte de las mas viejas; es best-effort (un fallo de escritura no afecta el
resultado de la tool) y las sondas directas a `createMCPTools` no se cuentan.
Sin ese log o sin opt-in las filas MCP siguen en cero; el reporte lo declara
en `reader.mcpUsageLog` (`status`, `entries`, `malformed`, `hint`) y en
`limits`, y los ceros significan "sin senal atribuida", nunca no-uso probado.
La senal opt-in del plugin OpenCode (`SCOPEGRAIN_OPENCODE_USAGE_LOG=1`)
anade `opencode-usage.jsonl` en `<paths.state>/cache/` (2000 lineas /
262144 bytes), con `kind` tool|context, superficie mcp|cli|native, tool,
tarea activa, `durationMs` y `contextBytes` (bytes UTF-8, no tokens), sin
prompts ni secretos; `metrics --usage` la agrega en la seccion `opencode` y
en filas cli/mcp reconocidas. El consumo de tokens LLM del host permanece en
`opencode.db`/sesiones de OpenCode y no se lee ni se inventa.

La memoria operativa local vive bajo `paths.memory` resuelto dentro de la
raiz de cada proyecto (registros aislados por proyecto; nombres de log
cerrados sin escape de ruta) y separa el segmento activo JSONL de los
segmentos archivados inmutables (`archives: true` lee encadenado). La
rehidratacion y las proyecciones VantaDB derivan namespaces puros de la
identidad del proyecto (`l1/sg-<projectHash>` por proyecto y sin fragmentar
por areas, `sg-formal-v1-<scopeHash>` sensible a areas, `l1`/`l3` derivadas);
el aislamiento por namespace no es un ACL autenticado, el pool global de
`memory_recall` sigue siendo un riesgo documentado y VantaDB permanece
opcional y congelado fuera de la superficie estable. La validacion offline
es determinista (fixture de paquete/indice y funciones puras de namespace);
no hay spawn de backend en estos tests. El A/B real con modelo pago de
proyeccion curada (3fde81a8) y compresion (9e465b01) se registro despues en
[real-token-ab-2026-12-31.md](real-token-ab-2026-12-31.md) (12 sesiones,
USD 0.037, compresion solo via MCP de fixture; limites y varianza en el
informe). Limites completos en [VantaDB como backend de memoria](../vantadb.md).

## Planificador unico, verificacion y subagentes

Por defecto hay **un solo planificador** y **verificacion explicita** de cada
cambio:

- **Planificador unico.** El agente lead (o el operador) mantiene el plan y la
  lista de tareas; los demas participantes reciben una tarea concreta con
  contrato, alcance y criterio de cierre. No se abre un segundo plan paralelo
  ni se delega la decision de alcance.
- **Verificacion por defecto.** Todo cambio se cierra con una comprobacion
  concreta registrada (comando ejecutado y su resultado); "deberia funcionar"
  no cuenta como evidencia. Si no se pudo ejecutar, se reporta como no
  verificado.
- **Subagentes justificados.** Solo se delega cuando la descomposicion lo
  justifica: trabajo independiente en archivos disjuntos, investigacion
  acotada que no bloquea, o verificacion separada. No se usa un subagente para
  lo que el planificador puede hacer en un paso ni para evitar decisiones
  del propietario.
- **Fallo de coordinacion multi-agente (tipos MAST).** Cuando se usa mas de un
  agente, se registran las senales de fallo conocidas en la evidencia o en el
  informe breve: repeticion de pasos ya hechos, desobediencia de la
  especificacion o del contrato de la subtarea y falta de terminacion (un
  subagente que no devuelve un resultado acotado). Son datos para corregir la
  descomposicion, no etiquetas para culpar a un agente.

Aplicar este marco no cambia la clasificacion ODD: si el alcance toca contrato
publico, seguridad, datos o verificacion, se aplica la ruta formal
correspondiente. Ver tambien [workflows](workflows.md) para el uso de carriles
y worktrees.

## Pruebas de borde, estado derivado y reloj

La guia de referencia [patrones de testing](../../resources/core/references/testing-patterns.md)
fija tres reglas que cualquier requisito debe seguir al escribir escenarios:

- **Terminos de limite**: "hasta", "desde", "maximo", "minimo" o un umbral
  exigen casos en -1, exacto y +1 (p. ej. 49.99 / 50.00 / 50.01) y fijar en
  prosa si el borde exacto entra.
- **Estado derivado**: contadores, pendientes y agregados exigen una asercion
  independiente del efecto principal y una linea de por que importa.
- **Reloj y entrega tardia**: declara el reloj autoritativo (hora de evento,
  recepcion o procesamiento local), decide si el instante exacto entra y prueba
  entrega tardia, duplicados, reordenacion y rafagas al recuperar conexion.
  Superficies con reloj de Scopegrain que deben declararlo: `until` de
  excepciones, registros de verificacion (`verifyRun`) y ventanas de
  sesiones/presupuestos.

## Limites de confianza

Los hashes vinculan registros validados y payloads declarados, no el
worktree completo, bytes mutables de logs o la verdad de una afirmacion.
Autor, revisor y aprobador son identidades atribuidas, no autenticadas.
Un informe historico puede consultarse aunque ya no permita aceptar trabajo.

No existe transaccion serializable entre todos los archivos ni bloqueo
continuo de permisos. Las comprobaciones de rutas no son un sandbox del
sistema operativo contra sustituciones concurrentes hostiles del filesystem.
Scopegrain no intercepta herramientas nativas ni convierte una cadena de
prompts en garantia de seguridad o ausencia universal de alucinaciones.

La escalada de investigacion es una politica y procedimiento: registrar la
hipotesis causal, revisar fallos repetidos y pedir acceso a red cuando haga
falta. No es un ejecutor oculto de busquedas, modelos o agentes.

Limite de enforcement: el runtime solo mecaniza el contador de reworks —
`revisitDesignAfterAttemptsWithoutProgress` (3 ciclos `VERIFY→ACT` sin
visita a `RESEARCH` bloquean `→ACT`). La mitad de similitud causal
(`investigateAfterSimilarFailures`, 2 fallos causalmente similares →
investigar) esta declarada y NO mecanizada: las hipotesis de fallo no son
un campo del record y la similitud causal nunca se infiere de conteos —
juzgarla sigue siendo obligacion del agente segun
`resources/core/rules/research-escalation.md`.
