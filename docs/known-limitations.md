# Limitaciones conocidas (registro consolidado)

> Registro de los residuales **declarados** del harness: lo que el
> sistema no garantiza a sabiendas. Naturaleza de cada entrada:
> `diseño` (invariante o decisión deliberada), `declarado` (límite
> documentado honestamente en el contrato), `deuda` (inconsistencia
> conocida pendiente de resolución), `resuelto` (el residual ya no
> aplica al código vigente; la entrada se conserva con la evidencia que
> lo demuestra y con la condición que lo acota) o `resuelto-parcial`
> (la mitigación existe y está verificada, pero el cierre completo
> sigue pendiente; la entrada declara la condición exacta que lo
> cerraría). Los defectos
> corregibles catalogados en la auditoría (P0/P1) no se repiten aquí —
> esto cubre lo residual, no los bugs.

| # | Limitación | Naturaleza | Referencia |
|---|---|---|---|
| 1 | **El `task gate` cubre edit+exec solo donde una superficie está cableada** (`Edit/Write/MultiEdit/NotebookEdit` → `edit`; exec → evaluación dual `edit`+`verify` delegando siempre en el gate, ADR 0008/tarea 606); OpenCode cablea ambas, Claude es propuesta manual experimental sin piloto en vivo, Devin/Antigravity solo edit (exec declarado no cableado), y red/MCP/UI/lecturas quedan fuera | `declarado` (deuda residual: piloto Claude y vocabulario exec de devin/antigravity sin verificar; el hueco P1 de Bash de la auditoría queda cerrado solo en hosts cableados) | `src/core/hooks-policy.mjs` (`runtimeHookSurface`), `src/hosts/gate-proposal.mjs`, `docs/security.md` §«Gate edit+exec, no sandbox», `docs/internal/audit-2026-11-24.md:110` |
| 2 | **`VERIFY→STALL→PLAN→ACT` no acumula rework.** `FORWARD_SOURCES = {STALL, PLAN, RESEARCH}`: entrar a `ACT` desde esos estados se cuenta como progreso hacia delante o escape sancionado de investigación, nunca como rework — con una precisión: `PLAN→ACT` sí cuenta como rework cuando la tarea ya alcanzó un estado de progreso (`VERIFY`/`EVALUATE`/`REVIEW`/`ACCEPT`/`COLLATERAL`), es decir, la re-entrada vía `STALL`; decisión semántica deliberada del contador de escalación | `diseño` | `src/core/methodology.mjs:22-23` y el comentario de semántica `~:224-239` |
| 3 | **La evidencia es attestada, no ejecutada.** Un check `pass` registrado no prueba ejecución; `classificationBasis:'operator-attestation'`, `authenticatesEvidence:false`. La confianza la aporta el proceso humano | `declarado` | `src/core/methodology.mjs:192-193`, `docs/security.md` §«Scope y evidencia declarados», `docs/internal/audit-2026-11-24.md:96` |
| 4 | **`authorContext`/`reviewerContext` son declaraciones, no identidades autenticadas.** No hay autenticación criptográfica de quién escribió o revisó; el único control es que un review `fresh` exija contextos distintos | `declarado` | `src/core/evidence.mjs:142-158`, `src/core/methodology.mjs:193`, `docs/security.md` §«Attestations, no identidad» |
| 5 | **`writeHostRoots:false` es invariante de seguridad deliberada**: el estado vive project-local; el harness nunca escribe raíces ni configuración globales del host (`~/...` jamás se aplican automáticamente), aunque `host activate --apply` sí crea, tras revisión explícita, las raíces de host project-local (`.claude/`, `.codex/`, `.opencode/`, etc. dentro del proyecto) | `diseño` | `policy/native-adapters.json:5`, `src/hosts/native.mjs:237-239`, `src/hosts/activation.mjs:42,322-325` (guarda `GLOBAL_DEST`), `docs/native-hosts.md` («Applying activation creates host roots inside the project only»), auditoría §1 («decisión de diseño — documentar, no arreglar»): `docs/internal/audit-2026-11-24.md:33` |
| 6 | **`session resume` restaura estado operativo (contador `used`, CAS, bindings), no la conversación del agente.** El naming es engañoso: no hay replay de contexto conversacional | `declarado` | `src/core/sessions.mjs:415-430`, auditoría §3: `docs/internal/audit-2026-11-24.md:101` |
| 7 | **`interceptsNativeTools:false`**: el harness no intercepta herramientas nativas del host; los gates son disciplina de registro consultable (`checkAction`), no enforcement de runtime | `declarado` | `policy/operation-limits.json:24`, `src/core/methodology.mjs:193`, `src/hosts/gate-proposal.mjs:461` |
| 8 | **Ventana TOCTOU residual**: la validación se repite justo antes de escribir, pero un proceso local con escritura puede intercalarse entre la comprobación y la escritura (enlaces, ficheros, mkdir post-symlink-check) | `declarado` | `docs/internal/architecture.md:436-451` (límites TOCTOU), `docs/security.md` §«Contención vs escritura in-situ», `src/api/queries/index.mjs:1335-1353` (CAS + re-lstat antes del reemplazo) |
| 9 | **`scopegrain_context` puede escribir caché bajo `readOnlyHint`**: `structureDebounceMs` refresca un registro en `<state>/cache` (escritura derivada pequeña) aunque la tool se anota `readOnlyHint:true` — declarado en la propia descripción de la tool | `declarado` | `src/mcp/server.mjs:307-311` (descripción `structureDebounceMs`), `:316` (anotación `READ_BACKEND`) |
| 10 | **Registro local de `dist` sin vista previa**: `extension-register`/`activate`/`deactivate`, `bundle-mount`/`unmount` y `preset-register` mutan el registro al momento, sin `--apply` ni preview — son append/flip acotados y no destructivos (los duplicados chocan con `CONFLICT`), no mutaciones del árbol. Los verbos destructivos de `dist` (`bundle-uninstall`, `extension-remove`, `preset-remove`) y los de registro (`helper install`, `report save`, `task doc`, `task activate`/`deactivate`, `journal checkpoint`) ya previewan por defecto | `declarado` (excepción normada; la asimetría `--apply` P1-12 de la auditoría quedó resuelta) | `docs/cli-reference.md:19-33` (convenciones), `docs/internal/distribution.md:51-69` (tabla de verbos), `docs/internal/audit-2026-11-24.md:66-79` |
| 11 | **La firma del journal existe, pero es opt-in.** El journal sella checkpoints Ed25519 append-only en `checkpoints.jsonl` (`head.json` acumula `chainHead`) y `journal verify` recomputa cadena, firmas y secuencia del head; el sellado automático sólo se arma cuando existe el par de claves en `<state>/integrity`, que genera `journal checkpoint --apply`. Sin armar, la integridad sigue siendo procedencia interna: truncation de cola, rollback de `head.json` e intents fabricados pasan inadvertidos, y la detección de rollback exige además un ancla externa (`journal verify --expect-digest`) | `resuelto` (opt-in; verificado contra el código) | `src/core/integrity/checkpoints.mjs:1-19`, `src/core/journal/index.mjs:938-980` (auto-sellado en `finalizeOperation`), `src/cli/journal.mjs:13-31`, `docs/journal-recovery.md:131-155`; diseño: [records-integrity-design.md](internal/records-integrity-design.md) |
| 12 | **Los tokens son declarados, no medidos**: `tokens` por evento y `tokenLimit` son attestations del llamador (`tokenMeasures:self-reported-unverified`); el harness no observa el consumo real del host | `declarado` | `policy/operation-limits.json:21`, `docs/security.md` §«Tokens declarados, no medidos», `src/core/sessions.mjs:179-191` |
| 13 | **El CAS del journal es cooperativo, no aislamiento OS**: escritores que no pasan por el journal pueden intercalarse en la ventana verificación→rename; los locks no detienen a procesos ajenos | `declarado` | `docs/journal-recovery.md:53-74` (sección CAS), `src/core/journal/index.mjs:1164-1177,1258-1263` |
| 14 | **`memory_recall` con scope explícito sale del aislamiento por proyecto** (`agent`/`team` son pools machine-global): los hits pueden incluir memorias de OTROS proyectos — marcado como `untrusted` en la tool | `declarado` | `src/mcp/server.mjs:676-700` (descripción con WARNING explícito), auditoría P1-17 |
| 15 | **No existe evaluación de producto sobre mejora de outputs de agentes.** Las verificaciones actuales cubren mecanismos internos del harness; no miden calidad de outputs, productividad, corrección ni resultados de usuario final | `declarado` | `docs/internal/verification.md:25-28`, `README.md` (ES)/`README.en.md` (EN) §«Verificación»/«Verification», `docs/internal/pilots/` |
| 17 | **La exclusión de discovery/structure por `.gitignore` cubre solo el archivo de la raíz.** No lee `.gitignore` anidados, `.git/info/exclude` ni excludes globales de git, y no ejecuta git; un archivo ausente, ilegible, sobresalido (>64 KiB) o inválido degrada a las exclusiones estáticas del recorrido. Los patrones soportados son comentarios, líneas en blanco, `!` negación, solo-directorio, anclaje por `/` y globs `*`, `?`, `[...]`, `**`; patrones malformados se omiten; cada patrón tiene topes de longitud (512), comodines (32) y regex (2048) que lo omiten si se exceden. Un archivo rastreado que igualmente coincide con `.gitignore` también queda excluido (no se consulta el índice de git) | `declarado` | `src/discovery/gitignore.mjs`, `src/discovery/inspect.mjs`, `src/discovery/structure.mjs`, `src/discovery/semantic.mjs` |
| 16 | **La cobertura ENOSPC es inyección simulada sobre `fs.writeSync`, no reproducción en filesystem real.** `tests/enospc.test.mjs` inyecta el código de error en la syscall que devuelve ENOSPC y fija el comportamiento fail-closed del journal en las cuatro ventanas de escritura (reserva de head, escritura del intent, publicación de la fuente y marcador de commit); la causa raíz del ENOSPC del host del 2026-11-26 sigue sin establecerse. Condición de cierre falsable: una reproducción real exigiría llenar el disco del host (destructivo, fuera de alcance) o, de forma no destructiva, un filesystem acotado en CI Linux — tmpfs o loop device de tamaño fijo, o cuota de proyecto — llenado hasta el agotamiento mientras el journal escribe; ninguna de las dos existe hoy | `resuelto-parcial` | `tests/enospc.test.mjs:1-8` (limitación declarada en cabecera) y `:75,101,144,173` (las cuatro ventanas), `docs/internal/verification.md` §«ENOSPC del 2026-11-26: estado de la investigacion» |

