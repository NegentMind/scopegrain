# Frontera de herramientas del harness

Las consultas MCP están vinculadas al proyecto seleccionado. El servidor
registra 79 herramientas `scopegrain_*` en cuatro clases de anotación:

- **Solo lectura local (43)** - `readOnlyHint:true, openWorldHint:false`:
  `approval_get`, `approval_target`, `artifact_get`, `catalog_get`,
  `catalog_list`, `check_action`, `checklist_get`, `checklist_list`,
  `get_task`, `goal_list`, `goal_show`, `inspect`, `list_tasks`,
  `mcp_inventory`, `memory_proposals`, `memory_read`, `memory_status`,
  `methodology_check`, `migration_get`, `metrics`, `note_get`, `note_list`,
  `note_search`, `note_links`, `plan_get`, `plan_next`,
  `plan_preview`,
  `resource_diagnose`, `resource_search`, `session_get`, `skills_list`,
  `skills_search`, `skills_show`, `skills_status`,
  `specification_get`, `status`, `task_link_suggest`, `task_suggest`,
  `tools_discover`, `tools_list`, `tools_show`, `verify_list`,
  `workflow_packet`.
- **Solo lectura con backend (6)** — `readOnlyHint:true` PERO
  `openWorldHint:true`: `context`, `session_resume`, `memory_get`,
  `memory_search`, `memory_recall`, `memory_context`. Semántica de lectura,
  aunque el handler lanza el binario `vantadb-server` enrolado y envía
  datos (consultas, claves, IDs de registro) al backend de memoria
  configurado — la anotación anuncia honestamente el mundo externo que
  alcanzan.
  `memory_recall` usa por defecto un `memory_search` acotado al proyecto
  sobre `l1/sg-<projectHash>` (solo los registros de este proyecto); un
  `scope` explícito (`session`/`agent`/`team`) opta deliberadamente al
  pool `memory_recall` del engine, que es machine-global en
  `agent`/`team` y puede devolver memorias de otros proyectos — opt-in
  documentado, no una fuga.
- **Escritura local (28)** - `WRITE_LOCAL`: `next_task` (solo escribe cuando
  `claimBy` está fijado - si no, es una lectura), `task_meta` (parche de
  metadatos CAS), `task_transition` (transición CAS del FSM de tareas),
  `task_repair` (reparación CAS de evidencia almacenada inválida),
  `task_create` (creación de registros de tarea), `task_authorize`,
  `task_reassess`, `task_link`, `task_unlink`, `memory_add`,
  `note_create` (nota owned bajo las rutas de memoria del proyecto;
  dry-run salvo `apply:true`),
  `migration_create`, `migration_apply`, `goal_create`, `goal_update`
  (parche CAS de los campos de medición de un goal, mismo core que
  `goal update`), `plan_update`
  (parche de gobernanza sobre un plan owned probado), `tools_register`
  (registro de herramientas del proyecto; el sha256 se deriva del fichero
  de entrada real, dry-run salvo `apply:true`), `tools_remove` (dry-run
  salvo `apply:true`), `verify_add`, `verify_approve`, `verify_run`
  (ejecuta un comando aprobado explícitamente con argv literal, sin shell),
  `approval_create`, `approval_answer`, `specification_create`,
  `design_create`, `outcome_create` (tipados o `owned:true`),
  `checklist_create` y `checklist_mark`. Todas son mutaciones acotadas
  registradas en journal o escrituras create-only; dry-run por defecto
  donde el CLI previsualiza.
- **Escritura de descarte (2)** — `WRITE_DISCARD`, `destructiveHint:true`:
  `task_disposition`, `goal_transition`. Semántica de descarte — una
  disposición `discarded`/`cancelled` o un goal `dropped` archiva trabajo —
  aunque la escritura en sí sea un parche CAS acotado.

