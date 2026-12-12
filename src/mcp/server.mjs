// SPDX-License-Identifier: Apache-2.0
// Optional MCP server (stdio). Bound to one project root and one config at
// startup; tools never accept paths. Mutations are bounded CAS/append
// writes under the same locks and validators the CLI path enforces.
// Importing this module does not start the server and does not load the
// optional dependencies.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { toErrorPayload } from '../core/errors.mjs';
import { decodeUtf8Strict, readFileLimited } from '../core/fsx.mjs';
import { resolveContext } from '../core/context.mjs';
import { runDoctor } from '../core/doctor.mjs';
import { inspectProject } from '../discovery/inspect.mjs';
import { getTask, getTaskForRepair, listTasks, prepareTask, createTask }
  from '../core/tasks.mjs';
import {
  checkAction, updateTaskMeta, transitionTask, evaluateTaskTransition,
  validateTransitionInput, evaluateTaskRepair, repairTaskEvidence,
  validateRepairInput,
} from '../core/transition.mjs';
import { knownStates } from '../core/policy.mjs';
import { validateMethodologyMode } from '../core/config.mjs';
import { resolveTaskRef } from '../core/active.mjs';
import { suggestCapabilities } from '../core/task-suggest.mjs';
import {
  appendWorklog, readWorklog, listGoals, createGoal, transitionGoal,
  taskMetrics,
} from '../core/worklog.mjs';
import { catalogDestRel, getResource, loadWorkspaceCatalog } from '../core/catalog.mjs';
import { diagnoseResource, findResources } from '../core/resource-recovery.mjs';
import { err } from '../core/errors.mjs';
import { buildWorkflowPacket } from '../core/workflows.mjs';
import {
  createOwnedPlanStore, getPlan, listPlans, nextPlanTasks, previewPlan,
} from '../core/plans.mjs';
import { suggestTaskLinks } from '../core/link-suggest.mjs';
import { createNoteStore } from '../core/notes.mjs';
import { NOTE_LINK_KINDS } from '../core/note-data.mjs';
import { proposeMemoryRules } from '../core/memory-rules.mjs';
import { getArtifact } from '../core/artifacts.mjs';
import { getSpecification } from '../core/specifications.mjs';
import { getApproval } from '../core/approvals.mjs';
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

const PROTOCOL_NOTE = 'stdout is reserved for MCP protocol; logs go to stderr';

// Cursor pagination shared by the listing tools. `cursor` is an opaque
// offset string returned as `nextCursor` by the previous page; `limit`
// bounds the page. Invalid input fails closed instead of silently
// returning the first page again.
const DEFAULT_PAGE = 100;
function paginate(items, { limit, cursor } = {}) {
  const lim = limit ?? DEFAULT_PAGE;
  if (!Number.isSafeInteger(lim) || lim < 1) {
    throw err('INVALID_ARGS', 'limit must be a positive integer');
  }
  let offset = 0;
  if (cursor !== undefined) {
    if (typeof cursor !== 'string' || !/^\d+$/.test(cursor)) {
      throw err('INVALID_ARGS', 'cursor must be a non-negative integer string');
    }
    offset = Number(cursor);
  }
  const page = items.slice(offset, offset + lim);
  const next = offset + lim < items.length ? String(offset + lim) : null;
  return { page, nextCursor: next };
}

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
const PRIORITY_RANK = { p0: 0, p1: 1, p2: 2, p3: 3, backlog: 4 };

// Task 400 backlog freeze (surface guard, CLI/MCP parity: keep with the
// twin in src/cli.mjs). Any write that sets backlog to a named value
// (new OR existing: create in it, move to it, create it) requires a
// bound registered-decision reference carried in the existing free-form
// `source` field: a DIFFERENT task record already in the store whose
// title/contract/notes mention that concrete backlog (named by slug or
// id), or a file under the configured decisions path (named relative to
// it) whose content mentions it. Self-reference (the task this very
// operation creates/updates) never counts, nor does a mention only in
// a record's own `source` or `backlog` field. The reference is always
// evaluated against the store as it was BEFORE this operation writes
// (handlers assert before createTask/updateTaskMeta runs), so a
// `source` written by the very same operation can never satisfy its
// own guard. The canonical default (null/'default') is never frozen;
// tasks already in a named backlog are not rewritten here. Direct
// core-library callers (createTask/updateTaskMeta) and plans are
// deliberately not gated: the backlog taxonomy stays project-owned
// below the surfaces.
const DECISION_FILE_MAX_BYTES = 1048576;

function taskMentionsBacklog(task, backlog) {
  const texts = [task.title, task.contract,
    ...(Array.isArray(task.notes) ? task.notes : [])];
  return texts.some((v) => typeof v === 'string' && v.includes(backlog));
}

function decisionFileMentionsBacklog(ctx, ref, backlog) {
  const rel = ctx.config?.paths?.decisions;
  if (typeof rel !== 'string' || rel === '') return false;
  const base = path.resolve(ctx.projectRoot, rel);
  const cand = path.resolve(base, ref);
  if (!cand.startsWith(base + path.sep)) return false;
  let limited;
  try {
    if (!fs.statSync(cand).isFile()) return false;
    limited = readFileLimited(cand, DECISION_FILE_MAX_BYTES);
  } catch { return false; }
  return !limited.exceeded
    && limited.content.toString('utf8').includes(backlog);
}