## Notas de mantenimiento

- Entrada 11 queda **resuelta con opt-in**: la firma Ed25519 existe y
  `journal verify` la comprueba, pero el sellado automático sólo se arma
  al crear el par de claves con `journal checkpoint`. Sin armar, la
  integridad sigue siendo procedencia interna.
- Nada aquí es un bug: son los límites que el contrato declara
  (`docs/security.md` §«Lo que el código NO garantiza» es la fuente
  canónica de la clase `declarado`). Cualquier cambio de naturaleza
  (de `declarado` a `diseño`, o cierre) se registra aquí con la
  referencia que lo resuelve.
- La auditoría (`docs/internal/audit-2026-11-24.md`) es una fotografía histórica:
  sus `file:line` no se mantienen al día. Las referencias de esta tabla
  se verifican contra el código vigente y se actualizan con él.
- El smoke local de OpenCode V2 (`scripts/opencode-smoke.mjs`, v2.7.0,
  2026-12-31) valida sin red ni modelo la fusión de configuración, los
  agentes read-only con 30 `deny` MCP, el MCP conectado y
  `scopegrain_find_tool`/`tools/list_changed`. El 2026-12-31 se registró
  además una prueba viva con `opencode v2.7.0` y modelo gratuito en fixtures
  desechables: `permission.evaluate` real, mutabilidad de `event.effect`,
  `tool.execute.before`, `session.hook("context")`, `--min-risk` en el
  bridge instalado y denegación efectiva de las 30 tools MCP mutantes con las
  reglas prefijadas `scopegrain_scopegrain_*`; también se observó que un
  `setup()` que lanza deja el plugin sin cargar y la sesión continúa
  (fail-open del arranque de plugin). Evidencia y límites en
  [docs/internal/opencode-host-harden-validation.md](internal/opencode-host-harden-validation.md);
  `v2.6.7` con hooks y fuera de Windows siguen pendientes.
