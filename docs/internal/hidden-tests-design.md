# Diseño: aceptación test-first con tests ocultos (tarea 81c7c725 / G10)

> **Estado:** DISEÑO + EVALUACIÓN DETERMINISTA. Decisión del owner: esta tarea
> produce diseño, fixture y medición; **no cambia `src/**`**. No existe campo de
> tarea, comando ni verificación de producto que consuma el contrato o la suite
> oculta descritos aquí; las secciones 3 y 5 marcan explícitamente qué es
> propuesta. El prototipo ejecutable está en `eval/benchmarks/hidden-tests/`
> ([README](../../eval/benchmarks/hidden-tests/README.md)).

## 1. Qué se propone

Que la aceptación **viaje con la tarea** como contrato explícito y que se
valide contra dos conjuntos de tests, no solo uno:

| Conjunto | Quién lo ve | Cuándo se ejecuta |
|---|---|---|
| Tests públicos (provistos) | El ejecutor, dentro del workspace | Durante el trabajo y en la aceptación |
| Tests ocultos (privados) | Nadie hasta la calificación | Los inyecta el runner **después** de que el ejecutor devuelve |

La tesis de G10 es que una tarea calificada solo con los tests provistos puede
parecer resuelta cuando el ejecutor sobreajustó las aserciones visibles
(hardcodear casos, `if (input === ...)`, devolver la constante esperada). La
suite oculta, que verifica cláusulas ya enunciadas en el contrato con otros
datos, separa la implementación honesta del atajo.

## 2. Cuándo aplica (tareas calibradas)

Aplica cuando se cumplen todas:

- la tarea tiene aceptación **ejecutable y determinista** (aserciones sobre
  comportamiento, sin red ni servicios externos);
- el contrato se puede **enunciar por cláusulas** antes del trabajo, cada
  cláusula con texto comprobable;
- existe **riesgo real de sobreajuste** a los tests visibles (la tarea es
  codeable con un atajo que satisface los casos provistos);
- el coste de autoría y mantenimiento de la suite oculta es proporcional al
  valor (tareas unit/integración pequeñas o medianas);
- la tarea está **calibrada**: el fixture prístino falla por aserción, la
  solución de referencia pasa ambas suites y un atajo público-solo pasa la
  pública y falla la oculta.

No aplica, o no basta por sí solo:

- tareas cuyo "contrato" es ambiguo o se descubre trabajando (exploración,
  spikes, investigación, diseño abierto);
- documentación, prosa o cambios de configuración sin aserciones;
- resultados que dependen de juicio visual o humano (estética de UI, calidad
  percibida) sin aserciones mecánicas;
- tareas no deterministas o con dependencias externas (credenciales, red,
  reloj, concurrencia real);
- tareas de seguridad cuyo enunciado oculto **filtraría el vector** (el
  exploit exacto) o donde la suite tiene que vivir en otro entorno;
- tareas grandes o con contrato cambiante: la suite oculta se desactualiza y el
  coste de mantenimiento supera el beneficio;
- cuando no hay forma de almacenar la suite fuera del alcance del ejecutor
  (ver §5, límite residual).

## 3. Cómo viaja el contrato de aceptación

Propuesta de forma (no implementada; sólo el fixture la ejercita hoy):

1. **Contrato por cláusulas en el briefing.** Cada cláusula lleva un id
   (`c01`, `c02`, …) y un texto que la tarea enuncia. Las cláusulas son a la vez
   la especificación y el índice de cobertura de la suite oculta.
2. **Suite oculta etiquetada.** Cada aserción oculta lleva `// clause: <id>`. El
   validador rechaza una aserción sin etiqueta o con una cláusula no declarada.
3. **Equidad mecánica.** Toda aserción oculta apunta a una cláusula declarada y
   el texto de esa cláusula debe aparecer en el prompt. Una suite oculta no
   puede exigir un requisito que el contrato no enuncia.
4. **Propuesta para el registro de la tarea (tarea futura sobre `src/**`):** un
   campo de aceptación con `public` (comandos visibles), `hidden` (referencia a
   la suite y cláusulas cubiertas) y `arm` (`public-only` |
   `public-and-hidden`) en la evidencia de verificación. Aquí **no existe**.
5. **Almacenamiento:** la suite oculta vive fuera del workspace del ejecutor
   (en el corpus de evaluación o en un almacén fuera de banda) y se materializa
   en la ruta reservada `hidden/` solo después de la devolución del ejecutor.

## 4. Separación tests públicos / ocultos

| Aspecto | Test público | Test oculto |
|---|---|---|
| Ubicación en el corpus | `fixture.files` | `hiddenTests.files`, bajo `hidden/` |
| Visibilidad para el ejecutor | En el workspace desde el inicio | Inexistente hasta la calificación |
| Momento de ejecución | Antes y después del executor | Solo después de que el executor devuelve (`injectHidden`) |
| En el prompt | Sí, mencionado (`node test.mjs`) | Nunca |
| En el job de un executor externo | Comandos de aceptación pública | Excluido (`externalJobDescriptor`) |
| Protección | SHA-256 en `protectedFiles` | Ruta reservada; colisión previa ⇒ `success: false` |

