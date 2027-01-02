# Índice de documentación interna

Documentación de mantenimiento, evaluación e historia de Scopegrain. Los
documentos en español viven en esta carpeta (`docs/internal/`) y su traducción
inglesa en `docs/internal/en/`. Antes vivían en `docs/` y `docs/en/`; se
movieron aquí sin eliminar contenido, actualizando los enlaces.

- [Taxonomía de `docs/`](../README.md)
- [Índice de usuario final](../index.md)
- [Índice interno en inglés](en/README.md)

## Arquitectura, núcleo e implementación

- [Arquitectura](architecture.md) — paquete Node.js ESM y límites del núcleo.
- [Contrato de implementación](implementation.md) — base técnica aprobada.
- [Investigación semántica acotada](semantic-discovery.md) — capa de solo lectura sobre manifiestos.
- [Capturas selectivas](captures.md) — store tipado de notas de captura.
- [Creación con ownership probado](record-ownership.md) — semántica de ownership y seam de creación.
- [Checkpoint firmado del journal](records-integrity-design.md) — diseño de integridad de registros.
- [Distribución declarativa](distribution.md) - catálogo multi-fuente, bundles, extensiones y presets.
- [Spec de proyección híbrida de puentes nativos](hybrid-projection-spec.md) - inlining de cuerpos con provenance, puente multi-modo y validación doctor (2027-01-01).
- [Design de proyección híbrida de puentes nativos](hybrid-projection-design.md) - superficies, plantillas, fases, riesgos y rollback.
- [Procedencia y atestación de recursos](provenance.md) - registro de atestación por ID.
- [Política de versionado](versioning.md) — qué se versiona y dónde vive cada versión.
- [Componentes heredados y migración](component-migration.md) — destino por componente del material heredado.
- [Migración y limitaciones conocidas](migration.md) — procedencia del repositorio y qué se migró.
- [Selección de agente y skills por acción](action-selection.md) — mapa acción→agente/skills.
- [Agentes y skills de ECC importados](ecc-agents-skills.md) — inventario de la importación.
- [Personalización ECC](ecc-personalize.md) — decisión registrada por pieza.
- [Guías heredadas de ECC](ecc-guides.md) — guías adaptadas con procedencia fijada.
- [Política y procedimiento de re-pin/sync de ECC](ecc-resync-policy.md) — sincronización manual entre pins, auditoría changed-only, converter, packs y rollback.
- [Stack global instalado (ecosistema)](ecosystem.md) — componentes y versiones declaradas.

## Producto, método, verificación y mantenimiento

