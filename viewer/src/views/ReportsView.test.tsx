import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  api,
  type MalformedEntry,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { ReportsView } from './ReportsView';

const MALFORMED: MalformedEntry = {
  file: 'broken-status.json',
  error: { code: 'INVALID_JSON', message: 'report file is not valid JSON' },
};

function renderReports() {
  return render(
    <TooltipProvider>
      <ReportsView />
    </TooltipProvider>,
  );
}

describe('ReportsView malformed surfacing', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('toggles server ordering and keeps focus on the toggle (BC-VI-012)', async () => {
    const spy = vi.spyOn(api, 'reports').mockImplementation(
      async (_limit?: number, _offset?: number, order?: 'asc' | 'desc') => {
        void _limit; void _offset;
        return {
          reports: order === 'asc'
            ? ['2026-01-01-status.json', '2026-02-01-status.json']
            : ['2026-02-01-status.json', '2026-01-01-status.json'],
          malformed: [], truncated: false,
        };
      });
    const user = userEvent.setup();
    renderReports();

    expect(await screen.findByText('2026-01-01-status.json'))
      .toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith(
      expect.any(Number), expect.any(Number), 'desc');

    await user.click(screen.getByRole('button', { name: /Newest first/ }));
    const toggle = await screen.findByRole('button', { name: /Oldest first/ });
    await waitFor(() => expect(document.activeElement).toBe(toggle));
    expect(spy).toHaveBeenCalledWith(
      expect.any(Number), expect.any(Number), 'asc');
    // Ascending server page renders oldest stamp first.
    const jan = screen.getByText('2026-01-01-status.json');
    const feb = screen.getByText('2026-02-01-status.json');
    expect(jan.compareDocumentPosition(feb)
      & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows the empty state plus the malformed note when only malformed reports exist', async () => {
    vi.spyOn(api, 'reports').mockResolvedValue({
      reports: [], malformed: [MALFORMED], truncated: false,
    });
    renderReports();

    expect(await screen.findByText('No saved reports'))
      .toBeInTheDocument();
    expect(screen.getByText(/1 malformed entries/)).toBeInTheDocument();
    expect(screen.getByText('broken-status.json: INVALID_JSON report file is not valid JSON'))
      .toBeInTheDocument();
  });

  it('shows malformed alongside valid reports without the empty state', async () => {
    vi.spyOn(api, 'reports').mockResolvedValue({
      reports: ['2026-01-01T00-00-00-status.json'],
      malformed: [MALFORMED],
      truncated: false,
    });
    renderReports();

    expect(await screen.findByText('2026-01-01T00-00-00-status.json'))
      .toBeInTheDocument();
    expect(screen.getByText(/1 malformed entries/)).toBeInTheDocument();
    expect(screen.getByText('broken-status.json: INVALID_JSON report file is not valid JSON'))
      .toBeInTheDocument();
    expect(screen.queryByText('No saved reports'))
      .not.toBeInTheDocument();
  });

  it('loads more reports by offset without duplicating items', async () => {
    vi.spyOn(api, 'reports').mockImplementation(async (_limit, offset) => (
      offset === 0
        ? {
            reports: ['2026-01-01T00-00-00-status.json'],
            malformed: [],
            truncated: true,
          }
        : {
            reports: [
              '2026-01-01T00-00-00-status.json',
              '2026-01-02T00-00-00-status.json',
            ],
            malformed: [],
            truncated: false,
          }
    ));
    renderReports();

    expect(await screen.findByText('2026-01-01T00-00-00-status.json'))
      .toBeInTheDocument();
    expect(screen.getAllByText('2026-01-01T00-00-00-status.json'))
      .toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: /Load more/ }));

    expect(await screen.findByText('2026-01-02T00-00-00-status.json'))
      .toBeInTheDocument();
    expect(screen.getAllByText('2026-01-01T00-00-00-status.json'))
      .toHaveLength(1);
    expect(screen.getAllByText('2026-01-02T00-00-00-status.json'))
      .toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Load more/ }))
      .not.toBeInTheDocument();
  });

  it('renders check results with words, not glyph/color alone (BC-VI-015)', async () => {
    const name = '2026-01-01T00-00-00-status.json';
    vi.spyOn(api, 'reports').mockResolvedValue({
      reports: [name], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'report').mockResolvedValue({
      name,
      report: {
        schemaVersion: 1,
        status: 'ok',
        summary: { ok: 1, warnings: 0, failures: 1 },
        checks: [
          { name: 'database', ok: true, detail: 'reachable' },
          { name: 'disk', ok: false, detail: 'full' },
        ],
      },
    });
    const user = userEvent.setup();
    renderReports();

    await user.click(await screen.findByText(name));

    expect(await screen.findByText('database')).toBeInTheDocument();
    // Header names the outcome column (was "Ok").
    expect(screen.getByRole('columnheader', { name: 'Result' }))
      .toBeInTheDocument();
    // Each state readable without color: visible word per row (mapped to
    // its check), glyph itself aria-hidden inside that row's cell.
    const dbRow = screen.getByText('database').closest('tr') as HTMLElement;
    expect(within(dbRow).getByText('passed')).toBeInTheDocument();
    expect(within(dbRow).queryByText('failed')).toBeNull();
    const diskRow = screen.getByText('disk').closest('tr') as HTMLElement;
    expect(within(diskRow).getByText('failed')).toBeInTheDocument();
    expect(within(diskRow).queryByText('passed')).toBeNull();
    for (const row of [dbRow, diskRow]) {
      const glyph = within(row).getByText(/✓|✗/);
      expect(glyph.closest('[aria-hidden="true"]')).not.toBeNull();
    }
  });

  it('moves focus into the detail on selection and returns it to the row on Escape (BC-VI-009)', async () => {
    const name = '2026-01-01T00-00-00-status.json';
    vi.spyOn(api, 'reports').mockResolvedValue({
      reports: [name], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'report').mockResolvedValue({
      name,
      report: {
        schemaVersion: 1,
        status: 'ok',
        summary: { ok: 1, warnings: 0, failures: 0 },
        checks: [{ name: 'database', ok: true, detail: 'reachable' }],
      },
    });
    const user = userEvent.setup();
    renderReports();

    const row = (await screen.findByText(name)).closest('tr');
    expect(row?.id).toBe(`report-row-${name}`);
    await user.click(screen.getByText(name));

    expect(await screen.findByText('database')).toBeInTheDocument();
    const detail = document.getElementById('report-detail');
    expect(detail).not.toBeNull();
    // 734: expansion is exposed by the row's disclosure button, not by
    // the <tr> (axe aria-conditional-attr).
    const disclosure = row?.querySelector('[data-slot="row-disclosure"]');
    expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    expect(disclosure).toHaveAttribute('aria-controls', 'report-detail');
    expect(row).not.toHaveAttribute('aria-expanded');
    await waitFor(() => expect(document.activeElement).toBe(detail));

    await user.keyboard('{Escape}');

    await waitFor(() => expect(document.activeElement).toBe(row));
    expect(screen.queryByText('database')).not.toBeInTheDocument();
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  });

  it('recovers the first-row tab stop when a reload removes the selected report (345)', async () => {
    const feb = '2026-02-01T00-00-00-status.json';
    const jan = '2026-01-01T00-00-00-status.json';
    const dec = '2025-12-01T00-00-00-status.json';
    let current = [feb, jan];
    vi.spyOn(api, 'reports').mockImplementation(async () => ({
      reports: current, malformed: [], truncated: false,
    }));
    vi.spyOn(api, 'report').mockResolvedValue({
      name: feb,
      report: {
        schemaVersion: 1,
        status: 'ok',
        summary: { ok: 1, warnings: 0, failures: 0 },
        checks: [{ name: 'database', ok: true, detail: 'reachable' }],
      },
    });
    const user = userEvent.setup();
    renderReports();

    await user.click(await screen.findByText(feb));
    expect(await screen.findByText('database')).toBeInTheDocument();

    current = [jan, dec];
    fireEvent(window, new Event('sg:api-reload'));

    await waitFor(() => expect(
      document.querySelectorAll('[data-slot="selectable-row"]'),
    ).toHaveLength(2));
    const rows = Array.from(
      document.querySelectorAll<HTMLElement>('[data-slot="selectable-row"]'));
    expect(rows.filter((r) => r.tabIndex === 0)).toHaveLength(1);
    expect(rows[0].tabIndex).toBe(0);
    expect(rows[0].id).toBe(`report-row-${jan}`);
    // 734: no aria-expanded on the <tr>; the disclosure button carries it.
    expect(rows[0]).not.toHaveAttribute('aria-expanded');
    expect(rows[0].querySelector('[data-slot="row-disclosure"]'))
      .toHaveAttribute('aria-expanded', 'false');
    for (const el of document.querySelectorAll('[aria-controls]')) {
      expect(document.getElementById(el.getAttribute('aria-controls') as string))
        .not.toBeNull();
    }
  });
});
