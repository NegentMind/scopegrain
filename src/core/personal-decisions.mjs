// SPDX-License-Identifier: Apache-2.0
// Guided personal decisions of the onboarding (plan f4-questions).
//
// The eight families below are the onboarding choices. Six configuration
// families persist validated in config.personal and the two policy families
// in policy/personal.json; the append-only JSONL record under paths.decisions
// stays as audit provenance. Recommended defaults are derived from authored repository policy, never
// invented here:
// - roster/permissions, sandbox: the legacy role limit table (one
//   write-capable owner, read-only leaf specialists) plus the empty
//   policy/auto-approve.json (no implicit auto-approval);
// - model pins: policy/agent-routing.json (fast tier by default,
//   escalation after repeated failures);
// - plugins/style: the legacy empty plugin list and the stacking
//   prohibition (one writer per content);
// - skill scoring: the declared catalog tiers/priority order;
// - memory rotation: the legacy ROTATION.md thresholds and the
//   telemetry-retention bands (never delete without archiving/verifying);
// - pipeline checkpoints: the task transition contract (CAS by revision,
//   journal evidence);
// - telemetry: the telemetry-retention safe default (journal is evidence,
//   no implicit retention value, nothing exported off-machine).
import { err } from './errors.mjs';

export const PERSONAL_RECORD_FILE = 'onboarding-personal.jsonl';
export const PERSONAL_SOURCES = Object.freeze(['guided', 'answers']);
export const PERSONAL_PROVENANCES = Object.freeze(['default', 'explicit']);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Every entry is frozen data: the catalog is the single source for the
// question ids, the option ids, the recommendation and the ES/EN copy used
// by the guided wizard and the docs.
export const PERSONAL_QUESTIONS = Object.freeze([
  Object.freeze({
    family: 'roster-permissions',
    field: 'rosterPermissions',
    title: Object.freeze({
      es: 'Roster y permisos por rol',
      en: 'Roster and per-role permissions',
    }),
    options: Object.freeze([
      Object.freeze({ id: 'owner-led', recommended: true, text: Object.freeze({
        es: 'un rol propietario escribe; los especialistas solo leen; push, PR y release siempre piden confirmacion',
        en: 'one owner role writes; specialists are read-only; push, PR and release always require confirmation',
      }) }),
      Object.freeze({ id: 'domain-scoped', recommended: false, text: Object.freeze({
        es: 'los roles de analisis y revision son solo lectura; los de implementacion escriben dentro del scope de la tarea y el propietario revisa cambios cruzados',
        en: 'analysis and review roles are read-only; implementation roles write inside the task scope and the owner reviews cross-domain changes',
      }) }),
      Object.freeze({ id: 'shared-surface', recommended: false, text: Object.freeze({
        es: 'todos los roles comparten la misma superficie; solo las aprobaciones limitan las escrituras',
        en: 'all roles share the same surface; only approvals gate writes',
      }) }),
    ]),
  }),
  Object.freeze({
    family: 'model-pins',
    field: 'modelPins',
    title: Object.freeze({
      es: 'Pines de modelo',
      en: 'Model pins',
    }),
    options: Object.freeze([
      Object.freeze({ id: 'tiered-escalation', recommended: true, text: Object.freeze({
        es: 'tier rapido por defecto y escalada a razonamiento tras fallos repetidos (policy/agent-routing.json)',
        en: 'fast tier by default, escalating to reasoning after repeated failures (policy/agent-routing.json)',
      }) }),
      Object.freeze({ id: 'single-pin', recommended: false, text: Object.freeze({
        es: 'un unico modelo para todos los roles (pin legacy model/small_model)',
        en: 'one single model for every role (legacy model/small_model pin)',
      }) }),
      Object.freeze({ id: 'per-role', recommended: false, text: Object.freeze({
        es: 'modelo explicito por rol; solo tiene sentido con un roster fijo',
        en: 'explicit model per role; only meaningful with a fixed roster',
      }) }),
    ]),
  }),
  Object.freeze({
    family: 'plugins-style',
    field: 'pluginsStyle',
    title: Object.freeze({
      es: 'Plugins y estilo',
      en: 'Plugins and style',
    }),
    options: Object.freeze([
      Object.freeze({ id: 'scopegrain-only', recommended: true, text: Object.freeze({
        es: 'sin plugins del host: la activacion de Scopegrain es el unico escritor y el estilo vive en AGENTS.md y las reglas del catalogo',
        en: 'no host plugins: Scopegrain activation is the only writer and style lives in AGENTS.md plus catalog rules',
      }) }),
      Object.freeze({ id: 'host-plugin', recommended: false, text: Object.freeze({
        es: 'el plugin del host posee la superficie; los archivos de Scopegrain quedan como propuestas',
        en: 'the host plugin owns the surface; Scopegrain files stay as proposals',
      }) }),
      Object.freeze({ id: 'manual-merge', recommended: false, text: Object.freeze({
        es: 'instalaciones y fusiones manuales, con revision explicita de stacking antes de aplicar',
        en: 'manual installs and merges, with an explicit stacking review before applying',
      }) }),
    ]),
  }),
  Object.freeze({
    family: 'sandbox',
    field: 'sandbox',
    title: Object.freeze({
      es: 'Sandbox de ejecucion',
      en: 'Execution sandbox',
    }),
    options: Object.freeze([
      Object.freeze({ id: 'read-only-specialists', recommended: true, text: Object.freeze({
        es: 'los agentes especialistas son de solo lectura; solo el rol propietario escribe dentro del proyecto',
        en: 'specialist agents are read-only; only the owner role writes inside the project',
      }) }),
      Object.freeze({ id: 'workspace-write', recommended: false, text: Object.freeze({
        es: 'todos los roles pueden escribir dentro del proyecto, nunca fuera',
        en: 'every role may write inside the project, never outside it',
      }) }),
      Object.freeze({ id: 'host-default', recommended: false, text: Object.freeze({
        es: 'heredar el sandbox que declare el host, sin politica propia',
        en: 'inherit whatever sandbox the host declares, with no policy of our own',
      }) }),
    ]),
  }),
  Object.freeze({
    family: 'skill-scoring',
    field: 'skillScoring',
    title: Object.freeze({
      es: 'Scoring de skills',
      en: 'Skill scoring',
    }),
    options: Object.freeze([
      Object.freeze({ id: 'declared-tiers', recommended: true, text: Object.freeze({
        es: 'puntuar por el tier y la prioridad declarados en el catalogo, sin overrides locales',
        en: 'score by the catalog-declared tier and priority, with no local overrides',
      }) }),
      Object.freeze({ id: 'relevance-only', recommended: false, text: Object.freeze({
        es: 'puntuar solo por relevancia a la tarea en el momento de cargar',
        en: 'score purely by task relevance at load time',
      }) }),
      Object.freeze({ id: 'project-tuned', recommended: false, text: Object.freeze({
        es: 'permitir overrides de puntaje por proyecto',
        en: 'allow project-local score overrides',
      }) }),
    ]),
  }),
  Object.freeze({
    family: 'memory-rotation',
    field: 'memoryRotation',
    title: Object.freeze({
      es: 'Memoria y rotacion',
      en: 'Memory and rotation',
    }),
    // The memory artifact path and its versioning flag already have validated
    // config fields and keep being asked by the base wizard; this question
    // only records the rotation policy.
    note: Object.freeze({
      es: 'paths.memory y versioning.memory siguen gobernados por las preguntas base de init',
      en: 'paths.memory and versioning.memory stay governed by the base init questions',
    }),
    options: Object.freeze([
      Object.freeze({ id: 'bounded-archive', recommended: true, text: Object.freeze({
        es: 'rotar en los umbrales declarados hacia un archivo fechado; nunca borrar sin archivar (ROTATION.md)',
        en: 'rotate at the declared thresholds into a dated archive; never delete without archiving (ROTATION.md)',
      }) }),
      Object.freeze({ id: 'retention-bands', recommended: false, text: Object.freeze({
        es: 'rotar por bandas de tamano y conteo sin TTL de inactividad; los segmentos rotados se archivan y no se purgan',
        en: 'rotate by size and line-count bands without an inactivity TTL; rotated segments are archived and never purged',
      }) }),
      Object.freeze({ id: 'keep-all', recommended: false, text: Object.freeze({
        es: 'no rotar nada: el journal es evidencia permanente y la memoria queda intacta',
        en: 'rotate nothing: the journal is permanent evidence and memory stays intact',
      }) }),
    ]),
  }),
  Object.freeze({
    family: 'pipeline-checkpoints',
    field: 'pipelineCheckpoints',
    title: Object.freeze({
      es: 'Checkpoints de pipeline',
      en: 'Pipeline checkpoints',
    }),
    options: Object.freeze([
      Object.freeze({ id: 'every-transition', recommended: true, text: Object.freeze({
        es: 'checkpoint en cada transicion de tarea con evidencia del journal (PLAN a CLOSE, CAS por revision)',
        en: 'a checkpoint at every task transition with journal evidence (PLAN to CLOSE, CAS by revision)',
      }) }),
      Object.freeze({ id: 'per-wave', recommended: false, text: Object.freeze({
        es: 'un checkpoint por ola o hito del plan',
        en: 'one checkpoint per plan wave or milestone',
      }) }),
      Object.freeze({ id: 'manual', recommended: false, text: Object.freeze({
        es: 'checkpoints solo cuando el propietario los pida',
        en: 'checkpoints only when the owner asks for them',
      }) }),
    ]),
  }),
  Object.freeze({
    family: 'telemetry',
    field: 'telemetry',
    title: Object.freeze({
      es: 'Telemetria',
      en: 'Telemetry',
    }),
    options: Object.freeze([
      Object.freeze({ id: 'local-derived', recommended: true, text: Object.freeze({
        es: 'journal local como evidencia; metricas derivadas en local; sin export externo; retencion segun bandas declaradas',
        en: 'local journal as evidence; metrics derived locally; no external export; retention follows the declared bands',
      }) }),
      Object.freeze({ id: 'signed-export', recommended: false, text: Object.freeze({
        es: 'exportar telemetria firmada por release para auditoria; si la firma no esta disponible falla cerrado',
        en: 'export per-release signed telemetry for audit; if signing is unavailable it fails closed',
      }) }),
      Object.freeze({ id: 'off', recommended: false, text: Object.freeze({
        es: 'sin telemetria derivada mas alla del journal',
        en: 'no derived telemetry beyond the journal',
      }) }),
    ]),
  }),
]);