La creación de tareas y las transiciones del ciclo de vida ahora están
disponibles vía MCP — revisiones anteriores las mantenían deliberadamente
solo en CLI para que un agente sin shell no pudiera conducir la FSM de
punta a punta; la decisión se revirtió para agentes solo-MCP. Ambas
mantienen la disciplina del CLI: `task_transition` y `task_create`
previsualizan por defecto (`mode:"dry-run"`, el registro exacto que la
escritura almacenaría, gates metodológicos incluidos) y solo `apply:true`
confirma; un `CLOSE` aplicado archiva el resultado en el log de progreso
(best-effort), igual que `task transition --apply`. `task_create` acepta
el documento `input` completo (claves de `task create --input`) o la
forma de campos planos; ambas son mutuamente excluyentes. Las
herramientas de migración siguen la misma disciplina: `migration_create`
y `migration_apply` previsualizan por defecto y solo `apply:true`
escribe. Las herramientas de paridad de flujo real cubren el resto de
gates del CLI por MCP: verificación (`verify_list`, `verify_add`,
`verify_approve`, `verify_run`), aprobaciones (`approval_target`,
`approval_create`, `approval_answer` incluida la forma batch acotada por
política), creación tipada/owned de artefactos (`specification_create`,
`design_create`, `outcome_create`), autorización/reevaluación y enlaces
de tareas, checklists de revisor y `goal_show`. `verify_run` ejecuta solo
un comando aprobado explícitamente mediante spawn de argv literal, nunca
una shell.

Cada resultado de herramienta lleva `structuredContent` junto al bloque
de texto JSON (los payloads no-objeto se envuelven como `{result: ...}`),
y cada herramienta anuncia un `outputSchema`: un esquema de objeto
superficial tipado en las herramientas de alto tráfico (`context`,
`task_*`, `next_task`, `memory_*`, `catalog_*`, `goal_*`, `metrics`,
`check_action`, `plan_next`) y un objeto permisivo con
`additionalProperties` en el resto.

Las lecturas de catálogo (`catalog_list`, `catalog_get`,
`workflow_packet`, `resource_search`, `resource_diagnose`) aún realizan
una escritura deliberada: `loadWorkspaceCatalog` persiste un registro
solo-fingerprint bajo `<paths.state>/cache/` para no re-hashear un
catálogo verificado en cada llamada. El registro no almacena contenido
del catálogo y la escritura es best-effort — un state dir no escribible
nunca falla la lectura. `readOnlyHint` es honesto sobre la semántica de
dominio, no sobre esta contabilidad de caché derivada.

Las anotaciones de herramientas no crean control de acceso ni autorizan
acciones nativas. Stdout pertenece a los mensajes del protocolo; el
logging de diagnóstico usa stderr. Las pruebas del SDK instalado y la
interoperabilidad con host real son evidencias separadas.

## Disposición por herramienta

Clave de clase: `read-only` = `READ_ONLY`, `backend` = `READ_BACKEND`,
`write` = `WRITE_LOCAL`, `discard` = `WRITE_DISCARD`. Las descripciones son
los campos `description` anunciados; `scopegrain_mcp_inventory` devuelve el
mismo conjunto derivado de los descriptores vivos.

