# Runbook de release a npm

> Proceso operativo para publicar el paquete `@negent-mind/scopegrain` en npm (y
> opcionalmente en el MCP Registry). Basado en el estado real del repo
> a 2026-12-18 (`package.json` 0.2.1, branch `develop`).
> Es distinto del subsistema de distribución de catálogos `dist`
> documentado en [distribution.md](distribution.md): aquello mueve
> recursos entre proyectos; esto publica el harness mismo.

## 0. Estado verificado que condiciona el proceso

| Hecho | Valor verificado | Referencia |
|---|---|---|
| Nombre npm | `@negent-mind/scopegrain` (scope de la organización `negent-mind`; owner `ness-e`, developer `vantadb`). `npm view @negent-mind/scopegrain` devolvió **404 a fecha 2026-12-28** — aún no está publicado; no se asume disponibilidad actual y hay que re-verificar en cada release | `package.json:name` |
| Versión | `0.2.1` (`package.json`, `package-lock.json`, `server.json`, `viewer/package.json`) | — |
| Versión de catálogo | `resources/manifest.json` lleva `version: 0.2.1` — **versionado independiente del paquete**: `scripts/check-manifest-version.mjs` exige bump del manifest cuando un PR toca `resources/`, no lockstep con `package.json` (política completa en [versioning.md](versioning.md)). El layout físico canónico es por tiers `core/` (109), `advanced/` (394, incluidos los 339 recursos ECC importados) y `experimental/` (4); `resources/i18n/` contiene traducciones fuera de ese conteo | `resources/manifest.json`, `scripts/check-manifest-version.mjs` |
| Evidencia local operativa | Ejecuciones locales separadas (2026-12-21): `npm test` exit 0 con 3589 tests / 3587 pass / 0 fail / 2 skipped; `doctor` tras `update --reconcile` 48 ok / 9 warnings / 0 failures; quickstart E2E scriptado 8.17 s | Resumen copiado de evidencia en [verificacion](verification.md) y `.scopegrain/reports/` (ignorada por Git); no sustituye gates frescos de release |
| Validación de producto | Benchmarks v1 y v2 ejecutados el 2026-12-17 con el executor de OpenCode (SubQ 1.4): resultado saturado en ambos brazos, sin claim de mejora; piloto externo preparado pero inconcluso | No hay evidencia de mejora de outputs, productividad u outcomes |
| `prepack` | `npm run build:viewer && npm test` — **se ejecuta solo** en `npm pack` y `npm publish` | `package.json:scripts` |
| `files[]` | `bin server.json src resources policy templates schemas docs/*.md docs/en/*.md docs/ecc-agents-skills-inventory.json viewer/dist examples CHANGELOG.md AUTHORS NOTICE`. **`provenance/` queda EXCLUIDO** — la auditoría ya marcó que `catalog legacy` queda inoperante en el paquete publicado; mantener la exclusión hasta revisar licencias (`AGENTS.md`: «initial archive is local-only pending provenance and license review») | `package.json:files` |
| Lockfile | `package-lock.json` existe en raíz (commit `75b55e0`) | raíz |
| Engines | `node >=22`, `packageManager: npm@11.6.0` | `package.json` |
| CI | `.github/workflows/verify.yml`: matriz Node 22/24 × ubuntu/windows + lane de viewer (lint, typecheck, test, build). `.github/workflows/release.yml` existe y es el único camino de publish: disparo exclusivo por tag `v*`, job único `publish` que verifica la firma del tag, hace asserts de tag/versión y de tarball, y publica con `npm publish --provenance` en OIDC puro (sin token clásico) | `.github/workflows/` |
| Ramas (medido 2026-12-12) | Sin rama local `main` en el clon medido: se usa `origin/main`. Remoto: `main` `3adb693` (2026-11-08) vs `develop` `75bc51c` (2026-12-05) = **383** commits en `origin/main..origin/develop`, **0** al revés; `develop` local `b642069` (2026-12-12) va **190** por delante de `origin/develop`, así que `origin/main..develop` = **573** / **0**. Método completo en §2.5 | §2.5; `.github/dependabot.yml` (`target-branch: develop`) |
| MCP Registry | `server.json` en raíz + `"mcpName": "io.github.negentmind/scopegrain"` en `package.json` (validación del registry) | `server.json` |

