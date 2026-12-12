# Puerta de oleada — Cerrar una oleada solo con su paquete de evidencia

Una oleada está completa solo cuando su paquete de evidencia está
registrado y el lead/propietario lo acepta. Esta referencia formaliza
el cierre de oleada que ya ejecuta el bucle del propietario — tanda
paralela, revisión fresca en un contexto distinto, commits por tarea
con rutas explícitas y después una verificación de oleada con
`doctor` y verificación del journal — como un contrato comprobable en
lugar de memoria de sesión. No ejecuta nada: no introduce vigilante,
ejecutor ni autocompletado alguno. Cerrar una oleada sigue siendo
decisión del lead/propietario con evidencia adjunta; no hay ninguna
vía nueva de autocompletado.

## Posición en el ciclo de vida

| Artefacto | Cuándo | Qué pregunta responde |
|---|---|---|
| `references/parallel-scope-guard` | Antes del dispatch | "¿Pueden estas tareas compartir una oleada?" |
| Cierre por tarea (`coordinate-plan` Paso 4) | Por cada resultado devuelto | "¿Cumplió esta tarea su contrato?" |
| **Esta puerta** | En la frontera de la oleada | "¿Se ganó la oleada completa el cierre?" |
| `references/merge-train` | Tras la revisión, por aterrizaje | "¿Puede esta tarea ya revisada aterrizar en la rama de integración?" |

La puerta no sustituye a ninguna vecina. La recuperación por tarea
(escalera de `prompts/recovery-brief`), la primitiva de revisión
fresca (`references/fresh-judge`) y el merge train conservan sus
propias reglas; esta puerta solo exige que sus salidas registradas
existan antes de marcar la oleada como completa y antes de que
empiece la siguiente oleada. Una tarea fallida dentro de una oleada
ya bloquea las oleadas siguientes (`prompts/plan-execution`
§A.6.e); la puerta añade el lado positivo: ni siquiera una oleada
con todo en verde avanza sin su paquete.

## El paquete de evidencia

Registra un paquete por oleada, en los registros de verificación del
plan/tarea y en el informe de verificación de oleada que
`verify-work` ya produce (el análogo por oleada de inspeccionar la
evidencia por tarea vía `report-status`). Sin almacén de evidencia
nuevo y sin directorio de estado nuevo: el paquete vive donde ya
viven la verificación de tareas, las cargas de revisión y los
registros de progreso.

```yaml
waveGate:
  wave: <clave del plan + índice de oleada>
  tasks: [<slugs de tareas de esta oleada>]
  perTask:
    - task: <slug>
      contractCommands:   # comandos declarados en el contrato de la tarea, salida real
        - command: <comando literal>
          cwd: <directorio>
          status: pass | fail | not-exercised
          evidence: <referencia a la salida registrada>
      diffReviewed: true      # diff completo inspeccionado, no el autoinforme
      freshReview:            # references/fresh-judge, contexto distinto
        reviewerContext: <contexto del revisor declarado>
        verdict: <veredicto tipado por comprobación>
      commit: <sha cuando el lead lo aterrice | pending-lead con rutas explícitas>
  taxonomy: [...]             # sección siguiente; una fila tipada por comprobación aplicable
  waveIntegrity:
    doctor: <resultado registrado | not-exercised con motivo>
    journalVerify: <resultado registrado | not-exercised con motivo>
  baseline:                   # declarada antes/en el cierre, nunca reabierta aquí
    preExistingFailures: [<declaraciones de fallos test/archivo:línea>]
    newFailuresVsBaseline: []
  derivatives:                # registradas, no corregidas en silencio en esta oleada
    - <referencia a finding-record / backlog>
  remediation:
    attempts: 1               # intento inicial de cierre; los reintentos se cuentan abajo
    feedback: [<hallazgos de revisión fresca o de comprobaciones por intento>]
  decision:
    by: lead | owner
    verdict: complete | stall
    waiver: null              # solo waiver del propietario; nunca auto-otorgado
```

