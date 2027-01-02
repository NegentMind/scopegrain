// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import path from 'node:path';
import { err } from '../core/errors.mjs';
import { validateMethodologyMode } from '../core/config.mjs';
import { resolveContext } from '../core/context.mjs';
import { isInside, isSameOrAncestor, resolveInside } from '../core/paths.mjs';
import { lstatOrNull } from '../core/fsx.mjs';
import { assertBacklogAssignmentAllowed } from '../core/backlog-freeze.mjs';
import { decimalInt, projectFlag, readInputFile, readJsonInput, requireFlag, validateEvidenceArg } from './args.mjs';
import { finishCreation } from './creation.mjs';

// Contrast an edited path against the project root and the task's declared
// scope (stored canonical paths, same-or-ancestor, case-sensitive like the
// other scope authorizations). Host payloads carry absolute paths; a
// relative --path resolves against the project root. Any rejection —
// escape, malformed, symlink chain, empty scope, outside scope — fails
// closed as inScope:false with the reason attached to the gate decision.
function gatePathCheck(ctx, task, rawPath) {
  try {
    const abs = path.isAbsolute(rawPath)
      ? path.resolve(rawPath)
      : path.resolve(ctx.projectRoot, rawPath);
    if (!isInside(ctx.projectRoot, abs)) {
      return {
        path: null, inScope: false,
        reason: `edited path escapes the project root: ${rawPath}`,
      };
    }
    const relInput = path.relative(ctx.projectRoot, abs)
      .split(path.sep).join('/');
    const inside = resolveInside(ctx.projectRoot, relInput, 'gate path');
    const rel = path.relative(ctx.projectRoot, inside)
      .split(path.sep).join('/');
    const scope = Array.isArray(task.scope) ? task.scope : [];
    if (scope.length === 0) {
      return {
        path: rel, inScope: false,
        reason: `path '${rel}' cannot be in scope: the task declares no writable scope`,
      };
    }
    // The bounded allowOpencode opt-in lets a task that explicitly declares
    // scope '.opencode' (or a subtree) authorize edits under the OpenCode
    // host root. Every other reserved prefix and every uncovered path stay
    // rejected; traversal, containment and symlink checks already ran
    // through toCanonicalRelative/resolveInside above.
    const inScope = scope.some(
      (s) => isSameOrAncestor(s, rel,
        { caseSensitive: true, allowOpencode: true }));
    return {
      path: rel, inScope,
      reason: inScope
        ? `path '${rel}' is within the task's declared scope`
        : `path '${rel}' is outside the task's declared scope (${scope.join(', ')})`,
    };
  } catch (e) {
    return {
      path: null, inScope: false,
      reason: `edited path rejected: ${e?.message ?? e}`,
    };
  }
}

// Task 400 backlog freeze (CLI surface guard): the rule itself lives in
// src/core/backlog-freeze.mjs, shared with the MCP and viewer data-edit
// surfaces. `task create --input` / `task meta --input` setting backlog to
// a named value require a bound registered-decision reference in the
// existing free-form `source` field. The reference is evaluated against
// the store as it was BEFORE cmdTask writes below, so a `source` written
// by the very same operation can never satisfy its own guard. An
// unreadable input file is left for the create/meta branches to reject
// with their own errors.
const LEGACY_CREATE_FLAGS = ['--title', '--contract', '--author',
  '--scope', '--spec', '--design', '--plan'];

function guardBacklogAssignment(ctx, sub, positional, flags, listTasks) {
  if (sub !== 'create' && sub !== 'meta') return;
  if (!flags?.['--input'] && !Object.hasOwn(flags ?? {}, '--data')) return;
  // Mirror the create branch's mutual-exclusion seam: `--input` plus
  // legacy create flags must be rejected there BEFORE the input file
  // is read, so the guard leaves that combination untouched.
  if (sub === 'create'
      && LEGACY_CREATE_FLAGS.some((n) => Object.hasOwn(flags, n))) return;
  let input;
  try {
    input = readJsonInput(flags, 'task input');
  } catch { return; }
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return;
  }
  const set = sub === 'meta' ? input.set : null;
  if (sub === 'meta'
      && (set === null || typeof set !== 'object' || Array.isArray(set))) {
    return;
  }
  const createDoc = sub === 'create' && flags?.['--owned'] === true
    && input?.task !== null && typeof input?.task === 'object'
    && !Array.isArray(input.task) ? input.task : input;
  const backlog = sub === 'meta' ? set.backlog : createDoc.backlog;
  const ref = sub === 'meta' ? set.source : createDoc.source;
  if (backlog == null || backlog === 'default') return;
  if (typeof backlog !== 'string') return; // core validation owns it
  // Pre-operation snapshot: cmdTask has not written anything yet, so
  // neither the backlog nor the `source` this operation is about to
  // store are ever consulted as their own justification.
  const { tasks } = listTasks(ctx);
  const self = new Set((sub === 'meta'
    ? [positional?.[0], input.id] : [createDoc.id, createDoc.slug])
    .filter((v) => typeof v === 'string'));
  for (const seed of [...self]) {
    const selfTask = tasks.find((t) => t.id === seed || t.slug === seed);
    if (selfTask !== undefined) {
      self.add(selfTask.id);
      if (typeof selfTask.slug === 'string') self.add(selfTask.slug);
    }
  }
  assertBacklogAssignmentAllowed(ctx,
    { backlog, ref, selfRefs: [...self], tasks });
}