| Herramienta | Clase | Descripción |
|---|---|---|
| `approval_get` | read-only | Lee una aprobación almacenada ligada a contenido por ID SHA-256 |
| `artifact_get` | read-only | Obtiene un artefacto almacenado por tipo y UUID |
| `catalog_get` | read-only | Obtiene un recurso del catálogo con su contenido literal |
| `catalog_list` | read-only | Lista entradas del catálogo, opcionalmente filtradas por tipo |
| `check_action` | read-only | Comprueba si la política permite una acción en el estado de la tarea |
| `get_task` | read-only | Obtiene una tarea por UUID |
| `goal_list` | read-only | Lista goals; gana la última entrada por id |
| `inspect` | read-only | Descubrimiento read-only del manifiesto del proyecto vinculado |
| `list_tasks` | read-only | Lista las tareas almacenadas y las entradas malformadas |
| `mcp_inventory` | read-only | Inventario formal de herramientas MCP derivado de los descriptores vivos |
| `memory_proposals` | read-only | Lecciones recurrentes o duplicadas mapeadas a propuestas de promoción/fusión de reglas; solo sugiere |
| `memory_read` | read-only | Lee la cola de entradas de un log de memoria operativa |
| `memory_status` | read-only | Enrolamiento VantaDB, presencia de binario/almacenamiento y eventos de journal comprometidos pendientes |
| `methodology_check` | read-only | Comprueba los gates metodológicos declarados para ACT o ACCEPT sin escribir |
| `migration_get` | read-only | Inspecciona un artefacto de migración y su estado de aplicación actual sin escribir |
| `metrics` | read-only | Métricas derivadas de tareas: conteos por estado/backlog/prioridad/disposición, tasas de verificación y primer intento, percentiles de cierre, resultados por skill |
| `note_get` | read-only | Lee una nota owned probada por UUID |
| `note_list` | read-only | Lista notas owned probadas, más recientes primero; los ficheros no probados afloran como malformed, nunca se adoptan |
| `note_search` | read-only | Búsqueda substring insensible a mayúsculas sobre títulos, cuerpos y tags de notas probadas (búsqueda de texto local; la búsqueda semántica queda en el sync al backend de memoria) |
| `note_links` | read-only | Enlaces salientes resueltos y referencias entrantes de una nota probada |
| `plan_get` | read-only | Obtiene un plan almacenado por clave |
| `plan_next` | read-only | Preparación de dependencias de un plan según el estado real de las tareas |
| `plan_preview` | read-only | Radiografía previa a la ejecución: preparación, oleadas, riesgos de orden y estimación agregada de tokens |
| `resource_diagnose` | read-only | Diagnostica un recurso del snapshot frente a su hash fijado |
| `resource_search` | read-only | Busca en los metadatos de recursos del snapshot del workspace |
| `session_get` | read-only | Obtiene una sesión almacenada por UUID |
| `skills_list` | read-only | Lista skills de raíces de proyecto, globales y personalizadas declaradas con filtros; escaneo vivo de solo lectura, nunca escribe ni ejecuta skills |
| `skills_search` | read-only | Ordena skills por consulta sobre id, nombre, descripción, tags, disparadores y categorías; solo lectura y determinista |
| `skills_show` | read-only | Muestra una entrada de skill, su raíz y las entradas sombreadas con el mismo id |
| `skills_status` | read-only | Estado del manifiesto multi-raíz de skills: raíces, categorías, sombras, conteos y drift del índice almacenado |
| `specification_get` | read-only | Lee una especificación estructurada por UUID del proyecto vinculado |
| `status` | read-only | Informe doctor read-only del proyecto vinculado |
| `task_link_suggest` | read-only | Aristas candidatas entre tareas (huecos del DAG del plan, títulos similares); aplicar la sugerencia sigue siendo una escritura explícita `task link` |
| `task_suggest` | read-only | Sugiere capacidades desde los metadatos de la tarea (type/title/contract/scope); nunca muta task.skills |
| `tools_discover` | read-only | Escanea scripts/ y el dir de scripts del scratch en busca de candidatos ejecutables: entradas no registradas y registradas cuyo hash cambió (solo lectura) |
| `tools_list` | read-only | Lista el registro de herramientas del proyecto (nombre, propósito, entrada, sha256 fijado) |
| `tools_show` | read-only | Muestra una herramienta registrada por id o nombre con el estado vivo del hash de su entrada |
| `approval_target` | read-only | Descripción read-only del objetivo (digest canónico y alcance derivado) para una tarea, plan o artefacto |
| `checklist_get` | read-only | Lee una checklist de revisor por UUID |
| `checklist_list` | read-only | Lista checklists de revisor y entradas malformadas, opcionalmente filtradas por UUID de tarea |
| `goal_show` | read-only | Rollup derivado de un goal: tareas vinculadas, conteos, porcentaje, planes y salud |
| `verify_list` | read-only | Lista los comandos de verificación almacenados (aprobados y no aprobados) |
| `workflow_packet` | read-only | Paquete de workflow para un comando del catálogo |
| `context` | backend | Paquete de arranque de sesión: puntero a instrucciones, identidad del workspace, distribución de tareas, trabajo listo, progreso reciente, goals abiertos, eventos de journal pendientes, tarea activa y rehidratación de memoria |
| `memory_context` | backend | Rehidrata un registro: busca en todos los namespaces proyectados `sg-formal-v1-*` eventos de journal que mencionen el ID |
| `memory_get` | backend | Lee un registro del backend VantaDB enrolado por namespace y clave |
| `memory_recall` | backend | Recall L1 sobre el backend VantaDB enrolado; un `scope` explícito opta al pool machine-global `agent`/`team` |
| `memory_search` | backend | Búsqueda híbrida sobre un namespace del backend VantaDB enrolado |
| `session_resume` | backend | Restaura el estado operativo de la sesión (uso, estado de tareas, guía, rehidratación por registro), no el historial de conversación |
| `goal_create` | write | Crea un registro de goal/objetivo al que las tareas se vinculan vía goalIds, con los campos de Goals V2 |
| `goal_update` | write | Actualiza metrics, successMetrics o guardrails de un goal existente (CAS por revisión; id, título y estado nunca cambian) |
| `memory_add` | write | Añade una entrada a un log de memoria operativa (lessons\|outcomes\|progress\|activity) |
| `migration_apply` | write | Aplica un artefacto de migración aprobado por la ruta CAS registrada en journal; dry-run salvo `apply:true` |
| `migration_create` | write | Crea un artefacto gobernado de migración de primer vínculo formal; dry-run salvo `apply:true` |
| `next_task` | write | Selecciona la siguiente tarea que la compuerta ACT admitiría (PLAN + activa + sin reclamar + deps y compuertas despejadas) y opcionalmente la reclama con una nota |
| `note_create` | write | Crea una nota de texto libre owned bajo las rutas de memoria del proyecto (creación en journal de dos eventos con sidecar de ownership); previsualiza por defecto, solo `apply:true` escribe |
| `plan_update` | write | Parche de gobernanza dirigido sobre un plan owned probado: resuelve o declara blockings owner-decision y/o fija el closeContract; dry-run salvo `apply:true` |
| `task_create` | write | Crea un registro de tarea en el estado inicial del workflow; dry-run salvo `apply:true` |
| `task_meta` | write | Patch de metadatos CAS sobre una tarea: fija campos semánticos, añade una nota o actualiza el estado de un paso |
| `task_transition` | write | Conduce la FSM de tareas con la misma transición CAS que el CLI; dry-run salvo `apply:true` |
| `task_repair` | write | Limpia evidencia almacenada inválida de `verification`/`review` con la misma reparación CAS que el CLI `task repair`; dry-run salvo `apply:true`; los registros owned fallan cerrado (`OWNED_TASK_REPAIR_UNSUPPORTED`) |
| `tools_register` | write | Registra una herramienta del proyecto por fichero de entrada; el sha256 se deriva del fichero real. Dry-run salvo `apply:true` |
| `tools_remove` | write | Elimina una herramienta registrada por id o nombre. Dry-run salvo `apply:true` |
| `approval_answer` | write | Responde una aprobación pendiente o un lote acotado por política (dry-run por defecto) |
| `approval_create` | write | Crea una aprobación pendiente ligada a contenido desde un objetivo descrito (dry-run por defecto) |
| `checklist_create` | write | Crea una checklist de revisor ligada a una tarea (dry-run por defecto) |
| `checklist_mark` | write | Fija el veredicto de un ítem de checklist con CAS por revisión (dry-run por defecto) |
| `design_create` | write | Crea un diseño V2 tipado o un registro de diseño owned (dry-run por defecto) |
| `outcome_create` | write | Crea evidencia de outcome tipada o un registro de outcome owned (dry-run por defecto) |
| `specification_create` | write | Crea una especificación V2 tipada o un registro de especificación owned (dry-run por defecto) |
| `task_authorize` | write | Autoriza una evaluación metodológica missing con CAS (dry-run por defecto) |
| `task_link` | write | Añade una dependencia o relación tipada a una tarea, rechazando autoenlaces (dry-run por defecto) |
| `task_reassess` | write | Reemplaza la evaluación metodológica de una tarea ligera con CAS (dry-run por defecto) |
| `task_unlink` | write | Retira una dependencia o relación tipada de una tarea (dry-run por defecto) |
| `verify_add` | write | Registra un comando de verificación con argv literal (sin sintaxis de shell; dry-run por defecto) |
| `verify_approve` | write | Aprueba un comando de verificación almacenado y fija el ejecutable resuelto (dry-run por defecto) |
| `verify_run` | write | Ejecuta un comando aprobado explícitamente con spawn de argv literal, timeout y asserts (sin shell) |
| `task_disposition` | discard | Fija o limpia la disposición de una tarea (deferred\|icebox\|future\|discarded\|cancelled; active la limpia) |
| `goal_transition` | discard | Cambia el estado de un goal por el ciclo de vida Goals V2 (`proposed`, `active`, `at-risk`, `verifying`, `stalled`, `abandoned` junto a los legacy `open`, `achieved`, `dropped`) |

