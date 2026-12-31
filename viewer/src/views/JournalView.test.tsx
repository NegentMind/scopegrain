import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  api,
  type JournalOperationSummary,
  type JournalPendingItem,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { fmtDateTime } from '@/lib/format';
import { JournalView } from './JournalView';

const OPERATION_ID = 'c'.repeat(64);

const OPERATION: JournalOperationSummary = {
  operationId: OPERATION_ID,
  state: 'committed',
  intentDigest: 'd'.repeat(64),
  createdAt: '2026-01-01T00:00:00.000Z',
  eventCount: 2,
  sourceKinds: ['task'],
  recordIds: ['e'.repeat(64)],
  hasRecovery: false,
};

const MALFORMED = {
  file: 'journal/corrupt-op/intent.json',
  error: {
    code: 'JOURNAL_MALFORMED',
    message: 'stored journal operation is not valid JSON',
  },
};

function renderJournal() {
  return render(
    <TooltipProvider>
      <JournalView />
    </TooltipProvider>,
  );
}

describe('JournalView malformed surfacing', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
    vi.spyOn(api, 'journalPending').mockResolvedValue({
      pending: [], nextAfterSequence: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('toggles server ordering and keeps focus on the toggle (BC-VI-012)', async () => {
    const other: JournalOperationSummary = { ...OPERATION, operationId: 'f'.repeat(64) };
    const spy = vi.spyOn(api, 'journalOperations').mockImplementation(
      async (_limit?: number, _offset?: number, order?: 'asc' | 'desc') => {
        void _limit; void _offset;
        return {
          operations: order === 'asc' ? [OPERATION, other] : [other, OPERATION],
          malformed: [], truncated: false,
        };
      });
    const user = userEvent.setup();
    renderJournal();

    expect(await screen.findByText(OPERATION_ID.slice(0, 8)))
      .toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith(
      expect.any(Number), expect.any(Number), 'desc', false);

    await user.click(screen.getByRole('button', { name: /Newest first/ }));
    const toggle = await screen.findByRole('button', { name: /Oldest first/ });
    await waitFor(() => expect(document.activeElement).toBe(toggle));
    expect(spy).toHaveBeenCalledWith(
      expect.any(Number), expect.any(Number), 'asc', false);
  });

  it('shows the empty state plus the malformed note when only malformed entries exist', async () => {
    vi.spyOn(api, 'journalOperations').mockResolvedValue({
      operations: [], malformed: [MALFORMED], truncated: false,
    });
    renderJournal();

    expect(await screen.findByText(/1 malformed entries \(surfaced, not dropped\)/))
      .toBeInTheDocument();
    expect(
      screen.getByText('journal/corrupt-op/intent.json: JOURNAL_MALFORMED stored journal operation is not valid JSON'),
    ).toBeInTheDocument();
    expect(screen.getByText('No journal operations.')).toBeInTheDocument();
    expect(document.querySelector('table')).toBeNull();
  });

  it('paginates via Load more, dedupes repeated operations, and requests the next offset', async () => {
    const op = (operationId: string): JournalOperationSummary => ({
      ...OPERATION,
      operationId,
    });
    const op2 = op('a'.repeat(64));
    const op3 = op('b'.repeat(64));
    const spy = vi.spyOn(api, 'journalOperations')
      .mockImplementation(async (_limit?: number, offset?: number) =>
        offset === 0
          ? { operations: [OPERATION, op2], malformed: [], truncated: true }
          : { operations: [op3, OPERATION], malformed: [], truncated: false });
    const user = userEvent.setup();
    renderJournal();

    expect(await screen.findByText(OPERATION_ID.slice(0, 8)))
      .toBeInTheDocument();
    expect(screen.getByText(op2.operationId.slice(0, 8)))
      .toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Load more \(2\)/ }))
      .toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Load more/ }));

    expect(await screen.findByText(op3.operationId.slice(0, 8)))
      .toBeInTheDocument();
    // Duplicate OPERATION from page 2 must not render twice.
    expect(screen.getAllByText(OPERATION_ID.slice(0, 8))).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Load more/ }))
      .not.toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[1]).toEqual([200, 200, 'desc', false]);
  });

  it('shows valid operations and the malformed note together in the mixed case', async () => {
    vi.spyOn(api, 'journalOperations').mockResolvedValue({
      operations: [OPERATION], malformed: [MALFORMED], truncated: false,
    });
    renderJournal();

    expect(await screen.findByText(OPERATION_ID.slice(0, 8)))
      .toBeInTheDocument();
    expect(
      screen.getByText('journal/corrupt-op/intent.json: JOURNAL_MALFORMED stored journal operation is not valid JSON'),
    ).toBeInTheDocument();
    expect(screen.queryByText('No journal operations.'))
      .not.toBeInTheDocument();
  });
});