export const PERSONAL_FAMILIES = Object.freeze(
  PERSONAL_QUESTIONS.map((q) => q.family));
export const PERSONAL_FIELDS = Object.freeze(
  PERSONAL_QUESTIONS.map((q) => q.field));

const BY_FAMILY = new Map(PERSONAL_QUESTIONS.map((q) => [q.family, q]));
const BY_FIELD = /** @type {Map<string, any>} */ (
  new Map(PERSONAL_QUESTIONS.map((q) => [q.field, q])));

// The catalog itself is the contract: exactly one recommendation per
// question, unique option ids and every family/field declared once.
for (const q of PERSONAL_QUESTIONS) {
  const ids = q.options.map((o) => o.id);
  if (new Set(ids).size !== ids.length) {
    throw new Error(`personal question ${q.family} declares duplicate options`);
  }
  if (q.options.filter((o) => o.recommended).length !== 1) {
    throw new Error(
      `personal question ${q.family} must declare exactly one recommendation`);
  }
}
if (BY_FAMILY.size !== PERSONAL_QUESTIONS.length
    || BY_FIELD.size !== PERSONAL_QUESTIONS.length) {
  throw new Error('personal question families/fields must be unique');
}

export function personalQuestion(family) {
  const q = BY_FAMILY.get(family);
  if (!q) throw err('INVALID_VALUE', `unknown personal question '${family}'`);
  return q;
}

