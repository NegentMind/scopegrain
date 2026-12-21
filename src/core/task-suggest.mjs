// SPDX-License-Identifier: Apache-2.0
// Suggestive task-type -> capability heuristic. Pure read path: scores
// catalog skill metadata against the task record and reports ranked
// candidates with declared reasons. It NEVER writes to the task record
// and NEVER injects into packet skill buckets — declaration stays
// explicit through task.skills, exactly like command-declared deps.
import { err } from './errors.mjs';
import { loadPersonalPolicy } from './personal-policy.mjs';
import { CATALOG_TIERS, loadWorkspaceCatalog } from './catalog.mjs';
import { skillOutcomeStats } from './worklog.mjs';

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

// Deterministic protective pins. These are deliberately narrower than the
// lexical ranking signals: a pin means "do not discover this task without
// the protective capability", so broad tokens such as `token` or `schema`
// are excluded as false-positive amplifiers. `breaking` shares the
// migration skill because the compatibility/reversal work is the protective
// behavior being forced, not a vocabulary coincidence.
const RISK_PINS = Object.freeze([
  {
    signal: 'security',
    skillId: 'security-and-hardening',
    tokens: Object.freeze([
      'security', 'auth', 'authentication', 'authorization', 'secret',
      'secrets', 'credential', 'credentials', 'permission', 'permissions',
      'vulnerability', 'vulnerabilities', 'injection', 'xss', 'csrf',
    ]),
    pathSegments: Object.freeze(['security', 'auth', 'secrets']),
  },
  {
    signal: 'migration',
    skillId: 'deprecation-and-migration',
    tokens: Object.freeze([
      'migration', 'migrations', 'migrate', 'migrating', 'deprecation',
      'deprecated', 'backfill', 'backfills',
    ]),
    pathSegments: Object.freeze(['migration', 'migrations', 'deprecation']),
  },
  {
    signal: 'breaking',
    skillId: 'deprecation-and-migration',
    tokens: Object.freeze([
      'breaking', 'incompatible', 'incompatibility', 'compatibility',
    ]),
    pathSegments: Object.freeze(['breaking', 'compatibility']),
  },
]);
// Diversity quota: a risk-pin never leaves the suggestion set with only
// specialized protective skills. Prefer the broad quality gate, then TDD,
// then unified review; declared quality skills already satisfy the quota.
const QUALITY_SKILL_POOL = Object.freeze([
  'code-review-and-quality', 'test-driven-development', 'unified-review',
]);
const OUTCOME_BOOST_CAP = 3;

