// SPDX-License-Identifier: Apache-2.0
// Progressive-disclosure next steps for `init` and `doctor` (tasks f37ebb5b
// and 0ff34a7f). The JSON envelope stays the machine contract; this module
// only appends a bounded, ordered `nextSteps` list so a first-time operator
// sees WHAT TO RUN NEXT without reading the quickstart end to end:
//
// - init (applied): the minimal first-session path, five commands max.
// - doctor: every non-ok check carries a `fix`; `nextSteps` surfaces them
//   worst first (failures before warnings), bounded to DOCTOR_NEXT_STEPS_MAX.
//
// Commands are written relative to the project root (`.`) so they never
// leak absolute machine paths. Counts are intentionally not embedded: the
// MCP profile and viewer inventories evolve and live in their own docs.

export const DOCTOR_NEXT_STEPS_MAX = 8;

const INIT_NEXT_STEPS = Object.freeze([
  Object.freeze({
    step: 'doctor',
    command: 'scopegrain doctor --project .',
    why: 'check project health; every failing check carries a fix',
  }),
  Object.freeze({
    step: 'context',
    command: 'scopegrain context --project .',
    why: 'read the session-start packet; hosts invoke it automatically',
  }),
  Object.freeze({
    step: 'first-task',
    command: 'scopegrain task create --project . --input task.json --apply',
    why: 'create the first task with the copyable task.json and evidence.json from docs/quickstart.md',
  }),
  Object.freeze({
    step: 'viewer',
    command: 'scopegrain view --project .',
    why: 'open the read-only viewer (optional; Ctrl+C stops it)',
  }),
  Object.freeze({
    step: 'mcp-surface',
    command: 'scopegrain mcp --project . --tools core',
    why: 'advertise only the daily MCP tool subset instead of the full catalog (default: full)',
  }),
]);

/**
 * Bounded follow-up commands after an applied `init`.
 * Fresh copies so callers can serialize/mutate without touching the table.
 * @returns {Array<{step: string, command: string, why: string}>}
 */
export function initNextSteps() {
  return INIT_NEXT_STEPS.map((entry) => ({ ...entry }));
}

/**
 * Actionable findings from a doctor report, worst first, bounded.
 * Failures rank before warnings; a check without a `fix` string keeps its
 * entry with `fix: null` rather than inventing a repair command.
 * @param {{checks?: Array<{name?: string, ok?: boolean, severity?: string,
 *   fix?: string}>} | null | undefined} report
 * @returns {Array<{check: string, severity: 'failure'|'warning',
 *   fix: string|null}>}
 */
export function doctorNextSteps(report) {
  const checks = Array.isArray(report?.checks) ? report.checks : [];
  const pending = checks.filter((c) => c !== null && typeof c === 'object'
    && c.ok === false);
  const rank = (c) => (c.severity === 'warning' ? 1 : 0);
  // Stable partition: failures first, insertion order preserved inside each.
  const ordered = [
    ...pending.filter((c) => rank(c) === 0),
    ...pending.filter((c) => rank(c) === 1),
  ];
  return ordered.slice(0, DOCTOR_NEXT_STEPS_MAX).map((c) => ({
    check: typeof c.name === 'string' ? c.name : 'unknown',
    severity: c.severity === 'warning' ? 'warning' : 'failure',
    fix: typeof c.fix === 'string' && c.fix.length > 0 ? c.fix : null,
  }));
}
