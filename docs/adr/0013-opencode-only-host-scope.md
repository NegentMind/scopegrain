# ADR 0013: alcance de hosts soportados (OpenCode V2 + `generic` opcional)

- Status: accepted
- Rationale: documented
- Date: 2026-12-31 (owner decision 2026-12-29, task e464a8d0; hallazgo A-03)
- Fase 2: ejecutada 2026-12-31 (owner autoriza la retirada de codigo/tests
  legacy no compartidos; ver "Fase 2 ejecutada")
- Relacionado: ADR 0008 (host support tiers actualizados en parte; la cobertura
  de gates edit+exec sigue vigente), ADR 0010 y ADR 0011 (decisiones de
  producto vigentes)

## Contexto

La revision profunda 2026-12-29 (hallazgo A-03) encontro que la promesa
publica de 17 hosts se sostenia con 14 proyecciones experimentales sin piloto
y que 2 de los 3 hosts marcados `supported` (Devin y Antigravity) eran coste
sin uso para un operador que solo usa OpenCode. El backlog empujaba mas hosts
y pilotos (Claude, Codex, Cursor, Qwen/Kimi, Hermes/OpenClaw/Mistral, Astra,
pi/core, Ito/Kimi), contradiciendo el foco de producto. Las decisiones owner
2026-12-29 y 2026-12-31 ya fijaron foco OpenCode, VantaDB congelada/opcional,
ECC pausada/opcional y simplificaciones de producto (ADR 0010/0011).

## Decision

1. **Unico host soportado: OpenCode V2.** El tier `supported` queda reservado
   para `opencode` (evidencia self-run acotada a Windows; V2). Ningun otro
   host se promete. La guia de operador es `docs/opencode-quickstart.md`.
2. **`generic` es adaptador minimo opcional (`experimental`).** Scaffold MCP
   local no certificado; no cuenta como soporte validado.
3. **Los otros 15 hosts conocidos pasan a legado experimental.** `devin`,
   `antigravity`, `claude`, `codex`, `copilot`, `cursor`, `hermes`, `cline`,
   `roo`, `kilo`, `gemini-cli`, `windsurf`, `zed`, `codebuddy` y `joycode`
   conservan sus proyecciones por compatibilidad, sin soporte ni mantenimiento
   prometido. Los pilotos historicos self-run de Devin Local (2026-11-17) y
   Antigravity App/CLI (2026-11-19) quedan como evidencia historica de sus
   proyecciones legacy, no como tier de soporte de producto.
4. **Matriz de soporte 1 + opcional:** `opencode` (`supported`) +
   `generic` (`experimental` opcional) y 15 hosts en legado experimental. La
   documentacion publica (`README`, `PRODUCT.md`, `docs/native-hosts.md`,
   `docs/compatibility.md` y espejos EN), la configuracion de politica
   (`policy/workflow.json` `supportedTierHosts: ["opencode"]`) y la
   clasificacion machine-readable (`HOST_SUPPORT_TIERS` en
   `src/hosts/native.mjs`) se alinean a esta matriz; `doctor` y
   `capability-map` generado la reflejan.
5. **Congelacion de backlog ajeno.** No se crean nuevos pilotos, adaptadores ni
   tareas de soporte de otros hosts. Las tareas abiertas contradictorias se
   disponen en el store operativo (cancelar/STALL con referencia a este ADR):
   `98fbddd3` (690 Claude P0), `28852c77` (691 Codex P0), `24b912f8` (pilotos
   externos), `18181ea4` (692 Cursor), `79593495` (593 Qwen/Kimi), `b157af8e`
   (595 Hermes/OpenClaw/Mistral), `4f69f3f0` (629 Astra), `23fc66e8` (596
   pi/core), `c2f84049` (632 Ito/Kimi), `ea3e0600` (539 re-tests Claude/
   Antigravity), `7dcbc8cf` (operador externo multi-host), `2e799838` (825
   handoff multi-host), `d97bdb67` (638 mapa ECC y matriz de hosts), y se
   revisan bajo este alcance `750396b3` (884 reconciliacion documental) y
   `da5037ee` (880 catalogo/ECC/skills-manifest por hosts configurados).