Un resumen no es el paquete, y un comando propuesto o parcialmente
ejecutado nunca es una comprobación superada (`verify-work`). La
evidencia ausente, ilegible o autoinformada es `not-exercised`, y
`not-exercised` nunca cuenta como superada: la oleada permanece
abierta hasta que el ítem se ejecute, un waiver del propietario
registre el riesgo aceptado nombrando el hueco, o la oleada pase a
STALL (abajo). Un waiver es una decisión explícita del propietario
registrada en el paquete; no fabrica la evidencia ausente y ningún
agente se lo auto-otorga.

## Taxonomía de comprobaciones

Cada fila se registra por oleada con un estado tipado (`pass`,
`fail` o `not-exercised` más el motivo). Las filas que no aplican se
registran como `not-exercised` con el motivo — nunca se omiten en
silencio.

| Comprobación | Qué cuenta como evidencia | Cuándo `not-exercised` es honesto |
|---|---|---|
| Comandos del contrato | Los comandos exactos que declaran los contratos de tarea, ejecutados con salida real registrada por tarea arriba | Nunca: un comando del contrato no ejecutado deja la oleada abierta |
| Sintaxis / parseo | La comprobación de parseo/formato registrada del proyecto sobre la superficie tocada supera — solo comandos registrados, nunca una pila hardcodeada (`verify-work`) | Solo cuando la superficie tocada no tiene artefacto parseable (p. ej. oleada de solo prosa) y el motivo lo dice |
| Escaneo de placeholders/stubs | El diff de la oleada no contiene placeholders de plantilla sin resolver ni stubs sin implementar (comprobaciones 2–3 de `references/quality-floor`; cero placeholders en `prompts/plan-execution` §A.5) | Nunca en una oleada con diff: el escaneo es sobre el propio diff |
| SAST, cuando aplique | Solo cuando la oleada toca una superficie de entrada no confiable o de frontera de confianza *y* el proyecto tiene registrado un comando SAST: su salida registrada es la evidencia | Cuando la oleada no toca tal superficie, o el proyecto no registra comando SAST — declarado con el motivo, nunca omitido en silencio. Esta referencia no manda ninguna herramienta SAST ni hardcodea ninguna |
| Build / frescura de generados | El build registrado del proyecto, o su comprobación de frescura de artefactos generados, cuando la oleada toca salidas de build o ficheros generados | Cuando la oleada no toca ninguno de los dos — registrado como tal |
| Presupuesto de calidad | Los presupuestos declarados se cumplen: los techos de operaciones son paradas duras (`prompts/plan-execution` §A.5.m), el suelo de calidad no se debilita (comprobación 5 de `references/quality-floor`) y no aparece ningún fallo más allá de la baseline declarada | Nunca: el estado del presupuesto se lee de los registros en el cierre |
| Mutation testing (opt-in) | Solo cuando un contrato de tarea lo declara explícitamente; su salida registrada cuenta entonces como cualquier comando del contrato | Por defecto: su ausencia nunca bloquea la puerta, y nunca se exige implícitamente |
| Integridad de la oleada | Resultados registrados de `scopegrain doctor` y `journal verify` para el proyecto en el cierre de oleada — evidencia local de salud y de integridad de la cadena, no certificación | Cuando la ejecución no está autorizada en esta oleada, con el motivo registrado |

La primera fila es el suelo de la taxonomía: las comprobaciones de la
taxonomía se suman a los comandos del contrato, nunca los sustituyen.
Una oleada con la taxonomía en verde pero sin ejecutar los comandos
del contrato no tiene paquete.

## Baseline y derivadas

- **Baseline declarada, no reabierta.** Los fallos preexistentes
  conocidos al inicio de la oleada (en este repositorio hoy, por
  ejemplo, los fallos baseline declarados de
  `owned-specifications` y `security-spawn`) se listan en el paquete
  antes de la comparación. No cuentan contra la oleada, no se
  corrigen dentro de ella y no sirven de cobertura para fallos
  nuevos: cualquier fallo que no esté en la baseline declarada es un
  fallo de la puerta. Declarar un fallo preexistente requiere
  evidencia (dónde se observó fallando antes de esta oleada), según
  la exigencia del suelo de calidad de distinguir con evidencia de
  fuente un fixture defectuoso de una regresión.
