import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  api,
  type CaptureItem,
  type WorkspaceSummary,
} from '@/lib/api';
import { setLocale, t } from '@/lib/i18n';
import { fmtDateTime } from '@/lib/format';
import { clearApiCache } from '@/lib/useApi';
import { CapturesView } from './CapturesView';

const AREA_ID = '123e4567-e89b-42d3-a456-000000000001';
const CAPTURE_ID = '223e4567-e89b-42d3-a456-000000000002';
const SUPERSEDED_ID = '323e4567-e89b-42d3-a456-000000000003';
const OP_ID = '423e4567-e89b-42d3-a456-000000000004';
const EVENT_ID = '523e4567-e89b-42d3-a456-000000000005';
const BROKEN_ID = '623e4567-e89b-42d3-a456-000000000006';

const PROVED: CaptureItem = {
  id: CAPTURE_ID,
  status: 'proved',
  ownershipConfirmed: true,
  record: {
    kind: 'scopegrain.capture',
    revision: 0,
    category: 'preference',
    title: 'Locale preference',
    summary: 'Prefer Spanish answers.',
    summaryTruncated: false,
    subjectId: 'locale',
    supersedes: SUPERSEDED_ID,
    capturedAt: '2026-12-01T10:00:00.000Z',
    provenance: { basis: 'declared', origin: 'local-cli' },
  },
  scope: { areaIds: [AREA_ID] },
  locator: { operationId: OP_ID, eventId: EVENT_ID },
};

const RULE_PROPOSAL: CaptureItem = {
  id: '723e4567-e89b-42d3-a456-000000000007',
  status: 'proved',
  ownershipConfirmed: true,
  record: {
    kind: 'scopegrain.capture',
    revision: 0,
    category: 'rule',
    title: 'Rule proposal capture',
    summary: 'Propose a new rule.',
    summaryTruncated: false,
    subjectId: 'rules',
    supersedes: null,
    capturedAt: '2026-12-02T10:00:00.000Z',
    provenance: { basis: 'declared', origin: 'local-cli' },
  },
  scope: { areaIds: [AREA_ID] },
  locator: { operationId: OP_ID, eventId: EVENT_ID },
};

const BROKEN: CaptureItem = {
  id: BROKEN_ID,
  status: 'drifted',
  ownershipConfirmed: false,
  record: null,
  scope: null,
  locator: null,
  error: { code: 'CAPTURE_DRIFTED', message: 'source differs from snapshot' },
};

const WORKSPACE = {
  project: {
    name: 'demo', configPath: '.scopegrain/config.json',
    methodology: 'organic-sdd', locale: 'en', hosts: [], paths: {},
  },
  workspace: {
    workspaceId: 'w',
    projectId: 'p',
    repositoryId: 'r',
    revision: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    areas: [{ id: AREA_ID, key: 'alpha', name: 'Alpha area' }],
  },
  counts: {
    tasks: 0, tasksByState: {}, malformedTasks: 0, plans: 0,
    artifacts: {}, captures: 2, journalOperations: 0,
  },
} as unknown as WorkspaceSummary;

