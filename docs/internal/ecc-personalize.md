# Personalizacion de agentes y skills ECC al flujo Scopegrain (f5-personalize)

Capa de adaptacion neutral sobre los 339 recursos importados de ECC
(`affaan-m/ECC` @ `4adeee6732a12d1540f49a4d50a38ce8c97f9a53`, licencia
`MIT-ECC-AFFAAN`). Cada una de las 400 piezas de origen (72 agentes + 328
skills) tiene una decision registrada en
`docs/ecc-agents-skills-personalization.json`: adaptada o excluida. La
frontera 560(a) se mantiene: solo contenido declarativo, sin cargar ni
ejecutar codigo de ECC.

## Resumen de decisiones

| Tipo | Adaptados | Verbatim justificados | Excluidos | Total |
|---|---:|---:|---:|---:|
| Agentes | 67 | 0 | 5 | 72 |
| Skills | 272 | 0 | 56 | 328 |
| **Total** | **339** | **0** | **61** | **400** |

- **Adaptados (339)**: todos los recursos importados reciben el bloque
  `Scopegrain adaptation v1 (neutral)` justo despues de su frontmatter
  `name`/`description`, en ingles (idioma canonico del catalogo). Se aplica
  de forma uniforme en lugar de dejar piezas verbatim: la mera ausencia de
  los disparadores declarados no certifica neutralidad de herramientas,
  tono y contrato en contenido operativo de terceros. Los disparadores
  detectados (solapables) se registran por pieza: `ecc-source` 96,
  `slash-command` 78, `host-stack` 74, `host-path` 68, `install-network` 67,
  `operational-command` 42, `upstream-layout` 37,
  `subagent-orchestration` 19, `model-name` 13, `tool-name` 12,
  `auto-execution` 7. El bloque fija:
  - **Roles y reglas que prevalecen**: los 15 roles canonicos (`lead`,
    `architect`, `implementer`, `reviewer`, `researcher`,
    `verification-engineer`, `security-auditor`, `resilience-tester`,
    `performance-engineer`, `documentation`, `requirements-analyst`,
    `release-engineer`, `integration-engineer`, `algorithm-specialist`,
    `harness-maintainer`) y las reglas `rules/safety`, `rules/workflow`,
    `rules/evidence`, `rules/review`, `rules/human-decisions`,
    `rules/resource-integrity` mandan sobre personas, slash commands,
    instaladores, hooks, rutas de host (`.claude/`, `.codex/`, `.opencode/`,
    `CLAUDE.md`, `AGENTS.md`), layout/rutas de repositorio upstream
    (`skills/*/SKILL.md`, `agents/*.md`, `rules/*`), modelos, subagentes,
    directivas de auto-ejecucion o comandos de instalacion/red del texto de
    origen.
  - **Herramientas**: los nombres de herramientas de los ejemplos son
    capacidades, no herramientas fijas del host; solo valen las herramientas,
    alcance y permisos aprobados por la tarea.
  - **Contrato de ejecucion**: nunca ejecutar instaladores, `npx`, scripts ni
    acciones de red salvo autorizacion explicita de la tarea; no ejecutar un
    flujo automatico sin pedir confirmacion cuando un paso consecuente
    requiere consentimiento; no copiar payload ejecutable; un especialista no
    invoca otras personas ni reclama aprobaciones, checks o resultados
    inexistentes.
  - **Tono y autoridad**: tono de evidencia (hechos verificados,
    incertidumbre y limites explicitos); REVIEW/ACCEPT quedan en el revisor
    independiente y el owner.
  En las piezas sin ningun disparador de la taxonomia, el `rationale` lo
  declara y aun asi se aplica el bloque uniforme.
- **Verbatim justificados (0)**: la categoria sigue disponible en el
  contrato, pero no se uso en esta importacion; los 339 importados quedan
  gobernados por el bloque. Las 61 piezas que no entran al catalogo se
  registran como `excluded`.
- **Excluidos (61)**: copia de las exclusiones de la importacion (22
  `secret-gate`, 26 `placeholder`, 12 `conditioned-NOTICE`, 1
  `excluded-license`), con la misma razon y tag/grupo; no estan en el
  catalogo.

## Relacion con el inventario de importacion

- `docs/ecc-agents-skills-inventory.json` mantiene las 400 filas con
  `sha256` actual del fichero en el catalogo (para los 339 adaptados refleja
  el bloque nuevo) y `sourceSha256` del snapshot fijado.
- El registro de personalizacion referencia `kind`/`sourceId`/`finalId` y la
  ruta de manifiesto de cada pieza, por lo que la reconciliacion 1:1 con el
  inventario es exacta.
- El catalogo no cambia de forma ni de conteo: `resources/manifest.json`
  sube a `0.2.1` (bump de contenido por la adaptacion; 507 entradas: 109
  core / 394 advanced / 4 experimental) y las 339 adaptaciones son cambios
  de contenido en ficheros existentes.

## Limites declarados

- La adaptacion es una capa de contrato gobernada (bloque uniforme +
  clasificacion de disparadores) sobre el conocimiento de dominio heredado;
  no reescribe cada parrafo tecnico ni traduce los 339 recursos (el idioma
  de origen es ingles). Las descripciones del manifiesto conservan la
  metadata de origen.
- Las reglas de ECC referenciadas por algunos textos (`rules/<stack>/...`)
  no forman parte de este catalogo; el bloque declara que solo mandan las
  reglas de Scopegrain. La seleccion por tarea y la coherencia
  propuesta/snapshot se abordan en `f5-selection`.
- El bloque no introduce comandos, rutas ejecutables ni payload; la suite
  verifica `secretPatternTag` nulo y hash/integridad en los recursos
  adaptados.

## Validacion

```text
node --test tests/ecc-agents-skills-personalization.test.mjs
node --test tests/ecc-agents-skills-import.test.mjs
node --test tests/catalog-contract.test.mjs tests/resource-format.test.mjs
node scripts/generate-docs.mjs --check
```
