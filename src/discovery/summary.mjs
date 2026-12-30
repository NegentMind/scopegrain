// SPDX-License-Identifier: Apache-2.0
// Persisted project summary: the languages present (with exactly ONE main
// language), the detected goal/spec and the representative modules of the
// tree. It extends the discovery record without changing schemaVersion 1:
// `projectSummary` is an additive section, old discovery.json documents keep
// loading, and every consumer reads it through readProjectSummary, which is
// tolerant and bounded.
//
// Sources are declared, never invented:
// - languages: the stored structure index when the caller supplies one,
//   otherwise the same bounded structure walk at the discovery policy limits
//   (maxDepth/maxEntries). Truncation is declared (SCAN_TRUNCATED /
//   SCAN_PARTIAL_DEPTH) only when the underlying scan declared it.
// - goal: the first statement line of the declared source list, verbatim
//   (source + confidence recorded); null when no declared source has text.
// - modules: directory counts from the scan rows with a derived role.
import { err } from '../core/errors.mjs';
import { decodeUtf8Strict, lstatOrNull, readFileLimited } from '../core/fsx.mjs';
import { resolveInside, resolveProjectRoot } from '../core/paths.mjs';
import { loadLimits, validateDiscoveryScanPolicy } from '../core/policy.mjs';
import {
  CODE_LANGS, readStructureIndex, scanStructure,
} from './structure.mjs';
import { loadGitignore } from './gitignore.mjs';

export const SUMMARY_SCHEMA_VERSION = 1;
const MAX_LANGUAGES = 64;
const MAX_AREAS = 24;
const MAX_SECTIONS = 40;
const MAX_NAME_CHARS = 64;
const MAX_GOAL_CHARS = 240;
const MAX_GOAL_BYTES = 64 * 1024;
const MAX_WARNINGS = 8;

// Declared goal sources, in priority order. `instructions.md` lives under the
// project config directory, so it is only probed when a caller supplies it.
const GOAL_SOURCES = Object.freeze([
  'README.md', 'PRODUCT.md', 'AGENTS.md', 'CLAUDE.md',
]);
const GOAL_CONFIDENCE = new Set(['declared', 'derived']);
const LANGUAGE_SOURCES = new Set(['structure-index', 'bounded-walk']);
const ROLES = new Set(['code', 'docs', 'tests', 'data']);
const TEST_DIRS = new Set([
  'test', 'tests', 'spec', 'specs', 'e2e', '__tests__', 'testing',
]);
const DOC_DIRS = new Set(['doc', 'docs', 'documentation']);
const DOC_LANGS = new Set(['markdown', 'rst', 'text']);

const SUMMARY_OPTION_KEYS = new Set(['structureIndex', 'configDir']);

function compareName(a, b) {
  // Code-unit order, not localeCompare: the tie-break must be identical on
  // every machine and locale.
  return a < b ? -1 : a > b ? 1 : 0;
}