function hasBoundDecision(ctx, tasks, ref, backlog, selfRefs) {
  if (typeof ref !== 'string' || ref.trim() === '') return false;
  if (selfRefs.has(ref)) return false;
  const cand = tasks.find((t) => t.id === ref || t.slug === ref);
  if (cand !== undefined) {
    if (selfRefs.has(cand.id)
        || (typeof cand.slug === 'string' && selfRefs.has(cand.slug))) {
      return false;
    }
    return taskMentionsBacklog(cand, backlog);
  }
  return decisionFileMentionsBacklog(ctx, ref, backlog);
}

function assertBacklogAssignmentAllowed(ctx, backlog, ref, selfRefs = []) {
  if (backlog == null || backlog === 'default') return;
  if (typeof backlog !== 'string') return; // core validation owns it
  // Pre-operation snapshot: this guard runs before the write below, so
  // neither the backlog nor the `source` this operation is about to
  // store are ever consulted as their own justification.
  const { tasks } = listTasks(ctx);
  const self = new Set(selfRefs.filter((v) => typeof v === 'string'));
  const selfTask = tasks.find((t) => self.has(t.id) || self.has(t.slug));
  if (selfTask !== undefined) {
    self.add(selfTask.id);
    if (typeof selfTask.slug === 'string') self.add(selfTask.slug);
  }
  if (hasBoundDecision(ctx, tasks, ref, backlog, self)) return;
  throw err('BACKLOG_CREATION_FROZEN',
    `setting named backlog '${backlog}' (new or existing) requires a ` +
    `bound registered decision reference in 'source' mentioning ` +
    `'${backlog}' (a different task by slug/id whose ` +
    `title/contract/notes mention it, or a file under ` +
    `${ctx.config?.paths?.decisions ?? 'decisions'} whose content ` +
    `mentions it); self-reference does not count`);
}

// Tool-argument bounds. The stdio transport parses a whole JSON-RPC line
// before validation, so caps live in BOTH layers: per-field zod maxLength
// (advertised in tools/list) and a serialized-args ceiling in strictify
// (direct handler calls bypass zod entirely). Every legit arg is far below
// these values (UUID 36, sha256 64, plan key <= 64).
const MAX_ARG_CHARS = 4096;
const MAX_ARGS_BYTES = 65536;

function textResult(value) {
  return {
    content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    structuredContent: value === null || typeof value !== 'object'
        || Array.isArray(value) ? { result: value } : value,
  };
}

function errorResult(e) {
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(toErrorPayload(e)) }],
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

