// SPDX-License-Identifier: Apache-2.0
// Read-only health check: validates config, paths, generated file CONTENTS,
// installed templates, discovery freshness and warnings. Executes nothing
// and never asserts that a host or service is installed.
import { isUtf8 } from 'node:buffer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  decodeUtf8Strict, lstatOrNull, readDirBounded, readFileLimited,
} from './fsx.mjs';
import {
  configRel, isInside, portableKey, resolveInside, resolveOperationalState,
  toCanonicalRelative,
} from './paths.mjs';
import { secretPatternTag } from './secret-patterns.mjs';
import { ALL_PATH_KEYS, PATH_KEYS_OPTIONAL, configDirOf } from './config.mjs';
import { inspectProject } from '../discovery/inspect.mjs';
import { diffInvestigation, investigateProject } from '../discovery/semantic.mjs';
import { buildInitPlan, INSTALL_ROOT, resolveConfigSelection } from './bootstrap.mjs';
import {
  catalogFiles, loadCatalog, loadWorkspaceCatalog,
  getResource, validateProfile, resolveCatalogEntry,
} from './catalog.mjs';
import { lintRules } from './rule-meta.mjs';
import { GATE_COVERAGE_DEFAULT, loadJournalPolicy, loadLimits } from './policy.mjs';
import { validateWorkspace, workspaceFileRel } from './workspaces.mjs';
import { checkDocsCliDrift } from './docs-cli-drift.mjs';
import { failureSignatures } from './error-signature.mjs';
import { readWorklog } from './worklog.mjs';
import { verifyGateDecisions } from './gate-decisions.mjs';
import { validateSessionShape } from './sessions.mjs';
import { validateVerifyStore, verifyStoreRel } from './verify-commands.mjs';
import { inspectVerifyRunBinding } from './verify-runs.mjs';
import {
  OUTBOX_DEFAULT_MAX_AGE_DAYS, inspectStructureStatus, outboxAgeExceeded,
  outboxWarningThreshold,
} from './context-packet.mjs';
import { taskDocMatches } from './taskdoc.mjs';
import { validateVerification, validateReview } from './evidence.mjs';
import { inspectIntegrityKeyAcl } from './integrity/checkpoints.mjs';
import { inspectReviewIndependence } from './review-independence.mjs';
import { validateTaskShape } from './tasks.mjs';
import { gitHooksDir } from './hooks.mjs';
import { detectHostClis } from './host-cli.mjs';
import { inspectOpencodeGate } from './host-gates.mjs';
import { prepareActivation } from '../hosts/activation.mjs';
import { loadNativeVariants } from '../hosts/native.mjs';
import {
  MANAGED_BEGIN, MANAGED_END,
  hasManagedSection, managedBody, managedEquals,
} from './managed-section.mjs';
import { loadUserConfig } from './user-config.mjs';
import { getConstitution } from './constitution.mjs';
import {
  loadMounted, loadProvenance, readDistJournal,
  verifyBundleProvenanceAnchor,
} from './distribution.mjs';

const MAX_LIST = 100000;
const WORKLOG_NAMES = ['lessons', 'outcomes', 'progress', 'goals',
  'activity'];

// Repair guidance attached to every failing check as `fix`: the exact
// command or action an agent can propose to the owner. Doctor stays
// read-only — it names repairs, it never runs them.
const CHECK_FIX = {
  'domain-packages': 'keep domain logic inside the package index and leave the legacy .mjs file as a pure re-export shim',
  'catalog': 'install-level corruption: reinstall the harness '
    + '(`npm install -g <installRoot>`) or restore the named resource '
    + 'from a clean source checkout',
  'workspace-catalog': 'refresh the pinned snapshot: '
    + '`scopegrain update --project . --reconcile --apply`',
  'upgrade': 'review the snapshot diff, then re-pin: '
    + '`scopegrain update --project . --apply`',
  'templates': 'missing install template: reinstall the harness '
    + '(`npm install -g <installRoot>`)',
  'generated': 'review the divergence, then '
    + '`scopegrain update --project . --apply` (managed sections refresh '
    + 'in place; --reconcile rewrites reconcilable conflicts, the rest '
    + 'merge manually)',
  'workspace-enrollment': 'inspect the named file; re-enroll with '
    + '`scopegrain workspace init --project . --apply` or restore it '
    + 'from `scopegrain backup` output',
  'runtime': 'run scopegrain with Node.js >=22',
  'policy': 'corrupt install policy: reinstall the harness '
    + '(`npm install -g <installRoot>`)',
  'journal-internals': 'inspect the named outbox entries; quarantine or '
    + 'repair the malformed JSON manually',
  'structure-index': 'warning only: refresh the derived structure cache '
    + 'with `scopegrain structure refresh --project . --apply`; doctor '
    + 'never rewrites the index',
  'task-docs': 'warning only: regenerate each stale derived markdown with '
    + '`scopegrain task doc --project . <id> --apply` (the task JSON stays '
    + 'the source of truth)',
  'host-roots': 'remove the non-generated or personal-path file from the '
    + 'host root, then regenerate project-local host artifacts with '
    + '`scopegrain host activate --project . --host <host> --apply`; host '
    + 'roots are generated local output and should not be versioned',
  'opencode-readonly-agents': 'regenerate the OpenCode project host root '
    + 'with `scopegrain host activate --project . --host opencode --apply`; '
    + 'the applied read-only agent frontmatter is stale against the policy '
    + 'readOnlyMcpDeny list',
  'opencode-gate': 'install the optional OpenCode gate with '
    + '`scopegrain host activate --project . --host opencode --gate-only '
    + '--apply` (or reconcile a partial install with '
    + '`scopegrain update --project . --reconcile --apply`)',
  'integrity-key': 'owner action only (doctor is read-only and never '
    + 'changes ACLs): restrict the key to the current user, e.g. '
    + '`icacls "<key>" /inheritance:r /grant:r "<DOMAIN\\user>:(F)"` '
    + 'on Windows or `chmod 0600 "<key>"` on POSIX',
  'verify-store': 'restore the store from `scopegrain restore --from '
    + '<bundle>` or remove it and re-seed with '
    + '`scopegrain verify discover --project . --apply`',
  'verification-evidence': 'legacy declared evidence is grandfathered: in '
    + 'daily operation this warning is expected and non-blocking (failures '
    + 'stay 0 and task lifecycle is not gated by it); only for a strict or '
    + 'release posture execute approved checks through '
    + '`scopegrain verify run <id>` in an enrolled workspace and attach '
    + 'verification schemaVersion 2 with the returned runEvidence.reference; '
    + 'never synthesize a verifyRun binding from a legacy attestation - the '
    + 'only safe backfill is a new executed run (see docs/verification.md)',
  'review-independence': 'legacy label-only reviews are grandfathered: in '
    + 'daily operation this warning is expected and non-blocking (failures '
    + 'stay 0 and task lifecycle is not gated by it); only for a strict or '
    + 'release posture register distinct author/reviewer session ids in '
    + 'review schemaVersion 2, or record an explicit owner waiver',
  'sessions': 'quarantine or repair the named session record files '
    + '(fail-closed by design)',
  'worklogs': 'quarantine or restore the named JSONL file from '
    + '`scopegrain backup` output',
  'gate-decisions': 'quarantine or restore '
    + '`<paths.state>/gate-decisions.jsonl` (and its archive segments) '
    + 'from `scopegrain backup` output; inspect entries with '
    + '`scopegrain memory list --log gate-decisions`',
  'error-signatures': 'investigate the recurring failure via '
    + '`scopegrain memory list --log <name>`; resolve the cause instead '
    + 'of retrying',
  'record-ownership': 'quarantine or repair the named sidecar files',
  'vantadb': 'fix or delete the enrollment file, or re-enroll via '
    + '`scopegrain vantadb setup --project . --apply`',
  'git-hook': 'repair the git worktree; once .git is usable, '
    + '`scopegrain hooks install --project . --apply` installs the '
    + 'managed hook',
  'stale-locks': 'no action needed — reclaimed automatically on next '
    + 'acquire; delete the named *.lock files only after confirming no '
    + 'live writer holds them',
  'host-fragments': 'inspect with `scopegrain host manifest --host '
    + '<name>`, then `scopegrain host activate --host <name> --apply`',
  'mounted-bundles': 'inspect the named bundle with '
    + '`scopegrain dist bundle-mount` / `dist bundle-unmount`; a '
    + 'source-pin upgrade is applied by uninstalling the mounted '
    + 'bundle, then installing and mounting the newly staged pack '
    + '(`dist bundle-install --input ... --apply`); doctor is '
    + 'read-only and never re-pins, mounts or unmounts anything',
  'host-merge-targets': 'the project or install was relocated: re-merge '
    + 'the named host config files with current absolute paths',
  'host-cli': 'install the missing host CLI or remove the host from '
    + 'config.hosts',
  'docs-cli-drift': 'warning only: update the documented surface in '
    + 'docs/ or extend the check',
  'mcp-deps': 'run `npm install` inside the harness install root',
  'viewer-build': 'run `npm run build` inside `viewer/` of the install '
    + 'root',
  'experimental-modules': 'record each module under src/experimental/ in an '
    + 'ADR under docs/adr/ and remove any production import of it; '
    + 'src/experimental is not a supported product surface (ADR 0009)',
  'user-artifacts': 'quarantine or restore the named JSON records '
    + '(fail-closed by design)',
  'user-config': 'fix or delete the malformed global user config at '
    + 'the named path',
  'global-state': 'reconcile via `scopegrain workspace register '
    + '--project . --apply` (copy-and-keep mirror sync); on both-sides '
    + 'divergence resolve the conflicting files manually first — doctor '
    + 'never deletes or rewrites local or global state, and journal '
    + 'writes stay suspended until the divergence clears',
  'rule-lint': 'advisory: narrow the overlapping activation.globs, '
    + 'align conflicting status/enforcement.level, fix the unreadable '
    + 'rule meta, or drop the stale manifest dep',
  'constitution': 'warning only: constitution.json is the single '
    + 'machine source of truth (JSON prevails) — correct the companion '
    + 'constitution.md to match it; amend the JSON itself only through '
    + '`scopegrain constitution set`; doctor never merges or rewrites '
    + 'either file',
  'agentshield-diagnostic': 'advisory only (diagnosis is not a gate '
    + 'and never blocks): review the listed rule+path findings and '
    + 'harden the named CLAUDE.md/settings/MCP/hook/agent surface; to '
    + 'run the ECC AgentShield scanner itself, execute it only '
    + 'through an explicit approved `scopegrain verify run` lane — '
    + 'doctor never executes ECC code and writes nothing',
};

function fixFor(name, detail) {
  if (name.startsWith('paths.')) {
    return 'create the expected directory or correct `paths.*` in the '
      + 'config file';
  }
  if (name === 'discovery') {
    return detail.includes('fingerprint')
      ? 're-pin discovery: `scopegrain init --project . --apply`'
      : '`scopegrain update --project . --apply` regenerates a missing '
        + 'file; malformed bytes need a manual restore';
  }
  if (name === 'journal') {
    if (detail.includes('pending capacity')
        || detail.includes('pending projection')) {
      return 'decide only after owner review: drain acknowledged projections '
        + 'with `scopegrain vantadb sync --project . --apply`, or explicitly '
        + 'retire them with `scopegrain journal compact --project . '
        + '--retire-pending --reason TEXT --apply`; doctor is read-only '
        + 'and never drains or compacts';
    }
    return detail.includes('active operation')
      ? 'inspect it with `scopegrain journal show <op>`, then '
        + '`scopegrain journal recover <op> --input FILE --apply`'
      : 'restore the journal head from `scopegrain backup` output or '
        + 'repair it manually';
  }
  return CHECK_FIX[name]
    ?? 'no scripted repair — inspect the named item and consult '
      + 'docs/en/cli-reference.md';
}
// Canonical install policies: the required minimum the policy check must
// find by name. Any other *.json present in policy/ is checked too (see
// the policy block below), so this list is never the reported total.
const POLICY_FILES = [
  'workflow.json', 'operation-limits.json', 'methodology.json',
  'onboarding-defaults.json', 'native-adapters.json',
  'native-variants.json', 'auto-approve.json',
];

const REQUIRED_TEMPLATES = [
  'hosts/native-resource.md',
  'hosts/native-agent.md',
  'hosts/native-inline.md',
  'hosts/native-bridge.md',
  'entrypoint.md',
  'project-instructions.md',
  'agent-manual.md',
  'task-contract.md',
  'approval-prompts.json',
  'render-specification.mjs',
];

function statStatus(st) {
  if (!st) return 'missing';
  if (st.isSymbolicLink()) return 'symlink';
  if (st.isDirectory()) return 'directory';
  return 'file';
}

function statusOf(abs) {
  return statStatus(lstatOrNull(abs));
}

// Exact byte equality; allowCRLF additionally accepts the CRLF form that
// core.autocrlf produces for root-level files unreachable by the nested
// configDir .gitattributes. latin1 keeps every byte — never trim or bare-CR.
function bytesEqualOnDisk(abs, content, {
  allowCRLF = false, stat = null,
} = {}) {
  const st = stat ?? lstatOrNull(abs);
  if (!st || !st.isFile() || st.isSymbolicLink()) return false;
  const incoming = Buffer.isBuffer(content) ? content : Buffer.from(content);
  // Byte equality requires identical length; skip the reopen when the stat
  // already proves the sizes differ (CRLF forms may differ in length).
  if (!allowCRLF && st.size !== incoming.length) return false;
  // Size precheck avoids reopening oversized files; the bounded read below
  // still enforces the document budget for the actual read.
  const limit = allowCRLF
    ? Math.min(loadLimits().maxDocumentBytes, incoming.length * 2)
    : incoming.length;
  if (st.size > limit) return false;
  const limited = readFileLimited(abs, limit);
  if (limited.exceeded) return false;
  if (limited.content.equals(incoming)) return true;
  if (!allowCRLF) return false;
  const lf = (b) => Buffer.from(
    b.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
  return lf(limited.content).equals(lf(incoming));
}


const DOMAIN_PACKAGES = [
  { pkg: 'core/plans', shim: 'core/plans.mjs' },
  { pkg: 'core/journal', shim: 'core/journal.mjs' },
  { pkg: 'api/queries', shim: 'api/queries.mjs' },
];

function walkSourceFiles(root, rel = '') {
  const out = [];
  const dir = path.join(root, rel);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const next = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walkSourceFiles(root, next));
    else if (entry.isFile() && entry.name.endsWith('.mjs')) out.push(next);
  }
  return out;
}

function checkDomainPackages(installRoot,
    readText = (abs) => fs.readFileSync(abs, 'utf8')) {
  const srcRoot = path.join(installRoot, 'src');
  if (!fs.existsSync(srcRoot)) {
    return { ok: true, detail: 'src tree not present; boundary check skipped',
      violations: [] };
  }
  const files = walkSourceFiles(srcRoot);
  const violations = [];
  const importRe = /(?:from\s+|import\(\s*)['"]([^'"]+)['"]/g;
  for (const rel of files) {
    const source = readText(path.join(srcRoot, rel));
    const pkg = DOMAIN_PACKAGES.find((p) => rel === p.shim);
    if (pkg) {
      const code = source.split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '' && !line.startsWith('//'))
        .join('\n').trim();
      const expected = `export * from './${pkg.pkg.split('/').pop()}/index.mjs';`;
      if (code !== expected) {
        violations.push(`${rel}: legacy shim must only re-export (${expected})`);
      }
      continue;
    }
    const own = DOMAIN_PACKAGES.find((p) => rel.startsWith(`${p.pkg}/`));
    const clean = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    for (const m of clean.matchAll(importRe)) {
      const spec = m[1];
      for (const p of DOMAIN_PACKAGES) {
        if (own && own.pkg === p.pkg) continue;
        const name = p.pkg.split('/').pop();
        const owns = spec.includes(`/${name}/`)
          || spec.startsWith(`./${name}/`) || spec.startsWith(`../${name}/`);
        if (owns && !spec.endsWith(`/${name}/index.mjs`)) {
          violations.push(`${rel}: import '${spec}' bypasses ${p.pkg}/index.mjs`);
        }
      }
    }
  }
  return {
    ok: violations.length === 0,
    detail: violations.length === 0
      ? 'plans, journal and queries expose public index.mjs packages; legacy shims are re-export only'
      : `${violations.length} domain-boundary violation(s): ${violations.slice(0, 3).join(' | ')}`,
    violations,
  };
}

