# Patrones de orquestación

Especifica objetivo, entradas, alcance, casos de aceptación y autoridad
para cada rol. Paraleliza solo trabajo independiente con entradas
resueltas y escrituras disjuntas. En el fan-in inspecciona los artefactos
reales, preserva el éxito parcial y reporta qué dependencias siguen
bloqueadas. Reanuda el trabajo válido antes de reintentarlo. La revisión
con contexto fresco necesita independencia real, no solo nombres distintos.

Catálogo de referencia de patrones de orquestación de agentes que este
harness endosa, más anti-patrones a evitar. Léelo antes de añadir un nuevo
comando que coordine múltiples personas, o antes de introducir una persona
que "envuelva" a otras existentes.

La regla que gobierna: **el usuario (o un comando) es el orquestador. Las
personas no invocan a otras personas.** Las skills/referencias son saltos
obligatorios dentro del flujo de trabajo de una persona.

---

## Patrones endosados

### 1. Invocación directa (sin orquestación)

Una persona, una perspectiva, un artefacto. El default y la opción más
barata.

```
user → code-reviewer → report → user
```

**Usar cuando:** el trabajo es una perspectiva sobre un artefacto y puedes
describirlo en una frase.

**Ejemplos:** "Revisa este PR" → un code reviewer. "Encuentra problemas de
seguridad en `auth.ts`" → un auditor de seguridad. "¿Qué pruebas faltan
para el flujo de checkout?" → un ingeniero de pruebas.

**Coste:** un round trip. La baseline con la que siempre deberías comparar
los patrones orquestados.

---

### 2. Comando de persona única

Un comando que envuelve una persona con las skills del proyecto. Ahorra al
usuario re-explicar el flujo de trabajo cada vez.

```
/audit review → five-axis code review → report
```

**Usar cuando:** la misma invocación de persona única ocurre repetidamente
con el mismo setup.

**Coste:** igual que la invocación directa. El comando es solo un prompt
guardado.

**Anti-señal:** si el cuerpo del comando es mayormente "decide qué persona
llamar", elimínalo y deja que el usuario llame a la persona directamente.

---

### 3. Fan-out paralelo con merge

Múltiples personas operan sobre la misma entrada concurrentemente, cada una
produciendo un informe independiente. Un paso de merge (en el contexto del
agente principal) las sintetiza en una única decisión.

```
                    ┌─→ code-reviewer    ─┐
ship → fan out  ───┼─→ security-auditor ─┤→ merge → go/no-go + rollback
                    └─→ test-engineer    ─┘
```

**Usar cuando:**
- Las sub-tareas son genuinamente independientes (sin estado mutable
  compartido, sin dependencia de orden)
- Cada sub-agente se beneficia de su propia ventana de contexto
- El paso de merge es lo bastante pequeño para quedarse en el contexto
  principal
- La latencia de reloj importa

**Coste:** N contextos de sub-agente en paralelo + un turno de merge. Mayor
que la invocación directa, pero más rápido en tiempo de reloj y produce
mejores informes porque cada sub-agente se mantiene enfocado en su única
perspectiva.

**Checklist de validación antes de adoptar este patrón:**
- [ ] ¿Puedo ejecutar todos los sub-agentes a la vez sin problemas de orden?
- [ ] ¿Produce cada persona un *tipo* distinto de hallazgo, no solo el
      mismo hallazgo desde un ángulo diferente?
- [ ] ¿Cabrá el paso de merge en el contexto restante del agente principal?
- [ ] ¿Es el tiempo de espera del usuario lo bastante largo para que el
      paralelismo se note realmente?

Si alguna respuesta es "no", vuelve a la invocación directa o a un comando
de persona única.

---

### 4. Pipeline secuencial como comandos dirigidos por el usuario

El usuario ejecuta comandos en un orden definido, transportando contexto
(o historial de commits) entre ellos. No hay agente orquestador — el
usuario ES el orquestador.

```
user runs:  spec  →  plan  →  task  →  task (bug)  →  review  →  ship
```

**Usar cuando:** el flujo de trabajo tiene dependencias (cada paso
necesita la salida del anterior) y el juicio humano entre pasos aporta
valor.

**Coste:** un contexto de sub-agente por paso. Gratis para la capa de
orquestación porque no hay agente orquestador.