function nonNegativeInt(value) {
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

function capText(text, max = MAX_GOAL_CHARS) {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 3)}...`;
}

function capName(name) {
  return capText(String(name), MAX_NAME_CHARS);
}

function assertSummaryOptions(options) {
  if (options === undefined || options === null) return {};
  if (typeof options !== 'object' || Array.isArray(options)) {
    throw err('INVALID_VALUE', 'summary options must be a closed object');
  }
  for (const key of Object.keys(options)) {
    if (!SUMMARY_OPTION_KEYS.has(key)) {
      throw err('INVALID_VALUE', `summary options contains unknown key '${key}'`);
    }
  }
  const structureIndex = options.structureIndex ?? null;
  if (structureIndex !== null
      && (typeof structureIndex !== 'object' || Array.isArray(structureIndex))) {
    throw err('INVALID_VALUE', 'structureIndex must be an object or null');
  }
  const configDir = options.configDir ?? null;
  if (configDir !== null
      && (typeof configDir !== 'string' || configDir.trim() === '')) {
    throw err('INVALID_VALUE', 'configDir must be a non-empty string or null');
  }
  return { structureIndex, configDir };
}

// ---------------------------------------------------------------------------
// Languages
// ---------------------------------------------------------------------------

// Aggregates from a stored structure index: {lang: {files, code, ...}}.
// Returns null when the index carries no metricized languages (stat-only or
// malformed), so the caller falls back to the bounded walk instead of
// reporting invented zero-LOC languages.
function languageEntriesFromIndex(index) {
  if (index === null || typeof index !== 'object'
      || index.statOnly === true) {
    return null;
  }
  const langs = index.languages;
  if (langs === null || typeof langs !== 'object' || Array.isArray(langs)) {
    return null;
  }
  const entries = [];
  for (const [name, agg] of Object.entries(langs)) {
    if (name === 'other' || name === '') continue;
    const files = nonNegativeInt(agg?.files);
    if (files <= 0) continue;
    entries.push({
      name: capName(name),
      files,
      loc: nonNegativeInt(agg?.code),
    });
  }
  return entries.length > 0 ? entries : null;
}

// Main language: greatest LOC; ties break by language name in code-unit
// order. Exactly one entry carries main:true when any language exists.
function canonicalLanguages(entries) {
  const sorted = [...entries].sort(
    (a, b) => b.loc - a.loc || compareName(a.name, b.name));
  return sorted.slice(0, MAX_LANGUAGES)
    .map((entry, i) => ({
      name: entry.name, files: entry.files, loc: entry.loc, main: i === 0,
    }));
}

function truncationFromIndex(index) {
  const codes = new Set(
    (Array.isArray(index?.warnings) ? index.warnings : [])
      .map((w) => (w && typeof w.code === 'string' ? w.code : null)));
  return {
    truncated: codes.has('SCAN_BUDGET') || index?.filesTruncated === true,
    partialDepth: codes.has('SCAN_DEPTH'),
  };
}

function summaryWarnings({ truncated, partialDepth }) {
  const warnings = [];
  if (truncated) {
    warnings.push({
      code: 'SCAN_TRUNCATED',
      message: 'project summary is partial: the bounded scan reached its '
        + 'entry budget',
    });
  }
  if (partialDepth) {
    warnings.push({
      code: 'SCAN_PARTIAL_DEPTH',
      message: 'project summary is partial: directories beyond the scan '
        + 'depth limit were omitted',
    });
  }
  return warnings;
}

// ---------------------------------------------------------------------------
// Goal / spec
// ---------------------------------------------------------------------------

function cleanStatement(text) {
  return text
    .replace(/\s+/g, ' ')
    .replace(/^[*_`>\s-]+/, '')
    .replace(/[*_`\s]+$/, '')
    .trim();
}

// First statement line of a document: the first non-empty line that is not a
// heading, fence, comment, badge or link-only line. A document with only a
// heading yields that heading text with confidence 'derived' (a title is a
// weaker goal signal than a sentence); no text at all yields null.
export function firstStatement(text) {
  if (typeof text !== 'string') return null;
  let heading = null;
  let inFence = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('```') || line.startsWith('~~~')) {
      inFence = !inFence;
      continue;
    }
    if (inFence || line === '') continue;
    if (line.startsWith('<!--')) continue;
    if (/^<[A-Za-z!/]/.test(line)) continue; // raw HTML wrapper line
    if (/^\[?!\[/.test(line)) continue; // badge / image-only line
    if (/^\[[^\]]+\]\([^)]+\)$/.test(line)) continue; // link-only line
    const headingMatch = /^#{1,6}\s+(.*)$/.exec(line);
    if (headingMatch) {
      if (heading === null) heading = cleanStatement(headingMatch[1]);
      continue;
    }
    const statement = cleanStatement(line);
    if (statement === '') continue;
    return { text: statement, confidence: 'declared' };
  }
  if (heading !== null && heading !== '') {
    return { text: heading, confidence: 'derived' };
  }
  return null;
}

function goalSourceRels(configDir) {
  const rels = [...GOAL_SOURCES];
  if (configDir !== null) {
    rels.push(configDir === '.' ? 'instructions.md'
      : `${configDir}/instructions.md`);
  }
  return rels;
}

// Bounded, allowlisted read: only the declared goal source names are ever
// opened, at most MAX_GOAL_BYTES each, never a symlink.
function readGoalSource(root, rel) {
  try {
    const st = lstatOrNull(resolveInside(root, rel, 'goal source'));
    if (!st || !st.isFile() || st.isSymbolicLink()) return null;
    const limited = readFileLimited(
      resolveInside(root, rel, 'goal source'), MAX_GOAL_BYTES);
    if (limited.exceeded) return null;
    return decodeUtf8Strict(limited.content, 'MALFORMED_JSON', rel);
  } catch {
    return null;
  }
}

