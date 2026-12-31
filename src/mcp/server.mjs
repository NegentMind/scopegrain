// SPDX-License-Identifier: Apache-2.0
// Optional MCP server (stdio). Bound to one project root and one config at
// startup; tools never accept paths. Mutations are bounded CAS/append
// writes under the same locks and validators the CLI path enforces.
// Importing this module does not start the server and does not load the
// optional dependencies.
import path from 'node:path';
import fs from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { toErrorPayload } from '../core/errors.mjs';
import {
  MCP_PARITY_CLI_ONLY, mcpParityForProfile, resolveMcpToolProfile,
} from '../core/mcp-parity.mjs';
export { MCP_PARITY_CLI_ONLY, mcpParityForProfile, resolveMcpToolProfile };
import { decodeUtf8Strict } from '../core/fsx.mjs';
import { recordMcpToolUse } from '../core/surface-usage-mcp-log.mjs';
import { assertBacklogAssignmentAllowed } from '../core/backlog-freeze.mjs';
import { resolveContext } from '../core/context.mjs';
import { runDoctor } from '../core/doctor.mjs';
import { inspectProject } from '../discovery/inspect.mjs';
import {
  getTask, getTaskForRepair, listTasks, prepareTask, createTask,
  RELATION_KINDS,
} from '../core/tasks.mjs';
import {
  checkAction, updateTaskMeta, transitionTask, evaluateTaskTransition,
  validateTransitionInput, evaluateTaskRepair, repairTaskEvidence,
  validateRepairInput, validateMetaUpdateInput, evaluateTaskMeta,
  validateAuthorizeInput, evaluateTaskAuthorization, authorizeTask,
  validateReassessInput, evaluateTaskReassessment, reassessTask,
} from '../core/transition.mjs';
import { knownStates, loadLimits } from '../core/policy.mjs';
import { validateMethodologyMode } from '../core/config.mjs';
import {
  getActiveTask, resolveTaskRef, stateReleasesActiveTask,
  syncActiveTaskOnTransition,
} from '../core/active.mjs';
import {
  suggestActionSelection, suggestCapabilities,
} from '../core/task-suggest.mjs';
import {
  appendWorklog, readWorklog, listGoals, createGoal, transitionGoal,
  updateGoal, taskMetrics, closeProgressOutcome,
} from '../core/worklog.mjs';
import { catalogDestRel, getResource, loadWorkspaceCatalog } from '../core/catalog.mjs';
import {
  listSkills, searchSkills, showSkill, skillsStatus,
  SKILL_CATEGORIES, SKILL_SCOPES, SKILLS_MANIFEST_LIMITS,
} from '../core/skills-manifest.mjs';
import { diagnoseResource, findResources } from '../core/resource-recovery.mjs';
import { err } from '../core/errors.mjs';
import { buildWorkflowPacket } from '../core/workflows.mjs';
import {
  createOwnedPlanStore, getPlan, listPlans, nextPlanTasks, previewPlan,
  goalRollup,
} from '../core/plans.mjs';
import { selectNextTask } from '../core/readiness.mjs';
import { paginate } from '../core/pagination.mjs';
import { suggestTaskLinks } from '../core/link-suggest.mjs';
import { createNoteStore } from '../core/notes.mjs';
import { NOTE_LINK_KINDS } from '../core/note-data.mjs';
import { proposeMemoryRules } from '../core/memory-rules.mjs';
import { getArtifact } from '../core/artifacts.mjs';
import {
  getSpecification, prepareSpecification, prepareDesign,
} from '../core/specifications.mjs';
import { prepareOutcomeEvidence } from '../core/outcomes.mjs';
import { createOwnedSpecificationStore } from '../core/owned-specifications.mjs';
import { createOwnedDesignStore } from '../core/owned-designs.mjs';
import { createOwnedOutcomeStore } from '../core/owned-outcomes.mjs';
import { createOwnedFlowForWorkspace } from '../core/owned-flow.mjs';
import {
  getApproval, describeApprovalTarget, prepareApproval,
  prepareApprovalAnswer, answerApproval, prepareApprovalBatch,
  answerApprovalBatch, approvalCheckpointSummary,
} from '../core/approvals.mjs';
import { approvalTelemetry } from '../core/approval-telemetry.mjs';
import {
  listVerifyCommands, prepareAddCommand, applyAddCommand,
  prepareApproveCommand, applyApproveCommand, runVerifyCommand,
} from '../core/verify-commands.mjs';
import {
  getChecklist, listChecklistsDetailed, prepareChecklist,
  markChecklistItem, validateChecklistMark, MAX_CHECKLIST_ITEMS,
} from '../core/checklists.mjs';
import { finishCreation } from '../core/creation.mjs';
import { checkMethodology } from '../core/methodology.mjs';
import { getSession, resumeSession } from '../core/sessions.mjs';
import { bindWorkspace, getWorkspace } from '../core/workspaces.mjs';
import { callVantaDBTool, getVantaDBRecord, requireVantaDBConfig,
  vantaDBContext, vantaDBStatus }
  from '../integrations/vantadb-runtime.mjs';
import { recordRehydration } from '../integrations/vantadb-rehydrate.mjs';
import { assembleContextPacket } from '../core/context-packet.mjs';
import { buildMcpInventory } from '../core/mcp-inventory.mjs';
import {
  applyMigration, createMigration, inspectMigration,
  prepareMigrationApply, prepareMigrationCreate,
} from '../core/migrations.mjs';
import {
  applyRegisterTool, applyRemoveTool, discoverTools, listTools,
  prepareRegisterTool, prepareRemoveTool, showTool,
} from '../core/tools-registry.mjs';

const PROTOCOL_NOTE = 'stdout is reserved for MCP protocol; logs go to stderr';

const READ_ONLY = {
  readOnlyHint: true, destructiveHint: false, openWorldHint: false,
  idempotentHint: true,
};
// Read semantics, but the handler spawns the enrolled vantadb-server
// binary and sends data to the configured memory backend — it reaches
// an external (non-file) world, so openWorldHint must honestly say so.
const READ_BACKEND = {
  readOnlyHint: true, destructiveHint: false, openWorldHint: true,
  idempotentHint: true,
};
const WRITE_LOCAL = {
  readOnlyHint: false, destructiveHint: false, openWorldHint: false,
  idempotentHint: false,
};
// Discard semantics: these transitions can shelve/drop work
// (discarded|cancelled dispositions, dropped goals), so they carry
// destructiveHint even though the write itself is a bounded CAS patch.
const WRITE_DISCARD = {
  readOnlyHint: false, destructiveHint: true, openWorldHint: false,
  idempotentHint: false,
};
// Worklog logs agents may append to directly. 'goals' stays excluded:
// goal records need generated ids, so they go through the goal tools.
const WORKLOG_APPEND = ['lessons', 'outcomes', 'progress', 'activity'];
const WORKLOG_READ = [...WORKLOG_APPEND, 'goals'];
const DISPOSITION_KINDS =
  ['deferred', 'icebox', 'future', 'discarded', 'cancelled', 'active'];
const STEP_STATUSES = ['pending', 'done', 'skipped'];
// Goals V2 lifecycle; mirrors core/worklog.mjs:31-34 (parity-tested).
const GOAL_STATUSES = [
  'open', 'achieved', 'dropped',
  'proposed', 'active', 'at-risk', 'verifying', 'stalled', 'abandoned',
];
// Closed V2 field domains; mirrors core/worklog.mjs:42-43.
const GOAL_PRIORITIES = ['p0', 'p1', 'p2', 'p3'];
const GOAL_MODALITIES = ['milestone', 'continuous'];

// MCP tool profiles (task 752): 'full' advertises every registered tool
// (the historic default — installed clients keep working unchanged);
// 'core' advertises only the daily lifecycle subset, so a session does
// not pay the full schema listing. Selection precedence: explicit
// profile option / --tools flag > SCOPEGRAIN_MCP_TOOLS env > 'full'.
// CORE_TOOL_NAMES is the justified daily set; tests/mcp-profiles.test.mjs
// pins both profiles (counts, absence of non-core tools, live handlers).
export const MCP_TOOL_PROFILES = ['full', 'core'];
export const CORE_TOOL_NAMES = [
  'scopegrain_context',
  'scopegrain_status',
  'scopegrain_list_tasks',
  'scopegrain_get_task',
  'scopegrain_next_task',
  'scopegrain_task_create',
  'scopegrain_task_transition',
  'scopegrain_task_meta',
  'scopegrain_task_disposition',
  'scopegrain_check_action',
  'scopegrain_memory_read',
  'scopegrain_memory_add',
  'scopegrain_note_create',
  'scopegrain_note_get',
  'scopegrain_note_list',
  'scopegrain_note_search',
  'scopegrain_plan_next',
  'scopegrain_catalog_list',
  'scopegrain_catalog_get',
  'scopegrain_workflow_packet',
  'scopegrain_skills_search',
  'scopegrain_verify_list',
  'scopegrain_verify_add',
  'scopegrain_verify_approve',
  'scopegrain_verify_run',
];
const CORE_TOOL_SET = new Set(CORE_TOOL_NAMES);
// Progressive-disclosure meta-tool (task 753), advertised only in the
// core profile (full keeps the exact 79-tool contract). See the
// discovery descriptor in createMCPTools and createMCPServer.
export const DISCOVERY_TOOL_NAME = 'scopegrain_find_tool';

// Task 400 backlog freeze (surface guard): the rule itself lives in
// src/core/backlog-freeze.mjs, shared with the CLI and the viewer
// data-edit surfaces. Handlers assert it before createTask/updateTaskMeta
// runs, against the pre-operation store.

// Tool-argument bounds. The stdio transport parses a whole JSON-RPC line
// before validation, so caps live in BOTH layers: per-field zod maxLength
// (advertised in tools/list) and a serialized-args ceiling in strictify
// (direct handler calls bypass zod entirely). Every legit arg is far below
// these values (UUID 36, sha256 64, plan key <= 64).
const MAX_ARG_CHARS = 4096;
const MAX_ARGS_BYTES = 65536;

// list_tasks response bound (task 97e0e148): summary rows by default and a
// hard serialized-payload ceiling so the listing can never approach the
// multi-megabyte full-archive response.
export const MCP_LIST_TASKS_MAX_LIMIT = 200;
export const MCP_LIST_TASKS_MAX_BYTES = 65536;
const TASK_PRIORITIES_LIST = ['p0', 'p1', 'p2', 'p3', 'backlog'];

function taskSummaryRow(task) {
  return {
    id: task.id, title: task.title, state: task.state,
    priority: task.priority ?? null, updatedAt: task.updatedAt,
  };
}

// HTTP transport bounds mirror the local API server (BAJA-3 parity): 10s
// headers, 30s whole request, 5s keep-alive and 64 connections, plus the
// same bounded request-body reader cap.
export const MCP_HTTP_HEADERS_TIMEOUT_MS = 10000;
export const MCP_HTTP_REQUEST_TIMEOUT_MS = 30000;
export const MCP_HTTP_KEEP_ALIVE_TIMEOUT_MS = 5000;
export const MCP_HTTP_MAX_CONNECTIONS = 64;
export const MCP_WRITE_TOKEN_HEADER = 'x-scopegrain-write-token';
const MCP_BODY_ENVELOPE_SLACK = 8192;

function resolveMcpWriteToken(supplied, allowWrite) {
  if (allowWrite !== true) return null;
  if (typeof supplied === 'string' && supplied !== '') return supplied;
  return randomBytes(32).toString('hex');
}

function mcpWriteTokenMatches(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') {
    return false;
  }
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function textResult(value) {
  return {
    content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    structuredContent: value === null || typeof value !== 'object'
        || Array.isArray(value) ? { result: value } : value,
  };
}

