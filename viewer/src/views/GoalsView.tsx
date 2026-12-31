import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { api, type GoalStatus } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import {
  EmptyBox,
  ErrorBox,
  ListSkeleton,
} from '@/components/StatusBits';
import { ProgressBar } from '@/components/ProgressBar';
import { TaskLinkRow } from '@/components/TaskLinkRow';
import { consumeGoalRequest } from '@/lib/nav';
import { fmtDateTime, shortHash } from '@/lib/format';
import { MalformedNote, malformedDetail } from '@/components/MalformedNote';
import { toneClasses, type Tone } from '@/lib/tones';

// Deliberate tone per goal status (342): Record<GoalStatus, Tone>
// makes the map exhaustive — a future core status fails typecheck
// until it gets a tone instead of silently taking the ? fallback.
// Legacy tones unchanged; V2 follows house precedents (lib/tones.ts,
// StatusBits): proposed/active join the live info set (rule-proposed
// and plan-active render info), at-risk/verifying/stalled are
// warn (risk, pending outcome, STALL), abandoned is err (ABANDON).
const STATUS_TONE: Record<GoalStatus, Tone> = {
  open: 'info',
  achieved: 'ok',
  dropped: 'neutral',
  proposed: 'info',
  active: 'info',
  'at-risk': 'warn',
  verifying: 'warn',
  stalled: 'warn',
  abandoned: 'err',
};

const PRIORITY_TONE: Record<string, Tone> = {
  p0: 'err',
  p1: 'warn',
  p2: 'info',
  p3: 'neutral',
};

function formatGoalMetric(m: {
  name: string; operator: string; target: number | string;
  current?: number | string | null;
}, t: (key: string) => string): string {
  const base = `${m.name} ${m.operator} ${m.target}`;
  return m.current != null
    ? t('goals.metricCurrent')
      .replace('{base}', base)
      .replace('{current}', String(m.current))
    : base;
}

