# Contrato de runner externo (v2)

El plugin legacy `opencode-loop` incrustaba el driver del plan: reinyectaba
el prompt de iteración por tarea hasta que la campaña terminaba. Scopegrain
no tiene un bucle embebido — la continuidad de ejecución es una
**responsabilidad del host**. Este documento es el protocolo canónico que un
scheduler externo debe honrar para ejecutar un plan de forma reanudable sin
ningún bucle dentro del harness. La versión 2 sustituye al texto v1 de este
documento (y al contrato de runner cerrado cuyos efectos ya reflejaba)
manteniendo sus reglas de bucle, checkpoint y estados terminales.

Cualquier scheduler que satisfaga este contrato funciona: una sesión
programada de Devin, un job cron, un trigger de CI, un turno de chat - el
mecanismo es elección del host. El contrato es deliberadamente agnóstico al
scheduler. El harness **no tiene scheduler propio y nunca despacha**: los
umbrales, barridos y checkpoints siguientes son datos y disciplina declarados
que consumen el runner/host, no maquinaria que ejecute el harness.

Scopegrain entrega el tick determinista del driver como verbo CLI,
`scopegrain plan continue KEY`: retoma desde el checkpoint de run-state,
devuelve la siguiente decisión de iteración y respeta `hooks halt`,
presupuestos declarados y por defecto, fail modes de miembro y esperas de
Gate V/aprobación. El host sigue siendo dueño del reloj - invocar el verbo
cada turno (con `--apply` para registrar el tick) mientras devuelva
`decision:"continue"` es el bucle; el harness nunca despacha por sí solo.

Secuencia de implementación declarada: el spike del backend ejecutor
(tarea 367), este contrato v2 (tarea 356), el verificador independiente con
política determinista (tarea 369) y el CLI de worktrees (tarea 357) van
**antes** del runner en primer plano que implementa esta cadena (tarea 368).
La secuencia se declara aquí y en las notas de la tarea 368 porque el
`dependsOn` de una tarea no es actualizable por meta; el harness no impone
el orden mecánicamente.

## El bucle del runner

Una iteración = un turno del scheduler del host. Repetir hasta una condición
terminal (§Estados terminales).

```
context load                 → barrido de huérfanos bajo demanda (§Barrido de huérfanos)
      ↓ limpio o confirmado
plan next KEY                → miembros listos (consciente del triage)
      ↓ elegir una tarea lista
claim                        → transición atómica de tarea PLAN→ACT (CAS
                               sobre --revision); una tarea reclamada no
                               puede ser iniciada dos veces por un segundo
                               runner
      ↓
brief                        → ensamblar el paquete del miembro según
                               prompts/plan-execution.md Parte B
                               (los diez bloques obligatorios)
      ↓ ejecutar la tarea
job report state             → mapeado a una transición del ciclo de vida
                               (§Estados de informe); el bloque RESULT y
                               esa transición se registran como evidencia
      ↓
checkpoint                   → checkpoint versionado añadido en la
                               frontera de la tarea (y en cada frontera
                               de ola en modo paralelo)
      ↓ repetir
```

`plan next` es consciente del triage: los miembros triados
`defer|skip|blocked` reportan `triaged`, no `ready` — un runner nunca los
despacha.

## Estados de informe → transiciones del ciclo de vida

Cada ejecución de un job/miembro informa exactamente un estado por iteración.
El runner lo mapea —y solo él— al ciclo de vida; un informe nunca se salta
una puerta, y un informe obsoleto (revisión por detrás del registro actual)
lo rechaza el reclamo CAS/la revisión del registro y se relee, nunca se
aplica a ciegas.

| Estado de informe | Efecto en el ciclo de vida |
|---|---|
| `working` | Sin transición. La tarea permanece en `ACT`; el informe es solo evidencia de progreso (contadores de pasos/tokens, punteros de evidencia) que alimenta los umbrales stall/timeout siguientes. |
| `blocked` | Transición a `STALL` y detención de ese miembro: pedir al propietario una decisión (Gate V según `prompts/decision-request`) y registrar la decisión como evidencia antes de cualquier reanudación. Un miembro bloqueado nunca se reintenta en silencio. |
| `needs_review` | Transición a `REVIEW` con un revisor de contexto fresco. La evidencia de verificación ya debe estar registrada; si no lo está, el runner devuelve primero el miembro a `VERIFY` — la revisión nunca acepta trabajo basándose solo en una afirmación de finalización. |
| `completed` | Transición a `VERIFY` con el bloque RESULT como evidencia. La finalización es una afirmación que hay que comprobar, no un cierre: `EVALUATE`/`REVIEW`/`ACCEPT`/`CLOSE` siguen dependiendo de las puertas, como siempre. |

