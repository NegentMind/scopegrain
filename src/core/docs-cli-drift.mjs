// SPDX-License-Identifier: Apache-2.0
// docs <-> CLI surface drift input for doctor (warning-level). Compares
// the verbs project documentation presents as runnable commands against
// the real dispatch surface: the COMMANDS table in src/cli.mjs plus the
// catalog command ids and command aliases the dispatcher resolves.
//
// The verb table is extracted from the cli.mjs SOURCE TEXT: core cannot
// import cli.mjs (cli.mjs already imports core), doctor never spawns a
// process, and COMMANDS is not exported. The extractor is a scanner, not
// a regexp on the module: it brace-matches the object literal, skipping
// strings and comments, then reads only the depth-1 keys.
//
// Stale findings require an INVOCATION position (a bin/*.mjs path, a
// fenced line starting with the binary name, or an inline-code span
// starting with it). Bare verb-shaped spans (e.g. `capture create`) only
// earn "referenced" credit: prose mentions like `journal idle` or the
// `create|show` alternation are not command claims.
//
// Scope of the scan (docFilesFor): the root README*, docs/*.md and
// docs/en/*.md — the project's documentation tree — PLUS the root
// instruction/release documents (AGENTS.md, CLAUDE.md, CONTRIBUTING.md,
// CHANGELOG.md) and every README.md under resources/. The instruction and
// release-note files are CONTEXT documents: they can credit verbs, flags,
// counts and links (so they surface real drift), but they never create
// coverage debt — `undocumented` stays measured against surface
// documentation, because a generated AGENTS.md managed section is not a
// claim to document the whole CLI surface.
//
// Numeric claims are exempt only inside a paragraph carrying an explicit
// SNAPSHOT MARKER (an anchor word bound to a date: "al 2026-11-24",
// "as of 2026-11-24", "inventario 2026-11-24", "observados (2026-11-23)",
// "2026-11-24 inventory"). A bare ISO date no longer exempts a paragraph:
// a dated note may still state a wrong current-surface number.
//
// The scanned set is capped at MAX_DOC_FILES documents (priority order
// above). The cap bounds content reads, never silence: checkDocsCliDrift
// declares how many candidates existed and were not scanned whenever the
// cap truncates the set, in both the detail text and structured fields.
//
// A flag documented as argv of a foreign command (node/npm/...) anywhere
// in a document is that command's vocabulary in that document: a bare
// span mentioning it (e.g. `--test-coverage-lines=79` in a bullet about
// the Node test runner) is not a Scopegrain flag claim. Scopegrain
// invocations still claim their argv unconditionally.
//
// Relative markdown links in the scanned documents are resolved against
// the project root; a target that does not exist is reported as a broken
// internal link. Fenced blocks, external schemes, protocol-relative
// targets and pure anchors (`#section`) are not path claims, and a target
// resolving outside the project root is skipped rather than read.
import path from 'node:path';
import {
  decodeUtf8Strict, lstatOrNull, readDirBounded, readFileLimited,
} from './fsx.mjs';
import { resolveInside } from './paths.mjs';
import { loadLimits } from './policy.mjs';

const MAX_DOC_FILES = 256;
const MAX_DIR_ENTRIES = 4096;
const MAX_RESOURCE_DIR_ENTRIES = 4096;
const MAX_LINK_FINDINGS = 20;
// Root instruction/release documents: fixed names, fixed order. They are
// context documents (see the module header): scanned, never coverage debt.
const ROOT_CONTEXT_DOCS = Object.freeze([
  'AGENTS.md', 'CLAUDE.md', 'CONTRIBUTING.md', 'CHANGELOG.md',
]);
const RESOURCE_README_MAX_DEPTH = 4;

// String scanner shared by the literal matcher and template interpolation.
// Backticks inside ${} are handled recursively; unterminated input simply
// consumes the rest of the source.
function skipQuoted(src, i) {
  const q = src[i];
  i += 1;
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') { i += 2; continue; }
    if (c === q) return i + 1;
    if (q === '`' && c === '$' && src[i + 1] === '{') {
      i = skipInterpolation(src, i + 2);
      continue;
    }
    i += 1;
  }
  return i;
}

function skipInterpolation(src, i) {
  let depth = 1;
  while (i < src.length && depth > 0) {
    const c = src[i];
    if (c === "'" || c === '"' || c === '`') { i = skipQuoted(src, i); continue; }
    if (c === '{') depth += 1;
    else if (c === '}') depth -= 1;
    i += 1;
  }
  return i;
}

const WS = /\s/;

function skipWs(src, i) {
  while (i < src.length && WS.test(src[i])) i += 1;
  return i;
}

// Bounded source-scanning helpers. They are deliberately not a JavaScript
// parser: unsupported or malformed syntax makes the caller surface unavailable
// instead of producing a confident but wrong count.
function skipWsAndComments(src, i) {
  for (;;) {
    const before = i;
    i = skipWs(src, i);
    if (src[i] === '/' && src[i + 1] === '/') {
      const e = src.indexOf('\n', i);
      i = e < 0 ? src.length : e;
      continue;
    }
    if (src[i] === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      i = e < 0 ? src.length : e + 2;
      continue;
    }
    if (i === before) return i;
  }
}

// Returns the index just after the balanced close for openChar at `open`,
// skipping quoted strings, template interpolations and comments. -1 means the
// literal could not be balanced within the bounded source.
function balancedEnd(src, open, openChar, closeChar) {
  if (src[open] !== openChar) return -1;
  let depth = 0;
  let i = open;
  while (i < src.length) {
    const c = src[i];
    if (c === "'" || c === '"' || c === '`') {
      i = skipQuoted(src, i);
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      const e = src.indexOf('\n', i);
      i = e < 0 ? src.length : e;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      i = e < 0 ? src.length : e + 2;
      continue;
    }
    if (c === openChar) depth += 1;
    else if (c === closeChar) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return -1;
}

// Skips one JavaScript value until its top-level comma (or the containing
// object's closing brace). Nested arrays/objects/call parentheses are balanced;
// strings and comments never count as delimiters.
function skipValue(src, i) {
  let curly = 0;
  let square = 0;
  let paren = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "'" || c === '"' || c === '`') {
      i = skipQuoted(src, i);
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      const e = src.indexOf('\n', i);
      i = e < 0 ? src.length : e;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      i = e < 0 ? src.length : e + 2;
      continue;
    }
    if (c === ',' && curly === 0 && square === 0 && paren === 0) return i;
    if ((c === '}' || c === ')' || c === ']')
        && curly === 0 && square === 0 && paren === 0) return i;
    if (c === '{') curly += 1;
    else if (c === '[') square += 1;
    else if (c === '(') paren += 1;
    else if (c === '}') curly -= 1;
    else if (c === ']') square -= 1;
    else if (c === ')') paren -= 1;
    i += 1;
  }
  return i;
}

