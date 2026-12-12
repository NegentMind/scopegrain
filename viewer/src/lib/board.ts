// Pure derivation for the kanban board (420): columns are derived from the
// task records the API already serves — no board server, no second store.
// Behaviour reimplemented clean from the task contract (the cited external
// project's licence is unverified in the record; no third-party code here).

// Canonical lifecycle columns in workflow order (policy/workflow.json).
// Intermediate states are rarely populated at rest, but their columns stay
// present (empty) so the board shape is stable; states outside this list
// are appended as extra columns rather than dropped.
export const LIFECYCLE_STATES = [
  'PLAN', 'ACT', 'VERIFY', 'COLLATERAL', 'RESEARCH', 'EVALUATE',
  'REVIEW', 'ACCEPT', 'CLOSE', 'STALL', 'ABANDON',
] as const;

export interface BoardTaskLike {
  id: string;
  title: string;
  state: string;
  priority?: string | null;
  revision?: number;
}

export interface BoardColumn<T extends BoardTaskLike> {
  state: string;
  tasks: T[];
}

export interface BoardMoveProposal {
  taskId: string;
  fromState: string;
  toState: string;
  revision: number;
}

// Render-cost bound (420 acceptance: note at 400+ tasks): a column mounts
// at most this many cards initially; the rest render on explicit expand.
// Counts in the column header always cover every loaded task.
export const BOARD_COLUMN_RENDER_CAP = 60;

export function groupTasksByState<T extends BoardTaskLike>(
  tasks: readonly T[],
): BoardColumn<T>[] {
  const byState = new Map<string, T[]>();
  for (const task of tasks) {
    const bucket = byState.get(task.state);
    if (bucket) bucket.push(task);
    else byState.set(task.state, [task]);
  }
  const columns: BoardColumn<T>[] = LIFECYCLE_STATES.map((state) => ({
    state,
    tasks: byState.get(state) ?? [],
  }));
  const known = new Set<string>(LIFECYCLE_STATES);
  for (const state of [...byState.keys()].filter((s) => !known.has(s)).sort()) {
    columns.push({ state, tasks: byState.get(state) ?? [] });
  }
  return columns;
}

// A drop only ever becomes a proposal the workflow confirms (via CLI);
// same-column drops propose nothing.
export function proposeMove<T extends BoardTaskLike>(
  task: T,
  toState: string,
): BoardMoveProposal | null {
  if (task.state === toState) return null;
  return {
    taskId: task.id,
    fromState: task.state,
    toState,
    revision: task.revision ?? 0,
  };
}

// true = policy edge exists, false = known policy without the edge,
// null = policy unavailable (validity unknown, never guessed).
export function isAllowedTransition(
  transitions: Record<string, string[]> | null | undefined,
  fromState: string,
  toState: string,
): boolean | null {
  if (!transitions) return null;
  return (transitions[fromState] ?? []).includes(toState);
}
