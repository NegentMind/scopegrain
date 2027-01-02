# Procedencia y atestacion de recursos

Registro de atestacion por ID para el catalogo canonico
(`resources/manifest.json`). Complementa y detalla la auditoria de
procedencia de 2026-11-17 (`../provenance/evidence/2026-11-17-provenance-audit.md`)
con una inspeccion cuerpo a cuerpo de los 65 recursos que reutilizan un
identificador del archivo heredado.

Este documento registra evidencia verificable. No otorga licencias ni
sustituye la atestacion de autoria del propietario. Lo que no se pudo
verificar se declara explicitamente como desconocido.

## 1. Alcance y fuentes de evidencia

| Fuente | Contenido |
| --- | --- |
| `resources/manifest.json` | 507 entradas + 37 aliases (v`0.2.7`); catalogo canonico activo (incluye 339 recursos ECC importados y adaptados, ver secciones 9 y 10) |
| `provenance/legacy-inventory.json` | 268 entradas heredadas con sha256, indicadores y bloqueos; cuerpos no incluidos |
| `provenance/legacy-classification.json` | Triage por identificador de las 197 skills heredadas |
| `provenance/legacy-source-manifest.json` | Catalogo de primera generacion (retirado en `5021a5c`) |
| `provenance/retired-resources/` | 17 cuerpos de primera generacion, escritos en este repositorio |
| Historia git | Sin commit de importacion masiva; cuerpos introducidos en `973318d`, migrados a `resources/` en `5021a5c` |
| `docs/internal/migration.md`, `docs/internal/component-migration.md` | Registro declarado de procedencia y destino de cada componente |

**Restriccion respetada:** los cuerpos heredados en `legacy/opencode/` no
se leyeron ni copiaron (archivo bloqueado por politica y `.gitignore`).
Toda comparacion usa hashes congelados y metadatos del inventario, no un
diff semantico contra los originales.

## 2. Metodologia de clasificacion

Cada recurso que reutiliza un ID heredado se clasifico como:

- **(a) Copia literal:** bytes identicos o casi identicos al original.
- **(b) Adaptado/derivado:** cuerpo que conserva estructura o redaccion
  del original con cambios parciales (incluye parafasis).
- **(c) Reescrito/nuevo:** cuerpo de nueva autoria; solo se conserva el
  identificador y la intencion del recurso.

Senales aplicadas, en orden de fuerza:

1. **Hash:** sha256 del cuerpo actual contra los 267 hashes congelados del
   inventario heredado. Resultado: 0 coincidencias en los 65 archivos.
2. **Ratio de tamano:** bytes del cuerpo nuevo frente a bytes del original
   inventariado. Una parafasis conserva magnitud; una reescritura a
   procedimiento compacto no.
3. **Terminos de dominio heredado:** busqueda de `vanta`, `opencode`,
   `metasearch`, `argus`, `ponytail`, `ness-e`, rutas personales y
   nombres de host en los cuerpos nuevos. Resultado: 0 coincidencias en
   los 65 archivos (en esa inspeccion solo aparecia `tasksystem`, como
   autorreferencia legitima del producto, en `backlog-format` y
   `task-system`; esos terminos se renombraron a `scopegrain` con el
   cambio de nombre del producto).
4. **Vocabulario de la arquitectura nueva:** los cuerpos describen
   conceptos posteriores al harness heredado (clasificacion Organic/SDD,
   `scenarioRefs`, revisiones esperadas, rutas del harness configuradas,
   aprobaciones vinculadas a contenido). El archivo heredado no podia
   contener estos conceptos.
5. **Historia git:** todos los cuerpos entran por commits del propio
   repositorio (`973318d` catalogo de primera generacion, `5021a5c`
   migracion a `resources/`), sin importacion de archivos ajenos.
6. **Uniformidad de voz:** los 65 cuerpos comparten un estilo imperativo
   compacto consistente con una unica pasada de reautoria, no con 65
   originales heterogeneos de 660 a 52.877 bytes.
7. **Significado declarado:** el inventario congelado registra cada
   reemplazo como `fresh-portable-procedure-not-verbatim-equivalence`.
