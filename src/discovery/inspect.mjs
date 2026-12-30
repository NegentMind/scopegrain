// SPDX-License-Identifier: Apache-2.0
// Read-only project discovery. No writes, no shell, no network.
// Only allowlisted manifests are opened, with size, depth and entry bounds.
// The persisted projectSummary (summary.mjs) is derived from the same
// bounded walk vocabulary: it reuses the structure scan at the discovery
// policy limits (or a caller-supplied stored index), and only reads the
// declared goal sources (README/PRODUCT/AGENTS/CLAUDE/instructions).
import path from 'node:path';
import crypto from 'node:crypto';
import { decodeUtf8Strict, lstatOrNull, readDirBounded, readFileLimited }
  from '../core/fsx.mjs';
import { err } from '../core/errors.mjs';
import { resolveProjectRoot } from '../core/paths.mjs';
import { loadLimits, validateDiscoveryScanPolicy }
  from '../core/policy.mjs';
import { buildProjectSummary } from './summary.mjs';
import { loadGitignore } from './gitignore.mjs';

// Scan bounds are declared in policy/operation-limits.json
// (discoveryScan.maxDepth / .maxEntries, task 274) and validated by
// core/policy.mjs; the historical defaults 4 / 1000 live there. This
// repo still reports partial scans when they are exceeded — the caps
// were not raised to silence the flags.
const MAX_MANIFEST_BYTES = 128 * 1024;

const EXCLUDED_DIRS = new Set([
  '.git', 'node_modules', 'vendor', '.venv', 'venv', 'target', 'dist',
  'build', 'coverage', 'legacy', '.scopegrain',
  // Generated graph/cache outputs are not live project source and must not
  // consume the bounded discovery scan (audit A-15 / BUG-5).
  'graphify-out',
  // 'provenance' is the local-only retired-resource archive, not live
  // project source; '.tmp' is test scratch - neither may shape stacks,
  // evidence or the fingerprint.
  'provenance', '.tmp',
]);

const MANIFEST_STACK = new Map([
  ['package.json', 'node'],
  ['Cargo.toml', 'rust'],
  ['pyproject.toml', 'python'],
  ['go.mod', 'go'],
  ['pom.xml', 'java'],
  ['composer.json', 'php'],
  ['Gemfile', 'ruby'],
]);

// G-01: the project-root .gitignore is honored by the bounded walk
// (gitignore.mjs): ignored/untracked-local content (e.g. local simulation
// workspaces) must not shape manifests, proposed commands or the
// fingerprint. Scope stays bounded and deterministic — only the root
// .gitignore is read (no nested files, no global excludes, no git
// execution), it is never followed through a symlink, and an unreadable/
// oversized/invalid ignore file degrades to the static EXCLUDED_DIRS /
// isSkippableDir rules below. SCAN_TRUNCATED / SCAN_PARTIAL_DEPTH still
// declare partial coverage when the discoveryScan caps are exceeded.
const INSTRUCTION_FILES = new Set(['AGENTS.md', 'CLAUDE.md', 'README.md']);

const LOCKFILE_PM = new Map([
  ['package-lock.json', 'npm'],
  ['npm-shrinkwrap.json', 'npm'],
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
]);

const PROPOSED_SCRIPTS = ['test', 'lint', 'check', 'typecheck', 'build'];
const KNOWN_PM = new Set(['npm', 'pnpm', 'yarn', 'bun']);

function isDotnetManifest(name) {
  return name.endsWith('.sln') || name.endsWith('.csproj');
}

function isSkippableDir(name) {
  if (EXCLUDED_DIRS.has(name)) return true;
  if (name === '.github') return false;
  return name.startsWith('.');
}

function presentLockfiles(dirAbs) {
  const found = new Set();
  for (const [name, pm] of LOCKFILE_PM) {
    const st = lstatOrNull(path.join(dirAbs, name));
    if (st && st.isFile() && !st.isSymbolicLink()) found.add(pm);
  }
  return found;
}