6. **Retirada por fases.** Fase 1 (esta decision): congelar alcance, alinear
   docs/claims/config/tiers y mantener compatibilidad y tests verdes. Fase 2
   (autorizada por el owner el 2026-12-31): retirar modulos y tests legacy
   exclusivos que no sostienen OpenCode ni `generic`, de forma segura y sin
   romper exports, activacion compatible ni snapshots historicos. El detalle
   de lo retirado y de lo conservado esta en "Fase 2 ejecutada".

## No-goals

- No se elimina el registro `KNOWN_HOSTS` ni el nucleo host-neutral; siguen
  existiendo proyecciones y propuestas compatibles.
- No se promete `generic` como certificado ni se valida ningun host adicional.
- No se toca la cobertura de gates edit+exec del ADR 0008 (OpenCode conserva
  su funcionalidad; los demas mantienen su comportamiento legacy).
- No se modifica VantaDB (decision congelada/opcional) ni ECC (pausada/
  opcional).

## Consecuencias

- `HOST_SUPPORT_TIERS` solo marca `opencode` como `supported`; el resto
  resuelve `experimental`. `effectiveSupportTier` mantiene el mapa de
  superficies como metadato de precedencia, sin elevar ningun host legacy.
- `doctor` (`host-fragments`), `host activate` y el plan de activacion exponen
  la matriz real 1 + opcional; `docs/capability-map.md` generado deja de
  listar tres hosts `supported`.
- Los tests de tiers y ECC fijan la matriz; la documentacion publica y EN
  deja de presentar Devin/Antigravity como soportados.
- La fase 2 ejecutada el 2026-12-31 retira los modulos/tests legacy exclusivos
  que no sostienen OpenCode ni `generic` (lista abajo). El motor compartido,
  las tablas de politica legacy y las proyecciones legacy restantes se
  conservan congeladas por compatibilidad y snapshots historicos; no reciben
  soporte ni mantenimiento.
- Las tareas del store operativo deben disponerse fuera de este worktree (el
  store principal no se modifica aqui).

## Fase 2 ejecutada (2026-12-31)

Alcance: retirar codigo y tests legacy exclusivos de hosts no soportados sin
romper el nucleo compartido ni OpenCode/`generic`. `KNOWN_HOSTS`,
`policy/*`, `gate-proposal.mjs`, `activation.mjs`, `render.mjs`, `native.mjs`,
`minimal-profile.mjs`, `host-hidden-roots.mjs` (clasificacion),
`mcp-proposals.mjs`, `home.mjs`, `host-text.mjs`, `host-manifest.mjs` y
`parity.mjs` se conservan; las proyecciones legacy restantes mantienen su
salida y sus tests de compatibilidad.

Modulos retirados:

- `src/hosts/qoder.mjs` y `src/adapters/qoder.mjs` (renderer de plugin Qoder;
  Qoder nunca fue un host admitido en `KNOWN_HOSTS`).
- `src/hosts/claude-ecc.mjs` (proyeccion ECC extra de Claude Code: reglas,
  hook adapter declarativo, descriptor de proyeccion e instrucciones).
- `src/hosts/codex.mjs` y `src/adapters/codex.mjs` (plugin marketplace ECC de
  Codex: manifiestos, ownership y cache/uninstall).
- Bloque ECC de Cursor en `src/hosts/native.mjs` (`CURSOR_ECC_NEVER_DESTINATIONS`,
  `CURSOR_LOADING_VARIABILITY`, `cursorEccHookAdapter`,
  `cursorEccInstructions`) y sus imports/llamadas en `renderNativeAdapters`.
- `src/telemetry/devin.mjs` (helper HTTP `getSessionConsumption` y adapter
  Devin). La agregacion pura y offline de consumo de sesiones
  (`isValidTokens`, `sessionUsageSummary`, `aggregateSessionUsage`) pasa a
  `src/telemetry/sessions.mjs`, sin red ni credenciales, y `src/api/queries/index.mjs`
  importa desde alli. El campo `provider` de esos agregados pasa de `devin` a
  `session` (dato sin consumidor de contrato; el visor no lo lee).

