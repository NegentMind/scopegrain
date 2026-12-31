# Afirmaciones públicas: matriz claim → evidencia

Matriz de las afirmaciones públicas materiales de `README.md` (ES)/`README.en.md` (EN)
y de `docs/` (espejos `docs/en/` cuentan una sola vez: misma afirmación,
segunda lengua). Una afirmación es *material* cuando un lector/evaluador la
tomaría como hecho del producto: identidad, versión, capacidades y conteos,
soporte por host, garantías de proceso, resultados medidos, distribución y
precios. Inventario base sobre HEAD `9b174fb` (2026-12-12), sin red: la evidencia
citada es solo el propio repo (código, tests, docs, manifiestos). Nota de vigencia
(2026-12-30: C-05, C-14, C-19 y C-21 alineadas con el estado vigente; base historica 2026-12-21, HEAD `5b0cd9e`): las citas de linea de README corresponden a la
base historica salvo C-05, C-19, C-21 y C-25, refrescadas al README actual; el resto
conserva la base como inventario declarado.

Estados:

- **Evidencia en repo** — código/test/manifiesto citado sostiene la afirmación hoy.
- **Evidencia generada** — el enunciado lo deriva `scripts/generate-docs.mjs`
  de la fuente viva y lo vigila `tests/docs-cli-drift.test.mjs`.
- **Declarado local / pendiente** — el repo registra el hecho, pero el
  artefacto original no está en el repo (evidencia local git-ignored o
  registro remoto): para un lector externo es pendiente de reproducción.
- **Hipótesis / objetivo** — meta declarada, no logro medido.
- **Sin afirmación** — no hay enunciado público sobre el tema en HEAD.

## Matriz

