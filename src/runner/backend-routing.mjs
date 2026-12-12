// SPDX-License-Identifier: Apache-2.0
// Per-task backend routing (task 410) over the task-372 sandbox interface.
//
// Each task/plan record declares where it may run — `local`, `ssh` or
// `cloud` — and the runner honors that declaration exactly:
// - undeclared -> the project record's declaration when present, else
//   `local` (the only backend with a real provider today);
// - declared backend with no registered provider -> typed
//   BACKEND_UNAVAILABLE block;
// - declared backend whose provider rejects
//   SANDBOX_PROVIDER_NOT_IMPLEMENTED (the 372 remote stub) -> the stub's
//   diagnosis surfaces as BACKEND_PROVIDER_NOT_IMPLEMENTED, actionable.
//
// There is deliberately NO fallback field: a blocked task is never
// silently relocated to local (or anywhere else). Running it elsewhere
// requires changing the declaration in the task record itself, which is
// the registered decision the contract asks for. Rule objects carrying
// unknown keys (fallback/downgrade included) are configuration errors.
//
// The declaration lives in the record, not in global config:
//   { backend: 'ssh', endpoint: 'ssh://host.invalid' }        (direct)
//   { routing: { backend: 'cloud', endpoint: 'acct-1' } }      (nested)
// Exactly one of the two forms may be present. `remote` is accepted as
// an alias of `ssh` (the 372 provider name); routing backends are the
// contract vocabulary local/ssh/cloud — `docker` is a sandbox provider
// substrate, not a routing backend, and is rejected here.
//
// This module owns routing only. The verifier policy module of the
// parallel lane (task 369) is a disjoint file and is not touched here.
import { createLocalSandboxProvider } from './local-provider.mjs';
import { SANDBOX_ERROR_CODES } from './sandbox.mjs';
import { createRemoteSandboxProvider } from './stub-providers.mjs';

export const BACKEND_ROUTING_BACKENDS = Object.freeze(['local', 'ssh', 'cloud']);
export const DEFAULT_BACKEND = 'local';
export const BACKEND_PROVIDER_NAMES = Object.freeze({
  local: 'local', ssh: 'remote', cloud: 'cloud',
});

export const BACKEND_ROUTING_ERROR_CODES = Object.freeze({
  INVALID_RULE: 'BACKEND_ROUTING_INVALID_RULE',
  BACKEND_UNAVAILABLE: 'BACKEND_ROUTING_BACKEND_UNAVAILABLE',
  PROVIDER_NOT_IMPLEMENTED: 'BACKEND_ROUTING_PROVIDER_NOT_IMPLEMENTED',
});

export class BackendRoutingError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'BackendRoutingError';
    this.code = code;
    this.requestedBackend = details.requestedBackend ?? null;
    this.providerName = details.providerName ?? null;
    this.causeCode = details.causeCode ?? null;
    if (details.cause) this.cause = details.cause;
  }
}

const RULE_KEYS = new Set(['backend', 'endpoint']);
const BACKEND_ALIASES = new Map([['remote', 'ssh']]);

function isPlainRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalidRule(message) {
  return new BackendRoutingError(BACKEND_ROUTING_ERROR_CODES.INVALID_RULE, message);
}

function normalizeBackendName(raw) {
  if (typeof raw !== 'string') {
    throw invalidRule(`backend rule backend must be a string, got ${typeof raw}`);
  }
  const lowered = raw.trim().toLowerCase();
  const backend = BACKEND_ALIASES.get(lowered) ?? lowered;
  if (!BACKEND_ROUTING_BACKENDS.includes(backend)) {
    throw invalidRule(
      `unknown backend "${raw}": routing backends are `
      + `${BACKEND_ROUTING_BACKENDS.join(', ')} (declare one in the task record)`);
  }
  return backend;
}

function normalizeEndpoint(raw, backend) {
  if (raw === undefined || raw === null) {
    if (backend === 'ssh') {
      throw invalidRule(
        'ssh backend requires an endpoint (target host) declared in the task record');
    }
    return null;
  }
  if (typeof raw !== 'string' || raw.trim() === '' || raw.includes('\0') || /\s/.test(raw)) {
    throw invalidRule('backend rule endpoint must be a non-empty string without whitespace');
  }
  if (backend === 'local') {
    throw invalidRule('local backend does not accept an endpoint; drop it from the declaration');
  }
  return raw.trim();
}

/**
 * Validate and normalize a single backend rule (string, or
 * `{ backend, endpoint? }`). `undefined`/`null` yield the default
 * local rule. Pure: throws BackendRoutingError INVALID_RULE on any
 * malformed declaration, with no side effects.
 * @returns {{ backend: string, endpoint: string|null }}
 */
export function normalizeBackendRule(rule) {
  if (rule === undefined || rule === null) {
    return { backend: DEFAULT_BACKEND, endpoint: null };
  }
  if (typeof rule === 'string') {
    const backend = normalizeBackendName(rule);
    return { backend, endpoint: normalizeEndpoint(undefined, backend) };
  }
  if (!isPlainRecord(rule)) {
    throw invalidRule('backend rule must be a string or an object { backend, endpoint? }');
  }
  for (const key of Object.keys(rule)) {
    if (!RULE_KEYS.has(key)) {
      throw invalidRule(
        `unknown backend rule key "${key}": only backend/endpoint are declared; `
        + 'fallback or relocation to another backend is not supported — '
        + 'change the backend declaration in the task record instead');
    }
  }
  if (!('backend' in rule) || rule.backend === undefined) {
    throw invalidRule('backend rule object requires a backend');
  }
  const backend = normalizeBackendName(rule.backend);
  return { backend, endpoint: normalizeEndpoint(rule.endpoint, backend) };
}