export async function cmdTask(sub, positional, flags, io) {
  const { getTask, getTaskForRepair, listTasks, prepareTask, RELATION_KINDS } =
    await import('../core/tasks.mjs');
  const {
    transitionTask, updateTaskMeta, checkAction, evaluateTaskMeta,
    evaluateTaskTransition, validateMetaUpdateInput,
    validateTransitionInput, authorizeTask, evaluateTaskAuthorization,
    validateAuthorizeInput, reassessTask, evaluateTaskReassessment,
    validateReassessInput, repairTaskEvidence, evaluateTaskRepair,
    validateRepairInput,
  } = await import('../core/transition.mjs');
  const { appendWorklog, closeProgressOutcome } =
    await import('../core/worklog.mjs');
  const { appendGateDecision, gateDecisionsRel } =
    await import('../core/gate-decisions.mjs');
  const { writeTaskDoc } = await import('../core/taskdoc.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags),
    config: flags['--config'],
  });
  const owned = flags['--owned'] === true;
  const ownedFlow = async () => {
    const { createOwnedFlowForWorkspace } =
      await import('../core/owned-flow.mjs');
    return createOwnedFlowForWorkspace(ctx);
  };
  const ownedEnvelope = (result) => ({
    ...result,
    mode: result.mode,
    applied: result.mode === 'applied',
    task: result.record,
  });
  guardBacklogAssignment(ctx, sub, positional, flags, listTasks);
  if (sub === 'create') {
    const legacyFlags = ['--title', '--contract', '--author', '--scope',
      '--spec', '--design', '--plan'];
    if (owned) {
      if (!Object.hasOwn(flags, '--input') && !Object.hasOwn(flags, '--data')) {
        throw err('INVALID_ARGS',
          'task create --owned requires --input FILE or --data JSON carrying '
          + 'the explicit {areaIds, task} envelope');
      }
      if (legacyFlags.some((name) => Object.hasOwn(flags, name))) {
        throw err('INVALID_ARGS',
          '--input is mutually exclusive with legacy task create flags');
      }
      const input = readJsonInput(flags, 'owned task input');
      const flow = await ownedFlow();
      return ownedEnvelope(flags['--apply']
        ? flow.task.create(input) : flow.task.prepare(input));
    }
    if (Object.hasOwn(flags, '--input') || Object.hasOwn(flags, '--data')) {
      if (legacyFlags.some((name) => Object.hasOwn(flags, name))) {
        throw err('INVALID_ARGS',
          '--input is mutually exclusive with legacy task create flags');
      }
      const input = readJsonInput(flags, 'task input');
      const prepared = prepareTask(ctx, input);
      return await finishCreation(ctx, 'task', prepared.task, prepared.file, flags);
    }
    // Methodology-gated modes cannot be satisfied by the flag form: flags
    // cannot express an assessment, and --input is the only way to supply
    // one. Fail before flag-level validation so the error names the
    // supported path instead of bubbling an unexplained gate failure.
    // The formal --spec/--design pair still flows through the same
    // normalization as --input, so it stays legal under every mode.
    const mode = validateMethodologyMode(
      ctx.config.methodology, 'config.methodology');
    if (mode !== 'manual'
        && !Object.hasOwn(flags, '--spec') && !Object.hasOwn(flags, '--design')) {
      throw err('METHODOLOGY_REQUIRED',
        `task create under methodology '${mode}' requires --input FILE|- ` +
        'or --data JSON carrying a methodology assessment or the specId+designId pair; ' +
        'the flag form cannot express an assessment — run ' +
        '`scopegrain task create --project . --print-template` for a ready ' +
        'template, see docs/methodology.md and schemas/organic-assessment.schema.json');
    }
    const scope = flags['--scope']
      ? flags['--scope'].split(',').map((s) => s.trim()).filter(Boolean)
      : [];
    // The legacy flag form follows the same preview/--apply gate as
    // --input (FIND-028): prepare shows the exact record it would write
    // and only --apply persists it.
    const prepared = prepareTask(ctx, {
      title: requireFlag(flags, '--title'),
      contract: requireFlag(flags, '--contract'),
      authorContext: requireFlag(flags, '--author'),
      scope,
      ...(Object.hasOwn(flags, '--spec') ? { specId: flags['--spec'] } : {}),
      ...(Object.hasOwn(flags, '--design') ? { designId: flags['--design'] } : {}),
      ...(Object.hasOwn(flags, '--plan') ? { planKey: flags['--plan'] } : {}),
    });
    return await finishCreation(ctx, 'task', prepared.task, prepared.file, flags);
  }
  if (sub === 'list') {
    const includeArchived = flags['--include-archived'] === true;
    const result = listTasks(ctx,
      includeArchived ? { includeArchived: true } : undefined);
    if (flags['--backlog']) {
      const name = flags['--backlog'];
      result.tasks = result.tasks.filter(
        (t) => (t.backlog ?? 'default') === name);
    }
    if (flags['--state'] !== undefined) {
      const { knownStates } = await import('../core/policy.mjs');
      const states = knownStates();
      if (!states.includes(flags['--state'])) {
        throw err('INVALID_ARGS',
          `--state must be one of ${states.join('|')}`);
      }
      result.tasks = result.tasks.filter(
        (t) => t.state === flags['--state']);
    }
    if (flags['--priority'] !== undefined) {
      const priorities = ['p0', 'p1', 'p2', 'p3', 'backlog'];
      if (!priorities.includes(flags['--priority'])) {
        throw err('INVALID_ARGS',
          `--priority must be one of ${priorities.join('|')}`);
      }
      result.tasks = result.tasks.filter(
        (t) => t.priority === flags['--priority']);
    }
    // Bounded listing by default: summary rows
    // (id,title,state,priority,updatedAt) on non-TTY output (the declared
    // surface help contract) and whenever --summary is passed; a TTY without
    // --summary keeps full records for interactive inspection. Asking for
    // the tasks field explicitly (--fields ...tasks...) also keeps full
    // records so scripts can fetch complete records on non-TTY too. Filters
    // apply before slicing (task 97e0e148).
    const fieldList = flags['--fields'] !== undefined
      ? String(flags['--fields']).split(',').map((s) => s.trim())
        .filter(Boolean)
      : null;
    const asksFullTasks = fieldList !== null && fieldList.includes('tasks');
    const summary = flags['--summary'] === true
      || (io?.isTTY !== true && !asksFullTasks);
    const shape = (list) => (summary ? list.map((t) => ({
      id: t.id, title: t.title, state: t.state,
      priority: t.priority ?? null, updatedAt: t.updatedAt,
      ...(includeArchived ? { archived: t.archived === true } : {}),
    })) : list);
    const base = { ...result, ...(summary ? { summary: true } : {}) };
    // Pagination is opt-in: without --limit/--cursor the full (post-filter)
    // listing is returned; with either flag the same stable order is sliced
    // and `nextCursor` names the next offset; `total` is the unpaginated
    // post-filter count, so a page is never mistaken for the whole registry.
    if (flags['--limit'] === undefined && flags['--cursor'] === undefined) {
      return { ...base, tasks: shape(result.tasks) };
    }
    const { paginate } = await import('../core/pagination.mjs');
    const { page, nextCursor } = paginate(result.tasks, {
      limit: flags['--limit'] === undefined
        ? undefined : decimalInt(flags['--limit'], '--limit'),
      cursor: flags['--cursor'],
    });
    return { ...base, tasks: shape(page), total: result.tasks.length,
      returned: page.length, nextCursor };
  }
  if (sub === 'archive') {
    const { archiveTasks } = await import('../core/archive.mjs');
    return archiveTasks(ctx, {
      states: flags['--state'],
      ids: flags['--id'],
      apply: flags['--apply'] === true,
    });
  }
  if (sub === 'restore') {
    const { restoreTasks } = await import('../core/archive.mjs');
    const ids = [];
    if (flags['--id'] !== undefined) {
      ids.push(...String(flags['--id']).split(',')
        .map((s) => s.trim()).filter(Boolean));
    }
    for (const value of positional) ids.push(value);
    return restoreTasks(ctx, {
      ids: ids.length > 0 ? ids : undefined,
      all: flags['--all'] === true,
      apply: flags['--apply'] === true,
    });
  }
  // Meta mutations share updateTaskMeta; without --apply the same pure
  // evaluation (CAS revision check included) previews the record the
  // write would produce — the dry-run validates exactly like apply.
  const previewMeta = (input) => {
    validateMetaUpdateInput(input);
    const evaluated = evaluateTaskMeta(ctx, getTask(ctx, input.id), input);
    return { mode: 'dry-run', applied: false, task: evaluated.next };
  };
  const appliedMeta = (input) => ({
    mode: 'applied', applied: true, task: updateTaskMeta(ctx, input),
  });
  if (sub === 'meta') {
    const input = readJsonInput(flags, 'task meta input');
    if (flags['--revision'] === undefined) {
      throw err('INVALID_ARGS', '--revision N is required');
    }
    const metaInput = {
      id: positional[0],
      expectedRevision: decimalInt(flags['--revision'], '--revision'),
      ...input,
    };
    return flags['--apply']
      ? appliedMeta(metaInput) : previewMeta(metaInput);
  }
  // Evidence repair: the bounded recovery path for records wedged by
  // TASK_MALFORMED stored evidence. Same dry-run convention as meta.
  if (sub === 'repair') {
    if (flags['--revision'] === undefined) {
      throw err('INVALID_ARGS', '--revision N is required');
    }
    const repairInput = {
      id: positional[0],
      expectedRevision: decimalInt(flags['--revision'], '--revision'),
      clear: String(requireFlag(flags, '--clear'))
        .split(',').map((s) => s.trim()).filter(Boolean),
      reason: requireFlag(flags, '--reason'),
      actor: requireFlag(flags, '--actor'),
    };
    if (!flags['--apply']) {
      validateRepairInput(repairInput);
      const evaluated = evaluateTaskRepair(
        ctx, getTaskForRepair(ctx, repairInput.id), repairInput);
      return { mode: 'dry-run', applied: false, task: evaluated.next };
    }
    return { mode: 'applied', applied: true,
      task: repairTaskEvidence(ctx, repairInput) };
  }
  if (sub === 'authorize') {
    if (flags['--revision'] === undefined) {
      throw err('INVALID_ARGS', '--revision N is required');
    }
    const authInput = {
      id: positional[0],
      expectedRevision: decimalInt(flags['--revision'], '--revision'),
      actor: requireFlag(flags, '--actor'),
      reference: requireFlag(flags, '--reference'),
    };
    if (!flags['--apply']) {
      validateAuthorizeInput(authInput);
      const evaluated = evaluateTaskAuthorization(
        ctx, getTask(ctx, authInput.id), authInput);
      return { mode: 'dry-run', applied: false, task: evaluated.next };
    }
    return { mode: 'applied', applied: true,
      task: authorizeTask(ctx, authInput) };
  }
  if (sub === 'reassess') {
    if (flags['--revision'] === undefined) {
      throw err('INVALID_ARGS', '--revision N is required');
    }
    const reassessInput = {
      id: positional[0],
      expectedRevision: decimalInt(flags['--revision'], '--revision'),
      methodology: readJsonInput(flags, 'task reassessment'),
    };
    if (!flags['--apply']) {
      validateReassessInput(reassessInput);
      const evaluated = evaluateTaskReassessment(
        ctx, getTask(ctx, reassessInput.id), reassessInput);
      return { mode: 'dry-run', applied: false, task: evaluated.next };
    }
    return { mode: 'applied', applied: true,
      task: reassessTask(ctx, reassessInput) };
  }
  if (sub === 'link-suggest') {
    // Read-only: suggestions are hints for `task link --apply`, never
    // writes. `--apply` is deliberately unsupported — there is nothing
    // idempotent or reviewable in bulk-inferring relations.
    const { suggestTaskLinks } = await import('../core/link-suggest.mjs');
    const { listPlans } = await import('../core/plans.mjs');
    const suggestions = suggestTaskLinks({
      tasks: listTasks(ctx).tasks,
      plans: listPlans(ctx).plans,
    });
    return { suggestions, count: suggestions.length };
  }
  if (sub === 'link' || sub === 'unlink') {
    if (flags['--revision'] === undefined) {
      throw err('INVALID_ARGS', '--revision N is required');
    }
    const kind = flags['--kind'];
    if (kind !== undefined && !RELATION_KINDS.has(kind)) {
      throw err('INVALID_VALUE',
        `--kind must be one of ${[...RELATION_KINDS].join('|')}`);
    }
    const [id, target] = positional;
    if (target === id) {
      throw err('INVALID_VALUE', 'a task cannot depend on or relate to itself');
    }
    const task = getTask(ctx, id);
    const remove = sub === 'unlink';
    let set;
    if (kind === undefined) {
      // dependsOn names task records, not external refs — resolve the
      // target on link so typos do not write dead edges. unlink skips it:
      // removing a dead reference must stay possible.
      if (!remove) getTask(ctx, target);
      const cur = task.dependsOn ?? [];
      const next = remove
        ? cur.filter((x) => x !== target) : [...new Set([...cur, target])];
      set = { dependsOn: next };
    } else {
      const rel = { ...(task.relations ?? {}) };
      const cur = rel[kind] ?? [];
      const next = remove
        ? cur.filter((x) => x !== target) : [...new Set([...cur, target])];
      if (next.length === 0) delete rel[kind];
      else rel[kind] = next;
      set = { relations: rel };
    }
    const metaInput = {
      id,
      expectedRevision: decimalInt(flags['--revision'], '--revision'),
      set,
    };
    return flags['--apply']
      ? appliedMeta(metaInput) : previewMeta(metaInput);
  }
  if (sub === 'disposition') {
    if (flags['--revision'] === undefined) {
      throw err('INVALID_ARGS', '--revision N is required');
    }
    const kind = positional[1];
    const metaInput = {
      id: positional[0],
      expectedRevision: decimalInt(flags['--revision'], '--revision'),
      disposition: kind === 'active' ? null : {
        kind,
        ...(flags['--reason'] ? { reason: flags['--reason'] } : {}),
        ...(flags['--by'] ? { by: flags['--by'] } : {}),
      },
    };
    return flags['--apply']
      ? appliedMeta(metaInput) : previewMeta(metaInput);
  }
  if (sub === 'note') {
    if (flags['--revision'] === undefined) {
      throw err('INVALID_ARGS', '--revision N is required');
    }
    const metaInput = {
      id: positional[0],
      expectedRevision: decimalInt(flags['--revision'], '--revision'),
      addNote: requireFlag(flags, '--text'),
    };
    return flags['--apply']
      ? appliedMeta(metaInput) : previewMeta(metaInput);
  }
  if (sub === 'step') {
    if (flags['--revision'] === undefined) {
      throw err('INVALID_ARGS', '--revision N is required');
    }
    if (flags['--index'] === undefined || flags['--status'] === undefined) {
      throw err('INVALID_ARGS', '--index N and --status S are required');
    }
    const metaInput = {
      id: positional[0],
      expectedRevision: decimalInt(flags['--revision'], '--revision'),
      stepStatus: {
        index: decimalInt(flags['--index'], '--index'),
        status: flags['--status'],
      },
    };
    return flags['--apply']
      ? appliedMeta(metaInput) : previewMeta(metaInput);
  }
  if (sub === 'show') {
    if (positional.length !== 1) {
      throw err('INVALID_ARGS', 'task show requires exactly one ID');
    }
    if (owned) {
      const flow = await ownedFlow();
      return flow.task.get(positional[0]);
    }
    const { resolveTaskRef } = await import('../core/active.mjs');
    const { taskNextSteps } = await import('../core/next-steps.mjs');
    let task;
    let archived = false;
    let archivedAt = null;
    try {
      task = resolveTaskRef(ctx, positional[0]);
    } catch (e) {
      if (!e || (e.code !== 'NOT_FOUND' && e.code !== 'TASK_NOT_FOUND')) {
        throw e;
      }
      const { resolveArchivedTaskRef } =
        await import('../core/archive.mjs');
      const found = resolveArchivedTaskRef(ctx, positional[0]);
      if (!found) throw e;
      task = found.task;
      archived = true;
      archivedAt = found.entry?.archivedAt ?? null;
    }
    if (archived) {
      return { ...task, archived: true, archivedAt, nextSteps: null };
    }
    return { ...task, nextSteps: taskNextSteps(ctx, task) };
  }
  if (sub === 'activate') {
    if (positional.length !== 1) {
      throw err('INVALID_ARGS', 'task activate requires exactly one ID|SLUG');
    }
    const { setActiveTask, resolveTaskRef, activeTaskRel } =
      await import('../core/active.mjs');
    if (!flags['--apply']) {
      // resolveTaskRef runs the same NOT_FOUND gate as the write path.
      return {
        mode: 'dry-run', applied: false,
        plan: { verb: 'task activate',
          task: resolveTaskRef(ctx, positional[0]),
          pointer: activeTaskRel(ctx) },
      };
    }
    return setActiveTask(ctx, positional[0]);
  }
  if (sub === 'active') {
    const { getActiveTask } = await import('../core/active.mjs');
    const { task, source } = getActiveTask(ctx);
    return task
      ? { task, source }
      : { task: null, source: null,
        note: 'no active task; set via SCOPEGRAIN_TASK or task activate' };
  }
  if (sub === 'deactivate') {
    const { clearActiveTask, activeTaskRel } =
      await import('../core/active.mjs');
    if (!flags['--apply']) {
      // Same INVALID_STATE gate as clearActiveTask, minus the unlink.
      const abs = resolveInside(
        ctx.projectRoot, activeTaskRel(ctx), 'active-task');
      const st = lstatOrNull(abs);
      if (st && (st.isSymbolicLink() || !st.isFile())) {
        throw err('INVALID_STATE',
          `${activeTaskRel(ctx)} is not a regular file`);
      }
      return {
        mode: 'dry-run', applied: false,
        plan: { verb: 'task deactivate', pointer: activeTaskRel(ctx),
          cleared: st !== null },
      };
    }
    return clearActiveTask(ctx);
  }
  if (sub === 'converge') {
    if (positional.length !== 1) {
      throw err('INVALID_ARGS', 'task converge requires exactly one ID|SLUG');
    }
    const { evaluateConvergence, recordConvergence } =
      await import('../core/converge.mjs');
    const { resolveTaskRef } = await import('../core/active.mjs');
    const task = resolveTaskRef(ctx, positional[0]);
    return flags['--record']
      ? recordConvergence(ctx, task.id)
      : evaluateConvergence(ctx, task);
  }
  if (sub === 'analyze') {
    if (positional.length !== 1) {
      throw err('INVALID_ARGS', 'task analyze requires exactly one ID|SLUG');
    }
    const { analyzeTask } = await import('../core/analyze.mjs');
    const { resolveTaskRef } = await import('../core/active.mjs');
    return analyzeTask(ctx, resolveTaskRef(ctx, positional[0]).id);
  }
  if (sub === 'checklist') {
    const cl = await import('../core/checklists.mjs');
    if (Object.hasOwn(flags, '--input') || Object.hasOwn(flags, '--data')) {
      if (positional.length !== 0) {
        throw err('INVALID_ARGS', 'checklist create takes no positional ID');
      }
      const input = readJsonInput(flags, 'checklist input');
      const prepared = cl.prepareChecklist(ctx, input);
      return await finishCreation(
        ctx, 'checklist', prepared.record, prepared.file, flags);
    }
    if (positional.length === 0) {
      // Same semantics as the API store scan: malformed files are
      // listed with their typed error, never hidden behind an empty
      // list while their finding blocks ACCEPT (317 point 2).
      return cl.listChecklistsDetailed(ctx);
    }
    if (Object.hasOwn(flags, '--key') || Object.hasOwn(flags, '--status')) {
      if (!flags['--key'] || !flags['--status'] || !flags['--revision']) {
        throw err('INVALID_ARGS',
          'checklist mark requires --key CHK### --status S --revision N');
      }
      const markInput = {
        status: flags['--status'], note: flags['--text'],
        expectedRevision: decimalInt(flags['--revision'], '--revision'),
      };
      if (!flags['--apply']) {
        return {
          mode: 'dry-run', applied: false,
          plan: {
            verb: 'task checklist mark', id: positional[0],
            key: flags['--key'], status: markInput.status,
            revision: markInput.expectedRevision,
          },
        };
      }
      return cl.markChecklistItem(
        ctx, positional[0], flags['--key'], markInput);
    }
    return cl.getChecklist(ctx, positional[0]);
  }
  if (sub === 'doc') {
    if (positional.length !== 1) {
      throw err('INVALID_ARGS', 'task doc requires exactly one ID');
    }
    if (!flags['--apply']) {
      // Render and diff in memory: same renderer, same target path and the
      // same NOT_FOUND gate as writeTaskDoc, without the write.
      const { taskDocContentFor, taskDocPath } =
        await import('../core/taskdoc.mjs');
      const task = getTask(ctx, positional[0]);
      const abs = taskDocPath(ctx, task.id);
      let prior = null;
      try { prior = fs.readFileSync(abs, 'utf8'); } catch { /* absent */ }
      const content = taskDocContentFor(task, ctx.config?.locale, prior);
      return {
        mode: 'dry-run', applied: false,
        plan: { verb: 'task doc', taskId: task.id, path: abs,
          changed: prior !== content },
      };
    }
    return writeTaskDoc(ctx, positional[0]);
  }
  if (sub === 'transition') {
    if (positional.length !== 2) {
      throw err('INVALID_ARGS', 'task transition requires ID and STATE');
    }
    if (!flags['--revision']) {
      throw err('INVALID_ARGS', '--revision N is required');
    }
    const expectedRevision = decimalInt(flags['--revision'], '--revision');
    // The core transition path already releases the persisted pointer in
    // the same commit; capture the pre-state so the envelope can report a
    // release that happened below this hook (owned records release here).
    let activeBefore = null;
    try {
      const active = await import('../core/active.mjs');
      activeBefore = active.getActiveTask(ctx, {}).task?.id ?? null;
    } catch { /* active-task pointer is best-effort session metadata */ }
    const evidence = flags['--evidence']
      ? validateEvidenceArg(readInputFile(flags['--evidence'], 'evidence file'))
      : {};
    const transitionInput = {
      id: positional[0],
      to: positional[1],
      expectedRevision,
      ...evidence,
    };
    let next;
    let ownedResult = null;
    if (owned) {
      const flow = await ownedFlow();
      const proof = flow.task.get(transitionInput.id);
      if (!flags['--apply']) {
        validateTransitionInput(transitionInput);
        const evaluated = evaluateTaskTransition(
          ctx, proof.record, transitionInput);
        return { mode: 'dry-run', applied: false, task: evaluated.next };
      }
      ownedResult = flow.task.transition({
        areaIds: [...proof.ownership.scope.areaIds],
        transition: transitionInput,
      });
      next = ownedResult.record;
    } else {
      if (!flags['--apply']) {
        // Same input gate and policy evaluation as the write path (pure
        // evaluateTaskTransition): the preview is the exact record --apply
        // would store, methodology gates included.
        validateTransitionInput(transitionInput);
        const evaluated = evaluateTaskTransition(
          ctx, getTask(ctx, transitionInput.id), transitionInput);
        return { mode: 'dry-run', applied: false, task: evaluated.next };
      }
      next = transitionTask(ctx, transitionInput);
    }
    // Starting work (entering ACT) makes the task the session's active task
    // so the native edit/exec gate has a concrete scope. Entering a state
    // that authorizes neither edit nor verify (REVIEW, ACCEPT, CLOSE, ...)
    // releases the persisted pointer when it still names this task, so the
    // next native gate call cannot deadlock on a stale REVIEW pointer.
    let activeTaskCleared = false;
    try {
      const active = await import('../core/active.mjs');
      const aligned = active.syncActiveTaskOnTransition(
        ctx, next.id, next.state);
      activeTaskCleared = aligned?.cleared === true;
      if (!activeTaskCleared && active.stateReleasesActiveTask(next.state)
          && activeBefore === next.id) {
        const after = active.getActiveTask(ctx, {}).task?.id ?? null;
        activeTaskCleared = after !== next.id;
      }
    } catch { /* active-task pointer is best-effort session metadata */ }
    // Closing a task archives its outcome in the progress log: the
    // avance/backlog-history loop is append-only and derives from the
    // final stored record, not from the transition input. The outcome and
    // verify-run ids come from the minimum measurement frame.
    if (next.state === 'CLOSE') {
      try {
        appendWorklog(ctx, 'progress', {
          taskId: next.id,
          title: next.title,
          result: next.review?.verdict ?? 'closed',
          ...closeProgressOutcome(next),
          summary: next.contract,
          domain: next.backlog,
        });
      } catch { /* progress archive is best-effort; the CLOSE already committed */ }
      // Regenerate the readable document at the end of the lifecycle:
      // the JSON is the truth and this is derived, so a failure is
      // reported without undoing a committed CLOSE.
      try {
        const doc = writeTaskDoc(ctx, next.id);
        return { ...(ownedResult ?? {}), mode: 'applied', applied: true,
          task: next, activeTask: null,
          document: { path: doc.path, changed: doc.changed } };
      } catch (e) {
        return { ...(ownedResult ?? {}), mode: 'applied', applied: true,
          task: next, activeTask: null,
          document: { error: { code: e.code ?? 'INTERNAL',
            message: String(e.message ?? e) } } };
      }
    }
    return { ...(ownedResult ?? {}), mode: 'applied', applied: true,
      task: next,
      ...(next.state === 'ACT'
        ? { activeTask: next.id }
        : activeTaskCleared ? { activeTask: null } : {}) };
  }
  if (sub === 'check-action') {
    if (positional.length !== 2) {
      throw err('INVALID_ARGS', 'task check-action requires ID and ACTION');
    }
    return checkAction(ctx, positional[0], positional[1]);
  }
  if (sub === 'suggest') {
    const { resolveTaskRef } = await import('../core/active.mjs');
    const { suggestCapabilities, suggestActionSelection, planSelectionRecord } =
      await import('../core/task-suggest.mjs');
    const task = resolveTaskRef(ctx, positional[0]);
    const action = flags['--action'] === undefined
      ? null : String(flags['--action']);
    const result = {
      ...suggestCapabilities(ctx, task, {
        limit: flags['--limit'] === undefined ? 5
          : decimalInt(flags['--limit'], '--limit'),
      }),
      selection: suggestActionSelection(ctx, task, { action }),
    };
    if (flags['--record'] !== true) {
      if (flags['--apply']) {
        throw err('INVALID_ARGS',
          '--apply only applies to task suggest --record');
      }
      for (const flag of ['--agent', '--skills', '--phase']) {
        if (flags[flag] !== undefined) {
          throw err('INVALID_ARGS', `${flag} requires --record`);
        }
      }
      return result;
    }
    // Persistence route: an explicit --agent and/or --skills selection is
    // mandatory - a heuristic ranking never self-records. Preview by
    // default, CAS write through updateTaskMeta on --apply.
    if (flags['--skills'] === undefined && flags['--agent'] === undefined) {
      throw err('INVALID_ARGS',
        'task suggest --record requires --skills a,b and/or --agent ID - '
        + 'an explicit selection; the heuristic never self-records');
    }
    const skillIds = flags['--skills'] === undefined ? undefined
      : String(flags['--skills']).split(',')
        .map((s) => s.trim()).filter((s) => s !== '');
    const agentId = flags['--agent'] === undefined ? undefined
      : String(flags['--agent']).trim();
    const planned = planSelectionRecord(ctx, task, {
      action, agentId, skillIds, phase: flags['--phase'],
    });
    const metaInput = {
      id: task.id,
      expectedRevision: task.revision,
      set: planned.set,
      addNote: planned.addNote,
    };
    if (!flags['--apply']) {
      return { ...result, record: { mode: 'dry-run', applied: false,
        ...planned, preview: previewMeta(metaInput) } };
    }
    return { ...result, record: { mode: 'applied', applied: true,
      ...planned,
      result: updateTaskMeta(ctx, metaInput) } };
  }
  if (sub === 'gate') {
    if (positional.length !== 2) {
      throw err('INVALID_ARGS',
        'task gate requires TASK(ID|SLUG|-) and ACTION');
    }
    const { resolveTaskRef, getActiveTask }
      = await import('../core/active.mjs');
    // Decision log (task 553): every gate outcome — allow, deny,
    // require-gate (recorded as ask) and evaluation errors — is appended
    // to <paths.state>/gate-decisions.jsonl under the verified lock.
    // Recording is best-effort by contract: a failure is reported in
    // decisionLog and NEVER alters the decision computed below (the
    // host bridge fails closed on errors it can observe; a log failure
    // must not manufacture an allow or a spurious deny).
    const rawHost = flags['--host'] !== undefined
      ? String(flags['--host']) : null;
    const host = rawHost !== null && /^[a-z][a-z0-9-]{0,31}$/.test(rawHost)
      ? rawHost : null;
    const recordDecision = (entry) => {
      try {
        appendGateDecision(ctx, entry);
        return { recorded: true, path: gateDecisionsRel(ctx) };
      } catch (e) {
        return {
          recorded: false,
          error: {
            code: e?.code ?? 'INTERNAL',
            message: String(e?.message ?? e),
          },
        };
      }
    };
    let task = null;
    try {
      if (rawHost !== null && host === null) {
        throw err('INVALID_VALUE',
          '--host must be a lowercase host token (e.g. devin)');
      }
      task = positional[0] === '-'
        ? (() => {
          const a = getActiveTask(ctx);
          if (!a.task) {
            throw err('INVALID_ARGS',
              'no active task (set SCOPEGRAIN_TASK or run '
              + '"scopegrain task activate --project '
              + `${ctx.projectRoot} <ID|SLUG> --apply")`);
          }
          return a.task;
        })()
        : resolveTaskRef(ctx, positional[0]);
      const check = checkAction(ctx, task.id, positional[1]);
      let decision = !check.allowed ? 'deny'
        : check.gate ? 'gate' : 'allow';
      let pathCheck = null;
      if (flags['--path'] !== undefined) {
        // Path-aware gate (task 552): when the invoking bridge could
        // extract the edited path from the host payload, contrast it
        // against the project root and the task's declared scope. An
        // empty declared scope never silently passes (touchset rule
        // 2). Without --path the decision stays the degraded
        // action-only check, as before.
        pathCheck = gatePathCheck(ctx, task, String(flags['--path']));
        /** @type {any} */ (check).pathCheck = pathCheck;
        if (!pathCheck.inScope) decision = 'deny';
      }
      const reason = pathCheck !== null ? pathCheck.reason
        : !check.allowed
          ? `action '${positional[1]}' is not permitted in state ${check.state}`
          : decision === 'gate'
            ? `action '${positional[1]}' requires a gate in state ${check.state}`
            : null;
      const evaluatedPath = flags['--path'] === undefined ? []
        : [pathCheck?.path ?? String(flags['--path'])];
      const decisionLog = recordDecision({
        taskId: task.id, taskSlug: task.slug ?? null, host,
        action: positional[1], paths: evaluatedPath,
        decision: decision === 'gate' ? 'ask' : decision,
        reason, error: null,
      });
      io.exitCode = decision === 'deny' ? 2 : decision === 'gate' ? 3 : 0;
      return {
        decision, exitCode: io.exitCode, check, decisionLog,
        exitContract: {
          0: 'allow', 2: 'deny', 3: 'require-gate',
          1: 'error — fail-closed: host hooks must block on any non-zero',
        },
      };
    } catch (e) {
      recordDecision({
        taskId: task?.id ?? null,
        taskSlug: task?.slug ?? null, host,
        action: positional[1],
        paths: flags['--path'] === undefined
          ? [] : [String(flags['--path'])],
        decision: 'error', reason: null,
        error: {
          code: e?.code ?? 'INTERNAL',
          message: String(e?.message ?? e),
        },
      });
      throw e;
    }
  }
  throw err('INVALID_ARGS', `unknown task subcommand '${sub}'`);
}