**Por qué no automatizarlo:** un "orquestador de ciclo de vida" LLM
(a) perdería matices entre pasos porque tiene que resumir para el hand-off,
(b) se saltaría los checkpoints humanos que capturan trabajo en dirección
equivocada pronto, y (c) duplicaría el coste de tokens vía turnos de
paráfrasis.

---

### 5. Aislamiento de investigación (preservación de contexto)

Cuando una tarea requiere leer grandes cantidades de material que no
debería contaminar el contexto principal, lanza un sub-agente de
investigación que devuelva solo un digest.

```
main agent → research sub-agent (reads 50 files) → digest → main agent continues
```

**Usar cuando:**
- La sesión principal necesita mantenerse enfocada en una tarea posterior
- El resultado de la investigación es mucho más pequeño que la entrada que
  consume
- La calidad de la decisión se beneficia de que el agente principal tenga
  espacio para pensar después

**Ejemplos:** "Encuentra cada call site de esta API deprecated en el
monorepo", "Resume lo que dicen estos 30 decision records sobre caching."

**Coste:** un contexto de sub-agente aislado. Vale la pena siempre que la
alternativa sea cargar cientos de archivos en el contexto principal.

Si el host proporciona un subagente explore/search de solo lectura
incorporado, préferelo sobre definir una persona de investigación
personalizada; define una personalizada solo cuando necesites un system
prompt específico de dominio que el default no inferiría.

---

## Mapeo de capacidades del host

Este catálogo es agnóstico del harness, pero los hosts difieren en lo que
aplican:

| Capacidad | Implicación |
|---|---|
| Subagents | Patrón 3: el agente principal hace fan-out; los sub-agentes solo reportan de vuelta. La ejecución paralela requiere emitir las llamadas de spawn **en un solo turno** — los turnos secuenciales serializan. |
| Agentes estilo teammate ("teams") | Pares que se mensajean entre sí y comparten una lista de tareas. Correcto para trabajo adversarial/colaborativo; mayor coste. A menudo experimental. |
| Límites impuestos por la plataforma | Algunos hosts prohíben subagentes que lancen subagentes, o teams anidados — los anti-patrones B y D fallan entonces por construcción. No confíes en esto; mantén la regla igualmente. |
| Frontmatter por persona | Campos como `tools`, `model`, `disallowedTools`, `maxTurns` pueden honrarse solo en modo subagente — verifica el host. Si una persona depende de una skill o herramienta cargada, configúrala a nivel de sesión para que funcione en ambos modos. |
| Agentes de solo lectura incorporados | Muchos hosts traen agentes explore/plan/general-purpose. No los redefinas; apila personas especialistas encima. |
| Perillas de coste | Si el host permite selección de modelo por persona, modelos baratos para escaneos de cobertura y modelos fuertes para revisión de seguridad es una optimización legítima. |
| Enrutamiento declarativo | Una tabla de routing del proyecto (`.scopegrain/policy/agent-routing.json`) puede mapear prefijos de clave de tarea/plan o dominios de backlog a `agentRole` y `requiredCapabilities` base. Es un dato consumido cuando el orquestador construye un brief, no una persona router ni un mecanismo de ejecución. Gana la primera regla coincidente; sin coincidencias se conserva el rol declarado/default. |

### Ejemplo desarrollado: modo teammate para depuración de hipótesis en competencia

Usa teammates en lugar de fan-out cuando el valor proviene de que los
investigadores **se desafíen entre sí**, no de la cobertura paralela:

> *El checkout ocasionalmente se cuelga ~30 s antes de completar, más o
> menos una vez cada 50 sesiones, sin errores en los logs, empezó tras el
> release de la semana pasada.*

Causas plausibles mutuamente excluyentes: una carrera en el nuevo flujo de
confirmación, una comprobación de auth que cae a una llamada síncrona
lenta, un índice ausente que escala con el tamaño del carrito, un tercero
flaky reintentando en silencio.

| | Fan-out (subagentes) | Teammates |
|---|---|---|
| Los sub-agentes ven | El mismo diff, lentes distintas | Una lista de tareas compartida, los mensajes de los demás |
| Salida | Informes independientes → un merge | Debate adversarial → causa raíz por consenso |
| Correcto cuando | Quieres un veredicto sobre un artefacto conocido | Quieres *encontrar* el artefacto entre hipótesis |

