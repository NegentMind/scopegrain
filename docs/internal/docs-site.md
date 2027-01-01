# Sitio publico de documentacion (GitHub Pages)

> Sitio estatico generado desde `docs/` (espanol canonico + traduccion
> inglesa) y servido por GitHub Pages. La preparacion es local y
>reproducible sin red; la activacion en GitHub Pages y el primer despliegue
>requieren una accion del propietario.

## Que genera

El generador `scripts/build-docs-site.mjs` lee:

- todos los Markdown de `docs/` (raiz, `docs/en/`, `docs/internal/`,
  `docs/internal/en/`, `docs/adr/`), conservando la ruta estable por fichero:
  `docs/quickstart.md` -> `docs/quickstart.html`;
- los documentos raiz publicos enlazados desde ellos (`README.md`,
  `README.en.md`, `PRODUCT.md`, `DESIGN.md`, `CHANGELOG.md`, `SECURITY.md`,
  `CONTRIBUTING.md`);
- los recursos no Markdown de `docs/` (imagenes, videos, subtitulos, JSON)
  y `LICENSE`, `NOTICE`, `AUTHORS` en la raiz del sitio.

Ademas produce en la raiz del sitio `index.html` (portada ES con enlaces
ES/EN), `assets/site.css`, `assets/search.js`, `search-index.json` (indice
de busqueda estatico del lado del cliente) y `llms.txt`, reescrito desde el
`llms.txt` del repositorio para que sus enlaces apunten a las paginas
generadas.

Los enlaces relativos a otros ficheros Markdown se reescriben a `.html`.
Los enlaces a ficheros del repositorio que no forman parte del sitio
(`src/`, `.github/`, `resources/`, etc.) se reescriben a URLs de GitHub
(`blob`/`tree` en `HEAD` por defecto). Los enlaces externos y los anclas
`#...` se dejan intactos. La generacion no usa reloj, red ni estado de la
maquina: dos ejecuciones producen los mismos bytes.

## Verificacion local

```bash
node scripts/build-docs-site.mjs --check
node scripts/build-docs-site.mjs --out site-dist
node --test tests/docs-site.test.mjs
```

`--check` construye en memoria, valida todos los enlaces internos contra
el conjunto de ficheros generado y falla con codigo distinto de cero si
hay alguno roto. La salida de build solo se escribe con `--out` (por
defecto `site-dist/`, ignorada por Git). `npm run docs:site:check` y
`npm run docs:site` son los atajos equivalentes.

## CI y despliegue

`.github/workflows/pages.yml` ejecuta en cada push y pull request:

1. `node scripts/build-docs-site.mjs --check` (enlaces internos);
2. `node scripts/build-docs-site.mjs --out _site` (artefacto estatico);
3. `node --test tests/docs-site.test.mjs` (tests deterministas).

El job `deploy` publica `_site` con `actions/deploy-pages` solo cuando el
evento es un push a la rama por defecto del repositorio (resuelta en
tiempo de ejecucion con `github.event.repository.default_branch`) o un
`workflow_dispatch` manual. Un pull request nunca despliega. El workflow
no instala dependencias npm: el generador usa solo modulos nativos de
Node 24.

## Activacion (accion del propietario)

Requisitos previos: repositorio publico y rama por defecto con el commit
que incluye `docs/` y `.github/workflows/pages.yml`.

1. En GitHub: Settings -> Pages -> Build and deployment -> Source:
   **GitHub Actions**. Sin este paso el job `deploy` falla al publicar.
2. Hacer merge a la rama por defecto (o lanzar el workflow a mano desde
   Actions -> Docs site (GitHub Pages) -> Run workflow sobre esa rama).
3. Verificar `https://negentmind.github.io/scopegrain/`, la portada
   bilingue, una pagina de `docs/` y `llms.txt` en la raiz del sitio.
4. Los enlaces del README ES/EN apuntan a esa URL. Si el repositorio o
   la organizacion cambian de nombre, actualizar `DEFAULT_SITE_URL` en
   `scripts/build-docs-site.mjs` y los dos README en el mismo cambio.

La URL de Pages se deriva del repositorio `NegentMind/scopegrain`; no se
ha comprobado en linea porque el despliegue no se ha ejecutado.

## Limites declarados

- No se validan anclas (`#seccion`) ni la existencia de destinos dentro
  de una pagina; solo la existencia de ficheros enlazados.
- No hay resaltado de sintaxis ni render de diagramas Mermaid: los bloques
  se muestran como codigo.
- La busqueda es un indice estatico del lado del cliente; no hay servidor
  de busqueda del host.
- Los documentos internos (`docs/internal/`, `docs/internal/en/`) se
  publican junto al resto porque el sitio sirve `docs/` completo.
- Los enlaces a ficheros fuera del sitio apuntan a GitHub en `HEAD`; en
  un repositorio privado no serian accesibles para un visitante anonimo.
- Las imagenes y badges externos del README necesitan red para verse.
- `pages.yml` usa las acciones oficiales `upload-pages-artifact@v3` y
  `deploy-pages@v4` con etiqueta de version; si la politica del repo exige
  SHA fijo como en `verify.yml`/`release.yml`, pinearlas antes de activar.
- La activacion de Pages, la ejecucion del workflow y el primer despliegue
  no se han ejecutado en esta preparacion.

## Rollback

Si el sitio publicado debe retirarse, cambiar Settings -> Pages a None (o
revertir `.github/workflows/pages.yml`); despues de un merge nuevo el job
ya no despliega. El sitio local se regenera en cualquier momento con
`node scripts/build-docs-site.mjs --out site-dist`.