describe('CapturesView detail rendering', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
    vi.spyOn(api, 'workspace').mockResolvedValue(WORKSPACE);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('toggles server ordering and keeps focus on the toggle (BC-VI-012)', async () => {
    const spy = vi.spyOn(api, 'captures').mockImplementation(
      async (_limit?: number, _offset?: number, order?: 'asc' | 'desc') => {
        void _limit; void _offset;
        return {
          captures: order === 'asc' ? [BROKEN, PROVED] : [PROVED, BROKEN],
          malformed: [], truncated: false,
        };
      });
    const user = userEvent.setup();
    render(<TooltipProvider><CapturesView /></TooltipProvider>);

    expect(await screen.findByText('Locale preference'))
      .toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith(
      expect.any(Number), expect.any(Number), 'desc');

    await user.click(screen.getByRole('button', { name: /Newest first/ }));
    const toggle = await screen.findByRole('button', { name: /Oldest first/ });
    await waitFor(() => expect(document.activeElement).toBe(toggle));
    expect(spy).toHaveBeenCalledWith(
      expect.any(Number), expect.any(Number), 'asc');
  });

  it('shows summary, provenance, subject, supersedes, named areas and ownership on selection', async () => {
    vi.spyOn(api, 'captures').mockResolvedValue({
      captures: [PROVED, BROKEN], malformed: [], truncated: false,
    });
    const user = userEvent.setup();
    render(<TooltipProvider><CapturesView /></TooltipProvider>);

    // Header breakdown by status.
    expect(await screen.findByText('proved: 1')).toBeInTheDocument();
    expect(screen.getByText('drifted: 1')).toBeInTheDocument();

    await user.click(await screen.findByText('Locale preference'));

    expect(await screen.findByText('Prefer Spanish answers.'))
      .toBeInTheDocument();
    expect(screen.getByText(/declared/)).toBeInTheDocument();
    expect(screen.getByText(/local-cli/)).toBeInTheDocument();
    expect(screen.getByText('locale')).toBeInTheDocument();
    expect(screen.getByText('Alpha area')).toBeInTheDocument();
    // Mobile-hidden columns are reachable in the detail (BC-VI-010):
    // areas (above) and the captured timestamp field.
    const detail = document.getElementById('capture-detail');
    expect(detail).not.toBeNull();
    expect(within(detail as HTMLElement).getByText('Captured'))
      .toBeInTheDocument();
    // 346: capturedAt is pinned in the detail (relative text + absolute
    // title), and the locator shows the op/ev ids behind common.op.
    const capturedSpan = within(detail as HTMLElement)
      .getByText('Captured').parentElement?.querySelector('span');
    expect(capturedSpan).toHaveAttribute(
      'title', fmtDateTime(PROVED.record?.capturedAt ?? '', 'en'));
    expect(within(detail as HTMLElement).getByText(`Op ${OP_ID}`))
      .toBeInTheDocument();
    expect(within(detail as HTMLElement).getByText(`Event ${EVENT_ID}`))
      .toBeInTheDocument();
    expect((detail as HTMLElement).textContent)
      .toContain(`${OP_ID.slice(0, 8)}`);
    expect((detail as HTMLElement).textContent)
      .toContain(`${EVENT_ID.slice(0, 8)}`);
    // 346: no bare `rev` literal in the description.
    expect((detail as HTMLElement).textContent).toContain('Revision 0');
    expect((detail as HTMLElement).textContent).not.toContain(' rev 0');
    expect(screen.getByText('Ownership confirmed')).toBeInTheDocument();
    expect(
      screen.getAllByText(SUPERSEDED_ID).length,
    ).toBeGreaterThan(0);
  });

  it('shows the full error message for an unreadable capture', async () => {
    vi.spyOn(api, 'captures').mockResolvedValue({
      captures: [BROKEN], malformed: [], truncated: false,
    });
    const user = userEvent.setup();
    render(<TooltipProvider><CapturesView /></TooltipProvider>);

    await user.click(await screen.findByText('CAPTURE_DRIFTED'));

    expect(await screen.findByText(/source differs from snapshot/))
      .toBeInTheDocument();
    // 346: code and message together in the detail error line.
    const detail = document.getElementById('capture-detail');
    expect(within(detail as HTMLElement).getByText(
      'CAPTURE_DRIFTED: source differs from snapshot',
    )).toBeInTheDocument();
    expect(screen.getByText('Ownership not confirmed')).toBeInTheDocument();
  });

  it('surfaces malformed entries with file and code, empty-honest when none are valid', async () => {
    vi.spyOn(api, 'captures').mockResolvedValue({
      captures: [],
      malformed: [{
        file: 'captures/broken.json',
        error: { code: 'CAPTURE_MALFORMED', message: 'bad note' },
      }],
      truncated: false,
    });
    render(<TooltipProvider><CapturesView /></TooltipProvider>);

    expect(await screen.findByText('No captures recorded.'))
      .toBeInTheDocument();
    expect(screen.getByText(/captures\/broken\.json: CAPTURE_MALFORMED/))
      .toBeInTheDocument();
    expect(document.querySelector('table')).toBeNull();
  });

  it('marks a truncated capture summary in the detail (BC-VD-006)', async () => {
    // 705: the API returns `summary` clean at the origin; the flag is
    // the sole truncation signal (API half pinned in
    // tests/api-captures.test.mjs), so the view adds exactly one '…'.
    const truncatedSummary: CaptureItem = {
      ...PROVED,
      record: PROVED.record
        ? {
          ...PROVED.record,
          summary: 'Prefer Spanish answers.',
          summaryTruncated: true,
        }
        : null,
    };
    vi.spyOn(api, 'captures').mockResolvedValue({
      captures: [truncatedSummary], malformed: [], truncated: false,
    });
    const user = userEvent.setup();
    render(<TooltipProvider><CapturesView /></TooltipProvider>);

    await user.click(await screen.findByText('Locale preference'));

    // 705: exactly one truncation marker — the view's ellipsis over a
    // clean summary; no embedded API literal, no duplicate localized
    // marker and no useless title over a non-focusable span.
    const summaryEl = await screen.findByText(/Prefer Spanish answers\./);
    expect(summaryEl.textContent).toBe('Prefer Spanish answers.…');
    expect(summaryEl).not.toHaveAttribute('title');
    const detail = document.getElementById('capture-detail');
    expect((detail as HTMLElement).textContent)
      .not.toContain('[truncated by api]');
    expect((detail as HTMLElement).textContent)
      .not.toContain('(truncated by API)');
  });

  it('paginates via Load more, dedupes repeated captures, and requests the next offset', async () => {
    const third: CaptureItem = {
      ...PROVED,
      id: '723e4567-e89b-42d3-a456-000000000007',
      record: PROVED.record
        ? { ...PROVED.record, title: 'Third capture' }
        : null,
    };
    const spy = vi.spyOn(api, 'captures')
      .mockImplementation(async (_limit?: number, offset?: number) =>
        offset === 0
          ? { captures: [PROVED, BROKEN], malformed: [], truncated: true }
          : { captures: [third, PROVED], malformed: [], truncated: false });
    const user = userEvent.setup();
    render(<TooltipProvider><CapturesView /></TooltipProvider>);

    expect(await screen.findByText('Locale preference')).toBeInTheDocument();
    expect(screen.getByText('CAPTURE_DRIFTED')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Load more \(2\)/ }))
      .toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Load more/ }));

    expect(await screen.findByText('Third capture')).toBeInTheDocument();
    // Duplicate PROVED from page 2 must not render twice.
    expect(screen.getAllByText('Locale preference')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Load more/ }))
      .not.toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[1]).toEqual([200, 200, 'desc']);
  });

  it('marks the loaded counter as a window when more captures exist (BC-VI-008)', async () => {
    vi.spyOn(api, 'captures').mockResolvedValue({
      captures: [PROVED, BROKEN], malformed: [], truncated: true,
    });
    render(<TooltipProvider><CapturesView /></TooltipProvider>);

    expect(await screen.findByText(/2\+ Proposals/)).toBeInTheDocument();
  });

  it('shows valid captures together with the malformed note', async () => {
    vi.spyOn(api, 'captures').mockResolvedValue({
      captures: [PROVED],
      malformed: [{
        file: 'captures/broken.json',
        error: { code: 'CAPTURE_MALFORMED', message: 'bad note' },
      }],
      truncated: false,
    });
    render(<TooltipProvider><CapturesView /></TooltipProvider>);

    expect(await screen.findByText('Locale preference')).toBeInTheDocument();
    expect(screen.getByText(/captures\/broken\.json: CAPTURE_MALFORMED/))
      .toBeInTheDocument();
  });

  it('moves focus into the detail on selection and returns it to the row on Escape (BC-VI-009)', async () => {
    vi.spyOn(api, 'captures').mockResolvedValue({
      captures: [PROVED], malformed: [], truncated: false,
    });
    const user = userEvent.setup();
    render(<TooltipProvider><CapturesView /></TooltipProvider>);

    const row = (await screen.findByText('Locale preference'))
      .closest('tr');
    expect(row?.id).toBe(`capture-row-${CAPTURE_ID}`);
    await user.click(screen.getByText('Locale preference'));

    expect(await screen.findByText('Prefer Spanish answers.'))
      .toBeInTheDocument();
    const detail = document.getElementById('capture-detail');
    expect(detail).not.toBeNull();
    // 734: expansion is exposed by the row's disclosure button, not by
    // the <tr> (axe aria-conditional-attr).
    const disclosure = row?.querySelector('[data-slot="row-disclosure"]');
    expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    expect(disclosure).toHaveAttribute('aria-controls', 'capture-detail');
    expect(row).not.toHaveAttribute('aria-expanded');
    await waitFor(() => expect(document.activeElement).toBe(detail));

    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(document.getElementById('capture-detail')).toBeNull());
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    await waitFor(() => expect(document.activeElement).toBe(row));
  });

  it('recovers the first-row tab stop when a reload removes the selected capture (345)', async () => {
    let current = [PROVED, RULE_PROPOSAL, BROKEN];
    vi.spyOn(api, 'captures').mockImplementation(async () => ({
      captures: current, malformed: [], truncated: false,
    }));
    const user = userEvent.setup();
    render(<TooltipProvider><CapturesView /></TooltipProvider>);

    await user.click(await screen.findByText('Locale preference'));
    expect(await screen.findByText('Prefer Spanish answers.'))
      .toBeInTheDocument();
    // aria-controls references the complete DocPanel aside.
    const panel = document.getElementById('capture-detail');
    expect(panel?.tagName).toBe('ASIDE');

    current = [RULE_PROPOSAL, BROKEN];
    fireEvent(window, new Event('sg:api-reload'));

    await waitFor(() => expect(
      document.querySelectorAll('[data-slot="selectable-row"]'),
    ).toHaveLength(2));
    const rows = Array.from(
      document.querySelectorAll<HTMLElement>('[data-slot="selectable-row"]'));
    expect(rows.filter((r) => r.tabIndex === 0)).toHaveLength(1);
    expect(rows[0].tabIndex).toBe(0);
    expect(rows[0].id).toBe(`capture-row-${RULE_PROPOSAL.id}`);
    // No aria-controls may reference a panel that is not rendered.
    for (const el of document.querySelectorAll('[aria-controls]')) {
      expect(document.getElementById(el.getAttribute('aria-controls') as string))
        .not.toBeNull();
    }
    expect(document.getElementById('capture-detail')).toBeNull();
  });

  it('does not reopen or steal focus when a removed selection reappears on reload (345)', async () => {
    let current = [PROVED, RULE_PROPOSAL];
    vi.spyOn(api, 'captures').mockImplementation(async () => ({
      captures: current, malformed: [], truncated: false,
    }));
    const user = userEvent.setup();
    render(<TooltipProvider><CapturesView /></TooltipProvider>);

    await user.click(await screen.findByText('Locale preference'));
    expect(await screen.findByText('Prefer Spanish answers.'))
      .toBeInTheDocument();

    current = [RULE_PROPOSAL];
    fireEvent(window, new Event('sg:api-reload'));
    await waitFor(() =>
      expect(document.getElementById('capture-detail')).toBeNull());

    const firstRow = document.getElementById(
      `capture-row-${RULE_PROPOSAL.id}`) as HTMLElement;
    firstRow.focus();
    expect(document.activeElement).toBe(firstRow);

    current = [PROVED, RULE_PROPOSAL];
    fireEvent(window, new Event('sg:api-reload'));
    await waitFor(() => expect(
      document.querySelectorAll('[data-slot="selectable-row"]'),
    ).toHaveLength(2));
    // The selection was resolved away when its row vanished: its
    // reappearance must not reopen the panel or steal focus into it.
    expect(document.getElementById('capture-detail')).toBeNull();
    expect(document.activeElement).toBe(firstRow);
  });

  it('returns focus to the origin row when closing with the X button (345)', async () => {
    vi.spyOn(api, 'captures').mockResolvedValue({
      captures: [PROVED, RULE_PROPOSAL], malformed: [], truncated: false,
    });
    const user = userEvent.setup();
    render(<TooltipProvider><CapturesView /></TooltipProvider>);

    const row = (await screen.findByText('Locale preference'))
      .closest('tr') as HTMLElement;
    await user.click(screen.getByText('Locale preference'));
    expect(await screen.findByText('Prefer Spanish answers.'))
      .toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Close/ }));

    await waitFor(() =>
      expect(document.getElementById('capture-detail')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(row));
  });

  it('filters loaded captures by category, including rule proposals (BC-VI-027)', async () => {
    vi.spyOn(api, 'captures').mockResolvedValue({
      captures: [PROVED, RULE_PROPOSAL], malformed: [], truncated: false,
    });
    const user = userEvent.setup();
    render(<TooltipProvider><CapturesView /></TooltipProvider>);

    expect(await screen.findByText('Locale preference')).toBeInTheDocument();
    expect(screen.getByText('Rule proposal capture')).toBeInTheDocument();

    // Open the preference detail first: filtering it out must close
    // the detail instead of leaving an orphaned panel (review P3).
    await user.click(screen.getByText('Locale preference'));
    expect(await screen.findByText('Prefer Spanish answers.'))
      .toBeInTheDocument();

    const select = screen.getByLabelText('Category');
    await user.selectOptions(select, 'rule');

    expect(screen.getByText('Rule proposal capture')).toBeInTheDocument();
    expect(screen.queryByText('Locale preference')).not.toBeInTheDocument();
    expect(screen.queryByText('Prefer Spanish answers.'))
      .not.toBeInTheDocument();

    await user.selectOptions(select, '');
    expect(screen.getByText('Locale preference')).toBeInTheDocument();
    expect(screen.getByText('Rule proposal capture')).toBeInTheDocument();
  });

  it('falls back to the full area UUID when api.workspace rejects (346)', async () => {
    vi.mocked(api.workspace).mockRejectedValue(new Error('workspace down'));
    vi.spyOn(api, 'captures').mockResolvedValue({
      captures: [PROVED], malformed: [], truncated: false,
    });
    const user = userEvent.setup();
    render(<TooltipProvider><CapturesView /></TooltipProvider>);

    await user.click(await screen.findByText('Locale preference'));

    expect(await screen.findByText('Prefer Spanish answers.'))
      .toBeInTheDocument();
    // No area names resolved: the badge shows the full area UUID.
    expect(screen.getByText(AREA_ID)).toBeInTheDocument();
    expect(screen.queryByText('Alpha area')).not.toBeInTheDocument();
  });

  it('opens the detail with Enter on the focused row (aria-expanded, 346)', async () => {
    vi.spyOn(api, 'captures').mockResolvedValue({
      captures: [PROVED], malformed: [], truncated: false,
    });
    const user = userEvent.setup();
    render(<TooltipProvider><CapturesView /></TooltipProvider>);

    const row = (await screen.findByText('Locale preference'))
      .closest('tr') as HTMLElement;
    row.focus();
    expect(document.activeElement).toBe(row);
    // 734: no aria-expanded on the <tr>; the disclosure button carries it.
    expect(row).not.toHaveAttribute('aria-expanded');
    const disclosure = row.querySelector('[data-slot="row-disclosure"]');
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');

    await user.keyboard('{Enter}');

    expect(await screen.findByText('Prefer Spanish answers.'))
      .toBeInTheDocument();
    expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    expect(disclosure).toHaveAttribute('aria-controls', 'capture-detail');
    expect(row).not.toHaveAttribute('aria-expanded');
  });

  it('shows a dash for a missing locator when the record is present (346)', async () => {
    const noLocator: CaptureItem = {
      ...PROVED,
      locator: null,
      record: PROVED.record
        ? { ...PROVED.record, subjectId: null, supersedes: null }
        : null,
    };
    vi.spyOn(api, 'captures').mockResolvedValue({
      captures: [noLocator], malformed: [], truncated: false,
    });
    const user = userEvent.setup();
    render(<TooltipProvider><CapturesView /></TooltipProvider>);

    await user.click(await screen.findByText('Locale preference'));
    expect(await screen.findByText('Prefer Spanish answers.'))
      .toBeInTheDocument();

    const detail = document.getElementById('capture-detail') as HTMLElement;
    const locatorField = within(detail).getByText('Locator').parentElement;
    expect(locatorField).toHaveTextContent('—');
    expect(locatorField?.textContent).not.toContain(OP_ID);
    // Same dash convention as subject/supersedes.
    expect(within(detail).getByText('Subject').parentElement)
      .toHaveTextContent('—');
    expect(within(detail).getByText('Supersedes').parentElement)
      .toHaveTextContent('—');
  });

  it('localizes status chips and uses the singular header for one capture (346)', async () => {
    setLocale('es', { persist: false });
    vi.spyOn(api, 'captures').mockResolvedValue({
      captures: [PROVED], malformed: [], truncated: false,
    });
    render(<TooltipProvider><CapturesView /></TooltipProvider>);

    // cap.* via useTEnum: ES chip, not the raw enum value.
    expect(await screen.findByText('verificada: 1')).toBeInTheDocument();
    expect(screen.queryByText('proved: 1')).not.toBeInTheDocument();
    // Singular header with exactly one loaded capture.
    expect(screen.getByText('1 Captura')).toBeInTheDocument();
    expect(screen.queryByText('1 Propuestas')).not.toBeInTheDocument();
    // The dead key is gone from both dictionaries (falls back to the key).
    expect(t('en', 'captures.ownership')).toBe('captures.ownership');
    expect(t('es', 'captures.ownership')).toBe('captures.ownership');
  });
});
