// SPDX-License-Identifier: Apache-2.0
// Suggestive task-type -> capability heuristic. Pure read path: scores
// catalog skill metadata against the task record and reports ranked
// candidates with declared reasons. It NEVER writes to the task record
// and NEVER injects into packet skill buckets — declaration stays
// explicit through task.skills, exactly like command-declared deps.
import { err } from './errors.mjs';
import { CATALOG_TIERS, loadWorkspaceCatalog } from './catalog.mjs';

const STOP = new Set([
  'the', 'a', 'an', 'of', 'for', 'and', 'to', 'in', 'on', 'with', 'is',
  'are', 'or', 'when', 'that', 'this', 'it', 'as', 'be', 'by', 'at',
  'must', 'should', 'from', 'into', 'not', 'no', 'if', 'then', 'its',
]);
const toks = (s) => new Set(String(s ?? '').toLowerCase()
  .split(/[^a-z0-9]+/)
  .filter((t) => t !== '' && !STOP.has(t)));

// Closed type -> signal-token map. Only the seven TASK_TYPES values
// tasks.mjs validates can appear; an unknown or null type contributes
// no signal rather than guessing.
const TYPE_SIGNALS = {
  bug: ['debug', 'debugging', 'fix', 'error', 'recovery', 'systematic'],
  feature: ['plan', 'planning', 'spec', 'tdd', 'test', 'incremental',
    'implementation'],
  refactor: ['refactor', 'simplification', 'simplify', 'dedup', 'review',
    'cleanup'],
  research: ['research', 'investigate', 'web', 'search', 'discernment',
    'doubt', 'ambiguity'],
  docs: ['documentation', 'docs', 'adr', 'adr', 'writing', 'handoff',
    'release', 'notes'],
  ops: ['ci', 'automation', 'shipping', 'release', 'launch', 'deploy',
    'verify', 'verification'],
  mixed: [],
};
// Scope path segments that carry a capability signal.
const SCOPE_SIGNALS = {
  test: ['test', 'tdd'],
  tests: ['test', 'tdd'],
  spec: ['spec', 'planning'],
  specs: ['spec', 'planning'],
  docs: ['documentation', 'docs', 'writing'],
  migrations: ['deprecation', 'migration'],
  '.github': ['ci', 'automation'],
};

const DEFAULT_SUGGESTION_TIERS = Object.freeze(['core']);

/**
 * @typedef {object} SuggestCapabilitiesOptions
 * @property {number} [limit]
 * @property {string[]} [tiers] non-empty unique subset of the catalog tiers
 */
/**
 * Minimal task shape consumed by the suggestive heuristic.
 * @typedef {object} CapabilityTask
 * @property {string} id
 * @property {string} [title]
 * @property {string} [contract]
 * @property {string} [authorContext]
 * @property {string[]} [scope]
 * @property {string|null} [type]
 * @property {string[]|null} [skills]
 * @property {string} [state]
 */

function resolveSuggestionTiers(tiers) {
  const input = tiers ?? DEFAULT_SUGGESTION_TIERS;
  if (!Array.isArray(input) || input.length === 0
      || new Set(input).size !== input.length
      || !input.every((t) => CATALOG_TIERS.includes(t))) {
    throw err('INVALID_ARGS',
      `tiers must be a non-empty unique subset of: ${CATALOG_TIERS.join(', ')}`);
  }
  // Canonical ordering keeps the output envelope deterministic even when
  // the caller supplied the same set in a different order.
  return CATALOG_TIERS.filter((t) => input.includes(t));
}

// Deterministic ranking over catalog skill metadata. Every point is
// declared in `reasons` so a suggestion stays auditable — never an
// opaque model guess. Already-declared task.skills are excluded from
// candidates and echoed under `declared` for the caller's trace.
// Default exposure is deliberately conservative: only core-tier skills
// are proposed. Advanced/experimental entries remain available through an
// explicit `tiers` opt-in; entries without tier metadata are pre-tier
// snapshots and count as core for backwards compatibility.
/**
 * @param {object} ctx
 * @param {CapabilityTask} task
 * @param {SuggestCapabilitiesOptions} [options]
 */
