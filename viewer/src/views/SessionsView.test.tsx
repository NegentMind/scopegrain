import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api, type SessionSummary } from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { fmtDateTime } from '@/lib/format';
import { SessionsView } from './SessionsView';

const SESSION_ID = 'a'.repeat(64);
const TASK_ID = 'b'.repeat(64);

const SESSION: SessionSummary = {
  id: SESSION_ID,
  taskId: TASK_ID,
  limit: 20,
  used: 3,
  revision: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  events: 3,
};

const MALFORMED = {
  file: 'sessions/corrupt-session.json',
  error: {
    code: 'SESSION_MALFORMED',
    message: 'stored session is not valid JSON',
  },
};

function renderSessions() {
  return render(
    <TooltipProvider>
      <SessionsView />
    </TooltipProvider>,
  );
}

describe('SessionsView malformed surfacing', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('shows the honest empty state plus the malformed note when only malformed entries exist', async () => {
    vi.spyOn(api, 'sessions').mockResolvedValue({
      sessions: [], malformed: [MALFORMED], truncated: false,
    });
    renderSessions();

    expect(await screen.findByText('No sessions recorded.'))
      .toBeInTheDocument();
    expect(screen.getByText(/1 malformed entries \(surfaced, not dropped\)/))
      .toBeInTheDocument();
    expect(
      screen.getByText('sessions/corrupt-session.json: SESSION_MALFORMED'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows valid sessions and the malformed note together in the mixed case', async () => {
    vi.spyOn(api, 'sessions').mockResolvedValue({
      sessions: [SESSION], malformed: [MALFORMED], truncated: false,
    });
    renderSessions();

    expect(await screen.findByText(SESSION_ID.slice(0, 8)))
      .toBeInTheDocument();
    expect(
      screen.getByText('sessions/corrupt-session.json: SESSION_MALFORMED'),
    ).toBeInTheDocument();
    expect(screen.queryByText('No sessions recorded.'))
      .not.toBeInTheDocument();
  });

  it('toggles server ordering to oldest-first (BC-VI-012)', async () => {
    const newer: SessionSummary = { ...SESSION, id: 'e'.repeat(64) };
    const spy = vi.spyOn(api, 'sessions').mockImplementation(
      async (_limit?: number, _offset?: number, order?: 'asc' | 'desc') => {
        void _limit; void _offset;
        return {
          sessions: order === 'asc' ? [SESSION, newer] : [newer, SESSION],
          malformed: [], truncated: false,
        };
      });
    const user = userEvent.setup();
    renderSessions();

    expect(
      await screen.findByText(SESSION_ID.slice(0, 8)),
    ).toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith(
      expect.any(Number), expect.any(Number), 'desc');

    await user.click(screen.getByRole('button', { name: /Newest first/ }));

    const toggle = await screen.findByRole('button', { name: /Oldest first/ });
    expect(toggle).toBeInTheDocument();
    // Flipping order reloads the list but must not drop keyboard focus.
    await waitFor(() => expect(document.activeElement).toBe(toggle));
    await waitFor(() => expect(spy).toHaveBeenCalledWith(
      expect.any(Number), expect.any(Number), 'asc'));
  });

  it('accumulates the next page on Load more without duplicates', async () => {
    const second: SessionSummary = { ...SESSION, id: 'c'.repeat(64) };
    const third: SessionSummary = { ...SESSION, id: 'd'.repeat(64) };
    vi.spyOn(api, 'sessions').mockImplementation(async (_limit, offset) =>
      (offset === 0
        ? { sessions: [SESSION, second], malformed: [], truncated: true }
        : { sessions: [third], malformed: [], truncated: false }));
    const user = userEvent.setup();
    renderSessions();

    expect(await screen.findByText(SESSION_ID.slice(0, 8)))
      .toBeInTheDocument();
    expect(screen.getByText('c'.repeat(8))).toBeInTheDocument();
    expect(screen.queryByText('d'.repeat(8))).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Load more (2)' }));

    expect(await screen.findByText('d'.repeat(8))).toBeInTheDocument();
    expect(screen.getAllByText(SESSION_ID.slice(0, 8))).toHaveLength(1);
    expect(screen.getAllByText('c'.repeat(8))).toHaveLength(1);
    expect(screen.getAllByText('d'.repeat(8))).toHaveLength(1);
    expect(
      screen.queryByRole('button', { name: /Load more/ }),
    ).not.toBeInTheDocument();
  });

  it('shows event context, per-event tokens, tokenLimit and measures (BC-VD-011)', async () => {
    vi.spyOn(api, 'sessions').mockResolvedValue({
      sessions: [SESSION], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'session').mockResolvedValue({
      session: {
        ...SESSION,
        revision: 4,
        tokenLimit: 1000,
        events: [
          {
            action: 'start',
            evidence: 'session opened',
            context: 'editor opened with unsaved changes',
            at: '2026-01-01T00:00:00.000Z',
            tokens: { prompt: 10, completion: 20, total: 30 },
          },
          {
            action: 'checkpoint',
            evidence: 'halfway',
            context: 'second phase context',
            at: '2026-01-01T01:00:00.000Z',
          },
        ],
      },
      resumeContext: {
        task: null,
        budget: { used: 3, limit: 20, remaining: 17, percent: 15 },
        tokenUsage: {
          reported: 30,
          limit: 1000,
          remaining: 970,
          percent: 3,
          measures: 'prompt+completion declared',
        },
        lastEvent: null,
        resumeCommand: 'scopegrain session resume',
      },
    });
    const user = userEvent.setup();
    renderSessions();

    await user.click(await screen.findByText(SESSION_ID.slice(0, 8)));

    // Header meta: token limit chip and revision.
    expect(await screen.findByText(/Token limit/)).toBeInTheDocument();
    expect(screen.getByText('1000')).toBeInTheDocument();
    expect(screen.getByText(/Revision: 4/)).toBeInTheDocument();
    // Created timestamp is visible in the header meta (490).
    const detailEl = document.getElementById('session-detail') as HTMLElement;
    expect(detailEl.textContent).toContain(
      `Created: ${fmtDateTime(SESSION.createdAt, 'en')}`);
    // Summary measures line.
    expect(screen.getByText(/measures: prompt\+completion declared/))
      .toBeInTheDocument();
    // Per-event context and tokens (declared triple or honest dash).
    expect(
      await screen.findByText('editor opened with unsaved changes'),
    ).toBeInTheDocument();
    // Token triple is labeled without hover (490): visible prompt /
    // completion / total sublabels in the cell, never title-only.
    const startRow490 = screen.getByText('start').closest('tr') as HTMLElement;
    const tokenCell = within(startRow490).getAllByRole('cell')[4];
    expect(tokenCell.textContent).toContain('prompt 10');
    expect(tokenCell.textContent).toContain('completion 20');
    expect(tokenCell.textContent).toContain('total 30');
    expect(tokenCell).not.toHaveAttribute('title');
    expect(screen.getByText('second phase context')).toBeInTheDocument();
    // The declared-tokens column is labeled as self-reported, never
    // observed consumption.
    expect(screen.getByText('Tokens (declared)')).toBeInTheDocument();
    // The tokenless event shows the honest dash inside its own row
    // (never a fabricated 0/0/0).
    const checkpointRow = screen.getByText('checkpoint').closest('tr');
    expect(checkpointRow).not.toBeNull();
    expect(within(checkpointRow as HTMLElement).getByText('—'))
      .toBeInTheDocument();
    // Events render newest-first (490): checkpoint (01:00) before start (00:00).
    const renderedActions = Array.from(detailEl.querySelectorAll('tbody tr'))
      .map((tr) => tr.querySelectorAll('td')[1]?.textContent);
    expect(renderedActions).toEqual(['checkpoint', 'start']);
  });

  it('shows task scope/goal chips, token percent and truncates long context (BC-VI-023)', async () => {
    const GOAL_ID = '44444444-4444-4444-8444-444444444444';
    const longContext = 'x'.repeat(200);
    vi.spyOn(api, 'sessions').mockResolvedValue({
      sessions: [SESSION], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'session').mockResolvedValue({
      session: {
        ...SESSION,
        revision: 4,
        tokenLimit: 1000,
        events: [
          {
            action: 'start', evidence: 'opened', context: longContext,
            at: '2026-01-01T00:00:00.000Z',
            tokens: { prompt: 10, completion: 20, total: 30 },
          },
          {
            action: 'checkpoint', evidence: 'halfway',
            context: 'short context', at: '2026-01-01T01:00:00.000Z',
          },
          {
            action: 'review', evidence: 'done', context: 'final context',
            at: '2026-01-01T02:00:00.000Z',
          },
        ],
      },
      resumeContext: {
        task: {
          id: TASK_ID, title: 'Linked task', state: 'ACT', revision: 2,
          scope: ['src/viewer', 'docs'], planKey: 'plan-x',
          specId: null, designId: null, goalIds: [GOAL_ID],
        },
        budget: { used: 3, limit: 20, remaining: 17, percent: 15 },
        tokenUsage: {
          reported: 30, limit: 1000, remaining: 970,
          percent: 3, measures: 'prompt+completion declared',
        },
        lastEvent: null,
        resumeCommand: 'scopegrain session resume',
      },
    });
    const user = userEvent.setup();
    renderSessions();

    await user.click(await screen.findByText(SESSION_ID.slice(0, 8)));

    // Scope chips + goal chip for the linked task.
    expect(await screen.findByText('src/viewer')).toBeInTheDocument();
    expect(screen.getByText('docs')).toBeInTheDocument();
    const goalChip = screen.getByRole('button', { name: GOAL_ID });
    // Token percent visible in the usage line + progress bar.
    expect(screen.getByText(/\(3%\)/)).toBeInTheDocument();
    const tokenBar = screen.getAllByRole('progressbar')
      .find((el) => el.getAttribute('aria-valuenow') === '3');
    expect(tokenBar).toBeDefined();
    // Created timestamp in the header meta line.
    expect(screen.getByText(/Created/)).toBeInTheDocument();
    // Long context starts truncated (grapheme-safe) and expands in place.
    const startRow = screen.getByText('start').closest('tr') as HTMLElement;
    expect(startRow.textContent).toContain('x'.repeat(160));
    expect(startRow.textContent).not.toContain(longContext);
    expect(screen.getByText('short context')).toBeInTheDocument();
    await user.click(within(startRow).getByRole('button', { name: 'Show full context' }));
    expect(startRow.textContent).toContain(longContext);
    // Goal chip navigates to the goals view for that goal.
    await user.click(goalChip);
    expect(window.location.hash).toContain(`#/goals/${GOAL_ID}`);
  });

  it('bounds rendered event rows and expands on demand (BC-VI-024)', async () => {
    const events = Array.from({ length: 250 }, (_, i) => ({
      action: `act-${i}`,
      evidence: 'e',
      context: 'ctx',
      at: `2026-01-01T00:${String(i % 60).padStart(2, '0')}:00.000Z`,
    }));
    vi.spyOn(api, 'sessions').mockResolvedValue({
      sessions: [SESSION], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'session').mockResolvedValue({
      session: { ...SESSION, events } as never,
      resumeContext: {
        task: null,
        budget: { used: 3, limit: 20, remaining: 17, percent: 15 },
        lastEvent: null,
        resumeCommand: 'scopegrain session resume',
      },
    } as never);
    const user = userEvent.setup();
    renderSessions();

    await user.click(await screen.findByText(SESSION_ID.slice(0, 8)));
    const detail = document.getElementById('session-detail') as HTMLElement;
    expect(
      detail.querySelectorAll('tbody tr').length,
    ).toBe(100);
    expect(screen.getByText(/100\/250 Events/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Show more \(150\)/ }));
    expect(detail.querySelectorAll('tbody tr').length).toBe(200);
  });

  it('omits tokenLimit chip and measures for a v1-shaped record (BC-VD-011)', async () => {
    vi.spyOn(api, 'sessions').mockResolvedValue({
      sessions: [SESSION], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'session').mockResolvedValue({
      session: {
        ...SESSION,
        events: [
          {
            action: 'start',
            evidence: 'opened',
            context: 'legacy context',
            at: '2026-01-01T00:00:00.000Z',
          },
        ],
      } as unknown as Awaited<ReturnType<typeof api.session>>['session'],
      resumeContext: {
        task: null,
        budget: { used: 3, limit: 20, remaining: 17, percent: 15 },
        tokenUsage: {
          reported: 0, limit: null, remaining: null, percent: null,
          measures: '',
        },
        lastEvent: null,
        resumeCommand: 'scopegrain session resume',
      },
    });
    const user = userEvent.setup();
    renderSessions();

    await user.click(await screen.findByText(SESSION_ID.slice(0, 8)));

    expect(
      await screen.findByText('legacy context'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Token limit/)).toBeNull();
    expect(screen.queryByText(/measures:/)).toBeNull();
  });

  it('wraps the full session id in the detail title (BC-VI-014)', async () => {
    vi.spyOn(api, 'sessions').mockResolvedValue({
      sessions: [SESSION], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'session').mockResolvedValue({
      session: {
        id: SESSION_ID, taskId: TASK_ID, limit: 20, used: 3, revision: 1,
        createdAt: SESSION.createdAt, updatedAt: SESSION.updatedAt,
        events: [],
      } as never,
    });
    const user = userEvent.setup();
    renderSessions();

    await user.click(await screen.findByText(SESSION_ID.slice(0, 8)));
    const title = await screen.findByText(SESSION_ID, {
      selector: '#session-detail-title',
    });
    expect(title.className).toContain('break-all');
    // Table cells expose full ids sr-only, not as inert buttons.
    expect(screen.getAllByText(SESSION_ID, { selector: '.sr-only' }).length)
      .toBeGreaterThan(0);
  });

  it('moves focus into the detail on open and returns it to the row on Escape (BC-VI-009)', async () => {
    vi.spyOn(api, 'sessions').mockResolvedValue({
      sessions: [SESSION], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'session').mockResolvedValue({
      session: {
        ...SESSION,
        events: [{
          action: 'start',
          evidence: 'opened',
          context: 'ctx',
          at: '2026-01-01T00:00:00.000Z',
        }],
      } as unknown as Awaited<ReturnType<typeof api.session>>['session'],
      resumeContext: undefined,
    });
    const user = userEvent.setup();
    renderSessions();

    await user.click(await screen.findByText(SESSION_ID.slice(0, 8)));

    expect(await screen.findByText('ctx')).toBeInTheDocument();
    const detail = document.getElementById('session-detail');
    expect(detail).not.toBeNull();
    // The focused region is named by the full session id heading.
    expect(screen.getByRole('region', { name: SESSION_ID }))
      .toBe(detail);
    await waitFor(() => expect(document.activeElement).toBe(detail));

    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(document.getElementById('session-detail')).toBeNull());
    const row = screen.getByText(SESSION_ID.slice(0, 8)).closest('tr');
    expect(document.activeElement).toBe(row);
  });

  it('keeps aria-controls resolving to the panel while its detail loads (345)', async () => {
    vi.spyOn(api, 'sessions').mockResolvedValue({
      sessions: [SESSION], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'session').mockImplementation(
      () => new Promise(() => undefined));
    const user = userEvent.setup();
    renderSessions();

    await user.click(await screen.findByText(SESSION_ID.slice(0, 8)));

    const row = screen.getByText(SESSION_ID.slice(0, 8)).closest('tr');
    expect(row).toHaveAttribute('aria-controls', 'session-detail');
    expect(row).toHaveAttribute('aria-expanded', 'true');
    // The panel container must exist in every detail state, so the
    // controls reference never dangles at an absent element.
    expect(document.getElementById('session-detail')).not.toBeNull();
  });

  it('keeps aria-controls resolving to the panel when its detail fails (345)', async () => {
    vi.spyOn(api, 'sessions').mockResolvedValue({
      sessions: [SESSION], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'session').mockRejectedValue(new Error('boom'));
    const user = userEvent.setup();
    renderSessions();

    await user.click(await screen.findByText(SESSION_ID.slice(0, 8)));

    expect(await screen.findByText(/boom/)).toBeInTheDocument();
    const row = screen.getByText(SESSION_ID.slice(0, 8)).closest('tr');
    expect(row).toHaveAttribute('aria-controls', 'session-detail');
    expect(document.getElementById('session-detail')).not.toBeNull();
  });

  it('recovers the first-row tab stop when a reload removes the selected session (345)', async () => {
    const newer: SessionSummary = { ...SESSION, id: 'e'.repeat(64) };
    let current = [SESSION, newer];
    vi.spyOn(api, 'sessions').mockImplementation(async () => ({
      sessions: current, malformed: [], truncated: false,
    }));
    vi.spyOn(api, 'session').mockResolvedValue({
      session: {
        ...SESSION,
        events: [{
          action: 'start', evidence: 'opened', context: 'ctx',
          at: '2026-01-01T00:00:00.000Z',
        }],
      } as unknown as Awaited<ReturnType<typeof api.session>>['session'],
      resumeContext: undefined,
    });
    const user = userEvent.setup();
    renderSessions();

    await user.click(await screen.findByText(SESSION_ID.slice(0, 8)));
    expect(await screen.findByText('ctx')).toBeInTheDocument();

    current = [newer];
    fireEvent(window, new Event('sg:api-reload'));

    await waitFor(() => expect(
      document.querySelectorAll('[data-slot="selectable-row"]'),
    ).toHaveLength(1));
    const rows = Array.from(
      document.querySelectorAll<HTMLElement>('[data-slot="selectable-row"]'));
    expect(rows).toHaveLength(1);
    expect(rows[0].tabIndex).toBe(0);
    expect(rows[0]).toHaveAttribute('aria-expanded', 'false');
    for (const el of document.querySelectorAll('[aria-controls]')) {
      expect(document.getElementById(el.getAttribute('aria-controls') as string))
        .not.toBeNull();
    }
  });

  it('returns focus to the origin row when closing with the Close button (345)', async () => {
    vi.spyOn(api, 'sessions').mockResolvedValue({
      sessions: [SESSION], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'session').mockResolvedValue({
      session: {
        ...SESSION,
        events: [{
          action: 'start', evidence: 'opened', context: 'ctx',
          at: '2026-01-01T00:00:00.000Z',
        }],
      } as unknown as Awaited<ReturnType<typeof api.session>>['session'],
      resumeContext: undefined,
    });
    const user = userEvent.setup();
    renderSessions();

    const row = (await screen.findByText(SESSION_ID.slice(0, 8)))
      .closest('tr') as HTMLElement;
    await user.click(screen.getByText(SESSION_ID.slice(0, 8)));
    expect(await screen.findByText('ctx')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Close$/ }));

    await waitFor(() =>
      expect(document.getElementById('session-detail')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(row));
  });

  it('names the session detail in the boundary fallback and recovers on switch (490)', async () => {
    const OTHER_ID = 'f'.repeat(64);
    vi.spyOn(api, 'sessions').mockResolvedValue({
      sessions: [SESSION, { ...SESSION, id: OTHER_ID }],
      malformed: [], truncated: false,
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(api, 'session').mockImplementation(async (id: string) => {
      if (id === SESSION_ID) {
        // Malformed payload: events undefined crashes the detail render.
        return { session: { ...SESSION, events: undefined }, resumeContext: undefined } as never;
      }
      return {
        session: {
          ...SESSION, id: OTHER_ID,
          events: [{
            action: 'start', evidence: 'ok', context: 'other ctx',
            at: '2026-01-01T00:00:00.000Z',
          }],
        },
        resumeContext: undefined,
      } as never;
    });
    const user = userEvent.setup();
    renderSessions();

    await user.click(await screen.findByText(SESSION_ID.slice(0, 8)));

    // Fallback names the detail region, not the whole Sessions view (490).
    expect(await screen.findByText(/Session detail/)).toBeInTheDocument();
    expect(screen.queryByText(/“Sessions” view failed/)).not.toBeInTheDocument();
    // Switching sessions remounts the boundary: the other detail renders.
    await user.click(screen.getByText(OTHER_ID.slice(0, 8)));
    expect(await screen.findByText('other ctx')).toBeInTheDocument();
  });
});
