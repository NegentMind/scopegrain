import { ChevronDown } from 'lucide-react';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import type { PlanList, PlanSummary } from '@/lib/api';
import type { ApiState } from '@/lib/useApi';
import { useT, useTEnum } from '@/lib/i18n';
import {
  EmptyBox,
  ErrorBox,
  ListSkeleton,
  StateBadge,
} from '@/components/StatusBits';
import {
  PLAN_DISPLAY_TONE, planDisplayStatus, toneClasses, type Tone,
} from '@/lib/tones';
import { RefreshDot } from '@/components/ViewSection';
import { MalformedNote, malformedDetail } from '@/components/MalformedNote';
import {
  hasVisiblePlanMemberDirection,
  PlanDirectionOverviewBadges,
  PlanMemberDirectionBadges,
} from '@/components/PlanDirection';
import { cn } from '@/lib/utils';

// Plan status tones live in lib/tones (PLAN_DISPLAY_TONE): the display
// status is derivedStatus with the legacy status only as fallback (545).
const READINESS_TONE: Record<string, Tone> = {
  ready: 'ok',
  blocked: 'warn',
  active: 'info',
  closed: 'neutral',
  triaged: 'neutral',
};

function readinessCounts(plan: PlanSummary) {
  const counts: Record<string, number> = {};
  for (const item of plan.readiness ?? []) {
    counts[item.status] = (counts[item.status] ?? 0) + 1;
  }
  return counts;
}

function PlanStatusBadges({ plan }: { plan: PlanSummary }) {
  const t = useT();
  const te = useTEnum();
  const readiness = readinessCounts(plan);
  const displayStatus = planDisplayStatus(plan);
  return (
    <>
      <Badge
        variant="outline"
        className={cn('font-mono', toneClasses(PLAN_DISPLAY_TONE[displayStatus]).badge)}
      >
        {te('plans.statuses', displayStatus)}
      </Badge>
      <Badge variant="secondary" className="font-mono tabular-nums">
        {plan.done}/{plan.total} {t('plans.tasks')}
      </Badge>
      {plan.progress !== null ? (
        <Badge variant="secondary" className="font-mono tabular-nums">
          {plan.progress}%
        </Badge>
      ) : null}
      {(['active', 'ready', 'blocked', 'triaged'] as const).map((status) =>
        readiness[status] ? (
          <Badge
            key={status}
            variant="outline"
            className={cn(
              'font-mono tabular-nums',
              toneClasses(READINESS_TONE[status]).badge,
            )}
          >
            {readiness[status]} {te('plans', status)}
          </Badge>
        ) : null,
      )}
      <PlanDirectionOverviewBadges members={plan.readiness ?? []} />
    </>
  );
}

function PlanTaskTable({ plan }: { plan: PlanSummary }) {
  const t = useT();
  const te = useTEnum();
  const readinessByKey = new Map(
    (plan.readiness ?? []).map((item) => [item.key, item]),
  );

  if (plan.tasks.length === 0) {
    return (
      <EmptyBox hint={t('plans.noMemberTasksHint')}>
        {t('plans.noMemberTasks')}
      </EmptyBox>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-28">{t('common.key')}</TableHead>
          <TableHead>{t('common.title')}</TableHead>
          <TableHead className="w-32">{t('common.state')}</TableHead>
          <TableHead className="hidden w-44 md:table-cell">
            {t('tasks.dependsOn')}
          </TableHead>
          <TableHead className="w-36">{t('plans.readiness')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {plan.tasks.map((task) => {
          const readiness = readinessByKey.get(task.key);
          return (
            <TableRow key={task.key}>
              <TableCell className="font-mono text-xs">{task.key}</TableCell>
              <TableCell>
                {task.title ? (
                  <span className="font-medium">{task.title}</span>
                ) : (
                  <span className="text-muted-foreground">{t('common.none')}</span>
                )}
                {task.error ? (
                  <span className="ml-2 font-mono text-xs text-destructive">
                    {task.error.code}
                  </span>
                ) : null}
                {hasVisiblePlanMemberDirection(readiness) ? (
                  <div className="mt-1">
                    <PlanMemberDirectionBadges member={readiness} />
                  </div>
                ) : null}
              </TableCell>
              <TableCell>
                {task.state ? (
                  <StateBadge state={task.state} />
                ) : (
                  <span className="text-muted-foreground">{t('common.none')}</span>
                )}
              </TableCell>
              <TableCell className="hidden font-mono text-xs text-muted-foreground md:table-cell">
                {task.dependsOn.length > 0 ? task.dependsOn.join(', ') : t('common.none')}
              </TableCell>
              <TableCell>
                {readiness ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge
                      variant="outline"
                      className={cn(
                        'font-mono text-xs',
                        toneClasses(READINESS_TONE[readiness.status] ?? 'neutral').badge,
                      )}
                    >
                      {te('plans.readiness', readiness.status)}
                    </Badge>
                    {readiness.blockedBy.length > 0 ? (
                      <span className="text-xs text-muted-foreground">
                        {t('plans.blockedBy')} {readiness.blockedBy.join(', ')}
                      </span>
                    ) : null}
                  </div>
                ) : task.triage ? (
                  <Badge variant="outline" className="font-mono text-xs">
                    {task.triage}
                  </Badge>
                ) : (
                  <span className="text-muted-foreground">{t('common.none')}</span>
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

// Workspace plan overview: collapsed rows carry only the operational badges;
// expanding one reveals the member table without leaving the workspace tab.
export function PlansCard({ query }: { query: ApiState<PlanList> }) {
  const t = useT();
  const { data, loading, error, reload, refreshing } = query;

  if (loading) return <ListSkeleton rows={2} label={t('common.loading')} />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const plans = data?.plans ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('workspace.plans')}</CardTitle>
        <CardDescription>{t('plans.workspaceDesc')}</CardDescription>
        <CardAction>
          <RefreshDot active={refreshing} />
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        {plans.length === 0 ? (
          <EmptyBox hint={t('plans.emptyHint')}>{t('plans.empty')}</EmptyBox>
        ) : (
          plans.map((plan) => (
            <Collapsible key={plan.key} className="rounded-lg border bg-card">
              <CollapsibleTrigger className="group flex w-full flex-wrap items-center gap-2 rounded-t-lg px-3 py-2.5 text-left transition-colors hover:bg-muted/60 data-[state=open]:border-b">
                <ChevronDown
                  className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=closed]:-rotate-90"
                  aria-hidden
                />
                <span className="font-mono text-sm font-medium">{plan.key}</span>
                <span className="min-w-32 flex-1 truncate text-sm text-muted-foreground">
                  {plan.title}
                </span>
                <span className="flex flex-wrap items-center gap-1.5">
                  <PlanStatusBadges plan={plan} />
                </span>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="px-3 py-3">
                  {plan.readinessError ? (
                    <p className="mb-3 text-xs text-destructive">
                      {t('plans.readinessUnavailable')} {plan.readinessError.code}
                    </p>
                  ) : null}
                  <PlanTaskTable plan={plan} />
                </div>
              </CollapsibleContent>
            </Collapsible>
          ))
        )}
        <MalformedNote
          count={data?.malformed.length ?? 0}
          details={(data?.malformed ?? []).map(malformedDetail)}
        />
      </CardContent>
    </Card>
  );
}