function errorResult(e) {
  const payload = { error: toErrorPayload(e) };
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

function wrap(fn) {
  return async (args) => {
    try {
      return textResult(await fn(args || {}));
    } catch (e) {
      return errorResult(e);
    }
  };
}

// Untrusted-provenance marking (indirect prompt-injection surface): tools
// whose payloads carry verbatim bytes authored outside the harness —
// catalog resource bodies, workspace snapshot text, worklog entries,
// VantaDB backend records — get the mark at BOTH levels the wire format
// supports: `_meta` on the result and on each content block (SDK 1.x
// schemas carry it through), plus `trust`/`source` fields injected into
// the serialized payload so the mark reaches the model even when the
// client drops `_meta`. Non-object payloads are enveloped so the mark
// always lands.
function untrustedResult(value, source) {
  const meta = {
    'scopegrain/trust': 'untrusted', 'scopegrain/source': source,
  };
  const marked = value === null || typeof value !== 'object'
      || Array.isArray(value)
    ? { result: value, trust: 'untrusted', source }
    : { ...value, trust: 'untrusted', source };
  return {
    _meta: meta,
    content: [{ type: 'text', text: JSON.stringify(marked, null, 2),
      _meta: meta }],
    structuredContent: marked,
  };
}

function wrapUntrusted(source, fn) {
  return async (args) => {
    try {
      return untrustedResult(await fn(args || {}), source);
    } catch (e) {
      return errorResult(e);
    }
  };
}

// The resource counterpart of untrustedResult: the same dual-level mark
// (result `_meta`, content-block `_meta`, plus trust/source fields inside
// the serialized JSON payload) for read-only MCP resources.
function untrustedResource(uri, value, source) {
  const meta = {
    'scopegrain/trust': 'untrusted', 'scopegrain/source': source,
  };
  const marked = value === null || typeof value !== 'object'
      || Array.isArray(value)
    ? { result: value, trust: 'untrusted', source }
    : { ...value, trust: 'untrusted', source };
  return {
    _meta: meta,
    contents: [{
      uri: uri.href, mimeType: 'application/json',
      text: JSON.stringify(marked, null, 2),
      _meta: meta,
    }],
  };
}

// Strict input: unknown tool arguments are rejected at the handler level,
// not silently stripped by schema parsing. The serialized-args ceiling is
// checked first - it also covers direct handler calls that skip zod.
function strictify(tools) {
  for (const t of tools) {
    const allowed = new Set(Object.keys(t.config.inputSchema ?? {}));
    const inner = t.handler;
    t.handler = async (args) => {
      let argBytes;
      try {
        argBytes = Buffer.byteLength(JSON.stringify(args ?? {}), 'utf8');
      } catch {
        return errorResult(
          err('INVALID_ARGS', 'tool arguments are not JSON-serializable'));
      }
      if (argBytes > MAX_ARGS_BYTES) {
        return errorResult(err('INVALID_ARGS',
          `tool arguments exceed ${MAX_ARGS_BYTES} bytes`));
      }
      for (const k of Object.keys(args || {})) {
        if (!allowed.has(k)) {
          return errorResult(
            err('INVALID_ARGS', `unknown tool argument '${k}'`));
        }
      }
      return inner(args);
    };
  }
  return tools;
}

// Best-effort JSON Schema for a descriptor's input shape, used by the
// discovery meta-tool. zod v4 exposes z.toJSONSchema; older zod needs
// the optional zod-to-json-schema package. Returns null when neither is
// available (the meta-tool then reports argument names only).
async function toolInputSchemaJson(z, tool) {
  const shape = tool.config.inputSchema ?? {};
  try {
    if (typeof z.toJSONSchema === 'function') {
      return z.toJSONSchema(z.object(shape));
    }
  } catch { /* fall through to the optional converter */ }
  try {
    const mod = await import('zod-to-json-schema');
    const convert = /** @type {any} */ (mod.zodToJsonSchema ?? mod.default);
    return convert(z.object(shape), { $refStrategy: 'none' });
  } catch {
    return null;
  }
}

// Tool descriptors shared by the real server and tests. Every handler closes
// over the bound ctx; no tool argument can redirect to another path.
// `allowWrite: false` (the HTTP transport without its opt-in) replaces every
// write handler (readOnlyHint:false — WRITE_LOCAL/WRITE_DISCARD) with a typed
// WRITE_DISABLED refusal before any backend call; read tools are untouched.
// Default (stdio and direct handler probes) keeps writes enabled, so the
// stdio transport's behavior is unchanged. `profile` selects the advertised
// tool set ('full' = all 79, the default; 'core' = CORE_TOOL_NAMES plus the
// scopegrain_find_tool discovery meta-tool); descriptors for direct callers
// are filtered the same way, and `activateTool` (server-bound) lets the
// meta-tool enable a pending tool in the live session.
/**
 * @param {any} ctx
 * @param {any} z
 * @param {{ allowWrite?: boolean, profile?: string, activateTool?: any,
 *   installRoot?: string }} [options]
 */
export function createMCPTools(ctx, z,
  { allowWrite = true, profile, activateTool, installRoot } = {}) {
  const resolvedProfile = resolveMcpToolProfile({ profile });
  const OBJECT = z.object({}).passthrough();
  const TASK = z.object({
    id: z.string(), title: z.string(), state: z.string(),
    revision: z.number().int(),
  }).passthrough();
  const APPLIED_TASK = z.object({
    mode: z.enum(['dry-run', 'applied']), applied: z.boolean(), task: TASK,
  }).passthrough();
  const MODE = z.enum(['dry-run', 'applied']);
  const ARTIFACT = z.object({
    schemaVersion: z.number().int().min(1).max(2),
    id: z.string(), kind: z.string(), title: z.string(),
    body: z.string(), references: z.array(z.string()),
    createdAt: z.string(), data: z.record(z.unknown()).optional(),
  }).passthrough();
  const APPROVAL_TARGET = z.object({
    kind: z.enum(['artifact', 'task', 'plan']), id: z.string(),
    digest: z.string(), artifactKind: z.string().optional(),
  }).passthrough();
  const APPROVAL_SCOPE = z.object({
    paths: z.array(z.string()), effects: z.array(z.string()),
  }).passthrough();
  const APPROVAL = z.object({
    schemaVersion: z.number().int(), id: z.string(),
    revision: z.number().int(), status: z.string(),
    target: APPROVAL_TARGET, scope: APPROVAL_SCOPE,
    question: z.string(), notice: z.string(),
    options: z.array(z.record(z.unknown())),
    createdAt: z.string(), updatedAt: z.string(),
    history: z.array(z.record(z.unknown())),
  }).passthrough();
  const APPROVAL_BATCH = z.object({
    schemaVersion: z.number().int(),
    policy: z.object({
      file: z.string(), rules: z.number().int(),
    }).passthrough(),
    items: z.array(z.record(z.unknown())),
    summary: z.record(z.unknown()),
    malformed: z.array(z.record(z.unknown())),
    truncated: z.boolean(),
  }).passthrough();
  const CHECKLIST_ITEM = z.object({
    id: z.string(), text: z.string(),
    status: z.enum(['pending', 'pass', 'fail', 'na']),
    note: z.string().nullable(),
  }).passthrough();
  const CHECKLIST = z.object({
    schemaVersion: z.number().int(), id: z.string(), taskId: z.string(),
    title: z.string(), items: z.array(CHECKLIST_ITEM),
    revision: z.number().int(), createdAt: z.string(),
    updatedAt: z.string(),
  }).passthrough();
  const VERIFY_COMMAND = z.object({
    id: z.string(), command: z.string(), argv: z.array(z.string()),
    cwd: z.string(), source: z.enum(['declared', 'inferred']),
    approved: z.boolean(), fingerprint: z.string(),
    evidence: z.string().nullable(), createdAt: z.string(),
    approvedAt: z.string().nullable(),
    exeRealpath: z.string().nullable(),
  }).passthrough();
  const VERIFY_RUN = z.object({
    id: z.string(), command: z.string(), argv: z.array(z.string()),
    cwd: z.string(), status: z.enum(['exit', 'signal', 'timeout']),
    code: z.number().int().nullable(), signal: z.string().nullable(),
    durationMs: z.number().int(), truncated: z.boolean(),
    stdout: z.string(), stderr: z.string(),
    runEvidence: z.record(z.unknown()).optional(),
    asserts: z.record(z.unknown()).optional(),
  }).passthrough();
  const MCP_PARITY = z.object({
    schemaVersion: z.number().int(),
    profile: z.enum(['full', 'core']),
    fullTaskFlowViaMcp: z.boolean(),
    fullTaskFlowScope: z.string(),
    shellFallbackRequired: z.boolean(),
    discovery: z.object({
      mode: z.enum(['direct', 'progressive']),
      tool: z.string().nullable(),
      activateArgument: z.string().nullable(),
      note: z.string(),
    }).passthrough().optional(),
    cliOnly: z.array(z.object({
      capability: z.string(), command: z.string(), reason: z.string(),
      needsShell: z.boolean(), whenRequired: z.string(),
    }).passthrough()),
  }).passthrough();
  const GOAL_METRIC = z.object({
    name: z.string().max(MAX_ARG_CHARS),
    operator: z.enum(['lt', 'lte', 'eq', 'gte', 'gt']),
    target: z.union([z.string().max(MAX_ARG_CHARS), z.number()]),
    current: z.union([z.string().max(MAX_ARG_CHARS), z.number()]).nullable()
      .optional(),
    source: z.string().max(MAX_ARG_CHARS).optional(),
  }).strict();
  const GOAL_METRIC_OR_STRING = z.union([
    z.string().max(MAX_ARG_CHARS), GOAL_METRIC,
  ]);
  const TASK_META_SET = z.object({
    backlog: z.unknown().optional(),
    priority: z.unknown().optional(),
    severity: z.unknown().optional(),
    type: z.unknown().optional(),
    effort: z.unknown().optional(),
    estimate: z.unknown().optional(),
    source: z.unknown().optional(),
    relations: z.unknown().optional(),
    dependsOn: z.unknown().optional(),
    goalIds: z.unknown().optional(),
    analysis: z.unknown().optional(),
    steps: z.unknown().optional(),
    notes: z.unknown().optional(),
    skills: z.unknown().optional(),
    uncertainty: z.unknown().optional(),
    allowedTools: z.unknown().optional(),
    requiredCapabilities: z.unknown().optional(),
    agentRole: z.unknown().optional(),
    expectedOutputs: z.unknown().optional(),
    sideEffects: z.unknown().optional(),
    executionType: z.unknown().optional(),
    outputContract: z.unknown().optional(),
    reviewRubric: z.unknown().optional(),
    fallback: z.unknown().optional(),
    contextInheritance: z.unknown().optional(),
    modelTier: z.unknown().optional(),
    directives: z.unknown().optional(),
    sharedContext: z.unknown().optional(),
    dataClassification: z.unknown().optional(),
    budget: z.unknown().optional(),
    tags: z.unknown().optional(),
    blastRadius: z.unknown().optional(),
  }).strict();
  const METHODOLOGY_DATA = z.object({
    schemaVersion: z.literal(1),
    request: z.string().max(MAX_ARG_CHARS),
    intent: z.enum(['change', 'read-only']),
    authorization: z.object({
      status: z.enum(['authorized', 'missing', 'declined']),
      actor: z.string().max(MAX_ARG_CHARS).nullable().optional(),
      reference: z.string().max(MAX_ARG_CHARS).nullable().optional(),
    }).strict(),
    understanding: z.enum(['sufficient', 'insufficient']),
    uncertainty: z.enum(['resolved', 'unresolved']),
    risk: z.enum(['contained', 'named', 'unknown']),
    riskCategories: z.array(z.enum([
      'security', 'data-integrity', 'public-contract', 'concurrency',
      'delivery', 'external-effects', 'verification-gap', 'other',
    ])).max(16),
    continuity: z.enum(['diff-sufficient', 'record-required']),
    evidence: z.array(z.string().max(MAX_ARG_CHARS)).min(1).max(256),
    preferredRoute: z.enum(['auto', 'sdd']).optional(),
  }).strict();
  const RELATION_SET = z.object({
    see: z.array(z.string().max(MAX_ARG_CHARS)).max(256).optional(),
    supersedes: z.array(z.string().max(MAX_ARG_CHARS)).max(256).optional(),
    duplicateOf: z.array(z.string().max(MAX_ARG_CHARS)).max(256).optional(),
    blocks: z.array(z.string().max(MAX_ARG_CHARS)).max(256).optional(),
  }).strict();
  const OUTPUT = {
    scopegrain_context: z.object({
      schemaVersion: z.number().int(), generatedAt: z.string(),
      mcpParity: MCP_PARITY.optional(),
    }).passthrough(),
    scopegrain_list_tasks: z.object({
      tasks: z.array(z.object({
        id: z.string(), title: z.string(), state: z.string(),
        revision: z.number().int().optional(),
        priority: z.string().nullable().optional(),
        updatedAt: z.string().optional(),
      }).passthrough()),
      malformed: z.array(z.record(z.unknown())),
    }).passthrough(),
    scopegrain_get_task: z.object({
      id: z.string().optional(),
      title: z.string().optional(),
      state: z.string().optional(),
      revision: z.number().int().optional(),
      record: TASK.optional(),
      ownership: z.record(z.unknown()).optional(),
      locator: z.record(z.unknown()).optional(),
    }).passthrough(),
    scopegrain_task_meta: APPLIED_TASK,
    scopegrain_task_disposition: APPLIED_TASK,
    scopegrain_task_transition: APPLIED_TASK,
    scopegrain_task_repair: APPLIED_TASK,
    scopegrain_task_create: APPLIED_TASK,
    scopegrain_next_task: z.object({
      next: TASK.nullable(), claimed: z.boolean(),
      candidates: z.number().int(),
    }).passthrough(),
    scopegrain_check_action: z.object({
      id: z.string(), state: z.string(), action: z.string(),
      allowed: z.boolean(), permitted: z.array(z.string()),
    }).passthrough(),
    scopegrain_task_suggest: z.object({
      taskId: z.string(), suggestions: z.array(z.record(z.unknown())),
    }).passthrough(),
    scopegrain_task_link_suggest: z.object({
      suggestions: z.array(z.record(z.unknown())),
    }).passthrough(),
    scopegrain_catalog_list: z.object({
      resourceRoot: z.string().nullable(),
      entries: z.array(z.record(z.unknown())),
      aliases: z.array(z.record(z.unknown())),
    }).passthrough(),
    scopegrain_catalog_get: z.object({
      kind: z.string(), id: z.string(), content: z.string(),
    }).passthrough(),
    scopegrain_plan_next: z.object({
      tasks: z.array(z.record(z.unknown())),
    }).passthrough(),
    scopegrain_plan_update: z.object({
      mode: z.enum(['dry-run', 'applied', 'unchanged']),
      record: z.record(z.unknown()),
    }).passthrough(),
    scopegrain_methodology_check: z.object({
      allowed: z.boolean(), issues: z.array(z.record(z.unknown())),
    }).passthrough(),
    scopegrain_memory_status: z.object({
      configured: z.boolean(), binaryPresent: z.boolean(),
      storagePresent: z.boolean(),
      pendingCommittedEvents: z.number().int(),
    }).passthrough(),
    scopegrain_memory_add: z.object({ at: z.string() }).passthrough(),
    scopegrain_memory_read: z.object({
      entries: z.array(z.unknown()),
      malformed: z.array(z.record(z.unknown())), truncated: z.boolean(),
    }).passthrough(),
    scopegrain_note_create: z.object({
      mode: z.enum(['dry-run', 'applied']),
      record: z.record(z.unknown()),
    }).passthrough(),
    scopegrain_note_get: z.object({
      record: z.record(z.unknown()),
    }).passthrough(),
    scopegrain_note_list: z.object({
      notes: z.array(z.record(z.unknown())),
      malformed: z.array(z.record(z.unknown())),
    }).passthrough(),
    scopegrain_note_search: z.object({
      query: z.string(),
      notes: z.array(z.record(z.unknown())),
      malformed: z.array(z.record(z.unknown())),
    }).passthrough(),
    scopegrain_note_links: z.object({
      id: z.string(),
      outbound: z.array(z.record(z.unknown())),
      inbound: z.array(z.record(z.unknown())),
      unresolved: z.array(z.record(z.unknown())),
    }).passthrough(),
    scopegrain_goal_create: z.object({ at: z.string() }).passthrough(),
    scopegrain_goal_transition: z.object({ at: z.string() }).passthrough(),
    scopegrain_goal_update: z.object({
      id: z.string(), at: z.string(), revision: z.number().int(),
    }).passthrough(),
    scopegrain_goal_list: z.object({
      goals: z.array(z.record(z.unknown())),
      malformed: z.array(z.record(z.unknown())),
    }).passthrough(),
    scopegrain_metrics: z.object({
      schemaVersion: z.number().int(), tasks: z.record(z.unknown()),
      verification: z.record(z.unknown()),
      durationMs: z.record(z.unknown()),
      skillOutcomes: z.record(z.unknown()),
      malformed: z.array(z.record(z.unknown())),
    }).passthrough(),
    scopegrain_tools_list: z.object({
      store: z.string(), tools: z.array(z.record(z.unknown())),
    }).passthrough(),
    scopegrain_tools_show: z.object({
      store: z.string(), tool: z.record(z.unknown()),
      entryStatus: z.record(z.unknown()),
    }).passthrough(),
    scopegrain_tools_register: z.object({
      tool: z.record(z.unknown()),
    }).passthrough(),
    scopegrain_tools_remove: z.object({
      tool: z.record(z.unknown()), removed: z.boolean().optional(),
    }).passthrough(),
    scopegrain_tools_discover: z.object({
      store: z.string(), unregistered: z.array(z.record(z.unknown())),
      changed: z.array(z.record(z.unknown())),
    }).passthrough(),
    scopegrain_verify_list: z.object({
      store: z.string(), commands: z.array(VERIFY_COMMAND),
    }).passthrough(),
    scopegrain_verify_add: z.object({
      mode: MODE, applied: z.boolean(), record: VERIFY_COMMAND,
    }).passthrough(),
    scopegrain_verify_approve: z.object({
      mode: MODE, applied: z.boolean(), record: VERIFY_COMMAND,
    }).passthrough(),
    scopegrain_verify_run: VERIFY_RUN,
    scopegrain_approval_target: z.object({
      target: APPROVAL_TARGET, scope: APPROVAL_SCOPE,
    }).passthrough(),
    scopegrain_approval_create: z.object({
      mode: MODE, applied: z.boolean(), approval: APPROVAL,
    }).passthrough(),
    scopegrain_approval_answer: z.object({
      mode: MODE, applied: z.boolean(),
      approval: APPROVAL.optional(), batch: APPROVAL_BATCH.optional(),
    }).passthrough(),
    scopegrain_specification_create: z.object({
      mode: MODE, applied: z.boolean().optional(),
      artifact: ARTIFACT.optional(), record: ARTIFACT.optional(),
      ownershipConfirmed: z.boolean().optional(),
      sourceRel: z.string().optional(), ownershipRel: z.string().optional(),
    }).passthrough(),
    scopegrain_design_create: z.object({
      mode: MODE, applied: z.boolean().optional(),
      artifact: ARTIFACT.optional(), record: ARTIFACT.optional(),
      ownershipConfirmed: z.boolean().optional(),
      sourceRel: z.string().optional(), ownershipRel: z.string().optional(),
    }).passthrough(),
    scopegrain_outcome_create: z.object({
      mode: MODE, applied: z.boolean().optional(),
      artifact: ARTIFACT.optional(), record: ARTIFACT.optional(),
      ownershipConfirmed: z.boolean().optional(),
      sourceRel: z.string().optional(), ownershipRel: z.string().optional(),
    }).passthrough(),
    scopegrain_task_authorize: APPLIED_TASK,
    scopegrain_task_reassess: APPLIED_TASK,
    scopegrain_task_link: APPLIED_TASK,
    scopegrain_task_unlink: APPLIED_TASK,
    scopegrain_checklist_create: z.object({
      mode: MODE, applied: z.boolean(), checklist: CHECKLIST,
    }).passthrough(),
    scopegrain_checklist_get: CHECKLIST,
    scopegrain_checklist_list: z.object({
      checklists: z.array(CHECKLIST),
      malformed: z.array(z.record(z.unknown())),
    }).passthrough(),
    scopegrain_checklist_mark: z.object({
      mode: MODE, applied: z.boolean().optional(),
      checklist: CHECKLIST.optional(), plan: z.record(z.unknown()).optional(),
    }).passthrough(),
    scopegrain_goal_show: z.object({
      goal: z.object({ id: z.string(), title: z.string() }).passthrough(),
      tasks: z.array(z.record(z.unknown())),
      taskCount: z.number().int(),
      counts: z.record(z.number().int()),
      percent: z.number().nullable(),
      plans: z.array(z.record(z.unknown())),
      successMetrics: z.array(z.record(z.unknown())),
      health: z.string().nullable(),
    }).passthrough(),
  };
  const allAreasBinding = () => {
    const workspace = getWorkspace(ctx);
    return bindWorkspace(ctx, {
      areaIds: workspace.areas.map((area) => area.id),
    });
  };
  const noteStore = () => {
    const workspace = getWorkspace(ctx);
    const areaIds = workspace.areas.map((area) => area.id);
    return { store: createNoteStore(ctx, { areaIds, origin: 'local-mcp' }),
      areaIds };
  };
  const previewMeta = (input) => {
    validateMetaUpdateInput(input);
    const evaluated = evaluateTaskMeta(ctx, getTask(ctx, input.id), input);
    return { mode: 'dry-run', applied: false, task: evaluated.next };
  };
  const createTypedOrOwned = async (family, a) => {
    const apply = a.apply === true;
    if (a.owned === true) {
      const workspace = getWorkspace(ctx);
      const areaIds = workspace.areas.map((area) => area.id);
      const store = family === 'specification'
        ? createOwnedSpecificationStore(ctx, { areaIds })
        : family === 'design'
          ? createOwnedDesignStore(ctx, { areaIds })
          : createOwnedOutcomeStore(ctx, { areaIds });
      return apply ? store.create(a.input) : store.prepare(a.input);
    }
    const prepare = family === 'specification' ? prepareSpecification
      : family === 'design' ? prepareDesign : prepareOutcomeEvidence;
    const prepared = prepare(ctx, a.input);
    return finishCreation(ctx, 'artifact', prepared.artifact,
      prepared.file, { '--apply': apply });
  };
  const tools = [
    {
      name: 'scopegrain_inspect',
      config: {
        title: 'Inspect Project',
        description: 'Read-only manifest discovery for the bound project',
        inputSchema: {},
        annotations: READ_ONLY,
      },
      handler: wrap(async () => inspectProject(ctx.projectRoot)),
    },
    {
      name: 'scopegrain_status',
      config: {
        title: 'Project Status',
        description: 'Read-only doctor report for the bound project',
        inputSchema: {},
        annotations: READ_ONLY,
      },
      handler: wrap(async () => runDoctor(ctx)),
    },
    {
      name: 'scopegrain_context',
      config: {
        title: 'Session Context Packet',
        description: 'Session-start packet (instructions, tasks, worklog, '
          + 'goals, journal, rehydration); call first in a session. Spawns '
          + 'enrolled vantadb-server backend unless noVantadb.',
        inputSchema: {
          tail: z.number().int().min(1).max(100).optional()
            .describe('worklog tail (default 5)'),
          timeoutMs: z.number().int().min(1).max(60000).optional(),
          noVantadb: z.boolean().optional(),
          noStructure: z.boolean().optional(),
          structureDebounceMs: z.number().int().min(1).max(3600000).optional()
            .describe('structure cache window ms; omit = read-only rescan'),
          tokenBudget: z.number().int().min(1).max(1000000).optional()
            .describe('adaptive trim budget in estimated tokens'),
          fields: z.string().max(MAX_ARG_CHARS).optional()
            .describe('CSV of top-level packet keys to keep'),
          compact: z.boolean().optional()
            .describe('emit compact JSON without pretty-printing'),
          explain: z.boolean().optional(),
        },
        annotations: READ_BACKEND,
      },
      handler: wrapUntrusted('session-packet', async ({ tail, timeoutMs,
        noVantadb, noStructure, structureDebounceMs, tokenBudget, fields,
        compact, explain }) => {
        const packet = await assembleContextPacket(ctx, { tail, timeoutMs,
          noVantadb, noStructure, structureDebounceMs, tokenBudget, fields,
          compact, explain });
        /** @type {Record<string, any>} */
        let result = { ...packet,
          mcpParity: mcpParityForProfile(resolvedProfile) };
        // Keep CLI --fields parity: project top-level keys of the returned
        // packet after assembly (unknown names are dropped silently, same
        // as the CLI dispatcher).
        if (typeof fields === 'string') {
          const keep = fields.split(',').map((s) => s.trim()).filter(Boolean);
          result = Object.fromEntries(keep
            .filter((k) => Object.hasOwn(result, k))
            .map((k) => [k, result[k]]));
        }
        return result;
      }),
    },
    {
      name: 'scopegrain_list_tasks',
      config: {
        title: 'List Tasks',
        description: 'List tasks page by page (limit/cursor) with state/priority/backlog filters; summary rows by default, full records with summary:false; details via get_task',
        inputSchema: {
          limit: z.number().int().min(1).max(MCP_LIST_TASKS_MAX_LIMIT).optional()
            .describe('page size (default 100, max 200)'),
          cursor: z.string().max(64).optional().describe('page cursor'),
          state: z.string().max(MAX_ARG_CHARS).optional()
            .describe('filter by task state (e.g. PLAN, ACT, VERIFY)'),
          priority: z.enum(TASK_PRIORITIES_LIST).optional()
            .describe('filter by task priority'),
          backlog: z.string().max(MAX_ARG_CHARS).optional()
            .describe('filter by backlog name (null backlog matches default)'),
          summary: z.boolean().optional()
            .describe('summary rows {id,title,state,priority,updatedAt} (default true); false returns full records'),
        },
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('task', async ({
        limit, cursor, state, priority, backlog, summary,
      }) => {
        if (limit !== undefined && (!Number.isSafeInteger(limit)
            || limit < 1)) {
          throw err('INVALID_ARGS', 'limit must be a positive integer');
        }
        if (limit !== undefined && limit > MCP_LIST_TASKS_MAX_LIMIT) {
          throw err('INVALID_ARGS',
            `limit exceeds maximum ${MCP_LIST_TASKS_MAX_LIMIT}`);
        }
        if (state !== undefined && !knownStates().includes(state)) {
          throw err('INVALID_ARGS',
            `unknown task state '${state}'; valid: ${knownStates().join(', ')}`);
        }
        if (priority !== undefined
            && !TASK_PRIORITIES_LIST.includes(priority)) {
          throw err('INVALID_ARGS',
            `unknown priority '${priority}'; valid: ${TASK_PRIORITIES_LIST.join(', ')}`);
        }
        const all = listTasks(ctx);
        let filtered = all.tasks;
        if (state !== undefined) {
          filtered = filtered.filter((t) => t.state === state);
        }
        if (priority !== undefined) {
          filtered = filtered.filter((t) => t.priority === priority);
        }
        if (backlog !== undefined) {
          filtered = filtered.filter(
            (t) => (t.backlog ?? 'default') === backlog);
        }
        let offset = 0;
        if (cursor !== undefined) {
          if (typeof cursor !== 'string' || !/^\d+$/.test(cursor)) {
            throw err('INVALID_ARGS',
              'cursor must be a non-negative integer string');
          }
          offset = Number(cursor);
          if (!Number.isSafeInteger(offset)) {
            throw err('INVALID_ARGS', 'cursor must be a safe integer offset');
          }
        }
        const lim = limit ?? 100;
        const page = filtered.slice(offset, offset + lim);
        const wantSummary = summary !== false;
        const shape = (list) => (wantSummary
          ? list.map(taskSummaryRow) : list);
        let rows = shape(page);
        const nextFor = (count) => {
          // A zero-row page with a non-empty source page means even the
          // first record exceeded the byte ceiling: skip exactly that one.
          const consumed = count === 0 && page.length > 0 ? 1 : count;
          return offset + consumed < filtered.length
            ? String(offset + consumed) : null;
        };
        const build = () => ({
          tasks: rows, malformed: all.malformed,
          nextCursor: nextFor(rows.length),
          total: filtered.length, returned: rows.length,
          summary: wantSummary,
        });
        let result = build();
        // Hard byte ceiling: trim the page from the tail until the wired
        // (pretty-printed, trust-marked) payload fits. A single oversized
        // record is skipped via nextCursor rather than exceeding the cap.
        const renderBytes = (r) => Buffer.byteLength(JSON.stringify({
          ...r, trust: 'untrusted', source: 'task',
        }, null, 2), 'utf8');
        while (rows.length > 0
          && renderBytes(result) > MCP_LIST_TASKS_MAX_BYTES) {
          rows = rows.slice(0, -1);
          result = build();
        }
        if (renderBytes(result) > MCP_LIST_TASKS_MAX_BYTES) {
          result = { ...result, malformed: [] };
        }
        return result;
      }),
    },
    {
      name: 'scopegrain_get_task',
      config: {
        title: 'Get Task',
        description: 'Get task by UUID, or with owned:true the proven owned task record (ownership proof locator)',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS),
          owned: z.boolean().optional()
            .describe('read the journal-backed owned task proof (default false)'),
        },
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('task', async ({ id, owned }) => {
        if (owned === true) {
          const flow = createOwnedFlowForWorkspace(ctx);
          return flow.task.get(id);
        }
        const task = getTask(ctx, id);
        const { taskNextSteps } = await import('../core/next-steps.mjs');
        return { ...task, nextSteps: taskNextSteps(ctx, task) };
      }),
    },
    {
      name: 'scopegrain_check_action',
      config: {
        title: 'Check Action',
        description: 'Check whether policy allows an action in a task state',
        inputSchema: {
          taskId: z.string().max(MAX_ARG_CHARS),
          action: z.string().max(MAX_ARG_CHARS),
        },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ taskId, action }) => checkAction(ctx, taskId, action)),
    },
    {
      name: 'scopegrain_task_suggest',
      config: {
        title: 'Suggest Task Capabilities',
        description: 'Suggest capabilities from task metadata; read-only, never writes task.skills',
        inputSchema: {
          taskId: z.string().max(MAX_ARG_CHARS),
          limit: z.number().int().min(1).max(50).optional().describe('max suggestions (default 5)'),
          action: z.string().max(MAX_ARG_CHARS).optional()
            .describe('optional action id (plan, task-file, implement, ...)'),
        },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ taskId, limit, action }) => {
        const task = resolveTaskRef(ctx, taskId);
        return {
          ...suggestCapabilities(ctx, task, { limit: limit ?? 5 }),
          selection: suggestActionSelection(ctx, task,
            { action: action ?? null }),
        };
      }),
    },
    {
      name: 'scopegrain_task_link_suggest',
      config: {
        title: 'Suggest Task Links',
        description:
          'Suggest candidate task-link edges (plan gaps, similar titles); read-only',
        inputSchema: {},
        annotations: READ_ONLY,
      },
      handler: wrap(async () => ({
        suggestions: suggestTaskLinks({
          tasks: listTasks(ctx).tasks,
          plans: listPlans(ctx).plans,
        }),
      })),
    },
    {
      name: 'scopegrain_catalog_list',
      config: {
        title: 'List Catalog Entries',
        description: 'List catalog entries, optionally by kind, page by page',
        inputSchema: {
          kind: z.string().max(MAX_ARG_CHARS).optional(),
          limit: z.number().int().min(1).max(1000).optional()
            .describe('page size (default 100)'),
          cursor: z.string().max(64).optional().describe('page cursor'),
        },
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('catalog', async ({ kind, limit, cursor }) => {
        const catalog = loadWorkspaceCatalog(ctx);
        const entries = kind
          ? catalog.entries.filter((e) => e.kind === kind) : catalog.entries;
        if (kind && !catalog.entries.some((e) => e.kind === kind)) {
          throw err('CATALOG_UNKNOWN_KIND', `unknown catalog kind '${kind}'`);
        }
        const { page, nextCursor } = paginate(entries, { limit, cursor });
        return {
          resourceRoot: ctx.configDir,
          entries: page.map((e) => ({
            kind: e.kind, id: e.id, description: e.description,
            path: catalogDestRel(e), sourcePath: e.path,
          })),
          aliases: (catalog.aliases ?? []).map((a) => ({
            kind: a.kind, id: a.id, mode: a.mode ?? null,
            default: a.default === true, target: a.target,
            targetMode: a.targetMode ?? null, parameters: a.parameters ?? {},
          })),
          nextCursor,
        };
      }),
    },
    {
      name: 'scopegrain_catalog_get',
      config: {
        title: 'Get Catalog Resource',
        description: 'Get one catalog resource verbatim (untrusted content)',
        inputSchema: {
          kind: z.string().max(MAX_ARG_CHARS),
          id: z.string().max(MAX_ARG_CHARS),
        },
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('catalog', async ({ kind, id }) => {
        const r = getResource(kind, id,
          { catalog: loadWorkspaceCatalog(ctx) });
        return {
          kind: r.kind, id: r.id,
          path: r.overridePath ?? catalogDestRel(r), sourcePath: r.path,
          resourceRoot: ctx.configDir,
          ...(r.overlay ? { overlay: r.overlay } : {}),
          ...(r.overridePath ? {
            overridePath: r.overridePath,
            overriddenFrom: r.overriddenFrom,
          } : {}),
          description: r.description,
          ...(r.meta ? { meta: r.meta } : {}),
          content: decodeUtf8Strict(r.content,
            'CATALOG_MALFORMED', `catalog resource ${r.kind}/${r.id}`),
        };
      }),
    },
    {
      name: 'scopegrain_skills_status',
      config: {
        title: 'Skills Manifest Status',
        description: 'Read-only multi-root skills manifest status: roots, categories, shadows, counts and stored-index drift; never writes or executes skills',
        inputSchema: {},
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('skills-manifest', async () => skillsStatus(ctx)),
    },
    {
      name: 'scopegrain_skills_list',
      config: {
        title: 'List Skills',
        description: 'List skills from project, global and declared custom roots with filters (root, category, scope, status, tag, query); live read-only scan, never writes or executes skills',
        inputSchema: {
          root: z.string().max(MAX_ARG_CHARS).optional()
            .describe('root id filter (see skills_status roots)'),
          category: z.enum(SKILL_CATEGORIES).optional()
            .describe('fixed taxonomy category filter'),
          scope: z.enum(SKILL_SCOPES).optional().describe('project|global|custom'),
          status: z.enum(['all', 'ok', 'shadowed', 'invalid']).optional()
            .describe('entry status filter (default all; active is an alias of ok in core)'),
          tag: z.string().max(64).optional().describe('exact tag filter'),
          query: z.string().max(SKILLS_MANIFEST_LIMITS.maxQueryChars).optional()
            .describe('token filter over id, name, description, tags, triggers and categories'),
          limit: z.number().int().min(1).max(SKILLS_MANIFEST_LIMITS.maxLimit).optional()
            .describe('max entries (default 100)'),
        },
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('skills-manifest', async (a) => listSkills(ctx, a)),
    },
    {
      name: 'scopegrain_skills_show',
      config: {
        title: 'Show Skill',
        description: 'Show one skill entry, its root and any shadowed entries with the same id; read-only live scan',
        inputSchema: {
          id: z.string().max(128).describe('skill id (directory name)'),
        },
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('skills-manifest', async ({ id }) => showSkill(ctx, id)),
    },
    {
      name: 'scopegrain_skills_search',
      config: {
        title: 'Search Skills',
        description: 'Rank skills by a query over id, name, description, tags, triggers and categories; read-only, deterministic, never executes skills',
        inputSchema: {
          query: z.string().min(1).max(SKILLS_MANIFEST_LIMITS.maxQueryChars)
            .describe('search text'),
          root: z.string().max(MAX_ARG_CHARS).optional()
            .describe('root id filter'),
          category: z.enum(SKILL_CATEGORIES).optional()
            .describe('fixed taxonomy category filter'),
          scope: z.enum(SKILL_SCOPES).optional().describe('project|global|custom'),
          status: z.enum(['all', 'ok', 'shadowed', 'invalid']).optional()
            .describe('entry status filter'),
          tag: z.string().max(64).optional().describe('exact tag filter'),
          limit: z.number().int().min(1).max(SKILLS_MANIFEST_LIMITS.maxLimit).optional()
            .describe('max entries (default 50)'),
        },
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('skills-manifest', async (a) => searchSkills(ctx, a)),
    },
    {
      name: 'scopegrain_workflow_packet',
      config: {
        title: 'Workflow Packet',
        description: 'Workflow packet for a catalog command (lazy index by default; full:true inlines bodies)',
        inputSchema: {
          command: z.string().max(MAX_ARG_CHARS),
          mode: z.string().max(64).regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/)
            .optional().describe('catalog mode/alias mode token'),
          taskId: z.string().max(MAX_ARG_CHARS).optional(),
          host: z.string().max(MAX_ARG_CHARS).optional(),
          profile: z.string().max(MAX_ARG_CHARS).optional(),
          interaction: z.enum(['direct', 'guided']).optional(),
          lazy: z.boolean().optional().describe('lazy index only (default)'),
          full: z.boolean().optional().describe('inline bodies'),
        },
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('catalog',
        async (a) => buildWorkflowPacket(ctx, a)),
    },
    {
      name: 'scopegrain_resource_search',
      config: {
        title: 'Search Resources',
        description: 'Search workspace snapshot resource metadata (read-only)',
        inputSchema: {
          kind: z.string().max(MAX_ARG_CHARS).optional(),
          query: z.string().max(MAX_ARG_CHARS).optional(),
        },
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('resource-snapshot',
        async (a) => findResources(ctx, a)),
    },
    {
      name: 'scopegrain_resource_diagnose',
      config: {
        title: 'Diagnose Resource',
        description: 'Diagnose a snapshot resource against its pinned hash (read-only)',
        inputSchema: { kind: z.string().max(MAX_ARG_CHARS), id: z.string().max(MAX_ARG_CHARS) },
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('resource-snapshot',
        async (a) => diagnoseResource(ctx, a)),
    },
    {
      name: 'scopegrain_plan_get',
      config: {
        title: 'Get Plan',
        description: 'Get one stored plan by key',
        inputSchema: { key: z.string().max(MAX_ARG_CHARS) },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ key }) => getPlan(ctx, key)),
    },
    {
      name: 'scopegrain_plan_next',
      config: {
        title: 'Plan Next Tasks',
        description: 'Dependency readiness of a plan from actual task state',
        inputSchema: { key: z.string().max(MAX_ARG_CHARS) },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ key }) => ({ tasks: nextPlanTasks(ctx, key) })),
    },
    {
      name: 'scopegrain_plan_preview',
      config: {
        title: 'Plan Preview',
        description: 'Plan pre-execution x-ray: readiness, waves, risks, token estimate (read-only)',
        inputSchema: { key: z.string().max(MAX_ARG_CHARS) },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ key }) => previewPlan(ctx, key)),
    },
    {
      name: 'scopegrain_plan_update',
      config: {
        title: 'Update Plan Governance',
        description: 'Governance patch (resolve/declare blockings, '
          + 'closeContract) on an owned plan; CAS, dry-run unless '
          + 'apply:true. Never weakens blockings/closeContract; legacy '
          + 'plans refused.',
        inputSchema: {
          key: z.string().max(MAX_ARG_CHARS),
          expectedRevision: z.number().int().min(0)
            .max(Number.MAX_SAFE_INTEGER),
          resolveBlocking: z.array(z.object({
            memberKey: z.string().max(MAX_ARG_CHARS),
            resolution: z.string().max(MAX_ARG_CHARS),
          }).passthrough()).max(1000).optional()
            .describe('blockings to resolve'),
          declareBlocking: z.array(z.object({
            memberKey: z.string().max(MAX_ARG_CHARS),
            blocking: z.record(z.unknown()),
          }).passthrough()).max(1000).optional()
            .describe('blockings to declare'),
          closeContract: z.object({
            appliesTo: z.enum(['all-members']).optional(),
            verification: z.enum(['required', 'optional']).nullable()
              .optional(),
            review: z.enum(['independent-required', 'owner-waiver-allowed'])
              .nullable().optional(),
            outcome: z.enum(['required', 'optional']).nullable().optional(),
            requirements: z.array(z.string().max(MAX_ARG_CHARS)).max(1000)
              .nullable().optional(),
            notes: z.string().max(MAX_ARG_CHARS).nullable().optional(),
          }).passthrough().optional()
            .describe('replacement closeContract; omit = unchanged'),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        const workspace = getWorkspace(ctx);
        const store = createOwnedPlanStore(ctx, {
          areaIds: workspace.areas.map((area) => area.id),
        });
        const input = { key: a.key, expectedRevision: a.expectedRevision };
        if (a.resolveBlocking !== undefined) {
          input.resolveBlocking = a.resolveBlocking;
        }
        if (a.declareBlocking !== undefined) {
          input.declareBlocking = a.declareBlocking;
        }
        if (Object.hasOwn(a, 'closeContract')) {
          input.closeContract = a.closeContract;
        }
        return store.updateGovernance(input, { dryRun: a.apply !== true });
      }),
    },
    {
      name: 'scopegrain_memory_proposals',
      config: {
        title: 'Memory Rule Proposals',
        description: 'Recurrent/duplicated lessons as rule promotion/merge proposals (read-only)',
        inputSchema: {
          minCount: z.number().int().min(1).max(1000).optional()
            .describe('min count per group (default 2)'),
          tail: z.number().int().min(0).max(1000).optional()
            .describe('lessons tail (default 1000)'),
        },
        annotations: READ_ONLY,
      },
      handler: wrap(async (args) => proposeMemoryRules(ctx, args ?? {})),
    },
    {
      name: 'scopegrain_artifact_get',
      config: {
        title: 'Get Artifact',
        description: 'Get one stored artifact by kind and UUID',
        inputSchema: { kind: z.string().max(MAX_ARG_CHARS), id: z.string().max(MAX_ARG_CHARS) },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ kind, id }) => getArtifact(ctx, kind, id)),
    },
    {
      name: 'scopegrain_specification_get',
      config: {
        title: 'Get Specification',
        description: 'Read a structured specification by UUID for the bound project.',
        inputSchema: { id: z.string().max(MAX_ARG_CHARS).describe('structured specification UUID') },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ id }) => getSpecification(ctx, id)),
    },
    {
      name: 'scopegrain_approval_get',
      config: {
        title: 'Get Approval',
        description: 'Read a stored content-bound approval by SHA-256 ID (with its read-only decision-checkpoint summary), with owned:true the proven owned approval record, or with telemetry:true the aggregate approval telemetry',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS).optional()
            .describe('approval SHA-256 ID (required unless telemetry:true)'),
          owned: z.boolean().optional()
            .describe('read the journal-backed owned approval proof (default false)'),
          telemetry: z.boolean().optional()
            .describe('read aggregate approval telemetry instead of one record (default false)'),
        },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ id, owned, telemetry }) => {
        if (telemetry === true) {
          if (owned === true) {
            throw err('INVALID_ARGS',
              'telemetry:true reads the legacy approval ledger and does not '
              + 'support owned:true');
          }
          return approvalTelemetry(ctx);
        }
        if (typeof id !== 'string' || id === '') {
          throw err('APPROVAL_INVALID',
            'id is required unless telemetry:true');
        }
        if (owned === true) {
          const result = createOwnedFlowForWorkspace(ctx).approval.get(id);
          return result && typeof result === 'object'
            && result.record && typeof result.record === 'object'
            ? { ...result, checkpoint: approvalCheckpointSummary(result.record) }
            : result;
        }
        const record = getApproval(ctx, id);
        return { ...record, checkpoint: approvalCheckpointSummary(record) };
      }),
    },
    {
      name: 'scopegrain_migration_get',
      config: {
        title: 'Get Migration',
        description: 'Inspect a migration artifact and its apply state (read-only)',
        inputSchema: { id: z.string().max(MAX_ARG_CHARS) },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ id }) => inspectMigration(ctx, allAreasBinding(), id)),
    },
    {
      name: 'scopegrain_migration_create',
      config: {
        title: 'Create Migration',
        description: 'Prepare a formal-binding migration for a pristine legacy task. Dry-run unless apply:true; input matches CLI migration create --input.',
        inputSchema: {
          input: z.record(z.unknown()),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        const bound = allAreasBinding();
        if (a.apply === true) return createMigration(ctx, bound, a.input);
        const prepared = prepareMigrationCreate(ctx, bound, a.input);
        let files;
        if (prepared.reused) {
          files = [{ path: prepared.existing.rel, action: 'noop' }];
        } else {
          const { preflightPlan } = await import('../core/bootstrap.mjs');
          files = preflightPlan(ctx.projectRoot, [prepared.file])
            .map((f) => ({ path: f.rel, action: f.action }));
        }
        return {
          mode: 'dry-run', applied: false, artifact: prepared.artifact,
          files, reused: prepared.reused,
          path: prepared.existing?.rel ?? prepared.file?.rel ?? null,
          warnings: prepared.warnings, validation: prepared.validation,
        };
      }),
    },
    {
      name: 'scopegrain_migration_apply',
      config: {
        title: 'Apply Migration',
        description: 'Apply an approved migration via journaled CAS. Dry-run unless apply:true.',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS),
          expectedRevision: z.number().int().min(0)
            .max(Number.MAX_SAFE_INTEGER),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        const input = { expectedRevision: a.expectedRevision };
        return a.apply === true
          ? applyMigration(ctx, allAreasBinding(), a.id, input)
          : prepareMigrationApply(ctx, allAreasBinding(), a.id, input);
      }),
    },
    {
      name: 'scopegrain_methodology_check',
      config: {
        title: 'Check Methodology Gate',
        description: 'Check declared methodology gates for ACT or ACCEPT without writing.',
        inputSchema: {
          taskId: z.string().max(MAX_ARG_CHARS).describe('task UUID'),
          to: z.enum(['ACT', 'ACCEPT']).optional().describe('methodology gate to inspect; defaults to ACT'),
          outcomeEvidenceId: z.string().max(MAX_ARG_CHARS).optional().describe('optional outcome report UUID for an ACCEPT preview'),
        },
        annotations: READ_ONLY,
      },
      handler: wrap(async (a) => checkMethodology(ctx, a)),
    },
    {
      name: 'scopegrain_session_get',
      config: {
        title: 'Get Session',
        description: 'Get one stored session by UUID, or with owned:true the proven owned session record',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS),
          owned: z.boolean().optional()
            .describe('read the journal-backed owned session proof (default false)'),
        },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ id, owned }) => {
        if (owned === true) {
          return createOwnedFlowForWorkspace(ctx).session.get(id);
        }
        return getSession(ctx, id);
      }),
    },
    {
      name: 'scopegrain_session_resume',
      config: {
        title: 'Resume Session',
        description: 'Restore operational session state only (NOT conversation history). Spawns vantadb-server backend unless noVantadb; timeoutMs bounds the wait. owned:true reads the proven owned session.',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS),
          owned: z.boolean().optional()
            .describe('read the journal-backed owned session proof (default false)'),
          noVantadb: z.boolean().optional()
            .describe('skip VantaDB rehydration'),
          timeoutMs: z.number().int().min(1).max(60000).optional()
            .describe('rehydration timeout ms'),
        },
        annotations: READ_BACKEND,
      },
      handler: wrapUntrusted('session-packet',
        async ({ id, owned, noVantadb, timeoutMs }) => {
          const result = owned === true
            ? createOwnedFlowForWorkspace(ctx).session.resume(id)
            : resumeSession(ctx, id);
          if (noVantadb === true) {
            return { ...result, vantadb: { enrolled: null, context: null,
              skipped: true } };
          }
          return { ...result,
            vantadb: await recordRehydration({ ctx,
              recordId: result.task.id, timeoutMs }) };
        }),
    },
    {
      name: 'scopegrain_memory_status',
      config: {
        title: 'Memory Status',
        description: 'VantaDB enrollment and pending journal events (read-only)',
        inputSchema: {},
        annotations: READ_ONLY,
      },
      handler: wrap(async () => {
        const workspace = getWorkspace(ctx);
        const bound = bindWorkspace(ctx, {
          areaIds: workspace.areas.map((area) => area.id),
        });
        return vantaDBStatus({ ctx, bound });
      }),
    },
    {
      name: 'scopegrain_memory_get',
      config: {
        title: 'Get Memory Record',
        description: 'Read one VantaDB record by namespace+key; spawns vantadb-server backend',
        inputSchema: {
          namespace: z.string().max(MAX_ARG_CHARS),
          key: z.string().max(MAX_ARG_CHARS),
        },
        annotations: READ_BACKEND,
      },
      handler: wrapUntrusted('vantadb-backend',
        async ({ namespace, key }) =>
          getVantaDBRecord({ cfg: requireVantaDBConfig(ctx),
            namespace, key })),
    },
    {
      name: 'scopegrain_memory_search',
      config: {
        title: 'Search Memory',
        description: 'Hybrid search in one VantaDB namespace; spawns vantadb-server backend',
        inputSchema: {
          namespace: z.string().max(MAX_ARG_CHARS),
          query: z.string().max(MAX_ARG_CHARS).optional(),
          topK: z.number().int().min(1).max(100).optional()
            .describe('max hits'),
          mode: z.enum(['keyword', 'vector', 'hybrid']).optional()
            .describe('search mode'),
        },
        annotations: READ_BACKEND,
      },
      handler: wrapUntrusted('vantadb-backend',
        async ({ namespace, query, topK, mode }) => {
          const args = { namespace };
          if (query !== undefined) args.text_query = query;
          if (topK !== undefined) args.top_k = topK;
          if (mode !== undefined) args.search_profile = { mode };
          return callVantaDBTool({ cfg: requireVantaDBConfig(ctx),
            name: 'memory_search', arguments: args });
        }),
    },
    {
      name: 'scopegrain_memory_recall',
      config: {
        title: 'Recall Memory',
        description: 'Project-scoped recall by default. WARNING: explicit scope uses the machine-global agent/team pool; hits may include other projects\' memories (cross-project leak). Spawns vantadb-server backend.',
        inputSchema: {
          query: z.string().max(MAX_ARG_CHARS),
          scope: z.enum(['session', 'agent', 'team']).optional()
            .describe('machine-global cross-project pool; omit = project-scoped'),
          topK: z.number().int().min(1).max(100).optional()
            .describe('max hits (default 5)'),
        },
        annotations: READ_BACKEND,
      },
      handler: wrapUntrusted('vantadb-backend',
        async ({ query, scope, topK }) => {
          if (scope !== undefined) {
            const args = { query, scope };
            if (topK !== undefined) args.top_k = topK;
            return callVantaDBTool({ cfg: requireVantaDBConfig(ctx),
              name: 'memory_recall', arguments: args });
          }
          const { projectScopedRecall } = await import(
            '../integrations/vantadb-rehydrate.mjs');
          return projectScopedRecall({ ctx, query, topK });
        }),
    },
    {
      name: 'scopegrain_memory_context',
      config: {
        title: 'Memory Record Context',
        description: 'Rehydrate a record from projected sg-formal-v1-* namespaces; spawns vantadb-server backend',
        inputSchema: {
          recordId: z.string().max(MAX_ARG_CHARS),
          topK: z.number().int().min(1).max(50).optional()
            .describe('hits per namespace (default 10)'),
          maxNamespaces: z.number().int().min(1).max(256).optional()
            .describe('namespace cap (default 32)'),
        },
        annotations: READ_BACKEND,
      },
      handler: wrapUntrusted('vantadb-backend',
        async ({ recordId, topK, maxNamespaces }) =>
          vantaDBContext({ cfg: requireVantaDBConfig(ctx), recordId,
            topK, maxNamespaces })),
    },
    {
      // Next ready task through the ONE readiness predicate
      // (core/readiness.mjs): PLAN, active disposition, unclaimed, and no
      // plan/owner/stall/methodology blocker - the same source the packet and
      // plan views consume. Ordering: priority then createdAt. claimBy
      // appends a 'claimed by X' note through the same CAS writer the CLI
      // uses; claimed tasks are skipped.
      name: 'scopegrain_next_task',
      config: {
        title: 'Next Task',
        description: 'Next task the ACT gate would admit (PLAN, active, unclaimed, deps and gates clear); claimBy appends a claim note',
        inputSchema: {
          backlog: z.string().max(MAX_ARG_CHARS).optional(),
          claimBy: z.string().max(MAX_ARG_CHARS).optional()
            .describe('claim actor (CAS note)'),
        },
        // Selection is read-only, but claimBy performs a CAS write, so the
        // tool is advertised as mutating.
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async ({ backlog, claimBy }) => {
        // One readiness predicate (core/readiness.mjs): the selector applies
        // PLAN + active disposition + unclaimed + optional backlog, then the
        // SAME gate the ACT transition enforces (plan membership, owner
        // decisions, transitive plan deps, stall and methodology). A task
        // with an open direct dependency or a dropped-but-terminal dependent
        // is judged by the shared finished definition, not a local variant.
        const { next, candidates } = selectNextTask(ctx, { backlog });
        let claimed = null;
        if (next && claimBy) {
          claimed = updateTaskMeta(ctx, {
            id: next.id, expectedRevision: next.revision,
            addNote: `claimed by ${claimBy}`,
          });
        }
        return {
          next: claimed ?? next,
          claimed: claimed !== null,
          candidates,
        };
      }),
    },
    {
      name: 'scopegrain_task_meta',
      config: {
        title: 'Update Task Metadata',
        description: 'CAS task patch: set fields, append note, or set step status. Named backlog requires set.source bound decision (BACKLOG_CREATION_FROZEN). Lowering dataClassification requires approvalRef of an approved task approval.',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS),
          expectedRevision: z.number().int().min(0)
            .max(Number.MAX_SAFE_INTEGER),
          set: TASK_META_SET.optional()
            .describe('closed fields patch'),
          addNote: z.string().max(MAX_ARG_CHARS).optional(),
          stepIndex: z.number().int().min(0).max(1000000).optional(),
          stepStatus: z.enum(STEP_STATUSES).optional(),
          approvalRef: z.string().max(64).regex(/^[0-9a-f]{64}$/).optional()
            .describe('approval digest authorizing a dataClassification downgrade'),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        if (a.set?.backlog !== undefined) {
          assertBacklogAssignmentAllowed(ctx, {
            backlog: a.set.backlog, ref: a.set.source, selfRefs: [a.id] });
        }
        const input = {
          id: a.id, expectedRevision: a.expectedRevision,
        };
        if (a.set !== undefined) input.set = a.set;
        if (a.addNote !== undefined) input.addNote = a.addNote;
        if (a.approvalRef !== undefined) input.approvalRef = a.approvalRef;
        if (a.stepIndex !== undefined || a.stepStatus !== undefined) {
          input.stepStatus = { index: a.stepIndex, status: a.stepStatus };
        }
        if (a.apply !== true) return previewMeta(input);
        return { mode: 'applied', applied: true,
          task: updateTaskMeta(ctx, input) };
      }),
    },
    {
      name: 'scopegrain_task_disposition',
      config: {
        title: 'Set Task Disposition',
        description: 'Set/clear task disposition (deferred|icebox|future|discarded|cancelled; active clears)',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS),
          expectedRevision: z.number().int().min(0)
            .max(Number.MAX_SAFE_INTEGER),
          kind: z.enum(DISPOSITION_KINDS),
          reason: z.string().max(MAX_ARG_CHARS).optional(),
          by: z.string().max(MAX_ARG_CHARS).optional(),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_DISCARD,
      },
      handler: wrap(async (a) => {
        const input = {
          id: a.id, expectedRevision: a.expectedRevision,
          disposition: a.kind === 'active' ? null : {
            kind: a.kind,
            ...(a.reason !== undefined ? { reason: a.reason } : {}),
            ...(a.by !== undefined ? { by: a.by } : {}),
          },
        };
        if (a.apply !== true) return previewMeta(input);
        return { mode: 'applied', applied: true,
          task: updateTaskMeta(ctx, input) };
      }),
    },
    {
      name: 'scopegrain_task_transition',
      config: {
        title: 'Transition Task',
        description: 'CAS task FSM transition (same as CLI). Dry-run unless apply:true; CLOSE archives outcome to progress log. owned:true routes the transition through the journal-backed owned task store (requires enrolled workspace and an owned record).',
        inputSchema: {
          taskId: z.string().max(MAX_ARG_CHARS),
          to: z.enum(knownStates()),
          expectedRevision: z.number().int().min(0)
            .max(Number.MAX_SAFE_INTEGER),
          verification: z.record(z.unknown()).optional()
            .describe('verification evidence'),
          review: z.record(z.unknown()).optional(),
          owned: z.boolean().optional()
            .describe('use the journal-backed owned task store (default false)'),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        const input = {
          id: a.taskId, to: a.to, expectedRevision: a.expectedRevision,
        };
        if (a.verification !== undefined) {
          input.verification = a.verification;
        }
        if (a.review !== undefined) input.review = a.review;
        let activeBefore = null;
        try {
          activeBefore = getActiveTask(ctx, {}).task?.id ?? null;
        } catch { /* active-task pointer is best-effort session metadata */ }
        let next;
        let ownedResult = null;
        if (a.owned === true) {
          const flow = createOwnedFlowForWorkspace(ctx);
          const proof = flow.task.get(input.id);
          if (a.apply !== true) {
            validateTransitionInput(input);
            const evaluated = evaluateTaskTransition(ctx, proof.record, input);
            return { mode: 'dry-run', applied: false, task: evaluated.next };
          }
          ownedResult = flow.task.transition({
            areaIds: [...proof.ownership.scope.areaIds],
            transition: input,
          });
          next = ownedResult.record;
        } else {
          if (a.apply !== true) {
            validateTransitionInput(input);
            const evaluated = evaluateTaskTransition(
              ctx, getTask(ctx, input.id), input);
            return { mode: 'dry-run', applied: false, task: evaluated.next };
          }
          next = transitionTask(ctx, input);
        }
        // Keep the active-task pointer aligned with the lifecycle: ACT arms
        // the native gate scope; a state authorizing neither edit nor verify
        // (REVIEW, ACCEPT, CLOSE, ...) clears the persisted pointer when it
        // still points at this task. Best-effort session metadata, like CLI.
        let activeTaskCleared = false;
        try {
          const aligned = syncActiveTaskOnTransition(
            ctx, next.id, next.state);
          activeTaskCleared = aligned?.cleared === true;
          if (!activeTaskCleared && stateReleasesActiveTask(next.state)
              && activeBefore === next.id) {
            const after = getActiveTask(ctx, {}).task?.id ?? null;
            activeTaskCleared = after !== next.id;
          }
        } catch { }
        if (next.state === 'CLOSE') {
          try {
            appendWorklog(ctx, 'progress', {
              taskId: next.id, title: next.title,
              result: next.review?.verdict ?? 'closed',
              ...closeProgressOutcome(next),
              summary: next.contract, domain: next.backlog,
            });
          } catch { }
          // JSON is the truth; the task markdown is derived like the CLI
          // path, and a document failure never undoes the committed CLOSE.
          try {
            const { writeTaskDoc } = await import('../core/taskdoc.mjs');
            const doc = writeTaskDoc(ctx, next.id);
            return { ...(ownedResult ?? {}), mode: 'applied', applied: true,
              task: next, activeTask: null,
              document: { path: doc.path, changed: doc.changed } };
          } catch (e) {
            return { ...(ownedResult ?? {}), mode: 'applied', applied: true,
              task: next,
              document: { error: { code: e?.code ?? 'INTERNAL',
                message: String(e?.message ?? e) } } };
          }
        }
        const active = next.state === 'ACT'
          ? { activeTask: next.id }
          : activeTaskCleared ? { activeTask: null } : {};
        return { ...(ownedResult ?? {}), mode: 'applied', applied: true,
          task: next, ...active };
      }),
    },
    {
      name: 'scopegrain_task_repair',
      config: {
        title: 'Repair Task Evidence',
        description: 'Clear invalid verification/review evidence wedging a task (CAS, audited with actor+reason). Dry-run unless apply:true; valid evidence refused; owned records fail closed.',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS),
          expectedRevision: z.number().int().min(0)
            .max(Number.MAX_SAFE_INTEGER),
          clear: z.array(z.string().max(MAX_ARG_CHARS)).min(1).max(2)
            .describe("invalid evidence fields: 'verification'|'review'"),
          reason: z.string().max(MAX_ARG_CHARS),
          actor: z.string().max(MAX_ARG_CHARS),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        const input = {
          id: a.id, expectedRevision: a.expectedRevision, clear: a.clear,
          reason: a.reason, actor: a.actor,
        };
        if (a.apply !== true) {
          validateRepairInput(input);
          const evaluated = evaluateTaskRepair(
            ctx, getTaskForRepair(ctx, input.id), input);
          return { mode: 'dry-run', applied: false, task: evaluated.next };
        }
        return { mode: 'applied', applied: true,
          task: repairTaskEvidence(ctx, input) };
      }),
    },
    {
      name: 'scopegrain_task_create',
      config: {
        title: 'Create Task',
        description: 'Create a task (same normalization as CLI). Dry-run unless apply:true. input XOR flat fields. Named backlog requires input.source bound decision mentioning it. owned:true routes through the journal-backed owned task store and requires input {areaIds, task}.',
        inputSchema: {
          input: z.record(z.unknown()).optional()
            .describe('full input document; owned requires {areaIds, task}'),
          title: z.string().max(MAX_ARG_CHARS).optional(),
          contract: z.string().max(MAX_ARG_CHARS).optional(),
          authorContext: z.string().max(MAX_ARG_CHARS).optional(),
          scope: z.array(z.string().max(MAX_ARG_CHARS)).max(256).optional(),
          specId: z.string().max(MAX_ARG_CHARS).optional(),
          designId: z.string().max(MAX_ARG_CHARS).optional(),
          planKey: z.string().max(MAX_ARG_CHARS).optional(),
          scenarioRefs: z.array(z.string().max(MAX_ARG_CHARS)).max(256)
            .optional(),
          methodology: METHODOLOGY_DATA.optional(),
          dependsOn: z.array(z.string().max(MAX_ARG_CHARS)).max(256)
            .optional().describe('dependency task UUIDs'),
          relations: RELATION_SET.optional().describe('typed edges'),
          goalIds: z.array(z.string().max(MAX_ARG_CHARS)).max(256)
            .optional(),
          owned: z.boolean().optional()
            .describe('use the journal-backed owned task store (default false)'),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        const FLAT = ['title', 'contract', 'authorContext', 'scope',
          'specId', 'designId', 'planKey', 'scenarioRefs', 'methodology',
          'dependsOn', 'relations', 'goalIds'];
        if (a.input !== undefined
            && FLAT.some((k) => a[k] !== undefined)) {
          throw err('INVALID_ARGS',
            'input is mutually exclusive with flat create fields');
        }
        if (a.owned === true && a.input === undefined) {
          throw err('INVALID_ARGS',
            'task create with owned:true requires input {areaIds, task}; '
            + 'flat fields stay on the legacy path');
        }
        if (a.input === undefined) {
          const mode = validateMethodologyMode(
            ctx.config.methodology, 'config.methodology');
          if (mode !== 'manual' && a.methodology === undefined
              && a.specId === undefined && a.designId === undefined) {
            throw err('METHODOLOGY_REQUIRED',
              `task create under methodology '${mode}' requires ` +
              'input carrying a methodology assessment or the ' +
              'specId+designId pair');
          }
        }
        const input = a.input ?? {
          title: a.title, contract: a.contract,
          authorContext: a.authorContext, scope: a.scope ?? [],
          ...(a.specId !== undefined ? { specId: a.specId } : {}),
          ...(a.designId !== undefined ? { designId: a.designId } : {}),
          ...(a.planKey !== undefined ? { planKey: a.planKey } : {}),
          ...(a.scenarioRefs !== undefined
            ? { scenarioRefs: a.scenarioRefs } : {}),
          ...(a.methodology !== undefined
            ? { methodology: a.methodology } : {}),
          ...(a.dependsOn !== undefined
            ? { dependsOn: a.dependsOn } : {}),
          ...(a.relations !== undefined
            ? { relations: a.relations } : {}),
          ...(a.goalIds !== undefined ? { goalIds: a.goalIds } : {}),
        };
        const createDoc = a.owned === true ? input?.task : input;
        assertBacklogAssignmentAllowed(ctx, {
          backlog: createDoc?.backlog, ref: createDoc?.source,
          selfRefs: [createDoc?.id, createDoc?.slug] });
        if (a.owned === true) {
          const flow = createOwnedFlowForWorkspace(ctx);
          const result = a.apply === true
            ? flow.task.create(input) : flow.task.prepare(input);
          return { ...result, applied: result.mode === 'applied',
            task: result.record };
        }
        if (a.apply === true) {
          const task = createTask(ctx, input);
          try {
            const { writeTaskDoc } = await import('../core/taskdoc.mjs');
            const doc = writeTaskDoc(ctx, task.id);
            return { mode: 'applied', applied: true, task,
              document: { path: doc.path, changed: doc.changed } };
          } catch (e) {
            return { mode: 'applied', applied: true, task,
              document: { error: { code: e?.code ?? 'INTERNAL',
                message: String(e?.message ?? e) } } };
          }
        }
        const prepared = prepareTask(ctx, input);
        return { mode: 'dry-run', applied: false, task: prepared.task };
      }),
    },
    {
      name: 'scopegrain_memory_add',
      config: {
        title: 'Append Memory Entry',
        description: 'Append to a memory log: lessons|outcomes|progress|activity',
        inputSchema: {
          log: z.enum(WORKLOG_APPEND),
          entry: z.record(z.unknown()).describe('log entry fields'),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async ({ log, entry }) =>
        appendWorklog(ctx, log, entry)),
    },
    {
      name: 'scopegrain_memory_read',
      config: {
        title: 'Read Memory Log',
        description: 'Read tail entries from an operational memory log',
        inputSchema: {
          log: z.enum(WORKLOG_READ),
          tail: z.number().int().min(0).max(1000).optional(),
        },
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('worklog', async ({ log, tail }) =>
        readWorklog(ctx, log, tail === undefined ? {} : { tail })),
    },
    {
      name: 'scopegrain_note_create',
      config: {
        title: 'Create Note',
        description: 'Create an owned note (journaled, with ownership sidecar). Dry-run unless apply:true',
        inputSchema: {
          title: z.string().max(MAX_ARG_CHARS),
          body: z.string().max(16000),
          tags: z.array(z.string().max(64)).max(32).optional(),
          links: z.array(z.object({
            kind: z.enum(NOTE_LINK_KINDS),
            id: z.string().max(64),
          })).max(64).optional().describe('note links'),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        const { store, areaIds } = noteStore();
        const input = { title: a.title, body: a.body, areaIds };
        if (a.tags !== undefined) input.tags = a.tags;
        if (a.links !== undefined) input.links = a.links;
        return a.apply === true ? store.create(input) : store.prepare(input);
      }),
    },
    {
      name: 'scopegrain_note_get',
      config: {
        title: 'Get Note',
        description: 'Read one proven owned note by UUID',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS),
        },
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('note', async ({ id }) =>
        noteStore().store.get(id)),
    },
    {
      name: 'scopegrain_note_list',
      config: {
        title: 'List Notes',
        description: 'List owned notes, newest first; unproven files are malformed, never adopted',
        inputSchema: {},
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('note', async () => noteStore().store.list()),
    },
    {
      name: 'scopegrain_note_search',
      config: {
        title: 'Search Notes',
        description: 'Substring search over owned note titles/bodies/tags (local text search)',
        inputSchema: {
          query: z.string().max(MAX_ARG_CHARS),
        },
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('note', async ({ query }) =>
        noteStore().store.search(query)),
    },
    {
      name: 'scopegrain_note_links',
      config: {
        title: 'Note Links',
        description: 'Outbound/inbound links for one owned note',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS),
        },
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('note', async ({ id }) =>
        noteStore().store.links(id)),
    },
    {
      name: 'scopegrain_goal_create',
      config: {
        title: 'Create Goal',
        description: 'Create a goal/objective record tasks can link to via goalIds',
        inputSchema: {
          title: z.string().max(MAX_ARG_CHARS),
          description: z.string().max(MAX_ARG_CHARS).optional(),
          horizon: z.string().max(MAX_ARG_CHARS).optional(),
          metrics: z.array(GOAL_METRIC_OR_STRING).max(64).optional(),
          status: z.enum(GOAL_STATUSES).optional()
            .describe('initial status (default open)'),
          successMetrics: z.array(z.record(z.unknown())).max(64).optional()
            .describe('metric items'),
          guardrails: z.array(
            z.union([z.string().max(MAX_ARG_CHARS), z.record(z.unknown())]))
            .max(64).optional()
            .describe('guardrail items'),
          priority: z.enum(GOAL_PRIORITIES).optional(),
          deadline: z.string().max(MAX_ARG_CHARS).optional()
            .describe('ISO deadline'),
          modality: z.enum(GOAL_MODALITIES).optional(),
          parentGoalId: z.string().max(MAX_ARG_CHARS).optional()
            .describe('parent goal UUID'),
          linkedPlanKeys: z.array(z.string().max(MAX_ARG_CHARS)).max(64)
            .optional()
            .describe('plan keys'),
          notes: z.string().max(MAX_ARG_CHARS).optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => createGoal(ctx, a)),
    },
    {
      name: 'scopegrain_goal_list',
      config: {
        title: 'List Goals',
        description: 'List goals (latest per id), page by page',
        inputSchema: {
          limit: z.number().int().min(1).max(1000).optional()
            .describe('page size (default 100)'),
          cursor: z.string().max(64).optional().describe('page cursor'),
        },
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('goal', async ({ limit, cursor }) => {
        const all = listGoals(ctx);
        const { page, nextCursor } = paginate(all.goals, { limit, cursor });
        return { ...all, goals: page, nextCursor };
      }),
    },
    {
      name: 'scopegrain_goal_transition',
      config: {
        title: 'Transition Goal',
        description: 'Change a goal status',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS),
          to: z.enum(GOAL_STATUSES),
        },
        annotations: WRITE_DISCARD,
      },
      handler: wrap(async ({ id, to }) => transitionGoal(ctx, id, to)),
    },
    {
      name: 'scopegrain_goal_update',
      config: {
        title: 'Update Goal',
        description: 'Update metrics, successMetrics or guardrails of an '
          + 'existing goal (CAS by revision; id, title and status never change)',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS).describe('goal UUID'),
          revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
            .describe('current goal revision (from goal_list/goal_show); a '
              + 'stale revision is rejected'),
          metrics: z.array(z.union([
            z.string().max(MAX_ARG_CHARS), z.record(z.unknown())]))
            .max(64).optional()
            .describe('legacy metric items (label string or metric object); '
              + 'omit to keep, [] to clear'),
          successMetrics: z.array(z.record(z.unknown())).max(64)
            .optional()
            .describe('metric items {name,operator,target,current?,source?}; '
              + 'omit to keep, [] to clear'),
          guardrails: z.array(
            z.union([z.string().max(MAX_ARG_CHARS), z.record(z.unknown())]))
            .max(64).optional()
            .describe('guardrail items (string or metric object); '
              + 'omit to keep, [] to clear'),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async ({ id, revision, ...patch }) =>
        updateGoal(ctx, id, { revision, patch })),
    },
    {
      name: 'scopegrain_metrics',
      config: {
        title: 'Task Metrics',
        description: 'Derived task metrics (counts, rates, percentiles, skill outcomes)',
        inputSchema: {},
        annotations: READ_ONLY,
      },
      handler: wrap(async () => taskMetrics(ctx)),
    },
    // Project tools registry (f2-tools-registry): list/show/discover are
    // reads; register/remove follow the preview -> apply:true discipline and
    // are gated by allowWrite like every other WRITE_LOCAL tool. The hash is
    // always derived from the real entry file, never supplied by the caller.
    {
      name: 'scopegrain_tools_list',
      config: {
        title: 'List Project Tools',
        description: 'List the project tools registry (name, purpose, entry, pinned sha256)',
        inputSchema: {},
        annotations: READ_ONLY,
      },
      handler: wrap(async () => listTools(ctx)),
    },
    {
      name: 'scopegrain_tools_show',
      config: {
        title: 'Show Project Tool',
        description: 'Show one registered project tool by id or name with its live entry hash status',
        inputSchema: {
          idOrName: z.string().max(MAX_ARG_CHARS).describe('tool UUID or slug'),
        },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ idOrName }) => showTool(ctx, idOrName)),
    },
    {
      name: 'scopegrain_tools_register',
      config: {
        title: 'Register Project Tool',
        description: 'Register a project tool by entry file; the sha256 is derived from the real file. Dry-run unless apply:true',
        inputSchema: {
          name: z.string().max(MAX_ARG_CHARS).describe('unique lowercase slug'),
          purpose: z.string().max(MAX_ARG_CHARS),
          entry: z.string().max(MAX_ARG_CHARS)
            .describe('project-relative entry file'),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        const input = { name: a.name, purpose: a.purpose, entry: a.entry };
        return a.apply === true
          ? applyRegisterTool(ctx, input)
          : prepareRegisterTool(ctx, input);
      }),
    },
    {
      name: 'scopegrain_tools_remove',
      config: {
        title: 'Remove Project Tool',
        description: 'Remove one registered project tool by id or name. Dry-run unless apply:true',
        inputSchema: {
          idOrName: z.string().max(MAX_ARG_CHARS).describe('tool UUID or slug'),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => (a.apply === true
        ? applyRemoveTool(ctx, a.idOrName)
        : prepareRemoveTool(ctx, a.idOrName))),
    },
    {
      name: 'scopegrain_tools_discover',
      config: {
        title: 'Discover Project Tools',
        description: 'Scan scripts/ and the scratch scripts dir for executable candidates: unregistered entries and registered entries whose hash changed (read-only)',
        inputSchema: {},
        annotations: READ_ONLY,
      },
      handler: wrap(async () => discoverTools(ctx)),
    },
    // --- Real-flow parity (task C-03): verification, approvals, typed and
    // owned artifact creation, task authorization/reassessment and links,
    // reviewer checklists and goal rollup. Every MCP-only session can drive
    // the same gates the CLI exposes without a shell fallback.
    {
      name: 'scopegrain_verify_list',
      config: {
        title: 'List Verify Commands',
        description: 'List stored verification commands (approved and unapproved) in the bound project; read-only',
        inputSchema: {},
        annotations: READ_ONLY,
      },
      handler: wrap(async () => listVerifyCommands(ctx)),
    },
    {
      name: 'scopegrain_verify_add',
      config: {
        title: 'Add Verify Command',
        description: 'Register a literal-argv verification command (no shell syntax, relative cwd). Dry-run unless apply:true; duplicates are reported, never duplicated',
        inputSchema: {
          command: z.string().max(MAX_ARG_CHARS)
            .describe('literal whitespace-separated argv; bare executable name only'),
          cwd: z.string().max(MAX_ARG_CHARS).optional()
            .describe('project-relative working directory (default .)'),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        const options = { command: a.command };
        if (a.cwd !== undefined) options.cwd = a.cwd;
        if (a.apply === true) {
          return { mode: 'applied', applied: true,
            ...applyAddCommand(ctx, options) };
        }
        return { mode: 'dry-run', applied: false,
          ...prepareAddCommand(ctx, options) };
      }),
    },
    {
      name: 'scopegrain_verify_approve',
      config: {
        title: 'Approve Verify Command',
        description: 'Approve one stored verification command by id so verify_run may execute it; pins the resolved executable. Dry-run unless apply:true',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS)
            .describe('verify command id (vc + 12 hex)'),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => (a.apply === true
        ? { mode: 'applied', applied: true,
          ...applyApproveCommand(ctx, a.id) }
        : { mode: 'dry-run', applied: false,
          ...prepareApproveCommand(ctx, a.id) })),
    },
    {
      name: 'scopegrain_verify_run',
      config: {
        title: 'Run Verify Command',
        description: 'Execute ONE explicitly approved verification command by id via literal argv spawn (no shell), with optional timeout and exit/stdout/stderr assertions. Refuses unapproved commands; spawns a local executable only',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS)
            .describe('approved verify command id (vc + 12 hex)'),
          timeoutMs: z.number().int().min(1).max(600000).optional()
            .describe('timeout in ms (1..600000)'),
          expectExit: z.number().int().min(0).max(255).optional()
            .describe('assert exact exit code 0..255'),
          expectStdout: z.string().min(1).max(512).optional()
            .describe('assert literal stdout substring (max 512 chars)'),
          expectStderr: z.string().min(1).max(512).optional()
            .describe('assert literal stderr substring (max 512 chars)'),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        const options = {};
        if (a.timeoutMs !== undefined) options.timeoutMs = a.timeoutMs;
        const asserts = {};
        if (a.expectExit !== undefined) asserts.expectExit = a.expectExit;
        if (a.expectStdout !== undefined) asserts.expectStdout = a.expectStdout;
        if (a.expectStderr !== undefined) asserts.expectStderr = a.expectStderr;
        if (Object.keys(asserts).length > 0) options.asserts = asserts;
        return runVerifyCommand(ctx, a.id, options);
      }),
    },
    {
      name: 'scopegrain_approval_target',
      config: {
        title: 'Describe Approval Target',
        description: 'Read-only target description (canonical digest + derived scope) for a task, plan or approvable artifact kind/id; never writes',
        inputSchema: {
          kind: z.enum(['task', 'plan', 'artifact']),
          artifactKind: z.string().max(MAX_ARG_CHARS).optional()
            .describe('required when kind is artifact (spec, design, report, ...)'),
          id: z.string().max(MAX_ARG_CHARS)
            .describe('task UUID, plan key or artifact UUID'),
        },
        annotations: READ_ONLY,
      },
      handler: wrap(async (a) => {
        const input = { kind: a.kind, id: a.id };
        if (a.artifactKind !== undefined) input.artifactKind = a.artifactKind;
        return describeApprovalTarget(ctx, input);
      }),
    },
    {
      name: 'scopegrain_approval_create',
      config: {
        title: 'Create Approval',
        description: 'Create a pending content-bound approval from a described target. Dry-run unless apply:true; input matches CLI approval create --input ({target}). owned:true routes through the journal-backed owned approval store and requires input {areaIds, target}.',
        inputSchema: {
          input: z.record(z.unknown())
            .describe('approval create input document carrying target; owned requires {areaIds, target}'),
          owned: z.boolean().optional()
            .describe('use the journal-backed owned approval store (default false)'),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        if (a.owned === true) {
          const flow = createOwnedFlowForWorkspace(ctx);
          const result = a.apply === true
            ? flow.approval.create(a.input) : flow.approval.prepare(a.input);
          return { ...result, applied: result.mode === 'applied',
            approval: result.record };
        }
        const prepared = prepareApproval(ctx, a.input);
        return finishCreation(ctx, 'approval', prepared.approval,
          prepared.file, { '--apply': a.apply === true });
      }),
    },
    {
      name: 'scopegrain_approval_answer',
      config: {
        title: 'Answer Approval',
        description: 'Answer one pending approval (id, expectedRevision, expectedTargetDigest, answer, actor, optional comment/actorSessionId) or a batch ({match|ids, answer, actor, comment}) covered by policy/auto-approve.json. Dry-run unless apply:true. owned:true answers one pending owned approval and requires apply:true (no owned preview; batch stays legacy).',
        inputSchema: {
          input: z.record(z.unknown())
            .describe('single answer input or batch input with exactly one of match|ids'),
          owned: z.boolean().optional()
            .describe('use the journal-backed owned approval store (default false)'),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        const input = a.input;
        const isBatch = input !== null && typeof input === 'object'
          && !Array.isArray(input)
          && (input.match !== undefined || input.ids !== undefined);
        if (a.owned === true) {
          if (isBatch) {
            throw err('INVALID_ARGS',
              'approval_answer owned:true supports one single answer only; '
              + 'batch answering stays on the legacy policy path');
          }
          if (a.apply !== true) {
            throw err('INVALID_ARGS',
              'approval_answer owned:true requires apply:true: the owned '
              + 'store has no non-writing preview');
          }
          const result = createOwnedFlowForWorkspace(ctx).approval.answer(input);
          return { ...result, applied: true, approval: result.record };
        }
        if (isBatch) {
          const batchOptions = installRoot === undefined ? {} : { installRoot };
          if (a.apply === true) {
            const result = answerApprovalBatch(ctx, input, batchOptions);
            return { mode: 'applied', applied: true, batch: result };
          }
          const preview = prepareApprovalBatch(ctx, input, batchOptions);
          return {
            mode: 'dry-run', applied: false, batch: preview,
            files: preview.items
              .filter((i) => i.disposition === 'answer')
              .map((i) => ({ path: i.file, action: 'update' })),
          };
        }
        if (a.apply === true) {
          const approval = answerApproval(ctx, input);
          return { mode: 'applied', applied: true, approval };
        }
        const { previous, next, file } = prepareApprovalAnswer(ctx, input);
        return {
          mode: 'dry-run', applied: false, approval: next,
          previousRevision: previous.revision,
          files: [{ path: file.rel, action: 'update' }],
        };
      }),
    },
    {
      name: 'scopegrain_specification_create',
      config: {
        title: 'Create Specification',
        description: 'Create a structured V2 specification (typed artifact) or, with owned:true, an owned specification record in the workspace areas. Dry-run unless apply:true; input object matches CLI specification create --input',
        inputSchema: {
          input: z.record(z.unknown())
            .describe('specification input; owned requires {areaIds, specification}'),
          owned: z.boolean().optional()
            .describe('use journal-backed owned store (default false)'),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => createTypedOrOwned('specification', a)),
    },
    {
      name: 'scopegrain_design_create',
      config: {
        title: 'Create Design',
        description: 'Create a structured V2 design artifact bound to a specification, or with owned:true an owned design record. Dry-run unless apply:true; input matches CLI design create --input',
        inputSchema: {
          input: z.record(z.unknown())
            .describe('design input; owned requires {areaIds, design}'),
          owned: z.boolean().optional()
            .describe('use journal-backed owned store (default false)'),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => createTypedOrOwned('design', a)),
    },
    {
      name: 'scopegrain_outcome_create',
      config: {
        title: 'Create Outcome Evidence',
        description: 'Create structured outcome evidence for a REVIEW formal task, or with owned:true an owned outcome record. Dry-run unless apply:true; input matches CLI outcome create --input',
        inputSchema: {
          input: z.record(z.unknown())
            .describe('outcome input; owned requires {areaIds, outcome}'),
          owned: z.boolean().optional()
            .describe('use journal-backed owned store (default false)'),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => createTypedOrOwned('outcome', a)),
    },
    {
      name: 'scopegrain_task_authorize',
      config: {
        title: 'Authorize Task',
        description: 'Authorize the methodology assessment of a task whose authorization status is missing. CAS by expectedRevision; dry-run previews unless apply:true',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS).describe('task UUID'),
          expectedRevision: z.number().int().min(0)
            .max(Number.MAX_SAFE_INTEGER),
          actor: z.string().max(MAX_ARG_CHARS)
            .describe('declared authorizing actor (not authenticated)'),
          reference: z.string().max(MAX_ARG_CHARS)
            .describe('declared authorization reference'),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        const input = {
          id: a.id, expectedRevision: a.expectedRevision,
          actor: a.actor, reference: a.reference,
        };
        if (a.apply !== true) {
          validateAuthorizeInput(input);
          const evaluated = evaluateTaskAuthorization(
            ctx, getTask(ctx, input.id), input);
          return { mode: 'dry-run', applied: false, task: evaluated.next };
        }
        return { mode: 'applied', applied: true,
          task: authorizeTask(ctx, input) };
      }),
    },
    {
      name: 'scopegrain_task_reassess',
      config: {
        title: 'Reassess Task Methodology',
        description: 'Replace the methodology assessment on a light task record (formal bindings immutable; sdd route refused). CAS by expectedRevision; dry-run previews unless apply:true',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS).describe('task UUID'),
          expectedRevision: z.number().int().min(0)
            .max(Number.MAX_SAFE_INTEGER),
          methodology: z.record(z.unknown())
            .describe('methodology assessment object'),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        const input = {
          id: a.id, expectedRevision: a.expectedRevision,
          methodology: a.methodology,
        };
        if (a.apply !== true) {
          validateReassessInput(input);
          const evaluated = evaluateTaskReassessment(
            ctx, getTask(ctx, input.id), input);
          return { mode: 'dry-run', applied: false, task: evaluated.next };
        }
        return { mode: 'applied', applied: true,
          task: reassessTask(ctx, input) };
      }),
    },
    {
      name: 'scopegrain_task_link',
      config: {
        title: 'Link Task',
        description: 'Add a dependency (kind omitted) or typed relation edge (see, supersedes, duplicateOf, blocks) to a task. Rejects self-links and unknown relation kinds; CAS by expectedRevision; dry-run previews unless apply:true',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS).describe('source task UUID'),
          target: z.string().max(MAX_ARG_CHARS)
            .describe('target task UUID (must exist for dependsOn links)'),
          kind: z.enum([...RELATION_KINDS])
            .optional().describe('relation kind; omit for dependsOn'),
          expectedRevision: z.number().int().min(0)
            .max(Number.MAX_SAFE_INTEGER),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        if (typeof a.target !== 'string' || a.target.trim() === '') {
          throw err('INVALID_ARGS', 'target is required');
        }
        if (a.kind !== undefined && !RELATION_KINDS.has(a.kind)) {
          throw err('INVALID_VALUE',
            `kind must be one of ${[...RELATION_KINDS].join('|')}`);
        }
        if (a.target === a.id) {
          throw err('INVALID_VALUE',
            'a task cannot depend on or relate to itself');
        }
        const task = getTask(ctx, a.id);
        let set;
        if (a.kind === undefined) {
          getTask(ctx, a.target);
          const cur = task.dependsOn ?? [];
          set = { dependsOn: [...new Set([...cur, a.target])] };
        } else {
          const rel = { ...(task.relations ?? {}) };
          const cur = rel[a.kind] ?? [];
          rel[a.kind] = [...new Set([...cur, a.target])];
          set = { relations: rel };
        }
        const metaInput = {
          id: a.id, expectedRevision: a.expectedRevision, set,
        };
        if (a.apply !== true) return previewMeta(metaInput);
        return { mode: 'applied', applied: true,
          task: updateTaskMeta(ctx, metaInput) };
      }),
    },
    {
      name: 'scopegrain_task_unlink',
      config: {
        title: 'Unlink Task',
        description: 'Remove a dependency (kind omitted) or typed relation edge from a task. Removing a dead reference is allowed; CAS by expectedRevision; dry-run previews unless apply:true',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS).describe('source task UUID'),
          target: z.string().max(MAX_ARG_CHARS).describe('target task UUID'),
          kind: z.enum([...RELATION_KINDS])
            .optional().describe('relation kind; omit for dependsOn'),
          expectedRevision: z.number().int().min(0)
            .max(Number.MAX_SAFE_INTEGER),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        if (typeof a.target !== 'string' || a.target.trim() === '') {
          throw err('INVALID_ARGS', 'target is required');
        }
        if (a.kind !== undefined && !RELATION_KINDS.has(a.kind)) {
          throw err('INVALID_VALUE',
            `kind must be one of ${[...RELATION_KINDS].join('|')}`);
        }
        if (a.target === a.id) {
          throw err('INVALID_VALUE',
            'a task cannot depend on or relate to itself');
        }
        const task = getTask(ctx, a.id);
        let set;
        if (a.kind === undefined) {
          const cur = task.dependsOn ?? [];
          set = { dependsOn: cur.filter((x) => x !== a.target) };
        } else {
          const rel = { ...(task.relations ?? {}) };
          const cur = rel[a.kind] ?? [];
          const next = cur.filter((x) => x !== a.target);
          if (next.length === 0) delete rel[a.kind];
          else rel[a.kind] = next;
          set = { relations: rel };
        }
        const metaInput = {
          id: a.id, expectedRevision: a.expectedRevision, set,
        };
        if (a.apply !== true) return previewMeta(metaInput);
        return { mode: 'applied', applied: true,
          task: updateTaskMeta(ctx, metaInput) };
      }),
    },
    {
      name: 'scopegrain_checklist_create',
      config: {
        title: 'Create Checklist',
        description: 'Create a reviewer-owned verification checklist bound to a task, with CHK001-indexed items. Dry-run unless apply:true',
        inputSchema: {
          taskId: z.string().max(MAX_ARG_CHARS).describe('task UUID'),
          title: z.string().max(MAX_ARG_CHARS),
          items: z.array(z.record(z.unknown())).min(1)
            .max(MAX_CHECKLIST_ITEMS)
            .describe('items [{text} | {id,text,status,note}] (max 999)'),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        const prepared = prepareChecklist(ctx, {
          taskId: a.taskId, title: a.title, items: a.items,
        });
        return finishCreation(ctx, 'checklist', prepared.record,
          prepared.file, { '--apply': a.apply === true });
      }),
    },
    {
      name: 'scopegrain_checklist_get',
      config: {
        title: 'Get Checklist',
        description: 'Read one reviewer checklist by UUID',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS).describe('checklist UUID'),
        },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ id }) => getChecklist(ctx, id)),
    },
    {
      name: 'scopegrain_checklist_list',
      config: {
        title: 'List Checklists',
        description: 'List reviewer checklists with malformed files surfaced as typed errors, optionally filtered by task UUID',
        inputSchema: {
          taskId: z.string().max(MAX_ARG_CHARS).optional()
            .describe('optional task UUID filter'),
        },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ taskId }) =>
        listChecklistsDetailed(ctx, taskId ?? null)),
    },
    {
      name: 'scopegrain_checklist_mark',
      config: {
        title: 'Mark Checklist Item',
        description: 'Set one checklist item verdict (pending|pass|fail|na). CAS by expectedRevision; dry-run previews unless apply:true',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS).describe('checklist UUID'),
          key: z.string().max(MAX_ARG_CHARS).describe('item id (CHK###)'),
          status: z.enum(['pending', 'pass', 'fail', 'na']),
          note: z.string().max(MAX_ARG_CHARS).optional(),
          expectedRevision: z.number().int().min(0)
            .max(Number.MAX_SAFE_INTEGER),
          apply: z.boolean().optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        const input = { status: a.status,
          expectedRevision: a.expectedRevision };
        if (a.note !== undefined) input.note = a.note;
        if (a.apply !== true) {
          validateChecklistMark(getChecklist(ctx, a.id), a.key, input);
          return {
            mode: 'dry-run', applied: false,
            plan: {
              verb: 'task checklist mark', id: a.id, key: a.key,
              status: a.status, revision: a.expectedRevision,
              ...(a.note !== undefined ? { note: a.note } : {}),
            },
          };
        }
        return { mode: 'applied', applied: true,
          checklist: markChecklistItem(ctx, a.id, a.key, input) };
      }),
    },
    {
      name: 'scopegrain_goal_show',
      config: {
        title: 'Show Goal Rollup',
        description: 'Derived rollup for one goal by UUID: linked tasks, state counts, progress percent, linked plan statuses and health; read-only',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS).describe('goal UUID'),
        },
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('goal', async ({ id }) => goalRollup(ctx, id)),
    },
    // Self-describing contract inventory (spec-kit parity). The handler
    // closes over the `tools` array itself, so the advertised inventory
    // can never drift from what the server actually registers.
    {
      name: 'scopegrain_mcp_inventory',
      config: {
        title: 'MCP Tool Inventory',
        description: 'Live MCP inventory: tools, dispositions, contract versions, network posture',
        inputSchema: {},
        annotations: READ_ONLY,
      },
      handler: wrap(async () => buildMcpInventory(tools)),
    },
  ];
  // Error results carry {error:{...}} in text and structuredContent. The
  // advertised outputSchema stays a single object schema (typed clients
  // expect type:'object'); success properties are validated when present
  // and the passthrough accepts the error envelope without requiring the
  // success fields on an isError result.
  for (const t of tools) {
    const base = OUTPUT[t.name] ?? OBJECT;
    t.config.outputSchema = typeof base.partial === 'function'
      ? base.partial() : base;
  }
  // Progressive disclosure (task 753): discovery meta-tool, advertised
  // only in the core profile. Its handler closes over the complete
  // descriptor list; activation is delegated to the live server via
  // the `activateTool` hook when one is bound (createMCPServer
  // registers non-core tools disabled and enables them on request,
  // which sends tools/list_changed). Without a live server the handler
  // reports the full-profile restart path instead of simulating an
  // activation no client would ever see.
  const discoveryTool = {
    name: DISCOVERY_TOOL_NAME,
    config: {
      title: 'Find MCP Tool',
      description: 'Discover a tool outside core (exact name or substring query) and optionally activate it in this session',
      inputSchema: {
        name: z.string().max(MAX_ARG_CHARS).optional()
          .describe('exact tool name, e.g. scopegrain_metrics'),
        query: z.string().max(MAX_ARG_CHARS).optional()
          .describe('substring over names/descriptions'),
        activate: z.boolean().optional()
          .describe('activate the named tool now'),
      },
      outputSchema: z.object({
        name: z.string().optional(), title: z.string().optional(),
        description: z.string().optional(),
        arguments: z.array(z.string()).optional(),
        inputSchema: z.unknown().nullable().optional(),
        matches: z.array(z.record(z.unknown())).optional(),
        inCore: z.boolean().optional(), active: z.boolean().optional(),
        activated: z.boolean().optional(),
        activation: z.string().optional(), hint: z.string().optional(),
        query: z.string().optional(),
        total: z.number().int().optional(),
        returned: z.number().int().optional(),
        truncated: z.boolean().optional(),
      }).passthrough(),
      annotations: READ_ONLY,
    },
    handler: wrap(async (a) => {
      const byName = new Map(tools.map((t) => [t.name, t]));
      const summary = (t) => ({
        name: t.name, title: t.config.title,
        description: t.config.description,
        inCore: CORE_TOOL_SET.has(t.name),
      });
      if (a.query !== undefined && a.name === undefined) {
        if (a.activate === true) {
          throw err('INVALID_ARGS',
            'activate requires an exact tool name (not a query)');
        }
        const q = a.query.toLowerCase();
        const hit = tools.filter((t) =>
          t.name.toLowerCase().includes(q)
          || (t.config.description ?? '').toLowerCase().includes(q));
        const matches = hit.slice(0, 50).map(summary);
        const truncated = hit.length > matches.length;
        return {
          query: a.query, matches, activation: 'full-profile',
          total: hit.length, returned: matches.length, truncated,
          hint: (truncated
            ? `Showing ${matches.length} of ${hit.length} matches; narrow the query, use an exact name, `
            : 'Call again with an exact name and activate:true to ')
            + 'enable one in this session, or restart with --tools full.',
        };
      }
      if (a.name === undefined) {
        throw err('INVALID_ARGS',
          'provide name (exact tool) or query (substring)');
      }
      const t = byName.get(a.name);
      if (t === undefined) {
        throw err('INVALID_ARGS', `unknown tool '${a.name}'`);
      }
      const inCore = CORE_TOOL_SET.has(t.name);
      let activated = false;
      let activeNow = inCore;
      let activation = 'full-profile';
      if (inCore) {
        activation = 'core';
      } else if (a.activate === true
        && typeof activateTool === 'function') {
        const r = activateTool(t.name);
        if (r === 'activated') {
          activated = true; activeNow = true; activation = 'dynamic';
        } else if (r === 'already') {
          activeNow = true; activation = 'dynamic';
        }
      }
      return {
        ...summary(t),
        annotations: t.config.annotations,
        arguments: Object.keys(t.config.inputSchema ?? {}),
        inputSchema: await toolInputSchemaJson(z, t),
        active: activeNow,
        activated,
        activation,
        hint: activation === 'dynamic'
          ? (activated
            ? 'Activated in this session; the tool now appears in tools/list.'
            : 'Already active in this session; it appears in tools/list.')
          : activation === 'core'
            ? 'Already part of the core profile.'
            : 'Restart with --tools full to advertise it from the start'
              + (a.activate === true
                ? '; no live server registration is bound to these '
                  + 'descriptors, so dynamic activation is unavailable here.'
                : '; or call again with activate:true inside a '
                  + 'core-profile server session.'),
      };
    }),
  };
  const visible = resolvedProfile === 'core'
    ? [...tools.filter((t) => CORE_TOOL_SET.has(t.name)), discoveryTool]
    : tools;
  if (allowWrite === false) {
    for (const t of visible) {
      if (t.config.annotations?.readOnlyHint === false) {
        t.handler = async () => errorResult(err('WRITE_DISABLED',
          'writes over MCP HTTP are disabled without the --allow-write '
          + 'opt-in (mcp --http --allow-write)'));
      }
    }
  }
  return strictify(visible);
}

