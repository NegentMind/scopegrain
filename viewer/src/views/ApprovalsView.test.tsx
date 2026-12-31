import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  api,
  type ApprovalRecord,
  type ApprovalSummary,
  type MalformedEntry,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { ApprovalsView } from './ApprovalsView';

const APPROVAL_ID = 'a'.repeat(64);
const SPEC_ID = '123e4567-e89b-12d3-a456-426614174000';

const SUMMARY: ApprovalSummary = {
  id: APPROVAL_ID,
  status: 'needs-clarification',
  target: {
    kind: 'artifact', artifactKind: 'spec', id: SPEC_ID,
    digest: APPROVAL_ID,
  },
  specId: SPEC_ID,
  revision: 2,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-03T00:00:00.000Z',
  answers: 2,
  answersCount: 2,
};

const DETAIL: ApprovalRecord = {
  id: APPROVAL_ID,
  status: 'needs-clarification',
  target: SUMMARY.target,
  specId: SPEC_ID,
  revision: 2,
  createdAt: SUMMARY.createdAt,
  updatedAt: SUMMARY.updatedAt,
  answersCount: 2,
  schemaVersion: 1,
  question: 'Approve this spec?',
  notice: 'Declared answers only.',
  scope: {
    paths: ['src/x'],
    effects: ['permit-next-harness-gate-for-bound-content'],
  },
  options: [
    { id: 'approve', label: 'Approve', description: 'Permit the next gate.' },
    { id: 'reject', label: 'Reject', description: 'Block the next gate.' },
  ],
  history: [
    {
      at: '2026-01-01T00:00:00.000Z', event: 'created', revision: 0,
      status: 'pending', actor: null, answer: null, comment: null,
    },
    {
      at: '2026-01-02T00:00:00.000Z', event: 'answered', revision: 1,
      status: 'approved', actor: 'owner-ana', answer: 'approve',
      comment: 'looks good',
    },
    {
      at: '2026-01-03T00:00:00.000Z', event: 'answered', revision: 2,
      status: 'needs-clarification', actor: 'owner-ana', answer: 'custom',
      comment: 'needs more detail',
    },
  ],
  answers: [
    {
      at: '2026-01-02T00:00:00.000Z', event: 'answered', revision: 1,
      status: 'approved', actor: 'owner-ana', answer: 'approve',
      comment: 'looks good',
    },
    {
      at: '2026-01-03T00:00:00.000Z', event: 'answered', revision: 2,
      status: 'needs-clarification', actor: 'owner-ana', answer: 'custom',
      comment: 'needs more detail',
    },
  ],
};

const MALFORMED: MalformedEntry = {
  file: 'broken-approval.json',
  error: { code: 'MALFORMED_NAME', message: 'filename is not a valid id' },
};

function renderApprovals() {
  return render(
    <TooltipProvider>
      <ApprovalsView />
    </TooltipProvider>,
  );
}

