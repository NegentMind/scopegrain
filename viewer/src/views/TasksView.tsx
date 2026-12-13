import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Card,
  CardAction,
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
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  api,
  type MalformedEntry,
  type TaskDetail,
  type TaskSummary,
  type ListOrder,
} from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { usePagedList } from '@/lib/usePagedList';
import {
  DebouncedLiveRegion,
  EmptyBox,
  ErrorBox,
  ListSkeleton,
  ShortId,
  SortOrderToggle,
  StateBadge,
  TagBadges,
} from '@/components/StatusBits';
import {
  hasRecentRovingIntent,
  SelectableRow,
  useRovingTabindex,
} from '@/components/SelectableRow';
import { MalformedNote, malformedDetail } from '@/components/MalformedNote';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { RefreshDot } from '@/components/ViewSection';
import { focusAndScroll, focusRowById } from '@/lib/focusDetail';
import {
  DISPOSITION_TONE,
  TaskDetailPanel,
} from '@/components/TaskDetailPanel';
import { fmtDateTime, fmtRel, normalizeForSearch } from '@/lib/format';
import { X } from 'lucide-react';
import { toneClasses } from '@/lib/tones';
import { cn } from '@/lib/utils';
import { useLocale, useT, useTEnum } from '@/lib/i18n';
import { usePoll } from '@/components/viz';
import { consumeTaskRequest } from '@/lib/nav';

const ALL_VALUE = '__all__';
const NONE_VALUE = '__none__';

