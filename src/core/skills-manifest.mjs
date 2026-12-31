// SPDX-License-Identifier: Apache-2.0
// Multi-root skills manifest: read-only discovery of SKILL.md skills from
// project host roots, user-global host roots and explicitly declared roots.
// The manifest is derived data, never an execution surface: no skill file is
// executed or imported, no model is called, no support file is read, and the
// only write path is the derived index under <paths.state> (explicit --apply).
//
// Precedence:
//   builtin project roots (900..) > declared project roots (default 800)
//   > declared user roots (default 600) > builtin global roots (500..)
// Explicit `priority` values override the defaults; ties keep the stable
// source rank and file order. The first valid skill for an id wins; every
// later entry with the same id stays visible with status "shadowed".
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { err } from './errors.mjs';
import {
  decodeUtf8Strict, lstatOrNull, readDirBounded, readFileLimited,
  renameSyncWithRetry,
} from './fsx.mjs';
import {
  assertOperationalWritable, configRel, isInside, portableKey,
  resolveInside, resolveOperationalForContext, toCanonicalRelative,
} from './paths.mjs';
import { loadLimits } from './policy.mjs';
import {
  canonicalHomeToken, isHostHomeToken, resolveHostHome,
} from '../hosts/home.mjs';

export const SKILL_CATEGORIES = Object.freeze([
  'architecture', 'backend', 'code-quality', 'data', 'design', 'devops',
  'documentation', 'frontend', 'general', 'integration', 'memory', 'planning',
  'product', 'research', 'security', 'testing', 'workflow',
]);
const CATEGORY_SET = new Set(SKILL_CATEGORIES);
export const SKILL_SCOPES = Object.freeze(['project', 'global', 'custom']);
const SCOPE_SET = new Set(SKILL_SCOPES);

export const DEFAULT_PROJECT_SKILL_ROOTS = Object.freeze([
  Object.freeze({ id: 'project-opencode', path: '.opencode/skills' }),
  Object.freeze({ id: 'project-agents', path: '.agents/skills' }),
  Object.freeze({ id: 'project-github', path: '.github/skills' }),
  Object.freeze({ id: 'project-claude', path: '.claude/skills' }),
  Object.freeze({ id: 'project-devin', path: '.devin/skills' }),
  Object.freeze({ id: 'project-cursor', path: '.cursor/skills' }),
  Object.freeze({ id: 'project-cline', path: '.cline/skills' }),
  Object.freeze({ id: 'project-roo', path: '.roo/skills' }),
  Object.freeze({ id: 'project-kilo', path: '.kilo/skills' }),
  Object.freeze({ id: 'project-gemini', path: '.gemini/skills' }),
  Object.freeze({ id: 'project-windsurf', path: '.windsurf/skills' }),
  Object.freeze({ id: 'project-agent', path: '.agent/skills' }),
]);

export const DEFAULT_GLOBAL_SKILL_ROOTS = Object.freeze([
  Object.freeze({ id: 'global-opencode', path: '~/.config/opencode/skills' }),
  Object.freeze({ id: 'global-agents', path: '~/.agents/skills' }),
  Object.freeze({ id: 'global-claude', path: '~/.claude/skills' }),
  Object.freeze({ id: 'global-codex', path: '~/.codex/skills' }),
  Object.freeze({ id: 'global-hermes', path: '~/.hermes/skills' }),
]);

// Built-in project/global roots are selected from the configured hosts
// (config.hosts) instead of always scanning every known host directory
// (H-08). Hosts omitted fall back to OpenCode only. Explicit roots declared
// in skills-roots.json remain the escape hatch for any additional path.
export const HOST_PROJECT_SKILL_ROOT_IDS = Object.freeze({
  opencode: Object.freeze(['project-opencode']),
  claude: Object.freeze(['project-claude']),
  codex: Object.freeze(['project-agents']),
  devin: Object.freeze(['project-devin']),
  antigravity: Object.freeze(['project-agents']),
  copilot: Object.freeze(['project-agents']),
  cursor: Object.freeze(['project-cursor']),
  cline: Object.freeze(['project-cline']),
  roo: Object.freeze(['project-roo']),
  kilo: Object.freeze(['project-kilo']),
  'gemini-cli': Object.freeze(['project-gemini']),
  windsurf: Object.freeze(['project-windsurf']),
  generic: Object.freeze(['project-agent']),
});
export const HOST_GLOBAL_SKILL_ROOT_IDS = Object.freeze({
  opencode: Object.freeze(['global-opencode']),
  claude: Object.freeze(['global-claude']),
  codex: Object.freeze(['global-codex', 'global-agents']),
  antigravity: Object.freeze(['global-agents']),
  copilot: Object.freeze(['global-agents']),
  generic: Object.freeze(['global-agents']),
  hermes: Object.freeze(['global-hermes']),
});
export const DEFAULT_SKILL_HOSTS = Object.freeze(['opencode']);

function normalizedHosts(hosts) {
  if (hosts === undefined || hosts === null) return [...DEFAULT_SKILL_HOSTS];
  if (!Array.isArray(hosts)) return [...DEFAULT_SKILL_HOSTS];
  return hosts.filter((h) => typeof h === 'string' && h !== '');
}

function selectedBuiltinRoots(roots, hostMap, hosts, fallback) {
  const wanted = new Set();
  for (const host of normalizedHosts(hosts)) {
    for (const id of hostMap[host] ?? []) wanted.add(id);
  }
  if (wanted.size === 0) return [];
  const out = [];
  for (const root of roots) {
    if (wanted.has(root.id)) out.push(root);
  }
  return out.length > 0 ? out : fallback(roots);
}

export function builtinProjectSkillRoots(hosts) {
  return selectedBuiltinRoots(
    DEFAULT_PROJECT_SKILL_ROOTS, HOST_PROJECT_SKILL_ROOT_IDS, hosts,
    () => []);
}

export function builtinGlobalSkillRoots(hosts) {
  return selectedBuiltinRoots(
    DEFAULT_GLOBAL_SKILL_ROOTS, HOST_GLOBAL_SKILL_ROOT_IDS, hosts,
    () => []);
}

const ROOT_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SKILL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const ROOTS_FILE = 'skills-roots.json';
const SKILLS_INDEX_FILE = 'skills-index.json';
const ROOT_FILE_KEYS = new Set(['schemaVersion', 'roots', 'overrides']);
const ROOT_KEYS = new Set([
  'id', 'path', 'scope', 'enabled', 'priority', 'label',
]);
const OVERRIDE_KEYS = new Set(['categories', 'tags', 'triggers']);
const FRONTMATTER_MAX_CHARS = 64 * 1024;
const MAX_ROOTS = 64;
const MAX_OVERRIDES = 1024;
const MAX_LIST_ITEMS = 32;
const MAX_TAG_CHARS = 64;
const MAX_TRIGGER_CHARS = 128;
const MAX_DESCRIPTION_CHARS = 2000;
const MAX_TEXT_CHARS = 300;
const MAX_ROOT_WARNINGS = 32;
const MAX_INDEX_BYTES = 8 * 1024 * 1024;
const MAX_QUERY_CHARS = 300;
const DEFAULT_LIST_LIMIT = 100;
const DEFAULT_SEARCH_LIMIT = 50;
const MAX_LIMIT = 500;

// Deterministic lexical rules for the fixed taxonomy. No model participates:
// the score is the number of distinct keyword phrases matched in skill
// metadata (id, name, description, tags, triggers). Ties keep taxonomy order.
const CATEGORY_KEYWORDS = Object.freeze({
  architecture: Object.freeze([
    'architecture', 'architect', 'boundary', 'boundaries', 'module',
    'modules', 'coupling', 'interface', 'adr', 'refactor', 'refactoring',
    'dependency', 'dependencies', 'design-system', 'pattern',
  ]),
  backend: Object.freeze([
    'backend', 'server', 'api', 'endpoint', 'http', 'graphql', 'rest',
    'middleware', 'service', 'database-server', 'node', 'express',
    'fastapi', 'django', 'spring', 'rust', 'golang', 'python',
  ]),
  'code-quality': Object.freeze([
    'review', 'quality', 'lint', 'simplify', 'simplification', 'dedup',
    'complexity', 'code-review', 'correctness', 'cleanup', 'audit',
  ]),
  data: Object.freeze([
    'database', 'sql', 'postgres', 'postgresql', 'sqlite', 'schema',
    'migration', 'migrations', 'data', 'analytics', 'csv', 'dataframe',
    'etl', 'query', 'indexing', 'storage',
  ]),
  design: Object.freeze([
    'design', 'ui', 'ux', 'visual', 'palette', 'typography', 'layout',
    'wireframe', 'figma', 'brand', 'css', 'animation', 'motion',
    'accessibility', 'responsive',
  ]),
  devops: Object.freeze([
    'devops', 'ci', 'cd', 'docker', 'kubernetes', 'deploy', 'deployment',
    'release', 'pipeline', 'github-actions', 'terraform', 'infra',
    'infrastructure', 'container', 'observability',
  ]),
  documentation: Object.freeze([
    'docs', 'documentation', 'readme', 'adr', 'writing', 'prose', 'guide',
    'tutorial', 'changelog', 'release-notes', 'technical-writing',
    'humanizer', 'copywriting',
  ]),
  frontend: Object.freeze([
    'frontend', 'front-end', 'react', 'vue', 'svelte', 'angular', 'nextjs',
    'next.js', 'component', 'components', 'browser', 'dom', 'tailwind',
    'vite', 'html', 'javascript', 'typescript', 'web', 'page', 'screen',
  ]),
  general: Object.freeze([]),
  integration: Object.freeze([
    'mcp', 'integration', 'sdk', 'adapter', 'webhook', 'connector',
    'plugin', 'host', 'third-party', 'api-client', 'boundary',
  ]),
  memory: Object.freeze([
    'memory', 'recall', 'persist', 'persistent', 'knowledge', 'graph',
    'rag', 'embedding', 'retrieval', 'vantadb', 'namespace', 'remember',
    'notes', 'session', 'context',
  ]),
  planning: Object.freeze([
    'plan', 'planning', 'backlog', 'task', 'tasks', 'roadmap',
    'prioritization', 'specification', 'spec', 'estimate', 'milestone',
    'pipeline', 'batch', 'orchestration', 'coordinate',
  ]),
  product: Object.freeze([
    'product', 'prd', 'requirements', 'user-story', 'stakeholder',
    'marketing', 'pricing', 'positioning', 'market', 'growth', 'seo',
    'copy', 'campaign',
  ]),
  research: Object.freeze([
    'research', 'investigate', 'investigation', 'search', 'evidence',
    'evaluate', 'evaluation', 'compare', 'benchmark', 'literature',
    'web-search', 'source', 'discovery',
  ]),
  security: Object.freeze([
    'security', 'auth', 'authentication', 'authorization', 'secret',
    'secrets', 'credential', 'credentials', 'vulnerability', 'owasp',
    'xss', 'csrf', 'injection', 'encryption', 'permission', 'permissions',
    'sandbox', 'harden', 'hardening',
  ]),
  testing: Object.freeze([
    'test', 'tests', 'testing', 'tdd', 'qa', 'e2e', 'unit-test',
    'integration-test', 'playwright', 'vitest', 'jest', 'pytest',
    'coverage', 'regression', 'verification', 'verify',
  ]),
  workflow: Object.freeze([
    'git', 'commit', 'branch', 'merge', 'workflow', 'lifecycle', 'session',
    'handoff', 'hooks', 'automation', 'contract', 'gate', 'harness',
    'release', 'deployment', 'progress', 'tracking',
  ]),
});

