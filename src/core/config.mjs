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
  return { ...loadOnboardingDefaults().paths };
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

const ANSWER_KEYS = new Set([
  'name', 'locale', 'hosts', 'paths', 'versioning', 'methodology']);
const CONFIG_KEYS = new Set([
  'schemaVersion', 'project', 'locale', 'hosts', 'paths', 'verification',
  'discovery', 'versioning', 'methodology', 'intake',
]);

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

const INTAKE_MODES = ['off', 'capture', 'suggest', 'auto'];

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

export function validateArtifactPaths(paths) {
  rejectUnknownKeys(paths, new Set(PATH_KEYS), 'paths');
  const out = {};
  const entries = [];
  for (const key of PATH_KEYS) {
    if (!(key in paths)) {
      throw err('INVALID_PATHS', `paths is missing required key '${key}'`);
    }
    out[key] = assertDestination(paths[key], `paths.${key}`);
    entries.push([key, out[key]]);
  }
  assertDistinctPaths(entries);
  return out;
}

// answers: {name, locale, hosts, paths{7}} — strict, mirrors
// schemas/answers.schema.json plus runtime path checks.
export function validateAnswers(answers) {
  rejectUnknownKeys(answers, ANSWER_KEYS, 'answers');
  for (const key of ANSWER_KEYS) {
    if (key === 'versioning' || key === 'methodology') continue; // optional
    if (!(key in answers)) {
      throw err('INVALID_ANSWERS', `answers is missing required key '${key}'`);
    }
  }
  return {
    name: requireNonEmptyString(answers.name, 'answers.name'),
    locale: validateLocale(answers.locale),
    hosts: validateHosts(answers.hosts),
    paths: validateArtifactPaths(answers.paths),
    versioning: validateVersioning(answers.versioning, 'answers.versioning'),
    methodology: validateMethodologyMode(
      answers.methodology, 'answers.methodology'),
  };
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
  return {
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
  validateArtifactPaths(config.paths);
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
  for (const key of PATH_KEYS) {
    resolveInside(projectRoot, config.paths[key], `paths.${key}`);
  }
  return { config, configPath: configRel };
}

// Answers differ from an existing config: explicit error, never overwrite.
export function assertAnswersMatchConfig(answers, config) {
  const a = validateAnswers(answers);
  const sameHosts = a.hosts.length === config.hosts.length
    && a.hosts.every((h) => config.hosts.includes(h));
  const samePaths = PATH_KEYS.every((k) => a.paths[k] === config.paths[k]);
  const sameVersioning = VERSIONING_KEYS.every(
    (k) => a.versioning[k] === config.versioning[k]);
  if (a.name !== config.project.name || a.locale !== config.locale
      || !sameHosts || !samePaths || !sameVersioning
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