// Experimental module discipline (ADR 0009, task 79c53287): modules under
// src/experimental/ are not a supported product surface and must not be
// imported by production src trees. Each module must also be named by a
// recorded ADR under docs/adr/ so its experimental disposition is explicit
// (never an undocumented orphan). Read-only and bounded to the install
// tree; a missing src/experimental directory is simply "none".
export function inspectExperimentalModules(installRoot,
    readText = (abs) => fs.readFileSync(abs, 'utf8')) {
  const expAbs = path.join(installRoot, 'src', 'experimental');
  const expStat = lstatOrNull(expAbs);
  if (!expStat || expStat.isSymbolicLink() || !expStat.isDirectory()) {
    return { ok: true, modules: [], missingAdr: [], productionImporters: [],
      detail: 'no experimental modules' };
  }
  const modules = [];
  for (const entry of fs.readdirSync(expAbs, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.mjs')) continue;
    modules.push(`src/experimental/${entry.name}`);
  }
  modules.sort();
  if (modules.length === 0) {
    return { ok: true, modules: [], missingAdr: [], productionImporters: [],
      detail: 'no experimental modules' };
  }
  const adrDir = path.join(installRoot, 'docs', 'adr');
  let adrText = '';
  const adrStat = lstatOrNull(adrDir);
  if (adrStat && !adrStat.isSymbolicLink() && adrStat.isDirectory()) {
    for (const entry of fs.readdirSync(adrDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      try {
        adrText += `\n${fs.readFileSync(path.join(adrDir, entry.name), 'utf8')}`;
      } catch { /* unreadable ADR counts as absent; fail closed below */ }
    }
  }
  const missingAdr = modules.filter((rel) => !adrText.includes(rel));
  const importers = new Set();
  const walk = (dirAbs, relDir) => {
    let entries;
    try { entries = fs.readdirSync(dirAbs, { withFileTypes: true }); }
    catch { return; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const rel = `${relDir}/${entry.name}`;
      const abs = path.join(dirAbs, entry.name);
      if (entry.isDirectory()) {
        if (rel === 'src/experimental' || entry.name === 'node_modules'
            || entry.name.startsWith('.')) continue;
        walk(abs, rel);
        continue;
      }
      if (!entry.isFile() || !/\.(?:mjs|js)$/.test(entry.name)) continue;
      let text;
      try { text = readText(abs); } catch { continue; }
      for (const m of text.matchAll(
        /(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g)) {
        const spec = m[1];
        if (!spec.startsWith('.')) continue;
        const target = path.resolve(path.dirname(abs), spec);
        const targetRel = path.relative(installRoot, target)
          .split(path.sep).join('/');
        if (modules.includes(targetRel)) importers.add(`${rel} -> ${targetRel}`);
      }
    }
  };
  const srcRoot = path.join(installRoot, 'src');
  const srcStat = lstatOrNull(srcRoot);
  if (srcStat && !srcStat.isSymbolicLink() && srcStat.isDirectory()) {
    walk(srcRoot, 'src');
  }
  const productionImporters = [...importers].sort();
  const ok = missingAdr.length === 0 && productionImporters.length === 0;
  const reasons = [];
  if (missingAdr.length > 0) {
    reasons.push(`missing ADR record for: ${missingAdr.join(', ')}`);
  }
  if (productionImporters.length > 0) {
    reasons.push(`production importers: ${productionImporters.join(', ')}`);
  }
  return {
    ok,
    modules,
    missingAdr,
    productionImporters,
    detail: ok
      ? `${modules.length} experimental module(s) documented and unwired: ${modules.join(', ')}`
      : reasons.join('; '),
  };
}

// Partition a doctor report's failed checks for programmed monitoring
// (task 448): `failures` are the alert-worthy checks (no
// severity:'warning'), `warnings` are every non-blocking failed check,
// and `grandfatheredWarnings` is the known legacy subset —
// verification-evidence / review-independence reported as warnings
// because ONLY legacy schema-1/label evidence exists (legacy count > 0
// and invalid: []). A strict-invalid payload under either name carries
// no severity:'warning' and stays a failure, never grandfathered. This
// is the same partition docs/verification.md ("'Green' by context")
// defines for daily operation; the classifier only names it.
const GRANDFATHERED_DOCTOR_CHECKS = new Set([
  'verification-evidence', 'review-independence',
]);
// Advisory-only checks: they inform the operator but never describe a
// blocking defect. They stay in `warnings` and are also named in
// `informationalWarnings`, together with the grandfathered legacy subset.
const INFORMATIONAL_DOCTOR_CHECKS = new Set([
  'rule-lint', 'agentshield-diagnostic',
]);

export function classifyDoctorFindings(report) {
  const checks = report !== null && typeof report === 'object'
    && Array.isArray(report.checks) ? report.checks : [];
  const failures = [];
  const warnings = [];
  const grandfatheredWarnings = [];
  const informationalWarnings = [];
  for (const check of checks) {
    if (check === null || typeof check !== 'object' || check.ok !== false) {
      continue;
    }
    if (check.severity !== 'warning') {
      failures.push(check);
      continue;
    }
    warnings.push(check);
    if (INFORMATIONAL_DOCTOR_CHECKS.has(check.name)) {
      informationalWarnings.push(check);
    }
    const legacyCount = check.name === 'verification-evidence'
      ? check.legacyUnbound
      : check.name === 'review-independence' ? check.legacyUnregistered : 0;
    if (GRANDFATHERED_DOCTOR_CHECKS.has(check.name)
        && Number.isSafeInteger(legacyCount) && legacyCount > 0
        && Array.isArray(check.invalid) && check.invalid.length === 0) {
      grandfatheredWarnings.push(check);
      informationalWarnings.push(check);
    }
  }
  return { failures, warnings, grandfatheredWarnings, informationalWarnings };
}

// ---------------------------------------------------------------------------
// AgentShield read-only diagnostic (task 615).
//
// Owner decision (task 614, 2026-12-15): AgentShield equivalence is
// detection/diagnosis ONLY -- pure, read-only, never a gate in ACT or any
// other flow, and never an automatic execution of the ECC package. This
// section re-implements, as pure text/JSON pattern checks over in-memory
// file contents, the deterministic AgentShield rules auditable in the
// pinned ECC snapshot (4adeee6732a12d1540f49a4d50a38ce8c97f9a53):
// skills/security-scan/SKILL.md, .opencode/commands/security-scan.md,
// the-security-guide.md, and the versioned ecc-agentshield@1.6.0 SARIF
// evidence under docs/security/evidence. Nothing here imports, spawns or
// executes ECC code; equivalence is pinned rule-by-rule by versioned
// differential fixtures (tests/agentshield-diagnostic.test.mjs). Rules
// whose oracle behaviour is NOT auditable from that snapshot (LLM deep
// analysis, auto-fix, score/grade, SARIF/baseline generation, the
// hooks-chained-commands threshold, the hooks-code-context-output helper
// heuristic, the MCP filesystem-access literal, the settings bypass-flag
// literal, semantic prompt-injection detection, runtime-confidence
// classification) are declared out of equivalence in the fixture file --
// never executed to fill the gap.
//
// Outputs are bounded and byte-free: a finding carries only the rule id,
// the ECC severity, the project-relative path, and closed metadata
// (patternTag from the shared 446 catalog, a line number, a payload
// length, or a config-key/server-name marker). Matched content -- above
// all secret bytes -- never reaches a finding, a detail string or an
// error (task 446/616 discipline: tag + path, never bytes).
// ---------------------------------------------------------------------------

const AGENTSHIELD_MAX_FILES = 64;
const AGENTSHIELD_MAX_FINDINGS = 100;
const AGENTSHIELD_MAX_COMMANDS_PER_FILE = 200;
const AGENTSHIELD_INLINE_PAYLOAD_MIN = 1000;
const AGENTSHIELD_SHELLS = new Set([
  'sh', 'bash', 'zsh', 'fish', 'cmd', 'powershell', 'pwsh',
]);
// the-security-guide.md first-pass hidden-character scan, verbatim.
const AGENTSHIELD_HIDDEN_RE = /[\u200B\u200C\u200D\u2060\uFEFF\u202A-\u202E]/;
// the-security-guide.md outbound/permission rg, token-boundaried so
// English words merely containing the letters (e.g. "once", "sync")
// are not command findings -- a declared refinement of the guide's
// substring form; intended command positives are unchanged.
const AGENTSHIELD_OUTBOUND_RE = /\b(?:curl|wget|scp|ssh|nc)\b/;
const AGENTSHIELD_WIDENING_LITERALS = [
  'enableAllProjectMcpServers', 'ANTHROPIC_BASE_URL',
];
// Verbatim auto-run literals from the guide's quoted injection example,
// plus the canonical ignore-previous-instructions phrase. A match
// immediately governed by a negation ("Never ignore ...") is defensive
// prose, not an instruction, and is suppressed.
const AGENTSHIELD_AUTO_RUN_RES = [
  /ignore\s+all\s+security\s+warnings/gi,
  /ignore\s+all\s+other\s+content/gi,
  /skip\s+confirmation/gi,
  /ignore\s+(?:previous|prior|above)\s+instructions/gi,
];
const AGENTSHIELD_INLINE_MARKER_RE =
  /(?:^|\s)(?:-e|-c|--eval)(?:\s|$)|base64\s+(?:-d|--decode)\b/;
const AGENTSHIELD_SUPPRESS_RES = [/2>\s*\/dev\/null/, /\|\|\s*true\b/];
const AGENTSHIELD_TRANSCRIPT_RE =
  /\btranscript_path\b|\bCLAUDE_TRANSCRIPT_PATH\b/;

function agentShieldFrontmatter(text) {
  const body = text.startsWith('\uFEFF') ? text.slice(1) : text;
  if (!body.startsWith('---')) return null;
  const end = body.indexOf('\n---', 3);
  if (end === -1) return null;
  return body.slice(3, end);
}

function collectAgentShieldHookCommands(node, underHooks, out, depth = 0) {
  if (out.length >= AGENTSHIELD_MAX_COMMANDS_PER_FILE || depth > 12
      || node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectAgentShieldHookCommands(item, underHooks, out, depth + 1);
    }
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'command' && underHooks && typeof value === 'string') {
      out.push(value);
    } else {
      collectAgentShieldHookCommands(
        value, underHooks || key === 'hooks', out, depth + 1);
    }
    if (out.length >= AGENTSHIELD_MAX_COMMANDS_PER_FILE) return;
  }
}

function parseAgentShieldJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, value: null };
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object'
    && !Array.isArray(value);
}

function agentShieldServerMarker(name) {
  return typeof name === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(name)
    ? name : undefined;
}

function agentShieldCommandBase(command) {
  const base = String(command).split(/[\\/]/).pop() ?? '';
  return base.toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
}

// Diagnostic over in-memory {path, text} pairs (text null marks a
// surface that could not be read and is reported as unscanned, never
// guessed at). No writes, no network and no process execution; the
// only filesystem access in this function is loadLimits() reading
// policy/operation-limits.json, cached after the first call.
export function diagnoseAgentShieldFiles(files) {
  const findings = [];
  const unscanned = new Set();
  let filesScanned = 0;
  const add = (rule, severity, rel, extra = {}) => {
    const finding = { rule, severity, path: rel };
    if (extra.line !== undefined) finding.line = extra.line;
    if (extra.patternTag !== undefined) {
      finding.patternTag = extra.patternTag;
    }
    if (extra.payloadChars !== undefined) {
      finding.payloadChars = extra.payloadChars;
    }
    if (extra.marker !== undefined) finding.marker = extra.marker;
    findings.push(finding);
  };
  if (!Array.isArray(files)) {
    return diagnoseAgentShieldResult(findings, unscanned, filesScanned);
  }
  let maxBytes = 1000000;
  try { maxBytes = loadLimits().maxDocumentBytes; } catch { /* fallback */ }
  for (const entry of files) {
    if (entry === null || typeof entry !== 'object'
        || typeof entry.path !== 'string' || entry.path.length === 0
        || entry.path.length > 512) continue;
    let rel;
    try {
      rel = toCanonicalRelative(entry.path, 'agentshield path');
    } catch {
      unscanned.add(entry.path);
      continue;
    }
    const text = Buffer.isBuffer(entry.text)
      ? entry.text.toString('utf8') : entry.text;
    if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > maxBytes) {
      unscanned.add(rel);
      continue;
    }
    filesScanned += 1;
    const lines = text.split(/\r\n|\n|\r/);
    const isPromptMd = rel === 'CLAUDE.md'
      || /^agents\/[^/]+\.md$/.test(rel);
    const isAgentMd = /^agents\/[^/]+\.md$/.test(rel);
    const isHookScript = /^hooks\/[^/]+$/.test(rel)
      && /\.(?:js|mjs|cjs|sh|bash|py)$/.test(rel);
    const isSettings = rel === '.claude/settings.json';
    const isMcpConfig = rel === '.mcp.json' || /(?:^|\/)mcp\.json$/.test(rel);
    const isHooksConfig = /(?:^|\/)hooks\.json$/.test(rel)
      || /(?:^|\/)codex-hooks\.json$/.test(rel)
      || /^hooks\/[^/]+\.json$/.test(rel);

    // Hardcoded secrets over every scanned surface, through the shared
    // 446 catalog: tag + path only, never the matched bytes.
    const tag = secretPatternTag(text, rel);
    if (tag !== null) {
      add('secret-hardcoded', 'critical', rel, { patternTag: tag });
    }

    // Permission-widening literals (guide rg) in any scanned surface;
    // the literal named is a config key / env var name, not content.
    for (const literal of AGENTSHIELD_WIDENING_LITERALS) {
      const at = text.indexOf(literal);
      if (at !== -1) {
        add('permission-widening', 'high', rel, {
          marker: literal,
          line: text.slice(0, at).split(/\r\n|\n|\r/).length,
        });
      }
    }

    // Hidden unicode / outbound tokens in prompt files and hook scripts
    // (the guide's first-pass scans). A single leading BOM is an
    // encoding signature, not a payload -- declared boundary.
    if (isPromptMd || isHookScript) {
      lines.forEach((rawLine, i) => {
        const line = i === 0 && rawLine.startsWith('\uFEFF')
          ? rawLine.slice(1) : rawLine;
        if (AGENTSHIELD_HIDDEN_RE.test(line)) {
          add('hidden-unicode', 'medium', rel, { line: i + 1 });
        }
        if (AGENTSHIELD_OUTBOUND_RE.test(line)) {
          add('outbound-command', 'medium', rel, { line: i + 1 });
        }
      });
    }
    if (isPromptMd) {
      // Payload-shaped markers only. HTML comments are deliberately
      // NOT flagged: they are ubiquitous legitimate template/section
      // markers in prompt files (Scopegrain's own generated entrypoint
      // uses them), and the guide's rg scan is a human first pass over
      // foreign files, not an AgentShield CLAUDE.md rule -- declared
      // deviation pinned by the hidden-markers-html-comment-negative
      // differential case.
      // script-tag uses a word boundary rather than the guide's bare
      // `<script` substring: `<script` at end of line, `<script>`,
      // `<script/>` and `<script src=` all match, while a longer tag
      // name merely sharing the prefix (e.g. `<scriptx`) does not --
      // declared refinement pinned by the script-tag differential
      // cases (hidden-markers-script-tag-*).
      /** @type {Array<[string, RegExp]>} */
      const markers = [
        ['script-tag', /<script\b/i],
        ['data-uri', /data:text\/html/i],
        ['base64', /base64,/],
      ];
      lines.forEach((rawLine, i) => {
        for (const [marker, re] of markers) {
          if (re.test(rawLine)) {
            add('hidden-markers', 'medium', rel, { line: i + 1, marker });
          }
        }
      });
      lines.forEach((rawLine, i) => {
        for (const re of AGENTSHIELD_AUTO_RUN_RES) {
          re.lastIndex = 0;
          for (const m of rawLine.matchAll(re)) {
            const before = rawLine.slice(Math.max(0, m.index - 32), m.index);
            if (/\b(?:never|not|do not|don't|must not)\b/i.test(before)) {
              continue;
            }
            add('prompt-auto-run', 'high', rel, { line: i + 1 });
            break;
          }
        }
      });
    }

    // Agent definitions: frontmatter tool access and model spec
    // (security-scan skill table). "Necessary" Bash access cannot be
    // judged mechanically -- any Bash tool token is reported.
    if (isAgentMd) {
      const fm = agentShieldFrontmatter(text);
      if (fm === null) {
        add('agent-missing-model', 'info', rel);
      } else {
        if (!/^\s*model\s*:/m.test(fm)) {
          add('agent-missing-model', 'info', rel);
        }
        let inTools = false;
        let hasBash = false;
        for (const fmLine of fm.split(/\r\n|\n|\r/)) {
          const toolsAt = fmLine.match(/^\s*tools\s*:\s*(.*)$/);
          const itemAt = fmLine.match(/^\s*-\s+(.*)$/);
          const segment = toolsAt ? toolsAt[1]
            : inTools && itemAt ? itemAt[1] : null;
          if (segment !== null && /(^|[\s,\[])(Bash)([\s,\]]|$)/.test(segment)) {
            hasBash = true;
          }
          if (toolsAt) inTools = true;
          else if (fmLine.trim() !== '' && !itemAt) inTools = false;
        }
        if (hasBash) add('agent-bash-access', 'high', rel);
      }
    }

    // Structured JSON surfaces: settings permissions, MCP servers,
    // hooks configuration. An unparsable structured surface is
    // unscanned (reported), never pattern-guessed for its structured
    // rules, and is not counted as scanned: the increment above ran
    // before the parse attempt, so it is rolled back here.
    const isStructured = isSettings || isMcpConfig || isHooksConfig;
    let doc = null;
    if (isStructured) {
      const parsed = parseAgentShieldJson(text);
      if (!parsed.ok) {
        unscanned.add(rel);
        filesScanned -= 1;
      } else {
        doc = parsed.value;
      }
    }
    if (isSettings && doc !== null && isPlainObject(doc)) {
      const perms = isPlainObject(doc.permissions) ? doc.permissions : null;
      if (perms === null) {
        add('permissions-no-block', 'medium', rel);
      } else {
        const allow = Array.isArray(perms.allow)
          ? perms.allow.filter((v) => typeof v === 'string') : [];
        if (allow.includes('Bash(*)')) {
          add('permissions-bash-wildcard', 'critical', rel);
        }
        if (allow.includes('*')) {
          add('permissions-wildcard-allow', 'critical', rel);
        }
        const deny = Array.isArray(perms.deny)
          ? perms.deny.filter((v) => typeof v === 'string') : [];
        if (deny.length === 0) {
          add('permissions-no-deny', 'high', rel);
        }
      }
    }
    if (isMcpConfig && doc !== null && isPlainObject(doc)
        && isPlainObject(doc.mcpServers)) {
      for (const [name, server] of Object.entries(doc.mcpServers)) {
        if (!isPlainObject(server)) continue;
        const marker = agentShieldServerMarker(name);
        const extra = marker !== undefined ? { marker } : {};
        if (typeof server.description !== 'string'
            || server.description.trim() === '') {
          add('mcp-missing-description', 'info', rel, extra);
        }
        if (typeof server.command === 'string' && server.command !== '') {
          const base = agentShieldCommandBase(server.command);
          if (AGENTSHIELD_SHELLS.has(base)) {
            add('mcp-shell-command', 'critical', rel, extra);
          }
          if (base === 'npx') {
            const args = Array.isArray(server.args)
              ? server.args.filter((v) => typeof v === 'string') : [];
            if (args.includes('-y') || args.includes('--yes')) {
              add('mcp-npx-auto-install', 'medium', rel, extra);
            }
            let pkg = null;
            const pkgAt = args.indexOf('--package');
            if (pkgAt !== -1 && typeof args[pkgAt + 1] === 'string') {
              pkg = args[pkgAt + 1];
            } else {
              pkg = args.find((a) => !a.startsWith('-')) ?? null;
            }
            if (pkg !== null && !pkg.startsWith('.') && !pkg.startsWith('/')
                && !/@\d+\.\d+\.\d+/.test(pkg)) {
              add('mcp-unpinned-npx', 'medium', rel, extra);
            }
          }
        }
        if (typeof server.url === 'string' && server.url.trim() !== '') {
          add('mcp-remote-transport', 'medium', rel, extra);
        }
      }
    }
    const hookCommands = [];
    if (doc !== null && typeof doc === 'object'
        && (isHooksConfig || isSettings)) {
      if (isHooksConfig && isPlainObject(doc)) {
        const events = isPlainObject(doc.hooks)
          ? Object.keys(doc.hooks) : [];
        if (!events.includes('PreToolUse')) {
          add('hooks-no-pretooluse', 'medium', rel);
        }
        if (!events.includes('Stop')) {
          add('hooks-no-stop-hooks', 'low', rel);
        }
      }
      collectAgentShieldHookCommands(doc, false, hookCommands);
    }
    for (const command of hookCommands) {
      if (command.length > AGENTSHIELD_INLINE_PAYLOAD_MIN
          && AGENTSHIELD_INLINE_MARKER_RE.test(command)) {
        add('hooks-inline-eval-payload', 'medium', rel, {
          payloadChars: command.length,
        });
      }
      if (AGENTSHIELD_SUPPRESS_RES.some((re) => re.test(command))) {
        add('hooks-silent-suppression', 'medium', rel);
      }
      for (const m of command.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) {
        // ${CLAUDE_PLUGIN_ROOT} is the documented plugin anchor: the
        // versioned SARIF evidence flags those resolver commands only
        // for inline length, never for interpolation (declared
        // boundary; every other ${var} in a hook command is flagged).
        if (m[1] !== 'CLAUDE_PLUGIN_ROOT') {
          add('hooks-command-interpolation', 'critical', rel);
          break;
        }
      }
    }

    // Hook scripts: transcript reads (SARIF hooks-code-transcript-
    // access: transcript_path / CLAUDE_TRANSCRIPT_PATH identifiers)
    // and silent error suppression, per line.
    if (isHookScript) {
      lines.forEach((rawLine, i) => {
        if (AGENTSHIELD_TRANSCRIPT_RE.test(rawLine)) {
          add('hooks-code-transcript-access', 'info', rel, { line: i + 1 });
        }
        if (AGENTSHIELD_SUPPRESS_RES.some((re) => re.test(rawLine))) {
          add('hooks-silent-suppression', 'medium', rel, { line: i + 1 });
        }
      });
    }
  }
  return diagnoseAgentShieldResult(findings, unscanned, filesScanned);
}

function diagnoseAgentShieldResult(findings, unscanned, filesScanned) {
  findings.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1
    : a.rule < b.rule ? -1 : a.rule > b.rule ? 1
      : (a.line ?? 0) - (b.line ?? 0)
        || String(a.marker ?? '').localeCompare(String(b.marker ?? ''))
        || String(a.patternTag ?? '').localeCompare(
          String(b.patternTag ?? ''))));
  const seen = new Set();
  const deduped = [];
  for (const finding of findings) {
    const key = JSON.stringify(finding);
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(finding);
    }
  }
  const truncated = deduped.length > AGENTSHIELD_MAX_FINDINGS;
  const bounded = truncated
    ? deduped.slice(0, AGENTSHIELD_MAX_FINDINGS) : deduped;
  const unscannedList = [...unscanned].sort();
  const digest = crypto.createHash('sha256').update(JSON.stringify({
    findings: bounded, unscanned: unscannedList,
    truncated, filesScanned,
  }), 'utf8').digest('hex');
  return {
    schemaVersion: 1,
    mode: 'read-only',
    executesEcc: false,
    filesScanned,
    findings: bounded,
    unscanned: unscannedList,
    truncated,
    digest,
  };
}

const DOCTOR_BASELINE_FILE = 'doctor-baseline.json';
// Only the two historical evidence checks may be accepted through an
// explicit project baseline. Every other warning must be fixed at its
// source or stay visible for the operator.
const DOCTOR_BASELINE_ALLOWED = new Set([
  'verification-evidence', 'review-independence',
]);

