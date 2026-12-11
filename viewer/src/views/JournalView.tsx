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
  SelectableRow,
  useRovingTabindex,
} from '@/components/SelectableRow';
import { MalformedNote, malformedDetail } from '@/components/MalformedNote';
import { focusAndScroll, focusRowById } from '@/lib/focusDetail';
import { fmtDateTime, fmtRel } from '@/lib/format';
import { useLocale, useT } from '@/lib/i18n';

export function JournalView() {
  const t = useT();
  const locale = useLocale();
  const [selected, setSelected] = useState<string | null>(null);
  const [order, setOrder] = useState<ListOrder>('desc');
  const list = usePagedList<JournalOperationSummary, MalformedEntry>({
    pageSize: 200,
    getKey: (o) => o.operationId,
    resetKey: order,
    fetchPage: async (limit, offset) => {
      const r = await api.journalOperations(limit, offset, order);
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
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>{t('journal.operations')}</CardTitle>
          <CardDescription>
            {t('journal.desc')}
            {(list.truncated || list.scanTruncated) ? t('common.truncatedByApi') : ''}
          </CardDescription>
          <div className="pt-1">
            <SortOrderToggle order={order} onChange={setOrder} />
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
            <EmptyBox>{t('journal.empty')}</EmptyBox>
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
                    aria-expanded={selected === op.operationId}
                    aria-controls="journal-detail"
                    className="animate-in fade-in-50 duration-200"
                  >
                    <TableCell className="whitespace-nowrap">
                      <ShortId id={op.operationId} />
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
    </div>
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
          'intent.createdAt',
          fmtDateTime(op.intent.createdAt, locale),
          op.intent.createdAt,
        )}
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
              {metaRow('eventId', ev.eventId)}
              {metaRow('operationId', ev.operationId)}
              {metaRow('previousHash', ev.previousHash, undefined, ev.previousHash ?? undefined)}
              {metaRow('snapshotRef', ev.snapshotRef, undefined, ev.snapshotRef ?? undefined)}
              {metaRow('sourceRevision', ev.sourceRevision)}
              {metaRow('recordId', ev.recordId)}
              {metaRow('areaIds', (ev.areaIds ?? []).length > 0 ? ev.areaIds.join(', ') : null)}
              {metaRow('workspaceId', ev.workspaceId)}
              {metaRow('projectId', ev.projectId)}
              {metaRow('repositoryId', ev.repositoryId)}
              {metaRow('createdAt', fmtDateTime(ev.createdAt, locale), ev.createdAt)}
              {metaRow('schemaVersion', ev.schemaVersion)}
            </dl>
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