/**
 * Extract the declared rule from a task/plan (or project) record.
 * Returns the normalized rule, or null when the record declares none
 * (so callers can fall through task -> project -> default). Throws
 * INVALID_RULE for malformed or ambiguous (both-forms) declarations.
 * @returns {{ backend: string, endpoint: string|null } | null}
 */
export function extractBackendRule(record) {
  if (record === undefined || record === null) return null;
  if (!isPlainRecord(record)) {
    throw invalidRule('backend declaration must travel in a task/plan record object');
  }
  const hasBackend = record.backend !== undefined;
  const hasRouting = record.routing !== undefined;
  if (hasBackend && hasRouting) {
    throw invalidRule(
      'ambiguous backend declaration: declare backend in exactly one place '
      + '(record.backend or record.routing), not both');
  }
  if (hasBackend) {
    const rule = { backend: record.backend };
    if (record.endpoint !== undefined) rule.endpoint = record.endpoint;
    return normalizeBackendRule(rule);
  }
  if (hasRouting) return normalizeBackendRule(record.routing);
  return null;
}

function defaultProviders() {
  return {
    local: createLocalSandboxProvider(),
    ssh: createRemoteSandboxProvider(),
    cloud: null, // no cloud provider is wired in the 372 slice
  };
}

function registryWith(providers) {
  if (providers === undefined || providers === null) return defaultProviders();
  if (!isPlainRecord(providers)) {
    throw invalidRule('providers registry must be an object keyed by routing backend');
  }
  for (const key of Object.keys(providers)) {
    if (!BACKEND_ROUTING_BACKENDS.includes(key)) {
      throw invalidRule(
        `unknown backend "${key}" in providers registry: routing backends are `
        + `${BACKEND_ROUTING_BACKENDS.join(', ')}`);
    }
  }
  return { ...defaultProviders(), ...providers };
}

/**
 * Resolve the backend for a task: task record declaration first, then
 * the project record's, then the local default. Returns the rule plus
 * the selected provider. Throws INVALID_RULE for bad declarations and
 * BACKEND_UNAVAILABLE when the resolved backend has no provider wired.
 */
export function resolveBackendForTask({ task, project, providers } = {}) {
  const rule = extractBackendRule(task)
    ?? extractBackendRule(project)
    ?? { backend: DEFAULT_BACKEND, endpoint: null };
  const registry = registryWith(providers);
  const provider = registry[rule.backend];
  const expectedName = BACKEND_PROVIDER_NAMES[rule.backend];
  if (provider === null || provider === undefined) {
    throw new BackendRoutingError(
      BACKEND_ROUTING_ERROR_CODES.BACKEND_UNAVAILABLE,
      `backend "${rule.backend}" is declared but no provider is wired for it `
      + `in this installation (expected provider "${expectedName}"); the task is `
      + 'blocked, not relocated — wire a real provider or change the backend '
      + 'declaration in the task record (registered decision)',
      { requestedBackend: rule.backend, providerName: expectedName });
  }
  if (typeof provider !== 'object' || typeof provider.create !== 'function') {
    throw invalidRule(
      `registered provider for backend "${rule.backend}" does not implement create()`);
  }
  const providerName = typeof provider.name === 'string' && provider.name !== ''
    ? provider.name
    : expectedName;
  return { backend: rule.backend, endpoint: rule.endpoint, provider, providerName };
}

async function createForResolution(resolved, spec) {
  try {
    return await resolved.provider.create(spec);
  } catch (e) {
    if (e && e.code === SANDBOX_ERROR_CODES.PROVIDER_NOT_IMPLEMENTED) {
      throw new BackendRoutingError(
        BACKEND_ROUTING_ERROR_CODES.PROVIDER_NOT_IMPLEMENTED,
        `backend "${resolved.backend}" (provider "${resolved.providerName}") is `
        + `declared but not implemented in this slice: ${e.message} The task `
        + 'was NOT relocated to another backend; wire a real provider for '
        + `"${resolved.backend}" or change the backend declaration in the task `
        + 'record (registered decision)',
        {
          requestedBackend: resolved.backend,
          providerName: resolved.providerName,
          causeCode: e.code,
          cause: e,
        });
    }
    throw e;
  }
}

/**
 * Resolve a task's backend and create its sandbox through the selected
 * provider. Blocked/not-implemented backends reject typed and create
 * nothing anywhere; other provider failures propagate unwrapped.
 */
export async function createSandboxForTask({ task, project, providers, spec } = {}) {
  const resolved = resolveBackendForTask({ task, project, providers });
  const handle = await createForResolution(resolved, spec);
  return {
    backend: resolved.backend,
    endpoint: resolved.endpoint,
    providerName: resolved.providerName,
    handle,
  };
}

/**
 * Resolve, create, exec one declared job and destroy the sandbox.
 * No path executes a job without a resolved backend: resolution,
 * availability and create failures reject before exec is reached.
 */
export async function runJobForTask({ task, project, providers, spec, job } = {}) {
  const resolved = resolveBackendForTask({ task, project, providers });
  if (typeof resolved.provider.exec !== 'function') {
    throw invalidRule(
      `registered provider for backend "${resolved.backend}" does not implement exec()`);
  }
  const handle = await createForResolution(resolved, spec);
  let result;
  let failure;
  try {
    result = await resolved.provider.exec(handle, job);
  } catch (e) {
    failure = e;
  }
  try {
    await resolved.provider.destroy?.(handle);
  } catch {
    // Best-effort cleanup: a destroy failure never masks the job outcome.
  }
  if (failure) throw failure;
  return {
    backend: resolved.backend,
    endpoint: resolved.endpoint,
    providerName: resolved.providerName,
    result,
  };
}