function rootsError(message) {
  return err('SKILLS_ROOTS_MALFORMED', message);
}

function indexError(message) {
  return err('SKILLS_INDEX_MALFORMED', message);
}

function sha256Hex(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function byCodePoint(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeText(value) {
  return String(value ?? '').toLowerCase().normalize('NFD')
    .replace(/\p{M}/gu, '');
}

function textTokens(value) {
  return normalizeText(value).split(/[^a-z0-9]+/).filter((t) => t !== '');
}

function normalizePhrase(value) {
  return textTokens(value).join(' ');
}

function normalizeListMetadata(values, { maxItems, maxChars, lower = true }) {
  const out = [];
  if (!Array.isArray(values)) return out;
  for (const raw of values) {
    if (typeof raw !== 'string') continue;
    let value = raw.trim().replace(/\s+/gu, ' ');
    if (lower) value = value.toLowerCase();
    if (value === '' || value.length > maxChars) continue;
    if (!out.includes(value) && out.length < maxItems) out.push(value);
  }
  return out;
}

function boundedWarnings(list, warning) {
  if (list.length < MAX_ROOT_WARNINGS && !list.includes(warning)) {
    list.push(warning);
  }
}

function realOrNull(abs) {
  try { return fs.realpathSync(abs); } catch { return null; }
}

function homeTokenDisplay(value) {
  return isHostHomeToken(value) ? canonicalHomeToken(value) : value;
}

function externalDisplayPath(value) {
  if (isHostHomeToken(value)) return canonicalHomeToken(value);
  const resolved = path.resolve(value);
  return resolved.split(path.sep).join('/');
}

function expandExternalPath(value, homeDir) {
  if (isHostHomeToken(value)) {
    const token = canonicalHomeToken(value);
    if (token === '~') return homeDir;
    return path.join(homeDir, ...token.slice(2).split('/'));
  }
  return path.resolve(value);
}

// Resolves the user-level roots file beside the user config
// (~/.config/scopegrain/skills-roots.json, XDG_CONFIG_HOME, or the
// SCOPEGRAIN_USER_CONFIG sibling). SCOPEGRAIN_USER_CONFIG=off/none disables
// both the user config and the user roots file.
export function resolveUserSkillsRootsPath(env = process.env) {
  if (Object.prototype.hasOwnProperty.call(env, 'SCOPEGRAIN_USER_CONFIG')) {
    const raw = String(env.SCOPEGRAIN_USER_CONFIG ?? '').trim();
    if (raw === '' || raw.toLowerCase() === 'none') {
      return { path: null, source: 'disabled' };
    }
    return {
      path: path.join(path.dirname(path.resolve(raw)), ROOTS_FILE),
      source: 'env',
    };
  }
  const xdg = env.XDG_CONFIG_HOME && String(env.XDG_CONFIG_HOME).trim();
  if (xdg) {
    return {
      path: path.join(path.resolve(xdg), 'scopegrain', ROOTS_FILE),
      source: 'xdg',
    };
  }
  return {
    path: path.join(resolveHostHome(env), '.config', 'scopegrain', ROOTS_FILE),
    source: 'default',
  };
}

function readRootsJson(abs, label) {
  const st = lstatOrNull(abs);
  if (!st) return { exists: false, value: null };
  if (st.isSymbolicLink() || !st.isFile()) {
    throw rootsError(`${label} must be a regular non-symlink file`);
  }
  const limits = loadLimits();
  let limited;
  try {
    limited = readFileLimited(abs, limits.maxDocumentBytes);
  } catch (error) {
    throw rootsError(`cannot read ${label}: ${error?.code ?? 'READ_FAILED'}`);
  }
  if (limited.exceeded) {
    throw rootsError(`${label} exceeds ${limits.maxDocumentBytes} bytes`);
  }
  const text = decodeUtf8Strict(limited.content, 'SKILLS_ROOTS_MALFORMED', label);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw rootsError(`${label} is not valid JSON`);
  }
  return { exists: true, value: parsed };
}

function validateRootListString(value, label) {
  if (!Array.isArray(value)) {
    throw rootsError(`${label} must be an array`);
  }
  if (value.length === 0 || value.length > MAX_LIST_ITEMS) {
    throw rootsError(`${label} must contain 1..${MAX_LIST_ITEMS} entries`);
  }
  const out = [];
  for (const raw of value) {
    if (typeof raw !== 'string') {
      throw rootsError(`${label} entries must be strings`);
    }
    const normalized = raw.trim().replace(/\s+/gu, ' ').toLowerCase();
    if (normalized === '') {
      throw rootsError(`${label} entries must be non-empty`);
    }
    if (normalized.length > MAX_TRIGGER_CHARS) {
      throw rootsError(`${label} entry exceeds ${MAX_TRIGGER_CHARS} characters`);
    }
    if (out.includes(normalized)) {
      throw rootsError(`${label} contains duplicate '${normalized}'`);
    }
    out.push(normalized);
  }
  return out;
}

function validateOverrides(value, label) {
  if (value === undefined) return {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw rootsError(`${label} must be an object`);
  }
  const entries = Object.entries(value);
  if (entries.length > MAX_OVERRIDES) {
    throw rootsError(`${label} exceeds ${MAX_OVERRIDES} entries`);
  }
  const out = {};
  for (const [skillId, raw] of entries) {
    if (!SKILL_ID_RE.test(skillId)) {
      throw rootsError(`${label} key '${skillId}' is not a valid skill id`);
    }
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw rootsError(`${label}.${skillId} must be an object`);
    }
    for (const key of Object.keys(raw)) {
      if (!OVERRIDE_KEYS.has(key)) {
        throw rootsError(`${label}.${skillId} has unknown key '${key}'`);
      }
    }
    const item = {};
    if (raw.categories !== undefined) {
      const categories = validateRootListString(
        raw.categories, `${label}.${skillId}.categories`);
      for (const category of categories) {
        if (!CATEGORY_SET.has(category)) {
          throw rootsError(
            `${label}.${skillId}.categories has unknown category '${category}'`);
        }
      }
      item.categories = categories;
    }
    if (raw.tags !== undefined) {
      const tags = validateRootListString(raw.tags, `${label}.${skillId}.tags`);
      if (tags.some((tag) => tag.length > MAX_TAG_CHARS)) {
        throw rootsError(
          `${label}.${skillId}.tags entries exceed ${MAX_TAG_CHARS} characters`);
      }
      item.tags = tags;
    }
    if (raw.triggers !== undefined) {
      item.triggers = validateRootListString(
        raw.triggers, `${label}.${skillId}.triggers`);
    }
    out[skillId] = item;
  }
  return out;
}

