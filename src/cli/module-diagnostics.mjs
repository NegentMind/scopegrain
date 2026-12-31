// SPDX-License-Identifier: Apache-2.0
// Safe diagnostics for CLI module-load/bootstrap failures.
//
// Node's raw module errors can carry absolute paths, stack frames and
// arbitrary text from module evaluation. The CLI envelope must stay
// actionable without leaking any of that: name the failing module
// relative to the installation root, the error class, and a short
// Node-generated explanation, then suggest the recovery command.
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { err, isTaskError } from '../core/errors.mjs';

const INSTALL_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), '../..');

const MODULE_ERROR_CODES = new Set([
  'ERR_MODULE_NOT_FOUND',
  'ERR_UNSUPPORTED_DIR_IMPORT',
  'ERR_INVALID_MODULE_SPECIFIER',
  'ERR_UNKNOWN_FILE_EXTENSION',
  'ERR_INVALID_PACKAGE_TARGET',
  'ERR_PACKAGE_PATH_NOT_EXPORTED',
  'ERR_INVALID_PACKAGE_CONFIG',
]);

// Recursive static parse of the CLI-owned module trees: Node's SyntaxError
// from a nested static import does not expose the failing filename, so on
// that error path we locate it with a short-lived, read-only parse pass.
const SCAN_SCRIPT = `
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = process.argv[1];
const broken = [];
function walk(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      walk(full);
    } else if (entry.isFile() && /\\.(mjs|js)$/.test(entry.name)) {
      try {
        new vm.SourceTextModule(fs.readFileSync(full, 'utf8'), { identifier: full });
      } catch (error) {
        if (error && error.name === 'SyntaxError') {
          broken.push(path.relative(root, full).split(path.sep).join('/'));
        }
      }
    }
  }
}
for (const dir of ['src', 'bin']) walk(path.join(root, dir));
process.stdout.write(JSON.stringify(broken));
`;

function safeTypeName(error) {
  const name = typeof error?.name === 'string' ? error.name : '';
  if (/^[A-Za-z][A-Za-z0-9]*$/.test(name)) return name;
  return 'Error';
}

function safeCode(error) {
  const code = typeof error?.code === 'string' ? error.code : '';
  return /^[A-Z][A-Z0-9_]*$/.test(code) ? code : '';
}

function toRelativeModule(candidate, installRoot = INSTALL_ROOT) {
  if (typeof candidate !== 'string') return null;
  let value = candidate.trim().replace(/^['"]|['"]$/g, '');
  if (value === '') return null;
  if (value.startsWith('file://')) {
    try { value = fileURLToPath(value); } catch { return null; }
  }
  if (!path.isAbsolute(value)) return null;
  const rel = path.relative(installRoot, path.resolve(value));
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    const base = path.basename(value);
    return base === '' ? null : base;
  }
  return rel.split(path.sep).join('/');
}

function moduleFromMessage(error, installRoot) {
  const message = typeof error?.message === 'string' ? error.message : '';
  if (message === '') return null;
  // Prefer the importing module (the file that failed to load) over the
  // unresolved target when Node reports both.
  const importedFrom = /\bimported from\s+(.+?)\s*$/.exec(message);
  if (importedFrom) {
    const rel = toRelativeModule(importedFrom[1], installRoot);
    if (rel) return rel;
  }
  const quoted = /(?:module|package|import|directory import)\s+'([^']+)'/i.exec(message);
  if (quoted) {
    const rel = toRelativeModule(quoted[1], installRoot);
    if (rel) return rel;
  }
  return null;
}

function moduleFromSpec(spec, baseUrl, installRoot) {
  if (typeof spec !== 'string' || typeof baseUrl !== 'string') return null;
  try {
    const url = new URL(spec, baseUrl);
    if (url.protocol !== 'file:') return null;
    return toRelativeModule(fileURLToPath(url), installRoot);
  } catch {
    return null;
  }
}

function scanBrokenModules(installRoot) {
  const child = spawnSync(
    process.execPath,
    ['--experimental-vm-modules', '-e', SCAN_SCRIPT, installRoot],
    {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    });
  if (child.error || child.status !== 0) return [];
  try {
    const parsed = JSON.parse(child.stdout || '[]');
    return Array.isArray(parsed)
      ? parsed.filter((item) => typeof item === 'string' && item !== '')
      : [];
  } catch {
    return [];
  }
}

function sanitizeLine(value, installRoot) {
  let text = String(value ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;]*m/g, '')
    .split(/\r?\n/)[0]
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (installRoot) {
    const forms = [installRoot, installRoot.replace(/\\/g, '/')];
    for (const form of forms) {
      if (form && text.includes(form)) {
        text = text.split(form).join('.');
      }
    }
  }
  // Any remaining absolute path is outside the installation root or using
  // another spelling: keep only its basename.
  text = text
    .replace(/[A-Za-z]:[\\/][^\s'"]+/g, (match) => path.win32.basename(match))
    .replace(/(?<![\w.~-])\/(?:[\w.-]+\/)+[\w.-]+/g,
      (match) => path.posix.basename(match))
    .replace(/\b(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*[^\s,;]+/gi,
      '$1=<redacted>');
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
}

function errorExplanation(error, installRoot) {
  const name = safeTypeName(error);
  const code = safeCode(error);
  const isSyntax = name === 'SyntaxError';
  const isResolution = MODULE_ERROR_CODES.has(code);
  if (!isSyntax && !isResolution) {
    // Arbitrary module-evaluation errors may include user data in their
    // message; keep only the class/code.
    return code && code !== name ? `${name} [${code}]` : name;
  }
  const raw = typeof error?.message === 'string' ? error.message : '';
  const detail = sanitizeLine(raw, installRoot);
  const type = code && code !== name && code.startsWith('ERR_') ? code : name;
  return detail === '' ? type : `${type}: ${detail}`;
}

export function isModuleLoadFailure(error) {
  if (!error || typeof error !== 'object') return false;
  if (typeof error.code === 'string' && MODULE_ERROR_CODES.has(error.code)) {
    return true;
  }
  if (error instanceof SyntaxError || error.name === 'SyntaxError') {
    const stack = typeof error.stack === 'string' ? error.stack : '';
    return /node:internal\/modules|compileSourceTextModule|ModuleLoader|ModuleJob|moduleStrategy/.test(stack);
  }
  return false;
}

/**
 * @param {any} error
 * @param {{ spec?: string, baseUrl?: string, installRoot?: string }} [options]
 */
export function describeModuleLoadFailure(error, {
  spec, baseUrl, installRoot = INSTALL_ROOT,
} = {}) {
  const moduleName = moduleFromMessage(error, installRoot)
    ?? moduleFromSpec(spec, baseUrl, installRoot)
    ?? (() => {
      const broken = scanBrokenModules(installRoot);
      return broken.length > 0 ? broken.slice(0, 3).join(', ') : null;
    })()
    ?? 'unknown module';
  const explanation = errorExplanation(error, installRoot);
  return `module load failed: ${moduleName} (${explanation}); `
    + 'the Scopegrain CLI could not load this module — fix the installation, '
    + 'then run `scopegrain doctor` or restart the host';
}

export function moduleLoadError(error, options = {}) {
  if (isTaskError(error)) return error;
  return err('INTERNAL', describeModuleLoadFailure(error, options));
}
