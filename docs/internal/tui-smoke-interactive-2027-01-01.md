# Smoke interactivo real de la TUI con plugins (2027-01-01)

Fecha: 2027-01-01. Worktree `spike/tui-smoke` (base `1abf21c2`, Windows, Node
v26.8.1, OpenCode v2.7.0). Continúa el smoke headless del
[2026-12-31](ux-smoke-viewer-tui-2026-12-31.md), que solo verificó arranque y
render con stdio redirigido. Aquí se condujo una sesión real por pseudo
terminal (ConPTY), con los 6 plugins instalados activos y con estado aislado
del checkout principal. No se escribió en el checkout principal ni en VantaDB,
no se instaló nada en el repo y no quedó ningún proceso del smoke en marcha.

## Método

- **PTY real:** Python 3.14.7 con `pywinpty` 3.1.2 (ConPTY) y `pyte` 0.8.2
  para reconstruir la pantalla desde ANSI. Instalados en un directorio
  temporal fuera del repo. Tamaño de terminal 160x48. No se usó `node-pty`
  porque su compilación nativa falló con el ABI de Node v26.8.1.
- **Lanzamiento:** `opencode --standalone` (servidor privado, sin tocar el
  servicio administrado del owner en el puerto 28894) en el worktree.
- **Aislamiento sin perder credenciales ni plugins:**
  - `USERPROFILE` y `HOME` temporales: capturan `ensemble.db`, sesiones,
    logs y caché del plugin Ensemble, que resuelve `~/.config/opencode`
    con `os.homedir()`.
  - `OPENCODE_CONFIG_DIR` temporal: copia de `opencode.json` (se retiró
    `mcp` para no lanzar servidores MCP ajenos; se conservaron `model`,
    `provider`, `permissions` y `plugins`), `commands/`, `opencode-quota/`
    (settings) y `plugins/` locales (`crit`, `opencode-loop.ts`,
    `subagent-reporter.ts`).
  - `OPENCODE_DB` temporal (el `opencode.db` del owner mide 3,16 GB).
  - `auth.json` y `mcp-auth.json` copiados al home temporal; nunca se
    imprimieron ni se incluyeron en la evidencia.
  - `~/.cache/opencode/npm` (717,6 MB) enlazado con junction de solo uso a
    la caché existente; los paquetes `@hueyexe/opencode-ensemble@0.21.5` y
    `@slkiser/opencode-quota@latest` se cargan desde ahí.
  - `LOCALAPPDATA` temporal en las corridas posteriores: el plugin
    `opencode-telemetry` ignora `HOME` y escribe
    `%LOCALAPPDATA%\opencode-telemetry\data.db`.
  - `OPENCODE_DISABLE_AUTOUPDATE=true`, `TERM=xterm-256color`; se
    eliminaron las variables `OPENCODE_*` heredadas de la sesión padre.
- **Entrada real:** teclas ANSI por el PTY (`ctrl+p` = `\x10`, `esc`,
  `tab`, flechas, `shift+tab` = `\x1b[Z`, texto y `enter`). Se tomaron
  capturas de pantalla en texto y transcripciones ANSI sin recortar.

Un primer intento con `opencode plugin list`/`debug config` sin
`--standalone` chocó con el puerto 28894 del servicio del owner y generó 3
líneas `level=ERROR` en el log del home temporal; no forman parte de las
sesiones PTY y no se repitieron tras usar `--standalone`.

## Plugins cargados

El log aislado (`home/.local/share/opencode/log/opencode.log`) registró en
cada arranque de servidor las 6 cargas:

| Plugin | Origen cargado |
| --- | --- |
| `@slkiser/opencode-quota` 6.2.1 | caché npm `@slkiser/opencode-quota/dist/index.js` |
| `@hueyexe/opencode-ensemble` 0.21.5 | caché npm `.../src/index.ts` |
| `opencode-telemetry` | `AppData/Roaming/npm/node_modules/opencode-telemetry/src/index.ts` |
| `crit` (local) | `cfg/plugins/crit/index.ts` |
| `opencode-loop` (local) | `cfg/plugins/opencode-loop.ts` |
| `subagent-reporter` (local) | `cfg/plugins/subagent-reporter.ts` |

