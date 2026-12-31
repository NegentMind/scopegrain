import { useEffect, useMemo, useState } from 'react';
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
  type CaptureItem,
  type ListOrder,
  type MalformedEntry,
} from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { usePagedList } from '@/lib/usePagedList';
import { useLocale, useT, useTEnum } from '@/lib/i18n';
import {
  EmptyBox,
  ErrorBox,
  ListSkeleton,
  OwnershipBadge,
  ShortId,
  SortOrderToggle,
} from '@/components/StatusBits';
import { MalformedNote, malformedDetail } from '@/components/MalformedNote';
import { DocPanel } from '@/components/DocPanel';
import {
  RowDisclosureButton,
  SelectableRow,
  useRovingTabindex,
} from '@/components/SelectableRow';
import { fmtDateTime, fmtRel } from '@/lib/format';
import { focusRowById } from '@/lib/focusDetail';

function Field({ label, children }: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm">{children}</dd>
    </div>
  );
}

function CaptureDetail({ capture, areaNames, onClose }: {
  capture: CaptureItem;
  areaNames: Map<string, string>;
  onClose: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const record = capture.record;
  // 705: the API returns `summary` clean at the origin — no embedded
  // truncation marker to strip (contract pinned in
  // tests/api-captures.test.mjs). `summaryTruncated` is the sole signal,
  // so this view only appends its single '…' below.
  const summaryText = record?.summary ?? '';
  return (
    <DocPanel
      title={record ? record.title : t('captures.unreadable')}
      description={
        <span className="font-mono">
          {capture.id}
          {record ? ` · ${record.kind} ${t('common.revision')} ${record.revision}` : ''}
        </span>
      }
      onClose={onClose}
      closeLabel={t('common.close')}
      id="capture-detail"
      focusOnMount
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <OwnershipBadge status={capture.status} />
          <Badge variant="outline">
            {capture.ownershipConfirmed
              ? t('captures.ownershipConfirmed')
              : t('captures.ownershipUnconfirmed')}
          </Badge>
          {record ? (
            <Badge variant="secondary" className="font-mono">
              {record.category}
            </Badge>
          ) : null}
        </div>
        {capture.error ? (
          <p className="font-mono text-xs text-destructive">
            {capture.error.code}: {capture.error.message}
          </p>
        ) : null}
        {record ? (
          <dl className="grid gap-4 sm:grid-cols-2">
            <Field label={t('captures.summary')}>
              <span>
                {summaryText}
                {record.summaryTruncated ? '…' : ''}
              </span>
            </Field>
            <Field label={t('captures.provenance')}>
              <span className="font-mono text-xs">
                {record.provenance.basis} · {record.provenance.origin}
              </span>
            </Field>
            <Field label={t('captures.subject')}>
              {record.subjectId ?? t('common.none')}
            </Field>
            <Field label={t('captures.supersedes')}>
              {record.supersedes
                ? <span className="font-mono text-xs break-all">{record.supersedes}</span>
                : t('common.none')}
            </Field>
            <Field label={t('common.areas')}>
              {capture.scope && capture.scope.areaIds.length > 0 ? (
                <span className="flex flex-wrap gap-1">
                  {capture.scope.areaIds.map((id) => (
                    <Badge key={id} variant="secondary" className="font-mono text-xs">
                      {areaNames.get(id) ?? id}
                    </Badge>
                  ))}
                </span>
              ) : t('common.none')}
            </Field>
            <Field label={t('common.captured')}>
              <span title={fmtDateTime(record.capturedAt, locale)}>
                {fmtRel(record.capturedAt, locale)}
              </span>
            </Field>
            <Field label={t('captures.locator')}>
              {capture.locator ? (
                <>
                  <span className="block font-mono text-xs break-all">
                    {t('common.op')} {capture.locator.operationId}
                  </span>
                  <span className="block font-mono text-xs break-all">
                    {t('common.event')} {capture.locator.eventId}
                  </span>
                </>
              ) : t('common.none')}
            </Field>
          </dl>
        ) : null}
      </div>
    </DocPanel>
  );
}

export function CapturesView() {
  const t = useT();
  const te = useTEnum();
  const locale = useLocale();
  const [order, setOrder] = useState<ListOrder>('desc');
  const list = usePagedList<CaptureItem, MalformedEntry>({
    pageSize: 200,
    getKey: (c) => c.id,
    resetKey: order,
    cacheKey: `paged:captures:${order}`,
    fetchPage: async (limit, offset) => {
      const r = await api.captures(limit, offset, order);
      return {
        items: r.captures, malformed: r.malformed, truncated: r.truncated,
        scanTruncated: r.scanTruncated === true,
      };
    },
  });
  const workspace = useApi(() => api.workspace(), [], 'workspace');
  const [openId, setOpenId] = useState<string | null>(null);
  const roving = useRovingTabindex<HTMLTableSectionElement>();

  const areaNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const area of workspace.data?.workspace?.areas ?? []) {
      map.set(area.id, area.name);
    }
    return map;
  }, [workspace.data]);

  const captures = list.items;
  const malformed = list.malformed;
  // Category filter over loaded captures (BC-VI-027): rule proposals are
  // captures with category 'rule'; the Catalog hint sends users here.
  const [category, setCategory] = useState('');
  const categories = useMemo(
    () => [...new Set(
      captures.flatMap((c) => (c.record ? [c.record.category] : [])),
    )].sort(),
    [captures],
  );
  const filteredCaptures = category
    ? captures.filter((c) => c.record?.category === category)
    : captures;
  const stopIdx = Math.max(
    0,
    filteredCaptures.findIndex((c) => c.id === openId),
  );
  const selected = captures.find((c) => c.id === openId) ?? null;
  const toggleCapture = (id: string) => {
    if (openId === id) {
      setOpenId(null);
      focusRowById(`capture-row-${id}`);
    } else {
      setOpenId(id);
    }
  };
  // 345: a reload that removes the open capture resolves `selected` to
  // null (the panel unmounts and the first row regains the tab stop).
  // Clear the stale openId too, so a later reappearance of the same id
  // neither reopens the panel nor steals focus into it — DocPanel's
  // focusOnMount here is unconditional, with no fresh-open gate.
  useEffect(() => {
    if (openId && !list.loading && !selected) setOpenId(null);
  }, [openId, selected, list.loading]);
  const byStatus = new Map<string, number>();
  for (const c of captures) {
    byStatus.set(c.status, (byStatus.get(c.status) ?? 0) + 1);
  }

  return (
    <div>
      <Card>
        <CardHeader>
          <CardTitle>{t('captures.title')}</CardTitle>
          <CardDescription>
            {t('captures.description')}
            {(list.truncated || list.scanTruncated) ? t('common.truncatedByApi') : ''}
          </CardDescription>
          {/* The toggle stays mounted even while empty/reloading so
              flipping order never drops focus (BC-VI-012 review P1). */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <SortOrderToggle order={order} onChange={setOrder} />
            <select
              aria-label={t('captures.category')}
              value={category}
              onChange={(e) => {
                const next = e.target.value;
                setCategory(next);
                // Review P3: close a detail whose row the new filter
                // hides, instead of leaving an orphaned panel whose
                // close would try to focus a filtered-out row. Focus
                // stays on this select (the triggering control).
                if (openId && next
                  && !captures.some(
                    (c) => c.id === openId && c.record?.category === next)) {
                  setOpenId(null);
                }
              }}
              className="h-8 rounded-md border bg-background px-2 text-xs"
            >
              <option value="">{t('captures.allCategories')}</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
            {captures.length > 0 ? (
              <>
                <span className="text-xs font-medium tabular-nums">
                  {captures.length}{(list.truncated || list.scanTruncated) ? '+' : ''} {captures.length === 1 && !(list.truncated || list.scanTruncated) ? t('captures.countSingular') : t('captures.countPlural')}
                </span>
                {[...byStatus.entries()].map(([status, count]) => (
                  <Badge key={status} variant="secondary" className="font-mono text-xs">
                    {te('cap', status)}: {count}{(list.truncated || list.scanTruncated) ? '+' : ''}
                  </Badge>
                ))}
              </>
            ) : null}
          </div>
        </CardHeader>
        <CardContent>
          {list.loading && captures.length === 0 ? (
            <ListSkeleton />
          ) : list.error && captures.length === 0 ? (
            <ErrorBox error={list.error} onRetry={list.reload} />
          ) : captures.length === 0 ? (
            <EmptyBox hint={t('captures.emptyHint')}>{t('captures.empty')}</EmptyBox>
          ) : filteredCaptures.length === 0 ? (
            <EmptyBox hint={t('captures.noCategoryHint')}>{t('captures.noCategoryMatch')}</EmptyBox>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-20">{t('common.id')}</TableHead>
                  <TableHead>{t('captures.proof')}</TableHead>
                  <TableHead>{t('captures.category')}</TableHead>
                  <TableHead>{t('common.title')}</TableHead>
                  <TableHead className="hidden md:table-cell">{t('common.areas')}</TableHead>
                  <TableHead className="hidden md:table-cell">{t('common.captured')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody {...roving}>
                {filteredCaptures.map((c, i) => (
                  <SelectableRow
                    key={c.id}
                    id={`capture-row-${c.id}`}
                    selected={openId === c.id}
                    onSelect={() => toggleCapture(c.id)}
                    tabIndex={i === stopIdx ? 0 : -1}
                  >
                    <TableCell className="whitespace-nowrap">
                      {/* 734: disclosure on a real button, not on the
                          <tr> (axe aria-conditional-attr); tabIndex -1
                          keeps the 448 roving stop on the row. */}
                      <RowDisclosureButton
                        expanded={openId === c.id}
                        controls={openId === c.id ? 'capture-detail' : undefined}
                        label={`${c.id.slice(0, 8)} — ${t('captures.titleSingular')}`}
                        onToggle={() => toggleCapture(c.id)}
                      >
                        <ShortId id={c.id} />
                      </RowDisclosureButton>
                    </TableCell>
                    <TableCell>
                      <OwnershipBadge status={c.status} />
                    </TableCell>
                    <TableCell>
                      {c.record ? (
                        <Badge variant="secondary" className="font-mono">
                          {c.record.category}
                        </Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">{t('common.none')}</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {c.record ? (
                        <span className="font-medium">{c.record.title}</span>
                      ) : (
                        <span className="font-mono text-xs text-destructive">
                          {c.error?.code ?? t('captures.unreadable')}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="hidden font-mono tabular-nums text-xs text-muted-foreground md:table-cell">
                      {c.scope ? c.scope.areaIds.length : t('common.none')}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap tabular-nums text-xs text-muted-foreground md:table-cell">
                      {c.record ? (
                        <span title={fmtDateTime(c.record.capturedAt, locale)}>
                          {fmtRel(c.record.capturedAt, locale)}
                        </span>
                      ) : t('common.none')}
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
                  : `${t('common.loadMore')} (${captures.length})`}
              </Button>
            </div>
          ) : null}
          {list.error && captures.length > 0 ? (
            <div className="pt-3">
              <ErrorBox error={list.error} onRetry={list.reload} />
            </div>
          ) : null}
          <MalformedNote
            count={malformed.length}
            details={malformed.map(malformedDetail)}
          />
          {captures.length > 0 && !selected ? (
            <p className="pt-3 text-xs text-muted-foreground">
              {t('captures.selectHint')}
            </p>
          ) : null}
        </CardContent>
      </Card>
      {selected ? (
        <div className="animate-in fade-in-50 slide-in-from-right-1 mt-4 duration-200">
          <CaptureDetail
            capture={selected}
            areaNames={areaNames}
            onClose={() => {
              const closing = selected.id;
              setOpenId(null);
              focusRowById(`capture-row-${closing}`);
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