export function suggestCapabilities(ctx, task, options = {}) {
  const { limit = 5, tiers } = options;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
    throw err('INVALID_ARGS', 'limit must be an integer in [1,50]');
  }
  const enabledTiers = resolveSuggestionTiers(tiers);
  const tierSet = new Set(enabledTiers);
  const catalog = loadWorkspaceCatalog(ctx, { verifyResources: false });
  const declared = Array.isArray(task.skills) ? [...task.skills] : [];
  const declaredSet = new Set(declared.map((s) => s.toLowerCase()));

  const titleToks = toks(task.title);
  const contractToks = toks(task.contract);
  const authorToks = toks(task.authorContext);
  const typeSignals = new Set(TYPE_SIGNALS[task.type] ?? []);
  const scopeSignals = new Set();
  const scopeSegs = new Set();
  for (const p of Array.isArray(task.scope) ? task.scope : []) {
    for (const seg of String(p).split('/')) {
      const s = seg.toLowerCase();
      if (s === '') continue;
      scopeSegs.add(s);
      for (const sig of SCOPE_SIGNALS[s] ?? []) scopeSignals.add(sig);
    }
  }

  const out = [];
  for (const e of catalog.entries) {
    if (e.kind !== 'skill') continue;
    const tier = e.tier ?? 'core';
    if (!tierSet.has(tier)) continue;
    if (declaredSet.has(e.id.toLowerCase())) continue;
    let score = 0;
    const reasons = [];
    const idToks = toks(e.id);
    const body = new Set([...idToks, ...toks(e.description)]);
    if (task.type && TYPE_SIGNALS[task.type]) {
      const hit = [...typeSignals].filter((t) => body.has(t));
      if (hit.length) {
        score += hit.length * 3;
        reasons.push(`type:${task.type}~${hit.join(',')}`);
      }
    }
    const sh = [...titleToks].filter((t) => body.has(t));
    if (sh.length) { score += sh.length * 2; reasons.push(`title:${sh.join(',')}`); }
    const sc = [...contractToks].filter((t) => body.has(t));
    if (sc.length) { score += sc.length; reasons.push(`contract:${sc.join(',')}`); }
    const sa = [...authorToks].filter((t) => body.has(t));
    if (sa.length) { score += sa.length; reasons.push(`context:${sa.join(',')}`); }
    const ss = [...scopeSignals].filter((t) => body.has(t));
    if (ss.length) { score += ss.length * 2; reasons.push(`scope:${ss.join(',')}`); }
    if (score > 0) out.push({ kind: e.kind, id: e.id, tier, score, reasons });
  }
  out.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return {
    taskId: task.id,
    type: task.type ?? null,
    tiers: enabledTiers,
    declared,
    suggestions: out.slice(0, limit),
    note: 'suggestive only — nothing was injected; declare via task.skills'
      + ' (task meta) to route a suggestion into packets',
  };
}

// Lifecycle states of policy/workflow.json — the canonical machine is
// the phase taxonomy; no second invented vocabulary.
const LIFECYCLE_STATES = new Set([
  'PLAN', 'ACT', 'VERIFY', 'COLLATERAL', 'RESEARCH', 'EVALUATE',
  'REVIEW', 'ACCEPT', 'CLOSE', 'STALL', 'ABANDON',
]);

const MAX_RECORD_SKILLS = 8;

/**
 * @typedef {object} SkillRecordOptions
 * @property {string[]} [skillIds]
 * @property {string} [phase]
 */

// Persistence route for the suggestive heuristic: plans ONE meta update
// that declares the explicitly selected skills on task.skills and
// appends an auditable SKILLS_CARGADAS note carrying the justification
// per skill (heuristic reasons when ranked, an explicit honest marker
// otherwise). The caller never self-records a heuristic ranking — the
// skill ids are an operator/agent selection, the heuristic only
// supplies justification evidence.
/**
 * @param {object} ctx
 * @param {CapabilityTask} task
 * @param {SkillRecordOptions} [options]
 */
export function planSkillRecord(ctx, task, options = {}) {
  const { skillIds, phase } = options;
  if (!Array.isArray(skillIds) || skillIds.length === 0
      || skillIds.length > MAX_RECORD_SKILLS) {
    throw err('INVALID_ARGS',
      `skillIds must be an array of 1..${MAX_RECORD_SKILLS} skill ids`);
  }
  for (const id of skillIds) {
    if (typeof id !== 'string' || id.trim() === '') {
      throw err('INVALID_ARGS', 'skillIds entries must be non-empty strings');
    }
  }
  const deduped = [...new Set(skillIds)];
  const resolvedPhase = phase === undefined ? task.state : phase;
  if (!LIFECYCLE_STATES.has(resolvedPhase)) {
    throw err('INVALID_ARGS',
      `phase must be one of: ${[...LIFECYCLE_STATES].join(', ')}`);
  }
  const catalog = loadWorkspaceCatalog(ctx, { verifyResources: false });
  const known = new Set(catalog.entries
    .filter((e) => e.kind === 'skill').map((e) => e.id));
  const unknown = deduped.filter((id) => !known.has(id));
  if (unknown.length > 0) {
    throw err('INVALID_ARGS',
      `unknown skill id(s) not in the catalog: ${unknown.join(', ')}`);
  }
  const { declared, suggestions } = suggestCapabilities(ctx, task,
    { limit: 50, tiers: [...CATALOG_TIERS] });
  const ranked = new Map(suggestions.map((s) => [s.id, s.reasons]));
  const justifications = deduped.map((id) => {
    if (ranked.has(id)) {
      return { id, justification: `heuristic: ${ranked.get(id).join(', ')}` };
    }
    if (declared.includes(id)) {
      return { id, justification: 'already-declared: reaffirmed selection' };
    }
    return { id,
      justification: 'manual-selection: no heuristic signal matched' };
  });
  const merged = [...new Set([...declared, ...deduped])];
  const note = `SKILLS_CARGADAS[${resolvedPhase}]: ` + justifications
    .map((j) => `${j.id} — ${j.justification}`).join(' | ');
  return {
    taskId: task.id,
    phase: resolvedPhase,
    justifications,
    set: { skills: merged },
    addNote: note,
  };
}