Un fan-out es un veredicto; un team es una investigación. Se dispara
describiendo el síntoma, nombrando qué lentes de persona lanzar e
instruyéndoles a desafiar las teorías de los demás hasta que dos puedan
refutar las de los otros.

**No** reconstruyas esto como un comando que haga fan-out de subagentes —
los subagentes no pueden mensajearse entre sí, y perderías el debate
adversarial que hace funcionar al patrón. Documenta el prompt disparador
como un snippet en su lugar.

**Cuándo *no* usar teammates:** veredicto con destino a producción sobre un
diff conocido (fan-out), una perspectiva sobre un artefacto (invocación
directa), ciclo de vida secuencial (Patrón 4), investigación de mucha
lectura con un digest pequeño (Patrón 5).

---

## Vocabulario de topologías y ciclo de vida

Glosario breve que fija los términos para las topologías y los puntos de
ciclo de vida anteriores. Los nombres de topología se toman solo como
vocabulario (tarea 424, redacción de claude-flow/Ruflo; licencia por
verificar) — no se adopta ningún runtime ni memoria. El término canónico
prevalece en documentos y briefs nuevos; la columna «evitar» recoge
sinónimos que ya colisionan o insinúan un mecanismo que este repo no
tiene. El **estado** es literal: *implementado* nombra un mecanismo en
`src/` o una referencia normativa aquí; *host/experimental* lo provee
algún host, no el núcleo del harness; *no implementado* no debe
reclamarse.

### Topologías

| Término canónico | Definición (anclada a este repo) | Corresponde a | Estado; evitar |
|---|---|---|---|
| hierarchical (depth-1) (jerárquica, profundidad 1) | Un lead/comando despacha personas o subagentes que solo reportan de vuelta, y el merge queda en el contexto del lead — profundidad de orquestación como máximo 1. | Patrones 2–3; lo acota el anti-patrón D | Implementado como disciplina (`parallel-scope-guard`: profundidad de despacho ≤ 1), no como runtime. Evitar «jerarquía swarm» o «árbol de coordinadores» para routing multicapa — eso es el anti-patrón A/D. |
| fan-out with barrier (fan-out con barrera) | Lanes independientes con escrituras disjuntas corren en una misma oleada y el fan-in espera el resultado de cada miembro, inspecciona los artefactos reales y la wave gate decide antes de que empiece la siguiente oleada. | Patrón 3 + `references/parallel-scope-guard.md` (intersección de escrituras vacía) + `references/wave-gate.md` | Implementado procedimentalmente (fan-in del lead + wave gate sobre `derivedWaves`). Evitar «batch paralelo»/«corrida swarm» a secas cuando se exige la barrera, y evitar insinuar una primitiva de barrera en el harness. |
| pipeline | Pasos dependientes en un orden definido, cada uno consumiendo la salida del anterior, con el usuario transportando el contexto (o el historial de commits) entre pasos. | Patrón 4; modos `plan`/`task`/`run` del comando `pipeline` | Implementado como comandos dirigidos por el usuario. Evitar «pipeline automatizado» u «orquestador de ciclo de vida» como endosado — eso es el anti-patrón C. Evitar «chain» sin calificar: también nombra la cadena fallback de un model lane. |
| mesh (teammate mesh) | Pares que comparten una lista de tareas y se mensajean entre sí, desafiando las hipótesis ajenas hasta que sobrevive una causa de consenso. | Ejemplo desarrollado arriba (modo teammate del host); ningún patrón numerado | Solo host/experimental: el núcleo del harness no provee runtime de mensajería entre pares, y los subagentes no pueden mensajearse entre sí. Evitar «mesh» para el fan-out del Patrón 3 y evitar insinuar que existe una topología mesh del núcleo. |

Los Patrones 1–2 son los casos degenerados de profundidad 1 (sin fan-out,
sin barrera): invocación directa y comando de persona única. El
aislamiento de investigación (Patrón 5) es un despacho jerárquico de
profundidad 1 cuya carga útil es un digest.

### Términos fijos ya en uso

