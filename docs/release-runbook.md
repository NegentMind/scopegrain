# Runbook de release a npm

> Proceso operativo para publicar el paquete `scopegrain` en npm (y
> opcionalmente en el MCP Registry). Basado en el estado real del repo
> a 2026-12-01 (`package.json` 0.1.1, rama `develop` posterior al roadmap).
> Es distinto del subsistema de distribución de catálogos `dist`
> documentado en [distribution.md](distribution.md): aquello mueve
> recursos entre proyectos; esto publica el harness mismo.

## 0. Estado verificado que condiciona el proceso

| Hecho | Valor verificado | Referencia |
|---|---|---|
| Nombre npm | `scopegrain` (sin scope). `npm view scopegrain` devolvió **404 a fecha 2026-11-24** — estaba libre en esa comprobación; no se asume disponibilidad actual y hay que re-verificar en cada release | `package.json:name` |
| Versión | `0.1.1` (`package.json`, `server.json`, `viewer/package.json`) | — |
| Versión de catálogo | `resources/manifest.json` lleva `version: 0.1.9` — **versionado independiente del paquete**: `scripts/check-manifest-version.mjs` exige bump del manifest cuando un PR toca `resources/`, no lockstep con `package.json`. El layout físico canónico es por tiers `core/` (89), `advanced/` (54) y `experimental/` (1); `resources/i18n/` contiene traducciones fuera de ese conteo | `resources/manifest.json`, `scripts/check-manifest-version.mjs` |
| Evidencia local operativa | Ejecuciones locales separadas: suite Node post-roadmap `npm run test:fast` 1995/1995 pass; `doctor` tras reconcile 38 ok / 2 warnings / 0 failures; quickstart E2E scriptado 8.17 s | Resumen copiado de evidencia operativa local bajo `.scopegrain/reports/` (ignorada por Git); no es reproducible desde un clon ni sustituye gates frescos de release |
| Validación de producto | Benchmark v1 bloqueado sin resultado empírico; piloto externo preparado pero inconcluso | No hay evidencia de mejora de outputs, productividad u outcomes |
| `prepack` | `npm run build:viewer && npm test` — **se ejecuta solo** en `npm pack` y `npm publish` | `package.json:scripts` |
| `files[]` | `bin src resources policy templates schemas docs/*.md docs/en/*.md viewer/dist examples CHANGELOG.md AUTHORS NOTICE`. **`provenance/` queda EXCLUIDO** — la auditoría ya marcó que `catalog legacy` queda inoperante en el paquete publicado; mantener la exclusión hasta revisar licencias (`AGENTS.md`: «initial archive is local-only pending provenance and license review») | `package.json:files` |
| Lockfile | `package-lock.json` existe en raíz (commit `75b55e0`) | raíz |
| Engines | `node >=22`, `packageManager: npm@11.6.0` | `package.json` |
| CI | `.github/workflows/verify.yml`: matriz Node 22/24 × ubuntu/windows + lane de viewer (lint, typecheck, test, build). `.github/workflows/release.yml` existe y es el único camino de publish: disparo exclusivo por tag `v*`, job único `publish` con asserts de tag/versión y de tarball antes de `npm publish --provenance` | `.github/workflows/` |
| MCP Registry | `server.json` en raíz + `"mcpName": "io.github.negentmind/scopegrain"` en `package.json` (validación del registry) | `server.json` |

## 1. Preparación única (una vez)

1. Cuenta npm con 2FA (modo *auth-and-writes*). Para publish desde CI:
   configurar **Trusted Publishing** (OIDC) en npmjs.com → GitHub
   `NegentMind/scopegrain`, workflow `release.yml`, job `publish`. Esto
   elimina tokens de larga duración y habilita provenance real.
   Alternativa: granular access token con scope al paquete (rotación
   manual; sin provenance fuera de CI).
2. `npm login` en la máquina del mantenedor si se publica a mano.
3. Verificar que el nombre sigue libre o que la cuenta tiene permisos:
   `npm view scopegrain` (404 = libre; 200 = comprobar `maintainers`).

## 2. Checklist de release

### 2.1 Bump de versiones

