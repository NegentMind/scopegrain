// SPDX-License-Identifier: Apache-2.0
// Per-root verdicts for the ECC host-hidden roots (task 597).
//
// Boundary consumed from the ECC integration chain, never reopened here:
//  - 560(a): only declarative Scopegrain resources may enter; executables,
//    hooks, plugins and installers are out of the frontier, and no hidden
//    host root is ever copied wholesale.
//  - 562: Scopegrain is the only writer - no second registry and no
//    global host state.
//  - 563 §5.2: one verdict per root before a host adapter may project;
//    561-O1 orders the host waves.
//  - 558: conditioned paths are not copyable until their NOTICE row
//    exists; excluded paths never.
//
// This module holds DECISIONS ONLY: no ECC content is copied or rendered
// here and no host root is ever written. Counts come from the 556
// inventory (files, executables), the 558 license decision (conditioned,
// excluded) and are reconciled by tests/host-hidden-roots.test.mjs.

import { err } from '../core/errors.mjs';

// The three outcomes the 597 contract allows per directory.
export const HOST_HIDDEN_VERDICTS = Object.freeze({
  // Maps to a host that already has a native adapter block in
  // policy/native-adapters.json; the host adapter owns the projection.
  HOST: 'host',
  // No native adapter block today, but a registered adapter task
  // (585-598) will render it; no projection until that task lands.
  RENDERER: 'renderer',
  // No host and no registered adapter task: never projected.
  EXCLUSION: 'exclusion',
});

// One root verdict. hosts/adapters are frozen so a consumer cannot mutate
// the recorded decision; adapters are the registered ECC task numbers.
function row(root, files, verdict, {
  executables = 0, conditioned = 0, excluded = 0,
  hosts = [], adapters = [], reason,
}) {
  return Object.freeze({
    root,
    files,
    executables,
    conditioned,
    excluded,
    verdict,
    hosts: Object.freeze(hosts),
    adapters: Object.freeze(adapters),
    reason,
  });
}

