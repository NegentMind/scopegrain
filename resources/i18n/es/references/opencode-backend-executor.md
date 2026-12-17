# Ejecutor backend de OpenCode — Evidencia del spike (experimental)

Estado: **spike experimental (tarea 367), solo evidencia**. Esta
referencia registra el comportamiento *observado* del sustrato del
backend ejecutor para el runner externo de la ruta 2 (tarea 368) y las
probes de capacidad (tarea 413). No autoriza código de runner, arranque
de servicio ni activación de host. Las afirmaciones se etiquetan:

- **Observado (ejecutado)** — producido por un comando real en este
  spike, con la salida literal registrada abajo.
- **Observado (sesión previa, no re-ejecutado)** — leído de
  `.scopegrain/research/ecosistema-orquestacion-2026-12-11.md`; este
  spike no lo re-ejecutó.
- **NO verificado** — explícitamente no ejecutado aquí; se indica el motivo.
- **Declarado (contrato Scopegrain)** — propuesta para las tareas
  368/413, no un hecho sobre OpenCode.

## Qué es y qué no es este spike

- **Es**: un experimento de ciclo de vida de procesos desechable y
  repetible (el test del spike `tests/runner-backend-spike.test.mjs` se
  retiró con el runner interno, tarea 760; sus 6 tests se registran
  abajo) más probes de CLI de solo lectura (`--version` / `--help`),
  ejecutado el 2026-12-11 en win32.
- **No es**: código de runner (contrato: «sin codigo de runner en este
  lote»), un driver de sesiones HTTP, ni una integración pineada de
  `@opencode/client`. No se arrancó ni se contactó ningún servicio de
  OpenCode, y no se instaló ningún paquete; ver §No verificado.

## Entorno (Observado, ejecutado 2026-12-11)

| Probe | Resultado literal |
|---|---|
| `node --version` | `v26.8.1` |
| `npm --version` | `11.6.0` |
| `opencode --version` | `opencode v2.3.2` |
| `@opencode/cli` global (`%APPDATA%\npm\node_modules\@opencode\cli\package.json`) | `version=2.3.2`, sin entradas `dependencies` (binario nativo) |
| `npm ls @opencode/client` (proyecto) | vacío — cliente **no instalado** localmente |
| `node_modules/@opencode` local | el directorio existe, sin paquetes dentro |
| `@opencode` global | solo `cli` — tampoco hay cliente global |

Consecuencia: la versión de `@opencode/client` compatible con la CLI
2.3.2 **no pudo pinearse desde artefactos instalados** — no hay ninguno.
La afirmación del contrato de que npm sirve 2.5.1 **no se re-verificó**
(sin acceso a red autorizado para este spike). El pineado sigue abierto
(§Predicado de skew de versión).

## Superficie CLI (Observado, ejecutado vía `--help`, solo lectura)

`opencode --help` (v2.3.2) lista, entre otros: `run`, `serve` («Start
the v2 API and web server»), `session`, `api` («Make a request to the
running server»), `service`, `acp`, `models`, `upgrade`.

- `opencode run --help`: `--session <id>` (crear si no existe),
  `--worktree [=name]` (sesión nueva en un worktree git nuevo),
  `--format default|json`, `--archived` («useful for scripted or CI
  runs»), `--fork`, `--auto` («Auto-approve permissions that are not
  explicitly denied» — nunca debe ser el defecto del runner, según la
  frontera de runner en `docs/product-contract.md`), `--model`,
  `--agent`. Flags globales en cada subcomando: `--standalone` («Run
  with a private server instead of the background service»),
  `--server <URL>`.
- `opencode serve --help`: `--hostname`, `--port`, `--cors` (repetible),
  `--service`, `--stdio`. Ejecutar `serve` arranca un servicio y **no**
  se hizo aquí.
- `opencode session --help`: subcomandos `list`, `delete`, `export`,
  `import`.
- `opencode api --help`: un operation ID de la OpenAPI **o**
  `method path` contra el servidor en ejecución; `--data`, `--header`,
  `--param`.

Son textos de ayuda, no comportamiento: cuáles bloquean, hacen
streaming o devuelven qué formas **no está verificado** por este spike.

## Ciclo de vida de procesos (Observado, ejecutado — el test del spike)

Test del spike (retirado con el runner interno, tarea 760) — **6/6 pass,
dos veces** (1,6 s y 2,2 s de pared). El test spawneaba hijos `node -e`
reales; sin mocks. Observaciones literales en win32:

| Caso | Observado `{code, signal, elapsedMs}` | Significado |
|---|---|---|
| Salida normal | `code 0`, `signal null`, stdout verbatim | `close` resuelve tras vaciar stdio |
| Salida 7 + stderr | `code 7`, `signal null`, stderr verbatim | Los códigos ≠0 se propagan intactos |
| Binario inexistente | evento `error` `ENOENT` en ~7 ms | El fallo de spawn es un evento, no un cuelgue |
| Kill por timeout (timer 400 ms, sleeper) | dos corridas: `{code:1, signal:null, elapsedMs:743}` y `{1, null, 736}`; stdout parcial (`partial-ready\n`) ya vaciado | El kill en win32 sale como código 1, nunca como señal |
| Interrupción desde otro proceso (`taskkill /F` por pid file) | `{1, null, 348}` y `{1, null, 443}` | La interrupción cross-proceso resuelve la espera |
| Kill de árbol (`taskkill /PID <parent> /T /F`, padre+nieto) | `{1, null, 484}` y `{1, null, 498}`; **ambos** pids muertos dentro del poll de 3 s | `/T` recorre el árbol de verdad en win32 |

Semántica derivada (Observado, win32 / Node 26):

1. `child.kill()` / `taskkill /F` no tienen **semántica SIGTERM**:
   `signal` es siempre `null`, `code` es `1`. La lógica del runner no
   debe esperar un nombre de señal en win32.
2. `taskkill /T /F <pid>` es suficiente y necesario para limpiar el
   árbol: matar solo el padre dejaría huérfano al nieto (asertado vivo
   antes y muerto después, en el test).
3. La muerte no es instantánea: el test hace poll de
   `process.kill(pid, 0)` cada 50 ms con presupuesto de 3 s. Un runner
   debe hacer poll, no asumir.
4. El stdout escrito antes del kill **sí se captura** (`close` después
   de `exit`); un runner que solo escuche `exit` lo perdería.
5. El fallo de spawn (`ENOENT`) ni cuelga ni resuelve `close` con un
   código: el evento `error` es el único canal.

## Secuencia mínima para el sustrato del runner (Declarado)

Para la ruta por job `opencode run --standalone` (frontera de runner
del contrato de producto), el sustrato probado es:

```
probe: opencode --version == expectativa pineada       (abortar si no)
spawn: opencode run --standalone --format json ...    (nunca --auto por defecto)
wait:  recoger stdout/stderr; resolver en 'close'
       ┬ normal: los códigos 0/7 se propagan verbatim
       ├ timeout/stall: taskkill /PID <pid> /T /F, luego poll de muerte ≤3s
       └ error de spawn: aflorar ENOENT al instante, nunca colgar
```

Para la ruta HTTP compartida, la secuencia **preparada pero NO
ejecutada** aquí (la tarea 413 debe correrla cuando se autoricen
servicio + cliente): probe de versión (`GET /api/info` y/o predicado
CLI `--version`) → probe de capacidad (inventario `/openapi.json`) →
crear sesión en location/worktree → prompt con entrega en cola →
espera (wait experimental o eventos) → interrupción desde otro proceso
→ respuesta a `permission.asked` (`once`/`reject`) → probe de
coste/tokens → interrupción por presupuesto.

## Matriz de capacidades (insumo para la tarea 413)

| Capacidad | Estado |
|---|---|
| CLI presente y versionada (2.3.2) | **Observado (ejecutado)** — `opencode --version` |
| Flags `run --standalone` / `--server` / `--worktree` / `--format json` / `--archived` existen | **Observado (ejecutado)** — salida de `run --help` |
| `session list/delete/export/import`, `api <operation\|method path>` | **Observado (ejecutado)** — solo salida de help |
| Servicio compartido alcanzable en `127.0.0.1:28894`, `/api/info` → v2.3.2 | **Observado (sesión previa, no re-ejecutado)** — `.scopegrain/research/ecosistema-orquestacion-2026-12-11.md:20-22`; este spike no arrancó ni contactó servicio alguno |
| Crear sesión HTTP / cola de prompt / wait experimental / eventos | **NO verificado** — sin servicio arrancado ni cliente instalado (permisos) |
| Interrumpir desde otro proceso vía HTTP | **NO verificado** vía HTTP; el equivalente a nivel de proceso **sí verificado** (`taskkill /F`, tabla arriba) |
| Respuesta a `permission.asked` (`once`/`reject`) | **NO verificado** |
| Probe de coste/tokens e interrupción por presupuesto | **NO verificado** |
| Pin de `@opencode/client` compatible con 2.3.2 | **NO verificado** — paquete ausente local y global; latest de npm sin verificar offline |

## Predicado de skew de versión (Declarado — para 413/368)

