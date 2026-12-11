import { Badge } from '@/components/ui/badge';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import type {
  PlanAggregateRisk,
  PlanBudget,
  PlanCloseContract,
  PlanDirectionFields,
  PlanStandingAuthorization,
  PlanWaveCounts,
  PlanWaveReadiness,
} from '@/lib/api';
import { useT } from '@/lib/i18n';
import { toneClasses, type Tone } from '@/lib/tones';
import { cn } from '@/lib/utils';

function isOwnerDecisionPending(member: PlanDirectionFields): boolean {
  return member.blocking?.class === 'owner-decision'
    && member.blocking.status === 'pending';
}

// Visibility is deliberately narrower than presence for `original` origins:
// that is the default provenance, while residual work and decision annotations
// are operational/audit signals. Null/absent legacy fields render exactly as before.
export function hasVisiblePlanMemberDirection(
  member: PlanDirectionFields | null | undefined,
): boolean {
  if (!member) return false;
  return Boolean(
    member.wave
      || member.lane
      || member.origin?.kind === 'residual'
      || member.blocking?.class === 'owner-decision',
  );
}

export function planDirectionCounts(
  members: readonly (PlanDirectionFields | null | undefined)[],
) {
  const waves = new Set<string>();
  const lanes = new Set<string>();
  let residual = 0;
  let ownerDecision = 0;
  for (const member of members) {
    if (!member) continue;
    if (member.wave) waves.add(member.wave);
    if (member.lane) lanes.add(member.lane);
    if (member.origin?.kind === 'residual') residual += 1;
    if (isOwnerDecisionPending(member)) ownerDecision += 1;
  }
  return { waves: waves.size, lanes: lanes.size, residual, ownerDecision };
}

// Count-only summary safe for nested contexts such as plan row buttons: no
// interactive tooltips here. Detailed causes/reasons live on member rows.
export function PlanDirectionOverviewBadges({
  members,
  className,
}: {
  members: readonly (PlanDirectionFields | null | undefined)[];
  className?: string;
}) {
  const t = useT();
  const counts = planDirectionCounts(members);
  if (counts.waves + counts.lanes + counts.residual + counts.ownerDecision === 0) {
    return null;
  }
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-1.5', className)}>
      {counts.waves > 0 ? (
        <Badge variant="outline" className="font-mono text-2xs">
          {t('plans.direction.waves')} ×{counts.waves}
        </Badge>
      ) : null}
      {counts.lanes > 0 ? (
        <Badge variant="outline" className="font-mono text-2xs">
          {t('plans.direction.lanes')} ×{counts.lanes}
        </Badge>
      ) : null}
      {counts.residual > 0 ? (
        <Badge
          variant="outline"
          className={cn('font-mono text-2xs', toneClasses('info').badge)}
        >
          {t('plans.direction.residual')} ×{counts.residual}
        </Badge>
      ) : null}
      {counts.ownerDecision > 0 ? (
        <Badge
          variant="outline"
          className={cn('font-mono text-2xs', toneClasses('warn').badge)}
        >
          {t('plans.direction.ownerDecision')} ×{counts.ownerDecision}
        </Badge>
      ) : null}
    </span>
  );
}

export function PlanMemberDirectionBadges({
  member,
  className,
}: {
  member: PlanDirectionFields | null | undefined;
  className?: string;
}) {
  const t = useT();
  if (!hasVisiblePlanMemberDirection(member)) return null;
  const residual = member?.origin?.kind === 'residual' ? member.origin : null;
  const blocking = member?.blocking?.class === 'owner-decision'
    ? member.blocking
    : null;
  const residualDetail = residual
    ? `${t('plans.direction.cause')}: ${residual.cause} · `
      + `${t('plans.direction.discoveredAt')}: ${residual.discoveredAt}`
    : '';
  const ownerDetail = blocking
    ? [
      blocking.reason,
      blocking.since
        ? `${t('plans.direction.since')}: ${blocking.since}` : null,
      blocking.decisionRef
        ? `${t('plans.direction.decisionRef')}: ${blocking.decisionRef}` : null,
      blocking.resolution
        ? `${t('plans.direction.resolution')}: ${blocking.resolution}` : null,
    ].filter((part): part is string => part !== null).join(' · ')
    : '';
  const ownerLabel = blocking?.status === 'resolved'
    ? t('plans.direction.ownerDecisionResolved')
    : t('plans.direction.ownerDecisionPending');

  return (
    <span className={cn('inline-flex flex-wrap items-center gap-1.5', className)}>
      {member?.wave ? (
        <Badge
          variant="outline"
          title={`${t('plans.direction.wave')} ${member.wave}`}
          className="max-w-40 font-mono text-2xs"
        >
          {t('plans.direction.wave')} {member.wave}
        </Badge>
      ) : null}
      {member?.lane ? (
        <Badge
          variant="outline"
          title={`${t('plans.direction.lane')} ${member.lane}`}
          className="max-w-40 font-mono text-2xs"
        >
          {t('plans.direction.lane')} {member.lane}
        </Badge>
      ) : null}
      {residual ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              tabIndex={-1}
              className="cursor-help rounded-full"
            >
              <span className="sr-only">{residualDetail}</span>
              <Badge
                variant="outline"
                className={cn('font-mono text-2xs', toneClasses('info').badge)}
              >
                {t('plans.direction.residual')}
              </Badge>
            </span>
          </TooltipTrigger>
          <TooltipContent>
            <span className="block max-w-64 whitespace-normal">{residualDetail}</span>
          </TooltipContent>
        </Tooltip>
      ) : null}
      {blocking ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              tabIndex={-1}
              className="cursor-help rounded-full"
            >
              <span className="sr-only">{ownerDetail}</span>
              <Badge
                variant="outline"
                className={cn(
                  'font-mono text-2xs',
                  toneClasses(blocking.status === 'pending' ? 'warn' : 'neutral').badge,
                )}
              >
                {ownerLabel}
              </Badge>
            </span>
          </TooltipTrigger>
          <TooltipContent>
            <span className="block max-w-64 whitespace-normal">{ownerDetail}</span>
          </TooltipContent>
        </Tooltip>
      ) : null}
    </span>
  );
}