## 1. Preparación única (una vez)

1. Cuenta npm con 2FA (modo *auth-and-writes*). Para publish desde CI:
   configurar **Trusted Publishing** (OIDC) en npmjs.com → GitHub
   `NegentMind/scopegrain`, workflow `release.yml`, job `publish`. Esto
   elimina tokens de larga duración y habilita provenance real. Pasos
   exactos (los ejecuta el owner con su sesión de npmjs.com):
   1. npmjs.com → `@negent-mind/scopegrain` → **Settings** → **Trusted Publishing**
      → **Add publisher** → GitHub Actions.
   2. Organization/user `NegentMind`, repository `scopegrain`, workflow
      filename `release.yml`, environment vacío (el workflow no usa
      environments), job `publish` si el formulario lo pide.
   3. Guardar y adjuntar una captura de la configuración resultante al
      registro de la tarea 439 (la captura no contiene credenciales).
   No se crea ningún token clásico ni secreto `NPM_TOKEN`: el workflow
   ya no los referencia y no hay fallback a token de larga duración.
2. Clave de firma para tags (y commits) del mantenedor. Opción SSH:
   ```bash
   ssh-keygen -t ed25519 -f ~/.ssh/scopegrain_signing -C "scopegrain release signing"
   git config --global gpg.format ssh
   git config --global user.signingkey ~/.ssh/scopegrain_signing.pub
   git config --global commit.gpgsign true
   git config --global tag.gpgsign true
   # allowed signers para verificación local: principal = email de git
   printf '%s namespaces="git" %s\n' "$(git config user.email)" \
     "$(cat ~/.ssh/scopegrain_signing.pub)" > ~/.ssh/allowed_signers
   git config --global gpg.ssh.allowedSignersFile ~/.ssh/allowed_signers
   ```
   Subir la clave **pública** a GitHub (Settings → SSH and GPG keys →
   New SSH key → tipo *Signing Key*). Opción GPG: `gpg --quick-generate-key`,
   `git config --global user.signingkey <KEYID>` y subir la clave pública
   a GitHub como GPG key. El historial previo a `v0.2.0` **no está
   firmado** (433 commits con una identidad y 0 firmas en la muestra de la
   tarea 438); no se reescribe la historia: la firma empieza en el próximo
   tag.
3. Variable de CI con la clave pública de verificación (GitHub →
   Settings → Secrets and variables → Actions → **Variables**):
   `SIGNING_ALLOWED_SIGNERS` (línea allowed_signers para SSH) o
   `SIGNING_GPG_PUBLIC_KEY` (clave pública GPG armored). `release.yml`
   falla cerrado si el tag no se puede verificar con ese material.
4. `npm login` en la máquina del mantenedor solo si se publica a mano;
   `npm whoami` debe devolver la cuenta objetivo.
5. Verificar que el nombre sigue libre o que la cuenta tiene permisos:
   `npm view @negent-mind/scopegrain` (404 = libre; 200 = comprobar `maintainers`).

## 2. Checklist de release

### 2.1 Bump de versiones

- [ ] `package.json` → nueva versión semver.
- [ ] `server.json` → `version` y `packages[].version` (registry MCP
      publica lo que declare este fichero; lo sincroniza
      `scripts/check-release-versions.mjs --write`).
- [ ] `viewer/package.json` → mantener al día por higiene (es
      `private:true`; no se publica pero `viewer/dist` viaja en el tarball).
- [ ] Alineación de versiones: tras editar `package.json`, ejecutar
      `node scripts/check-release-versions.mjs --write` (sincroniza
      `server.json`, `package-lock.json` y `viewer/package.json` sin tocar
      `package.json`) y comprobar con
      `node scripts/check-release-versions.mjs --check --tag vX.Y.Z`.
