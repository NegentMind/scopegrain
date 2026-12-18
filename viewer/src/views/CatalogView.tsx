import {
  Fragment, useEffect, useMemo, useRef, useState,
} from 'react';
import { AlertTriangle, X } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from '@/components/ui/alert';
import {
  Card, CardContent,
} from '@/components/ui/card';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  ToggleGroup,
  ToggleGroupItem,
} from '@/components/ui/toggle-group';
import {
  api,
  type CatalogDepKey,
  type CatalogEntry,
  type RuleIndexItem,
} from '@/lib/api';
import { navigate } from '@/lib/hashRoute';
import { focusRowById } from '@/lib/focusDetail';
import { handleRovingKeys, useRovingTabindex } from '@/components/SelectableRow';
import { normalizeForSearch } from '@/lib/format';
import { toneClasses, type Tone } from '@/lib/tones';
import { cn } from '@/lib/utils';
import { buildDocIndex, resolveDocRef } from '@/lib/docIndex';
import { Markdown } from '@/components/Markdown';
import { useApi } from '@/lib/useApi';
import { useT, useLocale } from '@/lib/i18n';
import { CATALOG_DESC_ES } from '@/lib/catalogEs';
import {
  DebouncedLiveRegion,
  EmptyBox,
  ErrorBox,
  ListSkeleton,
} from '@/components/StatusBits';

const KIND_ORDER = [
  'command', 'agent', 'skill', 'prompt', 'rule', 'reference', 'profile', 'mcp',
];

const DEP_KEYS: CatalogDepKey[] = [
  'agents', 'skills', 'rules', 'references', 'prompts', 'mcps',
];

// Catalog tab-stop model (506 P2-2): the per-row toggle buttons (entry
// rows here, rule-id buttons in RulesPanel) form ONE roving stop per
// table — ArrowDown/ArrowUp/Home/End move focus between toggles only
// (focusOnly: expanding/navigating stays deliberate Enter/click, never
// an arrow side effect). Documented per-row exception: the binding
// chips in Bindings (and the `+n` overflow buttons) keep their own tab
// stops — each chip is a distinct navigate-to-bound-doc action, not
// row activation, so collapsing them into the toggle stop would hide
// reachable actions. Actions inside an expanded doc panel likewise
// keep their own stops.
const CATALOG_TOGGLE_SELECTOR = '[data-slot="catalog-row-toggle"]';

function BindingsGroup({
  dk,
  ids,
  onNavigate,
}: {
  dk: CatalogDepKey;
  ids: string[];
  onNavigate?: (kind: string, id: string) => void;
}) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const CHIP_CAP = 3;
  const rest = ids.slice(CHIP_CAP);
  const chip = (id: string) => (
    <button
      key={id}
      type="button"
      title={t('catalog.viewDoc')}
      className="rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
      onClick={() => onNavigate?.(dk.slice(0, -1), id)}
    >
      {/* 509 (3)+(6): the binding id is visible text (expanded from the
          +n overflow by keyboard); long ids reflow under the badge base
          h-5/overflow-hidden/whitespace-nowrap instead of clipping. */}
      <Badge
        variant="secondary"
        className="h-auto max-w-full whitespace-normal break-all font-mono text-xs hover:bg-accent"
      >
        {id}
      </Badge>
    </button>
  );
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span className="text-xs text-muted-foreground">
        {t(`catalog.dep.${dk}`)}:
      </span>
      {ids.slice(0, CHIP_CAP).map(chip)}
      {rest.length > 0 ? (
        <>
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={`+${rest.length} ${t(`catalog.dep.${dk}`)}`}
            className="rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => setExpanded((e) => !e)}
          >
            <Badge
              variant="outline"
              className="font-mono text-xs hover:bg-accent"
            >
              +{rest.length}
            </Badge>
          </button>
          {expanded ? rest.map(chip) : null}
        </>
      ) : null}
    </span>
  );
}

function Bindings({
  entry,
  onNavigate,
}: {
  entry: CatalogEntry;
  onNavigate?: (kind: string, id: string) => void;
}) {
  const t = useT();
  const groups = DEP_KEYS.filter(
    (dk) => Array.isArray(entry[dk]) && entry[dk]!.length > 0,
  );
  if (groups.length === 0) {
    return <span className="text-muted-foreground">{t('common.none')}</span>;
  }
  // Cap visible chips per dep group (audit P2-09): the full binding list
  // was a wall of badges; the overflow collapses into a `+n` button that
  // expands the remaining ids in place (BC-VI-025).
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      {groups.map((dk) => (
        <BindingsGroup
          key={dk}
          dk={dk}
          ids={entry[dk]!}
          onNavigate={onNavigate}
        />
      ))}
    </div>
  );
}

