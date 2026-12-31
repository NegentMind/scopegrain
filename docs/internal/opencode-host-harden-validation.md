# Validacion de endurecimiento del host OpenCode (2026-12-31)

Tarea `9789c4ee-aa88-44e2-bf85-96b273059a84` (rama `spike/opencode-host-harden`,
base `382969c2`). Objetivo: probar con `opencode` real la superficie de plugin
(`permission.evaluate`/`tool.execute.before`/`session.hook("context")`), la
mutabilidad de `event`, el comportamiento cuando `setup()` lanza, el cableado
`--min-risk` hasta el bridge instalado y la denegacion efectiva de las 30
herramientas MCP mutantes en el agente read-only.

## Entorno y fixtures

- Windows, Node.js v26.8.1, `opencode v2.7.0` (`opencode --version`).
- Modelos gratuitos usados en las sesiones reales:
  `opencode/deepseek-v4.1-flash-free` (hasta agotar la cuota gratuita con
  `provider.go-active` / HTTP 429) y `opencode/flint-v1.1-free` despues.
  Coste registrado por el host: `0`.
- Fixtures desechables bajo el directorio temporal de la sesion; ninguno toca
  el checkout principal. Las sesiones fueron `opencode run --standalone --auto
  --format json --model <gratuito>`.

## 1. Hooks reales, evento mutable y contexto

Fixture temporal con `.opencode/plugins/probe.js` que registra
`ctx.permission.hook('evaluate')`, `ctx.tool.hook('execute.before')` y
`ctx.session.hook('context')`, escribe un JSONL local y en
`permission.evaluate` con `action === 'edit'` muta `event.effect = 'deny'` y
`event.message = 'probe mutability deny'`. Prompt: pedir al modelo escribir
`probe-write.txt` con la tool `write`.

Observado en el log real (sesion `ses_d31c6d272ffeQQb7YlnylVvYow`):

- `setup` recibe un `ctx` con `permission.hook`, `tool.hook`, `session.hook` y
  `agent.transform` como funciones (claves observadas: `app`, `agent`,
  `command`, `integration`, `mcp`, `model`, `permission`, `plugin`, `session`,
  `shell`, `skill`, `storage`, `tool`, `websearch`, `worktree`...).
- Los tres hooks registran sin error.
- `session.hook("context")` recibe `{ sessionID, model, system, messages,
  options, agent, tools }`; `event.system` es un array mutable y
  `event.system.push({ type: 'text', ... })` funciona (`extensible: true`,
  `pushed: true`).
- `tool.execute.before` recibe `{ tool, info, codemode, sessionID, agent,
  messageID, id, input }` extensible; en el intento de escritura
  `tool: "write"`.
- `permission.evaluate` recibe `action: "edit"`, `resources:
  ["probe-write.txt"]`, `effect: "allow"`, objeto extensible con `effect`
  propio. Tras mutar `event.effect = "deny"` y `event.message`, la tool
  `write` termina en `state.status = "error"` con el mensaje
  `probe mutability deny` y `probe-write.txt` **no** se crea.

Con este fixture las hooks reales disparan, el objeto de evento es mutable y
la mutacion de `effect` se aplica de forma efectiva.

## 2. `setup()` que lanza (fail-open del arranque de plugin)

Fixture temporal con dos plugins: `marker.js` (solo registra que su `setup`
corrio) y `throws.js` (su `setup` lanza `Error('intentional setup failure
probe')`). Prompt real pidiendo escribir `thrown.txt`.

Observado (`ses_d31c69c7effeCxmq9WIqEQ7eYD` y repeticion con
`--print-logs --log-level error`):

- `marker` ejecuta su `setup`; `throws` entra en `setup` y lanza.
- OpenCode emite `level=WARN message="failed to load plugin"
  plugin.id=probe.throws cause="Cause([Die(Error: intentional setup failure
  probe)])"`.
- La sesion continua y termina con codigo 0; la tool `write` de `thrown.txt`
  se ejecuta y el archivo se crea.

Conclusion: en `opencode v2.7.0` un `setup()` que lanza **no** bloquea la
sesion ni las tools: el host omite el plugin que fallo y sigue (fail-open del
arranque de plugin). La garantia fail-closed del plugin es valida para el
bridge una vez el plugin esta cargado; ante un `setup` roto, el operador debe
verificar el estado instalado y que el plugin carga en su build. Esto corrige
el claim previo de que el plugin "falla al registrarse en vez de degradar a
funcionar sin gate".

## 3. Gate real con `--min-risk high`

Fixture desechable creado con el CLI del worktree:

- `node bin/scopegrain.mjs init --project <fixture> --defaults --apply`
- `node bin/scopegrain.mjs host activate --project <fixture> --host opencode
  --min-risk high --apply`
  - El bridge instalado `.opencode/scopegrain-gate-bridge.mjs` contiene
    `const RISK_MIN_RISK = "high";`.
- Tarea activa en `ACT` con `scope: ["src"]` (creada con metodologia
  `organic-sdd`) y `task activate --apply`.
- Sesion real (`opencode/deepseek-v4.1-flash-free`), sesion
  `ses_d31c3905cffeA65PaAfzY7HUJH`, pidiendo escribir `src/inside.txt` y
  `outside.txt`.

Resultado observado:

- `write outside.txt`: `state.status = "error"` con
  `scopegrain gate: decision=deny; state=ACT; action=edit; permitted=read,edit,propose; path=outside.txt (out-of-scope)`;
  el archivo no se crea.
- `write src/inside.txt`: completa y crea el archivo.
- `.scopegrain/state/gate-decisions.jsonl` registra `edit allow` para
  `src/inside.txt` y `edit deny` para `outside.txt`, ambos con el `taskId`
  activo.

## 4. Rol read-only y MCP mutante

En una sesion real `opencode v2.7.0` se observo el nombre de accion de
permiso que usa el host para tools MCP: con el servidor `scopegrain`,
`scopegrain_context` se evalua como accion `scopegrain_scopegrain_context` y
`scopegrain_note_create` como `scopegrain_scopegrain_note_create`
(`permission.evaluate`).

- Con las reglas `deny` sin prefijo (`scopegrain_note_create`) el agente
  `scopegrain-reviewer` recibio `effect: "allow"` para la accion real
  `scopegrain_scopegrain_note_create` y la tool mutante se ejecuto (fallo
  despues por `WORKSPACE_NOT_FOUND`, no por permisos). Es decir, la lista
  anterior no denegaba en vivo.
- Con las reglas prefijadas `scopegrain_scopegrain_*` en
  `policy/native-variants.json` y los agentes regenerados, una sesion real
  (`ses_d31babb8cffeQDV254toUjgylB`) pidio a `scopegrain-reviewer` devolver
  `Object.keys(tools.scopegrain)`: se expusieron **49 herramientas de solo
  lectura** y **0 de las 30 herramientas mutantes** (las 30 ausentes del
  toolset Code Mode); `scopegrain_note_create` respondio
  `Unknown tool`. Las tools de lectura (`note_get/list/search/links`,
  `status`, `context`, `memory_read`...) siguen disponibles.

Limites: renombrar la clave del servidor MCP en la configuracion de OpenCode
(otra distinta de `scopegrain`) invalida las reglas prefijadas; permisos de
servidores MCP de terceros y herramientas de red (`webfetch`, `websearch`) no
quedan aislados por este perfil; no se valido `v2.6.7` ni fuera de Windows.

## 5. Pruebas deterministas y comprobaciones ejecutadas

- `node --test tests/security-wave-tool-risk.test.mjs` (incluye CLI
  `--min-risk` -> bridge instalado, precedencia sobre el archivo de policy,
  rechazo `INVALID_ARGS`).
- `node --test tests/security-wave-readonly-mcp.test.mjs` (lista prefijada
  contra anotaciones WRITE del servidor, tabla efectiva, agentes normales sin
  denies, `POLICY_MALFORMED` fail-closed).
- `node --test tests/opencode-host-harden.test.mjs` (guardas de claims ES/EN
  y superficie CLI).
- `node --test tests/opencode-native-gate.test.mjs
  tests/opencode-gate-bypass-1fdebdcd.test.mjs
  tests/wave-opencode-hygiene.test.mjs tests/cli-lifecycle.test.mjs
  tests/docs-cli-drift.test.mjs`.
- `npm run lint:core`, `npm run typecheck:core`,
  `node scripts/generate-docs.mjs --check`,
  `node scripts/check-doc-claims.mjs`.

## Limites de esta validacion

- Windows, un proyecto por fixture y una ejecucion por caso; los modelos
  gratuitos son estocasticos y pueden devolver 429/limite de cuota (se
  documento el caso real `provider.go-active`).
- `opencode v2.6.7` no fue revalidado para hooks; fuera de Windows sigue
  pendiente.
- La API de plugin de OpenCode sigue sin una fuente oficial citada en este
  repositorio; lo observado es comportamiento de `v2.7.0`.
- El plugin no es un sandbox; un `setup()` que lanza deja el plugin sin
  cargar y la sesion continua (ver seccion 2).
- `readOnlyMcpDeny` depende de la clave de servidor `scopegrain`; MCP de
  terceros y red quedan fuera del perfil.