// package-manager resolution, per the amended decision:
// - declared known packageManager wins; conflicting lockfiles warn.
// - otherwise exactly one recognized lockfile manager wins.
// - unknown declared manager, none or ambiguous signals: no manager is
//   chosen (command:null) plus an explicit warning. Never silently npm.
// `unresolved` carries the warning code that explains a null command so
// downstream consumers can give a precise remediation hint.
function resolvePackageManager(dirAbs, pkg, warnings, relDir) {
  const at = relDir || '.';
  const declared = typeof pkg.packageManager === 'string'
    ? pkg.packageManager.split('@')[0]
    : null;
  if (declared && !KNOWN_PM.has(declared)) {
    warnings.push({
      code: 'UNKNOWN_PACKAGE_MANAGER',
      message: `unrecognized packageManager '${declared}' at ${at}`,
      path: at,
    });
    return { pm: null, ambiguous: true, unresolved: 'UNKNOWN_PACKAGE_MANAGER' };
  }
  const lockPms = presentLockfiles(dirAbs);
  if (declared) {
    const conflicts = [...lockPms].filter((pm) => pm !== declared);
    if (conflicts.length > 0) {
      warnings.push({
        code: 'CONTRADICTORY_PM',
        message: `packageManager declares '${declared}' but lockfiles suggest: ${conflicts.join(', ')}`,
        path: at,
      });
    }
    return { pm: declared, ambiguous: false, unresolved: null };
  }
  if (lockPms.size === 1) {
    return { pm: [...lockPms][0], ambiguous: false, unresolved: null };
  }
  if (lockPms.size > 1) {
    warnings.push({
      code: 'CONTRADICTORY_PM',
      message: `multiple lockfiles and no packageManager field at ${at}`,
      path: at,
    });
    return { pm: null, ambiguous: true, unresolved: 'CONTRADICTORY_PM' };
  }
  warnings.push({
    code: 'PACKAGE_MANAGER_UNCONFIRMED',
    message: `no packageManager field or lockfile at ${at}; manager unknown`,
    path: at,
  });
  return { pm: null, ambiguous: true, unresolved: 'PACKAGE_MANAGER_UNCONFIRMED' };
}

function inspectPackageJson(dirAbs, relDir, content, out) {
  let pkg;
  const source = relDir ? `${relDir}/package.json` : 'package.json';
  try {
    pkg = JSON.parse(decodeUtf8Strict(content, 'MALFORMED_JSON', source));
  } catch {
    out.warnings.push({
      code: 'MALFORMED_JSON',
      message: 'package.json is not valid JSON; scripts not proposed',
      path: source,
    });
    return;
  }
  if (pkg === null || typeof pkg !== 'object' || Array.isArray(pkg)) {
    out.warnings.push({
      code: 'INVALID_MANIFEST',
      message: 'package.json is not an object; scripts not proposed',
      path: source,
    });
    return;
  }
  const scripts = (pkg.scripts && typeof pkg.scripts === 'object'
    && !Array.isArray(pkg.scripts)) ? pkg.scripts : {};
  const wanted = PROPOSED_SCRIPTS.filter((name) =>
    typeof scripts[name] === 'string' && scripts[name].trim() !== '');
  if (wanted.length === 0) return;
  const { pm, ambiguous, unresolved } = resolvePackageManager(
    dirAbs, pkg, out.warnings, relDir);
  const cwd = relDir || '.';
  for (const name of wanted) {
    out.commands.push({
      command: ambiguous ? null : `${pm} run ${name}`,
      script: name,
      cwd,
      source,
      approved: false,
      ...(ambiguous ? { unresolved } : {}),
    });
  }
}

