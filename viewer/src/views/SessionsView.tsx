import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import {
  Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle,
} from '@/components/ui/card';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import type { ListOrder, MalformedEntry, SessionRecord, SessionSummary } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { usePagedList } from '@/lib/usePagedList';
import { useLocale, useT } from '@/lib/i18n';
import { EmptyBox, ErrorBox, ListSkeleton, ShortId, SortOrderToggle, StateBadge } from '@/components/StatusBits';
import {
  RowDisclosureButton,
  SelectableRow,
  useRovingTabindex,
} from '@/components/SelectableRow';
import { ProgressBar } from '@/components/ProgressBar';
import { MalformedNote, malformedDetail } from '@/components/MalformedNote';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { RefreshDot } from '@/components/ViewSection';
import { focusAndScroll, focusRowById } from '@/lib/focusDetail';
import { fmtDateTime, fmtRel, shortHash } from '@/lib/format';
import { openGoal } from '@/lib/nav';

// Grapheme-safe preview (BC-VI-023): never split a surrogate pair or a
// combining/ZWJ cluster the way slice(0, n) by code unit would.
const GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, {
  granularity: 'grapheme',
});
function truncateGraphemes(s: string, max: number): string {
  let out = '';
  let n = 0;
  for (const part of GRAPHEME_SEGMENTER.segment(s)) {
    if (n >= max) break;
    out += part.segment;
    n += 1;
  }
  return out;
}
import { usePoll } from '@/components/viz';