export function recommendedChoice(family) {
  return personalQuestion(family).options.find((o) => o.recommended).id;
}

// Recommended answers for the whole set, in canonical field order.
export function personalDefaults() {
  const out = {};
  for (const q of PERSONAL_QUESTIONS) out[q.field] = recommendedChoice(q.family);
  return out;
}

// Optional in answers files: absent keeps old documents valid. When present
// the object is closed and complete (all eight families), mirroring the
// versioning convention: partial personal sets are ambiguous, never guessed.
export function validatePersonalAnswers(value) {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err('INVALID_VALUE', 'answers.personal must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!BY_FIELD.has(key)) {
      throw err('UNKNOWN_KEY',
        `answers.personal contains unknown key '${key}'`);
    }
  }
  const out = {};
  for (const q of PERSONAL_QUESTIONS) {
    if (!Object.hasOwn(value, q.field)) {
      throw err('INVALID_VALUE',
        `answers.personal is missing required key '${q.field}'`);
    }
    const choice = value[q.field];
    const ids = q.options.map((o) => o.id);
    if (typeof choice !== 'string' || !ids.includes(choice)) {
      throw err('INVALID_VALUE',
        `answers.personal.${q.field} must be one of ${ids.join(', ')}`);
    }
    out[q.field] = choice;
  }
  return out;
}

