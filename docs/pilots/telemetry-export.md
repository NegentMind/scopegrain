# Exportación de telemetría opt-in — piloto v1

Estado del tooling verificado en `scopegrain@0.1.1`: **no existe** un comando
`scopegrain telemetry export` ni un verbo `export` específico del piloto. Existe
`backup`, pero copia en bloque la configuración y los paths declarados; **no es
telemetría segura ni debe enviarse**. La exportación actual es manual y selectiva.

## 1. Genera evidencia local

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

## 2. Construye una carpeta de exportación manual

Crea fuera de `.scopegrain/` —preferiblemente fuera del repo— una carpeta revisable:

```text
pilot-export/
  telemetry-form.md
  participant-log.md
  doctor-save-output.json
  metrics-cli.json
  task-extracts/
    T01.redacted.json
    T02.redacted.json
  notes.md
```

Contenido mínimo: copias rellenadas de [`telemetry-form.md`](telemetry-form.md)
y [`participant-log-template.md`](participant-log-template.md); stdout completo
de `report save` y de `metrics`; extractos manuales opcionales de tareas (§3);
y `notes.md` con limitaciones, incidentes y campos `unavailable`.

## 3. Extractos manuales de tareas (auxiliares, no sustituyen al runner)

Puedes inspeccionar tareas locales con:

```powershell
scopegrain task list --project .
scopegrain task show --project . <UUID>
```

La salida de `task show` puede contener título, contrato, scope, evidencia y
notas. **No la envíes cruda.** Si quieres aportar evidencia auxiliar, crea a mano
un JSON por tarea copiando solo esta whitelist:

```json
{
  "taskId": "<uuid>", "state": "CLOSE", "createdAt": "<iso>",
  "updatedAt": "<iso>", "revision": 0,
  "history": [
    { "at": "<iso>", "event": "transition", "from": "ACT", "to": "VERIFY", "revision": 1 }
  ]
}
```

En `history.event` solo se copian `created`, `transition`, `meta-update`,
`authorized` o `reassessed`; en cada entrada solo `at`, `event`, `from`, `to` y `revision`.

Omite siempre `title`, `contract`, `scope`, `methodology`, `verification`,
`review`, `notes`, `analysis`, `actor`, `reference`, `fields`, `runId` y
cualquier clave no listada. El extracto permite auditar transiciones y reworks,
pero al ser una extracción manual **no eleva `M03`/`M04` a fuente `runner`**.
Hasta que exista un exportador CLI de outcomes, declara `M03` y `M04` como
`unavailable` salvo enmienda previa registrada en `validation-criteria.md` §9.

## 4. Qué incluir y excluir de `.scopegrain/`

Regla por defecto: **ningún archivo crudo de `.scopegrain/` se incluye**. La
única excepción opcional es una copia redactada del informe de `doctor` si el
owner la necesita para auditar `M11`.

| Ruta | Decisión |
|---|---|
| `.scopegrain/reports/<timestamp>-status.json` | opcional, solo copia redactada; el stdout de `report save` es el mínimo |
| `.scopegrain/config.json` | excluir por defecto; aporta poco y puede revelar nombres/rutas |
| `.scopegrain/context.md` | excluir siempre: conocimiento persistente del usuario |
| `.scopegrain/state/integrity/**` | excluir siempre: material de firma del journal, incluida la clave privada |
| `.scopegrain/state/verify-commands.json` | excluir siempre: comandos aprobados y rutas locales |
| `.scopegrain/state/journal/**` | excluir crudo: operaciones y snapshots pueden contener documentos completos |
| `.scopegrain/tasks/**` | excluir crudo: títulos, contratos, scope, evidencia y notas |
| `.scopegrain/memory/**` | excluir crudo: JSONL con texto libre, títulos, resúmenes o rutas |
| `.scopegrain/plans/**`, `research/**`, `decisions/**` | excluir crudo: artefactos de texto libre |
| `.scopegrain/state/cache/**` | excluir: índices de estructura y nombres de archivos |
| `.scopegrain/integrations/**`, `.scopegrain/vantadb.json` | excluir: rutas absolutas machine-local |
| Cualquier backup generado con `scopegrain backup` | excluir: es un volcado amplio, no telemetría selectiva |
| Cualquier ruta no listada | excluir por defecto y preguntar antes de añadirla |

## 5. Benchmark E1 (`results.json`)

`M13`/`M14` solo las produce `eval/benchmarks/v1/runner.mjs`. No ejecutes el
benchmark salvo instrucción explícita del owner: consume credenciales y gasto.
Si el owner lo organiza, conserva `results.json` crudo porque editarlo invalida
la evidencia. Antes de enviarlo, revisa que no contiene credenciales ni rutas
que no puedas compartir; si contiene algo sensible, no lo redactes a mano:
detén el envío y acuerda con el owner marcar la ejecución como no exportable.

## 6. Redacción de copias

Redacta solo copias dentro de `pilot-export/`; nunca edites los originales de
`.scopegrain/`.

1. Sustituye rutas absolutas y usuarios de máquina por `[redacted-path]`.
2. Sustituye nombres de proyecto, clientes y personas por `T01`, `T02`, `p-____`
   o `[redacted-name]`.
3. Elimina secretos y material de autenticación: tokens, cookies, claves PEM,
   valores `Bearer`, contraseñas y URLs con credenciales.
4. Elimina código, prompts, contenido de archivos y trazas que reproduzcan
   contenido sensible.
5. No alteres conteos, estados, marcas de tiempo ni valores de métricas: la
   redacción protege identidad y contenido, no maquilla resultados.
6. Si una métrica no puede verificarse sin exponer contenido sensible, usa
   `unavailable` y explica la limitación en `notes.md`.

## 7. Checklist antes de enviar

- [ ] Firmé el consentimiento del formulario y uso un Participant ID seudónimo.
- [ ] La carpeta contiene solo los archivos que revisé manualmente.
- [ ] No incluí un `.zip` de `.scopegrain/`, un backup ni el directorio completo.
- [ ] No incluí `.scopegrain/state/integrity/`, `verify-commands.json`,
      `context.md`, journal crudo, tareas crudas ni memory cruda.
- [ ] Busqué rutas absolutas, nombres de usuario, tokens, `Bearer`, claves PEM,
      URLs con credenciales y nombres comerciales.
- [ ] `doctor-save-output.json` contiene el resumen final de `report save`.
- [ ] `metrics-cli.json` contiene la salida completa y revisada de `metrics`.
- [ ] `M03`/`M04` están como `unavailable` si no existe exportación runner real.
- [ ] `M02` y `M05` proceden del log humano, no de estimaciones posteriores.
- [ ] Cualquier ausencia está declarada como `unavailable`; no completé huecos
      por inferencia.
- [ ] Confirmé el destinatario y el canal de envío con el owner.
