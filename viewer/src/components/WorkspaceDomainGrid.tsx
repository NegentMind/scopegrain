import type { ReactNode } from 'react';
import {
  ArrowUpRight,
  BookMarked,
  Brain,
  Camera,
  FileText,
  Flag,
  Gauge,
  Handshake,
  ListChecks,
  ListTodo,
  MonitorCog,
  Newspaper,
  ScrollText,
  Share2,
  Timer,
  Workflow,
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
  type JournalOperationList,
  type CaptureList,
  type MemoryLogName,
  type PlanList,
  type WorkspaceSummary,
} from '@/lib/api';
import { fmtRel, pct } from '@/lib/format';
import { navigate } from '@/lib/hashRoute';
import { useLocale, useT, useTEnum } from '@/lib/i18n';
import { planDisplayStatus, toneClasses } from '@/lib/tones';
import { useApi, type ApiState } from '@/lib/useApi';
import { useInView } from '@/lib/useInView';
import {
  JournalStateBadge,
  OwnershipBadge,
  StateBadge,
} from '@/components/StatusBits';

function boundedCount(length: number, truncated?: boolean): string {
  return `${length}${truncated ? '+' : ''}`;
}

// 405 P1: a count/"latest" may only claim completeness when neither the
// page window (truncated) nor the directory scan itself (scanTruncated)
// cut records off. Keying off truncated alone lies when the scan cap
// hid records beyond the reachable pages.
function isBounded(
  data: { truncated?: boolean; scanTruncated?: boolean } | null | undefined,
): boolean {
  return data?.truncated === true || data?.scanTruncated === true;
}

function latestBy<T>(
  items: readonly T[],
  at: (item: T) => string | null | undefined,
): T | null {
  let best: T | null = null;
  let bestTime = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    const raw = at(item);
    if (!raw) continue;
    const time = Date.parse(raw);
    if (Number.isNaN(time) || time < bestTime) continue;
    best = item;
    bestTime = time;
  }
  return best;
}

function errorText(error: { code?: string; message: string }): string {
  return error.code ? `${error.code}: ${error.message}` : error.message;
}

function errorCode(error: Error): string | undefined {
  return 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;
}

