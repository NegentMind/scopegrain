# Runbook de distribucion externa (skills.sh, MCP Registry, awesome-opencode)

> Estado 2027-01-01 (publicado con autorizacion del owner): el espejo
> publico `NegentMind/scopegrain-skills` existe con `Validate skills` en
> verde y `npx skills add` verificado; npm publico `@negent-mind/scopegrain`
> en `0.3.0`, `0.3.1` y `0.3.2` (provenance OIDC); el MCP Registry muestra
> `io.github.NegentMind/scopegrain` `0.3.2` activo (workflow
> `.github/workflows/publish-mcp-registry.yml`, OIDC); GitHub Pages sirve
> `https://negentmind.github.io/scopegrain/` con `llms.txt`. El PR a
> awesome-opencode no se ha ejecutado: el repo exige >=25 stars y el
> proyecto tiene 0, por lo que un PR seria rechazado automaticamente.

## Estado y decision

- La evaluacion [skills-distribution-eval.md](skills-distribution-eval.md)
  recomienda C a corto plazo (el binario ya proyecta las skills) y B si se
  quiere presencia en skills.sh (repositorio espejo `NegentMind/scopegrain-skills`
  con raiz `skills/`).
- El owner pidio preparar la distribucion skills.sh/MCP Registry con la
  release 0.3.0 y publicar al confirmar credenciales/remoto. El benchmark
  publico no se publica todavia.
- El owner eligio ejecutar la distribucion externa con la release
  (2026-12-31): se publico el espejo B (`NegentMind/scopegrain-skills`) y se
  mantuvo C como canal nativo documentado. La publicacion externa se
  ejecuto el 2027-01-01 con credenciales confirmadas.
- La evaluacion tiene cifras historicas (2026-11-24: 44 skills en
  `resources/skills/`). El estado vigente esta en la seccion 6 de la
  evaluacion: 316 skills por tiers, 15 core portables seleccionadas para el
  espejo.

## Version y correlacion paquete/listing

`package.json` es la unica fuente de la version de release; `server.json`
(version y `packages[].version`), `package-lock.json` y
`viewer/package.json` se sincronizan con el script; `resources/manifest.json`
se versiona aparte y solo sube si el release toca `resources/`.

```bash
node scripts/check-release-versions.mjs --check
node scripts/check-release-versions.mjs --write
node scripts/check-release-versions.mjs --check --tag v0.3.0
```

`--write` no toca `package.json`. Antes de publicar, `verify.yml` ejecuta
`--check` y `release.yml` ejecuta `--check --tag "$GITHUB_REF_NAME"`; el
listing de MCP Registry publica lo que declare `server.json`, asi que la
version del listing queda atada a la del paquete npm por esos gates.

## Opcion C (canal nativo, sin publicacion externa)

No requiere artefactos ni red: `scopegrain init`/`host activate` proyectan
las skills del catalogo en cada anfitrion. Es la opcion por defecto si el
owner no confirma la creacion del espejo publico.

## Opcion B: espejo de skills para skills.sh

El generador `scripts/build-skills-mirror.mjs` construye un arbol listo
para un repositorio nuevo, sin red y de forma determinista:

- selecciona las skills de `resources/core/skills/` sin acoplamiento al
  harness (sin `scopegrain`, `.scopegrain`, `scopegrain_` ni referencias a
  `resources/*`): 15 de 29 core; excluye 14 acopladas;
- deja fuera las 287 skills de `resources/advanced/skills/` (importacion
  ECC) pendientes de curaduria y revision de procedencia/licencias;
- anade `license: Apache-2.0` al frontmatter de cada `SKILL.md`, copia
  ficheros auxiliares de la skill si existen, y agrega `README.md`,
  `LICENSE`, `NOTICE`, `AUTHORS`, `scripts/validate-skills.mjs`,
  `.github/workflows/validate.yml` y `.gitignore` al arbol del espejo.

Preparacion y verificacion local (sin red):

```bash
node scripts/build-skills-mirror.mjs --check
node scripts/build-skills-mirror.mjs --out skills-mirror-dist
node skills-mirror-dist/scripts/validate-skills.mjs
node --test tests/skills-mirror.test.mjs
```

Tras el bump de release, regenerar para que el README del espejo declare la
version 0.3.0; el generador lee `package.json` por defecto.

Publicacion (solo owner, requiere red y `gh` autenticado; no ejecutado):