- [ ] `resources/manifest.json` → **sólo** si el release toca
      `resources/` (versionado independiente, ver §0).
- [ ] `CHANGELOG.md` → mover `Unreleased` a la nueva versión con fecha.
- [ ] `docs/internal/verification.md` → registrar la ejecución real de la suite
      (fecha, comando exacto, conteo). La corrida canónica vigente está en
      [verificacion](verification.md) (2026-12-21: 3589 tests, 3587 pass, 0 fail,
      2 skipped); release exige una ejecución fresca de `npm test` (concurrencia 4
      por defecto) — **registrar la cifra real de la salida, nunca copiar números**.
- [ ] Commit de release: `chore(release): vX.Y.Z`.

### 2.2 Gates locales (ejecutar en la máquina del mantenedor)

```bash
npm test                       # suite completa (node --test, concurrencia 4)
npm run build:viewer           # tsc --noEmit + vite build -> viewer/dist
node scripts/check-release-versions.mjs --check
node scripts/package-preflight.mjs
npm pack --dry-run             # inspección del tarball
```

Notas:

- `node scripts/package-preflight.mjs` es el checklist offline de
  empaquetado (alineación de versiones, `files[]`, shebang, `server.json`
  y rutas fuente); no sustituye a `npm pack --dry-run` ni a
  `scripts/verify-tarball.mjs`, que validan el listado real del tarball.
- `npm pack --dry-run` **dispara `prepack`** automáticamente (build del
  visor). Es redundante pero correcto: lo que se inspecciona es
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
no dejar un publish a medias), `permissions: contents: write` (para el
GitHub Release) + `id-token: write`. Pasos:

1. Checkout del tag (`persist-credentials: false`, `fetch-depth: 0`) y
   Node 24 (sin `registry-url`: el registro por defecto de npm es
   `https://registry.npmjs.org`).
2. **Verificación de la firma del tag gatillo** (tarea 438): exige un tag
   anotado y firmado. Con firma SSH configura `gpg.ssh.allowedSignersFile`
   a partir de la variable `SIGNING_ALLOWED_SIGNERS`; con firma GPG
   importa `SIGNING_GPG_PUBLIC_KEY` si está definida; después ejecuta
   `git tag -v`. Un tag ligero, sin firma o firmado por una clave
   desconocida aborta antes de instalar nada.
3. **Assert tag ↔ `package.json` ↔ `server.json`**: compara
   `GITHUB_REF_NAME` sin la `v` con `package.json:version` y con
   `server.json:version` más cada `packages[].version`; cualquier
   desajuste aborta antes de instalar nada. npm rechaza re-publicar una
   versión y el registry MCP publica lo que declare `server.json`, así que
   un desajuste publicaría un paquete cuya metadata miente.
4. `npm ci --ignore-scripts` y `npm --prefix viewer ci --ignore-scripts`
   desde los lockfiles comprometidos.
5. `npm test` (suite completa) y `npm run build:viewer` explícitos:
   `prepack` no se deja correr implícitamente tres veces entre `pack` y
   `publish`; las dos mitades corren una vez, aquí.
6. `npm pack --ignore-scripts` a `$RUNNER_TEMP/release` y **assert del
   tarball**: exige `bin/scopegrain.mjs`, `server.json`,
   `viewer/dist/index.html`, `policy/workflow.json`, `schemas/`,
   `templates/` y `resources/i18n/`. Como nada muta el árbol entre `pack`
   y `publish`, el tarball publicado es exactamente el que se afirmó.
7. `npm publish --provenance --access public --ignore-scripts` en OIDC
   puro: sin `NODE_AUTH_TOKEN`, sin secreto `NPM_TOKEN` y sin fallback a
   token clásico.