Un estado de informe no reconocido es evidencia mal formada, no una
transición adivinable: tratar al miembro como `blocked` (detenerlo, `STALL`,
decisión del propietario) en lugar de avanzarlo en cualquier dirección.

## Umbrales stall/timeout declarados

Los umbrales los declara el propietario/la ejecución por ejecución y los
consume el runner/host; el harness no mide el tiempo de pared ni el uso
nativo de tokens (los presupuestos de operaciones registradas contabilizan
operaciones registradas únicamente — véase §Fronteras de honestidad).
Valores por defecto declarados cuando una ejecución no declara ninguno:

| Umbral | Valor por defecto declarado | Significado |
|---|---|---|
| Stall | 300 s sin progreso, refinado por `minSteps`/`minTokens` declarados | Un informe cuenta como progreso solo si el contador de pasos o de tokens avanzó más allá del suelo `minSteps`/`minTokens` declarado de la ejecución desde el último informe/checkpoint. Cruzar la ventana sin cumplir ninguno de los dos suelos marca un stall sospechoso → el miembro sigue la ruta `blocked` (`STALL` + decisión del propietario); el runner no lo mantiene en bucle en silencio. |
| Timeout | 30 min por intento de miembro | La expiración detiene ese intento, registra la evidencia de timeout en la tarea y sigue el `FAIL_MODE` de la ejecución para ese miembro (`stop`/`skip`); un timeout nunca se registra como `completed`. |

Estos umbrales de tiempo/progreso complementan —no sustituyen— la regla de
stall basada en resultados (las iteraciones fallidas consecutivas sobre el
mismo miembro alcanzan el umbral de stall, §Estados terminales). Declarar
valores distintos es una decisión de la ejecución/propietario registrada
con la ejecución, no una edición del harness.

## Barrido de huérfanos (bajo demanda, sin demonio)

Cada carga de contexto —inicio de sesión, lectura de `plan run`, inicio del
runner— ejecuta este barrido **antes** de cualquier despacho. No hay demonio
residente ni reconciliador en segundo plano: el barrido existe porque un
host invocó una carga, y es de solo lectura por defecto.

Hallazgos (cada uno informado como *sospechoso*, nunca auto-resuelto):

- **Reclamos expirados**: tareas en `ACT` bajo un reclamo/lease cuyo TTL
  declarado ya pasó sin evidencia de progreso registrada desde el reclamo.
- **Trabajo sin commitear**: rutas sucias del árbol de trabajo dentro del
  alcance de una tarea reclamada sin un RESULT/checkpoint registrado y acorde.
- **Sesiones huérfanas**: registros de sesión que apuntan a una tarea sin
  progreso registrado desde entonces.
- **Divergencia de checkpoints**: los miembros cerrados/restantes del
  último checkpoint no coinciden con los registros actuales de las tareas.

El barrido nunca libera un reclamo, commitea, hace stash, descarta ni
reintenta nada. La resolución ocurre solo mediante el ciclo de vida normal
(transición explícita o nota con evidencia), más una decisión del propietario
siempre que un trabajo pueda estar genuinamente en curso. Los hallazgos sin
resolver pausan la reanudación (§Checkpoints y reanudación).

## Checkpoints y reanudación

`plan run KEY` (dry-run) y `planRunState` exponen la misma vista de
reanudación: miembros cerrados, miembros restantes, siguiente ola, porcentaje
de finalización y `completedSinceLastCheckpoint` respecto al último checkpoint
persistido. `plan run KEY --apply` persiste registros de checkpoint acotados
bajo un bloqueo verificado — esos registros SON el estado reanudable. Un
scheduler nuevo los lee en lugar de reconstruir el progreso.

Disciplina (v2):

- **Ledger append-only**: el journal, el worklog y el historial de la tarea
  son append-only. Los reclamos, los mapeos de estados de informe, los
  hallazgos del barrido, las confirmaciones de checkpoint y las decisiones
  del propietario llegan como entradas nuevas; las correcciones son entradas
  nuevas que los sustituyen por referencia. Los runners nunca reescriben ni
  borran entradas del ledger.
