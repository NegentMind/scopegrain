---
name: plan-brief
description: Construir un plan de ejecución verificado desde un backlog — comprobación de realidad, puerta de triage, riesgos y condiciones de parada por tarea.
---
# Plan Brief

Construir un plan de ejecución desde un backlog. Cargado por `plan-work`
una vez que existe una entrada autorizada (un backlog registrado, una
especificación zanjada o una solicitud explícita del propietario). Aplicar
la puerta de triage (`do | defer | skip | blocked`) a TODA tarea
candidata. Persistir el registro de plan bajo la ruta de planes
configurada (`.scopegrain/plans`) conteniendo solo tareas `do`. Terminar
confirmando el conjunto defer/skip con el propietario y mostrando el
siguiente comando recomendado. La salida es el registro de plan persistido
más el resumen de triage confirmado por el propietario. Cuando la
entrada es un PRD/documento largo, ejecuta primero la §Descomposición
de PRD / documento largo; sus candidatas entran luego en el Paso 0 como
cualquier otra candidata.

Cargar primero las capacidades relevantes (`planning-and-task-breakdown`,
`writing-plans`, `brainstorming`/`clarify-intent`, `session-handoff`; añadir
`spec-driven-development` cuando trabajo sustancial carece de
especificación zanjada).

## Paso 0 — Comprobación de realidad (obligatoria, por tarea)

Verificar que la tarea es **real y aplicable contra el código actual**
antes de cualquier decisión de puerta: los archivos/símbolos que nombra
existen, el comportamiento o laguna descrito persiste (no ya implementado)
y el trabajo propuesto no está obsoleto. Esto evita que el pipeline
consuma una tarea obsoleta y lo descubra en VERIFY.

**Skills por situación (cargar solo las que aplican):**

| Situación de la tarea | Skill | Por qué |
|---|---|---|
| Bug reportado (caída, comportamiento roto) | `systematic-debugging` | Confirmar que el bug existe con una repro, no solo la descripción |
| Toca API pública / bindings / cambio rompedor | `source-driven-development` | Verificar que los símbolos existen y el comportamiento documentado es real |
| Ambigua o de alto riesgo | `doubt-driven-development` | Adversarial: no confiar en la premisa del backlog |
| Cualquier tarea de código | convención de escalera de reutilización (`code-simplification`) | Comprobación YAGNI antes de incluir la tarea en el plan |
| Migrar/completar trabajo previo | `session-handoff` | Evitar duplicar progreso ya registrado |

Ejecutar también el pase de descubrimiento de skills
(`select-capabilities`): archivos de la tarea + fase `PLAN` del ciclo de
vida + palabras clave del contrato contra el catálogo; registrar
`SKILLS_LOADED` en el plan.

**Por tarea (más profundo a mayor esfuerzo/ambigüedad):**

1. **Extraer referencias** del texto de la tarea: rutas de archivo,
   símbolos (funciones, tipos, tests, endpoints), feature flags, API
   pública.
2. **Verificar en código real** con la capacidad estructural disponible
   (referencia `graph-investigation`; fallback grep/read):
   - ¿Existe el archivo/símbolo? (falta → ruta obsoleta o renombrada)
   - ¿El comportamiento ya está implementado? (un "fix X" con X corregido
     → STALE)
   - ¿Qué lo llama / qué afecta? (radio de impacto — reutilizado después
     en el registro de tarea)
   - ¿Los docs/API referenciados coinciden con el código actual?
3. **Clasificar la puerta** desde la evidencia:

| Evidencia real | Puerta |
|---|---|
| Referencias existen + laguna de comportamiento real + cambio acotado | `do` |
| Referencias existen pero laguna ambigua / esfuerzo ≫ impacto | `defer` |
| Referencias faltantes, ya implementado, o hecho en otro plan | `skip` |
| Depende de una tarea no lista o bloqueada | `blocked` |
| Inverificable sin investigación (bug sin repro, API externa) | anotarlo; aplicar `do` solo si el impacto lo justifica |

4. **Escribir la evidencia en el plan** — la verificación forma parte del
   contrato: `Verified: symbol X exists at file:line, real gap, callers: A, B`
   más la justificación de la puerta. Si el símbolo falta, registrar eso
   como la evidencia del `skip`.

