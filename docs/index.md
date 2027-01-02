# Índice documental

Este índice enlaza los documentos públicos de `docs/` en español, organizados
por audiencia: operador, contribuidor y evaluador. Cada documento aparece una
sola vez, en su audiencia principal. La versión en inglés de este
índice es [`docs/en/index.md`](en/index.md).

**Taxonomía:** la documentación para usuario final vive en `docs/` y
`docs/en/`; la documentación interna (mantenimiento, historia y evaluación)
vive en [`docs/internal/`](internal/README.md). La [taxonomía completa](README.md)
describe la separación; las entradas internas de este índice apuntan a
`docs/internal/`.

**Política de idioma (decisión 672, 2026-12-16; actualizada 2026-12-29):**
la documentación canónica es la española en `docs/` y `README.md`; `docs/en/`
y `README.en.md` mantienen la traducción al inglés como versión secundaria.
Si ambas versiones difieren, prevalece el texto en español. La paridad de
títulos entre ambos conjuntos se mantiene como gate bilingüe.

**Sitio público:** [GitHub Pages](https://negentmind.github.io/scopegrain/)
sirve este árbol (ES y EN) como sitio estático con `llms.txt` en la raíz;
la guía de generación y activación está en [docs-site.md](internal/docs-site.md).

Los documentos que incluyen bloques generados -el mapa de capacidades y el
informe del sistema- se regeneran con `scripts/generate-docs.mjs`; esos
bloques no se editan a mano. El [quickstart](quickstart.md) es la fuente única
del camino de primera tarea; [primeros pasos](getting-started.md) y el
[tutorial](tutorial.md) amplían el ciclo y no duplican ese camino.

## Producto y diseño

- [Producto (PRODUCT.md)](../PRODUCT.md) — qué es Scopegrain y para quién,
  en palabras del propietario.
- [Diseño (DESIGN.md)](../DESIGN.md) — lenguaje visual y reglas de diseño
  del viewer.
- [Glosario](glossary.md) — un término canónico por concepto para las
  colisiones de nombres.
- [Núcleo gratuito y Pro](internal/core-vs-pro.md) — qué queda gratis, qué se reserva a
  Pro y qué no se promete (sin precios).
- [MVP: el mínimo producto usable](mvp.md) - qué está soportado de verdad,
  qué es experimental y qué no promete Scopegrain.
- [Posicionamiento](internal/product-positioning.md) - capa host-neutral de contrato,
  evidencia y continuidad; local-first de operador único con export opt-in,
  límites honestos y revisión de landscape fechada.
- [Exportación opt-in de evidencia](evidence-export.md) - formato portable de
  solo lectura para compartir evidencia sin sincronización multiusuario.
- [Política de deprecación y congelación de superficie (pre-1.0)](deprecation-policy.md) -
  qué se congela, excepciones, ventana de deprecación, superficies
  experimentales y criterios de salida a 1.0.
- [Dogfood del flujo diario: métricas y hallazgos](internal/dogfood-daily-flow.md) —
  uso real interno del 2026-12-11 al 2026-12-21 (445 tareas cerradas, tiempo
  hasta `CLOSE`, fricción y `estTok` del paquete de contexto); sin validación
  externa.

## Operador

Para quien usa Scopegrain en un proyecto: instalación, trabajo diario con
tareas y recuperación cuando algo queda a medias.

- [Recorrido diario de una tarea](daily-task-flow.md) — el ciclo verificado
  de punta a punta y el formato exacto de `--evidence`.
- [Investigaciones](research.md) — registrar un tema, ejecutarlo y archivar el
  informe con procedencia.
- [Revisión independiente e informes](internal/review-and-reports.md) - la revisión de
  contexto distinto y los informes: canónico `outcome create` (report V2),
  alias deprecados `report save` / `artifact add report`.
- [Triaje del backlog](internal/backlog-triage.md) — la regla de tres condiciones, los
  cubos y el procedimiento repetible.
- [Quickstart: de cero a primera tarea cerrada](quickstart.md) - objetivo
  medible: menos de 10 minutos desde la instalación hasta una primera tarea
  en `CLOSE` con evidencia verificable.
- [Guía OpenCode: de cero a primera tarea](opencode-quickstart.md) -
  anfitrión soportado principal: instalar, init, activar el host, fusionar el
  MCP a mano en `opencode.jsonc`, verificar y cerrar una tarea.
- [Demo del producto](internal/demo/README.md) — recorrido corto en vídeo (ES/EN, con
  subtítulos) de init a tarea cerrada, con texto equivalente.
- [Transcripción de la demo](internal/demo/transcript.md) — texto equivalente bilingüe (ES/EN) de los vídeos del demo.
- [Primeros pasos: tutorial de punta a punta](getting-started.md) — recorrido
  por el ciclo de vida de una tarea: inspección, init, contexto, creación,
  transiciones, verificación acotada, cierre y visor.
- [Tutorial: de cero a un proyecto funcionando](tutorial.md) — recorrido
  completo y verificado; cada comando se ejecutó en un directorio temporal
  con un `package.json` mínimo.
- [Incorporacion y personalizacion](onboarding.md) — guía para incorporar un
  proyecto a Scopegrain; el harness propone y el propietario decide.
- [Referencia de la superficie CLI](cli-reference.md) — referencia de los
  verbos del binario `scopegrain`.
- [Flujo de tareas y evidencias](task-workflow.md) — comandos de tarea,
  progresión de revisión y formato de evidencias.
- [Workflows y continuidad](internal/workflows.md) — parámetros `--project`/`--config`
  de los comandos sobre un proyecto y continuidad entre sesiones.
- [Organic y SDD](internal/methodology.md) — Organic Driven Development: los
  resultados observables son los criterios de aceptación; no es lo mismo que
  Observability-Driven Development, capacidad distinta y optativa.
- [Visor (bloque G)](viewer.md) — visor local de solo lectura por defecto
  para los stores de Scopegrain, con su API JSON solo-localhost.
- [Ciclo de vida del producto](lifecycle.md) — adoptar, actualizar,
  respaldar, restaurar y desinstalar se suman a init y doctor, con vista
  previa de solo lectura y operaciones create-only.
- [Recuperacion explicita del journal](journal-recovery.md) — recuperación
  sobre una operación conocida, en un proyecto y workspace ya enrolados.
- [Códigos de error y exit codes](error-codes.md) — propuesta por defecto
  pendiente de aprobación del owner; el contrato implementado vigente está
  al final del documento.
- [VantaDB como backend de memoria](vantadb.md) — proyección opt-in de los
  eventos `committed` del journal interno a VantaDB; nada descarga, instala
  ni sincroniza sin un comando explícito.
- [Proyecciones de hosts nativos](native-hosts.md) — procedimientos canónicos
  y snapshots de proyecto compartidos entre hosts documentados; los archivos
  nativos son puentes delgados.
- [Compatibilidad y fuentes oficiales](compatibility.md) — alcance de la
  compatibilidad documental entre hosts; no certifica comportamiento
  equivalente entre productos.
- [Seguridad y modelo de confianza](security.md) — qué es y qué no es
  Scopegrain frente a los límites operativos declarados.
- [Stack global instalado (ecosistema)](internal/ecosystem.md) — componentes y
  versiones declaradas del stack global del operador, procedimiento
  resumido de sincronización y rollback; sin valores ni secretos.
- [Guías heredadas de ECC (adaptadas)](internal/ecc-guides.md) - guías de trabajo
  adaptadas de los documentos raíz de ECC, con procedencia fijada por SHA,
  sin contenido ejecutable ni reglas de otro producto y con aviso de
  no-apilado de instaladores.
- [Agentes y skills de ECC importados](internal/ecc-agents-skills.md) - importación
  neutral de 72 agentes y 328 skills del snapshot fijado: inventario de
  importados/excluidos por razón, packs validados y disponibilidad por host.
- [Personalización de agentes y skills ECC](internal/ecc-personalize.md) - decisión
  registrada por pieza (adaptado / verbatim justificado / excluido), bloque
  de adaptación neutral a roles y reglas de Scopegrain y validación del
  catálogo.
- [Política y procedimiento de re-pin/sync de ECC](internal/ecc-resync-policy.md) -
  sincronización manual entre dos pins SHA, auditoría changed-only de
  licencias/secretos/supply-chain, converter, bump de packs con rollback, sin
  autoupdate remoto.
- [Selección de agente y skills por acción](internal/action-selection.md) - mapa
  cerrado acción→agente/skills (incluye `plan` y `task-file`), inferencia
  determinista, registro CAS explícito y dogfood de `f5-selection`.
- [MCPs del proyecto](mcp.md) — servidor propio con perfiles, MCPs externos
  declarados por el owner y diagnóstico sin auto-instalar.
- [Rules legacy → actuales](internal/legacy-rules-mapping.md) — mapeo de las 14 rules
  heredadas (incluido el rename) y qué consumidor carga cada una.
- [References legacy → actuales](internal/legacy-references-mapping.md) — mapeo de las
  references heredadas y guía de selección por tipo de tarea o acción.
- [Task-system C0 legacy en Scopegrain](internal/legacy-task-system-equivalence.md) —
  equivalencia de estados, plantillas, ficha de tarea, gates, presupuestos,
  memoria y review gate con los campos del registro.

## Contribuidor

Para quien desarrolla o mantiene el harness: arquitectura, internos,
distribución, procedencia y publicación.

- [Arquitectura](internal/architecture.md) — paquete Node.js ESM (Node >=22) con
  núcleo síncrono sin dependencias externas ni sockets y excepciones
  acotadas explícitas.
- [Scopegrain: contrato de implementacion](internal/implementation.md) — contrato
  aprobado como base de trabajo: identidad técnica del producto y núcleo
  inicial con sus invariantes.
- [Capturas selectivas (core)](internal/captures.md) — store tipado de notas de
  captura inmutables con ownership probado por el journal; no activa
  colección automática.
- [Creacion con ownership probado](internal/record-ownership.md) — semántica
  compartida de ownership para registros inmutables y su seam interno de
  creación recuperable.
- [Diseño: checkpoint firmado del journal (records integrity)](internal/records-integrity-design.md)
  — diseño del checkpoint firmado del journal: implementado y opt-in.
- [Investigacion semantica acotada](internal/semantic-discovery.md) — capa semántica
  de solo lectura sobre los manifiestos: no escribe, no ejecuta y no usa la red.
- [Distribucion declarativa (`dist`)](internal/distribution.md) — maquinaria de
  distribución del catálogo: pilas multi-fuente, bundles, extensiones y
  presets, sin descargar ni ejecutar contenido remoto.
- [Procedencia y atestacion de recursos](internal/provenance.md) — registro de
  atestación por ID para el catálogo canónico; no otorga licencias.
- [Componentes heredados y destino de la migracion](internal/component-migration.md)
  — destino por componente del material heredado: núcleo nuevo sin
  conversión completa; `legacy/` permanece intacto y no activado.
- [Migracion y limitaciones conocidas](internal/migration.md) — procedencia del repo
  desde una copia local conservada en `legacy/opencode/` y qué se migró y
  qué no.
- [Política de versionado](internal/versioning.md) — política única de versionado del
  repo: qué se versiona y dónde vive cada versión.
- [Runbook de release a npm](internal/release-runbook.md) - proceso operativo para
  publicar el paquete `scopegrain` en npm y, opcionalmente, en el MCP Registry.
- [Sitio público de documentación (GitHub Pages)](internal/docs-site.md) -
  generador estático desde `docs/` ES+EN, verificación de enlaces y activación.
- [Runbook de distribución externa](internal/distribution-runbook.md) -
  skills.sh (espejo opcional), MCP Registry y PR a awesome-opencode; preparación
  local sin publicación.
- [Architecture Decision Records (ADR)](internal/adr.md) — los ADR son canónicos en
  español en `adr/` y no tienen espejo en inglés por diseño declarado.
- [Contribuir](../CONTRIBUTING.md) — primera contribución, evidencia exigida y
  gobernanza de ramas.
- [Soporte y política de respuesta](../.github/SUPPORT.md) — canales reales,
  triaje, duplicados y política de respuesta sin SLA.
- [Candidatas `good first issue`](internal/good-first-issues.md) — cola de
  issues del programa de contribuidores lista para crear.

### Architecture Decision Records (ADR)

- [Architecture Decision Records](adr/README.md) — por qué existen las
  decisiones estructurales de Scopegrain; no sustituye los contratos vigentes
  en `docs/`, `policy/` y el código.
- [ADR 0001: Journal mutations as write-ahead intents with fail-closed recovery](adr/0001-journal-write-ahead-intent.md)
  — mutaciones del journal como intents write-ahead con recuperación fail-closed.
- [ADR 0002: Preview-first mutation with explicit `--apply`](adr/0002-preview-first-apply-writes.md)
  — mutación preview-first: previsualización por defecto y escritura solo con
  `--apply` explícito.
- [ADR 0003: Dependency-free core with optional MCP dependencies isolated](adr/0003-core-dependency-boundary.md)
  — núcleo sin dependencias externas, con las dependencias MCP opcionales aisladas.
- [ADR 0004: Native gates limited to edit-class tools; no shell mediation](adr/0004-edit-class-only-gate.md)
- [ADR 0008: los gates nativos cubren clases edit+exec delegando en `task gate`](adr/0008-edit-exec-gate-coverage.md)
  — gates nativos limitados a herramientas de clase edición, sin mediación de shell.
- [ADR 0010: simplificaciones de producto y política solo-máquina](adr/0010-product-simplifications.md)
  — áreas opcionales, vista GitHub/Repo experimental oculta, informes
  unificados en report V2 y `policy/workflow.json` sin prosa.
- [ADR 0011: posicionamiento local-first y export opt-in de evidencia](adr/0011-local-first-and-evidence-export.md)
  — operador único local-first; compartir evidencia es export de solo lectura.
- [ADR 0005: Generate public-surface documentation and check it in CI](adr/0005-generated-surface-documentation.md)
  — generar la documentación de la superficie pública y comprobarla en CI.
- [ADR 0006: Ed25519 journal checkpoint signing is opt-in](adr/0006-opt-in-checkpoint-signing.md)
  — la firma Ed25519 de checkpoints del journal es opt-in.
- [ADR 0007: Atomic create-only writes with bounded Windows rename retries](adr/0007-atomic-writes-platform-retry.md)
  — escrituras atómicas create-only con reintentos acotados de rename en Windows.

## Evaluador

Para quien debe juzgar qué garantiza —y qué no— el producto antes de
adoptarlo o de retirar conclusiones de él.

- [Scopegrain — Mapa completo de capacidades](capability-map.md) — catálogo
  detallado de superficies, subsistemas, comandos y garantías del harness.
- [Limitaciones conocidas (registro consolidado)](known-limitations.md) —
  residuales declarados del harness: lo que el sistema no garantiza a sabiendas.
- [Contrato del producto](internal/product-contract.md) — definición de Scopegrain como
  harness local de ingeniería de agentes y los requisitos de su primera base.
- [Informe del sistema Scopegrain](system-report.md) — identidad, propósito y
  destinatarios del sistema; no es un ejecutor autónomo de agentes ni de modelos.
- [Auditoría integral Scopegrain — 2026-11-24](internal/audit-2026-11-24.md) —
  auditoría integral de 2026-11-24: fotografía histórica, no estado vigente.
- [Verificacion](internal/verification.md) — evidencia operativa local registrada con
  sus límites declarados; esas cifras no son un gate remoto.
- [Scorecard de calidad y linea base reproducible](internal/quality-scorecard.md) —
  medicion local de doctor/contexto/help/listado/outbox/cobertura, brecha
  frente a objetivos y tareas concretas de cierre; los datos crudos viven en
  `quality-scorecard.baseline.json`.
- [Diseño: aceptación test-first con tests ocultos (G10)](internal/hidden-tests-design.md) -
  patrón de aceptación con tests ocultos: aplicabilidad, contrato por cláusulas,
  riesgos, fixture calibrado y medición determinista (sin cambios en `src/**`).
- [Smoke UX real: viewer y TUI 2026-12-31](internal/ux-smoke-viewer-tui-2026-12-31.md) -
  checklist real de las 18 vistas del visor y arranque/render de la TUI con
  corpus copiado; defectos de planes archivados, CSP, Mapa y latencias.
- [Smoke interactivo real de la TUI con plugins 2027-01-01](internal/tui-smoke-interactive-2027-01-01.md) -
  sesion PTY real con OpenCode v2.7.0 y los 6 plugins activos: navegacion,
  `/quota`, toast, sidebar/dashboard de Ensemble y defectos observados.
- [Afirmaciones públicas: matriz claim → evidencia](internal/public-claims-evidence.md) —
  cada afirmación pública material del README/docs mapeada a evidencia en el
  repo o etiquetada como hipótesis/pendiente (697).
- [Evaluacion de adaptadores de host tier 2](internal/host-adapters-tier2.md) —
  evaluación de candidatos a adaptadores tier-2: ningún formato está
  certificado y no es un plan de implementación.
- [Evaluación: transporte HTTP Streamable para el servidor MCP](internal/mcp-http-eval.md)
  - evaluación de diseño: el servidor MCP usa stdio por defecto con un
  transporte loopback `mcp --http` opt-in (las escrituras requieren
  `--allow-write`); no es un plan de implementación autorizado.
- [Evaluación: anclaje externo de checkpoints del journal](internal/external-anchoring-eval.md)
  — evaluación del hueco de borrado o sustitución total de checkpoints cuando
  el digest no se conoce por vía externa.
- [Evaluación: distribución del catálogo de skills vía skills.sh / `npx skills add`](internal/skills-distribution-eval.md)
  — evaluación de si merece la pena publicar el catálogo de skills como
  paquete consumible vía skills.sh.

### Piloto externo

- [Piloto externo v1](internal/pilots/README.md) — paquete del piloto listo para que
  usuarios reales lo ejecuten; sin resultados empíricos todavía.
- [Guion de demo de 10 minutos](internal/pilots/demo-script.md) — guion reproducible con comandos reales para presentar Scopegrain a un design partner.
- [Registro de participante — plantilla v1](internal/pilots/participant-log-template.md)
  — plantilla para rellenar en continuo por proyecto piloto, sin pegar código,
  rutas ni secretos.
- [Kit de reclutamiento — piloto externo Scopegrain v1](internal/pilots/recruitment-kit.md)
  — documento para candidatos a participar en el piloto; no es material comercial.
- [Exportación de telemetría opt-in — piloto v1](internal/pilots/telemetry-export.md) —
  exportación de telemetría del piloto: offline, agregada y create-only.
- [Formulario de telemetría opt-in (v1)](internal/pilots/telemetry-form.md) — formulario
  para rellenar solo lo verificable; alimenta el protocolo pre-registrado sin
  modificar sus umbrales.
- [Protocolo pre-registrado de validación y refutación (piloto v1)](internal/pilots/validation-criteria.md)
  — protocolo que fija de antemano hipótesis, métricas, umbrales y tamaño
  muestral para validar o refutar el piloto.
- [Protocolo de benchmark pareado por host (688, v1)](internal/pilots/paired-benchmark-protocol.md)
  — una tarea simple y una de alto riesgo con/sin Scopegrain por host, con
  métricas mapeadas al formulario de telemetría y plantilla de publicación
  de resultados anonimizados; diseño sin resultados.
- [Plantilla obligatoria de informe de resultado (696)](internal/pilots/result-report-template.md)
  — plantilla única para publicar un resultado de piloto o benchmark:
  sin plantilla no se publica un resultado; enlaza el protocolo pareado
  (688) y su validador como autoridad mecánica, sin duplicar el esquema.