- **Checkpoints versionados en las fronteras**: un checkpoint se añade en
  cada frontera de tarea y en cada frontera de ola (modo paralelo), no solo
  al final de una ejecución. Cada entrada lleva su `schemaVersion` más las
  revisiones de tarea que resume, de modo que un checkpoint obsoleto o
  sustituido sea detectable en lugar de confiarse en silencio. La retención
  se mantiene acotada (últimas entradas de `MAX_PLAN_RUN_CHECKPOINTS`).
- **La reanudación se pausa para confirmar**: al reanudar, el runner presenta
  el resumen del checkpoint, los hallazgos del barrido y cualquier
  divergencia, y después se pausa para la confirmación del operador/
  propietario antes de reclamar el siguiente miembro. La confirmación se
  registra en el ledger. Un checkpoint con un `schemaVersion` desconocido,
  huérfanos sin resolver o divergencias no se reanuda automáticamente: se
  pausa para una decisión del propietario, como un miembro `blocked`.

## Handoff de sesión (resumen portable entre sesiones, agentes o máquinas)

Un checkpoint (§Checkpoints y reanudación) es estado reanudable dentro de
los registros del harness. Un handoff es la contraparte portable para
cuando la continuidad cruza una frontera que un checkpoint por sí solo no
puede cubrir: una sesión nueva, un agente/contexto distinto o una máquina
distinta se hace cargo de la misma tarea. El registro vivo de la tarea o
del plan sigue siendo la autoridad — el handoff es un resumen acotado y
comprobable que se entrega *junto* a ese registro, nunca una transcripción
ni un sustituto de su evidencia.

### Qué contiene un handoff válido

Cada campo requerido debe estar presente; declarar `none` explícitamente
en lugar de omitir un campo.

| Campo | Contenido requerido |
|---|---|
| Identidad y revisión | Id/slug de la tarea, estado del ciclo de vida, revisión actual del registro (y revisión de checkpoint resumida, si la hay), contexto del remitente declarado. |
| Objetivo | La meta en una línea más alcance y exclusiones, enlazados al registro — nunca ampliados por el remitente. |
| Hecho verificado | Cada afirmación completada con su puntero de evidencia (una entrada de `verification.checks[]`, un veredicto de revisión, un commit asentado). Una afirmación sin puntero se etiqueta `unverified`, no hecha. |
| Artefactos y rutas tocadas | Rutas cambiadas o producidas, artefactos enlazados y referencias de rama/worktree/commit cuando estén registradas; `none` cuando no las hay. Solo rutas relativas al proyecto. |
| Decisiones y su evidencia | Cada decisión relevante con su contexto decisor (declarado, no autenticado) y su referencia de registro/evidencia — decisión del propietario, resultado de puerta o nota del ledger. |
| Último RESULT | El sobre RESULT más reciente (STATUS / SUMMARY / ARTIFACTS / VERIFICATION / NEXT), en línea o por referencia al registro. |
| Bloqueos abiertos | Cada bloqueo con su motivo y la decisión pendiente — p. ej. una tarea en `STALL`, por qué se atascó y la pregunta Gate V en espera del propietario. Un stall silencioso no es un handoff válido. |
| Baseline de fallos conocida | Fallos preexistentes declarados antes o en el handoff (check o `file:line`), para que el receptor no los reabra como fallos nuevos. Lo que falle tras el handoff es nuevo hasta contrastarlo con esta baseline. |
| Siguiente paso verificable | Exactamente una acción siguiente: ruta más comando/check más resultado esperado, y cualquier permiso o decisión del propietario que aún necesite. «Seguir trabajando» no es un siguiente paso. |

Límite de tamaño (declarado, testeable): por defecto todo el handoff debe
caber en **4096 bytes (UTF-8)**; una ejecución puede declarar un límite más
estricto, y uno más laxo solo como decisión del propietario registrada. El
ejemplo siguiente está dentro de ese límite:

```text
HANDOFF task=<slug-o-id> rev=<N> state=<STATE> sender=<contexto-declarado>
objetivo: <una línea>; alcance: <rutas>; exclusiones: <rutas o none>
hecho-verificado: <afirmación -> puntero-evidencia>; <afirmación -> none (unverified)>
artefactos: <rutas o none>; commit: <sha o pending-lead>
decisiones: <decisión -> ref-registro (por contexto-declarado)> o none
ultimo-result: STATUS=<...> SUMMARY=<...> NEXT=<...>
bloqueos: <STALL task=<slug> - motivo; decisión pendiente: <pregunta>> o none
baseline: <fallo preexistente check/file:line> o none declared
siguiente: <ruta + comando/check>; espera <resultado>; necesita: <decisión-propietario o none>
checkpoint: <revisión resumida o none>; repo: <raíz relativa al proyecto>
```

