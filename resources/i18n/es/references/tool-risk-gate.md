# Gate de riesgo de herramientas y retención pre-tool para OpenCode (experimental)

Estado: **experimental (tarea 370), opt-in**. Esta referencia documenta una
extensión de scoring de riesgo determinista y retención pre-tool para el
adaptador de gate de OpenCode existente (`src/hosts/gate-proposal.mjs`, el
plugin generado permission/evaluate y el bridge). No cambia nada salvo que
el llamante del render opte explícitamente con `toolRisk: { minRisk }`.
Ningún host se activa por este documento, y nada de esto es un sandbox:
como el gate 552/553 que extiende, es control de flujo no adversarial.

## Qué es y qué no es

- **Es**: un scoring tipado y determinista de la superficie que una tool
  call está a punto de tocar (clase de herramienta, rutas/recursos y
  cualquier texto de comando que transporte el payload del host), una
  regla `min_risk` que mapea la puntuación al vocabulario existente del
  gate (`allow`/`deny`/`ask`), y una cola de retenciones persistida y
  append-only en disco. Las retenciones se aplican *antes* de que la
  herramienta se ejecute en las rutas cubiertas de OpenCode.
- **No es**: un clasificador LLM (ningún modelo corre en el camino
  caliente), un interceptor de shell con cobertura garantizada (ver
  §Límites), una bóveda de credenciales ni un servicio de liberación. La
  liberación en la ruta generada de OpenCode es la propia respuesta de
  permiso del operador en el host; la API de cola de la librería
  (`releaseRiskHold`) existe para la tooling de escritorio que consume el
  mismo fichero de cola.

## Dónde aplica (la ruta cubierta)

El render es opt-in por superficie de host y en esta entrega está cableado
solo para OpenCode:

- `renderGateArtifacts({ hosts: ['opencode'], toolRisk: { minRisk: 'high' } })`
  incrusta `RISK_MIN_RISK = "high"` y el código del scorer en el bridge
  generado. El plugin generado no lleva ningún flag de riesgo: reenvía
  cada evento edit/exec al bridge, donde el scoring solo endurece la
  decisión del gate. Sin `toolRisk`, el bridge se renderiza desactivado
  (`null`) y el comportamiento es el gate previo a la 370. Un `minRisk`
  inválido hace fallar el render.
- `permission.evaluate`: eventos edit como antes; los eventos `bash`
  también se reenvían para scoring cuando está activado. Una retención
  endurece el efecto del host (`allow` -> `ask`, o `deny` para crítico) y
  nunca debilita un `deny` ya existente del host.
- Fallback `execute.before`: herramientas edit como antes, más
  `bash`/`shell` cuando está activado. Una decisión del bridge distinta
  de allow lanza antes de que corra el cuerpo de la herramienta: ese
  lanzamiento *es* la retención en esta superficie.
- Los bridges de Devin/Antigravity renderizan el scorer desactivado; la
  propuesta manual de Claude nunca invoca el bridge y queda intacta.

## Scoring (tipado, determinista, sin LLM)

`scoreToolRisk({ tool, action, resources, paths, input, command, commands })`
devuelve `{ level, score, reasons, tool }` con un conjunto cerrado de
niveles `low < medium < high < critical`. Misma entrada, misma salida.
Clases de patrón (códigos de motivo entre paréntesis):

| Superficie | Ejemplos | Nivel mínimo |
|---|---|---|
| Herramienta edit-class, rutas ordinarias (`edit-class`) | `write src/feature.mjs` | low |
| Multi-superficie (`multi-surface`, `mass-surface`) | 8+ rutas; 25+ rutas | medium; high |
| Clase shell, superficie no clasificable (`shell-class`, `unclassified-surface`) | `ls -la`; payload vacío | medium |
| Rutas de material de credenciales (`credential-file`) | `credentials.json`, `api_secret.yaml` | high |
| Material de claves / ficheros env (`credential-file`) | `.env.local`, `~/.ssh/id_rsa`, `*.pem` | critical |
| Borrado recursivo (`rm-recursive`, `rm-recursive-broad`) | `rm -r build/`; `rm -rf /`, `rm -rf ~/` | high; critical |
| Escalada de privilegios (`sudo`, `sudo-destructive`) | `sudo systemctl restart x`; `sudo rm …` | high; critical |
| Force-push (`force-push`, `force-push-unscoped`) | `git push --force origin feature-x`; `git push --force`, `--force … main` | high; critical |
| Exfiltración / download-exec (`credential-exfiltration`, `credential-access`, `network-upload`, `download-exec`) | `cat .env \| curl -d @- …`; `curl … \| sh` | critical; high |
| Disco / permisos / energía (`disk-destroy`, `permissive-mode`, `power-control`) | `dd if=…`, `chmod 777`, `shutdown` | critical; high |
| Git destructivo, workflows CI, traversal (`git-destructive`, `ci-workflow`, `path-traversal`) | `git reset --hard`, `.github/workflows/*`, `src/../x` | medium |