// Tool descriptors shared by the real server and tests. Every handler closes
// over the bound ctx; no tool argument can redirect to another path.
// `allowWrite: false` (the HTTP transport without its opt-in) replaces every
// write handler (readOnlyHint:false — WRITE_LOCAL/WRITE_DISCARD) with a typed
// WRITE_DISABLED refusal before any backend call; read tools are untouched.
// Default (stdio and direct handler probes) keeps writes enabled, so the
// stdio transport's behavior is unchanged.
export function createMCPTools(ctx, z, { allowWrite = true } = {}) {
  const OBJECT = z.object({}).passthrough();
  const TASK = z.object({
    id: z.string(), title: z.string(), state: z.string(),
    revision: z.number().int(),
  }).passthrough();
  const APPLIED_TASK = z.object({
    mode: z.enum(['dry-run', 'applied']), applied: z.boolean(), task: TASK,
  }).passthrough();
  const OUTPUT = {
    scopegrain_context: z.object({
      schemaVersion: z.number().int(), generatedAt: z.string(),
    }).passthrough(),
    scopegrain_list_tasks: z.object({
      tasks: z.array(TASK), malformed: z.array(z.record(z.unknown())),
    }).passthrough(),
    scopegrain_get_task: TASK,
    scopegrain_task_meta: TASK,
    scopegrain_task_disposition: TASK,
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
        description: 'Session-start packet for the bound project: '
          + 'instructions pointer, workspace identity, task distribution, '
          + 'ready work, recent progress, open goals, pending journal '
          + 'events, active task and memory rehydration. Same bounded '
          + 'read as the CLI `context` command — call it at the top of '
          + 'a session before the first task action. When the VantaDB '
          + 'backend is enrolled this tool spawns the enrolled '
          + 'vantadb-server binary and sends a bounded project-scoped '
          + 'memory_search to it (per-project namespace); pass noVantadb '
          + 'to keep the call fully local.',
        inputSchema: {
          tail: z.number().int().min(1).max(100).optional()
            .describe('worklog tail size (default 5)'),
          timeoutMs: z.number().int().min(1).max(60000).optional()
            .describe('memory rehydration timeout in ms'),
          noVantadb: z.boolean().optional()
            .describe('skip the VantaDB rehydration section'),
          noStructure: z.boolean().optional()
            .describe('serve the persisted structure index without rescanning'),
          structureDebounceMs: z.number().int().min(1).max(3600000).optional()
            .describe('serve a cached structure status younger than this '
              + 'window and refresh the cache record under <state>/cache '
              + '(small derived write); omit for a strictly read-only '
              + 'stat-only rescan'),
          explain: z.boolean().optional()
            .describe('append per-section provenance (source, selection '
              + 'rule, flag-driven exclusions, estimatedTokens)'),
        },
        annotations: READ_BACKEND,
      },
      handler: wrapUntrusted('session-packet',
        async ({ tail, timeoutMs, noVantadb, noStructure,
          structureDebounceMs, explain }) =>
          assembleContextPacket(ctx, { tail, timeoutMs, noVantadb,
            noStructure, structureDebounceMs, explain })),
    },
    {
      name: 'scopegrain_list_tasks',
      config: {
        title: 'List Tasks',
        description: 'List stored tasks and malformed entries, one page at a time',
        inputSchema: {
          limit: z.number().int().min(1).max(1000).optional()
            .describe('page size, default 100'),
          cursor: z.string().max(64).optional()
            .describe('nextCursor from the previous page'),
        },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ limit, cursor }) => {
        const all = listTasks(ctx);
        const { page, nextCursor } = paginate(all.tasks, { limit, cursor });
        return { tasks: page, malformed: all.malformed, nextCursor };
      }),
    },
    {
      name: 'scopegrain_get_task',
      config: {
        title: 'Get Task',
        description: 'Get one task by UUID',
        inputSchema: { id: z.string().max(MAX_ARG_CHARS).describe('task UUID') },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ id }) => getTask(ctx, id)),
    },
    {
      name: 'scopegrain_check_action',
      config: {
        title: 'Check Action',
        description: 'Check whether policy allows an action in the task state',
        inputSchema: {
          taskId: z.string().max(MAX_ARG_CHARS).describe('task UUID'),
          action: z.string().max(MAX_ARG_CHARS).describe('action name, e.g. read, edit, verify'),
        },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ taskId, action }) => checkAction(ctx, taskId, action)),
    },
    {
      name: 'scopegrain_task_suggest',
      config: {
        title: 'Suggest Task Capabilities',
        description: 'Suggest capabilities from task metadata (type/title/contract/scope). Suggestive only — never mutates task.skills; declaration stays explicit.',
        inputSchema: {
          taskId: z.string().max(MAX_ARG_CHARS).describe('task UUID or slug'),
          limit: z.number().int().min(1).max(50).optional().describe('max suggestions (default 5)'),
        },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ taskId, limit }) =>
        suggestCapabilities(ctx, resolveTaskRef(ctx, taskId),
          { limit: limit ?? 5 })),
    },
    {
      name: 'scopegrain_task_link_suggest',
      config: {
        title: 'Suggest Task Links',
        description:
          'Read-only candidate edges between task records (plan-DAG gaps, similar titles). Suggestive only — applying a hint stays an explicit `task link` write.',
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
        description: 'List catalog entries, optionally filtered by kind, one page at a time',
        inputSchema: {
          kind: z.string().max(MAX_ARG_CHARS).optional().describe('entry kind'),
          limit: z.number().int().min(1).max(1000).optional()
            .describe('page size, default 100'),
          cursor: z.string().max(64).optional()
            .describe('nextCursor from the previous page'),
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
        description: 'Get one catalog resource with verbatim content',
        inputSchema: {
          kind: z.string().max(MAX_ARG_CHARS).describe('entry kind'),
          id: z.string().max(MAX_ARG_CHARS).describe('entry id'),
        },
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('catalog', async ({ kind, id }) => {
        const r = getResource(kind, id,
          { catalog: loadWorkspaceCatalog(ctx) });
        return {
          kind: r.kind, id: r.id,
          path: catalogDestRel(r), sourcePath: r.path,
          resourceRoot: ctx.configDir,
          description: r.description,
          ...(r.meta ? { meta: r.meta } : {}),
          content: decodeUtf8Strict(r.content,
            'CATALOG_MALFORMED', `catalog resource ${r.kind}/${r.id}`),
        };
      }),
    },
    {
      name: 'scopegrain_workflow_packet',
      config: {
        title: 'Workflow Packet',
        description: 'Read-only workflow packet for a catalog command',
        inputSchema: {
          command: z.string().max(MAX_ARG_CHARS),
          mode: z.string().max(MAX_ARG_CHARS).optional(),
          taskId: z.string().max(MAX_ARG_CHARS).optional(),
          host: z.string().max(MAX_ARG_CHARS).optional(),
          profile: z.string().max(MAX_ARG_CHARS).optional(),
          interaction: z.enum(['direct', 'guided']).optional(),
          lazy: z.boolean().optional()
            .describe('binding index without bodies (the default); hydrate '
              + 'via scopegrain_catalog_get'),
          full: z.boolean().optional()
            .describe('opt-in: inline resource bodies into the packet'),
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
        description: 'Diagnose one snapshot resource vs its pinned hash (read-only)',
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
        description: 'Pre-execution x-ray: readiness, waves, ordering '
          + 'risks and aggregate token estimate; read-only',
        inputSchema: { key: z.string().max(MAX_ARG_CHARS) },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ key }) => previewPlan(ctx, key)),
    },
    {
      name: 'scopegrain_plan_update',
      config: {
        title: 'Update Plan Governance',
        description: 'Targeted governance patch on a proven owned plan: '
          + 'resolve or declare owner-decision blockings and/or set the '
          + 'closeContract posture (task 254) — the same CAS surface as '
          + 'CLI `plan update`. Dry-run by default (returns the exact '
          + 'document the write would store); apply:true commits. '
          + 'Blockings cannot be erased or reopened and closeContract '
          + 'machine-checkable postures cannot be weakened; a rejected '
          + 'patch leaves the plan byte-identical. Legacy (unproven) '
          + 'plans are never adopted.',
        inputSchema: {
          key: z.string().max(MAX_ARG_CHARS).describe('owned plan key'),
          expectedRevision: z.number().int().min(0)
            .max(Number.MAX_SAFE_INTEGER)
            .describe('CAS revision of the proven owned plan'),
          resolveBlocking: z.array(z.object({
            memberKey: z.string().max(MAX_ARG_CHARS),
            resolution: z.string().max(MAX_ARG_CHARS),
          }).passthrough()).max(1000).optional()
            .describe('pending blockings to resolve (resolution required)'),
          declareBlocking: z.array(z.object({
            memberKey: z.string().max(MAX_ARG_CHARS),
            blocking: z.record(z.unknown()),
          }).passthrough()).max(1000).optional()
            .describe('new pending blockings to declare on free members'),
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
            .describe('replacement closeContract posture object (omit to '
              + 'leave unchanged)'),
          apply: z.boolean().optional()
            .describe('commit the update; omitted/false previews'),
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
        description: 'Recurrent or duplicated lessons mapped to rule '
          + 'promotion/merge proposals; suggestive only, read-only',
        inputSchema: {
          minCount: z.number().int().min(1).max(1000).optional()
            .describe('minimum lesson count per group (default 2, max 1000)'),
          tail: z.number().int().min(0).max(1000).optional()
            .describe('lessons log tail size (default 1000)'),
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
        description: 'Read a stored content-bound approval by SHA-256 ID.',
        inputSchema: { id: z.string().max(MAX_ARG_CHARS).describe('approval SHA-256 ID') },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ id }) => getApproval(ctx, id)),
    },
    {
      name: 'scopegrain_migration_get',
      config: {
        title: 'Get Migration',
        description: 'Inspect one migration artifact and its current application state without writing.',
        inputSchema: { id: z.string().max(MAX_ARG_CHARS).describe('migration artifact UUID') },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ id }) => inspectMigration(ctx, allAreasBinding(), id)),
    },
    {
      name: 'scopegrain_migration_create',
      config: {
        title: 'Create Migration',
        description: 'Prepare a governed first-time formal-binding migration artifact for a pristine legacy task. Dry-run by default; apply:true writes the create-only artifact. `input` uses the same closed document as CLI `migration create --input`.',
        inputSchema: {
          input: z.record(z.unknown())
            .describe('migration create input document'),
          apply: z.boolean().optional()
            .describe('write the artifact; omitted/false previews'),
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
        description: 'Apply an approved migration artifact through the journaled CAS path. Dry-run by default; apply:true commits exactly one task update when the current lineage still matches.',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS).describe('migration artifact UUID'),
          expectedRevision: z.number().int().min(0)
            .max(Number.MAX_SAFE_INTEGER).describe('task CAS revision observed by the migration'),
          apply: z.boolean().optional()
            .describe('commit the journaled update; omitted/false previews'),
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
        description: 'Get one stored session by UUID',
        inputSchema: { id: z.string().max(MAX_ARG_CHARS) },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ id }) => getSession(ctx, id)),
    },
    {
      name: 'scopegrain_session_resume',
      config: {
        title: 'Resume Session',
        description: 'Restore operational session state only — NOT conversation history: session usage plus actual task state, guidance reference and automatic record-level VantaDB rehydration (degradable); when enrolled it spawns the enrolled vantadb-server binary and sends the record ID to the configured memory backend; pass noVantadb to keep the call fully local and timeoutMs to bound the backend wait (15 s default)',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS).describe('session UUID'),
          noVantadb: z.boolean().optional()
            .describe('skip the record-level VantaDB rehydration spawn'),
          timeoutMs: z.number().int().min(1).max(60000).optional()
            .describe('rehydration timeout in ms'),
        },
        annotations: READ_BACKEND,
      },
      handler: wrapUntrusted('session-packet',
        async ({ id, noVantadb, timeoutMs }) => {
          const result = resumeSession(ctx, id);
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
        description: 'VantaDB enrollment, binary/storage presence and pending committed journal events (read-only)',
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
        description: 'Read one record from the enrolled VantaDB memory backend by namespace and key; spawns the enrolled vantadb-server binary and sends namespace+key to the backend',
        inputSchema: {
          namespace: z.string().max(MAX_ARG_CHARS).describe('memory record namespace'),
          key: z.string().max(MAX_ARG_CHARS).describe('memory record key'),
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
        description: 'Hybrid search over one namespace of the enrolled VantaDB memory backend; spawns the enrolled vantadb-server binary and sends the query to it',
        inputSchema: {
          namespace: z.string().max(MAX_ARG_CHARS).describe('memory record namespace'),
          query: z.string().max(MAX_ARG_CHARS).optional()
            .describe('optional text query for hybrid search'),
          topK: z.number().int().min(1).max(100).optional()
            .describe('maximum hits, default server-side'),
          mode: z.enum(['keyword', 'vector', 'hybrid']).optional()
            .describe('search profile mode; keyword works without an embedding provider'),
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
        description: 'L1 recall over the enrolled VantaDB backend. Default: project-scoped memory_search at l1/sg-<projectHash> (only this project\'s records); an explicit scope opts into the engine\'s memory_recall pool, machine-global at agent/team. WARNING: with an explicit scope, recalled hits can include OTHER projects\' memories stored under the same agent/team id — content leaves the project isolation boundary and is untrusted. Returns recalled hits plus prepend_context',
        inputSchema: {
          query: z.string().max(MAX_ARG_CHARS).describe('raw recall query text'),
          scope: z.enum(['session', 'agent', 'team']).optional()
            .describe('opt into the engine memory_recall pool reach; '
              + 'machine-global at agent/team (cross-project leak); '
              + 'omit for the project-scoped default'),
          topK: z.number().int().min(1).max(100).optional()
            .describe('maximum memories returned, default 5'),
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
        description: 'Rehydrate one record: searches every projected sg-formal-v1-* namespace for journal events mentioning the record ID; spawns the enrolled vantadb-server binary and sends the record ID to the configured memory backend',
        inputSchema: {
          recordId: z.string().max(MAX_ARG_CHARS)
            .describe('task/capture/spec record UUID to look up remotely'),
          topK: z.number().int().min(1).max(50).optional()
            .describe('hits per namespace, default 10'),
          maxNamespaces: z.number().int().min(1).max(256).optional()
            .describe('namespace scan cap, default 32'),
        },
        annotations: READ_BACKEND,
      },
      handler: wrapUntrusted('vantadb-backend',
        async ({ recordId, topK, maxNamespaces }) =>
          vantaDBContext({ cfg: requireVantaDBConfig(ctx), recordId,
            topK, maxNamespaces })),
    },
    {
      // Next ready task: PLAN, active disposition, unclaimed, all
      // dependsOn targets already CLOSE. Ordering: priority then
      // createdAt. claimBy appends a 'claimed by X' note through the
      // same CAS writer the CLI uses; claimed tasks are skipped.
      name: 'scopegrain_next_task',
      config: {
        title: 'Next Task',
        description: 'Select the next ready task (PLAN + active + deps met), optionally claiming it with a note',
        inputSchema: {
          backlog: z.string().max(MAX_ARG_CHARS).optional()
            .describe('restrict to a named backlog'),
          claimBy: z.string().max(MAX_ARG_CHARS).optional()
            .describe('actor name; appends a claim note via CAS update'),
        },
        // Selection is read-only, but claimBy performs a CAS write, so the
        // tool is advertised as mutating.
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async ({ backlog, claimBy }) => {
        const { tasks } = listTasks(ctx);
        const closed = new Set(
          tasks.filter((t) => t.state === 'CLOSE').map((t) => t.id));
        const isClaimed = (t) => Array.isArray(t.notes)
          && t.notes.some((n) => n.startsWith('claimed by '));
        const candidates = tasks.filter((t) =>
          t.state === 'PLAN'
          && (t.disposition ?? null) === null
          && !isClaimed(t)
          && (backlog === undefined || (t.backlog ?? 'default') === backlog)
          && (!Array.isArray(t.dependsOn)
            || t.dependsOn.every((d) => closed.has(d))));
        candidates.sort((a, b) =>
          (PRIORITY_RANK[a.priority] ?? 5) - (PRIORITY_RANK[b.priority] ?? 5)
          || String(a.createdAt).localeCompare(String(b.createdAt)));
        const next = candidates[0] ?? null;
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
          candidates: candidates.length,
        };
      }),
    },
    {
      name: 'scopegrain_task_meta',
      config: {
        title: 'Update Task Metadata',
        description: 'CAS metadata patch on a task: set semantic fields, append a note, or update a step status. Setting backlog to a named value (new or existing) requires `set.source` to bound-reference a registered decision mentioning that backlog, else BACKLOG_CREATION_FROZEN.',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS).describe('task UUID'),
          expectedRevision: z.number().int().min(0)
            .max(Number.MAX_SAFE_INTEGER).describe('CAS revision'),
          set: z.record(z.unknown()).optional()
            .describe('semantic fields patch (backlog, priority, type, ...)'),
          addNote: z.string().max(MAX_ARG_CHARS).optional(),
          stepIndex: z.number().int().min(0).max(1000000).optional(),
          stepStatus: z.enum(STEP_STATUSES).optional(),
        },
        annotations: WRITE_LOCAL,
      },
      handler: wrap(async (a) => {
        if (a.set?.backlog !== undefined) {
          assertBacklogAssignmentAllowed(ctx, a.set.backlog, a.set.source,
            [a.id]);
        }
        const input = {
          id: a.id, expectedRevision: a.expectedRevision,
        };
        if (a.set !== undefined) input.set = a.set;
        if (a.addNote !== undefined) input.addNote = a.addNote;
        if (a.stepIndex !== undefined || a.stepStatus !== undefined) {
          input.stepStatus = { index: a.stepIndex, status: a.stepStatus };
        }
        return updateTaskMeta(ctx, input);
      }),
    },
    {
      name: 'scopegrain_task_disposition',
      config: {
        title: 'Set Task Disposition',
        description: 'Set or clear a task disposition (deferred|icebox|future|discarded|cancelled; active clears)',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS).describe('task UUID'),
          expectedRevision: z.number().int().min(0)
            .max(Number.MAX_SAFE_INTEGER).describe('CAS revision'),
          kind: z.enum(DISPOSITION_KINDS),
          reason: z.string().max(MAX_ARG_CHARS).optional(),
          by: z.string().max(MAX_ARG_CHARS).optional(),
        },
        annotations: WRITE_DISCARD,
      },
      handler: wrap(async (a) => updateTaskMeta(ctx, {
        id: a.id, expectedRevision: a.expectedRevision,
        disposition: a.kind === 'active' ? null : {
          kind: a.kind,
          ...(a.reason !== undefined ? { reason: a.reason } : {}),
          ...(a.by !== undefined ? { by: a.by } : {}),
        },
      })),
    },
    {
      name: 'scopegrain_task_transition',
      config: {
        title: 'Transition Task',
        description: 'Drive the task FSM with the same CAS transition the '
          + 'CLI `task transition` runs: dry-run by default (returns the '
          + 'exact record the write would store, methodology gates '
          + 'included); apply:true commits. On CLOSE the outcome is '
          + 'archived to the progress log (best-effort), same as the CLI.',
        inputSchema: {
          taskId: z.string().max(MAX_ARG_CHARS).describe('task UUID'),
          to: z.enum(knownStates()).describe('target workflow state'),
          expectedRevision: z.number().int().min(0)
            .max(Number.MAX_SAFE_INTEGER).describe('CAS revision'),
          verification: z.record(z.unknown()).optional()
            .describe('verification evidence payload'),
          review: z.record(z.unknown()).optional()
            .describe('review evidence payload'),
          apply: z.boolean().optional()
            .describe('commit the transition; omitted/false previews'),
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
        if (a.apply !== true) {
          validateTransitionInput(input);
          const evaluated = evaluateTaskTransition(
            ctx, getTask(ctx, input.id), input);
          return { mode: 'dry-run', applied: false, task: evaluated.next };
        }
        const next = transitionTask(ctx, input);
        if (next.state === 'CLOSE') {
          try {
            appendWorklog(ctx, 'progress', {
              taskId: next.id, title: next.title,
              result: next.review?.verdict ?? 'closed',
              summary: next.contract, domain: next.backlog,
            });
          } catch { }
        }
        return { mode: 'applied', applied: true, task: next };
      }),
    },
    {
      name: 'scopegrain_task_repair',
      config: {
        title: 'Repair Task Evidence',
        description: 'Clear invalid stored verification/review evidence '
          + 'on a task record wedged by TASK_MALFORMED evidence, with '
          + 'the same bounded CAS repair the CLI `task repair` runs: '
          + 'dry-run by default (returns the exact record the write '
          + 'would store); apply:true commits. Only fields that '
          + 'actually fail validation are cleared — valid evidence is '
          + 'refused, never cleared — and the audit entry '
          + '`evidence-repair` records actor and reason. Records in '
          + 'the owned store (record-ownership sidecar present) fail '
          + 'closed with OWNED_TASK_REPAIR_UNSUPPORTED on both paths.',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS).describe('task UUID'),
          expectedRevision: z.number().int().min(0)
            .max(Number.MAX_SAFE_INTEGER).describe('CAS revision'),
          clear: z.array(z.string().max(MAX_ARG_CHARS)).min(1).max(2)
            .describe("evidence fields to clear if invalid; only "
              + "'verification'|'review' (core validates the domain)"),
          reason: z.string().max(MAX_ARG_CHARS)
            .describe('why the stored evidence is being cleared'),
          actor: z.string().max(MAX_ARG_CHARS)
            .describe('who performs the repair'),
          apply: z.boolean().optional()
            .describe('commit the repair; omitted/false previews'),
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
        description: 'Create a task record in the initial workflow state '
          + 'with the same normalization the CLI `task create` runs: '
          + 'dry-run by default; apply:true writes the record. Pass '
          + '`input` for the full task input document (methodology '
          + 'assessment, V3 fields) or the flat fields '
          + '(title/contract/authorContext/scope plus optional '
          + 'specId/designId/planKey/scenarioRefs/dependsOn/goalIds); '
          + '`input` is mutually exclusive with the flat fields. '
          + 'Setting a named backlog (new or existing) requires '
          + '`input.source` to bound-reference a registered decision '
          + 'mentioning that backlog (a different task by slug/id '
          + 'whose title/contract/notes mention it, or a file under '
          + 'the decisions path whose content mentions it), else '
          + 'BACKLOG_CREATION_FROZEN.',
        inputSchema: {
          input: z.record(z.unknown()).optional()
            .describe('full task input document (task create --input keys)'),
          title: z.string().max(MAX_ARG_CHARS).optional(),
          contract: z.string().max(MAX_ARG_CHARS).optional(),
          authorContext: z.string().max(MAX_ARG_CHARS).optional(),
          scope: z.array(z.string().max(MAX_ARG_CHARS)).max(256).optional()
            .describe('relative scope paths inside the project'),
          specId: z.string().max(MAX_ARG_CHARS).optional()
            .describe('structured specification UUID'),
          designId: z.string().max(MAX_ARG_CHARS).optional()
            .describe('design artifact UUID bound to specId'),
          planKey: z.string().max(MAX_ARG_CHARS).optional(),
          scenarioRefs: z.array(z.string().max(MAX_ARG_CHARS)).max(256)
            .optional(),
          methodology: z.record(z.unknown()).optional()
            .describe('methodology assessment (organic-sdd)'),
          dependsOn: z.array(z.string().max(MAX_ARG_CHARS)).max(256)
            .optional().describe('task UUIDs this task depends on'),
          relations: z.record(
            z.array(z.string().max(MAX_ARG_CHARS)).max(256))
            .optional().describe('typed edges: see|supersedes|duplicateOf|blocks'),
          goalIds: z.array(z.string().max(MAX_ARG_CHARS)).max(256)
            .optional(),
          apply: z.boolean().optional()
            .describe('write the record; omitted/false previews'),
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
        if (a.input === undefined) {
          const mode = validateMethodologyMode(
            ctx.config.methodology, 'config.methodology');
          if (mode !== 'manual'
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
        assertBacklogAssignmentAllowed(ctx, input?.backlog, input?.source,
          [a.input?.id, a.input?.slug]);
        if (a.apply === true) {
          return { mode: 'applied', applied: true,
            task: createTask(ctx, input) };
        }
        const prepared = prepareTask(ctx, input);
        return { mode: 'dry-run', applied: false, task: prepared.task };
      }),
    },
    {
      name: 'scopegrain_memory_add',
      config: {
        title: 'Append Memory Entry',
        description: 'Append an entry to an operational memory log (lessons|outcomes|progress|activity)',
        inputSchema: {
          log: z.enum(WORKLOG_APPEND),
          entry: z.record(z.unknown())
            .describe('log entry fields; validated by the core'),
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
        description: 'Create an owned free-text note under the project '
          + 'memory paths (journaled two-event creation with ownership '
          + 'sidecar); previews by default, only apply:true writes',
        inputSchema: {
          title: z.string().max(MAX_ARG_CHARS),
          body: z.string().max(16000),
          tags: z.array(z.string().max(64)).max(32).optional(),
          links: z.array(z.object({
            kind: z.enum(NOTE_LINK_KINDS),
            id: z.string().max(64),
          })).max(64).optional()
            .describe('links to proven notes: {kind: see|supersedes|'
              + 'duplicateOf|blocks, id: note UUID}'),
          apply: z.boolean().optional()
            .describe('commit the note; omitted previews read-only'),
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
          id: z.string().max(MAX_ARG_CHARS).describe('note UUID'),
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
        description: 'List proven owned notes, newest first; unproven '
          + 'files surface as malformed, never adopted',
        inputSchema: {},
        annotations: READ_ONLY,
      },
      handler: wrapUntrusted('note', async () => noteStore().store.list()),
    },
    {
      name: 'scopegrain_note_search',
      config: {
        title: 'Search Notes',
        description: 'Case-insensitive substring search over proven note '
          + 'titles, bodies and tags (local text search; semantic search '
          + 'stays with the memory backend sync)',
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
        description: 'Resolved outbound links and inbound references '
          + 'for one proven note',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS).describe('note UUID'),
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
          metrics: z.record(z.unknown()).optional(),
          status: z.enum(GOAL_STATUSES).optional()
            .describe('initial status (default open)'),
          successMetrics: z.array(z.record(z.unknown())).max(64).optional()
            .describe('{name, operator, target, current?, source?} items; '
              + 'validated by the core'),
          guardrails: z.array(
            z.union([z.string().max(MAX_ARG_CHARS), z.record(z.unknown())]))
            .max(64).optional()
            .describe('non-empty strings or metric items; validated by '
              + 'the core'),
          priority: z.enum(GOAL_PRIORITIES).optional(),
          deadline: z.string().max(MAX_ARG_CHARS).optional()
            .describe('ISO date YYYY-MM-DD[THH:mm]; validated by the core'),
          modality: z.enum(GOAL_MODALITIES).optional(),
          parentGoalId: z.string().max(MAX_ARG_CHARS).optional()
            .describe('existing goal UUID; a dangling parent is rejected'),
          linkedPlanKeys: z.array(z.string().max(MAX_ARG_CHARS)).max(64)
            .optional()
            .describe('plan slugs; deduplicated by the core'),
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
        description: 'List goals; latest entry per id wins, one page at a time',
        inputSchema: {
          limit: z.number().int().min(1).max(1000).optional()
            .describe('page size, default 100'),
          cursor: z.string().max(64).optional()
            .describe('nextCursor from the previous page'),
        },
        annotations: READ_ONLY,
      },
      handler: wrap(async ({ limit, cursor }) => {
        const all = listGoals(ctx);
        const { page, nextCursor } = paginate(all.goals, { limit, cursor });
        return { ...all, goals: page, nextCursor };
      }),
    },
    {
      name: 'scopegrain_goal_transition',
      config: {
        title: 'Transition Goal',
        description: 'Change a goal status (open|proposed|active|at-risk|'
          + 'verifying|achieved|stalled|abandoned|dropped)',
        inputSchema: {
          id: z.string().max(MAX_ARG_CHARS).describe('goal UUID'),
          to: z.enum(GOAL_STATUSES),
        },
        annotations: WRITE_DISCARD,
      },
      handler: wrap(async ({ id, to }) => transitionGoal(ctx, id, to)),
    },
    {
      name: 'scopegrain_metrics',
      config: {
        title: 'Task Metrics',
        description: 'Derived task metrics: state/backlog/priority/disposition counts, verification and first-try rates, close-time percentiles, per-skill outcomes',
        inputSchema: {},
        annotations: READ_ONLY,
      },
      handler: wrap(async () => taskMetrics(ctx)),
    },
    // Self-describing contract inventory (spec-kit parity). The handler
    // closes over the `tools` array itself, so the advertised inventory
    // can never drift from what the server actually registers.
    {
      name: 'scopegrain_mcp_inventory',
      config: {
        title: 'MCP Tool Inventory',
        description: 'Formal MCP tool inventory: every registered tool '
          + 'with its disposition (read-only | local-write), contract '
          + 'version, argument capability list and network posture. '
          + 'Derived from the live descriptors.',
        inputSchema: {},
        annotations: READ_ONLY,
      },
      handler: wrap(async () => buildMcpInventory(tools)),
    },
  ];
  for (const t of tools) {
    t.config.outputSchema = OUTPUT[t.name] ?? OBJECT;
  }
  if (allowWrite === false) {
    for (const t of tools) {
      if (t.config.annotations?.readOnlyHint === false) {
        t.handler = async () => errorResult(err('WRITE_DISABLED',
          'writes over MCP HTTP are disabled without the --allow-write '
          + 'opt-in (mcp --http --allow-write)'));
      }
    }
  }
  return strictify(tools);
}