8. **Comparacion con cuerpos de primera generacion legibles:** el diff de
   `provenance/retired-resources/references/task-system.md` contra
   `resources/references/task-system.md` muestra reescritura del propio
   proyecto (vocabulario de instalacion, snapshots y recuperacion nuevo),
   no adaptacion del original heredado.

**Limite honesto:** ninguna senal mecanica excluye una parafasis de
contorno (misma secuencia de ideas con otras palabras). Sin leer los
cuerpos heredados — o sin atestacion de autoria del propietario — el
residuo (b) a nivel de parafasis no puede cerrarse. La columna *residuo*
gradua cuan concebible es esa parafasis dado el ratio de tamano; no mide
copia detectada, porque no se detecto ninguna.

## 3. Tabla de atestacion: 65 recursos con ID heredado

Leyenda de residuo: **bajo** = ratio nuevo/original <15%;
**bajo-medio** = 15-40%; **medio** = >40% u original pequeno comparable.
Disposicion propuesta en todos los casos: **attest-as-ours condicionado**
a la atestacion de autoria del propietario (ver §6).

### 3.1 Skills (30)

| ID | Bytes nuevo/legacy | Indicadores del original | Clasif. | Residuo | Disposicion |
| --- | --- | --- | --- | --- | --- |
| api-and-interface-design | 565 / 10307 | — | (c) | bajo | attest-as-ours* |
| api-design-principles | 538 / 13722 | — | (c) | bajo | attest-as-ours* |
| brainstorming | 553 / 2509 | — | (c) | bajo-medio | attest-as-ours* |
| ci-cd-and-automation | 571 / 11324 | machine-path | (c) | bajo | attest-as-ours* |
| code-review-and-quality | 650 / 23309 | project-domain, opencode-path | (c) | bajo | attest-as-ours* |
| code-simplification | 602 / 15097 | machine-path, external-link | (c) | bajo | attest-as-ours* |
| constraint-driven-development | 615 / 20880 | — | (c) | bajo | attest-as-ours* |
| context-engineering | 604 / 11070 | — | (c) | bajo | attest-as-ours* |
| debugging-and-error-recovery | 663 / 1598 | global-dependency | (c) | medio | attest-as-ours* |
| deprecation-and-migration | 603 / 14616 | project-domain, opencode-path | (c) | bajo | attest-as-ours* |
| discernment-nudge | 560 / 10592 | — | (c) | bajo | attest-as-ours* |
| documentation-and-adrs | 647 / 9791 | — | (c) | bajo | attest-as-ours* |
| doubt-driven-development | 568 / 16521 | — | (c) | bajo | attest-as-ours* |
| git-workflow-and-versioning | 630 / 14000 | — | (c) | bajo | attest-as-ours* |
| incremental-implementation | 603 / 11965 | project-domain, opencode-path | (c) | bajo | attest-as-ours* |
| observability-and-instrumentation | 571 / 11053 | — | (c) | bajo | attest-as-ours* |
| performance-optimization | 591 / 11593 | — | (c) | bajo | attest-as-ours* |
| plan-design-review | 576 / 1256 | machine-path, external-link | (c) | medio | attest-as-ours* |
| planning-and-task-breakdown | 1244 / 14007 | project-domain, opencode-path | (c) | bajo | attest-as-ours* |
| release-notes-one-pager | 562 / 3750 | — | (c) | bajo-medio | attest-as-ours* |
| review-deep | 602 / 16879 | project-domain, opencode-path, execution-api | (c) | bajo | attest-as-ours* |
| security-and-hardening | 643 / 18878 | machine-path, execution-api, external-link | (c) | bajo | attest-as-ours* |
| shipping-and-launch | 632 / 10449 | project-domain, opencode-path | (c) | bajo | attest-as-ours* |
| source-driven-development | 655 / 11993 | project-domain, machine-path, external-link | (c) | bajo | attest-as-ours* |
| spec-driven-development | 1310 / 9418 | opencode-path | (c) | bajo | attest-as-ours* |
| systematic-debugging | 622 / 10994 | — | (c) | bajo | attest-as-ours* |
| test-driven-development | 613 / 19322 | project-domain, opencode-path | (c) | bajo | attest-as-ours* |
| unified-review | 632 / 50444 | project-domain, opencode-path, machine-path, native-agent-format, external-link | (c) | bajo | attest-as-ours* |
| web-research | 631 / 3685 | — | (c) | bajo-medio | attest-as-ours* |
| writing-plans | 932 / 3272 | — | (c) | bajo-medio | attest-as-ours* |