### Qué nunca viaja

- **Secretos en claro.** Los valores de credenciales, tokens, claves o
  secretos de entorno nunca viajan. Nombrar solo la fuente aprobada (p. ej.
  «usa la entrada X del almacén de credenciales del propietario»), nunca el
  valor. Un handoff con un secreto en claro se rechaza y se reemite
  redactado; el secreto no se propaga al contexto nuevo.
- **Outputs crudos y transcripciones.** Los volcados crudos de
  stdout/stderr, logs completos, transcripciones de herramientas y la
  conversación previa nunca viajan. Viajan los punteros: el comando literal
  más su referencia de evidencia registrada. El sobre RESULT que resume un
  output viaja; el output crudo no.
- **Contexto contaminado.** La narrativa de una sesión con fallos repetidos
  — hipótesis superadas, instrucciones inferidas del bucle, lore de «lo
  que probamos» presentado como hecho — nunca viaja. La sustituye la nota
  compacta de fallo de la regla de descarte siguiente.
- **Estado volátil presentado como hecho.** Pids vivos, puertos en uso,
  handles de sesión, temporizadores, rutas absolutas de la máquina del
  remitente y afirmaciones como «el servidor está corriendo» no son estado
  registrado. Omitirlos, o etiquetarlos `volatile - recheck live:` junto
  al comando que los recomprueba; el receptor debe recomprobarlos, nunca
  heredarlos como hecho.
- **Autoinforme como prueba.** La afirmación del remitente de que los
  checks pasan, sin puntero de evidencia, viaja solo como afirmación
  `unverified` (misma regla que la evidencia acotada de
  `references/fresh-judge`).

### Validación al recibir

El receptor valida el handoff **contra el registro vivo, no contra el
relato del remitente** — la misma primitiva que declara
`references/fresh-judge` (la narrativa del autor es una afirmación;
contrastarla puntualmente contra el propio artefacto) y que aplica
`references/wave-gate` (se inspecciona el diff completo, no el
autoinforme; la baseline se declara, no se reabre):

1. **Releer el registro vivo.** Identidad, revisión, estado y alcance deben
   coincidir; las rutas tocadas deben coincidir con el árbol de trabajo/diff;
   los artefactos deben existir; los bloqueos deben seguir abiertos; la
   baseline debe seguir siendo la declarada. Toda divergencia convierte el
   handoff en `stale` o en conflicto: pausar según la disciplina de
   reanudación (§Checkpoints y reanudación) y escalar al lead/propietario —
   nunca mezclar dos relatos en silencio.
2. **Contrastar puntualmente lo verificado como hecho.** Cada afirmación se
   comprueba contra su puntero; un puntero ausente o muerto degrada la
   afirmación a pendiente/`unverified` en el registro de continuación del
   receptor.
3. **Comprobar los límites.** Tamaño codificado ≤ el límite declarado; sin
   secreto en claro; sin volcado crudo; elementos volátiles etiquetados y
   recomprobados en vivo; rutas relativas al proyecto y resolubles desde la
   raíz del receptor (una máquina distinta las mapea, no hereda el sistema
   de ficheros del remitente).
4. **Registrar el resultado antes de reanudar.** Añadir el resultado de la
   validación — `pass`, `pass-with-downgrades`, `stale`, `oversize`,
   `secret-present` o `unsupported-claims` — como evidencia/nota en la
   tarea. Reanudar solo con `pass` o con `pass-with-downgrades` registrado;
   `stale`/`oversize`/`secret-present` se reemiten, nunca se aceptan en
   silencio.

La validación no crea autoridad: los contextos del remitente y del receptor
son declarados, no autenticados, y un receptor fresco sigue necesitando la
autorización y el alcance propios del registro para su `ACT`
(`references/fresh-judge` §Limits).

### Regla de descarte y reapertura (testeable)

Descartar una sesión descarta su **contexto**, nunca el ledger: los
registros de tarea, los checkpoints y la evidencia registrada permanecen
append-only e intactos.

Descartar la sesión y abrir una fresca cuando se cumpla cualquiera de
estas condiciones:

- **Dispara el umbral de stall** — las iteraciones fallidas consecutivas
  sobre el mismo miembro alcanzan el umbral de stall declarado de la
  ejecución (§Umbrales stall/timeout declarados, §Estados terminales).