8. Crea el GitHub Release `vX.Y.Z` con el tarball verificado y su checksum
   `.sha256` (`gh release create --verify-tag --generate-notes`). Por eso
   el workflow declara `contents: write`.

- `--provenance` (flag de `npm publish`) genera attestations Sigstore/Rekor **sólo** en CI con
  OIDC (`id-token: write`). Fuera de CI npm no puede firmar la
  attestation — la opción B publica sin provenance.
- `npm publish --ignore-scripts` evita que `prepack` vuelva a construir y
  a ejecutar la suite sobre un árbol que ya pasó los gates.
- Credencial: **Trusted Publishing (OIDC)**. npm canjea la identidad de la
  ejecución por una credencial de corta duración; no hay token de larga
  vida en el workflow, en los secretos ni en el repo.
- Disparo: `git tag -s vX.Y.Z -m "release vX.Y.Z" && git push origin vX.Y.Z`
  (tag firmado — además sirve de anclaje externo, ver
  `external-anchoring-eval.md`).

**Bootstrap de la primera release (0.2.0).** Trusted Publishing exige
que el paquete ya exista en npm antes de configurar su Trusted
Publisher, y provenance exige un repositorio público. La primera
publicación de `@negent-mind/scopegrain@0.2.0` se hace una vez desde la
sesión local autenticada del owner (`npm publish --access public`, sin
provenance). Tras crear el paquete y configurar el Trusted Publisher,
`release.yml` omite el `npm publish` cuando la versión exacta ya existe
(evitando E409 en el tag de bootstrap) y sigue creando el GitHub
Release; toda versión posterior publica por OIDC desde el repositorio
público con provenance.

**Opción B - manual (fallback).**

```bash
npm publish --access public        # sin --provenance: fuera de CI no se genera attestation
```

`prepack` vuelve a correr build+test antes de subir el tarball - si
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

### 2.5 Gobernanza de ramas y promoción `develop`→`main`

> Esta sección fija el procedimiento y la evidencia exigible. **No
> ejecuta ninguna promoción ni cambio de rama por defecto**: la
> decisión (promover `develop`→`main` o cambiar la default a
> `develop`) y su ejecución quedan pendientes de autorización expresa
> del owner, en una ventana coordinada con la sesión activa en
> `develop`. La tarea 436 entrega este procedimiento; la promoción
> misma es trabajo posterior y autorizado por separado.

#### Papel de cada rama

| Rama | Papel verificado a 2026-12-12 | Papel objetivo si el owner elige promover |
|---|---|---|
| `develop` | Integración y trabajo diario: los PRs van a `develop` (`.github/workflows/verify.yml:21-22`, `pull_request.branches: [develop]`), Dependabot apunta a `develop` (`.github/dependabot.yml:19,25,31`) y el estado del producto vive en ella | Sigue siendo integración y origen único de promociones y de commits candidatos a tag |
| `main` | Rama por defecto según `refs/remotes/origin/HEAD → origin/main` en el clon medido, pero congelada: su último commit es de 2026-11-08 y no contiene ni `v0.1.0` ni `v0.1.1` (ver medición abajo). Ningún origen en el repo afirma que la configuración de GitHub la proteja hoy | Línea de release: solo recibe promociones `develop`→`main` autorizadas (§2.5, checklist) y contiene los commits etiquetados `v*` |

Si el owner decide en cambio cambiar la rama por defecto a `develop`,
esa alternativa se registra con la misma evidencia (checks, doctor,
journal, CI, protección contrastada en GitHub) y esta sección se
actualiza **antes** de actuar: entonces `develop` pasaría a ser la
línea visible/de release y habría que decidir por escrito el destino
de `main` (congelada de solo lectura, retirada o espejo). No se mezclan
ambas vías en una misma ventana.

#### Estado medido el 2026-12-12 (método exacto, solo lectura)

No existe rama local `main` en este clon (`git branch -vv` solo lista
`develop`); el equivalente exacto es `origin/main`, contrastado contra
el remoto:

