// SPDX-License-Identifier: Apache-2.0
// Structural index: deterministic, dependency-free static metrics over the
// project tree — file inventory, per-language LOC, function/import/complexity
// HEURISTICS (regex-based, labeled as such — never claimed as AST analysis),
// and an internal dependency graph resolved from relative specifiers only.
//
// The index is persisted under <state>/cache/structure-index.json and its
// fingerprint is a content-independent signature (path,size,mtime) so a
// cheap stat-only rescan can detect change without re-reading any file.
// Design constraints: synchronous, node builtins only, no network, never
// follows symlinks, never opens a file outside the project root, bounded
// depth/entries/file-bytes, and never reads secret-adjacent material.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { err } from '../core/errors.mjs';
import {
  decodeUtf8Strict, lstatOrNull, readFileLimited, renameSyncWithRetry,
} from '../core/fsx.mjs';
import {
  assertOperationalWritable, resolveInside, resolveOperationalForContext,
  resolveProjectRoot, toCanonicalRelative,
} from '../core/paths.mjs';
import { loadGitignore } from './gitignore.mjs';

const MAX_DEPTH = 8;
const MAX_ENTRIES = 50000;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_INDEX_FILES = 8192;
// The persisted index must always re-read cleanly: readStructureIndex
// accepts up to MAX_INDEX_BYTES and the writer bounds the serialized
// rows to MAX_INDEX_BYTES - INDEX_SLACK, leaving headroom for the
// non-row sections (warnings, languages, edges, top lists).
const MAX_INDEX_BYTES = 4 * 1024 * 1024;
const INDEX_SLACK = 1024 * 1024;
const MAX_WARNINGS = 512;
const MAX_SPECIFIERS_PER_FILE = 200;
const TOP_N = 20;
const MAX_EXTERNAL_PACKAGES = 400;

// Directories skipped entirely — dependency/build output, VCS internals,
// state of this harness, and every dot-directory.
const SKIP_DIRS = new Set([
  'node_modules', 'vendor', 'target', 'dist', 'build', 'coverage',
  'out', 'bin-debug', 'obj', '__pycache__', '.pytest_cache', 'venv',
  '.venv', 'env', 'Pods', 'DerivedData', '.next', '.nuxt', '.output',
  '.turbo', '.cache', '.parcel-cache', '.scopegrain',
  'legacy', 'tmp', 'temp', '.tmp', 'graphify-out',
  // 277 (F14): Elixir/Haskell/Zig/bower dependency+build output.
  'deps', '_build', 'dist-newstyle', '.stack-work', 'bower_components',
  'zig-cache', 'zig-out',
]);

const BINARY_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'ico', 'bmp', 'tiff', 'svgz',
  'woff', 'woff2', 'ttf', 'otf', 'eot', 'pdf', 'zip', 'gz', 'tgz', 'bz2',
  'xz', '7z', 'rar', 'tar', 'jar', 'war', 'class', 'dll', 'so', 'dylib',
  'exe', 'msi', 'wasm', 'pyc', 'pyo', 'o', 'a', 'lib', 'obj',
  'mp3', 'mp4', 'webm', 'wav', 'ogg', 'flac', 'mov', 'avi', 'mkv',
  'db', 'sqlite', 'sqlite3', 'bin', 'dat', 'snap', 'pack', 'idx',
  'lockb', 'pdb', 'map',
]);

// Extension → language bucket. Unknown extensions are still inventoried
// under 'other' but never read for metrics.
const LANG = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescript',
  json: 'json', jsonc: 'json', json5: 'json',
  py: 'python', pyi: 'python',
  rs: 'rust', go: 'go',
  java: 'java', kt: 'kotlin', kts: 'kotlin', scala: 'scala',
  cs: 'csharp', fs: 'fsharp', vb: 'vbnet',
  c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp',
  rb: 'ruby', php: 'php', swift: 'swift', m: 'objc', mm: 'objc',
  dart: 'dart', lua: 'lua', pl: 'perl', pm: 'perl', r: 'r',
  sh: 'shell', bash: 'shell', zsh: 'shell', ps1: 'powershell', psm1: 'powershell',
  sql: 'sql', graphql: 'graphql', gql: 'graphql', proto: 'protobuf',
  html: 'html', htm: 'html', css: 'css', scss: 'scss', less: 'less',
  vue: 'vue', svelte: 'svelte', astro: 'astro',
  md: 'markdown', mdx: 'markdown', rst: 'rst', txt: 'text',
  yml: 'yaml', yaml: 'yaml', toml: 'toml', xml: 'xml', ini: 'ini',
  cfg: 'ini', env: 'ini', tf: 'terraform', hcl: 'terraform',
  dockerfile: 'docker', gradle: 'gradle', cmake: 'cmake',
  ex: 'elixir', exs: 'elixir', erl: 'erlang', hrl: 'erlang',
  hs: 'haskell', clj: 'clojure', cljs: 'clojure',
  zig: 'zig', nim: 'nim', d: 'd', sol: 'solidity',
  wl: 'mathematica', wls: 'mathematica',
};

export const CODE_LANGS = new Set([
  'javascript', 'typescript', 'python', 'rust', 'go', 'java', 'kotlin',
  'scala', 'csharp', 'fsharp', 'vbnet', 'c', 'cpp', 'ruby', 'php', 'swift',
  'objc', 'dart', 'lua', 'perl', 'r', 'shell', 'powershell', 'sql',
  'graphql', 'vue', 'svelte', 'astro', 'elixir', 'erlang', 'haskell',
  'clojure', 'zig', 'nim', 'd', 'solidity', 'gradle', 'cmake', 'docker',
  'terraform',
  // 281 (F19) refined buckets: content-decided MATLAB/Mathematica and the
  // explicit ambiguous fallbacks for undecidable .h/.m files.
  'matlab', 'mathematica', 'c-cpp-ambiguous', 'objc-matlab-ambiguous',
]);