## Pre-mortem (obligatorio para todo candidato `do`)

Listar los 2–3 modos de fallo más probables ANTES de comprometer esfuerzo —
la forma más barata de exponer madrigueras antes de que el enfoque elegido
se convierta en un compromiso costoso. Registrar cada uno como `Likely
failure N: ...`. Un modo de fallo de alta probabilidad y alto impacto baja
la puerta a `defer` o entra en el registro de riesgos.

## Condiciones de parada / apetito (disyuntor)

Definir disparadores de CANCELACIÓN explícitos ANTES de que la tarea
empiece:

| Condición de parada | Disparador | Acción |
|---|---|---|
| Apetito excedido | tiempo invertido > apetito declarado | abortar → re-triar como `defer` |
| Madriguera | N iteraciones sin progreso verificable | abortar → replanificar el enfoque |
| Presupuesto agotado | presupuesto de operación declarado gastado | abortar → registrar en notas |
| Premisa invalidada | nueva evidencia contradice el Paso 0 | abortar → reevaluar la puerta |

Una condición de parada disparada marca la tarea `cancelled` (no `skip`)
con la razón registrada. Las condiciones de parada viven en el registro de
plan junto a cada contrato (campos `stopConditions`, `appetite`).

## Reglas de puerta (aplicadas TRAS el Paso 0)

> **Puertas de decisión:** toda tarea crítica o contrato ambiguo se
> confirma con el propietario por `decision-request` (Gate P) ANTES de
> fijar la puerta; para feature-add/lógica nueva, una mini-spec por
> `spec-brief` resuelta con una ronda de preguntas antes de `do`.

1. Bug ya ausente o feature ya implementada (**verificado**) → `skip`
2. Cosmético sin queja de usuario → `defer`
3. Esfuerzo ≫ impacto → `defer` o `skip`
4. Dependencia no lista → `blocked`
5. La prioridad original es una sugerencia, no una ordenación
6. La verificación del Paso 0 fundamenta la puerta — no redecidir desde la
   prosa del backlog cuando el código la contradice

## Checklist "¿es AHORA" (obligatoria antes de cualquier `do`)

El triage clasifica; no decide que el trabajo es el correcto AHORA. Antes
de un `do`, responder tres preguntas — cualquier "no" degrada a `defer`
con la razón:

1. **¿Es el problema correcto?** — ¿encaja con el objetivo/estrategia
   actual, o es ruido lateral del backlog?
2. **¿El apetito/alcance es correcto?** — ¿el trabajo cabe en el apetito
   declarado? Un apetito conocido-insuficiente es un `defer`, no un `do`
   con fecha de fallo. Para tareas clasificadas complejas, validar el
   apetito primero.
3. **¿Es AHORA?** — ¿la urgencia justifica adelantarlo sobre las otras
   tareas?

## Cynefin + top-3 riesgos (obligatorio para cada tarea)

Clasificar la complejidad ANTES de fijar esfuerzo/prioridad:

| Dominio | Señal | Implicación de enfoque |
|---|---|---|
| Clear | causa-efecto conocida, buena práctica conocida | ejecutar directamente → esfuerzo pequeño |
| Complicated | causa-efecto analizable por experiencia | necesita análisis → esfuerzo medio; registrar la elección entre enfoques válidos |
| Complex | la causa-efecto emerge solo sondeando | NO planificar todo por adelantado: probe-sense-respond, pasos cortos, verify frecuente |
| Chaotic | sin relación causal visible (crisis) | actuar primero: estabilizar antes de planificar; uphill alto → `defer` salvo que arda |

Registrar en el plan por tarea: `Cynefin: <class> — why` más los **top-3
riesgos priorizados** (más probable / mayor impacto / el que rompería el
contrato). Estos sembrán el registro de riesgos de la tarea — un riesgo de
triage identificado no puede estar ausente de él.

## Registrar cada tarea `do`

- Clave/id única, descripción corta (≤80 caracteres)
- **Apetito:** el tiempo que SE invertirá, declarado antes del esfuerzo;
  dispara la condición de parada "apetito excedido"
