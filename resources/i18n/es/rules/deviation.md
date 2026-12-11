# Manejo de desviaciones — Reglas

> **Ámbito:** qué hace un implementador o delegado cuando la realidad
> observada diverge del contrato, el brief o el plan de la tarea durante
> ACT: las cuatro opciones de desviación autorizadas, sus límites y el
> registro obligatorio.
> **No aquí:** la mecánica de preguntas y la vinculación del consentimiento
> (`human-decisions.md`), los formatos de pregunta de puerta
> (`prompts/decision-request.md`), el sobre RESULT del delegado
> (`prompts/task-brief.md`) y el registro de continuación
> (`prompts/session-recitation.md`), los estándares de evidencia
> (`evidence.md`).
> **Estado:** Active

## Reglas

### 1 — Corregir dentro del alcance y registrar (desviación 1)

- **Debe:** cuando se encuentra un defecto o divergencia en el propio
  trabajo planificado, corregirlo cuando el arreglo permanece por completo
  dentro del alcance, los ficheros y el contrato autorizados —sin nueva
  superficie pública, sin expansión de alcance—, verificarlo y registrar la
  desviación.
- **No debe:** usar un arreglo de desviación 1 para corregir en silencio
  problemas ajenos, refactorizar más allá del contrato ni cambiar un
  comportamiento que el contrato no autorizó.
- **Por qué:** un arreglo acotado dentro del alcance revisado completa el
  contrato; el registro mantiene la divergencia auditable en lugar de
  silenciosa.

### 2 — Añadir el registro o artefacto requerido y registrar (desviación 2)

- **Debe:** cuando el contrato o una regla rectora exige un artefacto
  adicional para terminar correctamente —un test de regresión, un registro
  de hallazgo/deuda, un artefacto de verificación—, añadir exactamente ese
  artefacto y registrar la desviación.
- **No debe:** interpretar "añadir" como permiso para añadir features,
  símbolos públicos, dependencias ni alcance que el contrato no autorizó.
- **Por qué:** la evidencia y los registros requeridos son parte de
  "hecho"; el alcance inventado no lo es.

### 3 — Desbloquear con la acción mínima acotada y registrar (desviación 3)

- **Debe:** cuando un bloqueador colateral que no es el propio trabajo
  planificado impide avanzar o verificar —por ejemplo un fixture obsoleto o
  un fichero derivado que debe regenerarse—, tomar la acción de desbloqueo
  mínima, acotada y reversible, verificarla y registrar la desviación.
- **No debe:** dejar que una acción de desbloqueo expanda el radio de
  impacto, corrija problemas ajenos "de paso" ni realice efectos
  irreversibles. Si el desbloqueo no es claramente mínimo y acotado, no es
  una desviación 3.
- **Por qué:** un desbloqueo pequeño y declarado mantiene la tarea en
  movimiento sin convertir un bloqueador en alcance no revisado.

### 4 — Parar y preguntar: el default ante la duda (desviación 4)

- **Debe:** detener el trabajo afectado y escalar la decisión cuando la
  divergencia toca la intención de producto, la autoridad, el alcance, las
  rutas, los costes, los permisos o los efectos irreversibles, o siempre que
  no esté claro si la desviación 1, 2 o 3 aplica válidamente. Ante la duda,
  la respuesta es la desviación 4.
- **No debe:** asumir un GO, elegir una interfaz o interpretación en silencio
  ni tratar una pregunta omitida o sin respuesta como aprobación
  (`→ ver human-decisions.md` reglas 2–3).
- **Por qué:** un consentimiento desligado de sus entradas revisadas
  autoriza una acción distinta de la que fue revisada.

## Registro y escalado

- **Debe:** registrar cada desviación 1–3 con: el número de opción, la
  divergencia observada, la acción tomada, los ficheros/artefactos tocados,
  la verificación ejecutada y el impacto en el alcance. La entrada aterriza
  en el registro de continuación de la tarea según
  `prompts/session-recitation.md` y se nombra en el sobre RESULT del
  delegado (`prompts/task-brief.md`); cuando cambia la dirección, registrarla
  también como entrada de decisión/journal con el motivo, según el principio
  2 de `prompts/decision-request.md`. Los patrones de journal existentes a
  seguir son los eventos del runtime de tareas del harness nombrados en los
  recursos — `commands/compare-options.md`
  (`compare-options.completed`), `commands/investigate.md`
  (`investigate.completed`) y `prompts/research-brief.md`
  (`<command>.completed`) — aplicados mediante el runtime del harness, no
  inventados localmente. Si no hay operación de journal disponible, la
  entrada de continuación/RESULT es el registro mínimo obligatorio; una
  desviación silenciosa nunca es aceptable.
- **Debe:** escalar la desviación 4 a través del lead: un delegado sin
  interfaz de preguntas la devuelve bloqueada en su RESULT (según
  `prompts/decision-request.md`, "Quién pregunta") y el lead pregunta al
  propietario — los sub-roles nunca preguntan directamente (`agents/lead.md`
  §1). Detener solo el ítem afectado; preservar los resultados parciales
  válidos.
- **No debe:** tratar el manejo de desviaciones como autoridad para invocar
  otra persona o rol (la profundidad de delegación permanece ≤ 1), para
  expandir el alcance de la tarea ni para marcar el trabajo como verificado
  sin la evidencia de la ejecución (`→ ver evidence.md` reglas 2–3).
- **Por qué:** el registro es lo que convierte un ajuste autónomo en
  procedencia revisable; sin él, las desviaciones 1–3 son cambios de alcance
  silenciosos y la desviación 4 nunca llega al propietario.