Salvedad de aislamiento: la autodescubierta de plugins locales y de comandos
markdown usa el directorio de configuración (`OPENCODE_CONFIG_DIR`); se
comprobó que copiarlos solo en `HOME/.config/opencode` no los carga. Tras
corregirlo, `/loop-*`, `/scopegrain-*` y `/telemetry-*` aparecen en el
autocompletado `/`.

## Checklist interactivo (PTY real)

- **Arranque y render:** el prompt `Ask anything` aparece a los 3,4 s
  (12.733 bytes ANSI); a los 6 s la pantalla queda estable (17.349 bytes).
  Muestra `Build · DeepSeek V4.1 Flash 1214 Free`, la ruta del worktree,
  `shift+tab agents`, `ctrl+p commands` y `2.7.0`.
- **Paleta `ctrl+p`:** abre `Search commands`. Filtrar `quota` lista 4
  acciones (`Quota limits`, `Quota: settings`, `Quota status report`,
  `Quota usage: tokens and API cost`). `help` lista `Help`; `sidebar` lista
  `Sidebar` (Settings › Session), `Layout`, `Ask a side question`.
  `loop`, `telemetry`, `scopegrain`, `crit`, `reporter` y `subagent` no
  devuelven resultados en la paleta: los comandos markdown y los de
  `opencode-loop` solo se indexan en el autocompletado `/`.
- **Autocompletado `/`:** muestra `/loop`, `/loop-ask`, `/loop-cmd`,
  `/loop-now`, `/loop-dev`, `/loop-help`, `/loop-goal`, `/loop-stop`,
  `/loop-init`, `/loop-logs`; `/scopegrain-*` (alias y comandos del
  proyecto); `/telemetry-report` y `/telemetry-inspect` (escritos por el
  plugin de telemetría en `.opencode/commands/`).
