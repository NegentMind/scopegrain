# MVP: el mínimo producto usable

> Estado: 2026-12-20; actualizado 2026-12-31. Define qué está soportado de verdad, qué es experimental y qué NO promete Scopegrain. El resto del plan `daily-flow-2026-12` se refiere a esta superficie.

## En una frase

**Proceso auditable local para un agente**: un proyecto, un agente, una tarea con contrato, evidencia ejecutada y revisión independiente, con continuidad entre sesiones y un visor local para consultarlo.

## Qué incluye el MVP

- **MVP-01** — **Tareas**: intake, plan, triaje, ciclo `PLAN→ACT→VERIFY→EVALUATE→REVIEW→ACCEPT→CLOSE`, gates de metodología y política, reparación y disposición.
- **MVP-02** — **Planes**: creación por input, readiness y olas, `plan next`, `merge-step` y conclusión.
- **MVP-03** — **Evidencia y revisión**: `verify run` ejecutado por el runner, revisión de contexto distinto obligatoria en ACCEPT, waiver explícita si se usa.
- **MVP-04** — **Contexto y continuidad**: paquete de inicio de sesión, sesiones reanudables, savepoints, diario íntegro y recuperable.
- **MVP-05** — **Registro y memoria**: capturas y notas, worklogs de memoria, propuestas de regla con aprobación humana, progreso y actividad.
- **MVP-06** — **Catálogo**: recursos del harness, perfiles de selección (`minimal/core/full`), packs montables por SHA.
- **MVP-07** — **Hosts soportados**: OpenCode V2 es el anfitrión soportado principal. `generic` queda como adaptador mínimo opcional; el resto de hosts conocidos son legado experimental sin soporte prometido.
- **MVP-08** — **MCP**: servidor propio con perfil `core` (20 de las 79, con la meta-herramienta de descubrimiento) y perfil completo (79, sin ella); transporte stdio por defecto y `mcp --http` loopback opt-in (escrituras sobre HTTP requieren `--allow-write`).
- **MVP-09** — **Viewer**: local, solo lectura por defecto; 3 editores UI opt-in (configuración del proyecto, configuración global y datos) y 1 PUT catálogo solo-API; 18 vistas por defecto (la 19.ª, GitHub/Repo, es experimental, depende de `gh` y solo se habilita con `experimental.viewer.repo: true`), español o inglés, agrupado en Hoy/Registro/Sistema.
- **MVP-10** — **Verificaciones**: `doctor`, suites del repo, gates de hooks edit+exec donde el host tiene superficie cableada.

## Qué queda experimental (existe, no se promete)

- El resto de hosts conocidos (legado experimental) y `generic` como scaffold mínimo opcional.
- La integración VantaDB (congelada hasta que ese proyecto madure).
- La replicación de contenido ECC (pausada hasta señal del benchmark).
- Las funciones empresariales del diario (export SIEM, retención legal) y los stores owned sin superficie CLI/MCP.
- Los perfiles MCP no-core sin uso real.

## Qué NO promete

- No ejecuta modelos ni agentes: el agente y el modelo son del host.
- No es un sandbox y no intercepta todas las herramientas del host (red, MCP y UI del host quedan fuera; el gate cubre edit+exec donde está cableado).
- No autentica identidad ni la evidencia: son declaraciones registradas.
- No hay servidor multiusuario ni sincronización: el estado es local (operador único) y no viaja en un clon por defecto; compartir evidencia es un [export opt-in de solo lectura](evidence-export.md).
- **No hay claim de mejora de outcome**: los benchmarks pareados v1/v2 con modelo real quedaron saturados y no discriminan; el valor demostrable hoy es proceso, evidencia y continuidad.
- La release npm `0.3.2` está publicada; los cambios posteriores al release que siguen la guía abierta del repo figuran en [CHANGELOG](../CHANGELOG.md) como `Unreleased`.

## Cómo se valida el MVP

1. El owner lo usa a diario durante 1-2 semanas (`f6-dogfood`): tareas cerradas, tiempo hasta CLOSE, fricción registrada.
2. Métricas de la meta `Flujo diario personal usable y publicable` (onboarding <10 min, paquete <7000 estTok revisado el 2026-12-21, release publicada, equivalencia legacy documentada).
3. Suite completa verde y `doctor` con 0 fallos antes de publicar.

## Qué amplía el MVP (fuera de él)

Equivalencia del legacy VantaDB, importación y personalización de todos los agentes/skills de ECC, configuración desde el viewer, carpetas estándar del proyecto, área de trabajo propia y registro de herramientas: están en el plan `daily-flow-2026-12` como fases posteriores, no como parte del mínimo.