function outcomeBoost(stats) {
  const ok = Number.isSafeInteger(stats?.ok) ? stats.ok : 0;
  const fail = Number.isSafeInteger(stats?.fail) ? stats.fail : 0;
  const total = ok + fail;
  if (total === 0) return 0;
  // Laplace-smoothed success rate around a neutral 1/2 prior. This keeps a
  // single observation small, avoids the absurd net-count case where
  // 100 ok / 99 fail would still score positively, and remains a simple
  // deterministic integer adjustment bounded to [-3,+3].
  const adjustedRate = (ok + 1) / (total + 2);
  const raw = (adjustedRate - 0.5) * (OUTCOME_BOOST_CAP * 2);
  if (raw === 0) return 0;
  return raw > 0 ? Math.floor(raw + 0.5) : Math.ceil(raw - 0.5);
}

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
  const scoring = ctx?.config?.personal?.skillScoring ?? null;
  const relevanceOnly = scoring === 'relevance-only';
  const overrides = scoring === 'project-tuned'
    ? (loadPersonalPolicy(ctx).skillOverrides ?? {}) : {};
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

  // Risk pins use a wider token surface than the ranking signals: title,
  // contract, author context and every path-like token in scope. Path
  // segments still get exact matches so `migrations/` is a strong signal
  // even when a filename would not tokenize to the same word.
  const riskToks = new Set([...titleToks, ...contractToks, ...authorToks]);
  for (const p of Array.isArray(task.scope) ? task.scope : []) {
    for (const t of toks(p)) riskToks.add(t);
  }
  const pinSignalsBySkill = new Map();
  for (const pin of RISK_PINS) {
    const tokenHit = pin.tokens.some((t) => riskToks.has(t));
    const pathHit = pin.pathSegments.some((s) => scopeSegs.has(s));
    if (!tokenHit && !pathHit) continue;
    if (!pinSignalsBySkill.has(pin.skillId)) pinSignalsBySkill.set(pin.skillId, new Set());
    pinSignalsBySkill.get(pin.skillId).add(pin.signal);
  }
  const riskFired = pinSignalsBySkill.size > 0;
  const catalogSkills = new Set(catalog.entries
    .filter((e) => e.kind === 'skill').map((e) => e.id));
  const qualityDeclared = QUALITY_SKILL_POOL.some(
    (id) => declaredSet.has(id.toLowerCase()));
  const qualityPin = relevanceOnly ? null
    : (!riskFired || qualityDeclared ? null
      : QUALITY_SKILL_POOL.find((id) => catalogSkills.has(id)
        && !declaredSet.has(id.toLowerCase())) ?? null);
  if (qualityPin !== null) {
    if (!pinSignalsBySkill.has(qualityPin)) pinSignalsBySkill.set(qualityPin, new Set());
    pinSignalsBySkill.get(qualityPin).add('quality-diversity');
  }

  // Outcome feedback is small by design: a Laplace-smoothed success-rate
  // adjustment, capped at +/-3. It can reorder comparable candidates but
  // never silently replaces the metadata evidence; every adjustment is
  // declared in reasons with the exact counts consumed.
  const outcomeBySkill = new Map();
  for (const [id, stats] of Object.entries(skillOutcomeStats(ctx).skillOutcomes)) {
    const key = id.toLowerCase();
    const agg = outcomeBySkill.get(key) ?? { ok: 0, fail: 0 };
    agg.ok += Number.isSafeInteger(stats?.ok) ? stats.ok : 0;
    agg.fail += Number.isSafeInteger(stats?.fail) ? stats.fail : 0;
    outcomeBySkill.set(key, agg);
  }

  const out = [];
  for (const e of catalog.entries) {
    if (e.kind !== 'skill') continue;
    const tier = e.tier ?? 'core';
    const pinSignals = pinSignalsBySkill.get(e.id) ?? null;
    const pinned = !relevanceOnly && pinSignals !== null;
    // Protective pins are policy, not taste: they bypass the conservative
    // tier filter (migration is advanced-tier) and are marked as pinned so
    // the exception stays explainable in the packet trace.
    if (!pinned && !tierSet.has(tier)) continue;
    if (declaredSet.has(e.id.toLowerCase())) continue;
    let score = 0;
    const reasons = [];
    if (pinned) {
      for (const signal of [...pinSignals].sort()) reasons.push(`pin:${signal}`);
    }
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
    if (!relevanceOnly) {
      const stats = outcomeBySkill.get(e.id.toLowerCase());
      if (stats && stats.ok + stats.fail > 0) {
        const boost = outcomeBoost(stats);
        score += boost;
        reasons.push(`outcome:ok=${stats.ok},fail=${stats.fail},boost=${boost >= 0 ? '+' : ''}${boost}`);
      }
    }
    const override = overrides[e.id] ?? 0;
    if (override !== 0) {
      score += override;
      reasons.push(`project:${override >= 0 ? '+' : ''}${override}`);
    }
    if (score > 0 || pinned) {
      out.push({
        kind: e.kind, id: e.id, tier, score, reasons,
        ...(pinned ? { pinned: true, pinSignals: [...pinSignals].sort() } : {}),
        pinOrder: pinned ? (pinSignals.has('quality-diversity') ? 1 : 0) : 99,
      });
    }
  }
  out.sort((a, b) => a.pinOrder - b.pinOrder
    || b.score - a.score || a.id.localeCompare(b.id));
  const ranked = out.map(({ pinOrder, ...item }) => item);
  const suggestions = ranked.slice(0, limit);
  const omittedPins = ranked.slice(limit).filter((s) => s.pinned === true);
  return {
    taskId: task.id,
    type: task.type ?? null,
    tiers: enabledTiers,
    declared,
    suggestions,
    omittedPins,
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