- **Ajuste Sidebar:** en Settings › Session, `Sidebar = auto` ("Whether the
  sidebar shows when there is room"). En una sesión nueva sin mensajes no se
  dibuja sidebar. Tras enviar el primer mensaje aparece automáticamente.
- **Sesión normal:** se envió `Responde exactamente con una sola palabra: OK`
  con el modelo por defecto. Respuesta `OK` en 6,4 s a 195,7 tok/s (362
  tokens de salida); cabecera `46,667 tokens · 23% used · 3% cached`; chip
  `Build · DeepSeek V4.1 Flash 1214 Free · 6.4s · 195.7 tok/s`. Sin
  `pageerror` visible ni piezas corruptas en pantalla.
- **Sidebar tras la sesión:** `Context 46,667 tokens / 23% used / 3%
  cached`; `Quota left: OpenCode Go not checked yet, Ollama Cloud not
  checked yet`; `Session 44.8K (1.54K) in · 362 out`; widget de Ensemble:
  `Ensemble: no active team`; línea de estado inferior `46.7K (23%) · 3%
  cache`. Tras abrir la ventana de cuota, la línea de estado muestra
  `OpenRouter $0.04 +2`.
- **Ventana `/quota`:** antes de existir sesión responde `Open a session
  first: the quota window opens above its message box.` En sesión continua
  (`--continue`) abre `OpenCode Quota v6.2.1` con pestañas `Usage`, `Limits`,
  `Plugin`, `Settings`, `Layout`, `Colors`, `Providers`; `tab` recorre
  pestañas y `esc` cierra. Datos observados: OpenRouter `This month $0.04`,
  OpenCode Go `Sign in again`, Ollama Cloud `Purchased $0.00 left` (estado
  de credenciales del home aislado; no se verificó contra la sesión real del
  owner).
- **Toast de cuota:** en Settings › Toast (`Show quota toasts` activo,
  `After each reply: only when getting low`, `After a question: off`,
  `After compaction: on`, `When every provider fails: on`, `When a limit
  resets: off`, `Stays on screen: 9 s`) la página dispara una vista previa
  automática. Se capturó el toast arriba a la derecha con `OpenRouter 30d
  $0.04`, `OpenCode Go Sign in again`, `Ollama Cloud Purchased $0.00 left` y
  `Session 44.8K (1.54K) in · 362 out`. No apareció un toast espontáneo tras
  la respuesta porque el valor por defecto es `only when getting low` y
  ningún proveedor estaba por debajo del umbral.
- **Dashboard de Ensemble:** el puerto por defecto 4747 ya lo ocupaba el
  servicio preexistente del owner (PID 27028); el plugin lo trata como
  singleton y lo omite en silencio. Con un `.opencode/ensemble.json`
  temporal (`dashboardPort: 4750`) en el worktree, la instancia aislada
  sirvió: `GET /` 200 `text/html` con `<title>Ensemble</title>`; `GET
  /api/health` 200 `{"ensemble":true,"pid":17488}`; `GET /api/state` 200
  `{"version":1,"projects":[],"teams":[]}`. Al cerrar la TUI el puerto 4750
  quedó libre y el fichero temporal se retiró.
- **Reporter:** las 79 transcripciones ANSI de todas las corridas no
  contienen marcadores del reporter (`FINISHED]`, `Thinking:`, prefijo
  `Agente N:`). En V2 el plugin permanece callado salvo
  `SUBAGENT_REPORTER_ENABLED=1` (guard en `subagent-reporter.ts`), que no se
  activó; su carga server-side sí quedó registrada. La TUI no se corrompió
  en ninguna captura.
- **Telemetría:** además de cargarse y de escribir
  `.opencode/commands/telemetry-{inspect,report}.md` en el worktree
  (ignorados por git; reproducido y limpiado), no expone hooks de UI/toast
  en su código. En la primera sesión con `LOCALAPPDATA` real escribió en el
  `data.db` del owner (efecto lateral fuera del repo); en las corridas
  siguientes con `LOCALAPPDATA` temporal el `data.db` se creó dentro del
  directorio temporal.

## Evidencia de log

- 6 plugins cargados por arranque; durante las corridas PTY no hubo
  `level=ERROR`.
- Avisos repetidos por arranque (sin impacto funcional observado):
  - `WARN ... ignored unsupported agent fields ["metadata"]` para 7 de los
    15 agentes de `.opencode/agents` (`scopegrain-architect`,
    `-harness-maintainer`, `-release-engineer`, `-requirements-analyst`,
    `-researcher`, `-reviewer`, `-security-auditor`), justo los 7 agentes
    largos que combinan `permissions` y el bloque `metadata:`. El generador
    emite ese bloque en `src/hosts/native.mjs:918`; los 8 agentes cortos con
    `metadata:` al inicio no generaron aviso en este smoke.
  - `WARN ... legacy Electron .cjs GUI bundle is no longer supported;
    migrate to Psychoscript plugin.toml` para
    `@slkiser/opencode-quota.server`
    (`dist/gui-experimental.cjs`), dos veces por carga del plugin.

## Hallazgos y defectos

Severidad propuesta para triaje; ninguno se corrigió en `src/` porque esta
tarea solo tenía propiedad sobre `docs/**`, `tests/**` y `scripts/**`.

1. **Baja - Metadatos de agente ignorados con ruido en cada arranque
   (repo).** `src/hosts/native.mjs:918` escribe `metadata: generated-by /
   scopegrain-version / source` en el frontmatter de agentes; OpenCode
   v2.7.0 rechaza el campo en 7 agentes y registra `WARN` en cada inicio.
   Propuesta: tarea hija para emitir la procedencia como comentario HTML en
   OpenCode V2 (como ya se hace para Devin en `native.mjs:1201-1203`) o
   aceptar el aviso documentándolo, con test de frontmatter generado.
2. **Baja - Aviso de compatibilidad de `@slkiser/opencode-quota` 6.2.1 con
   OpenCode v2.7.0 (plugin externo).** El arranque registra el `WARN` de
   `legacy Electron .cjs GUI bundle` por `dist/gui-experimental.cjs`;
   funcionalmente la TUI, la ventana `/quota`, la sidebar, la línea de
   estado y el toast funcionan. Evidencia para tarea hacia el plugin:
   pluginID `@slkiser/opencode-quota.server`, ruta
   `node_modules/@slkiser/opencode-quota/dist/gui-experimental.cjs`.
3. **Baja - Fricción de primera sesión en `/quota` (plugin externo).** Sin
   sesión abierta la ventana muestra `Open a session first` en vez de datos;
   desaparece al crear la sesión. También la sidebar está en `auto` y no se
   dibuja hasta el primer mensaje, por lo que el widget de Ensemble y el
   panel de cuota no son visibles en la pantalla inicial.
4. **Informativo - Plugins del proyecto reproducen el defecto conocido
   701fc008.** `opencode-telemetry` vuelve a escribir
   `.opencode/commands/telemetry-{inspect,report}.md` (ignorados) con rutas
   absolutas; se retiraron tras el smoke.
5. **Informativo - Aislamiento de plugins.** `ensemble` resuelve
   `~/.config/opencode` con el home del proceso (no respeta
   `OPENCODE_CONFIG_DIR`) y `opencode-telemetry` usa `LOCALAPPDATA` en
   Windows (no respeta `HOME` ni `OPENCODE_DB`). Para aislar estado real hay
   que redirigir `USERPROFILE`/`HOME` y `LOCALAPPDATA`, además de
   `OPENCODE_CONFIG_DIR` y `OPENCODE_DB`.

## Limites

- Una sola sesión real con una respuesta corta (`OK`) sobre el modelo por
  defecto `opencode/deepseek-v4.1-flash-free`; no se probaron herramientas,
  subagentes reales, spawn/merge de Ensemble ni aprobaciones en TUI.
- El dashboard de Ensemble se probó en el puerto 4750 con `.opencode/ensemble.json`
  temporal; el comportamiento multinstancia en 4747 se observó como omisión
  silenciosa (singleton), sin medir avisos al usuario.
- El toast de cuota se verificó mediante la vista previa de Settings › Toast;
  no se provocó un toast espontáneo por umbral bajo ni por reinicio de límite.
- El estado de credenciales de cuota (OpenCode Go `Sign in again`) proviene
  de la copia del home aislado; no se comprobó contra la sesión del owner.
- `subagent-reporter` no se ejercitó con `SUBAGENT_REPORTER_ENABLED=1` ni con
  subagentes reales; la evidencia es código + ausencia de marcadores en 79
  transcripciones reales de TUI.
- La automatización es Windows/ConPTY con dependencias Python en un
  directorio temporal; no se añadió script al repo porque no es portable a
  CI.
- Durante la primera sesión, con `LOCALAPPDATA` aún sin redirigir, el
  `data.db` del owner en `%LOCALAPPDATA%\opencode-telemetry` recibió los
  eventos de esa sesión de prueba; no se revirtió ese archivo.

## Reproduccion

```text
python -m pip install --target <tmp>/pylib pywinpty pyte
# Preparar <tmp>/home (auth.json, models.json, .config/opencode/plugins)
# y <tmp>/cfg (opencode.json sin mcp, commands, opencode-quota, plugins)
# con USERPROFILE=<tmp>/home, OPENCODE_CONFIG_DIR=<tmp>/cfg,
# OPENCODE_DB=<tmp>/opencode.db, OPENCODE_DISABLE_AUTOUPDATE=true
opencode --standalone            # lanzado desde ConPTY con pywinpty
# Enviar ctrl+p, "/", "/loop", "/", "/quota", tab, esc, texto + enter
# Probar dashboard con GET /api/health en el puerto configurado
```

Ver tambien [Smoke UX real: viewer y TUI 2026-12-31](ux-smoke-viewer-tui-2026-12-31.md).
