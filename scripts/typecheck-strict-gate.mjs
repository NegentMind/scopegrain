#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Progressive strict-typecheck gate for the critical core modules.
//
// tsconfig.core.json checks ALL of src/**/*.mjs with checkJs and the
// strict-family flags that are safe globally. Full strict mode (strict +
// noImplicitAny + strictNullChecks) is still too noisy on a large JS
// codebase to enable everywhere at once, so tsconfig.core-strict.json
// enables it over the critical modules first (journal, integrity, locks,
// transition, tasks, evidence). TypeScript has no per-file strict flags,
// so the strict project loads the module dependency graph too and this
// gate filters diagnostics to the scoped files.
//
// The baselined strict debt is explicit, per file and TS error code, in
// scripts/typecheck-strict-baseline.json. The gate fails when:
//   - any scoped critical file is missing from the baseline (a new
//     critical module cannot silently escape strict checking), or
//   - any scoped file gains a new error code or exceeds its baseline
//     count (strict debt can only go down).
// `--update` rewrites the baseline after a deliberate reduction or when
// a new critical file is added to the strict scope.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');
export const STRICT_CONFIG_REL = 'tsconfig.core-strict.json';
export const BASELINE_REL = 'scripts/typecheck-strict-baseline.json';

export function patternToRegExp(pattern) {
  const normalized = String(pattern).replace(/\\/g, '/').replace(/^\.\//, '');
  let source = '';
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        i += 1;
        if (normalized[i + 1] === '/') {
          i += 1;
          source += '(?:.*/)?';
        } else {
          source += '.*';
        }
      } else {
        source += '[^/]*';
      }
    } else if ('\\^$+?.()|{}[]'.includes(ch)) {
      source += `\\${ch}`;
    } else {
      source += ch;
    }
  }
  return new RegExp(`^${source}$`);
}

export function scopeMatchers(include) {
  const patterns = Array.isArray(include) ? include : [];
  return patterns.map((pattern) => patternToRegExp(pattern));
}

export function normalizeRel(file) {
  return String(file).replace(/\\/g, '/').replace(/^\.\//, '');
}

export function parseTscDiagnostics(output) {
  const diagnostics = [];
  const configErrors = [];
  const lines = String(output).split(/\r?\n/);
  for (const line of lines) {
    const match = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/.exec(line);
    if (match) {
      diagnostics.push({
        file: normalizeRel(match[1]),
        line: Number(match[2]),
        column: Number(match[3]),
        code: match[4],
        message: match[5],
      });
      continue;
    }
    if (/^\s*error TS\d+:/.test(line)) {
      configErrors.push(line.trim());
    }
  }
  return { diagnostics, configErrors };
}

export function filterScopedDiagnostics(diagnostics, include) {
  const matchers = scopeMatchers(include);
  return diagnostics.filter((d) => matchers.some((re) => re.test(d.file)));
}

export function countByFileAndCode(diagnostics) {
  const counts = {};
  for (const d of diagnostics) {
    const file = d.file;
    counts[file] ??= {};
    counts[file][d.code] = (counts[file][d.code] ?? 0) + 1;
  }
  return counts;
}

export function compareStrictBaseline({ scopeFiles, current, baseline }) {
  const allowedFiles = baseline?.files && typeof baseline.files === 'object'
    ? baseline.files : {};
  const regressions = [];
  const improvements = [];
  const sortedScope = [...new Set(scopeFiles)].sort();
  const missingScope = sortedScope.filter(
    (file) => !Object.hasOwn(allowedFiles, file));
  for (const file of sortedScope) {
    const currentCodes = current[file] ?? {};
    const allowedCodes = allowedFiles[file] ?? {};
    for (const [code, count] of Object.entries(currentCodes)) {
      const allowed = allowedCodes[code];
      if (allowed === undefined) {
        regressions.push({ file, code, current: count, allowed: 0,
          reason: 'new-error-code' });
      } else if (count > allowed) {
        regressions.push({ file, code, current: count, allowed,
          reason: 'above-baseline' });
      } else if (count < allowed) {
        improvements.push({ file, code, current: count, allowed });
      }
    }
    for (const [code, allowed] of Object.entries(allowedCodes)) {
      if ((currentCodes[code] ?? 0) < allowed
          && !improvements.some((i) => i.file === file && i.code === code)) {
        improvements.push({ file, code, current: currentCodes[code] ?? 0,
          allowed });
      }
    }
  }
  const staleBaseline = Object.keys(allowedFiles).sort()
    .filter((file) => !sortedScope.includes(file));
  return { regressions, improvements, missingScope, staleBaseline };
}

function listMjsFiles(dir, rel = '') {
  const abs = rel ? path.join(dir, rel) : dir;
  if (!fs.existsSync(abs)) return [];
  const out = [];
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listMjsFiles(dir, childRel));
    else if (entry.isFile() && entry.name.endsWith('.mjs')) out.push(childRel);
  }
  return out;
}