## Mantener un inventario de herramientas (cualquier harness)

Cuando un host expone herramientas MCP o de plugins, mantén un archivo de
inventario canónico y trátalo como un artefacto mantenido:

- **Fuente de verdad:** los archivos de config del host (a nivel proyecto +
  global) y el comando `list` en vivo — no este documento. Verifica el
  estado con llamadas reales, no solo con declaraciones de config.
- **Modos de acceso:** registra cómo se alcanza cada servidor. Algunos hosts
  exponen herramientas nativamente en el toolset del agente; otros solo a
  través de una llamada indirecta execute/sandbox. La exposición nativa
  cuesta contexto de prompt — gástalo en las pocas herramientas de alto
  valor. Regla general: si una herramienta aparece en tu toolset, llámala
  directamente; si no, vive detrás de la llamada indirecta.
- **Actualiza en el mismo commit** que cambia la config del servidor.
  Regenera la lista desde la herramienta en vivo en lugar de editarla a
  mano.
- **Desactivados por defecto:** registra qué servidores están
  deliberadamente apagados y por qué (coste de contexto, clave ausente,
  proveedor degradado). Un servidor deshabilitado es una decisión, no un
  accidente.
- **Proveedores tras agregadores:** no actives un proveedor como servidor
  suelto cuando un agregador ya lo envuelve con seguimiento de presupuesto
  y fusión; habilítalo en la config propia del agregador.

