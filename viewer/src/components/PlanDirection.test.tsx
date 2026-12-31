import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { PlanWaveReadiness } from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import {
  PlanDirectionOverviewBadges,
  PlanGovernancePanel,
  PlanMemberDirectionBadges,
  PlanWaveReadinessPanel,
} from './PlanDirection';

const DIRECTION_MEMBER = {
  wave: 'W16',
  lane: 'backend',
  origin: {
    kind: 'residual' as const,
    cause: 'corrupt legacy index discovered during execution',
    discoveredAt: '2026-11-26',
  },
  blocking: {
    class: 'owner-decision' as const,
    reason: 'Gate D design decision required',
    since: '2026-11-26',
    decisionRef: 'decision-gate-d',
    status: 'pending' as const,
    resolution: null,
  },
};

function renderDirection(ui: ReactElement) {
  return render(<TooltipProvider>{ui}</TooltipProvider>);
}

describe('PlanMemberDirectionBadges', () => {
  beforeEach(() => setLocale('en', { persist: false }));

  it('renders wave, lane, residual and pending owner-decision badges', () => {
    renderDirection(<PlanMemberDirectionBadges member={DIRECTION_MEMBER} />);

    expect(screen.getByText('wave W16')).toBeInTheDocument();
    expect(screen.getByText('lane backend')).toBeInTheDocument();
    // Badges are non-interactive spans (BC-VI-014); the full residual /
    // owner-decision detail is visible text in the member row (509-4),
    // not sr-only + hover-only tooltip.
    expect(screen.getByText('residual')).toBeInTheDocument();
    expect(screen.getAllByText(/corrupt legacy index discovered/).length)
      .toBeGreaterThan(0);
    expect(screen.getByText('owner decision pending')).toBeInTheDocument();
    expect(screen.getAllByText(/Gate D design decision required/).length)
      .toBeGreaterThan(0);
  });

  // 509 (4): residual cause/discoveredAt and owner-decision detail
  // (reason/since/decisionRef) must be visible text in the member row —
  // reachable by sighted keyboard users without hover, not sr-only +
  // tooltip-only with a tabIndex={-1} trigger.
  it('shows residual and owner-decision detail visibly in the member row (509)', () => {
    renderDirection(<PlanMemberDirectionBadges member={DIRECTION_MEMBER} />);

    const residual = screen.getByText(
      /cause: corrupt legacy index discovered during execution/,
    );
    expect(residual.closest('.sr-only')).toBeNull();
    expect(screen.getByText(/discovered: 2026-11-26/)).toBeInTheDocument();
    const owner = screen.getByText(/decision ref: decision-gate-d/);
    expect(owner.closest('.sr-only')).toBeNull();
    expect(screen.getByText(/resolution|since: 2026-11-26/)).toBeInTheDocument();
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    // 509 (6): long-token badges reflow instead of clipping at 320px.
    expect(screen.getByText('wave W16').className).toContain('break-all');
    expect(screen.getByText('wave W16').className).toContain('h-auto');
  });

  it('keeps resolved owner decisions auditable without the pending treatment', () => {
    renderDirection(
      <PlanMemberDirectionBadges
        member={{
          blocking: {
            class: 'owner-decision',
            reason: 'Choose migration order',
            since: '2026-11-26',
            decisionRef: 'decision-order',
            status: 'resolved',
            resolution: 'owner chose option B',
          },
        }}
      />,
    );

    expect(screen.getByText('owner decision resolved')).toBeInTheDocument();
    expect(screen.getAllByText(/Choose migration order/).length)
      .toBeGreaterThan(0);
    expect(screen.queryByText('owner decision pending')).not.toBeInTheDocument();
  });

  it('renders nothing for legacy or default provenance metadata', () => {
    const { container } = renderDirection(
      <PlanMemberDirectionBadges
        member={{ wave: null, lane: null, origin: { kind: 'original' }, blocking: null }}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});

describe('PlanDirectionOverviewBadges', () => {
  beforeEach(() => setLocale('en', { persist: false }));

  it('summarizes declared direction without interactive chrome', () => {
    renderDirection(
      <PlanDirectionOverviewBadges
        members={[
          DIRECTION_MEMBER,
          { wave: 'W17', lane: 'docs', origin: null, blocking: null },
        ]}
      />,
    );

    expect(screen.getByText('waves ×2')).toBeInTheDocument();
    expect(screen.getByText('lanes ×2')).toBeInTheDocument();
    expect(screen.getByText('residual ×1')).toBeInTheDocument();
    expect(screen.getByText('owner decision ×1')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

const WAVE_READINESS: PlanWaveReadiness = {
  semantics: 'declared-cohorts-complement-derived-dag-waves',
  ordering: ['W15', 'W16'],
  waves: [
    {
      wave: 'W15',
      counts: {
        total: 1, ready: 1, blocked: 0, active: 0, closed: 0, abandoned: 0,
        triaged: 0, residual: 0, ownerDecision: 0,
      },
      lanes: [{
        lane: 'backend', laneMode: 'serial-within-lane', tasks: ['base'],
        counts: {
          total: 1, ready: 1, blocked: 0, active: 0, closed: 0, abandoned: 0,
          triaged: 0, residual: 0, ownerDecision: 0,
        },
      }],
      tasks: [{
        key: 'base', id: 'task-base', state: 'PLAN', status: 'ready',
        blockedBy: [], wave: 'W15', lane: 'backend',
        origin: { kind: 'original' }, blocking: null,
        triage: null, triageReason: null,
      }],
    },
    {
      wave: 'W16',
      counts: {
        total: 2, ready: 0, blocked: 1, active: 1, closed: 0, abandoned: 0,
        triaged: 0, residual: 1, ownerDecision: 1,
      },
      lanes: [{
        lane: 'backend', laneMode: 'serial-within-lane', tasks: ['residual'],
        counts: {
          total: 1, ready: 0, blocked: 1, active: 0, closed: 0, abandoned: 0,
          triaged: 0, residual: 1, ownerDecision: 1,
        },
      }],
      tasks: [],
    },
  ],
  unassigned: {
    wave: null,
    counts: {
      total: 1, ready: 1, blocked: 0, active: 0, closed: 0, abandoned: 0,
      triaged: 0, residual: 0, ownerDecision: 0,
    },
    lanes: [],
    tasks: [],
  },
  counts: {
    total: 4, ready: 2, blocked: 1, active: 1, closed: 0, abandoned: 0,
    triaged: 0, residual: 1, ownerDecision: 1,
  },
};

describe('PlanWaveReadinessPanel', () => {
  beforeEach(() => setLocale('en', { persist: false }));

  it('renders per-wave operational counts and the unassigned cohort', () => {
    renderDirection(<PlanWaveReadinessPanel readiness={WAVE_READINESS} />);

    expect(screen.getByText('Declared wave readiness')).toBeInTheDocument();
    const w16 = screen.getByText('W16').closest('div')?.parentElement;
    expect(w16).not.toBeNull();
    const row = within(w16 as HTMLElement);
    expect(row.getByText('total ×2')).toBeInTheDocument();
    expect(row.getByText('ready ×0')).toBeInTheDocument();
    expect(row.getByText('blocked ×1')).toBeInTheDocument();
    expect(row.getByText('active ×1')).toBeInTheDocument();
    expect(row.getByText('closed ×0')).toBeInTheDocument();
    expect(row.getByText('residual ×1')).toBeInTheDocument();
    expect(row.getByText('owner decision ×1')).toBeInTheDocument();
    expect(screen.getByText('unassigned')).toBeInTheDocument();
  });

  it('renders nothing when declared readiness is absent', () => {
    const { container } = renderDirection(<PlanWaveReadinessPanel readiness={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('PlanGovernancePanel', () => {
  beforeEach(() => setLocale('en', { persist: false }));

  it('renders aggregate risk, close contract, authorizations and budget', () => {
    renderDirection(
      <PlanGovernancePanel
        aggregateRisk={{
          level: 'high',
          rationale: 'interacting migration and rollback risks compound',
          assessedAt: '2026-11-26',
          assessedBy: 'owner',
        }}
        closeContract={{
          appliesTo: 'all-members',
          verification: 'required',
          review: 'owner-waiver-allowed',
          outcome: 'required',
          requirements: ['verification evidence linked', 'rollback note recorded'],
          notes: 'same close bar for every member',
        }}
        standingAuthorizations={[{
          id: 'auth-main', actor: 'owner', reference: 'owner session',
          approvalId: null, scope: 'plan', issuedAt: '2026-11-26',
          expiresAt: null, note: null,
        }]}
        budget={{ turns: null, notes: 'bounded release', maxIterations: 4 }}
      />,
    );

    expect(screen.getByText('Plan governance')).toBeInTheDocument();
    expect(screen.getByText('high')).toBeInTheDocument();
    expect(screen.getByText(/interacting migration/)).toBeInTheDocument();
    expect(screen.getByText(/verification: required/)).toBeInTheDocument();
    expect(screen.getByText(/review: owner waiver allowed/)).toBeInTheDocument();
    expect(screen.getByText('2 requirements')).toBeInTheDocument();
    expect(screen.getByText('verification evidence linked')).toBeInTheDocument();
    expect(screen.getByText('1 standing authorizations')).toBeInTheDocument();
    expect(screen.getByText('Max iterations: 4')).toBeInTheDocument();
    expect(screen.getByText('bounded release')).toBeInTheDocument();
  });

  it('renders nothing when governance metadata is absent or empty', () => {
    const { container } = renderDirection(
      <PlanGovernancePanel
        aggregateRisk={null}
        closeContract={null}
        standingAuthorizations={null}
        budget={{ turns: null, notes: null }}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
