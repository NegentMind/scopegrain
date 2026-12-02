# Exportación de telemetría opt-in — piloto v1

Estado del tooling: existe el exportador específico del piloto
`scopegrain journal export-telemetry`. Es offline, agregado y create-only.
`scopegrain backup` **no** es telemetría y no debe reutilizarse para este fin.

## 1. Qué produce el exportador

Desde la raíz del proyecto piloto, ejecuta primero la revisión local sin
escribir:

```powershell
scopegrain journal export-telemetry --project .
```

El dry-run imprime el artefacto completo y un plan con `path`, `bytes`,
`createOnly: true` y `readOnly: true`. No crea ni modifica ningún archivo.
Revisa el artefacto antes de aplicar; el participante —no el owner— decide si
se exporta.

Cuando apruebes el contenido:

```powershell
scopegrain journal export-telemetry --project . --apply
scopegrain journal verify-telemetry .\pilot-export\telemetry-<ventana>-<digest>.json --fail-on-error
```

`--apply` crea exactamente un archivo en:

```text
pilot-export/telemetry-<ventana>-<digest>.json
```

La carpeta `pilot-export/` está en la raíz del proyecto pero **fuera de
`.scopegrain/`**. El agregado lee `.scopegrain/` sin mutarlo; la única escritura
posible es ese artefacto de exportación explícito. La reexportación de un estado
idéntico produce el mismo nombre y los mismos bytes, por lo que es un no-op.
Si el archivo existente difiere, el comando termina con `CONFLICT` y no lo
sobrescribe.

El artefacto incorpora su propio contrato cerrado de esquema y anonimización.
`journal verify-telemetry` valida offline la forma cerrada y vuelve a calcular
`contentDigest`; detecta edición o corrupción del archivo, pero no autentica al
participante ni prueba que el estado de origen fuese honesto.

## 2. Allowlist operativa del artefacto

El exportador copia únicamente:

- seudónimos `project-*`, `workspace-*` y `task-*` derivados con SHA-256
  truncado; nunca UUID crudos;
- estados del workflow, terminalidad, revisiones, conteos y secuencias;
- marcas de tiempo truncadas a horas UTC y offsets relativos en minutos;
- eventos de ciclo de vida acotados a `created`, `transition`, `meta-update`,
  `authorized`, `reassessed` u `other`;
- pares de transición `FROM->TO`, conteos de rework por estado de origen y
  duración relativa hasta terminal;
- agregados del journal: número de operaciones por estado, número de eventos,
  tipos `create`/`update`, `sourceKind` y rango de secuencias;
- metadatos de cobertura: número de tareas, tareas malformadas, operaciones y
  eventos considerados.

Nunca exporta títulos, contratos, descripciones, notas, análisis, evidencia,
contenido de archivos, snapshots, prompts, rutas absolutas o relativas de
fuente, hostnames, usernames, actores, referencias ni UUID crudos de workspace,
proyecto, repositorio, operación, evento o tarea. Tampoco exporta memory,
worklog ni texto libre de recuperación del journal.

Las marcas están bucketizadas por hora; el orden interno se conserva mediante
`sequence` y `offsetMinutes`. Esta transformación reduce exposición, pero no
garantiza anonimato en muestras pequeñas: un calendario público o una tarea muy
inusual puede seguir siendo reconocible. Lee el artefacto antes de enviarlo.

## 3. Métricas del protocolo cubiertas

En el brazo con harness:

| Métrica | Campo del artefacto |
|---|---|
| `M01` | `tasks[N].state` + `tasks[N].terminal`; usa el estado exacto del workflow, no un pseudoestado `BLOCKED` |
| `M03` | `tasks[N].transitionCount` (o `totals.transitions` solo para agregados de todo el proyecto) |
| `M04` | `tasks[N].reworkCount` y `tasks[N].reworksByOrigin` |
| Contexto temporal | `tasks[N].createdAt`, `terminalAt`, `timeToTerminalMinutes`, `lifecycle[]` |