| Término canónico | Definición (anclada a este repo) | Evitar |
|---|---|---|
| wave (oleada) | El conjunto de tareas del plan en un nivel de Kahn (`derivedWaves` en `src/core/plans`), despachadas juntas solo cuando sus ámbitos de escritura predichos son disjuntos; las oleadas son secuenciales por construcción. | «Sprint»/«ronda» como sinónimos en los registros del plan; «batch» es solo prosa genérica. |
| lane — siempre calificar | (a) *write lane*: el ámbito de escritura predicho y disjunto de un miembro de la oleada (`parallel-scope-guard`). (b) *model lane*: el modelo/variante escalar o la cadena fallback ordenada resuelta por rol/nivel (`src/core/agent-routing.mjs`, tareas 359/360/397). La palabra a secas nombra ambos mecanismos. | «Lane» sin calificar en briefs y documentos nuevos — decir «write lane» o «model lane». |
| job | Una ejecución declarada de un comando dentro de un sandbox (`JobSpec`: comando, argv, cwd, env, timeout y cotas de captura) que termina en un `JobResult` terminal (`exited`/`timeout`/`spawn-error`). Vocabulario solo de una superficie del host o de un runner externo: el runner interno se retiró (tarea 760). | Llamar «job» a una tarea, una sesión de subagente o un worker — un job es una unidad de ejecución, no la unidad de tarea. |
| gate — siempre calificar | (a) *pre-action gate* (`task gate`): la decisión de máquina consultada antes de que corra una herramienta de clase edición —o, donde una superficie de host está cableada, de clase ejecución—: salida 0 permitir, 2 denegar, 3 require-gate, 1 error fail-closed; los hosts gate son devin/opencode/antigravity (`src/hosts/gate-proposal.mjs`). (b) *wave gate*: el contrato de cierre con paquete de evidencia en la frontera de la oleada (`references/wave-gate.md`). | «Gate» a secas para cualquier checkpoint o aprobación; nombrar qué gate, o es ambiguo. |
| risk hold | Una entrada persistida en la cola opt-in de riesgo de herramienta (tarea 370): al superar el `minRisk` declarado, medium/high queda held (preguntar) y critical se deniega, con TTL; la liberación exige una credencial de desk separada del token que levantó el hold — quien lo levanta nunca puede liberarlo. | «Hold»/«pausa»/«lock»/«block» genéricos e intercambiables. `STALL` es un estado del ciclo de vida, no un risk hold. |
| stencil | No es un término de este repo (sin ocurrencias en `src/` ni `resources/` en la auditoría de la tarea 424): no importarlo como sinónimo. | Usar «stencil» para los mecanismos reales más cercanos: una tarea *scaffold* que crea las fronteras de fichero antes de las lanes paralelas (`parallel-scope-guard`), o un perfil/plantilla de catálogo donde exista uno nombrado. |

### Puntos de lifecycle de hooks y primitivas del runner

| Punto canónico | Qué existe en este repo | Estado; evitar |
|---|---|---|
| pre-task | Antes del despacho: la comprobación de ámbito predicho/formación de oleada en PLAN (`parallel-scope-guard`) y los gates de metodología, más los hooks declarativos `before` de `policy/hooks.json` proyectados en el paquete (`hooksFor` en `src/core/workflows.mjs`). | La comprobación es un procedimiento del lead; los hooks `before` son datos asesores que el harness nunca ejecuta (`src/core/hooks-policy.mjs`). Evitar «un hook pre-task ejecuta…» para el núcleo. |
| post-task | Hooks declarativos `after` (misma proyección asesora, nunca ejecutados por el harness); la vía real de cierre es comandos de contrato por tarea y revisión fresca, y luego el cierre/STALL del lead. Un runner externo puede añadir la política de verificador independiente sobre el resultado terminal del job y los artefactos observados (`references/verifier-policy.md`). | El verificador es evaluación, no un callback de hook. Evitar «hook post-task» para cualquier ejecución del núcleo. |
| pre-tool / pre-action | Dos mecanismos distintos: (1) `preAction`, la capa ejecutable acotada de `hooks-policy` — condiciones `when` cerradas sobre metadatos de la tarea (`action`, `stateIn`, `scopeOverlapIn`, `dataClassificationIn`, `budgetExhausted`, …) mapeadas a `block`/`require-gate`/`record`, nunca argv ni scripts; (2) el puente host de `task gate` consultado *antes* de que corra una herramienta de clase edición —o, donde está cableado, de clase ejecución— en los hosts gate. | Confundir `preAction` con el hook declarativo genérico `before`. `task gate` cubre herramientas de clase edición y, donde una superficie de host está cableada, de clase ejecución — no intercepta red, llamadas MCP ni UI del host. |
| post-tool | No existe ningún hook post-tool ejecutable en el núcleo (sin contraparte `postAction` en `src/` en la auditoría de la tarea 424). Los registros posteriores a la ejecución más cercanos son el log de decisiones gate de los resultados de `task gate` y, para un runner externo, la política de verificador sobre el resultado del job (`references/verifier-policy.md`) — ninguno es un callback post-tool. | Reclamar que hooks post-tool se disparan en el harness. Marcar el término como ajeno/experimental cuando un vocabulario externo lo use. |

