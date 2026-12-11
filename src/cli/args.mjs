// SPDX-License-Identifier: Apache-2.0
import path from 'node:path';
import fs from 'node:fs';
import { err } from '../core/errors.mjs';
import { detectProjectRoot, resolveProjectRoot } from '../core/paths.mjs';
import { readFileLimited } from '../core/fsx.mjs';
import { loadLimits } from '../core/policy.mjs';

export function requireFlag(flags, name) {
  if (!flags[name]) throw err('INVALID_ARGS', `${name} is required`);
  return flags[name];
}

// --project default: explicit flag always wins; otherwise the nearest
// ancestor directory (cwd included, up to 10 ascents) holding
// .scopegrain/config.json is bound. With no marker, the error is the
// same INVALID_ARGS an explicit-but-missing flag produced before.
// init is the one verb that keeps requiring the flag explicitly: it
// names the directory to initialize, not a project to bind.
export function projectFlag(flags) {
  return flags['--project'] ?? detectProjectRoot(process.cwd())
    ?? requireFlag(flags, '--project');
}

// SEC-06 bound-root disclosure: annotate a mutating verb's result with
// the ancestor-resolved root it actually bound, marked
// projectRootSource:'ancestor' so implicit provenance is never mistaken
// for an explicit --project. Additive only: non-object results and
// results already carrying their own source/root pass through untouched.
export function withAncestorProjectRoot(result, ancestorRoot) {
  if (result === null || typeof result !== 'object' || Array.isArray(result)
      || Object.hasOwn(result, 'projectRootSource')) return result;
  let displayRoot = ancestorRoot;
  try { displayRoot = resolveProjectRoot(ancestorRoot); }
  catch { /* keep the detected path; dispatch already resolved it */ }
  return {
    ...result,
    ...(Object.hasOwn(result, 'projectRoot')
      ? {} : { projectRoot: displayRoot }),
    projectRootSource: 'ancestor',
  };
}

// CLI JSON inputs are bounded by the authored document limit.
export function readInputFile(file, label) {
  const abs = path.resolve(file);
  let st;
  try {
    st = fs.lstatSync(abs);
  } catch (e) {
    if (e && e.code === 'ENOENT') {
      throw err('INPUT_NOT_FOUND', `${label} not found: ${abs}`);
    }
    throw e;
  }
  if (!st.isFile() || st.isSymbolicLink()) {
    throw err('READ_FAILED', `${label} is not a regular file: ${abs}`);
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('INPUT_TOO_LARGE',
      `${label} exceeds ${loadLimits().maxDocumentBytes} bytes`);
  }
  try {
    const text = limited.content.toString('utf8');
    if (!Buffer.from(text, 'utf8').equals(limited.content)) {
      throw err('MALFORMED_JSON', `malformed JSON in ${label}: ${abs}`);
    }
    return JSON.parse(text);
  } catch {
    throw err('MALFORMED_JSON', `malformed JSON in ${label}: ${abs}`);
  }
}

// INPUT_OUTSIDE_PROJECT (SEC-04 / task 533): every project-bound verb that
// reads a caller-supplied document through a CLI flag warns on stderr,
// BEFORE dispatch, when that document resolves outside the resolved
// project root — same code and shape the post-dispatch --input/--baseline
// warning always used. Advisory only: TEMP/tooling inputs keep working,
// they just stop being silent. Documented exceptions (the single list
// lives in docs/security.md, "External input paths"):
// - verbs binding no project (config path/show/set, assess, journal
//   verify-telemetry): no resolved project root to measure against;
// - project-relative contained reads (rule propose --input, rule import
//   --from, restore --from, dist pack --source/--out, --config): the core
//   resolveInside/assertDestination rejects outside paths outright, so
//   nothing is silently read from outside — and a cwd-resolved warning
//   would use the wrong referent for project-relative inputs;
// - operator toolchain paths (vantadb setup --binary/--storage/
//   --install-dir, workflow --script): not project input documents;
//   --binary is required to resolve OUTSIDE the project and its digest
//   is pinned at enrollment and re-verified before every spawn.
const INPUT_FILE_FLAGS = [
  '--input', '--baseline', '--answers', '--evidence', '--assessment',
];
const CONTAINED_INPUT_VERBS = new Set(['rule propose', 'rule import']);

export function warnInputOutsideProject(io, cmdKey, spec, flags, rest) {
  if (CONTAINED_INPUT_VERBS.has(cmdKey)) return;
  let boundProject = null;
  if (cmdKey === 'init') {
    // init names the directory to initialize; it never binds by detection.
    boundProject = flags['--project'] ?? null;
  } else if (cmdKey === 'journal verify-anchor') {
    // Mirror the handler (src/cli/journal.mjs): it binds a project iff
    // --project or --config was passed, resolving the root through
    // projectFlag() (explicit flag, else cwd detection). With neither
    // flag the verb is standalone verification and binds nothing; with
    // --config but no detectable root, projectFlag() rejects in the
    // handler, so there is still no resolved root to warn against.
    boundProject = flags['--project']
      ?? (flags['--config'] !== undefined
        ? detectProjectRoot(process.cwd()) : null);
  } else if (spec.flags.includes('--project')) {
    // Mirror projectFlag(): explicit flag wins, else cwd detection.
    boundProject = flags['--project'] ?? detectProjectRoot(process.cwd());
  }
  if (!boundProject) return;
  const root = path.resolve(boundProject);
  const candidates = [];
  for (const name of INPUT_FILE_FLAGS) {
    if (typeof flags[name] === 'string' && flags[name] !== '') {
      candidates.push([name, flags[name]]);
    }
  }
  if (cmdKey === 'journal verify-anchor'
      && typeof rest[0] === 'string' && rest[0] !== '') {
    candidates.push(['FILE', rest[0]]);
  }
  for (const [label, value] of candidates) {
    const inputAbs = path.resolve(value);
    const rel = path.relative(root, inputAbs);
    if (rel === '..' || rel.startsWith(`..${path.sep}`)
        || path.isAbsolute(rel)) {
      io.stderr(JSON.stringify({ warning: {
        code: 'INPUT_OUTSIDE_PROJECT',
        message: `${label} resolves outside the project root: ${inputAbs}`,
      } }));
    }
  }
}

export function validateEvidenceArg(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw err('INVALID_EVIDENCE', 'evidence file must contain a JSON object');
  }
  for (const key of Object.keys(raw)) {
    if (key !== 'verification' && key !== 'review') {
      throw err('INVALID_EVIDENCE',
        `evidence file may only contain verification/review, got '${key}'`);
    }
  }
  return raw;
}

// Strict non-negative decimal parsing for CLI integer flags.
export function decimalInt(value, label) {
  if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) {
    throw err('INVALID_ARGS', `${label} must be a non-negative decimal integer`);
  }
  return Number(value);
}