- **Las derivadas se registran, no se absorben.** Los hallazgos
  fuera de los contratos de la oleada se registran en el momento del
  hallazgo según `prompts/finding-record` (esquema según
  `references/backlog-format`, deduplicado, con `source` que nombra
  el informe de la oleada) y se listan en el paquete. Una derivada ni
  se corrige en silencio dentro de la oleada — eso ampliaría su
  alcance sin revisión — ni se descarta en silencio.

## La remediación está acotada: el tercer fallo es STALL

La puerta cuenta los intentos de cierre a nivel de oleada, después de
que cada tarea ejecutó su propia escalera de recuperación
(`coordinate-plan` Paso 4):

1. **Intento 1 — cierre inicial.** El paquete se ensambla y se juzga
   (revisión fresca del diff de la oleada más la taxonomía).
2. **Intentos 2–3 — dos reintentos acotados con feedback.** Cada
   reintento devuelve los hallazgos concretos (comprobación fallida,
   archivo:línea, mecanismo de fallo) al carril dueño; el carril
   corrige dentro de su contrato, las comprobaciones afectadas se
   reejecutan con salida fresca y el contador de intentos se
   incrementa en el paquete. Los reinicios del contador en silencio
   son ficción: un reinicio se registra o no ocurrió.
3. **Tercer fallo — STALL.** La oleada no avanza y la puerta no se
   salta: la oleada pasa a STALL/bloqueo para decisión del propietario
   (corregir de otro modo, desambitar por decisión registrada, o
   aceptar un waiver registrado del hueco nombrado). Es la instancia
   a nivel de oleada de los límites que el bucle ya aplica por tarea:
   3 resultados consecutivos no-DONE pausan y preguntan al propietario
   (`coordinate-plan` Paso 4, `prompts/plan-execution` §A.5.l) y como
   máximo 2 re-revisiones antes de STALL al final de una pasada
   deepwork (`coordinate-plan`, pasadas deepwork).

Los commits por tarea aterrizan antes o en el cierre como unidades de
trabajo con rutas explícitas (`work-unit-commits`): el lead
commitea la unidad de cada tarea con solo sus propios ficheros en
stage, dejando los cambios ajenos de otros carriles sin commitear y
reportados. El paquete registra el sha del commit cuando aterriza;
mientras el commit de un carril está pendiente, registra en su lugar
las rutas explícitas de la unidad — nunca un commit afirmado que no
existe.

## Checklist del coordinador (en el cierre de oleada)

1. Toda tarea de la oleada tiene sus comandos del contrato registrados
   con salida real, su diff completo inspeccionado y su veredicto de
   revisión fresca desde un contexto distinto declarado.
2. Toda fila de la taxonomía tiene un estado tipado; las filas
   `not-exercised` llevan su motivo; ninguna fila se omite.
3. Los resultados de `doctor` y `journal verify` están registrados, o
   su no ejecución está registrada con su motivo.
4. La baseline declarada está listada y la oleada no añade ningún
   fallo más allá de ella; las derivadas halladas en la oleada están
   registradas y referenciadas, ni absorbidas ni descartadas.
5. El contador de intentos es honesto: ≤ 2 reintentos con feedback,
   o la oleada está en STALL en espera del propietario — nunca
   avanzada más allá de una puerta fallida o de un waiver
   auto-otorgado por un agente.
6. El campo `decision` del lead/propietario cierra el paquete. Sin
   él, la oleada no está completa por muy verdes que parezcan las
   comprobaciones.

## Límites

- Esta referencia define solo el contrato de cierre; no ejecuta nada,
  no arranca ningún servicio y no otorga capacidad alguna. Los
  comandos que nombra corren bajo sus propias autorizaciones existentes
  (`verify-work`, el almacén supervisado de verify, la verificación
  manual).
- Los contextos declarados de revisor y autor son atestaciones, no
  identidad autenticada; un veredicto en contexto fresco es evidencia
  vista, no prueba de que se observaran todas las acciones del host
  (`references/fresh-judge`).
- `doctor` y `journal verify` describen la salud local del proyecto y
  la integridad de la cadena del journal en el momento del cierre; no
  certifican ni la corrección de la oleada ni ninguna release.
