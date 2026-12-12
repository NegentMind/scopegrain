// SPDX-License-Identifier: Apache-2.0
// Read-only project discovery. No writes, no shell, no network.
// Only allowlisted manifests are opened, with size, depth and entry bounds.
import path from 'node:path';
import crypto from 'node:crypto';
import { decodeUtf8Strict, lstatOrNull, readDirBounded, readFileLimited }
  from '../core/fsx.mjs';
import { resolveProjectRoot } from '../core/paths.mjs';
import { loadLimits, validateDiscoveryScanPolicy }
  from '../core/policy.mjs';

// Scan bounds are declared in policy/operation-limits.json
// (discoveryScan.maxDepth / .maxEntries, task 274) and validated by
// core/policy.mjs; the historical defaults 4 / 1000 live there. This
// repo still reports partial scans when they are exceeded — the caps
// were not raised to silence the flags.
const MAX_MANIFEST_BYTES = 128 * 1024;

const EXCLUDED_DIRS = new Set([
  '.git', 'node_modules', 'vendor', '.venv', 'venv', 'target', 'dist',
  'build', 'coverage', 'legacy', '.scopegrain',
  // 'provenance' is the local-only retired-resource archive, not live
  // project source; '.tmp' is test scratch — neither may shape stacks,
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

// Task 274 decision: the project .gitignore is deliberately NOT
// consulted. Discovery is git-agnostic (read-only fs, no shell, no git
// execution), and gitignore semantics — negation, anchored paths,
// per-directory files, `**`, global excludes — cannot be honored by a
// bounded partial parser without silently dropping evidence or
// fingerprint inputs. The honest bounded signals remain EXCLUDED_DIRS
// / isSkippableDir plus the SCAN_TRUNCATED / SCAN_PARTIAL_DEPTH
// warnings when the declared discoveryScan caps are exceeded.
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

export function inspectProject(projectInput) {
  const root = resolveProjectRoot(projectInput);
  // Declared scan bounds (task 274): validated before any traversal,
  // so a malformed discoveryScan block fails closed typed
  // (POLICY_MALFORMED) and produces no scan result at all.
  const scan = validateDiscoveryScanPolicy(loadLimits().discoveryScan);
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
    if (listing.truncated) truncated = true;
    const dirents = listing.entries
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const dirent of dirents) {
      visited += 1;
      if (dirent.isSymbolicLink()) continue; // never follow links/junctions
      const relPath = rel ? `${rel}/${dirent.name}` : dirent.name;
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
        // Exclusion: root AGENTS.md / CLAUDE.md. Those two names are
        // harness-managed entrypoints — init writes them (and update
        // refreshes their managed region) AFTER the discovery
        // fingerprint is pinned, so any fingerprint part for them
        // (presence or content) would make every freshly initialized
        // project report changed discovery and break no-op re-init.
        // Tracking them correctly requires projecting planned file
        // contents at init time (bootstrap), which is outside this
        // task's registered scope; until then they stay
        // evidence-presence only. Root README.md is never
        // harness-written, and nested instruction files are
        // owner-authored, so all of those are content-tracked below.
        out.evidence.push({ type: 'instructions', path: relPath });
        if (rel === '' && dirent.name !== 'README.md') continue;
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

  out.stacks = [...stacksByName.values()]
    .sort((a, b) => a.name.localeCompare(b.name));
  out.fingerprint = crypto.createHash('sha256')
    .update(JSON.stringify(fingerprintParts.sort())).digest('hex');
  return out;
}