Tests retirados:

- `tests/host-qoder-plugin.test.mjs` y `tests/fixtures/qoder-cli.mjs`
- `tests/host-claude-ecc-585.test.mjs`
- `tests/host-codex-ecc-586.test.mjs`
- `tests/host-cursor-ecc.test.mjs`
- `tests/telemetry-devin.test.mjs` (la agregacion neutral queda cubierta por
  `tests/api-metrics-telemetry.test.mjs` y `tests/api-viewer-cache.test.mjs`)

Ajustes de soporte:

- `tests/airgap.test.mjs` pasa a inventariar un unico punto de salida
  (`integrations/vantadb-runtime.mjs`); `docs/security.md` y su espejo EN se
  alinean (el helper Devin desaparece de la matriz sin red).
- `docs/native-hosts.md`, `docs/en/native-hosts.md`, `docs/compatibility.md` y
  `docs/en/compatibility.md` documentan la fase 2; las secciones Qoder, ECC
  Cursor y ECC Claude se retiran y se sustituyen por la nota de retirada.
- `src/hosts/host-hidden-roots.mjs` conserva la fila de censo `.qoder-plugin`
  (clasificacion historica 556/597) y solo actualiza su razon; no cambia
  conteos, exportaciones ni el check de reconciliacion.
- `policy/*` sin cambios: `policy/workflow.json` ya fija
  `supportedTierHosts: ["opencode"]`; `policy/native-adapters.json`,
  `policy/native-variants.json` y `policy/ecc-hook-profiles.json` conservan
  las filas legacy que sostienen la activacion compatible, la matriz de gates
  compartida y los snapshots historicos.
- Las skills/commands/agents ECC montados siguen pasando por el bucle generico
  de recursos para cualquier host; OpenCode conserva su mapa ECC (tarea 588).

Sin retirar (compatibilidad/alcance compartido):

- Motor compartido y utilidades: `native.mjs`, `render.mjs`, `activation.mjs`,
  `gate-proposal.mjs` (incluye `GATE_HOSTS` y perfiles de hooks compartidos),
  `templates/hosts/*`, `ecc.mjs`, `opencode-*.mjs`, `minimal-profile.mjs`,
  `mcp-proposals.mjs`, `host-hidden-roots.mjs`, `home.mjs`, `host-text.mjs`,
  `host-manifest.mjs`, `parity.mjs`.
- Tablas/politica heredadas de los 15 hosts legacy (bloques de
  `policy/native-adapters.json`, variantes Antigravity, matriz ECC y
  proyecciones derivadas): conservadas para activacion compatible y
  snapshots historicos; sin soporte ni mantenimiento prometido.
- Los tests dedicados de hosts legacy restantes se mantienen como guardas de
  compatibilidad congelada; no expresan soporte de producto.

## Evidencia

- Decision owner 2026-12-29 y contrato de tarea `e464a8d0` (revision profunda
  2026-12-29, hallazgo A-03).
- `src/hosts/native.mjs` (`HOST_SUPPORT_TIERS`, `HOST_SURFACE_SUPPORT_TIERS`,
  `effectiveSupportTier`), `policy/workflow.json` (`supportedTierHosts`),
  `src/core/config.mjs` (`KNOWN_HOSTS`), `scripts/generate-docs.mjs`
  (`host-surface` generado).
- `tests/host-support-tier.test.mjs`, `tests/ecc-mount-catalog.test.mjs`,
  `tests/docs-cli-drift.test.mjs`, `tests/airgap.test.mjs`,
  `tests/api-metrics-telemetry.test.mjs` (fase 2).
- `docs/native-hosts.md`, `docs/compatibility.md`, `README.md`,
  `README.en.md`, `PRODUCT.md`, `docs/mvp.md`, `docs/internal/architecture.md`,
  `docs/internal/product-contract.md`, `docs/internal/public-claims-evidence.md`
  y espejos EN.