// Draft persistence (BC-VI-005) lived here while the catalog was editable;
// the viewer is read-only now (owner decision 2026-12-17) and editing moved
// to the CLI, so no draft state exists.

function DocPanel({
  kind,
  id,
  onInternalLink,
  onClose,
}: {
  kind: string;
  id: string;
  onInternalLink?: (href: string) => boolean;
  // 499 point (3), decided: Escape in the read panel folds the row via
  // this callback (parent owns `open`) and returns focus to the row
  // toggle instead of leaving Escape a silent no-op.
  onClose?: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const { data, loading, error, reload } = useApi(
    () => api.catalogDoc(kind, id, locale),
    [kind, id, locale],
    `catalog-doc:${kind}:${id}:${locale}`,
  );
  const panelRef = useRef<HTMLDivElement>(null);
  // 499: only Escape originating inside this panel folds it, and never
  // over an event a descendant already consumed.
  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const target = e.target as Node | null;
      if (!target || !panelRef.current?.contains(target)) return;
      e.preventDefault();
      onClose();
      focusRowById(`catalog-toggle-${id}`);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, id]);

  if (loading) return <ListSkeleton label={t('common.loading')} />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data?.doc) {
    return <EmptyBox>{t('catalog.docMissing')}</EmptyBox>;
  }
  const d = data.doc;

  return (
    <div ref={panelRef} className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-mono text-xs text-muted-foreground">
          {d.path} · {d.bytes} B
          {d.sha256 ? ` · sha256:${d.sha256.slice(0, 12)}…` : ''}
          {d.truncated ? ` · ${t('catalog.docTruncated')}` : ''}
        </div>
        {locale === 'es' && d.locale === 'en' ? (
          <div role="status" className="text-xs text-warn">
            {t('catalog.docCanonical')}
          </div>
        ) : null}
      </div>
      <div className="max-h-[32rem] overflow-auto rounded-md border bg-muted/30 p-4">
        <Markdown onInternalLink={onInternalLink}>{d.body}</Markdown>
      </div>
    </div>
  );
}

const RULE_STATUS_TONE: Record<string, Tone> = {
  active: 'ok',
  proposed: 'info',
  archived: 'neutral',
};

