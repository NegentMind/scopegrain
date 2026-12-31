// SPDX-License-Identifier: Apache-2.0
// Global user-level configuration: optional onboarding defaults stored in
// ~/.config/scopegrain/config.json (or $XDG_CONFIG_HOME/scopegrain/config.json,
// or $SCOPEGRAIN_USER_CONFIG).
//
// Authority invariant:
//   workspace config (.scopegrain/config.json) > explicit --answers
//   > repo investigation signals > user global config > policy defaults.
//
// Global config NEVER carries execution permissions, verification commands,
// approvals, project roots as authority or bypass flags, and NEVER overrides
// an existing workspace config at runtime.
//
// Two user-level namespaces live beside the onboarding defaults:
// - preferences {style, model}: idioma/hosts were already global (locale,
//   hosts); style/model complete the set a user otherwise repeats as a
//   per-project capture in every project (285). effectiveUserPreferences
//   is the single read surface.
// - analytics {projects:[{label, root}]}: a read-only registry of projects
//   the user wants compared (284). Entries carry no authority — they never
//   override a workspace config or grant execution — they only name roots
//   a caller may resolve into contexts for multi-project metrics.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { err } from './errors.mjs';
import { decodeUtf8Strict, lstatOrNull, readFileLimited, renameSyncWithRetry } from './fsx.mjs';
import {
  KNOWN_HOSTS, LOCALES, VERSIONING_KEYS, validateMethodologyMode,
} from './config.mjs';
import { loadLimits } from './policy.mjs';

const ALLOWED_KEYS = new Set([
  'schemaVersion', 'locale', 'hosts', 'methodology', 'versioning',
  'preferences', 'analytics',
]);

// User preferences beyond locale/hosts (285): the closed set a project
// capture would otherwise repeat. Mirrored by USER_PREFERENCE_KEYS in
// capture-data.mjs (which projects these values into preference captures).
const PREFERENCE_KEYS = ['style', 'model'];
const MAX_PREFERENCE_VALUE = 256;
const MAX_ANALYTICS_PROJECTS = 32;
const MAX_ANALYTICS_LABEL = 128;
const MAX_ANALYTICS_ROOT = 1024;
const ANALYTICS_PROJECT_KEYS = new Set(['label', 'root']);

function trimmedBounded(value, label, max) {
  if (typeof value !== 'string') {
    throw err('USER_CONFIG_INVALID', `${label} must be a non-empty string`);
  }
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.length > max) {
    throw err('USER_CONFIG_INVALID',
      `${label} must be a non-empty string of at most ${max} characters`);
  }
  return trimmed;
}

export function resolveUserConfigPath(env = process.env) {
  if (Object.prototype.hasOwnProperty.call(env, 'SCOPEGRAIN_USER_CONFIG')) {
    const raw = String(env.SCOPEGRAIN_USER_CONFIG ?? '').trim();
    if (raw === '' || raw.toLowerCase() === 'none') {
      return { path: null, source: 'disabled' };
    }
    return { path: path.resolve(raw), source: 'env' };
  }
  const xdg = env.XDG_CONFIG_HOME && String(env.XDG_CONFIG_HOME).trim();
  if (xdg) {
    return {
      path: path.join(path.resolve(xdg), 'scopegrain', 'config.json'),
      source: 'xdg',
    };
  }
  return {
    path: path.join(os.homedir(), '.config', 'scopegrain', 'config.json'),
    source: 'default',
  };
}