Antes de despachar cualquier job, el runner debe abortar el arranque
salvo que ambas cosas se cumplan: (a) `opencode --version` iguala la
versión CLI pineada, y (b) el par cliente/servidor concuerda en
versión (versión reportada por el servidor == versión del paquete
cliente). Un mismatch es un stop duro registrado como evidencia, nunca
un «seguir en silencio»: es la regla de aceptación de 413 («abortar el
arranque del runner si una capacidad critica falta») aplicada a
versiones. El pin concreto (cliente x.y.z para CLI 2.3.2) **sigue sin
conocerse** y debe producirlo 413 con autorización de red/instalación;
este spike solo prueba que las entradas del predicado son observables
(`--version` en decenas de ms, sin servicio).

## Routing de backend por tarea (Declarado — tarea 410)

La elección de dónde corre una tarea viaja en el registro de la
tarea/plan, no en config global, y un runner externo la respeta sin
downgrade silencioso (el módulo de routing interno se retiró con el
runner, tarea 760; el contrato de runner externo conserva la disciplina
de declaración):

- Formas de declaración (exactamente una por registro): `backend` (+
  `endpoint` opcional en el nivel superior), o anidado
  `routing: { backend, endpoint? }`. Declarar ambas formas es un error
  de configuración por registro ambiguo.
- Precedencia: registro de la tarea → registro del proyecto → defecto
  `local`.
- `remote` es alias de `ssh`; el vocabulario de routing es exactamente
  `local`/`ssh`/`cloud` (`docker` es un sustrato sandbox, no un backend).
- `ssh` exige un `endpoint` declarado (host destino); `local` lo
  rechaza. Backends desconocidos, endpoints malformados y claves de
  regla desconocidas — `fallback` incluida, porque reubicar nunca es
  una regla — son errores de configuración
  `BACKEND_ROUTING_INVALID_RULE` sin efectos.

| Declaración | Resuelve a | En esta máquina hoy |
|---|---|---|
| *(nada declarado)* | `local` → provider local | **Real**: provider de procesos del SO (372); los jobs ejecutan |
| Declara el proyecto, la tarea no | el backend del proyecto | Las mismas reglas de disponibilidad de abajo |
| `{backend:'local'}` | provider `local` | **Real** |
| `{backend:'ssh'\|'remote', endpoint}` | `ssh` → provider remote | Stub declarado: `create` rechaza `SANDBOX_PROVIDER_NOT_IMPLEMENTED`; el routing lo aflora como `BACKEND_ROUTING_PROVIDER_NOT_IMPLEMENTED`. Tarea bloqueada; **nunca reubicada a local**; nada ejecuta |
| `{backend:'cloud', endpoint?}` | `cloud` → provider `cloud` | Sin provider cableado → `BACKEND_ROUTING_BACKEND_UNAVAILABLE`; tarea bloqueada, nada ejecuta |
| Malformada / desconocida / ambigua | — | `BACKEND_ROUTING_INVALID_RULE`; no se toca ningún provider |

Notas y límites (sin maquillaje): la disponibilidad es dato — registrar
un provider `cloud` (o ssh) real hace que la misma declaración enrute a
él (probado con fakes registrados en los tests); los fallos del provider
que no sean not-implemented se propagan sin envoltura. El routing elige
solo entre providers sandbox de la 372: `ssh` aquí es el hueco del
provider remote, **no** un transporte ssh ni el núcleo HTTP de OpenCode,
que sigue sin autorizar y sin verificar (§Huecos abiertos, 367 STALL).

## Reproducción

```
opencode --version                                       # opencode v2.3.2
opencode run --help                                      # superficie de flags arriba
npm ls @opencode/client                                  # (vacío) en este proyecto
```

Nota de higiene de suite (Observado, ejecutado): las baselines
intocadas `tests/owned-specifications.test.mjs` (16/17 pass) y
`tests/security-spawn.test.mjs` (10/11 pass, test que falla en la
línea 192) ya están en rojo en HEAD limpio `e0979f7` en un worktree
aislado, idénticas con y sin este spike. Son preexistentes y fuera del
alcance de esta tarea; nada de aquí las modifica.

## Huecos abiertos (explícitos, sin maquillaje)

1. La semántica HTTP (sesión/wait/interrupt/permission/coste) — el
   núcleo del contrato 367 — sigue sin ejecutar a la espera de
   autorización de servicio+cliente; el sustrato a nivel de proceso
   que la soporta sí está verificado.
2. Pin de cliente para 2.3.2 desconocido (§Predicado de skew de versión).
3. Job extremo a extremo real con `--standalone` (turno real de modelo
   en un worktree) sin ejecutar; solo se probó el sustrato
   spawn/wait/kill alrededor de un hijo `node`. La aceptación de 368
   (sesión real barata) aún debe esa corrida.
4. Comportamiento fuera de win32 inobservado (el test de kill de árbol
   se auto-salta fuera de win32).
