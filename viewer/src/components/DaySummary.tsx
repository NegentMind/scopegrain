import type { ReactNode } from 'react';
import {
  ArrowUpRight,
  Ban,
  Handshake,
  HeartPulse,
  ListTodo,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  api,
  type PlanList,
  type WorkspaceSummary,
} from '@/lib/api';
import { fmtRel, pct } from '@/lib/format';
import { navigate } from '@/lib/hashRoute';
import { useLocale, useT } from '@/lib/i18n';
import { toneClasses } from '@/lib/tones';
import { useApi, type ApiState } from '@/lib/useApi';
import { StateBadge } from '@/components/StatusBits';

// Resumen del día (slice 1): cada cifra sale de un endpoint que la app ya
// consumía — totales por estado de /api/workspace, preparación bloqueada
// de /api/plans, pendientes de /api/approvals (acotados: '+' cuando la
// página viene truncada), salud de /api/metrics y actividad reciente de
// /api/memory?log=activity. Ningún conteo se deriva de una página parcial
// sin declarar el borde ('+' o el detalle acotado).

export const TERMINAL_STATES = new Set(['CLOSE', 'ABANDON']);

interface WidgetProps {
  title: string;
  view: string;
  icon: ReactNode;
  loading?: boolean;
  error?: { message: string } | null;
  onRetry?: () => void;
  children: ReactNode;
}

function WidgetCard({
  title,
  view,
  icon,
  loading = false,
  error = null,
  onRetry,
  children,
}: WidgetProps) {
  const t = useT();
  const openLabel = t('workspace.openDomain').replace('{domain}', title);
  return (
    <Card size="sm" className="h-full">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground" aria-hidden>
            {icon}
          </span>
          {title}
        </CardTitle>
        <CardAction>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={openLabel}
            title={openLabel}
            onClick={() => navigate(view)}
          >
            <ArrowUpRight aria-hidden />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="space-y-2" role="status" aria-label={t('common.loading')}>
            <Skeleton className="h-8 w-16" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        ) : error ? (
          <div className="space-y-2" role="alert">
            <p className="break-words text-xs text-destructive">{error.message}</p>
            {onRetry ? (
              <Button type="button" variant="outline" size="xs" onClick={onRetry}>
                {t('common.retry')}
              </Button>
            ) : null}
          </div>
        ) : (
          children
        )}
      </CardContent>
    </Card>
  );
}

function BigValue({ children }: { children: ReactNode }) {
  return (
    <div className="text-3xl font-semibold tracking-tight tabular-nums">
      {children}
    </div>
  );
}

function OpenTasksWidget({ summary }: { summary: WorkspaceSummary }) {
  const t = useT();
  const byState = Object.entries(summary.counts.tasksByState).sort(
    (a, b) => b[1] - a[1],
  );
  const openByState = byState.filter(
    ([state]) => !TERMINAL_STATES.has(state),
  );
  const open = openByState.reduce((sum, [, count]) => sum + count, 0);
  return (
    <WidgetCard
      title={t('summary.openTasks')}
      view="tasks"
      icon={<ListTodo className="size-4" />}
    >
      <BigValue>{open}</BigValue>
      <p className="mt-1 text-xs text-muted-foreground">{t('summary.openNote')}</p>
      {summary.counts.tasks > open ? (
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {t('summary.openVsTotal')
            .replace('{total}', String(summary.counts.tasks))
            .replace('{open}', String(open))}
        </p>
      ) : null}
      {openByState.length > 0 ? (
        <p className="mt-2 text-xs font-medium text-muted-foreground">
          {t(openByState.length > 4 ? 'summary.byStateTop' : 'summary.byState')}
        </p>
      ) : null}
      <div className="mt-1 flex flex-wrap gap-1.5">
        {openByState.slice(0, 4).map(([state, count]) => (
          <span key={state} className="inline-flex items-center gap-1">
            <StateBadge state={state} />
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              ×{count}
            </span>
          </span>
        ))}
      </div>
      {summary.counts.malformedTasks > 0 ? (
        <Badge variant="outline" className={toneClasses('err').badge}>
          {summary.counts.malformedTasks} {t('workspace.malformed')}
        </Badge>
      ) : null}
    </WidgetCard>
  );
}

