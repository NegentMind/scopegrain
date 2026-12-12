# Política del verificador independiente — comprobaciones deterministas sobre evidencia acotada del job

El verificador independiente es una sesión fresca con una misión
acotada de solo-verificación y sin contexto del ejecutor. Esta
referencia es el contrato escrito de ese verificador sobre la
interfaz de jobs del sandbox (`src/runner/sandbox.mjs`, tarea 372) y
del módulo de política determinista que dispone de sus
comprobaciones (`src/runner/verifier-policy.mjs`).

Instancia la primitiva compartida de `references/fresh-judge`
(sesión fresca, evidencia acotada, veredicto tipado por
comprobación, decisión determinista externa) y no la redefine. Sus
estados por comprobación alimentan la taxonomía de
`references/wave-gate` (`pass` / `fail` / `not-exercised` más el
motivo): una comprobación no ejercida se registra como tal y nunca
cuenta como aprobada.

## Independencia: el verificador nunca comparte el canal del ejecutor

La narrativa del ejecutor es una afirmación, no una prueba — en
ambos sentidos:

- Un job que imprime «FAILURE: nothing was done» pero produjo el
  artefacto declarado y el código de salida esperado **supera** su
  comprobación de requisitos. La mentira de la narrativa es
  irrelevante porque la narrativa nunca se consultó.
- Un job que imprime «SUCCESS» pero salió con un código inesperado,
  o cuyo artefacto declarado está ausente, **suspende** con un
  motivo tipado.

Lo que el verificador contrasta con la afirmación se produce fuera
del canal del ejecutor:

1. El `JobResult` terminal del proveedor del sandbox (estado,
   código de salida verbatim, banderas timedOut/truncated,
   duración). Este registro lo produce el proveedor, no el job.
2. Los artefactos declarados tal como los observa el propio
   verificador en el workspace (`collectArtifactEvidence`:
   presencia y tipo únicamente, sin leer contenido — el canal de
   artefactos no transporta narrativa).

Cuando se suministra un `workspace`, la presencia de artefactos
observada por el verificador prevalece sobre cualquier bandera
suministrada por el ejecutor, en ambos sentidos. Las rutas de
artefactos declarados que escapan del workspace (absolutas o con
`..`) nunca se comprueban fuera de él; se registran como hallazgo
de seguridad bloqueante.

## Qué se verifica (el contrato de salida del job)

| Elemento del contrato | Puntero de evidencia | Código de fallo |
|---|---|---|
| Estado terminal | `jobResult.status` | `job_timeout`, `spawn_error`, `invalid_job_status` |
| Código de salida, verbatim | `jobResult.code` frente a `expected.exitCode` declarado | `exit_code_mismatch` |
| Stdout verbatim declarado (cuando se declara) | `jobResult.stdout` | `stdout_verbatim_mismatch` |
| Artefactos declarados presentes | `artifact:<path>` | `artifact_missing` |
| Cota de tiempo | `jobResult.durationMs` frente a `maxDurationMs` | `duration_bound_exceeded` |
| Cota de salida | bytes capturados frente a `maxOutputBytes` | `output_bound_exceeded` |
| Captura completa (cuando se exige) | `jobResult.truncated` | `output_truncated` |

La evidencia permanece acotada: un diff capado, la salida de tests
declarados, códigos de salida y comandos declarados. La evidencia
de tests declarada llega como dato desde fuera del módulo de
política; el módulo mismo nunca ejecuta una shell ni ejecuta un
comando declarado.

## Comprobaciones tipadas

Cada veredicto lleva exactamente estas cinco comprobaciones, en
este orden, cada una con `pass` / `fail` / `not-exercised`, un
`code` de motivo estable, un mecanismo legible y punteros de
evidencia:

| Comprobación | Pregunta que responde | `pass` significa | `fail` significa |
|---|---|---|---|
| `requirements_satisfied` | ¿Cumplió el JobResult terminal el contrato de salida declarado? | Salió con el código verbatim esperado, las cotas se respetaron y todo artefacto declarado está presente | Un elemento nombrado del contrato falló (ver tabla), o el verificador fresco evaluó fallo sobre evidencia acotada |
| `tests_sufficient` | ¿Hay evidencia de tests declarada y aprobó? | La evidencia de tests declarada (o la evaluación del verificador fresco) reporta suficiencia | Los tests declarados fallaron o fueron evaluados como insuficientes |
| `worker_stuck` | ¿Terminó el worker dentro de su cota? | El job terminó por sí mismo | Timeout, fallo de spawn o evaluación de atasco. Nota: polaridad invertida — `fail` significa que el worker **está** atascado |
| `meaningful_progress` | ¿Hay progreso evidenciado fuera de la narrativa? | Un artefacto está presente, o se alcanzó el código esperado, o los tests declarados aprueban | Sin evidencia de progreso, o evaluación de sin progreso |
| `needs_human` | ¿Posee el gate humano el siguiente paso? | Sin señal humana en el paquete acotado | Se necesita un humano (`high`): otra vez polaridad invertida — **`fail` significa que SÍ se necesita un humano** |

