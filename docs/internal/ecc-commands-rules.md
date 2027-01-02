# Comandos y reglas de ECC importados al catalogo (4f5a6e13 / 3640160f)

Importacion neutral de los comandos slash (`commands/*.md` + `legacy-command-shims/commands/*.md`) y paquetes de reglas (`rules/*/*.md`) del snapshot fijado de ECC (`affaan-m/ECC` @ `4adeee6732a12d1540f49a4d50a38ce8c97f9a53`, licencia `MIT-ECC-AFFAAN`) al catalogo canonico de Scopegrain. El snapshot se leyo como dato no confiable, sin red, sin ejecutar contenido de ECC y sin copiar payload ejecutable (frontera 560(a)).

## Resultado

| Fuente ECC | Total | Importados | Excluidos |
|---|---:|---:|---:|
| Comandos (`commands/*.md`) | 99 | 99 | 0 |
| Shims legacy (`legacy-command-shims/commands/*.md`) | 12 | 12 | 0 |
| Reglas (`rules/*/*.md`, 22 directorios) | 121 | 112 | 9 |
| **Total** | **232** | **223** | **9** |

- **Catalogo**: `resources/manifest.json` sube de `0.2.7` a `0.2.8` (730 entradas, 37 aliases; `resources/bundles/ecc-integration.json` pasa de 339 a 562 entradas). Cada comando importado declara `"modes": ["default"]`.
- **Ubicacion**: los 223 recursos importados quedan en el tier `advanced`: 111 ficheros en `resources/advanced/commands/` y 112 ficheros en `resources/advanced/rules/`. Las selecciones por defecto `minimal` y `core` no montan ninguno; `full` incluye las 730 entradas.
- **Inventario**: `docs/ecc-commands-rules-inventory.json` registra las 232 piezas con estado (`imported`/`excluded`), razon, ruta de origen, hash sha256 del fichero generado y de la fuente (`sourceSha256`), y renombrados.

## Comandos y placeholders (4f5a6e13)

- **Deteccion `{{` consciente de codigo**: `findEccPlaceholder` en `src/core/ecc-converter.mjs` ignora `{{` dentro de bloques cercados CommonMark y codigo en linea (ej. ejemplos JSX/Vue en `commands/react-review.md`), manteniendo rechazo fail-closed en frontmatter YAML y prosa.
- **Placeholders de comando**: `{SCRIPT}` sin `script:` declarado en frontmatter falla cerrado con `ECC_PLACEHOLDER_UNRESOLVED`; cuando `script:` esta declarado se preserva en el frontmatter generado para que `renderPlaceholders` (`src/core/placeholders.mjs`) resuelva `{SCRIPT}`, `$ARGUMENTS` y handoffs `__X_COMMAND_<ID>__`.
- **Colisiones y aliases nativos (565)**: las colisiones contra el catalogo vivo (incluido `orch-review` canónico y colisiones cross-kind con skills/agentes) reciben prefijo `ecc-` (o sufijo `-command` cuando el id ya empieza por `ecc-` y colisiona cross-kind, como `ecc-guide` -> `ecc-guide-command`). Ningun comando importado colisiona con los 25 aliases `command/*` nativos. En proyeccion nativa de hosts se proyectan bajo el prefijo `scopegrain-<id>` sin duplicar rutas.

## Reglas, ciclo de vida y seleccion por stack (3640160f)

- **Metadatos `rule-meta`**: cada regla importada emite cabecera YAML validada por `src/core/rule-meta.mjs`:
  - `status`: `Active` -> `active`, `In review`/`Draft` -> `proposed`, `Deprecated` -> `archived` (por defecto `active`).
  - `origin.source`: `imported`.
  - `category`: inferida del topico (`coding-style` -> `code-style`, `testing` -> `testing`, `security` -> `security`, `git-workflow` -> `git-workflow`, `patterns`/`architecture` -> `architecture`, resto -> `other`).
  - `activation.languages` / `activation.stacks`: asignada segun el directorio de origen (15 lenguajes y 6 stacks; `common/*` queda transversal sin restriccion de stack/lenguaje).
  - `activation.globs`: mapeada desde `paths` del frontmatter ECC cuando existe.
- **Seleccion opt-in por stack**: `ruleMatchesStack(meta, { stacks, languages })` en `src/core/rule-meta.mjs` mantiene activas las reglas transversales y filtra fail-closed las reglas con `activation.stacks`/`activation.languages` cuando no coincide el stack/lenguaje solicitado.
- **No proyeccion en plugin OpenCode**: `opencodeEccAdapter` (`src/hosts/opencode-ecc.mjs`) declara todas las reglas en `notProjected` (`OPENCODE_ECC_NOT_PROJECTED_REASONS.rule`), sin copiar reglas dentro de `.opencode/`.
- **Exclusiones (9 reglas)**: 9 ficheros `rules/*/security.md` (`angular`, `csharp`, `dart`, `fsharp`, `java`, `kotlin`, `react`, `swift`, `typescript`) quedan excluidos por la puerta compartida 616 (`secret-pattern-9`, ejemplos didacticos de API keys/secrets); no se dispensan sin adjudicacion explicita del owner.

## Verificacion

```text
node --test tests/ecc-converter.test.mjs tests/ecc-commands-rules-import.test.mjs
node --test tests/ecc-agents-skills-import.test.mjs tests/ecc-bundle-split.test.mjs tests/provenance-audit.test.mjs
npm run lint:core && npm run typecheck:core
node scripts/generate-docs.mjs --check && node scripts/check-doc-claims.mjs && node scripts/check-requirements.mjs
```
