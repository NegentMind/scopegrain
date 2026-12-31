# ADR 0013: alcance de hosts soportados (OpenCode V2 + `generic` opcional)

- Status: accepted
- Rationale: documented
- Date: 2026-12-31 (owner decision 2026-12-29, task e464a8d0; hallazgo A-03)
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
   (posterior, solo si el owner la autoriza): retirar codigo/tests no
   compartidos de hosts legacy de forma segura y sin romper exports, activacion
   compatible ni snapshots historicos. No se borra codigo masivamente ahora.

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
- Queda deuda explicita: el codigo legacy y sus tests siguen presentes hasta
  la fase 2; las tareas del store operativo deben disponerse fuera de este
  worktree (el store principal no se modifica aqui).

## Evidencia

- Decision owner 2026-12-29 y contrato de tarea `e464a8d0` (revision profunda
  2026-12-29, hallazgo A-03).
- `src/hosts/native.mjs` (`HOST_SUPPORT_TIERS`, `HOST_SURFACE_SUPPORT_TIERS`,
  `effectiveSupportTier`), `policy/workflow.json` (`supportedTierHosts`),
  `src/core/config.mjs` (`KNOWN_HOSTS`), `scripts/generate-docs.mjs`
  (`host-surface` generado).
- `tests/host-support-tier.test.mjs`, `tests/ecc-mount-catalog.test.mjs`,
  `tests/docs-cli-drift.test.mjs`.
- `docs/native-hosts.md`, `docs/compatibility.md`, `README.md`,
  `README.en.md`, `PRODUCT.md`, `docs/mvp.md`, `docs/internal/architecture.md`,
  `docs/internal/product-contract.md`, `docs/internal/public-claims-evidence.md`
  y espejos EN.