### 3.2 Reglas (13)

| ID | Bytes nuevo/legacy | Indicadores del original | Clasif. | Residuo | Disposicion |
| --- | --- | --- | --- | --- | --- |
| api-contract | 476 / 7266 | project-domain | (c) | bajo | attest-as-ours* |
| concurrency-async | 473 / 6336 | project-domain | (c) | bajo | attest-as-ours* |
| core-engine | 381 / 3792 | project-domain | (c) | bajo | attest-as-ours* |
| durability | 419 / 2246 | project-domain | (c) | bajo-medio | attest-as-ours* |
| frontend-web | 397 / 2337+5128 | project-domain, opencode-path | (c) | bajo-medio | attest-as-ours* |
| indexes | 382 / 1386 | project-domain | (c) | bajo-medio | attest-as-ours* |
| js-ecosystem | 353 / 3113 | project-domain | (c) | bajo | attest-as-ours* |
| mcp-integration | 385 / 1664 | project-domain | (c) | bajo-medio | attest-as-ours* |
| memory-budget | 446 / 4890 | — | (c) | bajo | attest-as-ours* |
| python-bindings | 375 / 1609 | project-domain | (c) | bajo-medio | attest-as-ours* |
| query-dsl | 375 / 2529 | — | (c) | bajo-medio | attest-as-ours* |
| release-ci | 399 / 4569 | project-domain, opencode-path | (c) | bajo | attest-as-ours* |
| server-mcp | 407 / 2405 | project-domain, machine-path | (c) | bajo-medio | attest-as-ours* |

Nota: el ID `frontend-web` existia en el archivo heredado como regla y
como referencia (dos entradas); ambos cuerpos nuevos se clasifican (c).

### 3.3 Referencias (21)

| ID | Bytes nuevo/legacy | Indicadores del original | Clasif. | Residuo | Disposicion |
| --- | --- | --- | --- | --- | --- |
| accessibility-checklist | 354 / 5206 | — | (c) | bajo | attest-as-ours* |
| architecture | 386 / 1314 | project-domain, opencode-path | (c) | bajo-medio | attest-as-ours* |
| backlog-format | 364 / 6262 | project-domain, opencode-path | (c) | bajo | attest-as-ours* |
| build-system | 354 / 2495 | project-domain, opencode-path | (c) | bajo | attest-as-ours* |
| clean-code-clean-architecture | 436 / 52877 | project-domain, opencode-path, machine-path, external-link | (c) | bajo | attest-as-ours* |
| definition-of-done | 385 / 11763 | project-domain, opencode-path | (c) | bajo | attest-as-ours* |
| dev-tools | 367 / 5118 | project-domain, opencode-path, global-dependency | (c) | bajo | attest-as-ours* |
| frontend-web | 357 / 2337+5128 | project-domain, opencode-path | (c) | bajo-medio | attest-as-ours* |
| mcp-tools | 392 / 11910 | project-domain, opencode-path | (c) | bajo | attest-as-ours* |
| observability-checklist | 369 / 4931 | — | (c) | bajo | attest-as-ours* |
| ocr-review | 353 / 3206 | project-domain, machine-path, external-link | (c) | bajo | attest-as-ours* |
| orchestration-patterns | 393 / 18292 | project-domain, opencode-path, global-dependency | (c) | bajo | attest-as-ours* |
| performance-checklist | 367 / 7447 | machine-path, external-link | (c) | bajo | attest-as-ours* |
| python-sdk | 376 / 660 | project-domain, opencode-path | (c) | medio | attest-as-ours* + revision semantica puntual recomendada |
| research-modules | 350 / 6267 | project-domain, machine-path, external-link | (c) | bajo | attest-as-ours* |
| security-checklist | 368 / 7318 | machine-path, execution-api, external-link | (c) | bajo | attest-as-ours* |
| ship-runbook | 439 / 4056 | project-domain, opencode-path | (c) | bajo | attest-as-ours* |
| skills-engineering | 383 / 18438 | project-domain, opencode-path | (c) | bajo | attest-as-ours* |
| task-system | 1393 / 3772 | project-domain, opencode-path | (c) | medio | attest-as-ours* |
| test-suite | 366 / 1817 | project-domain, opencode-path | (c) | bajo-medio | attest-as-ours* |
| testing-patterns | 394 / 7094 | — | (c) | bajo | attest-as-ours* |

