<!-- translated-from: docs/internal/ecc-agents-skills.md @ 2027-01-01 -->
# ECC agents and skills imported into the catalog (f5-agents-skills)

Neutral import of the agents and skills from the pinned ECC snapshot
(`affaan-m/ECC` @ `4adeee6732a12d1540f49a4d50a38ce8c97f9a53`, license
`MIT-ECC-AFFAAN`) into Scopegrain's canonical catalog. The snapshot was read
as untrusted data, with no network, without executing any ECC content and
without copying executable payload (560(a) boundary).

## Result

| ECC source | Total | Imported | Excluded |
|---|---:|---:|---:|
| Agents | 72 | 67 | 5 |
| Skills | 328 | 272 | 56 |
| **Total** | **400** | **339** | **61** |

- **Catalog**: `resources/manifest.json` rises from `0.1.33` to `0.2.0`
  (507 entries, 37 aliases; tiers `core` 109 / `advanced` 394 /
  `experimental` 4); the later personalization (`f5-personalize`) raises the
  content version to `0.2.1` without changing entries or tiers. Kinds: 82
  agents, 316 skills, 26 rules, 21 commands, 42 references, 14 prompts, 5
  profiles, 1 mcp.
- **Location**: the 339 imported resources live in the `advanced` tier: 67
  files under `resources/advanced/agents/` and 272 directories under
  `resources/advanced/skills/` (339 `SKILL.md` + 130 declarative support
  files = 471 files). The `advanced` tier keeps the default `minimal`/`core`
  selections unchanged; `full` includes all 507 entries.
- **Namespace (565)**: the only id collision with the live catalog is
  `architect`, imported as `ecc-architect`; every other piece keeps its id.
  The 17 cross-domain ECC collisions are against ECC commands, which are not
  part of this import.
- **Inventory**: `docs/ecc-agents-skills-inventory.json` records all 400
  pieces with status (`imported`/`excluded`), reason, source path, current
  main-file sha256 and snapshot source hash (`sourceSha256`; the current hash
  reflects the `f5-personalize` adaptation when it applies), support files
  and omissions. Personalization decisions live in
  `docs/ecc-agents-skills-personalization.json` and
  [ecc-personalize.md](ecc-personalize.md). The
  `tests/ecc-agents-skills-import.test.mjs` suite reconciles inventory,
  manifest, hashes, declarative boundary, secret gate, selection and hosts.

## Exclusions and their reason

| Reason | Agents | Skills | Detail |
|---|---:|---:|---|
| `secret-gate` | 2 | 20 | Shared 616 gate (`src/core/secret-patterns.mjs`); reports only `secret-pattern-N` tag and path, never the value. |
| `placeholder` | 2 | 24 | Content with unresolved `{{` (`ECC_PLACEHOLDER_UNRESOLVED`). |
| `conditioned-NOTICE` | 1 | 11 | 558 `incluida-condicionada-NOTICE` list without a NOTICE row (groups `supabase`, `vercel`, `matt-pocock`, `evos`); they do not enter until adjudication. |
| `excluded-license` | 0 | 1 | `skills/osint-investigation/SKILL.md` in the closed 558 `excluida` list. |

Imported pieces use the converter's rendered representation
(`src/core/ecc-converter.mjs`): `name`/`description` frontmatter, prompt
defense baseline and declarative body. Skill support files are preserved byte
for byte with verified hashes; two skills with supports containing unresolved
placeholders skip those supports (17 total) and the omission is listed in the
inventory (`supportSkipped`).

## Neutrality and availability

- The import is **neutral**: it embeds no owner preferences and no personal
  profiles. Per-project personalization lives in `config.personal` and the
  governed project policy (task `f4-task-system`); content adaptation and
  per-task selection belong to `f5-personalize` and `f5-selection`.
- The 339 resources are available per host through the native proposals
  (thin bridges) for every host projecting agents and skills; the suite
  verifies proposals for all 67 agents and 272 skills on `claude`, `codex`,
  `opencode` and `devin`.
- Imported content is in English (ECC's source language). The viewer list
  falls back to the canonical English description when no ES mirror exists,
  and the document panel shows the canonical-text notice whenever `locale=es`
  serves English; `viewer/src/lib/catalogEs.test.ts` exempts from the mirror
  requirement only the entries declared as imported in the inventory.

## Packs and validation

Packaging reuses the existing machinery without code changes:

- `planEccPacks`/`packEccSnapshot` (`src/core/distribution.mjs`) cut the
  snapshot per domain under the current 256-file / 16 MiB cap.
- In a disposable project with `core` selection (so imported entries do not
  collide with the pack itself), the real smoke against the pinned snapshot
  produced **7 packs** (561 entries, 693 files, 30 pieces excluded by the
  secret gate; `ecc-agent` 67/67, `ecc-skill` 178/256, `ecc-skill-2` 94/148,
  plus `ecc-command`, `ecc-prompt`, `ecc-reference`, `ecc-rule`).
- All 7 `bundle.json` documents passed `validateBundle`; installing and
  mounting the `ecc-agent`, `ecc-skill` and `ecc-skill-2` packs with
  `installBundle`/`mountBundle` mounted **339 entries** (67 agents + 272
  skills), with no collisions and auditable provenance/pin.
- Portable pack/mount coverage lives in
  `tests/ecc-bundle-packs.test.mjs` and `tests/ecc-mount-catalog.test.mjs`
  (synthetic fixtures; they do not depend on the local ECC checkout).
- Any later re-pin follows the
  [ECC re-pin/sync policy and procedure](ecc-resync-policy.md): SHA-to-SHA
  diff, changed-only audit, converter, pack bump with rollback and
  CHANGELOG, with no remote auto-update.

## Declared limits

- Support files (130) live in the installation catalog under the skill
  folder and travel in packs; `catalogFiles` workspace projection copies one
  main file per entry (`SKILL.md`), not support files. This is the same
  boundary the catalog already had before this task.
- The 30 pieces excluded by the secret gate are likely documentation false
  positives, but 616 doctrine forbids waiving them without explicit owner
  adjudication; they are listed by tag and path.
- The import does not re-pin or copy the snapshot into the repository: the
  live source is the local SHA-pinned checkout; imported bytes are verified
  by sha256 in the inventory and in the suite.
- `renderNativeAdapters` receives the full catalog even when the project
  declares a preset (`minimal`/`core`): native proposals therefore also
  include `advanced` entries not mounted in the snapshot. This is the
  declared boundary of task 750; activating a proposal outside the snapshot
  fails closed. Per-task selection (including proposal/snapshot coherence)
  is revisited in `f5-selection`.

## Verification

```text
node --test tests/ecc-agents-skills-import.test.mjs
node --test tests/ecc-bundle-packs.test.mjs tests/ecc-mount-catalog.test.mjs
node --test tests/catalog-contract.test.mjs tests/resource-format.test.mjs \
  tests/i18n-parity.test.mjs tests/docs-cli-drift.test.mjs
node scripts/generate-docs.mjs --check
```