- [Contrato del producto](product-contract.md) — definición y requisitos de la primera base.
- [Posicionamiento](product-positioning.md) — capa host-neutral y límites local-first.
- [Núcleo gratuito y Pro](core-vs-pro.md) — frontera sin precios.
- [Organic y SDD](methodology.md) - ruta ligera y formal, Outcome V2 light bajo `closeContract`.
- [Decisiones del owner (2027-01-01)](owner-decisions-2027-01-01.md) - pendientes del buzón `1d7c3ee8`: qué se implementó, qué se difirió y sus límites.
- [Revisión de tareas `ABANDON` (2027-01-01)](abandon-archive-review-2027-01-01.md) - revisión caso a caso del archivo del checkout principal, en solo lectura.
- [Verificación](verification.md) — evidencia operativa local registrada.
- [Señales locales de retención](retention-signals.md) - señales del visor desde datos registrados, sin telemetría externa ni subida automática, con límites y estados vacíos (tarea dd8f1293).
- [Ola de rendimiento de `context` (2027-01-01)](context-perf-wave.md) — perfilado, cambios y mediciones antes/después (tarea c358c131).
- [Scorecard de calidad](quality-scorecard.md) — medición y línea base reproducible.
- [Diseño: aceptación test-first con tests ocultos](hidden-tests-design.md) - patrón de aceptación con tests ocultos (G10): aplicabilidad, contrato por cláusulas, riesgos, fixture calibrado y medición determinista.
- [Smoke UX real: viewer y TUI 2026-12-31](ux-smoke-viewer-tui-2026-12-31.md) - checklist real de visor y TUI con corpus copiado; defectos observados.
- [Smoke interactivo real de la TUI con plugins 2027-01-01](tui-smoke-interactive-2027-01-01.md) - sesion PTY con OpenCode v2.7.0 y los 6 plugins: navegacion, `/quota`, toast, sidebar/dashboard de Ensemble y limites.
- [Afirmaciones públicas y evidencia](public-claims-evidence.md) — matriz claim → evidencia.
- [Onboarding medido: scriptado y protocolo humano](onboarding-human-protocol.md) — resultados antes/después en fixture limpio y prueba con personas pendiente de ejecutar.
- [Triaje del backlog](backlog-triage.md) — regla y cubos de triaje.
- [Candidatas `good first issue`](good-first-issues.md) — cola de issues del programa de contribuidores listas para crear.
- [Workflows y continuidad](workflows.md) — parámetros de proyecto y continuidad entre sesiones.
- [Revisión independiente e informes](review-and-reports.md) — revisión y report V2.
- [Runbook de release a npm](release-runbook.md) - proceso de publicación.
- [Runbook de distribución externa](distribution-runbook.md) - skills.sh, MCP Registry y PR a awesome-opencode; preparación local.
- [Sitio público de documentación (GitHub Pages)](docs-site.md) - generador estático, verificación de enlaces y activación.
- [Evaluación de adaptadores tier 2](host-adapters-tier2.md) - candidatos no certificados.
- [Evaluación de MCP HTTP](mcp-http-eval.md) - transporte loopback opt-in.
- [Evaluación de perfiles MCP en OpenCode Code Mode](opencode-profile-evaluation.md) - `full` vs `core`: tokens de sesión, llamadas y fricción (2026-12-31).
- [A/B real de tokens y coste con modelo pago](real-token-ab-2026-12-31.md) - proyección curada y compresión de worklog: tokens reales, coste y límites (2026-12-31).
- [Piloto ODD offline: ruta ligera frente a formal](odd-pilot-2027-01-01.md) - clasificación auditada (54 escenarios), overhead pareado (12 escenarios), escapes/falsos positivos con IC y decisión sin v3 (tarea 3f88fc6d, G16).
- [Evaluación de anclaje externo](external-anchoring-eval.md) — hueco de borrado de checkpoints.
- [Evaluación de distribución de skills](skills-distribution-eval.md) — publicación vía skills.sh.

## Historia, demo y piloto externo

- [Auditoría integral 2026-11-24](audit-2026-11-24.md) — fotografía histórica.
- [Diagnóstico de adopción OpenCode 2026-12-31](opencode-adoption-diagnosis.md) — por qué 0% de adopción espontánea y mejora de primera acción.
- [Validación del gate nativo OpenCode 2026-12-31](opencode-native-gate-validation.md) — forma real de `permission.evaluate`, extracción shell y matriz de allow/deny en v2.7.
- [Validación de endurecimiento del host OpenCode 2026-12-31](opencode-host-harden-validation.md) — hooks reales, evento mutable, `setup()` que lanza, `--min-risk` y denegación MCP en read-only con v2.7.0.
- [Prototipo de auto-tarea al primer edit sin tarea activa](opencode-native-auto-task-prototype.md) — modos `SCOPEGRAIN_AUTO_TASK`, scope acotado, draft sin tareas fantasma y límites.
- [Dogfood del flujo diario](dogfood-daily-flow.md) — métricas internas sin validación externa.
- [Demo del producto](demo/README.md) — evidencia histórica con vídeo y subtítulos.
- [Transcripción de la demo](demo/transcript.md) — texto equivalente bilingüe.
- [Piloto externo v1](pilots/README.md) — paquete y protocolo sin resultados empíricos.
- [Guion de demo de 10 minutos](pilots/demo-script.md) — guion reproducible.

## Decisiones (ADR)

- [Architecture Decision Records (ADR)](adr.md) — introducción a las ADRs movida aquí desde `docs/adr.md`.
- [Architecture Decision Records](../adr/README.md) — las ADRs canónicas en español permanecen en `docs/adr/`.
