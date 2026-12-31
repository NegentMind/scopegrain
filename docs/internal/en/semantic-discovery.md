<!-- translated-from: docs/internal/semantic-discovery.md @ 2026-12-30 -->
# Bounded semantic investigation

> English translation. The canonical Spanish document is
> [`../semantic-discovery.md`](../semantic-discovery.md); the Spanish text prevails if they diverge.

`src/discovery/semantic.mjs` extends manifest discovery with a
read-only semantic layer. It does not write, does not execute, does
not use the network and does not modify the project. Every detection
comes from permitted evidence; the undetermined is reported as
explicit unknown and stacks, frameworks or commands are never
invented.

## API

```text
investigateProject(projectRoot, {config?})   -> typed investigation
suggestAnswers(investigation)                -> init proposals
diffInvestigation(config, investigation)     -> stale decisions
buildResearchRecord(investigation, {timestamp?})
                                             -> {record, suggestedPath}
validateResearchRecord(record)               -> record or RESEARCH_INVALID_RECORD
```

Command distinction: `inspect` is the bounded manifest snapshot that
`init` persists as `discovery.json` (stacks, proposed commands,
fingerprint, warnings) plus the persisted project summary
(`projectSummary`, below); `inspect --save` previews its re-pin and
`--apply` writes it. `investigate` runs this full semantic layer —
topology, platforms, tests, hosts, i18n — and also prints the
`suggestAnswers` proposals; `--save` persists the research record.
`init --defaults` consumes `suggestAnswers` as its
non-interactive answer source.

### investigateProject

Composes `inspectProject` (it does not reimplement it) and adds
signals:

- **Topology:** `monorepo` (`workspaces` fields, turbo/nx/lerna/
  pnpm-workspace/rush, Cargo `[workspace]`, `settings.gradle`, or
  manifests in two or more directories), `single-package`,
  `unstructured` (layout without manifest) or `empty`.
- **Extra stacks** (`detectedBy:'semantic'`): `dart`/`flutter`
  (pubspec.yaml), `gradle`, `swift`, `python` via requirements.txt/
  setup.py. `inspectProject`'s keep `detectedBy:'manifest'`.
- **Platforms:** `mobile` (android/, ios/), `desktop` (src-tauri/,
  tauri.conf.json, electron-builder, electron/tauri dependencies),
  `web` (web configs and dependencies), `cli` (package.json bin,
  Cargo `[[bin]]`, src/main.rs with rust stack).
- **Tests:** frameworks by permitted configuration (vitest, jest,
  playwright, cypress, karma, mocha, pytest, phpunit, cargo-nextest) or
  by declared dependencies; `cargo-test`, `dotnet-test`, `xunit`,
  `nunit`, `mstest`, `flutter_test`, `go-test` per manifest.
- **Per-member probes:** test-framework and CI probes run once per
  `memberRoots` entry discovered from manifests (at most 8 roots, without
  walking the tree), so monorepos do not emit false
  `INVESTIGATION_NO_TEST_FRAMEWORK`/`..._NO_CI` findings.
- **Docs:** instruction files (AGENTS.md, CLAUDE.md, README variants)
  by existence and docs/ or doc/ directories.
- **CI:** `.github/workflows` listed only by `*.yml`/`*.yaml` names
  (<=64 entries, no content); other providers by existence (GitLab,
  Azure, Jenkins, Travis, CircleCI, Bitbucket, Woodpecker).
- **Hosts:** existence signals (.claude/, .codex/, .opencode/,
  .devin/, .antigravity/, .agents/, .agent/, opencode.json, CLAUDE.md,
  AGENTS.md, GEMINI.md). A
  directory signal never lists its content.
- **i18n:** locales/i18n/l10n directories, i18next.config.* and
  internationalization dependencies.

With `{config}` it additionally probes the existence of the fourteen
declared paths (`harness.artifactDirs`: the seven originals, the six
f2-folders workspace paths and scratch, with their read-time defaults); the config is
never mutated nor are limits weakened. Options are closed objects:
unknown keys produce `INVESTIGATION_INVALID_OPTIONS` and a non-object
config `INVESTIGATION_INVALID_CONFIG`.

### suggestAnswers

Each proposal is `{value, confidence:'detected'|'default', evidence:[]}`:

| Field | Detected basis | Fallback |
| --- | --- | --- |
| `name` | root manifest `name` | directory basename (`default`) |
| `hosts` | existing host signals | `[]` + `unanswered` |
| `paths` (7) | — | `policy/onboarding-defaults.json` proposals (`default`) |
| `verification` | commands already proposed by inspectProject, `approved:false` | `manual` + `[]` |
| `versioning` | — | the eight categories at `false` |

Only hosts with a detected signal are suggested and only commands that
`inspectProject` already extracted from manifest-declared scripts.
`unanswered` lists fields without a detected basis (today only
`hosts`).

### diffInvestigation

Pure, read-only comparison between a persisted config and a fresh
investigation. The config is cloned before validating it (frozen
inputs are not mutated). It reports:

- expected vs current `fingerprint`; `manifests.added/removed/retained`
  and `lockfiles.added/removed` by stored evidence.
- `contentIndeterminate:true` when the manifest set is identical but
  the fingerprint differs: the stored evidence cannot name the file
  that changed (honest, it does not guess).
- `stacks`, `commands` (persisted vs proposed) and `hosts.newSignals`
  (host signals not configured).
- `staleDecisions`: persisted decisions potentially obsolete.

### Investigation record