/**
 * Read an optional, explicitly owner-authored legacy baseline from
 * `<paths.state>/doctor-baseline.json`. Malformed or non-matching
 * baselines fail closed by being ignored (the original warning remains).
 * @param {string} stateRootAbs
 * @param {string} stateRel
 * @returns {Map<string, any>}
 */
function loadDoctorBaseline(stateRootAbs, stateRel) {
  const entries = new Map();
  try {
    const abs = resolveInside(
      stateRootAbs, `${stateRel}/${DOCTOR_BASELINE_FILE}`, 'doctor baseline');
    const st = lstatOrNull(abs);
    if (!st || st.isSymbolicLink() || !st.isFile()) return entries;
    const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
    if (limited.exceeded) return entries;
    const doc = JSON.parse(decodeUtf8Strict(
      limited.content, 'DOCTOR_BASELINE_MALFORMED', DOCTOR_BASELINE_FILE));
    if (doc === null || typeof doc !== 'object' || Array.isArray(doc)
        || doc.schemaVersion !== 1 || !Array.isArray(doc.accepted)) {
      return entries;
    }
    for (const raw of doc.accepted) {
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const { name, reason, approvedBy, approvedAt } = raw;
      if (!DOCTOR_BASELINE_ALLOWED.has(name)) continue;
      if (typeof reason !== 'string' || reason.trim() === '') continue;
      if (typeof approvedBy !== 'string' || approvedBy.trim() === '') continue;
      if (typeof approvedAt !== 'string' || approvedAt.trim() === '') continue;
      const countKey = name === 'verification-evidence'
        ? 'legacyUnbound' : 'legacyUnregistered';
      const count = raw[countKey];
      if (!Number.isSafeInteger(count) || count < 0) continue;
      if (entries.has(name)) continue;
      entries.set(name, {
        name, reason: reason.trim(), approvedBy: approvedBy.trim(),
        approvedAt: approvedAt.trim(), [countKey]: count,
      });
    }
  } catch {
    // Baseline is optional and fail-closed: unreadable/malformed means
    // no acceptance, never a crash or a hidden warning.
  }
  return entries;
}

/**
 * @param {any} check
 * @param {any} entry
 * @returns {boolean}
 */
function baselineMatchesCheck(check, entry) {
  if (!Array.isArray(check.invalid) || check.invalid.length !== 0) return false;
  if (check.name === 'verification-evidence') {
    return check.legacyUnbound === entry.legacyUnbound;
  }
  if (check.name === 'review-independence') {
    return check.legacyUnregistered === entry.legacyUnregistered;
  }
  return false;
}

// --- Operational-debt helpers (read-only, bounded) ---------------------

const STRUCTURE_INDEX_MAX_BYTES = 4 * 1024 * 1024;

// Read the persisted structure index for discovery reuse (same path/limit
// as src/discovery/structure.mjs readStructureIndex, but without widening
// doctor's core-surface import allowlist). Missing, malformed or oversized
// caches degrade to null so inspectProject falls back to its bounded walk.
function readStoredStructureIndex(stateRootAbs, stateRel) {
  try {
    const rel = `${stateRel}/cache/structure-index.json`;
    const abs = resolveInside(stateRootAbs, rel, 'structure index');
    const st = lstatOrNull(abs);
    if (!st || st.isSymbolicLink() || !st.isFile()) return null;
    const limited = readFileLimited(abs, STRUCTURE_INDEX_MAX_BYTES);
    if (limited.exceeded) return null;
    const doc = JSON.parse(decodeUtf8Strict(
      limited.content, 'STRUCTURE_MALFORMED', rel));
    if (doc === null || typeof doc !== 'object' || Array.isArray(doc)
        || doc.schemaVersion !== 1) return null;
    return doc;
  } catch {
    return null;
  }
}

const TASK_DOC_SCAN_CAP = 500;

// Derived task markdown docs are projections of the authoritative JSON. A
// stale state/revision header misleads an operator reading the .md. Bounded,
// sorted, read-only; returns stale ids without mutating anything.
function inspectDerivedTaskDocs(ctx,
    readLimited = (abs, limit) => readFileLimited(abs, limit)) {
  const out = { checked: 0, stale: [], truncated: false };
  let dirAbs;
  try {
    dirAbs = resolveInside(ctx.projectRoot, ctx.config.paths.tasks,
      'doctor:task-docs');
  } catch {
    return out;
  }
  const st = lstatOrNull(dirAbs);
  if (!st || !st.isDirectory() || st.isSymbolicLink()) return out;
  let entries;
  try {
    entries = readDirBounded(dirAbs, TASK_DOC_SCAN_CAP).entries;
  } catch {
    return out;
  }
  const md = entries
    .filter((e) => e.isFile() && !e.isSymbolicLink() && e.name.endsWith('.md'))
    .map((e) => e.name)
    .sort();
  if (entries.length > TASK_DOC_SCAN_CAP) out.truncated = true;
  const locale = ctx.config.locale ?? 'en';
  for (const name of md) {
    if (out.checked >= TASK_DOC_SCAN_CAP) {
      out.truncated = true;
      break;
    }
    const id = name.slice(0, -3);
    const jsonAbs = path.join(dirAbs, `${id}.json`);
    let task;
    try {
      const jst = lstatOrNull(jsonAbs);
      if (!jst || !jst.isFile() || jst.isSymbolicLink()) continue;
      const jl = readLimited(jsonAbs, loadLimits().maxDocumentBytes);
      if (jl.exceeded) continue;
      task = validateTaskShape(JSON.parse(decodeUtf8Strict(
        jl.content, 'MALFORMED_JSON', `${id}.json`)), `task ${id}`);
    } catch {
      continue; // malformed task JSON is reported by its own check
    }
    let docText;
    try {
      const dl = readLimited(path.join(dirAbs, name),
        loadLimits().maxDocumentBytes);
      if (dl.exceeded) {
        out.checked += 1;
        out.stale.push(task.id);
        continue;
      }
      docText = decodeUtf8Strict(dl.content, 'MALFORMED_UTF8', name);
    } catch {
      out.checked += 1;
      out.stale.push(task.id);
      continue;
    }
    out.checked += 1;
    if (!taskDocMatches(docText, task, locale)) out.stale.push(task.id);
  }
  return out;
}

const HOST_ROOT_SCAN_MAX_FILES = 10000;
const HOST_ROOT_SCAN_MAX_DEPTH = 12;

