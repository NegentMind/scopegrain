// SPDX-License-Identifier: Apache-2.0
// Compact OpenCode skills/prompts discovery index (spike/skills-discovery).
//
// OpenCode indexes the project `.opencode/skills` projection into its own
// system-prompt skill guidance, but that root can be a curated subset of the
// workspace catalog (for example 44 projected skills vs 316 catalog skills)
// and the catalog also carries prompts that have no native OpenCode surface.
// A model that only sees the native list cannot know the rest exists, and
// dumping every catalog description into context is out of budget (hundreds
// of entries, tens of kilobytes). This module renders a bounded, metadata-only
// index - ids plus the real Scopegrain search/load surfaces, never
// descriptions - computed once when the project-local OpenCode plugin is
// rendered. The plugin injects it only when SCOPEGRAIN_SKILLS_INDEX opts in.
//
// Sources, in order:
//   1. the workspace catalog (`<configDir>/catalog.json`, what the project
//      actually mounted; metadata-only, no resource hashing);
//   2. the installation catalog (`resources/manifest.json`) as fallback when
//      the project catalog is absent yet (first init/activation) or invalid;
//   3. the search hint alone when neither catalog can be read.
// The render never throws for a missing/unreadable catalog: the plugin then
// embeds the bounded fallback and the bootstrap/gate keep working unchanged.
import path from 'node:path';
import { loadCatalog } from '../core/catalog.mjs';
import { err } from '../core/errors.mjs';
import { SKILL_CATEGORIES } from '../core/skills-manifest.mjs';

export const OPENCODE_SKILLS_INDEX_MARKER = '[SCOPEGRAIN_SKILLS_INDEX_V1]';
export const OPENCODE_SKILLS_INDEX_ENV = 'SCOPEGRAIN_SKILLS_INDEX';
// Hard UTF-8 byte ceiling for the rendered index text; the same documented
// bytes/4 estimator used by context packets bounds the token estimate.
export const OPENCODE_SKILLS_INDEX_MAX_BYTES = 1600;
export const OPENCODE_SKILLS_INDEX_MIN_BYTES = 512;
export const OPENCODE_SKILLS_INDEX_MAX_TOKENS =
  OPENCODE_SKILLS_INDEX_MAX_BYTES / 4;
export const OPENCODE_SKILLS_INDEX_MAX_ID_CHARS = 64;

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const MAX_COUNTER = 99999;

const HEADER_LINE = `${OPENCODE_SKILLS_INDEX_MARKER} Skills/prompts discovery: `
  + 'search or load on demand; do not scan .opencode/skills.';
const SEARCH_LINE = 'Code Mode (tools.scopegrain.*): '
  + 'scopegrain_resource_search({kind:"skill",query:"<topic>"}) -> '
  + 'scopegrain_catalog_get({kind:"skill",id}); local roots: '
  + 'scopegrain_skills_search({query,category}). CLI: '
  + 'scopegrain resource search skill --project . --query <topic>.';
const LOAD_LINE = 'Load: scopegrain_catalog_get({kind:"skill",id}) or read '
  + '.scopegrain/skills/<id>/SKILL.md (projected bridge: '
  + '.opencode/skills/scopegrain-<id>/SKILL.md).';
const CATEGORY_LINE = `Categories: ${SKILL_CATEGORIES.join(', ')}`;

// Opt-in only: unset/off/0/false/disabled keep the index out of the model
// request, preserving the bootstrap-only prompt byte-for-byte.
export function isOpenCodeSkillsIndexEnabled(env = process.env) {
  if (!env || typeof env !== 'object') return false;
  const raw = String(env[OPENCODE_SKILLS_INDEX_ENV] ?? '')
    .trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'on' || raw === 'yes';
}

function safeId(value) {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  if (id === '' || id.length > OPENCODE_SKILLS_INDEX_MAX_ID_CHARS) {
    return null;
  }
  return SAFE_ID_RE.test(id) ? id : null;
}

function isCoreTier(tier) {
  return tier === undefined || tier === null || tier === 'core';
}

function splitIds(entries, kind) {
  const core = [];
  const other = [];
  const all = [];
  const seen = new Set();
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || typeof entry !== 'object' || entry.kind !== kind) continue;
    const id = safeId(entry.id);
    if (id === null) continue;
    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    all.push(id);
    if (isCoreTier(entry.tier)) core.push(id);
    else other.push(id);
  }
  // Core (or untiered) entries are the compact curated list; when a project
  // mounted only non-core tiers, listing those beats listing nothing.
  const listed = core.length > 0 ? core : other;
  return { all, listed };
}

function counter(value) {
  return value > MAX_COUNTER ? MAX_COUNTER : value;
}

function bytesOf(text) {
  return Buffer.byteLength(text, 'utf8');
}

function listLine(label, kept, omitted) {
  if (kept.length === 0) return null;
  const suffix = omitted > 0 ? ` (+${counter(omitted)} more)` : '';
  return `${label}: ${kept.join(', ')}${suffix}`;
}

function composeIndex({ skills, prompts, omittedSkills, omittedPrompts }, {
  includeCategories = true, includeLoad = true,
} = {}) {
  const lines = [HEADER_LINE, SEARCH_LINE];
  if (includeLoad) lines.push(LOAD_LINE);
  if (includeCategories) lines.push(CATEGORY_LINE);
  const skillLine = listLine('Core skills', skills, omittedSkills);
  if (skillLine !== null) lines.push(skillLine);
  const promptLine = listLine('Prompts', prompts, omittedPrompts);
  if (promptLine !== null) lines.push(promptLine);
  return lines.join('\n');
}