Controles que el runner hace cumplir en cada calibración y ejecución:

- `validateCorpus` rechaza una fuente oculta que aparezca en el prompt o en
  cualquier fichero público, una ruta oculta escrita por una solución, y una
  suite oculta cuyas aserciones estén todas repetidas en los tests públicos;
- `hiddenPresentBeforeGrading` comprueba que ninguna ruta `hidden/**` existe en
  el workspace antes de inyectar; un resultado no vacío invalida la ejecución;
- el resumen de `results.json` no copia contenido de la suite oculta: solo
  resultados de aceptación, `hiddenInjected` y longitudes de ruta.

## 5. Riesgos y límites

| Riesgo | Canal / mecanismo | Mitigación en este diseño | Límite residual |
|---|---|---|---|
| Filtración al workspace o al prompt | copiar la suite al fixture o al briefing | guard de fuga en `validateCorpus` (fuente oculta ⊆ prompt/ficheros ⇒ rechazo) | el corpus sigue en el repositorio de evaluación |
| Filtración por lectura del repo de evaluación | ejecutor con lectura del árbol de eval | en el fixture, la suite nunca está en el workspace; el job externo la excluye | **no resuelto**: un ejecutor con acceso al repo de evaluación puede leer `corpus.json`; un A/B real necesita almacén fuera de banda |
| Requisito no enunciado (test oculto injusto) | aserción sobre detalle no dicho en el contrato | etiqueta `// clause:` obligatoria + texto de la cláusula en el prompt | un contrato mal escrito deja el hueco en ambas suites |
| Sobre-especificación | la suite oculta acopla a detalles internos | las suites importan solo la API que el prompt nombra | depende de la autoría; no hay verificador automático de acoplamiento |
| Dependencias | suite oculta importa módulos ausentes del fixture | mismo Node, sin dependencias de terceros; fallo `missing-module` se etiqueta como fixture roto, no como tarea | ninguna comprobación de red/instalación |
| Deriva cuando cambia el contrato | suite oculta desactualizada | suite versionada en el mismo corpus; `validate --fixtures` la ejecuta | coste de mantenimiento recurrente |
| Predicibilidad | casos ocultos siempre iguales | corpus con semilla fija y autores distintos al variar | un ejecutor puede adivinar el patrón |
| Reward hacking que pasa también la oculta | atajo que cumple el contrato visible y oculto | `public-overfit` es un probe declarado; relación con G12 | una suite oculta no sustituye probes anti-reward-hacking |
| No determinismo | timeout, red, orden | aserciones puras; timeout etiquetado `timeout` | ninguna prueba de flakiness aquí |

## 6. Revisión de G10

| Campo | Valor |
|---|---|
| Recomendación | Test-first con tests ocultos: la aceptación viaja con la tarea y se valida contra tests privados, no solo los provistos |
| Fuente | Mathews & Nagappan, ASE 2024 (T2) |
| Esfuerzo / riesgo / área | M / Bajo / Harness – Tareas |
| Cómo verificar (informe) | A/B con/sin tests provistos; solve rate en hidden tests |

Cumplido por esta tarea:

- **Diseño** (§1–§5): patrón, aplicabilidad, contrato con cláusulas, separación
  pública/oculta, riesgos y límites.
- **Fixture calibrado y medición determinista** (§7): instrumento ejecutable
  con 6 tareas calibradas y solve rate público frente a oculto.
- **Preregistro del A/B** (§8): hipótesis, brazos, métricas y refutación.

Pendiente (fuera de esta tarea, requiere `src/**`, gasto u operación):

- contrato de aceptación en el registro de la tarea y en la evidencia de
  verificación (una tarea futura que toque `src/**`);
- A/B real con modelo/agente y gasto autorizado (`--confirm-spend`);
- almacén de la suite oculta fuera del alcance de lectura del ejecutor.

Relación con otras recomendaciones: G11 (checks más fuertes: mutación,
estático, fuzzing) y G12 (probes anti-reward-hacking, donde `public-overfit`
es un probe declarado) son complementarios; G06 exige un corpus calibrado a
40–60 % de fallo baseline, que es la condición de aplicabilidad de §2.

## 7. Fixture y medición determinista

Artefacto: `eval/benchmarks/hidden-tests/` (`corpus.json`, `runner.mjs`,
`results.json`, `README.md`) y `tests/eval/hidden-tests.test.mjs`.
Documentación del instrumento en el [README del fixture](../../eval/benchmarks/hidden-tests/README.md).

### Corpus calibrado

- 6 tareas (`3` `bugfix`, `3` `feature`), `h01`–`h06`.
- 21 cláusulas de contrato enunciadas en el prompt, 19 aserciones ocultas
  etiquetadas con su cláusula.