- **Effort / priority / severity / type** según la capa semántica
- **Archivos clave**, **verificación real** (evidencia del Paso 0),
  **justificación de puerta**, **resultado de puerta**
- **Contrato:** condición verificable mecánicamente
- **Pre-mortem**, **condiciones de parada**, **registro de riesgos** (≤5-8
  riesgos vivos: probabilidad×impacto, mitigación, disparador)
- **Cynefin** + **top-3 riesgos**
- **Uphill/downhill**: incógnitas abiertas vs trabajo pendiente zanjado
- **DoD** por nivel (abajo)
- **Coherencia apetito-vs-esfuerzo:** apetito ≥ esfuerzo estimado; si
  apetito < esfuerzo → reestimar, ampliar el apetito, o reducir a `defer`
  ANTES de fijar `do`
- **Vinculaciones de metodología** (`rules/methodology`): las tareas SDD
  portan las referencias de spec/diseño zanjadas y los scenarioRefs
  asignados; el trabajo ligero porta hechos de clasificación y
  autorización acotada registrada en su lugar — nunca fabricar
  aprobaciones formales para una tarea ligera
- **Dependencias** (claves de tarea del plan — el DAG); estado inicial
  PLAN; registro de tarea bajo `.scopegrain/tasks` creado bajo demanda

En el registro de plan en JSON, esas respuestas de planificación por
miembro viven en la propia entrada del miembro, no en el registro de tarea
generado: `premortem` (string), `stopConditions` (array de strings no
vacío), `cynefin`, `riskRegister` (`risk` más los opcionales `likelihood`,
`impact`, `mitigation`, `trigger`), `gateJustification`, `verifiedEvidence`
e `isItNow` (strings de forma libre — el harness conserva la respuesta a
las tres preguntas NOW sin inventar una estructura booleana).
`estimate.appetite` debe ser mayor o igual que el bucket `effort` del
miembro cuando ambos están declarados.

La proyección derivada en markdown (`scopegrain plan doc`, almacenada como
`<key>.plan.md` para no sobrescribir los archivos `<key>.md` escritos a
mano) usa la misma forma de planificación: identidad en el frontmatter, un
resumen con el número de miembros, los conteos de triage
(`do/defer/skip/blocked`) y la incertidumbre uphill/downhill agregada, y
luego una sección por miembro con contrato, evidencia verificada, registro
de riesgos e iteraciones (`steps`). El JSON sigue siendo autoritativo; el
markdown es una vista regenerada, nunca un segundo formato de plan.

## Descomposición de PRD / documento largo

Aplica solo cuando la entrada es un documento fuente (PRD/nota) que el
propietario pidió descomponer; las entradas de backlog y de
especificación resuelta se saltan esta sección. Flujo: documento fuente
-> análisis -> tareas candidatas con dependencias -> revisión humana
-> plan. El flujo se reproduce con redacción propia de este proyecto;
no se copia texto externo.

### 1. Ingesta con cobertura

- Registra la referencia fuente tal como la dio el propietario (ruta,
  URL o id) — nunca inventes una. La cabecera `Source` del registro del
  plan la repite verbatim (formato del registro del plan, abajo).
- Lee el documento sección a sección (los encabezados son los trozos
  naturales de un documento largo) y registra la cobertura en el plan:
  `sección | leída | anclas extraídas`. Extrae las anclas
  (identificadores de encabezado o requisito) tal como están escritas.
- Las secciones nunca leídas, o no parseables, son incógnitas uphill
  listadas en el plan; no pueden motivar un `do`. Un formato no
  reconocido se interpreta conservadoramente declarando la suposición
  (véase Ingesta de backlog).
- Contradicciones o duplicados dentro de la fuente: marca ambas anclas
  al propietario y clasifica la candidata afectada `blocked` hasta que
  el propietario lo resuelva — nunca elijas silenciosamente una
  lectura.

### 2. Descomposición en candidatas (por candidata)

| Clave candidata | Ancla fuente | Ámbito | Contrato de aceptación | Depende de |
|---|---|---|---|---|
| <clave candidata> | <§/requisito del PRD, verbatim> | in: … · out: … | <mecánicamente verificable> | <claves candidatas> |