describe('JournalView identity and metadata (BC-VD-014)', () => {
  const EVENT_ID = '11111111-1111-4111-8111-111111111111';
  const WORKSPACE_ID = '22222222-2222-4222-8222-222222222222';
  const PROJECT_ID = '33333333-3333-4333-8333-333333333333';
  const REPOSITORY_ID = '44444444-4444-4444-8444-444444444444';
  const SOURCE_HASH = 'a'.repeat(64);
  const PREV_HASH = 'b'.repeat(64);

  function detailPayload(hasRecovery: boolean) {
    return {
      operationId: OPERATION_ID,
      state: 'committed',
      intentDigest: OPERATION.intentDigest,
      intent: {
        schemaVersion: 1,
        operationId: OPERATION_ID,
        state: 'committed',
        createdAt: '2026-01-01T00:00:00.000Z',
        events: [
          {
            schemaVersion: 1,
            eventId: EVENT_ID,
            operationId: OPERATION_ID,
            journalSequence: 42,
            workspaceId: WORKSPACE_ID,
            projectId: PROJECT_ID,
            repositoryId: REPOSITORY_ID,
            areaIds: ['area-alpha', 'area-beta'],
            sourceKind: 'task',
            recordId: 'e'.repeat(64),
            sourceRevision: 7,
            sourceRel: '.scopegrain/tasks/x.json',
            previousHash: PREV_HASH,
            sourceHash: SOURCE_HASH,
            snapshotRef: 'snapshots/op/event-42.json',
            operation: 'transition',
            createdAt: '2026-01-01T01:00:00.000Z',
          },
        ],
      },
      recovery: hasRecovery
        ? {
            action: 'replay',
            reason: 'crash during commit',
            decidedAt: '2026-01-02T00:00:00.000Z',
          }
        : null,
    };
  }

  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
    vi.spyOn(api, 'journalPending').mockResolvedValue({
      pending: [], nextAfterSequence: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('flags recovery and record ids in the operations list', async () => {
    vi.spyOn(api, 'journalOperations').mockResolvedValue({
      operations: [{
        ...OPERATION,
        hasRecovery: true,
        recordIds: ['e'.repeat(64), 'f'.repeat(64)],
      }],
      malformed: [],
      truncated: false,
    });
    renderJournal();

    expect(await screen.findByText('Recovery receipt'))
      .toBeInTheDocument();
    expect(screen.getByText('eeeeeeee', { selector: '[aria-hidden="true"]' }))
      .toBeInTheDocument();
    expect(screen.getByText('ffffffff', { selector: '[aria-hidden="true"]' }))
      .toBeInTheDocument();
    expect(document.querySelector(`[title="${'e'.repeat(64)}, ${'f'.repeat(64)}"]`))
      .not.toBeNull();
  });

  it('shows full event identity, hashes and recovery decision in the detail', async () => {
    vi.spyOn(api, 'journalOperations').mockResolvedValue({
      operations: [{ ...OPERATION, hasRecovery: true }],
      malformed: [], truncated: false,
    });
    vi.spyOn(api, 'journalOperation').mockResolvedValue(
      detailPayload(true) as Awaited<ReturnType<typeof api.journalOperation>>);
    const user = userEvent.setup();
    renderJournal();

    await user.click(await screen.findByText(OPERATION_ID.slice(0, 8)));

    // Full intent digest, copyable (not the 8-char short form).
    expect(await screen.findByText(new RegExp('d'.repeat(64))))
      .toBeInTheDocument();
    // Full per-event identity and hashes.
    expect(screen.getByText(EVENT_ID)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(SOURCE_HASH))).toBeInTheDocument();
    expect(screen.getByText(PREV_HASH)).toBeInTheDocument();
    expect(screen.getByText('snapshots/op/event-42.json')).toBeInTheDocument();
    expect(screen.getByText(WORKSPACE_ID)).toBeInTheDocument();
    expect(screen.getByText(PROJECT_ID)).toBeInTheDocument();
    expect(screen.getByText(REPOSITORY_ID)).toBeInTheDocument();
    expect(screen.getByText('area-alpha, area-beta')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getAllByText(OPERATION_ID).length).toBeGreaterThan(0);
    expect(screen.getAllByText('e'.repeat(64)).length).toBeGreaterThan(0);
    // Recovery decision with its locale-formatted timestamp appended.
    const recoveryLine = screen.getByText(/replay/);
    expect(recoveryLine.textContent).toContain(
      fmtDateTime('2026-01-02T00:00:00.000Z', 'en'));
  });

  it('shows the localized intent creation label and copies hashes with one click (BC-VI-026)', async () => {
    vi.spyOn(api, 'journalOperations').mockResolvedValue({
      operations: [OPERATION], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'journalOperation').mockResolvedValue(
      detailPayload(true) as Awaited<ReturnType<typeof api.journalOperation>>);
    const writeText = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderJournal();

    await user.click(await screen.findByText(OPERATION_ID.slice(0, 8)));
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText }, configurable: true,
    });

    // Operation-level createdAt present (mobile reaches it via detail).
    expect(await screen.findByText('Intent created')).toBeInTheDocument();
    expect(document.querySelector('[title="2026-01-01T00:00:00.000Z"]'))
      .not.toBeNull();
    // Copy buttons per hash: digest first.
    await user.click(screen.getByRole('button', { name: /Copy digest/i }));
    expect(writeText).toHaveBeenCalledWith(OPERATION.intentDigest);
    // SnapshotRef copy button carries the full ref.
    await user.click(screen.getByRole('button', { name: /Copy Snapshot reference/ }));
    expect(writeText).toHaveBeenCalledWith('snapshots/op/event-42.json');
  });

  it('loads snapshot content on demand in the operation detail (527)', async () => {
    vi.spyOn(api, 'journalOperations').mockResolvedValue({
      operations: [OPERATION], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'journalOperation').mockResolvedValue(
      detailPayload(false) as Awaited<ReturnType<typeof api.journalOperation>>);
    const spy = vi.spyOn(api, 'journalSnapshot').mockResolvedValue({
      operationId: OPERATION_ID,
      eventId: EVENT_ID,
      snapshotRef: 'snapshots/op/event-42.json',
      sourceHash: SOURCE_HASH,
      contentType: 'application/json; charset=utf-8',
      encoding: 'utf8',
      content: '{"hello":"snapshot-content"}',
      truncated: true,
      bytes: 999999,
      servedBytes: 262144,
      maxBytes: 262144,
    });
    const user = userEvent.setup();
    renderJournal();

    await user.click(await screen.findByText(OPERATION_ID.slice(0, 8)));

    // Content is not fetched until asked: the detail only shows the ref.
    expect(screen.getByText('snapshots/op/event-42.json')).toBeInTheDocument();
    expect(screen.queryByText(/snapshot-content/)).not.toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /View snapshot/ }));

    expect(await screen.findByText(/snapshot-content/)).toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith(OPERATION_ID, EVENT_ID);
    // Declared truncation stays visible with the real byte counts.
    expect(screen.getByText(/truncat/i).textContent).toContain('999999');
    expect(screen.getByText(/truncat/i).textContent).toContain('262144');
  });

  it('moves focus into the detail on open and returns it to the row on Escape (BC-VI-009)', async () => {
    vi.spyOn(api, 'journalOperations').mockResolvedValue({
      operations: [OPERATION], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'journalOperation').mockResolvedValue(
      detailPayload(false) as Awaited<ReturnType<typeof api.journalOperation>>);
    const user = userEvent.setup();
    renderJournal();

    expect(await screen.findByText(OPERATION_ID.slice(0, 8)))
      .toBeInTheDocument();
    const detailEl = document.getElementById('journal-detail');
    expect(detailEl).not.toBeNull();
    // Always-mounted card must not steal focus on mount.
    expect(document.activeElement).not.toBe(detailEl);
    const row = document.getElementById(`journal-row-${OPERATION_ID}`);
    expect(row).not.toBeNull();
    // 734: expansion is exposed by the row's disclosure button, not by
    // the <tr> (axe aria-conditional-attr). The detail card is always
    // mounted, so aria-controls is always resolvable.
    const disclosure = row?.querySelector('[data-slot="row-disclosure"]');
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    expect(disclosure).toHaveAttribute('aria-controls', 'journal-detail');
    expect(row).not.toHaveAttribute('aria-expanded');

    await user.click(row as HTMLElement);

    expect(await screen.findByText(EVENT_ID)).toBeInTheDocument();
    await waitFor(() =>
      expect(document.activeElement).toBe(document.getElementById('journal-detail')));
    expect(disclosure).toHaveAttribute('aria-expanded', 'true');

    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(screen.getByText('Select an operation from the list.'))
        .toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toBe(row));
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  });

  it('recovers the first-row tab stop when a reload removes the selected operation (345)', async () => {
    const other: JournalOperationSummary = { ...OPERATION, operationId: 'f'.repeat(64) };
    let current = [OPERATION, other];
    vi.spyOn(api, 'journalOperations').mockImplementation(async () => ({
      operations: current, malformed: [], truncated: false,
    }));
    vi.spyOn(api, 'journalOperation').mockResolvedValue(
      detailPayload(false) as Awaited<ReturnType<typeof api.journalOperation>>);
    const user = userEvent.setup();
    renderJournal();

    await user.click(await screen.findByText(OPERATION_ID.slice(0, 8)));
    expect(await screen.findByText(EVENT_ID)).toBeInTheDocument();

    current = [other];
    fireEvent(window, new Event('sg:api-reload'));

    await waitFor(() => expect(
      document.querySelectorAll('[data-slot="selectable-row"]'),
    ).toHaveLength(1));
    const rows = Array.from(
      document.querySelectorAll<HTMLElement>('[data-slot="selectable-row"]'));
    expect(rows[0].tabIndex).toBe(0);
    expect(rows[0].id).toBe(`journal-row-${other.operationId}`);
    // 734: no aria-expanded on the <tr>; disclosure carries it.
    expect(rows[0]).not.toHaveAttribute('aria-expanded');
    expect(rows[0].querySelector('[data-slot="row-disclosure"]'))
      .toHaveAttribute('aria-expanded', 'false');
    for (const el of document.querySelectorAll('[aria-controls]')) {
      expect(document.getElementById(el.getAttribute('aria-controls') as string))
        .not.toBeNull();
    }
  });

  it('contains a broken OperationPanel in the detail card only (494)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const other: JournalOperationSummary = { ...OPERATION, operationId: 'f'.repeat(64) };
    vi.spyOn(api, 'journalOperations').mockResolvedValue({
      operations: [OPERATION, other], malformed: [], truncated: false,
    });
    const detailSpy = vi.spyOn(api, 'journalOperation').mockImplementation(async (id: string) => {
      const payload = detailPayload(false);
      if (id === OPERATION_ID) {
        // Semantically malformed: areaIds is a string, not an array. The
        // `?? []` guard does not save `.join` on a non-array, so
        // OperationPanel throws during render.
        (payload.intent.events[0] as { areaIds: unknown }).areaIds = 'area-alpha';
      }
      return payload as Awaited<ReturnType<typeof api.journalOperation>>;
    });
    const user = userEvent.setup();
    renderJournal();

    await user.click(await screen.findByText(OPERATION_ID.slice(0, 8)));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Something went wrong');
    expect(alert).toHaveTextContent('Operation events');
    expect(alert).toHaveTextContent(/join/);
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    // The list card survives: both rows and the list heading stay mounted.
    expect(screen.getByText('Journal operations')).toBeInTheDocument();
    expect(screen.getByText(OPERATION_ID.slice(0, 8))).toBeInTheDocument();
    expect(screen.getByText(other.operationId.slice(0, 8))).toBeInTheDocument();

    // Recovery: selecting another operation refetches its payload; the
    // remounted boundary first re-renders the stale broken payload, so
    // recovery completes on Retry once the new payload has landed.
    await user.click(screen.getByText(other.operationId.slice(0, 8)));
    await waitFor(() =>
      expect(detailSpy).toHaveBeenCalledWith(other.operationId));
    await user.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(EVENT_ID)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows no recovery marks when the operation has none', async () => {
    vi.spyOn(api, 'journalOperations').mockResolvedValue({
      operations: [OPERATION], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'journalOperation').mockResolvedValue(
      detailPayload(false) as Awaited<ReturnType<typeof api.journalOperation>>);
    const user = userEvent.setup();
    renderJournal();

    await user.click(await screen.findByText(OPERATION_ID.slice(0, 8)));

    expect(await screen.findByText(EVENT_ID)).toBeInTheDocument();
    // Neither the list badge nor the detail recovery line renders.
    expect(screen.queryByText(/Recovery receipt/)).toBeNull();
  });
});