const LINE_COMMENT = {
  javascript: '//', typescript: '//', rust: '//', go: '//', java: '//',
  kotlin: '//', scala: '//', csharp: '//', fsharp: '//', c: '//', cpp: '//',
  php: '//', swift: '//', objc: '//', dart: '//', zig: '//', solidity: '//',
  gradle: '//',
  python: '#', ruby: '#', shell: '#', powershell: '#', r: '#', yaml: '#',
  toml: '#', ini: '#', docker: '#', cmake: '#', elixir: '#', perl: '#',
  nim: '#', terraform: '#', env: '#', cfg: '#',
  sql: '--', lua: '--', haskell: '--', erlang: '%',
  matlab: '%', 'c-cpp-ambiguous': '//', 'objc-matlab-ambiguous': '//',
  html: '<!--', xml: '<!--', vue: '<!--', markdown: '<!--',
};

// Secret-adjacent basenames: never opened for metrics.
const SECRET_NAMES = /(^|\.)(pem|key|p12|pfx|jks|keystore|asc|gpg|pgp|crt|cer|der|secrets?|credentials?|id_rsa|id_ed25519|id_ecdsa|id_dsa|htpasswd|netrc|npmrc|pypirc|env)$/i;

// Import-specifier extractors per language family. Heuristic regexes —
// multiline/import-edge cases are documented misses, never parsed code.
const IMPORT_RES = {
  javascript: [
    /import\s+(?:type\s+)?(?:[\w*{}\s,]+\s+from\s+)?['"]([^'"]+)['"]/g,
    /export\s+(?:type\s+)?[\w*{}\s,]+\s+from\s+['"]([^'"]+)['"]/g,
    /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ],
  typescript: 'javascript',
  vue: 'javascript',
  svelte: 'javascript',
  astro: 'javascript',
  python: [
    /^\s*import\s+([\w.]+)/gm,
    /^\s*from\s+([\w.]+)\s+import/gm,
  ],
  rust: [/^\s*use\s+([\w:]+)/gm],
  go: [
    /^\s*import\s+"([^"]+)"/gm,
    /import\s*\(\s*((?:\s*"[^"]+"\s*)+)\)/g,
  ],
  java: [/^\s*import\s+(?:static\s+)?([\w.]+)/gm],
  kotlin: 'java',
  scala: 'java',
  csharp: [/^\s*using\s+(?:static\s+)?([\w.]+)/gm],
  ruby: [/^\s*require(?:_relative)?\s+['"]([^'"]+)['"]/gm],
  php: [/\b(?:require|include)(?:_once)?\s*\(?\s*['"]([^'"]+)['"]/gm],
  dart: [/^\s*import\s+['"]([^'"]+)['"]/gm],
};

// Function/method-count heuristics per family.
const FN_RES = {
  javascript: [
    /\bfunction\s+\w+/g,
    /\b(?:const|let|var)\s+\w+\s*=\s*(?:async\s*)?\(/g,
    /=>/g,
  ],
  typescript: 'javascript',
  vue: 'javascript', svelte: 'javascript', astro: 'javascript',
  python: [/^\s*(?:async\s+)?def\s+\w+/gm, /\blambda\b/g],
  rust: [/\bfn\s+\w+/g],
  go: [/\bfunc\s+(?:\([^)]*\)\s*)?\w+/g],
  java: [/^\s*(?:public|private|protected|static|final|synchronized|abstract|\s)+[\w<>\[\],.?]+\s+\w+\s*\([^)]*\)\s*(?:throws\s+[\w.,\s]+)?\{/gm],
  kotlin: 'java', scala: 'java', csharp: 'java',
  ruby: [/^\s*def\s+\w+/gm],
  php: [/\bfunction\s+\w+/g],
  swift: [/\bfunc\s+\w+/g],
  dart: [/^\s*(?:\w+\s+)+\w+\s*\([^)]*\)\s*(?:async\s*)?\{/gm],
  c: [/^\s*(?:static\s+)?[\w*]+\s+\w+\s*\([^;{}]*\)\s*\{/gm],
  cpp: 'c',
  shell: [/^\s*(?:function\s+)?\w+\s*\(\s*\)\s*\{/gm],
  powershell: [/\bfunction\s+\w+/gi],
  lua: [/\bfunction\s+[\w.:]+/g],
  matlab: [/^\s*function\b/gm],
  'c-cpp-ambiguous': 'c',
  sql: [/\b(?:create|CREATE)\s+(?:or\s+replace\s+)?(?:function|procedure)\b/gi],
};

// Control-flow keyword heuristic — a proxy for cyclomatic complexity,
// reported as `complexity` with heuristic:true, never as real cyclomatic.
const CX_RE =
  /\b(if|else\s+if|elif|for|while|case|when|switch|catch|except|guard|match|rescue|unless)\b|&&|\|\||\?(?!\s*\.)/g;

export function langOf(rel) {
  const base = path.basename(rel).toLowerCase();
  if (base === 'dockerfile' || base.startsWith('dockerfile.')) return 'docker';
  if (base === 'cmakelists.txt') return 'cmake';
  if (base === 'makefile' || base === 'justfile') return 'cmake';
  const dot = rel.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = rel.slice(dot + 1).toLowerCase();
  return LANG[ext] ?? null;
}

function isBinary(rel) {
  const dot = rel.lastIndexOf('.');
  if (dot < 0) return false;
  return BINARY_EXTS.has(rel.slice(dot + 1).toLowerCase());
}

function countMatches(text, re) {
  let n = 0;
  re.lastIndex = 0;
  while (re.exec(text) !== null) n += 1;
  return n;
}

// 281 (F19): content heuristics for the ambiguous extensions. .h is shared
// by C and C++; .m by Objective-C, MATLAB and Mathematica. Each side is
// scored by distinct marker patterns hit (never raw counts in one file, so
// a repeated token cannot dominate). A side wins only when it is the sole
// side with markers; mixed or marker-less content stays in an explicit
// ambiguous bucket — certainty is never invented from the extension alone.
const CPP_MARKERS = [
  /^\s*namespace\s+\w+\s*\{/m,
  /\btemplate\s*</,
  /\bclass\s+\w+[^;{}]*\{/,
  /^\s*(?:public|private|protected)\s*:/m,
  /\bstd::/,
  /#include\s*<\s*(vector|string|iostream|memory|algorithm|map|unordered_map|set|unordered_set|optional|variant|functional|array|tuple|utility|stdexcept|thread|mutex|future|chrono|filesystem|cstdint|cstddef|cstdio|cstdlib|cstring)\s*>/,
  /\bvirtual\b/,
  /\bnullptr\b/,
  /\bconstexpr\b/,
  /\busing\s+namespace\b/,
];
const C_MARKERS = [
  /#include\s*<\s*(stdio|stdlib|string|stdint|stddef|ctype|math|time|limits|assert|errno|float|locale|signal|setjmp|stdarg)\.h\s*>/,
];
const OBJC_MARKERS = [
  /#import\b/,
  /@(?:interface|implementation|end|property|synthesize|protocol|autoreleasepool)\b/,
  /\bNS[A-Z]\w*/,
  /NSLog\s*\(/,
];
const MATLAB_MARKERS = [
  /^\s*%/m,
  /^\s*function\b/m,
  /\bdisp\s*\(/,
  /\b(?:zeros|ones|eye|xlabel|ylabel|plot)\s*\(/,
  /^\s*end\s*$/m,
];
const MATH_MARKERS = [
  /\(\*/,
  /\bBeginPackage\b/,
  /::usage/,
  /\w+::\w+/,
  /:=(?!=)/,
];

function markerHits(text, markers) {
  let n = 0;
  for (const re of markers) { re.lastIndex = 0; if (re.test(text)) n += 1; }
  return n;
}

// siblingHint: {cpp, c} — whether the header's own directory also holds
// C++ (.cpp/.cc/.cxx/.hpp) or C (.c) sources. Used only when the header
// content itself carries no marker on either side.
function refineHeaderLang(text, siblingHint) {
  const cpp = markerHits(text, CPP_MARKERS);
  const c = markerHits(text, C_MARKERS);
  const dual = /__cplusplus/.test(text); // dual-mode header: both sides
  if (dual || (cpp > 0 && c > 0)) return 'c-cpp-ambiguous';
  if (cpp > 0) return 'cpp';
  if (c > 0) return 'c';
  if (siblingHint.cpp && !siblingHint.c) return 'cpp';
  if (siblingHint.c && !siblingHint.cpp) return 'c';
  return 'c-cpp-ambiguous';
}

function refineMLang(text) {
  const objc = markerHits(text, OBJC_MARKERS);
  const matlab = markerHits(text, MATLAB_MARKERS);
  const math = markerHits(text, MATH_MARKERS);
  const sides = [objc > 0, matlab > 0, math > 0].filter(Boolean).length;
  if (sides !== 1) return 'objc-matlab-ambiguous';
  if (objc > 0) return 'objc';
  if (matlab > 0) return 'matlab';
  return 'mathematica';
}

// 276 (F13): import resolution per language where mechanical without a
// network, declared in index.graph.languages. classifySpecifier returns
// {kind:'internal'|'external', ref}. ctx carries the precomputed indexes:
// fileSet, goModules ([{prefix, root}] longest-first), javaByBase
// (basename-without-ext -> rels), and lang/relDir of the importing file.
function rustModuleCandidates(base, segs) {
  const joined = base ? `${base}/${segs.join('/')}` : segs.join('/');
  return [`${joined}.rs`, `${joined}/mod.rs`];
}

function rustCrateBase(rel, relDir, fileSet) {
  let dir = relDir;
  for (;;) {
    const cargo = dir ? `${dir}/Cargo.toml` : 'Cargo.toml';
    if (fileSet.has(cargo)) {
      const src = dir ? `${dir}/src` : 'src';
      const hasSrc = [...fileSet].some((r) => r.startsWith(`${src}/`));
      return hasSrc ? src : dir;
    }
    if (!dir) return null;
    const parent = path.posix.dirname(dir);
    dir = parent === '.' ? '' : parent;
  }
}

function rustSelfBase(rel) {
  const dir = path.posix.dirname(rel);
  return dir === '.' ? '' : dir;
}

function rustSuperBase(rel) {
  const self = rustSelfBase(rel);
  const base = path.basename(rel);
  if (base === 'mod.rs' && self) {
    const parent = path.posix.dirname(self);
    return parent === '.' ? '' : parent;
  }
  return self;
}

function classifyRust(spec, rel, ctx) {
  const { fileSet } = ctx;
  if (spec.startsWith('mod:')) {
    const name = spec.slice(4);
    const candidates = rustModuleCandidates(rustSelfBase(rel), [name]);
    for (const c of candidates) {
      if (fileSet.has(c)) return { kind: 'internal', ref: c };
    }
    return { kind: 'internal', ref: candidates[0] };
  }
  let base = null;
  let segs = null;
  if (spec.startsWith('crate::')) {
    base = rustCrateBase(rel, ctx.relDir, fileSet);
    segs = spec.slice('crate::'.length).split('::');
  } else if (spec.startsWith('super::')) {
    base = rustSuperBase(rel);
    segs = spec.slice('super::'.length).split('::');
  } else if (spec.startsWith('self::')) {
    base = rustSelfBase(rel);
    segs = spec.slice('self::'.length).split('::');
  }
  if (base === null || segs === null || segs.some((s) => s === '')) {
    return null; // bare crate names (std::, external crates) stay external
  }
  const candidates = rustModuleCandidates(base, segs);
  for (const c of candidates) {
    if (fileSet.has(c)) return { kind: 'internal', ref: c };
  }
  return { kind: 'internal', ref: candidates[0] };
}

function classifyGo(spec, ctx) {
  for (const mod of ctx.goModules) {
    if (spec === mod.prefix || spec.startsWith(`${mod.prefix}/`)) {
      const rest = spec.slice(mod.prefix.length).replace(/^\//, '');
      const dirRef = mod.root
        ? (rest ? `${mod.root}/${rest}` : mod.root)
        : rest;
      if (!dirRef) return null;
      // Package-level edge: the ref is the package directory (Go imports
      // packages, not files). Internal even when no .go file was indexed
      // under it yet, mirroring the relative-path unresolved behavior.
      return { kind: 'internal', ref: dirRef };
    }
  }
  return null;
}

function classifyJava(spec, ctx) {
  const byBase = ctx.javaByBase;
  const lookup = (specPath) => {
    const base = specPath.slice(specPath.lastIndexOf('/') + 1);
    for (const rel of byBase.get(base) ?? []) {
      const ext = rel.slice(rel.lastIndexOf('.') + 1);
      if (rel === `${specPath}.${ext}` || rel.endsWith(`/${specPath}.${ext}`)) {
        return rel;
      }
    }
    return null;
  };
  const specPath = spec.replace(/\./g, '/');
  const hit = lookup(specPath)
    // Static imports name a member: com.example.Foo.method -> Foo.
    ?? lookup(specPath.slice(0, specPath.lastIndexOf('/')));
  return hit ? { kind: 'internal', ref: hit } : null;
}

function classifySpecifier(spec, rel, ctx) {
  const { fileSet, relDir, lang } = ctx;
  if (spec.startsWith('./') || spec.startsWith('../')) {
    const target = path.posix.normalize(path.posix.join(relDir, spec));
    const candidates = [target, `${target}.ts`, `${target}.tsx`,
      `${target}.js`, `${target}.mjs`, `${target}.jsx`, `${target}.py`,
      `${target}/index.ts`, `${target}/index.js`, `${target}/__init__.py`];
    for (const c of candidates) {
      if (fileSet.has(c)) return { kind: 'internal', ref: c };
    }
    return { kind: 'internal', ref: target };
  }
  if (lang === 'rust') {
    const r = classifyRust(spec, rel, ctx);
    if (r) return r;
  } else if (lang === 'go') {
    const g = classifyGo(spec, ctx);
    if (g) return g;
  } else if (lang === 'java' || lang === 'kotlin' || lang === 'scala') {
    const j = classifyJava(spec, ctx);
    if (j) return j;
  }
  const pkg = spec.startsWith('@')
    ? spec.split('/').slice(0, 2).join('/')
    : spec.split('/')[0];
  return { kind: 'external', ref: pkg };
}

// Declared import-resolution bias per language (276): what the graph
// resolves, and what stays external-only. 'none' = no extractor at all.
const IMPORT_RESOLUTION = {
  javascript: 'relative-path', typescript: 'relative-path',
  vue: 'relative-path', svelte: 'relative-path', astro: 'relative-path',
  python: 'relative-path',
  rust: 'crate-relative (crate::/super::/self::/mod declarations)',
  go: 'module-path (go.mod prefix)',
  java: 'package-suffix (indexed class file by package path)',
  kotlin: 'package-suffix (indexed class file by package path)',
  scala: 'package-suffix (indexed class file by package path)',
  csharp: 'external-only', ruby: 'external-only', php: 'external-only',
  dart: 'external-only',
};

// `mod foo;` file-backed module declarations (276, Rust). Separate from
// IMPORT_RES.rust so the captured names carry the 'mod:' marker that
// classifyRust resolves against the declaring file's module directory.
const RUST_MOD_RE = /^\s*(?:pub\s+)?mod\s+(\w+)\s*;/gm;

// scanStructure(projectRoot): walks the tree and returns the complete
// in-memory index {fingerprint, files, ...}. Pure — writes nothing.
// Callers may NARROW the walk (semantic discovery reuses this same bounded
// scan at the discovery policy limits) but never widen it: maxDepth and
// maxEntries are clamped to the module ceilings below.
export function scanStructure(projectRoot,
    { statOnly = false, maxDepth = MAX_DEPTH, maxEntries = MAX_ENTRIES } = {}) {
  const root = resolveProjectRoot(projectRoot);
  const depthCap = Number.isInteger(maxDepth) && maxDepth > 0
    ? Math.min(maxDepth, MAX_DEPTH) : MAX_DEPTH;
  const entryCap = Number.isInteger(maxEntries) && maxEntries > 0
    ? Math.min(maxEntries, MAX_ENTRIES) : MAX_ENTRIES;
  // G-01: root .gitignore rules prune ignored/untracked-local paths from
  // the inventory (and therefore from the fingerprint and metrics), so a
  // local ignored change never flips staleness. Bounded to the root file.
  const ignored = loadGitignore(root);
  const queue = [{ rel: '', depth: 0 }];
  const warnings = [];
  // Bounded warning list: the index is a bounded document, so warnings
  // cannot grow with tree size — a marker records the truncation.
  const warn = (code, message) => {
    if (warnings.length < MAX_WARNINGS) warnings.push({ code, message });
    else if (warnings.length === MAX_WARNINGS) {
      warnings.push({ code: 'SCAN_WARNINGS',
        message: 'warning list truncated' });
    }
  };
  const files = [];
  const relPaths = new Set();
  // P-03/P-04: one verifiedDirs set for the whole walk (same per-operation
  // pattern as catalog/doctor): every directory segment is symlink-checked
  // ONCE per scan instead of once per file path, which used to multiply
  // lstat calls by the tree depth (~15k for a 2k-file tree). Directories
  // are resolved through resolveInside; their direct entries are joined by
  // name after toCanonicalRelative validation (readdir never yields a
  // separator) and lstat'ed exactly once for the fingerprint stat.
  const verifiedDirs = new Set();

  // Pass 1: inventory (lstat-only) — always needed for the fingerprint.
  while (queue.length > 0) {
    if (files.length + relPaths.size > entryCap * 2) {
      warn('SCAN_BUDGET', 'entry budget reached');
      break;
    }
    const { rel, depth } = queue.shift();
    const abs = rel === '' ? root
      : resolveInside(root, rel, 'scan', { verifiedDirs });
    let dirents;
    try {
      dirents = [];
      const dh = lstatOrNull(abs);
      if (!dh || dh.isSymbolicLink() || !dh.isDirectory()) continue;
      // The directory was just validated as a real directory in this
      // operation: cache it so child resolutions skip re-lstat'ing it.
      verifiedDirs.add(abs);
      for (const e of readdirSyncBound(abs)) dirents.push(e);
    } catch (e2) {
      warn('SCAN_DIR_UNREADABLE', `${rel}: ${e2.message}`);
      continue;
    }
    for (const e of dirents) {
      const childRel = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isSymbolicLink()) continue;
      if (ignored.isIgnored(childRel, e.isDirectory())) continue;
      try {
        toCanonicalRelative(childRel, 'scan entry');
      } catch {
        // Filesystem entries outside the portable path grammar (reserved
        // device names such as `nul` on Windows, trailing dots/spaces) are
        // skipped instead of aborting the whole scan; they can never become
        // a stored index path.
        warn('SCAN_BAD_NAME', 'skipped entry with a non-portable name');
        continue;
      }
      if (e.isDirectory()) {
        if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
        if (depth + 1 <= depthCap) queue.push({ rel: childRel, depth: depth + 1 });
        else warn('SCAN_DEPTH', `${childRel} beyond depth ${depthCap}`);
        continue;
      }
      if (!e.isFile()) continue;
      if (e.name.startsWith('.')) continue;
      if (relPaths.size >= entryCap) {
        warn('SCAN_BUDGET', 'file budget reached');
        break;
      }
      const st = lstatOrNull(path.join(abs, e.name));
      if (!st || st.isSymbolicLink() || !st.isFile()) continue;
      relPaths.add(childRel);
      files.push({
        rel: childRel,
        lang: langOf(childRel),
        bytes: st.size,
        mtimeMs: Math.round(st.mtimeMs),
      });
    }
  }

  // Fingerprint over (path,size,mtime) — content-independent by design.
  const fpHash = crypto.createHash('sha256');
  for (const f of [...files].sort((a, b) => a.rel.localeCompare(b.rel))) {
    fpHash.update(`${f.rel}:${f.bytes}:${f.mtimeMs}\n`);
  }
  const fingerprint = fpHash.digest('hex');

  const index = {
    schemaVersion: 1,
    root: path.basename(root),
    generatedAt: new Date().toISOString(),
    fingerprint,
    statOnly,
    warnings,
    totals: { files: files.length, bytes: 0, lines: 0 },
    languages: {},
    graph: { languages: {}, unresolvedLanguages: [] },
    edges: { internal: 0, external: [] },
    top: { byBytes: [], byComplexity: [], fanIn: [], fanOut: [] },
    files: null,
    filesTruncated: false,
  };

  for (const f of files) index.totals.bytes += f.bytes;

  if (statOnly) return index;

  // Pass 2: metrics — opens only text/code files below the byte cap and
  // never secret-adjacent names.
  const fileSet = new Set(files.map((f) => f.rel));
  const fanIn = new Map();
  const externalPkgs = new Set();
  let metricFiles = 0;

  // 276 pre-passes over the inventory (no content reads except go.mod):
  // Go module prefixes, Java/Kotlin/Scala class files by basename, and
  // per-directory C/C++ sibling hints for the 281 header heuristic.
  const goModules = [];
  const javaByBase = new Map();
  const dirSiblings = new Map();
  for (const f of files) {
    const base = path.posix.basename(f.rel);
    if (base === 'go.mod' && f.bytes <= MAX_FILE_BYTES && f.bytes > 0) {
      try {
        const limited = readFileLimited(
          resolveInside(root, f.rel, 'scan'), 64 * 1024);
        if (!limited.exceeded) {
          const text = decodeUtf8Strict(limited.content, 'SCAN_DECODE', f.rel);
          const m = /^module\s+(\S+)/m.exec(text);
          if (m) {
            const dir = path.posix.dirname(f.rel);
            goModules.push({
              prefix: m[1],
              root: dir === '.' ? '' : dir,
            });
          }
        }
      } catch { /* unreadable go.mod: its imports stay external */ }
    }
    const dot = f.rel.lastIndexOf('.');
    const ext = dot >= 0 ? f.rel.slice(dot + 1).toLowerCase() : '';
    if (ext === 'java' || ext === 'kt' || ext === 'scala' || ext === 'kts') {
      const stem = base.slice(0, base.lastIndexOf('.'));
      const list = javaByBase.get(stem) ?? [];
      list.push(f.rel);
      javaByBase.set(stem, list);
    }
    const dir = path.posix.dirname(f.rel);
    const hint = dirSiblings.get(dir) ?? { cpp: false, c: false };
    if (ext === 'cpp' || ext === 'cc' || ext === 'cxx' || ext === 'hpp') {
      hint.cpp = true;
    } else if (ext === 'c') hint.c = true;
    dirSiblings.set(dir, hint);
  }
  goModules.sort((a, b) => b.prefix.length - a.prefix.length);
  const classifyCtx = { fileSet, goModules, javaByBase };

  for (const f of files) {
    if (f.lang === null || isBinary(f.rel) || f.bytes > MAX_FILE_BYTES
        || f.bytes === 0 || SECRET_NAMES.test(f.rel)) {
      continue;
    }
    let text;
    try {
      const abs = resolveInside(root, f.rel, 'scan');
      const limited = readFileLimited(abs, MAX_FILE_BYTES);
      if (limited.exceeded) continue;
      text = decodeUtf8Strict(limited.content, 'SCAN_DECODE', f.rel);
    } catch {
      warn('SCAN_READ', `${f.rel} unreadable`);
      continue;
    }
    metricFiles += 1;
    // 281: refine the extension-default language from content before any
    // per-language metric runs, so counts follow the refined bucket.
    {
      const dot = f.rel.lastIndexOf('.');
      const ext = dot >= 0 ? f.rel.slice(dot + 1).toLowerCase() : '';
      if (ext === 'h') {
        const dir = path.posix.dirname(f.rel);
        const hint = dirSiblings.get(dir) ?? { cpp: false, c: false };
        f.lang = refineHeaderLang(text, hint);
        f._refined = true;
      } else if (ext === 'm') {
        f.lang = refineMLang(text);
        f._refined = true;
      }
    }
    const lines = text.split('\n');
    const lc = LINE_COMMENT[f.lang];
    let blank = 0;
    let comment = 0;
    for (const ln of lines) {
      const t = ln.trim();
      if (t === '') blank += 1;
      else if (lc && t.startsWith(lc)) comment += 1;
      else if (lc === '//' && (t.startsWith('/*') || t.startsWith('*'))) comment += 1;
      else if ((lc === '<!--') && t.startsWith('<!--')) comment += 1;
      else if ((lc === '--') && t.startsWith('--')) comment += 1;
    }
    const m = {
      lines: lines.length,
      blank,
      comment,
      code: lines.length - blank - comment,
    };
    const fnRes = typeof FN_RES[f.lang] === 'string' ? FN_RES[FN_RES[f.lang]] : FN_RES[f.lang];
    m.functions = fnRes
      ? fnRes.reduce((acc, re) => acc + countMatches(text, re), 0)
      : null;
    m.complexity = CODE_LANGS.has(f.lang) ? countMatches(text, CX_RE) : null;

    const impRes = typeof IMPORT_RES[f.lang] === 'string'
      ? IMPORT_RES[IMPORT_RES[f.lang]] : IMPORT_RES[f.lang];
    m.imports = [];
    if (impRes) {
      const seen = new Set();
      for (const re of impRes) {
        re.lastIndex = 0;
        let mm;
        while ((mm = re.exec(text)) !== null) {
          if (seen.size >= MAX_SPECIFIERS_PER_FILE) break;
          const spec = mm[1];
          if (f.lang === 'go' && spec.includes('"')) {
            for (const g of spec.matchAll(/"([^"]+)"/g)) seen.add(g[1]);
            continue;
          }
          seen.add(spec);
        }
      }
      if (f.lang === 'rust') {
        RUST_MOD_RE.lastIndex = 0;
        let mm;
        while ((mm = RUST_MOD_RE.exec(text)) !== null) {
          if (seen.size >= MAX_SPECIFIERS_PER_FILE) break;
          seen.add(`mod:${mm[1]}`);
        }
      }
      const relDir = path.posix.dirname(f.rel) === '.' ? '' : path.posix.dirname(f.rel);
      for (const spec of seen) {
        const c = classifySpecifier(spec, f.rel,
          { ...classifyCtx, lang: f.lang, relDir });
        m.imports.push(c.kind === 'internal' ? `./${c.ref}` : c.ref);
        if (c.kind === 'internal') {
          index.edges.internal += 1;
          fanIn.set(c.ref, (fanIn.get(c.ref) ?? 0) + 1);
        } else if (externalPkgs.size < MAX_EXTERNAL_PACKAGES) {
          externalPkgs.add(c.ref);
        }
      }
    }
    Object.assign(f, m);
    index.totals.lines += m.lines;
  }

  // 281: .h/.m files never opened above (too large, unreadable) keep no
  // asserted language — they join the ambiguous bucket instead of the
  // extension default.
  for (const f of files) {
    if (f._refined) continue;
    const dot = f.rel.lastIndexOf('.');
    const ext = dot >= 0 ? f.rel.slice(dot + 1).toLowerCase() : '';
    if (ext === 'h') f.lang = 'c-cpp-ambiguous';
    else if (ext === 'm') f.lang = 'objc-matlab-ambiguous';
  }

  // Language aggregation (files+bytes counted for ALL inventoried files;
  // line metrics only where the file was readable).
  for (const f of files) {
    const l = f.lang ?? 'other';
    const agg = index.languages[l] ??= {
      files: 0, bytes: 0, lines: 0, code: 0, functions: 0, complexity: 0,
    };
    agg.files += 1;
    agg.bytes += f.bytes;
    if (f.lines !== undefined) {
      agg.lines += f.lines;
      agg.code += f.code;
      agg.functions += f.functions ?? 0;
      agg.complexity += f.complexity ?? 0;
    }
  }

  index.edges.external = [...externalPkgs].sort();
  index.totals.metricFiles = metricFiles;

  // 276: declared bias — which languages' imports the graph resolves and
  // which remain external-only. Additive field; existing output shapes
  // (languages, edges, top) are unchanged.
  index.graph = { languages: {}, unresolvedLanguages: [] };
  for (const lang of Object.keys(index.languages)) {
    if (lang === 'other') continue;
    const mode = IMPORT_RESOLUTION[lang]
      ?? (IMPORT_RES[lang] ? 'external-only' : 'none');
    index.graph.languages[lang] = { importResolution: mode };
    if (mode === 'external-only') index.graph.unresolvedLanguages.push(lang);
  }
  index.graph.unresolvedLanguages.sort();

  const topBy = (arr, key) => arr
    .filter((f) => f[key] !== undefined && f[key] !== null)
    .sort((a, b) => b[key] - a[key])
    .slice(0, TOP_N)
    .map((f) => ({ rel: f.rel, [key]: f[key] }));

  index.top.byBytes = topBy(files, 'bytes');
  index.top.byComplexity = topBy(files, 'complexity');
  index.top.fanIn = [...fanIn.entries()]
    .sort((a, b) => b[1] - a[1]).slice(0, TOP_N)
    .map(([rel, n]) => ({ rel, importedBy: n }));
  const fanOut = files
    .filter((f) => f.imports && f.imports.length > 0)
    .sort((a, b) => b.imports.length - a.imports.length)
    .slice(0, TOP_N)
    .map((f) => ({ rel: f.rel, imports: f.imports.length }));
  index.top.fanOut = fanOut;

  // Per-file rows are compact tuples; the stored document must stay under
  // the document byte limit, so very large trees degrade to aggregates.
  const rows = files.map((f) => [
    f.rel, f.lang ?? '-', f.bytes,
    f.lines ?? -1, f.code ?? -1, f.functions ?? -1, f.complexity ?? -1,
    (f.imports ?? []).length,
  ]);
  // Rows are additionally bounded by serialized bytes, not just count:
  // a written index must always satisfy readStructureIndex's document
  // limit no matter how long the individual paths are.
  const rowBudget = MAX_INDEX_BYTES - INDEX_SLACK;
  let kept = rows.slice(0, MAX_INDEX_FILES);
  while (kept.length > 0
      && Buffer.byteLength(JSON.stringify(kept, null, 1)) > rowBudget) {
    kept = kept.slice(0, Math.ceil(kept.length / 2));
  }
  index.filesTruncated = kept.length < rows.length;
  index.files = kept;
  return index;
}

// Minimal bounded readdir — the walk needs dirent types only.
function readdirSyncBound(abs) {
  return fs.readdirSync(abs, { withFileTypes: true });
}

export function structureIndexRel(ctx) {
  return `${ctx.config.paths.state}/cache/structure-index.json`;
}

// Persist via exclusive random tmp + rename — derived cache data, never
// journaled. Refuses to overwrite a symlink or non-file destination.
export function writeStructureIndex(ctx, index) {
  // Operational root (724): the index cache lives under paths.state; an
  // explicit refresh is a state WRITE and fails closed typed under
  // diverged/malformed arbitration. Reads keep the declared fallback.
  const op = resolveOperationalForContext(ctx);
  assertOperationalWritable(op, 'structure index');
  const rel = structureIndexRel(ctx);
  const abs = resolveInside(op.rootAbs, rel, 'structure index');
  const existing = lstatOrNull(abs);
  if (existing && (existing.isSymbolicLink() || !existing.isFile())) {
    throw err('STRUCTURE_MALFORMED',
      `${rel} exists and is not a regular file`);
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.tmp-${crypto.randomBytes(8).toString('hex')}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(index, null, 1) + '\n', { flag: 'wx' });
    renameSyncWithRetry(tmp, abs);
  } finally {
    try { if (lstatOrNull(tmp)) fs.unlinkSync(tmp); } catch { /* noop */ }
  }
  forgetStructureIndex(abs);
  return rel;
}

// Process-local memo of the parsed index under its cheap stat signature
// (size, mtime, ctime, ino): status probes, the context packet's relevant
// slice and doctor used to re-open and re-parse the same document on every
// call. Same cache contract as task-registry.mjs: the signature covers the
// bytes; explicit writers invalidate; the returned document is shared and
// must be treated as immutable; failures are never cached.
let indexMemo = null;

function indexSignature(st) {
  return `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}`;
}

export function forgetStructureIndex(abs = null) {
  if (abs === null || (indexMemo !== null && indexMemo.abs === abs)) {
    indexMemo = null;
  }
}

export function readStructureIndex(ctx) {
  const rel = structureIndexRel(ctx);
  const abs = resolveInside(resolveOperationalForContext(ctx).rootAbs, rel,
    'structure index');
  const st = lstatOrNull(abs);
  if (!st) {
    if (indexMemo !== null && indexMemo.abs === abs) indexMemo = null;
    return null;
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('STRUCTURE_MALFORMED', `${rel} is not a regular file`);
  }
  const sig = indexSignature(st);
  if (indexMemo !== null && indexMemo.abs === abs && indexMemo.sig === sig) {
    return indexMemo.doc;
  }
  const l = readFileLimited(abs, MAX_INDEX_BYTES);
  if (l.exceeded) {
    throw err('STRUCTURE_MALFORMED', `${rel} exceeds document limit`);
  }
  let doc;
  try {
    doc = JSON.parse(decodeUtf8Strict(
      l.content, 'STRUCTURE_MALFORMED', rel));
  } catch (e) {
    if (e.code === 'STRUCTURE_MALFORMED') throw e;
    throw err('STRUCTURE_MALFORMED', `${rel} is not valid JSON`);
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)
      || doc.schemaVersion !== 1) {
    throw err('STRUCTURE_MALFORMED', `${rel} has invalid fields`);
  }
  indexMemo = { abs, sig, doc };
  return doc;
}

// 707: faithful, detached copy of the persisted import-resolution
// declaration (`graph.unresolvedLanguages` +
// `graph.languages[lang].importResolution`, 276). Never recomputed:
// pre-276 indexes and corrupt entries degrade to an empty declaration
// instead of throwing or inventing modes.
export function structureGraphDeclaration(index) {
  const g = index?.graph;
  const unresolvedLanguages = Array.isArray(g?.unresolvedLanguages)
    ? g.unresolvedLanguages.filter((l) => typeof l === 'string') : [];
  const languages = {};
  if (g?.languages !== null && typeof g?.languages === 'object'
      && !Array.isArray(g.languages)) {
    for (const [lang, entry] of Object.entries(g.languages)) {
      if (entry !== null && typeof entry === 'object'
          && typeof entry.importResolution === 'string') {
        languages[lang] = { importResolution: entry.importResolution };
      }
    }
  }
  return { languages, unresolvedLanguages };
}

// Stored-index-only view for callers that opt out of the live rescan
// (context --no-structure). Reports what the persisted index recorded,
// never what the tree currently holds: stale stays null because nothing
// was checked — `checked:false` declares that honestly.
export function storedStructureStatus(ctx) {
  const stored = readStructureIndex(ctx);
  return {
    indexed: stored !== null,
    stale: null,
    checked: false,
    refreshPolicy: 'explicit',
    recommendedCommand: null,
    fingerprint: {
      stored: stored?.fingerprint ?? null,
      actual: null,
    },
    summary: stored === null ? null : {
      generatedAt: stored.generatedAt,
      files: stored.totals.files,
      bytes: stored.totals.bytes,
      lines: stored.totals.lines,
      languages: Object.keys(stored.languages).length,
      filesTruncated: stored.filesTruncated,
      graph: structureGraphDeclaration(stored),
    },
    liveFiles: null,
  };
}

// Debounced status cache: <state>/cache/structure-status.json. Derived
// cache data like the index itself — written only when a caller opts in
// via debounceMs (the default path stays strictly read-only). The record
// is valid only while storedFingerprint still matches the on-disk index,
// so a `structure scan --apply` between checks is never masked by it.
const STATUS_CACHE_SCHEMA = 1;
function statusCacheRel(ctx) {
  return `${ctx.config.paths.state}/cache/structure-status.json`;
}

function readStatusCache(ctx, debounceMs) {
  try {
    const rel = statusCacheRel(ctx);
    const abs = resolveInside(resolveOperationalForContext(ctx).rootAbs, rel,
      'structure status cache');
    const st = lstatOrNull(abs);
    if (!st || st.isSymbolicLink() || !st.isFile()) return null;
    const l = readFileLimited(abs, 64 * 1024);
    if (l.exceeded) return null;
    const doc = JSON.parse(decodeUtf8Strict(
      l.content, 'STRUCTURE_MALFORMED', rel));
    if (doc === null || typeof doc !== 'object'
        || doc.schemaVersion !== STATUS_CACHE_SCHEMA
        || typeof doc.checkedAt !== 'string'
        || doc.status === null || typeof doc.status !== 'object') {
      return null;
    }
    const age = Date.now() - Date.parse(doc.checkedAt);
    if (!(age >= 0 && age < debounceMs)) return null;
    return doc;
  } catch { return null; }
}

function writeStatusCache(ctx, doc) {
  // Best-effort derived cache — an unwritable state dir degrades to a
  // full rescan next time, never a failure.
  try {
    // Derived-cache write: the diverged/malformed guard throws inside
    // this try and degrades to a full rescan next time (best-effort
    // posture preserved), never a write to a diverged side.
    const op = resolveOperationalForContext(ctx);
    assertOperationalWritable(op, 'structure status cache');
    const rel = statusCacheRel(ctx);
    const abs = resolveInside(op.rootAbs, rel, 'structure status cache');
    const existing = lstatOrNull(abs);
    if (existing && (existing.isSymbolicLink() || !existing.isFile())) return;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const tmp = `${abs}.tmp-${crypto.randomBytes(8).toString('hex')}`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(doc, null, 1) + '\n', { flag: 'wx' });
      renameSyncWithRetry(tmp, abs);
    } finally {
      try { if (lstatOrNull(tmp)) fs.unlinkSync(tmp); } catch { /* noop */ }
    }
  } catch { /* opportunistic cache write — ignore */ }
}

// Cheap staleness check: stat-only rescan + fingerprint compare. Never
// reads file contents and — unless the caller opts into debounceMs —
// never writes, so `context` stays strictly read-only. With debounceMs
// a recent cached status is served instead of rescanning the tree; the
// cached answer is keyed on the stored index fingerprint, so an index
// refresh always invalidates it.
export function structureStatus(ctx, { debounceMs = 0 } = {}) {
  const stored = readStructureIndex(ctx);
  if (debounceMs > 0) {
    const cached = readStatusCache(ctx, debounceMs);
    if (cached !== null
        && cached.storedFingerprint === (stored?.fingerprint ?? null)) {
      return { ...cached.status, cached: true };
    }
  }
  const live = scanStructure(ctx.projectRoot, { statOnly: true });
  const stale = stored === null || stored.fingerprint !== live.fingerprint;
  const status = {
    indexed: stored !== null,
    stale,
    refreshPolicy: 'explicit',
    recommendedCommand: stale
      ? 'scopegrain structure refresh --project . --apply' : null,
    fingerprint: {
      stored: stored?.fingerprint ?? null,
      actual: live.fingerprint,
    },
    summary: stored === null ? null : {
      generatedAt: stored.generatedAt,
      files: stored.totals.files,
      bytes: stored.totals.bytes,
      lines: stored.totals.lines,
      languages: Object.keys(stored.languages).length,
      filesTruncated: stored.filesTruncated,
      graph: structureGraphDeclaration(stored),
    },
    liveFiles: live.totals.files,
  };
  if (debounceMs > 0) {
    writeStatusCache(ctx, {
      schemaVersion: STATUS_CACHE_SCHEMA,
      checkedAt: new Date().toISOString(),
      storedFingerprint: stored?.fingerprint ?? null,
      status,
    });
  }
  return status;
}

// Bounded refresh: performs a stat-only staleness check first and returns
// a no-op without re-reading project contents when the index is already
// fresh. Writes only when stale AND apply=true.
export function refreshStructureIndex(ctx, { apply = false } = {}) {
  const status = structureStatus(ctx);
  if (!status.stale) {
    return {
      mode: 'noop',
      refreshed: false,
      reason: 'fresh',
      status,
    };
  }
  if (!apply) {
    return {
      mode: 'preview',
      refreshed: false,
      reason: status.indexed ? 'stale' : 'missing',
      status,
    };
  }
  const index = scanStructure(ctx.projectRoot);
  const rel = writeStructureIndex(ctx, index);
  const { files: _files, ...summary } = index;
  return {
    mode: 'applied',
    refreshed: true,
    written: rel,
    index: summary,
    status: structureStatus(ctx),
  };
}