/**
 * Deterministically render the compact discovery index from catalog entries.
 * Descriptions, paths and bodies are never read into the output: only ids,
 * the fixed taxonomy names and the real Scopegrain search/load tool names.
 * Entries beyond the byte budget are dropped from the tail and counted.
 * @param {{ entries?: any[], maxBytes?: number }} [options]
 */
export function renderOpenCodeSkillsIndex({
  entries = [], maxBytes = OPENCODE_SKILLS_INDEX_MAX_BYTES,
} = {}) {
  if (!Number.isSafeInteger(maxBytes)
      || maxBytes < OPENCODE_SKILLS_INDEX_MIN_BYTES
      || maxBytes > OPENCODE_SKILLS_INDEX_MAX_BYTES) {
    throw err('INVALID_ARGS',
      `maxBytes must be an integer in [${OPENCODE_SKILLS_INDEX_MIN_BYTES},`
      + `${OPENCODE_SKILLS_INDEX_MAX_BYTES}]`);
  }
  const skillSet = splitIds(entries, 'skill');
  const promptSet = splitIds(entries, 'prompt');
  const skills = skillSet.listed.slice();
  const prompts = promptSet.listed.slice();
  const totalSkills = skillSet.all.length;
  const totalPrompts = promptSet.all.length;
  // Entries never present in the candidate shortlist (for example advanced
  // skills beyond the core list) plus tail entries dropped for the budget.
  const baseOmittedSkills = totalSkills - skills.length;
  const baseOmittedPrompts = totalPrompts - prompts.length;
  const build = (includeCategories = true, includeLoad = true) =>
    composeIndex({
      skills, prompts,
      omittedSkills: baseOmittedSkills + (skillSet.listed.length - skills.length),
      omittedPrompts: baseOmittedPrompts
        + (promptSet.listed.length - prompts.length),
    }, { includeCategories, includeLoad });
  let includeCategories = true;
  let includeLoad = true;
  let text = build(includeCategories, includeLoad);
  // Drop tail ids until the budget holds; prompts go before core skills so
  // the primary skill discovery list survives longest.
  while (bytesOf(text) > maxBytes && prompts.length > 0) {
    prompts.pop();
    text = build(includeCategories, includeLoad);
  }
  while (bytesOf(text) > maxBytes && skills.length > 0) {
    skills.pop();
    text = build(includeCategories, includeLoad);
  }
  if (bytesOf(text) > maxBytes) {
    includeCategories = false;
    text = build(includeCategories, includeLoad);
  }
  if (bytesOf(text) > maxBytes) {
    includeLoad = false;
    text = build(includeCategories, includeLoad);
  }
  // The fixed header/search lines are the floor; keep the return bounded even
  // if a caller passes a budget below that floor.
  if (bytesOf(text) > maxBytes) {
    text = text.slice(0, maxBytes);
  }
  const omittedSkills = baseOmittedSkills + (skillSet.listed.length - skills.length);
  const omittedPrompts = baseOmittedPrompts
    + (promptSet.listed.length - prompts.length);
  const bytes = bytesOf(text);
  return {
    marker: OPENCODE_SKILLS_INDEX_MARKER,
    text,
    bytes,
    estimatedTokens: Math.ceil(bytes / 4),
    maxBytes,
    truncated: omittedSkills > 0 || omittedPrompts > 0,
    included: { skills, prompts },
    omitted: {
      skills: counter(omittedSkills),
      prompts: counter(omittedPrompts),
    },
    counts: { skills: totalSkills, prompts: totalPrompts },
  };
}

function workspaceConfigDir(projectRoot, configRel) {
  const root = path.resolve(projectRoot);
  const configAbs = path.resolve(root, configRel);
  const dir = path.dirname(configAbs);
  const inside = dir === root
    || dir.startsWith(root + path.sep);
  return inside ? dir : null;
}

/**
 * Load only the metadata needed for the index (kind/id/tier). Tries the
 * workspace catalog first, then the installation catalog; unreadable or
 * malformed catalogs degrade to the next source instead of throwing.
 * @param {{ projectRoot: string, configRel?: string, installRoot: string }} options
 */
export function loadOpenCodeSkillsIndexEntries({
  projectRoot, configRel = '.scopegrain/config.json', installRoot,
}) {
  const shape = (catalog) => (Array.isArray(catalog?.entries)
    ? catalog.entries.map((e) => ({
      kind: e.kind, id: e.id, tier: e.tier,
    })) : []);
  try {
    const configDir = workspaceConfigDir(projectRoot, configRel);
    if (configDir !== null) {
      const catalog = loadCatalog({
        installRoot: configDir,
        manifestRel: 'catalog.json',
        verifyResources: false,
        snapshot: true,
        containmentRoot: path.resolve(projectRoot),
      });
      return { source: 'workspace', entries: shape(catalog) };
    }
  } catch {
    // Workspace catalog absent (fresh init) or unreadable: fall back below.
  }
  try {
    const catalog = loadCatalog({
      installRoot, verifyResources: false,
    });
    return { source: 'install', entries: shape(catalog) };
  } catch {
    return { source: 'none', entries: [] };
  }
}

/**
 * Render the index for a project at plugin-render time. Never throws for a
 * missing catalog: the fallback is the bounded search-hint-only index.
 * @param {{ projectRoot: string, configRel?: string, installRoot: string,
 *   maxBytes?: number }} options
 */
export function renderOpenCodeSkillsIndexForProject({
  projectRoot, configRel = '.scopegrain/config.json', installRoot,
  maxBytes = OPENCODE_SKILLS_INDEX_MAX_BYTES,
}) {
  const { source, entries } = loadOpenCodeSkillsIndexEntries({
    projectRoot, configRel, installRoot,
  });
  return {
    source,
    ...renderOpenCodeSkillsIndex({ entries, maxBytes }),
  };
}
