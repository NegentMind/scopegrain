import { useEffect, useRef, useState } from 'react';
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
import { api, type ListOrder, type MalformedEntry } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { usePagedList } from '@/lib/usePagedList';
import { useT } from '@/lib/i18n';
import { EmptyBox, ErrorBox, ListSkeleton, SortOrderToggle } from '@/components/StatusBits';
import { MalformedNote, malformedDetail } from '@/components/MalformedNote';
import {
  RowDisclosureButton,
  SelectableRow,
  useRovingTabindex,
} from '@/components/SelectableRow';
import { toneClasses, type Tone } from '@/lib/tones';
import { cn } from '@/lib/utils';
import { focusAndScroll, focusRowById } from '@/lib/focusDetail';

const REPORT_DETAIL_ID = 'report-detail';

function reportRowId(name: string): string {
  return `report-row-${encodeURI(name)}`;
}

const STATUS_TONE: Record<string, Tone> = {
  ok: 'ok',
  'needs-attention': 'warn',
};

export function ReportsView() {
  const t = useT();
  const [selected, setSelected] = useState<string | null>(null);
  const [order, setOrder] = useState<ListOrder>('desc');
  const list = usePagedList<string, MalformedEntry>({
    pageSize: 200,
    getKey: (r) => r,
    resetKey: order,
    cacheKey: `paged:reports:${order}`,
    fetchPage: async (limit, offset) => {
      const r = await api.reports(limit, offset, order);
      return {
        items: r.reports, malformed: r.malformed, truncated: r.truncated,
        scanTruncated: r.scanTruncated === true,
      };
    },
  });
  const detail = useApi(
    () => (selected ? api.report(selected) : Promise.resolve(null)),
    [selected],
    `report:${selected}`,
  );
  const roving = useRovingTabindex<HTMLTableSectionElement>();
  const detailCardRef = useRef<HTMLDivElement>(null);
  const prevSelectedRef = useRef<string | null>(null);
  const focusPendingForRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevSelectedRef.current;
    prevSelectedRef.current = selected;
    // A superseded pending focus (selection changed before load) dies.
    if (focusPendingForRef.current !== null
      && focusPendingForRef.current !== selected) {
      focusPendingForRef.current = null;
    }
    // Focus only on a fresh open (null -> id), once its data landed —
    // switching reports with the detail open never steals focus. The
    // pending flag is bound to the selection id so a switch before
    // load cannot land the focus on the wrong report.
    if (prev === null && selected !== null) {
      focusPendingForRef.current = selected;
    }
    if (focusPendingForRef.current !== null
      && focusPendingForRef.current === selected && detail.data) {
      focusPendingForRef.current = null;
      focusAndScroll(detailCardRef.current);
    }
    if (selected === null) focusPendingForRef.current = null;
  }, [selected, detail.data]);

  const reports = list.items;
  const stopIdx = Math.max(0, reports.findIndex((r) => r === selected));
  // The reports endpoint surfaces malformed filenames (MALFORMED_NAME /
  // INVALID_PATH) alongside the valid list; render them via MalformedNote.
  const malformed = list.malformed;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>{t('reports.title')}</CardTitle>
          <CardDescription>
            {t('reports.selectReport')}
            {(list.truncated || list.scanTruncated) ? t('common.truncatedByApi') : ''}
          </CardDescription>
          <div className="pt-1">
            <SortOrderToggle order={order} onChange={setOrder} />
          </div>
        </CardHeader>
        <CardContent>
          {/* Header (incl. the sort toggle) stays mounted across reloads
              so flipping order never drops focus (BC-VI-012 review P1). */}
          {list.loading && reports.length === 0 ? (
            <ListSkeleton />
          ) : list.error && reports.length === 0 ? (
            <ErrorBox error={list.error} onRetry={list.reload} />
          ) : reports.length === 0 ? (
            <EmptyBox hint={t('reports.emptyHint')}>{t('reports.empty')}</EmptyBox>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('reports.file')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody {...roving}>
                {reports.map((name, i) => (
                  <SelectableRow
                    key={name}
                    id={reportRowId(name)}
                    selected={selected === name}
                    onSelect={() => setSelected(name)}
                    tabIndex={i === stopIdx ? 0 : -1}
                  >
                    <TableCell className="font-mono text-xs">
                      {/* 734: disclosure on a real button, not on the
                          <tr> (axe aria-conditional-attr); tabIndex -1
                          keeps the 448 roving stop on the row. */}
                      <RowDisclosureButton
                        expanded={selected === name}
                        controls={selected === name ? REPORT_DETAIL_ID : undefined}
                        label={`${name} — ${t('reports.detail')}`}
                        onToggle={() => setSelected(name)}
                      >
                        {name}
                      </RowDisclosureButton>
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
                  : `${t('common.loadMore')} (${reports.length})`}
              </Button>
            </div>
          ) : null}
          {list.error && reports.length > 0 ? (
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
        id={REPORT_DETAIL_ID}
        role="region"
        aria-label={selected ?? t('reports.detail')}
        ref={detailCardRef}
        tabIndex={-1}
        className="outline-none"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && selected !== null) {
            e.preventDefault();
            const closing = selected;
            setSelected(null);
            focusRowById(reportRowId(closing));
          }
        }}
      >
        <CardHeader>
          <CardTitle>{t('reports.detail')}</CardTitle>
        </CardHeader>
        <CardContent>
          {!selected ? (
            <EmptyBox>{t('reports.selectReport')}</EmptyBox>
          ) : detail.loading ? (
            <ListSkeleton rows={4} />
          ) : detail.error ? (
            <ErrorBox error={detail.error} onRetry={detail.reload} />
          ) : detail.data ? (
            <div
              key={selected}
              className="animate-in fade-in-50 slide-in-from-right-1 space-y-4 duration-200"
            >
              <div className="flex items-center gap-3">
                <Badge
                  variant="outline"
                  className={cn(
                    'font-mono',
                    toneClasses(
                      STATUS_TONE[detail.data.report.status] ?? 'warn',
                    ).badge,
                  )}
                >
                  {detail.data.report.status}
                </Badge>
                {detail.data.report.summary ? (
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {t('common.ok')} {detail.data.report.summary.ok} ·{' '}
                    {t('common.warn')} {detail.data.report.summary.warnings} ·{' '}
                    {t('common.fail')} {detail.data.report.summary.failures}
                  </span>
                ) : null}
              </div>
              {Array.isArray(detail.data.report.checks) ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-28">{t('reports.result')}</TableHead>
                      <TableHead>{t('common.name')}</TableHead>
                      <TableHead>{t('reports.summary')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {detail.data.report.checks.map((c) => (
                      <TableRow key={c.name}>
                        <TableCell className="font-mono">
                          <span
                            aria-hidden="true"
                            className={c.ok ? 'text-ok' : 'text-err'}
                          >
                            {c.ok ? '✓' : '✗'}
                          </span>{' '}
                          {c.ok ? t('reports.passed') : t('reports.failed')}
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          {c.name}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {c.detail}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