El vocabulario de job y de barrera pertenece a una superficie del host o a
un runner externo, no a este harness: el runner interno se retiró (tarea
760) y no queda ninguna primitiva de ejecución de procesos en `src/`. Cuando
una responsabilidad ejecuta un comando lo hace a través del host o bajo el
contrato de runner externo (`references/external-runner-contract.md`); este
harness registra y evalúa, no ejecuta el job. Ese ciclo es por job: no
contiene ningún concepto de oleada, lane o barrera; esos quedan como
vocabulario del lead y la wave gate, arriba.

---

## Responsabilidades de patrulla y mantenimiento continuo (responsabilidades nombrables, no personas)

Metáfora tomada solo como vocabulario (tarea 423, redacción de Gas Town;
licencia por verificar) — no se adopta ningún runtime ni se copia texto.
Son *responsabilidades nombrables del patrón*, no personas del catálogo:
una responsabilidad de patrulla no invoca a otra persona (anti-patrón B)
ni profundiza la orquestación más allá de la hierarchical (depth-1) — el
lead/runner externo es dueño de la activación, el merge y la decisión; la
responsabilidad solo inspecciona e informa dentro de una iteración
declarada y después se detiene. El mapeo siguiente ancla cada
responsabilidad a mecanismos ya existentes en este repo y usa el
vocabulario calificado de arriba sin redefinirlo.

