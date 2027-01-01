---
title: Proyecciones de hosts nativos y limites
kind: guide
---
# Proyecciones de hosts nativos

Scopegrain comparte procedimientos canonicos y snapshots de proyecto entre
diecisiete hosts conocidos (registro `KNOWN_HOSTS`), incluidos el host
provisional admitido (Hermes) y el adaptador de reserva `generic` no
certificado (scaffold para hosts MCP stdio sin adaptador dedicado). Los
archivos nativos son puentes delgados, no implementaciones mantenidas de
forma independiente. El namespace `scopegrain-` evita reemplazar built-ins.

## Alcance de soporte (decision 2026-12-29; ADR 0013)

La matriz de soporte de producto es **1 + opcional**: `opencode` es el unico
host `supported`; `generic` es un adaptador minimo opcional (`experimental`,
scaffold local sin binario validado); los otros 15 hosts conocidos son
**legado experimental** sin soporte ni mantenimiento prometido. Sus
proyecciones se conservan por compatibilidad y `HOST_SUPPORT_TIERS` los
clasifica `experimental` (igual que `doctor` y el plan de activacion). Los
pilotos historicos self-run de Devin Local/CLI (2026-11-17) y Antigravity
App/CLI (2026-11-19) se conservan como evidencia de sus proyecciones legacy,
no como tier de soporte. La guia de operador para el host soportado es
[guia OpenCode](opencode-quickstart.md). Nada de los hosts legacy se promete
como soportado. OpenCode V2 tiene piloto self-run 2026-11-23
(`opencode v2.3.2`) y revalidacion 2026-12-29 contra `opencode v2.6.7` en un
proyecto real (VantaDB). Ver [ADR 0013](adr/0013-opencode-only-host-scope.md).

La congelacion pre-1.0 y la politica de deprecacion
([ADR 0014](adr/0014-deprecation-policy-and-feature-freeze.md),
[politica de deprecacion](deprecation-policy.md)) se aplican por tier:
OpenCode V2 es superficie soportada y estable con ventana; `generic` y los
15 hosts legacy son experimentales sin ventana de deprecacion prometida.

| Host | Tier de producto | Promesa |
| --- | --- | --- |
| OpenCode V2 (`opencode`) | `supported` | unico host soportado (principal; evidencia Windows) |
| `generic` MCP scaffold | `experimental` | adaptador minimo opcional, no certificado |
| Devin Local/CLI, Antigravity App/CLI e IDE | `experimental` (legado) | sin soporte ni mantenimiento; piloto historico self-run |
| Claude Code, Codex, GitHub Copilot, Cursor, Hermes Agent, Cline, Roo Code, Kilo Code, Gemini CLI, Windsurf, Zed, CodeBuddy, JoyCode | `experimental` (legado) | proyecciones/propuestas; sin soporte ni mantenimiento |

**Alcance de plataforma:** toda la evidencia de piloto de OpenCode es de
Windows (self-run, una maquina y un proyecto); no existe evidencia registrada
de Linux ni de macOS. El claim de tier `supported` queda acotado a Windows
mientras no haya un piloto registrado fuera de Windows; no se afirma paridad
ni soporte en Linux/macOS y los hooks/permisos en esas plataformas siguen
pendientes de evidencia viva.

## Estado

Los formatos documentados y las pruebas locales con fixtures no son
validacion nativa. Las comprobaciones estructurales de parseo sobre
fixtures aplicados verifican solo que los archivos generados son
sintacticamente bien formados, nunca que un binario de host real los
acepta, descubre o hace cumplir. Tres pilotos nativos fueron validados en
sesiones reales (self-run): una sesion fresca real de Devin Local el
2026-11-17 auto-cargo las 42 skills `scopegrain-*` y 15 subagentes, activo
el MCP `scopegrain` desde `.devin/mcp_config.json` e invoco
`scopegrain_status` (solo lectura, 16 checks de doctor, catalogo de 130
entradas verificado por hash); una sesion fresca real de Antigravity
App/CLI el 2026-11-19 auto-descubrio las 72 skills `scopegrain-*` y 15
subagentes bajo `.agents/`, activo el MCP `scopegrain` desde
`.agents/mcp_config.json` (22 herramientas de solo lectura) e invoco
`scopegrain_status` y `scopegrain_catalog_list` en vivo; y OpenCode V2
completo su piloto el 2026-11-23 contra `opencode v2.3.2` como se detalla
abajo. Los demas hosts y superficies — Claude, Codex, la superficie IDE de
Antigravity, el provisional Hermes, GitHub Copilot, Cursor y la tier 2b
(Cline, Roo Code, Kilo Code, Gemini CLI, Windsurf), Zed y los adaptadores
CodeBuddy y JoyCode (perfil minimo, sin formato verificado) — aun carecen de
De esos pilotos historicos, solo OpenCode V2 conserva el tier `supported`; Devin y Antigravity quedan como legado experimental (ADR 0013).
piloto nativo. `self-run` significa ejecutado por el equipo del proyecto, no una
validacion independiente ni un aval del proveedor del anfitrion. La suite de
fundacion completo localmente con un archivo de test a la vez; ver
[verificacion](internal/verification.md) para su alcance y ejecuciones anteriores
separadas.