`buildResearchRecord` returns `{record, suggestedPath}` where
`suggestedPath` is the `semantic-<fingerprint16>.json` segment to be
saved under `paths.research`. The record is plain JSON:

```json
{
  "schemaVersion": 1,
  "fingerprint": "<sha256>",
  "stacks": [],
  "topology": {},
  "evidence": [],
  "suggestions": {},
  "unknowns": [],
  "timestamp": "<optional, only if the caller provides it>"
}
```

Without `timestamp` the output is deterministic. Writing the file does
not belong to this layer. `validateResearchRecord` enforces the closed
shape (exact keys, sha256 fingerprint, topology/evidence enums,
well-formed proposals) and throws `RESEARCH_INVALID_RECORD`.

### Persisted project summary (`projectSummary`)

`inspectProject` adds an additive `projectSummary` section to the
discovery record (`schemaVersion` stays 1: an old `discovery.json`
without the section keeps loading). `scopegrain context` carries it as a
bounded `discovery` section; an old document degrades to
`available:false` with an explicit reason, never breaking the packet.

```json
{
  "schemaVersion": 1,
  "goal": { "text": "...", "source": "README.md", "confidence": "declared" },
  "languages": [
    { "name": "javascript", "files": 372, "loc": 100034, "main": true }
  ],
  "mainLanguage": "javascript",
  "languageSource": "structure-index",
  "modules": {
    "areas": [{ "path": "src", "files": 121, "role": "code" }],
    "sections": [{ "path": "src/core", "files": 80, "role": "code" }],
    "areasOmitted": 0,
    "sectionsOmitted": 0,
    "truncated": false
  },
  "truncated": false,
  "partialDepth": false,
  "warnings": []
}
```

- **Languages:** each detected language carries `files` and `loc` (code
  lines) and exactly ONE entry carries `main:true`: the greatest `loc`;
  ties go to the name in code-unit alphabetical order (deterministic,
  locale-independent). `languageSource` declares the origin:
  `structure-index` when the caller supplies the persisted structural
  index, `bounded-walk` when the same bounded index walk is reused at the
  `discoveryScan` limits.
- **Goal:** `goal` is the first declared text line of the source list
  (README.md, PRODUCT.md, AGENTS.md, CLAUDE.md and
  `<configDir>/instructions.md` when the config path is known), with the
  originating `source` and `confidence`: `declared` for a sentence,
  `derived` when only a title exists. Without readable text it is `null`;
  it is never invented.
- **Modules:** `areas` (first level) and `sections` (second level, e.g.
  `src/core`) with file counts and a derived `role` (`code`, `docs`,
  `tests`, `data` from path segments and dominant language). Bounded lists
  (24 areas / 40 sections) with `areasOmitted`/`sectionsOmitted`.
- **Truncation:** when the walk exhausts the entry budget or depth,
  `truncated`/`partialDepth` are declared and `SCAN_TRUNCATED`/
  `SCAN_PARTIAL_DEPTH` are appended to the discovery warnings; only when
  the underlying scan declared it, never assumed.

Persistence: `init` seeds the section into `discovery.json`;
`inspect --project . --save` previews the re-pin and `--save --apply`
writes `discovery.json` and the config `discovery` block (the same
surgical path as `init --repin`). Reading is tolerant: unknown or
malformed sections are dropped and lists are capped.

## Extended limits relative to inspectProject

`inspectProject`, this layer's probes and the structural index
(`scanStructure`) honor the project-root `.gitignore`: ignored paths
(for example a local simulation directory) stay out of manifests,
evidence, proposed commands, the project summary, the fingerprint and
the index, and a change in them does not move the fingerprint. Scope is
bounded and deterministic: only the root `.gitignore` is read (never
nested files, `.git/info/exclude` or global excludes), git is never
executed, symlinks are never followed, and a missing, unreadable,
oversized or invalid file degrades to the walk's static exclusions.
Comments, blank lines, `!` negation (last matching rule wins),
directory-only patterns, `/` anchoring and `*`, `?`, `[...]`, `**`
globs are supported. An ignored directory also hides its descendants
(nested probes check ancestors), and each pattern has a length and
wildcard cap so pathological regexes are never compiled. A stale
persisted structure index may keep showing ignored content until
`structure refresh --apply` runs.

There is no second tree traversal. The new work is:

- ~90 fixed `lstat` probes (existence; a link counts as absent),
- at most one bounded listing of `.github/workflows` (64 names),
- bounded rereads (<=128 KiB) of permitted manifest names already
  discovered by the scanner or by the probe list.

Read contents are limited to package.json, Cargo.toml, pyproject.toml,
pubspec.yaml and *.csproj. Because reads are allowlist-based and not
denylist-based, `.env*`, `*.pem`, `*.key`, `credentials*`, `.npmrc`,
`.ssh/*` and the like are unreachable. Host directories are detected
by existence; their content is never listed.

## Errors

`INVESTIGATION_INVALID_OPTIONS`, `INVESTIGATION_INVALID_CONFIG`,
`INVESTIGATION_INVALID_INPUT` (malformed arguments in pure functions),
`RESEARCH_INVALID_RECORD`. Root/project errors (`INVALID_PROJECT`,
`PROJECT_NOT_FOUND`, `SYMLINK_REJECTED`, ...) propagate unwrapped from
`resolveProjectRoot`/`inspectProject`.

## What it does not do

It does not claim to understand the project: it remains signal
detection. It does not write the record, does not fill `answers.json`
or run `init`, does not approve commands (all `approved:false`), does
not choose methodology or language, and does not replace owner
confirmation. Proposals are starting points for the owner to confirm
only.
