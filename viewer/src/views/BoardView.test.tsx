import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  api,
  type TaskList,
  type TaskSummary,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { BoardView } from './BoardView';

function taskSummary(
  id: string,
  title: string,
  state: string,
  priority: string | null = null,
): TaskSummary {
  return {
    id,
    schemaVersion: 1,
    title,
    titleTruncated: false,
    state,
    revision: 2,
    scopeCount: 0,
    methodologyRoute: null,
    specId: null,
    designId: null,
    planKey: null,
    scenarioRefCount: 0,
    verificationStatus: null,
    reviewVerdict: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    backlog: null,
    disposition: null,
    priority,
    type: null,
    effort: null,
    source: null,
    dependsOn: [],
    relations: {},
    goalIds: [],
    stepsTotal: 0,
    stepsDone: 0,
    uncertainty: null,
    tags: null,
    blastRadius: null,
    allowedTools: null,
    requiredCapabilities: null,
    agentRole: null,
    expectedOutputs: null,
    sideEffects: null,
    executionType: null,
    outputContract: null,
    reviewRubric: null,
    fallback: null,
    contextInheritance: null,
    modelTier: null,
    directives: null,
    sharedContext: null,
    dataClassification: null,
  };
}

const A = taskSummary('aaaaaaaa-0000-4000-8000-000000000001', 'Alpha task', 'PLAN', 'p1');
const B = taskSummary('bbbbbbbb-0000-4000-8000-000000000002', 'Beta task', 'CLOSE');
const C = taskSummary('cccccccc-0000-4000-8000-000000000003', 'Gamma task', 'STALL', 'p0');
const D = taskSummary('dddddddd-0000-4000-8000-000000000004', 'Delta custom', 'CUSTOM');

function listPage(tasks: TaskSummary[], truncated = false): TaskList {
  return { tasks, malformed: [], truncated };
}

function mockWorkflow() {
  vi.spyOn(api, 'workflow').mockResolvedValue({
    workflow: {
      schemaVersion: 1,
      initial: 'PLAN',
      transitions: { PLAN: ['ACT', 'STALL', 'ABANDON'], ACT: ['VERIFY'] },
      actions: {},
    },
  } as Awaited<ReturnType<typeof api.workflow>>);
}

describe('BoardView (420 kanban derivado)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en');
    mockWorkflow();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('derives lifecycle columns from the paged tasks endpoint', async () => {
    const spy = vi.spyOn(api, 'tasks').mockResolvedValue(listPage([A, B, C, D]));
    render(<TooltipProvider><BoardView /></TooltipProvider>);

    expect(await screen.findByText('Alpha task')).toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith(500, 0, 'desc');
    // Canonical lifecycle columns exist even when empty in this corpus.
    for (const state of ['PLAN', 'ACT', 'CLOSE', 'STALL', 'ABANDON']) {
      expect(screen.getByTestId(`board-column-${state}`)).toBeInTheDocument();
    }
    // Unknown state is appended, never dropped.
    expect(screen.getByTestId('board-column-CUSTOM'))
      .toHaveTextContent('Delta custom');
    // Card carries title + short id + priority when present.
    const alphaCard = screen.getByTestId(`board-card-${A.id}`);
    expect(alphaCard).toHaveTextContent('Alpha task');
    expect(alphaCard).toHaveTextContent('p1');
    expect(screen.getByTestId('board-column-CLOSE'))
      .toHaveTextContent('Beta task');
    expect(screen.getByTestId('board-column-STALL'))
      .toHaveTextContent('Gamma task');
  });

  it('drop creates a proposal only: no write, card stays in its column', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage([A, B]));
    // The viewer has no write channel any more (read-only catalog), so the
    // no-write guarantee is pinned at the transport: no PUT is ever issued.
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(<TooltipProvider><BoardView /></TooltipProvider>);

    const card = await screen.findByTestId(`board-card-${A.id}`);
    const closeColumn = screen.getByTestId('board-column-CLOSE');
    fireEvent.dragStart(card);
    fireEvent.dragOver(closeColumn);
    fireEvent.drop(closeColumn);

    expect(await screen.findByText('Proposed move (not applied)'))
      .toBeInTheDocument();
    // The workflow CLI command that would apply it, with revision.
    expect(screen.getByText(new RegExp(`task transition.*${A.id}.*CLOSE.*--revision 2`)))
      .toBeInTheDocument();
    // PLAN -> CLOSE is not a policy edge: declared, not silently allowed.
    expect(screen.getByText(/not a permitted transition/i)).toBeInTheDocument();
    await waitFor(() => expect(
      fetchSpy.mock.calls.some(([, init]) =>
        (init as RequestInit | undefined)?.method === 'PUT'),
    ).toBe(false));
    // Nothing moved: the card is still under PLAN.
    expect(screen.getByTestId('board-column-PLAN'))
      .toContainElement(screen.getByTestId(`board-card-${A.id}`));
  });

  it('same-column drop creates no proposal', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage([A, B]));
    render(<TooltipProvider><BoardView /></TooltipProvider>);

    const card = await screen.findByTestId(`board-card-${A.id}`);
    fireEvent.dragStart(card);
    fireEvent.drop(screen.getByTestId('board-column-PLAN'));

    await waitFor(() => expect(
      screen.queryByText('Proposed move (not applied)'),
    ).toBeNull());
  });

  it('bounds rendered cards per column at 400+ tasks and expands on demand', { timeout: 20000 }, async () => {
    const many = Array.from({ length: 450 }, (_, i) =>
      taskSummary(`id-${i}-4000-8000-0000000000${String(i).padStart(2, '0')}`, `Bulk ${i}`, 'CLOSE'));
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage(many));
    const user = userEvent.setup();
    render(<TooltipProvider><BoardView /></TooltipProvider>);

    expect(await screen.findByText('Bulk 0')).toBeInTheDocument();
    expect(screen.getAllByTestId(/^board-card-/)).toHaveLength(60);
    expect(screen.getByTestId('board-column-CLOSE')).toHaveTextContent('450');

    await user.click(screen.getByRole('button', { name: /Show more in this column/ }));
    expect(screen.getAllByTestId(/^board-card-/)).toHaveLength(120);
  });

  it('renders the board in Spanish with state labels localized', async () => {
    setLocale('es');
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage([A]));
    render(<TooltipProvider><BoardView /></TooltipProvider>);

    expect(await screen.findByText('Tablero')).toBeInTheDocument();
    expect(screen.getByTestId('board-column-PLAN')).toBeInTheDocument();
    expect(screen.getByTestId('board-column-PLAN')).toHaveTextContent('Por hacer');
  });
});