describe('JournalView pending/archived surface (BC-VI-027)', () => {
  const pendingItem = (sequence: number): JournalPendingItem => ({
    operationId: '9'.repeat(64),
    eventId: `11111111-1111-4111-8111-${String(sequence).padStart(12, '0')}`,
    journalSequence: sequence,
    state: 'committed',
    intentDigest: 'd'.repeat(64),
    sourceKind: 'task',
    recordId: 'e'.repeat(64),
    operation: 'capture-create',
  });

  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('renders pending acknowledgements and pages them by cursor', async () => {
    vi.spyOn(api, 'journalOperations').mockResolvedValue({
      operations: [OPERATION], malformed: [], truncated: false,
    });
    const spy = vi.spyOn(api, 'journalPending').mockImplementation(
      async (_limit?: number, afterSequence?: number) => (
        afterSequence === 0
          ? { pending: [pendingItem(7)], nextAfterSequence: 7 }
          : { pending: [pendingItem(9)], nextAfterSequence: null }
      ));
    const user = userEvent.setup();
    renderJournal();

    expect(await screen.findByText('Pending acknowledgements'))
      .toBeInTheDocument();
    expect(screen.getByText('#7')).toBeInTheDocument();
    expect(screen.getByText('capture-create')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Load more \(1\)/ }));

    expect(await screen.findByText('#9')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Load more/ }))
      .not.toBeInTheDocument();
    expect(spy.mock.calls).toEqual([[50, 0], [50, 7]]);
  });

  it('disables Load more while a cursor page is in flight (review P2)', async () => {
    vi.spyOn(api, 'journalOperations').mockResolvedValue({
      operations: [OPERATION], malformed: [], truncated: false,
    });
    type Page = { pending: JournalPendingItem[]; nextAfterSequence: number | null };
    let resolvePage: (v: Page) => void = () => undefined;
    const page2 = new Promise<Page>((resolve) => { resolvePage = resolve; });
    const spy = vi.spyOn(api, 'journalPending').mockImplementation(
      async (_limit?: number, afterSequence?: number) => (
        afterSequence === 0
          ? { pending: [pendingItem(7)], nextAfterSequence: 7 }
          : page2
      ));
    const user = userEvent.setup();
    renderJournal();

    expect(await screen.findByText('#7')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: /Load more \(1\)/ });
    await user.click(button);
    await waitFor(() => expect(button).toBeDisabled());

    resolvePage({ pending: [pendingItem(9)], nextAfterSequence: null });

    expect(await screen.findByText('#9')).toBeInTheDocument();
    expect(screen.getAllByText('#9')).toHaveLength(1);
    expect(spy.mock.calls).toEqual([[50, 0], [50, 7]]);
  });

  it('dedupes a repeated event when appending a cursor page (review P2)', async () => {
    vi.spyOn(api, 'journalOperations').mockResolvedValue({
      operations: [OPERATION], malformed: [], truncated: false,
    });
    const first = pendingItem(7);
    const repeated: JournalPendingItem = {
      ...pendingItem(9),
      eventId: first.eventId,
    };
    vi.spyOn(api, 'journalPending').mockImplementation(
      async (_limit?: number, afterSequence?: number) => (
        afterSequence === 0
          ? { pending: [first], nextAfterSequence: 7 }
          : { pending: [repeated], nextAfterSequence: null }
      ));
    const user = userEvent.setup();
    renderJournal();

    expect(await screen.findByText('#7')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Load more \(1\)/ }));

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Load more/ }))
        .not.toBeInTheDocument());
    expect(screen.getAllByText('#7')).toHaveLength(1);
    expect(screen.queryByText('#9')).not.toBeInTheDocument();
    expect(screen.getByText('1 Pending acknowledgements'))
      .toBeInTheDocument();
  });

  it('archived toggle lists archived operations with the archived flag', async () => {
    const archivedOp: JournalOperationSummary = {
      ...OPERATION,
      operationId: 'a'.repeat(64),
    };
    const spy = vi.spyOn(api, 'journalOperations').mockImplementation(
      async (_limit?: number, _offset?: number, _order?: 'asc' | 'desc',
        archived?: boolean) => ({
          operations: archived ? [archivedOp] : [OPERATION],
          malformed: [], truncated: false,
        }));
    vi.spyOn(api, 'journalPending').mockResolvedValue({
      pending: [], nextAfterSequence: null,
    });
    const user = userEvent.setup();
    renderJournal();

    expect(await screen.findByText(OPERATION_ID.slice(0, 8)))
      .toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Archived' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');

    await user.click(toggle);

    expect(await screen.findByText('aaaaaaaa')).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText(OPERATION_ID.slice(0, 8)))
      .not.toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith(
      expect.any(Number), expect.any(Number), 'desc', true);
  });

  it('shows commitConfirmedAt in the detail when present', async () => {
    vi.spyOn(api, 'journalOperations').mockResolvedValue({
      operations: [OPERATION], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'journalPending').mockResolvedValue({
      pending: [], nextAfterSequence: null,
    });
    vi.spyOn(api, 'journalOperation').mockResolvedValue({
      operationId: OPERATION_ID,
      state: 'committed',
      intentDigest: OPERATION.intentDigest,
      intent: {
        schemaVersion: 1,
        operationId: OPERATION_ID,
        state: 'committed',
        createdAt: '2026-01-01T00:00:00.000Z',
        events: [],
      },
      recovery: null,
      commitConfirmedAt: '2026-01-03T00:00:00.000Z',
    } as Awaited<ReturnType<typeof api.journalOperation>>);
    const user = userEvent.setup();
    renderJournal();

    await user.click(await screen.findByText(OPERATION_ID.slice(0, 8)));

    expect(await screen.findByText('Confirmed')).toBeInTheDocument();
    expect(document.querySelector('[title="2026-01-03T00:00:00.000Z"]'))
      .not.toBeNull();
  });
});