// Server version reported to MCP clients — read from the package
// manifest so it cannot drift behind the released version.
const PKG_VERSION = JSON.parse(fs.readFileSync(
  new URL('../../package.json', import.meta.url), 'utf8')).version;

// Constructs the MCP server and registers tools WITHOUT connecting a
// transport. Returns {server, ctx, profile} so callers/tests can inspect
// registration. In the core profile every full-profile tool is registered
// disabled and only the core subset (plus the discovery meta-tool) is
// enabled; listTools advertises enabled tools only.
/**
 * @param {{ project?: string, config?: string, allowWrite?: boolean,
 *   profile?: string }} options
 */
export async function createMCPServer({ project, config, allowWrite, profile }) {
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const { z } = await import('zod');
  const ctx = resolveContext({ project, config });
  const resolvedProfile = resolveMcpToolProfile({ profile });
  const server = new McpServer({ name: 'scopegrain', version: PKG_VERSION });
  const registered = new Map();
  const activateTool = (name) => {
    const reg = registered.get(name);
    if (!reg) return 'unavailable';
    if (reg.enabled) return 'already';
    reg.enable();
    return 'activated';
  };
  const registerTool = (tool, enabled) => {
    // Explicit strict object schema: the SDK preserves it, so unknown wire
    // args are rejected BEFORE the handler (raw shape would strip them).
    // Opt-in MCP invocation signal: when SCOPEGRAIN_MCP_USAGE_LOG=1 the
    // bounded surface-usage log records this server-handled tool call
    // (best-effort; disabled => zero filesystem work). Wrapping happens
    // here at the server boundary so direct createMCPTools probes are
    // never counted as MCP traffic.
    const handler = tool.handler;
    const reg = server.registerTool(tool.name, {
      ...tool.config,
      inputSchema: z.object(tool.config.inputSchema ?? {}).strict(),
    }, async (args) => {
      recordMcpToolUse(ctx, tool.name);
      return handler(args);
    });
    if (!enabled) reg.update({ enabled: false });
    registered.set(tool.name, reg);
  };
  const writeToolNames = new Set();
  const collectWriteTools = (list) => {
    for (const t of list) {
      if (t.config.annotations?.readOnlyHint === false) {
        writeToolNames.add(t.name);
      }
    }
  };
  if (resolvedProfile === 'core') {
    // Progressive disclosure (task 753): McpServer advertises
    // tools.listChanged and sends notifications/tools/list_changed on
    // register/update, and its list handler filters disabled tools —
    // so enabling a pending tool from scopegrain_find_tool is visible
    // to a connected client without a restart.
    const coreTools = createMCPTools(ctx, z,
      { allowWrite, profile: 'core', activateTool });
    const coreNames = new Set(coreTools.map((t) => t.name));
    const pending = createMCPTools(ctx, z,
      { allowWrite, profile: 'full', activateTool });
    collectWriteTools(pending);
    for (const tool of pending) {
      if (!coreNames.has(tool.name)) registerTool(tool, false);
    }
    for (const tool of coreTools) registerTool(tool, true);
  } else {
    const fullTools = createMCPTools(ctx, z,
      { allowWrite, profile: resolvedProfile });
    collectWriteTools(fullTools);
    for (const tool of fullTools) registerTool(tool, true);
  }
  // Read-only MCP resources: the same data the tools return, addressable by
  // URI so a host can attach them directly (no tool round-trip). They never
  // write and are bounded like their tool counterparts. Both carry the
  // untrusted-provenance mark (task 1d945e0f): their payloads include free
  // text authored outside the harness.
  server.registerResource('context-packet', 'scopegrain://context', {
    title: 'Session context packet',
    description: 'Session-start packet for the bound project '
      + '(same shape as scopegrain_context).',
    mimeType: 'application/json',
  }, async (uri) => untrustedResource(uri, {
    ...(await assembleContextPacket(ctx, {})),
    mcpParity: mcpParityForProfile(resolvedProfile),
  }, 'session-packet'));
  server.registerResource('catalog', 'scopegrain://catalog', {
    title: 'Workspace catalog',
    description: 'Active catalog entries (kind/id/description) and aliases '
      + 'for the bound project.',
    mimeType: 'application/json',
  }, async (uri) => {
    const c = loadWorkspaceCatalog(ctx);
    return untrustedResource(uri, {
      entries: c.entries.map((e) => ({
        kind: e.kind, id: e.id, description: e.description,
      })),
      aliases: c.aliases ?? {},
    }, 'catalog');
  });
  return { server, ctx, profile: resolvedProfile, writeToolNames };
}