- **El mismo fallo se repite sin evidencia nueva** — el mismo paso/comando
  falla al menos dos veces consecutivas con la misma firma de error y sin
  evidencia registrada nueva ni hipótesis cambiada entre intentos.
- **La validación al recibir falla de forma material** — divergencia
  registro/handoff, artefactos ausentes o contaminación con secreto en
  claro/volcado crudo que no pueda degradarse con seguridad.

El test del runner/host es un predicado sobre contadores registrados, no
sobre memoria recordada:

```
descartar  iff  fallosConsecutivos(mismoMiembro) >= umbralStallDeclarado
            OR  (intentosMismaFirma >= 2 AND evidenciaNuevaDesdeUltimoIntento == false)
            OR  validacionRecibo in {stale, secret-present} sin resolver por reemisión
```

Al descartar, la sesión fresca no recibe **transcripción, outputs crudos
ni hipótesis contaminadas** — solo enlaces al registro vivo más una nota
compacta de fallo que sustituye al contexto descartado, con el mismo
límite de tamaño: objetivo; último estado verificado (con punteros de
evidencia); firma del fallo (paso/comando, puntero al resumen del error,
número de intentos); hipótesis descartadas, una línea cada una; bloqueo
abierto o decisión del propietario necesaria; baseline de fallos conocida;
siguiente paso verificable. Si la tarea está en `STALL`, la sesión fresca
no la reanuda en silencio: se aplica primero la ruta `blocked` (decisión
Gate V del propietario registrada como evidencia).

## Responsabilidades de patrulla en el bucle del runner (responsabilidades nombrables, tarea 423)

El mapeo canónico responsabilidad → actor actual está en la sección de
responsabilidades de patrulla de `references/orchestration-patterns.md`
(inspector de trabajo parado, barredor de huérfanos y divergencias,
rotador de contexto). Esta sección solo ata cómo un runner/host activa y
detiene esas responsabilidades. No crea scheduler, demonio ni persona:
el harness sigue sin despachar nunca, y una responsabilidad es una
responsabilidad dentro de una iteración del runner, no un job ni una
ejecución autónoma.

Orden de activación dentro de una iteración (antes de cualquier despacho):

1. **Carga de contexto** — barrido de huérfanos y divergencias (§Barrido de huérfanos):
   solo lectura, hallazgos informados como *sospechosos*, nunca
   auto-resueltos.
2. **Lectura de trabajo parado** — miembros contra los umbrales
   stall/timeout declarados de la ejecución (§Umbrales stall/timeout
   declarados), más las últimas decisiones registradas del verificador
   sobre `JobResult`s terminales
   (`references/verifier-policy.md`: `STEER`/`RETRY`/`STOP`/`ESCALATE`
   son evaluaciones consumidas, nunca callbacks; `ESCALATE` solo lo
   avanza el human gate, `STOP` no avanza nada).
3. **Frontera de oleada** — checkpoint añadido y paquete de evidencia de
   la wave gate ensamblado (`references/wave-gate.md`: `doctor` y
   `journal verify` registrados o `not-exercised` con motivo; como
   máximo dos reintentos con feedback, al tercer fallo → `STALL`).
4. **Frontera de sesión** — rotación por handoff y el predicado de
   descarte y reapertura (§Handoff de sesión), solo sobre contadores
   registrados.

Tick mínimo declarado (propuesta, no un scheduler nuevo): un mecanismo
del host del mapeo sugerido de schedulers (turno de chat, sesión
programada/tick de cron, trigger de CI) más, registrados con la
ejecución, el propietario, la cadencia, `FAIL_MODE`, los umbrales
stall/timeout, una cota de intentos y una comprobación de `hooks halt`
en cada iteración. Sin cota de repetición declarada, la patrulla corre
una sola vez on-demand — en una carga de contexto, en un tick que el
host ya tenía, o en un checkpoint de frontera de oleada — y se detiene.
El harness almacena y evalúa esos valores declarados; el host es dueño
del reloj.

Límites de autonomía (atan a cada activación de patrulla):

- Un runner PUEDE, dentro de la autorización de ejecución/tarea ya
  registrada: leer registros, correr el barrido, informar stalls y
  divergencias sospechosos, presentar el resumen del checkpoint para
  confirmación, preparar un handoff acotado y consumir una decisión
  `STEER`/`RETRY` como siguiente paso acotado dentro del alcance `ACT`
  del miembro y su cota de intentos.
