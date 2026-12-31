// SPDX-License-Identifier: Apache-2.0
// Configuration contract: validation, creation and loading.
// The canonical workflow policy lives in policy/workflow.json; this module
// models project configuration and init answers.
import { err } from './errors.mjs';
import { lstatOrNull, readJsonFile } from './fsx.mjs';
import {
  assertDestination,
  assertDistinctPaths,
  isSameOrAncestor,
  resolveInside,
} from './paths.mjs';

import { loadLimits, loadMethodologyPolicy, loadOnboardingDefaults }
  from './policy.mjs';
import { validatePersonalAnswers } from './personal-decisions.mjs';
import {
  personalConfigFromAnswers, validatePersonalConfig, CONFIG_PERSONAL_FIELDS,
} from './personal-policy.mjs';

// Registry of known host projections (17 entries) kept for compatibility.
// Support scope (ADR 0013, task e464a8d0): only `opencode` is supported;
// `generic` is the optional minimal adapter; the other 15 entries are
// legacy experimental with no support or maintenance promise.
export const KNOWN_HOSTS = [
  'claude', 'codex', 'opencode', 'devin', 'antigravity', 'copilot',
  'cursor', 'hermes', 'generic',
  'cline', 'roo', 'kilo', 'gemini-cli', 'windsurf',
  // Task 590: Zed is admitted with the minimal profile only - no verified
  // project-level skill/command/agent/hook/MCP format, and its settings
  // file is host policy that is never written.
  'zed',
  // Task 594: CodeBuddy and JoyCode are admitted with the minimal profile
  // only - no verified project-level format is documented in this
  // repository for either, so every surface stays declared absent.
  'codebuddy', 'joycode',
];
// Hosts that read the root AGENTS.md rules entrypoint. Antigravity's
// documented rules surfaces include AGENTS.md; generic is the scaffold
// for MCP-stdio hosts and follows the same universal convention.
// Cline auto-detects AGENTS.md (cline-rules doc), Roo loads it when
// `roo-cline.useAgentRules` is on (default true), Kilo's opencode-derived
// harness and Windsurf (Devin Desktop/Devin Local) read it natively.
// Gemini CLI is NOT here: its default context file is GEMINI.md only —
// AGENTS.md requires an explicit context.fileName opt-in the harness
// never writes, so gemini-cli emits a GEMINI.md bridge instead.
export const AGENTS_MD_HOSTS = new Set(
  ['codex', 'opencode', 'devin', 'antigravity', 'cursor', 'generic',
    'cline', 'roo', 'kilo', 'windsurf']);
export const LOCALES = ['es', 'en'];
export const PATH_KEYS = [
  'plans', 'tasks', 'reports', 'research', 'decisions', 'memory', 'state',
];
// The project scratch area key (f2-scratch): a declared path like any other,
// but ephemeral by contract -- its fixed subtree (SCRATCH_SUBDIRS in
// scratch.mjs) is the project's own work area instead of the OS TEMP, it is
// always gitignored, and it is never a backup source.
export const SCRATCH_PATH_KEY = 'scratch';
// f2-folders: workspace folders added after the original seven. They are
// OPTIONAL on read: a pre-extension config or answers file that omits them
// keeps loading with the standard proposals in policy/onboarding-defaults
// .json, and nothing is rewritten or moved on disk. Init flows ask for and
// persist every key explicitly.
export const PATH_KEYS_OPTIONAL = [
  'reviews', 'strategy', 'avance', 'specs', 'wiki', 'references',
  SCRATCH_PATH_KEY,
];
export const ALL_PATH_KEYS = [...PATH_KEYS, ...PATH_KEYS_OPTIONAL];

// Versioning categories: the seven artifact paths plus nested reviews.
export const VERSIONING_KEYS = [
  'plans', 'tasks', 'reports', 'reviews', 'research', 'decisions',
  'memory', 'state',
];
export const DEFAULT_CONFIG_PATH = '.scopegrain/config.json';