function FilterSelect({
  label, value, options, onChange, i18nPrefix, allLabel, noneLabel,
}: {
  label: string; value: string; options: string[];
  onChange: (v: string) => void; i18nPrefix?: string;
  /** Label for the "everything" item; defaults to the field label. */
  allLabel?: string;
  /** When set, offers a "(no value)" item filtering null fields. */
  noneLabel?: string;
}) {
  const t = useT();
  const label_ = (o: string) => {
    if (!i18nPrefix) return o;
    const tr = t(`${i18nPrefix}.${o}`);
    return tr === `${i18nPrefix}.${o}` ? o : tr;
  };
  return (
    <Select
      value={value === '' ? ALL_VALUE : value}
      onValueChange={(v) => onChange(v === ALL_VALUE ? '' : v)}
    >
      <SelectTrigger size="sm" className="w-auto min-w-24" aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_VALUE}>{allLabel ?? label}</SelectItem>
        {noneLabel !== undefined ? (
          <SelectItem value={NONE_VALUE}>{noneLabel}</SelectItem>
        ) : null}
        {options.map((o) => (
          <SelectItem key={o} value={o}>{label_(o)}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function TasksView() {
  const t = useT();
  const te = useTEnum();
  const locale = useLocale();
  const [selected, setSelected] = useState<string | null>(null);
  const [fState, setFState] = useState('');
  const [fBacklog, setFBacklog] = useState('');
  const [fPriority, setFPriority] = useState('');
  const [fType, setFType] = useState('');
  const [fDisposition, setFDisposition] = useState('');
  const [q, setQ] = useState('');
  const [order, setOrder] = useState<ListOrder>('desc');

  // Cross-view intent (goals/plans link straight into a task detail).
  useEffect(() => {
    const requested = consumeTaskRequest();
    if (requested) setSelected(requested);
  }, []);
  const list = usePagedList<TaskSummary, MalformedEntry>({
    pageSize: 500,
    getKey: (x) => x?.id ?? '',
    resetKey: order,
    cacheKey: `paged:tasks:${order}`,
    fetchPage: async (limit, offset) => {
      const r = await api.tasks(limit, offset, order);
      return {
        items: r.tasks, malformed: r.malformed, truncated: r.truncated,
        scanTruncated: r.scanTruncated === true,
      };
    },
  });
  const active = useApi(() => api.activeTask(), [], 'active-task');
  const activeId = active.data?.task?.id ?? null;
  usePoll(() => {
    list.reload();
    active.reload();
  });
  const detail = useApi<TaskDetail | null>(
    () => (selected ? api.task(selected).then((r) => r.task) : Promise.resolve(null)),
    [selected],
  );
  const roving = useRovingTabindex<HTMLTableSectionElement>();
  const detailRef = useRef<HTMLDivElement>(null);
  const prevSelectedRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevSelectedRef.current;
    prevSelectedRef.current = selected;
    // The detail card is always mounted: only move focus in on a fresh
    // open (null -> id), never on mount or when switching tasks.
    // 506 P2-1: a fresh open reached by arrow-roving carries the
    // container's roving-intent stamp — stand down so continuous
    // arrow navigation never abandons the rows; click/Enter (no
    // stamp) still take the BC-VI-009 gate.
    if (prev === null && selected !== null
      && !hasRecentRovingIntent(roving.ref.current)) {
      focusAndScroll(detailRef.current);
    }
  }, [selected, roving.ref]);

  const all = useMemo(
    () => list.items.filter(
      (x): x is TaskSummary => x != null && typeof x === 'object'),
    [list.items],
  );
  const opts = useMemo(() => {
    const uniq = (k: keyof TaskSummary) =>
      [...new Set(all.map((x) => x[k]).filter((v): v is string => typeof v === 'string'))].sort();
    const hasNull = (k: keyof TaskSummary) =>
      all.some((x) => x[k] === null || x[k] === undefined);
    return {
      state: uniq('state'), backlog: uniq('backlog'), priority: uniq('priority'),
      type: uniq('type'),
      disposition: [...new Set(
        all.map((x) => x.disposition?.kind)
          .filter((v): v is string => typeof v === 'string'),
      )].sort(),
      hasNullState: hasNull('state'),
      hasNullBacklog: hasNull('backlog'),
      hasNullPriority: hasNull('priority'),
      hasNullType: hasNull('type'),
      hasNullDisposition: all.some((x) => x.disposition == null),
    };
  }, [all]);

  const tasks = useMemo(() => {
    const needle = normalizeForSearch(q.trim());
    const match = (field: string | null | undefined, f: string) =>
      f === '' || (f === NONE_VALUE ? field == null : field === f);
    return all.filter((x) =>
      match(x.state, fState)
      && match(x.backlog, fBacklog)
      && match(x.priority, fPriority)
      && match(x.type, fType)
      && match(x.disposition?.kind, fDisposition)
      && (!needle || [
        x.title, x.id, x.planKey, x.source, x.backlog, ...(x.tags ?? []),
      ].some((v) => typeof v === 'string'
        && normalizeForSearch(v).includes(needle))));
  }, [all, fState, fBacklog, fPriority, fType, fDisposition, q]);
  // Single tab stop on the visible selection, else the first row, so
  // filtering the selected task out never orphans the table (BC-VI-013).
  const stopIdx = Math.max(0, tasks.findIndex((x) => x.id === selected));

  const hasActiveFilters = q.trim() !== '' || fState !== '' || fBacklog !== ''
    || fPriority !== '' || fType !== '' || fDisposition !== '';
  const clearFilters = () => {
    setQ('');
    setFState('');
    setFBacklog('');
    setFPriority('');
    setFType('');
    setFDisposition('');
  };
  const activeChips: Array<{ key: string; label: string; clear: () => void }> = [];
  if (q.trim() !== '') {
    activeChips.push({
      key: 'q',
      label: `${t('tasks.filter')}: ${q.trim()}`,
      clear: () => setQ(''),
    });
  }
  const chipFor = (
    label: string, value: string, prefix: string | undefined,
    clear: () => void,
  ) => {
    if (value === '') return;
    const shown = value === NONE_VALUE
      ? t('tasks.noValue') : prefix ? te(prefix, value) : value;
    activeChips.push({ key: label, label: `${label}: ${shown}`, clear });
  };
  chipFor(t('common.state'), fState, 'state', () => setFState(''));
  chipFor(t('tasks.backlog'), fBacklog, undefined, () => setFBacklog(''));
  chipFor(t('tasks.priority'), fPriority, undefined, () => setFPriority(''));
  chipFor(t('tasks.type'), fType, 'type', () => setFType(''));
  chipFor(t('tasks.disposition'), fDisposition, 'disp', () => setFDisposition(''));

  // 502 P2-2: filters/search run over the loaded pages only (TaskList
  // carries no store total), so while more pages are pending a zero
  // count is page-scoped, not store-scoped — declare it next to the
  // filters/counter instead of letting 'No matches' claim the store.
  const loadedOnlyNote = (list.truncated || list.scanTruncated) && hasActiveFilters
    ? t('tasks.filterLoadedOnly')
    : null;
  // 502 P2-1: the counter result is announced to assistive technology
  // through the debounced live region (no per-keystroke chatter, no
  // focus theft); the visible counter stays immediate for sighted users.
  const filterAnnouncement = !hasActiveFilters
    ? null
    : `${tasks.length}/${all.length} ${t('tasks.count')}`
      + (loadedOnlyNote ? `. ${loadedOnlyNote}` : '');

  // No whole-view early returns (BC-VD-001): a failed list query must
  // degrade only the list card — filters, header and the detail panel
  // (with its own loading/error handling) stay alive.
  const malformed = list.malformed;
  const selectedTask = selected ? all.find((x) => x.id === selected) : undefined;

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <ErrorBoundary compact region={t('tasks.title')} locale={locale}>
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>{t('tasks.title')}</CardTitle>
          <CardAction>
            {/* 478: RefreshDot's pulsing dot is decorative (aria-hidden
                inside the component, ViewSection.tsx); the same
                component announces the state to AT via its sr-only
                role="status" text (common.refreshing) while active.
                No second live region here — it would double-announce. */}
            <RefreshDot active={list.refreshing} />
          </CardAction>
          <CardDescription>
            {tasks.length}/{all.length} {t('tasks.count')}
            {(list.truncated || list.scanTruncated) ? t('common.truncatedByApi') : ''}
          </CardDescription>
          <DebouncedLiveRegion message={filterAnnouncement} />
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t('tasks.filter')}
              className="w-44"
              aria-label={t('tasks.filter')}
            />
            <FilterSelect label={t('common.state')} value={fState}
              options={opts.state} onChange={setFState} i18nPrefix="state"
              allLabel={t('tasks.allStates')}
              noneLabel={opts.hasNullState ? t('tasks.noValue') : undefined} />
            <FilterSelect label={t('tasks.backlog')} value={fBacklog}
              options={opts.backlog} onChange={setFBacklog}
              allLabel={t('tasks.allBacklogs')}
              noneLabel={opts.hasNullBacklog ? t('tasks.noValue') : undefined} />
            <FilterSelect label={t('tasks.priority')} value={fPriority}
              options={opts.priority} onChange={setFPriority}
              allLabel={t('tasks.allPriorities')}
              noneLabel={opts.hasNullPriority ? t('tasks.noValue') : undefined} />
            <FilterSelect label={t('tasks.type')} value={fType}
              options={opts.type} onChange={setFType} i18nPrefix="type"
              allLabel={t('tasks.allTypes')}
              noneLabel={opts.hasNullType ? t('tasks.noValue') : undefined} />
            <FilterSelect label={t('tasks.disposition')} value={fDisposition}
              options={opts.disposition} onChange={setFDisposition} i18nPrefix="disp"
              allLabel={t('tasks.allDispositions')}
              noneLabel={opts.hasNullDisposition ? t('tasks.noValue') : undefined} />
            <SortOrderToggle order={order} onChange={setOrder} />
          </div>
          {activeChips.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 pt-2">
              {activeChips.map((chip) => (
                <Badge
                  key={chip.key}
                  variant="secondary"
                  className="gap-1 font-mono text-2xs"
                >
                  {chip.label}
                  <button
                    type="button"
                    aria-label={`${t('common.clear')}: ${chip.label}`}
                    onClick={chip.clear}
                    className="grid min-h-6 min-w-6 place-items-center rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                </Badge>
              ))}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-xs"
                onClick={clearFilters}
              >
                {t('tasks.clearFilters')}
              </Button>
            </div>
          ) : null}
          {loadedOnlyNote ? (
            <p className="pt-2 text-xs text-muted-foreground">
              {loadedOnlyNote}
            </p>
          ) : null}
        </CardHeader>
        <CardContent>
          {list.loading ? (
            <ListSkeleton />
          ) : list.error && !list.hasLoaded ? (
            <ErrorBox error={list.error} onRetry={list.reload} />
          ) : tasks.length === 0
            && (hasActiveFilters || malformed.length === 0) ? (
            // 366 (1): the honest empty box requires no malformed entries;
            // with only malformed entries the (empty) table stays and the
            // MalformedNote below explains the missing rows. Filtered-empty
            // keeps its no-matches box regardless of malformed.
            hasActiveFilters ? (
              <EmptyBox title={t('tasks.noMatch')} announce>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={clearFilters}
                >
                  {t('tasks.clearFilters')}
                </Button>
              </EmptyBox>
            ) : (
              <EmptyBox>{t('tasks.empty')}</EmptyBox>
            )
          ) : (
            <ScrollArea className="w-full">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-20">{t('common.id')}</TableHead>
                    <TableHead className="min-w-44">{t('common.title')}</TableHead>
                    <TableHead>{t('common.state')}</TableHead>
                    <TableHead className="hidden md:table-cell">{t('tasks.priority')}</TableHead>
                    <TableHead className="hidden md:table-cell">{t('tasks.type')}</TableHead>
                    <TableHead className="hidden 2xl:table-cell">{t('tasks.effort')}</TableHead>
                    <TableHead className="hidden 2xl:table-cell">{t('tasks.backlog')}</TableHead>
                    <TableHead className="hidden 2xl:table-cell">{t('tasks.disposition')}</TableHead>
                    <TableHead className="hidden 2xl:table-cell">{t('tasks.deps')}</TableHead>
                    <TableHead className="hidden 2xl:table-cell">{t('tasks.steps')}</TableHead>
                    <TableHead className="hidden text-right 2xl:table-cell">{t('common.updated')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody {...roving}>
                  {tasks.map((task, i) => (
                    <SelectableRow
                      key={task.id}
                      id={`task-row-${task.id}`}
                      selected={selected === task.id}
                      onSelect={() => setSelected(task.id)}
                      tabIndex={i === stopIdx ? 0 : -1}
                      className="animate-in fade-in-50 duration-200"
                    >
                      <TableCell className="whitespace-nowrap">
                        {/* 729 (H1 de la 710): aria-expanded no va sobre el
                            <tr> de tabla (axe aria-conditional-attr: solo
                            filas treegrid lo admiten). La expansión se
                            expone en este botón real de la primera celda,
                            con el mismo aria-controls ya fijado. El botón
                            lleva tabIndex={-1}: el foco y el roving siguen
                            en la fila (448), sin tab-stops nuevos; el clic
                            selecciona igual que el clic en la fila. El
                            nombre empieza por el short-id visible
                            (label-in-name, axe label-content-name-mismatch). */}
                        <button
                          type="button"
                          tabIndex={-1}
                          aria-expanded={selected === task.id}
                          aria-controls="task-detail"
                          aria-label={`${task.id.slice(0, 8)} — ${t('tasks.detail')}: ${task.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelected(task.id);
                          }}
                          className="cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <ShortId id={task.id} />
                        </button>
                      </TableCell>
                      <TableCell className="max-w-56 font-medium">
                        <span className="block truncate" title={task.title}>
                          {task.title}
                        </span>
                        {task.titleTruncated ? (
                          <span className="text-2xs text-muted-foreground">
                            {t('common.truncatedByApi').trim()}
                          </span>
                        ) : null}
                        {task.planKey ? (
                          <Badge variant="secondary" className="mt-0.5 font-mono text-2xs">
                            {task.planKey}
                          </Badge>
                        ) : null}
                        {task.id === activeId ? (
                          <Badge variant="default" className="mt-0.5 ml-1 text-2xs">
                            {t('tasks.active')}
                          </Badge>
                        ) : null}
                        {task.methodologyRoute ? (
                          <span className="mt-0.5 block font-mono text-2xs text-muted-foreground">
                            {task.methodologyRoute}
                          </span>
                        ) : null}
                        <TagBadges tags={task.tags} limit={3} className="mt-0.5" />
                      </TableCell>
                      <TableCell>
                        <StateBadge state={task.state} />
                        {task.reviewVerdict ? (
                          <Badge
                            variant="outline"
                            className={cn(
                              'ml-1 font-mono text-2xs',
                              toneClasses(
                                task.reviewVerdict === 'approve' ? 'ok'
                                : task.reviewVerdict === 'reject'
                                  || task.reviewVerdict === 'changes-requested'
                                  ? 'err' : 'neutral',
                              ).badge,
                            )}
                          >
                            {task.reviewVerdict}
                          </Badge>
                        ) : null}
                      </TableCell>
                      <TableCell className="hidden md:table-cell">
                        {task.priority ? (
                          <Badge variant="outline" className="font-mono">{task.priority}</Badge>
                        ) : t('common.none')}
                      </TableCell>
                      <TableCell className="hidden md:table-cell text-xs">
                        {task.type ? te('type', task.type) : t('common.none')}
                      </TableCell>
                      <TableCell className="hidden 2xl:table-cell text-xs">
                        {task.effort ?? t('common.none')}
                      </TableCell>
                      <TableCell className="hidden 2xl:table-cell">
                        {task.backlog ? (
                          <Badge variant="secondary" className="font-mono">{task.backlog}</Badge>
                        ) : t('common.none')}
                      </TableCell>
                      <TableCell className="hidden 2xl:table-cell">
                        {task.disposition ? (
                          <Badge variant="outline"
                            className={cn(toneClasses(DISPOSITION_TONE[task.disposition.kind] ?? 'neutral').badge)}>
                            {t(`disp.${task.disposition.kind}`)}
                          </Badge>
                        ) : t('common.none')}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap tabular-nums 2xl:table-cell text-xs">
                        {task.dependsOn.length > 0 ? task.dependsOn.length : t('common.none')}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap tabular-nums 2xl:table-cell text-xs">
                        {task.stepsTotal > 0
                          ? `${task.stepsDone}/${task.stepsTotal}`
                          : t('common.none')}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap tabular-nums text-right text-xs text-muted-foreground 2xl:table-cell">
                        <span title={fmtDateTime(task.updatedAt, locale)}>
                          {fmtRel(task.updatedAt, locale)}
                        </span>
                      </TableCell>
                    </SelectableRow>
                  ))}
                </TableBody>
              </Table>
            </ScrollArea>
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
            count={malformed.length}
            details={malformed.map(malformedDetail)}
          />
        </CardContent>
      </Card>
      </ErrorBoundary>

      <ErrorBoundary
        key={selected ?? 'none'}
        compact
        region={t('tasks.detail')}
        locale={locale}
      >
      <Card
        id="task-detail"
        role="region"
        aria-label={selectedTask
          ? `${t('tasks.detail')}: ${selectedTask.title}`
          : t('tasks.detail')}
        ref={detailRef}
        tabIndex={-1}
        className="min-w-0 self-start outline-none"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && selected) {
            e.preventDefault();
            const prevId = selected;
            setSelected(null);
            focusRowById(`task-row-${prevId}`);
          }
        }}
      >
        <CardHeader>
          <CardTitle>{t('tasks.detail')}</CardTitle>
          <CardDescription className="break-all">
            {selected || t('tasks.selectTask')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!selected ? (
            <EmptyBox title={t('tasks.selectTask')}>
              {t('tasks.selectPrompt')}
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
              <TaskDetailPanel task={detail.data} onSelect={setSelected} />
            </div>
          ) : null}
        </CardContent>
      </Card>
      </ErrorBoundary>
    </div>
  );
}