| ID | Afirmación (cita) | Evidencia en el repo | Estado |
|---|---|---|---|
| C-01 | Scopegrain 0.2.1; Node.js ≥22 — `README.md:5` (ES) / `README.en.md:5` (EN) | `package.json:3` (`"version": "0.2.1"`), `engines.node >=22` | Evidencia en repo |
| C-02 | Licencia Apache-2.0 — `README.md:454-455` | `LICENSE`, `NOTICE`, `AUTHORS`; `package.json` `license: Apache-2.0` | Evidencia en repo |
| C-03 | El núcleo no ejecuta modelos ni agentes; Scopegrain no es un sandbox — `README.md:9,20,382-384` | `docs/internal/product-contract.md` (contrato); sin ejecutor en `src/`; gates edit+exec donde está cableado (C-12) | Evidencia en repo |
| C-04 | Estado local bajo `.scopegrain/`; config en `.scopegrain/config.json` — `README.md:9,189-190` | `src/core/config*.mjs`, tests `tests/config.test.mjs`, `tests/paths.test.mjs` | Evidencia en repo |
| C-05 | Visor web: 18 vistas por defecto EN/ES (la 19.ª vista GitHub/Repo es experimental, oculta salvo `experimental.viewer.repo: true`), solo lectura por defecto (escrituras opt-in gobernadas: configuración del proyecto, configuración global del usuario y datos del proyecto) - `README.md` (bloque GENERATED) | Derivado de `viewer/src/App.tsx` (18 entradas en `NAV` + `REPO_NAV` experimental opt-in) + etiquetas i18n en `viewer/src/lib/i18n.ts` vía `scripts/generate-docs.mjs` (derive `viewer.views`); la API conserva los PUT opt-in `--allow-write` (catálogo), `--allow-config-write` (`PUT /api/config`), `--allow-data-write` (`PUT /api/data`) y `--allow-global-config-write` (`PUT /api/global-config`): `src/api/server.mjs`, `src/core/config-edit.mjs`, `src/core/data-edit.mjs`, `src/core/global-config-edit.mjs`, `tests/api-server.test.mjs`, `tests/api-config-write.test.mjs`, `tests/api-data-write.test.mjs`, `tests/api-global-config-write.test.mjs`, `tests/config-edit.test.mjs`, `tests/data-edit.test.mjs`, `tests/global-config-edit.test.mjs` | Evidencia generada |
| C-06 | Servidor MCP de 79 herramientas `scopegrain_*` (read-mostly, sin shell) — `README.md:184,389-394` | 79 literales `name: 'scopegrain_` en `src/mcp/server.mjs`; derivado por `scripts/generate-docs.mjs:146-159`; inventario `src/core/mcp-inventory.mjs`; `tests/mcp.test.mjs` | Evidencia generada |
| C-07 | Conteos del catálogo, roles, perfiles, rutas API y verbos CLI en `capability-map`/`system-report` — `docs/capability-map.md` (bloques GENERATED) | `resources/manifest.json` + derivación en `scripts/generate-docs.mjs:160-221`; drift vigilado por `tests/docs-cli-drift.test.mjs` | Evidencia generada |
| C-08 | Superficie CLI por áreas (tabla de verbos) — `README.md:325-334` | `docs/cli-reference.md` + `src/cli/surface.mjs`; `tests/docs-cli-drift.test.mjs`; `tests/cli.test.mjs` | Evidencia en repo |
| C-09 | Nada escribe sin `--apply` ni confirmación explícita; no hay bypass `--yes`/`--force` — `README.md:176-177,227-228,317-320` | ADR 0002 `docs/adr/0002-preview-first-apply-writes.md`; superficie CLI preview-first en `src/cli/surface.mjs` | Evidencia en repo |
| C-10 | Los comandos descubiertos en manifiestos nunca se ejecutan — `README.md:229,241-243` | `inspect`/`discovery` solo lectura (`src/core/discovery*.mjs`); tests de discovery | Evidencia en repo |
| C-11 | Locks/CAS + journal local con trail auditable ante mutaciones — `README.md:177-179` | ADR 0001/0007 (`docs/adr/0001-*.md`, `0007-*.md`); `tests/journal.test.mjs`. Alcance: mecanismo testeado, no garantía de imposibilidad absoluta | Evidencia en repo (con alcance) |
| C-12 | Gates de host edit+exec donde una superficie está cableada (OpenCode ambas; Claude propuesta experimental; Devin/Antigravity solo edit); red/MCP/UI fuera y lecturas fuera por diseño — `README.md:181-184,388-394` | ADR 0008 `docs/adr/0008-edit-exec-gate-coverage.md` (supersede 0004); `policy/operation-limits.json` (`gateCoverage: full`); `docs/known-limitations.md:1` | Evidencia en repo |
| C-13 | Los hashes vinculan registros/evidencia declarada; no prueban ejecución real ni identidad de actor/revisor — `README.md:395-397` | `docs/security.md` ("Attestations, not identity"); `docs/known-limitations.md:3-4` | Evidencia en repo (negación declarada y consistente) |
| C-14 | Matriz de soporte por host (decision 2026-12-29; ADR 0013): OpenCode V2 `supported` unico; `generic` adaptador minimo opcional; 15 hosts en legado experimental sin soporte prometido - `README.md` seccion Anfitriones y limites de confianza | Clasificacion maquina: `HOST_SUPPORT_TIERS` en `src/hosts/native.mjs` (solo `opencode` supported), `supportedTierHosts: ["opencode"]` en `policy/workflow.json`, `supportTier` en `src/hosts/activation.mjs`, check `host-fragments` en `src/core/doctor.mjs`; bloque generado en `capability-map`. Los pilotos historicos son self-run (ver C-16) | Evidencia en repo (clasificacion); evento piloto: ver C-16 |
| C-15 | Devin Cloud no equivale a Devin Local/CLI — `README.md:361,378-380` | Declaración de alcance coherente con C-14 (`docs/native-hosts.md`) | Evidencia en repo (alcance declarado) |
| C-16 | Detalle de pilotos historicos self-run (solo OpenCode conserva soporte; Devin/Antigravity son legado): Devin 2026-11-17 (42 skills, 15 subagentes), Antigravity 2026-11-19 (72/15), OpenCode V2 2026-11-23 contra `opencode v2.3.2` (15/15, 74 IDs deduplicados) — `README.md:425-447` | Registrados en `docs/internal/verification.md:158-165`; las sesiones originales no son artefactos del repo | Declarado local / pendiente (histórico declarado, no reproducible desde el repo) |
| C-17 | Ninguna evaluación de producto afirma que Scopegrain mejore outputs — `README.md:20,408-411` | Negación explícita y consistente: `docs/internal/pilots/README.md` (sin resultados), `docs/internal/pilots/paired-benchmark-protocol.md` (diseño sin resultados), `docs/internal/pilots/validation-criteria.md` | Evidencia en repo (la negación está respaldada) |
| C-18 | Objetivo quickstart: <10 minutos hasta primera tarea en `CLOSE` — `docs/quickstart.md:4`, `docs/index.md` (Operador) | Es meta declarada; la medición 8.17 s es scriptada, no humana (`README.md:420-421`) | Hipótesis / objetivo |
| C-19 | Cifras post-roadmap: el README ya no fija cifras; remite a `docs/internal/verification.md` y `CHANGELOG.md` (suite completa registrada: 3603 tests, 2 skips de plataforma; `test:fast` historico 1995/1995) — `README.md:429-439` | Mismas cifras en `docs/internal/verification.md:16-21` y `docs/internal/release-runbook.md` §0; el propio README declara que los originales viven bajo `.scopegrain/reports/` git-ignored y no se distribuyen | Declarado local / pendiente (no reproducible desde un clon) |
| C-20 | GitHub Actions: primera ejecución remota exitosa el 2026-11-18 — `README.md:448-450` | El workflow existe (`.github/workflows/verify.yml`, triggers citados); el resultado remoto no es un artefacto del repo | Declarado local / pendiente (requiere registro remoto) |
| C-21 | El paquete se distribuye como `@negent-mind/scopegrain`; la instalación npm está documentada en `README.md:30-36` (con el flujo desde clon como vía para fuente sin release) | `docs/internal/release-runbook.md` §0: la disponibilidad en el registro se verifica en cada release; sin acceso al registro no es comprobable offline | Gate de release |
| C-22 | `package.json` declara binario `scopegrain` y lista `files[]` acotada (`viewer/dist` incluida; `docs/assets` excluida) — `README.md:456-459` | `package.json` (`bin`, `files[]`) | Evidencia en repo |
| C-23 | El material heredado bajo `legacy/` no forma parte del repo rastreado y queda fuera de la distribución — `README.md:460-462` (ES), `README.en.md:468-470` (EN) | Parcialmente falso en HEAD: `legacy/opencode/` está git-ignored (`.gitignore:2`) y fuera de `files[]`, pero `legacy/README.md` y `legacy/provenance/copied-git-pointer.txt` sí están rastreados (`git ls-files legacy`) | **Corregida** en ambos README (matización: stubs de procedencia rastreados; copia heredada no) |
| C-24 | Precios / frontera core gratuito vs Pro | Sin afirmación: ninguna cifra de precio en `README*`/`docs/` en HEAD (la cifra externa que motivó la tarea no está en el repo). La frontera core/Pro está documentada en `docs/internal/core-vs-pro.md` (decisión 698, sin precios; Pro no implementado) y el posicionamiento local-first/export está en ADR 0011 | Sin afirmación |
| C-25 | El build del visor es necesario para servir la UI (`view`); sin él solo responde la API — `README.md:79-81` | `src/api/server.mjs` / comando `view`; `tests/api-server.test.mjs` | Evidencia en repo |
| C-26 | `dist bundle-install`: tope 256 archivos / 16 MiB, `file://` únicamente — `docs/internal/distribution.md:53` | `src/core/distribution.mjs:656` (`MAX_BUNDLE_TOTAL = 16 * 1024 * 1024`) y validación de bundle en el mismo módulo | Evidencia en repo |
| C-27 | Limitaciones conocidas: registro de residuales que el sistema no garantiza — `docs/index.md` (Evaluador), `docs/known-limitations.md` | Registro con naturaleza y referencia código por entrada (`docs/known-limitations.md:1-10` y ss.) | Evidencia en repo (registro declarado) |
| C-28 | Documentos de evaluación (`host-adapters-tier2`, `mcp-http-eval`, `external-anchoring-eval`, `skills-distribution-eval`) no son planes implementados — `docs/index.md` (Evaluador) | Autodeclaración en cada documento y en el índice ("no es un plan de implementación autorizado") | Evidencia en repo (alcance autodeclarado) |

## Resumen

- **28 afirmaciones materiales mapeadas.**
- Con evidencia en repo (incl. generada): C-01–C-15, C-17, C-22, C-25–C-28
  (21 filas; C-14 separa clasificación, con evidencia, del evento piloto, C-16).
- Declarado local / pendiente de reproducción desde el repo: C-16, C-19, C-20 (3);
  C-21 es un gate de release verificable con acceso al registro.
- Hipótesis / objetivo: C-18 (1). Sin afirmación: C-24 (1). Corregida: C-23 (1).
- Mejora de outcomes (C-17): la superficie pública la niega explícitamente;
  no hay benchmark con resultados en HEAD. Estrellas/descargas no se usan
  como evidencia de adopción en ningún enunciado mapeado.
- Precios (C-24): ninguna afirmación pública en HEAD; no se inventa ninguna.

## Mantenimiento

Esta matriz se actualiza en el mismo cambio que introduzca o modifique una
afirmación pública material. Los conteos derivados (C-05–C-08, C-14) los
vigila `tests/docs-cli-drift.test.mjs`; esta matriz no duplica esas cifras
como hechos independientes, cita su derivación.