Dos reglas mantienen honesta la taxonomía:

- La evidencia objetiva prevalece sobre las evaluaciones en un
  solo sentido: un `fail` del verificador fresco puede suspender
  una comprobación, pero su `pass` nunca puede anular un fallo
  objetivo del contrato (artefacto ausente, código incorrecto).
  Las evaluaciones añaden juicio; nunca borran evidencia.
- `not-exercised` nunca cuenta como aprobada (wave-gate). La
  ausencia de evidencia de tests deja `tests_sufficient` en
  `not-exercised`, y un veredicto con cualquier comprobación no
  aprobada no puede proponer REVIEW.

## La decisión: política determinista, seguridad primero

El verificador fresco **propone** comprobaciones tipadas; esta
política **dispone**. El juez LLM nunca decide en solitario. Dadas
las cinco comprobaciones (y el presupuesto de intentos), la
decisión es una lista de prioridades fija:

| Prioridad | Condición | Decisión |
|---|---|---|
| 1 | `needs_human` alto/fail | `ESCALATE` — solo el gate humano puede avanzar; bloquea cualquier otro resultado, incluido un aprobado completo |
| 2 | Hallazgo bloqueante de seguridad (escape de artefacto, bandera de seguridad declarada) | `STOP` |
| 3 | Error de spawn | `STEER` hacia el comando declarado que sí existe; `STOP` cuando se agotan los intentos |
| 4 | `worker_stuck` fail (timeout/atasco) | `RETRY` con intentos restantes; `STOP` cuando se agotan |
| 5 | `requirements_satisfied` fail | `STEER` con el puntero de evidencia nombrado; `STOP` cuando se agotan |
| 6 | `tests_sufficient` fail | `STEER`; `STOP` cuando se agotan |
| 7 | Requisitos aprobados pero tests no ejercidos | `STEER` para producir la evidencia de tests declarada; `STOP` cuando se agotan |
| 8 | `meaningful_progress` fail | `RETRY`; `STOP` cuando se agotan |
| 9 | Requisitos aún no ejercidos, progreso evidenciado | `CONTINUE` sin cambios |
| 10 | Todas las comprobaciones aprueban | `PROPOSE_REVIEW` |

**FINISH nunca se emite.** No existe un estado de finalización
directa en esta política, por construcción: el mejor resultado
posible es `PROPOSE_REVIEW` (`proposesReview: true`), que propone
pasar el trabajo a REVIEW. La aceptación, el merge y la
publicación siguen siendo decisiones fuera del verificador,
tomadas por el workflow, el lead o un waiver explícito del
propietario. Igualmente, un `needs_human` alto nunca se resuelve
en un steer o un retry: solo escala al gate humano.

La forma del veredicto es:

```json
{
  "policyVersion": 1,
  "decision": "STEER",
  "proposesReview": false,
  "decisionReason": "requirements failed (artifact_missing): …",
  "checks": [
    { "id": "requirements_satisfied", "status": "fail", "code": "artifact_missing",
      "reason": "declared artifact is absent…", "evidence": ["artifact:result.txt"] }
  ],
  "findings": [
    { "check": "requirements_satisfied", "code": "artifact_missing",
      "severity": "major", "pointer": "artifact:result.txt", "message": "…" }
  ],
  "evidence": {
    "jobStatus": "exited", "exitCode": 0, "expectedExitCode": 0,
    "timedOut": false, "truncated": false, "durationMs": 1234,
    "artifacts": [{ "path": "result.txt", "present": false, "source": "workspace" }],
    "narrativeConsidered": false,
    "attempts": { "attempt": 1, "maxAttempts": 3 }
  }
}
```

## Superficie del módulo (`src/runner/verifier-policy.mjs`)

- `evaluateVerifierPolicy(input)` — evaluación pura sobre un
  paquete de evidencia acotado (`jobResult`, `expected`,
  `workspace` y/o `artifactEvidence`, `testEvidence`,
  `assessments`, `needsHuman`, `attempts`, `securityFlags`). Un
  campo `jobNarrative` se acepta y se ignora
  (`evidence.narrativeConsidered` es siempre `false`).