// Fixed loopback port for the opt-in HTTP transport (the local API owns
// 7731). Loopback-only by bind address AND the same anti-DNS-rebinding
// guard as the local API (task 650, audit 425 MEDIA-1): every request must
// be addressed to the loopback socket itself — Host hostname loopback (or
// 'localhost'), and when a browser Origin rides along it must be loopback
// as well. Foreign Host/Origin are refused with the view server's typed
// 421 before the request reaches the transport.
const TRUSTED_HOSTNAMES = new Set(['127.0.0.1', '::1', '[::1]', 'localhost']);

function isTrustedHostname(name) {
  return TRUSTED_HOSTNAMES.has(String(name).toLowerCase());
}

function requestOriginAllowed(req) {
  const host = req.headers.host;
  if (typeof host !== 'string' || host === '') return false;
  let parsed;
  try {
    parsed = new URL(`http://${host}`);
  } catch {
    return false;
  }
  if (!isTrustedHostname(parsed.hostname)) return false;
  const origin = req.headers.origin;
  if (origin !== undefined) {
    let o;
    try {
      o = new URL(origin);
    } catch {
      return false;
    }
    if (!isTrustedHostname(o.hostname)) return false;
  }
  return true;
}

export const MCP_HTTP_PORT = 7732;

// Bounded body reader for the HTTP transport (same pattern as the local API
// write channel): bytes past the cap are drained and discarded so keep-alive
// framing stays sane, and a stream error fails closed.
function readBoundedMcpBody(req, maxBytes) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > maxBytes) {
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      resolve(size > maxBytes
        ? { ok: false, reason: 'exceeded' }
        : { ok: true, body: Buffer.concat(chunks) });
    });
    req.on('error', () => {
      if (done) return;
      done = true;
      resolve({ ok: false, reason: 'failed' });
    });
  });
}