- Un runner NUNCA DEBE, desde una responsabilidad de patrulla: liberar
  un claim o un risk hold (un risk hold solo se libera con una credencial
  de desk separada del token que lo levantó — nunca la propia);
  commitear, stash, descartar ni reintentar hallazgos del barrido;
  avanzar un miembro `ESCALATE`, `STOP` o `STALL` sin el human gate /
  la decisión Gate V del propietario registrada como evidencia; conceder
  una revisión, una waiver de la wave gate o un commit; reanudar desde
  un handoff `stale`, `oversize` o `secret-present`; ni entrar en bucle
  más allá de los intentos declarados, los umbrales stall/timeout, los
  estados terminales o `hooks halt`.
- Si un paso de patrulla ejecuta un comando, ese comando es un job
  (`JobSpec` en el sandbox) evaluado como cualquier otro: el mejor
  resultado del verificador es `PROPOSE_REVIEW`, nunca un finish, y la
  wave gate sigue decidiendo en la frontera de la oleada. El estado que
  toca cualquier paso de patrulla pasa por el pre-action gate
  (`task gate`) donde el host lo invoque y por el ciclo de vida normal —
  una responsabilidad de patrulla nunca se concede a sí misma `ACT` ni
  alcance.

Cada activación termina en la primera condición terminal (estados
terminales); los hallazgos sin resolver del barrido pausan la
reanudación en lugar de rodearse.

## Estados terminales

Detener el bucle cuando se cumpla cualquiera de estas condiciones:

- `resume.complete` — no quedan miembros listos, restantes ni no
  programados.
- `plan status KEY` deriva un estado terminal/completo; `plan conclude
  KEY` registra el cierre terminal.
- El interruptor de corte: `hooks halt` — un runner debe comprobar el
  estado de halt en cada iteración y detenerse independientemente del
  trabajo restante.
- Stall: las iteraciones fallidas consecutivas sobre el mismo miembro
  alcanzan el umbral de stall, o se dispara el umbral stall/timeout
  declarado (§Umbrales stall/timeout declarados) → el runner se detiene y
  pregunta al propietario (Gate V según `prompts/decision-request`); nunca
  mantiene en bucle a un miembro atascado silenciosamente.

## Política de fallos

`FAIL_MODE` (stop | skip | parallel) se declara por ejecución, no por el
harness. `stop`: detenerse en el primer fallo. `skip`: registrar el fallo y
continuar con los miembros independientes. `parallel`: ejecución por olas de
miembros mutuamente independientes (`waves[].parallel` en el registro de
ejecución). Un fallo de miembro se registra como evidencia en la tarea,
nunca como un reintento silencioso.

## Matiz de enforcement (explícito, no un bug)

Las puertas son **advisory**: `actionHooks.applied`/`require-gate`, los
valores por defecto de presupuesto y los umbrales anteriores solo se activan
cuando el host invoca `check_action` antes de actuar. Un scheduler que
nunca llama a `check_action` no encuentra resistencia mecánica — la garantía
honesta del
contrato es la auditabilidad de lo que se registró, no el bloqueo de lo que
se intentó. Los runners DEBERÍAN invocar `check_action` en cada paso que
produzca una mutación y honrar `hooks halt`.

## Fronteras de honestidad

- El harness nunca ejecuta comandos del proyecto
  (`executesProjectCommands:false`): los runners proponen comandos de
  verificación; el propietario o el host los ejecuta y el resultado queda
  como evidencia registrada (`verification.checks[]`), declarada no
  autenticada (`authenticatesEvidence:false`).
- Los reclamos son escrituras CAS bajo el bloqueo verificado — dos
  schedulers sobre el mismo plan colisionan explícitamente, nunca
  silenciosamente.
- Los campos `budget` (registro `budget`, `budgetDefaults`) solo contabilizan
  operaciones registradas; un runner no puede presupuestar llamadas a
  herramientas nativas que no ve. Los contadores stall/timeout los informa el
  host con la misma base: declarados, no medidos por el harness.

## Mapeo sugerido de schedulers

| Mecanismo del host | Driver del bucle |
|---|---|
| Sesión de chat | Cada turno de usuario/agente = una iteración; leer primero el checkpoint |
| Sesión programada / recordatorio | El tick de cron lee `plan run` y despacha una iteración |
| Trigger de CI | El job ejecuta una iteración o agota el trabajo hasta un estado terminal |

El host es responsable de la programación, el fan-out y el enrutado de
modelos; el harness es responsable de los registros, los reclamos CAS, los
checkpoints y la evaluación de puertas.