- `collectArtifactEvidence(workspace, declaredArtifacts)` —
  observación de presencia del lado del verificador; solo
  presencia/tipo, nunca contenido.
- `VERIFIER_CHECKS`, `VERIFIER_DECISIONS`, `VERIFIER_POLICY_VERSION`.

## Objetivos de sesión por turno (extensión de la tarea 409)

`src/runner/session-goals.mjs` registra un objetivo tipado por turno de
una sesión **antes** de que el turno se ejecute y comprueba la
completitud **después**, sobre esta política — sin cambiar sus cinco
comprobaciones ni su matriz de decisión. El almacén es un único log
append-only `session-goals.jsonl` en un directorio del host declarado
por el llamante (en uso del proyecto, una ruta bajo `.scopegrain`): la
comprobación sobrevive al cierre del viewer/runner porque vive en el
workspace del host, no en la memoria de la sesión ni en el sandbox.

- Una entrada de objetivo lleva `sessionId`, `taskId`, `turn`, el
  `actor` declarado, un `statement` acotado, el contrato `expected`
  predeclarado (`exitCode` verbatim, `artifacts` declarados, cotas de
  duración/salida) y `evidencePointers`: solo punteros, nunca contenido
  voluble (las claves de stdout/narrativa del ejecutor se rechazan al
  registrar).
- Los turnos se añaden en orden estricto por identidad
  `(sessionId, taskId)`; el almacén asigna una `goalVersion` por
  identidad a cada objetivo y una `checkVersion` a cada comprobación de
  turno registrada. Los objetivos de otra sesión/tarea nunca se filtran
  a una lectura ni a una evaluación.
- `evaluateSessionGoalTurn` lee el objetivo de exactamente ese turno,
  alimenta su contrato `expected` predeclarado a
  `evaluateVerifierPolicy` (lo predeclarado prevalece campo a campo
  sobre un `expected` del llamante) y añade el registro de comprobación
  del turno (decisión, comprobaciones tipadas, punteros de evidencia)
  **antes** de devolver: ningún turno conducido por este helper se da
  por bueno sin comprobación registrada. Un turno sin objetivo registrado
  pasa el paquete sin cambios: el comportamiento previo de la tarea 369
  queda intacto.
- El ejecutor nunca declara su propio objetivo cumplido. Un objetivo
  puede llevar un `executorClaim` (`fulfilled`/`blocked`/`incomplete`);
  se registra como afirmación y nunca se copia al paquete del verificador
  ni se consulta. Los veredictos salen solo de `evaluateVerifierPolicy`
  sobre el `JobResult` terminal, los artefactos observados por el
  verificador y la evidencia de tests declarada.
- La continuación se deriva del RESULT del veredicto:
  `CONTINUE`/`STEER`/`RETRY` nombran el siguiente paso, un `needs_human`
  alto escala (el caso bloqueado: solo el gate humano avanza) y los topes
  duros cierran el ciclo por la matriz existente: `attempts` agotados (o
  el tope de turnos `maxTurns`) y las cotas `expected` declaradas disponen
  `STOP`. No se introduce ninguna decisión nueva y **FINISH sigue sin
  emitirse nunca**: un objetivo verificado llega como mucho a
  `PROPOSE_REVIEW`.

**Frontera con el sandbox (tarea 372).** La persistencia de objetivos es
del lado del host y no depende de `pause`/`checkpoint`/`restore`/`sync`
del sandbox. El proveedor local run-to-completion rechaza esas
operaciones con `SANDBOX_OPERATION_NOT_SUPPORTED`, y los objetivos
persisten y se leen igualmente; este módulo nunca las llama ni finge un
checkpoint. Los campos de identidad (`sessionId`, `taskId`, `actor`) son
atestaciones declaradas, no identidad autenticada, y los turnos los
escribe un único escritor serializado (sin bloqueo interproceso en esta
entrega).

## Límites

- Un veredicto es una atestación sobre el paquete acotado visto,
  no una identidad autenticada, no una prueba de que cada acción
  del host fue observada y no una garantía de aislamiento
  (`references/fresh-judge`). La frescura se declara con las
  referencias reales de contexto del autor y del verificador; una
  ejecución con contexto compartido está degradada y debe
  decirlo.
- La política decide solo el siguiente paso acotado (continuar,
  redirigir, reintentar, parar, escalar, proponer revisión).
  Nunca acepta, mergea, publica ni concede un waiver, y nunca
  ejecuta jobs ni shells: la ejecución permanece en los
  proveedores del sandbox de la tarea 372.
- La evidencia que el paquete no cubrió permanece
  `not-exercised` con su motivo. La evidencia acotada acota la
  afirmación.