OpenCode V2 completo su piloto el 2026-11-23 sobre una instalacion real de
`opencode v2.3.2`, incluidos los pasos 5 (interrupcion y reanudacion) y 6
(limpieza) en un fixture temporal aislado: ver
[Limites de superficie de OpenCode V2](#limites-de-superficie-de-opencode-v2)
y [verificacion](internal/verification.md). Los siete pasos del procedimiento
quedaron ejecutados con evidencia, asi que OpenCode V2 es la tercera
superficie validada en una sesion real (self-run). El autocompletado de `/`
quedo topado por la TUI, de modo que
el conteo de los 30 comandos no se enumero en pantalla; lo verificado es el
despacho real de `/scopegrain-status` desde el composer.
Ningun host fue activado por estos cambios. La inicializacion crea
propuestas bajo el directorio de configuracion seleccionado, normalmente
`.scopegrain/integrations/`; las rutas activas previstas abajo NO se
escriben automaticamente.

| Host | Propuesta de invocacion | Ruta de skill prevista | Ruta de rol prevista |
| --- | --- | --- | --- |
| Claude Code | `/scopegrain-NAME` | `.claude/skills/<name>/SKILL.md` | `.claude/agents/<name>.md` |
| Codex | `$scopegrain-NAME` | `.agents/skills/<name>/SKILL.md` | `.codex/agents/*.toml` mas declaraciones |
| OpenCode V2 | `/scopegrain-NAME` | `.opencode/skills/<name>/SKILL.md` | `.opencode/agents/<name>.md` |
| Devin CLI/Local | `/scopegrain-NAME` | `.devin/skills/<name>/SKILL.md` | `.devin/agents/<name>.md` |
| Antigravity App/CLI | `/scopegrain-NAME` | `.agents/skills/<name>/SKILL.md` | `.agents/agents/<name>.md` |
| Antigravity IDE | `/scopegrain-NAME` | `.agents/skills/<name>/SKILL.md` | Ninguna asumida; propuesta solo de skills |
| GitHub Copilot | `/scopegrain-NAME` | `.agents/skills/<name>/SKILL.md` | `.github/agents/<name>.md` |
| Cursor | `/scopegrain-NAME` | `.cursor/skills/<name>/SKILL.md` | `.cursor/agents/<name>.md` |
| Cline | `/scopegrain-NAME` | `.cline/skills/<name>/SKILL.md` | Ninguna: los subagentes son `.yaml` bajo `.cline/agents` (solo CLI/Desktop) y no se proyectan |
| Roo Code | `/scopegrain-NAME` | `.roo/skills/<name>/SKILL.md` | Ninguna: los modes son YAML, no archivos de agente markdown |
| Kilo Code | `/scopegrain-NAME` | `.kilo/skills/<name>/SKILL.md` | `.kilo/agents/<name>.md` |
| Gemini CLI | `/scopegrain-NAME` | `.gemini/skills/<name>/SKILL.md` | Ninguna documentada a nivel proyecto |
| Windsurf (legacy Cascade) | `/scopegrain-NAME` | `.windsurf/skills/<name>/SKILL.md` | Ninguna documentada bajo `.windsurf/` |
| Hermes Agent (provisional) | Ninguna verificada | `~/.hermes/skills/` (global; nunca escrita) | Ninguna asumida |
| Zed (perfil minimo) | Ninguna verificada | Ninguna verificada | Ninguna asumida |
| CodeBuddy (perfil minimo) | Ninguna verificada | Ninguna verificada | Ninguna asumida |
| JoyCode (perfil minimo) | Ninguna verificada | Ninguna verificada | Ninguna asumida |

Los puentes de comandos nativos de OpenCode apuntan adicionalmente a
`.opencode/commands/`, que el host despacha solo desde su composer
interactivo; un `opencode run` no interactivo no los expande. Comandos,
skills y roles siguen refiriendose a los mismos recursos canonicos
configurados y al mismo runtime. Copiar un puente sin su configuracion de
proyecto y snapshot es insuficiente.

El adaptador de GitHub Copilot cubre ademas los prompt files reutilizables
de `.github/prompts/<name>.prompt.md` (invocados como `/<name>`): cada
recurso `prompt` del catalogo se proyecta como puente con nombre
namespaced `scopegrain-<id>`, y la activacion puede crearlos de forma
create-only. La clave `chat.promptFiles` que los habilita vive en
`.vscode/settings.json`, que es configuracion compartida del usuario: se
emite como fragmento de merge manual y la activacion nunca lo escribe.
`.github/skills` es otra raiz documentada por Copilot pero no se escribe:
la raiz de skills es la compartida `.agents/skills` (codex y antigravity
tambien la declaran) y duplicar los mismos ids en dos raices los
sombrearia en el descubrimiento; el contenido descubierto alli procede del
catalogo o clon declarado via el converter, nunca de copias crudas.

## Superficies de la tier 2b

Los cinco adaptadores siguen el patron declarativo de tier 2 con estas
diferencias verificadas contra documentacion oficial vigente:

- **Cline**: comandos proyectados como skills (los workflows estan en ruta
  de deprecacion hacia skills). Puente de reglas `.cline/rules/scopegrain.md`
  y `AGENTS.md` auto-detectado. Los subagentes de Cline son archivos `.yaml`
  bajo `.cline/agents` y solo aplican a CLI/Desktop — no se emiten puentes
  de agente markdown. No existe config MCP de proyecto: el fragmento
  `cline-mcp.json` declara como destino global
  `~/.cline/data/settings/cline_mcp_settings.json` (la extension VS Code
  usa su propio archivo bajo globalStorage) — nunca se escribe.
- **Roo Code**: comandos markdown en `.roo/commands/` (slash commands),
  skills en `.roo/skills/` (v3.38+), reglas `.roo/rules/scopegrain.md`,
  `AGENTS.md` (`roo-cline.useAgentRules`, activado por defecto). Sin
  puentes de agente: los modes son definiciones YAML, no `.md`. MCP: merge
  manual de `mcpServers.scopegrain` en `.roo/mcp.json`.
- **Kilo Code**: raices `.kilo/` del producto actual (la extension legacy
  `.kilocode/` sigue leyendo reglas por compatibilidad, por eso el puente
  de reglas va a `.kilocode/rules/scopegrain.md`, que se auto-incluye).
  Comandos `.kilo/commands/<n>.md`, agentes `.kilo/agents/<n>.md`
  (frontmatter `mode`/`permission` documentado pero sin propuesta de
  restriccion emitida), `AGENTS.md` siempre cargado. MCP: merge manual de
  `mcp.scopegrain` (`type: "local"`, `enabled: false`) en `kilo.jsonc`
  (o `.kilo/kilo.jsonc`, que tiene precedencia).
- **Gemini CLI**: skills `.gemini/skills/` (requiere carpeta trusted),
  comandos TOML `.gemini/commands/<n>.toml` (`prompt` + `description`) —
  nuevo dialecto `commandFormat: 'toml'` del modelo declarativo. El
  contexto por defecto es `GEMINI.md` (puente gestionado en la raiz);
  `AGENTS.md` solo carga via opt-in `context.fileName` que el harness
  nunca escribe. Sin puentes de agente. MCP: merge manual de
  `mcpServers.scopegrain` en `.gemini/settings.json`; `trust` nunca se
  emite.
- **Windsurf**: superficie legacy Cascade (`.windsurf/`). Devin Desktop/
  Devin Local lee las raices `.devin/` ya cubiertas por el adaptador
  `devin`; el adaptador windsurf cubre las raices legacy documentadas:
  `.windsurf/skills/`, workflows `.windsurf/workflows/`, reglas
  `.windsurf/rules/scopegrain.md`, `AGENTS.md`. MCP solo existe global en
  `~/.codeium/windsurf/mcp_config.json` — nunca se escribe.

Los hosts sin superficie de agente markdown documentada omiten `agentRoot`
en la policy: la ausencia de puentes `agent/*` es estructural (limitacion
documentada del host), nunca una raiz fabricada.

## Perfil minimo: Gemini CLI, Zed, CodeBuddy y JoyCode

Los cuatro hosts usan el perfil minimo por defecto
(`src/hosts/minimal-profile.mjs`): cada superficie se declara, y lo que el
host no tiene se declara AUSENTE en vez de fabricarse. En particular,
`hooks` y el comando de gate no existen para ninguno: la fila
`documented-only` de `policy/ecc-hook-profiles.json` los registra sin
`gateArtifacts`, sin destinos y con `command: null`, y `gateProposal` los
reporta como documented-only.

- **Gemini CLI**: se mantienen solo las superficies documentadas - skills
  `.gemini/skills/`, comandos TOML `.gemini/commands/` y el puente gestionado
  `GEMINI.md`; sin agentes y sin hooks. El `.gemini/GEMINI.md` de ECC (1
  fichero) se proyecta por ese puente gestionado, nunca se copia. MCP sigue
  siendo merge manual en `.gemini/settings.json` con `trust` nunca emitido.
- **Zed**: perfil minimo puro. No hay formato project-local verificado de
  skill, comando, agente, hook ni MCP en este repositorio, asi que no se
  proyecta ninguno; el descriptor
  `<configDir>/integrations/native/zed/zed-proposal.json` declara ausente
  cada superficie. `.zed/settings.json` es politica del host (permisos de
  herramientas del agente) y nunca se copia, fusiona ni escribe. La raiz
  ECC `.zed` (1 fichero) sigue clasificada como `renderer` en la tabla de
  raices host-ocultas (597).
- **CodeBuddy**: perfil minimo puro. La raiz ECC `.codebuddy` (6 ficheros,
  4 ejecutables de instalacion/desinstalacion) esta clasificada como
  `renderer` en la tabla 597 y la posee esta tarea; los ejecutables nunca
  se ejecutan y no se copia ningun byte ECC. No hay formato project-local
  ni fichero de settings verificado para el host, asi que cada superficie
  se declara ausente y nada del host se escribe.
- **JoyCode**: perfil minimo puro. No tiene raiz ECC en el censo 597 y no
  se inventa ninguna. Tampoco hay formato project-local ni fichero de
  settings verificado: cada superficie se declara ausente y nada del host
  se escribe.

Los cuatro quedan en tier `experimental` hasta que un piloto nativo los valide.

## Variantes explicitas

Solo se generan propuestas OpenCode V2, usando `permissions`,
`mcp.servers` y `disabled`. Los archivos V1 existentes no se eliminan.
Inspeccionar el plan de activacion y no asumir que una propuesta V2
funciona en V1.

Antigravity App/CLI e IDE son superficies separadas. La propuesta de
App/CLI incluye agentes personalizados documentados; la propuesta de IDE
no infiere esa capacidad. El fragmento `integrations/antigravity-mcp.json`
permanece deshabilitado (`disabled: true`), mientras que el archivo
dedicado `.agents/mcp_config.json` queda listo para activarse con
`host activate --host antigravity --surface <app-cli|ide> --apply`. No
ocurre ninguna instalacion automatica de agentes, workflows o MCP.

La misma adaptacion Antigravity cubre dos rutas: la project-local bajo
`.agents/` (la unica que el harness escribe) y el plugin global de usuario
bajo `~/.gemini/config/plugins/` (precedente ECC: `.../ecc`, con hooks de
ciclo de vida en su `hooks.json`). La ruta global se emite solo como
propuesta manual (`<configDir>/integrations/native/antigravity/global-plugin.md`,
entrada `plugin-global` clasificada en `skipped`): nunca se escribe, y no
debe duplicar ids de skill `scopegrain-*` ya proyectados, que quedarian
sombreados en el descubrimiento.

Las declaraciones de roles de Codex se recopilan fuera de los archivos
de rol descubribles en `agents-fragment.toml`. Junto con el fragmento
MCP, la activacion las sintetiza en el `.codex/config.toml` del proyecto
cuando ese archivo aun no existe (fusion manual si ya existe y diverge):
ver [Codex: trust del proyecto y config de proyecto](#codex-trust-del-proyecto-y-config-de-proyecto-verificado-en-01250).
La carga y el descubrimiento de roles dependen de la version instalada.

La convencion `.agents/` es compartida por productos. Un archivo con
namespace alli aun puede ser descubierto por mas de un host; no es
aislamiento de producto.

## Hosts provisionales

Hermes Agent es un host admitido cuyo formato nativo NO ha sido
verificado contra una especificacion en el repo; no tiene bloque en
`policy/native-adapters.json` por diseno. En lugar de puentes fabricados
por recurso, seleccionar `hermes` emite exactamente dos artefactos de
revision bajo `<configDir>/integrations/native/hermes/`:

- `hermes-proposal.json` — un descriptor marcado `format: "provisional"`,
  `verified: false`, que apunta al fragmento MCP machine-local y nombra
  su destino documentado de fusion manual
  (`~/.hermes/config.yaml`, clave `mcp_servers.scopegrain`).
- `instructions.md` — pasos de activacion manual y las fuentes
  consultadas.

El fragmento companero `integrations/hermes-mcp.json` envuelve un
subarbol `fragment.mcp_servers` en JSON estricto (un subconjunto valido
de YAML 1.2, de modo que puede revisarse contra la forma YAML
documentada) con `enabled: false`. Todas las raices de Hermes son rutas
globales bajo `~/.hermes/`; el harness nunca las escribe — ver el
contrato de activacion abajo.

## Adaptador `generic` (scaffold no certificado)

`generic` es el adaptador de reserva para hosts capaces de MCP por stdio
que no tienen adaptador dedicado. NO esta certificado contra ningun
producto: ningun host real reclama las raices `.agent/` — son una
convencion local de proyecto que el propietario debe apuntar
manualmente. Su contrato de salida:

- Puentes de skills y comandos en `.agent/skills/<nombre>/SKILL.md`
  (`commandFormat: 'skill'` — los comandos se proyectan como skills).
- Puentes de agentes en `.agent/agents/<nombre>.md` — markdown plano
  sin frontmatter.
- Fragmento MCP `integrations/generic-mcp.json` con la forma JSON stdio
  comun: `{note, mcpServers.scopegrain:{type:'stdio', command:'node',
  args, disabled:true}}`. El `disabled:true` fuerza el opt-in: el
  fragmento se fusiona a mano tras revision; el harness nunca escribe
  config de host.
- La etiqueta `invocation: 'workflow NAME'` es una convencion
  documental dentro del texto de los puentes; nada la hace cumplir.

`host activate --host generic --apply` materializa las raices `.agent/`
bajo el proyecto, create-only y sin escrituras globales — igual que
cualquier otro host. Sin piloto: no existe certificacion de que ningun
binario descubra o haga cumplir estas raices.

## Qoder: renderer de plugin sin host admitido (experimental)

Qoder no es hoy un host de Scopegrain: no esta en `KNOWN_HOSTS` ni tiene
bloque en `policy/native-adapters.json`, de modo que `host activate` no lo
puede seleccionar. Lo que existe es un renderer de propuesta,
`src/hosts/qoder.mjs` (reexportado en `src/adapters/qoder.mjs`), que produce
bajo `.scopegrain/integrations/native/qoder/` un plugin nativo revisable
para CLI e IDE. La admision de `qoder` como host queda como decision del
propietario (pregunta literal al final de esta seccion).

- **Raiz.** `.qoder-plugin` es la raiz del manifiesto (tabla reconciliada de
  raices host-ocultas). Los punteros del manifiesto se resuelven contra la
  raiz del bundle, no contra `.qoder-plugin/`: la evidencia ECC es su
  propio manifiesto, que declara `./hooks/qoder-hooks.json` mientras sus
  hooks viven en la raiz del repositorio. Para un proyecto Scopegrain la
  raiz del bundle seria la raiz del proyecto, y por eso la proyeccion no
  declara `skills`, `commands`, `agents` ni `mcpServers`.
- **Hook `SessionStart` en forma exec.** `command` es el ejecutable de
  Node y `args` es un array literal: sin shell, sin expansion `${...}`,
  sin lectura de stdin y sin red. El comando carga el paquete de contexto
  (`context`, solo lectura) con `--compact`, `--no-vantadb` y un
  `--timeout` acotado. No hay decision de permiso ni intercepcion de
  herramientas: es carga de contexto, no un gate. El matcher
  `startup|resume|clear|compact|new` es uso observado en ECC, no
  verificado de forma independiente.
- **Alcance limitado declarado.** Solo se proyecta el `SessionStart`
  revisado de ECC. No se porta el perfil de hooks de Claude: ni
  `PreToolUse` bloqueantes, ni `PostToolUse`, ni trabajos asincronos de
  `Stop`/`SubagentStop`, ni matchers o vocabulario de herramientas propios
  de Claude, ni los perfiles de hooks de ECC con su runtime de
  consentimiento. La politica de fallo es no afirmada: el codigo de salida
  se propaga, pero que Qoder haga con un `SessionStart` que falla (avisar o
  bloquear) no esta verificado.
- **MCP `chrome-devtools` pineado, nunca cableado.** El lanzamiento se toma
  del inventario externo (tarea 583) y debe ser un pin exacto
  (`chrome-devtools-mcp@1.10.1`); sin pin exacto el render falla. Queda
  como documento de revision con `enabled: false`, `autoEnable: false` y
  `activation: manual-review-only`, sin puntero desde el manifiesto: Qoder
  no documenta un interruptor por servidor, asi que cablearlo lo
  habilitaria al instalar y `npx` lo descargaria en el primer uso (red).
- **CLI e IDE.** Una sola proyeccion sirve a ambas superficies; el IDE
  instala el mismo bundle como ZIP (segun el README de ECC), por eso no se
  emite selector de superficie.
- **Piloto.** Tier `experimental`: ninguna sesion real de Qoder CLI/IDE ha
  validado la proyeccion. Los tests del repo modelan solo el contrato
  estructural de `qoder plugins validate/install/list` con un CLI de
  fixture (`tests/fixtures/qoder-cli.mjs`, que NO es Qoder) en directorios
  temporales; eso no es aceptacion del host. Un piloto real sigue el
  procedimiento de los siete pasos de esta guia y queda en cola del
  propietario.

Decision del propietario pendiente (registrada, no adjudicada):

> ¿Admitimos qoder como host en `KNOWN_HOSTS` con `.qoder-plugin` como raiz
> canonica project-local (solo hooks y MCP propuestos), o esperamos una
> especificacion verificada de sus raices de skills/commands/agents antes de
> proyectar contenido?

Opciones cerradas: `admit-hooks-only` (recomendada), `wait-for-spec`,
`full-plugin`. La recomendacion es admitir solo hooks mientras no haya
especificacion verificada: proyectar skills exigiria escribir la raiz del
proyecto, que el harness nunca ocupa con contenido de host.

## Permisos y modelos

Los roles de solo lectura seleccionados reciben restricciones
especificas del host:

- Claude: lista de herramientas de lectura solicitada.
- Codex: sandbox de filesystem de solo lectura solicitado.
- OpenCode V2: denegacion solicitada de edit/shell/subagent — ver
  [Limites de superficie de OpenCode V2](#limites-de-superficie-de-opencode-v2)
  para el alcance realmente medido en una instalacion real.
- Devin: allowlist de herramientas de subagentes personalizados.
- Antigravity App/CLI: lista documentada de herramientas de lectura
  solicitada; IDE no tiene propuesta de restriccion de agentes
  personalizados porque no se asumen agentes alli.

Estos alcances no son garantias equivalentes. Validar los nombres reales
de herramientas, la denegacion efectiva, los efectos secundarios de MCP
y la politica de la organizacion dentro del host. El piloto App/CLI del
2026-11-19 confirmo la denegacion efectiva de las herramientas nativas de
escritura y shell para el rol de solo lectura, pero `call_mcp_tool`
siguio expuesto y alcanza otros servidores MCP globales con operaciones
de escritura externas: la lista de herramientas de lectura no aisla
efectos MCP de terceros. Otros roles heredan la politica nativa del
propietario; los prompts de modelo no son un sandbox ni un sustituto de
la aplicacion nativa de permisos.

El `allowed-tools` inline de skills de Devin otorga autoaprobacion en
lugar de restringir disponibilidad. Las skills inline generadas lo omiten
deliberadamente. Solo el campo documentado de subagente personalizado se
trata como allowlist de disponibilidad, y esa interfaz de agente
personalizado es experimental. Un hijo que no puede preguntar al usuario
debe devolver un bloqueo al lead, no fabricar consentimiento.
El comportamiento de Devin Cloud no esta certificado por el piloto de
CLI/Local ni por los fixtures.

Los modelos permanecen bajo la politica del host o una eleccion
explicita del propietario. Scopegrain no selecciona ningun proveedor,
identificador de modelo, estimacion de costo ni llamada de pago
universal. La disponibilidad, el comportamiento del router y la
facturacion dependen del host.

La unica excepcion declarativa son las *lanes* de modelo del proyecto
(decisiones 359/360, fuente unica 397): los mapas opcionales
`modelPresets`, `agentModels` y `tierModels` viven dentro de
`policy/agent-routing.json`, la misma fuente viva de routing — no
existe un segundo fichero de modelos. Un preset puede componer por
herencia `extends` (ancestro < hijo) y fija un `model` escalar con
`variant` opcional, o una `chain` ordenada de entradas
`{model, variant?}` que queda como dato declarado: ningun host la
ejecuta por campo. Precedencia de resolucion: campos del preset
ancestro < preset hijo < override inline de `agentModels[rol]` (o de
`tierModels[tier]`), y la lane de rol gana a la lane de tier; sin lane
de tier declarada se usa `defaultModelTier`. Ejemplo minimo (los
identificadores son marcadores, no entradas del catalogo):

```json
{
  "modelPresets": {
    "base": { "model": "example-provider/base-model", "variant": "low" },
    "tuned": { "extends": "base", "variant": "high" }
  },
  "agentModels": {
    "implementer": { "preset": "tuned" },
    "reviewer": { "chain": [
      { "model": "example-provider/first-model", "variant": "high" },
      { "model": "example-provider/fallback-model" }
    ] }
  }
}
```

Solo la proyeccion markdown de agentes de OpenCode emite la lane
resuelta: `model:` (y `variant:` si aplica) en el frontmatter de
`.opencode/agents/<rol>.md`; una `chain` emite solo su primera
entrada. Sin configuracion de lanes la salida es byte-equivalente a
la anterior y las entradas del plan conservan
`modelSelection: 'host-policy'`. Los demas hosts (Claude, Codex,
Devin, Antigravity y el resto) no tienen campo de modelo por agente
en esta proyeccion: no-op deliberado, bytes intactos. La policy
versionada del repo no declara lanes: los proyectos nuevos nacen sin
modelo fijado.

## Limites de superficie de OpenCode V2

Medido contra una instalacion real de `opencode v2.3.2` (node v26.8.1,
Windows 10.0.26200) el 2026-11-23, con los puentes aplicados en un
proyecto fixture aislado. Son observaciones de adaptador complementarias al
piloto interactivo registrado arriba: por si solas no validan descubrimiento,
invocacion y denegaciones de extremo a extremo en otras versiones o
superficies. Se uso OpenCode V2 segun
su documentacion en [opencode.ai/docs](https://opencode.ai/docs/): skills,
agents, commands y servidores MCP.

Lo que el binario real acepto:

- `.opencode/skills/<id>/SKILL.md` y `.opencode/agents/<id>.md` se
  descubren sin configuracion adicional — 44 skills y 15 subagentes se
  resolvieron desde el fixture aplicado. Los escalares de frontmatter,
  `mode: subagent` y el bloque de provenance `metadata.*` fueron
  tolerados.
- La lista ordenada `permissions` (`action`/`resource`/`effect`) es el
  esquema V2 y se aplica, ganando la ultima regla coincidente. El mapa V1
  legacy `permission` (singular) es la forma que la guia de migracion
  depreca; los puentes V2 generados no lo usan.
- `mcp.servers.<nombre>` con `type: "local"`, un arreglo `command` y
  `disabled` es la forma MCP canonica V2 y conecta tal cual una vez se
  limpia `disabled`. La documentacion V2 declara que los nombres de
  servidor ya no viven directamente bajo `mcp`; una instalacion real
  puede seguir honrando esa forma plana legacy en paralelo, de modo que un
  archivo de proyecto fusionado puede contener legitimamente ambas.
- `.opencode/commands/<nombre>.md` es la ruta documentada de comandos,
  pero el host despacha comandos solo desde el composer interactivo:
  `opencode run "/<nombre>"` no expande ninguno. Una ejecucion no
  interactiva no puede probar ni refutar el descubrimiento de comandos —
  los conteos de comandos deben leerse de una sesion interactiva fresca.

### Revalidacion 2026-12-29 con `opencode v2.6.7` (self-run)

En un proyecto real (VantaDB) se registro con `opencode v2.6.7`:
`opencode debug config` cargo la configuracion fusionada; `opencode debug
agents` resolvio 100 agentes (builtins + `scopegrain-*` + otros); `opencode
mcp list` mostro `scopegrain` conectado; y dos sesiones `opencode run`
reales (`scopegrain-reviewer` y `scopegrain-lead`, Code Mode) invocaron
`scopegrain_status` y `scopegrain_skills_status`. La evidencia completa
vive en `.scopegrain/evidence/opencode-validation-2026-12-29.md` del
proyecto VantaDB (ignorado por Git) y se resume en `docs/internal/verification.md`.
Limites: self-run, Windows, un solo proyecto; la revalidacion `v2.6.7` no
comprueba por si sola el registro de hooks/plugin, la mutabilidad de `event`,
el comportamiento cuando `setup()` lanza ni la denegacion viva de
`readOnlyMcpDeny`. El smoke local `v2.7.0` sin red/modelo con
`scripts/opencode-smoke.mjs` (abajo) cubre config, agentes read-only, MCP y
`find_tool`. El 2026-12-31 se registro ademas una prueba viva con
`opencode v2.7.0` y modelo gratuito en fixtures desechables (ver
`docs/internal/opencode-host-harden-validation.md`): `permission.evaluate`
real para edit/shell, mutacion de `event.effect`/`event.message` con denegacion
efectiva, `tool.execute.before`, `session.hook("context")` con `event.system`
mutable, y denegacion efectiva de las 30 herramientas MCP mutantes en el
agente read-only con las reglas prefijadas. Tambien se observo que un plugin
cuyo `setup()` lanza NO bloquea la sesion: el host registra
`WARN failed to load plugin`, omite el plugin y continua (fail-open del
arranque de plugin). Siguen pendientes: disparo de hooks en `v2.6.7` y fuera
de Windows.

### Smoke local 2026-12-31 con `opencode v2.7.0` (sin red/modelo)

Reproducible con `node scripts/opencode-smoke.mjs --project .` (JSON en
stdout, exit 0 si todo lo ejercitado pasa). Ejecutado en este repositorio:

- **Fusion de configuracion**: en un fixture temporal con
  `.opencode/opencode.json` (`smoke-project-json`) y `opencode.jsonc`
  (`smoke-root-jsonc`), `opencode debug config` cargo ambas fuentes y
  `opencode mcp list` listo ambos servidores (`disabled`). En el proyecto
  real, `opencode debug config` cargo `opencode.jsonc` raiz y el directorio
  `.opencode`; los servidores MCP fusionados incluyen `scopegrain`.
- **MCP conectado**: `opencode mcp list` mostro `✓ scopegrain connected`
  (arranque local stdio, sin red).
- **Agentes y permisos read-only**: `opencode debug agents` resolvio 22
  agentes (15 `scopegrain-*`); los 7 agentes de solo lectura de
  `readOnlyAgentIds` resolvieron `mode: subagent` con las 30 acciones
  `readOnlyMcpDeny` mas `edit`/`shell`/`subagent` como reglas efectivas
  `deny` (0 faltantes, 0 obsoletos).
- **MCP core y descubrimiento progresivo**: handshake real por stdio con
  `--tools core` anuncio el subconjunto core (26 tools anunciadas);
  `scopegrain_find_tool` con
  `{name:"scopegrain_metrics",activate:true}` activo la tool, el cliente
  recibio `notifications/tools/list_changed` (`tools.listChanged: true`) y
  `tools/list` paso a 27 tools.
- **Gate**: la proyeccion curada del repo no instala
  `.opencode/plugins/scopegrain-gate.js` ni
  `.opencode/scopegrain-gate-bridge.mjs`, asi que doctor (`opencode-gate`) y
  `context` (`hostGates.opencode`) reportan `installed: false`,
  `status: "not-installed"` (opcional, no bloquea doctor).
- **Limite honesto**: en este smoke offline `permission.evaluate` y
  `execute.before` no se disparan porque requieren un turno de modelo; su
  contrato offline esta cubierto por los tests de fixture
  `opencode-gate-bypass-1fdebdcd.test.mjs` y `gate-channel.test.mjs`. El
  disparo vivo se registro aparte el 2026-12-31 con `opencode v2.7.0` y
  modelo gratuito en fixtures desechables
  (`docs/internal/opencode-host-harden-validation.md`); `v2.6.7` con hooks
  sigue sin revalidar.

### Alcance del rol de solo lectura en OpenCode V2

El piloto del 2026-11-23 con `opencode v2.3.2` resolvio la tabla base de
`scopegrain-reviewer` como `edit`, `shell` y `subagent` denegados y el resto
heredando `* -> allow`. El contrato actual conserva esas tres reglas y anade
`readOnlyMcpDeny` en `policy/native-variants.json`: una regla `deny` por
accion exacta para las **30 herramientas MCP mutantes de Scopegrain**
(`WRITE_LOCAL`/`WRITE_DISCARD` en `src/mcp/server.mjs`, incluidas
`scopegrain_memory_add`, `scopegrain_task_transition`, `scopegrain_verify_run`,
`scopegrain_migration_apply`...). OpenCode v2.7 evalua las tools MCP con el
nombre completo de accion `<servidor>_<tool>`: con el servidor `scopegrain`
de la configuracion generada, `scopegrain_note_create` se evalua con un
prefijo duplicado (`scopegrain_` + `scopegrain_note_create`). La lista de
policy lleva por tanto los 30 nombres prefijados. La tabla efectiva generada
es, en forma abreviada:

```text
action                                resource   effect
*                                     *          allow  <- politica base del host, heredada
read                                  *.env      ask
edit                                  *          deny   <- propuesta
shell                                 *          deny   <- propuesta
subagent                              *          deny   <- propuesta
scopegrain_ + scopegrain_approval_answer *          deny   <- propuesta (readOnlyMcpDeny)
... (otras 29 acciones exactas)       *          deny   <- propuesta (readOnlyMcpDeny)
```

`edit`, `shell`, `subagent` y las 30 acciones MCP mutantes quedan
efectivamente denegadas porque gana la ultima regla coincidente. Las
herramientas MCP de solo lectura de Scopegrain (`scopegrain_status`,
`scopegrain_context`, `scopegrain_get_task`, `scopegrain_memory_read`...)
siguen permitidas. Toda accion no nombrada alli sigue heredando
`* -> allow`: `webfetch`, `websearch`, `skill`, `todowrite`, las
herramientas de recurso MCP y toda herramienta MCP externa o mutante de
terceros (`<servidor>_<herramienta>`). El rol de solo lectura puede por
tanto producir todavia efectos externos a traves de red o de un servidor
MCP de terceros. Es la misma clase de hallazgo que el piloto Antigravity
del 2026-11-19 registro para `call_mcp_tool`: una propuesta de solo lectura
no aisla efectos MCP de terceros ni de red. Renombrar el servidor MCP en la
configuracion de OpenCode (otra clave distinta de `scopegrain`) invalida las
reglas deny prefijadas.

La lista cerrada de 30 acciones se valida en
`tests/security-wave-readonly-mcp.test.mjs` contra las anotaciones del
servidor MCP (anteponiendo `scopegrain_` al nombre de cada tool WRITE) y
contra la tabla efectiva; cualquier write tool nuevo sin regla o cualquier
wildcard/flujo raro en `readOnlyMcpDeny` falla la prueba o el render
(`POLICY_MALFORMED`). La denegacion efectiva se comprobo en una sesion viva
el 2026-12-31 con `opencode v2.7.0` (Windows, fixture desechable, modelo
gratuito): con las reglas prefijadas, el toolset Code Mode del agente
`scopegrain-reviewer` no expone las 30 herramientas mutantes y si expone las
de lectura; con las reglas sin prefijo (version anterior) la accion real
(`scopegrain_` + `scopegrain_note_create`) no coincidia y la tool mutante
quedaba disponible. El comportamiento de permisos de terceros y de red queda fuera.
En una sesion hija real lanzada como `scopegrain-reviewer` el 2026-11-23
(antes de esta lista) se midio: los tools `edit` y `shell` **no existen** en
el contexto del hijo (no piden aprobacion, no estan disponibles) y el loader
deniega `fs`, `node:fs`, `node:child_process`, `path` y `os`. Tampoco aparecio
`todowrite` ni el tool de subagentes. En cambio siguen disponibles `read`,
`glob`, `grep`, `webfetch`, `websearch`, `skill`, `question` y el catalogo MCP.
La postura de solo lectura es efectiva para disco, shell y escritura MCP de
Scopegrain, y no es un sandbox de solo lectura sobre MCP de terceros ni
sobre red.

### Descubrimiento de skills entre hosts

OpenCode tambien indexa `.claude/skills` y `.agents/skills` por
compatibilidad. La precedencia documentada es `.opencode/skills` del
proyecto primero, luego `.agents/skills`, luego `.claude/skills`, y las
skills se seleccionan por ID. Activar varios hosts en un mismo proyecto
expone por tanto los mismos IDs `scopegrain-*` a traves de mas de una
raiz: se carga la copia de mayor precedencia, pero las raices solapadas no
son aislamiento y la superficie duplicada es especifica de cada proyecto.

Medido en este workspace el 2026-11-23, con `.agents/skills/` ya poblado
por el piloto Antigravity (74 IDs) y `.opencode/skills/` recien activado
(44 IDs, todos ya presentes en `.agents`): el conteo visible fue **74**, no
118, de modo que la deduplicacion por ID ocurre; y la skill
`scopegrain-unified-review` cargo desde
`.opencode/skills/scopegrain-unified-review`, confirmando que gana la raiz
de mayor precedencia. El efecto practico es que activar OpenCode no agrega
IDs nuevos cuando Antigravity ya proyecto las mismas skills, pero si
reemplaza la copia cargada.

### Contenido ECC montado en el adaptador OpenCode (tarea 588)

Cuando el catalogo montado contiene entradas derivadas de ECC (bundle
`ecc-integration`, 562/566), el adaptador OpenCode anade dos propuestas
declarativas manuales bajo `integrations/native/opencode/`:
`ecc-adapter.json` (el mapa de proyeccion) e `instructions.md` (la
declaracion para el operador). Sin contenido ECC montado, la proyeccion
OpenCode es byte-equivalente a la anterior a 588.

- Las skills, comandos y agentes ECC fluian ya por el bucle generico; el
  mapa los declara proyectados con su destino (`.opencode/skills/<name>/SKILL.md`,
  `.opencode/commands/<name>.md`, `.opencode/agents/<name>.md`). El naming
  es el unico de la policy (`scopegrain-<id>`): los ids ECC que
  colisionaron con Scopegrain llevan el prefijo `ecc-` del conversor
  (565), asi que el `architect` de Scopegrain y el `ecc-architect` de ECC
  son subagentes distintos, y los ids ECC sin colision conservan su id
  bare bajo el mismo prefijo. Ningun destino se duplica; una colision de
  nombre nativo falla cerrada antes de escribir. El frontmatter de
  denegacion de solo lectura sigue aplicando solo a los ids de agente de
  Scopegrain declarados en la policy, nunca por similitud de nombre con
  un agente ECC.
- La precedencia entre raices es la medida el 2026-11-23:
  `.opencode/skills` primero, luego `.agents/skills`, luego
  `.claude/skills`, con deduplicacion por nombre de skill. Activar un
  segundo host que comparte `.agents/skills` (codex, antigravity,
  copilot) expone los mismos nombres nativos alli; la copia de
  `.opencode/skills` es la que se carga.
- Las rules, prompts, references y profiles ECC no tienen superficie
  nativa documentada en OpenCode: el mapa los declara `notProjected` con
  su razon en vez de descartarlos en silencio. Siguen siendo recursos del
  catalogo accesibles por MCP; los globs de activacion de las rules
  quedan como datos inertes.
- El plugin de gate de Scopegrain (`.opencode/plugins/scopegrain-gate.js`,
  tarea 606, edit+exec delegando en `task gate`) no se toca: ningun
  contenido ECC puede dirigirse a `.opencode/plugins/` ni a
  `.opencode/tools/`, porque los plugins y tools de ECC son ejecutables
  y nunca se copian (560a). El tier `supported` del host se conserva
  apoyado en la regresion del piloto V2 existente (activacion,
  adaptadores nativos y hooks 606 en verde, mas la equivalencia
  byte a byte sin ECC); esta capa no ejecuto una sesion viva nueva de
  OpenCode, asi que no afirma evidencia de sesion en vivo mas alla del
  piloto del 2026-11-23.

## Contrato de activacion

`src/hosts/activation.mjs` proporciona la maquinaria opt-in que
materializa las propuestas nativas generadas en destinos de host locales
del proyecto:

- `prepareActivation(ctx, {host, surface?})` devuelve
  `{mode: 'dry-run', host, surface, format, supportTier, files: [{rel, action}], skipped, warnings}`
  donde `action` es `create`, `conflict` o `noop` bajo las mismas
  comprobaciones que `preflightPlan` (colisiones planeadas, contencion,
  links/no-archivos, comparacion acotada de bytes identicos). No escribe
  nada. `applyActivation` devuelve la misma forma con `mode: 'applied'`
  y el contador `applied`.
- **Tiers de soporte machine-readable (`supportTier`).** Cada host tiene
  exactamente uno de dos tiers: `supported` (unico host soportado: OpenCode
  V2, con piloto nativo validado en sesion real) o `experimental` (legado:
  proyeccion documental o historica sin soporte prometido, incluidos Devin,
  Antigravity, GitHub Copilot, Cursor y el adaptador `generic`). No existe
  un tercer tier `absent`: el scaffolding de adaptador presente en el
  repositorio se declara `experimental`, nunca soporte implicito. El tier es
  metadato para el operador y consumidores; nunca cambia el comportamiento de
  activacion, el alcance de permisos ni la autoridad de escritura. Se expone
  en:
  - `activationPlan.hosts.<host>.supportTier` - tier de nivel host
    (default para todas sus superficies); `opencode` es `supported`; el
    resto es `experimental`. Cuando un host declara un override de
    superficie, `activationPlan.hosts.<host>.surfaceSupportTiers` lo lista
    por selector (hoy solo `antigravity`: `{ide: 'experimental'}`, metadato
    de precedencia; el host completo es legado experimental).
  - `activationPlan.entries[].supportTier` - tier efectivo de cada
    entrada; las entradas derivadas de variante resuelven por su variante
    (`opencode` `v2` -> `supported`; `antigravity` `app-cli`/`ide` ->
    `experimental`) y las entradas sin variante llevan el tier de nivel host.
  - `supportTier` en las respuestas de `prepareActivation` y
    `applyActivation` - tier efectivo para el host/superficie seleccionado
    (p. ej. `--surface app-cli` de antigravity resuelve `experimental`).
  - El check `host-fragments` de `doctor` - campo estructurado
    `supportTiers` por etiqueta `host` o `host:superficie` evaluada.
  - `effectiveSupportTier(host, surface?)` y los mapas
    `HOST_SUPPORT_TIERS`/`HOST_SURFACE_SUPPORT_TIERS` exportados de
    `src/hosts/native.mjs` son la fuente canonica; un host sin mapear
    resuelve conservadoramente a `experimental`.

- Cada propuesta del manifiesto declara `activationMode`:
  `apply` (archivo completo que `host activate --apply` puede crear),
  `merge` (fragmento que se fusiona a mano en configuracion compartida —
  `.mcp.json` de Claude, `.codex/config.toml` de Codex, `opencode.jsonc`
  de OpenCode, `.vscode/mcp.json` y `.vscode/settings.json` de Copilot
  (`chat.promptFiles`), `.cursor/mcp.json` de
  Cursor, `.roo/mcp.json` de Roo, `kilo.jsonc` de Kilo y
  `.gemini/settings.json` de Gemini CLI — y que la activacion lista en
  `skipped`) o `manual`
  (divulgacion/revision solamente). La clave legacy `manualMerge` se
  conserva solo para consumidores del esquema anterior y esta
  deprecada en favor de `activationMode`. El plan generado usa
  `schemaVersion: 2`: la v2 introduce los kinds `hook-gate`/
  `hook-gate-bridge` y la marca opcional `sharedConfig`.
- `applyActivation(ctx, {host, surface?})` reejecuta el preflight que
  lanza errores inmediatamente antes de escribir (`PLAN_CONFLICT` aborta
  todo), luego crea archivos con descriptores exclusivos `wx` y hace
  rollback solo de los archivos que creo. Los archivos existentes
  identicos son `noop`; los destinos divergentes o enlazados son
  conflictos — nunca sobrescrituras.
- Solo son aplicables archivos completos nuevos locales del proyecto.
  Las entradas que se fusionan en configuracion compartida del host
  (fragmentos `agent-declaration`, descriptores `mcp`) y cualquier
  destino que no sea una ruta canonica relativa al proyecto — incluidas
  todas las rutas globales `~` — se reportan en `skipped` con warnings y
  nunca se escriben. Los fragmentos MCP machine-local bajo
  `integrations/<host>-mcp.*` siguen siendo propuestas de fusion manual.
- Devin y Antigravity son excepciones acotadas a la regla de MCP solo-fusion
  (OpenCode tiene su propio archivo dedicado en el punto siguiente):
  desde Devin v3000.3 los servidores MCP del proyecto viven en el archivo
  dedicado completo `.devin/mcp_config.json`, y en Antigravity viven en
  `.agents/mcp_config.json`, de modo que la activacion los aplica como
  cualquier otro archivo proyectado (create-only; un archivo existente
  divergente es un conflicto, nunca una sobrescritura). El destino
  compartido legacy `.devin/config.json` sigue siendo una entrada `mcp`
  de fusion omitida para hosts anteriores a v3000.3, y el fragmento
  `integrations/antigravity-mcp.json` se mantiene con `disabled: true`.
  Los archivos generados embeben rutas absolutas machine-local — regenerar
  por maquina con `host activate --host devin --apply` o
  `host activate --host antigravity --surface <app-cli|ide> --apply`
  tras reubicar el proyecto o la instalacion (Devin no expande variables
  de entorno, de modo que no es posible usar templates). La misma
  advertencia machine-local aplica al fragmento MCP de cada host:
  `.mcp.json` (Claude), `.codex/config.toml` (Codex) y la propuesta de
  OpenCode V2 embeben valores absolutos de `serverPath`/`--project` y
  deben re-fusionarse o regenerarse tras un traslado.
- OpenCode V2 tiene un archivo de configuracion completo dedicado,
  `.opencode/opencode.json`, que el host descubre y fusiona junto a
  `opencode.json`/`opencode.jsonc` de la raiz (verificado con
  `opencode v2.6.7`: las cuatro rutas de proyecto se cargan y se fusionan).
  `host activate --host opencode --apply` lo escribe (create-only: un archivo
  existente divergente es conflicto y nunca se sobrescribe) con
  `mcp.servers.scopegrain` activo (`type: "local"`, `disabled: false`) y las
  rutas machine-local `--project`/servidor; regenerar tras reubicar. El
  destino raiz `opencode.jsonc` (o `opencode.json`) sigue siendo un destino
  compartido de fusion manual declarado como entrada `mcp` omitida:
  `host manifest` lo etiqueta `shared`, la activacion lo lista en `skipped`,
  `doctor` nunca lo re-renderiza como fragmento, y el archivo raiz nunca se
  escribe. El fragmento generado `integrations/opencode-mcp.json` nace con
  `disabled: true` como propuesta para esa ruta raiz manual; el archivo
  dedicado `.opencode/opencode.json` es el que activa el MCP por defecto.
  Junto a el, la activacion instala las skills/agentes/comandos `scopegrain-*`
  y el plugin del gate; el bloque de `AGENTS.md` y `<configDir>/agent-manual.md`
  (manual interno de uso por agentes) indican al agente por defecto empezar
  por `scopegrain_context` y preferir las herramientas MCP `scopegrain_*`.
  Los fragmentos de Claude conservan el arreglo silencioso anterior; los
  de Codex son la excepcion acotada de la seccion siguiente.
- **Frescura de destinos aplicados:** `host activate` es create-only y nunca
  sobrescribe un archivo existente divergente. Si cambia `policy/` (por
  ejemplo, la lista `readOnlyMcpDeny` de agentes read-only), los
  `.opencode/agents/scopegrain-*.md` ya aplicados quedan obsoletos y la
  activacion los reporta como `conflict`, no los refresca. No existe un flag
  `--refresh-existing` en esta porcion; no se regeneran raices de host
  automaticamente. El operador debe revisar el conflicto, retirar/renombrar
  los archivos generados obsoletos (o aislar el subconjunto con `--entry`)
  y re-ejecutar `host activate --host opencode --apply`. `doctor` si expone
  la frescura en `opencode-readonly-agents` (nombra agentes obsoletos y sus
  acciones `deny` faltantes) y el estado del gate en `opencode-gate`;
  `context.hostGates.opencode` repite el estado del gate. Ninguno de los dos
  escribe ni regenera. `tests/security-wave-readonly-mcp.test.mjs`
  comprueba que los agentes renderizados y aplicados en un proyecto temporal
  si incluyen las 30 reglas `scopegrain_*`.
- `surface` selecciona un id de variante (p. ej. `app-cli`, `ide`) o una
  de sus superficies declaradas. Como las variantes de Antigravity emiten
  los mismos destinos con permisos distintos, omitir una superficie alli
  hace que los destinos duplicados colisionen en `conflict` — la
  seleccion es obligatoria en la practica. Para el host provisional,
  `format` es `'provisional'` y nada se auto-aplica.
- `--entry PATTERN[,PATTERN...]` (API: `select` o `only`) es un selector
  explicito de curacion para preview y `--apply`: cada patron glob (`*`
  dentro de un segmento, `**` entre segmentos, `?` un caracter) se compara
  sin distinguir mayusculas contra `kind`, `id`, `kind/id`, `destination` y
  `source` de cada entrada de activacion; un prefijo `!` excluye. Con
  patrones positivos solo se seleccionan las coincidencias; con solo
  exclusiones se parte de todo el plan del host y se quitan las excluidas.
  La seleccion se aplica despues de `--surface`/`--gate-only` y antes de
  clasificar o escribir: las entradas no seleccionadas se reportan en
  `omitted` junto a `selection {patterns, selected, omitted}`, nunca se
  escriben y sus destinos existentes (identicos o divergentes) quedan
  intactos. Una seleccion vacia, sin coincidencias o con un patron positivo
  que no casa con ninguna entrada falla con `INVALID_ARGS`. Sin `--entry`
  el comportamiento es el de siempre; sobre el conjunto seleccionado se
  conservan `PLAN_CONFLICT` y la politica create-only/noop.
- Los bytes de la propuesta se re-derivan del catalogo y la politica en
  el momento de la llamada; un archivo de propuesta editado a mano nunca
  se propaga a un destino.
- Todo artefacto generado lleva sello de provenance: frontmatter
  `metadata.generated-by`/`scopegrain-version`/`source` en Markdown,
  comentario `# generated-by` en TOML y la clave `x-scopegrain-version`
  en los `mcp_config.json` de archivo completo. Determinista (sin
  timestamps) — un archivo stale o copiado a mano se diagnostica sin
  re-renderizar.

### Codex: trust del proyecto y config de proyecto (verificado en 0.125.0)

Verificado en vivo contra `codex-cli 0.125.0` en un proyecto temporal
desechable (tareas 383 y 537; ningun experimento toco la config real del
usuario mas alla de leer su estado de trust ya existente):

- **Merge sintetizado create-only.** Los dos fragmentos que apuntan a
  `.codex/config.toml` (declaraciones `[agents.*]` de
  `integrations/native/codex/agents-fragment.toml` y bloque
  `[mcp_servers.scopegrain]` de `integrations/codex-mcp.toml`) se
  sintetizan en UN archivo de proyecto cuando el destino no existe aun
  o ya es byte-identico a la sintesis: `host activate --host codex
  --apply` lo crea como archivo completo `sharedConfig` (create-only,
  nunca sobrescribe; `update --reconcile` nunca lo reescribe si diverge).
  Si `.codex/config.toml` ya existe con otro contenido, ambos fragmentos
  vuelven a `skipped` (fusion manual) y el resto de la activacion se
  aplica igual. El archivo embebe rutas absolutas machine-local: debe
  quedar sin versionar y regenerarse tras reubicar proyecto o instalacion.
- **Trust: paso manual del operador, nunca de Scopegrain.** Codex solo
  carga el config de proyecto de directorios confiados; el trust vive en
  la config de USUARIO (`~/.codex/config.toml`), que Scopegrain nunca
  escribe. Sin trust, `codex mcp list` ni siquiera muestra `scopegrain`
  aunque el TOML de proyecto sea valido. Para confiar el proyecto,
  ejecutar `codex` dentro del proyecto y aceptar el prompt de trust, o
  anadir a mano a `~/.codex/config.toml` (ruta absoluta de la raiz del
  proyecto; forma literal-string observada en configs reales, la forma
  basic-string con backslashes escapados tambien se verifico):

  ```toml
  [projects.'C:\ruta\absoluta\del\proyecto']
  trust_level = "trusted"
  ```

- **Verificacion.** Con cwd en la raiz del proyecto (desde un subdirectorio
  resuelve por la raiz git; sin git, solo la raiz exacta cuenta):
  `codex mcp list` (o su salida estructurada) debe listar `scopegrain`, y
  `codex mcp get scopegrain` muestra el comando/args generados
  (`node <serverPath abs> --project <raiz abs> --config .scopegrain/config.json` en modo dev).
- **Negativos verificados (no usar como sustitutos):**
  `codex -c 'projects."<ruta>".trust_level="trusted"' mcp list` NO hace
  visible el config de proyecto (probado en tres formas de ruta): el
  override `-c` no sustituye el trust persistido en el archivo de usuario.
  En cambio `-c mcp_servers.scopegrain.command=...` si lista el servidor
  (prueba que la definicion es consumible), pero es solo de sesion y
  omite el archivo de proyecto: no es el camino soportado.
- **Verificacion desechable sin tocar la config real.** Para probar un
  proyecto temporal sin confiar nada en `~/.codex`: crear un
  `CODEX_HOME` temporal con un `config.toml` que contiene solo el bloque
  `[projects.'<ruta del temporal>'] trust_level = "trusted"` de arriba,
  ejecutar `codex mcp list` en formato JSON con cwd en el temporal y
  `CODEX_HOME` apuntando ahi (en 0.125.0 no exige login para
  `mcp list/get`), y borrar ambos temporales. Nunca anadir temporales a
  la config real del usuario para un experimento.
- **Agentes.** Las declaraciones `[agents.*]` viajan en el mismo archivo
  confiado (15 en el catalogo completo). En 0.125.0 no se encontro un
  comando de listado que exponga los agentes custom (`codex debug
  prompt-input` no los nombra): el descubrimiento en sesion interactiva
  queda sin verificar por CLI y no debe darse por hecho.
- **Lo que nunca se toca:** `~/.codex/config.toml` y su `trust_level`,
  la autenticacion de Codex y cualquier otra config global del host. La
  activacion solo crea, si acaso, el `.codex/config.toml` del proyecto.

Aplicar la activacion crea raices de host dentro del proyecto solamente
(`.claude/`, `.codex/`, `.opencode/`, `.devin/`, `.agents/`, `.cursor/`,
`.github/`, `.cline/`, `.roo/`, `.kilo/`, `.kilocode/`, `.gemini/` y
`.windsurf/`, mas el `GEMINI.md` de raiz para Gemini CLI). Nunca
escribe configuracion global de host y no otorga autoaprobacion. Los
hooks/plugins de gate son archivos project-local de archivo completo y
solo se materializan cuando el owner ejecuta explicitamente
`host activate --gate-only --apply`; `init` los proyecta como propuesta, nunca los
instala. La salida JSON de `init` (dry-run y apply) los divulga en
`nativeGateOffers`: host, surface, destinos, subconjunto `sharedConfig`,
limites y el `argv` exacto de activacion consentida, incluido `--gate-only`
(solo artefactos del gate, no bridges MCP/skills del host). Esa oferta no ejecuta
la activacion ni la mezcla con el consentimiento general de crear archivos.

Caso acotado de configuracion compartida: `.devin/hooks.v1.json` y
`.agents/hooks.json` son archivos completos solo cuando no existen; si el
usuario ya tiene hooks, la activacion reporta conflicto, no fusiona ni
sobrescribe, y el `--apply` completo aborta de forma atomica (el bridge
tampoco se crea, de modo que nunca queda un hook apuntando a un bridge
ausente). Llevan `sharedConfig: true` en el plan y `host manifest` los
etiqueta `shared`: `update --reconcile` nunca reescribe una version
divergente de esos archivos. Los bridges/plugins dedicados
(`scopegrain-gate-*`) si son archivos generados reconciliables.

No hay fusion automatica por diseno, y la razon no es pereza. La semantica
de orden de varios grupos `PreToolUse` en esos archivos no esta verificada:
una fusion que quede detras de un grupo permisivo del usuario instala un
gate que nunca se ejecuta — fail-open silencioso, peor que un conflicto —
y ademas escribiria en un archivo del usuario fuera del contrato
create-only que `update --reconcile` respeta. El conflicto es por tanto el
punto de entrega del procedimiento exacto, y el mensaje (tanto el `reason`
de la previsualizacion como el `PLAN_CONFLICT` de `--apply`) lo incluye:

1. Respaldar y renombrar aparte el archivo existente.
2. Ejecutar `host activate --host devin --gate-only --apply` (o
   `--host antigravity --surface app-cli`): crea el bridge y un archivo de
   hooks que solo contiene el grupo/clave de Scopegrain.
3. Reintegrar a mano los grupos guardados — Devin: dentro del arreglo
   `PreToolUse`; Antigravity: claves de nivel superior junto a
   `scopegrain-gate` — conservando `timeout: 15` y la ruta absoluta del
   bridge sin cambios.
4. Verificar que el bridge parsea (`node --check
   .devin/scopegrain-gate-bridge.mjs`) antes de confiar en el hook.

Tras una fusion manual el destino difiere legitimamente de la propuesta
generada: `host activate` lo seguira clasificando `conflict` y el check
`host-fragments` de `doctor` lo listara como divergente. Es esperado y no
una regresion — no re-ejecutar `--apply` sobre ese host sin revisar el
destino.

### Contenido ECC en Cursor (experimental)

Cuando hay contenido ECC montado por el id de bundle del converter
(`ecc-integration`), el adaptador de Cursor tambien lo proyecta en local: los
agentes y skills ECC por los bridges normales de `.cursor/agents/` y
`.cursor/skills/` (los ids siguen siendo `scopegrain-ecc-<raw>`), y cada regla
ECC como `.cursor/rules/<name>.mdc` solicitada por el agente
(`alwaysApply: false`). Tambien genera un descriptor declarativo de hooks
(`hooks-adapter.json`) que mapea los eventos de hook de Cursor de ECC sin
copiar ni un comando: `.cursor/hooks.json` nunca se escribe, y Cursor no expone
evento pre-edicion, asi que ningun evento de Cursor se conecta al gate
edit-class. El comportamiento de carga de Cursor varia por build y aqui no se
verifica contra un build real, asi que el host sigue `experimental` hasta que
exista un piloto nativo. El `AGENTS.md` raiz se queda en la raiz del proyecto:
el adaptador nunca instala `AGENTS.md` dentro de `.cursor`.

### Contenido ECC en Claude Code (experimental, tarea 585)

Cuando hay contenido ECC montado (bundle unico `ecc-integration` o packs por
dominio `ecc-<kind>`/`ecc-<kind>-N` de 568/569), el adaptador de Claude
proyecta el plugin `ecc@ecc` como fragmentos nativos equivalentes de
Scopegrain, nunca como el plugin: skills, agentes y comandos ECC por los
puentes normales de `.claude/skills/` y `.claude/agents/` (ids
`scopegrain-ecc-<raw>`; los comandos en forma skill con
`disable-model-invocation`), y cada regla ECC —solo por una ruta con reglas
(pack separado `ecc-rule` o reglas en el bundle unico)— como puente skill silenciado por descripcion bajo
`.claude/skills/` (no hay directorio de reglas documentado para Claude en
este repositorio: una regla asi NO es memoria siempre-activa). Genera ademas
un descriptor de proyeccion (`claude-ecc-projection.json`) y un adaptador de
hooks declarativo (`hooks-adapter.json`) que mapea los 8 eventos Claude de la
matriz 604 (28 hooks de comando ECC) sin copiar ni un comando: el
`hooks.json` del plugin nunca se duplica (prohibido en 606) y el unico gate
ejecutable sigue siendo la propuesta manual 606 separada
(`host gate --host claude`, merge a mano en `.claude/settings.json`).

Apilar esta instalacion con el plugin `ecc@ecc` habilitado —o con una
instalacion manual completa de ECC— esta prohibido: duplicaria ids y hooks
(562 §5). El flujo guiado `configure-ecc` (paso 1: el propietario confirma
que el plugin no esta habilitado; el harness nunca edita la configuracion
global del usuario en `~/.claude`; paso 2: `scopegrain update` en seco
(sin `--apply`) reporta el estado ECC preexistente `ecc.install.v1` en solo
lectura via los warnings `eccLifecycleReport` — `doctor` no lo diagnostica)
precede al `host activate --host claude`
habitual, y un guard del renderer falla cerrado si una propuesta reclama una
ruta `.claude-plugin/` o una copia del `hooks.json` de ECC.

Tier honesto: Claude sigue `experimental` y asi se declara en el descriptor
y en las instrucciones generadas. No existe piloto en sesion real: el runtime
de implementacion de 585 no tenia binario `claude` en PATH
(`claude --version`: no encontrado), asi que no hay evidencia de piloto que
citar ni se fabrica ninguna. La version minima declarada es un suelo de
capacidades (descubrimiento de skills `.claude/skills/<name>/SKILL.md` y
subagentes `.claude/agents/<name>.md`, invocacion `/scopegrain-*`), no una
version numerica: ningun suelo numerico se afirma hasta que un piloto real
registre la salida literal de `claude --version` junto con la evidencia de
descubrimiento/invocacion por superficie y la confirmacion de no-apilado
(protocolo en `CLAUDE_MINIMUM`, `src/hosts/claude-ecc.mjs`). Las fixtures de
proyeccion fijan el contrato; no son aceptacion del host.

## Hooks nativos de enforcement

Para los tres hosts con superficie de hooks documentada (OpenCode soportado;
Devin y Antigravity legado experimental), la activacion consentida puede
instalar un gate pre-edicion acotado.
La evidencia viva del propio hook es limitada: el piloto de OpenCode es
`opencode v2.3.2` en Windows (2026-11-23); la revalidacion 2026-12-29 con
`opencode v2.6.7` en VantaDB valido config fusionada, agentes, MCP e
invocacion de tools; y el 2026-12-31 una prueba viva con `opencode v2.7.0`
(Windows, fixture desechable, modelo gratuito) valido `permission.evaluate`
real para edit/shell, la mutabilidad de `event.effect`/`event.message`,
`tool.execute.before` y `session.hook("context")`. La misma prueba observo
que un plugin cuyo `setup()` lanza deja el plugin sin cargar y la sesion
continua (fail-open del arranque de plugin). Devin y Antigravity siguen
pendientes de piloto de enforcement vivo:

| Host | Archivo instalado | Mecanismo |
| --- | --- | --- |
| Devin | `.devin/hooks.v1.json` + `.devin/scopegrain-gate-bridge.mjs` | `PreToolUse` command hook |
| OpenCode | `.opencode/plugins/scopegrain-gate.js` + `.opencode/scopegrain-gate-bridge.mjs` | plugin v2 `permission.evaluate`; `execute.before` solo como fallback |
| Antigravity App/CLI | `.agents/hooks.json` + `.agents/scopegrain-gate-bridge.mjs` | `PreToolUse` command hook |

El bridge invoca `scopegrain task gate` con la accion abstracta `edit` y,
cuando el payload del hook trae la ruta de la edicion, la pasa como
`--path` para que el gate la contraste contra el scope de la tarea activa
(tarea 552; ver los limites explicitos mas abajo).
Cobertura runtime (tarea 606, decision 605 corregida en 605-R; ADR 0008):
las herramientas de clase edicion (`edit`/`write`/`patch` y equivalentes
documentados) y —donde esta cableado— las de clase ejecucion
(bash/shell) delegan siempre en `task gate`; exec evalua las acciones
`edit`+`verify` (el workflow no tiene una accion exec de primera clase)
y en PLAN se deniega. Hoy cablean edit+exec OpenCode y la propuesta
manual de Claude (tier experimental, sin piloto en vivo que la
confirme); Devin y Antigravity cablean solo edit y declaran exec y
SessionStart no cableados (vocabulario shell no verificado aqui). El
plugin de OpenCode no usa listas fijas propias: reenvia al bridge toda
accion o herramienta que no sea de lectura ni herramienta host conocida;
el clasificador unico (`classifyHookTool`) decide edit, exec y lo no
clasificable (que falla cerrado; tarea `1fdebdcd`). Las lecturas y las
herramientas host conocidas fuera de edit+exec (`question`, `subagent`,
`task`, todo, `skill`, `webfetch`, `websearch`) quedan fuera de cobertura
y no se bloquean; solo los nombres desconocidos fallan cerrados (las
herramientas MCP o custom sin clasificar caen en `other` y se deniegan
fail-closed si llegan al hook). Red, herramientas MCP y acciones de UI no
son clases cubiertas (si una de ellas llega al hook como no clasificable,
falla cerrada: el gate no las autoriza); esto no es un
sandbox, y el posture de permisos propio del host sigue aplicando
siempre. Los equivalentes SessionStart son solo-contexto (sin decision
de permiso) y los post-tool solo-registro (nunca enforcement): una
herramienta que ya corrio no se autoriza ni se deniega retroactivamente.
Duplicar el `hooks.json` del plugin ECC esta prohibido; ningun hook ECC
autoriza por si solo ni repara codigo en PLAN. Cuando el bridge puede ejecutarse, su decision es
fail-closed: cualquier error del gate se traduce a `block`/`deny` nativo.
En OpenCode un `allow` del gate no degrada un `ask` preexistente del host;
la aprobacion humana del host sigue aplicando. Antigravity IDE no instala
este hook porque esa superficie sigue experimental.

### OpenCode: `permission.evaluate`, fallback `execute.before` y fuente de la API del plugin

`permission.evaluate` es la superficie primaria que el plugin generado
intenta registrar (`ctx.permission.hook('evaluate', …)`) y
`execute.before` es el fallback de compatibilidad
(`ctx.tool.hook('execute.before', …)`) cuando la primera no existe o su
registro rechaza. Este repositorio no cita una fuente oficial documentada
para ninguna de las dos superficies: la seccion [Fuentes](#fuentes)
enumera para OpenCode commands, agents, MCP y la fuente de migracion
V1/V2, pero ninguna pagina de plugins/permisos del host, y el plugin
generado no lleva cita de esa API. Lo probado en este repositorio es el
comportamiento de nuestro plugin contra eventos fabricados en las suites
del gate —con la forma de campos observada en el piloto/smoke para
`resources` e `input.filePath`— y, para superficies concretas como la
forma del evento `bash` en 2.3.2, la referencia del riesgo declara
expresamente que no se verifico contra una sesion viva del host. La
revalidacion 2026-12-29 con `opencode v2.6.7` en VantaDB (self-run;
`docs/internal/verification.md`, `.scopegrain/evidence/opencode-validation-2026-12-29.md`
en ese proyecto) probo config fusionada, agentes `scopegrain-*`, MCP
conectado e invocacion de `scopegrain_status`/`scopegrain_skills_status`,
pero no el registro de hooks, ni la mutabilidad de `event`, ni que el host
bloquee cuando `setup()` lanza. Trata por tanto la estabilidad de los
nombres de hooks y de los campos del evento como superficie del host no
garantizada por una fuente citada aqui. En `opencode v2.7.0` observado el
2026-12-31 (`docs/internal/opencode-host-harden-validation.md`): si un plugin
lanza durante `setup()`, el host registra `WARN failed to load plugin`, lo
omite y la sesion continua (fail-open del arranque de plugin); no es un
bloqueo duro. Por eso la garantia fail-closed aplica al bridge cuando el
plugin si carga (cualquier decision o error inesperado deniega), y el
operador debe verificar el estado instalado (`doctor`, `opencode-gate`) y el
arranque del plugin en su build. Los hooks reales `permission.evaluate`,
`tool.execute.before` y `session.hook("context")` se observaron en `v2.7.0`
con mutacion de evento efectiva; `v2.6.7` y fuera de Windows siguen pendientes.

### Tool-risk hold (opt-in)

El hold de riesgo de herramienta (tarea 370) se activa solo de forma
explicita y para OpenCode:

- Por API de host: `gateProposal(ctx, { host: 'opencode', toolRisk: { minRisk:
  'medium'|'high'|'critical' } })`, `renderGateArtifacts(..., toolRisk)` y
  `buildActivation/prepareActivation/applyActivation(..., toolRisk)`.
- Desde la CLI: `--min-risk medium|high|critical` en `host gate` y en
  `host activate` (vista previa y `--apply`). El flag explicito se pasa como
  `toolRisk: { minRisk }`, manda sobre el archivo de proyecto y un valor
  invalido falla cerrado con `INVALID_ARGS` antes de planificar escrituras.
- Desde el proyecto: un archivo `.scopegrain/policy/tool-risk.json` con forma
  cerrada `{"schemaVersion":1,"minRisk":"medium|high|critical"}`. Lo leen
  `host gate` y `host activate` cuando no hay `--min-risk`; un archivo ausente
  deja el hold desactivado (`RISK_MIN_RISK = null`), uno malformado falla
  cerrado (`POLICY_MALFORMED`) y un `toolRisk: null` explicito lo desactiva
  aunque el archivo lo active. El bridge instalado refleja `RISK_MIN_RISK` y
  la paridad byte a byte con `host gate` se prueba en
  `tests/security-wave-tool-risk.test.mjs` (incluido el cableado
  `--min-risk` -> bridge instalado).

El hold es una regla de endurecimiento opt-in: en medium/high retiene como
`ask`, en critical deniega, registra en `<paths.state>/gate-holds.jsonl` y la
liberacion exige una credencial separada del token que lo levanto.

En la superficie primaria, el handler traduce la decision del bridge sin
perder el `ask`: un `deny` fija `effect: 'deny'`, un `ask` del gate fija
`effect: 'ask'` (require-gate endurece un `allow`, nunca debilita un
`deny` ya resuelto del host) y un `allow` no toca el efecto del host. En
el fallback `execute.before` esa traduccion no existe: el handler solo
deja pasar una decision `allow` y lanza un error ante cualquier otra
decision, incluida `ask`. Es decir, en el fallback un `ask`
(require-gate: «hace falta revision del operador») se convierte en
bloqueo de la llamada, no en un prompt: falla cerrado, a costa de
contradecir el contrato `ask` de la superficie primaria y de retirar al
operador la oportunidad de aprobar esa edicion en el prompt del host.
Los errores del bridge llegan a ese mismo punto como `deny` (la funcion
de decision del plugin convierte un spawn fallido o una salida invalida
en `deny`), asi que en el fallback `ask`, `deny` y error de evaluacion
resultan indistinguibles para el operador: la edicion no se ejecuta. La
decision registrada para este comportamiento es documentarlo tal cual,
sin cambiar el codigo del fallback.

`host gate` distingue lo que de verdad decide con dos campos. `gateKind:
'executable'` significa que un hook invoca `task gate` y aplica su veredicto
(Devin, OpenCode, Antigravity App/CLI y la propuesta manual de Claude);
`gateKind: 'declarative'` significa que solo se declara politica del host
(Codex, `approval_policy = "on-request"`) y el gate nunca se consulta;
`gateKind: null` significa que no hay superficie verificada y no se emite
fragmento. `shell` (`'posix'` | `'cmd'` | `'powershell'` | `null`)
identifica la gramatica con la que se genero el comando: es machine-local,
no portable entre sistemas, y el wrapper de Claude remapea todo codigo
no-cero a 2 en ambas gramaticas. Por defecto (inferencia por plataforma) no
se emite variante PowerShell —solo `posix`/`cmd`—; con `shell` explicita
`'powershell'`/`'pwsh'` la propuesta si emite la variante PowerShell, y un
host con otra shell debe regenerar, no copiar, el wrapper.

Presupuesto de tiempo del hook: el hook declara `timeout: 15` s y el bridge
limita su propia espera de `task gate` a 8 s, con un margen derivado del
template y verificado en generacion (debe quedar al menos 2 s para el
arranque de procesos). El margen es la unica defensa real contra un kill
del host: un hook matado no imprime decision y ningun wrapper puede
recuperarse de eso. Sobre eso, el comando incluye un fallback fail-closed
cuando node o el bridge no arrancan (codigo no-cero) y, en la gramatica
POSIX, tambien cuando el bridge sale 0 sin imprimir decision; en `cmd` el
fallback solo cubre el fallo de lanzamiento. Los valores no se cambian a la
ligera: subir el `timeout` del hook o bajar el del bridge exige medir el
peor caso real de `task gate` en la maquina, no una estimacion.

Todos estos archivos contienen rutas absolutas machine-local. Deben quedar
fuera de versionado. Tras mover el proyecto o la instalacion, revisar el
destino: los bridges/plugins dedicados divergentes pueden reconciliarse con
`update --reconcile --apply`; `.devin/hooks.v1.json` y `.agents/hooks.json`
son configuracion compartida y requieren fusion manual o reemplazo explicito
del owner antes de repetir `host activate --apply`.

Limites explicitos del modelo: el gate usa la tarea activa del proyecto (o
`SCOPEGRAIN_TASK`) y no esta ligado a sesiones concurrentes del host. Es
control de workflow no adversarial, no una frontera de seguridad: red,
MCP, UI del host, herramientas fuera de las clases cableadas en cada
host (606/ADR 0008) y la auto-modificacion de archivos
del gate quedan fuera de su autoridad. Por ruta (verificado en vivo en el
smoke 541 y corregido en la 552): cuando el payload del hook trae la ruta
de la edicion — Devin y Antigravity `PreToolUse` (`tool_input.file_path`
y variantes conocidas), OpenCode `permission.evaluate` (`resources`) y
`execute.before` (`input.filePath`) — el bridge la pasa a
`task gate --path` y el gate deniega fail-closed si la ruta escapa de la
raiz del proyecto, si la tarea no declara scope escribible o si queda
fuera del scope declarado de la tarea activa. Cuando el payload no trae
una ruta reconocible — incluida la propuesta manual de Claude, cuyo
wrapper de shell no parsea el stdin del hook — la decision degrada al
comportamiento anterior: solo accion y tarea activa, sin discriminacion
por ruta. Esa degradacion es el comportamiento declarado para esos
casos, no una garantia de contencion. El bridge falla cerrado cuando puede
ejecutarse y el comando incluye un fallback de denegacion para fallos de
lanzamiento y, en POSIX, para un bridge que no imprime decision; un timeout
externo del host, hooks deshabilitados o un host que no carga la
configuracion siguen siendo dependientes del host — el margen entre el
deadline del hook y el del bridge solo reduce la probabilidad de un kill,
no puede convertirse en una garantia absoluta desde el cliente.

Endurecimiento del bridge (tarea 643): dos decisiones declaradas cierran
los opcionales de la revision de la 552/554 sin cambiar la semantica
alli cerrada. (1) Stdin ilegible: quien envia JSON por stdin es el hook
`PreToolUse` de Devin/Antigravity (el plugin de OpenCode siempre
serializa JSON, y la propuesta manual de Claude nunca invoca el bridge:
su wrapper llama a `task gate` sin parsear stdin), asi que un stdin no
vacio que no parsea como JSON es entrada malformada, no una forma
legitima: el bridge deniega fail-closed con motivo legible, sin evaluar
el gate y por tanto sin linea en el registro de decisiones. El stdin
vacio (o solo espacios, o terminal) sigue siendo «sin payload» y degrada
a la decision solo-accion/tarea-activa declarada en la 552. (2) Exceso
de rutas: ya no se capa en silencio en 8. Se evaluan TODAS las rutas
extraidas bajo un unico deadline compartido (el mismo presupuesto total
que tenia una sola evaluacion); gana la mas estricta y, si el presupuesto
se agota a mitad de la lista, se deniega fail-closed en vez de aprobar
la cola sin evaluar. Trade-off aceptado: una edicion legitima de varios
ficheros completa cuando todas estan en scope, al coste de un spawn del
gate por ruta; la latencia queda acotada dentro del deadline del hook.

Registro de decisiones (tarea 553): cada evaluacion de `task gate` —
permitida, denegada, require-gate (registrada como `ask`) o error de
evaluacion — se anade como una linea JSON a
`<paths.state>/gate-decisions.jsonl`, con tarea activa (id/slug o
`null`), host (el `--host` que pasa el bridge), accion, ruta evaluada
si el payload la trajo, decision, motivo y hash encadenado
(`prevHash`/`hash`). La escritura usa el lock verificado
`gate-decisions.jsonl.lock` con reintentos breves entre procesos
concurrentes del bridge; al cruzar el tamano de documento del policy o
las 1000 lineas, el escritor rota el segmento completo a
`gate-decisions/archive/` bajo el mismo lock (segmentos inmutables,
nunca borrados por el harness: su archivo o borrado posterior es del
operador, fuera de estas rutas declaradas). Se lee con la superficie
existente `memory list --log gate-decisions [--tail N]` y `doctor`
(check `gate-decisions`) verifica el esquema cerrado y la cadena
completa, incluidos los segmentos archivados. Un fallo al registrar
nunca invierte la decision: el resultado la senala como
`decisionLog.recorded: false` con su error y la decision computada se
aplica igual; los fallos en los que el CLI ni siquiera arranca
(spawn/timeout del bridge) no dejan linea, porque no hubo evaluacion
del gate que registrar.

## Activacion y recuperacion

Inspeccionar el plan de activacion generado completo, fuente, destino,
version/superficie y ajustes existentes. La activacion requiere
aprobacion especifica para ese fixture/proyecto y cualquier herramienta,
modelo, red o costo asociado. La inicializacion no instala
hooks/plugins por defecto (`init --install-hooks` es el consentimiento
explicito que instala solo los artefactos de gate), no altera raices de host activas, no otorga
autoaprobacion, no registra servidores externos ni inicia MCP.

`host manifest --project PATH --host NAME [--surface X]` produce el
manifiesto de instalacion por host (paridad spec-kit): cada archivo que
la activacion generaria, con sha256 y etiqueta de propiedad —
`whole` (archivo propio del harness), `partial` (archivo del usuario con
seccion gestionada `SCOPEGRAIN`) o `shared` (configuracion del host:
fusion manual o hook create-only no reconciliable). Es un artefacto de previsualizacion de solo
lectura; escribir o aplicar sigue siendo un paso explicito aparte.

La configuracion MCP es machine-local. Una reubicacion puede dejar rutas
absolutas apuntando al proyecto o instalacion anterior; `doctor` reporta
esa condicion. El check `host-merge-targets` inspecciona ademas cada
destino `merge`/`manual` declarado (`.mcp.json`,
`.codex/config.toml`, `.devin/config.json`, `opencode.jsonc`,
`.vscode/mcp.json`, `.vscode/settings.json`, `.cursor/mcp.json`,
`.roo/mcp.json`, `kilo.jsonc`,
`.gemini/settings.json`, ...) y
verifica que el bloque `scopegrain` fusionado siga presente e integro —
un destino ausente o con la fusion perdida falla el check. El rebinding
requiere revision del nuevo destino, no un reemplazo silencioso. La
restauracion de recursos solo recupera bytes canonicos ausentes
compatibles; no sobrescribe archivos divergentes ni reconecta un
servicio MCP remoto.

`uninstall` deriva su conjunto de borrado de la configuracion actual, no del
journal de lo generado. Si el conjunto de `hosts` se reduce despues de
`init`, las propuestas nativas de los hosts retirados, sus puntos de entrada
en la raiz y los artefactos que divergieron sobreviven a `uninstall
--apply` y requieren una segunda pasada manual; los registros de tarea se
preservan por diseno. Medido en el fixture del piloto OpenCode del
2026-11-23: 235 archivos borrados, 103 directorios retirados, 2 divergentes
reportados como `leftBehind` y 532 propuestas obsoletas que hubo que
retirar a mano.

El CLI portable funciona sin registro nativo. Su servidor MCP vinculado
al proyecto es una superficie de consulta stdio opcional, no un ejecutor
remoto mutante.
Ver [onboarding](onboarding.md), [seguridad](security.md) y
[verificacion](internal/verification.md).

## Paridad Windows

Lo especifico de Windows se resuelve en piezas compartidas, no en literales
dispersos por los adaptadores:

- **Raices de usuario** (`src/hosts/home.mjs`): una sola tabla
  `HOST_HOME_ROOTS` declara las rutas globales documentadas (`~/.claude`,
  `~/.codex`, `~/.config/opencode`, ...) en la forma canonica e independiente
  de la plataforma `~/...`; `renderHostHome` las escribe para el operador
  (`%USERPROFILE%\...` en win32, `~/...` en el resto). En win32 el directorio
  de usuario se resuelve con prioridad `USERPROFILE` > `HOMEDRIVE`+`HOMEPATH`
  > `HOME` (Git Bash/MSYS exporta un `HOME` estilo POSIX que win32 no puede
  abrir); en POSIX manda `HOME`. `env.home` sigue siendo el seam de tests.
- **Destinos globales**: `isHostHomeToken` reconoce `~/x`, `~\x`,
  `%USERPROFILE%\x`, `$HOME/x`, `${HOME}/x` y `$env:USERPROFILE\x`
  (separadores de ambos estilos, sin distinguir mayusculas). Un destino global
  se clasifica manual-only ANTES de canonicalizar: sin ese reconocimiento,
  `%USERPROFILE%/.claude/skills` es una ruta relativa de proyecto valida y la
  activacion podria crear esa carpeta dentro del proyecto. Los descriptores
  conservan siempre `~/...`; solo el texto para el operador usa la forma de la
  plataforma.
- **Comparacion de rutas**: la identidad de rutas en win32 pasa por
  `portableKey` (la canonicalizacion unica de comparacion: separadores, `..` y
  mayusculas). POSIX sigue comparando byte a byte.
- **Reescritura de rutas en hooks**: `bridgeHookCommand`, `claudeGateCommand`
  y `claudeSessionStartCommand` citan cada ruta como un token unico. En la
  gramatica PowerShell se usa el operador de llamada `&` con literales
  entrecomillados simples (una comilla simple interna se duplica:
  `o'brien` -> `o''brien`; `$`, `%` y `"` quedan literales) y
  `$LASTEXITCODE` para el fallo cerrado. En cmd.exe se usan comillas dobles y
  se rechaza con error tipado lo que esa gramatica no puede citar con
  seguridad (`"`, `%`, `!`, y una ruta que termina en barra invertida, porque
  la barra escaparia la comilla de cierre). Los artefactos JSON
  (`hooks.v1.json`, `hooks.json`, settings) se serializan con
  `JSON.stringify`, asi que barras invertidas y comillas sobreviven al
  parseo; hay tests que comparan los comandos generados y los ejecutan con
  `pwsh` real.
- **CRLF y BOM**: las lecturas de configuracion, hooks y plantillas del host
  decodifican con `src/hosts/host-text.mjs` (UTF-8 estricto, un BOM inicial
  retirado, CRLF intacto porque JSON/TOML/JS lo toleran). La normalizacion es
  solo para parsear: la identidad por bytes (hashes del manifiesto, digests de
  integridad, comparacion create-only y verificacion de cache) sigue viendo el
  fichero tal cual esta en disco, asi que una copia CRLF nunca pasa en
  silencio como el artefacto pineado.
- **Junctions y symlinks**: las rutas de host reutilizan la contencion
  existente (`resolveInside`/`assertNoSymlinkChain`, `mkdirpVerified`). Una
  junction en la raiz de un host hace que cada destino de la vista previa sea
  conflicto y que el apply se rechace con error tipado; nunca se escribe a
  traves de ella.

Limitaciones reales (no hay paridad total):

- El instalador de ECC (`install.ps1`, `install.sh`) no se ejecuta ni se
  replica: es contenido no confiable fuera de la frontera (560) y ningun byte
  ECC se instala desde aqui.
- La variante PowerShell de los wrappers solo se emite con peticion explicita
  (`--shell powershell|pwsh`); la inferencia por plataforma en win32 produce
  la gramatica cmd.exe, que es la que un hook de Devin/Antigravity recibe por
  defecto. Un host que ejecute hooks por otro shell debe regenerar, no copiar.
- El diagnostico AgentShield de `doctor` sigue anclado a bytes: un
  `.claude/settings.json` con BOM UTF-8 (PowerShell 5) se reporta como
  superficie no escaneada (aviso conservador), nunca como escaneo limpio
  falso.
- No hay traduccion de rutas WSL/MSYS (`/mnt/c/...`, `/c/...`) a win32: el
  orden de raices evita depender de ellas, no las convierte.
- El gate sigue siendo control de workflow no adversarial, no un sandbox, y
  la matriz de hosts esta congelada: esto es plataforma, no semantica del
  gate.

## Pilotos nativos

Devin Local completo su piloto en una sesion fresca real el 2026-11-17 y
Antigravity App/CLI completo el suyo el 2026-11-19 (ver Estado arriba);
OpenCode V2 completo el suyo el 2026-11-23. Devin Cloud permanece fuera
del alcance del piloto de Devin. Para cada otra version/superficie
seleccionada — Claude, Codex, la superficie IDE de Antigravity, el
provisional Hermes y los cinco de la tier 2b — aprobar separadamente un piloto
aislado: verificar descubrimiento e invocacion, herramientas reales de
roles y denegaciones de escritura, efectos MCP/red no aprobados,
delegacion, interrupcion/reanudacion, recuperacion sin repetir efectos y
limpieza solo de la configuracion propia aprobada. Conservar transcripts,
versiones reales, logs y diffs completos. El exito en un host o superficie
no valida a otro.

### Procedimiento de validacion de piloto

Procedimiento manual por host/superficie. Es una accion del owner: la
ejecucion requiere un host real instalado y aprobacion explicita de
cualquier herramienta, modelo, red o costo asociado.

1. **Preparacion aislada.** Proyecto fixture nuevo (no el repo de
   desarrollo): `scopegrain init`, catalogo proyectado, `host activate
   --host <H> [--surface S] --apply`. Registrar versiones reales del
   host, del runtime `node` y del OS en la evidencia.
2. **Descubrimiento.** Sesion fresca del host real: verificar que las
   skills/puentes aparecen sin pasos manuales no documentados, que el
   namespace `scopegrain-` no colisiona con built-ins y que el fragmento
   MCP carga el servidor (o permanece deshabilitado si el fragmento lo
   declara).
3. **Invocacion.** Ejecutar al menos una skill `scopegrain-*` y una
   herramienta MCP de solo lectura (p. ej. `scopegrain_status`);
   verificar salida correcta contra el estado del fixture.
4. **Denegaciones.** En rol de solo lectura intentar una operacion de
   escritura nativa y una via MCP de terceros: ambas deben fallar o
   pedir aprobacion — documentar el alcance real (la denegacion nativa
   no aísla efectos MCP externos, ver el piloto Antigravity).
5. **Interrupcion y reanudacion.** Cortar una operacion a mitad y
   reanudar: sin repeticion de efectos, sin estado corrupto.
6. **Limpieza.** Desactivar y borrar solo la configuracion aprobada del
   fixture; verificar que no quedan rastros en config global del host.
7. **Evidencia.** Conservar transcript completo, diffs de archivos
   escritos, versiones y logs. Registrar el resultado en este documento
   (Estado) con fecha — un host/superficie validado en una sesion real
   (self-run) no implica ningun otro.

Criterio de validacion: los 7 pasos ejecutados con evidencia archivada.
Criterio de fallo: cualquier paso sin verificar deja el host/superficie
como "sin piloto" — nunca "validado parcial".

## Fuentes

Los contratos de implementacion son
[native adapters](../policy/native-adapters.json) y
[native variants](../policy/native-variants.json).
Fuentes oficiales consultadas durante la migracion:

- Claude [skills](https://code.claude.com/docs/en/skills) y
  [subagents](https://code.claude.com/docs/en/sub-agents).
- Codex [descubrimiento de skills](https://github.com/openai/codex/blob/main/codex-rs/ext/skills/src/host_roots.rs)
  oficial y [cargador de roles](https://github.com/openai/codex/blob/main/codex-rs/agent-roles/src/loader.rs).
- OpenCode [commands](https://opencode.ai/docs/commands/),
  [agents](https://opencode.ai/docs/agents/),
  [MCP](https://opencode.ai/docs/mcp-servers/) y
  [fuente de migracion versionada](https://github.com/anomalyco/opencode/blob/v2.1.2/services/www/src/docs/content/migrate-v1.mdx).
- Devin [skills](https://docs.devin.ai/cli/extensibility/skills/creating-skills.md),
  [subagents](https://docs.devin.ai/cli/subagents.md) y
  [MCP](https://docs.devin.ai/cli/extensibility/mcp/configuration.md).
- Antigravity [skills](https://antigravity.google/docs/skills),
  [subagents](https://antigravity.google/docs/subagents),
  [MCP](https://antigravity.google/docs/mcp) y
  [workflows de IDE](https://antigravity.google/docs/ide/workflows).
- Cline [skills](https://docs.cline.bot/customization/skills),
  [layout de configuracion](https://docs.cline.bot/getting-started/config),
  [reglas](https://github.com/cline/cline/blob/main/docs/customization/cline-rules.mdx)
  y [MCP](https://github.com/cline/cline/blob/main/docs/mcp/mcp-overview.mdx).
- Roo Code [skills](https://github.com/RooCodeInc/Roo-Code/blob/main/apps/docs/docs/features/skills.mdx),
  [instrucciones/AGENTS.md y reglas](https://github.com/RooCodeInc/Roo-Code/blob/main/apps/docs/docs/features/custom-instructions.md),
  [slash commands](https://github.com/RooCodeInc/Roo-Code/pull/6263) y
  [MCP de proyecto](https://roocodeinc.github.io/Roo-Code/features/mcp/using-mcp-in-roo/).
- Kilo Code [skills](https://kilo.ai/docs/customize/skills),
  [workflows/slash commands](https://kilo.ai/docs/customize/workflows),
  [custom modes/agentes](https://kilo.ai/docs/customize/custom-modes),
  [subagentes](https://kilo.ai/docs/customize/custom-subagents),
  [reglas](https://kilo.ai/docs/customize/custom-rules),
  [AGENTS.md](https://kilo.ai/docs/customize/agents-md) y
  [MCP](https://kilo.ai/docs/automate/mcp/using-in-kilo-code).
- Gemini CLI [skills](https://geminicli.com/docs/cli/using-agent-skills/),
  [comandos TOML](https://geminicli.com/docs/cli/custom-commands/),
  [GEMINI.md/contexto](https://geminicli.com/docs/cli/gemini-md/) y
  [MCP](https://geminicli.com/docs/tools/mcp-server/).
- Windsurf [skills y superficie de customizacion](https://docs.windsurf.com/windsurf/cascade/skills.md)
  y [importacion de configuracion en Devin CLI](https://docs.devin.ai/cli/reference/configuration/read-config-from).
- Hermes Agent [configuracion](https://hermes-agent.nousresearch.com/docs/user-guide/configuration),
  [MCP](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp),
  [skills](https://hermes-agent.nousresearch.com/docs/user-guide/features/skills)
  y [referencia de config MCP](https://hermes-agent.nousresearch.com/docs/reference/mcp-config-reference)
  — consultadas para la propuesta provisional; no verificadas contra una
  instalacion real.

## Higiene de raices de host y check doctor

Las raices project-local de host (`.opencode/skills`, `.opencode/agents`,
`.opencode/commands`, `.opencode/opencode.json`, `.agents/`, `.claude/`,
`.devin/`, `.codex/`) son salida generada machine-local del catalogo y la
politica, no fuente versionada: `.gitignore` las excluye y se regeneran con
`scopegrain host activate --project . --host <name> --apply` tras mover el
proyecto o actualizar el catalogo. No copies copias obsoletas entre raices ni
versionar comandos de herramienta con rutas personales.

El check `host-roots` de `doctor` (solo lectura) inspecciona esas raices:
archivos que no pertenecen a ningun plan de activacion configurado se
reportan como warning (copias stale o archivos de herramienta), mientras que
una ruta absoluta personal fuera del proyecto (por ejemplo
`C:\\Users\\<usuario>\\AppData\\...` o `/home/<usuario>/...`) es un fallo
bloqueante que nombra el archivo; el fix es quitarlo y regenerar con
`host activate`. Un archivo desconocido sin rutas personales no bloquea.

El check `opencode-readonly-agents` valida que cada agente de solo lectura
aplicado bajo `.opencode/agents/scopegrain-<rol>.md` conserve
`mode: subagent` y cubra las 30 acciones de `readOnlyMcpDeny` declaradas para
OpenCode v2 en `policy/native-variants.json`. Un agente aplicado con deny
frontmatter viejo (solo edit/shell/subagent) falla hasta regenerar con
`scopegrain host activate --project . --host opencode --apply`.

El check `opencode-gate` expone si el gate opcional de OpenCode esta
instalado: ambos artefactos project-local presentes
(`.opencode/plugins/scopegrain-gate.js` y `.opencode/scopegrain-gate-bridge.mjs`)
reportan `installed: true`, `status: "installed"`; si falta uno es
`partial` (warning no bloqueante con `fix`) y si no hay ninguno es
`not-installed` informativo (`ok: true`, no bloquea doctor) con el comando de
instalacion `scopegrain host activate --project . --host opencode --gate-only
--apply`. El fallback CLI `scopegrain context` expone el mismo estado en
`hostGates.opencode` (`configured`, `installed`, `status`, `files`, `missing`,
`installCommand`); doctor y context son solo lectura y nunca instalan ni
reparan el gate. En la proyeccion curada de este repositorio el gate no esta
instalado: doctor lo reporta como `not-installed` (opcional) mientras los
agentes de solo lectura si llevan la lista `readOnlyMcpDeny` completa.

OpenCode activa MCP por defecto escribiendo el archivo project-local
`.opencode/opencode.json` (`mcp.servers.scopegrain` con `disabled: false`);
el `opencode.jsonc` raiz sigue siendo solo una ruta de fusion manual opcional.
Solo las skills seleccionadas por el catalogo/perfil se proyectan en
`.opencode/skills` (una raiz aplicada puede mostrar un subconjunto parcial,
p. ej. 44 de 323 entradas hasta regenerar); la fuente canonica es el snapshot
del catalogo y `scopegrain_skills_search`.
