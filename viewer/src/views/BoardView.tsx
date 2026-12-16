import { useMemo, useState } from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from '@/components/ui/alert';
import {
  api,
  type MalformedEntry,
  type TaskSummary,
} from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { usePagedList } from '@/lib/usePagedList';
import {
  BOARD_COLUMN_RENDER_CAP,
  groupTasksByState,
  isAllowedTransition,
  proposeMove,
  type BoardMoveProposal,
} from '@/lib/board';
import {
  EmptyBox,
  ErrorBox,
  ListSkeleton,
  ShortId,
  StateBadge,
} from '@/components/StatusBits';
import { MalformedNote, malformedDetail } from '@/components/MalformedNote';
import { useT } from '@/lib/i18n';
import { openTask } from '@/lib/nav';
import { cn } from '@/lib/utils';

// 420: kanban derived from the same paged task list TasksView uses —
// no board endpoint, no second store. A drop only ever becomes a
// proposal banner carrying the workflow CLI command that would apply
// it (preview without --apply); this surface performs no task write.
export function BoardView() {
  const t = useT();
  const [dragged, setDragged] = useState<TaskSummary | null>(null);
  const [proposal, setProposal] = useState<BoardMoveProposal | null>(null);
  const [expanded, setExpanded] = useState<Record<string, number>>({});

  const list = usePagedList<TaskSummary, MalformedEntry>({
    pageSize: 500,
    getKey: (x) => x?.id ?? '',
    resetKey: 'desc',
    cacheKey: 'paged:board:desc',
    fetchPage: async (limit, offset) => {
      const r = await api.tasks(limit, offset, 'desc');
      return {
        items: r.tasks, malformed: r.malformed, truncated: r.truncated,
        scanTruncated: r.scanTruncated === true,
      };
    },
  });
  const wf = useApi(() => api.workflow(), [], 'workflow');
  const transitions = wf.data?.workflow.transitions;

  const all = useMemo(
    () => list.items.filter(
      (x): x is TaskSummary => x != null && typeof x === 'object'),
    [list.items],
  );
  const columns = useMemo(() => groupTasksByState(all), [all]);
  const declaredTruncated = list.truncated || list.scanTruncated;

  const stateLabel = (state: string) => {
    const key = `state.${state}`;
    const label = t(key);
    return label === key ? state : label;
  };

  const onDrop = (e: React.DragEvent<HTMLElement>, toState: string) => {
    e.preventDefault();
    let task = dragged;
    if (!task) {
      try {
        const id = e.dataTransfer?.getData('text/plain');
        task = all.find((x) => x.id === id) ?? null;
      } catch {
        task = null;
      }
    }
    setDragged(null);
    if (!task) return;
    setProposal(proposeMove(task, toState));
  };

  const proposalAllowed = proposal
    ? isAllowedTransition(transitions, proposal.fromState, proposal.toState)
    : null;

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>{t('board.title')}</CardTitle>
        <CardDescription>
          {all.length} {t('tasks.count')}
          {list.truncated ? t('common.truncatedByApi') : ''}
        </CardDescription>
        <p className="pt-1 text-xs text-muted-foreground">{t('board.dragHint')}</p>
        <p className="text-xs text-muted-foreground">
          {t('board.renderNote').replace('{cap}', String(BOARD_COLUMN_RENDER_CAP))}
        </p>
        {declaredTruncated ? (
          <p className="text-xs text-muted-foreground">{t('board.loadedOnly')}</p>
        ) : null}
      </CardHeader>
      <CardContent>
        {proposal ? (
          <Alert className="mb-4">
            <AlertTitle>{t('board.proposalTitle')}</AlertTitle>
            <AlertDescription className="break-words">
              <span>
                {stateLabel(proposal.fromState)} → {stateLabel(proposal.toState)}
                {' '}({proposal.taskId})
              </span>{' '}
              {t('board.proposalWritesNothing')}{' '}
              <code className="font-mono">
                {`task transition --project . ${proposal.taskId} ${proposal.toState} --revision ${proposal.revision}`}
              </code>{' '}
              {proposalAllowed === true
                ? t('board.proposalAllowed')
                : proposalAllowed === false
                  ? t('board.proposalNotAllowed')
                  : t('board.proposalUnknown')}
            </AlertDescription>
            <AlertAction>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setProposal(null)}
              >
                {t('board.dismiss')}
              </Button>
            </AlertAction>
          </Alert>
        ) : null}

        {list.loading && !list.hasLoaded ? (
          <ListSkeleton />
        ) : list.error && !list.hasLoaded ? (
          <ErrorBox error={list.error} onRetry={list.reload} />
        ) : all.length === 0 && list.malformed.length === 0 ? (
          <EmptyBox hint={t('board.emptyHint')}>{t('tasks.empty')}</EmptyBox>
        ) : (
          <div className="flex gap-3 overflow-x-auto pb-2">
            {columns.map((column) => {
              const cap = expanded[column.state] ?? BOARD_COLUMN_RENDER_CAP;
              const visible = column.tasks.slice(0, cap);
              const remaining = column.tasks.length - visible.length;
              /* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-static-element-interactions -- drag-and-drop is a pointer enhancement (viz.tsx precedent for justified disables); the keyboard path is each card's title button (opens the task) and the proposal banner's buttons */
              return (
                <section
                  key={column.state}
                  data-testid={`board-column-${column.state}`}
                  aria-label={stateLabel(column.state)}
                  className="w-64 shrink-0 rounded-lg border bg-muted/30 p-2"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => onDrop(e, column.state)}
                >
                  <header className="flex items-center justify-between gap-2 px-1 pb-2">
                    <h3 className="text-sm font-medium">{stateLabel(column.state)}</h3>
                    <Badge variant="secondary" className="font-mono tabular-nums">
                      {column.tasks.length}
                    </Badge>
                  </header>
                  {column.tasks.length === 0 ? (
                    <p className="px-1 pb-2 text-xs text-muted-foreground">
                      {t('board.emptyColumn')}
                    </p>
                  ) : (
                    <div className="max-h-[65vh] space-y-2 overflow-y-auto pr-1">
                      {visible.map((task) => (
                        <div
                          key={task.id}
                          data-testid={`board-card-${task.id}`}
                          draggable
                          onDragStart={(e) => {
                            setDragged(task);
                            try {
                              e.dataTransfer?.setData('text/plain', task.id);
                            } catch {
                              // jsdom/historic browsers may lack dataTransfer;
                              // the dragged state above carries the drop.
                            }
                          }}
                          onDragEnd={() => setDragged(null)}
                          className={cn(
                            'cursor-grab rounded-md border bg-card p-2.5 shadow-sm',
                            'hover:border-primary/40 focus-within:ring-2 focus-within:ring-ring',
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => openTask(task.id)}
                            className="block w-full text-left text-sm font-medium break-words"
                            title={task.title}
                          >
                            {task.title}
                          </button>
                          {task.titleTruncated ? (
                            <span className="block text-2xs text-muted-foreground">
                              {t('common.truncatedByApi').trim()}
                            </span>
                          ) : null}
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <ShortId id={task.id} />
                            <StateBadge state={task.state} />
                            {task.priority ? (
                              <Badge variant="outline" className="font-mono">
                                {task.priority}
                              </Badge>
                            ) : null}
                          </div>
                        </div>
                      ))}
                      {remaining > 0 ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="w-full"
                          onClick={() => setExpanded((prev) => ({
                            ...prev,
                            [column.state]: cap + BOARD_COLUMN_RENDER_CAP,
                          }))}
                        >
                          {t('board.showMoreColumn').replace('{n}', String(remaining))}
                        </Button>
                      ) : null}
                    </div>
                  )}
                </section>
              );
              /* eslint-enable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-static-element-interactions */
            })}
          </div>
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
                : `${t('common.loadMore')} (${all.length})`}
            </Button>
          </div>
        ) : null}
        {list.error && list.hasLoaded ? (
          <div className="pt-3">
            <ErrorBox error={list.error} onRetry={list.reload} />
          </div>
        ) : null}
        <MalformedNote
          count={list.malformed.length}
          details={list.malformed.map(malformedDetail)}
        />
      </CardContent>
    </Card>
  );
}