function validateRootsDocument(doc, label, { fileScope }) {
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    throw rootsError(`${label} must be a JSON object`);
  }
  for (const key of Object.keys(doc)) {
    if (!ROOT_FILE_KEYS.has(key)) {
      throw rootsError(`${label} contains unknown key '${key}'`);
    }
  }
  if (doc.schemaVersion !== 1) {
    throw rootsError(`${label}.schemaVersion must be 1`);
  }
  const rawRoots = doc.roots === undefined ? [] : doc.roots;
  if (!Array.isArray(rawRoots)) {
    throw rootsError(`${label}.roots must be an array`);
  }
  if (rawRoots.length > MAX_ROOTS) {
    throw rootsError(`${label}.roots exceeds ${MAX_ROOTS} entries`);
  }
  const roots = [];
  const rootIds = new Set();
  for (let index = 0; index < rawRoots.length; index += 1) {
    const raw = rawRoots[index];
    const where = `${label}.roots[${index}]`;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw rootsError(`${where} must be an object`);
    }
    for (const key of Object.keys(raw)) {
      if (!ROOT_KEYS.has(key)) {
        throw rootsError(`${where} has unknown key '${key}'`);
      }
    }
    if (typeof raw.path !== 'string' || raw.path.trim() === ''
        || raw.path.length > 1024) {
      throw rootsError(`${where}.path must be a non-empty string up to 1024 characters`);
    }
    if ([...raw.path].some((ch) => ch.charCodeAt(0) < 0x20)) {
      throw rootsError(`${where}.path contains a control character`);
    }
    const rawPath = raw.path.trim();
    const external = isHostHomeToken(rawPath) || path.isAbsolute(rawPath);
    let scope = raw.scope;
    if (scope === undefined) {
      if (fileScope === 'project') scope = external ? 'custom' : 'project';
      else scope = 'global';
    }
    if (typeof scope !== 'string' || !SCOPE_SET.has(scope)) {
      throw rootsError(
        `${where}.scope must be one of: ${SKILL_SCOPES.join(', ')}`);
    }
    if (external && scope === 'project') {
      throw rootsError(
        `${where}.scope 'project' requires a project-relative path`);
    }
    if (!external && scope !== 'project') {
      throw rootsError(
        `${where}.scope '${scope}' requires an absolute or ~/ path`);
    }
    if (!external && fileScope !== 'project') {
      throw rootsError(
        `${where}.path must be absolute or ~/... in the user roots file`);
    }
    let id = raw.id;
    if (id !== undefined) {
      if (typeof id !== 'string' || !ROOT_ID_RE.test(id)) {
        throw rootsError(
          `${where}.id must match ${ROOT_ID_RE}`);
      }
    } else {
      id = `declared-${fileScope}-${index + 1}`;
    }
    if (rootIds.has(id)) {
      throw rootsError(`${where}.id duplicates '${id}'`);
    }
    rootIds.add(id);
    if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') {
      throw rootsError(`${where}.enabled must be boolean`);
    }
    let priority;
    if (raw.priority !== undefined) {
      if (!Number.isInteger(raw.priority)
          || raw.priority < 0 || raw.priority > 1000) {
        throw rootsError(`${where}.priority must be an integer in [0,1000]`);
      }
      priority = raw.priority;
    } else {
      priority = fileScope === 'project' ? 800 : 600;
    }
    let labelValue = null;
    if (raw.label !== undefined) {
      if (typeof raw.label !== 'string' || raw.label.trim() === ''
          || raw.label.length > 128) {
        throw rootsError(`${where}.label must be a non-empty string up to 128 characters`);
      }
      labelValue = raw.label.trim();
    }
    let pathValue;
    if (external) {
      pathValue = externalDisplayPath(rawPath);
    } else {
      try {
        pathValue = toCanonicalRelative(rawPath, `${where}.path`);
      } catch (error) {
        throw rootsError(`${where}.path is invalid: ${error?.message ?? 'invalid path'}`);
      }
    }
    roots.push({
      id, path: pathValue, rawPath, external, scope,
      enabled: raw.enabled === undefined ? true : raw.enabled,
      priority, label: labelValue, fileScope,
    });
  }
  return {
    roots,
    overrides: validateOverrides(
      doc.overrides, `${label}.overrides`),
  };
}

function loadRootsFiles(ctx, env) {
  const projectRel = configRel(ctx, ROOTS_FILE);
  const projectAbs = resolveInside(ctx.projectRoot, projectRel,
    'skills roots config');
  const projectFile = readRootsJson(projectAbs, projectRel);
  const projectDoc = projectFile.exists
    ? validateRootsDocument(projectFile.value, projectRel, { fileScope: 'project' })
    : { roots: [], overrides: {} };

  const userPath = resolveUserSkillsRootsPath(env);
  let userFile = { exists: false, value: null };
  let userLabel = userPath.path === null ? null
    : (userPath.source === 'env' ? 'user skills-roots.json' : '~/.config/scopegrain/skills-roots.json');
  if (userPath.path !== null) {
    userFile = readRootsJson(userPath.path, userLabel);
  }
  const userDoc = userFile.exists
    ? validateRootsDocument(userFile.value, userLabel, { fileScope: 'global' })
    : { roots: [], overrides: {} };

  return {
    projectRel,
    projectAbs,
    projectExists: projectFile.exists,
    projectDoc,
    userPath,
    userLabel,
    userExists: userFile.exists,
    userDoc,
  };
}

function mergeOverrides(userOverrides, projectOverrides) {
  const merged = new Map();
  for (const [id, value] of Object.entries(userOverrides)) {
    merged.set(id, { ...value });
  }
  for (const [id, value] of Object.entries(projectOverrides)) {
    merged.set(id, { ...(merged.get(id) ?? {}), ...value });
  }
  return merged;
}

// ---------------------------------------------------------------------------
// Minimal YAML frontmatter subset: flat keys, quoted/plain scalars, folded
// (`>`/`>-`) and literal (`|`/`|-`) blocks, flow lists and dash lists. It is
// deliberately bounded and fails closed only on a malformed present fence:
// unknown keys are ignored as data, never interpreted.
// ---------------------------------------------------------------------------

function unquoteScalar(raw) {
  const value = raw.trim();
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try {
      const parsed = JSON.parse(value);
      if (typeof parsed === 'string') return parsed;
    } catch { /* fall through to raw without quotes */ }
    return value.slice(1, -1);
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/gu, "'");
  }
  return value;
}

function parseFlowList(raw) {
  let inner = raw.trim();
  if (inner.startsWith('[') && inner.endsWith(']')) {
    inner = inner.slice(1, -1);
  }
  const items = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote !== null) {
      current += ch;
      if (ch === quote && inner[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ',') {
      items.push(unquoteScalar(current));
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim() !== '' || inner.trim() === '') {
    items.push(unquoteScalar(current));
  }
  return items.map((item) => item.trim()).filter((item) => item !== '');
}

function trimBlankLines(lines) {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === '') start += 1;
  while (end > start && lines[end - 1].trim() === '') end -= 1;
  return lines.slice(start, end);
}

function parseBlockScalar(indicator, lines) {
  const trimmed = trimBlankLines(lines);
  const nonblank = trimmed.filter((line) => line.trim() !== '');
  const indent = nonblank.length === 0 ? 0 : Math.min(
    ...nonblank.map((line) => (/^\s*/u.exec(line)?.[0].length ?? 0)));
  const content = trimmed.map((line) => line.slice(Math.min(indent, line.length)));
  if (indicator.startsWith('>')) {
    return content.map((line) => line.trim()).filter((line) => line !== '')
      .join(' ');
  }
  return content.join('\n').trim();
}

function parseFrontmatterBlock(block) {
  const lines = block.split('\n');
  const entries = new Map();
  const known = new Set([
    'name', 'description', 'license', 'version', 'compatibility', 'language',
    'category', 'categories', 'tags', 'triggers',
  ]);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '' || line.trimStart().startsWith('#')) {
      i += 1;
      continue;
    }
    if (/^\s/u.test(line)) {
      throw new Error(`malformed frontmatter line '${line.trim().slice(0, 60)}'`);
    }
    const match = /^([A-Za-z][A-Za-z0-9_-]*)\s*:(.*)$/u.exec(line);
    if (!match) {
      throw new Error(`malformed frontmatter line '${line.trim().slice(0, 60)}'`);
    }
    const key = match[1];
    const first = match[2].trim();
    const cont = [];
    let j = i + 1;
    while (j < lines.length) {
      const next = lines[j];
      if (next.trim() === '') {
        cont.push('');
        j += 1;
        continue;
      }
      if (/^\s/u.test(next)) {
        cont.push(next);
        j += 1;
        continue;
      }
      break;
    }
    i = j;
    if (!known.has(key)) continue;
    if (entries.has(key)) {
      throw new Error(`duplicate frontmatter key '${key}'`);
    }
    entries.set(key, { first, cont });
  }
  return entries;
}

function parseFrontmatter(rawText) {
  const normalized = String(rawText).replace(/^\uFEFF/u, '')
    .replace(/\r\n/gu, '\n').replace(/\r/gu, '\n');
  if (normalized !== '---' && !normalized.startsWith('---\n')) {
    return { ok: true, frontmatter: null, body: normalized, error: null };
  }
  let pos = 4;
  let close = -1;
  let scanned = 0;
  while (pos <= normalized.length) {
    const nl = normalized.indexOf('\n', pos);
    const lineEnd = nl === -1 ? normalized.length : nl;
    const line = normalized.slice(pos, lineEnd);
    scanned += line.length + 1;
    if (scanned > FRONTMATTER_MAX_CHARS) {
      return {
        ok: false, frontmatter: null, body: '',
        error: `frontmatter exceeds ${FRONTMATTER_MAX_CHARS} characters`,
      };
    }
    if (line === '---') {
      close = pos;
      break;
    }
    if (nl === -1) break;
    pos = nl + 1;
  }
  if (close === -1) {
    return {
      ok: false, frontmatter: null, body: '',
      error: 'frontmatter fence does not close',
    };
  }
  const block = close === 4 ? '' : normalized.slice(4, close - 1);
  let bodyStart = close + 3;
  if (normalized[bodyStart] === '\n') bodyStart += 1;
  const body = normalized.slice(bodyStart);
  let entries;
  try {
    entries = parseFrontmatterBlock(block);
  } catch (error) {
    return {
      ok: false, frontmatter: null, body: '',
      error: error.message,
    };
  }
  return { ok: true, entries, body, error: null };
}