- [ ] `package.json` → nueva versión semver.
- [ ] `server.json` → `version` y `packages[].version` (registry MCP
      publica lo que declare este fichero).
- [ ] `viewer/package.json` → mantener al día por higiene (es
      `private:true`; no se publica pero `viewer/dist` viaja en el tarball).
- [ ] `resources/manifest.json` → **sólo** si el release toca
      `resources/` (versionado independiente, ver §0).
- [ ] `CHANGELOG.md` → mover `Unreleased` a la nueva versión con fecha.
- [ ] `docs/verification.md` → registrar la ejecución real de la suite
      (fecha, comando exacto, conteo). La evidencia operativa local posterior
      al roadmap reportó 1995/1995 con `npm run test:fast`, pero release exige
      una ejecución fresca de `npm test` serial — **registrar la cifra real
      de la salida, nunca copiar números**.
- [ ] Commit de release: `chore(release): vX.Y.Z`.

### 2.2 Gates locales (ejecutar en la máquina del mantenedor)

```bash
npm test                       # suite completa serial (node --test)
npm run build:viewer           # tsc --noEmit + vite build -> viewer/dist
npm pack --dry-run             # inspección del tarball
```

Notas:

- `npm pack --dry-run` **dispara `prepack`** automáticamente (build +
  test otra vez). Es redundante pero correcto: lo que se inspecciona es
  exactamente lo que se publicaría.
- En `npm pack --dry-run`, verificar contra `files[]`:
  - `viewer/dist/` **presente** con `index.html` (sin el build el API
    sigue siendo usable pero el visor queda 404 — ver
    `src/api/server.mjs:36-39`).
  - `bin/scopegrain.mjs` presente con shebang.
  - `server.json` presente (el MCP Registry lo exige; está incluido
    explícitamente en `files[]`).
  - `provenance/`, `legacy/`, `tests/`, `viewer/src`, `.github`,
    `.scopegrain` **ausentes**.
  - Tamaño razonable (los `.map` de `viewer/dist` inflan el tarball;
    aceptable, pero revisar si crece mucho).
- Gate de CI: push a `develop`/`main` dispara `verify.yml` (matriz
  completa). Un release con CI rojo no se publica.

### 2.3 Publicación

**Opción A — CI con provenance (implementada, recomendada).** El workflow
`.github/workflows/release.yml` existe; su contenido es la fuente de
verdad y esta sección solo lo describe. Se dispara **solo** con un tag
`v*`: nada corre en ramas, así que un `verify.yml` rojo no se puede
saltar empujando un tag que ya exista — los gates de abajo se re-ejecutan
desde el árbol etiquetado. Job único `publish` en `ubuntu-latest`
(`timeout-minutes: 90`, `concurrency` con `cancel-in-progress: false` para
no dejar un publish a medias), `permissions: contents: read` +
`id-token: write`. Pasos:

1. Checkout del tag (`persist-credentials: false`, `fetch-depth: 0`) y
   Node 24 con `registry-url: 'https://registry.npmjs.org'`.
2. **Assert tag ↔ `package.json` ↔ `server.json`**: compara
   `GITHUB_REF_NAME` sin la `v` con `package.json:version` y con
   `server.json:version` más cada `packages[].version`; cualquier
   desajuste aborta antes de instalar nada. npm rechaza re-publicar una
   versión y el registry MCP publica lo que declare `server.json`, así que
   un desajuste publicaría un paquete cuya metadata miente.
3. `npm ci --ignore-scripts` y `npm --prefix viewer ci --ignore-scripts`
   desde los lockfiles comprometidos.
4. `npm test` (suite completa) y `npm run build:viewer` explícitos:
   `prepack` no se deja correr implícitamente tres veces entre `pack` y
   `publish`; las dos mitades corren una vez, aquí.
5. `npm pack --ignore-scripts` a `$RUNNER_TEMP/release` y **assert del
   tarball**: exige `bin/scopegrain.mjs`, `server.json`,
   `viewer/dist/index.html`, `policy/workflow.json`, `schemas/`,
   `templates/` y `resources/i18n/`. Como nada muta el árbol entre `pack`
   y `publish`, el tarball publicado es exactamente el que se afirmó.