### 3.4 Perfiles (1)

| ID | Bytes nuevo/legacy | Indicadores del original | Clasif. | Residuo | Disposicion |
| --- | --- | --- | --- | --- | --- |
| core | 551 / 214 | — | (c) | n/a — colision de ID entre kinds distintos | attest-as-ours* |

Nota: `core` heredado era un **mcp-profile** (214 B); el actual es un
**perfil de recursos** con esquema nuevo (`skills`/`rules`/`references`/
`activation`). Mismo identificador, semantica distinta.

\* `attest-as-ours*` = disposicion propuesta, condicionada a que el
propietario atestigue la autoria en este repositorio (§6, punto 2). El
auditor verifica evidencia mecanica y de inspeccion; no atestigua autoria.

## 4. Recursos sin ID heredado (65)

El resto del catalogo no reutiliza ningun identificador del archivo
heredado. Cuerpos nuevos sin vinculo de procedencia conocido:

- **Comandos (17):** `plan-work`, `implement-task`, `coordinate-plan`,
  `specify-change`, `triage-work`, `report-status`, `verify-work`,
  `review-change`, `audit-project`, `audit-harness`, `investigate`,
  `compare-options`, `assess-release`, `plan-recovery`, `simplify-code`,
  `analyze-structure`, `audit-web-performance`.
- **Agentes (15):** `lead`, `architect`, `implementer`,
  `algorithm-specialist`, `security-auditor`, `resilience-tester`,
  `performance-engineer`, `documentation`, `researcher`, `reviewer`,
  `harness-maintainer`, `requirements-analyst`, `verification-engineer`,
  `integration-engineer`, `release-engineer`.
- **Skills (12):** `outcome-driven-development`, `project-onboarding`,
  `contract-execution`, `independent-review`, `plan-coordination`,
  `session-handoff`, `select-capabilities`, `resolve-ambiguity`,
  `artifact-completeness`, `clarify-intent`, `review-feedback`,
  `organic-driven-development`.
- **Reglas (9):** `safety`, `workflow`, `evidence`, `review`,
  `human-decisions`, `resource-integrity`, `research-escalation`,
  `methodology`, `licensing-and-provenance`.
- **Referencias (3):** `quality-floor`, `graph-investigation`,
  `reference-maintenance`.
- **Prompts (4):** `task-brief`, `decision-request`, `review-request`,
  `recovery-brief`.
- **Perfiles (4):** `web`, `rust`, `python`, `database`.
- **MCP (1):** `scopegrain`.

Clasificacion: **(c) reescrito/nuevo** para los 65, con residuo
equivalente al del §3 — la misma limitacion de parafasis aplica aunque no
haya ID compartido que sugiera correspondencia directa.

## 5. Aliases (37)

El manifest declara **37 entradas de alias** que resuelven a **29 IDs
distintos** (las variantes de modo no cuentan como IDs). De esos 29 IDs,
**24 reutilizan deliberadamente IDs heredados** de comandos, skills,
reglas y referencias (`pipeline`, `spec`, `audit`, `progreso`,
`campaign-executor`, `floor-guard`, `understand-anything`, etc.) como
superficie de compatibilidad que resuelve a los comandos canonicos nuevos;
los **5 restantes** (`start`, `work`, `finish`, `handoff`, `progress`) no
tienen contraparte en `provenance/legacy-inventory.json`. Son entradas de
enrutamiento sin cuerpo propio: la superficie de interfaz, no contenido
redistribuible. No requieren atestacion de cuerpo; si requieren decision
consciente sobre mantener la nomenclatura heredada como API publica.

