import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { api, type MemoryLogResult } from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { MemoryView } from './MemoryView';
import {
  ToggleGroup,
  ToggleGroupItem,
} from '@/components/ui/toggle-group';

describe('MemoryView log toggle group', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
    // The notes panel shares the view: default it to an empty, resolved
    // store so the log-toggle tests stay focused on the memory card.
    vi.spyOn(api, 'notes').mockResolvedValue({
      notes: [],
      malformed: [],
      truncated: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('wraps the five log toggles so none is clipped by the card', async () => {
    vi.spyOn(api, 'memory').mockResolvedValue({
      log: 'lessons',
      entries: [],
      malformed: [],
    });
    render(<MemoryView />);

    const group = await screen.findByRole('radiogroup', { name: 'Log' });

    // BC-VD-015/VW-RESP-001: the primitive is `flex w-fit` without wrap,
    // so the view must cap and wrap the group (CatalogView pattern);
    // otherwise the Card's overflow-hidden clips trailing logs at
    // phone widths and near 768px in ES.
    expect(group).toHaveClass('flex-wrap');
    expect(group).toHaveClass('max-w-full');
    // 337: pin the full class contract of the wrapping groups — the
    // parent and both groups must be able to shrink inside the flex
    // header (min-w-0) so flex-wrap can actually wrap instead of
    // overflowing, and both groups are joined segmented (spacing 0).
    expect(group).toHaveClass('min-w-0');
    expect(group).toHaveClass('justify-start');
    expect(group).toHaveAttribute('data-spacing', '0');
    expect(group.parentElement).toHaveClass('flex-wrap');
    expect(group.parentElement).toHaveClass('min-w-0');
    expect(group.parentElement).toHaveClass('max-w-full');

    const items = within(group).getAllByRole('radio');
    expect(items).toHaveLength(5);
    // Etiquetas humanas localizadas (slice 2), no los nombres crudos del log.
    expect(items.map((item) => item.textContent)).toEqual([
      'Lessons', 'Outcomes', 'Progress', 'Activity', 'Goals',
    ]);

    // The window-size group carries the same wrapping contract.
    const windowGroup = await screen.findByRole('radiogroup', {
      name: 'Window size',
    });
    expect(windowGroup).toHaveClass('flex-wrap');
    expect(windowGroup).toHaveClass('max-w-full');
    expect(windowGroup).toHaveClass('min-w-0');
    expect(windowGroup).toHaveClass('justify-start');
    expect(windowGroup).toHaveAttribute('data-spacing', '0');
    expect(
      within(windowGroup)
        .getAllByRole('radio')
        .map((item) => item.textContent),
    ).toEqual(['50', '100', '200', '500', '1000']);
  });

  // f1-progress-activity: a CLOSE archives {taskId,title,result,summary} in
  // the progress worklog; the table surfaces the outcome, not just the text.
  it('renders the progress log with the CLOSE outcome and summary', async () => {
    vi.spyOn(api, 'memory').mockImplementation(async (log) => ({
      log,
      entries: log === 'progress'
        ? [{
            at: '2026-12-20T18:43:54.679Z',
            taskId: '7540aace-0032-4311-86c4-ca8a80824f40',
            title: 'Inbox de ideas y notas',
            result: 'approve',
            summary: 'Capturas y notas con busqueda en el viewer',
          }]
        : [],
      malformed: [],
    }));
    const user = userEvent.setup();
    render(<MemoryView />);

    await user.click(await screen.findByRole('radio', { name: 'Progress' }));

    expect(await screen.findByText('approve')).toBeInTheDocument();
    expect(screen.getByText('Capturas y notas con busqueda en el viewer'))
      .toBeInTheDocument();
    expect(screen.getByText('7540aace')).toBeInTheDocument();
    expect(screen.getByText('7540aace')).toHaveAttribute(
      'title', '7540aace-0032-4311-86c4-ca8a80824f40');
  });

  // BC-VI-006: malformed details render defensively — `file: code` when the
  // (enriched) payload carries file + code, the raw line otherwise; zero
  // valid entries plus malformed still shows the honest empty box.
  it('renders the raw line when the entry only carries {line}', async () => {
    vi.spyOn(api, 'memory').mockResolvedValue({
      log: 'lessons',
      entries: [],
      malformed: [{ line: 'raw-bad-line {' }],
    });
    render(<MemoryView />);

    expect(await screen.findByText('No entries yet')).toBeInTheDocument();
    expect(
      await screen.findByText(/malformed entries \(surfaced, not dropped\)/),
    ).toBeInTheDocument();
    expect(screen.getByText('raw-bad-line {')).toBeInTheDocument();
  });

  it('renders file: code when the enriched payload carries it', async () => {
    const payload = {
      log: 'lessons',
      entries: [],
      malformed: [
        { file: '.scopegrain/memory/lessons.jsonl', code: 'INVALID_LINE' },
      ],
    } as unknown as MemoryLogResult;
    vi.spyOn(api, 'memory').mockResolvedValue(payload);
    render(<MemoryView />);

    expect(await screen.findByText('No entries yet')).toBeInTheDocument();
    expect(
      await screen.findByText(
        '.scopegrain/memory/lessons.jsonl: INVALID_LINE',
      ),
    ).toBeInTheDocument();
  });

  it('labels the count as a tail window, flags truncation, and refetches on window change', async () => {
    const spy = vi.spyOn(api, 'memory').mockImplementation(
      async (_log, tail) => ({
        log: 'lessons',
        entries: [{ text: `tail-${tail}` }],
        malformed: [],
        truncated: tail === 200,
        tail,
      }),
    );
    const user = userEvent.setup();
    render(<MemoryView />);

    expect(await screen.findByText(/window: last 200/)).toBeInTheDocument();
    expect(screen.getByText(/\(truncated by API\)/)).toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith('lessons', 200, false);

    await user.click(screen.getByRole('radio', { name: '500' }));

    expect(await screen.findByText(/window: last 500/)).toBeInTheDocument();
    expect(screen.queryByText(/\(truncated by API\)/)).not.toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith('lessons', 500, false);
  });

  it('archives toggle refetches with archives=true (BC-VI-027)', async () => {
    const spy = vi.spyOn(api, 'memory').mockImplementation(
      async (_log, tail, archives) => ({
        log: 'lessons',
        entries: archives ? [{ text: 'archived-entry' }] : [],
        malformed: [],
        truncated: false,
        tail,
      }),
    );
    const user = userEvent.setup();
    render(<MemoryView />);

    const toggle = await screen.findByRole('button', { name: 'Include archives' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText('archived-entry')).not.toBeInTheDocument();

    await user.click(toggle);

    expect(await screen.findByText('archived-entry')).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(spy).toHaveBeenCalledWith('lessons', 200, true);
  });

  // 337 (BC-VD-015 P3): with spacing=0 the primitive's
  // :first/:last/border-l-0 rules assumed a single row. On wrap the
  // first item of the 2nd row lost its left border and corners, and
  // rows touched with no gap. jsdom has no layout, so row positions
  // are stubbed through getBoundingClientRect keyed by item text.
  describe('ToggleGroup primitive wrap (337)', () => {
    const LABELS = ['one', 'two', 'three', 'four', 'five'];

    function mockLayout(rows: Record<string, { top: number; left: number }>) {
      const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
      spy.mockImplementation(
        function (this: HTMLElement) {
          const pos = rows[this.textContent ?? ''] ?? { top: 0, left: 0 };
          return {
            x: pos.left,
            y: pos.top,
            width: 80,
            height: 28,
            top: pos.top,
            bottom: pos.top + 28,
            left: pos.left,
            right: pos.left + 80,
            toJSON: () => ({}),
          } as DOMRect;
        } as unknown as () => DOMRect,
      );
    }

    function renderGroup(
      spacing = 0,
      orientation: 'horizontal' | 'vertical' = 'horizontal',
    ) {
      return render(
        <ToggleGroup
          type="single"
          variant="outline"
          spacing={spacing}
          orientation={orientation}
          defaultValue="one"
          aria-label="Probe"
        >
          {LABELS.map((label) => (
            <ToggleGroupItem key={label} value={label}>
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>,
      );
    }

    function probeItems() {
      const group = screen.getByRole('radiogroup', { name: 'Probe' });
      const byLabel = new Map(
        within(group)
          .getAllByRole('radio')
          .map((item) => [item.textContent, item]),
      );
      return { group, byLabel };
    }

    it('separates wrapped rows and marks row edges (horizontal, spacing=0)', async () => {
      mockLayout({
        one: { top: 0, left: 0 },
        two: { top: 0, left: 80 },
        three: { top: 0, left: 160 },
        four: { top: 32, left: 0 },
        five: { top: 32, left: 80 },
      });
      renderGroup(0);

      const { group, byLabel } = probeItems();
      expect(await screen.findByRole('radiogroup', { name: 'Probe' })).toBe(group);

      // Row gap lives on the cross axis only: single-row (desktop)
      // keeps the joined look, wrapped rows no longer touch.
      const rootTokens = group.className.split(' ');
      expect(rootTokens).toContain('gap-y-[--spacing(1)]');
      expect(rootTokens).toContain('gap-x-[--spacing(var(--gap))]');
      expect(rootTokens).not.toContain('gap-[--spacing(var(--gap))]');

      // Visual row edges: first of each row starts, last of each ends.
      expect(byLabel.get('one')).toHaveAttribute('data-row-start');
      expect(byLabel.get('four')).toHaveAttribute('data-row-start');
      expect(byLabel.get('three')).toHaveAttribute('data-row-end');
      expect(byLabel.get('five')).toHaveAttribute('data-row-end');
      expect(byLabel.get('two')).not.toHaveAttribute('data-row-start');
      expect(byLabel.get('two')).not.toHaveAttribute('data-row-end');

      // Borders overlap (-ml-px) instead of dropping border-l-0, so a
      // wrapped row-start item keeps its left border; row-start items
      // sit flush (ml-0) instead of being pulled 1px out of the row.
      for (const item of byLabel.values()) {
        expect(item.className).not.toContain('border-l-0');
        expect(item.className).toContain(':-ml-px');
        expect(item.className).toContain(':first:ml-0');
        expect(item.className).toContain('[&[data-row-start]]:ml-0');
        expect(item.className).toContain('[&[data-row-start]]:rounded-l-lg');
        expect(item.className).toContain('[&[data-row-end]]:rounded-r-lg');
      }
    });

    it('marks only the DOM edges on a single row (spacing=0)', async () => {
      mockLayout({
        one: { top: 0, left: 0 },
        two: { top: 0, left: 80 },
        three: { top: 0, left: 160 },
        four: { top: 0, left: 240 },
        five: { top: 0, left: 320 },
      });
      renderGroup(0);

      const { byLabel } = probeItems();
      expect(await screen.findByRole('radiogroup', { name: 'Probe' })).toBeInTheDocument();
      expect(byLabel.get('one')).toHaveAttribute('data-row-start');
      expect(byLabel.get('five')).toHaveAttribute('data-row-end');
      expect(byLabel.get('four')).not.toHaveAttribute('data-row-start');
      expect(byLabel.get('four')).not.toHaveAttribute('data-row-end');
    });

    it('mirrors the wrap contract for vertical spacing=0', async () => {
      mockLayout({
        one: { top: 0, left: 0 },
        two: { top: 28, left: 0 },
        three: { top: 56, left: 0 },
        four: { top: 0, left: 84 },
        five: { top: 28, left: 84 },
      });
      renderGroup(0, 'vertical');

      const { group, byLabel } = probeItems();
      expect(await screen.findByRole('radiogroup', { name: 'Probe' })).toBe(group);
      const rootTokens = group.className.split(' ');
      expect(rootTokens).toContain('gap-x-[--spacing(1)]');
      expect(rootTokens).toContain('gap-y-[--spacing(var(--gap))]');
      expect(byLabel.get('four')).toHaveAttribute('data-row-start');
      expect(byLabel.get('three')).toHaveAttribute('data-row-end');
      for (const item of byLabel.values()) {
        expect(item.className).not.toContain('border-t-0');
        expect(item.className).toContain(':-mt-px');
        expect(item.className).toContain(':first:mt-0');
        expect(item.className).toContain('[&[data-row-start]]:rounded-t-lg');
        expect(item.className).toContain('[&[data-row-end]]:rounded-b-lg');
      }
    });

    it('leaves spacing>0 untouched: single gap token, no row marking', async () => {
      mockLayout({
        one: { top: 0, left: 0 },
        two: { top: 0, left: 80 },
        three: { top: 0, left: 160 },
        four: { top: 32, left: 0 },
        five: { top: 32, left: 80 },
      });
      renderGroup(2);

      const { group, byLabel } = probeItems();
      expect(await screen.findByRole('radiogroup', { name: 'Probe' })).toBe(group);
      expect(group.className.split(' ')).toContain(
        'gap-[--spacing(var(--gap))]',
      );
      expect(group.className).not.toContain('gap-y-[--spacing(1)]');
      expect(byLabel.get('four')).not.toHaveAttribute('data-row-start');
      expect(byLabel.get('four')).not.toHaveAttribute('data-row-end');
    });
  });
});

describe('MemoryView notes panel (f1-inbox-notes)', () => {
  const NOTE = {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Release notes',
    body: 'Shipped the thing.',
    bodyTruncated: false,
    tags: ['ops'],
    createdAt: '2026-01-02T03:04:05.000Z',
    scope: { areaIds: ['22222222-2222-4222-8222-222222222222'] },
  };
  const SECOND = {
    ...NOTE,
    id: '33333333-3333-4333-8333-333333333333',
    title: 'Beta retro',
    body: 'deploy lessons',
    tags: ['ops', 'retro'],
  };

  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
    vi.spyOn(api, 'memory').mockResolvedValue({
      log: 'lessons',
      entries: [],
      malformed: [],
    });
    vi.spyOn(api, 'notes').mockResolvedValue({
      notes: [],
      malformed: [],
      truncated: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders note title, body excerpt, tags and a copyable id', async () => {
    vi.mocked(api.notes).mockResolvedValue({
      notes: [NOTE],
      malformed: [],
      truncated: false,
    });
    render(<MemoryView />);

    expect(await screen.findByText('Release notes')).toBeInTheDocument();
    expect(screen.getByText('Shipped the thing.')).toBeInTheDocument();
    expect(screen.getByText('ops')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Copy Note ID' }),
    ).toBeInTheDocument();
  });

  it('debounces the search and asks the API for the filtered set', async () => {
    const user = userEvent.setup();
    vi.mocked(api.notes).mockImplementation(async (q) => ({
      notes: q === 'alpha' ? [NOTE] : [NOTE, SECOND],
      malformed: [],
      truncated: false,
    }));
    render(<MemoryView />);

    expect(await screen.findByText('Beta retro')).toBeInTheDocument();
    await user.type(
      screen.getByRole('searchbox', { name: 'Search notes' }),
      'alpha',
    );
    await waitFor(() =>
      expect(api.notes).toHaveBeenLastCalledWith('alpha'));
    await waitFor(() =>
      expect(screen.queryByText('Beta retro')).not.toBeInTheDocument());
    expect(screen.getByText('Release notes')).toBeInTheDocument();
  });

  it('shows the empty state and the filtered-empty state', async () => {
    const user = userEvent.setup();
    render(<MemoryView />);

    expect(await screen.findByText('No notes yet')).toBeInTheDocument();
    expect(
      screen.getByText('Notes created from the notes CLI appear here.'),
    ).toBeInTheDocument();

    await user.type(
      screen.getByRole('searchbox', { name: 'Search notes' }),
      'zzz',
    );
    expect(
      await screen.findByText('No notes match the search'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Clear the search to see every note.'),
    ).toBeInTheDocument();
  });

  it('shows the error box and retries the notes request', async () => {
    const user = userEvent.setup();
    vi.mocked(api.notes).mockRejectedValue(new Error('notes down'));
    render(<MemoryView />);

    expect(await screen.findByText('notes down')).toBeInTheDocument();
    const before = vi.mocked(api.notes).mock.calls.length;
    await user.click(screen.getByRole('button', { name: 'Retry request' }));
    await waitFor(() =>
      expect(vi.mocked(api.notes).mock.calls.length).toBeGreaterThan(before));
  });
});