export function detectGoal(projectRoot, { configDir = null } = {}) {
  const root = resolveProjectRoot(projectRoot);
  const ignored = loadGitignore(root);
  for (const rel of goalSourceRels(configDir)) {
    // G-01: a gitignored root goal source is ignored content, never
    // invented into projectSummary.goal. The harness-owned
    // <configDir>/instructions.md stays exempt on purpose.
    if (GOAL_SOURCES.includes(rel) && ignored.isIgnored(rel, false)) continue;
    const text = readGoalSource(root, rel);
    if (text === null) continue;
    const statement = firstStatement(text);
    if (statement === null) continue;
    return {
      text: capText(statement.text),
      source: rel,
      confidence: statement.confidence,
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Modules
// ---------------------------------------------------------------------------

function tallyLanguage(map, key, lang) {
  let entry = map.get(key);
  if (!entry) {
    entry = { total: 0, langs: new Map() };
    map.set(key, entry);
  }
  entry.total += 1;
  if (lang !== null) entry.langs.set(lang, (entry.langs.get(lang) ?? 0) + 1);
}

function dominantLanguage(counts) {
  let best = null;
  let bestCount = -1;
  for (const [name, n] of [...counts.entries()].sort(
    (a, b) => compareName(a[0], b[0]))) {
    if (n > bestCount) { best = name; bestCount = n; }
  }
  return best;
}

function roleOf(relPath, counts) {
  const segments = relPath.toLowerCase().split('/');
  if (segments.some((s) => TEST_DIRS.has(s))) return 'tests';
  if (segments.some((s) => DOC_DIRS.has(s))) return 'docs';
  const top = dominantLanguage(counts);
  if (top === null) return 'data';
  if (DOC_LANGS.has(top)) return 'docs';
  if (CODE_LANGS.has(top)) return 'code';
  return 'data';
}

function totalFiles(entry) {
  return entry.total;
}

function boundedModuleList(map, cap) {
  const paths = [...map.keys()].sort(compareName);
  const kept = paths.slice(0, cap).map((rel) => {
    const entry = map.get(rel);
    return {
      path: rel, files: totalFiles(entry), role: roleOf(rel, entry.langs),
    };
  });
  return { kept, omitted: paths.length - kept.length };
}

function buildModules(index) {
  const rows = Array.isArray(index?.files) ? index.files : [];
  const areas = new Map();
  const sections = new Map();
  for (const row of rows) {
    if (!Array.isArray(row) || typeof row[0] !== 'string') continue;
    const rel = row[0];
    const lang = typeof row[1] === 'string' && row[1] !== '-' ? row[1] : null;
    const segments = rel.split('/');
    if (segments.length < 2) continue;
    tallyLanguage(areas, segments[0], lang);
    if (segments.length >= 3) {
      tallyLanguage(sections, `${segments[0]}/${segments[1]}`, lang);
    }
  }
  const areaList = boundedModuleList(areas, MAX_AREAS);
  const sectionList = boundedModuleList(sections, MAX_SECTIONS);
  const rowsTruncated = index?.filesTruncated === true
    || (rows.length === 0 && nonNegativeInt(index?.totals?.files) > 0);
  return {
    areas: areaList.kept,
    sections: sectionList.kept,
    areasOmitted: areaList.omitted,
    sectionsOmitted: sectionList.omitted,
    truncated: rowsTruncated,
  };
}

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

// Bounded summary builder. `structureIndex` (optional) is used when it carries
// real language metrics; `configDir` (optional) adds <configDir>/instructions.md
// to the declared goal sources. Never throws on missing/unreadable sources:
// absence is reported as null, never invented.
export function buildProjectSummary(projectRoot, options = {}) {
  const opts = assertSummaryOptions(options);
  const root = resolveProjectRoot(projectRoot);

  let index = opts.structureIndex;
  let entries = languageEntriesFromIndex(index);
  let languageSource = 'structure-index';
  if (entries === null) {
    const scan = validateDiscoveryScanPolicy(loadLimits().discoveryScan);
    index = scanStructure(root, {
      maxDepth: scan.maxDepth, maxEntries: scan.maxEntries,
    });
    languageSource = 'bounded-walk';
    entries = languageEntriesFromIndex(index) ?? [];
  }
  const languages = canonicalLanguages(entries);
  const { truncated, partialDepth } = truncationFromIndex(index);

  return {
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    goal: detectGoal(root, { configDir: opts.configDir }),
    languages,
    mainLanguage: languages.length > 0 ? languages[0].name : null,
    languageSource,
    modules: buildModules(index),
    truncated,
    partialDepth,
    warnings: summaryWarnings({ truncated, partialDepth }),
  };
}

// Stored structure index for a resolved config, or null: a missing, malformed
// or unreadable cache never blocks discovery (the bounded walk is the
// fallback) and this helper never throws.
export function structureIndexFor(projectRoot, config) {
  if (config === null || typeof config !== 'object') return null;
  try {
    return readStructureIndex({ projectRoot, config });
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Tolerant reader
// ---------------------------------------------------------------------------

function sanitizeGoal(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  if (typeof value.text !== 'string' || value.text.trim() === '') return null;
  if (typeof value.source !== 'string' || value.source.trim() === '') {
    return null;
  }
  if (!GOAL_CONFIDENCE.has(value.confidence)) return null;
  return {
    text: capText(value.text), source: capName(value.source),
    confidence: value.confidence,
  };
}

function sanitizeModules(value, truncatedHint) {
  const sanitizeList = (list) => {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const entry of list) {
      if (entry === null || typeof entry !== 'object'
          || Array.isArray(entry)) continue;
      if (typeof entry.path !== 'string' || entry.path.trim() === '') continue;
      out.push({
        path: capName(entry.path),
        files: nonNegativeInt(entry.files),
        role: ROLES.has(entry.role) ? entry.role : 'data',
      });
    }
    return out;
  };
  const modules = value !== null && typeof value === 'object'
    && !Array.isArray(value) ? value : {};
  return {
    areas: sanitizeList(modules.areas).slice(0, MAX_AREAS),
    sections: sanitizeList(modules.sections).slice(0, MAX_SECTIONS),
    areasOmitted: nonNegativeInt(modules.areasOmitted),
    sectionsOmitted: nonNegativeInt(modules.sectionsOmitted),
    truncated: modules.truncated === true || truncatedHint,
  };
}

function sanitizeWarnings(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const w of list) {
    if (out.length >= MAX_WARNINGS) break;
    if (w === null || typeof w !== 'object' || typeof w.code !== 'string') {
      continue;
    }
    out.push({ code: capName(w.code),
      message: capText(typeof w.message === 'string' ? w.message : '') });
  }
  return out;
}

// Tolerant reader for a persisted discovery document: returns the sanitized,
// bounded summary or null when the document is old (no projectSummary),
// malformed or of an unknown schema. Never throws.
export function readProjectSummary(doc) {
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    return null;
  }
  const raw = doc.projectSummary;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  if (raw.schemaVersion !== SUMMARY_SCHEMA_VERSION) return null;
  const entries = [];
  if (Array.isArray(raw.languages)) {
    for (const entry of raw.languages.slice(0, MAX_LANGUAGES)) {
      if (entry === null || typeof entry !== 'object'
          || Array.isArray(entry)) continue;
      if (typeof entry.name !== 'string' || entry.name.trim() === '') continue;
      entries.push({
        name: capName(entry.name),
        files: nonNegativeInt(entry.files),
        loc: nonNegativeInt(entry.loc),
      });
    }
  }
  const languages = canonicalLanguages(entries);
  const truncated = raw.truncated === true;
  return {
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    goal: sanitizeGoal(raw.goal),
    languages,
    mainLanguage: languages.length > 0 ? languages[0].name : null,
    languageSource: LANGUAGE_SOURCES.has(raw.languageSource)
      ? raw.languageSource : 'unknown',
    modules: sanitizeModules(raw.modules, truncated),
    truncated,
    partialDepth: raw.partialDepth === true,
    warnings: sanitizeWarnings(raw.warnings),
  };
}

// Human-readable one-block rendering shared by init/inspect/context so the
// same persisted summary is read the same way everywhere. Bounded: it only
// prints the already-bounded summary fields.
export function renderProjectSummary(summary) {
  if (summary === null || typeof summary !== 'object') return [];
  const lines = [];
  if (summary.goal) {
    lines.push(`goal (${summary.goal.confidence}, ${summary.goal.source}): `
      + summary.goal.text);
  } else {
    lines.push('goal: not detected (no declared source with text)');
  }
  const langs = Array.isArray(summary.languages) ? summary.languages : [];
  if (langs.length === 0) {
    lines.push('languages: none detected');
  } else {
    lines.push(`main language: ${summary.mainLanguage} `
      + `(source: ${summary.languageSource})`);
    lines.push('languages: ' + langs
      .map((l) => `${l.name} ${l.files}f/${l.loc}loc${l.main ? '*' : ''}`)
      .join(', '));
  }
  const modules = summary.modules ?? {};
  const areas = Array.isArray(modules.areas) ? modules.areas : [];
  const sections = Array.isArray(modules.sections) ? modules.sections : [];
  if (areas.length > 0) {
    lines.push('areas: ' + areas
      .map((a) => `${a.path} (${a.role}, ${a.files})`).join(', '));
  }
  if (sections.length > 0) {
    const shown = sections.slice(0, 12);
    lines.push('sections: ' + shown
      .map((s) => `${s.path} (${s.role}, ${s.files})`).join(', ')
      + (sections.length > shown.length
        ? `, +${sections.length - shown.length} more` : ''));
  }
  if (summary.truncated) lines.push('note: summary truncated by scan limits');
  if (summary.partialDepth) lines.push('note: summary depth-limited');
  return lines;
}