## 6. Lo que debe resolverse antes de publicar el paquete

1. **Decision de licencia.** Resuelta el 2026-11-20: el propietario
   eligio Apache License 2.0. `LICENSE`, `NOTICE` y `AUTHORS` existen en
   raiz; `package.json` declara `Apache-2.0`; los headers SPDX se
   aplicaron a todos los `.mjs` rastreados y a `verify.yml`; los `.md` y
   `.json` quedan cubiertos por `LICENSE` + `NOTICE` (los frontmatter y
   parsers JSON impiden cabeceras por archivo). `private: true` se
   conserva; la publicacion sigue siendo una decision separada.
2. **Atestacion de autoria de los 65 IDs reutilizados.** Cerrada el
   2026-11-20 por atestacion explicita del propietario (opcion a): los
   cuerpos son redaccion propia, no parafrasis del material archivado.
   Evidencia mecanica conservada: 0/267 coincidencias de hash, ratio de
   tamano medio ~10%, cero terminos de dominio heredado, vocabulario de
   arquitectura posterior al original, historia git limpia y significado
   declarado `fresh-portable-procedure-not-verbatim-equivalence`. La
   revision semantica muestreada (opcion b; prioridad `python-sdk` 57%,
   `plan-design-review` 46%, `debugging-and-error-recovery` 41%,
   `task-system` 37%) queda disponible si un tercero la requiere.
3. **Material de terceros dentro de `legacy/opencode/` nunca auditado.**
   IDs como `gsap-*`, `figma-*`, `a11y-*`, `awesome-claude-design`
   sugieren skills de terceros sin licencia registrada. No bloquea el
   paquete actual (excluido por `.gitignore`, descubrimiento y allowlist
   `files`), pero es politica permanente: ninguna pieza sale del archivo
   sin evidencia de licencia individual.
4. **Mantener la exclusion en capas.** `legacy/`, `.tasksystem/`,
   `tests/`, `scripts/`, `provenance/` y duplicados top-level deben
   seguir fuera del allowlist `files` de `package.json`.
5. **Verificacion del nombre `scopegrain` en npm** antes de cualquier
   intento de publicacion (no verificada; `private: true` lo hace
   irrelevante hasta entonces).

## 7. Veredicto

| Clasificacion | IDs | Residuo |
| --- | --- | --- |
| (a) Copia literal | 0 | — |
| (b) Adaptado/derivado | 0 detectados; parafasis no excluible mecanicamente en los 65 | abierto hasta atestacion del owner |
| (c) Reescrito/nuevo | 130 (65 con ID heredado + 65 sin el) | en los 65 con ID heredado: bajo en 46, bajo-medio en 14, medio en 4 (`python-sdk`, `plan-design-review`, `debugging-and-error-recovery`, `task-system`), n/a en `core` |

**Sin evidencia positiva de copia ni adaptacion en ninguno de los 130
recursos.** La pregunta residual — parafasis de contorno en los 65 IDs
reutilizados — es una atestacion del propietario o una revision semantica
controlada, no un hallazgo. Este documento no atestigua lo no verificado;
registra exactamente lo que la evidencia mecanica y la inspeccion de
cuerpos nuevos sostienen.

## 8. Segunda migración semántica (enriquecimiento por port adaptado)

Actualización posterior al veredicto de la sección 7. Tras la confirmación
del propietario de que el material de `legacy/opencode/` es de su autoría,
se ejecutó una segunda pasada: port adaptado y neutralizado del contenido
procedimental legacy a los recursos activos. En aquel momento el catálogo
usaba rutas físicas planas (`resources/agents/`, `commands/`, `rules/`,
`references/`, `prompts/`, `skills/`); desde la reestructuración por tiers
esas mismas familias viven bajo `resources/core/`, `resources/advanced/` o
`resources/experimental/`.

