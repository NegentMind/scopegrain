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
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { ChevronDown } from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  ToggleGroup,
  ToggleGroupItem,
} from '@/components/ui/toggle-group';
import {
  api,
  type ArtifactKind,
  type ArtifactSummary,
  type MalformedEntry,
} from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { usePagedList } from '@/lib/usePagedList';
import {
  EmptyBox,
  ErrorBox,
  ListSkeleton,
  ShortId,
} from '@/components/StatusBits';
import {
  hasRecentRovingIntent,
  RowDisclosureButton,
  SelectableRow,
  useRovingTabindex,
} from '@/components/SelectableRow';
import { DocListItem } from '@/components/DocListItem';
import { MalformedNote, malformedDetail } from '@/components/MalformedNote';
import { DocPanel } from '@/components/DocPanel';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { fmtDateTime, fmtRel } from '@/lib/format';
import { focusAndScroll, focusRowById } from '@/lib/focusDetail';
import { useLocale, useT, useTEnum } from '@/lib/i18n';
import {
  isExternalHref, Markdown, relativeLinkTarget, scrollToAnchor,
} from '@/components/Markdown';

const CHAIN_KINDS: ArtifactKind[] = ['spec', 'design', 'report'];
const OTHER_KINDS: ArtifactKind[] = [
  'migration',
  'research',
  'decision',
  'lesson',
  'handoff',
  'review',
];
const ALL_KINDS: ArtifactKind[] = [...CHAIN_KINDS, ...OTHER_KINDS];

type Selection =
  | { type: 'artifact'; id: string }
  // 499: doc identity is dir+name — the list payload carries `dir`
  // per doc (ArtifactDocSummary.dir), and two same-name docs in
  // canonical vs legacy dirs must not collide in row id, selection
  // or focus return.
  | { type: 'doc'; dir: string; name: string }
  | null;

// Row-id carrier of the dir+name identity (name is a bare filename
// slug, so `dir/name` is unambiguous). DocListItem receives this via
// its existing `id` prop; focusRowById resolves it by getElementById.
function docRowId(dir: string, name: string): string {
  return `artifact-doc-row-${dir}/${name}`;
}