El scorer es deliberadamente por patrones: sube el *suelo* para las
superficies reconocidas y no puede probar que una superficie sea segura.
La ofuscación, la indirección o una forma de payload que el host no
reenvíe pueden evadirlo (§Límites). Las superficies desconocidas puntúan
`medium`, nunca `low` por defecto cuando no hay nada que clasificar.

## Mapeo de decisión (regla `min_risk`)

`riskThresholdDecision(level, minRisk)`:

- por debajo de `minRisk` -> `none`: la decisión existente de `task gate`
  se mantiene intacta (incluidos el chequeo de scope 552 y el log de
  decisiones 553);
- en o por encima de `minRisk` -> `hold`: la llamada queda retenida como
  `ask` (el host pregunta; en `execute.before` el handler lanza);
- `critical` en o por encima del umbral -> `deny`: fail-closed inmediato,
  sin ruta de liberación en la ruta generada del plugin;
- `minRisk: null` (render por defecto) -> `none` para todo nivel.

Los timeouts siguen siendo fail-closed en cada capa: deadline del bridge
(`TIMEOUT_MS`), deadline del plugin y —para la cola persistida— la
expiración de la retención. Una retención expirada deriva `deny`,
incluido para `critical`; la expiración nunca deriva allow.

## Cola de retenciones persistida

Las retenciones se añaden *antes* de emitir la decisión ask/deny, a
`<paths.state>/gate-holds.jsonl`: una línea JSON por transición
(`held` / `released` / `expired`); la entrada efectiva es la última línea
por id:

- esquema cerrado: `schemaVersion`, `kind`, `id`, `at`, `actor`, `host`,
  `tool`, `level`, `reasons`, `paths`, `status`, `expiresAt`,
  `holdDigest`, `releaseDigest`;
- **actor en cada línea** (p. ej. `opencode:ses_…` cuando la sube el
  bridge, `desk:operator` cuando se libera en el escritorio); solo se
  guardan *digests* de credenciales — nunca el token ni el texto plano de
  la credencial;
- TTL por nivel (medium 30 min, high 15 min, critical 5 min);
- seguridad ante crash: el registro está en disco antes de que vuelva la
  decisión, así que matar el proceso que retiene deja un registro
  `held` atrás y un lector fresco sigue derivando `ask`/`deny` — nunca
  `allow`. Un crash puede retrasar una liberación; nunca puede fabricar
  una;
- si el propio append a la cola falla, el bridge deniega fail-closed:
  una retención que no puede persistirse no se libera a ejecución.

Este fichero deliberadamente **no es** el log de decisiones 553.
`gate-decisions.jsonl` (con cadena hash, leído vía
`memory list --log gate-decisions`) sigue registrando cada resultado de
`task gate` que el bridge evalúa; la cola de retenciones registra las
retenciones de riesgo y sus liberaciones. Ambas pistas de auditoría se
componen: gana la decisión más estricta (gate `deny`/`error` > riesgo
`deny` > riesgo `ask` > gate `ask`/`allow`).

### Separación de la credencial de liberación (nominal, delegada)

La liberación se modela como exigir una credencial (`desk`/`answer`)
distinta del token que subió la retención — pero el mecanismo es
nominal, no autenticación del escritorio. `releaseRiskHold({ id, actor, credential })`
solo comprueba que sha256(`credential`) difiere del `holdDigest`
almacenado (`RISK_HOLD_CREDENTIAL_NOT_SEPARATE`): cualquier otro string
no vacío lo satisface, el actor es autodeclarado y nada autentica a
quien presente una credencial en el escritorio. También rechaza
retenciones expiradas (`RISK_HOLD_EXPIRED`, añadiendo la transición
`expired`) y registra el actor liberador de forma append-only. Bajo el
modelo no adversarial declarado (control de flujo, no un sandbox) esta
separación es una guarda contra la autoliberación accidental, no una
frontera de seguridad frente a un proceso hostil; endurecerla hacia una
autenticación real del escritorio sería otra tarea.