function countBadge(
  key: string,
  label: string,
  value: number,
  tone: Tone,
) {
  return (
    <Badge
      key={key}
      variant="outline"
      className={cn('font-mono text-2xs tabular-nums', toneClasses(tone).badge)}
    >
      {label} ×{value}
    </Badge>
  );
}

// Declared cohorts are coordination metadata, not the dependency-derived DAG
// schedule. This panel intentionally summarizes counts only; member identity
// remains in the existing member table and derived-wave section.
export function PlanWaveReadinessPanel({
  readiness,
}: {
  readiness: PlanWaveReadiness | null | undefined;
}) {
  const t = useT();
  if (!readiness) return null;
  const rows: (PlanWaveReadiness['waves'][number]
    | PlanWaveReadiness['unassigned'])[] = [...readiness.waves];
  if (readiness.unassigned.counts.total > 0) rows.push(readiness.unassigned);

  return (
    <section className="space-y-2 rounded-md border bg-muted/30 p-3 text-xs">
      <div>
        <p className="font-medium text-foreground">{t('plans.direction.declaredWaves')}</p>
        <p className="mt-0.5 text-muted-foreground">
          {t('plans.direction.declaredWavesDesc')}
        </p>
      </div>
      <div className="space-y-2">
        {rows.map((row) => {
          const laneCount = row.lanes.filter((lane) => lane.lane !== null).length;
          const counts: [keyof PlanWaveCounts, string, Tone][] = [
            ['total', t('plans.direction.total'), 'neutral'],
            ['ready', t('plans.readiness.ready'), 'ok'],
            ['blocked', t('plans.readiness.blocked'), 'warn'],
            ['active', t('plans.readiness.active'), 'info'],
            ['closed', t('plans.readiness.closed'), 'neutral'],
            ['residual', t('plans.direction.residual'), 'info'],
            ['ownerDecision', t('plans.direction.ownerDecision'), 'warn'],
          ];
          if (row.counts.triaged > 0) {
            counts.push(['triaged', t('plans.readiness.triaged'), 'neutral']);
          }
          return (
            <div
              key={row.wave ?? 'unassigned'}
              className="space-y-1.5 rounded-md border bg-background/70 px-2.5 py-2"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary" className="font-mono">
                  {row.wave ?? t('plans.direction.unassignedWave')}
                </Badge>
                {laneCount > 0 ? (
                  <span className="font-mono text-muted-foreground">
                    {t('plans.direction.lanes')} ×{laneCount}
                  </span>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {counts.map(([key, label, tone]) =>
                  countBadge(key, label, row.counts[key], tone))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

const RISK_TONE: Record<PlanAggregateRisk['level'], Tone> = {
  low: 'ok',
  medium: 'warn',
  high: 'err',
};

const BUDGET_LIMIT_KEYS = [
  'maxIterations',
  'maxRecordedOperations',
  'maxSubAgentDispatches',
  'maxConsecutiveFails',
  'maxDurationMinutes',
] as const;

function closeMode(
  t: (key: string) => string,
  kind: 'verification' | 'review' | 'outcome',
  value: string,
): string {
  const key = `plans.close.${kind}.${value}`;
  const translated = t(key);
  return translated === key ? value : translated;
}

function budgetEntries(budget: PlanBudget | null | undefined) {
  if (!budget) return [];
  const entries: { key: string; value: number | null }[] = [];
  if (typeof budget.turns === 'number') {
    entries.push({ key: 'turns', value: budget.turns });
  }
  for (const key of BUDGET_LIMIT_KEYS) {
    if (Object.hasOwn(budget, key)) entries.push({ key, value: budget[key] ?? null });
  }
  return entries;
}

function hasBudget(budget: PlanBudget | null | undefined): boolean {
  return budgetEntries(budget).length > 0 || Boolean(budget?.notes);
}

export function PlanGovernancePanel({
  aggregateRisk,
  closeContract,
  standingAuthorizations,
  budget,
}: {
  aggregateRisk?: PlanAggregateRisk | null;
  closeContract?: PlanCloseContract | null;
  standingAuthorizations?: PlanStandingAuthorization[] | null;
  budget?: PlanBudget | null;
}) {
  const t = useT();
  const authCount = standingAuthorizations?.length ?? 0;
  const showBudget = hasBudget(budget);
  if (!aggregateRisk && !closeContract && authCount === 0 && !showBudget) {
    return null;
  }
  const riskKey = aggregateRisk ? `plans.risk.${aggregateRisk.level}` : '';
  const riskLabel = aggregateRisk
    ? (t(riskKey) === riskKey ? aggregateRisk.level : t(riskKey))
    : '';
  const assessed = aggregateRisk
    ? [aggregateRisk.assessedAt, aggregateRisk.assessedBy]
      .filter((part): part is string => Boolean(part))
      .join(' · ')
    : '';
  const limits = budgetEntries(budget);

  return (
    <section className="space-y-3 rounded-md border bg-muted/30 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium text-foreground">{t('plans.governance.title')}</p>
        {authCount > 0 ? (
          <Badge variant="outline" className="font-mono tabular-nums">
            {authCount} {t('plans.governance.standingAuthorizations')}
          </Badge>
        ) : null}
      </div>
      <p className="text-muted-foreground">{t('plans.governance.declarative')}</p>

      {authCount > 0 ? (
        <ul className="space-y-1">
          {(standingAuthorizations ?? []).map((auth) => (
            <li
              key={auth.id}
              className="rounded-md border bg-background/70 px-2.5 py-1.5"
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-medium text-foreground">{auth.actor}</span>
                <span className="font-mono text-2xs text-muted-foreground">
                  {auth.scope}
                </span>
                <span className="font-mono text-2xs text-muted-foreground" title={auth.issuedAt}>
                  {auth.issuedAt}
                </span>
                {auth.expiresAt ? (
                  <span className="font-mono text-2xs text-muted-foreground" title={auth.expiresAt}>
                    → {auth.expiresAt}
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 break-all font-mono text-2xs text-muted-foreground">
                {auth.reference}
                {auth.approvalId ? ` · ${auth.approvalId}` : ''}
              </p>
              {auth.note ? (
                <p className="mt-0.5 text-muted-foreground">{auth.note}</p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {aggregateRisk ? (
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground">
              {t('plans.governance.aggregateRisk')}
            </span>
            <Badge
              variant="outline"
              className={toneClasses(RISK_TONE[aggregateRisk.level] ?? 'neutral').badge}
            >
              {riskLabel}
            </Badge>
          </div>
          <p className="leading-relaxed text-muted-foreground">
            {aggregateRisk.rationale}
          </p>
          {assessed ? (
            <p className="font-mono text-2xs text-muted-foreground">
              {t('plans.governance.assessed')}: {assessed}
            </p>
          ) : null}
        </div>
      ) : null}

      {closeContract ? (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-muted-foreground">
              {t('plans.governance.closeContract')}
            </span>
            {closeContract.verification ? (
              <Badge variant="secondary" className="font-mono text-2xs">
                {t('plans.governance.verification')}: {closeMode(t, 'verification', closeContract.verification)}
              </Badge>
            ) : null}
            {closeContract.review ? (
              <Badge variant="secondary" className="font-mono text-2xs">
                {t('plans.governance.review')}: {closeMode(t, 'review', closeContract.review)}
              </Badge>
            ) : null}
            {closeContract.outcome ? (
              <Badge variant="secondary" className="font-mono text-2xs">
                {t('plans.governance.outcome')}: {closeMode(t, 'outcome', closeContract.outcome)}
              </Badge>
            ) : null}
            {closeContract.requirements && closeContract.requirements.length > 0 ? (
              <Badge variant="outline" className="font-mono text-2xs tabular-nums">
                {closeContract.requirements.length} {t('plans.governance.requirements')}
              </Badge>
            ) : null}
          </div>
          {closeContract.requirements && closeContract.requirements.length > 0 ? (
            <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
              {closeContract.requirements.map((requirement, index) => (
                <li key={`${requirement}:${index}`}>{requirement}</li>
              ))}
            </ul>
          ) : null}
          {closeContract.notes ? (
            <p className="text-muted-foreground">{closeContract.notes}</p>
          ) : null}
        </div>
      ) : null}

      {showBudget ? (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-muted-foreground">{t('plans.governance.budget')}</span>
            {limits.map((entry) => (
              <Badge key={entry.key} variant="outline" className="font-mono text-2xs">
                {entry.key}: {entry.value ?? t('plans.governance.disabled')}
              </Badge>
            ))}
          </div>
          {budget?.notes ? (
            <p className="text-muted-foreground">{budget.notes}</p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
