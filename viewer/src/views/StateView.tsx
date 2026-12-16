import { useState } from 'react';
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { MalformedNote, malformedDetail } from '@/components/MalformedNote';
import {
  api,
  type ChecklistItemStatus,
  type ChecklistSummary,
  type ListOrder,
  type MalformedEntry,
} from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { usePagedList } from '@/lib/usePagedList';
import { useT, useTEnum } from '@/lib/i18n';
import { openTask } from '@/lib/nav';
import { Check, Circle, Clock, Minus, X, type LucideIcon } from 'lucide-react';
import { toneClasses, CHECK_TONE } from '@/lib/tones';
import { cn } from '@/lib/utils';
import { TaskLinkRow } from '@/components/TaskLinkRow';
import {
  EmptyBox, ErrorBox, ListSkeleton, SortOrderToggle,
} from '@/components/StatusBits';

// Status is never color alone (BC-VD-003 / WCAG 1.4.1): each checklist
// outcome gets a distinct icon shape plus the status word as sr-only
// text inside the badge (an aria-label on a generic span is not a
// reliable accessible name); the tone map lives in lib/tones
// (pass->ok, fail->err, pending->warn, na->neutral).
const CHECK_ICON: Record<ChecklistItemStatus, LucideIcon> = {
  pass: Check,
  fail: X,
  pending: Clock,
  na: Minus,
};

function CheckStatusIcon({ status }: { status: ChecklistItemStatus }) {
  // Unknown future statuses fall back to Circle (visually distinct from
  // na's Minus); the sr-only raw word still announces them.
  const Icon = CHECK_ICON[status] ?? Circle;
  return <Icon className="size-3 shrink-0" aria-hidden />;
}