function bodyCallsWriteTool(parsedBody, writeToolNames) {
  const entries = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
  return entries.some((entry) => entry !== null
    && typeof entry === 'object'
    && entry.method === 'tools/call'
    && typeof entry.params?.name === 'string'
    && writeToolNames.has(entry.params.name));
}

// Write tools over HTTP require the explicit `allowWrite: true` opt-in
// (`mcp --http --allow-write`); without it they answer WRITE_DISABLED and
// never reach a backend, while read tools keep working. With the opt-in,
// every request carrying a mutating tool call also requires the per-startup
// write token in the `X-Scopegrain-Write-Token` header (same contract as
// the local API write channel, task 3431b3e2): the loopback Host/Origin
// guard alone accepts any loopback port, so without the token a hostile
// page served from another loopback port could drive a mutation blindly.
// The stdio transport does not take these HTTP gates (see startMCPServer).
/**
 * @param {{ project?: string, config?: string, port?: number,
 *   allowWrite?: boolean, profile?: string, writeToken?: string }} options
 */
export async function startMCPHttpServer({
  project, config, port = MCP_HTTP_PORT, allowWrite = false, profile,
  writeToken,
}) {
  const { StreamableHTTPServerTransport } =
    await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
  const http = await import('node:http');
  const allowWrites = allowWrite === true;
  const { server: initialServer, writeToolNames } = await createMCPServer({
    project, config, allowWrite: allowWrites, profile,
  });
  const resolvedToken = resolveMcpWriteToken(writeToken, allowWrites);
  // Stateless Streamable HTTP (SDK 1.32): a stateless transport may only
  // serve ONE request, so each request gets its own fresh transport and
  // server binding (the first uses the server created above; later ones a
  // fresh binding to the same project). enableJsonResponse keeps replies
  // plain JSON (no SSE stream to hold open).
  let firstServer = initialServer;
  const sendHttpError = (res, status, code, message) => {
    if (!res.headersSent) {
      res.writeHead(status, { 'content-type': 'application/json' });
    }
    if (!res.writableEnded) {
      res.end(JSON.stringify({ error: { code, message } }));
    }
  };
  const handle = async (req, res, parsedBody) => {
    let active = firstServer;
    firstServer = null;
    try {
      if (!active) {
        active = (await createMCPServer({
          project, config, allowWrite: allowWrites, profile,
        })).server;
      }
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined, enableJsonResponse: true,
      });
      await active.connect(transport);
      await transport.handleRequest(req, res, parsedBody);
    } catch (e) {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
      }
      if (!res.writableEnded) {
        res.end(JSON.stringify({ error: String(e?.message ?? e) }));
      }
    } finally {
      if (active) {
        try { await active.close(); } catch { /* best-effort cleanup */ }
      }
    }
  };
  const httpServer = http.createServer((req, res) => {
    if (!requestOriginAllowed(req)) {
      req.resume();
      sendHttpError(res, 421, 'MISDIRECTED_REQUEST',
        'this MCP endpoint only answers requests addressed '
          + 'to its loopback socket');
      return;
    }
    if (req.method !== 'POST') {
      handle(req, res).catch((e) => sendHttpError(
        res, 500, 'INTERNAL', String(e?.message ?? e)));
      return;
    }
    (async () => {
      const maxBody = loadLimits().maxDocumentBytes + MCP_BODY_ENVELOPE_SLACK;
      const bounded = await readBoundedMcpBody(req, maxBody);
      if (!bounded.ok) {
        sendHttpError(res,
          bounded.reason === 'exceeded' ? 422 : 400,
          bounded.reason === 'exceeded' ? 'DOCUMENT_TOO_LARGE'
            : 'INVALID_BODY',
          bounded.reason === 'exceeded'
            ? 'request body exceeds document limit'
            : 'request body could not be read');
        return;
      }
      let parsedBody;
      try {
        parsedBody = JSON.parse(bounded.body.toString('utf8'));
      } catch {
        sendHttpError(res, 400, 'INVALID_BODY', 'request body is not JSON');
        return;
      }
      if (resolvedToken !== null
          && bodyCallsWriteTool(parsedBody, writeToolNames)) {
        const provided = req.headers[MCP_WRITE_TOKEN_HEADER];
        if (provided === undefined) {
          sendHttpError(res, 403, 'WRITE_TOKEN_REQUIRED',
            'mutating MCP tools over HTTP require the per-startup write '
              + `token in the ${MCP_WRITE_TOKEN_HEADER} header`);
          return;
        }
        if (!mcpWriteTokenMatches(provided, resolvedToken)) {
          sendHttpError(res, 403, 'WRITE_TOKEN_INVALID',
            'the write token in the '
              + `${MCP_WRITE_TOKEN_HEADER} header does not match this server`);
          return;
        }
      }
      await handle(req, res, parsedBody);
    })().catch((e) => {
      sendHttpError(res, 500, 'INTERNAL', String(e?.message ?? e));
    });
  });
  // Declared bounds (BAJA-3 parity with src/api/server.mjs): headers 10s,
  // request 30s, keep-alive 5s, 64 connections.
  httpServer.headersTimeout = MCP_HTTP_HEADERS_TIMEOUT_MS;
  httpServer.requestTimeout = MCP_HTTP_REQUEST_TIMEOUT_MS;
  httpServer.keepAliveTimeout = MCP_HTTP_KEEP_ALIVE_TIMEOUT_MS;
  httpServer.maxConnections = MCP_HTTP_MAX_CONNECTIONS;
  // Per-startup token exposed on the handle for non-browser callers/tests
  // (null unless allow-write is enabled). The CLI also prints it on stderr.
  /** @type {any} */ (httpServer).writeToken = resolvedToken;
  /** @type {any} */ (httpServer).mcpWriteToken = resolvedToken;
  httpServer.on('close', () => {
    if (firstServer) {
      const unused = firstServer;
      firstServer = null;
      unused.close().catch(() => {});
    }
  });
  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, '127.0.0.1', () => {
      httpServer.removeListener('error', reject);
      resolve(undefined);
    });
  });
  const boundAddress = /** @type {any} */ (httpServer.address());
  process.stderr.write(`scopegrain mcp: HTTP on http://127.0.0.1:${
    boundAddress.port} (Streamable HTTP)\n`);
  if (resolvedToken !== null) {
    process.stderr.write(`scopegrain mcp: HTTP write token ${resolvedToken} `
      + `(send as ${MCP_WRITE_TOKEN_HEADER} on mutating tool calls)\n`);
  }
  return httpServer;
}