function parseScalarEntry(entry) {
  if (entry === undefined) return undefined;
  if (/^[>|][+-]?$/u.test(entry.first)) {
    return parseBlockScalar(entry.first, entry.cont);
  }
  if (entry.first === '') {
    const joined = trimBlankLines(entry.cont)
      .map((line) => line.trim()).filter((line) => line !== '').join(' ');
    return unquoteScalar(joined);
  }
  const cont = trimBlankLines(entry.cont)
    .map((line) => line.trim()).filter((line) => line !== '');
  if (cont.length === 0) return unquoteScalar(entry.first);
  return unquoteScalar([entry.first, ...cont].join(' '));
}

function parseListEntry(entry) {
  if (entry === undefined) return undefined;
  let items = [];
  if (entry.first !== '' && !/^[>|][+-]?$/u.test(entry.first)) {
    if (entry.first.startsWith('[')) {
      items = parseFlowList(entry.first);
    } else {
      items = entry.first.split(',').map(unquoteScalar)
        .map((item) => item.trim()).filter((item) => item !== '');
    }
  } else {
    const lines = trimBlankLines(entry.cont);
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed === '') continue;
      if (/^-\s+/u.test(trimmed)) {
        items.push(unquoteScalar(trimmed.replace(/^-\s+/u, '')));
      } else if (/^-$/u.test(trimmed)) {
        items.push('');
      } else if (items.length > 0) {
        items[items.length - 1] = `${items[items.length - 1]} ${unquoteScalar(trimmed)}`;
      } else if (entry.first === '') {
        items.push(unquoteScalar(trimmed));
      }
    }
  }
  return items.map((item) => item.trim()).filter((item) => item !== '');
}