// Server version reported to MCP clients — read from the package
// manifest so it cannot drift behind the released version.
const PKG_VERSION = JSON.parse(fs.readFileSync(
  new URL('../../package.json', import.meta.url), 'utf8')).version;

// Constructs the MCP server and registers all tools WITHOUT connecting a
// transport. Returns {server, ctx} so callers/tests can inspect registration.
export async function createMCPServer({ project, config, allowWrite }) {
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const { z } = await import('zod');
  const ctx = resolveContext({ project, config });
  const server = new McpServer({ name: 'scopegrain', version: PKG_VERSION });
  for (const tool of createMCPTools(ctx, z, { allowWrite })) {
    // Explicit strict object schema: the SDK preserves it, so unknown wire
    // args are rejected BEFORE the handler (raw shape would strip them).
    server.registerTool(tool.name, {
      ...tool.config,
      inputSchema: z.object(tool.config.inputSchema ?? {}).strict(),
    }, tool.handler);
  }
  // Read-only MCP resources: the same data the tools return, addressable by
  // URI so a host can attach them directly (no tool round-trip). They never
  // write and are bounded like their tool counterparts.
  server.registerResource('context-packet', 'scopegrain://context', {
    title: 'Session context packet',
    description: 'Session-start packet for the bound project '
      + '(same shape as scopegrain_context).',
    mimeType: 'application/json',
  }, async (uri) => ({
    contents: [{
      uri: uri.href, mimeType: 'application/json',
      text: JSON.stringify(await assembleContextPacket(ctx, {}), null, 2),
    }],
  }));
  server.registerResource('catalog', 'scopegrain://catalog', {
    title: 'Workspace catalog',
    description: 'Active catalog entries (kind/id/description) and aliases '
      + 'for the bound project.',
    mimeType: 'application/json',
  }, async (uri) => {
    const c = loadWorkspaceCatalog(ctx);
    return {
      contents: [{
        uri: uri.href, mimeType: 'application/json',
        text: JSON.stringify({
          entries: c.entries.map((e) => ({
            kind: e.kind, id: e.id, description: e.description,
          })),
          aliases: c.aliases ?? {},
        }, null, 2),
      }],
    };
  });
  return { server, ctx };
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

// Write tools over HTTP require the explicit `allowWrite: true` opt-in
// (`mcp --http --allow-write`); without it they answer WRITE_DISABLED and
// never reach a backend, while read tools keep working. The stdio
// transport does not take this gate (see startMCPServer).
export async function startMCPHttpServer({ project, config, port = MCP_HTTP_PORT, allowWrite = false }) {
  const { StreamableHTTPServerTransport } =
    await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
  const http = await import('node:http');
  const { server } = await createMCPServer({
    project, config, allowWrite: allowWrite === true,
  });
  // Stateless: one transport serves every request; no session id needed for
  // a single local operator. enableJsonResponse keeps replies plain JSON
  // (no SSE stream to hold open), which also makes the endpoint testable.
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined, enableJsonResponse: true,
  });
  await server.connect(transport);
  const httpServer = http.createServer((req, res) => {
    if (!requestOriginAllowed(req)) {
      req.resume();
      res.writeHead(421, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        error: {
          code: 'MISDIRECTED_REQUEST',
          message: 'this MCP endpoint only answers requests addressed '
            + 'to its loopback socket',
        },
      }));
      return;
    }
    transport.handleRequest(req, res).catch((e) => {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
      }
      res.end(JSON.stringify({ error: String(e?.message ?? e) }));
    });
  });
  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, '127.0.0.1', () => {
      httpServer.removeListener('error', reject);
      resolve();
    });
  });
  process.stderr.write(`scopegrain mcp: HTTP on http://127.0.0.1:${
    httpServer.address().port} (Streamable HTTP)\n`);
  return httpServer;
}