export function resolveConfigPath(projectRoot, configPath) {
  if (configPath !== undefined && configPath !== null) {
    return assertDestination(configPath, 'configPath');
  }
  return DEFAULT_CONFIG_PATH;
}

// Proposal defaults come verbatim from policy/onboarding-defaults.json;
// never accepted implicitly: every category is asked and stored explicitly.
export function defaultPathProposals() {
  const paths = { ...loadOnboardingDefaults().paths };
  // Fail closed: every declared key needs an authored proposal, otherwise
  // the wizard would silently offer undefined and validation would reject
  // an answers file that omitted it.
  for (const key of ALL_PATH_KEYS) {
    if (typeof paths[key] !== 'string' || paths[key].trim() === '') {
      throw err('POLICY_MALFORMED',
        `onboarding defaults are missing paths.${key}`);
    }
  }
  return paths;
}
export const DEFAULT_PATH_PROPOSALS = defaultPathProposals();

export function allFalseVersioning() {
  const v = {};
  for (const k of VERSIONING_KEYS) v[k] = false;
  return v;
}

// versioning is OPTIONAL (old answers/configs). Absent -> all false.
// When present, all eight keys are required and must be booleans.
export function validateVersioning(value, label = 'versioning') {
  if (value === undefined) return allFalseVersioning();
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err('INVALID_VALUE', `${label} must be an object`);
  }
  const out = {};
  for (const key of Object.keys(value)) {
    if (!VERSIONING_KEYS.includes(key)) {
      throw err('UNKNOWN_KEY', `${label} contains unknown key '${key}'`);
    }
  }
  for (const key of VERSIONING_KEYS) {
    if (!(key in value)) {
      throw err('INVALID_VALUE', `${label} is missing required key '${key}'`);
    }
    if (typeof value[key] !== 'boolean') {
      throw err('INVALID_VALUE', `${label}.${key} must be boolean`);
    }
    out[key] = value[key];
  }
  return out;
}

// `personal` is an onboarding answers field (f4-questions) and an optional
// validated config.personal block (6 config families). The two policy
// families live in policy/personal.json; the JSONL decision record remains
// as audit provenance.
const ANSWER_KEYS = new Set([
  'name', 'locale', 'hosts', 'paths', 'versioning', 'methodology', 'catalog',
  'personal']);
const CONFIG_KEYS = new Set([
  'schemaVersion', 'project', 'locale', 'hosts', 'paths', 'verification',
  'discovery', 'versioning', 'methodology', 'intake', 'catalog', 'personal',
  'experimental',
]);

// Experimental opt-ins (owner decision 2026-12-31): closed, absent by
// default, and never inferred. `experimental.viewer.repo` enables the
// hidden GitHub/Repo viewer view; everything else stays out of default UI.
const EXPERIMENTAL_KEYS = new Set(['viewer']);
const EXPERIMENTAL_VIEWER_KEYS = new Set(['repo']);

