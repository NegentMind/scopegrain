# ADR 0008: los gates nativos cubren clases edit+exec delegando en `task gate`

- Status: accepted
- Rationale: documented
- Date: 2026-12-15 (owner decision 605; correction 605-R1/R2/R3; task 606)
- Supersedes: ADR 0004 (solo edit-class; sin mediación de shell)
- Host support tiers superseded in part by: [ADR 0013](0013-opencode-only-host-scope.md) (solo OpenCode V2 es `supported`; Devin/Antigravity pasan a legado experimental; la cobertura edit+exec de este ADR sigue vigente)

## Contexto

El ADR 0004 limitó los gates nativos por hook a herramientas de clase
edición y dejó la ejecución de shell en un modelo de amenazas separado y
no construido. La decisión del owner 605 amplió después la cobertura
runtime decidida a las clases edit + exec, delegando siempre en
`scopegrain task gate` / `checkAction` (mandan workflow, metodología y
approvals; un hook nunca autoriza por sí solo ni repara código en PLAN).
La revisión 605-R corrigió los tiers: los hosts con artefacto gate
instalable son devin, opencode y antigravity; los tiers de piloto nativo
vigentes son supported para esos tres y experimental para claude, codex
y el resto; el objetivo GA de la 640 (supported OpenCode + Claude Code)
no se declara para Claude hasta que un piloto en sesión real lo
evidencie.

## Decisión

- La cobertura es edit + exec donde una superficie de host verificada
  está cableada; gobiernan las declaraciones `wired` por host en
  `src/core/hooks-policy.mjs` (`runtimeHookSurface`), nunca la etiqueta
  de tier por sí sola:
  - OpenCode (supported): el plugin generado reenvía las herramientas
    de edición y las de ejecución bash-class al bridge del gate; exec
    delega en `task gate` para `edit` y `verify` (el vocabulario del
    workflow no tiene una acción exec de primera clase) y solo permite
    cuando al menos una evaluación permite y ninguna pide
    require-gate ni falla. En PLAN, exec se deniega.
  - Claude Code (experimental): la propuesta manual de settings cablea
    edit mediante un wrapper directo a `task gate` y exec mediante el
    bridge renderizado (protocolo de salida de Claude: solo el exit 2
    bloquea; todo no-cero se remapea a 2). El tier sigue experimental:
    no existe evidencia de piloto en vivo en este repositorio, y la
    nota de fail-open latente de la auditoría 2026-11-24 sobre los
    exit 1/3 se declara como límite, no se maquilla.
  - Devin / Antigravity (tiers nativos supported): sus artefactos
    conservan el cableado edit-class validado; exec y SessionStart se
    declaran no cableados porque su vocabulario de herramientas shell
    no está verificado en este repositorio. Codex sigue siendo solo
    aprobación declarativa del host (nunca llama a `task gate`); cursor
    sigue como adaptador declarativo; todo otro host declara la
    ausencia de superficie verificada.
- `policy/operation-limits.json` declara `gateCoverage: "full"`, definido
  desde ahora como evaluación edit+exec donde está cableado (la ausencia
  del campo sigue cayendo al posture histórico edit-class para copias
  fijadas). `full` no es ninguna afirmación de sandbox.
- Las lecturas quedan fuera de cobertura por diseño. Las herramientas
  host conocidas fuera de edit+exec (`question`, `subagent`, `task`, todo,
  `skill`, `webfetch`, `websearch`, etc.) forman la clase `host` sin
  acciones de gate: no se reenvían ni se bloquean (tarea 5f3c88fa); solo
  los nombres desconocidos fallan cerrados. Red, herramientas MCP y
  acciones de UI quedan fuera incluso con edit+exec. El posture de
  permisos propio del host sigue aplicando siempre; un allow del gate
  nunca lo debilita.
- Los equivalentes de SessionStart son solo-contexto (paquete de contexto
  de solo lectura, sin decisión de permiso). Los equivalentes post-tool
  son solo-registro: una herramienta que ya corrió no puede denegarse ni
  autorizarse retroactivamente.
- El fail-closed vale solo cuando el hook llega a ejecutarse. Un kill
  por deadline del host no imprime decisión y no puede recuperarse; con
  hooks deshabilitados o no cargados no se intercepta nada. Ambas
  degradaciones se declaran sin garantía en cada superficie de propuesta.
- Ningún hook ECC se copia, instala ni ejecuta, y duplicar el
  `hooks.json` del plugin ECC sigue prohibido. Un hook ECC nunca
  autoriza una edición ni repara código en PLAN.

## Consecuencias

- El límite solo-edit-class del ADR 0004 y su declaración legible por
  máquina quedan superseded para las clases anteriores; su razonamiento
  de no-sandbox sigue en pie: la mediación de shell aquí es gateo de
  workflow a través del bridge, no enforcement de supervisor/sandbox, y
  los riesgos residuales de kill/disable del ADR 0004 permanecen.
- El aviso de packet por cobertura de shell (ligado a
  `gateCoverage: "edit-class"`) ya no se emite con la declaración
  enviada `full`; las declaraciones legacy/ausentes conservan el aviso
  histórico.
- El operador sigue autorizando por sí mismo red, MCP y acciones de UI.

## Evidencia

- `src/core/hooks-policy.mjs` - `classifyHookTool` (edit/exec/read/host/other),
  `HOOK_GATE_ACTIONS`, declaraciones por host de `runtimeHookSurface` con
  límites de degradación.
- `src/hosts/gate-proposal.mjs` — propuesta exec de Claude vía bridge,
  hook SessionStart de contexto, notas por host; `gateProposal` lleva
  `hookRuntime`/`coverage`/`degradation`.
- `templates/hosts/gate-bridge.mjs` - ruteo edit/exec/read/host, evaluación
  dual edit+verify de exec, protocolo exit-2 de Claude, deadline
  compartido.
- `templates/hosts/opencode-gate-plugin.js` - reenvío de edit/exec siempre
  activo; read/host no se reenvían (tarea 5f3c88fa).
- `policy/workflow.json` — declaración `execution.hookRuntime`;
  `policy/operation-limits.json` — `gateCoverage: "full"`.
- `tests/host-runtime-hooks-606.test.mjs` — declaraciones por host,
  delegación exec por estado (PLAN deniega / ACT permite / VERIFY
  permite), ejecución del wrapper de Claude, degradación
  timeout/disable.