// Rules index panel (read-only): the lifecycle surface the workspace
// catalog + local overlay expose — hydrated meta, never the rule body
// (that stays behind the catalog doc panel). A rule whose bytes drifted
// or whose frontmatter failed closed lands in `malformed` with its
// code; the index never fabricates a status for it.
function RulesPanel({
  onOpenDoc,
  onOpenCaptures,
}: {
  onOpenDoc: (id: string) => void;
  onOpenCaptures: () => void;
}) {
  const t = useT();
  // Hook before the loading/error early returns below (506 P2-2).
  const rulesRoving = useRovingTabindex<HTMLTableSectionElement>(
    CATALOG_TOGGLE_SELECTOR);
  const { data, loading, error, reload } = useApi(() => api.rulesIndex(), [], 'rules');
  if (loading) return <ListSkeleton label={t('common.loading')} />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const items = data?.rules?.items ?? [];
  const malformed = data?.rules?.malformed ?? [];
  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">{t('catalog.rules.title')}</h2>
            <p className="text-xs text-muted-foreground">
              {t('catalog.rules.desc')}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={onOpenCaptures}
            title={t('catalog.rules.capturesHint')}
          >
            {t('catalog.rules.openCaptures')}
          </Button>
        </div>
        {malformed.length > 0 ? (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>{t('catalog.rules.malformedTitle')}</AlertTitle>
            <AlertDescription className="font-mono text-xs">
              {malformed.map((m) => `${m.id} (${m.code})`).join(' · ')}
            </AlertDescription>
          </Alert>
        ) : null}
        {items.length === 0 ? (
          <EmptyBox>{t('catalog.rules.empty')}</EmptyBox>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-56">{t('common.id')}</TableHead>
                <TableHead>{t('catalog.rules.status')}</TableHead>
                <TableHead>{t('catalog.rules.origin')}</TableHead>
                <TableHead>{t('catalog.rules.activation')}</TableHead>
                <TableHead>{t('catalog.rules.enforcement')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody {...rulesRoving}>
              {items.map((r: RuleIndexItem, i: number) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        data-slot="catalog-row-toggle"
                        tabIndex={i === 0 ? 0 : -1}
                        onKeyDown={(ev) => handleRovingKeys(
                          ev, CATALOG_TOGGLE_SELECTOR, { focusOnly: true })}
                        onClick={() => onOpenDoc(r.id)}
                        aria-label={`${t('catalog.viewDoc')}: ${r.id}`}
                        title={t('catalog.viewDoc')}
                        className="focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <Badge variant="outline" className="font-mono">
                          {r.id}
                        </Badge>
                      </button>
                      {r.overlay === 'local' ? (
                        <Badge
                          variant="secondary"
                          className="font-mono text-xs"
                        >
                          {t('catalog.rules.local')}
                        </Badge>
                      ) : null}
                      {r.category ? (
                        <Badge variant="secondary" className="text-xs">
                          {r.category}
                        </Badge>
                      ) : null}
                    </div>
                    {r.path ? (
                      <div className="mt-0.5 font-mono text-xs text-muted-foreground">
                        {r.path}
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <span
                      className={cn(
                        'inline-flex rounded-md border px-1.5 py-0.5 text-xs font-medium',
                        toneClasses(RULE_STATUS_TONE[r.status ?? ''] ?? 'warn').badge,
                      )}
                    >
                      {r.status ?? t('common.none')}
                    </span>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {r.origin ?? t('common.none')}
                  </TableCell>
                  <TableCell>
                    {r.activation?.globs?.length ? (
                      <div className="flex max-w-xs flex-wrap gap-1">
                        {r.activation.globs.slice(0, 3).map((g) => (
                          <Badge
                            key={g}
                            variant="secondary"
                            className="font-mono text-xs"
                          >
                            {g}
                          </Badge>
                        ))}
                        {r.activation.globs.length > 3 ? (
                          <span className="text-xs text-muted-foreground">
                            +{r.activation.globs.length - 3}
                          </span>
                        ) : null}
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {t('catalog.rules.transversal')}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">
                    <span
                      className={cn(
                        toneClasses(r.enforcement?.level === 'strict' ? 'warn' : 'neutral').text,
                      )}
                    >
                      {r.enforcement?.level ?? t('common.none')}
                    </span>
                    {r.enforcement?.verificationRef ? (
                      <div className="mt-0.5 font-mono text-xs text-muted-foreground">
                        {r.enforcement.verificationRef}
                      </div>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {data?.rules?.truncated ? (
          <p className="text-xs text-muted-foreground">
            {t('catalog.docTruncated')}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function CatalogView() {
  const t = useT();
  const locale = useLocale();
  const { data, loading, error, reload } = useApi(() => api.catalog(), [], 'catalog');
  const [kind, setKind] = useState<string>('command');
  const desc = useMemo(() => {
    if (locale !== 'es') return (e: CatalogEntry) => e.description;
    return (e: CatalogEntry) =>
      CATALOG_DESC_ES[`${kind}:${e.id}`] ?? e.description;
  }, [locale, kind]);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  // 506 P2-2: one roving stop for the entry-toggle column (see the
  // CATALOG_TOGGLE_SELECTOR note); attached to the entries TableBody.
  const entriesRoving = useRovingTabindex<HTMLTableSectionElement>(
    CATALOG_TOGGLE_SELECTOR);

  const docIndex = useMemo(
    () => buildDocIndex(data?.catalog?.entries ?? {}),
    [data],
  );

  const navigateDoc = (targetKind: string, id: string) => {
    setKind(targetKind);
    setQ('');
    setOpen(id);
    requestAnimationFrame(() => {
      const reduced =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      document
        .getElementById(`catalog-row-${id}`)
        ?.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
    });
  };

  const handleRowToggle = (id: string) => {
    setOpen(open === id ? null : id);
  };

  const handleKindChange = (v: string) => {
    if (!v) return;
    setKind(v);
  };

  const handleInternalLink = (href: string): boolean => {
    const ref = resolveDocRef(href, docIndex);
    if (!ref) return false;
    navigateDoc(ref.kind, ref.id);
    return true;
  };

  const kindEntries = useMemo(
    () => data?.catalog?.entries?.[kind] ?? [],
    [data, kind],
  );
  const entries = useMemo(() => {
    const needle = normalizeForSearch(q.trim());
    if (!needle) return kindEntries;
    return kindEntries.filter((e) =>
      normalizeForSearch(e.id).includes(needle)
      || normalizeForSearch(desc(e)).includes(needle)
      || normalizeForSearch(e.path ?? '').includes(needle));
  }, [kindEntries, q, desc]);
  // Single toggle tab stop: the open entry when present in the
  // filtered list, else the first row — filtering never orphans the
  // table (506 P2-2, same fallback shape as BC-VI-013).
  const toggleStopIdx = Math.max(0, entries.findIndex((e) => e.id === open));

  if (loading) return <ListSkeleton label={t('common.loading')} />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const counts = data?.catalog?.counts ?? {};
  // 502 P2-2: the filter runs over the loaded entries of the kind only;
  // while the catalog listing is capped, a zero count is loaded-scoped,
  // not store-scoped — declare it next to the filter/counter.
  const loadedOnlyNote = data?.catalog?.truncated === true && q.trim() !== ''
    ? t('catalog.filterLoadedOnly')
    : null;
  // 502 P2-1: announce the match counter through the debounced live
  // region (no per-keystroke chatter, no focus theft).
  const filterAnnouncement = q.trim() === ''
    ? null
    : `${entries.length} / ${kindEntries.length} ${t('catalog.matches')}`
      + (loadedOnlyNote ? `. ${loadedOnlyNote}` : '');

  return (
    <div className="space-y-4">
    <Card>
      {/* No duplicated CardHeader (audit P2-07): the view header above
          already shows title + description. */}
      <CardContent className="space-y-4">
        <ToggleGroup
          type="single"
          variant="outline"
          spacing={2}
          size="sm"
          value={kind}
          onValueChange={handleKindChange}
          aria-label={t('catalog.kindLabel')}
          className="flex-wrap justify-start"
        >
          {KIND_ORDER.filter((k) => counts[k] !== undefined).map((k) => {
            const loaded = data?.catalog?.entries?.[k]?.length ?? 0;
            return (
              <ToggleGroupItem key={k} value={k}>
                {t(`catalog.kind.${k}`)}
                <Badge variant="secondary" className="ml-1.5 font-mono">
                  {loaded < counts[k] ? `${loaded}+` : counts[k]}
                </Badge>
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
        {data?.catalog?.truncated ? (
          <p className="text-xs text-muted-foreground">
            {t('common.truncatedByApi')}
          </p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          {t('catalog.readOnlyHint')}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('catalog.filter')}
            className="w-full max-w-sm"
            aria-label={t('catalog.filter')}
          />
          {q.trim() !== '' ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={t('common.clear')}
                onClick={() => setQ('')}
              >
                <X />
                {t('common.clear')}
              </Button>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {entries.length} / {kindEntries.length} {t('catalog.matches')}
              </span>
            </>
          ) : null}
          <DebouncedLiveRegion message={filterAnnouncement} />
        </div>
        {loadedOnlyNote ? (
          <p className="text-xs text-muted-foreground">{loadedOnlyNote}</p>
        ) : null}
        {entries.length === 0 ? (
          q.trim() !== '' ? (
            <EmptyBox title={t('catalog.noMatch')} announce>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setQ('')}
              >
                {t('common.clear')}
              </Button>
            </EmptyBox>
          ) : (
            <EmptyBox hint={t('catalog.emptyHint')}>{t('catalog.empty')}</EmptyBox>
          )
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-64">{t('common.id')}</TableHead>
                <TableHead>{t('common.description')}</TableHead>
                <TableHead className="w-[38%]">{t('catalog.bindings')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody {...entriesRoving}>
              {entries.map((e, i) => (
                <Fragment key={e.id}>
                  <TableRow id={`catalog-row-${e.id}`}>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          data-slot="catalog-row-toggle"
                          tabIndex={i === toggleStopIdx ? 0 : -1}
                          onKeyDown={(ev) => handleRovingKeys(
                            ev, CATALOG_TOGGLE_SELECTOR, { focusOnly: true })}
                          id={`catalog-toggle-${e.id}`}
                          aria-label={`${t('catalog.viewDoc')}: ${e.id}`}
                          className="focus-visible:outline-2 focus-visible:outline-ring"
                          onClick={() => handleRowToggle(e.id)}
                          aria-expanded={open === e.id}
                          aria-controls={
                            open === e.id ? `catalog-doc-${e.id}` : undefined
                          }
                          title={t('catalog.viewDoc')}
                        >
                          <Badge
                            variant="outline"
                            className="h-auto max-w-full whitespace-normal break-all font-mono"
                          >
                            {e.id}
                          </Badge>
                        </button>
                        {(e.modes ?? []).map((m) => (
                          <Badge
                            key={m}
                            variant="secondary"
                            className="font-mono text-xs"
                          >
                            {m}
                          </Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      <div>{desc(e)}</div>
                      {e.path ? (
                        <div className="mt-0.5 font-mono text-xs text-muted-foreground">
                          {e.path}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <Bindings entry={e} onNavigate={navigateDoc} />
                    </TableCell>
                  </TableRow>
                  {open === e.id ? (
                    <TableRow>
                      <TableCell colSpan={3} id={`catalog-doc-${e.id}`}>
                        <DocPanel
                          key={`${kind}:${e.id}:${locale}`}
                          kind={kind}
                          id={e.id}
                          onInternalLink={handleInternalLink}
                          onClose={() => handleRowToggle(e.id)}
                        />
                      </TableCell>
                    </TableRow>
                  ) : null}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
    <RulesPanel
      onOpenDoc={(id) => navigateDoc('rule', id)}
      onOpenCaptures={() => navigate('captures')}
    />
    </div>
  );
}