- **Ancla:** cada candidata traza a al menos un ancla leída durante la
  ingesta. Parafrasear la fuente hasta reforzar un requisito es
  inventar ámbito.
- **Aceptación:** el contrato mecánicamente verificable (el campo
  `Contract` de §Registrar cada tarea `do`), derivado de la redacción
  fuente. Si la fuente no da ningún criterio verificable, la candidata
  queda `blocked` a la espera de un escenario acordado con el
  propietario — nunca uno inventado.
- **Dependencias:** solo claves candidatas, sobre un DAG acíclico. Ni
  el orden ni la prioridad de la fuente son un orden de ejecución: las
  oleadas de ejecución se derivan después (niveles de Kahn —
  `derivedWaves` en la validación del plan), así que no fijes orden de
  oleada en esta tabla.
- La comprobación de realidad del Paso 0, la puerta de triaje, "¿es
  AHORA?" y Cynefin se aplican luego por candidata, sin cambios.

### 3. Revisión humana antes de persistir

Presenta la tabla de candidatas, la cobertura de ingesta y cualquier
contradicción de la fuente al propietario, que confirma o edita
(fusionar, dividir, descartar, re-acotar) — las candidatas críticas o
ambiguas usan `decision-request` (Gate P) como en las reglas de
puerta. Solo se persisten las candidatas `do` confirmadas, y la
persistencia sigue dejando cada tarea en PLAN.

### 4. Enlace verificable documento -> plan -> tareas

Antes de persistir, comprueba (cualquier fallo clasifica la candidata
`blocked`/`defer` con la razón, nunca `do`):

1. La cabecera `Source` del plan resuelve al documento registrado en §1.
2. Cada candidata `do` tiene una fila de trazabilidad (ancla -> clave
   de tarea -> verificación); cada ancla citada existe en el documento
   y fue leída (cobertura, §1).
3. El contrato de aceptación de cada candidata `do` no está vacío y
   sus claves `dependsOn` resuelven dentro del plan sobre un DAG
   acíclico (la validación del plan reporta las oleadas derivadas/el
   orden topológico).
4. Las contradicciones y secciones no leídas están registradas — ninguna
   resuelta o descartada en silencio.

### 5. Expansión perezosa de una candidata/tarea

Cuando una candidata resulta demasiado gruesa más tarde, expándela
replanificando, no editando dentro de ACT: registra un evento
`plan-adjust` (§Evento `plan-adjust`) que la divide en claves de
miembro nuevas; cada miembro nuevo conserva la misma ancla fuente y
registra su clave padre junto a esa ancla en su fila de trazabilidad;
recablea `dependsOn` en el registro del plan y revalida el DAG y las
oleadas derivadas. Una tarea ya en ACT nunca se expande en el sitio —
detente y replanifica con visibilidad del propietario cuando cambian el
ámbito o la puerta. Los miembros expandidos son miembros ordinarios en
adelante: cierre por tarea según su propio contrato, cierre por oleada
según `references/wave-gate` y revisión según la primitiva de juez
fresco (`references/fresh-judge`) — cita ambas, la expansión no exime
de ninguna.

## Matriz de trazabilidad requisito -> tarea (bloqueo de contrato)

Cuando el plan consume una especificación bloqueada (`specify-change` +
aprobación vinculada a digest; véase `amend-spec` para los cambios
posteriores al bloqueo), persiste esta matriz en el registro del plan
antes de fijar cualquier puerta `do`:

| Requisito (spec) | Escenario(s) | Clave/id de tarea | Verificación (evidencia) |
|---|---|---|---|
| R1 | S1, S2 | <clave de tarea> | <comprobación/resultado que prueba el escenario> |

Reglas:

- Cada requisito y escenario de la spec bloqueada se asigna a al menos
  una tarea `do` (los `scenarioRefs` de la tarea son la asignación); un
  escenario sin asignar es un hueco del plan — clasifica el trabajo
  afectado `blocked` o `defer` con la razón, nunca `do` en silencio.
