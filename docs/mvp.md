# MVP: el mínimo producto usable

> Estado: 2026-12-20. Define qué está soportado de verdad, qué es experimental y qué NO promete Scopegrain. El resto del plan `daily-flow-2026-12` se refiere a esta superficie.

## En una frase

**Proceso auditable local para un agente**: un proyecto, un agente, una tarea con contrato, evidencia ejecutada y revisión independiente, con continuidad entre sesiones y un visor local para consultarlo.

## Qué incluye el MVP

- **Tareas**: intake, plan, triaje, ciclo `PLAN→ACT→VERIFY→EVALUATE→REVIEW→ACCEPT→CLOSE`, gates de metodología y política, reparación y disposición.
- **Planes**: creación por input, readiness y olas, `plan next`, `merge-step` y conclusión.
- **Evidencia y revisión**: `verify run` ejecutado por el runner, revisión de contexto distinto obligatoria en ACCEPT, waiver explícita si se usa.
- **Contexto y continuidad**: paquete de inicio de sesión, sesiones reanudables, savepoints, diario íntegro y recuperable.
- **Registro y memoria**: capturas y notas, worklogs de memoria, propuestas de regla con aprobación humana, progreso y actividad.
- **Catálogo**: recursos del harness, perfiles de selección (`minimal/core/full`), packs montables por SHA.
- **Hosts soportados**: Devin, OpenCode y Antigravity (App/CLI). Cualquier otro host es experimental.
- **MCP**: servidor propio con perfil `core` (20 de las 79, con la meta-herramienta de descubrimiento) y perfil completo (79, sin ella).
- **Viewer**: local, solo lectura, 19 vistas, español o inglés, agrupado en Hoy/Registro/Sistema.
- **Verificaciones**: `doctor`, suites del repo, gates de hooks edit+exec donde el host tiene superficie cableada.

## Qué queda experimental (existe, no se promete)

- Los 14 hosts no piloteados (de 17) y la superficie IDE de Antigravity.
- La integración VantaDB (congelada hasta que ese proyecto madure).
- La replicación de contenido ECC (pausada hasta señal del benchmark).
- Las funciones empresariales del diario (export SIEM, retención legal) y los stores owned sin superficie CLI/MCP.
- Los perfiles MCP no-core sin uso real.

## Qué NO promete

- No ejecuta modelos ni agentes: el agente y el modelo son del host.
- No es un sandbox y no intercepta todas las herramientas del host (red, MCP y UI del host quedan fuera; el gate cubre edit+exec donde está cableado).
- No autentica identidad ni la evidencia: son declaraciones registradas.
- No hay servidor multiusuario: el estado es local y no viaja en un clon por defecto.
- **No hay claim de mejora de outcome**: los benchmarks pareados v1/v2 con modelo real quedaron saturados y no discriminan; el valor demostrable hoy es proceso, evidencia y continuidad.
- No hay release npm pública todavía: la 0.2.0 está preparada y pendiente de credenciales del owner.

## Cómo se valida el MVP

1. El owner lo usa a diario durante 1-2 semanas (`f6-dogfood`): tareas cerradas, tiempo hasta CLOSE, fricción registrada.
2. Métricas de la meta `Flujo diario personal usable y publicable` (onboarding <10 min, paquete <7000 estTok revisado el 2026-12-21, release publicada, equivalencia legacy documentada).
3. Suite completa verde y `doctor` con 0 fallos antes de publicar.

## Qué amplía el MVP (fuera de él)

Equivalencia del legacy VantaDB, importación y personalización de todos los agentes/skills de ECC, configuración desde el viewer, carpetas estándar del proyecto, área de trabajo propia y registro de herramientas: están en el plan `daily-flow-2026-12` como fases posteriores, no como parte del mínimo.