```bash
cd skills-mirror-dist
git init -b main
git add .
git commit -m "chore: import portable Scopegrain skills 0.3.0"
gh repo create NegentMind/scopegrain-skills --public \
  --description "Portable Agent Skills curated from Scopegrain (Apache-2.0)" \
  --source . --remote origin --push
```

Verificacion posterior:

```bash
# En un directorio temporal, fuera del repo:
DISABLE_TELEMETRY=1 npx skills add NegentMind/scopegrain-skills \
  --skill code-review-and-quality
```

- Confirmar que el CLI instala solo la skill elegida y que su frontmatter
  conserva `name`, `description` y `license`.
- Confirmar la presencia en skills.sh buscando `scopegrain-skills` en el
  sitio; el patron exacto de URL/indice de skills.sh no se ha verificado
  sin red en esta preparacion.
- El CLI `npx skills add` y el listado de skills.sh no se han ejecutado:
  su comportamiento de descubrimiento y telemetria debe validarse en esa
  verificacion.

## MCP Registry

Prerrequisito: el paquete `@negent-mind/scopegrain@0.3.0` ya publicado en
npm (ver [release-runbook.md](release-runbook.md)) y `server.json`
sincronizado con la version de release.

Comandos exactos (solo owner; requieren red; el CLI oficial y su version
vigente deben confirmarse en la documentacion del registry en el momento
de ejecutar, no verificable offline):

```bash
# Instalar/actualizar mcp-publisher segun la documentacion oficial vigente
mcp-publisher login github
mcp-publisher publish
```

`mcp-publisher publish` valida `server.json` contra `package.json`
(`mcpName: io.github.NegentMind/scopegrain`) y contra el tarball npm
publicado; el registro npm debe ir primero. Verificacion posterior: buscar
`io.github.NegentMind/scopegrain` en el MCP Registry y comprobar que la
version del listing y la del paquete coinciden con `package.json`.

## PR a awesome-opencode

El repositorio y el formato exactos de la lista `awesome-opencode` deben
confirmarse en linea al ejecutar (no verificados sin red). Procedimiento:

```bash
gh repo fork <owner>/awesome-opencode --clone
# Editar el README/listado siguiendo las reglas del repositorio y anadir:
# - [Scopegrain](https://github.com/NegentMind/scopegrain) - Local-first,
#   project-neutral engineering harness for coding agents: contracted tasks,
#   local journal, bounded verification and optional MCP server (Apache-2.0).
git checkout -b add-scopegrain
git add README.md
git commit -m "Add Scopegrain"
gh pr create --title "Add Scopegrain" --body "Adds Scopegrain, a local-first engineering harness for coding agents. Public docs: https://negentmind.github.io/scopegrain/"
```

Descripcion verificable: solo mecanismos presentes en el repositorio y en
la documentacion publica; sin afirmaciones de mejora de outputs,
productividad ni adopcion (no hay benchmark publico ni evaluacion externa).
El PR no se ha abierto.

## Verificacion posterior (checklist del owner)

- [x] `npm view @negent-mind/scopegrain version` devuelve 0.3.2
      (`latest`), con provenance OIDC; instalacion limpia verificada.
- [x] El listing del MCP Registry muestra `io.github.NegentMind/scopegrain`
      en 0.3.2 activo con el paquete npm correcto.
- [x] El espejo `NegentMind/scopegrain-skills` existe, su workflow
      `Validate skills` esta en verde y `npx skills add` instaló
      `code-review-and-quality` en un directorio temporal.
- [ ] El PR a awesome-opencode no se ha ejecutado: requisito >=25 stars y
      el repositorio tiene 0; no se abre un PR que seria rechazado.
- [x] Registrar enlaces y fecha en la evidencia de la tarea; no publicar
      benchmark ni claims de adopcion.

## Limites

- Publicado: npm 0.3.0/0.3.1/0.3.2, MCP Registry 0.3.2, GitHub Pages y espejo de
  skills. El benchmark publico sigue sin publicar; el PR de awesome-opencode
  no se ha ejecutado por el requisito de traccion (0 stars).
- El espejo se genera con `scripts/build-skills-mirror.mjs`; las skills
  advanced (287) y las core acopladas (14) quedan fuera.
- La sintaxis/version de `mcp-publisher`, `npx skills add`, skills.sh y
  awesome-opencode se verifico contra la documentacion oficial el
  2027-01-01; el flujo OIDC de MCP Registry quedo fijado en
  `.github/workflows/publish-mcp-registry.yml`.