export function validateUserConfig(raw, label = 'userConfig') {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw err('USER_CONFIG_INVALID', `${label} must be a JSON object`);
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_KEYS.has(key)) {
      throw err('UNKNOWN_KEY',
        `${label} contains disallowed or unknown key '${key}' `
        + '(global config only holds onboarding defaults: '
        + 'locale, hosts, methodology, versioning, preferences, analytics)');
    }
  }
  if (raw.schemaVersion !== 1) {
    throw err('USER_CONFIG_INVALID', `${label}.schemaVersion must be 1`);
  }
  const out = { schemaVersion: 1 };
  if (raw.locale !== undefined) {
    if (typeof raw.locale !== 'string' || !LOCALES.includes(raw.locale)) {
      throw err('USER_CONFIG_INVALID',
        `${label}.locale must be one of ${LOCALES.join(', ')}`);
    }
    out.locale = raw.locale;
  }
  if (raw.hosts !== undefined) {
    if (!Array.isArray(raw.hosts) || raw.hosts.length === 0) {
      throw err('USER_CONFIG_INVALID',
        `${label}.hosts must be a non-empty array of known hosts`);
    }
    const seen = new Set();
    const hosts = [];
    for (const h of raw.hosts) {
      if (typeof h !== 'string' || !KNOWN_HOSTS.includes(h)) {
        throw err('USER_CONFIG_INVALID',
          `${label}.hosts contains unknown host '${String(h)}'`);
      }
      if (seen.has(h)) {
        throw err('USER_CONFIG_INVALID',
          `${label}.hosts contains duplicate host '${h}'`);
      }
      seen.add(h);
      hosts.push(h);
    }
    out.hosts = hosts;
  }
  if (raw.methodology !== undefined) {
    out.methodology = validateMethodologyMode(
      raw.methodology, `${label}.methodology`);
  }
  if (raw.versioning !== undefined) {
    if (raw.versioning === null || typeof raw.versioning !== 'object'
        || Array.isArray(raw.versioning)) {
      throw err('USER_CONFIG_INVALID', `${label}.versioning must be an object`);
    }
    const v = {};
    for (const [k, val] of Object.entries(raw.versioning)) {
      if (!VERSIONING_KEYS.includes(k)) {
        throw err('UNKNOWN_KEY',
          `${label}.versioning contains unknown key '${k}'`);
      }
      if (typeof val !== 'boolean') {
        throw err('USER_CONFIG_INVALID',
          `${label}.versioning.${k} must be boolean`);
      }
      v[k] = val;
    }
    out.versioning = v;
  }
  if (raw.preferences !== undefined) {
    if (raw.preferences === null || typeof raw.preferences !== 'object'
        || Array.isArray(raw.preferences)) {
      throw err('USER_CONFIG_INVALID', `${label}.preferences must be an object`);
    }
    const prefs = {};
    for (const [k, val] of Object.entries(raw.preferences)) {
      if (!PREFERENCE_KEYS.includes(k)) {
        throw err('UNKNOWN_KEY',
          `${label}.preferences contains unknown key '${k}'`);
      }
      prefs[k] = trimmedBounded(val, `${label}.preferences.${k}`,
        MAX_PREFERENCE_VALUE);
    }
    out.preferences = prefs;
  }
  if (raw.analytics !== undefined) {
    if (raw.analytics === null || typeof raw.analytics !== 'object'
        || Array.isArray(raw.analytics)) {
      throw err('USER_CONFIG_INVALID', `${label}.analytics must be an object`);
    }
    for (const k of Object.keys(raw.analytics)) {
      if (k !== 'projects') {
        throw err('UNKNOWN_KEY',
          `${label}.analytics contains unknown key '${k}'`);
      }
    }
    if (!Array.isArray(raw.analytics.projects)
        || raw.analytics.projects.length > MAX_ANALYTICS_PROJECTS) {
      throw err('USER_CONFIG_INVALID',
        `${label}.analytics.projects must be an array of at most `
        + `${MAX_ANALYTICS_PROJECTS} entries`);
    }
    const labels = new Set();
    const roots = new Set();
    const projects = raw.analytics.projects.map((p, i) => {
      const pLabel = `${label}.analytics.projects[${i}]`;
      if (p === null || typeof p !== 'object' || Array.isArray(p)) {
        throw err('USER_CONFIG_INVALID', `${pLabel} must be an object`);
      }
      for (const k of Object.keys(p)) {
        if (!ANALYTICS_PROJECT_KEYS.has(k)) {
          throw err('UNKNOWN_KEY', `${pLabel} contains unknown key '${k}'`);
        }
      }
      const labelValue = trimmedBounded(p.label, `${pLabel}.label`,
        MAX_ANALYTICS_LABEL);
      const root = trimmedBounded(p.root, `${pLabel}.root`,
        MAX_ANALYTICS_ROOT);
      if (labels.has(labelValue)) {
        throw err('USER_CONFIG_INVALID',
          `${label}.analytics.projects repeats label '${labelValue}'`);
      }
      if (roots.has(root)) {
        throw err('USER_CONFIG_INVALID',
          `${label}.analytics.projects repeats root '${root}'`);
      }
      labels.add(labelValue);
      roots.add(root);
      return { label: labelValue, root };
    });
    out.analytics = { projects };
  }
  return out;
}

