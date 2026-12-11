import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { api, type MemoryLogResult } from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { MemoryView } from './MemoryView';

const LOGS = ['lessons', 'outcomes', 'progress', 'activity', 'goals'];

describe('MemoryView log toggle group', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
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
    expect(group.parentElement).toHaveClass('flex-wrap');

    const items = within(group).getAllByRole('radio');
    expect(items).toHaveLength(5);
    expect(items.map((item) => item.textContent)).toEqual(LOGS);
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
});