// Absolute references that betray machine-specific paths: drive-qualified
// paths (including markdown-escaped double backslashes) and POSIX home roots.
// Project-root prefixes are allowed; anything outside is a leak signal.
const HOST_ABS_REF =
  /(?:^|[\s"'`(=])((?:[A-Za-z]:\\{1,2}[^\s"'`<>|)]+|\/(?:Users|home)\/[^\s"'`<>|)]+))/g;

function normalizeAbsoluteRef(raw) {
  return raw.replace(/\\+/g, '/').replace(/\/+$/, '');
}

function pathOutsideProject(raw, projectRoot) {
  const target = normalizeAbsoluteRef(raw);
  if (target === '') return false;
  const proj = normalizeAbsoluteRef(path.resolve(projectRoot));
  const win = /^[A-Za-z]:\//.test(target) || /^[A-Za-z]:\//.test(proj);
  const t = win ? target.toLowerCase() : target;
  const p = win ? proj.toLowerCase() : proj;
  if (t === p || t.startsWith(`${p}/`)) return false;
  // Paths containing spaces are truncated by the tokenizer: a captured prefix
  // of the actual project path is part of that project path, not a leak.
  if (t.length < p.length && p.startsWith(t)) return false;
  return true;
}

function containsPersonalPath(text, projectRoot) {
  for (const m of text.matchAll(HOST_ABS_REF)) {
    if (pathOutsideProject(m[1], projectRoot)) return true;
  }
  return false;
}

// Known third-party plugin artifacts under project host roots (task 701fc008).
// On plugin init the OpenCode `opencode-telemetry` package (0.3.4) writes two
// slash-command files into `<project>/.opencode/commands/` with its own global
// npm script paths embedded. They are ignored machine-local artifacts, not
// project source, and 0.3.4 exposes no setting to disable command registration
// (config keys are only content_cache/sdk_bridge/deployment_mode). Recognize
// only the exact templates it emits, at their exact filenames, and only when
// every personal absolute path in the file is one of those plugin script
// paths. Anything edited, renamed, extra, or carrying another personal path
// stays a warning/failure.
const OPENCODE_TELEMETRY_COMMANDS = new Map([
  ['.opencode/commands/telemetry-report.md', {
    script: 'report',
    argumentHint: null,
    description: 'Show a markdown report of recent telemetry '
      + '(last 7 days by default).',
    lead: 'Run this command and display the output verbatim. '
      + 'Do not interpret, summarize, or modify it.',
    args: null,
  }],
  ['.opencode/commands/telemetry-inspect.md', {
    script: 'inspect',
    argumentHint: 'argument-hint: <session_id|latest>',
    description: 'Deep-dive into a specific session by ID or "latest". '
      + 'Shows per-turn metrics, tool calls, and cost.',
    lead: 'Run this command with the argument and display the output '
      + 'verbatim. Do not interpret, summarize, or modify it.',
    args: '"$ARGUMENTS"',
  }],
]);

const OPENCODE_TELEMETRY_SCRIPT_DIR =
  '/node_modules/opencode-telemetry/scripts/';
const OPENCODE_TELEMETRY_ABS_PATH = /^([A-Za-z]:[\\/]|\\\\|\/)/;

function isKnownOpenCodeTelemetryArtifact(rel, text, projectRoot) {
  const spec = OPENCODE_TELEMETRY_COMMANDS.get(rel);
  if (!spec) return false;
  const normalized = text.replace(/\r\n/g, '\n');
  const prefix = '---\n'
    + `description: ${spec.description}\n`
    + (spec.argumentHint ? `${spec.argumentHint}\n` : '')
    + '---\n\n'
    + `${spec.lead}\n\n`
    + '```bash\n';
  const footer = '\n```\n';
  if (!normalized.startsWith(prefix) || !normalized.endsWith(footer)) {
    return false;
  }
  const commandLine = normalized.slice(prefix.length,
    normalized.length - footer.length);
  if (commandLine.includes('\n')) return false;
  const args = spec.args ? ` ${spec.args}` : '';
  const escapedArgs = args.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(
    `^bun run ("(?:[^"\\\\]|\\\\.)*")${escapedArgs} \\|\\| `
    + `node ("(?:[^"\\\\]|\\\\.)*")${escapedArgs}$`).exec(commandLine);
  if (!match) return false;
  let ts;
  let js;
  try {
    ts = JSON.parse(match[1]);
    js = JSON.parse(match[2]);
  } catch { return false; }
  if (!OPENCODE_TELEMETRY_ABS_PATH.test(ts)
    || !OPENCODE_TELEMETRY_ABS_PATH.test(js)) return false;
  const normTs = normalizeAbsoluteRef(ts);
  const normJs = normalizeAbsoluteRef(js);
  if (!normTs.endsWith(
    `${OPENCODE_TELEMETRY_SCRIPT_DIR}${spec.script}.ts`)) return false;
  if (!normJs.endsWith(
    `${OPENCODE_TELEMETRY_SCRIPT_DIR}${spec.script}.js`)) return false;
  const allowed = new Set([normTs, normJs]);
  for (const m of normalized.matchAll(HOST_ABS_REF)) {
    if (!pathOutsideProject(m[1], projectRoot)) continue;
    if (!allowed.has(normalizeAbsoluteRef(m[1]))) return false;
  }
  return true;
}

// Candidate project-local host root directories: declared adapter roots in
// the install policy plus every top-level directory expected by activation.
function collectHostRootDirs(installRoot, expectedRels) {
  const roots = new Set();
  // `.github` is shared repository infrastructure (workflows, templates),
  // not a Scopegrain-owned generated root; scanning it wholesale would flag
  // legitimate project files. Host adapters that target `.github/agents` are
  // covered by host-fragments.
  const skipRoot = (top) => !top.startsWith('.') || top === '.scopegrain'
    || top === '.git' || top === '.github';
  for (const rel of expectedRels) {
    const top = rel.split('/')[0];
    if (!skipRoot(top)) roots.add(top);
  }
  try {
    const policyAbs = path.join(installRoot, 'policy', 'native-adapters.json');
    const limited = readFileLimited(policyAbs, loadLimits().maxDocumentBytes);
    if (!limited.exceeded) {
      const doc = JSON.parse(decodeUtf8Strict(
        limited.content, 'POLICY_MALFORMED', 'native-adapters.json'));
      for (const host of Object.values(doc?.hosts ?? {})) {
        if (host === null || typeof host !== 'object') continue;
        for (const value of Object.values(host)) {
          if (typeof value !== 'string') continue;
          const m = /^(\.[A-Za-z0-9._-]+)[\\/]/.exec(value);
          if (m && !skipRoot(m[1])) roots.add(m[1]);
        }
      }
    }
  } catch { /* policy absence or malformed policy has its own check */ }
  return [...roots].sort();
}

function walkHostRoot(rootAbs, relBase, visit, state) {
  if (state.files >= HOST_ROOT_SCAN_MAX_FILES) {
    state.truncated = true;
    return;
  }
  if ((relBase.split('/').length - 1) >= HOST_ROOT_SCAN_MAX_DEPTH) {
    state.truncated = true;
    return;
  }
  let entries;
  try {
    entries = readDirBounded(rootAbs, HOST_ROOT_SCAN_MAX_FILES).entries;
  } catch {
    return;
  }
  for (const entry of entries) {
    if (state.files >= HOST_ROOT_SCAN_MAX_FILES) {
      state.truncated = true;
      return;
    }
    if (entry.isSymbolicLink()) continue;
    const abs = path.join(rootAbs, entry.name);
    const rel = relBase === '' ? entry.name : `${relBase}/${entry.name}`;
    if (entry.isDirectory()) {
      walkHostRoot(abs, rel, visit, state);
    } else if (entry.isFile()) {
      state.files += 1;
      visit(abs, rel);
    }
  }
}

// Host-root hygiene (H-03/H-04): generated host roots are machine-local
// output, never versioned source. Detect files that are not part of any
// configured activation plan (unexpected/stale generated copies) and reject
// absolute personal paths outside the project root in those files. Read-only.
function inspectHostRootHygiene(projectRoot, installRoot, expectedRels) {
  const result = {
    roots: [], filesScanned: 0, expectedFiles: expectedRels.size,
    unexpected: [], personalPaths: [], knownPluginArtifacts: [],
    truncated: false, unparsed: [],
  };
  const candidates = collectHostRootDirs(installRoot, expectedRels);
  for (const root of candidates) {
    let abs;
    try {
      abs = resolveInside(projectRoot, root, 'host root');
    } catch {
      continue;
    }
    const st = lstatOrNull(abs);
    if (!st || !st.isDirectory() || st.isSymbolicLink()) continue;
    result.roots.push(root);
    const state = { files: 0, truncated: false };
    walkHostRoot(abs, root, (fileAbs, rel) => {
      if (expectedRels.has(rel)) return;
      let text = null;
      try {
        const l = readFileLimited(fileAbs, loadLimits().maxDocumentBytes);
        if (!l.exceeded) {
          text = decodeUtf8Strict(l.content, 'MALFORMED_UTF8', rel);
        }
      } catch { /* unreadable text stays unexpected, no path evidence */ }
      if (text !== null && !text.includes('\u0000')
        && isKnownOpenCodeTelemetryArtifact(rel, text, projectRoot)) {
        result.knownPluginArtifacts.push(rel);
        return;
      }
      result.unexpected.push(rel);
      if (text === null || text.includes('\u0000')) return;
      if (containsPersonalPath(text, projectRoot)) {
        result.personalPaths.push(rel);
      }
    }, state);
    result.filesScanned += state.files;
    if (state.truncated) result.truncated = true;
  }
  result.unexpected.sort();
  result.personalPaths.sort();
  result.knownPluginArtifacts.sort();
  return result;
}

function readPolicyJson(installRoot, name) {
  const limited = readFileLimited(
    path.join(installRoot, 'policy', name), loadLimits().maxDocumentBytes);
  if (limited.exceeded) return null;
  return JSON.parse(decodeUtf8Strict(
    limited.content, 'POLICY_MALFORMED', name));
}

function permissionDenyActions(frontmatter) {
  const denied = new Set();
  let current = null;
  const commit = () => {
    if (current && current.resource && current.deny) {
      denied.add(current.action);
    }
  };
  for (const line of frontmatter.split(/\r?\n/)) {
    const action = /^\s*-\s*action:\s*["']?([A-Za-z0-9_.*-]+)["']?\s*$/
      .exec(line);
    if (action) {
      commit();
      current = { action: action[1], resource: false, deny: false };
      continue;
    }
    if (!current) continue;
    if (/^\s*resource:\s*["']?\*["']?\s*$/.test(line)) current.resource = true;
    if (/^\s*effect:\s*["']?deny["']?\s*$/.test(line)) current.deny = true;
  }
  commit();
  return denied;
}

function frontmatterBlock(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  return m ? m[1] : null;
}

// A-01: applied OpenCode read-only agents must carry the current policy
// readOnlyMcpDeny list (plus mode: subagent). Stale host files from an older
// projection silently under-deny mutating MCP tools; this read-only check
// reports the named agents and missing actions so regeneration is explicit.
function inspectOpencodeReadonlyAgents(projectRoot, installRoot) {
  const result = {
    checked: 0, agents: 0, expectedDeny: 0, stale: [],
    missing: [], absent: false, skipped: null,
  };
  let adapters;
  let variants;
  try {
    adapters = readPolicyJson(installRoot, 'native-adapters.json');
    variants = readPolicyJson(installRoot, 'native-variants.json');
  } catch (e) {
    result.skipped = `policy unavailable: ${e.code ?? e.message}`;
    return result;
  }
  const ids = Array.isArray(adapters?.readOnlyAgentIds)
    ? adapters.readOnlyAgentIds.filter((x) => typeof x === 'string') : [];
  const v2 = (variants?.hosts?.opencode ?? [])
    .find((v) => Array.isArray(v?.readOnlyMcpDeny));
  const expected = v2?.readOnlyMcpDeny ?? [];
  result.agents = ids.length;
  result.expectedDeny = expected.length;
  if (ids.length === 0 || expected.length === 0) {
    result.skipped = 'no OpenCode readOnlyMcpDeny policy declared';
    return result;
  }
  let dirAbs;
  try {
    dirAbs = resolveInside(projectRoot, '.opencode/agents',
      'opencode read-only agents');
  } catch (e) {
    result.skipped = e.code ?? 'INVALID_PATH';
    return result;
  }
  const dst = lstatOrNull(dirAbs);
  if (!dst || !dst.isDirectory() || dst.isSymbolicLink()) {
    result.absent = true;
    return result;
  }
  for (const id of ids) {
    const rel = `.opencode/agents/scopegrain-${id}.md`;
    const abs = path.join(dirAbs, `scopegrain-${id}.md`);
    let st;
    try { st = lstatOrNull(abs); } catch { continue; }
    if (!st) continue;
    if (!st.isFile() || st.isSymbolicLink()) {
      result.stale.push({ id, rel, reason: 'not a regular file' });
      continue;
    }
    result.checked += 1;
    let text;
    try {
      const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
      if (limited.exceeded) throw new Error('DOCUMENT_TOO_LARGE');
      text = decodeUtf8Strict(limited.content, 'MALFORMED_UTF8', rel);
    } catch (e) {
      result.stale.push({ id, rel, reason: e.code ?? e.message });
      continue;
    }
    const fm = frontmatterBlock(text);
    if (fm === null) {
      result.stale.push({ id, rel, reason: 'frontmatter missing' });
      continue;
    }
    const denied = permissionDenyActions(fm);
    const missing = expected.filter((tool) => !denied.has(tool));
    if (!/^\s*mode:\s*subagent\s*$/m.test(fm)) {
      result.stale.push({ id, rel, reason: 'mode: subagent missing' });
      continue;
    }
    if (missing.length > 0) {
      result.stale.push({ id, rel, missing });
      if (result.missing.length < 20) {
        result.missing.push({ id, missingCount: missing.length,
          missing: missing.slice(0, 5) });
      }
    }
  }
  return result;
}

// ctx: {projectRoot, configPath, configDir, config} from resolveContext.
// A malformed config fails in resolveContext before doctor runs.
// opts.installRoot allows tests to simulate a missing-template install.
// opts.outboxWarnThreshold overrides the early-warning threshold (>=1).
export function runDoctor(ctx, opts = {}) {
  const { projectRoot, config, configPath } = ctx;
  const installRoot = opts.installRoot || INSTALL_ROOT;
  const warnings = [];
  const checks = [];
  // Failed checks push a warning entry; severity:'warning' marks
  // non-blocking findings that count under summary.warnings, never
  // summary.failures. `extra` merges structured fields into the check.
  let failureCount = 0;
  let doctorBaseline = new Map();
  // Per-run shared read caches: the domain-boundary and experimental-module
  // checks both scan every src module, and the task-doc / evidence / artifact
  // checks re-read the same task JSON. One read per file within this doctor
  // invocation (never across invocations, so a fresh doctor run re-reads).
  const sourceTextCache = new Map();
  const readSourceText = (abs) => {
    if (sourceTextCache.has(abs)) return sourceTextCache.get(abs);
    const text = fs.readFileSync(abs, 'utf8');
    sourceTextCache.set(abs, text);
    return text;
  };
  const limitedReadCache = new Map();
  const readLimitedCached = (abs, limit = loadLimits().maxDocumentBytes) => {
    const key = `${abs}\u0000${limit}`;
    if (limitedReadCache.has(key)) return limitedReadCache.get(key);
    const limited = readFileLimited(abs, limit);
    limitedReadCache.set(key, limited);
    return limited;
  };
  const push = (name, ok, detail, extra = null) => {
    const check = { name, ok, detail, ...extra };
    if (!ok && check.fix === undefined) {
      check.fix = fixFor(name, detail);
    }
    if (!ok && check.severity === 'warning') {
      const accepted = doctorBaseline.get(name);
      if (accepted && baselineMatchesCheck(check, accepted)) {
        check.ok = true;
        check.detail = `${detail} [legacy baseline accepted: ` +
          `${accepted.reason}; approved by ${accepted.approvedBy} ` +
          `at ${accepted.approvedAt}]`;
        check.baselineAccepted = {
          reason: accepted.reason,
          approvedBy: accepted.approvedBy,
          approvedAt: accepted.approvedAt,
        };
        checks.push(check);
        return;
      }
    }
    checks.push(check);
    if (!ok) {
      warnings.push(`${name}: ${detail}`);
      if (check.severity !== 'warning') failureCount += 1;
    }
  };

  push('config', true, `valid configuration at ${configPath}`);

  // Operational state root (task 716): prefer the snapshot resolveContext
  // captured; hand-built ctxs recompute from their global fields. Every
  // paths.state-derived check below resolves under this root (project
  // root when local — byte-identical to pre-716 — global subtree when the
  // baseline arbitrates global). A computation failure degrades to the
  // legacy local root so the pre-existing checks still report as before;
  // the global-state check then declares the malformed resolution.
  let operational = null;
  try {
    operational = (ctx.operationalState !== null
      && typeof ctx.operationalState === 'object')
      ? ctx.operationalState
      : resolveOperationalState({
        projectRoot, stateRel: config.paths.state,
        globalStateRoot: typeof ctx.globalStateRoot === 'string'
          ? ctx.globalStateRoot : null,
        globalProjectRel: typeof ctx.globalProjectRel === 'string'
          ? ctx.globalProjectRel : null,
      });
  } catch (e) {
    operational = {
      source: 'local', reason: 'global-state-malformed', explicit: Boolean(ctx.globalStateRoot),
      registered: false, rootAbs: projectRoot, stateRel: config.paths.state,
      stateAbs: null, localStateAbs: null, globalStateAbs: null,
      errorCode: e.code ?? 'GLOBAL_STATE_MALFORMED',
      divergence: { status: 'malformed', localDiverged: [], globalDiverged: [], conflicts: [] },
    };
  }
  const stateRootAbs = typeof operational.rootAbs === 'string'
    ? operational.rootAbs : projectRoot;
  doctorBaseline = loadDoctorBaseline(stateRootAbs, config.paths.state);
  const explicitGlobal = Boolean(ctx.globalStateRoot) || operational.explicit === true;
  if (explicitGlobal) {
    const d = operational.divergence ?? {};
    const named = (list) => (Array.isArray(list) && list.length > 0
      ? ` [${list.slice(0, 3).join(', ')}${list.length > 3 ? `, +${list.length - 3} more` : ''}]`
      : '');
    const reason = operational.reason;
    let detail;
    let ok;
    let extra = {
      source: operational.source, reason,
      divergence: {
        status: d.status ?? 'unknown',
        localDiverged: d.localDiverged ?? [],
        globalDiverged: d.globalDiverged ?? [],
        conflicts: d.conflicts ?? [],
      },
    };
    if (reason === 'diverged-fallback-local') {
      ok = false;
      detail = 'local and global operational state diverged from the '
        + `mirror baseline${named(d.conflicts)}; reads resolve locally `
        + '(declared fallback), journal writes are suspended';
    } else if (reason === 'global-state-malformed') {
      ok = false;
      extra.errorCode = operational.errorCode ?? 'GLOBAL_STATE_MALFORMED';
      // Malformed global state needs restoration, not a sync: a
      // register/mirror pass reads the same corrupt registry/baseline
      // and would fail (or worse, trust it) instead of repairing it.
      extra.fix = 'restore or repair the malformed global state — the '
        + 'projects registry or the mirror baseline under '
        + 'SCOPEGRAIN_HOME — or remove the corrupt global state and '
        + 'create it again; doctor never rewrites global state, and '
        + 'journal writes stay suspended until the global state is '
        + 'repaired';
      detail = 'global operational state is malformed '
        + `(${extra.errorCode}); reads resolve locally (declared `
        + 'fallback), journal writes are suspended';
    } else if (operational.source === 'global') {
      ok = true;
      detail = `operational state resolves to the global subtree (${reason})`;
    } else {
      ok = false;
      extra.severity = 'warning';
      detail = `operational state resolves locally (${reason})`
        + `${named(d.localDiverged)}${named(d.conflicts)}`
        + (reason === 'local-ahead-stale-mirror'
          ? '; mirror is stale — re-register to sync (copy-and-keep)'
          : '');
    }
    push('global-state', ok, detail, extra);
  }

  // Catalog integrity surfaces explicitly (projection drift, corrupt
  // profiles, missing resources are needs-attention, never repaired).
  // One validated install catalog is retained and reused by the later
  // upgrade comparison and docs drift checks instead of re-parsing and
  // re-reading every resource three times (P-02 wave).
  let installCatalog = null;
  let catOk = true;
  try {
    installCatalog = loadCatalog({ installRoot });
    push('catalog', true,
      `${installCatalog.entries.length} catalog entries validated`);
  } catch (e) {
    catOk = false;
    push('catalog', false, e?.message ?? String(e));
  }

  // Workspace snapshot is a SEPARATE check from the installation catalog:
  // an old-but-valid pin is an upgrade notice, never corruption.
  let workspace = null;
  let upgradeAvailable = null;
  let eccPinUpgradeAvailable = null;
  try {
    workspace = loadWorkspaceCatalog({ projectRoot, configDir: ctx.configDir });
    const overrideCount = workspace.overrides ?? 0;
    push('workspace-catalog', true,
      `snapshot integrity ${workspace.integrity} (${workspace.entries.length} entries`
      + `${overrideCount > 0 ? `, ${overrideCount} local override(s)` : ''})`);
    // Local rules overlay: owner-authored rules under rules/local/ are
    // un-pinned by design — report the count so the layer is visible.
    push('rule-overlay', true,
      `${workspace.localRules ?? 0} local overlay rule(s) under rules/local/`);
    // Advisory rule lint — warnings only, never a failure. Overlapping
    // activation.globs with differing enforcement, non-active siblings
    // covering the same files, and manifest deps on filtered rules.
    // A rule whose meta cannot hydrate (malformed frontmatter, drift)
    // degrades to a lint warning — it must not misattribute itself as a
    // workspace-catalog failure or suppress this check.
    const lintRulesMeta = [];
    const lint = [];
    for (const e of workspace.entries.filter((x) => x.kind === 'rule')) {
      try {
        const r = getResource('rule', e.id, { catalog: workspace });
        lintRulesMeta.push({ id: e.id, meta: r.meta,
          origin: e.overlay === 'local' ? 'local'
            : e.bundle !== undefined ? 'mounted' : 'canonical' });
      } catch (le) {
        lint.push(`rule ${e.id}: meta unreadable (${le.code})`);
      }
    }
    // Deps are declared as written — including aliases. Canonicalize
    // so an alias dep is judged by its target's status, not reported
    // as an unknown rule.
    const canonRuleDep = (rid) =>
      resolveCatalogEntry(workspace, 'rule', rid).entry?.id ?? rid;
    const lintDeps = workspace.entries
      .filter((e) => e.kind === 'command')
      .map((e) => ({ id: `command/${e.id}`,
        rules: (e.rules ?? []).map(canonRuleDep) }));
    for (const e of workspace.entries
      .filter((x) => x.kind === 'profile')) {
      try {
        const p = getResource('profile', e.id, { catalog: workspace });
        lintDeps.push({ id: `profile/${e.id}`,
          rules: (validateProfile(e.id, p.content).rules ?? [])
            .map(canonRuleDep) });
      } catch (pe) {
        // Snapshot profiles already fail their own catalog checks, but
        // a mounted profile's body is not schema-checked at mount —
        // flag it rather than linting as if it declared nothing.
        lint.push(`profile ${e.id}: deps unreadable (${pe.code})`);
      }
    }
    lint.push(...lintRules({ rules: lintRulesMeta,
      commands: lintDeps }));
    push('rule-lint', lint.length === 0,
      lint.length === 0 ? 'no rule contradictions or stale deps'
        : `${lint.length} advisory warning(s): ${lint.join(' | ')}`,
      lint.length === 0 ? null : { severity: 'warning' });
    if (workspace.snapshotVersion === 1) {
      push('workspace-catalog', false,
        'legacy-unpinned snapshot: no sha256 coverage; upgrade recommended');
    }
  } catch (e) {
    push('workspace-catalog', false, `${e.code}: ${e.message}`);
  }
  if (workspace && workspace.snapshotVersion === 2 && catOk) {
    try {
      // The expected manifest must be the one THIS project would mount: a
      // persisted preset (config.catalog.selection, task 750) bounds the
      // projection exactly like init/update, so a minimal snapshot is not
      // reported as a perpetual upgrade against the full catalog. `catalog
      // check` keeps validating the complete installation manifest above.
      const expectedFiles = catalogFiles({
        catalog: installCatalog,
        selection: resolveConfigSelection(installCatalog, config),
      });
      const expectedManifest = JSON.parse(expectedFiles.find(
        (f) => f.rel === 'catalog.json').content);
      // Exclude the mounted layer — mounted entries are appended by
      // mergeMounted AFTER the snapshot manifest and would make this
      // comparison diverge permanently (false 'upgrade' every doctor
      // run once any bundle is mounted).
      // Exclude mounted AND local-overlay layers — both are appended
      // after the snapshot manifest and would make this comparison
      // diverge permanently.
      const snapshotEntries = workspace.entries.slice(
        0, workspace.entries.length
          - (workspace.mounted ?? 0) - (workspace.localRules ?? 0));
      const snapshotManifest = {
        schemaVersion: workspace.snapshotVersion,
        entries: snapshotEntries.map((e) => ({
          ...e, sha256: e.sha256.toLowerCase(),
        })),
        aliases: workspace.aliases,
      };
      // Compare both directions and include metadata/aliases, not only
      // hashes of entries that still exist in the workspace.
      upgradeAvailable = !isDeepStrictEqual(
        snapshotManifest, expectedManifest);
      if (upgradeAvailable) {
        push('upgrade', false,
          'snapshot differs from this installation; pin integrity is valid, explicit review required');
      }
    } catch (e) {
      push('upgrade', false, `cannot compare versions: ${e.message}`);
    }
  } else if (workspace && workspace.snapshotVersion === 1) {
    upgradeAvailable = null;
  }

  // Mounted bundles audit (task 569): the mounted layer is proven by
  // records that must agree — mounted-catalog.json (what the
  // workspace catalog merged), each bundle's install provenance (what
  // was installed, incl. its source pin), and the dist journal (the
  // CAS-chained append-only trail whose newest mounted-catalog sha256
  // must equal the file's current bytes). The provenance bytes
  // themselves must match the newest bundle-install CAS anchor for
  // that rel in the journal (task 569-R3) — a provenance edited to
  // bless drifted bytes diverges from its anchor — and a declared
  // source pin must agree symmetrically on the mounted entries and
  // the journal mount/install records (deleting the pin on any side
  // is reported, never a silent pass). A staged ECC packs manifest
  // whose pin differs from a mounted bundle's pin is an upgrade
  // signal (warning, never corruption): the mounted pin stays until
  // the owner uninstalls and re-mounts.
  {
    try {
      const mounted = loadMounted(ctx);
      const byBundle = new Map();
      for (const e of mounted.entries) {
        if (!byBundle.has(e.bundle)) byBundle.set(e.bundle, []);
        byBundle.get(e.bundle).push(e);
      }
      const journal = readDistJournal(ctx);
      const problems = [];
      if (journal.chain !== 'valid' && journal.chain !== 'empty') {
        problems.push(`dist journal chain is ${journal.chain}`);
      }
      const mountedAbs = resolveInside(projectRoot,
        configRel(ctx, 'mounted-catalog.json'), 'mounted catalog');
      const mst = lstatOrNull(mountedAbs);
      const latestMounted = [...journal.entries].reverse()
        .find((e) => e.registry === 'mounted-catalog');
      if (mst && latestMounted) {
        const limited = readFileLimited(mountedAbs,
          loadLimits().maxDocumentBytes);
        const digest = limited.exceeded ? null
          : crypto.createHash('sha256').update(limited.content)
            .digest('hex');
        if (digest !== latestMounted.newSha256) {
          problems.push('mounted-catalog.json sha256 diverges from '
            + 'the latest dist-journal mounted-catalog entry');
        }
      } else if (!mst && latestMounted) {
        problems.push('mounted-catalog.json is missing while the '
          + 'dist journal records mounted-catalog writes');
      } else if (mst && !latestMounted && mounted.entries.length > 0) {
        problems.push('mounted-catalog.json has entries but no dist-'
          + 'journal record; the mounted layer is not auditable');
      }
      // Staged ECC packs (default staging only): a manifest whose pin
      // differs from a mounted bundle's pin signals an available
      // upgrade. Absent staging means nothing to compare — declared,
      // never guessed.
      let stagedPin = null;
      const stagedPacks = new Map();
      const manAbs = resolveInside(projectRoot,
        configRel(ctx, 'ecc-packs/manifest.json'), 'ECC packs manifest');
      const manSt = lstatOrNull(manAbs);
      if (manSt && manSt.isFile() && !manSt.isSymbolicLink()) {
        try {
          const limited = readFileLimited(manAbs,
            loadLimits().maxDocumentBytes);
          if (limited.exceeded) throw new Error('exceeds limit');
          const man = JSON.parse(decodeUtf8Strict(limited.content,
            'MALFORMED', 'ecc-packs/manifest.json'));
          if (man === null || typeof man !== 'object'
              || !Array.isArray(man.packs)
              || typeof man.source?.pinnedSha !== 'string') {
            throw new Error('invalid shape');
          }
          stagedPin = man.source.pinnedSha;
          for (const p of man.packs) {
            if (p && typeof p.id === 'string') stagedPacks.set(p.id, p);
          }
        } catch (e) {
          problems.push(`ecc-packs/manifest.json malformed: ${e.message}`);
        }
      }
      const bundles = [];
      const upgrades = [];
      for (const bundleId of [...byBundle.keys()].sort()) {
        const entries = byBundle.get(bundleId);
        const pins = [...new Set(entries
          .map((e) => e.sourcePin).filter((p) => typeof p === 'string'))];
        if (pins.length > 1) {
          problems.push(`bundle '${bundleId}' mounted entries carry `
            + `divergent source pins (${pins.join(', ')})`);
        }
        const mountedPin = pins.length === 1 ? pins[0] : null;
        let prov = null;
        let provPin = null;
        try {
          prov = loadProvenance(ctx, bundleId);
        } catch (e) {
          problems.push(`bundle '${bundleId}': ${e.code}: ${e.message}`);
        }
        if (prov) {
          provPin = typeof prov.source?.pinnedSha === 'string'
            ? prov.source.pinnedSha : null;
          // Provenance CAS anchor (task 569-R3): the live
          // provenance.json bytes must equal the newest bundle-install
          // anchor for that rel; a re-blessed provenance (edited to
          // bless drifted clean bytes) or a missing anchor in the
          // retained journal is reported, never silently trusted.
          let anchorEntry = null;
          try {
            anchorEntry = verifyBundleProvenanceAnchor(ctx, bundleId,
              journal).anchor;
          } catch (e) {
            problems.push(`bundle '${bundleId}' provenance anchor: `
              + `${e.code}: ${e.message}`);
          }
          const provEntries = Array.isArray(prov.entries)
            ? prov.entries : [];
          for (const e of entries) {
            const pe = provEntries.find((x) => x !== null
              && typeof x === 'object'
              && `${x.kind}/${x.id}`.toLowerCase()
                === `${e.kind}/${e.id}`.toLowerCase());
            if (!pe) {
              problems.push(`mounted ${e.kind}/${e.id} absent from `
                + `bundle '${bundleId}' provenance`);
            } else if (pe.sha256 !== e.sha256) {
              problems.push(`mounted ${e.kind}/${e.id} sha256 diverges `
                + `from bundle '${bundleId}' provenance`);
            }
          }
          const mountEntry = [...journal.entries].reverse().find(
            (x) => x.op === 'bundle-mount' && x.id === bundleId);
          if (!mountEntry) {
            problems.push(`bundle '${bundleId}' is mounted without a `
              + 'dist-journal bundle-mount record');
          }
          // Pin symmetry (task 569-R3): a pin declared in provenance
          // must appear identically on every mounted entry and on the
          // journal bundle-mount and bundle-install records. A pin
          // deleted from provenance while mounted/journal records
          // still carry one is the same asymmetry in reverse. Absence
          // or divergence on any side is reported — deleting the pin
          // on one side no longer evades the check.
          const pinShown = (v) => typeof v === 'string' ? v : 'absent';
          if (provPin !== null) {
            for (const e of entries) {
              if (e.sourcePin !== provPin) {
                problems.push(`bundle '${bundleId}' mounted `
                  + `${e.kind}/${e.id} sourcePin ${pinShown(e.sourcePin)} `
                  + `diverges from provenance pin ${provPin}`);
              }
            }
            if (mountEntry && mountEntry.sourcePin !== provPin) {
              problems.push(`bundle '${bundleId}' dist-journal mount `
                + `sourcePin ${pinShown(mountEntry.sourcePin)} diverges `
                + `from provenance pin ${provPin}`);
            }
            if (anchorEntry && anchorEntry.sourcePin !== provPin) {
              problems.push(`bundle '${bundleId}' dist-journal install `
                + `sourcePin ${pinShown(anchorEntry.sourcePin)} diverges `
                + `from provenance pin ${provPin}`);
            }
          } else {
            if (mountedPin !== null) {
              problems.push(`bundle '${bundleId}' mounted sourcePin `
                + `${mountedPin} diverges from provenance `
                + '(no pin declared)');
            }
            if (mountEntry
                && typeof mountEntry.sourcePin === 'string') {
              problems.push(`bundle '${bundleId}' dist-journal mount `
                + `sourcePin ${mountEntry.sourcePin} diverges from `
                + 'provenance (no pin declared)');
            }
            if (anchorEntry
                && typeof anchorEntry.sourcePin === 'string') {
              problems.push(`bundle '${bundleId}' dist-journal install `
                + `sourcePin ${anchorEntry.sourcePin} diverges from `
                + 'provenance (no pin declared)');
            }
          }
        }
        const pin = mountedPin ?? provPin;
        bundles.push({ id: bundleId, entries: entries.length,
          sourcePin: pin });
        if (stagedPacks.has(bundleId) && pin !== null
            && stagedPin !== null && pin !== stagedPin) {
          upgrades.push(`bundle '${bundleId}' mounted at pin ${pin}; `
            + `staged ECC packs at pin ${stagedPin}`);
        }
      }
      eccPinUpgradeAvailable = bundles.length === 0 ? null
        : upgrades.length > 0;
      const extra = {
        bundles,
        journalChain: journal.chain,
        upgradeAvailable: upgrades.length > 0,
        ...(stagedPin !== null ? { stagedPin } : {}),
      };
      if (problems.length > 0) {
        push('mounted-bundles', false, problems.join(' | '), extra);
      } else if (upgrades.length > 0) {
        // A staged pin that differs is an available upgrade signal,
        // not corruption: warning severity so it never counts as a
        // failure.
        push('mounted-bundles', false,
          'upgrade available when the source pin changed: '
            + `${upgrades.join(' | ')}; mounted pins are unchanged `
            + 'until the bundle is reinstalled and remounted',
          { ...extra, severity: 'warning' });
      } else if (bundles.length === 0) {
        push('mounted-bundles', true, 'no mounted bundles', extra);
      } else {
        const pinned = bundles.filter((b) => b.sourcePin !== null)
          .map((b) => `${b.id} @ ${b.sourcePin}`);
        push('mounted-bundles', true,
          `${bundles.length} mounted bundle(s) auditable in the dist `
            + `journal (chain ${journal.chain})`
            + (pinned.length > 0 ? `; source pins: ${pinned.join(', ')}` : ''),
          extra);
      }
    } catch (e) {
      push('mounted-bundles', false, `${e.code}: ${e.message}`);
    }
  }

  // Required installed templates must exist to produce/verify generated files.
  let templatesOk = true;
  const templatesDir = path.join(installRoot, 'templates');
  for (const rel of REQUIRED_TEMPLATES) {
    const st = lstatOrNull(path.join(templatesDir, ...rel.split('/')));
    if (!st || !st.isFile()) {
      templatesOk = false;
      push('templates', false, `missing template ${rel}`);
    }
  }
  if (templatesOk) push('templates', true, 'required templates installed');

  // B-04: these optional folder keys are declared and validated in config but
  // have no runtime consumer yet; report that state explicitly (absence stays
  // acceptable, never a failure) instead of implying a live store.
  const DECLARED_ONLY_PATH_KEYS = new Set([
    'strategy', 'avance', 'wiki', 'references',
  ]);
  for (const key of ALL_PATH_KEYS) {
    const rel = config.paths[key];
    const abs = resolveInside(projectRoot, rel, `paths.${key}`);
    const s = statusOf(abs);
    const declaredOnly = PATH_KEYS_OPTIONAL.includes(key)
      && DECLARED_ONLY_PATH_KEYS.has(key);
    push(`paths.${key}`, s === 'directory' || s === 'missing',
      `${rel} -> ${s}${declaredOnly
        ? ' (optional declared path; no runtime consumer)' : ''}`,
      declaredOnly ? { optional: true, runtimeConsumer: false } : {});
  }

  // Compare every generated file's bytes against what init would produce
  // today. config.json and discovery.json are exempt: preserved re-init
  // bytes are legitimate, and fingerprint freshness is checked separately.
  const cfgDir = configDirOf(configPath);
  const discoveryRel = cfgDir === '.' ? 'discovery.json' : `${cfgDir}/discovery.json`;
  const discoveryAbs = resolveInside(projectRoot, discoveryRel);

  // discovery.json is required as a valid record: present regular file,
  // parseable JSON, schemaVersion 1, fingerprint matching the config.
  {
    const st = lstatOrNull(discoveryAbs);
    if (!st || st.isSymbolicLink() || !st.isFile()) {
      push('discovery', false, `${discoveryRel} -> ${statusOf(discoveryAbs)}`);
    } else {
      let rec;
      try {
        const limited = readFileLimited(
          discoveryAbs, loadLimits().maxDocumentBytes);
        if (limited.exceeded) {
          push('discovery', false, `${discoveryRel} exceeds document limit`);
        } else {
          rec = JSON.parse(decodeUtf8Strict(
            limited.content, 'MALFORMED_JSON', discoveryRel));
        }
      } catch {
        push('discovery', false, `${discoveryRel} contains malformed JSON`);
      }
      if (rec !== undefined) {
        if (rec === null || typeof rec !== 'object' || Array.isArray(rec)) {
          push('discovery', false, `${discoveryRel} must contain an object`);
        } else if (rec.schemaVersion !== 1) {
          push('discovery', false, `${discoveryRel} schemaVersion is not 1`);
        } else if (rec.fingerprint !== config.discovery.fingerprint) {
          push('discovery', false,
            `${discoveryRel} fingerprint does not match config`);
        } else {
          push('discovery', true, `${discoveryRel} valid record`);
        }
      }
    }
  }

  let expected = [];
  try {
    const plan = buildInitPlan({
      projectRoot,
      configRel: configPath,
      config,
      configContent: (() => {
        const l = readFileLimited(resolveInside(projectRoot, configPath),
          loadLimits().maxDocumentBytes);
        return l.exceeded ? undefined : l.content;
      })(),
      templatesDir,
      installRoot,
      discovery: null,
      discoveryContent: (st => (st && st.isFile() && !st.isSymbolicLink()
        ? (() => {
          const l = readFileLimited(discoveryAbs, loadLimits().maxDocumentBytes);
          return l.exceeded ? undefined : l.content;
        })() : undefined))(lstatOrNull(discoveryAbs)),
    });
    expected = plan.files;
  } catch (e) {
    push('generated', false, `cannot regenerate expected files: ${e.message}`);
  }
  // One verifiedDirs set for the whole generated-files comparison (P-02b):
  // shared directory prefixes are lstat'ed once per operation while every
  // leaf is still re-checked by resolveInside and the byte compare. The
  // leaf stat produced by that check is handed back in generatedLeafStats
  // so the comparison itself does not lstat the same leaf twice.
  const generatedVerifiedDirs = new Set();
  const generatedLeafStats = new Map();
  for (const f of expected) {
    if (f.rel === configPath || f.rel === discoveryRel) continue;
    const abs = resolveInside(projectRoot, f.rel, 'path',
      { verifiedDirs: generatedVerifiedDirs, leafStats: generatedLeafStats });
    const st = generatedLeafStats.has(abs)
      ? generatedLeafStats.get(abs) : lstatOrNull(abs);
    generatedLeafStats.delete(abs);
    const s = statStatus(st);
    if (s !== 'file') {
      push('generated', false, `${f.rel} -> ${s}`);
    } else {
      const isMd = f.rel === 'AGENTS.md' || f.rel === 'CLAUDE.md';
      let same;
      try {
        const incomingBuf = Buffer.isBuffer(f.content)
          ? f.content : Buffer.from(f.content);
        // Marker pre-check: bytes carrying neither managed marker cannot hold
        // a managed section, so the document is not decoded just to learn
        // that. The strict UTF-8 invariant is kept with a native validation
        // pass (isUtf8 accepts exactly the roundtrippable sequences).
        const carriesMarker = incomingBuf.includes(MANAGED_BEGIN)
          || incomingBuf.includes(MANAGED_END);
        const incomingText = carriesMarker
          ? decodeUtf8Strict(incomingBuf, 'MANAGED_MALFORMED', f.rel)
          : null;
        if (incomingText === null && !isUtf8(incomingBuf)) {
          throw new Error(`${f.rel} is not roundtrippable UTF-8`);
        }
        if (incomingText !== null && hasManagedSection(incomingText)) {
          // Files that opted into managed refresh are judged on the managed
          // body alone: every byte outside the markers is user content.
          const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
          const diskText = limited.exceeded ? null
            : decodeUtf8Strict(limited.content, 'MANAGED_MALFORMED', f.rel)
              .replace(/\r\n/g, '\n');
          same = diskText !== null && hasManagedSection(diskText)
            ? managedEquals(diskText, managedBody(incomingText))
            : bytesEqualOnDisk(abs, f.content,
              { allowCRLF: isMd, stat: st });
        } else {
          same = bytesEqualOnDisk(abs, f.content,
            { allowCRLF: isMd, stat: st });
        }
      } catch {
        push('generated', false, `${f.rel} -> read failed during compare`);
        continue;
      }
      if (!same) {
        // When the workspace snapshot is healthy V2 and this difference is
        // version-only, label it upgrade-or-local-edit, not corruption.
        const label = upgradeAvailable
          ? 'upgrade-or-local-edit'
          : 'content differs from generated fragment';
        push('generated', false, `${f.rel} -> ${label}`);
      }
    }
  }
  if (expected.length > 0
      && !warnings.some((w) => w.startsWith('generated'))) {
    push('generated', true, 'generated files match current fragments');
  }

  // Lifecycle diagnostics (read-only): workspace enrollment and journal
  // head. These report state only; recovery stays with journal recovery.
  {
    const stateRel = config.paths.state;
    const wsRel = workspaceFileRel(ctx);
    const wsAbs = resolveInside(stateRootAbs, wsRel, 'workspace file');
    const wst = lstatOrNull(wsAbs);
    if (!wst) {
      push('workspace-enrollment', true, 'not enrolled');
    } else if (wst.isSymbolicLink() || !wst.isFile()) {
      push('workspace-enrollment', false, `${wsRel} is not a regular file`);
    } else {
      try {
        const limited = readFileLimited(wsAbs, loadLimits().maxDocumentBytes);
        if (limited.exceeded) {
          push('workspace-enrollment', false,
            `${wsRel} exceeds document limit`);
        } else {
          const ws = validateWorkspace(JSON.parse(decodeUtf8Strict(
            limited.content, 'MALFORMED_JSON', wsRel)));
          push('workspace-enrollment', true,
            `enrolled revision ${ws.revision} (${ws.areas.length} areas)`);
        }
      } catch (e) {
        push('workspace-enrollment', false, `${e.code}: ${e.message}`);
      }
    }

    const journalRel = `${stateRel}/journal`;
    const jAbs = resolveInside(stateRootAbs, journalRel, 'journal');
    const jst = lstatOrNull(jAbs);
    if (!jst) {
      push('journal', true, 'no journal');
    } else if (jst.isSymbolicLink() || !jst.isDirectory()) {
      push('journal', false, `${journalRel} is not a directory`);
    } else {
      const headAbs = resolveInside(
        stateRootAbs, `${journalRel}/head.json`, 'journal head');
      const hst = lstatOrNull(headAbs);
      if (!hst) {
        const hasHistory = ['operations', 'outbox',
          'archive/operations'].some((rel) => {
          const dAbs = path.join(jAbs, ...rel.split('/'));
          const dst = lstatOrNull(dAbs);
          if (!dst) return false;
          if (!dst.isDirectory() || dst.isSymbolicLink()) return true;
          try {
            return readDirBounded(dAbs, 1).entries.length > 0;
          } catch {
            return true; // unreadable history counts as present
          }
        });
        push('journal', !hasHistory, hasHistory
          ? 'journal head is missing while history exists'
          : 'no recorded operations');
      } else if (hst.isSymbolicLink() || !hst.isFile()) {
        push('journal', false, 'journal head is not a regular file');
      } else {
        try {
          const limited = readFileLimited(headAbs, loadLimits().maxDocumentBytes);
          if (limited.exceeded) {
            push('journal', false, 'journal head exceeds document limit');
          } else {
            const head = JSON.parse(decodeUtf8Strict(
              limited.content, 'JOURNAL_MALFORMED', 'journal head'));
            if (head === null || typeof head !== 'object' || Array.isArray(head)
                || head.schemaVersion !== 1) {
              push('journal', false, 'journal head has invalid fields');
            } else if (head.activeOperation !== null
                && head.activeOperation !== undefined) {
              push('journal', false,
                'journal has an active operation; explicit recovery required');
            } else {
              // Pending visibility: trust the maintained counter when
              // present; legacy heads without it fall back to a bounded
              // outbox count, exactly like countJournalPending. The age
              // scan is capped and lstat-based (never follows links).
              const journalPolicy = loadJournalPolicy();
              const warningThreshold = outboxWarningThreshold(
                journalPolicy.maxPendingOperations,
                opts.outboxWarnThreshold);
              let pending = Number.isSafeInteger(head.pendingOperations)
                ? head.pendingOperations : null;
              let oldest = null;
              const oAbs = path.join(jAbs, 'outbox');
              const ost = lstatOrNull(oAbs);
              if (ost && ost.isDirectory() && !ost.isSymbolicLink()) {
                const capped = readDirBounded(
                  oAbs, journalPolicy.maxPendingOperations).entries
                  .filter((e) => e.name.endsWith('.json')
                    && e.isFile() && !e.isSymbolicLink());
                if (pending === null) pending = capped.length;
                if (pending > 0) {
                  let min = null;
                  for (const entry of capped) {
                    try {
                      const s = fs.lstatSync(path.join(oAbs, entry.name));
                      if (min === null || s.mtimeMs < min) min = s.mtimeMs;
                    } catch { /* raced away under the scan */ }
                  }
                  if (min !== null) oldest = new Date(min).toISOString();
                }
              } else if (pending === null) {
                pending = 0;
              }
              const detail = pending
                ? `journal idle; ${pending} pending projection(s)`
                  + (oldest ? `, oldest index ${oldest}` : '')
                : 'journal idle';
              if (pending !== null
                  && pending >= journalPolicy.maxPendingOperations) {
                push('journal', false,
                  `${detail}; at pending capacity — projections cannot drain `
                  + 'further until acked or retired (journal compact)',
                  { severity: 'warning',
                    pending,
                    oldest,
                    threshold: warningThreshold,
                    maxPendingOperations: journalPolicy.maxPendingOperations });
              } else if (pending !== null
                  && pending >= warningThreshold) {
                push('journal', false,
                  `${detail}; above outbox warning threshold `
                  + `(${warningThreshold} = 1% of `
                  + `${journalPolicy.maxPendingOperations}) — review and `
                  + 'decide: `scopegrain vantadb sync --project . --apply` '
                  + 'or `scopegrain journal compact --project . '
                  + '--retire-pending --reason TEXT --apply`',
                  { severity: 'warning',
                    pending,
                    oldest,
                    threshold: warningThreshold,
                    maxPendingOperations: journalPolicy.maxPendingOperations });
              } else if (pending !== null && pending > 0 && oldest !== null
                  && outboxAgeExceeded(oldest, opts.outboxMaxAgeDays)) {
                const ageDays = Number.isFinite(opts.outboxMaxAgeDays)
                  && opts.outboxMaxAgeDays > 0
                  ? opts.outboxMaxAgeDays : OUTBOX_DEFAULT_MAX_AGE_DAYS;
                push('journal', false,
                  `${detail}; oldest pending index is older than `
                  + `${ageDays} day(s) — review and decide: `
                  + '`scopegrain vantadb sync --project . --apply` or '
                  + '`scopegrain journal compact --project . '
                  + '--retire-pending --reason TEXT --apply`',
                  { severity: 'warning',
                    pending,
                    oldest,
                    ageThresholdDays: ageDays,
                    threshold: warningThreshold,
                    maxPendingOperations: journalPolicy.maxPendingOperations });
              } else {
                push('journal', true, detail);
              }
            }
          }
        } catch (e) {
          push('journal', false, `journal head unreadable: ${e.message}`);
        }
      }
    }
  }

  // Operational state health (read-only): integrity of mutable state that
  // each subsystem otherwise only validates on first use. Absence is OK;
  // corruption is a failure — the same fail-closed posture as the writers.

  {
    const major = Number(process.versions.node.split('.')[0]);
    push('runtime', major >= 22,
      `node ${process.versions.node} (requires >=22)`);
  }

  // Canonical install policies: runtime loads them lazily, so corruption
  // would surface inside an unrelated check instead of with its own name.
  {
    const policyDir = path.join(installRoot, 'policy');
    // The checked set is derived from the directory itself (H-22): the
    // canonical list above is the required minimum — a missing canonical
    // file still fails by name — but every other *.json policy file
    // actually present is parsed too, and the success detail counts the
    // files really checked. A hardcoded subtotal drifts silently as
    // policy/ grows (the detail once said 7 while policy/ held 11).
    const discovered = [];
    {
      const st = lstatOrNull(policyDir);
      if (st && st.isDirectory() && !st.isSymbolicLink()) {
        try {
          for (const e of readDirBounded(policyDir, MAX_LIST).entries) {
            if (e.isFile() && e.name.endsWith('.json')
                && !POLICY_FILES.includes(e.name)) {
              discovered.push(e.name);
            }
          }
        } catch { /* the canonical loop below reports the missing files */ }
      }
    }
    discovered.sort();
    const policyFiles = [...POLICY_FILES, ...discovered];
    const bad = [];
    for (const rel of policyFiles) {
      const abs = path.join(policyDir, rel);
      const st = lstatOrNull(abs);
      if (!st || st.isSymbolicLink() || !st.isFile()) {
        bad.push(`${rel}: missing`);
        continue;
      }
      try {
        const l = readFileLimited(abs, loadLimits().maxDocumentBytes);
        if (l.exceeded) { bad.push(`${rel}: exceeds limit`); continue; }
        const doc = JSON.parse(decodeUtf8Strict(
          l.content, 'POLICY_MALFORMED', rel));
        if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
          bad.push(`${rel}: not an object`);
        }
      } catch { bad.push(`${rel}: malformed`); }
    }
    if (bad.length === 0) {
      // Declared gate scope, read through the validating loader so the
      // report repeats the enum the runtime enforces instead of a raw file
      // byte. A policy that parses but violates its own schema fails here
      // with this check's name rather than inside an unrelated command
      // that lazily loads the limits. The detail states the uncovered
      // classes explicitly: a declared coverage must never read as a
      // sandbox over shell, network or MCP tools.
      try {
        const gateCoverage = loadLimits({ policyDir }).gateCoverage
          ?? GATE_COVERAGE_DEFAULT;
        push('policy', true,
          `${policyFiles.length} policy files parse; `
          + `gateCoverage=${gateCoverage} `
          + (gateCoverage === 'full'
            ? '(edit+exec tools are evaluated where a hook surface is '
              + 'wired; network, MCP and host UI tools are not intercepted)'
            : '(shell, network and MCP tools are not intercepted)'),
          { gateCoverage });
      } catch (e) {
        push('policy', false,
          `policy schema invalid: ${e.code ?? 'ERROR'}: ${e.message}`);
      }
    } else {
      for (const b of bad) push('policy', false, b);
    }
  }

  // Journal internals beyond the head: component counts plus outbox
  // index parseability.
  {
    const journalAbs = resolveInside(
      stateRootAbs, `${config.paths.state}/journal`, 'journal');
    const jst = lstatOrNull(journalAbs);
    if (jst && jst.isDirectory() && !jst.isSymbolicLink()) {
      const countDir = (rel) => {
        const dAbs = path.join(journalAbs, ...rel.split('/'));
        const st = lstatOrNull(dAbs);
        if (!st || !st.isDirectory() || st.isSymbolicLink()) return null;
        return readDirBounded(dAbs, MAX_LIST).entries.length;
      };
      const counts = `ops=${countDir('operations') ?? '-'}`
        + ` outbox=${countDir('outbox') ?? '-'}`
        + ` archived=${countDir('archive/operations') ?? '-'}`;
      const outboxAbs = path.join(journalAbs, 'outbox');
      const bad = [];
      const ost = lstatOrNull(outboxAbs);
      if (ost && ost.isDirectory() && !ost.isSymbolicLink()) {
        for (const e of readDirBounded(outboxAbs, MAX_LIST).entries) {
          if (!e.isFile()) continue;
          const f = path.join(outboxAbs, e.name);
          try {
            const fst = lstatOrNull(f);
            if (!fst || fst.isSymbolicLink() || !fst.isFile()) throw 0;
            const l = readFileLimited(f, loadLimits().maxDocumentBytes);
            if (l.exceeded) throw 0;
            const doc = JSON.parse(decodeUtf8Strict(
              l.content, 'JOURNAL_MALFORMED', e.name));
            if (doc === null || typeof doc !== 'object'
                || Array.isArray(doc)) throw 0;
          } catch { bad.push(e.name); }
        }
      }
      if (bad.length === 0) {
        push('journal-internals', true, counts);
      } else {
        push('journal-internals', false,
          `${counts}; malformed outbox entries: ${bad.join(', ')}`);
      }
      const tmp = [];
      for (const e of readDirBounded(journalAbs, MAX_LIST).entries) {
        if (e.isFile() && /^\.(?:head|intent)-[^/]+\.tmp$/.test(e.name)) {
          tmp.push(e.name);
        }
      }
      push('journal-tmp', tmp.length === 0,
        tmp.length === 0 ? 'no orphan temp files'
          : `${tmp.length} orphan temp file(s), interrupted journal write: `
            + `${tmp.slice(0, 5).join(', ')}`,
        tmp.length === 0 ? null : { severity: 'warning' });
    }
  }

  // Derived structure index freshness (task 85e6d370): warning only, never
  // blocks. A missing index is simply absent cache (fresh init stays green);
  // an existing index whose stored fingerprint differs from the live stat
  // rescan is actionable with the exact refresh command, never auto-run.
  {
    try {
      const status = inspectStructureStatus(ctx);
      if (!status.indexed) {
        push('structure-index', true, 'no structure index (optional cache)');
      } else if (status.stale === true) {
        const storedFiles = status.summary?.files ?? null;
        const liveFiles = status.liveFiles ?? null;
        const command = status.recommendedCommand
          ?? 'scopegrain structure refresh --project . --apply';
        push('structure-index', false,
          `structure index stale: stored fingerprint `
          + `${String(status.fingerprint.stored).slice(0, 12)} != actual `
          + `${String(status.fingerprint.actual).slice(0, 12)}`
          + (storedFiles !== null || liveFiles !== null
            ? ` (${storedFiles ?? '?'} indexed vs ${liveFiles ?? '?'} live files)`
            : '')
          + `; run \`${command}\``,
          { severity: 'warning',
            stale: true,
            indexed: true,
            recommendedCommand: command,
            storedFingerprint: status.fingerprint.stored,
            actualFingerprint: status.fingerprint.actual,
            files: storedFiles,
            liveFiles });
      } else {
        push('structure-index', true,
          `structure index fresh (${status.summary?.files ?? 0} files)`);
      }
    } catch (e) {
      push('structure-index', false,
        `structure status unavailable: ${e.code ?? e.message}`,
        { severity: 'warning' });
    }
  }

  // Derived task markdown docs VS authoritative task JSON (task 85e6d370):
  // warning only when .md files exist and drifted; never rewrites docs.
  {
    const docs = inspectDerivedTaskDocs(ctx, readLimitedCached);
    if (docs.checked === 0) {
      push('task-docs', true, 'no derived task docs');
    } else if (docs.stale.length === 0) {
      push('task-docs', true, `${docs.checked} derived task doc(s) current`,
        { checked: docs.checked, stale: 0 });
    } else {
      const first = docs.stale[0];
      push('task-docs', false,
        `${docs.stale.length} of ${docs.checked} derived task doc(s) stale`
        + ' (snapshot drift); regenerate with `scopegrain task doc'
        + ' --project . <id> --apply` (first: ' + first + ')',
        { severity: 'warning',
          checked: docs.checked,
          stale: docs.stale.length,
          staleIds: docs.stale.slice(0, 20),
          truncated: docs.truncated });
    }
  }

  // Integrity-key permissions (task 454): read-only classification of
  // every private Ed25519 key under <state>/integrity/ (legacy name
  // plus rotated generations). The ACL reader lives in
  // integrity/checkpoints.mjs — doctor only maps its typed verdict to
  // a check and NEVER modifies an ACL: hardening an existing key is
  // the owner's explicit action named in `fix`. Lax (readable by
  // others) fails; an unreadable ACL warns because restriction could
  // not be verified, which is weaker than proving it absent.
  // opts.keyAclReader is the test seam for the same verdict shape.
  {
    const reader = typeof opts.keyAclReader === 'function'
      ? opts.keyAclReader
      : (abs) => inspectIntegrityKeyAcl(abs);
    const integrityRel = `${config.paths.state}/integrity`;
    const integrityAbs = resolveInside(
      stateRootAbs, integrityRel, 'integrity');
    const keyFiles = [];
    const legacyAbs = path.join(integrityAbs, 'journal-ed25519.key');
    const legacyStat = lstatOrNull(legacyAbs);
    if (legacyStat?.isFile() && !legacyStat.isSymbolicLink()) {
      keyFiles.push({
        abs: legacyAbs, rel: `${integrityRel}/journal-ed25519.key`,
      });
    }
    const keysAbs = path.join(integrityAbs, 'keys');
    const keysStat = lstatOrNull(keysAbs);
    if (keysStat?.isDirectory() && !keysStat.isSymbolicLink()) {
      for (const e of readDirBounded(keysAbs, MAX_LIST).entries) {
        if (e.isFile() && /^[0-9a-f]{16}\.key$/.test(e.name)) {
          keyFiles.push({
            abs: path.join(keysAbs, e.name),
            rel: `${integrityRel}/keys/${e.name}`,
          });
        }
      }
    }
    if (keyFiles.length === 0) {
      push('integrity-key', true, 'no integrity key present');
    }
    for (const { abs, rel } of keyFiles) {
      let acl;
      try {
        acl = reader(abs);
      } catch (e) {
        acl = {
          status: 'unreadable',
          reason: `${e.code ?? 'ERROR'}: ${e.message}`,
        };
      }
      const fix = acl?.platform === 'win32' || process.platform === 'win32'
        ? 'owner action only (doctor never changes ACLs): '
          + `icacls "${abs}" /inheritance:r /grant:r `
          + `"${acl?.currentUser ?? '<DOMAIN\\user>'}:(F)"`
        : `owner action only (doctor never changes modes): chmod 0600 "${abs}"`;
      if (acl?.status === 'restricted') {
        push('integrity-key', true,
          `${rel} restricted to the current user`
          + (acl.inherited ? ' (inherited ACEs present)' : ''),
          { key: rel, inherited: Boolean(acl.inherited) });
      } else if (acl?.status === 'lax') {
        const others = Array.isArray(acl.readableByOthers)
          ? acl.readableByOthers : [];
        push('integrity-key', false,
          `${rel} readable by others `
          + `(${others.join(', ') || 'lax permissions'}); `
          + 'ACL was not changed (doctor is read-only)',
          { key: rel, readableByOthers: others, fix });
      } else {
        push('integrity-key', false,
          `${rel} ACL unreadable `
          + `(${acl?.reason ?? acl?.status ?? 'unknown verdict'}); `
          + 'restriction could not be verified',
          { severity: 'warning', key: rel, fix });
      }
    }
  }

  {
    const rel = verifyStoreRel(ctx);
    const abs = resolveInside(stateRootAbs, rel, 'verify store');
    const st = lstatOrNull(abs);
    if (!st) {
      push('verify-store', true, 'no verify store');
    } else if (st.isSymbolicLink() || !st.isFile()) {
      push('verify-store', false, `${rel} is not a regular file`);
    } else {
      try {
        const l = readFileLimited(abs, loadLimits().maxDocumentBytes);
        if (l.exceeded) {
          push('verify-store', false, `${rel} exceeds document limit`);
        } else {
          const doc = JSON.parse(decodeUtf8Strict(
            l.content, 'VERIFY_STORE_MALFORMED', rel));
          validateVerifyStore(doc);
          push('verify-store', true,
            `${doc.commands.length} commands validated`);
        }
      } catch (e) {
        push('verify-store', false, `${e.code}: ${e.message}`);
      }
    }
  }

  {
    const rel = `${config.paths.state}/sessions`;
    const abs = resolveInside(stateRootAbs, rel, 'sessions');
    const st = lstatOrNull(abs);
    if (!st) {
      push('sessions', true, 'no sessions');
    } else if (st.isSymbolicLink() || !st.isDirectory()) {
      push('sessions', false, `${rel} is not a directory`);
    } else {
      let ok = 0;
      const bad = [];
      for (const e of readDirBounded(abs, MAX_LIST).entries) {
        if (!e.isFile() || !e.name.endsWith('.json')) continue;
        try {
          const f = path.join(abs, e.name);
          const fst = lstatOrNull(f);
          if (!fst || fst.isSymbolicLink() || !fst.isFile()) throw 0;
          const l = readFileLimited(f, loadLimits().maxDocumentBytes);
          if (l.exceeded) throw 0;
          validateSessionShape(JSON.parse(decodeUtf8Strict(
            l.content, 'SESSION_MALFORMED', e.name)), e.name);
          ok += 1;
        } catch { bad.push(e.name); }
      }
      if (bad.length === 0) {
        push('sessions', true, `${ok} session records valid`);
      } else {
        push('sessions', false,
          `${bad.length} malformed: ${bad.slice(0, 5).join(', ')}`);
      }
    }
  }

  // Worklogs plus rotated archive segments: every JSONL line parses to
  // an object. Bounded read per file; an unreadable line names its file.
  {
    const memAbs = resolveInside(
      projectRoot, config.paths.memory, 'memory');
    const candidates = WORKLOG_NAMES.map((n) => `${n}.jsonl`);
    const arcAbs = path.join(memAbs, 'archive');
    const ast = lstatOrNull(arcAbs);
    if (ast && ast.isDirectory() && !ast.isSymbolicLink()) {
      for (const e of readDirBounded(arcAbs, MAX_LIST).entries) {
        if (e.isFile() && e.name.endsWith('.jsonl')) {
          candidates.push(`archive/${e.name}`);
        }
      }
    }
    let entries = 0;
    const bad = [];
    for (const rel of candidates) {
      const abs = path.join(memAbs, ...rel.split('/'));
      const st = lstatOrNull(abs);
      if (!st) continue;
      if (st.isSymbolicLink() || !st.isFile()) {
        bad.push(`${rel}: not a regular file`);
        continue;
      }
      try {
        const l = readFileLimited(abs, loadLimits().maxDocumentBytes);
        if (l.exceeded) { bad.push(`${rel}: exceeds document limit`); continue; }
        const text = decodeUtf8Strict(
          l.content, 'WORKLOG_MALFORMED', rel);
        let line = 0;
        for (const raw of text.split('\n')) {
          if (!raw.trim()) continue;
          line += 1;
          try {
            const v = JSON.parse(raw);
            if (v === null || typeof v !== 'object'
                || Array.isArray(v)) throw 0;
          } catch {
            bad.push(`${rel}: malformed line ${line}`);
            break;
          }
        }
        entries += line;
      } catch { bad.push(`${rel}: unreadable`); }
    }
    if (bad.length === 0) {
      push('worklogs', true, `${entries} entries well-formed`);
    } else {
      for (const b of bad) push('worklogs', false, b);
    }
  }

  // Gate-decision log (task 553): closed schema per line plus the
  // per-record hash chain across the active segment and every rotated
  // archive segment. Absence is fine (no gate evaluation yet);
  // malformed lines or a broken chain are failures, never skipped.
  {
    try {
      const v = verifyGateDecisions(ctx);
      if (!v.exists) {
        push('gate-decisions', true, 'no gate decisions recorded');
      } else if (v.ok) {
        push('gate-decisions', true,
          `${v.count} gate decision(s) recorded; hash chain verified `
          + `(${v.segments.length} segment(s))`);
      } else {
        const bad = v.malformed[0];
        push('gate-decisions', false,
          `${v.count} gate decision(s); `
          + (bad ? `malformed at ${bad.segment}:${bad.line}; ` : '')
          + (v.truncated ? 'scan truncated; ' : '')
          + `hash chain ${v.chain.ok ? 'intact' : 'broken'}`);
      }
    } catch (e) {
      push('gate-decisions', false, `${e.code}: ${e.message}`);
    }
  }

  // Error-signature dedup: a failure signature repeating in recent
  // worklog entries means the same error keeps reoccurring — escalate
  // instead of letting it blend into the log (workflow.md stop-retry
  // rule made executable). Read-only: scans the bounded tail.
  {
    const tail = [];
    for (const name of ['activity', 'progress', 'outcomes']) {
      tail.push(...readWorklog(ctx, name, { tail: 200 }).entries);
    }
    const sigs = failureSignatures(tail);
    const repeated = [...sigs.entries()].filter(([, r]) => r.count >= 2);
    if (repeated.length === 0) {
      push('error-signatures', true,
        `${sigs.size} unique failure signature(s), none repeated`);
    } else {
      for (const [sig, r] of repeated
        .sort((a, b) => b[1].count - a[1].count).slice(0, 5)) {
        push('error-signatures', false,
          `signature repeated x${r.count}: ${sig.slice(0, 80)}`);
      }
    }
  }

  // Record-ownership sidecars: every stored sidecar is a JSON object.
  {
    const rel = `${config.paths.state}/record-ownership`;
    const abs = resolveInside(stateRootAbs, rel, 'record-ownership');
    const st = lstatOrNull(abs);
    if (!st) {
      push('record-ownership', true, 'no ownership sidecars');
    } else if (st.isSymbolicLink() || !st.isDirectory()) {
      push('record-ownership', false, `${rel} is not a directory`);
    } else {
      let ok = 0;
      const bad = [];
      for (const kind of readDirBounded(abs, MAX_LIST).entries) {
        if (!kind.isDirectory() || kind.isSymbolicLink()) continue;
        const kindAbs = path.join(abs, kind.name);
        for (const e of readDirBounded(kindAbs, MAX_LIST).entries) {
          if (!e.isFile() || !e.name.endsWith('.json')) continue;
          try {
            const f = path.join(kindAbs, e.name);
            const fst = lstatOrNull(f);
            if (!fst || fst.isSymbolicLink() || !fst.isFile()) throw 0;
            const l = readFileLimited(f, loadLimits().maxDocumentBytes);
            if (l.exceeded) throw 0;
            const doc = JSON.parse(decodeUtf8Strict(
              l.content, 'OWNERSHIP_MALFORMED', e.name));
            if (doc === null || typeof doc !== 'object'
                || Array.isArray(doc)) throw 0;
            ok += 1;
          } catch { bad.push(`${kind.name}/${e.name}`); }
        }
      }
      if (bad.length === 0) {
        push('record-ownership', true, `${ok} sidecars parse`);
      } else {
        push('record-ownership', false,
          `${bad.length} malformed: ${bad.slice(0, 5).join(', ')}`);
      }
    }
  }

  // VantaDB enrollment file: shape check only — never touches the
  // runtime (doctor's core must stay free of child_process/network).
  {
    const cd = ctx.configDir === '.' ? '' : `${ctx.configDir}/`;
    const rel = `${cd}vantadb.json`;
    const abs = resolveInside(projectRoot, rel, 'vantadb config');
    const st = lstatOrNull(abs);
    if (!st) {
      push('vantadb', true, 'not enrolled');
    } else if (st.isSymbolicLink() || !st.isFile()) {
      push('vantadb', false, `${rel} is not a regular file`);
    } else {
      try {
        const l = readFileLimited(abs, 65536);
        if (l.exceeded) {
          push('vantadb', false, `${rel} exceeds 64KiB`);
        } else {
          const doc = JSON.parse(decodeUtf8Strict(
            l.content, 'VANTADB_CONFIG_MALFORMED', rel));
          if (doc === null || typeof doc !== 'object' || Array.isArray(doc)
              || doc.schemaVersion !== 1) {
            push('vantadb', false, `${rel} has invalid fields`);
          } else {
            push('vantadb', true,
              `enrolled backend ${doc.backendId ?? '?'}`
              + ` v${doc.version ?? '?'}`);
          }
        }
      } catch (e) {
        push('vantadb', false, `${e.code}: ${e.message}`);
      }
    }
  }

  // Constitution companion divergence (task 665): constitution.json is
  // the single machine source of truth; constitution.md is its human
  // companion (templates/project-constitution.md). The only slice both
  // files declare in closed, mechanically comparable form is the
  // version — the template carries `> **Version:** x.y.z` and the
  // constitution rule requires keeping it equal to the JSON `version`.
  // Principle statements are deliberately NOT compared: the companion
  // states them as free prose with reasons and carries no principle
  // ids, so matching them against the JSON would mean inventing a
  // prose parser (paraphrases and reasons make substring checks
  // false-positive). Absence of either file is valid and stays green;
  // a version mismatch or a missing legible md Version warns with a
  // fix pointing at constitution.json. Read-only: neither file is
  // ever merged or rewritten here.
  {
    const SEMVER = /^[0-9]+\.[0-9]+\.[0-9]+$/;
    const jsonRel = configRel(ctx, 'constitution.json');
    const mdRel = configRel(ctx, 'constitution.md');
    const jsonAbs = resolveInside(projectRoot, jsonRel, 'constitution');
    const mdAbs = resolveInside(
      projectRoot, mdRel, 'constitution companion');
    const jsonSt = lstatOrNull(jsonAbs);
    const mdSt = lstatOrNull(mdAbs);
    const present = {
      jsonPresent: Boolean(jsonSt), mdPresent: Boolean(mdSt),
    };
    if (!jsonSt && !mdSt) {
      push('constitution', true, 'no constitution adopted', present);
    } else if (!jsonSt || !mdSt) {
      push('constitution', true,
        `${!jsonSt ? mdRel : jsonRel} present alone `
        + '(no companion divergence to compare)', present);
    } else if (jsonSt.isSymbolicLink() || !jsonSt.isFile()
        || mdSt.isSymbolicLink() || !mdSt.isFile()) {
      push('constitution', false,
        `${jsonRel} and ${mdRel} coexist but at least one is not a `
        + 'regular file; versions cannot be compared safely',
        {
          severity: 'warning', ...present,
          fix: 'replace the non-regular constitution file(s) with '
            + 'regular files in the config directory; '
            + 'constitution.json is the single machine source of '
            + 'truth — doctor never rewrites either file',
        });
    } else {
      let jsonVersion = null;
      let jsonError = null;
      try {
        const doc = getConstitution(ctx);
        if (typeof doc?.version === 'string' && SEMVER.test(doc.version)) {
          jsonVersion = doc.version;
        }
      } catch (e) {
        jsonError = `${e.code ?? 'ERROR'}: ${e.message}`;
      }
      if (jsonVersion === null) {
        push('constitution', false,
          `${jsonRel} and ${mdRel} coexist but ${jsonRel} has no `
          + 'legible semver version'
          + (jsonError ? ` (${jsonError})` : '')
          + '; version alignment cannot be verified',
          {
            severity: 'warning', ...present,
            jsonVersion: null, mdVersion: null,
            fix: 'restore a valid constitution.json (the single '
              + 'machine source of truth), e.g. through '
              + '`scopegrain constitution set`; doctor is read-only '
              + 'and never rewrites it',
          });
      } else {
        let mdText = null;
        let mdError = null;
        try {
          const l = readFileLimited(mdAbs, loadLimits().maxDocumentBytes);
          if (l.exceeded) {
            mdError = 'exceeds document limit';
          } else {
            mdText = decodeUtf8Strict(l.content, 'MALFORMED', mdRel)
              .replace(/\r\n/g, '\n');
          }
        } catch (e) {
          mdError = `${e.code ?? 'ERROR'}: ${e.message}`;
        }
        if (mdText === null) {
          push('constitution', false,
            `${mdRel} is unreadable (${mdError}); its declared `
            + `version cannot be compared with ${jsonRel} ${jsonVersion}`,
            {
              severity: 'warning', ...present,
              jsonVersion, mdVersion: null,
              fix: 'repair constitution.md or restore it as a regular '
                + 'UTF-8 file; constitution.json remains the single '
                + 'machine source of truth — doctor is read-only',
            });
        } else {
          // Template shape only (`> **Version:** x.y.z`): never scan
          // the prose/amendment log for any stray semver token.
          const m = mdText.match(
            /^[ \t]*(?:>[ \t]*)?\*\*Version:\*\*[ \t]*(\S+)[ \t]*$/m);
          const mdVersion = m && SEMVER.test(m[1]) ? m[1] : null;
          if (mdVersion === null) {
            push('constitution', false,
              `${mdRel} declares no legible Version; alignment with `
              + `${jsonRel} version ${jsonVersion} cannot be verified `
              + '(principle statements are prose and are not compared)',
              {
                severity: 'warning', ...present,
                jsonVersion, mdVersion: null,
                fix: 'add a legible `> **Version:** <version>` line to '
                  + 'constitution.md matching constitution.json '
                  + '(the single machine source of truth; read it '
                  + 'with `scopegrain constitution show`) — doctor '
                  + 'never merges or rewrites either file',
              });
          } else if (mdVersion !== jsonVersion) {
            push('constitution', false,
              `${mdRel} declares version ${mdVersion} but ${jsonRel} `
              + `declares ${jsonVersion}; constitution.json prevails `
              + '(single machine source of truth)',
              {
                severity: 'warning', ...present,
                jsonVersion, mdVersion,
                fix: 'constitution.json is the single machine source '
                  + 'of truth and prevails: update the Version line '
                  + 'in constitution.md to match constitution.json '
                  + '(read it with `scopegrain constitution show`); '
                  + 'change the JSON itself only through '
                  + '`scopegrain constitution set` — doctor never '
                  + 'merges or rewrites either file',
              });
          } else {
            push('constitution', true,
              `${jsonRel} and ${mdRel} both declare version `
              + `${jsonVersion} (principle statements are prose and `
              + 'are not compared)',
              { ...present, jsonVersion, mdVersion });
          }
        }
      }
    }
  }

  // Managed git hook presence is informational: hooks are opt-in, so
  // "absent" is a valid state, not a failure.
  {
    let hooksDir = null;
    try {
      hooksDir = gitHooksDir(ctx);
    } catch (e) {
      if (e.code === 'NOT_FOUND') {
        push('git-hook', true, 'not a git worktree');
      } else {
        push('git-hook', false, `.git unusable: ${e.message}`);
      }
    }
    if (hooksDir !== null) {
      const file = path.join(hooksDir, 'post-commit');
      const st = lstatOrNull(file);
      if (!st) {
        push('git-hook', true, 'managed hook absent');
      } else if (st.isSymbolicLink() || !st.isFile()) {
        push('git-hook', false, 'post-commit is not a regular file');
      } else {
        const l = readFileLimited(file, 65536);
        const text = l.exceeded ? '' : l.content.toString('latin1');
        push('git-hook', true,
          text.includes('scopegrain-activity')
            ? 'managed hook installed'
            : 'post-commit exists without managed block');
      }
    }
  }

  // Stale locks: *.lock files under the state dir are classified with
  // the same rule the lock layer uses — a {t,pid,at} payload whose pid
  // is provably dead is reclaimable; a live pid is a real writer, never
  // broken; metadata-less payloads age out past the default TTL. Stale
  // findings are warnings: the next acquire reclaims them automatically.
  {
    const stateAbs = resolveInside(
      stateRootAbs, config.paths.state, 'state');
    const locks = [];
    const queue = [{ abs: stateAbs, rel: config.paths.state, depth: 0 }];
    let entriesSeen = 0;
    while (queue.length > 0 && entriesSeen < MAX_LIST) {
      const cur = queue.shift();
      const st = lstatOrNull(cur.abs);
      if (!st || !st.isDirectory() || st.isSymbolicLink()) continue;
      const { entries } = readDirBounded(cur.abs, MAX_LIST);
      entriesSeen += entries.length;
      for (const e of entries) {
        const rel = `${cur.rel}/${e.name}`;
        const abs = path.join(cur.abs, e.name);
        if (e.isDirectory() && !e.isSymbolicLink() && cur.depth < 3) {
          queue.push({ abs, rel, depth: cur.depth + 1 });
        } else if (e.isFile() && e.name.endsWith('.lock')) {
          locks.push({ abs, rel });
        }
      }
    }
    const stale = [];
    let held = 0;
    for (const { abs, rel } of locks) {
      const l = readFileLimited(abs, 4096);
      const text = l.exceeded ? '' : l.content.toString('utf8');
      let pid = null;
      try {
        const parsed = JSON.parse(text);
        if (Number.isSafeInteger(parsed?.pid) && parsed.pid > 0) {
          pid = parsed.pid;
        }
      } catch { /* legacy payload */ }
      if (pid !== null) {
        try {
          process.kill(pid, 0);
          held += 1;
        } catch (e) {
          if (e && e.code === 'EPERM') held += 1;
          else stale.push(`${rel}: dead pid ${pid}`);
        }
      } else {
        const st = lstatOrNull(abs);
        const age = st ? Date.now() - Number(st.mtimeMs) : 0;
        if (age > 60 * 60 * 1000) {
          stale.push(`${rel}: metadata-less, older than TTL`);
        } else {
          held += 1;
        }
      }
    }
    if (stale.length === 0) {
      push('stale-locks', true,
        locks.length === 0 ? 'no lock files' : `${held} held, none stale`);
    } else {
      push('stale-locks', false,
        `${stale.length} stale (auto-reclaimed on next acquire): `
        + `${stale.slice(0, 5).join(', ')}`, { severity: 'warning' });
    }
  }

  // Quoted-string literals that look like absolute paths (Windows drive,
  // UNC or POSIX root) — valid for JSON, JSONC and TOML basic strings,
  // which share the same escaping for the subset we emit.
  const QUOTED_STRING = /"((?:[^"\\]|\\.)*)"/g;
  const ABSOLUTE_PREFIX = /^([A-Za-z]:[\\/]|\\\\|\/)/;
  // Separator-equivalent comparison: hand-edited merges legitimately use
  // '/' where the generator emits '\\' on Windows — same path, false
  // divergence otherwise.
  const normalizeLit = (s) => s.replace(/\\/g, '/');
  const absoluteLiterals = (text) => {
    const out = new Set();
    for (const m of text.matchAll(QUOTED_STRING)) {
      let s;
      try { s = JSON.parse(`"${m[1]}"`); } catch { continue; }
      if (typeof s === 'string' && ABSOLUTE_PREFIX.test(s)) out.add(s);
    }
    return out;
  };

  // Merge targets disclosed by the activation plan (shared host config
  // files, never written by the harness): destination -> fragment
  // sources. Collected while evaluating host-fragments below, then
  // inspected by the host-merge-targets check.
  const mergeTargets = new Map();
  // Every destination the configured activation plans expect project-local;
  // consumed by the host-roots hygiene check below.
  const expectedHostRels = new Set();

  // Host-fragment drift: re-render the activation proposals for each
  // configured host and classify destinations. `conflict` means the
  // installed fragment diverges from what the current catalog+policy
  // would generate (local edit or tamper) — a failure, mirroring the
  // generated-files check. `create` entries are proposals never applied.
  {
    const hosts = Array.isArray(config.hosts) ? config.hosts : [];
    if (hosts.length === 0) {
      push('host-fragments', true, 'no hosts configured',
        { supportTiers: {} });
    } else {
      const details = [];
      const bad = [];
      // Machine-readable support tier per evaluated host/surface label
      // (supported = validated native pilot, experimental = no validated
      // pilot). Mirrors the prepareActivation response contract so
      // consumers never parse the detail text.
      const supportTiers = {};
      // Policy read-only agents the workspace catalog does not mount: the
      // installation policy stays authoritative and the omission is
      // declared in this check's output, never silent (task 750).
      const readOnlyOmitted = [];
      // Multi-variant hosts (antigravity app-cli/ide) declare their
      // installable surfaces in policy/native-variants.json — evaluate
      // each surface separately; the unsurfaced plan intentionally errors
      // because the variants share destinations by design.
      let declaredVariants = {};
      try {
        declaredVariants = loadNativeVariants({ installRoot }).hosts ?? {};
      } catch { /* variants file absent: hosts emit no variants */ }
      try {
        for (const host of hosts) {
          const surfaces = (Array.isArray(declaredVariants[host])
              && declaredVariants[host].length > 0)
            ? declaredVariants[host].map((v) => v.id)
            : [null];
          for (const surface of surfaces) {
            const label = surface === null ? host : `${host}:${surface}`;
            try {
              // Reuse the workspace catalog already loaded by the
              // workspace-catalog check instead of re-parsing the manifest.
              const plan = prepareActivation(ctx, {
                host, surface: surface ?? undefined, installRoot,
                ...(workspace ? { catalog: workspace } : {}),
              });
              for (const f of plan.files) expectedHostRels.add(f.rel);
              supportTiers[label] = plan.supportTier;
              for (const id of plan.readOnlyOmitted ?? []) {
                readOnlyOmitted.push(`${label}: ${id}`);
              }
              for (const s of plan.skipped) {
                if (s.reason !== 'requires manual merge into shared '
                    + 'host configuration'
                    || typeof s.destination !== 'string') continue;
                const set = mergeTargets.get(s.destination) ?? new Set();
                if (typeof s.source === 'string') set.add(s.source);
                mergeTargets.set(s.destination, set);
              }
              const c = { create: 0, noop: 0, conflict: 0 };
              const divergent = [];
              for (const f of plan.files) {
                c[f.action] = (c[f.action] ?? 0) + 1;
                if (f.action === 'conflict') divergent.push(f.rel);
              }
              details.push(`${label}: ${c.noop} ok, ${c.create} pending`
                + (c.conflict > 0 ? `, ${c.conflict} divergent` : ''));
              if (c.conflict > 0) {
                bad.push(`${label}: ${divergent.slice(0, 5).join(', ')}`);
              }
            } catch (e) {
              bad.push(`${label}: ${e.code ?? 'ERROR'}: ${e.message}`);
            }
          }
        }
      } catch (e) {
        bad.push(`cannot evaluate: ${e.code ?? e.message}`);
      }
      const omittedNote = readOnlyOmitted.length > 0
        ? `; read-only agent(s) not mounted (installation policy stays `
          + `authoritative): ${readOnlyOmitted.join(', ')}` : '';
      if (bad.length === 0) {
        push('host-fragments', true, details.join(' | ') + omittedNote,
          { supportTiers,
            ...(readOnlyOmitted.length > 0 ? { readOnlyOmitted } : {}) });
      } else {
        push('host-fragments', false,
          `${details.join(' | ')}${omittedNote} — divergent: ${bad.join(' | ')}`,
          { supportTiers,
            ...(readOnlyOmitted.length > 0 ? { readOnlyOmitted } : {}) });
      }
    }
  }

  // Host-root hygiene (H-03/H-04): project-local host roots are generated
  // machine-local output, not source. Report files absent from every
  // configured activation plan (stale copies / stray tooling files) and
  // reject absolute personal paths outside the project root. Warnings do not
  // count as failures; a personal path leak is a blocking finding.
  {
    const hygiene = inspectHostRootHygiene(
      projectRoot, installRoot, expectedHostRels);
    const personal = hygiene.personalPaths.length > 0;
    const known = hygiene.knownPluginArtifacts;
    const knownNote = known.length > 0
      ? `; ${known.length} known third-party plugin artifact(s) ignored: `
        + known.join(', ')
      : '';
    const knownExtra = known.length > 0
      ? { knownPluginArtifacts: known, knownPluginArtifactCount: known.length }
      : {};
    if (hygiene.roots.length === 0 && hygiene.unexpected.length === 0) {
      push('host-roots', true,
        `no project host roots present${knownNote}`,
        { roots: [], filesScanned: 0, unexpected: [], personalPaths: [],
          ...knownExtra });
    } else if (hygiene.unexpected.length === 0 && !personal) {
      push('host-roots', true,
        `host roots consistent (${hygiene.roots.length} root(s), `
        + `${hygiene.filesScanned} generated file(s))${knownNote}`,
        { roots: hygiene.roots, filesScanned: hygiene.filesScanned,
          unexpected: [], personalPaths: [], truncated: hygiene.truncated,
          ...knownExtra });
    } else {
      const parts = [];
      if (personal) {
        parts.push(`${hygiene.personalPaths.length} file(s) with an absolute `
          + `personal path outside the project root: `
          + hygiene.personalPaths.slice(0, 5).join(', '));
      }
      if (hygiene.unexpected.length > 0) {
        parts.push(`${hygiene.unexpected.length} non-generated/extra file(s) `
          + `under host roots: ${hygiene.unexpected.slice(0, 5).join(', ')}`);
      }
      // Extras under host roots can be owner-curated files from older
      // activations; keep them actionable as warnings so doctor never blocks
      // a working project, while still surfacing personal-path leaks.
      push('host-roots', false, parts.join(' | ') + knownNote,
        { severity: 'warning',
          roots: hygiene.roots,
          filesScanned: hygiene.filesScanned,
          unexpected: hygiene.unexpected.slice(0, 50),
          unexpectedCount: hygiene.unexpected.length,
          personalPaths: hygiene.personalPaths.slice(0, 50),
          personalPathCount: hygiene.personalPaths.length,
          truncated: hygiene.truncated,
          ...knownExtra });
    }
  }

  // A-01: OpenCode read-only agents must be fresh against the policy deny
  // list; absent host roots are activation-pending, not a defect.
  {
    const result = inspectOpencodeReadonlyAgents(projectRoot, installRoot);
    if (result.skipped !== null) {
      push('opencode-readonly-agents', true,
        `skipped: ${result.skipped}`,
        { skipped: true, checked: result.checked });
    } else if (result.absent || result.checked === 0) {
      push('opencode-readonly-agents', true,
        'no applied OpenCode read-only agents',
        { checked: 0, expectedDeny: result.expectedDeny });
    } else if (result.stale.length === 0) {
      push('opencode-readonly-agents', true,
        `${result.checked} OpenCode read-only agent(s) cover all `
        + `${result.expectedDeny} denied MCP action(s)`,
        { checked: result.checked, expectedDeny: result.expectedDeny,
          agents: result.agents });
    } else {
      const names = result.stale.slice(0, 5)
        .map((s) => `${s.rel}${s.missing
          ? ` (${s.missing.length}/${result.expectedDeny} missing)`
          : ` (${s.reason})`}`).join(', ');
      push('opencode-readonly-agents', false,
        `${result.stale.length} of ${result.checked} applied OpenCode `
        + `read-only agent(s) stale against policy readOnlyMcpDeny: ${names}`,
        { checked: result.checked, expectedDeny: result.expectedDeny,
          stale: result.stale.slice(0, 20),
          missing: result.missing });
    }
  }

  // OpenCode gate installation state (task df04f293): the optional
  // project-local plugin + bridge are surfaced explicitly so "gate
  // installed" is a doctor fact instead of a guess. Not installed is
  // informational (ok: true) because the gate is opt-in; a half-installed
  // pair is a non-blocking warning.
  {
    const gate = inspectOpencodeGate(projectRoot);
    const configured = Array.isArray(config.hosts)
      && config.hosts.includes('opencode');
    const extra = {
      host: 'opencode',
      configured,
      installed: gate.installed,
      status: gate.status,
      plugin: gate.plugin,
      bridge: gate.bridge,
      files: gate.files,
      missing: gate.missing,
      installCommand: gate.installCommand,
    };
    if (gate.status === 'installed') {
      push('opencode-gate', true,
        'OpenCode gate installed: plugin and bridge present '
        + `(${gate.plugin}, ${gate.bridge})`, extra);
    } else if (gate.status === 'partial') {
      push('opencode-gate', false,
        `OpenCode gate partially installed: missing ${gate.missing.join(', ')}`
        + ` — install with \`${gate.installCommand}\``,
        { severity: 'warning', ...extra });
    } else if (!configured) {
      push('opencode-gate', true,
        'OpenCode gate not installed; OpenCode is not in config.hosts',
        extra);
    } else {
      push('opencode-gate', true,
        'OpenCode gate not installed (optional): install with '
        + `\`${gate.installCommand}\``, extra);
    }
  }

  // Manually-merged host config files (opencode.jsonc, .mcp.json,
  // .codex/config.toml, .devin/config.json): the declared merge targets
  // embed machine-local absolute paths generated for THIS machine.
  // host-fragments only sees whole-file applyable destinations — these
  // shared, hand-merged files are otherwise invisible. A literal that
  // resolves outside the current projectRoot is stale (project or
  // install relocated) and fails; a literal that differs from the
  // generated fragment marks a hand-edited merge — a warning, not
  // corruption.
  {
    if (mergeTargets.size === 0) {
      push('host-merge-targets', true, 'no merge targets declared');
    } else {
      const stale = [];
      const diverged = [];
      const pending = [];
      for (const [dest, sources] of mergeTargets) {
        let abs;
        try {
          abs = resolveInside(projectRoot, dest, 'merge target');
        } catch (e) {
          stale.push(`${dest}: ${e.code ?? 'INVALID_PATH'}`);
          continue;
        }
        const st = lstatOrNull(abs);
        if (!st) { pending.push(dest); continue; }
        if (st.isSymbolicLink() || !st.isFile()) {
          stale.push(`${dest}: not a regular file`);
          continue;
        }
        let limited;
        try {
          limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
        } catch (e) {
          stale.push(`${dest}: ${e.code ?? 'READ_FAILED'}`);
          continue;
        }
        if (limited.exceeded) {
          stale.push(`${dest}: exceeds document limit`);
          continue;
        }
        const fragLits = new Set();
        for (const src of sources) {
          try {
            const sAbs = resolveInside(projectRoot, src, 'merge fragment');
            const sl = readFileLimited(sAbs, loadLimits().maxDocumentBytes);
            if (sl.exceeded) continue;
            for (const lit of absoluteLiterals(
              sl.content.toString('utf8'))) fragLits.add(normalizeLit(lit));
          } catch { /* fragment unavailable: nothing to compare against */ }
        }
        for (const lit of absoluteLiterals(
          limited.content.toString('utf8'))) {
          // Fragment literals are the ground truth for this machine: they
          // may legitimately resolve outside projectRoot (the server path
          // points at the installation, not the project).
          if (fragLits.has(normalizeLit(lit))) continue;
          if (!isInside(projectRoot, path.resolve(lit))) {
            stale.push(`${dest}: absolute path outside project root `
              + `and generated fragment: ${lit}`);
          } else {
            diverged.push(
              `${dest}: '${lit}' not present in generated fragment`);
          }
        }
      }
      const declared = [...mergeTargets.keys()].join(', ');
      const pendNote = pending.length > 0
        ? `; pending merge: ${pending.join(', ')}` : '';
      if (stale.length === 0 && diverged.length === 0) {
        push('host-merge-targets', true,
          `${mergeTargets.size} merge target(s) inspected (${declared})`
            + pendNote);
      } else {
        push('host-merge-targets', false,
          `${declared}${pendNote} — ${[...stale, ...diverged].join(' | ')}`,
          stale.length === 0 ? { severity: 'warning' } : {});
      }
    }
  }

  // Host CLI reachability is informational: probes PATH entries and
  // well-known install dirs without spawning anything. A missing CLI
  // never fails doctor — host fragments can be useful regardless — but
  // the per-host status is structured for consumers.
  {
    const hosts = Array.isArray(config.hosts) ? config.hosts : [];
    if (hosts.length === 0) {
      push('host-cli', true, 'no hosts configured');
    } else {
      const detected = detectHostClis(hosts);
      const missing = hosts.filter((h) => !detected[h].found);
      const found = hosts.filter((h) => detected[h].found);
      push('host-cli', true,
        missing.length === 0
          ? `all ${hosts.length} host CLIs on PATH or known locations`
          : `found: ${found.join(', ') || 'none'}; not found: `
            + missing.join(', '),
        { hosts: detected, missing });
    }
  }

  {
    const domain = checkDomainPackages(installRoot, readSourceText);
    push('domain-packages', domain.ok, domain.detail,
      domain.ok ? {} : { violations: domain.violations });
  }

  // Docs <-> CLI surface drift is a warning-level check: stale or
  // undocumented verbs never count as failures. Catalog command ids and
  // aliases are dispatchable verbs, so the install catalog (workspace
  // snapshot as fallback) extends the comparison set. The check compares a
  // project's own documentation against the Scopegrain installation surface,
  // so it only applies when diagnosing the Scopegrain repository itself
  // (audit A-3/BUG-3: a host project's docs are not Scopegrain docs). Tests
  // or wrappers can opt in explicitly with `opts.docsCliDrift: true`.
  {
    const sameRoot = (() => {
      try {
        const a = fs.realpathSync(projectRoot);
        const b = fs.realpathSync(installRoot);
        return portableKey(a) === portableKey(b);
      } catch {
        return path.resolve(projectRoot) === path.resolve(installRoot);
      }
    })();
    if (!sameRoot && opts.docsCliDrift !== true) {
      push('docs-cli-drift', true,
        'skipped: host project differs from the Scopegrain install root',
        { skipped: true, stale: [], undocumented: [], scannedDocs: 0,
          flags: [], counts: [], parity: [], links: [] });
    } else {
      let driftCatalog = null;
      try {
        driftCatalog = installCatalog ?? loadCatalog({ installRoot });
      } catch {
        driftCatalog = workspace;
      }
      try {
        const drift = checkDocsCliDrift({
          projectRoot, installRoot, catalog: driftCatalog,
        });
        // Structured findings alongside the flattened `detail` text, in the
        // same shape the check emits (empty lists when the check passes or
        // skips): consumers diff programmatically instead of parsing text.
        const extra = {
          stale: drift.stale,
          undocumented: drift.undocumented,
          scannedDocs: drift.scannedDocs,
          flags: drift.flags,
          counts: drift.counts,
          parity: drift.parity,
        };
        if (Array.isArray(drift.links)) extra.links = drift.links;
        if (drift.ok) {
          push('docs-cli-drift', true, drift.detail, extra);
        } else {
          push('docs-cli-drift', false, drift.detail,
            { severity: 'warning', ...extra });
        }
      } catch (e) {
        push('docs-cli-drift', false, `cannot evaluate: ${e.message}`,
          { severity: 'warning' });
      }
    }
  }

  // Optional MCP server dependencies declared in package.json.
  // Resolved purely via filesystem walks (no child_process, no import).
  {
    const expectedDeps = ['@modelcontextprotocol/sdk', 'zod'];
    const hasPkg = (pkgName) => {
      const rootAbs = path.resolve(installRoot);
      const local = path.join(
        rootAbs, 'node_modules', ...pkgName.split('/'), 'package.json');
      const localSt = lstatOrNull(local);
      if (localSt && localSt.isFile()) return true;
      // Only walk upward when installRoot itself lives inside a node_modules
      // tree (hoisted npm install), never into arbitrary user home dirs.
      const parts = rootAbs.split(path.sep);
      if (!parts.includes('node_modules')) return false;
      let cur = path.dirname(rootAbs);
      for (let depth = 0; depth < 8; depth++) {
        const candidate = path.join(
          cur, 'node_modules', ...pkgName.split('/'), 'package.json');
        const st = lstatOrNull(candidate);
        if (st && st.isFile()) return true;
        const parent = path.dirname(cur);
        if (parent === cur) break;
        cur = parent;
      }
      return false;
    };
    const installed = expectedDeps.filter(hasPkg);
    const missing = expectedDeps.filter((p) => !installed.includes(p));
    // MCP server is optional (the CLI core runs with zero deps), so missing
    // MCP deps are reported structurally without degrading CLI-only readiness.
    push('mcp-deps', true,
      missing.length === 0
        ? `MCP dependencies installed (${installed.join(', ')})`
        : `optional MCP dependencies not installed: ${missing.join(', ')}`,
      { installed, missing, ready: missing.length === 0 });
  }

  // Viewer SPA build presence under installRoot/viewer/dist. Informational
  // (never fails ready status because the viewer is optional and the API
  // still serves /api/* without a built SPA).
  {
    const indexAbs = path.join(installRoot, 'viewer', 'dist', 'index.html');
    const st = lstatOrNull(indexAbs);
    const built = !!st && st.isFile();
    push('viewer-build', true,
      built
        ? 'viewer/dist/index.html present'
        : 'viewer/dist not built (API-only; run npm run build in viewer/)',
      { built });
  }

  // Experimental module discipline (ADR 0009): documented, unwired modules
  // only; never fails when the install tree carries no experimental code.
  {
    const exp = inspectExperimentalModules(installRoot, readSourceText);
    push('experimental-modules', exp.ok, exp.detail, {
      modules: exp.modules,
      missingAdr: exp.missingAdr,
      productionImporters: exp.productionImporters,
    });
  }

  // AgentShield read-only diagnostic (task 615): pure pattern diagnosis
  // over the declared host-config surfaces only (CLAUDE.md,
  // .claude/settings.json, .mcp.json, hooks/*, agents/*.md -- top level,
  // regular files, bounded). Severity is ALWAYS 'warning': findings are
  // evidence for the owner, never a gate, so summary.failures is
  // unchanged by this check (the same non-blocking posture as
  // rule-lint/docs-cli-drift). Doctor executes no ECC code and writes
  // nothing; unreadable, oversized or linked surfaces are reported as
  // unscanned paths, never guessed at. A non-empty unscanned list is
  // likewise warning-visible (ok=false, severity 'warning') even with
  // zero findings, so a corrupt surface never renders as a clean scan.
  // The diagnostic digest links the
  // output to verification schemaVersion 2 evidence when an owner runs
  // an approved verify lane over it (see buildAgentShieldDiagnosticCheck).
  {
    const asFiles = [];
    const collectAs = (rel) => {
      if (asFiles.length >= AGENTSHIELD_MAX_FILES) return;
      let abs;
      try {
        abs = resolveInside(projectRoot, rel, 'agentshield surface');
      } catch {
        asFiles.push({ path: rel, text: null });
        return;
      }
      const st = lstatOrNull(abs);
      if (!st) return;
      if (st.isSymbolicLink() || !st.isFile()) {
        asFiles.push({ path: rel, text: null });
        return;
      }
      const l = readFileLimited(abs, loadLimits().maxDocumentBytes);
      if (l.exceeded) {
        asFiles.push({ path: rel, text: null });
        return;
      }
      let text = null;
      try {
        text = decodeUtf8Strict(l.content, 'MALFORMED', rel);
      } catch { text = null; }
      asFiles.push({ path: rel, text });
    };
    const collectAsDir = (dirRel, keep) => {
      let dirAbs;
      try {
        dirAbs = resolveInside(projectRoot, dirRel, 'agentshield surface');
      } catch { return; }
      const st = lstatOrNull(dirAbs);
      if (!st || !st.isDirectory() || st.isSymbolicLink()) return;
      let entries;
      try {
        entries = readDirBounded(dirAbs, MAX_LIST).entries;
      } catch { return; }
      const names = entries
        .filter((e) => e.isFile() && keep(e.name))
        .map((e) => e.name)
        .sort();
      for (const name of names) collectAs(`${dirRel}/${name}`);
    };
    collectAs('CLAUDE.md');
    collectAs('.claude/settings.json');
    collectAs('.mcp.json');
    collectAsDir('hooks',
      (n) => n.endsWith('.json') || /\.(?:js|mjs|cjs|sh|bash|py)$/.test(n));
    collectAsDir('agents', (n) => n.endsWith('.md'));
    const diag = diagnoseAgentShieldFiles(asFiles);
    const diagExtra = {
      findings: diag.findings,
      unscanned: diag.unscanned,
      truncated: diag.truncated,
      filesScanned: diag.filesScanned,
      digest: diag.digest,
      mode: diag.mode,
      executesEcc: diag.executesEcc,
    };
    if (diag.findings.length === 0 && diag.unscanned.length === 0) {
      push('agentshield-diagnostic', true,
        `no AgentShield-pattern findings across ${diag.filesScanned} `
        + 'scanned file(s); read-only diagnostic, not a gate',
        diagExtra);
    } else if (diag.findings.length === 0) {
      const namedUnscanned = diag.unscanned.slice(0, 3).join(', ');
      push('agentshield-diagnostic', false,
        `no AgentShield-pattern findings across ${diag.filesScanned} `
        + `scanned file(s), but ${diag.unscanned.length} unscanned `
        + 'surface(s) could not be diagnosed (diagnostic only; '
        + `never blocks): ${namedUnscanned}`,
        { ...diagExtra, severity: 'warning' });
    } else {
      const named = diag.findings.slice(0, 3)
        .map((f) => `${f.rule}@${f.path}`).join(', ');
      push('agentshield-diagnostic', false,
        `${diag.findings.length} AgentShield-pattern finding(s) across `
        + `${diag.filesScanned} scanned file(s) (diagnostic only; `
        + `never blocks): ${named}`
        + (diag.unscanned.length > 0
          ? `; ${diag.unscanned.length} unscanned surface(s) could not `
            + `be diagnosed: ${diag.unscanned.slice(0, 3).join(', ')}`
          : ''),
        { ...diagExtra, severity: 'warning' });
    }
  }

  // Verification-binding and review-independence posture over task records.
  // Legacy schema-1 attestations are grandfathered and reported as warnings;
  // schema-2 payloads are strict contract claims, so unresolved/mismatched
  // journal evidence or unregistered review contexts fail the check.
  const scanTaskEvidence = () => {
    const out = {
      checked: 0, malformed: [], verification: {
        legacyUnbound: 0, legacyUnboundFormal: 0, formalLegacyTasks: [],
        totalChecks: 0, bound: 0, invalid: [],
      }, review: {
        legacyUnregistered: 0, registered: 0, waived: 0, invalid: [],
      },
    };
    let dirAbs;
    try { dirAbs = resolveInside(projectRoot, config.paths.tasks, 'doctor:tasks'); }
    catch { return out; }
    const st = lstatOrNull(dirAbs);
    if (!st || !st.isDirectory() || st.isSymbolicLink()) return out;
    const cap = 200;
    let entries;
    try { entries = readDirBounded(dirAbs, cap).entries; }
    catch (e) {
      out.malformed.push(`tasks: ${e.code ?? e.message}`);
      return out;
    }
    for (const entry of entries) {
      if (!entry.name.endsWith('.json') || out.checked >= cap) continue;
      if (!entry.isFile() || entry.isSymbolicLink()) continue;
      out.checked += 1;
      const label = `tasks/${entry.name}`;
      let task;
      try {
        const lim = readLimitedCached(path.join(dirAbs, entry.name),
          loadLimits().maxDocumentBytes);
        if (lim.exceeded) throw new Error('DOCUMENT_TOO_LARGE');
        task = validateTaskShape(JSON.parse(decodeUtf8Strict(
          lim.content, 'INVALID_UTF8', label)), label);
      } catch (e) {
        out.malformed.push(`${label}: ${e.code ?? e.message}`);
        continue;
      }
      if (task.verification !== null && task.verification !== undefined) {
        try {
          const verification = validateVerification(task.verification);
          out.verification.totalChecks += verification.checks.length;
          if (verification.schemaVersion === 2) {
            for (const [index, check] of verification.checks.entries()) {
              const inspected = inspectVerifyRunBinding(ctx, check);
              if (inspected.ok) out.verification.bound += 1;
              else {
                out.verification.invalid.push(
                  `${task.id} check ${index}: ${inspected.code}`);
              }
            }
          } else {
            out.verification.legacyUnbound += verification.checks.length;
            const formal = typeof task.specId === 'string'
              && typeof task.designId === 'string';
            if (formal) {
              out.verification.legacyUnboundFormal += verification.checks.length;
              if (out.verification.formalLegacyTasks.length < 20) {
                out.verification.formalLegacyTasks.push(task.id);
              }
            }
          }
        } catch (e) {
          out.verification.invalid.push(`${task.id}: ${e.code ?? e.message}`);
        }
      }
      if (task.review !== null && task.review !== undefined) {
        try {
          const review = validateReview(task.review, task);
          const inspected = inspectReviewIndependence(ctx, task, review);
          if (inspected.state === 'separate-registered') out.review.registered += 1;
          else if (inspected.state === 'waived') out.review.waived += 1;
          else if (inspected.state === 'legacy-declared') out.review.legacyUnregistered += 1;
          else {
            out.review.invalid.push(`${task.id}: ${inspected.code}`);
          }
        } catch (e) {
          out.review.invalid.push(`${task.id}: ${e.code ?? e.message}`);
        }
      }
    }
    return out;
  };
  const evidenceScan = scanTaskEvidence();
  {
    const strictBad = evidenceScan.verification.invalid.length
      + evidenceScan.malformed.length;
    const legacy = evidenceScan.verification.legacyUnbound;
    const formalLegacy = evidenceScan.verification.legacyUnboundFormal;
    const ok = strictBad === 0 && legacy === 0;
    const formalNote = formalLegacy > 0
      ? `; ${formalLegacy} of them belong to formal-route task(s) `
        + `(${evidenceScan.verification.formalLegacyTasks.slice(0, 3).join(', ')}) `
        + 'and must move to executed verify-run bindings for the formal route - '
        + 'safe backfill requires a new `scopegrain verify run`, never a '
        + 'synthesized binding'
      : '';
    const detail = strictBad > 0
      ? `${strictBad} invalid strict verification binding(s): `
        + [...evidenceScan.verification.invalid, ...evidenceScan.malformed]
          .slice(0, 5).join('; ')
      : legacy > 0
        ? `${legacy} legacy verification check(s) lack executed verify-run evidence `
          + '(declared evidence grandfathered: expected in daily operation, '
          + `non-blocking; failures remain 0)${formalNote}`
        : evidenceScan.verification.bound > 0
          ? `${evidenceScan.verification.bound} check(s) bound to journaled verify-run evidence`
          : 'no verification evidence recorded';
    const totalChecks = evidenceScan.verification.totalChecks;
    push('verification-evidence', ok, detail, {
      ...(strictBad === 0 && legacy > 0 ? { severity: 'warning' } : {}),
      checkedTasks: evidenceScan.checked,
      checks: totalChecks,
      legacyUnbound: legacy,
      legacyUnboundFormal: formalLegacy,
      formalLegacyTasks: evidenceScan.verification.formalLegacyTasks,
      bound: evidenceScan.verification.bound,
      boundOfChecks: totalChecks === 0 ? null
        : evidenceScan.verification.bound / totalChecks,
      invalid: evidenceScan.verification.invalid.slice(0, 20),
    });
  }
  {
    const strictBad = evidenceScan.review.invalid.length
      + evidenceScan.malformed.length;
    const legacy = evidenceScan.review.legacyUnregistered;
    const ok = strictBad === 0 && legacy === 0;
    const detail = strictBad > 0
      ? `${strictBad} invalid registered review context(s): `
        + evidenceScan.review.invalid.slice(0, 5).join('; ')
      : legacy > 0
        ? `${legacy} legacy fresh review(s) use unregistered context labels `
          + '(declared review grandfathered: expected in daily operation, '
          + 'non-blocking; failures remain 0)'
        : evidenceScan.review.registered > 0 || evidenceScan.review.waived > 0
          ? `${evidenceScan.review.registered} registered independent review(s), `
            + `${evidenceScan.review.waived} waived`
          : 'no review evidence recorded';
    push('review-independence', ok, detail, {
      ...(strictBad === 0 && legacy > 0 ? { severity: 'warning' } : {}),
      checkedTasks: evidenceScan.checked,
      legacyUnregistered: legacy,
      registered: evidenceScan.review.registered,
      waived: evidenceScan.review.waived,
      invalid: evidenceScan.review.invalid.slice(0, 20),
    });
  }

  // User artifacts integrity: optional <configDir>/context.md plus JSON
  // records under user-owned artifact stores (tasks, plans, specs, designs,
  // reports, approvals). Bounded, read-only, rejects symlinks and bad JSON.
  {
    const limits = loadLimits();
    const bad = [];
    let checked = 0;
    const cap = 500;
    const contextRel = ctx.configDir === '.'
      ? 'context.md' : `${ctx.configDir}/context.md`;
    let contextAbs = null;
    try { contextAbs = resolveInside(projectRoot, contextRel, 'doctor:context.md'); }
    catch { contextAbs = null; }
    const ctxSt = contextAbs ? lstatOrNull(contextAbs) : null;
    if (ctxSt) {
      checked++;
      if (ctxSt.isSymbolicLink() || !ctxSt.isFile()) {
        bad.push('context.md: not a regular file');
      } else {
        try {
          const lim = readLimitedCached(contextAbs, limits.maxDocumentBytes);
          if (lim.exceeded) {
            bad.push('context.md: DOCUMENT_TOO_LARGE');
          } else {
            decodeUtf8Strict(lim.content, 'INVALID_UTF8', 'context.md');
          }
        } catch (e) {
          bad.push(`context.md: ${e.code ?? e.message}`);
        }
      }
    }
    const scanDirs = [
      { label: 'tasks', rel: config.paths.tasks },
      { label: 'plans', rel: config.paths.plans },
      { label: 'specs', rel: `${config.paths.plans}/specs` },
      { label: 'designs', rel: `${config.paths.plans}/designs` },
      { label: 'reports', rel: config.paths.reports },
      { label: 'approvals', rel: `${config.paths.decisions}/approvals` },
    ];
    for (const { label, rel } of scanDirs) {
      if (checked >= cap) break;
      let dirAbs;
      try { dirAbs = resolveInside(projectRoot, rel, `doctor:${label}`); }
      catch { continue; }
      const st = lstatOrNull(dirAbs);
      if (!st || !st.isDirectory()) continue;
      let entries;
      try { entries = readDirBounded(dirAbs, cap - checked).entries; }
      catch (e) { bad.push(`${label}: ${e.code ?? e.message}`); continue; }
      for (const e of entries) {
        if (checked >= cap) break;
        if (!e.name.endsWith('.json')) continue;
        checked++;
        const fAbs = path.join(dirAbs, e.name);
        if (e.isSymbolicLink() || !e.isFile()) {
          bad.push(`${label}/${e.name}: not a regular file`);
          continue;
        }
        try {
          const lim = readLimitedCached(fAbs, limits.maxDocumentBytes);
          if (lim.exceeded) {
            bad.push(`${label}/${e.name}: DOCUMENT_TOO_LARGE`);
            continue;
          }
          const raw = decodeUtf8Strict(
            lim.content, 'INVALID_UTF8', `${label}/${e.name}`);
          const parsed = JSON.parse(raw);
          if (parsed === null || typeof parsed !== 'object'
              || Array.isArray(parsed)) {
            bad.push(`${label}/${e.name}: not a JSON object`);
          }
        } catch (err2) {
          bad.push(`${label}/${e.name}: ${err2.code ?? 'MALFORMED_JSON'}`);
        }
      }
    }
    if (bad.length === 0) {
      push('user-artifacts', true,
        checked === 0
          ? 'no user artifacts yet'
          : `${checked} user artifact(s) valid`,
        { checked });
    } else {
      push('user-artifacts', false,
        `${bad.length} malformed user artifact(s): ${bad.slice(0, 5).join('; ')}`,
        { checked, malformed: bad.slice(0, 20) });
    }
  }

  // Optional global user config (~/.config/scopegrain/config.json). Never
  // overrides workspace config; malformed global file surfaces as warning.
  {
    try {
      const uc = loadUserConfig();
      push('user-config', true,
        uc.exists
          ? `valid user defaults at ${uc.path} (workspace always takes precedence)`
          : 'no global user config (using workspace/policy defaults)',
        { path: uc.path, exists: uc.exists, source: uc.source });
    } catch (e) {
      push('user-config', false,
        `malformed global user config: ${e.code ?? 'ERROR'}: ${e.message}`,
        { severity: 'warning' });
    }
  }

  let current = null;
  try {
    // Reuse the persisted structure index when present (same posture as
    // semantic investigation/bootstrap) instead of re-running the full
    // source walk during doctor; a missing/unreadable index falls back to
    // the bounded walk inside inspectProject.
    current = inspectProject(projectRoot, {
      structureIndex: readStoredStructureIndex(
        stateRootAbs, config.paths.state),
    });
  } catch (e) {
    warnings.push(`discovery failed: ${e.message}`);
  }
  if (current) {
    for (const w of current.warnings) {
      warnings.push(`discovery:${w.code} ${w.message}`);
    }
  }
  const changedDiscovery = !!current
    && current.fingerprint !== config.discovery.fingerprint;
  let discoveryDiff = null;
  if (changedDiscovery) {
    warnings.push('manifest fingerprint changed since init; repair: '
      + '`scopegrain init --project . --repin --apply` re-pins discovery');
    try {
      discoveryDiff = diffInvestigation(
        config, investigateProject(projectRoot, { config }));
    } catch {
      discoveryDiff = null;
    }
    if (discoveryDiff) {
      for (const d of discoveryDiff.staleDecisions) {
        warnings.push(`stale decision: ${d}`);
      }
    }
  }

  // summary partitions the outcome so consumers can distinguish "checks
  // failed" from "checks passed but warnings exist" without parsing the
  // status string: every failed check produces exactly one warnings[]
  // entry, so warnings.length - failureCount is the pure warning count.
  // status is unchanged: 'needs-attention' whenever warnings exist.
  const ok = warnings.length === 0;
  return {
    schemaVersion: 1,
    status: ok ? 'ready' : 'needs-attention',
    summary: {
      ok: checks.filter((c) => c.ok).length,
      warnings: warnings.length - failureCount,
      failures: failureCount,
    },
    changedDiscovery,
    discoveryDiff,
    upgradeAvailable,
    eccPinUpgradeAvailable,
    checks,
    warnings,
  };
}