export function validateExperimental(value, label = 'experimental') {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err('INVALID_VALUE', `${label} must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (!EXPERIMENTAL_KEYS.has(key)) {
      throw err('UNKNOWN_KEY', `${label} contains unknown key '${key}'`);
    }
  }
  if (value.viewer === undefined) {
    throw err('INVALID_VALUE', `${label}.viewer is required`);
  }
  const viewer = value.viewer;
  if (viewer === null || typeof viewer !== 'object' || Array.isArray(viewer)) {
    throw err('INVALID_VALUE', `${label}.viewer must be an object`);
  }
  for (const key of Object.keys(viewer)) {
    if (!EXPERIMENTAL_VIEWER_KEYS.has(key)) {
      throw err('UNKNOWN_KEY',
        `${label}.viewer contains unknown key '${key}'`);
    }
  }
  if (viewer.repo !== undefined && typeof viewer.repo !== 'boolean') {
    throw err('INVALID_VALUE', `${label}.viewer.repo must be boolean`);
  }
  return { viewer: { repo: viewer.repo === true } };
}

export function experimentalFlags(config) {
  return {
    viewer: { repo: config?.experimental?.viewer?.repo === true },
  };
}

// Catalog selection preset (task 750): persisted as
// catalog.selection = {profile, with[]} and resolved against the catalog at
// mount time by resolveEccSelection. OPTIONAL: absent means "no preset
// declared" and keeps the pre-750 behavior (the full governed catalog is
// mounted), so every old config stays valid. Shapes are closed here; which
// preset/capability names actually exist is catalog data and fails closed
// in the resolver (INVALID_ARGS), never silently falls back to a subset.
// The profile grammar mirrors catalog.mjs ID_RE, the component grammar its
// COMPONENT_RE (family:name or family:*).
const CATALOG_KEYS = new Set(['selection']);
const CATALOG_SELECTION_KEYS = new Set(['profile', 'with']);
const PRESET_ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const SELECTION_COMPONENT_RE = /^[a-z][a-z0-9-]*:(\*|[a-z0-9][a-z0-9-]*)$/;

export function validateCatalogSelection(value, label = 'catalog') {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err('INVALID_VALUE', `${label} must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (!CATALOG_KEYS.has(key)) {
      throw err('UNKNOWN_KEY', `${label} contains unknown key '${key}'`);
    }
  }
  if (value.selection === undefined) {
    throw err('INVALID_VALUE', `${label}.selection is required`);
  }
  const sel = value.selection;
  if (sel === null || typeof sel !== 'object' || Array.isArray(sel)) {
    throw err('INVALID_VALUE', `${label}.selection must be an object`);
  }
  for (const key of Object.keys(sel)) {
    if (!CATALOG_SELECTION_KEYS.has(key)) {
      throw err('UNKNOWN_KEY',
        `${label}.selection contains unknown key '${key}'`);
    }
  }
  if (typeof sel.profile !== 'string' || !PRESET_ID_RE.test(sel.profile)) {
    throw err('INVALID_VALUE',
      `${label}.selection.profile must be a preset id`);
  }
  const withList = sel.with === undefined ? [] : sel.with;
  if (!Array.isArray(withList)
      || !withList.every(
        (x) => typeof x === 'string' && SELECTION_COMPONENT_RE.test(x))) {
    throw err('INVALID_VALUE',
      `${label}.selection.with must be an array of 'family:name' values`);
  }
  if (new Set(withList).size !== withList.length) {
    throw err('INVALID_VALUE', `${label}.selection.with has duplicates`);
  }
  return { selection: { profile: sel.profile, with: [...withList] } };
}

// Methodology mode: undefined means the authored legacy default (manual);
// anything else must be an actual string naming a policy mode. Rejects
// null, non-strings, unknown strings, case variants and sdd-outcome — no
// inference, aliases or implicit migration of stored bytes.
export function validateMethodologyMode(value, label = 'methodology') {
  const modes = loadMethodologyPolicy().modes;
  if (value === undefined) {
    return loadMethodologyPolicy().legacyDefault;
  }
  if (typeof value !== 'string' || !modes.includes(value)) {
    const shown = typeof value === 'string' ? `, got ${value}` : '';
    throw err('INVALID_METHODOLOGY_MODE',
      `${label} must be one of ${modes.join(', ')}${shown}`);
  }
  return value;
}

export const INTAKE_MODES = ['off', 'capture', 'suggest', 'auto'];