function SessionDetail({ id, onClose, focusOnOpen }: {
  id: string;
  onClose: () => void;
  focusOnOpen?: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const { data, loading, error, reload } = useApi(() => api.session(id), [id], `session:${id}`);
  const s = data?.session as SessionRecord | undefined;
  const ctx = data?.resumeContext;
  const cardRef = useRef<HTMLDivElement>(null);
  const focusedRef = useRef(false);
  // Keyed by chronological index into s.events (523): events carry no
  // id and at+action can repeat, but the stored order is append-only,
  // so a revalidation that adds newer events never renumbers existing
  // ones — unlike the reversed display position, which shifts.
  const [expandedCtx, setExpandedCtx] = useState<Set<number>>(new Set());
  // Bounded DOM for long sessions (BC-VI-024): newest 100 events first,
  // more on demand; reset when switching sessions.
  const [visibleEvents, setVisibleEvents] = useState(100);
  useEffect(() => {
    setVisibleEvents(100);
    setExpandedCtx(new Set());
  }, [id]);
  // Freeze the parent's fresh-open decision at mount: the parent's
  // prev-value state flips right after this first render, before the
  // session payload has loaded.
  const autoFocusRef = useRef(focusOnOpen === true);
  useEffect(() => {
    // Focus once the card first renders (data loaded), not on poll
    // refetches that hand us a fresh session object. The parent gates
    // autoFocus to fresh opens (null -> id), so switching sessions
    // with the detail open never steals focus from the list.
    if (autoFocusRef.current && s && !focusedRef.current) {
      focusedRef.current = true;
      focusAndScroll(cardRef.current);
    }
  }, [s]);
  // The panel container must exist in every state (345): the selected
  // row's aria-controls references "session-detail" from the moment of
  // selection, before the payload resolves and even if it fails.
  if (loading) return (
    <Card
      id="session-detail"
      role="region"
      aria-label={id}
      ref={cardRef}
      tabIndex={-1}
      className="mt-4 outline-none"
    >
      <CardContent>
        <ListSkeleton />
      </CardContent>
    </Card>
  );
  if (error) return (
    <Card
      id="session-detail"
      role="region"
      aria-label={id}
      ref={cardRef}
      tabIndex={-1}
      className="mt-4 outline-none"
    >
      <CardContent>
        <ErrorBox error={error} onRetry={reload} />
      </CardContent>
    </Card>
  );
  if (!s) return (
    <Card
      id="session-detail"
      role="region"
      aria-label={id}
      ref={cardRef}
      tabIndex={-1}
      className="mt-4 outline-none"
    >
      <CardContent>
        <EmptyBox>{t('common.none')}</EmptyBox>
      </CardContent>
    </Card>
  );
  return (
    <Card
      id="session-detail"
      role="region"
      aria-labelledby="session-detail-title"
      ref={cardRef}
      tabIndex={-1}
      className="mt-4 outline-none"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <div>
          <CardTitle id="session-detail-title" className="font-mono text-sm break-all">{s.id}</CardTitle>
          <CardDescription>
            {t('sessions.task')}: <span className="font-mono break-all">{s.taskId}</span>
            {ctx?.task ? ` · ${ctx.task.title}` : ''}
          </CardDescription>
          <p className="text-xs text-muted-foreground">
            {t('sessions.created')}: {fmtDateTime(s.createdAt, locale)}
            {' · '}{t('sessions.revision')}: {s.revision}
            {s.tokenLimit != null ? (
              <>
                {' · '}{t('sessions.tokenLimit')}:{' '}
                <span className="font-mono tabular-nums">{s.tokenLimit}</span>
              </>
            ) : null}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onClose}>{t('common.close')}</Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {ctx ? (
          <div className="space-y-2 rounded-md border bg-muted/30 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-foreground">{t('sessions.contextTitle')}</span>
              <span className="font-mono tabular-nums text-muted-foreground">
                {t('sessions.budget')}: {ctx.budget.used}/{ctx.budget.limit} ({ctx.budget.remaining} {t('sessions.remaining')})
              </span>
            </div>
            <ProgressBar pct={ctx.budget.percent} label={t('sessions.budget')} />
            {ctx.tokenUsage && (ctx.tokenUsage.limit != null || ctx.tokenUsage.reported > 0) ? (
              <>
                <p className="font-mono tabular-nums text-muted-foreground">
                  {t('sessions.tokens')}: {ctx.tokenUsage.reported}
                  {ctx.tokenUsage.limit != null ? `/${ctx.tokenUsage.limit}` : ''}
                  {ctx.tokenUsage.remaining != null ? ` (${ctx.tokenUsage.remaining} ${t('sessions.remaining')})` : ''}
                  {ctx.tokenUsage.percent != null ? ` (${ctx.tokenUsage.percent}%)` : ''}
                  {' '}— {t('sessions.selfReported')}
                  {ctx.tokenUsage.measures ? ` · ${t('sessions.measures')}: ${ctx.tokenUsage.measures}` : ''}
                </p>
                {ctx.tokenUsage.percent != null ? (
                  <ProgressBar pct={ctx.tokenUsage.percent} label={t('sessions.tokens')} />
                ) : null}
              </>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">{t('sessions.linkedTask')}:</span>
              {ctx.task ? (
                <>
                  <StateBadge state={ctx.task.state} />
                  <span className="font-medium text-foreground">{ctx.task.title}</span>
                  <Badge variant="secondary" className="font-mono">rev {ctx.task.revision}</Badge>
                  {ctx.task.planKey ? <Badge variant="outline" className="font-mono">{t('sessions.ref.plan')}:{ctx.task.planKey}</Badge> : null}
                  {ctx.task.specId ? <Badge variant="outline" className="font-mono h-auto whitespace-normal break-all">{t('sessions.ref.spec')}:{ctx.task.specId}</Badge> : null}
                  {ctx.task.designId ? <Badge variant="outline" className="font-mono h-auto whitespace-normal break-all">{t('sessions.ref.design')}:{ctx.task.designId}</Badge> : null}
                </>
              ) : (
                <span className="text-muted-foreground">{t('sessions.taskMissing')}</span>
              )}
            </div>
            {ctx.task && ctx.task.scope.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-muted-foreground">{t('tasks.scope')}:</span>
                {ctx.task.scope.map((s) => (
                  <Badge key={s} variant="outline" className="font-mono text-2xs">
                    {s}
                  </Badge>
                ))}
              </div>
            ) : null}
            {ctx.task && ctx.task.goalIds.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-muted-foreground">{t('tasks.goals')}:</span>
                {ctx.task.goalIds.map((gid) => (
                  <button
                    key={gid}
                    type="button"
                    onClick={() => openGoal(gid)}
                    className="rounded border bg-muted/40 px-1.5 py-0.5 font-mono text-2xs text-primary hover:bg-muted"
                  >
                    <span className="sr-only">{gid}</span>
                    <span aria-hidden="true">{shortHash(gid)}</span>
                  </button>
                ))}
              </div>
            ) : null}
            {ctx.lastEvent ? (
              <p className="text-muted-foreground">
                {t('sessions.lastAction')}: <span className="font-mono text-foreground">{ctx.lastEvent.action}</span>{' '}
                <span className="tabular-nums">({fmtDateTime(ctx.lastEvent.at, locale)})</span>
              </p>
            ) : null}
            <p className="text-muted-foreground">
              {t('sessions.resumeCmd')}:{' '}
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">
                {ctx.resumeCommand}
              </code>
            </p>
          </div>
        ) : null}
        {s.events.length === 0 ? (
          <EmptyBox hint={t('sessions.noEventsHint')}>{t('sessions.noEvents')}</EmptyBox>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-40">{t('common.at')}</TableHead>
                <TableHead className="w-32">{t('sessions.action')}</TableHead>
                <TableHead>{t('sessions.evidence')}</TableHead>
                <TableHead className="min-w-44">{t('sessions.context')}</TableHead>
                <TableHead className="w-36">{t('sessions.eventTokens')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...s.events].reverse().slice(0, visibleEvents).map((ev, i) => (
                <TableRow key={s.events.length - 1 - i}>
                  <TableCell className="whitespace-nowrap font-mono tabular-nums text-xs">
                    {fmtDateTime(ev.at, locale)}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{ev.action}</TableCell>
                  <TableCell className="break-words text-xs">{ev.evidence}</TableCell>
                  <TableCell className="text-xs break-words">
                    {(() => {
                      const preview = truncateGraphemes(ev.context, 160);
                      if (preview === ev.context) return ev.context;
                      const chronoIdx = s.events.length - 1 - i;
                      const expanded = expandedCtx.has(chronoIdx);
                      const toggle = () => setExpandedCtx((prev) => {
                        const next = new Set(prev);
                        if (expanded) next.delete(chronoIdx);
                        else next.add(chronoIdx);
                        return next;
                      });
                      return expanded ? (
                        <>
                          {ev.context}{' '}
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-expanded={true}
                            aria-label={t('sessions.collapseContext')}
                            onClick={toggle}
                          >
                            <ChevronUp aria-hidden="true" />
                          </Button>
                        </>
                      ) : (
                        <>
                          {preview}…{' '}
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-expanded={false}
                            aria-label={t('sessions.expandContext')}
                            onClick={toggle}
                          >
                            <ChevronDown aria-hidden="true" />
                          </Button>
                        </>
                      );
                    })()}
                  </TableCell>
                  {/* Visible prompt/completion/total sublabels (490):
                      a title-only triple is invisible on touch and is not
                      reliably announced for a td by screen readers. */}
                  <TableCell
                    className="whitespace-nowrap font-mono tabular-nums text-xs"
                    aria-label={ev.tokens
                      ? `${t('metrics.tokensPrompt')} ${ev.tokens.prompt} · ${t('metrics.tokensCompletion')} ${ev.tokens.completion} · ${t('metrics.tokensTotal')} ${ev.tokens.total}`
                      : undefined}
                  >
                    {ev.tokens
                      ? `${t('metrics.tokensPrompt')} ${ev.tokens.prompt} · ${t('metrics.tokensCompletion')} ${ev.tokens.completion} · ${t('metrics.tokensTotal')} ${ev.tokens.total}`
                      : t('common.none')}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {s.events.length > visibleEvents ? (
          <div className="flex items-center gap-3 pt-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setVisibleEvents((n) => n + 100)}
            >
              {t('sessions.showMore')} ({s.events.length - visibleEvents})
            </Button>
            <span className="text-xs tabular-nums text-muted-foreground">
              {Math.min(visibleEvents, s.events.length)}/{s.events.length}{' '}
              {t('sessions.events')}
            </span>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function SessionsView() {
  const t = useT();
  const locale = useLocale();
  const [order, setOrder] = useState<ListOrder>('desc');
  const list = usePagedList<SessionSummary, MalformedEntry>({
    pageSize: 200,
    getKey: (s) => s.id,
    resetKey: order,
    cacheKey: `paged:sessions:${order}`,
    fetchPage: async (limit, offset) => {
      const r = await api.sessions(limit, offset, order);
      return {
        items: r.sessions, malformed: r.malformed, truncated: r.truncated,
        scanTruncated: r.scanTruncated === true,
      };
    },
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const [prevOpenId, setPrevOpenId] = useState<string | null>(null);
  useEffect(() => {
    setPrevOpenId(openId);
  }, [openId]);
  usePoll(list.reload);
  const roving = useRovingTabindex<HTMLTableSectionElement>();

  const sessions = list.items;
  const malformed = list.malformed;
  const stopIdx = Math.max(0, sessions.findIndex((s) => s.id === openId));
  const toggleSession = (id: string) => {
    if (openId === id) {
      setOpenId(null);
      focusRowById(`session-row-${id}`);
    } else {
      setOpenId(id);
    }
  };

  return (
    <div>
      <Card>
        <CardHeader>
          <CardTitle>{t('sessions.title')}</CardTitle>
          <CardAction>
            <div className="flex items-center gap-2">
              <SortOrderToggle order={order} onChange={setOrder} />
              <RefreshDot active={list.refreshing} />
            </div>
          </CardAction>
          <CardDescription>
            {t('sessions.desc')}
            {(list.truncated || list.scanTruncated) ? t('common.truncatedByApi') : ''}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {/* Header (incl. the sort toggle) stays mounted across reloads
              so flipping order never drops focus (BC-VI-012 review P1). */}
          {list.loading && sessions.length === 0 ? (
            <ListSkeleton />
          ) : list.error && sessions.length === 0 ? (
            <ErrorBox error={list.error} onRetry={list.reload} />
          ) : sessions.length === 0 ? (
            <EmptyBox hint={t('sessions.emptyHint')}>{t('sessions.empty')}</EmptyBox>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('common.id')}</TableHead>
                  <TableHead>{t('sessions.task')}</TableHead>
                  <TableHead>{t('sessions.events')}</TableHead>
                  <TableHead className="hidden md:table-cell">{t('sessions.used')}</TableHead>
                  <TableHead>{t('common.updatedAt')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody {...roving}>
                {sessions.map((s, i) => (
                  <SelectableRow
                    key={s.id}
                    id={`session-row-${s.id}`}
                    selected={openId === s.id}
                    onSelect={() => toggleSession(s.id)}
                    tabIndex={i === stopIdx ? 0 : -1}
                    className="animate-in fade-in-50 duration-200"
                  >
                    <TableCell className="whitespace-nowrap">
                      {/* 734: disclosure on a real button, not on the
                          <tr> (axe aria-conditional-attr); tabIndex -1
                          keeps the 448 roving stop on the row. */}
                      <RowDisclosureButton
                        expanded={openId === s.id}
                        controls={openId === s.id ? 'session-detail' : undefined}
                        label={`${s.id.slice(0, 8)} — ${t('sessions.detail')}`}
                        onToggle={() => toggleSession(s.id)}
                      >
                        <ShortId id={s.id} className="text-foreground" />
                      </RowDisclosureButton>
                    </TableCell>
                    <TableCell className="whitespace-nowrap"><ShortId id={s.taskId} className="text-foreground" /></TableCell>
                    <TableCell className="tabular-nums">{s.events}</TableCell>
                    <TableCell className="hidden whitespace-nowrap font-mono tabular-nums text-xs md:table-cell">{s.used}/{s.limit}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums text-xs text-muted-foreground">
                      <span title={fmtDateTime(s.updatedAt, locale)}>
                        {fmtRel(s.updatedAt, locale)}
                      </span>
                    </TableCell>
                  </SelectableRow>
                ))}
              </TableBody>
            </Table>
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
                  : `${t('common.loadMore')} (${sessions.length})`}
              </Button>
            </div>
          ) : null}
          {list.error && sessions.length > 0 ? (
            <div className="pt-3">
              <ErrorBox error={list.error} onRetry={list.reload} />
            </div>
          ) : null}
          <MalformedNote
            count={malformed.length}
            details={malformed.map(malformedDetail)}
          />
        </CardContent>
      </Card>
      {openId && (
        <div className="animate-in fade-in-50 slide-in-from-right-1 duration-200">
          {/* Single key on the boundary (490): remounting it per session
              resets its error state; the wrapper div needs no key. */}
          <ErrorBoundary
            key={openId}
            compact
            region={t('sessions.detail')}
            locale={locale}
          >
            <SessionDetail
              id={openId}
              focusOnOpen={prevOpenId === null}
              onClose={() => {
                const closing = openId;
                setOpenId(null);
                focusRowById(`session-row-${closing}`);
              }}
            />
          </ErrorBoundary>
        </div>
      )}
    </div>
  );
}
