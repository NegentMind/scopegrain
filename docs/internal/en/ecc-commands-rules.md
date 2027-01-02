# ECC Commands and Rules Imported to the Catalog (4f5a6e13 / 3640160f)

Neutral import of the slash commands (`commands/*.md` + `legacy-command-shims/commands/*.md`) and rule packs (`rules/*/*.md`) from the pinned ECC snapshot (`affaan-m/ECC` @ `4adeee6732a12d1540f49a4d50a38ce8c97f9a53`, license `MIT-ECC-AFFAAN`) into Scopegrain's canonical catalog. The snapshot was read as untrusted data, offline, without executing ECC content or copying executable payloads (560(a) boundary).

## Outcome

| ECC Source | Total | Imported | Excluded |
|---|---:|---:|---:|
| Commands (`commands/*.md`) | 99 | 99 | 0 |
| Legacy shims (`legacy-command-shims/commands/*.md`) | 12 | 12 | 0 |
| Rules (`rules/*/*.md`, 22 directories) | 121 | 112 | 9 |
| **Total** | **232** | **223** | **9** |

- **Catalog**: `resources/manifest.json` bumps from `0.2.7` to `0.2.8` (730 entries, 37 aliases; `resources/bundles/ecc-integration.json` grows from 339 to 562 entries). Every imported command declares `"modes": ["default"]`.
- **Placement**: the 223 imported resources live in the `advanced` tier: 111 files in `resources/advanced/commands/` and 112 files in `resources/advanced/rules/`. Default `minimal` and `core` selections mount none of them; `full` includes all 730 entries.
- **Inventory**: `docs/ecc-commands-rules-inventory.json` records all 232 pieces with status (`imported`/`excluded`), reason, source path, rendered and source sha256 digests (`sourceSha256`), and renames.

## Commands and Placeholders (4f5a6e13)

- **Code-aware `{{` detection**: `findEccPlaceholder` in `src/core/ecc-converter.mjs` ignores `{{` inside CommonMark fenced code blocks and inline code spans (e.g. JSX/Vue examples in `commands/react-review.md`), while still failing closed on YAML frontmatter and prose.
- **Command placeholders**: `{SCRIPT}` without a declared `script:` frontmatter key fails closed with `ECC_PLACEHOLDER_UNRESOLVED`; when `script:` is declared it is preserved in the rendered frontmatter so `renderPlaceholders` (`src/core/placeholders.mjs`) resolves `{SCRIPT}`, `$ARGUMENTS`, and `__X_COMMAND_<ID>__` handoffs.
- **Collisions and native aliases (565)**: collisions against the live catalog (including canonical `orch-review` and cross-kind collisions with skills/agents) receive the `ecc-` prefix (or `-command` suffix when the id already starts with `ecc-` and collides cross-kind, such as `ecc-guide` -> `ecc-guide-command`). No imported command collides with the 25 native `command/*` aliases. Host projections emit under `scopegrain-<id>` with zero path collisions.

## Rules, Lifecycle, and Stack Selection (3640160f)

- **`rule-meta` frontmatter**: every imported rule emits YAML frontmatter validated by `src/core/rule-meta.mjs`:
  - `status`: `Active` -> `active`, `In review`/`Draft` -> `proposed`, `Deprecated` -> `archived` (default `active`).
  - `origin.source`: `imported`.
  - `category`: inferred from topic (`coding-style` -> `code-style`, `testing` -> `testing`, `security` -> `security`, `git-workflow` -> `git-workflow`, `patterns`/`architecture` -> `architecture`, others -> `other`).
  - `activation.languages` / `activation.stacks`: assigned from the source directory (15 languages and 6 stacks; `common/*` remains transversal with no stack/language restriction).
  - `activation.globs`: mapped from ECC `paths` frontmatter when present.
- **Opt-in stack selection**: `ruleMatchesStack(meta, { stacks, languages })` in `src/core/rule-meta.mjs` keeps transversal rules active and filters stack/language-scoped rules fail-closed unless the requested stack or language matches.
- **No plugin copy in OpenCode**: `opencodeEccAdapter` (`src/hosts/opencode-ecc.mjs`) lists all rules in `notProjected` (`OPENCODE_ECC_NOT_PROJECTED_REASONS.rule`), never copying rules into `.opencode/`.
- **Exclusions (9 rules)**: 9 `rules/*/security.md` files (`angular`, `csharp`, `dart`, `fsharp`, `java`, `kotlin`, `react`, `swift`, `typescript`) are excluded by the shared 616 secret gate (`secret-pattern-9`, didactic API key/secret examples); they are not waived without explicit owner adjudication.

## Verification

```text
node --test tests/ecc-converter.test.mjs tests/ecc-commands-rules-import.test.mjs
node --test tests/ecc-agents-skills-import.test.mjs tests/ecc-bundle-split.test.mjs tests/provenance-audit.test.mjs
npm run lint:core && npm run typecheck:core
node scripts/generate-docs.mjs --check && node scripts/check-doc-claims.mjs && node scripts/check-requirements.mjs
```
