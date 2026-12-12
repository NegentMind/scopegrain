import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { api, type ChecklistSummary } from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { StateView } from './StateView';

function makeChecklist(id: string, title: string): ChecklistSummary {
  return {
    id,
    taskId: `task-${id}`,
    title,
    titleTruncated: false,
    revision: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    items: [],
    counts: { pass: 0, fail: 0, pending: 0, na: 0 },
  };
}

// BC-VI-006: checklist malformed entries surface as file: code via the
// common MalformedNote; zero valid checklists plus malformed still shows
// the honest empty box next to the note.
describe('StateView malformed surfacing', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
    vi.spyOn(api, 'activeTask').mockResolvedValue({ task: null, source: null });
    vi.spyOn(api, 'constitution').mockResolvedValue({ constitution: null });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('toggles checklist ordering and keeps focus on the toggle (BC-VI-012)', async () => {
    const newer = makeChecklist('b', 'Newer checklist');
    const older = makeChecklist('a', 'Older checklist');
    const spy = vi.spyOn(api, 'checklists').mockImplementation(
      async (_limit?: number, _offset?: number, order?: 'asc' | 'desc') => {
        void _limit; void _offset;
        return {
          checklists: order === 'asc' ? [older, newer] : [newer, older],
          malformed: [], truncated: false,
        };
      });
    const user = userEvent.setup();
    render(<StateView />);

    expect(await screen.findByText('Newer checklist')).toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith(
      expect.any(Number), expect.any(Number), 'desc');

    await user.click(screen.getByRole('button', { name: /Newest first/ }));
    const toggle = await screen.findByRole('button', { name: /Oldest first/ });
    await waitFor(() => expect(document.activeElement).toBe(toggle));
    expect(spy).toHaveBeenCalledWith(
      expect.any(Number), expect.any(Number), 'asc');
  });

  it('task button is typed, focusable-labelled with the full id (BC-VI-025)', async () => {
    vi.spyOn(api, 'checklists').mockResolvedValue({
      checklists: [makeChecklist('chk-1', 'First checklist')],
      malformed: [], truncated: false,
    });
    render(<StateView />);

    const btn = await screen.findByRole('button', {
      name: 'task: task-chk-1',
    });
    expect(btn).toHaveAttribute('type', 'button');
    expect(btn.className).toContain('focus-visible:outline-ring');
    // Keyboard: focus + Enter navigates to the task.
    btn.focus();
    await userEvent.setup().keyboard('{Enter}');
    expect(window.location.hash).toContain('task-chk-1');
    window.location.hash = '#/state';
  });

  it('shows the empty box plus file: code when no checklist parsed', async () => {
    vi.spyOn(api, 'checklists').mockResolvedValue({
      checklists: [],
      malformed: [
        {
          file: '.scopegrain/tasks/T-1/checklist.json',
          error: { code: 'INVALID_JSON', message: 'parse failed' },
        },
      ],
      truncated: false,
    });
    render(<StateView />);

    expect(
      await screen.findByText('No checklists recorded.'),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/malformed entries \(surfaced, not dropped\)/),
    ).toBeInTheDocument();
    expect(
      screen.getByText('.scopegrain/tasks/T-1/checklist.json: INVALID_JSON parse failed'),
    ).toBeInTheDocument();
  });

  it('loads more checklists by offset without duplicating items', async () => {
    const first = makeChecklist('chk-1', 'First checklist');
    const second = makeChecklist('chk-2', 'Second checklist');
    vi.spyOn(api, 'checklists').mockImplementation(async (_limit, offset) => (
      offset === 0
        ? { checklists: [first], malformed: [], truncated: true }
        : { checklists: [first, second], malformed: [], truncated: false }
    ));
    render(<StateView />);

    expect(await screen.findByText('First checklist')).toBeInTheDocument();
    expect(screen.getAllByText('First checklist')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: /Load more/ }));

    expect(await screen.findByText('Second checklist')).toBeInTheDocument();
    expect(screen.getAllByText('First checklist')).toHaveLength(1);
    expect(screen.getAllByText('Second checklist')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Load more/ }))
      .not.toBeInTheDocument();
  });

  it('announces each checklist item status beyond color (BC-VD-003)', async () => {
    const checklist = makeChecklist('chk-status', 'Status checklist');
    checklist.titleTruncated = true;
    checklist.items = [
      { id: 'item-a', status: 'pass', text: 'Alpha check', textTruncated: true, note: null },
      { id: 'item-b', status: 'fail', text: 'Beta check', textTruncated: false, note: null },
      { id: 'item-c', status: 'pending', text: 'Gamma check', textTruncated: false, note: null },
      { id: 'item-d', status: 'na', text: 'Delta check', textTruncated: false, note: null },
    ];
    checklist.counts = { pass: 1, fail: 1, pending: 1, na: 1 };
    vi.spyOn(api, 'checklists').mockResolvedValue({
      checklists: [checklist], malformed: [], truncated: false,
    });
    render(<StateView />);

    expect(await screen.findByText(/Alpha check/)).toBeInTheDocument();
    // 478: anchor shape->state per badge, not just distinctness in the
    // set — the expected first-path `d` (Lucide Check/X/Clock/Minus)
    // and the badge's full textContent for each status word, so
    // permuting two CHECK_ICON entries breaks this test.
    const expected: Array<[string, string, string]> = [
      ['pass', 'item-a: pass', 'M20 6 9 17l-5-5'],
      ['fail', 'item-b: fail', 'M18 6 6 18'],
      ['pending', 'item-c: pending', 'M12 6v6l4 2'],
      ['n/a', 'item-d: n/a', 'M5 12h14'],
    ];
    const iconShapes = new Set<string>();
    for (const [word, badgeText, firstPathD] of expected) {
      const srText = screen.getByText(`: ${word}`);
      expect(srText).toBeInTheDocument();
      // The sr-only word lives inside the item's badge, beside its icon.
      const badge = srText.parentElement;
      expect(badge?.textContent).toBe(badgeText);
      const svg = badge?.querySelector('svg');
      expect(svg).not.toBeNull();
      expect(svg?.querySelector('path')?.getAttribute('d'))
        .toBe(firstPathD);
      iconShapes.add(svg?.innerHTML ?? '');
    }
    // Four statuses, four distinguishable shapes (never color alone).
    expect(iconShapes.size).toBe(4);
    // Grouped count badges carry the status word as visible text.
    for (const word of ['pass', 'fail', 'pending', 'n/a']) {
      expect(screen.getByText(`1 ${word}`)).toBeInTheDocument();
    }
    // Per-record truncation notices: checklist title + first item text.
    expect(screen.getAllByText(/truncated by API/)).toHaveLength(2);
  });
});