// Project-relative location of the decision record inside the configured
// decisions artifact path (never a new config field, never the legacy dir).
export function personalRecordRel(decisionsPath) {
  if (typeof decisionsPath !== 'string' || decisionsPath.trim() === '') {
    throw err('INVALID_VALUE', 'decisions path must be a non-empty string');
  }
  return `${decisionsPath.replace(/\/+$/, '')}/${PERSONAL_RECORD_FILE}`;
}

// One canonical JSON line per family, in catalog order. Deterministic: the
// same answers, source and date always produce the same bytes. `provenance`
// is value-based by construction: `default` when the chosen option is the
// catalog recommendation, `explicit` otherwise. An interactive empty reply
// keeps the proposal (which is the recommendation on a first run), so it is
// recorded as `default`; a typed value that happens to equal the
// recommendation is indistinguishable from accepting it and is recorded the
// same way.
/**
 * @param {any} personal
 * @param {{source?: string, date?: string}} [options]
 */
export function renderPersonalRecord(personal, { source, date } = {}) {
  const answers = validatePersonalAnswers(personal);
  if (!PERSONAL_SOURCES.includes(source)) {
    throw err('INVALID_VALUE',
      `personal record source must be one of ${PERSONAL_SOURCES.join(', ')}`);
  }
  if (typeof date !== 'string' || !DATE_RE.test(date)) {
    throw err('INVALID_VALUE', 'personal record date must be YYYY-MM-DD');
  }
  const lines = PERSONAL_QUESTIONS.map((q) => {
    const choice = answers[q.field];
    const fallback = recommendedChoice(q.family);
    return JSON.stringify({
      family: q.family,
      choice,
      default: fallback,
      provenance: choice === fallback ? 'default' : 'explicit',
      source,
      date,
    });
  });
  return lines.join('\n') + '\n';
}

