# ADR 0010: simplificaciones de producto y política solo-máquina

- Status: accepted
- Rationale: documented
- Date: 2026-12-31 (owner decisions on task 681a1b26, deep review 2026-12-29)

## Contexto

La revisión profunda 2026-12-29 (A-08/A-10/A-11/A-12) encontró:

- la capa workspace/áreas exigía un enrolamiento con área implícita sin ser
  ACL ni sandbox, mientras 1d6eb7aa proponía extenderla a "carriles";
- la vista GitHub/Repo dependía de `gh`, no figuraba en PRODUCT.md como
  capacidad propia y los conteos de vistas se contradecían (18 vs 19);
- existían tres formas de informe sobre `reports/`: `artifact add report`,
  `report save` y `outcome create` (report V2);
- `policy/workflow.json` mezclaba campos máquina con notas narrativas e IDs
  internos de tarea/decisión.

## Decisión

1. **Áreas opcionales.** `workspace.areas` es opcional (array vacío válido);
   `workspace init`/`adopt` ya no inventan un área `project`. Un workspace sin
   áreas enlaza un scope de área vacío (`areaIds: []`) y el journal lo acepta
   solo para ese scope; un binding con áreas sigue rechazando solicitudes
   vacías y las capturas/notas/owned stores que exigen áreas explícitas
   mantienen su contrato no vacío. No es ACL, sandbox ni autorización MCP.
2. **Carriles congelados.** No se implementa enforcement de carriles; la tarea
   1d6eb7aa se conserva como spec/definición sin código nuevo.
3. **Vista GitHub/Repo experimental y oculta.** La navegación por defecto tiene
   18 vistas; la vista `repo` (GitHub, dependiente de `gh`) queda fuera de la
   navegación y solo se habilita con `experimental.viewer.repo: true` en la
   configuración del proyecto, donde pasa a ser la 19.ª vista. Incluye aviso
   de experimental; un deep link `#/repo` oculto cae a Resumen.
4. **Informes unificados.** El camino canónico es `outcome create` con report
   V2 (artefacto `report` tipado y vinculado a tarea formal). `report save` y
   `artifact add report` quedan como alias compatibles y deprecados: su salida
   JSON declara `deprecation` con `canonical: "outcome create"`, sin romper su
   comportamiento ni el esquema almacenado.
5. **Política solo máquina.** `policy/workflow.json` contiene solo tokens y
   campos máquina; se retiraron `constraints.note` y los campos narrativos de
   `execution.hookRuntime`. La narrativa vive en este ADR, en
   `docs/internal/architecture.md` y en los ADRs 0004/0008. `loadPolicy()` rechaza con
   `POLICY_INVALID` cualquier texto con prosa o clave narrativa, y
   `workflowConstraints()` exige el conjunto cerrado de claves.

## Consecuencias

- Enrolar un proyecto ligero no exige áreas; quien use capturas, notas o
  stores owned deberá declarar áreas explícitamente por `--input`.
- El visor y `capability-map` cuentan 18 vistas por defecto y documentan la
  19.ª experimental opt-in.
- Los consumidores de `policy/workflow.json` ven un documento más pequeño y
  estable; el detalle operativo se mantiene en ADRs y comentarios de código.
- La limpieza de `hookRuntime` retira del JSON campos que ya no leía ningún
  consumidor (la fuente es `src/core/hooks-policy.mjs`).

## Evidencia

- `src/core/workspaces.mjs`, `src/core/journal/index.mjs`,
  `src/core/record-history.mjs`, `src/core/workflow-constraints.mjs`,
  `src/core/policy.mjs`.
- `src/core/config.mjs` (`experimental.viewer.repo`), `src/api/queries/index.mjs`,
  `viewer/src/App.tsx`, `viewer/src/views/RepoView.tsx`.
- `src/cli/report.mjs`, `src/cli/artifact.mjs`.
- `policy/workflow.json`; `tests/product-wave-areas.test.mjs`,
  `tests/product-wave-policy.test.mjs`,
  `tests/product-wave-report-alias.test.mjs`.