function readPropertyKey(src, i) {
  i = skipWsAndComments(src, i);
  const c = src[i];
  if (c === "'" || c === '"') {
    const end = skipQuoted(src, i);
    if (end > src.length || src[end - 1] !== c) return null;
    return { name: src.slice(i + 1, end - 1), end };
  }
  const m = /^[A-Za-z_$][\w$]*/.exec(src.slice(i));
  if (!m) return null;
  return { name: m[0], end: i + m[0].length };
}

// Finds a top-level `const NAME` outside comments and strings. A textual
// indexOf would accept decoys in examples or nested test fixtures before the
// real declaration.
function findConstDeclaration(src, name) {
  let i = 0;
  let depth = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "'" || c === '"' || c === '`') {
      i = skipQuoted(src, i);
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      const e = src.indexOf('\n', i);
      i = e < 0 ? src.length : e;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      i = e < 0 ? src.length : e + 2;
      continue;
    }
    if (c === '{') { depth += 1; i += 1; continue; }
    if (c === '}') { depth = Math.max(0, depth - 1); i += 1; continue; }
    if (/[A-Za-z_$]/.test(c)) {
      const m = /^[A-Za-z_$][\w$]*/.exec(src.slice(i));
      if (depth === 0 && m[0] === 'const') {
        const declarator = skipWsAndComments(src, i + m[0].length);
        const after = src[declarator + name.length];
        if (src.startsWith(name, declarator)
            && (after === undefined || !/[\w$]/.test(after))) {
          return i;
        }
      }
      i += m[0].length;
      continue;
    }
    i += 1;
  }
  return -1;
}

// Returns the first character of the initializer for `const NAME = ...`.
function constInitializerStart(src, name) {
  const marker = findConstDeclaration(src, name);
  if (marker < 0) return -1;
  const declarator = skipWsAndComments(src, marker + 'const'.length);
  if (!src.startsWith(name, declarator)) return -1;
  const cursor = skipWsAndComments(src, declarator + name.length);
  if (src[cursor] !== '=') return -1;
  return skipWsAndComments(src, cursor + 1);
}

// Reads the top-level properties of one balanced object literal. Spread,
// shorthand, methods or malformed properties return null: callers report the
// surface as unavailable rather than guessing a count.
function objectPropertyEntries(objectSrc) {
  const entries = [];
  let i = 1;
  while (i < objectSrc.length) {
    i = skipWsAndComments(objectSrc, i);
    if (i >= objectSrc.length) return null;
    if (objectSrc[i] === '}') return entries;
    if (objectSrc[i] === ',') { i += 1; continue; }
    const key = readPropertyKey(objectSrc, i);
    if (key === null) return null;
    const colon = skipWsAndComments(objectSrc, key.end);
    if (objectSrc[colon] !== ':') return null;
    const valueStart = skipWsAndComments(objectSrc, colon + 1);
    const valueEnd = skipValue(objectSrc, valueStart);
    if (valueEnd <= valueStart) return null;
    entries.push({ name: key.name, start: valueStart, end: valueEnd });
    i = valueEnd;
    if (objectSrc[i] === ',') i += 1;
  }
  return null;
}

function objectPropertyValueStart(objectSrc, wanted) {
  const entries = objectPropertyEntries(objectSrc);
  if (entries === null) return -1;
  return entries.find((entry) => entry.name === wanted)?.start ?? -1;
}

// Parses a simple string-literal array (`['api', 'tasks', ':id']`). The raw
// literal contents are sufficient for route display/counting; escapes are not
// evaluated because the extractor never executes the scanned source.
function parseStringArray(src, open) {
  const end = balancedEnd(src, open, '[', ']');
  if (end < 0) return null;
  const parts = [];
  let i = open + 1;
  while (i < end - 1) {
    i = skipWsAndComments(src, i);
    if (i >= end - 1) break;
    if (src[i] === ',') { i += 1; continue; }
    const q = src[i];
    if (q !== "'" && q !== '"') return null;
    const qEnd = skipQuoted(src, i);
    if (qEnd > end || src[qEnd - 1] !== q) return null;
    parts.push(src.slice(i + 1, qEnd - 1));
    i = skipWsAndComments(src, qEnd);
    if (src[i] === ',') { i += 1; continue; }
    if (i >= end - 1) break;
    return null;
  }
  return { parts, end };
}

function routePatternFromObject(objectSrc) {
  const start = objectPropertyValueStart(objectSrc, 'pattern');
  if (start < 0 || objectSrc[start] !== '[') return null;
  const parsed = parseStringArray(objectSrc, start);
  if (parsed === null || parsed.parts.length === 0) return null;
  return `/${parsed.parts.join('/')}`;
}

// Extracts the literal route patterns from `export const ROUTES = [ ... ]`
// in src/api/server.mjs. Core scans the source text instead of importing the
// API module: importing would reverse the core/API dependency direction and
// could eventually pull a server-side effect into doctor.
export function extractApiRoutes(source) {
  const open = constInitializerStart(source, 'ROUTES');
  if (open < 0) return null;
  if (source[open] !== '[') return null;
  const end = balancedEnd(source, open, '[', ']');
  if (end < 0) return null;
  const routes = [];
  let i = open + 1;
  while (i < end - 1) {
    i = skipWsAndComments(source, i);
    if (i >= end - 1) break;
    if (source[i] === ',') { i += 1; continue; }
    if (source[i] !== '{') return null;
    const objectEnd = balancedEnd(source, i, '{', '}');
    if (objectEnd < 0 || objectEnd > end) return null;
    const pattern = routePatternFromObject(source.slice(i, objectEnd));
    if (pattern === null) return null;
    routes.push(pattern);
    i = objectEnd;
  }
  return routes.length > 0 ? routes : null;
}

// Extracts the top-level keys of `const COMMANDS = { ... };` from the
// cli.mjs source. Returns null when the declaration or a balanced object
// cannot be found — the caller treats that as "surface unavailable".
export function extractCliVerbs(source) {
  const open = constInitializerStart(source, 'COMMANDS');
  if (open < 0 || source[open] !== '{') return null;
  const end = balancedEnd(source, open, '{', '}');
  if (end < 0) return null;
  const entries = objectPropertyEntries(source.slice(open, end));
  return entries !== null && entries.length > 0
    ? entries.map((entry) => entry.name) : null;
}

const FLAG_TOKEN_RE = /--[A-Za-z][\w-]*/g;

export function extractCliFlags(source) {
  const flags = new Set();
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === "'" || c === '"' || c === '`') {
      const end = skipQuoted(source, i);
      const closed = end > i + 1 && source[end - 1] === c;
      const body = source.slice(i + 1, closed ? end - 1 : end);
      for (const m of body.matchAll(FLAG_TOKEN_RE)) flags.add(m[0]);
      i = end;
      continue;
    }
    if (c === '/' && source[i + 1] === '/') {
      const e = source.indexOf('\n', i);
      i = e < 0 ? source.length : e;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      const e = source.indexOf('*/', i + 2);
      i = e < 0 ? source.length : e + 2;
      continue;
    }
    i += 1;
  }
  return flags;
}

