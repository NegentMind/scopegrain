import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  api,
  type MalformedEntry,
  type TaskList,
  type TaskSummary,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { TasksView } from './TasksView';

function taskSummary(id: string, title: string): TaskSummary {
  return {
    id,
    schemaVersion: 1,
    title,
    titleTruncated: false,
    state: 'PLAN',
    revision: 0,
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
    priority: null,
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

const A = taskSummary('aaaaaaaa-0000-4000-8000-000000000001', 'Alpha task');
const B = taskSummary('bbbbbbbb-0000-4000-8000-000000000002', 'Beta task');
const C = taskSummary('cccccccc-0000-4000-8000-000000000003', 'Gamma task');

function listPage(
  tasks: TaskSummary[],
  malformed: MalformedEntry[],
  truncated: boolean,
): TaskList {
  return { tasks, malformed, truncated };
}

describe('TasksView pagination (BC-VI-007)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads the next page on demand without duplicating rows', async () => {
    const spy = vi.spyOn(api, 'tasks').mockImplementation(
      async (_limit, offset) =>
        offset === 0
          ? listPage([A, B], [], true)
          : listPage([B, C], [], false),
    );
    const user = userEvent.setup();
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    expect(await screen.findByText('Alpha task')).toBeInTheDocument();
    expect(screen.getByText('Beta task')).toBeInTheDocument();
    expect(screen.queryByText('Gamma task')).not.toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith(500, 0);

    await user.click(await screen.findByRole('button', { name: /Load more/ }));

    expect(await screen.findByText('Gamma task')).toBeInTheDocument();
    expect(screen.getAllByText('Beta task')).toHaveLength(1);
    expect(spy).toHaveBeenCalledWith(500, 500);
    // Exhausted: the button disappears.
    expect(screen.queryByRole('button', { name: /Load more/ }))
      .not.toBeInTheDocument();
  });

  it('marks a truncated task title instead of presenting it as whole (BC-VD-006)', async () => {
    const truncated = { ...A, titleTruncated: true };
    vi.spyOn(api, 'tasks').mockResolvedValue(
      listPage([truncated], [], false));
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    expect(await screen.findByText('Alpha task')).toBeInTheDocument();
    expect(screen.getByText(/truncated by API/)).toBeInTheDocument();
  });

  it('does not mark a whole task title (BC-VD-006 negative)', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage([A], [], false));
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    expect(await screen.findByText('Alpha task')).toBeInTheDocument();
    expect(screen.queryByText(/truncated by API/)).toBeNull();
  });

  it('shows methodology route and review verdict signals (BC-VD-013)', async () => {
    const signalled = {
      ...A,
      methodologyRoute: 'sdd',
      reviewVerdict: 'approve',
    };
    vi.spyOn(api, 'tasks').mockResolvedValue(
      listPage([signalled], [], false));
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    expect(await screen.findByText('Alpha task')).toBeInTheDocument();
    expect(screen.getByText('sdd')).toBeInTheDocument();
    // Verdict badge carries the semantic ok tone for approve.
    expect(screen.getByText('approve').className).toContain('text-ok');
  });

  it('keeps the detail panel alive when the list query fails (BC-VD-001)', async () => {
    vi.spyOn(api, 'tasks').mockRejectedValue(new Error('tasks down'));
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    expect(await screen.findByText(/tasks down/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retry/ }))
      .toBeInTheDocument();
    // The detail card is a separate section: it stays on screen.
    expect(screen.getByText('Task detail')).toBeInTheDocument();
    expect(screen.getByText('Select a task from the list.'))
      .toBeInTheDocument();
    expect(document.querySelector('table')).toBeNull();
  });

  it('ignores null entries in a shape-broken payload instead of crashing (BC-VD-001 P3)', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue({
      tasks: [null, A], malformed: [], truncated: false,
    } as unknown as TaskList);
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    expect(await screen.findByText('Alpha task')).toBeInTheDocument();
  });

  it('shows an honest empty state when only malformed entries exist', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage([], [{
      file: 'broken-task.json',
      error: { code: 'TASK_MALFORMED', message: 'bad json' },
    }], false));
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    expect(await screen.findByText('No tasks recorded yet.'))
      .toBeInTheDocument();
    expect(screen.getByText(/broken-task\.json: TASK_MALFORMED/))
      .toBeInTheDocument();
    expect(document.querySelector('table')).toBeNull();
  });
});