// The one read surface for user-level preferences (285): idioma and hosts
// ride the pre-existing locale/hosts globals; style/model come from the
// preferences namespace. Absent config or fields stay explicit nulls (or
// an empty hosts list) — never invented defaults.
export function effectiveUserPreferences(config) {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    return { locale: null, hosts: [], style: null, model: null };
  }
  return {
    locale: typeof config.locale === 'string' ? config.locale : null,
    hosts: Array.isArray(config.hosts) ? [...config.hosts] : [],
    style: typeof config.preferences?.style === 'string'
      ? config.preferences.style : null,
    model: typeof config.preferences?.model === 'string'
      ? config.preferences.model : null,
  };
}

// Read-only loader. Returns { path, source, exists, config }.
// Missing file -> { exists: false, config: null }.
// Corrupt or symlinked file -> throws USER_CONFIG_MALFORMED / USER_CONFIG_INVALID.
export function loadUserConfig(opts = {}) {
  const { path: cfgPath, source } = resolveUserConfigPath(opts.env);
  if (!cfgPath) {
    return { path: null, source, exists: false, config: null };
  }
  const st = lstatOrNull(cfgPath);
  if (!st) {
    return { path: cfgPath, source, exists: false, config: null };
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('USER_CONFIG_MALFORMED',
      `user config path is not a regular file: ${cfgPath}`);
  }
  const limits = loadLimits();
  const lim = readFileLimited(cfgPath, limits.maxDocumentBytes);
  if (lim.exceeded) {
    throw err('DOCUMENT_TOO_LARGE',
      `user config exceeds ${limits.maxDocumentBytes} bytes`);
  }
  const text = decodeUtf8Strict(lim.content, 'USER_CONFIG_MALFORMED', cfgPath);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw err('USER_CONFIG_MALFORMED', `user config is not valid JSON: ${cfgPath}`);
  }
  return {
    path: cfgPath,
    source,
    exists: true,
    config: validateUserConfig(parsed),
  };
}

// Validates and optionally writes the global user config atomically.
// Preview by default; writes only with apply:true. Refuses symlinks.
/**
 * @param {any} input
 * @param {{ apply?: boolean, env?: NodeJS.ProcessEnv }} [options]
 */
export function saveUserConfig(input, { apply = false, env } = {}) {
  const normalized = validateUserConfig(
    { schemaVersion: 1, ...input }, 'userConfig');
  const { path: cfgPath, source } = resolveUserConfigPath(env);
  if (!cfgPath) {
    throw err('USER_CONFIG_DISABLED',
      'user config is disabled via SCOPEGRAIN_USER_CONFIG');
  }
  const st = lstatOrNull(cfgPath);
  if (st && (st.isSymbolicLink() || !st.isFile())) {
    throw err('USER_CONFIG_MALFORMED',
      `refusing to overwrite non-regular user config path: ${cfgPath}`);
  }
  if (!apply) {
    return {
      mode: 'preview',
      applied: false,
      path: cfgPath,
      source,
      existed: st !== null,
      config: normalized,
    };
  }
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  const tmp = `${cfgPath}.tmp-${crypto.randomBytes(8).toString('hex')}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(normalized, null, 2) + '\n',
      { flag: 'wx' });
    renameSyncWithRetry(tmp, cfgPath);
  } finally {
    try { if (lstatOrNull(tmp)) fs.unlinkSync(tmp); } catch { /* noop */ }
  }
  return {
    mode: 'applied',
    applied: true,
    path: cfgPath,
    source,
    existed: st !== null,
    config: normalized,
  };
}