export function GoalsView() {
  const t = useT();
  const { data, loading, error, reload } = useApi(() => api.goals(), [], 'goals');
  // Deep-link/pasted intent (#/goals/<id> or openGoal from Sessions):
  // highlight the target card and bring it into view (BC-VI-023).
  const [highlightId, setHighlightId] = useState<string | null>(null);
  // Linked tasks start collapsed to 8 per goal (BC-VI-024).
  const [expandedGoals, setExpandedGoals] = useState<Set<string>>(new Set());
  const toggleGoalTasks = (gid: string) => setExpandedGoals((prev) => {
    const next = new Set(prev);
    if (next.has(gid)) next.delete(gid);
    else next.add(gid);
    return next;
  });
  const cardRefs = useRef(new Map<string, HTMLElement>());
  useEffect(() => {
    const requested = consumeGoalRequest();
    if (requested) setHighlightId(requested);
  }, []);
  useEffect(() => {
    if (!highlightId || loading) return;
    cardRefs.current.get(highlightId)?.scrollIntoView?.({ block: 'center' });
  }, [highlightId, loading, data]);

  if (loading) return <ListSkeleton />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const goals = data?.goals ?? [];
  const malformed = data?.malformed ?? [];

  return (
    <div className="space-y-3">
      {data?.truncated ? (
        <p className="text-xs text-muted-foreground">
          {t('goals.windowTruncated')}
        </p>
      ) : null}
      {goals.length === 0 ? (
        <EmptyBox hint={t('goals.emptyHint')}>{t('goals.empty')}</EmptyBox>
      ) : (
        goals.map((g) => {
          const progress = g.progress;
          const pending = g.taskCount - g.tasksDone;
          // Non-terminal statuses mirror isGoalOpen in the core: legacy
          // 'open' plus the V2 lifecycle; unknown never counts as open.
          const GOAL_OPEN = new Set([
            'open', 'proposed', 'active', 'at-risk', 'verifying', 'stalled',
          ]);
          const overdue = g.deadline != null && GOAL_OPEN.has(g.status)
            && Number.isFinite(Date.parse(g.deadline))
            && Date.parse(g.deadline) < Date.now();
          const successMetrics = Array.isArray(g.successMetrics)
            ? g.successMetrics.filter(
              (m) => m !== null && typeof m === 'object'
                && !Array.isArray(m) && typeof m.name === 'string',
            )
            : [];
          const guardrails = Array.isArray(g.guardrails)
            ? g.guardrails.filter(
              (x) => typeof x === 'string'
                || (x !== null && typeof x === 'object' && !Array.isArray(x)
                  && typeof x.name === 'string'),
            )
            : [];
          const linkedPlanKeys = Array.isArray(g.linkedPlanKeys)
            ? [...new Set(g.linkedPlanKeys.filter(
              (k) => typeof k === 'string',
            ))]
            : [];
          const v2Rows: Array<[string, string]> = [];
          if (g.deadline) {
            const shown = g.deadline.includes('T')
              ? fmtDateTime(g.deadline)
              : g.deadline;
            v2Rows.push([
              t('goals.deadline'),
              overdue ? `${shown} (${t('goals.overdue')})` : shown,
            ]);
          }
          if (g.parentGoalId) v2Rows.push([t('goals.parentGoal'), g.parentGoalId]);
          if (g.modality) v2Rows.push([t('goals.modality'), g.modality]);
          if (g.metrics) v2Rows.push([t('goals.metrics'), g.metrics]);
          if (successMetrics.length > 0) {
            v2Rows.push([
              t('goals.successMetrics'),
              successMetrics.map((m) => formatGoalMetric(m, t)).join(' · '),
            ]);
          }
          if (guardrails.length > 0) {
            v2Rows.push([
              t('goals.guardrails'),
              guardrails
                .map((x) => (typeof x === 'string' ? x : formatGoalMetric(x, t)))
                .join(' · '),
            ]);
          }
          if (g.notes) v2Rows.push([t('goals.notes'), g.notes]);
          const hasV2 = v2Rows.length > 0 || linkedPlanKeys.length > 0;
          return (
            <Card
              key={g.id}
              ref={(el: HTMLDivElement | null) => {
                if (el) cardRefs.current.set(g.id, el);
                else cardRefs.current.delete(g.id);
              }}
              className={highlightId === g.id ? 'ring-2 ring-ring' : undefined}
            >
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <CardTitle className="text-base">{g.title}</CardTitle>
                    {g.description ? (
                      <CardDescription className="mt-1 max-w-3xl">
                        {g.description}
                      </CardDescription>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge
                      variant="outline"
                      className={cn(
                        'font-mono',
                        toneClasses(STATUS_TONE[g.status] ?? 'neutral').badge,
                      )}
                    >
                      {t(`goals.statuses.${g.status}`)}
                    </Badge>
                    {g.horizon ? (
                      <Badge variant="secondary" className="font-mono">
                        {t(`goals.horizons.${g.horizon}`)}
                      </Badge>
                    ) : null}
                    {g.priority ? (
                      <Badge
                        variant="outline"
                        className={cn(
                          'font-mono',
                          toneClasses(PRIORITY_TONE[g.priority] ?? 'neutral').badge,
                        )}
                      >
                        {t('goals.priority')}: {g.priority}
                      </Badge>
                    ) : null}
                    <Badge variant="secondary" className="font-mono text-2xs">
                      {shortHash(g.id)}
                    </Badge>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="font-mono text-xs break-all text-muted-foreground">
                  {g.id}
                </p>
                {hasV2 ? (
                  <dl className="space-y-1 text-xs">
                    {v2Rows.map(([k, v]) => (
                      <div key={k}>
                        <dt className="font-mono text-muted-foreground">{k}</dt>
                        <dd className={cn(
                          'whitespace-pre-wrap break-words',
                          k === t('goals.deadline') && overdue && 'text-err',
                          k === t('goals.parentGoal') && 'font-mono break-all',
                        )}>{v}</dd>
                      </div>
                    ))}
                    {linkedPlanKeys.length > 0 ? (
                      <div>
                        <dt className="font-mono text-muted-foreground">
                          {t('goals.linkedPlans')}
                        </dt>
                        <dd className="flex flex-wrap gap-1">
                          {linkedPlanKeys.map((k) => (
                            <Badge key={k} variant="outline" className="font-mono text-2xs">
                              {k}
                            </Badge>
                          ))}
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                ) : null}
                {/* Progress bar + counts */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="tabular-nums text-muted-foreground">
                      {g.taskCount === 0
                        ? t('goals.noTasks')
                        : `${g.tasksDone}/${g.taskCount} ${t('goals.tasksDone')} · ${pending} ${t('goals.tasksPending')}`}
                    </span>
                    {progress !== null ? (
                      <span className="font-mono tabular-nums font-semibold">{progress}%</span>
                    ) : null}
                  </div>
                  <ProgressBar pct={progress} label={g.title} />
                </div>

                {/* Linked tasks: first 8, the rest behind expand (BC-VI-024) */}
                {g.tasks.length > 0 ? (
                  <div className="space-y-1">
                    {(expandedGoals.has(g.id)
                      ? g.tasks
                      : g.tasks.slice(0, 8)).map((tk) => (
                      <TaskLinkRow
                        key={tk.id}
                        id={tk.id}
                        state={tk.state}
                        title={tk.title}
                        meta={
                          <>
                            {tk.disposition ? (
                              <Badge variant="outline" className="font-mono text-2xs">
                                {t(`disp.${tk.disposition.kind}`)}
                              </Badge>
                            ) : null}
                            {tk.priority ? (
                              <Badge variant="secondary" className="font-mono text-2xs">
                                {tk.priority}
                              </Badge>
                            ) : null}
                            {tk.type ? (
                              <Badge variant="outline" className="font-mono text-2xs">
                                {tk.type}
                              </Badge>
                            ) : null}
                            {tk.planKey ? (
                              <Badge variant="outline" className="font-mono text-2xs">
                                {tk.planKey}
                              </Badge>
                            ) : null}
                          </>
                        }
                      />
                    ))}
                    {g.tasks.length > 8 ? (
                      <button
                        type="button"
                        onClick={() => toggleGoalTasks(g.id)}
                        aria-expanded={expandedGoals.has(g.id)}
                        className="text-xs text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        {expandedGoals.has(g.id)
                          ? t('goals.showFewerTasks')
                          : `${t('goals.showAllTasks')} (+${g.tasks.length - 8})`}
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {t('goals.noTasks')}
                  </p>
                )}
              </CardContent>
            </Card>
          );
        })
      )}
      <MalformedNote
        count={malformed.length}
        details={malformed
          .map(malformedDetail)
          }
        className="mt-0"
      />
    </div>
  );
}