- Cada tarea formal `do` traza a al menos un requisito/escenario; una
  tarea formal sin fila de trazabilidad no está lista para PLAN -> ACT
  (la puerta de bloqueo de la spec exige secciones pobladas + aprobación
  vigente).
- Las tareas ligeras registran `n/a (light: <classification evidence>)`
  en la matriz en lugar de fabricar un enlace de requisito.
- Los planes descompuestos desde un PRD sin spec bloqueada ponen el
  ancla fuente (§Descomposición de PRD / documento largo) en la columna
  Requisito; el `n/a` de tarea ligera no aplica ahí — un `do` sin ancla
  es un hueco del plan.
- Enmendar la spec (`amend-spec`) exige actualizar esta matriz en el
  mismo cambio: los escenarios modificados se reasignan a las tareas y
  enumeran la reverificación que adeudan.

## Definition of Done — por nivel (puerta, no ocurrencia tardía)

| Nivel | Mínimo |
|---|---|
| Task | contrato mecánico verificado (verificación registrada) · registro de tarea sincronizado · continuación actualizada |
| Commit | convención de commit declarada · comprobaciones declaradas pasan · sin nueva deuda neta · aprendizajes registrados |
| Release | política de changelog/versión · docs sincronizados · puerta de release declarada |

Los checkboxes se marcan solo con evidencia mecánica, nunca con intención.

## Reporte de incertidumbre (obligatorio)

Reportar el estado del plan en DOS ejes, no solo % hecho:

- ⬆ **uphill** — incógnitas abiertas: elecciones sin decidir, dependencias
  externas sin verificar, comportamiento ambiguo, Cynefin sin resolver.
- ⬇ **downhill** — pendiente de ejecución zanjado: pasos atómicos con un
  contrato claro, sin incógnitas.

Mover una tarea a in-progress sin un enfoque conocido es uphill hasta que
el contrato esté definido. Los contadores por tarea viven en el registro
de tarea; el plan reporta el agregado.

## Evento `plan-adjust` (replanificación)

La replanificación (pending→do, reestimación, cambio de contrato) no es
gratuita: cambia el reporte de incertidumbre. Registrar en las notas del
plan:

```
plan-adjust [YYYY-MM-DD]: <id> — what changed (gate / re-estimate / contract)
- uphill before: <resolved or new unknown>
- uphill after: <state after the adjust>
- downhill before/after: <pending steps>
```

Sin el evento, "progreso" y "incógnita resuelta" son indistinguibles.

## Ingesta de backlog

Leer el backlog del proyecto en su formato declarado (registros de backlog
nombrados o el archivo del propietario). Parsear determinísticamente donde
se declare un esquema; excluir las disposiciones terminales (`icebox`,
`future`, `discarded`, `cancelled`) del triage salvo decisión explícita en
contrario. Si el formato no se reconoce, interpretar conservadoramente y
marcar los ítems no parseables.

## Formato del registro de plan

```markdown
# Execution Plan: <name>
> Started: YYYY-MM-DD · State: in-progress · Source: <backlog/PRD ref>
> Autonomous: false   # true = only Gate V + Gate C safety cases apply

## Summary
| Result | Count |
| do | N |  defer | N |  skip | N |  blocked | N |
Status: ⬆ uphill = <open unknowns> · ⬇ downhill = <pending steps>

## Traceability (locked spec)
| Requirement | Scenario(s) | Task | Verification |

## Tasks
### Task 1: <key> — <description>
- Appetite / Effort / Priority / Type
- Key files: `path`
- Verified: ✅ real-code (symbol X at file:line, gap confirmed) |
  🟡 verify-in-discovery | ❌ stale
- Gate justification · Gate result: do
- Contract: "<mechanical check>"
- Task record: <tasks path>/<id> · State: PLAN
- Branch: · Commit:
- Risk register: | likelihood×impact | risk | mitigation | trigger |
- Iterations: | # | action | result | tool |
- Notes:
```

## Al terminar

Antes de persistir el plan: **confirmar el conjunto completo de
defer/skip con el propietario** (`decision-request`, Gate P — resumen de
triage final). Luego mostrar el siguiente comando exacto:
`coordinate-plan` — que carga `plan-execution` — para el nuevo registro de
plan, o `implement-task` para una tarea única.