| Responsabilidad | Qué vigila | Señal de entrada | Actor actual | Sin aprobación nueva (solo lectura / informe) | Requiere pre-action gate calificado / decisión del propietario | Se detiene cuando |
|---|---|---|---|---|---|---|
| Inspector de trabajo parado (inspecciona trabajo detenido/atascado) | Miembros en `ACT` sin progreso registrado; los umbrales stall/timeout declarados de la ejecución; checks `worker_stuck` / `meaningful_progress` = fail sobre el resultado terminal del job cuando lo aporta un runner externo | Iteración del runner o tick declarado del host; carga de contexto; una decisión registrada del verificador (`STEER`/`RETRY`/`STOP`/`ESCALATE`) consumida por el lead — evaluación, nunca un callback (`references/verifier-policy.md`) | El lead en el fan-in; el runner externo por iteración. La política dispone; el verificador fresco solo propone checks tipados | Releer el registro vivo e informar un stall *sospechoso* con punteros de evidencia; nunca reintentar en silencio | Todo steering, reintento o reanudación permanece dentro del alcance `ACT` registrado y de la cota de intentos/`maxTurns`; `ESCALATE` (`needs_human` high) solo lo avanza el human gate; `STOP` no avanza nada; un miembro atascado va a `STALL` + decisión Gate V del propietario (`prompts/decision-request.md`) antes de cualquier reanudación | Intentos agotados → `STOP`; dispara el umbral de stall → `STALL`; `hooks halt` activo; el miembro llega a un estado terminal |
| Barredor de huérfanos y divergencias («limpiar» = informar, nunca auto-limpiar) | Claims expirados tras su TTL sin progreso; trabajo sin commitear en el alcance de un claim sin RESULT/checkpoint; sesiones huérfanas; divergencia de checkpoint; entradas held/denied de risk hold y su TTL; hallazgos `doctor` / `journal verify` registrados como evidencia de integridad de la oleada (`references/wave-gate.md`) | Cada carga de contexto (inicio de sesión, lectura de `plan run`, inicio del runner) antes de cualquier despacho; también un tick declarado del host | El lead/runner en la carga. `doctor` es insumo de evidencia de salud, no un limpiador | Listar cada hallazgo como *sospechoso*; pausar la reanudación mientras haya hallazgos sin resolver | La resolución es solo por el ciclo de vida normal (transición explícita o nota con evidencia), más decisión del propietario siempre que pueda haber trabajo genuinamente en curso. Nunca libera un claim, commitea, stash, descarta ni reintenta (contrato del runner externo, barrido de huérfanos). Un risk hold solo se libera con una credencial de desk separada del token que lo levantó — quien lo levanta nunca libera el suyo; critical permanece denegado | Termina la iteración de carga/tick; los hallazgos sin resolver mantienen la reanudación pausada hasta registrar la decisión del propietario anterior |
| Rotador de contexto (rotar = handoff acotado, nunca autoridad nueva) | Fronteras de sesión (sesión, agente o máquina nueva); revisiones de checkpoint en fronteras de tarea/oleada; el predicado de descarte sobre contadores registrados (umbral de stall; misma firma de fallo ≥ 2 sin evidencia nueva; fallo material de la validación al recibir) | Frontera de handoff; checkpoint de tarea/oleada; el predicado de descarte dispara sobre contadores registrados, no sobre memoria recordada | El lead/runner remitente prepara el handoff; el receptor fresco lo valida contra el registro vivo (`references/fresh-judge.md`). Ambos contextos son declarados, no autenticados | Preparar el handoff acotado (4096 bytes UTF-8 por defecto, `none` explícito, afirmaciones sin puntero etiquetadas `unverified`, sin secretos en claro, sin volcados crudos, sin estado volátil como hecho); descartar solo el contexto, nunca el ledger, sustituido por una nota compacta de fallo | Reanudar solo con `pass` / `pass-with-downgrades` registrados; `stale` / `oversize` / `secret-present` se reemiten, nunca se aceptan; un límite de tamaño más laxo exige decisión registrada del propietario; una tarea en `STALL` solo se reanuda por la ruta `blocked` (decisión Gate V registrada como evidencia) | El resultado de la validación queda registrado como evidencia/nota en la tarea, o se pide reemisión — la rotación termina ahí, sin reanudación silenciosa |

Límites universales — atan a cada responsabilidad anterior y son justo lo
contrario de una ejecución autónoma sin pre-action gate calificado:

- **Una responsabilidad no es un job y no concede ejecución.** Si una
  responsabilidad ejecuta un comando, es un job acotado que aporta una
  superficie del host o un runner externo; cuando una política de
  verificador independiente evalúa su resultado terminal
  (`references/verifier-policy.md`), eso es evaluación, no un callback
  post-task/pre-action. El verificador nunca emite FINISH — su mejor
  resultado es `PROPOSE_REVIEW`; la aceptación, el merge y la publicación
  siguen siendo decisiones del lead/propietario fuera de la
  responsabilidad. Igualmente, una responsabilidad nunca se concede a sí
  misma `ACT`, ampliación de alcance, una revisión fresca, una waiver de
  la wave gate ni un commit (commitea el lead).
- **Pre-action gate y wave gate calificados, nunca aprobación a secas.**
  Todo paso que toca estado pasa por el pre-action gate (`task gate`;
  herramientas de clase edición en hosts devin/opencode/antigravity y,
  donde está cableado, de clase ejecución) donde el host lo invoque, y
  por la wave gate en la frontera de la
  oleada: paquete de evidencia con estados tipados (`not-exercised`
  nunca cuenta como pass), como máximo dos reintentos con feedback, al
  tercer fallo → `STALL`; una waiver es una decisión explícita y
  registrada del propietario, nunca auto-concedida.
- **Toda activación está acotada por datos declarados.** La ejecución
  declara propietario, `FAIL_MODE`, umbrales stall/timeout,
  intentos/`maxTurns` y la comprobación de `hooks halt`. Sin cota de
  repetición declarada, una responsabilidad corre una sola vez, on-demand
  (carga de contexto, tick, frontera de oleada) y se detiene — no hay
  bucle de patrulla sin cota ni scheduler del harness; el host es dueño
  de la programación y un tick del harness sería una propuesta declarada,
  no maquinaria (véase el mapeo sugerido de schedulers del contrato del
  runner externo).