**Alcance histórico:** ~120 recursos activos enriquecidos o creados a partir
de sus contrapartes legacy, más 7 prompts nuevos (`plan-brief`,
`plan-execution`, `iteration-loop`, `finding-record`, `session-recitation`,
`spec-brief`, `research-brief`) añadidos al catálogo (`manifest.json`, 139
entradas en ese momento). El estado actual es distinto: 507 entradas y
manifest `0.2.1`. Los 339 recursos importados de ECC tienen su propia
procedencia en la sección 9 y en `docs/ecc-agents-skills-inventory.json`.

**Naturaleza del port (clasificación b):** el contenido fue adaptado, no
copiado literalmente — se eliminaron o generalizaron todas las referencias
a VantaDB, OpenCode, herramientas MCP concretas (`campaign_*`, `codegraph_*`),
rutas `docs/dev/` y toolchains específicos (cargo/nextest/PyO3). Los
veredictos (a)/(b) de la sección 7 se aplican ahora de facto: la mayoría de
los recursos activos son **adaptaciones derivadas (b)** del material
propio del propietario. Esto no altera la política de exclusiones:
`legacy/` permanece gitignored y fuera del paquete.

**Excepción de terceros:** `resources/core/skills/discernment-nudge/SKILL.md`
deriva de una skill externa licenciada **Apache-2.0**; el archivo lleva un
aviso de procedencia HTML en el pie y distribuye su `LICENSE.txt`
(espejada en `provenance/licenses/discernment-nudge/`). Mantener ese
aviso si el recurso se redistribuye.

**Reclasificación de `freshReplacement`:** las 4 entradas colgantes de
`provenance/legacy-classification.json` apuntaban a rutas inexistentes;
corregidas a los destinos reales del mapa de alias (`campaign-executor`→
`plan-coordination`, `interview-me`→`resolve-ambiguity`, `progreso`→
`session-handoff`, `using-agent-skills`→`select-capabilities`).

**Lo que NO se portó (decisión deliberada, no pérdida):**
- Mecánica ya cubierta por el runtime en código (sesiones CAS, journal,
  gates ACCEPT/CLOSE, verify-commands, outcomes de skills).
- Material de dominio VantaDB: semgrep/ast-grep rules, `mcp-profiles` de
  gating de servidores (el schema de perfiles scopegrain no admite claves
  MCP), `model-traits.mjs` (host-specific), sandbox PowerShell (decisión
  documentada en `component-migration.md`), plugin ponytail (API de host),
  `mcp/ai-media-server.mjs` (función de producto), estado runtime
  `opencode-loop/` y `locks/` (efímeros).
- Assets ejecutables/template concretos (perfil `vantadb.yml`, plantilla
  HTML de reporte, script `floor-guard.ps1` — su contrato sí está portado
  en `references/quality-floor.md`).

**Gaps registrados para decisión del propietario:** gating MCP por perfil,
hooks de pre-acción en `policy/hooks.json` (canal existe, `hooks: {}`
vacío; la disciplina se portó como regla `workflow.md` §Pre-action checks),
dedup por firma de error (portada como regla de workflow §Pre-action
checks), heurísticas de diagnóstico del harness (parcial en `metrics`).

**Semántica de bindings (decisión del propietario, 2ª pasada):** los arrays
`agents`/`skills`/`rules`/`references`/`prompts` de los comandos declaran el
**flujo completo**: citas directas del comando más lo que citan los prompts
que liga (los prompts se inlinean en la ejecución). El cierre transitivo
literal sobre todo el grafo se midió y descartó — degenera a ~todo el
corpus (41/44 skills por comando; corte al 2026-12-21) porque el corpus enriquecido está
densamente entrelazado; las menciones skill↔skill son ruteo bajo demanda,
no carga. `verify-work` dejó de declarar `test-driven-development`
(binding erróneo: el comando no lo cita) y `audit-harness` declaró sus
prompts ligados por primera vez.

**Backlog formalizado:** los gaps de runtime (gating MCP por perfil, hooks
ejecutables, dedup por firma de error, heurísticas de diagnóstico,
parity-check de bindings, canal de bundles profundos, viewer como
lector/editor) están registrados como goals abiertos — visibles en cada
`context` packet — con horizonte `v0.3`.