```bash
git ls-remote origin refs/heads/main refs/heads/develop
# 3adb6938ef9fb84416359a4893f3ab67cf92b2d4  refs/heads/main
# 75bc51c5b0b64598533fc72058e7ec252bc8a34b  refs/heads/develop
git rev-list --count origin/main..origin/develop   # 383
git rev-list --count origin/develop..origin/main   # 0
git rev-list --count origin/main..develop          # 573
git rev-list --count develop..origin/main          # 0
git rev-list --count origin/develop..develop       # 190
git symbolic-ref refs/remotes/origin/HEAD          # refs/remotes/origin/main
git merge-base --is-ancestor origin/main develop   # exit 0: fast-forward posible en local
git merge-base --is-ancestor v0.1.1 origin/main    # exit 1: el tag NO está en main
git merge-base --is-ancestor v0.1.1 origin/develop # exit 0: el tag SÍ está en develop
```

SHAs medidos: `origin/main` `3adb693` (2026-11-08), `origin/develop`
`75bc51c` (2026-12-05), `develop` local `b642069` (2026-12-12).
Conclusión del preflight ejecutado en la tarea 436 (solo lectura, sin
crear/mover ramas, sin push ni merge): la promoción remota sería
fast-forward, pero **esa foto no basta** — el `develop` local va 190
commits por delante del remoto, así que una promoción ejecutada
lado-remoto hoy aterrizaría en `75bc51c`, no en `b642069`, salvo que
el owner autorice primero sincronizar `develop`. Cualquier commit
entre la medición y la promoción obliga a re-medir.

#### Evidencia exigible antes de promover (checklist en orden)

1. **Decisión y autorización del owner.** Opción A (promover a `main`,
   manteniéndola como default y línea de release) u opción B (default
   a `develop`), con autorización expresa y acotada: acción exacta
   (sincronizar `develop`, promover, cambiar default en GitHub) y SHA
   destino. Solo el owner puede darla — es el CODEOWNER declarado en
   `.github/CODEOWNERS:5` (`* @ness-e`) —; ni el lead ni un
   implementador promueven, cambian la default ni hacen push a `main`
   por iniciativa propia.
2. **Coordinación con la sesión activa en `develop`.** Ventana
   anunciada y congelación de commits entre la medición de las cifras
   anteriores y la promoción; si entra cualquier commit, se repiten
   la medición y los gates sobre el SHA nuevo.
3. **Sincronización previa de `develop`.** `origin/develop` debe
   apuntar exactamente al SHA a promover (push de `develop` incluido
   en la autorización del punto 1, acción separada de la promoción).
4. **Doctor limpio sobre el SHA destino.**
   `scopegrain doctor --project .` con **0 failures**; los warnings se
   enumeran con su motivo en el registro (el smoke de CI también
   admite warnings a propósito, `verify.yml:112-115`, pero no se
   ocultan). Una corrida de doctor de la tarea 436 (0 failures,
   warnings variables según el estado del árbol en vuelo) **no** es
   evidencia de promoción: el gate se corre sobre el SHA promovido.
5. **Journal verificado.** `scopegrain journal verify --project . --fail-on-error`
   con `ok: true` en todos sus checks (integridad de checkpoints,
   cadena y anclas) sobre el mismo SHA.
6. **Suite completa fresca sobre el SHA destino.** `npm test`
   (suite completa, concurrencia 4 de `package.json`) — una corrida
   dirigida (`test:fast`, concurrencia 6) o de ficheros concretos es
   pre-chequeo, no sustituto (misma exigencia que §2.2 para un
   release). Se registra comando exacto y conteo real de la salida.