`M02` y `M05` siguen siendo fuente humana: el exportador no observa al
participante ni sabe cuándo empezó la sesión. `M10`–`M12` y las posturas de
consumo `M06`–`M09` se completan en el formulario. `M13`–`M14` pertenecen al
benchmark E1 y las produce su runner independiente.

Las tareas aparecen en `tasks[]` ordenadas por su hora de creación y, en caso
de empate, por seudónimo. Referencia la posición (`tasks[0]`, `tasks[1]`) en
`notes.md` o en el formulario. No intentes revertir `taskKey` ni incluir el
UUID local de la tarea.

## 4. Genera evidencia local complementaria

Desde la raíz del proyecto piloto:

```powershell
scopegrain doctor --project .
scopegrain report save --project . --apply
scopegrain report list --project . --tail 1
scopegrain metrics --project .
```

Qué produce cada comando:

- `doctor` imprime el diagnóstico local completo; revísalo, no lo reenvíes crudo.
- `report save` ejecuta `doctor` y persiste un informe en `.scopegrain/reports/`;
  su stdout trae `rel`, `status` y `summary.failures`, suficiente para `M11`.
- `report list` confirma el informe persistido más reciente.
- `metrics` imprime métricas agregadas en stdout; no escribe archivo. Copia el
  JSON a mano o redirige la salida localmente.

No ejecutes `vantadb sync*` ni compartas salidas de hosts externos como parte de
esta exportación.

## 5. Construye la carpeta revisable de envío

Copia —no muevas todavía— los artefactos aprobados a una carpeta fuera del
repositorio o en una ubicación acordada con el owner:

```text
pilot-export-review/
  telemetry-artifact.json
  telemetry-form.md
  participant-log.md
  doctor-save-output.json
  metrics-cli.json
  notes.md
```

Contenido mínimo: el artefacto generado por
`journal export-telemetry`, copias rellenadas de
[`telemetry-form.md`](telemetry-form.md) y
[`participant-log-template.md`](participant-log-template.md), stdout completo
de `report save` y de `metrics`, y `notes.md` con limitaciones, incidentes,
índices de `tasks[]` usados y campos `unavailable`.

No añadas extractos manuales de tareas para `M03`/`M04`: ya no son necesarios y
mezclaríamos una fuente manual con una exportación reproducible. Si el
exportador falla, registra la métrica como `unavailable` y reporta el error;
no reconstruyas conteos desde salida cruda de `task show`.

## 6. Qué incluir y excluir de `.scopegrain/`

Regla por defecto: **ningún archivo crudo de `.scopegrain/` se incluye**. La
única excepción opcional es una copia redactada del informe de `doctor` si el
owner la necesita para auditar `M11`.

| Ruta | Decisión |
|---|---|
| `pilot-export/telemetry-*.json` | incluir solo el archivo generado que revisaste; no incluyas otros archivos de la carpeta |
| `.scopegrain/reports/<timestamp>-status.json` | opcional, solo copia redactada; el stdout de `report save` es el mínimo |
| `.scopegrain/config.json` | excluir por defecto; aporta poco y puede revelar nombres/rutas |
| `.scopegrain/context.md` | excluir siempre: conocimiento persistente del usuario |
| `.scopegrain/state/integrity/**` | excluir siempre: material de firma del journal, incluida la clave privada |
| `.scopegrain/state/verify-commands.json` | excluir siempre: comandos aprobados y rutas locales |
| `.scopegrain/state/journal/**` | excluir crudo: operaciones y snapshots pueden contener documentos completos |
| `.scopegrain/tasks/**` o el path configurado de tareas | excluir crudo: títulos, contratos, scope, evidencia y notas |
| `.scopegrain/memory/**` | excluir crudo: JSONL con texto libre, títulos, resúmenes o rutas |
| `.scopegrain/plans/**`, `research/**`, `decisions/**` | excluir crudo: artefactos de texto libre |
| `.scopegrain/state/cache/**` | excluir: índices de estructura y nombres de archivos |
| `.scopegrain/integrations/**`, `.scopegrain/vantadb.json` | excluir: rutas absolutas machine-local |
| Cualquier backup generado con `scopegrain backup` | excluir: es un volcado amplio, no telemetría selectiva |
| Cualquier ruta no listada | excluir por defecto y preguntar antes de añadirla |