export function extractMcpToolNames(source) {
  const names = new Set();
  for (const m of source.matchAll(/\bname:\s*'scopegrain_[\w]+'/g)) {
    names.add(m[0].slice(m[0].indexOf("'") + 1, -1));
  }
  return names;
}

// Catalog command entries and command aliases are dispatchable single-
// token verbs (e.g. 'pipeline', 'audit', 'plan-work') even though they do
// not appear in COMMANDS. Anything else is ignored.
export function catalogCommandVerbs(catalog) {
  const verbs = [];
  if (!catalog || !(catalog.byKey instanceof Map)) return verbs;
  for (const key of catalog.byKey.keys()) {
    if (typeof key === 'string' && key.startsWith('command/')) {
      verbs.push(key.slice('command/'.length));
    }
  }
  for (const a of catalog.aliases ?? []) {
    if (a && a.kind === 'command' && typeof a.id === 'string') {
      verbs.push(a.id);
    }
  }
  return verbs;
}

// Deterministic name order: the filesystem order of readdir is not stable
// across platforms/filesystems, and the doc cap below slices the list.
function byName(a, b) {
  if (a.name < b.name) return -1;
  return a.name > b.name ? 1 : 0;
}

// The scanned set, in a fixed priority order so the cap always keeps the
// highest-signal documents:
//   1. root context docs (AGENTS.md, CLAUDE.md, CONTRIBUTING.md, CHANGELOG.md)
//   2. root README*.md
//   3. README.md anywhere under resources/ (recursive, depth-bounded)
//   4. docs/*.md
//   5. docs/en/*.md
// Regular non-symlink files only. Missing/unreadable directories
// contribute nothing (the check degrades to a graceful skip), and the
// total is bounded. collectDocFiles enumerates every candidate (names
// only, depth/listing bounded); docFilesFor caps the set the doctor
// actually reads, and checkDocsCliDrift declares the truncation.
function collectDocFilesDetailed(projectRoot) {
  const files = [];
  let listingTruncated = false;
  const collect = (dirAbs, filter) => {
    const st = lstatOrNull(dirAbs);
    if (!st || !st.isDirectory() || st.isSymbolicLink()) return;
    let listing;
    try {
      listing = readDirBounded(dirAbs, MAX_DIR_ENTRIES);
    } catch {
      return;
    }
    if (listing.truncated) listingTruncated = true;
    for (const d of [...listing.entries].sort(byName)) {
      if (d.isFile() && !d.isSymbolicLink() && filter(d.name)) {
        files.push(path.join(dirAbs, d.name));
      }
    }
  };
  for (const name of ROOT_CONTEXT_DOCS) {
    const abs = path.join(projectRoot, name);
    const st = lstatOrNull(abs);
    if (st && st.isFile() && !st.isSymbolicLink()) files.push(abs);
  }
  collect(projectRoot, (n) => /^readme.*\.md$/i.test(n));
  // resources/**/README.md: the bundle documents its own contract next to
  // the manifest it describes. Walk is depth-bounded and only enumerates
  // names; content reads stay capped by docFilesFor below.
  const walkResources = (dirAbs, depth) => {
    if (depth > RESOURCE_README_MAX_DEPTH) return;
    const st = lstatOrNull(dirAbs);
    if (!st || !st.isDirectory() || st.isSymbolicLink()) return;
    let listing;
    try {
      listing = readDirBounded(dirAbs, MAX_RESOURCE_DIR_ENTRIES);
    } catch {
      return;
    }
    if (listing.truncated) listingTruncated = true;
    for (const d of [...listing.entries].sort(byName)) {
      if (d.isSymbolicLink()) continue;
      const abs = path.join(dirAbs, d.name);
      if (d.isDirectory()) {
        walkResources(abs, depth + 1);
      } else if (d.isFile() && /^readme\.md$/i.test(d.name)) {
        files.push(abs);
      }
    }
  };
  try {
    walkResources(resolveInside(projectRoot, 'resources', 'resources directory'), 0);
  } catch {
    // A linked or invalid resources directory is skipped, never fatal.
  }
  for (const sub of ['docs', 'docs/en']) {
    try {
      collect(resolveInside(projectRoot, sub, 'docs directory'),
        (n) => n.toLowerCase().endsWith('.md'));
    } catch {
      // A linked or invalid docs directory is skipped, never fatal.
    }
  }
  return { files, listingTruncated };
}

function collectDocFiles(projectRoot) {
  return collectDocFilesDetailed(projectRoot).files;
}

export function docFilesFor(projectRoot) {
  return collectDocFiles(projectRoot).slice(0, MAX_DOC_FILES);
}

// Surface documentation owns the coverage gate: only these files may
// report `undocumented` verbs. Context documents (root instruction files,
// release notes, resources READMEs) credit verbs without creating debt.
export function isSurfaceDoc(rel) {
  if (!rel.includes('/')) return /^readme.*\.md$/i.test(rel);
  return rel.startsWith('docs/');
}

// --- scanning ------------------------------------------------------------