export function inspectProject(projectInput, options = {}) {
  const root = resolveProjectRoot(projectInput);
  // Task 709: init projects the planned root entrypoints (the exact
  // bytes bootstrap will write, via options.projectedInstructions —
  // a Map or plain object keyed by 'AGENTS.md' / 'CLAUDE.md') so the
  // fingerprint pinned at init describes the POST-init tree, not the
  // pre-init one. A projected destination absent on disk fingerprints
  // by its planned content, with the same cap and part shape as a
  // disk-read instruction file; a destination already on disk always
  // fingerprints by its disk bytes, projected or not.
  const projected = new Map();
  const projectedInput = options?.projectedInstructions;
  if (projectedInput !== undefined && projectedInput !== null) {
    const entries = projectedInput instanceof Map
      ? projectedInput.entries() : Object.entries(projectedInput);
    for (const [rel, content] of entries) {
      if (rel !== 'AGENTS.md' && rel !== 'CLAUDE.md') continue;
      if (typeof content !== 'string' && !Buffer.isBuffer(content)) {
        throw err('INVALID_VALUE',
          `projected instruction content must be string or Buffer: ${rel}`);
      }
      projected.set(rel,
        Buffer.isBuffer(content) ? content : Buffer.from(content));
    }
  }
  // Declared scan bounds (task 274): validated before any traversal,
  // so a malformed discoveryScan block fails closed typed
  // (POLICY_MALFORMED) and produces no scan result at all.
  const scan = validateDiscoveryScanPolicy(loadLimits().discoveryScan);
  const ignored = loadGitignore(root);
  const out = {
    schemaVersion: 1,
    stacks: [],
    evidence: [],
    commands: [],
    fingerprint: '',
    warnings: [],
  };
  const stacksByName = new Map();
  const fingerprintParts = [];
  const rootInstructionsSeen = new Set();
  let rootTruncated = false;
  let visited = 0;
  let truncated = false;
  let depthLimited = false;

  const stack = [{ dir: root, rel: '', depth: 0 }];
  while (stack.length > 0) {
    if (visited >= scan.maxEntries) {
      truncated = true; // budget exhausted: queued dirs are never listed
      break;
    }
    const { dir, rel, depth } = stack.pop();
    const remaining = scan.maxEntries - visited;
    let listing;
    try {
      listing = readDirBounded(dir, remaining);
    } catch (e) {
      out.warnings.push({
        code: 'DIR_UNREADABLE',
        message: `cannot list directory: ${e.code || e.message}`,
        path: rel || '.',
      });
      continue;
    }
    if (listing.truncated) {
      truncated = true;
      if (rel === '') rootTruncated = true;
    }
    const dirents = listing.entries
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const dirent of dirents) {
      visited += 1;
      if (dirent.isSymbolicLink()) continue; // never follow links/junctions
      const relPath = rel ? `${rel}/${dirent.name}` : dirent.name;
      if (ignored.isIgnored(relPath, dirent.isDirectory())) continue;
      if (rel === '' && INSTRUCTION_FILES.has(dirent.name)) {
        rootInstructionsSeen.add(dirent.name);
      }
      if (dirent.isDirectory()) {
        if (isSkippableDir(dirent.name)) continue;
        if (depth < scan.maxDepth) {
          stack.push({ dir: path.join(dir, dirent.name), rel: relPath, depth: depth + 1 });
        } else {
          depthLimited = true;
        }
        continue;
      }
      if (!dirent.isFile()) continue;

      if (INSTRUCTION_FILES.has(dirent.name)) {
        // Task 279 decision: CONTENT (bounded hash), not presence, for
        // instruction files — with one declared exclusion. Presence +
        // mtime was rejected: mtime is not reproducible across
        // checkouts or copies (the fingerprint is path- and
        // checkout-independent) and size alone misses same-size edits.
        // The digest below is over the same bounded read the manifests
        // use (MAX_MANIFEST_BYTES); over-cap or unreadable files fall
        // back to a size/null marker mirroring the manifest paths, so
        // a size change still moves the fingerprint within the cap.
        //
        // Root AGENTS.md / CLAUDE.md are content-tracked exactly
        // like every other instruction file (task 709, closing the
        // task-279 declared exclusion): init writes them AFTER the
        // pre-init scan, so prepareInit projects the planned bytes
        // through options.projectedInstructions and a destination
        // absent on disk fingerprints by that planned content below
        // — the same bytes applyPlan then writes. Presence on disk
        // always wins over projection, so the post-init plain scan
        // reproduces the pinned fingerprint byte for byte.
        out.evidence.push({ type: 'instructions', path: relPath });
        const instructionAbs = path.join(dir, dirent.name);
        let limited;
        try {
          limited = readFileLimited(instructionAbs, MAX_MANIFEST_BYTES);
        } catch (e) {
          out.warnings.push({
            code: 'INSTRUCTIONS_UNREADABLE',
            message: `cannot read instruction file: ${e.code || e.message}`,
            path: relPath,
          });
          fingerprintParts.push(
            JSON.stringify([relPath, 'instructions', null, null]));
          continue;
        }
        if (limited.exceeded) {
          out.warnings.push({
            code: 'INSTRUCTIONS_TOO_LARGE',
            message: `instruction file exceeds ${MAX_MANIFEST_BYTES} bytes; content skipped`,
            path: relPath,
          });
          fingerprintParts.push(
            JSON.stringify([relPath, 'instructions', limited.size, null]));
          continue;
        }
        const digest = crypto.createHash('sha256')
          .update(limited.content).digest('hex');
        fingerprintParts.push(
          JSON.stringify([relPath, 'instructions', limited.size, digest]));
        continue;
      }
      if (LOCKFILE_PM.has(dirent.name)) {
        // Presence only: lockfiles are never opened, but their existence
        // changes command proposals and therefore the fingerprint.
        out.evidence.push({ type: 'lockfile', path: relPath });
        fingerprintParts.push(JSON.stringify([relPath, 'lockfile']));
        continue;
      }
      const stackName = MANIFEST_STACK.get(dirent.name)
        || (isDotnetManifest(dirent.name) ? 'dotnet' : null);
      if (!stackName) continue;

      const absPath = path.join(dir, dirent.name);
      if (!stacksByName.has(stackName)) {
        stacksByName.set(stackName, { name: stackName, manifests: [] });
      }
      stacksByName.get(stackName).manifests.push(relPath);
      let limited;
      try {
        limited = readFileLimited(absPath, MAX_MANIFEST_BYTES);
      } catch (e) {
        out.warnings.push({
          code: 'MANIFEST_UNREADABLE',
          message: `cannot read manifest: ${e.code || e.message}`,
          path: relPath,
        });
        out.evidence.push({ type: 'manifest', path: relPath, read: false });
        continue;
      }
      if (limited.exceeded) {
        out.warnings.push({
          code: 'MANIFEST_TOO_LARGE',
          message: `manifest exceeds ${MAX_MANIFEST_BYTES} bytes; content skipped`,
          path: relPath,
        });
        out.evidence.push({ type: 'manifest', path: relPath, read: false });
        fingerprintParts.push(JSON.stringify([relPath, limited.size, null]));
        continue;
      }
      // Non-roundtrippable UTF-8 means the manifest bytes cannot be
      // faithfully represented as text: fingerprinting the lossy decode
      // would let distinct corruptions collide, so the file is marked
      // unread (mirroring the too-large path) with an explicit warning.
      let manifestText;
      try {
        manifestText = decodeUtf8Strict(
          limited.content, 'MANIFEST_MALFORMED', relPath);
      } catch {
        out.warnings.push({
          code: 'MANIFEST_MALFORMED',
          message: 'manifest is not valid UTF-8; content skipped',
          path: relPath,
        });
        out.evidence.push({ type: 'manifest', path: relPath, read: false });
        fingerprintParts.push(JSON.stringify([relPath, limited.size, null]));
        continue;
      }
      out.evidence.push({ type: 'manifest', path: relPath, read: true });
      fingerprintParts.push(JSON.stringify([relPath, limited.size, manifestText]));
      if (dirent.name === 'package.json') {
        inspectPackageJson(dir, rel, limited.content, out);
      }
    }
  }
  if (truncated) {
    out.warnings.push({
      code: 'SCAN_TRUNCATED',
      message: `entry limit ${scan.maxEntries} reached; scan is partial`,
    });
  }
  if (depthLimited) {
    out.warnings.push({
      code: 'SCAN_PARTIAL_DEPTH',
      message: `directories deeper than ${scan.maxDepth} were omitted; scan is partial`,
    });
  }

  // Projected root entrypoints absent on disk (init writes them after
  // pinning): fingerprint by planned content with the same cap and
  // part shape as the disk-read path above. Skipped when the root
  // listing itself was truncated — absence cannot be proven then, and
  // the scan already reports partial coverage.
  if (!rootTruncated) {
    for (const relPath of [...projected.keys()].sort()) {
      if (rootInstructionsSeen.has(relPath)) continue;
      if (ignored.isIgnored(relPath, false)) continue;
      const content = projected.get(relPath);
      out.evidence.push({ type: 'instructions', path: relPath });
      if (content.length > MAX_MANIFEST_BYTES) {
        out.warnings.push({
          code: 'INSTRUCTIONS_TOO_LARGE',
          message: `instruction file exceeds ${MAX_MANIFEST_BYTES} bytes; content skipped`,
          path: relPath,
        });
        fingerprintParts.push(
          JSON.stringify([relPath, 'instructions', content.length, null]));
        continue;
      }
      const digest = crypto.createHash('sha256')
        .update(content).digest('hex');
      fingerprintParts.push(
        JSON.stringify([relPath, 'instructions', content.length, digest]));
    }
  }

  out.stacks = [...stacksByName.values()]
    .sort((a, b) => a.name.localeCompare(b.name));
  out.fingerprint = crypto.createHash('sha256')
    .update(JSON.stringify(fingerprintParts.sort())).digest('hex');
  // Persisted project summary (summary.mjs): languages with exactly ONE main
  // language, the detected goal/spec and representative modules. Callers that
  // already hold a stored structure index pass it; otherwise the same bounded
  // structure walk runs at the discovery policy limits. Truncation codes are
  // merged into the scan warnings once per code (never invented: only when
  // the underlying scan declared them).
  const summaryOptions = {};
  if (options?.structureIndex !== undefined
      && options?.structureIndex !== null) {
    summaryOptions.structureIndex = options.structureIndex;
  }
  if (typeof options?.configDir === 'string') {
    summaryOptions.configDir = options.configDir;
  }
  out.projectSummary = buildProjectSummary(root, summaryOptions);
  // Keep the summary's truncation flags consistent with this scan's own
  // bounded result: two independent walks can hit different caps, and a
  // partial discovery scan must never be reported as complete (audit A-15).
  if (truncated && out.projectSummary.truncated !== true) {
    out.projectSummary.truncated = true;
    if (!out.projectSummary.warnings.some((w) => w.code === 'SCAN_TRUNCATED')) {
      out.projectSummary.warnings.push({
        code: 'SCAN_TRUNCATED',
        message: 'project summary is partial: discovery scan reached its entry budget',
      });
    }
  }
  if (depthLimited && out.projectSummary.partialDepth !== true) {
    out.projectSummary.partialDepth = true;
    if (!out.projectSummary.warnings.some((w) => w.code === 'SCAN_PARTIAL_DEPTH')) {
      out.projectSummary.warnings.push({
        code: 'SCAN_PARTIAL_DEPTH',
        message: 'project summary is partial: discovery scan omitted deep directories',
      });
    }
  }
  for (const warning of out.projectSummary.warnings) {
    if (!out.warnings.some((w) => w.code === warning.code)) {
      out.warnings.push({ code: warning.code, message: warning.message });
    }
  }
  return out;
}