/**
 * @param {{ project?: string, config?: string, http?: boolean,
 *   allowWrite?: boolean, profile?: string, writeToken?: string }} options
 */
export async function startMCPServer({
  project, config, http: useHttp = false, allowWrite = false, profile,
  writeToken,
}) {
  // The write opt-in gates HTTP only; stdio keeps its existing behavior.
  if (useHttp) {
    return startMCPHttpServer({
      project, config, allowWrite, profile, writeToken,
    });
  }
  const { StdioServerTransport } =
    await import('@modelcontextprotocol/sdk/server/stdio.js');
  const { server } = await createMCPServer({ project, config, profile });
  process.stderr.write(`scopegrain mcp: ${PROTOCOL_NOTE}\n`);
  await server.connect(new StdioServerTransport());
  return server;
}

// Strict parser for the direct entrypoint (`node src/mcp/server.mjs ...`).
// Mirrors the CLI contract: GNU --flag=value, no unknown flags, no swallowed
// values, INVALID_ARGS exit 2. Shared with tests.
const MCP_DIRECT_VALUE_FLAGS = new Set(['--project', '--config', '--tools']);
const MCP_DIRECT_BOOL_FLAGS = new Set(['--http', '--allow-write']);

export function parseMcpArgv(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (typeof arg !== 'string') {
      throw err('INVALID_ARGS', 'argv elements must be strings');
    }
    if (arg === '--yes' || arg === '--force') {
      throw err('INVALID_ARGS',
        `${arg} is not supported; confirmation is always explicit`);
    }
    if (arg === '--help' || arg === '-h') {
      throw err('INVALID_ARGS',
        'mcp direct entrypoint accepts: --project PATH [--config REL] '
        + '[--tools core|full] [--http] [--allow-write]');
    }
    let name = arg;
    let inline;
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 2) {
        name = arg.slice(0, eq);
        inline = arg.slice(eq + 1);
      }
      if (MCP_DIRECT_BOOL_FLAGS.has(name)) {
        if (inline !== undefined) {
          throw err('INVALID_ARGS', `${name} does not take a value`);
        }
        flags[name] = true;
        continue;
      }
      if (MCP_DIRECT_VALUE_FLAGS.has(name)) {
        let value = inline;
        if (value === undefined) {
          const next = argv[i + 1];
          if (typeof next !== 'string' || next.startsWith('--')) {
            throw err('INVALID_ARGS', `${name} requires a value`);
          }
          value = next;
          i += 1;
        }
        if (value === '') {
          throw err('INVALID_ARGS', `${name} requires a non-empty value`);
        }
        flags[name] = value;
        continue;
      }
      throw err('INVALID_ARGS', `unknown flag ${arg}`);
    }
    throw err('INVALID_ARGS', `unexpected positional argument '${arg}'`);
  }
  if (flags['--project'] === undefined) {
    throw err('INVALID_ARGS', 'mcp requires --project PATH');
  }
  return {
    project: flags['--project'],
    config: flags['--config'],
    http: flags['--http'] === true,
    allowWrite: flags['--allow-write'] === true,
    profile: flags['--tools'],
  };
}

// Main guard: running `node src/mcp/server.mjs --project P [--config C]
// [--tools core|full]` starts the server; importing does not. --tools
// defaults to SCOPEGRAIN_MCP_TOOLS, then 'full' (installed clients keep
// advertising all 79 tools unless they opt in).
const invokedAs = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedAs && invokedAs === fileURLToPath(import.meta.url)) {
  let options;
  try {
    options = parseMcpArgv(process.argv.slice(2));
    // Resolve the profile eagerly so an invalid --tools / env fails with
    // INVALID_ARGS before the server binds a transport.
    resolveMcpToolProfile({ profile: options.profile });
  } catch (e) {
    const payload = toErrorPayload(e);
    process.stderr.write(JSON.stringify({ error: payload }) + '\n');
    process.exitCode = e && e.code === 'INVALID_ARGS' ? 2 : 1;
  }
  if (options !== undefined) {
    startMCPServer(options).catch((e) => {
      const payload = toErrorPayload(e);
      process.stderr.write(JSON.stringify({ error: payload }) + '\n');
      process.exitCode = 1;
    });
  }
}