7. **CI en verde sobre el SHA destino exacto.** Los cuatro jobs de
   `.github/workflows/verify.yml` en verde, con run id/URL registrados:
   `test` (matriz Node 22/24 × ubuntu/windows, con lint, typecheck,
   `generate-docs --check`, suite y escenarios eval),
   `audit` — *Dependency audit (blocking)*, `npm audit` moderate+
   en raíz y viewer, tarea 440, sin excepciones activas —,
   `package` (*Package tarball gate*) y `viewer` (*Viewer build +
   typecheck*). Ojo con el hueco actual: el disparo `pull_request`
   de `verify.yml` solo cubre `branches: [develop]`
   (`verify.yml:21-22`), así que un PR de promoción
   `develop`→`main` **no** dispararía CI por PR; la evidencia válida
   es la corrida verde sobre el mismo SHA ya existente vía push a
   `develop` (`verify.yml:23-24`) más la corrida posterior al push a
   `main`. Corregir el trigger es cambio de workflow fuera del
   alcance de la tarea 436.
8. **Protección de rama contrastada en GitHub (no inferida del repo).**
   Reglas objetivo para la rama por defecto/de release: checks
   requeridos = los cuatro jobs del punto 7 con sus nombres exactos
   de check; revisión obligatoria de CODEOWNER (`@ness-e`,
   `.github/CODEOWNERS`); prohibidos force-push y borrado; tiempos de
   resolución de revisión fijados por el owner (hoy no constan en el
   repo y no se inventan aquí). Los ficheros del repo prueban que los
   jobs y CODEOWNERS **existen**, no que GitHub los exija: antes de
   promover se adjunta captura/enlace de la configuración vigente
   (`NegentMind/scopegrain` → Settings → Branches / Rulesets, antes y
   después) y, si falta alguna regla, el owner la activa en la misma
   ventana autorizada y queda registrado el antes/después.
9. **Coherencia de versionado.** Una promoción no es un release: por
   sí misma no sube versiones. Si coincide con release, manda §2.1 y
   [versioning.md](versioning.md): bump coordinado
   `package.json`/`server.json`/`viewer/package.json`, y bump de
   `resources/manifest.json` **solo** si el rango a promover toca
   `resources/` (guarda `scripts/check-manifest-version.mjs` de
   `versioning.md` §2). Comprobar el rango con
   `git diff --name-only origin/main..<sha-a-promover> -- resources/`.
10. **Cadencia de revisión.** Esta gobernanza se re-mide y se
    re-contrasta con GitHub en cada revisión trimestral del stack
    (tarea 430: anclas 2026-12-12, 2027-03-12, 2027-06-12, 2027-09-12)
    y tras cualquier promoción: divergencia, protección vigente,
    `target-branch` de Dependabot (su comentario en
    `.github/dependabot.yml:9-11` pide revisitar el pin cuando se
    tome la decisión 436) y triggers de `verify.yml`.

#### Ejecución y rollback (solo dentro de la ventana autorizada)

Con la checklist completa, la promoción es fast-forward de `main` al
SHA de `develop` ya sincronizado (nunca force-push; si el conteo
inverso deja de ser 0, se para y se re-diagnostica). Tras promover:
re-medir divergencia (esperado 0/0 entre `origin/main` y
`origin/develop`), confirmar que los tags `v0.1.0`/`v0.1.1` ya son
ancestros de `main`, y repetir doctor + `journal verify` + corrida de
CI sobre el nuevo SHA de `main`. Si algo falla después, corrección
hacia adelante en `develop` y nueva promoción: no se fuerza `main`
hacia atrás sin nueva autorización expresa del owner (y la protección
objetivo lo prohíbe). El rollback de un tag ya publicado es el de
§3, no un rewrite de ramas.

#### Registro de la evidencia de la promoción

Queda registrada en tres sitios, en la misma ventana: (a) record de la tarea
de promoción con su evidencia JSON (transición con `--evidence`):
decisión A/B, autorización del owner con referencia y fecha, SHAs
antes/después, divergencia antes/después, resumen de doctor, resultado
de `journal verify`, comando y conteo de suite, run ids de CI por job
y captura/enlace de protección antes/después; (b) entrada en
`docs/internal/verification.md` con fecha y comandos exactos; (c) si la
promoción coincide con release, el asiento de §2.1/`CHANGELOG.md`.
Los identificadores registrados son declaraciones de procedencia, no
identidad autenticada, y ninguna captura incluye secretos ni tokens.

