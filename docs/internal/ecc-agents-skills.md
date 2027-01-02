# Agentes y skills de ECC importados al catalogo (f5-agents-skills)

Importacion neutral de los agentes y skills del snapshot fijado de ECC
(`affaan-m/ECC` @ `4adeee6732a12d1540f49a4d50a38ce8c97f9a53`, licencia
`MIT-ECC-AFFAAN`) al catalogo canonico de Scopegrain. El snapshot se leyo
como dato no confiable, sin red, sin ejecutar contenido de ECC y sin copiar
payload ejecutable (frontera 560(a)).

## Resultado

| Fuente ECC | Total | Importados | Excluidos |
|---|---:|---:|---:|
| Agentes | 72 | 67 | 5 |
| Skills | 328 | 272 | 56 |
| **Total** | **400** | **339** | **61** |

- **Catalogo**: `resources/manifest.json` sube de `0.1.33` a `0.2.0`
  (507 entradas, 37 aliases; tiers `core` 109 / `advanced` 394 /
  `experimental` 4); la personalizacion posterior (`f5-personalize`) eleva
  el contenido a `0.2.1` sin cambiar entradas ni tiers. Kinds: 82 agentes,
  316 skills, 26 rules, 21 commands, 42 references, 14 prompts, 5 profiles,
  1 mcp.
- **Ubicacion**: los 339 recursos importados quedan en el tier `advanced`:
  67 ficheros en `resources/advanced/agents/` y 272 carpetas en
  `resources/advanced/skills/` (339 `SKILL.md` + 130 ficheros de soporte
  declarativos = 471 ficheros). El tier `advanced` mantiene intactas las
  selecciones por defecto `minimal`/`core`; `full` incluye las 507 entradas.
- **Namespace (565)**: la unica colision de id contra el catalogo vivo es
  `architect`, importado como `ecc-architect`; el resto conserva su id.
  Las 17 colisiones entre dominios ECC son contra commands de ECC, que no
  forman parte de esta importacion.
- **Inventario**: `docs/ecc-agents-skills-inventory.json` registra las 400
  piezas con estado (`imported`/`excluded`), razon, ruta de origen, hash
  sha256 actual del fichero principal y de la fuente de snapshot
  (`sourceSha256`; el hash actual refleja la adaptacion de `f5-personalize`
  cuando aplica), ficheros de soporte y omisiones. Las decisiones de
  personalizacion viven en `docs/ecc-agents-skills-personalization.json` y
  [ecc-personalize.md](ecc-personalize.md). La suite
  `tests/ecc-agents-skills-import.test.mjs` reconcilia inventario, manifest,
  hashes, frontera declarativa, puerta de secretos, seleccion y hosts.

## Exclusas y su razon

| Razon | Agentes | Skills | Detalle |
|---|---:|---:|---|
| `secret-gate` | 2 | 20 | Puerta compartida 616 (`src/core/secret-patterns.mjs`); se reporta solo tag `secret-pattern-N` y ruta, nunca el valor. |
| `placeholder` | 2 | 24 | Contenido con `{{` sin resolver (`ECC_PLACEHOLDER_UNRESOLVED`). |
| `conditioned-NOTICE` | 1 | 11 | Lista 558 `incluida-condicionada-NOTICE` sin fila NOTICE (grupos `supabase`, `vercel`, `matt-pocock`, `evos`); no entran hasta adjudicacion. |
| `excluded-license` | 0 | 1 | `skills/osint-investigation/SKILL.md` en la lista cerrada 558 `excluida`. |

Las piezas importadas usan la representacion renderizada del converter
(`src/core/ecc-converter.mjs`): frontmatter `name`/`description`, baseline de
defensa de prompt y cuerpo declarativo. Los ficheros de soporte de skills se
conservan byte a byte con su hash verificado; dos skills con soportes que
contenian placeholders sin resolver omiten esos soportes (17 en total) y la
omision queda listada en el inventario (`supportSkipped`).

## Neutralidad y disponibilidad