## Orden de búsqueda de código (cuando existen herramientas de grafo)

Si el host ofrece una herramienta de code-graph / índice semántico, úsala
antes que la búsqueda de texto:

| # | Capacidad | Uso |
|---|---|---|
| 1 | Explore (símbolo → fuente + rutas de llamada + blast radius en una llamada) | Primera opción; confía en el resultado, no lo re-verifiques con grep |
| 2 | Búsqueda en grafo (BM25/semántica sobre todo el repo) | Puente de vocabulario para encontrar símbolos |
| 3 | Trace path (callers/callees transitivos, flujo de datos) | Análisis de impacto |
| 4 | Get snippet (fuente exacta de un símbolo) | Tras la búsqueda, lectura precisa |
| 5 | Query graph (multi-hop, complejidad, rutas calientes, ciclos) | Preguntas estructurales |
| 6 | Vista de arquitectura (clusters, hotspots, fronteras) | Orientación |
| 7 | Detect changes (blast radius de un diff vs. una base) | Pre-commit / revisión de PR |
| 8 | Búsqueda de texto aumentada (grep ordenado por estructura) | Patrones textuales |
| 9 | Estado/cobertura del índice | Antes de confiar en el grafo |
| 10 | `grep` / `read` | Solo fallback: configs, docs, archivos no indexados, confirmar un detalle |

Si el grafo reporta un aviso de pending-sync, lee el archivo directamente;
si no existe índice, las herramientas normales son la respuesta.

## Cuándo usar cada grupo

| Necesidad | Primer recurso |
|---|---|
| Estructura/símbolos del código del repositorio | Las herramientas de code-graph de arriba |
| Investigación web | La cascada de búsqueda documentada del proyecto (primero sin clave, luego multi-motor, luego extracción profunda) |
| Estado de tareas/workflow | Las herramientas de tareas del harness vinculado |
| Verificación de navegador/visual | Una herramienta de navegador real (capturas de pantalla, auditorías, red) |
| Documentos compartidos del equipo | La integración de docs del proyecto |
| Gestión de sesión/modelo | Las propias herramientas de sesión del host |

Un servidor marcado "no usar" para un rol dado es una decisión de ahorro de
contexto: la herramienta existe pero su coste supera su valor para ese rol.

<!-- Cross-references: → see graph-investigation.md, task-domain.md, skills-engineering.md -->
