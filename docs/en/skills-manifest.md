<!-- translated-from: docs/skills-manifest.md @ 2026-12-28 -->
# Multi-root skills manifest

The CLI `skills` family discovers the skills available under project roots,
user-global roots and explicitly declared custom roots, and exposes them as a
deterministic read-only manifest. The core never executes or imports skills,
never reads support files other than `SKILL.md`, and never calls models. By
the current scope decision the manifest only lists, filters and searches:
there is no automatic suggestion or task skill assignment; selection remains
explicit to the agent or operator.

## Roots and precedence

The built-in project roots are `.opencode/skills`, `.agents/skills`,
`.github/skills`, `.claude/skills`, `.devin/skills`, `.cursor/skills`,
`.cline/skills`, `.roo/skills`, `.kilo/skills`, `.gemini/skills`,
`.windsurf/skills` and `.agent/skills`. The built-in global roots are
`~/.config/opencode/skills`, `~/.agents/skills`, `~/.claude/skills`,
`~/.codex/skills` and `~/.hermes/skills`.

Custom roots are declared in two dedicated files:

- project: `<configDir>/skills-roots.json` (default
  `.scopegrain/skills-roots.json`);
- user: `~/.config/scopegrain/skills-roots.json` (or the sibling of
  `SCOPEGRAIN_USER_CONFIG`, or `$XDG_CONFIG_HOME/scopegrain/skills-roots.json`).

The schema is closed (`schemaVersion: 1`); each `roots` entry accepts `id`,
`path`, `scope` (`project`, `global` or `custom`), `enabled` and `priority`
(integer from 0 to 1000). Category, tag and trigger overrides live in the same
file under `overrides`.

```json
{
  "schemaVersion": 1,
  "roots": [
    { "id": "team-skills", "path": "shared/skills", "scope": "project", "priority": 950 },
    { "id": "extra", "path": "~/extra-skills", "scope": "custom", "enabled": true }
  ],
  "overrides": {
    "some-skill": { "categories": ["testing"], "tags": ["local"] }
  }
}
```

Relative paths are valid only in the project file and must stay contained in
the project. Absolute or `~/` paths are explicit and read-only; they are
never accepted with `scope: "project"`. Default precedence is: built-in
project roots, declared project roots, declared user roots and built-in global
roots. A higher `priority` wins; ties keep the source rank and declaration
order. The first valid entry for an `id` wins and the others stay visible with
status `shadowed` and `shadowedBy`, never hidden. Duplicate roots are marked
`duplicate`, and symlinks or junctions escaping the authorized root are
rejected with a root warning.

## Categories

The taxonomy is fixed: `architecture`, `backend`, `code-quality`, `data`,
`design`, `devops`, `documentation`, `frontend`, `general`, `integration`,
`memory`, `planning`, `product`, `research`, `security`, `testing` and
`workflow`. Each skill category is resolved with this priority: `SKILL.md`
frontmatter, then an explicit user or project override, then deterministic
lexical inference over id, name, description, tags and triggers. Every
category keeps its source (`frontmatter`, `override` or `inferred`) and a
confidence between 0 and 1. Tags and triggers follow the same priority; an
empty frontmatter list does not block the override.

## Derived index and status

`scopegrain skills index --project PATH` builds and prints the manifest as a
preview; only `--apply` writes the derived index under
`<paths.state>/skills-index.json`. The index is a regenerable cache, not the
source of truth: it contains no timestamps and its SHA-256 `fingerprint` is
reproducible while roots and files stay unchanged. A second application with
no changes does not rewrite the file.

`scopegrain skills status --project PATH` scans the live roots and compares
their manifest with the stored index. It reports `indexState` (`missing`,
`fresh` or `stale`), the recommended command and the drift: added, removed or
changed entries (including `sha256`), plus added, removed or changed roots. A
corrupt index fails with `SKILLS_INDEX_MALFORMED` in `status`, but `list`,
`show` and `search` keep working because they compute over live roots and
never write. Queries never write the index either.

## CLI and MCP surface

```text
scopegrain skills index --project PATH [--config REL] [--apply]
scopegrain skills status --project PATH [--config REL]
scopegrain skills list --project PATH [--root ID] [--category C] [--scope project|global|custom] [--status all|ok|shadowed|invalid] [--tag TAG] [--query Q] [--limit N]
scopegrain skills show --project PATH ID
scopegrain skills search --project PATH --query Q [--root ID] [--category C] [--scope project|global|custom] [--status all|ok|shadowed|invalid] [--tag TAG] [--limit N]
```

`list` returns every entry by default, including shadowed and invalid ones;
`--status ok` asks for active entries only. `search` requires `--query` and
ranks by deterministic matches over id, name, description, tags, triggers and
categories. `show` returns the primary entry, its root and the shadows with
the same `id`. Every query includes the live `fingerprint` and the root and
category metadata.

The MCP server exposes the same read surface through
`scopegrain_skills_status`, `scopegrain_skills_list`,
`scopegrain_skills_show` and `scopegrain_skills_search`. All four tools are
`READ_ONLY` (`readOnlyHint: true`, `openWorldHint: false`,
`destructiveHint: false`, `idempotentHint: true`), accept only declared
arguments and mark the payload as untrusted (`trust: "untrusted"`,
`source: "skills-manifest"`) because descriptions and metadata come from
third-party files.

## Security and limits

The manifest never executes or imports skill content. Only `SKILL.md` is read,
under the current document limit; support files, `.env` and credentials are
never opened. Built-in project roots must resolve inside the real project;
absolute or `~/` roots are read-only and explicit; over-broad roots (the
filesystem root or the whole home directory) are rejected. Each root has an
entry cap and the manifest has a global cap
(`policy/operation-limits.json`), with visible warnings when reached.
Frontmatter is parsed with a bounded YAML subset and fails closed only when a
present block is malformed; an invalid skill is preserved with
`status: "invalid"` and `issues` for diagnosis.