### 2.6 Cadena de release 0.2.0: pasos pendientes del owner

Preparado y commiteado en la rama `sg/release` (versión 0.2.0 en
`package.json`, `package-lock.json`, `server.json` y `viewer/package.json`;
`CHANGELOG.md` con `[0.2.0] - 2026-12-18`). Lo que falta lo ejecuta el
owner:

```bash
# 0) Comprobaciones previas
git status --short                 # árbol limpio
npm whoami                        # debe devolver la cuenta npm del owner
git config user.signingkey        # debe estar definido (SSH o GPG)
git tag -v v0.1.1 || true          # historia previa sin firmar (tarea 438)

# 1) Una vez: Trusted Publisher en npmjs.com (§1.1) y variable de
#    verificación SIGNING_ALLOWED_SIGNERS o SIGNING_GPG_PUBLIC_KEY (§1.3)

# 2) Tag firmado sobre el commit de release
git tag -s v0.2.0 -m "release v0.2.0"
git tag -v v0.2.0                  # debe mostrar una firma válida

# 3) Push del tag: dispara release.yml (único disparo; no hay workflow_dispatch)
git push origin v0.2.0

# 4) Seguimiento; para reintentar un fallo transitorio: gh run rerun <run-id>
gh run list --workflow release.yml --limit 1
gh run watch

# 5) release.yml crea el GitHub Release automáticamente. Equivalente
#    manual/de recuperación con las notas del CHANGELOG y el tarball:
awk '/^## \[0\.2\.0\]/{flag=1;next}/^## \[/{flag=0}flag' CHANGELOG.md > notes-0.2.0.md
mkdir -p dist && (cd dist && npm pack @negent-mind/scopegrain@0.2.0 --silent)
gh release create v0.2.0 --title "scopegrain v0.2.0" \
  --notes-file notes-0.2.0.md dist/negent-mind-scopegrain-0.2.0.tgz

# 6) Verificación post-release (§4) e instalación limpia (§4.1)
npm view @negent-mind/scopegrain version
npm view @negent-mind/scopegrain dist.attestations
```

`release.yml` no declara `workflow_dispatch` a propósito: el único
disparo es el push de un tag firmado, y un reintento re-ejecuta la misma
ref etiquetada (`gh run rerun`), sin abrir un camino de publish fuera del
tag.


## 3. Rollback

| Escenario | Acción |
|---|---|
| Defecto grave detectado < 72 h | `npm deprecate @negent-mind/scopegrain@X.Y.Z "motivo"` (no `unpublish`: npm lo desaconseja y falla si hay dependientes; `unpublish -f` sólo como último recurso y dentro de 72 h) |
| Defecto > 72 h | `npm deprecate` + publicar `X.Y.(Z+1)` con el fix — nunca re-publicar la misma versión (npm no lo permite) |
| Release CI falló a mitad | El workflow publica al final; un fallo en `npm ci`/build aborta antes del publish — nada que revertir |
| Tag equivocado | Borrar tag remoto y recrear: `git push origin :refs/tags/vX.Y.Z` — sólo si el publish aún no corrió |

## 4. Verificación post-release

```bash
npm view @negent-mind/scopegrain version              # debe mostrar la nueva
npm view @negent-mind/scopegrain dist.attestations    # provenance (si opción A)
npm install -g @negent-mind/scopegrain@X.Y.Z          # instalación global real
scopegrain context --project <fixture>   # smoke sobre un proyecto de prueba
```

### 4.1 Instalación verificada en entorno limpio (tarea 700)

Criterio: una instalación global desde el registro, en un prefijo y un
`HOME` temporales (sin `node_modules` del repo, sin enlaces locales), se
ejecuta y declara la versión publicada. Comandos literales (bash):