export function resolveScopeFiles(root, include) {
  const matchers = scopeMatchers(include);
  return listMjsFiles(root, 'src')
    .filter((file) => matchers.some((re) => re.test(file)))
    .sort();
}

export function loadStrictInclude(root) {
  const config = JSON.parse(
    fs.readFileSync(path.join(root, STRICT_CONFIG_REL), 'utf8'));
  if (!Array.isArray(config.include) || config.include.length === 0) {
    throw new Error(`${STRICT_CONFIG_REL} must declare an include array`);
  }
  return config.include;
}

function runTsc(root, configRel) {
  const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
  if (!fs.existsSync(tscBin)) {
    return { error: `TypeScript compiler not found at ${tscBin}` };
  }
  const run = spawnSync(process.execPath, [tscBin, '-p', configRel], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (run.error) return { error: String(run.error.message ?? run.error) };
  return {
    status: run.status,
    output: `${run.stdout ?? ''}${run.stderr ?? ''}`,
  };
}

function readBaseline(root) {
  const abs = path.join(root, BASELINE_REL);
  return JSON.parse(fs.readFileSync(abs, 'utf8'));
}

function writeBaseline(root, scopeFiles, current) {
  const files = {};
  for (const file of [...scopeFiles].sort()) {
    files[file] = {};
    for (const [code, count] of Object.entries(current[file] ?? {})
      .sort(([a], [b]) => a.localeCompare(b))) {
      files[file][code] = count;
    }
  }
  const doc = {
    schemaVersion: 1,
    note: 'Explicit strict-mode debt for the critical modules in '
      + 'tsconfig.core-strict.json, counted per file and TS error code. '
      + 'The strict gate only allows counts to go down; regenerate with '
      + '`node scripts/typecheck-strict-gate.mjs --update` after reducing '
      + 'debt or intentionally adding a critical module.',
    config: STRICT_CONFIG_REL,
    files,
  };
  const abs = path.join(root, BASELINE_REL);
  fs.writeFileSync(abs, `${JSON.stringify(doc, null, 2)}\n`);
  return doc;
}

export function runStrictGate({ root = ROOT, update = false } = {}) {
  const include = loadStrictInclude(root);
  const scopeFiles = resolveScopeFiles(root, include);
  const run = runTsc(root, STRICT_CONFIG_REL);
  if (run.error) {
    return { ok: false, fatal: run.error, scopeFiles };
  }
  const { diagnostics, configErrors } = parseTscDiagnostics(run.output);
  if (configErrors.length > 0) {
    return { ok: false, fatal: configErrors.join('\n'), scopeFiles };
  }
  if (run.status !== 0 && diagnostics.length === 0) {
    return { ok: false, fatal:
      `tsc exited with status ${run.status} and no parsed diagnostics`,
      scopeFiles };
  }
  const scoped = filterScopedDiagnostics(diagnostics, include);
  const current = countByFileAndCode(scoped);
  if (update) {
    writeBaseline(root, scopeFiles, current);
    return {
      ok: true, updated: true, scopeFiles, current,
      gatedErrors: scoped.length,
    };
  }
  const baseline = readBaseline(root);
  const comparison = compareStrictBaseline({ scopeFiles, current, baseline });
  const ok = comparison.regressions.length === 0
    && comparison.missingScope.length === 0;
  return {
    ok, updated: false, scopeFiles, current, gatedErrors: scoped.length,
    ...comparison,
  };
}

function printResult(result) {
  if (result.fatal) {
    process.stderr.write(`typecheck-strict-gate: ${result.fatal}\n`);
    return;
  }
  if (result.updated) {
    process.stdout.write(
      `typecheck-strict-gate: baseline updated for ${result.scopeFiles.length} `
      + `critical file(s), ${result.gatedErrors} strict error(s) recorded\n`);
    return;
  }
  if (result.ok) {
    process.stdout.write(
      `typecheck-strict-gate: ${result.scopeFiles.length} critical file(s), `
      + `${result.gatedErrors} known strict error(s) within baseline, `
      + `0 regressions\n`);
    if (result.improvements.length > 0) {
      process.stdout.write(
        `typecheck-strict-gate: ${result.improvements.length} baseline `
        + 'count(s) can be lowered with --update\n');
    }
    return;
  }
  process.stderr.write('typecheck-strict-gate: strict regression detected\n');
  for (const file of result.missingScope) {
    process.stderr.write(
      `  - ${file}: critical file missing from strict baseline `
      + '(add it and record its current debt with --update)\n');
  }
  for (const item of result.regressions) {
    process.stderr.write(
      `  - ${item.file} ${item.code}: ${item.current} > ${item.allowed} `
      + `(${item.reason})\n`);
  }
}

const invokedDirectly = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const update = process.argv.includes('--update');
  const result = runStrictGate({ update });
  printResult(result);
  process.exitCode = result.ok ? 0 : 1;
}
