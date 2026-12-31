// SPDX-License-Identifier: Apache-2.0
// Unified mutable-owned persistence flow (A-04): the four mutable record
// domains (task, approval, session, workspace/areas) share one construction
// contract - enrolled workspace, explicit area grants, journal-backed CAS and
// per-record proof - so CLI/MCP consumers can route each domain through one
// model instead of ad-hoc legacy/owned branches.
//
// Routing is strictly explicit: legacy records are never adopted and no
// caller is switched to owned storage implicitly. `resolveOwnedFlowRoute`
// states that contract for command surfaces; `createOwnedFlowStores` builds
// the four stores together with one validated grant. The stores themselves
// keep their existing per-domain surfaces and fail-closed proofs.
import { err } from './errors.mjs';
import { assertRecordObject, recordAreaIds } from './record-ownership-data.mjs';
import { createOwnedTaskStore } from './transition.mjs';
import { createOwnedApprovalStore } from './approvals.mjs';
import { createOwnedSessionStore } from './sessions.mjs';
import {
  createOwnedWorkspaceStore, getWorkspace,
} from './workspaces.mjs';

export const OWNED_FLOW_INPUT = 'INVALID_OWNED_FLOW_INPUT';

// Single domain table consumed by docs, tests and future CLI/MCP wiring.
export const MUTABLE_OWNED_DOMAINS = Object.freeze([
  Object.freeze({
    domain: 'task',
    sourceKind: 'task',
    store: 'createOwnedTaskStore',
    methods: Object.freeze(['prepare', 'create', 'get', 'transition']),
  }),
  Object.freeze({
    domain: 'approval',
    sourceKind: 'approval',
    store: 'createOwnedApprovalStore',
    methods: Object.freeze(['prepare', 'create', 'get', 'answer']),
  }),
  Object.freeze({
    domain: 'session',
    sourceKind: 'session',
    store: 'createOwnedSessionStore',
    methods: Object.freeze([
      'prepare', 'create', 'prepareRecord', 'record', 'get', 'resume',
    ]),
  }),
  Object.freeze({
    domain: 'workspace',
    sourceKind: 'workspace',
    store: 'createOwnedWorkspaceStore',
    methods: Object.freeze(['prepare', 'update', 'get']),
  }),
]);

export function normalizeOwnedFlowOptions(options) {
  assertRecordObject(options, ['areaIds', 'owned'], [], OWNED_FLOW_INPUT,
    'owned flow options');
  const areaIds = recordAreaIds(options.areaIds, OWNED_FLOW_INPUT,
    'owned flow options').sort();
  if (options.owned !== undefined && typeof options.owned !== 'boolean') {
    throw err(OWNED_FLOW_INPUT, 'owned flow options.owned must be a boolean');
  }
  return {
    areaIds,
    ...(options.owned === undefined ? {} : { owned: options.owned }),
  };
}

// Enrolled workspace areas available to a flow consumer; null means no
// workspace descriptor exists (not enrolled), never an invented grant list.
export function ownedFlowAreas(ctx) {
  try {
    return getWorkspace(ctx).areas.map((area) => area.id);
  } catch (e) {
    if (e && e.code === 'WORKSPACE_NOT_FOUND') return null;
    throw e;
  }
}

// Explicit routing decision for record-creating commands/API: absent or
// false keeps the historical legacy path byte-identical; true selects the
// owned mutable stores only for newly created records.
export function resolveOwnedFlowRoute(options = {}) {
  assertRecordObject(options, ['owned'], [], OWNED_FLOW_INPUT,
    'owned flow route options');
  if (options.owned === undefined || options.owned === false) {
    return Object.freeze({
      mode: 'legacy',
      reason: 'default-legacy-no-implicit-adoption',
      fix: 'pass --owned (CLI) / owned:true (MCP) to opt in for new records '
        + 'after workspace enrollment',
    });
  }
  if (options.owned !== true) {
    throw err(OWNED_FLOW_INPUT,
      'owned flow route options.owned must be a boolean');
  }
  return Object.freeze({
    mode: 'owned',
    reason: 'explicit-opt-in',
    requiresWorkspace: true,
  });
}

// CLI/MCP convenience: build the four stores with the enrolled workspace's
// area list as the local grant. It never creates or adopts a workspace: an
// unenrolled project fails closed with WORKSPACE_NOT_FOUND and an empty or
// malformed workspace fails closed through createOwnedFlowStores validation.
export function createOwnedFlowForWorkspace(ctx) {
  const workspace = getWorkspace(ctx);
  return createOwnedFlowStores(ctx, {
    areaIds: workspace.areas.map((area) => area.id),
  });
}

// Build all four mutable stores under one validated area grant. Construction
// validates the workspace enrollment and grant eagerly (the workspace store
// binds first), so a consumer fails closed before any domain write.
export function createOwnedFlowStores(ctx, options) {
  const normalized = normalizeOwnedFlowOptions(options);
  const storeOptions = { areaIds: [...normalized.areaIds] };
  const workspace = createOwnedWorkspaceStore(ctx, storeOptions);
  const stores = {
    areaIds: Object.freeze([...normalized.areaIds]),
    task: createOwnedTaskStore(ctx, storeOptions),
    approval: createOwnedApprovalStore(ctx, storeOptions),
    session: createOwnedSessionStore(ctx, storeOptions),
    workspace,
  };
  return Object.freeze(stores);
}