- La importacion es **neutral**: no incrusta preferencias del owner ni
  perfiles personales. La personalizacion por proyecto vive en
  `config.personal` y la politica de proyecto (tarea `f4-task-system`); la
  adaptacion de contenido y la seleccion por tarea pertenecen a
  `f5-personalize` y `f5-selection`.
- Los 339 recursos estan disponibles por host a traves de las propuestas
  nativas (puentes delgados) para todos los hosts que proyectan agentes y
  skills; la suite verifica propuestas para los 67 agentes y 272 skills en
  `claude`, `codex`, `opencode` y `devin`.
- El contenido importado esta en ingles (idioma de origen de ECC). La lista
  del visor cae a la descripcion canonica en ingles si no hay espejo ES y el
  panel de documento muestra el aviso de texto canonico cuando `locale=es`
  sirve ingles; `viewer/src/lib/catalogEs.test.ts` excluye del requisito de
  espejo solo a las entradas declaradas como importadas en el inventario.

## Packs y validacion

El empaquetado reutiliza la maquinaria existente sin cambios de codigo:

- `planEccPacks`/`packEccSnapshot` (`src/core/distribution.mjs`) cortan el
  snapshot por dominio bajo el cap vigente de 256 ficheros / 16 MiB.
- En un proyecto desechable con seleccion `core` (para que las entradas
  importadas no colisionen con el propio pack) el smoke real contra el
  snapshot fijado produjo **7 packs** (561 entradas, 693 ficheros, 30 piezas
  excluidas por la puerta de secretos; `ecc-agent` 67/67, `ecc-skill`
  178/256, `ecc-skill-2` 94/148, mas `ecc-command`, `ecc-prompt`,
  `ecc-reference`, `ecc-rule`).
- Los 7 documentos `bundle.json` validaron con `validateBundle`; instalar y
  montar los packs `ecc-agent`, `ecc-skill` y `ecc-skill-2` con
  `installBundle`/`mountBundle` monto **339 entradas** (67 agentes + 272
  skills), sin colisiones y con provenance/pin auditables.
- La cobertura portable de packs/montaje vive en
  `tests/ecc-bundle-packs.test.mjs` y `tests/ecc-mount-catalog.test.mjs`
  (fixtures sinteticos; no dependen del checkout local de ECC).
- Cualquier re-pin posterior sigue la
  [politica y procedimiento de re-pin/sync de ECC](ecc-resync-policy.md):
  diff SHA-a-SHA, auditoria changed-only, converter, bump de packs con
  rollback y CHANGELOG, sin autoupdate remoto.

## Limites declarados

- Los ficheros de soporte (130) viven en el catalogo de instalacion bajo la
  carpeta de la skill y viajan en los packs; la proyeccion de workspace de
  `catalogFiles` copia un fichero principal por entrada (`SKILL.md`), no los
  soportes. Es el mismo boundary que ya tenia el catalogo antes de esta
  tarea.
- Las 30 piezas excluidas por la puerta de secretos son falsos positivos
  probables de documentacion, pero la doctrina 616 prohibe dispensarlas sin
  adjudicacion explicita del owner; quedan listadas por tag y ruta.
- La importacion no re-pinea ni copia el snapshot al repositorio: la fuente
  viva es el checkout local fijado por SHA; los bytes importados quedan
  verificados por sha256 en el inventario y en la suite.
- `renderNativeAdapters` recibe el catalogo completo aunque el proyecto tenga
  un preset (`minimal`/`core`): las propuestas nativas incluyen tambien las
  entradas `advanced` no montadas en el snapshot. Es la frontera declarada de
  la tarea 750; activar una propuesta fuera del snapshot falla cerrado. La
  seleccion por tarea (incluida la coherencia propuesta/snapshot) se revisa en
  `f5-selection`.

## Verificacion

```text
node --test tests/ecc-agents-skills-import.test.mjs
node --test tests/ecc-bundle-packs.test.mjs tests/ecc-mount-catalog.test.mjs
node --test tests/catalog-contract.test.mjs tests/resource-format.test.mjs \
  tests/i18n-parity.test.mjs tests/docs-cli-drift.test.mjs
node scripts/generate-docs.mjs --check
```
