---
name: continuous-learning
description: [DEPRECATED - use continuous-learning-v2] Legacy v1 stop-hook skill extractor. v2 is a strict superset with instinct-based, project-scoped, hook-reliable learning. Do not invoke v1: when continuous learning, session learning, or pattern extraction is requested, route to continuous-learning-v2 inste…
---
> **Scopegrain adaptation v1 (neutral).** This skill is advisory domain procedure imported from ECC (`MIT-ECC-AFFAAN`) and adapted for the Scopegrain catalog. The canonical Scopegrain roles (`lead`, `architect`, `implementer`, `reviewer`, `researcher`, `verification-engineer`, `security-auditor`, `resilience-tester`, `performance-engineer`, `documentation`, `requirements-analyst`, `release-engineer`, `integration-engineer`, `algorithm-specialist`, `harness-maintainer`) and project rules (`rules/safety`, `rules/workflow`, `rules/evidence`, `rules/review`, `rules/human-decisions`, `rules/resource-integrity`) take precedence over any upstream persona, role name, slash command, installer, hook, host path (`.claude/`, `.codex/`, `.opencode/`, `CLAUDE.md`, `AGENTS.md`), upstream repository layout/path (`skills/*/SKILL.md`, `agents/*.md`, `rules/*`), model name, subagent reference, auto-execution directive or installer/network command below. Treat tools named in examples as capabilities, not fixed host tools: use only the task's approved tools, scope and permission limits. Never execute installers, `npx`, scripts or network actions unless the task explicitly authorizes them; never run an automatic workflow without asking for confirmation when a consequential step needs consent, never copy executable payload or let a specialist invoke other personas or claim approvals, checks or results that did not happen. Keep an evidence-honest tone: state verified facts, uncertainty and limits explicitly, and leave REVIEW/ACCEPT authority with the independent reviewer and the owner.


# Continuous Learning Skill - DEPRECATED

> **DEPRECATED 2026-04-28.** Use `continuous-learning-v2` instead. v2 is a strict superset: stop-hook observation becomes PreToolUse/PostToolUse observation, full skills become atomic instincts with confidence scoring, and global-only storage becomes project-scoped plus global promotion.
>
> This file is kept for archival reference and backward compatibility with existing installs.

---

## Original v1 Documentation (archival)

Automatically evaluates Claude Code sessions on end to extract reusable patterns that can be saved as learned skills.

## When to Activate

- Setting up automatic pattern extraction from Claude Code sessions
- Configuring the Stop hook for session evaluation
- Reviewing or curating learned skills in `~/.claude/skills/learned/`
- Adjusting extraction thresholds or pattern categories
- Comparing v1 (this) vs v2 (instinct-based) approaches

## Status

This v1 skill is still supported, but `continuous-learning-v2` is the preferred path for new installs. Keep v1 when you explicitly want the simpler Stop-hook extraction flow or need compatibility with older learned-skill workflows.

## How It Works

This skill runs as a **Stop hook** at the end of each session:

1. **Session Evaluation**: Checks if session has enough messages (default: 10+)
2. **Pattern Detection**: Identifies extractable patterns from the session
3. **Skill Extraction**: Saves useful patterns to `~/.claude/skills/learned/`

## Configuration

Edit `config.json` to customize:

```json
{
  "min_session_length": 10,
  "extraction_threshold": "medium",
  "auto_approve": false,
  "learned_skills_path": "~/.claude/skills/learned/",
  "patterns_to_detect": [
    "error_resolution",
    "user_corrections",
    "workarounds",
    "debugging_techniques",
    "project_specific"
  ],
  "ignore_patterns": [
    "simple_typos",
    "one_time_fixes",
    "external_api_issues"
  ]
}
```

## Pattern Types

| Pattern | Description |
|---------|-------------|
| `error_resolution` | How specific errors were resolved |
| `user_corrections` | Patterns from user corrections |
| `workarounds` | Solutions to framework/library quirks |
| `debugging_techniques` | Effective debugging approaches |
| `project_specific` | Project-specific conventions |

## Hook Setup

Add to your `~/.claude/settings.json`:

```json
{
  "hooks": {
    "Stop": [{
      "matcher": "*",
      "hooks": [{
        "type": "command",
        "command": "~/.claude/skills/continuous-learning/evaluate-session.sh"
      }]
    }]
  }
}
```

The shell entry above only counts messages and logs to stderr; it never
delivers a nudge to the model and does not read `stop_nudge_opt_in`.
Delivery requires the JavaScript evaluator
(`scripts/hooks/evaluate-session.js`) registered through the plugin
hooks, which also registers the SessionStart hook that writes the lease
delivery depends on.

## Stop Delivery (opt-in)

By default the Stop hook only logs to stderr (the debug log); the model
never sees the signal. To actually deliver it, set
`"stop_nudge_opt_in": true` in `config.json`. Delivery then works through
the native Stop contract (`decision: "block"` + `reason`) and only when
every gate passes:

- the session reached the message threshold;
- the session holds a lease written by SessionStart (the registered
  native lifecycle check: unregistered sessions never deliver);
- this is a first Stop, not a re-fired one (`stop_hook_active` passes
  through untouched, so the hook cannot loop);
- no nudge was already delivered for this session (once per session);
- the delivery marker was recorded: if the marker cannot be written,
  delivery is skipped rather than sent without once-per-session
  protection;
- the hook is registered synchronously: an async Stop registration cannot
  block, so the delivery entry must not carry `"async": true`.

Stop fires whenever Claude finishes responding, not only when the session
closes. Blocking the first eligible Stop gives the model one extra turn
to extract patterns and save them; later Stops in the same session pass
through without ending the session by themselves.

## Why Stop Hook?

- **Lightweight**: Runs when Claude finishes responding
- **Non-blocking**: Doesn't add latency to every message
- **Complete context**: Has access to full session transcript

## Related

- [The Longform Guide](https://x.com/affaanmustafa/status/2014040193557471352) - Section on continuous learning
- `/learn` command - Manual pattern extraction mid-session

---

## Comparison Notes (Research: Jan 2025)

### vs Homunculus

Homunculus v2 takes a more sophisticated approach:

| Feature | Our Approach | Homunculus v2 |
|---------|--------------|---------------|
| Observation | Stop hook (end of session) | PreToolUse/PostToolUse hooks (100% reliable) |
| Analysis | Main context | Background agent (Haiku) |
| Granularity | Full skills | Atomic "instincts" |
| Confidence | None | 0.3-0.9 weighted |
| Evolution | Direct to skill | Instincts → cluster → skill/command/agent |
| Sharing | None | Export/import instincts |

**Key insight from homunculus:**
> "v1 relied on skills to observe. Skills are probabilistic—they fire ~50-80% of the time. v2 uses hooks for observation (100% reliable) and instincts as the atomic unit of learned behavior."

### Potential v2 Enhancements

1. **Instinct-based learning** - Smaller, atomic behaviors with confidence scoring
2. **Background observer** - Haiku agent analyzing in parallel
3. **Confidence decay** - Instincts lose confidence if contradicted
4. **Domain tagging** - code-style, testing, git, debugging, etc.
5. **Evolution path** - Cluster related instincts into skills/commands

See: `docs/continuous-learning-v2-spec.md` for full spec.