function fallbackDescription(body, id) {
  const lines = String(body ?? '').split('\n');
  const candidates = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (line === '' || line.startsWith('<!--')) continue;
    const heading = /^#{1,6}\s+(.+)$/u.exec(line);
    if (heading) {
      const text = heading[1].trim();
      if (text !== '' && normalizeText(text) !== normalizeText(id)) return text.slice(0, MAX_TEXT_CHARS);
      continue;
    }
    if (/^```/u.test(line)) break;
    candidates.push(line.replace(/^[-*+]\s+/u, ''));
    if (candidates.length >= 2) break;
  }
  return candidates.join(' ').slice(0, MAX_TEXT_CHARS);
}

function resolveCategoryDetails({ id, name, description, tags, triggers, frontmatterCategories, overrides }) {
  const warnings = [];
  const declared = [];
  for (const raw of frontmatterCategories) {
    const category = raw.trim().toLowerCase();
    if (category === '') continue;
    if (!CATEGORY_SET.has(category)) {
      warnings.push(`unknown-category:${category.slice(0, 40)}`);
      continue;
    }
    if (!declared.includes(category)) declared.push(category);
  }
  if (declared.length > 0) {
    return {
      details: declared.map((category) => ({
        id: category, source: 'frontmatter', confidence: 1,
      })),
      warnings,
    };
  }
  if (Array.isArray(overrides?.categories) && overrides.categories.length > 0) {
    const details = overrides.categories.map((category) => ({
      id: category, source: 'override', confidence: 1,
    }));
    return { details, warnings };
  }
  const text = ` ${normalizePhrase([
    id, name, description, tags.join(' '), triggers.join(' '),
  ].join(' '))} `;
  const scores = [];
  for (let index = 0; index < SKILL_CATEGORIES.length; index += 1) {
    const category = SKILL_CATEGORIES[index];
    if (category === 'general') continue;
    let score = 0;
    for (const keyword of CATEGORY_KEYWORDS[category]) {
      const normalized = normalizePhrase(keyword);
      if (normalized !== '' && text.includes(` ${normalized} `)) score += 1;
    }
    if (score > 0) scores.push({ id: category, score, index });
  }
  scores.sort((a, b) => b.score - a.score || a.index - b.index);
  if (scores.length === 0) {
    return {
      details: [{ id: 'general', source: 'inferred', confidence: 0.2 }],
      warnings,
    };
  }
  const details = scores.slice(0, 3).map(({ id: categoryId, score }) => ({
    id: categoryId,
    source: 'inferred',
    confidence: Number(Math.min(0.9, 0.5 + 0.1 * score).toFixed(2)),
  }));
  return { details, warnings };
}

function metadataFromText(id, text, overrides) {
  const fm = parseFrontmatter(text);
  if (!fm.ok) {
    return { ok: false, error: fm.error };
  }
  const warnings = [];
  if (fm.frontmatter === null) warnings.push('missing-frontmatter');
  const entries = fm.entries ?? new Map();
  const fmName = parseScalarEntry(entries.get('name'));
  const fmDescription = parseScalarEntry(entries.get('description'));
  const fmTags = parseListEntry(entries.get('tags'));
  const fmTriggers = parseListEntry(entries.get('triggers'));
  const fmCategory = parseListEntry(entries.get('category'));
  const fmCategories = parseListEntry(entries.get('categories'));
  const declaredCategories = [...(fmCategory ?? []), ...(fmCategories ?? [])];

  let name = typeof fmName === 'string' ? fmName.trim() : '';
  if (name === '') name = id;
  if (name.length > 200) {
    name = name.slice(0, 200);
    warnings.push('name-truncated');
  }
  if (fmName !== undefined && normalizeText(fmName.trim()) !== normalizeText(id)) {
    warnings.push('name-differs-from-directory');
  }
  let description = typeof fmDescription === 'string' ? fmDescription.trim() : '';
  if (description === '') {
    description = fallbackDescription(fm.body, id);
  } else {
    description = description.replace(/\s+/gu, ' ').trim();
  }
  if (description === '') warnings.push('missing-description');
  if (description.length > MAX_DESCRIPTION_CHARS) {
    description = description.slice(0, MAX_DESCRIPTION_CHARS);
    warnings.push('description-truncated');
  }

  const frontmatterTags = normalizeListMetadata(
    fmTags ?? [], { maxItems: MAX_LIST_ITEMS, maxChars: MAX_TAG_CHARS });
  const frontmatterTriggers = normalizeListMetadata(
    fmTriggers ?? [], { maxItems: MAX_LIST_ITEMS, maxChars: MAX_TRIGGER_CHARS });
  const tags = frontmatterTags.length > 0
    ? frontmatterTags
    : normalizeListMetadata(
      overrides?.tags ?? [], { maxItems: MAX_LIST_ITEMS, maxChars: MAX_TAG_CHARS });
  const triggers = frontmatterTriggers.length > 0
    ? frontmatterTriggers
    : normalizeListMetadata(
      overrides?.triggers ?? [],
      { maxItems: MAX_LIST_ITEMS, maxChars: MAX_TRIGGER_CHARS });

  const categories = resolveCategoryDetails({
    id, name, description, tags, triggers,
    frontmatterCategories: declaredCategories,
    overrides,
  });
  warnings.push(...categories.warnings);
  const optionalString = (key, max = 128) => {
    const value = parseScalarEntry(entries.get(key));
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed.slice(0, max);
  };
  return {
    ok: true,
    entry: {
      id, name, description,
      categories: categories.details.map((detail) => detail.id),
      categoryDetails: categories.details,
      tags, triggers,
      language: optionalString('language'),
      license: optionalString('license'),
      version: optionalString('version'),
      compatibility: optionalString('compatibility'),
      warnings,
    },
  };
}

// ---------------------------------------------------------------------------
// Root scanning
// ---------------------------------------------------------------------------

function rootDescriptor({
  id, path: displayPath, scope, origin, source, label = null,
  enabled = true, priority, rank, seq, resolve,
}) {
  return {
    id, path: displayPath, scope, origin, source, label, enabled, priority,
    rank, seq, resolve,
  };
}

function descriptorBase(descriptor) {
  return {
    id: descriptor.id,
    path: descriptor.path,
    scope: descriptor.scope,
    origin: descriptor.origin,
    source: descriptor.source,
    label: descriptor.label,
    enabled: descriptor.enabled,
    priority: descriptor.priority,
    status: descriptor.enabled ? 'ok' : 'disabled',
    reason: null,
    duplicateOf: null,
    skills: 0,
    warnings: [],
  };
}

function sortDescriptors(descriptors) {
  return descriptors.slice().sort((a, b) => (
    b.priority - a.priority || a.rank - b.rank || a.seq - b.seq));
}

// Lexical project path for a declared/builtin project root: symlinks are
// allowed only because scanRoot resolves the real path and rejects anything
// outside the real project root (and never follows links while scanning).
function projectRootPath(projectRoot, rel) {
  const rootAbs = path.resolve(projectRoot);
  const abs = path.resolve(rootAbs, ...rel.split('/'));
  if (!isInside(rootAbs, abs)) {
    throw err('OUTSIDE_ROOT', `skills root escapes the project root: ${rel}`);
  }
  return abs;
}

function buildDescriptors(ctx, loaded, env, hosts) {
  const homeDir = resolveHostHome(env);
  const descriptors = [];
  let seq = 0;
  const projectRoots = builtinProjectSkillRoots(hosts);
  for (let i = 0; i < projectRoots.length; i += 1) {
    const root = projectRoots[i];
    const baseIndex = DEFAULT_PROJECT_SKILL_ROOTS.findIndex(
      (item) => item.id === root.id);
    const rank = baseIndex === -1 ? i : baseIndex;
    descriptors.push(rootDescriptor({
      id: root.id, path: root.path, scope: 'project', origin: 'project',
      source: 'builtin', priority: 900 - rank, rank: 0, seq: seq++,
      resolve: () => ({ abs: projectRootPath(ctx.projectRoot, root.path) }),
    }));
  }
  for (const item of loaded.projectDoc.roots) {
    descriptors.push(rootDescriptor({
      id: item.id, path: item.path, scope: item.scope,
      origin: item.scope === 'project' ? 'project'
        : item.scope === 'global' ? 'global' : 'custom',
      source: 'declared', label: item.label, enabled: item.enabled,
      priority: item.priority, rank: 1, seq: seq++,
      resolve: () => {
        if (!item.external) {
          return { abs: projectRootPath(ctx.projectRoot, item.path) };
        }
        return { abs: expandExternalPath(item.rawPath, homeDir) };
      },
    }));
  }
  for (const item of loaded.userDoc.roots) {
    descriptors.push(rootDescriptor({
      id: item.id, path: item.path, scope: item.scope,
      origin: item.scope === 'global' ? 'global' : 'custom',
      source: 'declared', label: item.label, enabled: item.enabled,
      priority: item.priority, rank: 2, seq: seq++,
      resolve: () => ({ abs: expandExternalPath(item.rawPath, homeDir) }),
    }));
  }
  const globalRoots = builtinGlobalSkillRoots(hosts);
  for (let i = 0; i < globalRoots.length; i += 1) {
    const root = globalRoots[i];
    const baseIndex = DEFAULT_GLOBAL_SKILL_ROOTS.findIndex(
      (item) => item.id === root.id);
    const rank = baseIndex === -1 ? i : baseIndex;
    descriptors.push(rootDescriptor({
      id: root.id, path: homeTokenDisplay(root.path), scope: 'global',
      origin: 'global', source: 'builtin', priority: 500 - rank, rank: 3,
      seq: seq++,
      resolve: () => ({ abs: expandExternalPath(root.path, homeDir) }),
    }));
  }
  return sortDescriptors(descriptors);
}

function resolveRootPaths(descriptor) {
  try {
    const resolved = descriptor.resolve();
    return { abs: resolved.abs, error: null };
  } catch (error) {
    return { abs: null, error };
  }
}

function readSkillEntry({
  root, id, fileReal, lstat, limits, overrides,
}) {
  const relPath = `${id}/SKILL.md`;
  let raw;
  let limited;
  try {
    limited = readFileLimited(fileReal, limits.maxDocumentBytes);
  } catch {
    return {
      id, name: id, description: '', categories: [], categoryDetails: [],
      tags: [], triggers: [], language: null, license: null, version: null,
      compatibility: null, path: relPath, rootId: root.id, scope: root.scope,
      origin: root.origin, status: 'invalid', sha256: null,
      size: lstat?.size ?? null, mtimeMs: lstat ? Math.trunc(lstat.mtimeMs) : null,
      warnings: [], issues: ['read-failed'],
    };
  }
  if (limited.exceeded) {
    return {
      id, name: id, description: '', categories: [], categoryDetails: [],
      tags: [], triggers: [], language: null, license: null, version: null,
      compatibility: null, path: relPath, rootId: root.id, scope: root.scope,
      origin: root.origin, status: 'invalid', sha256: null,
      size: limited.size, mtimeMs: lstat ? Math.trunc(lstat.mtimeMs) : null,
      warnings: [], issues: ['document-too-large'],
    };
  }
  raw = limited.content;
  const sha256 = sha256Hex(raw);
  const issueBase = {
    id, name: id, description: '', categories: [], categoryDetails: [],
    tags: [], triggers: [], language: null, license: null, version: null,
    compatibility: null, path: relPath, rootId: root.id, scope: root.scope,
    origin: root.origin, status: 'invalid', sha256,
    size: raw.length, mtimeMs: lstat ? Math.trunc(lstat.mtimeMs) : null,
    warnings: [], issues: [],
  };
  let text;
  try {
    text = decodeUtf8Strict(raw, 'SKILLS_INVALID_UTF8', relPath);
  } catch {
    return { ...issueBase, issues: ['invalid-utf8'] };
  }
  const parsed = metadataFromText(id, text, overrides.get(id) ?? null);
  if (!parsed.ok) {
    return { ...issueBase, issues: [`malformed-frontmatter:${parsed.error}`.slice(0, 160)] };
  }
  return {
    id,
    ...parsed.entry,
    path: relPath,
    rootId: root.id,
    scope: root.scope,
    origin: root.origin,
    status: 'ok',
    sha256,
    size: raw.length,
    mtimeMs: lstat ? Math.trunc(lstat.mtimeMs) : null,
    issues: [],
  };
}

function scanRoot(descriptor, root, ctx, limits, overrides, remaining, homeDir) {
  if (!root.enabled) return [];
  const resolved = resolveRootPaths(descriptor);
  if (resolved.error !== null) {
    root.status = 'rejected';
    root.reason = String(resolved.error.code ?? 'ROOT_REJECTED').toLowerCase();
    return [];
  }
  const abs = resolved.abs;
  const lstat = lstatOrNull(abs);
  if (!lstat) {
    root.status = 'missing';
    return [];
  }
  let rootReal;
  try {
    rootReal = fs.realpathSync(abs);
  } catch {
    root.status = 'rejected';
    root.reason = 'realpath-failed';
    return [];
  }
  const stat = fs.statSync(rootReal);
  if (!stat.isDirectory()) {
    root.status = 'not-directory';
    return [];
  }
  const homeReal = realOrNull(homeDir);
  if (path.parse(rootReal).root === rootReal
      || (homeReal !== null && portableKey(rootReal) === portableKey(homeReal))) {
    root.status = 'rejected';
    root.reason = 'root-too-broad';
    return [];
  }
  if (root.scope === 'project') {
    const projectReal = realOrNull(ctx.projectRoot);
    if (projectReal === null || !isInside(projectReal, rootReal)) {
      root.status = 'rejected';
      root.reason = 'root-escapes-project';
      return [];
    }
    if (portableKey(projectReal) === portableKey(rootReal)) {
      root.status = 'rejected';
      root.reason = 'root-too-broad';
      return [];
    }
  }

  let listing;
  try {
    listing = readDirBounded(rootReal, limits.discoveryScan.maxEntries);
  } catch {
    root.status = 'rejected';
    root.reason = 'unreadable';
    return [];
  }
  if (listing.truncated) boundedWarnings(root.warnings, 'directory-truncated');
  const entries = [];
  const names = listing.entries.map((entry) => entry.name).sort(byCodePoint);
  const byName = new Map(listing.entries.map((entry) => [entry.name, entry]));
  for (const name of names) {
    if (remaining.left <= 0) {
      boundedWarnings(root.warnings, 'skill-limit-reached');
      break;
    }
    const dirent = byName.get(name);
    if (!SKILL_ID_RE.test(name)) {
      if (dirent.isDirectory() || dirent.isSymbolicLink()) {
        boundedWarnings(root.warnings, `invalid-skill-id:${name.slice(0, 60)}`);
      }
      continue;
    }
    if (!dirent.isDirectory() && !dirent.isSymbolicLink()) continue;
    const childAbs = path.join(rootReal, name);
    let childLstat;
    try {
      childLstat = lstatOrNull(childAbs);
    } catch {
      boundedWarnings(root.warnings, `unreadable-entry:${name}`);
      continue;
    }
    if (!childLstat) continue;
    let childReal = childAbs;
    if (childLstat.isSymbolicLink()) {
      childReal = realOrNull(childAbs);
      if (childReal === null || !isInside(rootReal, childReal)) {
        boundedWarnings(root.warnings, `entry-escapes-root:${name}`);
        continue;
      }
    }
    let childStat;
    try {
      childStat = fs.statSync(childReal);
    } catch {
      boundedWarnings(root.warnings, `unreadable-entry:${name}`);
      continue;
    }
    if (!childStat.isDirectory()) continue;
    const skillFile = path.join(childReal, 'SKILL.md');
    let fileLstat;
    try {
      fileLstat = lstatOrNull(skillFile);
    } catch {
      boundedWarnings(root.warnings, `unreadable-entry:${name}`);
      continue;
    }
    if (!fileLstat) continue;
    let fileReal = skillFile;
    let lstatForEntry = fileLstat;
    if (fileLstat.isSymbolicLink()) {
      fileReal = realOrNull(skillFile);
      if (fileReal === null || !isInside(rootReal, fileReal)) {
        boundedWarnings(root.warnings, `entry-escapes-root:${name}`);
        continue;
      }
      try {
        const targetStat = fs.statSync(fileReal);
        if (!targetStat.isFile()) {
          boundedWarnings(root.warnings, `skill-not-file:${name}`);
          continue;
        }
        lstatForEntry = targetStat;
      } catch {
        boundedWarnings(root.warnings, `unreadable-entry:${name}`);
        continue;
      }
    } else if (!fileLstat.isFile()) {
      entries.push({
        id: name, name, description: '', categories: [], categoryDetails: [],
        tags: [], triggers: [], language: null, license: null, version: null,
        compatibility: null, path: `${name}/SKILL.md`, rootId: root.id,
        scope: root.scope, origin: root.origin, status: 'invalid',
        sha256: null, size: null, mtimeMs: null, warnings: [],
        issues: ['skill-not-file'],
      });
      remaining.left -= 1;
      continue;
    }
    entries.push(readSkillEntry({
      root, id: name, fileReal, lstat: lstatForEntry,
      limits, overrides,
    }));
    remaining.left -= 1;
  }
  return entries;
}

function computeCategories(entries) {
  const counts = new Map(SKILL_CATEGORIES.map((category) => [category, 0]));
  for (const entry of entries) {
    if (entry.status !== 'ok') continue;
    for (const category of entry.categories) {
      if (counts.has(category)) counts.set(category, counts.get(category) + 1);
    }
  }
  return SKILL_CATEGORIES.map((id) => ({ id, count: counts.get(id) ?? 0 }));
}

function computeCounts(roots, entries) {
  const counted = { ok: 0, shadowed: 0, invalid: 0 };
  for (const entry of entries) counted[entry.status] += 1;
  return {
    roots: roots.length,
    enabledRoots: roots.filter((root) => root.enabled).length,
    scannedRoots: roots.filter((root) => root.status === 'ok').length,
    rootsWithSkills: roots.filter((root) => root.skills > 0).length,
    skills: entries.length,
    ok: counted.ok,
    shadowed: counted.shadowed,
    invalid: counted.invalid,
  };
}

function resolveShadows(entries, roots) {
  const winner = new Map();
  // Entries are assigned in root precedence order; the same-id winner uses
  // the root priority/order rather than the final display order.
  const rootOrder = new Map(roots.map((root, index) => [root.id, index]));
  const sorted = entries.slice().sort((a, b) => {
    const orderA = rootOrder.get(a.rootId) ?? Number.MAX_SAFE_INTEGER;
    const orderB = rootOrder.get(b.rootId) ?? Number.MAX_SAFE_INTEGER;
    return orderA - orderB || byCodePoint(a.id, b.id);
  });
  for (const entry of sorted) {
    if (entry.status !== 'ok') continue;
    const current = winner.get(entry.id);
    if (current === undefined) {
      winner.set(entry.id, entry);
      continue;
    }
    entry.status = 'shadowed';
    entry.shadowedBy = {
      id: current.id, rootId: current.rootId, path: current.path,
    };
  }
  const shadows = [];
  for (const entry of sorted) {
    if (entry.status !== 'shadowed') continue;
    shadows.push({
      id: entry.id,
      rootId: entry.rootId,
      path: entry.path,
      winner: entry.shadowedBy,
    });
  }
  shadows.sort((a, b) => byCodePoint(a.id, b.id)
    || byCodePoint(a.rootId, b.rootId));
  return shadows;
}

function finalizeManifest(roots, entries, shadows, warnings) {
  const categories = computeCategories(entries);
  const counts = computeCounts(roots, entries);
  const sortedEntries = entries.slice().sort((a, b) => {
    const statusRank = { ok: 0, shadowed: 1, invalid: 2 };
    const rootOrder = new Map(roots.map((root, index) => [root.id, index]));
    return byCodePoint(a.id, b.id)
      || statusRank[a.status] - statusRank[b.status]
      || (rootOrder.get(a.rootId) ?? 0) - (rootOrder.get(b.rootId) ?? 0)
      || byCodePoint(a.path, b.path);
  });
  for (const entry of sortedEntries) {
    if (entry.status === 'ok' && entry.shadowedBy === undefined) {
      // Keep the ordinary entry shape free of an explicit undefined field.
      delete entry.shadowedBy;
    }
  }
  const base = {
    schemaVersion: 1,
    generator: 'scopegrain-skills-manifest/1',
    roots: roots.map((root) => ({ ...root, warnings: [...root.warnings] })),
    categories,
    counts,
    shadows,
    entries: sortedEntries,
    warnings: [...warnings],
  };
  const fingerprint = sha256Hex(Buffer.from(JSON.stringify(base), 'utf8'));
  return { ...base, fingerprint };
}

// P-05 performance contract: the live manifest is a pure function of the
// root configuration, the tree layout and each SKILL.md's stat tuple. The
// root signature captures exactly those inputs (listing names/types + file
// size/mtime/ctime, never file bodies), so list/search/show/build can reuse a
// persisted or in-process manifest when nothing moved, and fall back to the
// full scan whenever any input changed. Exotic trees (symlinks inside a root,
// unreadable entries) return null so the cache is never consulted and the
// original fail-closed scan decides.
const MANIFEST_CACHE_MAX = 8;
const manifestCache = new Map();

function skillFileProbe(fileAbs) {
  let st;
  try { st = lstatOrNull(fileAbs); } catch { return null; }
  if (!st) return 'absent';
  if (st.isSymbolicLink()) return null;
  if (!st.isFile()) return st.isDirectory() ? 'dir' : 'other';
  return `${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
}

function computeSkillsRootSignature({
  ctx, loaded, descriptors, limits, homeDir,
}) {
  try {
    const resolvedHome = realOrNull(homeDir);
    const parts = [
      'v1',
      `project:${loaded.projectExists ? '1' : '0'}:${JSON.stringify(loaded.projectDoc)}`,
      `user:${loaded.userExists ? '1' : '0'}:${JSON.stringify(loaded.userDoc)}`,
      `limits:${limits.maxDocumentBytes}:${limits.discoveryScan.maxEntries}`,
    ];
    for (const descriptor of sortDescriptors(descriptors)) {
      const head = [
        descriptor.id, descriptor.path, descriptor.scope, descriptor.origin,
        descriptor.source, descriptor.enabled ? '1' : '0',
        String(descriptor.priority), String(descriptor.rank),
        String(descriptor.seq),
      ].join('|');
      if (!descriptor.enabled) {
        parts.push(`root:${head}|disabled`);
        continue;
      }
      const resolved = resolveRootPaths(descriptor);
      if (resolved.error !== null) {
        parts.push(`root:${head}|rejected:`
          + `${String(resolved.error.code ?? 'ROOT_REJECTED').toLowerCase()}`);
        continue;
      }
      const abs = resolved.abs;
      let rootStat;
      try { rootStat = lstatOrNull(abs); } catch { return null; }
      if (!rootStat) {
        parts.push(`root:${head}|missing`);
        continue;
      }
      let rootReal;
      try { rootReal = fs.realpathSync(abs); } catch {
        parts.push(`root:${head}|rejected:realpath-failed`);
        continue;
      }
      let stat;
      try { stat = fs.statSync(rootReal); } catch { return null; }
      if (!stat.isDirectory()) {
        parts.push(`root:${head}|not-directory`);
        continue;
      }
      if (path.parse(rootReal).root === rootReal
          || (resolvedHome !== null
            && portableKey(rootReal) === portableKey(resolvedHome))) {
        parts.push(`root:${head}|rejected:root-too-broad`);
        continue;
      }
      if (descriptor.scope === 'project') {
        const projectReal = realOrNull(ctx.projectRoot);
        if (projectReal === null || !isInside(projectReal, rootReal)) {
          parts.push(`root:${head}|rejected:root-escapes-project`);
          continue;
        }
        if (portableKey(projectReal) === portableKey(rootReal)) {
          parts.push(`root:${head}|rejected:root-too-broad`);
          continue;
        }
      }
      let listing;
      try {
        listing = readDirBounded(rootReal, limits.discoveryScan.maxEntries);
      } catch {
        parts.push(`root:${head}|rejected:unreadable`);
        continue;
      }
      const tokens = [];
      const sorted = listing.entries.slice().sort(
        (a, b) => byCodePoint(a.name, b.name));
      for (const dirent of sorted) {
        if (dirent.isSymbolicLink()) return null;
        const name = dirent.name;
        const kind = dirent.isDirectory() ? 'd'
          : dirent.isFile() ? 'f' : 'o';
        if (!SKILL_ID_RE.test(name) || !dirent.isDirectory()) {
          tokens.push(`${kind}:${name}`);
          continue;
        }
        const probe = skillFileProbe(path.join(rootReal, name, 'SKILL.md'));
        if (probe === null) return null;
        tokens.push(`d:${name}:${probe}`);
      }
      parts.push(`root:${head}|ok:${rootReal}:`
        + `${listing.truncated ? 't' : 'n'}:${tokens.join(',')}`);
    }
    return sha256Hex(Buffer.from(parts.join('\n'), 'utf8'));
  } catch {
    return null;
  }
}

function manifestFromStoredIndex(doc) {
  if (doc === null || typeof doc.generator !== 'string'
      || !Array.isArray(doc.shadows) || !Array.isArray(doc.warnings)) {
    return null;
  }
  const base = {
    schemaVersion: doc.schemaVersion,
    generator: doc.generator,
    roots: doc.roots,
    categories: doc.categories,
    counts: doc.counts,
    shadows: doc.shadows,
    entries: doc.entries,
    warnings: doc.warnings,
  };
  const computed = sha256Hex(Buffer.from(JSON.stringify(base), 'utf8'));
  if (computed !== doc.fingerprint) return null;
  return { ...base, fingerprint: doc.fingerprint };
}

function cacheManifest(signature, manifest) {
  manifestCache.set(signature, structuredClone(manifest));
  if (manifestCache.size > MANIFEST_CACHE_MAX) {
    manifestCache.delete(manifestCache.keys().next().value);
  }
}

/**
 * @param {any} ctx
 * @param {{ env?: NodeJS.ProcessEnv, hosts?: string[] }} [options]
 */
function buildSkillsManifestDetailed(ctx, { env = process.env, hosts } = {}) {
  const limits = loadLimits();
  const loaded = loadRootsFiles(ctx, env);
  const homeDir = resolveHostHome(env);
  const effectiveHosts = hosts ?? ctx?.config?.hosts;
  const descriptors = buildDescriptors(ctx, loaded, env, effectiveHosts);
  const signature = computeSkillsRootSignature({
    ctx, loaded, descriptors, limits, homeDir,
  });
  if (signature !== null) {
    const cached = manifestCache.get(signature);
    if (cached !== undefined) {
      manifestCache.delete(signature);
      manifestCache.set(signature, cached);
      return { manifest: structuredClone(cached), signature };
    }
    let persisted = null;
    try { persisted = readSkillsIndex(ctx); } catch { persisted = null; }
    if (persisted !== null && persisted.rootSignature === signature) {
      const restored = manifestFromStoredIndex(persisted);
      if (restored !== null) {
        cacheManifest(signature, restored);
        return { manifest: restored, signature };
      }
    }
  }
  const overrides = mergeOverrides(
    loaded.userDoc.overrides, loaded.projectDoc.overrides);
  const roots = [];
  const entries = [];
  const warnings = [];
  const seenPaths = new Map();
  const remaining = { left: limits.discoveryScan.maxEntries };
  for (const descriptor of sortDescriptors(descriptors)) {
    const root = descriptorBase(descriptor);
    roots.push(root);
    let resolved;
    try {
      resolved = descriptor.resolve();
    } catch (error) {
      root.status = 'rejected';
      root.reason = String(error?.code ?? 'ROOT_REJECTED').toLowerCase();
      continue;
    }
    // Junction/symlink aliases of an already-scanned root (.agents/skills
    // pointing at .opencode/skills) are the same physical tree: dedupe by
    // realpath so their skills are not counted or shadowed twice (BUG-9).
    const identity = portableKey(realOrNull(resolved.abs) ?? resolved.abs);
    if (root.enabled) {
      if (seenPaths.has(identity)) {
        root.status = 'duplicate';
        root.duplicateOf = seenPaths.get(identity);
        continue;
      }
      seenPaths.set(identity, root.id);
    }
    const found = scanRoot(descriptor, root, ctx, limits, overrides, remaining, homeDir);
    entries.push(...found);
    if (remaining.left <= 0) {
      boundedWarnings(warnings, 'global-skill-limit-reached');
      break;
    }
  }
  // Counts per root must reflect shadowing assigned after every root is known.
  const shadows = resolveShadows(entries, roots);
  for (const root of roots) {
    root.skills = entries.filter((entry) => entry.rootId === root.id).length;
  }
  // root statuses that survived scanning stay 'ok'; entries of disabled or
  // missing roots are naturally empty.
  const manifest = finalizeManifest(roots, entries, shadows, warnings);
  if (signature !== null) cacheManifest(signature, manifest);
  return { manifest, signature };
}

// Builds the deterministic live manifest. Never writes and never executes.
export function buildSkillsManifest(ctx, options = {}) {
  return buildSkillsManifestDetailed(ctx, options).manifest;
}

// ---------------------------------------------------------------------------
// Derived index
// ---------------------------------------------------------------------------

export function skillsIndexRel(ctx) {
  return `${ctx.config.paths.state}/${SKILLS_INDEX_FILE}`;
}

function indexAbs(ctx) {
  const op = resolveOperationalForContext(ctx);
  return {
    op,
    rel: skillsIndexRel(ctx),
    abs: resolveInside(op.rootAbs, skillsIndexRel(ctx), 'skills index'),
  };
}

export function readSkillsIndex(ctx) {
  const { rel, abs } = indexAbs(ctx);
  const st = lstatOrNull(abs);
  if (!st) return null;
  if (st.isSymbolicLink() || !st.isFile()) {
    throw indexError(`${rel} is not a regular file`);
  }
  let limited;
  try {
    limited = readFileLimited(abs, MAX_INDEX_BYTES);
  } catch (error) {
    throw indexError(`cannot read ${rel}: ${error?.code ?? 'READ_FAILED'}`);
  }
  if (limited.exceeded) throw indexError(`${rel} exceeds ${MAX_INDEX_BYTES} bytes`);
  let doc;
  try {
    doc = JSON.parse(decodeUtf8Strict(limited.content,
      'SKILLS_INDEX_MALFORMED', rel));
  } catch (error) {
    if (error?.code === 'SKILLS_INDEX_MALFORMED') throw error;
    throw indexError(`${rel} is not valid JSON`);
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)
      || doc.schemaVersion !== 1
      || typeof doc.fingerprint !== 'string'
      || !/^[0-9a-f]{64}$/u.test(doc.fingerprint)
      || !Array.isArray(doc.entries) || !Array.isArray(doc.roots)
      || doc.counts === null || typeof doc.counts !== 'object'
      || Array.isArray(doc.counts)
      || (doc.rootSignature !== undefined
        && (typeof doc.rootSignature !== 'string'
          || !/^[0-9a-f]{64}$/u.test(doc.rootSignature)))) {
    throw indexError(`${rel} has invalid fields`);
  }
  return doc;
}

/**
 * @param {any} ctx
 * @param {any} manifest
 * @param {{ signature?: string | null }} [options]
 */
export function writeSkillsIndex(ctx, manifest, { signature } = {}) {
  const { op, rel, abs } = indexAbs(ctx);
  assertOperationalWritable(op, 'skills index');
  const existing = lstatOrNull(abs);
  if (existing && (existing.isSymbolicLink() || !existing.isFile())) {
    throw indexError(`${rel} exists and is not a regular file`);
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  // rootSignature is derived-cache metadata: the manifest fingerprint still
  // covers only the manifest body, and reuse requires both the exact
  // signature and a matching recomputed fingerprint.
  const stored = typeof signature === 'string'
    ? { ...manifest, rootSignature: signature } : manifest;
  const bytes = `${JSON.stringify(stored, null, 2)}\n`;
  const tmp = `${abs}.tmp-${crypto.randomBytes(8).toString('hex')}`;
  try {
    fs.writeFileSync(tmp, bytes, { flag: 'wx', encoding: 'utf8' });
    renameSyncWithRetry(tmp, abs);
  } finally {
    try { if (lstatOrNull(tmp)) fs.unlinkSync(tmp); } catch { /* noop */ }
  }
  return rel;
}

function manifestSummary(manifest) {
  return {
    schemaVersion: manifest.schemaVersion,
    generator: manifest.generator,
    fingerprint: manifest.fingerprint,
    counts: manifest.counts,
    categories: manifest.categories,
    roots: manifest.roots,
    shadows: manifest.shadows,
    warnings: manifest.warnings,
  };
}

function entryKey(entry) {
  return `${entry.rootId}\u0000${entry.id}`;
}

function driftBetween(stored, live) {
  const liveByKey = new Map(live.entries.map((entry) => [entryKey(entry), entry]));
  const storedByKey = new Map(stored.entries.map((entry) => [entryKey(entry), entry]));
  const added = [];
  const removed = [];
  const changed = [];
  const fields = [
    'sha256', 'status', 'name', 'description', 'categories',
    'categoryDetails', 'tags', 'triggers', 'shadowedBy', 'issues',
    'warnings',
  ];
  for (const [key, entry] of liveByKey) {
    const prior = storedByKey.get(key);
    if (prior === undefined) {
      added.push({ id: entry.id, root: entry.rootId, status: entry.status });
      continue;
    }
    const differing = fields.filter((field) => (
      JSON.stringify(prior[field] ?? null) !== JSON.stringify(entry[field] ?? null)));
    if (differing.length > 0) {
      changed.push({ id: entry.id, root: entry.rootId, fields: differing });
    }
  }
  for (const [key, entry] of storedByKey) {
    if (!liveByKey.has(key)) {
      removed.push({ id: entry.id, root: entry.rootId, status: entry.status });
    }
  }
  const rootFields = ['path', 'scope', 'source', 'enabled', 'priority', 'status'];
  const storedRoots = new Map((stored.roots ?? []).map((root) => [root.id, root]));
  const liveRoots = new Map((live.roots ?? []).map((root) => [root.id, root]));
  const rootsAdded = [];
  const rootsRemoved = [];
  const rootsChanged = [];
  for (const [id, root] of liveRoots) {
    const prior = storedRoots.get(id);
    if (prior === undefined) {
      rootsAdded.push(id);
      continue;
    }
    const differing = rootFields.filter((field) => (
      JSON.stringify(prior[field] ?? null) !== JSON.stringify(root[field] ?? null)));
    if (differing.length > 0) rootsChanged.push({ id, fields: differing });
  }
  for (const id of storedRoots.keys()) {
    if (!liveRoots.has(id)) rootsRemoved.push(id);
  }
  added.sort((a, b) => byCodePoint(a.id, b.id) || byCodePoint(a.root, b.root));
  removed.sort((a, b) => byCodePoint(a.id, b.id) || byCodePoint(a.root, b.root));
  changed.sort((a, b) => byCodePoint(a.id, b.id) || byCodePoint(a.root, b.root));
  rootsAdded.sort(byCodePoint);
  rootsRemoved.sort(byCodePoint);
  rootsChanged.sort((a, b) => byCodePoint(a.id, b.id));
  return { added, removed, changed, rootsAdded, rootsRemoved, rootsChanged };
}

/**
 * @param {any} ctx
 * @param {{ apply?: boolean, env?: NodeJS.ProcessEnv, hosts?: string[] }} [options]
 */
export function refreshSkillsIndex(ctx,
  { apply = false, env = process.env, hosts } = {}) {
  const { manifest: live, signature } = buildSkillsManifestDetailed(
    ctx, { env, hosts });
  const stored = readSkillsIndex(ctx);
  const changed = stored === null || stored.fingerprint !== live.fingerprint;
  const pathRel = skillsIndexRel(ctx);
  if (!apply) {
    return {
      mode: 'preview', applied: false, changed, path: pathRel,
      written: null, index: manifestSummary(live),
    };
  }
  const written = changed
    ? writeSkillsIndex(ctx, live, { signature }) : null;
  return {
    mode: 'applied', applied: true, changed, path: pathRel,
    written, index: manifestSummary(live),
  };
}

/**
 * @param {any} ctx
 * @param {{ env?: NodeJS.ProcessEnv, hosts?: string[] }} [options]
 */
export function skillsStatus(ctx, { env = process.env, hosts } = {}) {
  const live = buildSkillsManifest(ctx, { env, hosts });
  const stored = readSkillsIndex(ctx);
  const stale = stored === null || stored.fingerprint !== live.fingerprint;
  const drift = stored === null || !stale
    ? { added: [], removed: [], changed: [], rootsAdded: [], rootsRemoved: [], rootsChanged: [] }
    : driftBetween(stored, live);
  return {
    indexed: stored !== null,
    stale,
    indexState: stored === null ? 'missing' : stale ? 'stale' : 'fresh',
    refreshPolicy: 'explicit',
    recommendedCommand: stale
      ? 'scopegrain skills index --project . --apply' : null,
    path: skillsIndexRel(ctx),
    fingerprint: { stored: stored?.fingerprint ?? null, actual: live.fingerprint },
    counts: { stored: stored?.counts ?? null, live: live.counts },
    drift,
    roots: live.roots,
    categories: live.categories,
    shadows: live.shadows,
    warnings: live.warnings,
  };
}

// ---------------------------------------------------------------------------
// Read-only queries
// ---------------------------------------------------------------------------

function parseLimit(raw, fallback) {
  if (raw === undefined || raw === null) return fallback;
  const value = typeof raw === 'string' && /^[0-9]+$/u.test(raw)
    ? Number(raw) : raw;
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_LIMIT) {
    throw err('INVALID_ARGS', `limit must be an integer in [1,${MAX_LIMIT}]`);
  }
  return value;
}

function parseQuery(raw, { required = false } = {}) {
  if (raw === undefined || raw === null) {
    if (required) throw err('INVALID_ARGS', 'query is required');
    return null;
  }
  if (typeof raw !== 'string' || raw.trim() === ''
      || raw.length > MAX_QUERY_CHARS) {
    throw err('INVALID_ARGS',
      `query must be a non-empty string up to ${MAX_QUERY_CHARS} characters`);
  }
  return raw.trim();
}

function normalizeFilterOptions(manifest, options = {}) {
  const limit = parseLimit(options.limit, options.defaultLimit ?? DEFAULT_LIST_LIMIT);
  const query = parseQuery(options.query, { required: options.requireQuery === true });
  let category = options.category;
  if (category !== undefined && category !== null) {
    if (typeof category !== 'string' || !CATEGORY_SET.has(category)) {
      throw err('INVALID_ARGS',
        `category must be one of: ${SKILL_CATEGORIES.join(', ')}`);
    }
  } else { category = null; }
  let scope = options.scope;
  if (scope !== undefined && scope !== null) {
    if (typeof scope !== 'string' || !SCOPE_SET.has(scope)) {
      throw err('INVALID_ARGS',
        `scope must be one of: ${SKILL_SCOPES.join(', ')}`);
    }
  } else { scope = null; }
  let status = options.status;
  if (status === 'active') status = 'ok';
  if (status === undefined || status === null) status = 'all';
  if (!['all', 'ok', 'shadowed', 'invalid'].includes(status)) {
    throw err('INVALID_ARGS', 'status must be one of: all, ok, shadowed, invalid');
  }
  let root = options.root;
  if (root !== undefined && root !== null) {
    if (typeof root !== 'string' || root === '') {
      throw err('INVALID_ARGS', 'root must be a non-empty root id');
    }
    if (!manifest.roots.some((item) => item.id === root)) {
      throw err('INVALID_ARGS',
        `unknown root '${root}'; available: ${manifest.roots.map((r) => r.id).join(', ')}`);
    }
  } else { root = null; }
  let tag = options.tag;
  if (tag !== undefined && tag !== null) {
    if (typeof tag !== 'string' || tag.trim() === '' || tag.length > MAX_TAG_CHARS) {
      throw err('INVALID_ARGS',
        `tag must be a non-empty string up to ${MAX_TAG_CHARS} characters`);
    }
    tag = tag.trim().toLowerCase();
  } else { tag = null; }
  return { limit, query, category, scope, status, root, tag };
}

function haystackOf(entry) {
  return normalizeText([
    entry.id, entry.name, entry.description, entry.path,
    entry.categories.join(' '), entry.tags.join(' '), entry.triggers.join(' '),
  ].join(' '));
}

function matchesQuery(entry, query) {
  if (query === null) return true;
  const haystack = haystackOf(entry);
  const tokens = textTokens(query);
  if (tokens.length === 0) return true;
  return tokens.every((token) => haystack.includes(token));
}

function filterEntries(manifest, filters) {
  return manifest.entries.filter((entry) => (
    (filters.status === 'all' || entry.status === filters.status)
    && (filters.root === null || entry.rootId === filters.root)
    && (filters.scope === null || entry.scope === filters.scope)
    && (filters.category === null || entry.categories.includes(filters.category))
    && (filters.tag === null || entry.tags.includes(filters.tag))
    && matchesQuery(entry, filters.query)
  ));
}

function queryEnvelope(manifest, filters, matched, entries) {
  return {
    source: 'live',
    fingerprint: manifest.fingerprint,
    filters,
    total: matched.length,
    returned: entries.length,
    truncated: entries.length < matched.length,
    counts: manifest.counts,
    categories: manifest.categories,
    roots: manifest.roots,
    entries,
  };
}

/**
 * @param {any} ctx
 * @param {Record<string, any>} [options]
 */
export function listSkills(ctx, options = {}) {
  const env = options.env ?? process.env;
  const manifest = buildSkillsManifest(ctx, { env, hosts: options.hosts });
  const filters = normalizeFilterOptions(manifest, options);
  const matched = filterEntries(manifest, filters);
  return queryEnvelope(manifest, filters, matched, matched.slice(0, filters.limit));
}

function scoreEntry(entry, query) {
  const tokens = textTokens(query);
  let score = 0;
  const id = normalizeText(entry.id);
  const name = normalizeText(entry.name);
  const desc = normalizeText(entry.description);
  const tags = normalizeText(entry.tags.join(' '));
  const triggers = normalizeText(entry.triggers.join(' '));
  const categories = normalizeText(entry.categories.join(' '));
  if (id === normalizeText(query)) score += 100;
  for (const token of tokens) {
    if (id.includes(token)) score += 6;
    if (name.includes(token)) score += 5;
    if (tags.includes(token) || triggers.includes(token)) score += 4;
    if (categories.includes(token)) score += 3;
    if (desc.includes(token)) score += 1;
  }
  return score;
}

/**
 * @param {any} ctx
 * @param {Record<string, any>} [options]
 */
export function searchSkills(ctx, options = {}) {
  if (options.query === undefined || options.query === null) {
    throw err('INVALID_ARGS', 'query is required');
  }
  const env = options.env ?? process.env;
  const manifest = buildSkillsManifest(ctx, { env, hosts: options.hosts });
  const filters = normalizeFilterOptions(manifest, {
    ...options, requireQuery: true, defaultLimit: DEFAULT_SEARCH_LIMIT,
  });
  const matched = filterEntries(manifest, filters)
    .map((entry) => ({ entry, score: scoreEntry(entry, filters.query) }))
    .sort((a, b) => b.score - a.score
      || byCodePoint(a.entry.id, b.entry.id)
      || byCodePoint(a.entry.rootId, b.entry.rootId));
  const entries = matched.slice(0, filters.limit)
    .map(({ entry, score }) => ({ ...entry, score }));
  const envelope = queryEnvelope(manifest, filters, matched.map((item) => item.entry), entries);
  return envelope;
}

/**
 * @param {any} ctx
 * @param {string} id
 * @param {{ env?: NodeJS.ProcessEnv, hosts?: string[] }} [options]
 */
export function showSkill(ctx, id, { env = process.env, hosts } = {}) {
  if (typeof id !== 'string' || id.trim() === '' || id.length > 128) {
    throw err('INVALID_ARGS', 'skill id must be a non-empty string up to 128 characters');
  }
  const wanted = id.trim();
  const manifest = buildSkillsManifest(ctx, { env, hosts });
  const matches = manifest.entries.filter((entry) => entry.id === wanted);
  if (matches.length === 0) throw err('NOT_FOUND', `skill '${wanted}' not found`);
  const primary = matches.find((entry) => entry.status === 'ok')
    ?? matches[0];
  const root = manifest.roots.find((item) => item.id === primary.rootId) ?? null;
  return {
    source: 'live',
    fingerprint: manifest.fingerprint,
    id: wanted,
    root,
    entry: primary,
    shadows: matches.filter((entry) => entry !== primary),
  };
}

export const SKILLS_MANIFEST_LIMITS = Object.freeze({
  maxDocumentBytes: loadLimits().maxDocumentBytes,
  maxSkills: loadLimits().discoveryScan.maxEntries,
  maxIndexBytes: MAX_INDEX_BYTES,
  maxQueryChars: MAX_QUERY_CHARS,
  maxLimit: MAX_LIMIT,
  defaultListLimit: DEFAULT_LIST_LIMIT,
  defaultSearchLimit: DEFAULT_SEARCH_LIMIT,
});