function DomainCard({
  title,
  view,
  icon,
  loading = false,
  error = null,
  onRetry,
  children,
}: {
  title: string;
  view: string;
  icon: ReactNode;
  loading?: boolean;
  error?: { code?: string; message: string; status?: number } | null;
  onRetry?: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const openLabel = t('workspace.openDomain').replace('{domain}', title);
  return (
    <Card size="sm" className="h-full">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground" aria-hidden>{icon}</span>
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
            <Skeleton className="h-7 w-20" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-5 w-2/3" />
          </div>
        ) : error ? (
          <div
            role="alert"
            className="space-y-2 rounded-md border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive"
          >
            <p className="break-words">{errorText(error)}</p>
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

function Metric({
  value,
  label,
  detail,
  children,
}: {
  value: ReactNode;
  label?: ReactNode;
  detail?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div>
        <div className="text-2xl font-semibold tracking-tight tabular-nums">
          {value}
        </div>
        {label ? (
          <div className="mt-0.5 text-xs text-muted-foreground">{label}</div>
        ) : null}
      </div>
      {detail ? (
        <div className="text-xs leading-relaxed text-muted-foreground">{detail}</div>
      ) : null}
      {children ? (
        <div className="flex flex-wrap items-center gap-1.5">{children}</div>
      ) : null}
    </div>
  );
}

function MalformedBadge({
  count,
  tone = 'warn',
}: {
  count: number;
  tone?: 'warn' | 'err';
}) {
  const t = useT();
  if (count <= 0) return null;
  return (
    <Badge variant="outline" className={toneClasses(tone).badge}>
      {count} {t('workspace.malformed')}
    </Badge>
  );
}

// 872: defer a domain card's own queries until the card scrolls into view.
// Cards whose data comes from the workspace summary (Tasks/Plans/Artifacts)
// stay eager; every card that fires its own GETs mounts only when visible,
// so opening Dominios no longer launches the full ~22-request fan-out.
function LazyDomain({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const t = useT();
  const { ref, visible } = useInView<HTMLDivElement>();
  return (
    <div ref={ref} className="h-full">
      {visible ? children : (
        <Card size="sm" className="h-full" aria-busy="true">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              {title}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div
              className="space-y-2"
              role="status"
              aria-label={t('common.loading')}
            >
              <Skeleton className="h-7 w-20" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-5 w-2/3" />
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function DomainGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
        {title}
      </h3>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {children}
      </div>
    </section>
  );
}

function TasksDomainCard({ summary }: { summary: WorkspaceSummary }) {
  const t = useT();
  const counts = summary.counts;
  const states = Object.entries(counts.tasksByState)
    .sort((a, b) => b[1] - a[1]);
  return (
    <DomainCard
      title={t('nav.tasks')}
      view="tasks"
      icon={<ListTodo className="size-4" />}
    >
      <Metric
        value={counts.tasks}
        detail={counts.tasks === 0 ? t('tasks.empty') : undefined}
      >
        {states.slice(0, 3).map(([state, count]) => (
          <span key={state} className="inline-flex items-center gap-1">
            <StateBadge state={state} />
            <span className="font-mono text-xs text-muted-foreground">×{count}</span>
          </span>
        ))}
        <MalformedBadge count={counts.malformedTasks} tone="err" />
      </Metric>
    </DomainCard>
  );
}

function PlansDomainCard({
  summary,
  query,
}: {
  summary: WorkspaceSummary;
  query: ApiState<PlanList>;
}) {
  const t = useT();
  const te = useTEnum();
  const plans = query.data?.plans ?? [];
  const statusCounts = new Map<string, number>();
  for (const plan of plans) {
    // Aggregate by the same display status the cards show (545):
    // derivedStatus first, legacy status only as fallback.
    const displayStatus = planDisplayStatus(plan);
    statusCounts.set(displayStatus, (statusCounts.get(displayStatus) ?? 0) + 1);
  }
  return (
    <DomainCard
      title={t('nav.plans')}
      view="plans"
      icon={<Workflow className="size-4" />}
      loading={query.loading}
      error={query.error}
      onRetry={query.reload}
    >
      <Metric
        value={summary.counts.plans}
        detail={plans.length === 0 ? t('plans.empty') : undefined}
      >
        {[...statusCounts.entries()].slice(0, 3).map(([status, count]) => (
          <Badge key={status} variant="secondary" className="font-mono text-xs">
            {count} {te('plans.statuses', status)}
          </Badge>
        ))}
        <MalformedBadge count={query.data?.malformed.length ?? 0} tone="err" />
      </Metric>
    </DomainCard>
  );
}

// Mirror of the core isGoalOpen predicate (worklog.mjs): legacy open plus
// the non-terminal V2 lifecycle; achieved/dropped/abandoned are terminal.
const GOAL_OPEN_STATUSES = new Set([
  'open', 'proposed', 'active', 'at-risk', 'verifying', 'stalled',
]);

function GoalsDomainCard() {
  const t = useT();
  const query = useApi(() => api.goals(), [], 'goals');
  const goals = query.data?.goals ?? [];
  const open = goals.filter((goal) => GOAL_OPEN_STATUSES.has(goal.status)).length;
  return (
    <DomainCard
      title={t('nav.goals')}
      view="goals"
      icon={<Flag className="size-4" />}
      loading={query.loading}
      error={query.error}
      onRetry={query.reload}
    >
      <Metric
        value={goals.length}
        detail={query.data?.truncated
          ? t('goals.windowTruncated')
          : goals.length === 0 ? t('goals.empty') : undefined}
      >
        {goals.length > 0 ? (
          <Badge variant="outline" className={toneClasses('info').badge}>
            {open} {t('goals.statuses.open')}
          </Badge>
        ) : null}
        <MalformedBadge count={query.data?.malformed.length ?? 0} />
      </Metric>
    </DomainCard>
  );
}

function StateDomainCard() {
  const t = useT();
  const active = useApi(() => api.activeTask(), [], 'active-task');
  const constitution = useApi(() => api.constitution(), [], 'constitution');
  const checklists = useApi(() => api.checklists(), [], 'checklists');
  const loading = active.loading || constitution.loading || checklists.loading;
  const firstError = active.error ?? constitution.error ?? checklists.error;
  const task = active.data?.task ?? null;
  const checklistCount = checklists.data?.checklists.length ?? 0;
  const malformedChecklists = checklists.data?.malformed.length ?? 0;
  const hasAny = task !== null
    || Boolean(constitution.data?.constitution)
    || checklistCount > 0
    || malformedChecklists > 0;

  return (
    <DomainCard
      title={t('nav.state')}
      view="state"
      icon={<ListChecks className="size-4" />}
      loading={loading}
    >
      <Metric
        value={task ? <StateBadge state={task.state} /> : t('common.none')}
        label={task
          ? task.title
          : active.error
            ? t('common.requestFailed')
            : t('active.none')}
        detail={hasAny ? undefined : t('workspace.stateEmpty')}
      >
        {constitution.data?.constitution ? (
          <Badge variant="secondary" className="font-mono text-xs">
            {t('const.title')} v{constitution.data.constitution.version}
          </Badge>
        ) : null}
        <Badge variant="outline" className="font-mono text-xs">
          {boundedCount(
            checklistCount,
            checklists.data?.truncated === true
              || checklists.data?.scanTruncated === true,
          )}{' '}
          {t('checklists.title')}
        </Badge>
        <MalformedBadge count={malformedChecklists} />
        {firstError ? (
          <Badge variant="outline" className={toneClasses('err').badge}>
            {errorCode(firstError) ?? t('common.requestFailed')}
          </Badge>
        ) : null}
      </Metric>
    </DomainCard>
  );
}

function SessionsDomainCard() {
  const t = useT();
  const locale = useLocale();
  const query = useApi(() => api.sessions(), [], 'sessions');
  const sessions = query.data?.sessions ?? [];
  const latest = isBounded(query.data)
    ? null
    : latestBy(sessions, (session) => session.updatedAt);
  return (
    <DomainCard
      title={t('nav.sessions')}
      view="sessions"
      icon={<Timer className="size-4" />}
      loading={query.loading}
      error={query.error}
      onRetry={query.reload}
    >
      <Metric
        value={boundedCount(sessions.length, isBounded(query.data))}
        detail={sessions.length === 0 ? t('sessions.empty') : undefined}
      >
        {latest ? (
          <>
            <Badge variant="secondary" className="font-mono tabular-nums">
              {latest.used}/{latest.limit}
              <span className="sr-only"> {t('sessions.used')}</span>
            </Badge>
            <Badge variant="outline" className="font-mono text-xs">
              {fmtRel(latest.updatedAt, locale)}
            </Badge>
          </>
        ) : null}
        <MalformedBadge count={query.data?.malformed.length ?? 0} />
      </Metric>
    </DomainCard>
  );
}

function ApprovalsDomainCard() {
  const t = useT();
  const te = useTEnum();
  const locale = useLocale();
  const query = useApi(() => api.approvals(), [], 'approvals');
  const approvals = query.data?.approvals ?? [];
  const pending = approvals.filter((approval) => approval.status === 'pending').length;
  const latest = isBounded(query.data)
    ? null
    : latestBy(approvals, (approval) => approval.updatedAt);
  return (
    <DomainCard
      title={t('nav.approvals')}
      view="approvals"
      icon={<Handshake className="size-4" />}
      loading={query.loading}
      error={query.error}
      onRetry={query.reload}
    >
      <Metric
        value={boundedCount(approvals.length, isBounded(query.data))}
        detail={approvals.length === 0 ? t('approvals.empty') : undefined}
      >
        {approvals.length > 0 ? (
          <>
            <Badge
              variant="outline"
              className={toneClasses(pending > 0 ? 'warn' : 'ok').badge}
            >
              {pending}{isBounded(query.data) ? '+' : ''} {te('appr', 'pending')}
            </Badge>
            {latest ? (
              <Badge variant="secondary" className="font-mono text-xs">
                {te('appr', latest.status)} · {fmtRel(latest.updatedAt, locale)}
              </Badge>
            ) : null}
          </>
        ) : null}
        <MalformedBadge count={query.data?.malformed.length ?? 0} />
      </Metric>
    </DomainCard>
  );
}

function JournalDomainCard({ summary }: { summary: WorkspaceSummary }) {
  const t = useT();
  const locale = useLocale();
  const enrolled = summary.workspace !== null;
  const query = useApi<JournalOperationList | null>(
    () => (enrolled ? api.journalOperations() : Promise.resolve(null)),
    [enrolled],
    enrolled ? 'journal-ops' : 'workspace-journal:false',
  );
  const operations = query.data?.operations ?? [];
  const latest = isBounded(query.data)
    ? null
    : latestBy(operations, (operation) => operation.createdAt);
  const count = summary.counts.journalOperations
    ?? boundedCount(operations.length, isBounded(query.data));
  return (
    <DomainCard
      title={t('nav.journal')}
      view="journal"
      icon={<ScrollText className="size-4" />}
      loading={query.loading}
      error={query.error}
      onRetry={query.reload}
    >
      <Metric
        value={enrolled ? count : t('common.none')}
        detail={!enrolled
          ? t('workspace.notEnrolledShort')
          : operations.length === 0
            ? t('journal.empty')
            : undefined}
      >
        {latest ? (
          <>
            <JournalStateBadge state={latest.state} />
            <Badge variant="secondary" className="font-mono text-xs">
              {fmtRel(latest.createdAt, locale)}
            </Badge>
          </>
        ) : null}
        <MalformedBadge count={query.data?.malformed.length ?? 0} />
      </Metric>
    </DomainCard>
  );
}

// No malformed badge here by design: the workspace summary carries only
// per-kind counts (no malformed source); corrupt artifact entries are
// surfaced in ArtifactsView, which lists the full malformed[] payload.
function ArtifactsDomainCard({ summary }: { summary: WorkspaceSummary }) {
  const t = useT();
  const te = useTEnum();
  const entries = Object.entries(summary.counts.artifacts)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0));
  const total = entries.reduce(
    (sum, [, count]) => sum + (typeof count === 'number' ? count : 0),
    0,
  );
  const partial = entries.some(([, count]) => count === null);
  return (
    <DomainCard
      title={t('nav.artifacts')}
      view="artifacts"
      icon={<FileText className="size-4" />}
    >
      <Metric
        value={`${total}${partial ? '+' : ''}`}
        detail={total === 0 && !partial ? t('artifacts.empty') : undefined}
      >
        {entries.slice(0, 4).map(([kind, count]) => (
          <Badge key={kind} variant="secondary" className="font-mono text-xs">
            {count ?? '?'} {te('akind', kind)}
          </Badge>
        ))}
        {partial ? (
          <Badge variant="outline" className={toneClasses('warn').badge}>
            {t('workspace.countPartial')}
          </Badge>
        ) : null}
      </Metric>
    </DomainCard>
  );
}

function CapturesDomainCard({ summary }: { summary: WorkspaceSummary }) {
  const t = useT();
  const locale = useLocale();
  const enrolled = summary.workspace !== null;
  const query = useApi<CaptureList | null>(
    () => (enrolled ? api.captures() : Promise.resolve(null)),
    [enrolled],
    enrolled ? 'captures' : 'workspace-captures:false',
  );
  const captures = query.data?.captures ?? [];
  const latest = isBounded(query.data)
    ? null
    : latestBy(captures, (capture) => capture.record?.capturedAt);
  const count = summary.counts.captures
    ?? boundedCount(captures.length, isBounded(query.data));
  return (
    <DomainCard
      title={t('nav.captures')}
      view="captures"
      icon={<Camera className="size-4" />}
      loading={query.loading}
      error={query.error}
      onRetry={query.reload}
    >
      <Metric
        value={enrolled ? count : t('common.none')}
        detail={!enrolled
          ? t('workspace.notEnrolledShort')
          : captures.length === 0
            ? t('captures.empty')
            : undefined}
      >
        {latest ? (
          <>
            <OwnershipBadge status={latest.status} />
            <Badge variant="secondary" className="font-mono text-xs">
              {fmtRel(latest.record?.capturedAt ?? '', locale)}
            </Badge>
          </>
        ) : null}
        <MalformedBadge count={query.data?.malformed.length ?? 0} />
      </Metric>
    </DomainCard>
  );
}

const MEMORY_LOGS: MemoryLogName[] = [
  'lessons', 'outcomes', 'progress', 'activity', 'goals',
];

interface MemoryOverviewEntry {
  log: MemoryLogName;
  entry: Record<string, unknown> | null;
  malformed: number;
  error: string | null;
}

async function loadMemoryOverview(): Promise<{ logs: MemoryOverviewEntry[] }> {
  const logs = await Promise.all(MEMORY_LOGS.map(async (log) => {
    try {
      const result = await api.memory(log, 1);
      return {
        log,
        entry: result.entries.at(-1) ?? null,
        malformed: result.malformed.length,
        error: null,
      } satisfies MemoryOverviewEntry;
    } catch (error) {
      return {
        log,
        entry: null,
        malformed: 0,
        error: error instanceof Error ? error.message : String(error),
      } satisfies MemoryOverviewEntry;
    }
  }));
  return { logs };
}

function memoryAt(entry: Record<string, unknown>): string | null {
  return typeof entry.at === 'string' ? entry.at : null;
}

function MemoryDomainCard() {
  const t = useT();
  const locale = useLocale();
  const query = useApi(loadMemoryOverview, [], 'workspace-memory-overview');
  const logs = query.data?.logs ?? [];
  const withEntries = logs.filter((item) => item.entry !== null);
  const latest = latestBy(withEntries, (item) =>
    item.entry ? memoryAt(item.entry) : null);
  const failures = logs.filter((item) => item.error !== null).length;
  const malformed = logs.reduce((sum, item) => sum + item.malformed, 0);
  const latestAt = latest?.entry ? memoryAt(latest.entry) : null;

  return (
    <DomainCard
      title={t('nav.memory')}
      view="memory"
      icon={<Brain className="size-4" />}
      loading={query.loading}
      error={query.error}
      onRetry={query.reload}
    >
      <Metric
        value={`${withEntries.length}/${MEMORY_LOGS.length}`}
        label={t('workspace.memoryLogsWithData')}
        detail={withEntries.length === 0 ? t('memory.empty') : undefined}
      >
        {latest && latestAt ? (
          <Badge variant="secondary" className="font-mono text-xs">
            {latest.log} · {fmtRel(latestAt, locale)}
          </Badge>
        ) : null}
        {failures > 0 ? (
          <Badge variant="outline" className={toneClasses('err').badge}>
            {failures} {t('workspace.unavailableLogs')}
          </Badge>
        ) : null}
        <MalformedBadge count={malformed} />
      </Metric>
    </DomainCard>
  );
}

function ReportsDomainCard() {
  const t = useT();
  const query = useApi(() => api.reports(), [], 'reports');
  const reports = query.data?.reports ?? [];
  return (
    <DomainCard
      title={t('nav.reports')}
      view="reports"
      icon={<Newspaper className="size-4" />}
      loading={query.loading}
      error={query.error}
      onRetry={query.reload}
    >
      <Metric
        value={boundedCount(reports.length, isBounded(query.data))}
        detail={reports.length === 0 ? t('reports.empty') : undefined}
      >
        {reports[0] && !isBounded(query.data) ? (
          <Badge variant="secondary" className="max-w-full truncate font-mono text-xs">
            {reports[0]}
          </Badge>
        ) : null}
        <MalformedBadge count={query.data?.malformed.length ?? 0} />
      </Metric>
    </DomainCard>
  );
}

function GraphDomainCard() {
  const t = useT();
  const query = useApi(() => api.graphFiles(1, 0), [], 'workspace-graph-overview');
  const graph = query.data;
  const malformedTail = graph
    ? graph.worklogTail.progress.malformed + graph.worklogTail.activity.malformed
    : 0;
  const malformedGraph = malformedTail + (graph?.malformed?.length ?? 0);
  return (
    <DomainCard
      title={t('nav.graph')}
      view="graph"
      icon={<Share2 className="size-4" />}
      loading={query.loading}
      error={query.error}
      onRetry={query.reload}
    >
      <Metric
        value={graph?.tasksTotal ?? 0}
        label={t('workspace.graphTasks')}
        detail={graph?.tasksTotal === 0 ? t('graph.empty') : undefined}
      >
        {graph ? (
          <>
            <Badge
              variant="outline"
              className={toneClasses(graph.index.present ? 'ok' : 'warn').badge}
            >
              {graph.index.present ? t('graph.indexedNoMeta') : t('graph.notIndexed')}
            </Badge>
            <Badge variant="secondary" className="font-mono text-xs">
              {graph.plans.length} {t('workspace.plansCount')}
            </Badge>
            <MalformedBadge count={malformedGraph} />
          </>
        ) : null}
      </Metric>
    </DomainCard>
  );
}

function MetricsDomainCard() {
  const t = useT();
  const query = useApi(() => api.metrics(), [], 'metrics');
  const metrics = query.data;
  const passPct = metrics
    ? pct(metrics.verification.checksPassed, metrics.verification.checksTotal)
    : null;
  const empty = (metrics?.tasks.total ?? 0) === 0
    && (metrics?.verification.checksTotal ?? 0) === 0;
  return (
    <DomainCard
      title={t('nav.metrics')}
      view="metrics"
      icon={<Gauge className="size-4" />}
      loading={query.loading}
      error={query.error}
      onRetry={query.reload}
    >
      <Metric
        value={passPct === null ? t('common.none') : `${passPct.toFixed(1)}%`}
        label={t('metrics.passRate')}
        detail={empty ? t('workspace.metricsEmpty') : undefined}
      >
        {metrics && !empty ? (
          <>
            <Badge variant="secondary" className="font-mono tabular-nums">
              {metrics.verification.checksPassed}/{metrics.verification.checksTotal} {t('tasks.checks')}
            </Badge>
            <Badge variant="outline" className="font-mono tabular-nums">
              {metrics.tasks.total} {t('workspace.tasks')}
            </Badge>
          </>
        ) : null}
        <MalformedBadge count={metrics?.malformed?.length ?? 0} tone="err" />
      </Metric>
    </DomainCard>
  );
}

function CatalogDomainCard() {
  const t = useT();
  const query = useApi(() => api.catalog(), [], 'catalog');
  const counts = query.data?.catalog.counts ?? {};
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  return (
    <DomainCard
      title={t('nav.catalog')}
      view="catalog"
      icon={<BookMarked className="size-4" />}
      loading={query.loading}
      error={query.error}
      onRetry={query.reload}
    >
      <Metric
        value={total}
        detail={total === 0 ? t('catalog.empty') : undefined}
      >
        {entries.slice(0, 3).map(([kind, count]) => {
          const key = `catalog.kind.${kind}`;
          const label = t(key);
          return (
            <Badge key={kind} variant="secondary" className="font-mono text-xs">
              {count} {label === key ? kind : label}
            </Badge>
          );
        })}
      </Metric>
    </DomainCard>
  );
}

function SystemDomainCard({ summary }: { summary: WorkspaceSummary }) {
  const t = useT();
  const vantadb = useApi(() => api.vantadb(), [], 'vantadb');
  const verify = useApi(() => api.verify(), [], 'verify');
  const workflow = useApi(() => api.workflow(), [], 'workflow');
  const loading = vantadb.loading || verify.loading || workflow.loading;
  const firstError = vantadb.error ?? verify.error ?? workflow.error;
  const commands = verify.data?.commands ?? [];
  const approved = commands.filter((command) => command.approved).length;
  // 366 (5): VerifyResponse.malformed is typed in api.ts — no cast.
  const verifyMalformedCount = verify.data?.malformed?.length ?? 0;
  const backend = vantadb.data?.vantadb;
  const transitions = workflow.data?.workflow.transitions ?? null;
  const openTasks = transitions === null
    ? null
    : Object.entries(transitions)
      .filter(([, targets]) => targets.length > 0)
      .reduce(
        (sum, [state]) => sum + (summary.counts.tasksByState[state] ?? 0),
        0,
      );

  return (
    <DomainCard
      title={t('nav.system')}
      view="system"
      icon={<MonitorCog className="size-4" />}
      loading={loading}
    >
      <Metric
        value={verify.error || commands.length === 0
          ? t('common.none')
          : `${approved}/${commands.length}`}
        label={t('workspace.approvedCommands')}
        detail={commands.length === 0 && !firstError
          ? t('system.verifyEmpty')
          : undefined}
      >
        <Badge
          variant="outline"
          className={toneClasses(backend?.configured ? 'ok' : 'neutral').badge}
        >
          {backend?.configured ? 'VantaDB' : t('system.vantadbOff')}
        </Badge>
        <Badge variant="secondary" className="font-mono tabular-nums">
          {openTasks ?? t('common.none')} {t('workspace.openTasks')}
        </Badge>
        {verify.data?.truncated ? (
          <Badge variant="outline" className={toneClasses('warn').badge}>
            {t('workspace.truncatedWindow')}
          </Badge>
        ) : null}
        <MalformedBadge count={verifyMalformedCount} />
        {firstError ? (
          <Badge variant="outline" className={toneClasses('err').badge}>
            {errorCode(firstError) ?? t('common.requestFailed')}
          </Badge>
        ) : null}
      </Metric>
    </DomainCard>
  );
}

// Compact domain overview. Every card is a navigable shortcut, never a
// replacement for its full view; empty domains stay visible explicitly.
export function WorkspaceDomainGrid({
  summary,
  plansQuery,
}: {
  summary: WorkspaceSummary;
  plansQuery: ApiState<PlanList>;
}) {
  const t = useT();
  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-sm font-semibold tracking-tight">
          {t('workspace.overviewTitle')}
        </h3>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {t('workspace.overviewDesc')}
        </p>
      </div>
      <DomainGroup title={t('nav.section.work')}>
        <TasksDomainCard summary={summary} />
        <PlansDomainCard summary={summary} query={plansQuery} />
        <LazyDomain title={t('nav.goals')}><GoalsDomainCard /></LazyDomain>
        <LazyDomain title={t('nav.state')}><StateDomainCard /></LazyDomain>
        <LazyDomain title={t('nav.sessions')}><SessionsDomainCard /></LazyDomain>
        <LazyDomain title={t('nav.approvals')}><ApprovalsDomainCard /></LazyDomain>
      </DomainGroup>
      <DomainGroup title={t('nav.section.log')}>
        <LazyDomain title={t('nav.journal')}>
          <JournalDomainCard summary={summary} />
        </LazyDomain>
        <ArtifactsDomainCard summary={summary} />
        <LazyDomain title={t('nav.captures')}>
          <CapturesDomainCard summary={summary} />
        </LazyDomain>
        <LazyDomain title={t('nav.memory')}><MemoryDomainCard /></LazyDomain>
        <LazyDomain title={t('nav.reports')}><ReportsDomainCard /></LazyDomain>
      </DomainGroup>
      <DomainGroup title={t('nav.section.system')}>
        <LazyDomain title={t('nav.graph')}><GraphDomainCard /></LazyDomain>
        <LazyDomain title={t('nav.metrics')}><MetricsDomainCard /></LazyDomain>
        <LazyDomain title={t('nav.catalog')}><CatalogDomainCard /></LazyDomain>
        <LazyDomain title={t('nav.system')}>
          <SystemDomainCard summary={summary} />
        </LazyDomain>
      </DomainGroup>
    </div>
  );
}