// 24 roots = the 529 host-hidden files of the 556 inventory §4. Sorted by
// root; every count is reconciled against the 556/558/563 aggregates.
export const HOST_HIDDEN_ROOT_VERDICTS = Object.freeze([
  row('.adal', 1, 'exclusion', {
    reason: 'AdaL CLI setup README only. No SG host and no registered ' +
      'adapter task covers AdaL (the 597 contract calls it already ' +
      'covered, but no 585-595 contract does - recorded as an owner ' +
      'question, not silently accepted). Documentation is external ' +
      'reference under 560 §2.',
  }),
  row('.agents', 121, 'host', {
    executables: 3, conditioned: 5,
    hosts: ['codex', 'antigravity', 'copilot'], adapters: ['586', '591', '592'],
    reason: 'Shared skill root declared by codex, antigravity and copilot ' +
      'in policy/native-adapters.json. Declarative skill copies dedup ' +
      'through 564/566 (never independent entries); 3 embedded .py ' +
      'executables are out of the frontier; 5 Matt Pocock copies are ' +
      'NOTICE-blocked; marketplace.json is a host marketplace index and ' +
      'never a second registry (562).',
  }),
  row('.antigravity-plugin', 2, 'host', {
    hosts: ['antigravity'], adapters: ['592'],
    reason: 'Antigravity plugin manifest plus a PreToolUse hooks.json ' +
      '(node -e bootstrap). 592 owns the project-local proposal and the ' +
      'global plugin stays manual; hook config is never copied to a live ' +
      'path (560 §5, 604-607).',
  }),
  row('.claude', 13, 'host', {
    executables: 1, hosts: ['claude'], adapters: ['585'],
    reason: 'Claude host surface: 3 commands, 2 rules and metadata JSON ' +
      'belong to the claude adapter (585) or governed merges (607); the ' +
      'single workflow .js is executable and excluded.',
  }),
  row('.claude-plugin', 4, 'host', {
    hosts: ['claude'], adapters: ['585'],
    reason: 'Claude plugin and marketplace manifests. 585 renders plugin ' +
      'equivalence through native fragments and policy keeps ' +
      'installPlugins false - never a second plugin registry (562).',
  }),
  row('.codebuddy', 6, 'renderer', {
    executables: 4, adapters: ['594'],
    reason: 'No SG host today; 594 creates the minimal-profile CodeBuddy ' +
      'adapter. The 4 install/uninstall executables are never run ' +
      '(560 §5).',
  }),
  row('.codex', 8, 'host', {
    hosts: ['codex'], adapters: ['586'],
    reason: 'Codex host surface: AGENTS.md context, 3 agent TOMLs and the ' +
      'config TOMLs are owned by 586. yolo.config.toml lowers policy ' +
      '(approval never, workspace-write, live web search) and is never ' +
      'copied (T5, 607).',
  }),
  row('.codex-plugin', 2, 'host', {
    hosts: ['codex'], adapters: ['586'],
    reason: 'Codex plugin manifest; 586 owns the native marketplace plugin ' +
      'and no second registry is created (562).',
  }),
  row('.cursor', 73, 'host', {
    executables: 16, hosts: ['cursor'], adapters: ['589'],
    reason: 'Cursor host surface: 39 rules and 17 skills dedup through ' +
      '564/566; the 16 hook .js executables and hooks.json are out of the ' +
      'frontier (560 §5, 604-607); 589 owns the adapter (experimental).',
  }),
  row('.gemini', 1, 'host', {
    hosts: ['gemini-cli'], adapters: ['590'],
    reason: 'GEMINI.md context for gemini-cli (native adapter block ' +
      'exists, experimental). 590 owns the ECC projection.',
  }),
  row('.github', 35, 'host', {
    excluded: 1, hosts: ['copilot'], adapters: ['591'],
    reason: 'Copilot host surface: copilot-instructions, 5 prompt files ' +
      'and issue/PR moderation docs. The 15 CI workflows and the ' +
      'community/policy files are runtime, never imported (560 §5); the ' +
      'SLSA workflow is license-excluded (558).',
  }),
  row('.grok-plugin', 3, 'exclusion', {
    reason: 'Grok Build plugin and marketplace manifests plus a README ' +
      'describing a global ~/.grok install-state. No SG host and no ' +
      'adapter task; second registry and global writes are forbidden ' +
      '(562).',
  }),
  row('.hermes', 1, 'renderer', {
    adapters: ['595'],
    reason: 'Hermes setup README. hermes is a provisional KNOWN_HOSTS ' +
      'entry without a native adapter block; 595 owns the setup guide and ' +
      '~/.hermes is never written (policy, 560 §3.4).',
  }),
  row('.kimi', 1, 'renderer', {
    adapters: ['593'],
    reason: 'Kimi Code README. No SG host today; 593 creates the ' +
      'project-local .kimi-code adapter and never touches the global ' +
      'config.toml.',
  }),
  row('.kiro', 155, 'exclusion', {
    executables: 3, conditioned: 3,
    reason: 'Kiro (AWS) is not in the 17-host contract (561) and no ' +
      '585-595 task covers it. The 152 declarative files are copy/dedup ' +
      'inputs (43 skills, 33 agent MD, 22 steering; 565 measures .kiro as ' +
      'a copy root), 33 agent JSON are host descriptors, 13 hooks plus 2 ' +
      'scripts, install.sh and settings are runtime/installer writing ' +
      'global Kiro dirs (excluded), 3 Supabase copies are NOTICE-blocked ' +
      'and 4 docs are external. No projection until a new adapter task ' +
      'exists.',
  }),
  row('.openclaw', 1, 'renderer', {
    adapters: ['595'],
    reason: 'OpenClaw README. No SG host today; 595 emits a managed-home ' +
      'proposal only and never writes a global root.',
  }),
  row('.opencode', 85, 'host', {
    executables: 16, hosts: ['opencode'], adapters: ['588'],
    reason: 'OpenCode host surface (supported tier): 35 commands, 26 ' +
      'prompts and the INSTRUCTIONS context dedup through 564/566; the 16 ' +
      'tools/plugin TS files are executable and excluded (560 §5); ' +
      'opencode.json and the package manifests are host config/read ' +
      'surfaces (607, 671). 588 owns the adapter.',
  }),
  row('.pi', 4, 'exclusion', {
    executables: 3,
    reason: 'Pi extension runtime: hook-runtime.js, index.ts and ' +
      'input-args.js are executable and out of the frontier (560 §5.3). ' +
      'The README is external; 596 covers pi/core resource copies, not ' +
      '.pi extensions, and no SG host named pi exists.',
  }),
  row('.pr', 4, 'exclusion', {
    reason: 'PR security-evidence documents - external reference (560 §2), ' +
      'not a host surface and not payload; no adapter exists or is needed.',
  }),
  row('.qoder-plugin', 2, 'renderer', {
    adapters: ['587'],
    reason: 'Qoder plugin manifest and README. No SG host today; 587 ' +
      'rendered a native Qoder plugin proposal, retired in ADR 0013 ' +
      'phase 2 (no renderer remains). Classification/fixture kept for ' +
      'historical census reconciliation; never a second registry.',
  }),
  row('.qwen', 1, 'renderer', {
    adapters: ['593'],
    reason: 'Qwen instruction file. No SG host today; 593 creates the ' +
      'project-local Qwen adapter.',
  }),
  row('.trae', 4, 'exclusion', {
    executables: 2,
    reason: 'Trae setup READMEs plus install/uninstall shell that writes ' +
      '.trae-cn (project or global). The installer runtime is never ' +
      'executed (560 §5) and no SG host or adapter task exists - reasoned ' +
      'exclusion (563 §5.2).',
  }),
  row('.vscode', 1, 'host', {
    hosts: ['copilot'], adapters: ['591'],
    reason: 'Editor settings consumed by the Copilot adapter task (591): ' +
      'chat.promptFiles plus copilot instruction file references. Settings ' +
      'merges are governed by 607 and never copied raw.',
  }),
  row('.zed', 1, 'renderer', {
    adapters: ['590'],
    reason: 'Zed agent tool-permission settings (host policy, T5) - never ' +
      'copied. 590 owns the minimal-profile zed adapter (provisional: no ' +
      'verified project-level skill/command/agent/hook/MCP format); the ' +
      'settings file is never written, so this root stays a renderer root.',
  }),
]);

