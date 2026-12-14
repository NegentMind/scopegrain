import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  api,
  type MalformedEntry,
  type TaskDetail,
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
    expect(spy).toHaveBeenCalledWith(500, 0, 'desc');

    await user.click(await screen.findByRole('button', { name: /Load more/ }));

    expect(await screen.findByText('Gamma task')).toBeInTheDocument();
    expect(screen.getAllByText('Beta task')).toHaveLength(1);
    expect(spy).toHaveBeenCalledWith(500, 500, 'desc');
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

  it('shows a distinct no-matches state with clear-all (BC-VI-011)', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage([A], [], false));
    const user = userEvent.setup();
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    const input = await screen.findByLabelText('Filter…');
    await user.type(input, 'zzzz-no-match');

    expect(await screen.findByText('No matches')).toBeInTheDocument();
    expect(screen.queryByText('No tasks recorded yet.')).toBeNull();
    // Two clear affordances exist (chips row + empty state); either clears.
    await user.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]);

    expect(await screen.findByText('Alpha task')).toBeInTheDocument();
    expect(screen.queryByText('No matches')).toBeNull();
  });

  it('filters by (no value) priority and finds tasks accent-insensitively (BC-VI-011)', async () => {
    const accented = {
      ...A,
      title: 'Revisión semanal',
      tags: ['backend'],
      priority: null,
    };
    const prioritized = { ...B, priority: 'high' };
    vi.spyOn(api, 'tasks').mockResolvedValue(
      listPage([accented, prioritized], [], false));
    const user = userEvent.setup();
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    const input = await screen.findByLabelText('Filter…');
    await user.type(input, 'revision');
    expect(await screen.findByText('Revisión semanal'))
      .toBeInTheDocument();
    expect(screen.queryByText('Beta task')).toBeNull();
    await user.clear(input);
    await user.type(input, 'backen');
    expect(await screen.findByText('Revisión semanal'))
      .toBeInTheDocument();

    // (no value) priority keeps only the null-priority task.
    await user.clear(input);
    // jsdom lacks pointer-capture/scroll APIs Radix Select relies on.
    if (!Element.prototype.hasPointerCapture) {
      Element.prototype.hasPointerCapture = () => false;
    }
    if (!Element.prototype.releasePointerCapture) {
      Element.prototype.releasePointerCapture = () => {};
    }
    HTMLElement.prototype.scrollIntoView = () => {};
    const priorityTrigger = screen.getByLabelText('Priority');
    priorityTrigger.focus();
    await user.keyboard('{ArrowDown}');
    await user.click(
      await screen.findByRole('option', { name: '(no value)' }));
    expect(screen.queryByText('Beta task')).toBeNull();
    expect(screen.getByText('Revisión semanal')).toBeInTheDocument();
  });

  it('toggles server ordering newest-first/oldest-first (BC-VI-012)', async () => {
    const spy = vi.spyOn(api, 'tasks').mockImplementation(
      async (_limit?: number, _offset?: number, order?: 'asc' | 'desc') => {
        void _limit; void _offset;
        const items = order === 'asc' ? [B, A] : [A, B];
        return listPage(items, [], false);
      });
    const user = userEvent.setup();
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    // Default: newest first (server order passthrough), toggle says so.
    expect(await screen.findByText('Alpha task')).toBeInTheDocument();
    expect(screen.getByText('Beta task')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Newest first/ }))
      .toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith(expect.any(Number), expect.any(Number), 'desc');

    await user.click(screen.getByRole('button', { name: /Newest first/ }));

    const toggle = await screen.findByRole('button', { name: /Oldest first/ });
    expect(toggle).toBeInTheDocument();
    // Flipping order reloads the list but must not drop keyboard focus.
    await waitFor(() => expect(document.activeElement).toBe(toggle));
    await waitFor(() => expect(spy).toHaveBeenCalledWith(
      expect.any(Number), expect.any(Number), 'asc'));
    // Reversed server page renders: Beta now precedes Alpha in the DOM.
    const alpha = screen.getByText('Alpha task');
    const beta = screen.getByText('Beta task');
    expect(beta.compareDocumentPosition(alpha)
      & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('arrows move focus and selection with a single tab stop (BC-VI-013)', async () => {
    const C: TaskSummary = { ...B, id: 'c'.repeat(64), title: 'Gamma task' };
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage([A, B, C], [], false));
    vi.spyOn(api, 'task').mockImplementation(async (id: string) => ({
      task: {
        ...(id === A.id ? A : id === B.id ? B : C),
        contract: `contract-for-${id === A.id ? 'A' : id === B.id ? 'B' : 'C'}`,
        contractTruncated: false, authorContext: 'a',
        authorContextTruncated: false, scope: [], verification: null,
        review: null, history: [],
      } as unknown as TaskDetail,
    }));
    const user = userEvent.setup();
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    const alphaRow = (await screen.findByText('Alpha task'))
      .closest('tr') as HTMLElement;
    expect(alphaRow).not.toBeNull();
    const rows = () => Array.from(
      document.querySelectorAll<HTMLElement>('[data-slot="selectable-row"]'));
    expect(rows().filter((r) => r.tabIndex === 0)).toHaveLength(1);

    alphaRow.focus();
    await user.keyboard('{ArrowDown}');
    // 506 P2-1: arrow selection from no selection opens the detail data
    // but must NOT steal focus into it — the roving intent suppresses
    // the BC-VI-009 fresh-open gate so arrowing stays continuous.
    expect(await screen.findByText('contract-for-B')).toBeInTheDocument();
    const betaRow = document.getElementById(
      `task-row-${B.id}`) as HTMLElement;
    await waitFor(() => expect(document.activeElement).toBe(betaRow));
    expect(document.activeElement).not.toBe(
      document.getElementById('task-detail'));

    // Continuous arrowing reaches Gamma with no Escape cycle in between.
    await user.keyboard('{ArrowDown}');
    expect(await screen.findByText('contract-for-C')).toBeInTheDocument();
    const gammaRow = screen.getAllByText('Gamma task')[0]
      .closest('tr') as HTMLElement;
    await waitFor(() => expect(document.activeElement).toBe(gammaRow));
    expect(rows().filter((r) => r.tabIndex === 0)).toHaveLength(1);
    expect(gammaRow.tabIndex).toBe(0);

    // ArrowUp roves back to Beta, still without leaving the rows.
    await user.keyboard('{ArrowUp}');
    expect(await screen.findByText('contract-for-B')).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(betaRow));

    // Enter the detail deliberately (focus it, as the BC-VI-009 test
    // does), then Escape: selection clears to null and focus returns
    // to the Beta row.
    await user.click(document.getElementById('task-detail') as HTMLElement);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(betaRow));

    // The first arrow after Escape reopens Gamma's data but, again,
    // must not steal focus into the detail (506 P2-1).
    await user.keyboard('{ArrowDown}');
    expect(await screen.findByText('contract-for-C')).toBeInTheDocument();
    const gammaRow2 = screen.getAllByText('Gamma task')[0]
      .closest('tr') as HTMLElement;
    await waitFor(() => expect(document.activeElement).toBe(gammaRow2));
    expect(document.activeElement).not.toBe(
      document.getElementById('task-detail'));
  });

  it('keeps a tab stop when the selected task is filtered out (BC-VI-013)', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage([A, B], [], false));
    const user = userEvent.setup();
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    await user.click(await screen.findByText('Beta task'));
    const input = await screen.findByLabelText('Filter…');
    await user.type(input, 'Alpha');

    const alphaRow = await screen.findByText('Alpha task');
    void alphaRow;
    const rows = Array.from(
      document.querySelectorAll<HTMLElement>('[data-slot="selectable-row"]'));
    expect(rows).toHaveLength(1);
    expect(rows.filter((r) => r.tabIndex === 0)).toHaveLength(1);
  });

  it('recovers the first-row tab stop when a reload removes the selected task (345)', async () => {
    let current = [A, B, C];
    vi.spyOn(api, 'tasks').mockImplementation(async () =>
      listPage(current, [], false));
    vi.spyOn(api, 'task').mockResolvedValue({
      task: {
        ...B, contract: 'contract-for-B', contractTruncated: false,
        authorContext: 'a', authorContextTruncated: false, scope: [],
        verification: null, review: null, history: [],
      } as unknown as TaskDetail,
    });
    const user = userEvent.setup();
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    await user.click(await screen.findByText('Beta task'));
    expect(await screen.findByText('contract-for-B')).toBeInTheDocument();

    current = [A, C];
    fireEvent(window, new Event('sg:api-reload'));

    await waitFor(() => expect(
      document.querySelectorAll('[data-slot="selectable-row"]'),
    ).toHaveLength(2));
    const rows = Array.from(
      document.querySelectorAll<HTMLElement>('[data-slot="selectable-row"]'));
    expect(rows.filter((r) => r.tabIndex === 0)).toHaveLength(1);
    expect(rows[0].tabIndex).toBe(0);
    expect(rows[0].id).toBe(`task-row-${A.id}`);
    // 729: aria-expanded lives on the first-cell button, never on the
    // <tr> (axe aria-conditional-attr on table rows).
    expect(rows[0]).not.toHaveAttribute('aria-expanded');
    expect(rows[0].querySelector('button[aria-controls="task-detail"]'))
      .toHaveAttribute('aria-expanded', 'false');
    for (const el of document.querySelectorAll('[aria-controls]')) {
      expect(document.getElementById(el.getAttribute('aria-controls') as string))
        .not.toBeNull();
    }
  });

  it('keyboard: Enter on the tab stop opens the detail with the full id visible (BC-VI-014)', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage([A, B], [], false));
    vi.spyOn(api, 'task').mockResolvedValue({
      task: { ...A, contract: 'contract text', contractTruncated: false, authorContext: 'a', authorContextTruncated: false, scope: [], verification: null, review: null, history: [] } as unknown as TaskDetail,
    });
    const user = userEvent.setup();
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    const alphaRow = (await screen.findByText('Alpha task'))
      .closest('tr') as HTMLElement;
    // The row is the single tab stop: focusing it is what Tab reaches.
    expect(alphaRow.tabIndex).toBe(0);
    alphaRow.focus();
    await user.keyboard('{Enter}');

    expect(await screen.findByText('contract text')).toBeInTheDocument();
    // Full id rendered as visible (non-sr-only) selectable text.
    const full = screen.getAllByText(A.id);
    expect(full.some((el) => !el.className.includes('sr-only')))
      .toBe(true);
  });

  it('marks the active task row (BC-VI-016)', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage([A, B], [], false));
    vi.spyOn(api, 'activeTask').mockResolvedValue({
      task: A, source: 'file',
    } as Awaited<ReturnType<typeof api.activeTask>>);
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    expect(await screen.findByText('Active')).toBeInTheDocument();
    const alphaRow = screen.getByText('Alpha task').closest('tr') as HTMLElement;
    expect(alphaRow.textContent).toContain('Active');
    const betaRow = screen.getByText('Beta task').closest('tr') as HTMLElement;
    expect(betaRow.textContent).not.toContain('Active');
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

  it('keeps the empty state plus an inline error when a reload fails after an empty successful load (405 P4)', async () => {
    let fail = false;
    vi.spyOn(api, 'tasks').mockImplementation(async () => {
      if (fail) throw new Error('tasks reload down');
      return listPage([], [], false);
    });
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    expect(await screen.findByText('No tasks recorded yet.'))
      .toBeInTheDocument();

    fail = true;
    act(() => {
      window.dispatchEvent(new Event('sg:api-reload'));
    });
    expect(await screen.findByText(/tasks reload down/)).toBeInTheDocument();
    // Empty-but-loaded: empty state stays, error renders inline below it.
    expect(screen.getByText('No tasks recorded yet.')).toBeInTheDocument();
    // The detail card is a separate section: it stays on screen.
    expect(screen.getByText('Select a task from the list.'))
      .toBeInTheDocument();
  });

  it('ignores null entries in a shape-broken payload instead of crashing (BC-VD-001 P3)', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue({
      tasks: [null, A], malformed: [], truncated: false,
    } as unknown as TaskList);
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    expect(await screen.findByText('Alpha task')).toBeInTheDocument();
  });

  it('moves focus into the detail on open and returns it to the row on Escape (BC-VI-009)', async () => {
    const detail = {
      ...A,
      contract: 'contract text',
      authorContext: 'tester',
      scope: [],
      history: [],
      steps: [],
    } as unknown as TaskDetail;
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage([A, B], [], false));
    vi.spyOn(api, 'task').mockResolvedValue({ task: detail });
    vi.spyOn(api, 'taskDoc').mockResolvedValue(
      { doc: '' } as unknown as Awaited<ReturnType<typeof api.taskDoc>>,
    );
    const user = userEvent.setup();
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    expect(await screen.findByText('Alpha task')).toBeInTheDocument();
    const detailEl = document.getElementById('task-detail');
    expect(detailEl).not.toBeNull();
    // Always-mounted card must not steal focus on mount.
    expect(document.activeElement).not.toBe(detailEl);
    const row = document.getElementById(`task-row-${A.id}`);
    expect(row).not.toBeNull();
    // 729: the <tr> carries neither attribute; the real disclosure
    // button in the first cell carries both, with no extra tab stop.
    expect(row).not.toHaveAttribute('aria-expanded');
    expect(row).not.toHaveAttribute('aria-controls');
    const rowToggle = row?.querySelector<HTMLElement>(
      'button[aria-controls="task-detail"]');
    expect(rowToggle).toHaveAttribute('aria-expanded', 'false');
    expect(rowToggle?.tabIndex).toBe(-1);

    await user.click(row as HTMLElement);

    expect(await screen.findByText('contract text')).toBeInTheDocument();
    await waitFor(() =>
      expect(document.activeElement).toBe(document.getElementById('task-detail')));
    // The focused region is named after the concrete task (BC-VI-009).
    expect(screen.getByRole('region', { name: /Alpha task/ }))
      .toBe(document.getElementById('task-detail'));
    expect(row?.querySelector('button[aria-controls="task-detail"]'))
      .toHaveAttribute('aria-expanded', 'true');
    expect(row).not.toHaveAttribute('aria-expanded');

    // Switching tasks with the detail open must not steal focus again.
    await user.click(screen.getByText('Beta task'));
    expect(await screen.findByText('contract text')).toBeInTheDocument();
    expect(document.activeElement).not.toBe(
      document.getElementById('task-detail'));

    // Re-enter the panel, then Escape closes and returns focus to the
    // Beta row (the currently selected one).
    await user.click(document.getElementById('task-detail') as HTMLElement);
    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(screen.getByText('Select a task from the list.'))
        .toBeInTheDocument());
    expect(screen.getAllByText('Select a task').length).toBeGreaterThan(0);
    const betaRow = document.getElementById(`task-row-${B.id}`);
    await waitFor(() => expect(document.activeElement).toBe(betaRow));
    // Roving tab stop restored to the origin row after the close
    // commit (not the first row) (BC-VI-009 round 3).
    await waitFor(() => expect(betaRow?.tabIndex).toBe(0));
    expect(row?.tabIndex).toBe(-1);
    expect(betaRow?.querySelector('button[aria-controls="task-detail"]'))
      .toHaveAttribute('aria-expanded', 'false');
    expect(row?.querySelector('button[aria-controls="task-detail"]'))
      .toHaveAttribute('aria-expanded', 'false');
    expect(betaRow).not.toHaveAttribute('aria-expanded');
    expect(row).not.toHaveAttribute('aria-expanded');
  });

  it('exposes expansion on a real first-cell button, not on the <tr> (729)', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage([A, B], [], false));
    vi.spyOn(api, 'task').mockResolvedValue({
      task: {
        ...A, contract: 'contract-for-A', contractTruncated: false,
        authorContext: 'a', authorContextTruncated: false, scope: [],
        verification: null, review: null, history: [],
      } as unknown as TaskDetail,
    });
    const user = userEvent.setup();
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    const toggle = await screen.findByRole('button', {
      name: /Task detail: Alpha task/,
    });
    const row = toggle.closest('tr') as HTMLElement;
    // 734: the first-cell disclosure is the shared RowDisclosureButton
    // exported by SelectableRow, not a Tasks-local inline copy.
    expect(toggle).toHaveAttribute('data-slot', 'row-disclosure');
    // axe aria-conditional-attr (729): no aria-expanded on the <tr>, and
    // the button adds no tab stop — the row roving stop is still the one.
    expect(row).not.toHaveAttribute('aria-expanded');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', 'task-detail');
    expect((toggle as HTMLElement).tabIndex).toBe(-1);
    const rows = Array.from(
      document.querySelectorAll<HTMLElement>('[data-slot="selectable-row"]'));
    expect(rows.filter((r) => r.tabIndex === 0)).toHaveLength(1);
    for (const el of document.querySelectorAll<HTMLElement>(
      'button[aria-controls="task-detail"]')) {
      expect(el.tabIndex).toBe(-1);
    }

    await user.click(toggle);

    expect(await screen.findByText('contract-for-A')).toBeInTheDocument();
    await waitFor(() =>
      expect(toggle).toHaveAttribute('aria-expanded', 'true'));
    expect(row).not.toHaveAttribute('aria-expanded');
  });

  it('brings the stacked detail into view on selection (BC-VI-010)', async () => {
    // jsdom has no layout and no scrollIntoView: capture the receiver
    // to prove the scroll call targets the detail element itself. The
    // mechanism is width-agnostic in production (focusAndScroll always
    // scrolls); what this pins is the call + focus, and the stacked
    // DOM order that makes the scroll necessary below xl.
    const scrollTargets: Element[] = [];
    const scrollIntoView = vi.fn(function (
      this: Element,
      options?: boolean | ScrollIntoViewOptions,
    ) {
      scrollTargets.push(this);
      void options;
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      value: scrollIntoView, configurable: true, writable: true,
    });
    try {
      vi.spyOn(api, 'tasks').mockResolvedValue(listPage([A], [], false));
      vi.spyOn(api, 'task').mockResolvedValue({
        task: { ...A, contract: 'contract text', contractTruncated: false, authorContext: 'a', authorContextTruncated: false, scope: [], verification: null, review: null, history: [] } as unknown as TaskDetail,
      });
      const user = userEvent.setup();
      render(<TooltipProvider><TasksView /></TooltipProvider>);

      await user.click(await screen.findByText('Alpha task'));

      expect(await screen.findByText('contract text')).toBeInTheDocument();
      const detail = document.getElementById('task-detail');
      expect(detail).not.toBeNull();
      await waitFor(() =>
        expect(scrollTargets).toContain(detail));
      expect(scrollIntoView).toHaveBeenCalledWith(
        expect.objectContaining({ block: 'start' }));
      expect(document.activeElement).toBe(detail);
      // Stacked layout: below xl the detail follows the list card in
      // DOM order inside the single-column grid container.
      const listCard = detail?.previousElementSibling;
      expect(listCard?.className).toContain('min-w-0');
      const grid = listCard?.parentElement;
      expect(grid?.className).toContain('grid');
      expect(grid?.className).toContain('xl:grid-cols-');
    } finally {
      delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it('announces zero filter results to assistive technology without stealing focus (502 P2-1)', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage([A, B], [], false));
    const user = userEvent.setup();
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    const input = await screen.findByLabelText('Filter…');
    await user.type(input, 'zzzz-no-match');

    expect(await screen.findByText('No matches')).toBeInTheDocument();
    // The filtered-empty state speaks, and the debounced counter region
    // settles on the 0/N count (WCAG 4.1.3).
    await waitFor(() => {
      const texts = screen.getAllByRole('status')
        .map((s) => s.textContent ?? '');
      expect(texts.some((x) => x.includes('No matches'))).toBe(true);
      expect(texts.some((x) => x.includes('0/2'))).toBe(true);
    });
    expect(document.activeElement).toBe(input);
  });

  it('declares loaded-only filter scope while more pages are pending (502 P2-2)', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage([A], [], true));
    const user = userEvent.setup();
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    const input = await screen.findByLabelText('Filter…');
    await user.type(input, 'zzzz-no-match');

    expect(await screen.findByText('No matches')).toBeInTheDocument();
    // Visible note next to the filters + the same scope sentence inside
    // the sr-only live announcement: at least one carrier must match.
    const carriers = await screen.findAllByText(/only to loaded tasks/);
    expect(carriers.length).toBeGreaterThan(0);
  });

  it('does not declare loaded-only scope when the list is whole (502 P2-2 negative)', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage([A], [], false));
    const user = userEvent.setup();
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    const input = await screen.findByLabelText('Filter…');
    await user.type(input, 'zzzz-no-match');

    expect(await screen.findByText('No matches')).toBeInTheDocument();
    expect(screen.queryByText(/only to loaded tasks/)).toBeNull();
  });

  it('clears only its own filter when a chip X is clicked (502 P3-3)', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage([A, B], [], false));
    const user = userEvent.setup();
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    await screen.findByText('Alpha task');
    // No chips (and no chip buttons) without active filters.
    expect(screen.queryByRole('button', { name: /Clear:/ })).toBeNull();

    const input = screen.getByLabelText('Filter…');
    await user.type(input, 'Alpha');
    expect(screen.queryByText('Beta task')).toBeNull();

    await user.click(
      await screen.findByRole('button', { name: /Clear: Filter/ }));
    expect(await screen.findByText('Beta task')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Clear:/ })).toBeNull();
    expect(input).toHaveValue('');
  });

  it('shows the localized (no value) label inside the priority chip (502 P3-3)', async () => {
    const prioritized = { ...B, priority: 'high' };
    vi.spyOn(api, 'tasks').mockResolvedValue(
      listPage([A, prioritized], [], false));
    const user = userEvent.setup();
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    await screen.findByText('Alpha task');
    if (!Element.prototype.hasPointerCapture) {
      Element.prototype.hasPointerCapture = () => false;
    }
    if (!Element.prototype.releasePointerCapture) {
      Element.prototype.releasePointerCapture = () => {};
    }
    HTMLElement.prototype.scrollIntoView = () => {};
    const priorityTrigger = screen.getByLabelText('Priority');
    priorityTrigger.focus();
    await user.keyboard('{ArrowDown}');
    await user.click(
      await screen.findByRole('option', { name: '(no value)' }));

    expect(screen.getByText('Priority: (no value)')).toBeInTheDocument();
    expect(screen.queryByText('Beta task')).toBeNull();
  });

  it('shows the localized state label inside the chip, not the raw value (502 P3-3)', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage([A, B], [], false));
    const user = userEvent.setup();
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    await screen.findByText('Alpha task');
    if (!Element.prototype.hasPointerCapture) {
      Element.prototype.hasPointerCapture = () => false;
    }
    if (!Element.prototype.releasePointerCapture) {
      Element.prototype.releasePointerCapture = () => {};
    }
    HTMLElement.prototype.scrollIntoView = () => {};
    const stateTrigger = screen.getByLabelText('State');
    stateTrigger.focus();
    await user.keyboard('{ArrowDown}');
    await user.click(await screen.findByRole('option', { name: 'To do' }));

    // en state.PLAN is 'To do': the chip speaks the localized label.
    expect(screen.getByText('State: To do')).toBeInTheDocument();
    expect(screen.queryByText('State: PLAN')).toBeNull();
  });

  // 366 (1): with 0 valid tasks but malformed entries present, the view
  // keeps the (empty) table instead of claiming an honest empty store —
  // the malformed note below explains why there are no rows. The empty
  // box is reserved for tasks.length === 0 && malformed.length === 0.
  it('keeps the empty table when only malformed entries exist (366)', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue(listPage([], [{
      file: 'broken-task.json',
      error: { code: 'TASK_MALFORMED', message: 'bad json' },
    }], false));
    render(<TooltipProvider><TasksView /></TooltipProvider>);

    expect(await screen.findByText(/broken-task\.json: TASK_MALFORMED/))
      .toBeInTheDocument();
    expect(screen.queryByText('No tasks recorded yet.')).toBeNull();
    const table = document.querySelector('table');
    expect(table).not.toBeNull();
    expect(table?.textContent).toContain('Title');
  });
});