export async function startMCPServer({ project, config, http: useHttp = false, allowWrite = false }) {
  // The write opt-in gates HTTP only; stdio keeps its existing behavior.
  if (useHttp) return startMCPHttpServer({ project, config, allowWrite });
  const { StdioServerTransport } =
    await import('@modelcontextprotocol/sdk/server/stdio.js');
  const { server } = await createMCPServer({ project, config });
  process.stderr.write(`scopegrain mcp: ${PROTOCOL_NOTE}\n`);
  await server.connect(new StdioServerTransport());
  return server;
}

// Main guard: running `node src/mcp/server.mjs --project P [--config C]`
// starts the server; importing the module does not.
const invokedAs = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedAs && invokedAs === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  // A flag without a value must not swallow the next flag: missing or
  // '--'-prefixed values are absent, not arguments.
  const flagValue = (flag) => {
    const i = argv.indexOf(flag);
    const v = i >= 0 ? argv[i + 1] : undefined;
    return v !== undefined && !v.startsWith('--') ? v : undefined;
  };
  const project = flagValue('--project');
  if (!project) {
    const payload = toErrorPayload(
      err('INVALID_ARGS', 'mcp requires --project PATH'));
    process.stderr.write(JSON.stringify({ error: payload }) + '\n');
    process.exitCode = 1;
  } else {
    const config = flagValue('--config');
    startMCPServer({
      project, config,
      http: argv.includes('--http'),
      allowWrite: argv.includes('--allow-write'),
    }).catch((e) => {
      const payload = toErrorPayload(e);
      process.stderr.write(JSON.stringify({ error: payload }) + '\n');
      process.exitCode = 1;
    });
  }
}
