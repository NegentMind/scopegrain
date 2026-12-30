// SPDX-License-Identifier: Apache-2.0
// Bounded, deterministic project-root .gitignore consultation for the
// discovery and structure walks. Only the root .gitignore is read: nested
// .gitignore files, .git/info/exclude and global excludes are deliberately
// out of scope, and git is never executed. Absent, unreadable, non-regular
// (including symlinks), oversized or non-UTF-8 ignore files yield an empty
// rule set so the walks fall back to their static exclusions.
//
// Supported syntax: blank lines, comments, trailing unescaped spaces, `!`
// negation (last matching rule wins), directory-only trailing slash,
// anchored patterns (leading or interior slash), and *, ?, [...], ** globs.
// Malformed individual patterns are skipped; parsing never aborts a walk.
import path from 'node:path';
import {
  decodeUtf8Strict, lstatOrNull, readFileLimited,
} from '../core/fsx.mjs';

const MAX_GITIGNORE_BYTES = 64 * 1024;
const MAX_GITIGNORE_RULES = 512;
const MAX_PATTERN_CHARS = 512;
const MAX_PATTERN_WILDCARDS = 32;
const MAX_REGEX_CHARS = 2048;

function stripTrailingSpaces(line) {
  let end = line.length;
  while (end > 0 && line[end - 1] === ' ') {
    let backslashes = 0;
    for (let i = end - 2; i >= 0 && line[i] === '\\'; i -= 1) {
      backslashes += 1;
    }
    if (backslashes % 2 === 1) break; // escaped trailing space stays
    end -= 1;
  }
  return line.slice(0, end);
}

function escapeRegex(ch) {
  return /[\\^$.*+?()[\]{}|]/.test(ch) ? `\\${ch}` : ch;
}

function globToSource(pattern) {
  let out = '';
  for (let i = 0; i < pattern.length;) {
    const ch = pattern[i];
    if (ch === '*') {
      let j = i;
      while (pattern[j] === '*') j += 1;
      const prevSlash = i === 0 || pattern[i - 1] === '/';
      const nextSlash = j < pattern.length && pattern[j] === '/';
      if (prevSlash && nextSlash) {
        // **/ at start or mid-path: zero or more directory segments. The
        // segment body excludes '/', so repetition stays linear and avoids
        // nested optional groups that could backtrack catastrophically.
        // Consecutive `**/` runs collapse into a single directory group.
        let end = j + 1;
        while (pattern.startsWith('**/', end)) end += 3;
        out += '(?:[^/]+/)*';
        i = end;
      } else if (prevSlash && j === pattern.length) {
        out += '.*'; // trailing **: everything below
        i = j;
      } else {
        out += '[^/]*';
        i = j;
      }
      continue;
    }
    if (ch === '?') {
      out += '[^/]';
      i += 1;
      continue;
    }
    if (ch === '[') {
      const close = pattern.indexOf(']', i + 1);
      if (close === -1) {
        out += '\\[';
        i += 1;
        continue;
      }
      let body = pattern.slice(i + 1, close);
      if (body.startsWith('!')) body = `^${body.slice(1)}`;
      out += `[${body}]`;
      i = close + 1;
      continue;
    }
    if (ch === '\\' && i + 1 < pattern.length) {
      out += escapeRegex(pattern[i + 1]);
      i += 2;
      continue;
    }
    out += escapeRegex(ch);
    i += 1;
  }
  return out;
}

export function parseGitignore(text) {
  const rules = [];
  if (typeof text !== 'string') return rules;
  for (const rawLine of text.split(/\r?\n/)) {
    if (rules.length >= MAX_GITIGNORE_RULES) break;
    let line = stripTrailingSpaces(rawLine);
    if (line === '' || line.startsWith('#')) continue;
    let negated = false;
    if (line.startsWith('!')) {
      negated = true;
      line = line.slice(1);
    } else if (line.startsWith('\\#') || line.startsWith('\\!')) {
      line = line.slice(1);
    }
    if (line === '') continue;
    let dirOnly = false;
    if (line.endsWith('/')) {
      dirOnly = true;
      line = line.replace(/\/+$/, '');
    }
    let anchored = false;
    if (line.startsWith('/')) {
      anchored = true;
      line = line.replace(/^\/+/, '');
    }
    if (line === '') continue;
    if (line.includes('/')) anchored = true;
    // Bounded per-pattern complexity: an untrusted .gitignore must never
    // compile a pathological regex or hang every walk. Over-long or
    // wildcard-heavy patterns are skipped like other malformed rules.
    if (line.length > MAX_PATTERN_CHARS) continue;
    const wildcards = line.match(/[*?[]/g);
    if (wildcards !== null && wildcards.length > MAX_PATTERN_WILDCARDS) continue;
    const source = `^${globToSource(line)}$`;
    if (source.length > MAX_REGEX_CHARS) continue;
    let regex;
    try {
      regex = new RegExp(source);
    } catch {
      continue;
    }
    rules.push({ regex, negated, dirOnly, baseOnly: !anchored });
  }
  return rules;
}

function normalizeRel(relPath) {
  if (typeof relPath !== 'string') return '';
  let rel = relPath.replace(/\\/g, '/');
  while (rel.startsWith('./')) rel = rel.slice(2);
  rel = rel.replace(/^\/+/, '').replace(/\/+$/, '');
  return rel;
}

function readRules(projectRoot) {
  try {
    const file = path.join(path.resolve(projectRoot), '.gitignore');
    const st = lstatOrNull(file);
    if (!st || !st.isFile() || st.isSymbolicLink()) return [];
    const limited = readFileLimited(file, MAX_GITIGNORE_BYTES);
    if (limited.exceeded) return [];
    return parseGitignore(
      decodeUtf8Strict(limited.content, 'GITIGNORE_MALFORMED', '.gitignore'));
  } catch {
    return [];
  }
}

// Returns a tiny matcher object closed over the parsed root rules. The walk
// evaluates every directory before descending, so an ignored directory is
// pruned whole and descendants are never visited (matching git's rule that
// a file inside an excluded parent cannot be re-included by negation).
export function loadGitignore(projectRoot) {
  const rules = readRules(projectRoot);
  const matches = (rel, isDir) => {
    const base = rel.slice(rel.lastIndexOf('/') + 1);
    let ignored = false;
    for (const rule of rules) {
      if (rule.dirOnly && !isDir) continue;
      if (rule.regex.test(rule.baseOnly ? base : rel)) {
        ignored = !rule.negated;
      }
    }
    return ignored;
  };
  return {
    rules,
    // A path is ignored when the path itself matches or any ancestor
    // directory is ignored. Ancestors are evaluated as directories
    // shallow-to-deep, so directory-only rules like `.cursor/` also hide
    // nested files probed directly by semantic discovery, and an excluded
    // parent cannot be re-included by negation (git's rule).
    isIgnored(relPath, isDir = false) {
      const rel = normalizeRel(relPath);
      if (rel === '' || rules.length === 0) return false;
      const parts = rel.split('/');
      for (let i = 1; i < parts.length; i += 1) {
        if (matches(parts.slice(0, i).join('/'), true)) return true;
      }
      return matches(rel, isDir);
    },
  };
}