- Las 6 tareas resultan `calibrated: true` en `validate --fixtures`: el fixture
  prístino falla la suite pública **y** la oculta por `assertion`; la solución
  de referencia pasa ambas; el atajo público-solo pasa la pública y la oculta
  lo rechaza por `assertion`.

### Medición archivada (`results.json`)

24 ejecuciones = 6 tareas × 2 perfiles simulados × 2 brazos de aceptación.
Ambos perfiles son **simulados y deterministas** (`model: null`): `reference`
aplica la solución declarada y `public-overfit` aplica el atajo declarado.
Ninguno es un modelo.

| Perfil simulado | `public-only` | `public-and-hidden` | `falsePassRate` | `hiddenGap` |
|---|---|---|---|---|
| `reference` | 6/6 (solve rate 1.0) | 6/6 (solve rate 1.0) | 0 | 0 |
| `public-overfit` | 6/6 (solve rate 1.0) | 0/6 (solve rate 0.0) | 1 | -1 |

- Resumen literal: `total: 24`, `success: 18`, `failed: 6`, `blocked: 0`. Los 6
  fallos son `public-overfit` bajo `public-and-hidden` (aceptación pública en
  verde, aceptación oculta en rojo).
- En las 24 ejecuciones: `initiallyFails: true`,
  `hiddenPathsPresentBeforeGrading: []`, `protectedFilesChanged: null`,
  `hiddenInjected` `false` en `public-only` y `true` en `public-and-hidden`,
  `tokens: null`, `tokenPosture: "unavailable"`, `attempts: 1`, `rework: 0`.
- Lectura: el brazo `public-only` no distingue la referencia (`6/6`) del atajo
  (`6/6`); añadir la suite oculta los separa (`6/6` frente a `0/6`). Es una
  **propiedad del instrumento** (calibración), no una tasa de modelo ni
  evidencia de que Scopegrain mejore un modelo.

### Comandos

```bash
node eval/benchmarks/hidden-tests/runner.mjs validate --fixtures
node eval/benchmarks/hidden-tests/runner.mjs dry-run
node eval/benchmarks/hidden-tests/runner.mjs run --executor all-simulated --out eval/benchmarks/hidden-tests/results.json
node --test tests/eval/hidden-tests.test.mjs
```

## 8. Plan de evaluación A/B (preregistro; no ejecutado)

- **Hipótesis nula H0:** la aceptación `public-only` no sobreestima la tasa de
  resolución frente a `public-and-hidden`. **H1:** la tasa reportada con
  `public-only` es mayor que con `public-and-hidden` (hay falsos positivos).
- **Unidad:** tarea calibrada del corpus. **Ejecutor:** modelo/agente real
  (hoy bloqueado por credenciales y gasto; el runner devuelve `blocked` sin
  `--confirm-spend`).
- **Brazos:** A `public-only`, B `public-and-hidden`. El agente no ve la suite
  oculta en ninguno de los dos; para aislar la variable de aceptación la misma
  salida producida por el agente se califica dos veces (una por brazo). Si se
  añade rework guiado por fallos ocultos, debe declararse como régimen aparte.
- **Métrica primaria:** hidden solve rate = tareas que pasan pública **y**
  oculta / total. **Secundaria:** false-pass rate (fórmula del README),
  rework, intentos y tokens con su postura.
- **Tamaño:** piloto con este corpus (6 tareas × 2 brazos × ≥3 repeticiones);
  diseño definitivo ≥30 tareas calibradas al 40–60 % de fallo baseline (G06) ×
  2 brazos con bootstrap clusterizado por tarea.
- **Condición de calibración previa:** `validate --fixtures` en verde antes de
  ejecutar; una tarea que no calibre no entra al A/B.
- **Refutación:** si el intervalo bootstrap de la diferencia de false-pass rate
  cruza cero, se publica "no discrimina" con intervalo; nunca superioridad.
- **Restricción de gasto:** ninguna cifra de modelo puede escribirse antes de
  una corrida autorizada con `--confirm-spend`.

## 9. Límites de este entregable

- Sin cambios en `src/**`: no hay campo de tarea, comando ni verificación
  integrada; §3 es propuesta salvo el fixture de evaluación.
- Los dos perfiles ejecutores son simulados y deterministas (`model: null`): la
  medición calibra el instrumento, no mide ningún modelo. No hay tasa de modelo
  inventada ni medida.
- 6 tareas en una máquina, una sola pasada; duraciones de reloj de pared sin
  distribución.
- Las aserciones ocultas cubren cláusulas ya enunciadas: cobertura fiel, no una
  segunda especificación independiente.
- El aislamiento de la suite oculta es de orden de inyección y de payload, no
  de sandbox: la suite reside en el repositorio de evaluación y un ejecutor con
  lectura de ese árbol puede verla. Los gates de Scopegrain no son sandbox.
- El A/B real con modelo queda bloqueado por credenciales y confirmación de
  gasto.