**Nota de atribución:** el commit `013568a` absorbió ediciones del agente
de viewer (`queries.mjs`, tipos de `api.ts`) bajo un mensaje que no las
describe; el contenido es correcto y se deja como está, quedando este
registro como trazabilidad suplementaria.

## 9. Importación neutral de agentes y skills de ECC (f5-agents-skills)

- **Fuente:** snapshot local fijado `affaan-m/ECC` @
  `4adeee6732a12d1540f49a4d50a38ce8c97f9a53`, licencia `MIT-ECC-AFFAAN`, leído
  como dato no confiable sin red ni ejecución de contenido ECC.
- **Piezas:** 72 agentes + 328 skills = 400 piezas de origen; 339 importadas
  (67 agentes + 272 skills; corte al 2026-12-21) en `resources/advanced/` y 61 excluidas con
  razón registrada (22 secret-gate 616, 26 placeholder, 12
  conditioned-NOTICE 558, 1 excluded-license 558). Inventario completo en
  `docs/ecc-agents-skills-inventory.json`; detalle en
  [ecc-agents-skills.md](ecc-agents-skills.md).
- **Comandos y reglas ECC (4f5a6e13 / 3640160f):** 99 comandos + 12 shims
  legacy + 121 reglas en 22 directorios = 232 piezas; 223 importadas (111
  comandos + 112 reglas) en `resources/advanced/` y 9 reglas excluidas por
  `secret-gate` (616). Inventario en `docs/ecc-commands-rules-inventory.json`;
  detalle en [ecc-commands-rules.md](ecc-commands-rules.md).
- **Frontera:** solo recursos declarativos (560(a)); sin payload ejecutable;
  ids resueltos contra el catálogo vivo (565; `architect` -> `ecc-architect`);
  bytes verificados por sha256; 130 ficheros de soporte declarativos quedan
  bajo la carpeta de su skill. Las piezas condicionadas por licencia no
  entran hasta que exista fila NOTICE adjudicada.
- **Alcance de autoría:** contenido de terceros bajo su licencia MIT; esta
  importación no reclama autoría sobre esos cuerpos. `LEGAL`/`NOTICE` de ECC
  aplican a las piezas importadas.

## 10. Personalizacion de agentes y skills ECC (f5-personalize)

- **Registro:** `docs/ecc-agents-skills-personalization.json` decide las 400
  piezas: 339 `adapted` (67 agentes + 272 skills; corte al 2026-12-21; todos los importados
  reciben el bloque neutral `Scopegrain adaptation v1` tras el frontmatter,
  con disparadores registrados por pieza: ECC/host/herramienta/modelo/layout/
  comando-slash/subagente/auto-ejecucion/instalacion-red/comando-operativo)
  y 61 `excluded` (las exclusiones de la seccion 9); 0 `verbatim` porque la
  capa de contrato se aplica de forma uniforme.
- **Contenido:** las 339 adaptaciones modifican solo ficheros existentes del
  catalogo (sin entradas ni autoria nuevas); el manifest sube de `0.2.0` a
  `0.2.1` por el cambio de contenido. El inventario de importacion actualiza
  el `sha256` actual y conserva `sourceSha256` del snapshot. Detalle en
  [ecc-personalize.md](ecc-personalize.md).

## 11. Re-pin/sync del snapshot ECC

- **Pin activo:** `provenance/ecc-pin.json` (hoy
  `4adeee6732a12d1540f49a4d50a38ce8c97f9a53`, `autoUpdate: false`), auditado
  contra `resources/bundles/ecc-integration.json` (`ECC_PIN_MISMATCH`).
- **Politica y procedimiento:** [ecc-resync-policy.md](ecc-resync-policy.md)
  (version inglesa: `en/ecc-resync-policy.md`). Sin autoupdate remoto ni red;
  diff SHA-a-SHA, auditoria changed-only de licencias/secretos/supply-chain,
  re-ejecucion del converter, bump de packs con rollback al pin anterior y
  CHANGELOG en `provenance/ecc-resync-changelog.md`.
- **Tooling:** `scripts/ecc-resync.mjs` y
  `src/core/provenance-ecc-sync.mjs`, con ensayo desechable
  `--rehearse` y pruebas en `tests/ecc-bundle-resync.test.mjs`.