describe('ApprovalsView history rendering', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('keeps a single tab stop and arrows move selection (BC-VI-013)', async () => {
    const second: ApprovalSummary = { ...SUMMARY, id: 'b'.repeat(64) };
    vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [SUMMARY, second], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'approval').mockImplementation(async (id: string) => ({
      approval: {
        ...DETAIL, id,
        question: id === APPROVAL_ID ? 'First question?' : 'Second question?',
      },
    }));
    const user = userEvent.setup();
    renderApprovals();

    expect(await screen.findByText(APPROVAL_ID.slice(0, 8)))
      .toBeInTheDocument();
    const rows = () => Array.from(
      document.querySelectorAll<HTMLElement>('[data-slot="selectable-row"]'));
    expect(rows()).toHaveLength(2);
    expect(rows().filter((r) => r.tabIndex === 0)).toHaveLength(1);

    rows()[0].focus();
    await user.keyboard('{ArrowDown}');

    // The detail region for the second approval mounts; the region id
    // is the observable that selection moved. 734: the expansion lives
    // on the disclosure button inside the row, never on the <tr>.
    await waitFor(() => expect(
      rows()[1].querySelector('button[aria-controls]'),
    ).toHaveAttribute('aria-expanded', 'true'));
    expect(rows()[1]).not.toHaveAttribute('aria-expanded');
    expect(document.getElementById(`approval-detail-${second.id}`))
      .not.toBeNull();
    // Fresh open (BC-VI-009, smoke 434): focus moves into the detail
    // region, exactly as in Tasks/Sessions/Journal — the row keeps the
    // single tab stop but no longer holds focus. (Previously this
    // asserted focus stayed on the row, encoding the missing-gate bug.)
    const detail = document.getElementById(`approval-detail-${second.id}`);
    await waitFor(() => expect(document.activeElement).toBe(detail));
    expect(rows().filter((r) => r.tabIndex === 0)).toHaveLength(1);
  });

  it('moves focus into the detail on open and returns it to the row on Escape (BC-VI-009)', async () => {
    vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [SUMMARY], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'approval').mockResolvedValue({ approval: DETAIL });
    const user = userEvent.setup();
    renderApprovals();

    await user.click(await screen.findByText(APPROVAL_ID.slice(0, 8)));
    expect(await screen.findByText('Approve this spec?')).toBeInTheDocument();

    const detail = document.getElementById(`approval-detail-${APPROVAL_ID}`);
    expect(detail).not.toBeNull();
    // The focused region is named by the approval id heading.
    expect(screen.getByRole('region', { name: APPROVAL_ID })).toBe(detail);
    await waitFor(() => expect(document.activeElement).toBe(detail));

    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(document.getElementById(`approval-detail-${APPROVAL_ID}`)).toBeNull());
    const row = screen.getByText(APPROVAL_ID.slice(0, 8)).closest('tr');
    await waitFor(() => expect(document.activeElement).toBe(row));
  });

  it('keeps aria-controls resolving to the panel while its detail loads (345)', async () => {
    vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [SUMMARY], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'approval').mockImplementation(
      () => new Promise(() => undefined));
    const user = userEvent.setup();
    renderApprovals();

    await user.click(await screen.findByText(APPROVAL_ID.slice(0, 8)));

    const row = screen.getByText(APPROVAL_ID.slice(0, 8)).closest('tr');
    // 734: expansion is exposed by the row's disclosure button.
    const disclosure = row?.querySelector('[data-slot="row-disclosure"]');
    expect(disclosure).toHaveAttribute(
      'aria-controls', `approval-detail-${APPROVAL_ID}`);
    expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    expect(row).not.toHaveAttribute('aria-expanded');
    // The panel container must exist in every detail state, so the
    // controls reference never dangles at an absent element.
    expect(document.getElementById(`approval-detail-${APPROVAL_ID}`))
      .not.toBeNull();
  });

  it('keeps aria-controls resolving to the panel when its detail fails (345)', async () => {
    vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [SUMMARY], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'approval').mockRejectedValue(new Error('boom'));
    const user = userEvent.setup();
    renderApprovals();

    await user.click(await screen.findByText(APPROVAL_ID.slice(0, 8)));

    expect(await screen.findByText(/boom/)).toBeInTheDocument();
    const row = screen.getByText(APPROVAL_ID.slice(0, 8)).closest('tr');
    const disclosure = row?.querySelector('[data-slot="row-disclosure"]');
    expect(disclosure).toHaveAttribute(
      'aria-controls', `approval-detail-${APPROVAL_ID}`);
    expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    expect(row).not.toHaveAttribute('aria-expanded');
    expect(document.getElementById(`approval-detail-${APPROVAL_ID}`))
      .not.toBeNull();
  });

  it('renders ids without inert buttons and exposes the full id (BC-VI-014)', async () => {
    vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [SUMMARY], malformed: [], truncated: false,
    });
    renderApprovals();

    expect(await screen.findByText(APPROVAL_ID.slice(0, 8), { selector: '[aria-hidden="true"]' }))
      .toBeInTheDocument();
    // 734: the truncated id sits inside the row's real disclosure
    // button (729 pattern) with tabIndex -1, so it is an action with an
    // accessible name, not an inert focusable trigger, and adds no tab
    // stop to the 448 roving contract.
    const visible = screen.getByText(APPROVAL_ID.slice(0, 8), { selector: '[aria-hidden="true"]' });
    const disclosure = visible.closest('button');
    expect(disclosure).not.toBeNull();
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    expect(disclosure?.tabIndex).toBe(-1);
    // Full id available to assistive tech as sr-only text.
    expect(screen.getByText(APPROVAL_ID, { selector: '.sr-only' }))
      .toBeInTheDocument();
  });

  it('shows target, question, options, digest, dates and a copyable command (BC-VI-022)', async () => {
    vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [SUMMARY], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'approval').mockResolvedValue({ approval: DETAIL });
    const user = userEvent.setup();
    renderApprovals();

    await user.click(await screen.findByText(APPROVAL_ID.slice(0, 8)));

    // What is being approved: target kind + artifactKind + full target id.
    expect(await screen.findByText('Approve this spec?')).toBeInTheDocument();
    expect(screen.getAllByText(/needs clarification/i).length)
      .toBeGreaterThan(0);
    expect(screen.getByText(new RegExp(`${APPROVAL_ID.slice(0, 12)}…`)))
      .toBeInTheDocument();
    // Dates render (fmtDateTime omits the year; the raw ISO rides title).
    expect(document.querySelector('[title="2026-01-03T00:00:00.000Z"]'))
      .not.toBeNull();
    expect(screen.getByText('approve')).toBeInTheDocument();
    expect(screen.getByText('reject')).toBeInTheDocument();
    expect(screen.getByText(/Notice: Declared answers only\./))
      .toBeInTheDocument();
    expect(screen.getByText('Permit the next gate.')).toBeInTheDocument();
    expect(screen.getByText(/Block the next gate\./)).toBeInTheDocument();
    expect(screen.getByText(SPEC_ID)).toBeInTheDocument();
    // Effects + revision + created date.
    expect(screen.getByText(/permit-next-harness-gate-for-bound-content/))
      .toBeInTheDocument();
    expect(screen.getByText(/Revision: rev 2/)).toBeInTheDocument();
    // Copyable command: one click writes the exact CLI invocation.
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText }, configurable: true,
    });
    await user.click(screen.getByRole('button', { name: 'Copy Command' }));
    expect(writeText).toHaveBeenCalledWith(
      `scopegrain approval show ${APPROVAL_ID}`,
    );
    expect(screen.getByRole('button', { name: 'Copied: Command' }))
      .toBeInTheDocument();
  });

  it('links a task target to the task view (BC-VI-022)', async () => {
    const taskTargetId = '99999999-9999-4999-8999-999999999999';
    vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [SUMMARY], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'approval').mockResolvedValue({
      approval: {
        ...DETAIL,
        target: {
          kind: 'task', id: taskTargetId, digest: 'e'.repeat(64),
        },
        specId: null,
      },
    });
    const user = userEvent.setup();
    renderApprovals();

    await user.click(await screen.findByText(APPROVAL_ID.slice(0, 8)));

    const link = await screen.findByRole('button', {
      name: `Open task: ${taskTargetId}`,
    });
    expect(link).toBeInTheDocument();
    await user.click(link);
    expect(window.location.hash).toContain(`#/tasks/${taskTargetId}`);
  });

  it('declares the spec absence for specId null without breaking focus (338, BC-VI-009)', async () => {
    const taskTargetId = '99999999-9999-4999-8999-999999999999';
    vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [SUMMARY], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'approval').mockResolvedValue({
      approval: {
        ...DETAIL,
        target: {
          kind: 'task', id: taskTargetId, digest: 'e'.repeat(64),
        },
        specId: null,
      },
    });
    const user = userEvent.setup();
    renderApprovals();

    await user.click(await screen.findByText(APPROVAL_ID.slice(0, 8)));

    expect(await screen.findByRole('button', {
      name: `Open task: ${taskTargetId}`,
    })).toBeInTheDocument();
    const detail = document.getElementById(`approval-detail-${APPROVAL_ID}`);
    expect(detail).not.toBeNull();
    // Declared absence, not a silent omission: the detail states the
    // spec binding is none for this non-spec target.
    expect(detail?.textContent).toMatch(/Spec\s*—/);
    // BC-VI-009 focus behavior is unchanged for the null case: fresh
    // open focuses the region and Escape returns focus to the row.
    await waitFor(() => expect(document.activeElement).toBe(detail));
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(document.getElementById(`approval-detail-${APPROVAL_ID}`)).toBeNull());
    const row = screen.getByText(APPROVAL_ID.slice(0, 8)).closest('tr');
    await waitFor(() => expect(document.activeElement).toBe(row));
  });

  it('never claims a copy the clipboard denied (BC-VI-022)', async () => {
    vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [SUMMARY], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'approval').mockResolvedValue({ approval: DETAIL });
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    const user = userEvent.setup();
    renderApprovals();

    await user.click(await screen.findByText(APPROVAL_ID.slice(0, 8)));
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText }, configurable: true,
    });
    await user.click(await screen.findByRole('button', { name: 'Copy Command' }));

    expect(writeText).toHaveBeenCalledWith(
      `scopegrain approval show ${APPROVAL_ID}`,
    );
    expect(screen.getByRole('button', { name: 'Copy Command' }))
      .toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Copied/ })).toBeNull();
  });

  it('shows the real answers count and renders history answers in the detail', async () => {
    vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [SUMMARY], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'approval').mockResolvedValue({ approval: DETAIL });
    const user = userEvent.setup();
    renderApprovals();

    // List count comes from the answered history entries, not a zero.
    expect((await screen.findAllByText('2')).length).toBeGreaterThan(0);

    await user.click(screen.getByText(APPROVAL_ID.slice(0, 8)));

    expect((await screen.findAllByText('owner-ana')).length).toBe(2);
    expect(screen.getByText('approved')).toBeInTheDocument();
    expect(screen.getByText('custom')).toBeInTheDocument();
    expect(screen.getByText('looks good')).toBeInTheDocument();
    expect(screen.getByText('needs more detail')).toBeInTheDocument();
    expect(screen.queryByText('No answers recorded.'))
      .not.toBeInTheDocument();
  });

  it('shows the empty state when history has only the created event', async () => {
    const pendingSummary: ApprovalSummary = {
      ...SUMMARY,
      status: 'pending', revision: 0, answers: 0, answersCount: 0,
    };
    const pendingDetail: ApprovalRecord = {
      ...DETAIL,
      status: 'pending', revision: 0, answersCount: 0, answers: [],
      history: [DETAIL.history[0]],
    };
    vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [pendingSummary], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'approval').mockResolvedValue({ approval: pendingDetail });
    const user = userEvent.setup();
    renderApprovals();

    expect((await screen.findAllByText('0')).length).toBeGreaterThan(0);

    await user.click(screen.getByText(APPROVAL_ID.slice(0, 8)));

    expect(await screen.findByText('No answers recorded.'))
      .toBeInTheDocument();
  });

  it('falls back to the API-derived answers when history is empty (338)', async () => {
    const fallbackDetail: ApprovalRecord = {
      ...DETAIL,
      history: [],
      answers: [
        {
          at: '2026-01-02T00:00:00.000Z', event: 'answered', revision: 1,
          status: 'approved', actor: 'fallback-ana', answer: 'approve',
          comment: 'fallback comment',
        },
      ],
    };
    vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [SUMMARY], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'approval').mockResolvedValue({ approval: fallbackDetail });
    const user = userEvent.setup();
    renderApprovals();

    await user.click(await screen.findByText(APPROVAL_ID.slice(0, 8)));

    // An empty/absent history must not discard answers the API did
    // return in its derived `answers` array.
    expect(await screen.findByText('fallback-ana')).toBeInTheDocument();
    expect(screen.getByText('fallback comment')).toBeInTheDocument();
    expect(screen.queryByText('No answers recorded.'))
      .not.toBeInTheDocument();
  });

  it('prefers history answers over the derived answers array (338)', async () => {
    const precedenceDetail: ApprovalRecord = {
      ...DETAIL,
      history: [
        DETAIL.history[0],
        {
          at: '2026-01-02T00:00:00.000Z', event: 'answered', revision: 1,
          status: 'approved', actor: 'history-ana', answer: 'approve',
          comment: 'history comment',
        },
      ],
      answers: [
        {
          at: '2026-01-02T00:00:00.000Z', event: 'answered', revision: 1,
          status: 'approved', actor: 'derived-ana', answer: 'approve',
          comment: 'derived comment',
        },
      ],
    };
    vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [SUMMARY], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'approval').mockResolvedValue({ approval: precedenceDetail });
    const user = userEvent.setup();
    renderApprovals();

    await user.click(await screen.findByText(APPROVAL_ID.slice(0, 8)));

    expect(await screen.findByText('history-ana')).toBeInTheDocument();
    expect(screen.getByText('history comment')).toBeInTheDocument();
    expect(screen.queryByText('derived-ana')).not.toBeInTheDocument();
    expect(screen.queryByText('derived comment')).not.toBeInTheDocument();
  });

  it('shows the empty state plus the malformed note when only malformed approvals exist', async () => {
    vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [], malformed: [MALFORMED], truncated: false,
    });
    renderApprovals();

    expect(await screen.findByText('No approvals recorded.'))
      .toBeInTheDocument();
    expect(screen.getByText(/1 malformed entries/)).toBeInTheDocument();
    expect(screen.getByText('broken-approval.json: MALFORMED_NAME filename is not a valid id'))
      .toBeInTheDocument();
  });

  it('shows malformed alongside valid approvals without the empty state', async () => {
    vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [SUMMARY], malformed: [MALFORMED], truncated: false,
    });
    renderApprovals();

    expect((await screen.findAllByText('2')).length).toBeGreaterThan(0);
    expect(screen.getByText(/1 malformed entries/)).toBeInTheDocument();
    expect(screen.getByText('broken-approval.json: MALFORMED_NAME filename is not a valid id'))
      .toBeInTheDocument();
    expect(screen.queryByText('No approvals recorded.'))
      .not.toBeInTheDocument();
  });

  it('shows aggregate decision telemetry and checkpoint confidence honestly', async () => {
    const telemetry = {
      schemaVersion: 1,
      source: 'decisions/approvals',
      privacy: {
        aggregateOnly: true, identitiesIncluded: false,
        commentsIncluded: false, targetsIncluded: false,
      },
      coverage: { total: 2, malformed: 0, truncated: false },
      volume: {
        total: 2,
        byStatus: { approved: 1, pending: 1 },
        byTarget: { 'artifact:spec': 1, task: 1 },
        answers: 2,
        reAnswers: 1,
      },
      latencyMs: {
        firstResponseSample: 2,
        firstResponseP50: 1500,
        firstResponseP95: 5000,
        firstResponseMax: 5000,
        pendingSample: 1,
        pendingP50: 2500,
        pendingP95: 2500,
        pendingMax: 2500,
      },
      fatigue: {
        scope: 'aggregate-workload-only',
        pendingBacklog: 1,
        reAnswers: 1,
        reAnswerRatio: 0.5,
        observedWindow: {
          from: '2026-01-01T00:00:00.000Z',
          to: '2026-01-02T00:00:00.000Z',
          spanMs: 86400000,
          spanDays: 1,
        },
        approvalsPerDay: 2,
        decisionsPerDay: 2,
        peakDayDecisions: { date: '2026-01-02', decisions: 2 },
        interpretation: 'Aggregate workload only.',
      },
      bounds: { sourceScan: 'bounded-store-listing', note: 'No surveillance.' },
    };
    vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [SUMMARY], malformed: [], truncated: false,
      telemetry,
    });
    vi.spyOn(api, 'approval').mockResolvedValue({ approval: DETAIL });
    const user = userEvent.setup();
    renderApprovals();

    expect(await screen.findByText('Decision telemetry')).toBeInTheDocument();
    expect(screen.getByText(
      'Local, aggregate only: no actors, comments or per-person history.',
    )).toBeInTheDocument();
    expect(screen.getByText('1500 ms')).toBeInTheDocument();
    expect(screen.getByText('5000 ms')).toBeInTheDocument();
    expect(screen.getByText('2500 ms')).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument();
    expect(screen.getByText('2026-01-02 (2)')).toBeInTheDocument();

    await user.click(screen.getByText(APPROVAL_ID.slice(0, 8)));
    expect(await screen.findByText('Decision checkpoint'))
      .toBeInTheDocument();
    expect(screen.getByText(/Not declared in the approval record/))
      .toBeInTheDocument();
    expect(screen.getByText(
      /owner-ana \(declared actor, not authenticated\)/,
    )).toBeInTheDocument();
  });

  it('accumulates the next page on Load more without duplicates', async () => {
    const second: ApprovalSummary = { ...SUMMARY, id: 'b'.repeat(64) };
    const third: ApprovalSummary = { ...SUMMARY, id: 'c'.repeat(64) };
    vi.spyOn(api, 'approvals').mockImplementation(async (_limit, offset) =>
      (offset === 0
        ? { approvals: [SUMMARY, second], malformed: [], truncated: true }
        : { approvals: [third], malformed: [], truncated: false }));
    const user = userEvent.setup();
    renderApprovals();

    expect(await screen.findByText(APPROVAL_ID.slice(0, 8)))
      .toBeInTheDocument();
    expect(screen.getByText('b'.repeat(8))).toBeInTheDocument();
    expect(screen.queryByText('c'.repeat(8))).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Load more (2)' }));

    expect(await screen.findByText('c'.repeat(8))).toBeInTheDocument();
    expect(screen.getAllByText(APPROVAL_ID.slice(0, 8))).toHaveLength(1);
    expect(screen.getAllByText('b'.repeat(8))).toHaveLength(1);
    expect(screen.getAllByText('c'.repeat(8))).toHaveLength(1);
    expect(
      screen.queryByRole('button', { name: /Load more/ }),
    ).not.toBeInTheDocument();
  });
});