6. `npm publish --provenance --access public --ignore-scripts`.

- `--provenance` (flag de `npm publish`) genera attestations Sigstore/Rekor **sólo** en CI con
  OIDC (`id-token: write`). Fuera de CI npm no puede firmar la
  attestation — la opción B publica sin provenance.
- `npm publish --ignore-scripts` evita que `prepack` vuelva a construir y
  a ejecutar la suite sobre un árbol que ya pasó los gates.
- Credencial: el workflow trae `NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}`
  como *fallback* de token clásico. Con **Trusted Publishing** (OIDC)
  configurado no hace falta: borrar esa entrada `env` y el `registry-url`
  del paso de `setup-node` deja el publish en OIDC puro.
- Disparo: `git tag -s vX.Y.Z -m "release vX.Y.Z" && git push origin vX.Y.Z`
  (tag firmado — además sirve de anclaje externo, ver
  `external-anchoring-eval.md`).

**Opción B — manual (fallback).**

```bash
npm publish --access public        # sin --provenance: fuera de CI no se genera attestation
```

`prepack` vuelve a correr build+test antes de subir el tarball — si
falla, no se publica nada. Documentar honestamente que esta vía no
lleva provenance.

### 2.4 MCP Registry (opcional, tras npm)

`server.json` + `mcpName` ya están en el repo. Tras publicar en npm:

```bash
# CLI oficial del registry (verificar instalación vigente en el momento)
mcp-publisher publish   # valida server.json contra package.json (mcpName) y el tarball publicado
```

Orden obligatorio: npm primero — el registry comprueba que el paquete
npm existe con la versión declarada.

## 3. Rollback

| Escenario | Acción |
|---|---|
| Defecto grave detectado < 72 h | `npm deprecate scopegrain@X.Y.Z "motivo"` (no `unpublish`: npm lo desaconseja y falla si hay dependientes; `unpublish -f` sólo como último recurso y dentro de 72 h) |
| Defecto > 72 h | `npm deprecate` + publicar `X.Y.(Z+1)` con el fix — nunca re-publicar la misma versión (npm no lo permite) |
| Release CI falló a mitad | El workflow publica al final; un fallo en `npm ci`/build aborta antes del publish — nada que revertir |
| Tag equivocado | Borrar tag remoto y recrear: `git push origin :refs/tags/vX.Y.Z` — sólo si el publish aún no corrió |

## 4. Verificación post-release

```bash
npm view scopegrain version              # debe mostrar la nueva
npm view scopegrain dist.attestations    # provenance (si opción A)
npm install -g scopegrain@X.Y.Z          # instalación global real
scopegrain context --project <fixture>   # smoke sobre un proyecto de prueba
```

- [ ] `npm view scopegrain` muestra versión nueva.
- [ ] Attestation visible en `npm view scopegrain dist` (opción A).
- [ ] Instalación global funciona con `--project` absoluto
      (global-safe verificado por la auditoría).
- [ ] Registrar la release en `docs/verification.md` o `CHANGELOG.md`.

## 5. Riesgos residuales declarados

- **`catalog legacy` roto en el paquete** (auditoría §1): `provenance/`
  excluido de `files[]`. No es bloqueo de release; es limitación
  conocida del paquete publicado hasta resolver la revisión de
  licencias.
- **Nombre squat**: si `npm view scopegrain` dejara de ser 404, el
  plan B es scope `@negentmind/scopegrain` — exige actualizar
  `mcpName`, `server.json`, bin y docs.
- **Evidencia local no reproducible**: los resultados post-roadmap citados
  arriba viven en `.scopegrain/reports/`, ignorado por Git. Son evidencia
  operativa local útil para decidir, no artefactos verificables por un clon;
  todo tag exige gates frescos en la máquina del mantenedor y CI verde.
- **Validación externa ausente**: benchmark empírico y piloto externo siguen
  sin resultados. No hacer afirmaciones de adopción, productividad o mejora
  de outputs en notas de release.
- **Hooks nativos acotados**: los hook-gates instalables son control de
  workflow no adversarial limitado a tools de clase edición; no son sandbox
  ni cubren shell, red, MCP ni UI del host.