- **Sin auto-aprobación ni auto-liberación.** El ejecutor nunca declara
  cumplido su propio objetivo de sesión; quien levanta un risk hold nunca
  lo libera; una responsabilidad de patrulla nunca libera sus propios
  hallazgos, revisa su propio barrido ni se auto-concede una waiver por
  su evidencia ausente.
  Los informes viajan como `suspect`/`unverified` hasta que decida el
  pre-action gate calificado, el verificador o el propietario — igual que
  para cualquier otro job.

---

## Anti-patrones

### A. Persona router ("meta-orquestador")

Una persona cuyo trabajo es decidir a qué otra persona llamar.

```
/work → router-persona → "this needs a review" → code-reviewer → router (paraphrases) → user
```

**Por qué falla:**
- Capa de routing pura sin valor de dominio
- Añade dos saltos de paráfrasis → pérdida de información + ~2× coste de tokens
- El usuario ya sabía que quería una revisión; podría haberla invocado
  directamente
- Replica el trabajo que los comandos y el mapeo de intención ya hacen

**En su lugar:** añade o refina comandos; documenta el mapeo intención →
comando en las instrucciones de agente del proyecto.

### B. Persona que llama a otra persona

Un `code-reviewer` que internamente invoca a un `security-auditor` cuando
ve código de auth.

**Por qué falla:**
- Las personas fueron diseñadas para producir una sola perspectiva;
  encadenarlas frustra eso
- El resumen que el llamador pasa pierde contexto que el llamado necesita
- Los modos de fallo se multiplican (¿qué formato de salida gana? ¿qué
  reglas aplican?)
- Oculta el coste al usuario

**En su lugar:** la persona llamadora *recomienda* una auditoría de
seguimiento en su informe. El usuario o un comando ejecuta la segunda
pasada.

### C. Orquestador secuencial que parafrasea

Un agente que ejecuta spec → plan → task → … en nombre del usuario.

**Por qué falla:**
- Pierde los checkpoints humanos que capturan trabajo en dirección errónea
- Cada hand-off resume contexto — deriva acumulada a lo largo de un
  pipeline largo
- Duplica el coste de tokens: turno de orquestador + turno de sub-agente
  por paso
- Elimina la agencia del usuario exactamente donde el juicio más importa

**En su lugar:** mantén al usuario como orquestador; documenta la secuencia
recomendada y deja que los usuarios la invoquen.

### D. Árboles profundos de personas

Un comando ship que llama a un coordinador pre-ship que llama a un
coordinador de calidad que llama al revisor real.

**Por qué falla:**
- Cada capa añade latencia y tokens sin valor de decisión
- La depuración se convierte en una investigación multi-nivel
- Las personas hoja pierden contexto en múltiples pasos de resumen

**En su lugar:** mantén la profundidad de orquestación en 1 como máximo
(comando → personas); el merge ocurre en el agente principal.

---

## Flujo de decisión

```
Is the work one perspective on one artifact?
├── Yes → Direct invocation. Stop.
└── No  → Will the same composition repeat?
         ├── No  → Direct invocation, ad hoc. Stop.
         └── Yes → Are sub-tasks independent?
                  ├── No  → Sequential user-driven commands (Pattern 4).
                  └── Yes → Parallel fan-out with merge (Pattern 3).
                           Validate against the checklist above.
                           If any check fails → single-persona command (Pattern 2).
```

## Cuándo añadir un patrón nuevo a este catálogo

Añade una entrada nueva solo después de:

1. Haber usado el patrón al menos dos veces en trabajo real
2. Poder nombrar un artefacto concreto en este repo que lo demuestre
3. Poder explicar por qué un patrón existente no habría funcionado
4. Poder describir su sombra anti-patrón (lo que la gente construirá por
   error en su lugar)

Las entradas de catálogo prematuras se convierten en documentación
aspiracional que nadie sigue.

<!-- Cross-references: → see ship-runbook.md, skills-engineering.md, task-domain.md -->