// Verdict for one root, or null when the root is not in the 556 census.
export function hostHiddenVerdict(root) {
  return HOST_HIDDEN_ROOT_VERDICTS.find((v) => v.root === root) ?? null;
}

// Aggregates over the verdict table (or an explicit slice of it).
export function hostHiddenTotals(entries = HOST_HIDDEN_ROOT_VERDICTS) {
  const byVerdict = {};
  let files = 0;
  let executables = 0;
  let conditioned = 0;
  let excluded = 0;
  for (const entry of entries) {
    files += entry.files;
    executables += entry.executables;
    conditioned += entry.conditioned;
    excluded += entry.excluded;
    byVerdict[entry.verdict] = (byVerdict[entry.verdict] ?? 0) + 1;
  }
  return Object.freeze({
    roots: entries.length,
    files,
    executables,
    conditioned,
    excluded,
    byVerdict: Object.freeze(byVerdict),
  });
}

// Directory-to-directory reconciliation (597 acceptance): every root of a
// measured census must have exactly one verdict and the same file count;
// nothing may be orphaned on either side. The census is supplied by the
// caller (the test carries the 556 numbers) so this check is never
// vacuous against the table itself.
export function reconcileHostHiddenRoots(census) {
  if (!Array.isArray(census)) {
    throw err('INVALID_VALUE',
      'census must be an array of { root, files } entries');
  }
  const declared = new Map(
    HOST_HIDDEN_ROOT_VERDICTS.map((v) => [v.root, v.files]));
  const measured = new Map();
  const duplicates = [];
  const mismatched = [];
  for (const entry of census) {
    if (entry === null || typeof entry !== 'object'
        || typeof entry.root !== 'string' || entry.root === ''
        || !Number.isInteger(entry.files) || entry.files < 0) {
      throw err('INVALID_VALUE',
        'census entry must be { root: non-empty string, files: int >= 0 }');
    }
    if (measured.has(entry.root)) {
      duplicates.push(entry.root);
      continue;
    }
    measured.set(entry.root, entry.files);
    const expected = declared.get(entry.root);
    if (expected !== undefined && expected !== entry.files) {
      mismatched.push({
        root: entry.root, declared: expected, measured: entry.files,
      });
    }
  }
  const byRoot = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const missing = [...declared.keys()].filter((r) => !measured.has(r))
    .sort(byRoot);
  const extras = [...measured.keys()].filter((r) => !declared.has(r))
    .sort(byRoot);
  duplicates.sort(byRoot);
  mismatched.sort((a, b) => byRoot(a.root, b.root));
  return Object.freeze({
    ok: missing.length === 0 && extras.length === 0
      && mismatched.length === 0 && duplicates.length === 0,
    declaredRoots: declared.size,
    measuredRoots: measured.size,
    missing,
    extras,
    mismatched,
    duplicates,
  });
}