export function StateView() {
  const t = useT();
  const te = useTEnum();
  const active = useApi(() => api.activeTask(), [], 'active-task');
  const cons = useApi(() => api.constitution(), [], 'constitution');
  const [order, setOrder] = useState<ListOrder>('desc');
  const list = usePagedList<ChecklistSummary, MalformedEntry>({
    pageSize: 200,
    getKey: (c) => c.id,
    resetKey: order,
    cacheKey: `paged:checklists:${order}`,
    fetchPage: async (limit, offset) => {
      const r = await api.checklists(limit, offset, order);
      return {
        items: r.checklists, malformed: r.malformed, truncated: r.truncated,
        scanTruncated: r.scanTruncated === true,
      };
    },
  });

  const activeData = active.data;
  const constitution = cons.data?.constitution ?? null;
  const checklists = list.items;
  const malformed = list.malformed;

  // Partial degradation (audit P1-01): a failed endpoint must only blank
  // its own card — a 404 on /api/active-task must not hide the
  // constitution or the checklists.
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>{t('active.title')}</CardTitle>
          <CardDescription>{t('active.desc')}</CardDescription>
        </CardHeader>
        <CardContent>
          {active.loading ? (
            <ListSkeleton rows={1} label={t('common.loading')} />
          ) : active.error ? (
            <ErrorBox error={active.error} onRetry={active.reload} />
          ) : activeData?.error ? (
            <div className="text-xs text-destructive">
              {activeData.error.code}: {activeData.error.message}
            </div>
          ) : !activeData?.task ? (
            <EmptyBox>{t('active.none')}</EmptyBox>
          ) : (
            <TaskLinkRow
              id={activeData.task.id}
              state={activeData.task.state}
              title={activeData.task.title}
              className="flex-wrap px-3 py-2"
              meta={
                activeData.source ? (
                  <Badge variant="secondary" className="font-mono text-xs">
                    {t('active.source')}: {activeData.source}
                  </Badge>
                ) : null
              }
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('const.title')}</CardTitle>
          <CardDescription>{t('const.desc')}</CardDescription>
        </CardHeader>
        <CardContent>
          {cons.loading ? (
            <ListSkeleton rows={2} label={t('common.loading')} />
          ) : cons.error ? (
            <ErrorBox error={cons.error} onRetry={cons.reload} />
          ) : !constitution ? (
            <EmptyBox hint={t('state.constHint')}>{t('const.empty')}</EmptyBox>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline" className="font-mono">
                  v{constitution.version}
                </Badge>
                <Badge variant="secondary" className="font-mono text-xs">
                  {constitution.complexity.principles} {t('const.principles')}
                </Badge>
                <Badge variant="secondary" className="font-mono text-xs">
                  {constitution.complexity.historyEntries} {t('const.history')}
                </Badge>
              </div>
              <ul className="space-y-2 text-sm">
                {constitution.principles.map((p) => (
                  <li key={p.id} className="rounded-md border px-3 py-2">
                    <div className="flex items-baseline gap-2">
                      <span className="font-mono text-xs text-muted-foreground">
                        {p.id}
                      </span>
                      <span className="font-medium">{p.title}</span>
                    </div>
                    <p className="mt-1 text-muted-foreground">{p.statement}</p>
                  </li>
                ))}
              </ul>
              {constitution.history.length > 0 ? (
                <ul className="space-y-1 border-t pt-3 text-xs text-muted-foreground">
                  {constitution.history.map((h, i) => (
                    <li key={i} className="flex flex-wrap gap-x-2">
                      <span className="font-mono">v{h.version}</span>
                      <Badge variant="outline" className="font-mono text-xs">
                        {h.bump}
                      </Badge>
                      <span>{h.at}</span>
                      {h.summary ? <span>· {h.summary}</span> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('checklists.title')}</CardTitle>
          <CardDescription>
            {t('checklists.desc')}
            {(list.truncated || list.scanTruncated) ? t('common.truncatedByApi') : ''}
          </CardDescription>
          <div className="pt-1">
            <SortOrderToggle order={order} onChange={setOrder} />
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {list.loading ? (
            <ListSkeleton rows={2} label={t('common.loading')} />
          ) : list.error && checklists.length === 0 ? (
            <ErrorBox error={list.error} onRetry={list.reload} />
          ) : (
            <>
              {checklists.length === 0 ? (
                <EmptyBox hint={t('state.checklistsHint')}>{t('checklists.empty')}</EmptyBox>
              ) : (
                checklists.map((c) => (
                  <div key={c.id} className="rounded-md border px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-medium">
                          {c.title}
                          {c.titleTruncated ? t('common.truncatedByApi') : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => openTask(c.taskId)}
                          title={c.taskId}
                          aria-label={`${t('checklists.task')}: ${c.taskId}`}
                          className="ml-2 rounded-sm font-mono text-xs text-muted-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          {t('checklists.task')} {c.taskId.slice(0, 8)}
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(['pass', 'fail', 'pending', 'na'] as const).map((s) =>
                          c.counts[s] > 0 ? (
                            <Badge
                              key={s}
                              variant="outline"
                              className={cn('font-mono text-xs', toneClasses(CHECK_TONE[s]).badge)}
                            >
                              {c.counts[s]} {te('check', s)}
                            </Badge>
                          ) : null,
                        )}
                      </div>
                    </div>
                    <ul className="mt-2 space-y-1 text-sm">
                      {c.items.map((it) => (
                        <li key={it.id} className="flex items-baseline gap-2">
                          <Badge
                            variant="outline"
                            className={cn('shrink-0 font-mono text-xs', toneClasses(CHECK_TONE[it.status] ?? 'neutral').badge)}
                          >
                            <CheckStatusIcon status={it.status} />
                            {it.id}
                            <span className="sr-only">: {te('check', it.status)}</span>
                          </Badge>
                          <span className="min-w-0 flex-1">
                            {it.text}
                            {it.textTruncated ? t('common.truncatedByApi') : ''}
                            {it.note ? (
                              <span className="text-muted-foreground"> — {it.note}</span>
                            ) : null}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              )}
              {list.truncated ? (
                <div className="pt-3">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={list.loadMore}
                    disabled={list.loadingMore}
                  >
                    {list.loadingMore
                      ? t('common.loading')
                      : `${t('common.loadMore')} (${checklists.length})`}
                  </Button>
                </div>
              ) : null}
              {list.error && checklists.length > 0 ? (
                <div className="pt-3">
                  <ErrorBox error={list.error} onRetry={list.reload} />
                </div>
              ) : null}
              <MalformedNote
                count={malformed.length}
                details={malformed.map(malformedDetail)}
                className="mt-0"
              />
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
