# Onboarding medido: resultados scriptados y protocolo de prueba humana

Tareas: `f37ebb5b` (primera sesion ligera) y `0ff34a7f` (onboarding humano
medido y UX progresiva).

## Limite declarado (leer primero)

Esta pagina separa dos cosas y no las mezcla:

1. **Medicion scriptada antes/despues.** Un script (`measure.mjs`) ejecuta el
   CLI real en un fixture limpio. Mide tiempo de pared, invocaciones, pasos,
   tamano de salida, errores de novato y la superficie de divulgacion
   progresiva. **No** mide comprension, duda, recuperacion ni tiempo de una
   persona.
2. **Protocolo de prueba con personas.** Pasos, metricas y observaciones
   listas para ejecutar. **Estado: no ejecutado.** Ninguna afirmacion de
   "< 10 minutos con humanos" se sostiene hasta registrar una sesion real.

Regla de honestidad: las cifras scriptadas no se presentan como tiempo humano
y no sustituyen la sesion con una persona.

## Medicion scriptada

```bash
node docs/internal/onboarding-measure/measure.mjs --label after
```

- Aislamiento: fixture bajo `TEMP/opencode`, `SCOPEGRAIN_HOME` aislado y
  `SCOPEGRAIN_USER_CONFIG=none` (nunca lee ni escribe el estado global real),
  borrado en `finally`.
- Repeticiones: 3 por etiqueta; se guarda la mediana de tiempo de pared y CLI.
- Flujo: `init --defaults --install-hooks --apply` -> `doctor` -> `context` ->
  `workspace init --apply` -> `task create` -> 6 transiciones hasta `CLOSE`,
  mas 2 errores de novato que deben fallar cerrados (exit != 0).
- Artefactos: `docs/internal/onboarding-measure/result-before.json` (base
  `1abf21c2`, sin mejoras) y `result-after.json` (esta rama).

### Resultados antes/despues

| Metrica scriptada | Antes (`1abf21c2`) | Despues (rama) |
| --- | --- | --- |
| Tiempo de pared, mediana de 3 corridas | 92 689 ms (84–119 s) | 98 073 ms (70–113 s) |
| Tiempo CLI agregado, mediana de 3 corridas | 91 991 ms | 97 147 ms |
| Invocaciones por corrida (2 son errores de novato) | 17 | 17 |
| Comandos minimos del camino feliz | 8 | 8 |
| `init --apply` incluye `nextSteps` | no | si (5: `doctor`, `context`, `first-task`, `viewer`, `mcp-surface`) |
| `doctor` incluye `nextSteps` con el `fix` de cada check no-ok | no | si (1 tras init, 4 tras `CLOSE`) |
| Camino principal de la primera tarea con captura de UUID copiable | no (6 `<UUID>` a mano + 2 en la demo historica) | si (bloque con `TASK_ID`; quedan 6 `<UUID>` en la variante paso a paso y 2 en la demo) |
| `quickstart` declara el perfil MCP `core` | no (ES/EN) | si (ES/EN) |
| `quickstart` menciona `nextSteps` | no | si |
| Perfil MCP: `full` / anunciado `core` (inventario de fuente) | 79 / 26 | 79 / 26 |
| Vistas del visor: por defecto / experimental | 18 / 1 | 18 / 1 |
| Estado final de la tarea | `CLOSE`, revision 6 | `CLOSE`, revision 6 |
| Errores de novato que fallan cerrado | 2/2 | 2/2 |

Notas de lectura:

- El tiempo scriptado **no mejoro**: 92 689 -> 98 073 ms (+5,8%) esta dentro
  de la dispersion entre corridas de la misma maquina cargada (84–119 s antes,
  70–113 s despues; la maquina estaba compartida con otras sesiones). Las
  mejoras de esta rama son estructurales (campos `nextSteps`, bloque copiable
  y docs de divulgacion progresiva), no de rendimiento; se publica la mediana y
  las tres corridas, no un unico numero.
- El `doctor` del fixture arranca en `needs-attention` con `failures: 0` y un
  aviso `global-state` inducido por el `SCOPEGRAIN_HOME` aislado; es entorno de
  medicion, no defecto. Tras `CLOSE` aparecen ademas los avisos legacy
  `verification-evidence`, `review-independence` y `structure-index`.