function BlockedWidget({
  summary,
  plansQuery,
}: {
  summary: WorkspaceSummary;
  plansQuery: ApiState<PlanList>;
}) {
  const t = useT();
  const plans = plansQuery.data?.plans ?? [];
  const blockedInPlans = plans.reduce(
    (sum, plan) =>
      sum + (plan.readiness?.filter((r) => r.status === 'blocked').length ?? 0),
    0,
  );
  const stalled = summary.counts.tasksByState.STALL ?? 0;
  return (
    <WidgetCard
      title={t('summary.blocked')}
      view="plans"
      icon={<Ban className="size-4" />}
      loading={plansQuery.loading}
      error={plansQuery.error}
      onRetry={plansQuery.reload}
    >
      <BigValue>{blockedInPlans + stalled}</BigValue>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        {blockedInPlans} {t('summary.blockedPlans')} · {stalled}{' '}
        {t('summary.stalled')}
      </p>
    </WidgetCard>
  );
}

function ApprovalsWidget() {
  const t = useT();
  const query = useApi(() => api.approvals(), [], 'approvals');
  const bounded =
    query.data?.truncated === true || query.data?.scanTruncated === true;
  const pending =
    query.data?.approvals.filter((a) => a.status === 'pending').length ?? 0;
  return (
    <WidgetCard
      title={t('summary.awaitingApproval')}
      view="approvals"
      icon={<Handshake className="size-4" />}
      loading={query.loading}
      error={query.error}
      onRetry={query.reload}
    >
      <BigValue>
        {pending}
        {bounded ? '+' : ''}
      </BigValue>
      <p className="mt-1 text-xs text-muted-foreground">
        {pending}
        {bounded ? '+' : ''} {t('summary.pendingApprovals')}
      </p>
      {pending > 0 || bounded ? (
        <Badge variant="outline" className={toneClasses('warn').badge}>
          {t('appr.pending')}
        </Badge>
      ) : null}
    </WidgetCard>
  );
}

function HealthWidget() {
  const t = useT();
  const query = useApi(() => api.metrics(), [], 'metrics');
  const metrics = query.data;
  const passPct = metrics
    ? pct(metrics.verification.checksPassed, metrics.verification.checksTotal)
    : null;
  const empty = (metrics?.verification.checksTotal ?? 0) === 0;
  return (
    <WidgetCard
      title={t('summary.health')}
      view="metrics"
      icon={<HeartPulse className="size-4" />}
      loading={query.loading}
      error={query.error}
      onRetry={query.reload}
    >
      <BigValue>{passPct === null ? '—' : `${passPct.toFixed(1)}%`}</BigValue>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        {empty
          ? t('summary.healthEmpty')
          : `${metrics?.verification.checksPassed}/${metrics?.verification.checksTotal} ${t('summary.verification')}`}
      </p>
    </WidgetCard>
  );
}

function entryText(entry: Record<string, unknown>): string {
  for (const key of ['action', 'text', 'topic', 'title', 'summary'] as const) {
    const value = entry[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return '';
}

function RecentActivityCard() {
  const t = useT();
  const locale = useLocale();
  const query = useApi(() => api.memory('activity', 5), [], 'summary-activity');
  const entries = [...(query.data?.entries ?? [])].reverse().slice(0, 3);
  return (
    <Card size="sm">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">{t('summary.recentActivity')}</CardTitle>
      </CardHeader>
      <CardContent>
        {query.loading ? (
          <div className="space-y-2" role="status" aria-label={t('common.loading')}>
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : query.error ? (
          <div className="space-y-2" role="alert">
            <p className="break-words text-xs text-destructive">
              {query.error.message}
            </p>
            <Button type="button" variant="outline" size="xs" onClick={query.reload}>
              {t('common.retry')}
            </Button>
          </div>
        ) : entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('summary.noActivity')}</p>
        ) : (
          <ul className="divide-y">
            {entries.map((entry, i) => {
              const at = typeof entry.at === 'string' ? entry.at : null;
              const text = entryText(entry);
              return (
                <li key={i} className="flex items-baseline gap-3 py-2 text-sm">
                  {at ? (
                    <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                      {fmtRel(at, locale)}
                    </span>
                  ) : null}
                  <span className="min-w-0 truncate">{text || t('common.none')}</span>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function DaySummary({
  summary,
  plansQuery,
}: {
  summary: WorkspaceSummary;
  plansQuery: ApiState<PlanList>;
}) {
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <OpenTasksWidget summary={summary} />
        <BlockedWidget summary={summary} plansQuery={plansQuery} />
        <ApprovalsWidget />
        <HealthWidget />
      </div>
      <RecentActivityCard />
    </div>
  );
}
