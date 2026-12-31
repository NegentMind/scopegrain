import { Fragment, useEffect, useRef, useState } from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  api,
  type JournalOperationDetail,
  type JournalOperationSummary,
  type JournalSnapshotContent,
  type JournalPendingItem,
  type ListOrder,
  type MalformedEntry,
} from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { usePagedList } from '@/lib/usePagedList';
import {
  CopyValue,
  EmptyBox,
  ErrorBox,
  JournalStateBadge,
  ListSkeleton,
  ShortId,
  SortOrderToggle,
} from '@/components/StatusBits';
import {
  RowDisclosureButton,
  SelectableRow,
  useRovingTabindex,
} from '@/components/SelectableRow';
import { MalformedNote, malformedDetail } from '@/components/MalformedNote';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { focusAndScroll, focusRowById } from '@/lib/focusDetail';
import { fmtDateTime, fmtRel } from '@/lib/format';
import { useLocale, useT } from '@/lib/i18n';

export function JournalView() {
  const t = useT();
  const locale = useLocale();
  const [selected, setSelected] = useState<string | null>(null);
  const [order, setOrder] = useState<ListOrder>('desc');
  const [archived, setArchived] = useState(false);
  const list = usePagedList<JournalOperationSummary, MalformedEntry>({
    pageSize: 200,
    getKey: (o) => o.operationId,
    resetKey: `${order}:${archived ? 'archived' : 'live'}`,
    cacheKey: `paged:journal:${order}:${archived ? 'archived' : 'live'}`,
    fetchPage: async (limit, offset) => {
      const r = await api.journalOperations(limit, offset, order, archived);
      return {
        items: r.operations, malformed: r.malformed, truncated: r.truncated,
        scanTruncated: r.scanTruncated === true,
      };
    },
  });
  const detail = useApi<JournalOperationDetail | null>(
    () =>
      selected
        ? api.journalOperation(selected)
        : Promise.resolve(null),
    [selected],
  );
  const roving = useRovingTabindex<HTMLTableSectionElement>();
  const detailRef = useRef<HTMLDivElement>(null);
  const prevSelectedRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevSelectedRef.current;
    prevSelectedRef.current = selected;
    // The detail card is always mounted: only move focus in on a fresh
    // open (null -> id), never on mount or when switching operations.
    if (prev === null && selected !== null) {
      focusAndScroll(detailRef.current);
    }
  }, [selected]);

  const ops = list.items;
  const malformed = list.malformed;
  const stopIdx = Math.max(0, ops.findIndex((o) => o.operationId === selected));

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <ErrorBoundary compact region={t('journal.operations')} locale={locale}>
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>{t('journal.operations')}</CardTitle>
          <CardDescription>
            {t('journal.desc')}
            {(list.truncated || list.scanTruncated) ? t('common.truncatedByApi') : ''}
          </CardDescription>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <SortOrderToggle order={order} onChange={setOrder} />
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={archived}
              onClick={() => {
                setArchived((v) => !v);
                // Review P3: the archived listing replaces the live
                // one; a still-open live operation must not linger
                // as the detail while browsing the archive.
                setSelected(null);
              }}
            >
              {t('journal.archived')}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {/* Header (incl. the sort toggle) stays mounted across reloads
              so flipping order never drops focus (BC-VI-012 review P1). */}
          {list.loading && ops.length === 0 ? (
            <ListSkeleton />
          ) : list.error && ops.length === 0 ? (
            <ErrorBox error={list.error} onRetry={list.reload} />
          ) : ops.length === 0 ? (
            <EmptyBox hint={t('journal.emptyHint')}>{t('journal.empty')}</EmptyBox>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-20">{t('common.op')}</TableHead>
                  <TableHead>{t('common.state')}</TableHead>
                  <TableHead>{t('journal.events')}</TableHead>
                  <TableHead className="hidden md:table-cell">{t('common.kinds')}</TableHead>
                  <TableHead className="hidden md:table-cell">{t('journal.records')}</TableHead>
                  <TableHead className="hidden md:table-cell">{t('common.created')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody {...roving}>
                {ops.map((op, i) => (
                  <SelectableRow
                    key={op.operationId}
                    id={`journal-row-${op.operationId}`}
                    selected={selected === op.operationId}
                    onSelect={() => setSelected(op.operationId)}
                    tabIndex={i === stopIdx ? 0 : -1}
                    className="animate-in fade-in-50 duration-200"
                  >
                    <TableCell className="whitespace-nowrap">
                      {/* 734: disclosure on a real button, not on the
                          <tr> (axe aria-conditional-attr); tabIndex -1
                          keeps the 448 roving stop on the row. The detail
                          card below is always mounted. */}
                      <RowDisclosureButton
                        expanded={selected === op.operationId}
                        controls="journal-detail"
                        label={`${op.operationId.slice(0, 8)} — ${t('journal.operation')}`}
                        onToggle={() => setSelected(op.operationId)}
                      >
                        <ShortId id={op.operationId} />
                      </RowDisclosureButton>
                    </TableCell>
                    <TableCell>
                      <JournalStateBadge state={op.state} />
                      {op.hasRecovery ? (
                        <Badge
                          variant="outline"
                          className="ml-1 border-warn/30 bg-warn/15 text-warn"
                        >
                          {t('journal.recovery')}
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-mono tabular-nums">
                      {op.eventCount}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      {op.sourceKinds.map((k) => (
                        <Badge key={k} variant="secondary" className="mr-1">
                          {k}
                        </Badge>
                      ))}
                    </TableCell>
                    <TableCell
                      className="hidden font-mono text-xs break-all md:table-cell"
                      title={(op.recordIds ?? []).join(', ')}
                    >
                      {(op.recordIds ?? []).length > 0
                        ? (op.recordIds ?? []).map((id, idx) => (
                            <Fragment key={id}>
                              {idx > 0 ? ', ' : ''}
                              <ShortId id={id} />
                            </Fragment>
                          ))
                        : t('common.none')}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap tabular-nums text-xs text-muted-foreground md:table-cell">
                      <span title={fmtDateTime(op.createdAt, locale)}>
                        {fmtRel(op.createdAt, locale)}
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
                  : `${t('common.loadMore')} (${ops.length})`}
              </Button>
            </div>
          ) : null}
          {list.error && ops.length > 0 ? (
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
      </ErrorBoundary>

      <PendingSection />

      <ErrorBoundary
        key={selected ?? 'none'}
        compact
        region={t('journal.opEvents')}
        locale={locale}
      >
      <Card
        id="journal-detail"
        role="region"
        aria-label={selected
          ? `${t('journal.opEvents')}: ${selected}`
          : t('journal.opEvents')}
        ref={detailRef}
        tabIndex={-1}
        className="min-w-0 self-start outline-none"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && selected) {
            e.preventDefault();
            const prevId = selected;
            setSelected(null);
            focusRowById(`journal-row-${prevId}`);
          }
        }}
      >
        <CardHeader>
          <CardTitle>{t('journal.opEvents')}</CardTitle>
          <CardDescription>
            {selected ? <span className="break-all">{selected}</span> : t('journal.selectOperation')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!selected ? (
            <EmptyBox title={t('journal.selectOperation')}>
              {t('journal.selectPromptFull')}
            </EmptyBox>
          ) : detail.loading ? (
            <ListSkeleton rows={3} />
          ) : detail.error ? (
            <ErrorBox error={detail.error} onRetry={detail.reload} />
          ) : detail.data ? (
            <div
              key={selected}
              className="animate-in fade-in-50 slide-in-from-right-1 duration-200"
            >
              <OperationPanel op={detail.data} />
            </div>
          ) : null}
        </CardContent>
      </Card>
      </ErrorBoundary>
    </div>
  );
}

function PendingSection() {
  const t = useT();
  const [items, setItems] = useState<JournalPendingItem[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<{ code?: string; message: string } | null>(null);
  const [failed, setFailed] = useState<{ after: number; append: boolean } | null>(null);
  const load = async (after: number, append: boolean) => {
    // Review P2: a second Load more click inside the RTT must not
    // re-issue the same closure cursor and duplicate the page.
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await api.journalPending(50, after);
      setItems((prev) => (append
        ? [...prev, ...r.pending.filter(
          (it) => !prev.some((p) => p.eventId === it.eventId))]
        : r.pending));
      setCursor(r.nextAfterSequence);
      setError(null);
      setFailed(null);
    } catch (e) {
      setError({
        code: (e as { code?: string }).code,
        message: (e as Error)?.message ?? 'request failed',
      });
      setFailed({ after, append });
    } finally {
      busyRef.current = false;
      setBusy(false);
      setLoaded(true);
    }
  };
  // No poll (BC-VI-027): this view is in the static/no-poll split
  // (viz.tsx usePoll convention), and a reset-poll would discard
  // cursor pages the user already loaded via Load more.
  useEffect(() => { void load(0, false); }, []);
  if (!loaded) {
    return (
      <Card className="min-w-0" aria-busy="true">
        <CardContent className="py-4">
          <ListSkeleton />
        </CardContent>
      </Card>
    );
  }
  const retryFailed = () => {
    if (failed) void load(failed.after, failed.append);
  };
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>{t('journal.pendingTitle')}</CardTitle>
        <CardDescription>
          {items.length}{cursor != null ? '+' : ''} {t('journal.pendingTitle')}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {error && items.length === 0 ? (
          <ErrorBox error={error} onRetry={retryFailed} />
        ) : items.length === 0 ? (
          <EmptyBox hint={t('journal.pendingHint')}>{t('journal.pendingEmpty')}</EmptyBox>
        ) : (
          <>
            <ul className="space-y-1 text-xs">
              {items.map((it) => (
                <li key={it.eventId} className="flex flex-wrap items-baseline gap-2">
                  <ShortId id={it.operationId} />
                  <span className="font-mono tabular-nums text-muted-foreground">
                    #{it.journalSequence}
                  </span>
                  <span className="font-mono">{it.sourceKind}</span>
                  <span className="text-muted-foreground">{it.operation}</span>
                  <JournalStateBadge state={it.state} />
                </li>
              ))}
            </ul>
            {/* A failed Load more keeps the loaded pages on screen
                (review P3): retry replays the failed cursor page
                instead of resetting to the first page. */}
            {error ? (
              <div className="pt-3">
                <ErrorBox error={error} onRetry={retryFailed} />
              </div>
            ) : null}
            {cursor != null ? (
              <div className="pt-3">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void load(cursor, true)}
                >
                  {t('common.loadMore')} ({items.length})
                </Button>
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function OperationPanel({ op }: { op: JournalOperationDetail }) {
  const t = useT();
  const locale = useLocale();
  const none = t('common.none');
  const metaRow = (
    k: string,
    v: string | number | null | undefined,
    title?: string,
    copyValue?: string,
  ) => (
    <div key={k} className="flex gap-2">
      <dt className="shrink-0 font-mono text-muted-foreground">{k}</dt>
      <dd className="min-w-0 font-mono break-all" title={title}>
        {v === null || v === undefined || v === '' ? none : String(v)}
        {copyValue ? (
          <CopyValue
            key={copyValue}
            value={copyValue}
            objectLabel={k}
          />
        ) : null}
      </dd>
    </div>
  );
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <JournalStateBadge state={op.state} />
        <span className="break-all font-mono text-xs text-muted-foreground">
          {t('journal.digest')} {op.intentDigest}
        </span>
        <CopyValue
          key={op.intentDigest}
          value={op.intentDigest}
          objectLabel={t('journal.digest')}
        />
      </div>
      <dl className="space-y-0.5 text-2xs">
        {metaRow(
          t('journal.meta.intentCreatedAt'),
          fmtDateTime(op.intent.createdAt, locale),
          op.intent.createdAt,
        )}
        {op.commitConfirmedAt ? metaRow(
          t('journal.confirmedAt'),
          fmtDateTime(op.commitConfirmedAt, locale),
          op.commitConfirmedAt,
        ) : null}
      </dl>
      <ol className="space-y-2">
        {op.intent.events.map((ev) => (
          <li key={ev.eventId} className="rounded-md border p-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary" className="font-mono tabular-nums">
                {t('journal.seq')} {ev.journalSequence}
              </Badge>
              <span className="font-medium">
                {ev.sourceKind}/<ShortId id={ev.recordId} />
              </span>
              <span className="text-muted-foreground">{ev.operation}</span>
            </div>
            <p className="mt-1 break-all font-mono text-muted-foreground">
              {ev.sourceRel}
            </p>
            <p className="break-all font-mono text-muted-foreground">
              {t('journal.sha256')} {ev.sourceHash}
              <CopyValue
                key={ev.sourceHash}
                value={ev.sourceHash}
                objectLabel={t('journal.sha256')}
              />
            </p>
            <dl className="mt-1.5 space-y-0.5 text-2xs">
              {metaRow(t('journal.meta.eventId'), ev.eventId)}
              {metaRow(t('journal.meta.operationId'), ev.operationId)}
              {metaRow(t('journal.meta.previousHash'), ev.previousHash, undefined, ev.previousHash ?? undefined)}
              {metaRow(t('journal.meta.snapshotRef'), ev.snapshotRef, undefined, ev.snapshotRef ?? undefined)}
              {metaRow(t('journal.meta.sourceRevision'), ev.sourceRevision)}
              {metaRow(t('journal.meta.recordId'), ev.recordId)}
              {metaRow(t('journal.meta.areaIds'), (ev.areaIds ?? []).length > 0 ? ev.areaIds.join(', ') : null)}
              {metaRow(t('journal.meta.workspaceId'), ev.workspaceId)}
              {metaRow(t('journal.meta.projectId'), ev.projectId)}
              {metaRow(t('journal.meta.repositoryId'), ev.repositoryId)}
              {metaRow(t('journal.meta.createdAt'), fmtDateTime(ev.createdAt, locale), ev.createdAt)}
              {metaRow(t('journal.meta.schemaVersion'), ev.schemaVersion)}
            </dl>
            <SnapshotContent operationId={ev.operationId} eventId={ev.eventId} />
          </li>
        ))}
      </ol>
      {op.recovery ? (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          {t('journal.recovery')}: {op.recovery.action} — {op.recovery.reason}
          {op.recovery.decidedAt
            ? ` · ${fmtDateTime(op.recovery.decidedAt, locale)}`
            : ''}
        </p>
      ) : null}
    </div>
  );
}

// 527: on-demand snapshot content for one event. Nothing is fetched while
// the detail renders — the button asks the bounded endpoint, and the
// declared totals (served/total/max bytes) stay visible when truncated.
function SnapshotContent({ operationId, eventId }: {
  operationId: string;
  eventId: string;
}) {
  const t = useT();
  const [data, setData] = useState<JournalSnapshotContent | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = async () => {
    if (data) {
      setData(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setData(await api.journalSnapshot(operationId, eventId));
    } catch (e) {
      setError((e as Error)?.message ?? 'request failed');
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className="mt-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-expanded={data !== null}
        disabled={loading}
        onClick={() => void load()}
      >
        {loading
          ? t('common.loading')
          : data ? t('journal.snapshotHide') : t('journal.snapshotShow')}
      </Button>
      {error ? (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {t('journal.snapshotFailed')} {error}
        </p>
      ) : null}
      {data ? (
        <div className="mt-1">
          <p className="font-mono text-2xs text-muted-foreground">
            {data.contentType} · {data.encoding} · {data.bytes} bytes
            {data.truncated
              ? ` — ${t('journal.snapshotTruncated')}: `
                + `${data.servedBytes}/${data.bytes} bytes `
                + `(max ${data.maxBytes})`
              : ''}
          </p>
          <pre className="mt-1 max-h-64 overflow-auto rounded-md bg-muted p-2 font-mono break-all whitespace-pre-wrap text-2xs">{data.content}</pre>
        </div>
      ) : null}
    </div>
  );
}