En la ruta generada de OpenCode `releaseRiskHold` nunca se llama: la
«credencial» es el operador que responde al prompt de permiso del host
ante un `ask`, delegando la separación al host, y no se añade ninguna
línea `released` a la cola — la retención queda `held` hasta expirar
incluso después de que el host ejecute. Una puntuación crítica deniega
directamente (sin prompt que responder, y un `deny` de riesgo también
gana sobre un `ask` del gate). En el fallback `execute.before` el plugin
no envía `sessionID`, así que el bridge sube la retención con el token
predecible del host (`opencode`); su digest se almacena, pero esa
predictibilidad es otra razón para no leer este seam como
autenticación.

## Relación con la semántica cerrada 552/553/643/644

Nada de esto la debilita: el stdin ilegible sigue denegando sin evaluación
del gate (643); cada ruta extraída sigue evaluándose dentro del deadline
compartido del bridge (643); la degradación declarada sin ruta sigue
siendo action-only (552); los fallos de registro siguen siendo visibles
sin invertir decisiones (644). El scorer solo *endurece*: `allow` ->
`ask` en el umbral, y `ask` -> `deny` para una superficie crítica. Con
el opt-in desactivado, los artefactos generados se renderizan desactivados y
todas las suites cubiertas se comportan como antes.

## Límites — qué NO cubre esto

- **El reenvío del host es la frontera de cobertura.** El scorer ve solo
  lo que transporta el payload de OpenCode (`tool`, `resources`, `input`,
  `command`). La forma real del evento `permission.evaluate` 2.3.2 para
  superficies `bash` (qué campos transportan el comando) **no está
  verificada** contra una sesión real del host en esta tarea; los tests
  fabrican eventos y conducen el plugin+bridge generados reales. La
  ejecución shell por superficies que no reenvíen un comando no queda
  interceptada.
- **Las herramientas MCP, las llamadas de red y las acciones de UI del
  host no quedan interceptadas**, igual que con el gate base. Los patrones
  de exfiltración del scorer solo disparan cuando la superficie
  comando/ruta llega al bridge.
- **Los patrones son evadibles.** La codificación, los alias, scripts ya
  presentes en disco y la indirección en varios pasos pueden rodear una
  lista determinista de patrones. Este gate es control de flujo, no un
  sandbox ni un sistema DLP; no leas una puntuación `low` como prueba de
  seguridad.
- **Otros hosts no están cableados.** Los bridges de Devin/Antigravity
  renderizan el scorer desactivado; las propuestas de Claude/Codex no
  cambian. Una futura superficie de host necesita verificar su propio
  reenvío antes de activarse.
- **Crítico significa deny.** En la ruta generada no hay deliberadamente
  liberación de escritorio para una puntuación crítica; desbloquear tal
  llamada es una decisión humana fuera de la tool call (corregir el
  comando/la ruta y reintentar), no una aprobación en banda.
- **Los appends del bridge no llevan lock.** El bridge generado de un solo
  disparo hace un único append por retención (los appends de librería sí
  toman el lock verificado); retenciones muy concurrentes de procesos
  bridge paralelos comparten el fichero sin disciplina de lock: las
  líneas son escrituras completas, pero el orden bajo concurrencia real
  es best-effort. El log de decisiones 553 sigue siendo la pista de
  auditoría con disciplina de lock.
- **Las rutas se guardan acotadas** (64 rutas, 1024 caracteres cada una,
  caracteres de control eliminados) y los motivos son solo códigos; el
  texto del comando en sí nunca se escribe en la cola.

## Reproducción

```
node --test tests/gate-risk-hold.test.mjs
node --test tests/gate-channel.test.mjs tests/gate-path.test.mjs tests/gate-bridge-hardening.test.mjs tests/gate-decisions.test.mjs
```

La primera suite cubre el scoring por clase, el mapeo de umbral, la
persistencia/separación de credencial/expiración de la cola, un proceso
que retiene asesinado (la retención sobrevive y sigue derivando `ask`),
el render desactivado por defecto y la aplicación de la retención por el
plugin+bridge generados antes de ejecutar la herramienta.