// intake is OPTIONAL (old configs). Absent -> {mode:'off'}: prompt
// classification never activates implicitly.
export function validateIntake(value, label = 'intake') {
  if (value === undefined) return { mode: 'off' };
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err('INVALID_VALUE', `${label} must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (key !== 'mode') {
      throw err('UNKNOWN_KEY', `${label} contains unknown key '${key}'`);
    }
  }
  if (!INTAKE_MODES.includes(value.mode)) {
    throw err('INVALID_VALUE',
      `${label}.mode must be one of: ${INTAKE_MODES.join(', ')}`);
  }
  return { mode: value.mode };
}

function rejectUnknownKeys(obj, allowed, label) {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    throw err('INVALID_ANSWERS', `${label} must be an object`);
  }
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw err('UNKNOWN_KEY', `${label} contains unknown key '${key}'`);
    }
  }
}

function requireNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw err('INVALID_VALUE', `${label} must be a non-empty string`);
  }
  return value;
}

// Task 283 (F22) decision: an empty array is VALID and means a project
// without an agent surface. It persists verbatim as [] — it is NOT
// normalized to the explicit 'generic' scaffold host, which emits an
// AGENTS.md entrypoint, a generic-mcp fragment and .agent/ bridges on
// activation: a different, opt-in surface. Downstream consumers already
// treat [] as "no hosts configured" (doctor host checks pass, init
// emits no per-host files, native/render loops simply iterate zero
// times), so validity never becomes a silent downstream break; only a
// non-array is invalid.
export function validateHosts(hosts) {
  if (!Array.isArray(hosts)) {
    throw err('INVALID_HOSTS', 'hosts must be an array');
  }
  const seen = new Set();
  for (const h of hosts) {
    if (!KNOWN_HOSTS.includes(h)) {
      throw err('UNKNOWN_HOST', `unknown host '${h}'; known: ${KNOWN_HOSTS.join(', ')}`);
    }
    if (seen.has(h)) throw err('INVALID_HOSTS', `duplicate host '${h}'`);
    seen.add(h);
  }
  return [...hosts];
}

export function validateLocale(locale) {
  if (!LOCALES.includes(locale)) {
    throw err('INVALID_LOCALE', `locale must be one of: ${LOCALES.join(', ')}`);
  }
  return locale;
}

// Normalizes the path contract. The original seven keys are required (their
// absence stays INVALID_PATHS); the f2-folders keys default from authored
// policy when absent, so a pre-extension config loads untouched. Every key,
// declared or defaulted, goes through the same destination, containment and
// non-overlap rules.
export function validateArtifactPaths(paths) {
  rejectUnknownKeys(paths, new Set(ALL_PATH_KEYS), 'paths');
  const proposals = defaultPathProposals();
  const out = {};
  const entries = [];
  for (const key of ALL_PATH_KEYS) {
    if (paths[key] === undefined && PATH_KEYS.includes(key)) {
      throw err('INVALID_PATHS', `paths is missing required key '${key}'`);
    }
    const value = paths[key] === undefined ? proposals[key] : paths[key];
    out[key] = assertDestination(value, `paths.${key}`);
    entries.push([key, out[key]]);
  }
  assertDistinctPaths(entries);
  return out;
}

// answers: {name, locale, hosts, paths{7 required + 6 optional}} — strict,
// mirrors schemas/answers.schema.json plus runtime path checks.
export function validateAnswers(answers) {
  rejectUnknownKeys(answers, ANSWER_KEYS, 'answers');
  for (const key of ANSWER_KEYS) {
    if (key === 'versioning' || key === 'methodology'
        || key === 'catalog' || key === 'personal') continue; // optional
    if (!(key in answers)) {
      throw err('INVALID_ANSWERS', `answers is missing required key '${key}'`);
    }
  }
  const out = {
    name: requireNonEmptyString(answers.name, 'answers.name'),
    locale: validateLocale(answers.locale),
    hosts: validateHosts(answers.hosts),
    paths: validateArtifactPaths(answers.paths),
    versioning: validateVersioning(answers.versioning, 'answers.versioning'),
    methodology: validateMethodologyMode(
      answers.methodology, 'answers.methodology'),
  };
  // Omitted entirely when absent: answers consumers (init-session finalize)
  // deep-compare the normalized object with the pre-750 shape.
  if (answers.catalog !== undefined) {
    out.catalog = validateCatalogSelection(answers.catalog, 'answers.catalog');
  }
  // Same omission rule: personal decisions are optional. They persist as
  // config.personal (6 config families) and policy/personal.json (2 policy
  // families); the JSONL decision record stays as audit provenance.
  if (answers.personal !== undefined) {
    out.personal = validatePersonalAnswers(answers.personal);
  }
  return out;
}

// Deterministic generated-file destinations for a config location.
// Used both to plan writes and to forbid artifact/config collisions.
export function generatedFilePaths(configRel, hosts) {
  const dir = configRel.includes('/')
    ? configRel.slice(0, configRel.lastIndexOf('/'))
    : '.';
  const prefix = dir === '.' ? '' : dir + '/';
  const files = [
    configRel,
    prefix + 'instructions.md',
    prefix + 'agent-manual.md',
    prefix + 'discovery.json',
    prefix + 'task-contract.md',
    prefix + 'catalog.json',
    prefix + '.gitignore',
    prefix + 'integrations/gitignore-proposal.txt',
  ];
  if (hosts.some((h) => AGENTS_MD_HOSTS.has(h)) || hosts.includes('claude')) {
    files.push('AGENTS.md');
  }
  if (hosts.includes('claude')) {
    files.push('CLAUDE.md');
  }
  for (const host of hosts) {
    const ext = host === 'codex' ? 'toml' : 'json';
    files.push(`${prefix}integrations/${host}-mcp.${ext}`);
    if (host === 'opencode') {
      // Retain the legacy destination reservation to prevent collisions.
      files.push(`${prefix}integrations/opencode-v1-mcp.json`);
    }
  }
  // Native adapter proposals, projected policy and catalog component
  // trees are generated destinations for collisions.
  files.push(`${prefix}integrations/native`);
  files.push(`${prefix}policy`);
  for (const componentDir of ['commands', 'agents', 'skills', 'rules', 'references',
    'profiles']) {
    files.push(`${prefix}${componentDir}`);
  }
  return { configDir: dir, files };
}

// Artifact destinations may not collide with the config file, bootstrap
// files or adapter files in either direction.
export function assertNoCollisions(paths, configRel, hosts) {
  const generated = generatedFilePaths(configRel, hosts).files;
  for (const [key, p] of Object.entries(paths)) {
    for (const g of generated) {
      if (isSameOrAncestor(p, g) || isSameOrAncestor(g, p)) {
        throw err('PATH_COLLISION',
          `paths.${key} (${p}) collides with generated file ${g}`);
      }
    }
  }
}

export function createConfig(projectRoot, answers, discovery) {
  const a = validateAnswers(answers);
  const d = discovery && typeof discovery === 'object' ? discovery : {};
  const config = {
    schemaVersion: 1,
    project: { name: a.name, root: '.' },
    locale: a.locale,
    hosts: a.hosts,
    paths: a.paths,
    verification: { mode: 'manual', commands: [] },
    versioning: a.versioning,
    methodology: a.methodology,
    discovery: {
      fingerprint: typeof d.fingerprint === 'string' ? d.fingerprint : '',
      stacks: Array.isArray(d.stacks) ? d.stacks : [],
      evidence: Array.isArray(d.evidence) ? d.evidence : [],
    },
  };
  // No preset declared -> no field at all (old configs and the full
  // governed catalog stay the default).
  if (a.catalog !== undefined) config.catalog = a.catalog;
  if (a.personal !== undefined) {
    config.personal = personalConfigFromAnswers(a.personal);
  }
  return config;
}

export function validateConfigObject(config) {
  rejectUnknownKeys(config, CONFIG_KEYS, 'config');
  if (config.schemaVersion !== 1) {
    throw err('CONFIG_VERSION', 'config schemaVersion must be 1');
  }
  rejectUnknownKeys(config.project, new Set(['name', 'root']), 'config.project');
  requireNonEmptyString(config.project.name, 'config.project.name');
  if (config.project.root !== '.') {
    throw err('INVALID_VALUE', 'config.project.root must be "." (relocatable)');
  }
  validateLocale(config.locale);
  validateHosts(config.hosts);
  config.methodology = validateMethodologyMode(
    config.methodology, 'config.methodology');
  config.intake = validateIntake(config.intake, 'config.intake');
  // Absent stays absent: no catalog field means the full governed catalog.
  const catalog = validateCatalogSelection(config.catalog, 'config.catalog');
  if (catalog !== undefined) config.catalog = catalog;
  if (config.personal !== undefined) {
    config.personal = validatePersonalConfig(config.personal);
  }
  const experimental = validateExperimental(
    config.experimental, 'config.experimental');
  if (experimental !== undefined) config.experimental = experimental;
  // Normalized in memory only: optional f2-folders keys are filled with
  // their defaults for consumers, while the stored bytes stay untouched
  // (loadConfig never writes).
  config.paths = validateArtifactPaths(config.paths);
  rejectUnknownKeys(
    config.verification, new Set(['mode', 'commands']), 'config.verification');
  if (config.verification.mode !== 'manual') {
    throw err('INVALID_VALUE', 'config.verification.mode must be "manual"');
  }
  if (!Array.isArray(config.verification.commands)) {
    throw err('INVALID_VALUE', 'config.verification.commands must be an array');
  }
  rejectUnknownKeys(
    config.discovery,
    new Set(['fingerprint', 'stacks', 'evidence']),
    'config.discovery');
  if (typeof config.discovery.fingerprint !== 'string'
      || !Array.isArray(config.discovery.stacks)
      || !Array.isArray(config.discovery.evidence)) {
    throw err('INVALID_VALUE', 'config.discovery has invalid field types');
  }
  config.versioning = validateVersioning(
    config.versioning, 'config.versioning');
  return config;
}

// Load and validate without mutating. configPath is project-relative.
export function loadConfig(projectRoot, configPath) {
  const configRel = resolveConfigPath(projectRoot, configPath);
  const abs = resolveInside(projectRoot, configRel, 'config');
  const st = lstatOrNull(abs);
  if (!st) throw err('CONFIG_NOT_FOUND', `config not found: ${configRel}`);
  if (st.isSymbolicLink()) {
    throw err('SYMLINK_REJECTED', `config file may not be a symlink: ${configRel}`);
  }
  if (!st.isFile()) {
    throw err('CONFIG_NOT_FILE', `config path is not a file: ${configRel}`);
  }
  const config = validateConfigObject(
    readJsonFile(abs, 'config', loadLimits().maxDocumentBytes));
  assertNoCollisions(config.paths, configRel, config.hosts);
  for (const key of ALL_PATH_KEYS) {
    resolveInside(projectRoot, config.paths[key], `paths.${key}`);
  }
  return { config, configPath: configRel };
}

// Answers differ from an existing config: explicit error, never overwrite.
// catalog is compared only when the answers declare one: an answers file
// written before the field existed must not conflict with a project that
// persisted a preset (prepareInit keeps the stored selection in that case).
export function assertAnswersMatchConfig(answers, config) {
  const a = validateAnswers(answers);
  const sameHosts = a.hosts.length === config.hosts.length
    && a.hosts.every((h) => config.hosts.includes(h));
  const samePaths = ALL_PATH_KEYS.every(
    (k) => a.paths[k] === config.paths[k]);
  const sameVersioning = VERSIONING_KEYS.every(
    (k) => a.versioning[k] === config.versioning[k]);
  const sameCatalog = a.catalog === undefined
    || (config.catalog !== undefined
      && a.catalog.selection.profile === config.catalog.selection.profile
      && JSON.stringify([...a.catalog.selection.with].sort())
        === JSON.stringify([...config.catalog.selection.with].sort()));
  const expectedPersonal = a.personal === undefined ? undefined
    : personalConfigFromAnswers(a.personal);
  const samePersonal = expectedPersonal === undefined
    || (config.personal !== undefined
      && CONFIG_PERSONAL_FIELDS.every(
        (k) => config.personal[k] === expectedPersonal[k]));
  if (a.name !== config.project.name || a.locale !== config.locale
      || !sameHosts || !samePaths || !sameVersioning || !sameCatalog
      || !samePersonal
      || validateMethodologyMode(config.methodology, 'config.methodology')
        !== a.methodology) {
    throw err('INIT_CONFLICT',
      'existing config differs from the supplied answers; reconcile manually');
  }
}

export function configDirOf(configRel) {
  return configRel.includes('/')
    ? configRel.slice(0, configRel.lastIndexOf('/'))
    : '.';
}