## 7. Por qué `scopegrain backup` está prohibido como telemetría

`backup` está diseñado para continuidad/restauración local. Copia en bloque la
configuración y los paths declarados, incluyendo artefactos que pueden contener
títulos, rutas, texto libre, snapshots, comandos aprobados o material sensible.
No aplica la allowlist del piloto ni bucketing/hashing. Enviarlo rompería el
consentimiento y contaminaría el dataset. Aunque parezca cómodo, no es una
exportación "más completa": es una violación del diseño de minimización.

Usa únicamente `journal export-telemetry` para outcome operativo. Si necesitas
depurar el harness, comparte stdout redactado o un informe concreto revisado,
nunca un backup.

## 8. Benchmark E1 (`results.json`)

`M13`/`M14` solo las produce `eval/benchmarks/v1/runner.mjs`. No ejecutes el
benchmark salvo instrucción explícita del owner: consume credenciales y gasto.
Si el owner lo organiza, conserva `results.json` crudo porque editarlo invalida
la evidencia. Antes de enviarlo, revisa que no contiene credenciales ni rutas
que no puedas compartir; si contiene algo sensible, no lo redactes a mano:
detén el envío y acuerda con el owner marcar la ejecución como no exportable.

## 9. Redacción de copias complementarias

El artefacto de telemetría ya está minimizado; no lo edites porque rompería su
`contentDigest`. Redacta solo copias complementarias dentro de
`pilot-export-review/`; nunca edites los originales de `.scopegrain/`.

1. Sustituye rutas absolutas y usuarios de máquina por `[redacted-path]`.
2. Sustituye nombres de proyecto, clientes y personas por `T01`, `T02`,
   `p-____` o `[redacted-name]`.
3. Elimina secretos y material de autenticación: tokens, cookies, claves PEM,
   valores `Bearer`, contraseñas y URLs con credenciales.
4. Elimina código, prompts, contenido de archivos y trazas que reproduzcan
   contenido sensible.
5. No alteres conteos, estados, marcas de tiempo ni valores de métricas: la
   redacción protege identidad y contenido, no maquilla resultados.
6. Si una métrica no puede verificarse sin exponer contenido sensible, usa
   `unavailable` y explica la limitación en `notes.md`.

## 10. Checklist antes de enviar

- [ ] Firmé el consentimiento del formulario y uso un Participant ID seudónimo.
- [ ] Ejecuté primero `journal export-telemetry` en dry-run y revisé el artefacto.
- [ ] Verifiqué el archivo con `journal verify-telemetry --fail-on-error`.
- [ ] La carpeta de envío contiene solo los archivos que revisé manualmente.
- [ ] No incluí un `.zip` de `.scopegrain/`, un backup ni el directorio completo.
- [ ] No incluí `.scopegrain/state/integrity/`, `verify-commands.json`,
      `context.md`, journal crudo, tareas crudas ni memory cruda.
- [ ] Busqué rutas absolutas, nombres de usuario, tokens, `Bearer`, claves PEM,
      URLs con credenciales y nombres comerciales en los archivos complementarios.
- [ ] `doctor-save-output.json` contiene el resumen final de `report save`.
- [ ] `metrics-cli.json` contiene la salida completa y revisada de `metrics`.
- [ ] `M01` usa un estado real del workflow y `M03`/`M04` proceden del artefacto.
- [ ] `M02` y `M05` proceden del log humano, no de estimaciones posteriores.
- [ ] Cualquier ausencia está declarada como `unavailable`; no completé huecos
      por inferencia.
- [ ] Confirmé el destinatario y el canal de envío con el owner.