- Los conteos MCP/visor son inventario de fuente en este HEAD, no una llamada
  viva a `tools/list`.

## Protocolo de prueba con humanos

Objetivo: medir el camino clon -> primera tarea cerrada con una persona que
no conoce Scopegrain, y contrastarlo con la medicion scriptada.

### Perfil y preparacion

- Persona: desarrolladora con Node 22+ y git, sin conocimiento previo de
  Scopegrain (no mantenedora). Idealmente 3 sesiones; como minimo 1 piloto.
- Maquina: cualquier SO con bash/zsh o PowerShell 7+. Grabar pantalla y audio
  (consentimiento explicito).
- Direccion de proyecto destino vacia (`proyecto-demo`) y una copia del clon
  del harness ya descargada (se mide el camino de uso, no la descarga de red).
- Facilitador: entrega el enlace a `docs/quickstart.md` y no ayuda durante
  los primeros 10 minutos; anota la hora de cada hito y cada bloqueo.

### Guion de sesion (cronometro desde t0)

| # | Hito | Que se registra |
| --- | --- | --- |
| t0 | Empieza a leer el quickstart | tiempo hasta el primer comando |
| t1 | `scopegrain --version` correcto | errores de instalacion/enlace |
| t2 | `init --apply` termina | uso de `nextSteps`, dudas sobre `answers` |
| t3 | `doctor` termina | lee `status`/`nextSteps`; interpreta `failures: 0` |
| t4 | `context` ejecutado (si lo hace) | lo encontro via `nextSteps` o via docs |
| t5 | `task create --apply` | confusion con `task.json` |
| t6 | evidencia escrita (`evidence.json`) | entiende check y review |
| t7 | tarea en `CLOSE` | tiempo total; afirmacion "<10 min" solo si t7-t0 < 600 s |

### Metricas a registrar

- **TTFTC**: tiempo de t0 a t7 en segundos (metrica principal; umbral 600 s).
- Comandos escritos vs. copiados; sustituciones manuales de `<UUID>`.
- Errores/bloqueos: cuantos, de que tipo (comando rechazado, confusamente
  interpretado, sin pista en la salida) y si se resolvio solo en < 1 min.
- Busquedas de ayuda (`--help`, `help`, docs) y donde las encontro.
- Comprension (3 preguntas al cerrar): que significa `doctor` `ready` frente a
  `needs-attention` con `failures: 0`; donde vive la tarea y su evidencia; cual
  seria el siguiente comando que ejecutaria.

### Criterio de aprobado del piloto

- TTFTC mediano < 10 minutos.
- 0 bloqueos sin recuperacion autonoma (el facilitador no interviene).
- Al menos 2 de 3 respuestas de comprension correctas.

### Que observar (senales de friccion)

- Tiempo > 30 s mirando una salida sin actuar: `nextSteps` no se vio o no es
  accionable.
- Copiar/pegar el bloque de transiciones y equivocarse en el UUID o la
  revision (la razon del bloque copiable).
- Leer mas alla de "Antes de empezar" antes de ejecutar el primer comando.
- Interpretar `needs-attention` con `failures: 0` como fallo bloqueante.
- Buscar `--force`/`--yes` (no existen) o intentar instalar en el destino.

### Registro de resultados

Guardar una sesion como `docs/internal/onboarding-measure/human-session-<fecha>.json`
con esta forma minima (sin datos personales):

```json
{
  "schemaVersion": 1,
  "date": "AAAA-MM-DD",
  "participant": "dev-1 (sin experiencia previa en Scopegrain)",
  "os": "win32 | linux | darwin",
  "ttftcSeconds": null,
  "commandsTyped": null,
  "commandsPasted": null,
  "blockers": [{ "at": "t3", "step": "doctor", "detail": "", "resolvedBy": "self|facilitator" }],
  "comprehension": { "doctorStatus": null, "taskStorage": null, "nextCommand": null },
  "observations": [],
  "humanMeasured": true
}
```

Mientras no exista ese archivo con `"humanMeasured": true`, el veredicto de las
tareas `f37ebb5b` y `0ff34a7f` sigue siendo "medicion scriptada lista; sesion
humana pendiente".