```bash
tmp="$(mktemp -d)"
HOME="$tmp/home" npm_config_prefix="$tmp/prefix" \
  npm install -g @negent-mind/scopegrain@0.2.0 --no-fund --no-audit
"$tmp/prefix/bin/scopegrain" --version   # esperado: {"name":"@negent-mind/scopegrain","version":"0.2.0",...}
```

En PowerShell (Windows):

```powershell
$tmp = Join-Path $env:TEMP ("sg-clean-" + [guid]::NewGuid())
$env:HOME = Join-Path $tmp 'home'; $env:npm_config_prefix = Join-Path $tmp 'prefix'
npm install -g @negent-mind/scopegrain@0.2.0 --no-fund --no-audit
& (Join-Path $env:npm_config_prefix 'scopegrain.cmd') --version
Remove-Item Env:HOME, Env:npm_config_prefix
```

El ensayo local previo al publish es idéntico pero desde el tarball:
`npm pack --ignore-scripts` y `npm install -g <tarball>` en el mismo
prefijo temporal (lo ejecuta la cadena de release; no requiere registro).

- [ ] `npm view @negent-mind/scopegrain` muestra versión nueva.
- [ ] Attestation visible en `npm view @negent-mind/scopegrain dist` (opción A).
- [ ] Instalación global funciona con `--project` absoluto
      (global-safe verificado por la auditoría).
- [ ] La instalación en entorno limpio imprime la versión publicada
      (§4.1) y el quickstart se completa con ella.
- [ ] Registrar la release en `docs/internal/verification.md` o `CHANGELOG.md`.

### 4.2 Upgrade y uninstall

```bash
# Upgrade (Linux/macOS; en Windows, mismo flujo con el prefijo temporal PowerShell)
npm install -g @negent-mind/scopegrain@0.3.0 --no-fund --no-audit
scopegrain --version
npm ls -g --depth=0 @negent-mind/scopegrain
```

- [ ] `scopegrain --version` reporta la versión nueva y `npm ls -g` muestra
      solo la versión instalada en ese prefijo.
- [ ] El smoke `scopegrain context --project <fixture>` y
      `scopegrain doctor --project <fixture>` sigue funcionando tras el upgrade.

```bash
npm uninstall -g @negent-mind/scopegrain
command -v scopegrain || echo "binario global eliminado"
```

- [ ] Tras `npm uninstall -g`, el binario global ya no resuelve; los archivos
      del proyecto bajo `.scopegrain/` no se tocan.
- [ ] Para retirar artefactos generados en un proyecto:
      `scopegrain uninstall --project PATH` (vista previa) y después
      `scopegrain uninstall --project PATH --apply` solo con confirmación
      explícita del owner.

### 4.3 Matriz de entorno limpio (Linux/macOS/Windows)

| Entorno | Instalación limpia | Verificación |
|---|---|---|
| Linux (bash) | bloque de 4.1 con `mktemp -d`, `HOME` y `npm_config_prefix` temporales | `<prefijo>/bin/scopegrain --version` |
| macOS (bash/zsh) | mismo bloque de 4.1 | `<prefijo>/bin/scopegrain --version` |
| Windows (PowerShell 7+) | bloque PowerShell de 4.1 | `<prefijo>\scopegrain.cmd --version` |

El ensayo desde tarball (`npm pack --ignore-scripts` y
`npm install -g <tgz>` en el mismo prefijo temporal) se ejecuta antes de
publicar y en los tres entornos; no requiere registro ni red.

## 5. Riesgos residuales declarados

- **`catalog legacy` roto en el paquete** (auditoría §1): `provenance/`
  excluido de `files[]`. No es bloqueo de release; es limitación
  conocida del paquete publicado hasta resolver la revisión de
  licencias.
- **Nombre squat**: si `npm view @negent-mind/scopegrain` dejara de ser 404, el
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
  workflow no adversarial para tools de clase edición y —donde está
  cableado— de clase ejecución; no son sandbox
  ni cubren red, MCP ni UI del host.