// `node ...bin/x.mjs` and `./bin/x.mjs` are invocations; a bare
// `bin/x.mjs` mention is a FILE reference (architecture tree listings),
// not a command claim.
const NODE_BIN_RE = /\bnode[ \t]+\S*bin[\\/]scopegrain\.mjs\b[ \t]+([^\n`]*)/g;
// Used only to suppress the generic foreign-`node` classification when the
// node process is the Scopegrain entrypoint itself.
const NODE_BIN_COMMAND_RE = /\bnode[ \t]+\S*bin[\\/]scopegrain\.mjs\b/g;
// Non-global twin for `.test()` call sites (a /g regex's lastIndex would
// otherwise leak between spans).
const NODE_BIN_COMMAND_TEST_RE = /\bnode[ \t]+\S*bin[\\/]scopegrain\.mjs\b/;
const DOT_BIN_RE = /^\.[\\/]bin[\\/]scopegrain\.mjs\b[ \t]+(.*)$/;
const SPAN_RE = /`([^`\n]+)`/g;
const SPAN_INVOKE_RE = /^scopegrain\s+(\S.*)$/;
// Pure-uppercase tokens (UUID, OPERATION, PATH) are doc placeholders, not
// command candidates; lowercase aliases like 'pipeline' keep matching.
const PLACEHOLDER_RE = /^[A-Z0-9_]+$/;
// Verbs start lowercase (incl. aliases like 'codeGraph'): a Capitalized
// first token is prose following a file reference, never a verb.
const VERB_START_RE = /^[a-z0-9]/;

function tokens(s) {
  return s.trim().split(/\s+/).filter(Boolean);
}

// Credits a real verb when a code span's longest verb prefix matches.
// Alternation notation expands here too (`task create|list` credits
// both) so an inline span cannot sink verbs into `undocumented`.
// Longest match mirrors the dispatcher: a three-token verb
// (`journal legal-hold place`) credits whole, with 2-token and 1-token
// fallbacks when no longer verb matches (task 680).
function creditSpan(span, verbs, referenced) {
  const tok = tokens(span);
  if (tok.length === 0) return;
  const second = tok.length >= 2 ? expandAlternates(tok[1]) : [null];
  const third = tok.length >= 3 ? expandAlternates(tok[2]) : [null];
  for (const a of expandAlternates(tok[0])) {
    let paired = false;
    for (const b of second) {
      if (b === null) continue;
      for (const c of third) {
        if (c !== null && verbs.has(`${a} ${b} ${c}`)) {
          referenced.add(`${a} ${b} ${c}`);
          paired = true;
        }
      }
      if (verbs.has(`${a} ${b}`)) {
        referenced.add(`${a} ${b}`);
        paired = true;
      }
    }
    if (!paired && verbs.has(a)) referenced.add(a);
  }
}

// Alternation notation (`constitution show|set`, `x-activate|deactivate`)
// documents sibling verbs in one invocation: the left side is complete
// and each right part shares the left prefix up to the last separator
// ('-', '/', '.', '_') — 'show|set' -> ['show','set'],
// 'extension-activate|deactivate' -> ['extension-activate',
// 'extension-deactivate'].
function expandAlternates(word) {
  if (!word.includes('|')) return [word];
  const parts = word.split('|');
  const left = parts[0];
  const sep = Math.max(left.lastIndexOf('-'), left.lastIndexOf('/'),
    left.lastIndexOf('.'), left.lastIndexOf('_'));
  const prefix = sep >= 0 ? left.slice(0, sep + 1) : '';
  return [left, ...parts.slice(1)
    .map((p) => (prefix !== '' && p.startsWith(prefix) ? p : prefix + p))]
    .filter((s) => s !== '');
}

function creditInvocation(args, verbs, firstWords, referenced, stale) {
  const tok = tokens(args);
  if (tok.length === 0) return;
  const t1 = tok[0];
  if (!VERB_START_RE.test(t1) || t1.startsWith('-')
      || PLACEHOLDER_RE.test(t1)) return;
  const t1Alts = expandAlternates(t1);
  const t2Alts = (tok.length >= 2 && tok[1].includes('|'))
    ? expandAlternates(tok[1]) : [tok[1]];
  const t3Alts = (tok.length >= 3 && tok[2].includes('|'))
    ? expandAlternates(tok[2]) : [tok[2]];
  const candidates = [];
  for (const a of t1Alts) {
    for (const b of t2Alts) {
      // Longest match first, mirroring the dispatcher: a real
      // three-token verb credits whole (never the 2-token prefix as
      // stale); otherwise fall back to the 2-token candidate, so a
      // two-token verb followed by a positional stays clean and an
      // invented third token credits no nonexistent verb (task 680).
      let triple = null;
      if (firstWords.has(a) && b && !b.startsWith('-') && tok.length >= 3) {
        for (const c of t3Alts) {
          if (c && !c.startsWith('-') && verbs.has(`${a} ${b} ${c}`)) {
            triple = `${a} ${b} ${c}`;
            break;
          }
        }
      }
      candidates.push(triple ?? (firstWords.has(a) && b && !b.startsWith('-')
        ? `${a} ${b}` : a));
    }
  }
  for (const candidate of candidates) {
    if (verbs.has(candidate)) referenced.add(candidate);
    else stale.add(candidate);
  }
}

// Scans one markdown document. Returns the real verbs it references and
// the invoked-but-nonexistent verbs it documents.
export function scanDocText(text, verbs) {
  // Escaped backticks (\`...\`) are literal prose punctuation, not inline
  // code spans: strip the escape so a doc quoting a command inside a code
  // fence is not read as an invocation with a trailing backslash.
  text = text.replace(/\\`/g, '');
  const referenced = new Set();
  const stale = new Set();
  const firstWords = new Set([...verbs]
    .filter((v) => v.includes(' ')).map((v) => v.split(' ')[0]));
  const invocations = [];
  let inFence = false;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) { inFence = !inFence; continue; }
    for (const m of line.matchAll(NODE_BIN_RE)) invocations.push(m[1]);
    const dotBin = DOT_BIN_RE.exec(trimmed);
    if (dotBin) invocations.push(dotBin[1]);
    for (const m of line.matchAll(SPAN_RE)) {
      const span = m[1].trim();
      const invoke = SPAN_INVOKE_RE.exec(span);
      if (invoke) { invocations.push(invoke[1]); continue; }
      creditSpan(span, verbs, referenced);
    }
    if (inFence) {
      const bare = SPAN_INVOKE_RE.exec(trimmed);
      if (bare) invocations.push(bare[1]);
    }
  }
  for (const args of invocations) {
    creditInvocation(args, verbs, firstWords, referenced, stale);
  }
  return { referenced, stale };
}

// Negated mentions (\"no se expone el flag \`--x\`\", \"does not expose\") are
// documentation of absence, not a claim that the flag exists.
function flagNegatedBefore(before) {
  const tail = before.slice(-160);
  return /(?:\bno\b|\bnot\b|\bnever\b|\bsin\b|\bnunca\b|\bno se\b|\bno hay\b|\bno existe\b|\bdoes not\b|\bdoesn't\b|\bis not\b|\bisn't\b)[^.;\n]{0,90}$/i.test(tail);
}

// Qualified counts (\"30 herramientas MCP mutantes\", \"49 de 79 tools\",
// \"22 herramientas de solo lectura\") narrow a subset and are not claims
// about the whole surface count.
const QUALIFIER_AFTER_RE = /^\s+(?:MCP|mcp|mutantes?|mutating|read-?only|writes?|writers?|locales?|local|advertised|anunciad[oa]s?|de\s+(?:solo\s+)?lectura|de\s+escritura|del|de|of\s+(?:the\s+)?(?:full|total))(?=$|[\s,.;:()])/i;
const FRACTION_BEFORE_RE = /(?:^|\s)(?:de|of)\s+$/i;
function isQualifiedCount(line, match) {
  const before = line.slice(0, match.index);
  const after = line.slice(match.index + match[0].length);
  return FRACTION_BEFORE_RE.test(before) || QUALIFIER_AFTER_RE.test(after);
}

// A count claim is a STANDALONE number: digits glued to a preceding word
// character or hyphen belong to a compound token ("wave-2 tools", "V2
// tools", "p50"), which is a label, not a quantity. The scan set now
// includes release notes where those labels are common, so the boundary
// has to be explicit instead of relying on `\b` alone.
const COUNT_UNITS = 'tools?|herramientas?|verbos?|verbs?|comandos?|'
  + 'commands?|skills?|reglas?|rules?|agentes?|agents?|referencias?|'
  + 'references?';
const COUNT_RE = new RegExp(
  `(?<![\\w-])(\\d{1,3})[ \\t]+(${COUNT_UNITS})\\b`, 'gi');
// capability-map.md is the project's surface inventory: unlike dated audits
// or migration notes, its counts claim the current CLI/MCP/API/catalog shape.
// This extended unit set is therefore scanned only for that document pair.
const CAPABILITY_COUNT_RE = new RegExp(
  '(?<![\\w-])(\\d{1,3})[ \\t]+(?:[A-Za-z-]+[ \\t]+)?('
  + 'tools?|herramientas?|verbos?|verbs?|comandos?|commands?|'
  + 'subcomandos?|subcommands?|skills?|reglas?|rules?|agentes?|agents?|'
  + 'referencias?|references?|prompts?|perfil(?:es)?|profiles?|mcp|'
  + 'rutas?|routes?|entradas?|entries|entry|alias(?:es)?'
  + ')\\b', 'gi');
const FOREIGN_CLI_RE = /\b(npm|npx|pnpm|yarn|bun|git|node|deno|docker|kubectl|cargo|pipx?|python3?|vantadb|ollama)\b/i;
const CATALOG_LINE_RE = /resources|cat[aá]log/i;
// capability-map wraps its resource inventory across two lines; the second
// line is anchored by `manifest.json` rather than repeating `resources/`.
const CAPABILITY_CATALOG_LINE_RE = /resources|cat[aá]log|manifest\.json/i;
const CLI_LINE_RE = /\bcli\b|scopegrain|superficie|surface/i;
const MCP_LINE_RE = /\bmcp\b|scopegrain_/i;
const API_LINE_RE = /\bapi\b|\/api\//i;
const RESOURCE_UNIT = {
  skill: 'skill', skills: 'skill',
  regla: 'rule', reglas: 'rule', rule: 'rule', rules: 'rule',
  agente: 'agent', agentes: 'agent', agent: 'agent', agents: 'agent',
  referencia: 'reference', referencias: 'reference',
  reference: 'reference', references: 'reference',
  prompt: 'prompt', prompts: 'prompt',
  perfil: 'profile', perfiles: 'profile',
  profile: 'profile', profiles: 'profile',
  mcp: 'mcp',
};
const TOOL_UNIT = new Set(['tool', 'tools', 'herramienta', 'herramientas']);
const VERB_UNIT = new Set(['verbo', 'verbos', 'verb', 'verbs']);
const COMMAND_UNIT = new Set(['comando', 'comandos', 'command', 'commands']);
const SUBCOMMAND_UNIT = new Set([
  'subcomando', 'subcomandos', 'subcommand', 'subcommands',
]);
const ROUTE_UNIT = new Set(['ruta', 'rutas', 'route', 'routes']);
const ENTRY_UNIT = new Set(['entrada', 'entradas', 'entry', 'entries']);
const ALIAS_UNIT = new Set(['alias', 'aliases']);

// Numeric surface claims in capability-map use markdown both around numbers
// (`142` entries, **142 entries**) and between a number and its unit
// (40 `scopegrain_*` tools). For counting only, preserve numeric inline-code
// contents and drop non-numeric inline-code spans/emphasis markers. Context
// classification still uses the original line.
function countNormalizedLine(line) {
  return line
    .replace(/`([^`\n]*)`/g, (_m, inner) => {
      const trimmed = inner.trim();
      return /^\d{1,3}$/.test(trimmed) ? ` ${trimmed} ` : ' ';
    })
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1');
}

function flagNameOf(token) {
  const m = /^--[A-Za-z][\w-]*/.exec(token);
  return m ? m[0] : null;
}

// `--flag` is documentation metasyntax (`--flag=value`, `--flag value`),
// not a claim that a literal CLI flag named `--flag` exists. The exclusion
// is exact: similarly prefixed unknown flags such as `--flag-other` still
// surface as drift.
const DOCUMENTED_FLAG_PLACEHOLDER = '--flag';

// A point-in-time exemption needs an EXPLICIT snapshot marker: an anchor
// word bound to an ISO date ("al 2026-11-24", "as of 2026-11-24",
// "inventario 2026-11-24", "observados (2026-11-23)", "2026-11-24
// inventory"). A bare date anywhere in the paragraph is not a marker — a
// dated note can still assert a wrong current-surface number, so the
// exemption would hide real drift.
const ISO_DATE_SRC = '\\d{4}-\\d{2}-\\d{2}';
const SNAPSHOT_ANCHOR_SRC = '(?:al|a\\s+fecha\\s+de|as\\s+of|snapshot|'
  + 'corte\\s+al|inventario|inventory|observad[oa]s?|observed|'
  + 'medid[oa]s?|measured|verificad[oa]s?|verified|'
  + 'registrad[oa]s?|recorded)';
const SNAPSHOT_MARKER_RE = new RegExp(
  `\\b${SNAPSHOT_ANCHOR_SRC}\\b[\\s()\\[\\]:,.-]*${ISO_DATE_SRC}`
  + `|${ISO_DATE_SRC}[\\s()\\[\\]:,.-]*\\b${SNAPSHOT_ANCHOR_SRC}\\b`, 'i');

function foreignCliOnLine(line) {
  return FOREIGN_CLI_RE.test(
    line.replace(NODE_BIN_COMMAND_RE, 'scopegrain-bin'));
}

// Propagating ownership is deliberately narrower than the legacy line-local
// foreign-word heuristic: only a foreign token in command position (an
// inline-command first word or a fenced command first word) owns following
// continuation lines. Prose that merely mentions Node.js must not suppress
// unrelated Scopegrain flag documentation in the same list item.
function foreignCommandOnLine(line, trimmed, inFence) {
  for (const m of line.matchAll(SPAN_RE)) {
    const first = tokens(m[1].trim())[0] || '';
    if (FOREIGN_CLI_RE.test(first)) return true;
  }
  if (!inFence) return false;
  const first = tokens(trimmed)[0] || '';
  return FOREIGN_CLI_RE.test(first);
}

function scopegrainCommandOnLine(line, trimmed, inFence) {
  if ([...line.matchAll(NODE_BIN_RE)].length > 0) return true;
  if (DOT_BIN_RE.exec(trimmed)) return true;
  for (const m of line.matchAll(SPAN_RE)) {
    if (SPAN_INVOKE_RE.exec(m[1].trim())) return true;
  }
  return inFence && SPAN_INVOKE_RE.exec(trimmed) !== null;
}

// A wrapped foreign-command example owns its continuation lines too. The
// scanner's corpus is Scopegrain surface documentation, so an unowned bare
// `--flag` span is still a Scopegrain prose claim; once node/npm/git/etc.
// owns the current text block, however, bare flags such as the `--check` in
// `node --check` / `node scripts/x --check` examples are foreign runtime or
// script flags, not Scopegrain CLI drift. A new block or an explicit
// Scopegrain invocation ends that foreign ownership.
const BLOCK_START_RE = /^\s*(?:[-*+]|\d+[.)])\s/;
const HEADING_RE = /^#{1,6}\s/;

export function scanDocSurface(text, { capabilityMap = false } = {}) {
  text = text.replace(/\\`/g, '');
  const flags = new Map();
  const counts = [];
  const invocations = [];
  const seenCounts = new Set();
  const noteCount = (n, unit, line, dated, lineIndex) => {
    const key = `${lineIndex}|${n}|${unit}|${line}`;
    if (seenCounts.has(key)) return;
    seenCounts.add(key);
    counts.push({ n, unit, line, dated });
  };
  const noteFlag = (flag, via) => {
    if (flag === null || flag === DOCUMENTED_FLAG_PLACEHOLDER) return;
    if (!flags.has(flag)) flags.set(flag, new Set());
    flags.get(flag).add(via);
  };
  // A paragraph (maximal run of non-blank lines) carrying an explicit
  // snapshot marker is a point-in-time record — pilot logs, session
  // evidence, dated audit findings. Its numeric claims describe what was
  // true on that date, not the current surface, so they are exempt from
  // code-count comparison. Flags and verb claims stay checked: stale names
  // mislead readers even inside dated prose.
  const lines = text.split('\n');
  const datedLines = new Array(lines.length).fill(false);
  let paraStart = -1;
  const closeParagraph = (end) => {
    if (paraStart < 0) return;
    const marked = lines.slice(paraStart, end)
      .some((l) => SNAPSHOT_MARKER_RE.test(l));
    if (marked) {
      for (let j = paraStart; j < end; j += 1) datedLines[j] = true;
    }
    paraStart = -1;
  };
  lines.forEach((line, i) => {
    if (line.trim() === '') { closeParagraph(i); return; }
    if (paraStart < 0) paraStart = i;
  });
  closeParagraph(lines.length);
  // Foreign argv vocabulary of this document: flags actually documented
  // as argv of a foreign command (an inline span or a fenced line whose
  // first token is a foreign CLI, excluding the Scopegrain entrypoint
  // itself). A bare `--flag` span naming one of these flags documents
  // that foreign command, not the Scopegrain CLI — even when the foreign
  // invocation sits in another bullet or table row of the same document.
  // Scopegrain invocations are learned never and claimed always below.
  const foreignFlags = new Set();
  {
    let fence = false;
    const learn = (cmdText) => {
      for (const t of tokens(cmdText)) {
        const flag = flagNameOf(t);
        if (flag !== null) foreignFlags.add(flag);
      }
    };
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('```')) { fence = !fence; continue; }
      for (const m of line.matchAll(SPAN_RE)) {
        const span = m[1].trim();
        if (NODE_BIN_COMMAND_TEST_RE.test(span)) continue;
        const first = tokens(span)[0] || '';
        if (FOREIGN_CLI_RE.test(first)) learn(span);
      }
      if (fence && !NODE_BIN_COMMAND_TEST_RE.test(trimmed)) {
        const first = tokens(trimmed)[0] || '';
        if (FOREIGN_CLI_RE.test(first)) learn(trimmed);
      }
    }
  }
  let inFence = false;
  let foreignOwnedBlock = false;
  let lineIndex = -1;
  let paragraphText = '';
  for (const line of lines) {
    lineIndex += 1;
    const trimmed = line.trim();
    if (trimmed === '' || HEADING_RE.test(trimmed)) {
      paragraphText = '';
    }
    if (trimmed === '' || HEADING_RE.test(trimmed) || BLOCK_START_RE.test(line)) {
      foreignOwnedBlock = false;
    }
    if (trimmed.startsWith('```')) {
      foreignOwnedBlock = false;
      inFence = !inFence;
      continue;
    }
    const foreignLine = foreignCliOnLine(line);
    if (foreignCommandOnLine(line, trimmed, inFence)) foreignOwnedBlock = true;
    else if (scopegrainCommandOnLine(line, trimmed, inFence)) foreignOwnedBlock = false;
    for (const m of line.matchAll(NODE_BIN_RE)) invocations.push(m[1]);
    const dotBin = DOT_BIN_RE.exec(trimmed);
    if (dotBin) invocations.push(dotBin[1]);
    for (const m of line.matchAll(SPAN_RE)) {
      const span = m[1].trim();
      const invoke = SPAN_INVOKE_RE.exec(span);
      if (invoke) { invocations.push(invoke[1]); continue; }
      const first = span.split(/\s+/)[0] || '';
      if (first.startsWith('--') && !foreignLine && !foreignOwnedBlock) {
        const flag = flagNameOf(first);
        const before = `${paragraphText} ${line.slice(0, m.index)}`;
        if (flag !== null && !foreignFlags.has(flag)
            && !flagNegatedBefore(before)) noteFlag(flag, 'span');
      }
    }
    if (inFence) {
      const bare = SPAN_INVOKE_RE.exec(trimmed);
      if (bare) invocations.push(bare[1]);
    }
    for (const m of line.matchAll(COUNT_RE)) {
      if (isQualifiedCount(line, m)) continue;
      noteCount(Number(m[1]), m[2].toLowerCase(), trimmed,
        datedLines[lineIndex], lineIndex);
    }
    if (capabilityMap) {
      const normalized = countNormalizedLine(trimmed);
      for (const m of normalized.matchAll(CAPABILITY_COUNT_RE)) {
        if (isQualifiedCount(normalized, m)) continue;
        noteCount(Number(m[1]), m[2].toLowerCase(), trimmed,
          datedLines[lineIndex], lineIndex);
      }
    }
    if (trimmed !== '' && !HEADING_RE.test(trimmed)) {
      paragraphText = `${paragraphText} ${trimmed}`.slice(-240);
    }
  }
  // Invocation argv is always owned by the Scopegrain command being
  // invoked. Bare spans were handled inline above because their ownership
  // depends on the surrounding text block: Scopegrain prose claims stay
  // scanned, while foreign runtime/script examples do not leak their flags
  // into this CLI surface.
  for (const args of invocations) {
    for (const t of tokens(args)) {
      if (t.startsWith('--')) noteFlag(flagNameOf(t), 'invoke');
    }
  }
  return { flags, counts };
}

// --- internal links ------------------------------------------------------

// Markdown inline links and images. Reference-style definitions
// (`[id]: path`) and autolinks are not parsed: this is a deterministic
// path-claim scanner, not a CommonMark implementation.
const MD_LINK_RE = /!?\[[^\]\n]*\]\(([^)\n]+)\)/g;
// `http:`, `https:`, `mailto:`, `data:`, `tel:` … are not local paths.
const LINK_SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:/;

// Relative link targets a document claims exist. Fenced blocks are
// skipped (examples, not claims), as are external schemes,
// protocol-relative targets and pure anchors. `#section` and `?query`
// suffixes are stripped before resolution so anchors never look broken.
// Targets containing spaces must be wrapped in `<...>`; a bare space ends
// the target (the rest is a title).
export function scanDocLinks(text) {
  text = text.replace(/\\`/g, '');
  const targets = [];
  const seen = new Set();
  let inFence = false;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) { inFence = !inFence; continue; }
    if (inFence) continue;
    for (const m of line.matchAll(MD_LINK_RE)) {
      const raw = m[1].trim();
      if (raw === '') continue;
      let target = raw.split(/\s+/)[0];
      if (target.startsWith('<') && target.endsWith('>')) {
        target = target.slice(1, -1);
      }
      if (target === '' || target.startsWith('#') || target.startsWith('//')) {
        continue;
      }
      if (LINK_SCHEME_RE.test(target)) continue;
      const cut = target.search(/[#?]/);
      if (cut >= 0) target = target.slice(0, cut);
      if (target === '') continue;
      // Site-absolute targets are not project files.
      if (target.startsWith('/') || target.startsWith('\\')
          || path.isAbsolute(target)) continue;
      if (seen.has(target)) continue;
      seen.add(target);
      targets.push(target);
    }
  }
  return targets;
}

export function headingSignature(text) {
  const levels = [];
  let inFence = false;
  for (const line of text.split('\n')) {
    if (line.trim().startsWith('```')) { inFence = !inFence; continue; }
    if (inFence) continue;
    const m = /^(#{1,6})\s/.exec(line);
    if (m) levels.push(m[1].length);
  }
  return levels;
}

function listDocNames(projectRoot, sub) {
  const names = new Set();
  try {
    const dirAbs = resolveInside(projectRoot, sub, 'docs directory');
    const st = lstatOrNull(dirAbs);
    if (!st || !st.isDirectory() || st.isSymbolicLink()) return names;
    for (const d of readDirBounded(dirAbs, MAX_DIR_ENTRIES).entries) {
      if (d.isFile() && !d.isSymbolicLink()
          && d.name.toLowerCase().endsWith('.md')) {
        names.add(d.name);
      }
    }
  } catch {
    return names;
  }
  return names;
}

function levelDiff(esLevels, enLevels) {
  const tally = (arr) => {
    const m = new Map();
    for (const l of arr) m.set(l, (m.get(l) || 0) + 1);
    return m;
  };
  const es = tally(esLevels);
  const en = tally(enLevels);
  const diffs = [];
  for (const l of new Set([...es.keys(), ...en.keys()])) {
    const a = es.get(l) || 0;
    const b = en.get(l) || 0;
    if (a !== b) diffs.push(`h${l}: ${a} vs ${b}`);
  }
  return diffs.length > 0 ? diffs.join(', ') : null;
}

function catalogKindCounts(catalog) {
  const counts = {};
  if (!catalog || !(catalog.byKey instanceof Map)) return null;
  for (const key of catalog.byKey.keys()) {
    if (typeof key !== 'string') continue;
    const slash = key.indexOf('/');
    if (slash < 0) continue;
    const kind = key.slice(0, slash);
    counts[kind] = (counts[kind] || 0) + 1;
  }
  return counts;
}

// Derives every catalog count from the loaded manifest projection, never
// from prose memory. A partial hand-built catalog degrades individual
// surfaces to null (claim ignored) instead of inventing zeroes.
function catalogCountSurface(catalog) {
  const kinds = catalogKindCounts(catalog);
  if (kinds === null) return null;
  return {
    entries: Array.isArray(catalog.entries)
      ? catalog.entries.length : catalog.byKey.size,
    aliases: Array.isArray(catalog.aliases) ? catalog.aliases.length : null,
    kinds,
  };
}

function expectedFor(claim, surfaces) {
  const { unit, line } = claim;
  if (TOOL_UNIT.has(unit)) {
    return MCP_LINE_RE.test(line) ? surfaces.mcpTools : null;
  }
  if (VERB_UNIT.has(unit) || SUBCOMMAND_UNIT.has(unit)) {
    return CLI_LINE_RE.test(line) ? surfaces.cliVerbs : null;
  }
  if (ROUTE_UNIT.has(unit)) {
    return API_LINE_RE.test(line) ? surfaces.apiRoutes : null;
  }
  if (ENTRY_UNIT.has(unit)) {
    return CAPABILITY_CATALOG_LINE_RE.test(line) ? surfaces.catalogEntries : null;
  }
  if (ALIAS_UNIT.has(unit)) {
    return CAPABILITY_CATALOG_LINE_RE.test(line) ? surfaces.catalogAliases : null;
  }
  if (COMMAND_UNIT.has(unit)) {
    if (CATALOG_LINE_RE.test(line)) return surfaces.catalogCommands;
    return CLI_LINE_RE.test(line) ? surfaces.cliVerbs : null;
  }
  const kind = RESOURCE_UNIT[unit];
  const kindLineRe = kind === 'prompt' || kind === 'profile' || kind === 'mcp'
    ? CAPABILITY_CATALOG_LINE_RE : CATALOG_LINE_RE;
  if (kind && kindLineRe.test(line)) {
    return surfaces.resourceKinds ? surfaces.resourceKinds[kind] ?? null : null;
  }
  return null;
}

// --- doctor input --------------------------------------------------------

// Compares doc-referenced verbs with the real surface. `catalog` may be
// null; without it only canonical COMMANDS verbs are compared and alias
// usage in docs would be flagged stale, so callers pass the best catalog
// they have. A missing CLI source or an empty doc set skips the check.
export function checkDocsCliDrift({ projectRoot, installRoot, catalog = null }) {
  const cliAbs = path.join(installRoot, 'src', 'cli.mjs');
  const cliSt = lstatOrNull(cliAbs);
  let verbs = null;
  let cliFlags = new Set();
  if (cliSt && cliSt.isFile() && !cliSt.isSymbolicLink()) {
    try {
      const limited = readFileLimited(cliAbs, loadLimits().maxDocumentBytes);
      if (!limited.exceeded) {
        const source = decodeUtf8Strict(
          limited.content, 'MALFORMED_JSON', 'src/cli.mjs');
        verbs = extractCliVerbs(source);
        cliFlags = extractCliFlags(source);
      }
    } catch {
      verbs = null;
    }
  }
  let mcpTools = null;
  try {
    const mcpAbs = path.join(installRoot, 'src', 'mcp', 'server.mjs');
    const mcpSt = lstatOrNull(mcpAbs);
    if (mcpSt && mcpSt.isFile() && !mcpSt.isSymbolicLink()) {
      const limited = readFileLimited(mcpAbs, loadLimits().maxDocumentBytes);
      if (!limited.exceeded) {
        mcpTools = extractMcpToolNames(decodeUtf8Strict(
          limited.content, 'MALFORMED_JSON', 'src/mcp/server.mjs')).size;
      }
    }
  } catch {
    mcpTools = null;
  }
  let apiRoutes = null;
  try {
    const apiAbs = path.join(installRoot, 'src', 'api', 'server.mjs');
    const apiSt = lstatOrNull(apiAbs);
    if (apiSt && apiSt.isFile() && !apiSt.isSymbolicLink()) {
      const limited = readFileLimited(apiAbs, loadLimits().maxDocumentBytes);
      if (!limited.exceeded) {
        const routes = extractApiRoutes(decodeUtf8Strict(
          limited.content, 'MALFORMED_JSON', 'src/api/server.mjs'));
        apiRoutes = routes === null ? null : routes.length;
      }
    }
  } catch {
    apiRoutes = null;
  }
  const skipped = (detail) => ({
    ok: true, skipped: true, detail, stale: [], undocumented: [],
    scannedDocs: 0, docCandidates: 0, docScanTruncated: false,
    flags: [], counts: [], parity: [], links: [],
  });
  if (verbs === null || verbs.length === 0) {
    return skipped('skipped: CLI verb table unavailable');
  }
  const verbSet = new Set(verbs);
  for (const v of catalogCommandVerbs(catalog)) verbSet.add(v);
  const { files: allDocs, listingTruncated } = collectDocFilesDetailed(projectRoot);
  const docs = allDocs.slice(0, MAX_DOC_FILES);
  const docCandidates = allDocs.length;
  const docScanTruncated = docCandidates > docs.length;
  const listingNote = listingTruncated
    ? `; directory listing truncated (limit ${MAX_RESOURCE_DIR_ENTRIES} entries)`
    : '';
  const capNote = docScanTruncated
    ? `${docs.length} of ${docCandidates} docs scanned (cap ${MAX_DOC_FILES}; `
      + `${docCandidates - docs.length} not scanned)`
    : null;
  if (docs.length === 0) {
    return skipped('skipped: no README/docs markdown found');
  }
  const catalogCounts = catalogCountSurface(catalog);
  const surfaces = {
    cliVerbs: verbs.length,
    mcpTools,
    apiRoutes,
    catalogCommands: catalogCounts?.kinds
      ? catalogCounts.kinds.command ?? 0 : null,
    catalogEntries: catalogCounts ? catalogCounts.entries : null,
    catalogAliases: catalogCounts ? catalogCounts.aliases : null,
    resourceKinds: catalogCounts ? catalogCounts.kinds : null,
  };
  const referenced = new Set();
  const stale = new Set();
  const badFlags = new Map();
  const countFindings = [];
  const parity = [];
  const brokenLinks = new Set();
  // Link targets repeat across the paired es/en documents: one lstat per
  // distinct resolved target per scan instead of one per mention.
  const linkExistsCache = new Map();
  const texts = new Map();
  let surfaceDocs = 0;
  for (const abs of docs) {
    let text;
    try {
      const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
      if (limited.exceeded) continue;
      text = decodeUtf8Strict(limited.content, 'MALFORMED_JSON', abs);
    } catch {
      continue; // unreadable docs degrade the scan, never the doctor
    }
    const rel = path.relative(projectRoot, abs).split(path.sep).join('/');
    if (rel.startsWith('docs/')) texts.set(rel, text);
    if (isSurfaceDoc(rel)) surfaceDocs += 1;
    const r = scanDocText(text, verbSet);
    for (const v of r.referenced) referenced.add(v);
    for (const v of r.stale) stale.add(v);
    const s = scanDocSurface(text, {
      capabilityMap: /^docs\/(?:en\/)?capability-map\.md$/.test(rel),
    });
    for (const [flag, via] of s.flags) {
      if (cliFlags.has(flag)) continue;
      if (!badFlags.has(flag)) badFlags.set(flag, new Set());
      for (const v of via) badFlags.get(flag).add(v);
    }
    for (const claim of s.counts) {
      if (claim.dated) continue;
      const expected = expectedFor(claim, surfaces);
      if (expected !== null && expected !== claim.n) {
        countFindings.push(
          `${rel}: claimed ${claim.n} ${claim.unit}, code has ${expected}`);
      }
    }
    // Internal links: resolve against the linking document's directory and
    // only assert existence inside the project root. A target escaping the
    // root is not verifiable here, so it is skipped, never read.
    for (const target of scanDocLinks(text)) {
      const resolved = path.resolve(path.dirname(abs), target);
      const relTarget = path.relative(projectRoot, resolved);
      if (relTarget.startsWith('..') || path.isAbsolute(relTarget)) continue;
      let targetExists = linkExistsCache.get(resolved);
      if (targetExists === undefined) {
        targetExists = lstatOrNull(resolved) !== null;
        linkExistsCache.set(resolved, targetExists);
      }
      if (targetExists) continue;
      brokenLinks.add(`${rel}: broken link '${target}'`);
    }
  }
  const esNames = listDocNames(projectRoot, 'docs');
  const enNames = listDocNames(projectRoot, 'docs/en');
  const textFor = (rel) => {
    if (texts.has(rel)) return texts.get(rel);
    try {
      const abs = resolveInside(projectRoot, rel, 'docs file');
      const st = lstatOrNull(abs);
      if (!st || !st.isFile() || st.isSymbolicLink()) return null;
      const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
      if (limited.exceeded) return null;
      return decodeUtf8Strict(limited.content, 'MALFORMED_JSON', rel);
    } catch {
      return null;
    }
  };
  for (const base of esNames) {
    if (!enNames.has(base)) {
      parity.push(`docs/${base}: no docs/en/${base} pair`);
      continue;
    }
    const esText = textFor(`docs/${base}`);
    const enText = textFor(`docs/en/${base}`);
    if (esText === null || enText === null) continue;
    const diff = levelDiff(headingSignature(esText), headingSignature(enText));
    if (diff !== null) {
      parity.push(`docs/${base} vs docs/en/${base}: ${diff}`);
    }
  }
  for (const base of enNames) {
    if (!esNames.has(base)) {
      parity.push(`docs/en/${base}: no docs/${base} pair`);
    }
  }
  const staleList = [...stale].sort();
  // Coverage debt is a surface-documentation claim only: with just context
  // documents (generated AGENTS.md/CLAUDE.md, release notes) there is no
  // "docs must list every verb" contract to enforce.
  const undocumented = surfaceDocs === 0 ? []
    : [...verbSet].filter((v) => !referenced.has(v)).sort();
  const flagList = [...badFlags.keys()].sort().map((f) => {
    const via = [...badFlags.get(f)].sort().join('+');
    return `${f}(${via})`;
  });
  const linkList = [...brokenLinks].sort();
  const links = linkList.slice(0, MAX_LINK_FINDINGS);
  if (linkList.length > MAX_LINK_FINDINGS) {
    links.push(`+${linkList.length - MAX_LINK_FINDINGS} more broken links`);
  }
  const ok = staleList.length === 0 && undocumented.length === 0
    && flagList.length === 0 && countFindings.length === 0
    && parity.length === 0 && links.length === 0;
  const detail = ok ? (docScanTruncated
    ? `${docs.length} docs scanned (cap ${MAX_DOC_FILES} of ${docCandidates} `
      + `candidates; ${docCandidates - docs.length} not scanned)${listingNote}; no drift`
    : `${docs.length} docs scanned${listingNote}; no drift`) : [
    staleList.length > 0
      ? `documented-but-nonexistent: ${staleList.join(', ')}` : null,
    undocumented.length > 0
      ? `${undocumented.length} real verbs never referenced` : null,
    flagList.length > 0
      ? `flags without CLI literal: ${flagList.join(', ')}` : null,
    countFindings.length > 0
      ? `count drift: ${countFindings.join('; ')}` : null,
    parity.length > 0
      ? `es/en gaps: ${parity.join('; ')}` : null,
    links.length > 0
      ? `broken links: ${links.join('; ')}` : null,
    capNote,
  ].filter(Boolean).join('; ');
  return {
    ok, detail, stale: staleList, undocumented, scannedDocs: docs.length,
    docCandidates, docScanTruncated,
    flags: flagList, counts: countFindings.sort(), parity: parity.sort(),
    links,
  };
}