export function ArtifactsView() {
  const t = useT();
  const te = useTEnum();
  const locale = useLocale();
  const [kind, setKind] = useState<ArtifactKind>('spec');
  const [sel, setSel] = useState<Selection>(null);
  const list = usePagedList<ArtifactSummary, MalformedEntry>({
    pageSize: 200,
    getKey: (a) => a.id,
    resetKey: kind,
    cacheKey: `paged:artifacts:${kind}`,
    fetchPage: async (limit, offset) => {
      const r = await api.artifacts(kind, limit, offset);
      return {
        items: r.artifacts, malformed: r.malformed, truncated: r.truncated,
        scanTruncated: r.scanTruncated === true,
      };
    },
  });
  const docs = useApi(() => api.artifactDocs(kind), [kind], `artifact-docs:${kind}`);
  const detail = useApi<ArtifactSummary | null>(
    () =>
      sel?.type === 'artifact'
        ? api.artifact(kind, sel.id).then((r) => r.artifact)
        : Promise.resolve(null),
    [kind, sel],
  );
  const roving = useRovingTabindex<HTMLTableSectionElement>();
  const docsRoving = useRovingTabindex<HTMLUListElement>('[data-slot="roving-row"]');

  // Uniform focus gate (BC-VI-009): steal focus only when a selection
  // appears from nothing — never on mount, never when switching types
  // or items with a detail already open. prevSel tracks the previous
  // committed selection (any kind), so artifact<->doc switches behave
  // identically in both directions.
  const [prevSel, setPrevSel] = useState<Selection>(null);
  useEffect(() => {
    setPrevSel(sel);
  }, [sel]);
  const detailCardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 506 P2-1: arrow-roving from no selection stamps the table
    // container — stand down so continuous arrowing never abandons
    // the rows; click/Enter still take the BC-VI-009 gate.
    if (prevSel === null && sel?.type === 'artifact'
      && !hasRecentRovingIntent(roving.ref.current)) {
      focusAndScroll(detailCardRef.current);
    }
  }, [sel, prevSel, roving.ref]);

  const closeArtifactDetail = () => {
    if (sel?.type !== 'artifact') return;
    const closing = sel.id;
    setSel(null);
    focusRowById(`artifact-row-${closing}`);
  };
  // DocPanel mounts per doc selection: only steal focus when the
  // selection came from nothing (BC-VI-009 uniform gate) — and, per
  // 506 P2-1, never when arrow-roving in the doc list stamped its
  // container with roving intent.
  const focusDocOnMount = prevSel === null && sel?.type === 'doc'
    && !hasRecentRovingIntent(docsRoving.ref.current);

  const closeDocDetail = () => {
    if (sel?.type !== 'doc') return;
    const closingId = docRowId(sel.dir, sel.name);
    setSel(null);
    focusRowById(closingId);
  };

  const all = list.items;
  const artifactCount = all.length;
  // Single tab stop on the visible selection, else the first row, so
  // filtering/reloading never orphans the table (BC-VI-013).
  const stopIdx = Math.max(0, all.findIndex(
    (x) => sel?.type === 'artifact' && x.id === sel.id));
  const docStopIdx = Math.max(0, (docs.data?.docs ?? []).findIndex(
    (d) => sel?.type === 'doc' && d.dir === sel.dir && d.name === sel.name));
  const malformed = list.malformed;
  const docCount = docs.data?.docs.length ?? 0;
  // Relative markdown links stay inside the view: anchors scroll, externals
  // open normally, a resolved doc link selects it in place; never touch the
  // router hash (a `#doc-...` hash fell through to Resumen).
  const handleDocInternalLink = (href: string): boolean => {
    if (scrollToAnchor(href)) return true;
    if (isExternalHref(href)) return false;
    const target = relativeLinkTarget(href).replace(/\/$/, '');
    if (target !== '') {
      const base = target.split('/').pop() ?? target;
      const match = docs.data?.docs.find((d) =>
        `${d.dir}/${d.name}` === target || d.name === target
        || d.name === base);
      if (match) setSel({ type: 'doc', dir: match.dir, name: match.name });
    }
    return true;
  };

  return (
    <div className="space-y-4">
      <ToggleGroup
        type="single"
        variant="outline"
        spacing={2}
        value={kind}
        onValueChange={(v) => {
          if (v) {
            setKind(v as ArtifactKind);
            setSel(null);
          }
        }}
        aria-label={t('artifacts.kind')}
        className="flex-wrap justify-start"
      >
        {ALL_KINDS.map((k) => (
          <ToggleGroupItem key={k} value={k} className="font-mono">
            {te('akind', k)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="min-w-0 space-y-4">
            <ErrorBoundary key={kind} compact region={t('artifacts.title')} locale={locale}>
            <Card>
              <CardHeader>
                <CardTitle className="font-mono">{kind}</CardTitle>
                <CardDescription>
                  {artifactCount} {t('artifacts.count')}
                  {kind === 'spec' || kind === 'design' || kind === 'report'
                    ? ' · ' + t('artifacts.chain')
                    : ''}
                  {(list.truncated || list.scanTruncated) ? t('common.truncatedByApi') : ''}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {list.loading ? (
                  <ListSkeleton />
                ) : list.error && all.length === 0 ? (
                  <ErrorBox error={list.error} onRetry={list.reload} />
                ) : artifactCount === 0 ? (
                  <EmptyBox hint={t('artifacts.emptyHint')}>{t('artifacts.empty')}</EmptyBox>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-20">{t('common.id')}</TableHead>
                        <TableHead>{t('common.title')}</TableHead>
                        <TableHead>{t('artifacts.view')}</TableHead>
                        <TableHead className="hidden md:table-cell">{t('artifacts.created')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody {...roving}>
                      {list.items.map((a, i) => (
                        <SelectableRow
                          key={a.id}
                          id={`artifact-row-${a.id}`}
                          selected={sel?.type === 'artifact' && sel.id === a.id}
                          onSelect={() => setSel({ type: 'artifact', id: a.id })}
                          tabIndex={i === stopIdx ? 0 : -1}
                          className="animate-in fade-in-50 duration-200"
                        >
                          <TableCell className="whitespace-nowrap">
                            {/* 734: disclosure on a real button, not on
                                the <tr> (axe aria-conditional-attr);
                                tabIndex -1 keeps the 448 roving stop on
                                the row. */}
                            <RowDisclosureButton
                              expanded={sel?.type === 'artifact' && sel.id === a.id}
                              controls={
                                sel?.type === 'artifact' && sel.id === a.id
                                  ? 'artifact-detail'
                                  : undefined
                              }
                              label={`${a.id.slice(0, 8)} — ${t('artifacts.detail')}: ${a.title}`}
                              onToggle={() => setSel({ type: 'artifact', id: a.id })}
                            >
                              <ShortId id={a.id} />
                            </RowDisclosureButton>
                          </TableCell>
                          <TableCell className="font-medium">{a.title}</TableCell>
                          <TableCell className="whitespace-nowrap font-mono tabular-nums text-xs">
                            v{a.schemaVersion}
                          </TableCell>
                          <TableCell className="hidden whitespace-nowrap tabular-nums text-xs text-muted-foreground md:table-cell">
                            <span title={fmtDateTime(a.createdAt, locale)}>
                              {fmtRel(a.createdAt, locale)}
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
                        : `${t('common.loadMore')} (${all.length})`}
                    </Button>
                  </div>
                ) : null}
                {list.error && all.length > 0 ? (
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

            <ErrorBoundary key={kind} compact region={t('artifacts.docs')} locale={locale}>
            <Card>
              <CardHeader>
                <CardTitle>{t('artifacts.docs')}</CardTitle>
                <CardDescription>
                  {docCount} {t('artifacts.docCount')}
                  {docs.data?.truncated ? t('common.truncatedByApi') : ''}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {docs.loading ? (
                  <ListSkeleton />
                ) : docs.error ? (
                  <ErrorBox error={docs.error} onRetry={docs.reload} />
                ) : docCount === 0 ? (
                  <EmptyBox>{t('artifacts.docEmpty')}</EmptyBox>
                ) : (
                  <ScrollArea className="max-h-80">
                    <ul className="space-y-1.5" {...docsRoving}>
                      {(docs.data?.docs ?? []).map((d, i) => (
                        <li key={`${d.dir}/${d.name}`}>
                          <DocListItem
                            tabIndex={i === docStopIdx ? 0 : -1}
                            id={docRowId(d.dir, d.name)}
                            expanded={sel?.type === 'doc' && sel.dir === d.dir && sel.name === d.name}
                            controlsId={
                              sel?.type === 'doc' && sel.dir === d.dir && sel.name === d.name
                                ? 'artifact-doc-detail'
                                : undefined
                            }
                            selected={sel?.type === 'doc' && sel.dir === d.dir && sel.name === d.name}
                            onSelect={() => setSel({ type: 'doc', dir: d.dir, name: d.name })}
                            title={d.title}
                            subtitle={`${d.dir}/${d.name}`}
                            badge={
                              d.status ? (
                                <Badge variant="outline" className="shrink-0 font-mono text-2xs">
                                  {te('astatus', d.status)}
                                </Badge>
                              ) : null
                            }
                            meta={d.date ?? fmtDateTime(d.updatedAt, locale)}
                          />
                        </li>
                      ))}
                    </ul>
                  </ScrollArea>
                )}
              </CardContent>
            </Card>
            </ErrorBoundary>
          </div>

          <ErrorBoundary
            key={sel === null ? 'none' : sel.type === 'doc' ? `doc:${sel.dir}/${sel.name}` : `artifact:${sel.id}`}
            compact
            region={t('artifacts.detail')}
            locale={locale}
          >
          {sel?.type === 'doc' ? (
            <ArtifactDocPanel
              key={`${sel.dir}/${sel.name}`}
              kind={kind}
              dir={sel.dir}
              name={sel.name}
              focusOnMount={focusDocOnMount}
              onClose={closeDocDetail}
              onInternalLink={handleDocInternalLink}
            />
          ) : (
            <Card
              id="artifact-detail"
              role="region"
              aria-label={sel?.type === 'artifact'
                ? `${t('artifacts.detail')}: ${all.find((a) => a.id === sel.id)?.title ?? sel.id}`
                : t('artifacts.detail')}
              ref={detailCardRef}
              tabIndex={-1}
              className="min-w-0 self-start outline-none"
              onKeyDown={(e) => {
                if (e.key === 'Escape' && sel?.type === 'artifact') {
                  e.preventDefault();
                  closeArtifactDetail();
                }
              }}
            >
              <CardHeader>
                <CardTitle>{t('artifacts.detail')}</CardTitle>
                <CardDescription>
                  {sel === null
                    ? t('artifacts.selectArtifact')
                    : <ShortId id={sel.id} />}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {!sel ? (
                  <EmptyBox title={t('artifacts.selectArtifact')}>
                    {t('artifacts.selectPromptFull')}
                  </EmptyBox>
                ) : detail.loading ? (
                  <ListSkeleton rows={3} />
                ) : detail.error ? (
                  <ErrorBox error={detail.error} onRetry={detail.reload} />
                ) : detail.data ? (
                  <div
                    key={sel.id}
                    className="animate-in fade-in-50 slide-in-from-right-1 duration-200"
                  >
                    <ArtifactPanel
                      artifact={detail.data}
                      onInternalLink={handleDocInternalLink}
                    />
                  </div>
                ) : null}
              </CardContent>
            </Card>
          )}
          </ErrorBoundary>
        </div>
    </div>
  );
}

function ArtifactDocPanel({
  kind,
  dir,
  name,
  focusOnMount = false,
  onClose,
  onInternalLink,
}: {
  kind: ArtifactKind;
  dir: string;
  name: string;
  focusOnMount?: boolean;
  onClose: () => void;
  onInternalLink?: (href: string) => boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const doc = useApi(
    () => api.artifactDoc(kind, name, dir),
    [kind, dir, name],
    `artifact-doc:${kind}:${dir}/${name}`,
  );
  // lg-only height cap: below lg the stacked panel scrolls with the
  // page (single scroll axis, BC-VI-010); the grid is already 2-col at lg.
  return (
    <DocPanel
      id="artifact-doc-detail"
      focusOnMount={focusOnMount}
      onClose={onClose}
      closeLabel={t('common.close')}
      title={name}
      description={
        doc.data
          ? `${doc.data.dir}/${doc.data.name} · ${doc.data.bytes} B · ${fmtDateTime(doc.data.updatedAt, locale)}${doc.data.docTruncated ? ` ${t('artifacts.bodyTruncated')}` : ''}`
          : undefined
      }
      className="min-w-0 animate-in fade-in-50 slide-in-from-right-1 self-start duration-200 lg:max-h-[36rem]"
    >
      {doc.loading ? (
        <ListSkeleton rows={3} />
      ) : doc.error ? (
        <ErrorBox error={doc.error} onRetry={doc.reload} />
      ) : doc.data ? (
        <Markdown onInternalLink={onInternalLink}>{doc.data.doc}</Markdown>
      ) : null}
    </DocPanel>
  );
}

function ArtifactPanel({
  artifact,
  onInternalLink,
}: {
  artifact: ArtifactSummary;
  onInternalLink?: (href: string) => boolean;
}) {
  const t = useT();
  const te = useTEnum();
  const locale = useLocale();
  const data = artifact.data as Record<string, unknown> | null;
  const dataRecord = data !== null && typeof data === 'object'
    && !Array.isArray(data) ? data : null;
  // Generic structured-data view (BC-VD-008): every kind's `data` is
  // visible, not only design's. Design keeps its specific binding
  // render above, so its two keys are excluded here to avoid duplication.
  const genericEntries = dataRecord
    ? Object.entries(dataRecord).filter(([k]) =>
        !(artifact.kind === 'design' && (k === 'specId' || k === 'specDigest')))
    : [];
  const showGeneric = genericEntries.length > 0
    || (dataRecord === null && data !== null && data !== undefined)
    || (dataRecord !== null && artifact.kind !== 'design'
      && Object.keys(dataRecord).length === 0);
  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary" className="font-mono">
          {te('akind', artifact.kind)}
        </Badge>
        <Badge variant="secondary" className="font-mono tabular-nums">
          v{artifact.schemaVersion}
        </Badge>
        {/* created column is hidden below md in the list; the detail
            keeps it reachable in the stacked layout (BC-VI-010). */}
        <span
          className="text-xs text-muted-foreground"
          title={fmtDateTime(artifact.createdAt, locale)}
        >
          <span className="sr-only">{t('tasks.created')}: </span>
          {fmtRel(artifact.createdAt, locale)}
        </span>
      </div>
      <section aria-label={t('artifacts.body')}>
        <div className="max-h-[36rem] overflow-auto rounded-md border bg-muted/50 p-3">
          <Markdown onInternalLink={onInternalLink}>{artifact.body}</Markdown>
        </div>
        {artifact.bodyTruncated ? (
          <p className="mt-1 text-xs text-muted-foreground">
            {t('artifacts.bodyTruncated')}
          </p>
        ) : null}
      </section>
      {dataRecord && artifact.kind === 'design' ? (
        <section aria-label={t('artifacts.specBinding')} className="text-xs">
          <h4 className="mb-1 font-medium uppercase text-muted-foreground">
            {t('artifacts.specBinding')}
          </h4>
          <p className="break-all font-mono">
            {t('artifacts.field.specId')} {String(dataRecord.specId ?? '—')}
          </p>
          {/* 509 (5): full digest as visible text (break-all wraps it
              at narrow widths) — never sr-only + title-attr only. */}
          <p className="break-all font-mono text-muted-foreground">
            {t('artifacts.field.specDigest')}{' '}
            <span>{String(dataRecord.specDigest ?? '—')}</span>
          </p>
        </section>
      ) : null}
      {showGeneric ? (
        <section aria-label={t('artifacts.data')}>
          <Collapsible defaultOpen>
            <CollapsibleTrigger className="group flex items-center gap-1 text-xs font-medium uppercase text-muted-foreground hover:text-foreground">
              <ChevronDown className="size-3.5 transition-transform group-data-[state=closed]:-rotate-90" />
              {t('artifacts.data')}
            </CollapsibleTrigger>
            <CollapsibleContent>
              {dataRecord ? (
                genericEntries.length === 0 ? (
                  <pre className="mt-2 max-h-64 overflow-auto rounded-md border bg-muted/50 p-2 font-mono text-xs whitespace-pre-wrap break-all">{'{}'}</pre>
                ) : (
                <dl className="mt-2 max-h-96 space-y-1 overflow-auto text-xs">
                  {genericEntries.map(([k, v]) => (
                    <div key={k} className="flex gap-2">
                      <dt className="max-w-40 shrink-0 font-mono break-all">{k}</dt>
                      <dd className="min-w-0 break-words">
                        {v === null || typeof v !== 'object' ? (
                          String(v ?? '—')
                        ) : (
                          <pre className="max-h-64 overflow-auto rounded-md border bg-muted/50 p-2 font-mono whitespace-pre-wrap break-all">
                            {JSON.stringify(v, null, 2)}
                          </pre>
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
                )
              ) : (
                <pre className="mt-2 max-h-64 overflow-auto rounded-md border bg-muted/50 p-2 font-mono text-xs whitespace-pre-wrap break-all">
                  {JSON.stringify(data, null, 2)}
                </pre>
              )}
            </CollapsibleContent>
          </Collapsible>
        </section>
      ) : null}
      {artifact.references.length > 0 ? (
        <section aria-label={t('artifacts.references')}>
          <h4 className="mb-1 text-xs font-medium uppercase text-muted-foreground">
            {t('artifacts.references')}
          </h4>
          <ul className="list-inside list-disc font-mono text-xs">
            {artifact.references.map((r) => (
              <li key={r} className="break-all">
                {r}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