// Strict reader for the record: every line is a closed decision object and
// the whole set must be present exactly once. A malformed or partial record
// fails closed instead of being adopted silently.
export function parsePersonalRecord(text) {
  if (typeof text !== 'string') {
    throw err('INIT_CONFLICT', 'personal decision record must be UTF-8 text');
  }
  const entries = [];
  const seen = new Map();
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line === '') continue;
    let doc;
    try {
      doc = JSON.parse(line);
    } catch {
      throw err('INIT_CONFLICT',
        `personal decision record line ${i + 1} is not JSON`);
    }
    if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
      throw err('INIT_CONFLICT',
        `personal decision record line ${i + 1} is not an object`);
    }
    const allowed = new Set([
      'family', 'choice', 'default', 'provenance', 'source', 'date']);
    for (const key of Object.keys(doc)) {
      if (!allowed.has(key)) {
        throw err('INIT_CONFLICT',
          `personal decision record line ${i + 1} has unknown key '${key}'`);
      }
    }
    const q = BY_FAMILY.get(doc.family);
    if (!q) {
      throw err('INIT_CONFLICT',
        `personal decision record line ${i + 1} has unknown family '${doc.family}'`);
    }
    if (seen.has(doc.family)) {
      throw err('INIT_CONFLICT',
        `personal decision record repeats family '${doc.family}'`);
    }
    const ids = q.options.map((o) => o.id);
    if (typeof doc.choice !== 'string' || !ids.includes(doc.choice)) {
      throw err('INIT_CONFLICT',
        `personal decision record choice for '${doc.family}' must be one of ${ids.join(', ')}`);
    }
    if (doc.default !== recommendedChoice(doc.family)) {
      throw err('INIT_CONFLICT',
        `personal decision record default for '${doc.family}' does not match the catalog`);
    }
    if (!PERSONAL_PROVENANCES.includes(doc.provenance)) {
      throw err('INIT_CONFLICT',
        `personal decision record provenance for '${doc.family}' must be one of ${PERSONAL_PROVENANCES.join(', ')}`);
    }
    if (!PERSONAL_SOURCES.includes(doc.source)) {
      throw err('INIT_CONFLICT',
        `personal decision record source for '${doc.family}' must be one of ${PERSONAL_SOURCES.join(', ')}`);
    }
    if (typeof doc.date !== 'string' || !DATE_RE.test(doc.date)) {
      throw err('INIT_CONFLICT',
        `personal decision record date for '${doc.family}' must be YYYY-MM-DD`);
    }
    seen.set(doc.family, doc.choice);
    entries.push({
      family: doc.family, choice: doc.choice, default: doc.default,
      provenance: doc.provenance, source: doc.source, date: doc.date,
    });
  }
  const missing = PERSONAL_FAMILIES.filter((f) => !seen.has(f));
  if (missing.length > 0) {
    throw err('INIT_CONFLICT',
      `personal decision record is missing: ${missing.join(', ')}`);
  }
  const choices = {};
  for (const q of PERSONAL_QUESTIONS) choices[q.field] = seen.get(q.family);
  return { entries, choices };
}

// Multi-line prompt with every option explained and the recommendation
// marked. The label is the same string tests key their replies on.
export function personalPrompt(family, locale = 'en') {
  const q = personalQuestion(family);
  const lang = locale === 'es' ? 'es' : 'en';
  /** @type {string[]} */
  const lines = [q.title[lang]];
  q.options.forEach((o, i) => {
    const mark = o.recommended
      ? (lang === 'es' ? ' (recomendado)' : ' (recommended)')
      : '';
    lines.push(`  ${i + 1}) ${o.id}${mark}: ${o.text[lang]}`);
  });
  const note = /** @type {any} */ (q).note;
  if (note) lines.push(`  ${note[lang]}`);
  lines.push(lang === 'es'
    ? 'Elegir opcion (id o numero; vacio conserva el default)'
    : 'Choose an option (id or number; empty keeps the default)');
  return lines.join('\n');
}

// Reply resolution: undefined means "keep the proposed default" (an empty
// reply), null means invalid (the wizard re-asks), otherwise the option id.
export function resolvePersonalReply(family, raw) {
  const q = personalQuestion(family);
  const reply = typeof raw === 'string' ? raw.trim() : '';
  if (reply === '') return undefined;
  if (/^[0-9]+$/.test(reply)) {
    const index = Number(reply) - 1;
    return q.options[index]?.id ?? null;
  }
  return q.options.some((o) => o.id === reply) ? reply : null;
}
