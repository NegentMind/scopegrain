import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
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
});