// W-09: Spanish journal metadata labels are human labels, not raw keys.
describe('JournalView Spanish metadata labels (W-09)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('es', { persist: false });
    vi.spyOn(api, 'journalPending').mockResolvedValue({
      pending: [], nextAfterSequence: null,
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('renders localized metadata labels without raw field keys', async () => {
    vi.spyOn(api, 'journalOperations').mockResolvedValue({
      operations: [OPERATION], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'journalOperation').mockResolvedValue({
      operationId: OPERATION_ID,
      state: 'committed',
      intentDigest: OPERATION.intentDigest,
      intent: {
        schemaVersion: 1,
        operationId: OPERATION_ID,
        state: 'committed',
        createdAt: '2026-01-01T00:00:00.000Z',
        events: [{
          schemaVersion: 1,
          eventId: '11111111-1111-4111-8111-111111111111',
          operationId: OPERATION_ID,
          journalSequence: 42,
          workspaceId: '22222222-2222-4222-8222-222222222222',
          projectId: '33333333-3333-4333-8333-333333333333',
          repositoryId: '44444444-4444-4444-8444-444444444444',
          areaIds: ['area-alpha'],
          sourceKind: 'task',
          recordId: 'e'.repeat(64),
          sourceRevision: 7,
          sourceRel: '.scopegrain/tasks/x.json',
          previousHash: 'b'.repeat(64),
          sourceHash: 'a'.repeat(64),
          snapshotRef: 'snapshots/op/event-42.json',
          operation: 'transition',
          createdAt: '2026-01-01T01:00:00.000Z',
        }],
      },
      recovery: null,
    } as never);
    const user = userEvent.setup();
    renderJournal();
    await user.click(await screen.findByText(OPERATION_ID.slice(0, 8)));

    expect(await screen.findByText('Intención creada')).toBeInTheDocument();
    expect(screen.getByText('ID de evento')).toBeInTheDocument();
    expect(screen.getByText('Revisión de origen')).toBeInTheDocument();
    expect(screen.getByText('Referencia de instantánea')).toBeInTheDocument();
    expect(screen.queryByText('intent.createdAt')).toBeNull();
    expect(screen.queryByText('sourceRevision')).toBeNull();
    expect(screen.queryByText('snapshotRef')).toBeNull();
    expect(screen.queryByText('eventId')).toBeNull();
  });
});
