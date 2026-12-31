import { useEffect, useState, type ReactNode } from 'react';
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
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  api,
  type MalformedEntry,
  type PlanDocSummary,
  type PlanMemberBriefFields,
  type PlanMemberTask,
  type PlanRiskRegisterEntry,
  type PlanSummary,
} from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { usePagedList } from '@/lib/usePagedList';
import { fmtDateTime } from '@/lib/format';
import {
  EmptyBox,
  ErrorBox,
  ListSkeleton,
  StateBadge,
} from '@/components/StatusBits';
import { DocPanel } from '@/components/DocPanel';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { MalformedNote, malformedDetail } from '@/components/MalformedNote';
import { ProgressBar } from '@/components/ProgressBar';
import { ViewSection } from '@/components/ViewSection';
import { cn } from '@/lib/utils';
import {
  PLAN_DISPLAY_TONE, planDisplayStatus, toneClasses, type Tone,
} from '@/lib/tones';
import { useLocale, useT, useTEnum } from '@/lib/i18n';
import { usePoll } from '@/components/viz';
import { openTask } from '@/lib/nav';
import { focusRowById } from '@/lib/focusDetail';
import { handleRovingKeys, hasRecentRovingIntent, useRovingTabindex } from '@/components/SelectableRow';
import {
  isExternalHref, Markdown, relativeLinkTarget, scrollToAnchor,
} from '@/components/Markdown';
import {
  hasVisiblePlanMemberDirection,
  PlanDirectionOverviewBadges,
  PlanGovernancePanel,
  PlanMemberDirectionBadges,
  PlanWaveReadinessPanel,
} from '@/components/PlanDirection';

// Semantic triad via lib/tones (audit E1): readiness/status are outcomes,
// not categories — ok / warn / info / neutral only.
const READINESS_TONE: Record<string, Tone> = {
  ready: 'ok',
  blocked: 'warn',
  active: 'info',
  closed: 'neutral',
};

// Plan status tones live in lib/tones (PLAN_DISPLAY_TONE): the display
// status is derivedStatus with the legacy status only as fallback (545).

type Selection =
  | { kind: 'plan'; key: string }
  | { kind: 'doc'; name: string }
  | null;

export function PlansView() {
  const t = useT();
  const locale = useLocale();
  const [sel, setSel] = useState<Selection>(null);
  const [prevSel, setPrevSel] = useState<Selection>(null);
  useEffect(() => {
    setPrevSel(sel);
  }, [sel]);
  const plans = usePagedList<PlanSummary, MalformedEntry>({
    pageSize: 200,
    getKey: (p) => p.key,
    cacheKey: 'paged:plans',
    fetchPage: async (limit, offset) => {
      const r = await api.plans(limit, offset);
      return {
        items: r.plans, malformed: r.malformed, truncated: r.truncated === true,
        scanTruncated: r.scanTruncated === true,
      };
    },
  });
  const docs = usePagedList<PlanDocSummary, MalformedEntry>({
    pageSize: 200,
    getKey: (d) => d.name,
    cacheKey: 'paged:plan-docs',
    fetchPage: async (limit, offset) => {
      const r = await api.planDocs(limit, offset);
      return {
        items: r.docs, malformed: [], truncated: r.truncated === true,
        scanTruncated: r.scanTruncated === true,
      };
    },
  });
  usePoll(() => {
    plans.reload();
    docs.reload();
  });
  // Roving tab stops for the button rows (BC-VI-013): one stop per list,
  // arrows move focus+selection via handleRovingKeys on each button.
  const plansRoving = useRovingTabindex<HTMLUListElement>('[data-slot="roving-row"]');
  const docsRoving = useRovingTabindex<HTMLUListElement>('[data-slot="roving-row"]');
  // Focus the detail only on a fresh open (null -> selection), never
  // when switching items with the panel already open (BC-VI-009).
  // 506 P2-1: a fresh open reached by arrow-roving in either list
  // carries that list container's roving-intent stamp — stand down so
  // continuous arrowing never abandons the rows; click/Enter still
  // take the gate.
  const focusDetailOnMount = prevSel === null && sel !== null
    && !hasRecentRovingIntent(plansRoving.ref.current)
    && !hasRecentRovingIntent(docsRoving.ref.current);

  // No whole-view early returns (BC-VD-001): a failed endpoint degrades
  // only its own section. Non-fatal reload failures keep the loaded pages
  // on screen (the hook preserves items atomically, review P2-1); an
  // initial failure with nothing loaded shows its ErrorBox in-section.
  // Loaded-empty is not "nothing loaded" (405 P4): hasLoaded keeps the
  // empty state on screen with the reload error inline below it.

  const semantic = plans.items;
  const malformed = plans.malformed;
  const docList = docs.items;
  // Relative markdown links inside a plan document stay inside the view:
  // anchors scroll, externals open normally, and a resolved document link
  // selects that doc in place - the router hash is never touched.
  const handleDocInternalLink = (href: string): boolean => {
    if (scrollToAnchor(href)) return true;
    if (isExternalHref(href)) return false;
    const target = relativeLinkTarget(href).replace(/\/$/, '');
    if (target !== '') {
      const base = target.split('/').pop() ?? target;
      const match = docList.find((d) =>
        d.name === target || d.name === base || target.endsWith(`/${d.name}`));
      if (match) setSel({ kind: 'doc', name: match.name });
    }
    return true;
  };
  const planStopIdx = Math.max(0, semantic.findIndex(
    (p) => sel?.kind === 'plan' && p.key === sel.key));
  const docStopIdx = Math.max(0, docList.findIndex(
    (d) => sel?.kind === 'doc' && d.name === sel.name));

  // Closing returns focus to the row that opened the detail (BC-VI-009);
  // Escape reaches this via DocPanel's onClose handler.
  const closeDetail = () => {
    if (sel === null) return;
    const originId =
      sel.kind === 'plan' ? `plan-row-${sel.key}` : `doc-row-${sel.name}`;
    setSel(null);
    focusRowById(originId);
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="min-w-0 space-y-4">
        <ErrorBoundary compact region={t('plans.semantic')} locale={locale}>
        <ViewSection
          title={t('plans.semantic')}
          description={t('plans.description')}
          refreshing={plans.refreshing}
          truncated={plans.truncated || plans.scanTruncated}
        >
          {plans.loading ? (
            <ListSkeleton label={t('common.loading')} />
          ) : plans.error && !plans.hasLoaded ? (
            <ErrorBox error={plans.error} onRetry={plans.reload} />
          ) : semantic.length === 0 ? (
            <EmptyBox hint={t('plans.emptyHint')}>{t('plans.empty')}</EmptyBox>
          ) : (
            <ul className="space-y-1.5" {...plansRoving}>
              {semantic.map((p, i) => (
                <PlanRow
                  key={p.key}
                  plan={p}
                  active={sel?.kind === 'plan' && sel.key === p.key}
                  tabIndex={i === planStopIdx ? 0 : -1}
                  onSelect={() => setSel({ kind: 'plan', key: p.key })}
                />
              ))}
            </ul>
          )}
          {plans.truncated ? (
            <div className="pt-3">
              <Button
                variant="outline"
                size="sm"
                onClick={plans.loadMore}
                disabled={plans.loadingMore}
              >
                {plans.loadingMore
                  ? t('common.loading')
                  : `${t('common.loadMore')} (${semantic.length})`}
              </Button>
            </div>
          ) : null}
          {plans.error && plans.hasLoaded ? (
            <div className="pt-3">
              <ErrorBox error={plans.error} onRetry={plans.reload} />
            </div>
          ) : null}
          <MalformedNote
            count={malformed.length}
            details={malformed.map(malformedDetail)}
          />
        </ViewSection>
        </ErrorBoundary>

        <ErrorBoundary compact region={t('plans.docs')} locale={locale}>
        <ViewSection
          title={t('plans.docs')}
          description={t('nav.plans.desc')}
          refreshing={docs.refreshing}
          truncated={docs.truncated || docs.scanTruncated}
        >
          {docs.loading ? (
            <ListSkeleton label={t('common.loading')} />
          ) : docs.error && !docs.hasLoaded ? (
            <ErrorBox error={docs.error} onRetry={docs.reload} />
          ) : docList.length === 0 ? (
            <EmptyBox>{t('plans.docEmpty')}</EmptyBox>
          ) : (
            <ScrollArea className="max-h-96">
              <ul className="space-y-1.5" {...docsRoving}>
                {docList.map((d, i) => (
                  <DocRow
                    key={d.name}
                    doc={d}
                    active={sel?.kind === 'doc' && sel.name === d.name}
                    tabIndex={i === docStopIdx ? 0 : -1}
                    onSelect={() => setSel({ kind: 'doc', name: d.name })}
                  />
                ))}
              </ul>
            </ScrollArea>
          )}
          {docs.truncated ? (
            <div className="pt-3">
              <Button
                variant="outline"
                size="sm"
                onClick={docs.loadMore}
                disabled={docs.loadingMore}
              >
                {docs.loadingMore
                  ? t('common.loading')
                  : `${t('common.loadMore')} (${docList.length})`}
              </Button>
            </div>
          ) : null}
          {docs.error && docs.hasLoaded ? (
            <div className="pt-3">
              <ErrorBox error={docs.error} onRetry={docs.reload} />
            </div>
          ) : null}
        </ViewSection>
        </ErrorBoundary>
      </div>

      <ErrorBoundary
        key={sel === null ? 'none' : sel.kind === 'plan' ? `plan:${sel.key}` : `doc:${sel.name}`}
        compact
        region={t('plans.title')}
        locale={locale}
      >
      {/* xl-only height cap: below xl the stacked panel scrolls with
          the page (single scroll axis, BC-VI-010). */}
      <DocPanel
        id="plan-detail"
        focusOnMount={focusDetailOnMount}
        className="min-w-0 self-start xl:max-h-[36rem]"
        title={sel === null
          ? t('plans.title')
          : `${t('plans.title')}: ${sel.kind === 'plan' ? sel.key : sel.name}`}
        description={
          sel === null
            ? `${t('plans.selectPlan')} · ${t('plans.selectDoc')}`
            : sel.kind === 'plan'
              ? sel.key
              : sel.name
        }
        onClose={sel !== null ? closeDetail : undefined}
        closeLabel={t('common.close')}
      >
        {sel === null ? (
          <EmptyBox>{t('plans.selectPlan')}</EmptyBox>
        ) : sel.kind === 'plan' ? (
          <PlanDetail planKey={sel.key} />
        ) : (
          <PlanDocDetail
            name={sel.name}
            onInternalLink={handleDocInternalLink}
          />
        )}
      </DocPanel>
      </ErrorBoundary>
    </div>
  );
}

function DocRow({
  doc: d,
  active,
  tabIndex,
  onSelect,
}: {
  doc: PlanDocSummary;
  active: boolean;
  tabIndex: number;
  onSelect: () => void;
}) {
  const te = useTEnum();
  const locale = useLocale();
  return (
    <li>
      <button
        type="button"
        data-slot="roving-row"
        tabIndex={tabIndex}
        onKeyDown={(e) => handleRovingKeys(e, '[data-slot="roving-row"]')}
        id={`doc-row-${d.name}`}
        aria-expanded={active}
        aria-controls={active ? 'plan-detail' : undefined}
        onClick={onSelect}
        className={cn(
          'flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring',
          active && 'bg-accent',
        )}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium" title={d.title ?? d.name}>
            {d.title ?? d.name}
          </span>
          <span className="block truncate font-mono text-xs text-muted-foreground" title={d.name}>
            {d.name}
          </span>
        </span>
        {d.status ? (
          <Badge variant="outline" className="shrink-0 font-mono text-xs">
            {te('pdep', d.status)}
          </Badge>
        ) : null}
        <span className="shrink-0 text-xs text-muted-foreground">
          {d.date ?? fmtDateTime(d.updatedAt, locale)}
        </span>
      </button>
    </li>
  );
}

function PlanRow({
  plan: p,
  active,
  tabIndex,
  onSelect,
}: {
  plan: PlanSummary;
  active: boolean;
  tabIndex: number;
  onSelect: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const displayStatus = planDisplayStatus(p);
  return (
    <li>
      <button
        type="button"
        data-slot="roving-row"
        tabIndex={tabIndex}
        onKeyDown={(e) => handleRovingKeys(e, '[data-slot="roving-row"]')}
        id={`plan-row-${p.key}`}
        aria-expanded={active}
        aria-controls={active ? 'plan-detail' : undefined}
        onClick={onSelect}
        className={cn(
          'w-full space-y-1.5 rounded-md border px-3 py-2 text-left text-sm transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring',
          active && 'bg-accent',
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono font-medium">{p.key}</span>
          <Badge variant="outline" className={toneClasses(PLAN_DISPLAY_TONE[displayStatus]).badge}>
            {t(`plans.statuses.${displayStatus}`)}
          </Badge>
          <PlanDirectionOverviewBadges members={p.readiness ?? []} />
          <span
            className="ml-auto text-xs text-muted-foreground"
            title={p.createdAt}
          >
            {fmtDateTime(p.createdAt, locale)}
          </span>
        </div>
        {p.readinessError ? (
          <p className="mt-1 font-mono text-2xs text-err break-all">
            {t('plans.readinessUnavailable')} {p.readinessError.code}
          </p>
        ) : null}
        <p className="truncate text-muted-foreground" title={p.title}>
          {p.title}
        </p>
        <div className="flex items-center gap-3">
          <ProgressBar pct={p.progress} decorative />
          <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
            {p.done}/{p.total}
            {p.progress !== null ? ` · ${p.progress}%` : ''}
          </span>
        </div>
      </button>
    </li>
  );
}

function formatRiskEntry(
  r: PlanRiskRegisterEntry,
  t: (key: string) => string,
): string {
  const grades = [r.likelihood, r.impact].filter(Boolean).join('/');
  const parts = [r.risk];
  if (grades) parts.push(`(${grades})`);
  if (r.mitigation) parts.push(`— ${r.mitigation}`);
  if (r.trigger) parts.push(`${t('plans.field.trigger')}: ${r.trigger}`);
  return parts.join(' ');
}

// Per-member brief/ext annotations (515): persisted on each V3 plan.tasks
// entry (PLAN_MEMBER_BRIEF_KEYS + parameterOverrides/instructionPatches)
// and rendered only when present in the payload — plan.tasks entry first
// (the stored record), breakdown task as fallback, null/absent skipped.
function MemberBriefLines({
  task,
  stored,
}: {
  task: PlanMemberTask;
  stored?: PlanMemberBriefFields;
}) {
  const t = useT();
  const premortem = stored?.premortem ?? task.premortem;
  const stopConditions = stored?.stopConditions ?? task.stopConditions;
  const cynefin = stored?.cynefin ?? task.cynefin;
  const riskRegister = stored?.riskRegister ?? task.riskRegister;
  const gateJustification = stored?.gateJustification ?? task.gateJustification;
  const verifiedEvidence = stored?.verifiedEvidence ?? task.verifiedEvidence;
  const isItNow = stored?.isItNow ?? task.isItNow;
  const parameterOverrides =
    stored?.parameterOverrides ?? task.parameterOverrides;
  const instructionPatches =
    stored?.instructionPatches ?? task.instructionPatches;
  const rows: Array<[string, string, string]> = [];
  if (premortem) rows.push(['premortem', t('plans.field.premortem'), premortem]);
  if (stopConditions && stopConditions.length > 0) {
    rows.push([
      'stopConditions', t('plans.field.stopConditions'), stopConditions.join('; '),
    ]);
  }
  if (cynefin) rows.push(['cynefin', t('plans.field.cynefin'), cynefin]);
  if (riskRegister && riskRegister.length > 0) {
    rows.push([
      'riskRegister', t('plans.field.riskRegister'),
      riskRegister.map((entry) => formatRiskEntry(entry, t)).join('; '),
    ]);
  }
  if (gateJustification) {
    rows.push([
      'gateJustification', t('plans.field.gateJustification'), gateJustification,
    ]);
  }
  if (verifiedEvidence) {
    rows.push([
      'verifiedEvidence', t('plans.field.verifiedEvidence'), verifiedEvidence,
    ]);
  }
  if (isItNow) rows.push(['isItNow', t('plans.field.isItNow'), isItNow]);
  if (parameterOverrides && Object.keys(parameterOverrides).length > 0) {
    rows.push([
      'parameterOverrides', t('plans.field.parameterOverrides'),
      Object.entries(parameterOverrides)
        .map(([k, v]) => `${k}=${String(v)}`).join(', '),
    ]);
  }
  if (instructionPatches && instructionPatches.length > 0) {
    rows.push([
      'instructionPatches', t('plans.field.instructionPatches'),
      instructionPatches.join('; '),
    ]);
  }
  if (rows.length === 0) return null;
  return (
    <>
      {rows.map(([key, label, v]) => (
        <span
          key={key}
          className="mt-0.5 block text-2xs text-muted-foreground break-words"
        >
          <span className="font-mono">{label}:</span> {v}
        </span>
      ))}
    </>
  );
}

function PlanDetail({ planKey }: { planKey: string }) {
  const t = useT();
  const te = useTEnum();
  const locale = useLocale();
  const detail = useApi(() => api.plan(planKey), [planKey], `plan:${planKey}`);
  if (detail.loading) return <ListSkeleton rows={3} label={t('common.loading')} />;
  if (detail.error) {
    return <ErrorBox error={detail.error} onRetry={detail.reload} />;
  }
  if (!detail.data) return null;
  const { plan, readiness, readinessError, waves, wavesError, runState, runStateError } = detail.data;
  const displayStatus = planDisplayStatus(detail.data);
  const byId = new Map(readiness.map((r) => [r.id, r]));
  const members = detail.data.tasks;
  const directionByKey = new Map(plan.tasks.map((task) => [task.key, task]));
  const hasDirection = members.some((task) =>
    hasVisiblePlanMemberDirection(directionByKey.get(task.key)));
  // V3 document fields present on the record (BC-VI-018): rendered only
  // when declared, never invented for legacy plans.
  const docRows: Array<[string, ReactNode]> = [];
  const fieldLabel = (k: string) => t(`plans.field.${k}`);
  const pushStr = (k: string, v: string | null | undefined) => {
    if (v) {
      docRows.push([
        fieldLabel(k),
        <span className="whitespace-pre-wrap break-words">{v}</span>,
      ]);
    }
  };
  const pushList = (k: string, v: string[] | null | undefined) => {
    if (v && v.length > 0) {
      docRows.push([fieldLabel(k), (
        <ul className="list-inside list-disc">
          {v.map((item, i) => <li key={i}>{item}</li>)}
        </ul>
      )]);
    }
  };
  const pushUnknown = (k: string, v: unknown) => {
    if (v === null || v === undefined) return;
    if (Array.isArray(v) && v.length === 0) return;
    if (typeof v === 'string') { pushStr(k, v); return; }
    docRows.push([fieldLabel(k), (
      <pre className="max-h-48 overflow-auto rounded-md border bg-muted/50 p-2 font-mono text-2xs whitespace-pre-wrap break-all">
        {JSON.stringify(v, null, 2)}
      </pre>
    )]);
  };
  pushStr('request', plan.request);
  pushStr('planType', plan.planType);
  pushUnknown('trigger', plan.trigger);
  pushList('acceptanceCriteria', plan.acceptanceCriteria);
  pushUnknown('deliverables', plan.deliverables);
  pushStr('executiveSummary', plan.executiveSummary);
  pushUnknown('synthesisStrategy', plan.synthesisStrategy);
  pushUnknown('replanPolicy', plan.replanPolicy);
  pushUnknown('autonomyPolicy', plan.autonomyPolicy);
  pushUnknown('concurrencyPolicy', plan.concurrencyPolicy);
  if (plan.ttlSeconds != null) pushStr('ttlSeconds', String(plan.ttlSeconds));
  if (plan.supersedes) {
    docRows.push([
      fieldLabel('supersedes'),
      <span className="font-mono break-all">{plan.supersedes}</span>,
    ]);
  }
  // version 1 is the server default on every V3 write: showing it would
  // manufacture a document section for plans that declared nothing.
  if (plan.version != null && plan.version !== 1) {
    pushStr('version', String(plan.version));
  }
  pushList('stopConditions', plan.stopConditions);
  pushList('waveOrder', plan.waveOrder);
  pushUnknown('premortem', plan.premortem);
  pushUnknown('riskRegister', plan.riskRegister);
  pushUnknown('ioBindings', plan.ioBindings);
  pushList('directives', plan.directives);
  if (plan.sharedContext && Object.keys(plan.sharedContext).length > 0) {
    docRows.push([fieldLabel('sharedContext'), (
      <span className="font-mono">
        {Object.entries(plan.sharedContext)
          .map(([k, v]) => `${k}: ${v}`).join(' · ')}
      </span>
    )]);
  }
  pushStr('dataClassification', plan.dataClassification);
  if (plan.triage && Object.keys(plan.triage).length > 0) {
    docRows.push([fieldLabel('triage'), (
      <ul className="list-inside list-disc">
        {Object.entries(plan.triage).map(([k, v]) => (
          <li key={k}>
            {k}: {v.decision}{v.reason ? ` — ${v.reason}` : ''}
          </li>
        ))}
      </ul>
    )]);
  }
  return (
    <div className="space-y-4 text-sm">
      <div>
        <h3 className="text-base font-semibold">{plan.title}</h3>
        <p className="font-mono text-xs text-muted-foreground">{plan.key}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className={toneClasses(PLAN_DISPLAY_TONE[displayStatus]).badge}>
          {detail.data.derivedStatus ? (
            <>{t('plans.derivedStatus')}: {t(`plans.statuses.${displayStatus}`)}</>
          ) : (
            t(`plans.statuses.${displayStatus}`)
          )}
        </Badge>
        <Badge variant="secondary">v{plan.schemaVersion}</Badge>
        <Badge variant="secondary">
          {detail.data.done}/{detail.data.total} {t('plans.tasks')}
        </Badge>
        {detail.data.progress !== null ? (
          <Badge variant="secondary" className="font-mono">
            {detail.data.progress}%
          </Badge>
        ) : null}
        {plan.specId ? (
          <Badge variant="outline" className="h-auto whitespace-normal break-all">
            {t('tasks.spec')} {plan.specId}
          </Badge>
        ) : null}
        {plan.designId ? (
          <Badge variant="outline" className="h-auto whitespace-normal break-all">
            {t('tasks.design')} {plan.designId}
          </Badge>
        ) : null}
        {plan.appetite ? (
          <Badge variant="outline">{t('tasks.appetite')}: {plan.appetite}</Badge>
        ) : null}
        {plan.cynefin ? (
          <Badge variant="outline">{t('plans.cynefin')}: {plan.cynefin}</Badge>
        ) : null}
        <span className="text-xs text-muted-foreground" title={plan.createdAt}>
          {fmtDateTime(plan.createdAt, locale)}
        </span>
      </div>
      <ProgressBar pct={detail.data.progress} label={t('plans.title')} />

      {readinessError ? (
        <p className="font-mono text-xs text-err break-all">
          {t('plans.readinessUnavailable')} {readinessError.code}:{' '}
          {readinessError.message}
        </p>
      ) : null}

      {docRows.length > 0 ? (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">
            {t('plans.document')}
          </p>
          <dl className="space-y-1 text-xs">
            {docRows.map(([k, v]) => (
              <div key={k}>
                <dt className="font-mono text-muted-foreground">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}

      <PlanGovernancePanel
        aggregateRisk={plan.aggregateRisk}
        closeContract={plan.closeContract}
        standingAuthorizations={plan.standingAuthorizations}
        budget={plan.budget}
      />
      <PlanWaveReadinessPanel readiness={waves?.waveReadiness} />

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('common.key')}</TableHead>
            <TableHead>{t('common.title')}</TableHead>
            <TableHead>{t('common.state')}</TableHead>
            {hasDirection ? (
              <TableHead>{t('plans.direction.title')}</TableHead>
            ) : null}
            <TableHead>{t('plans.blockedBy')}</TableHead>
            <TableHead>{t('tasks.dependsOn')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {members.map((task) => {
            const r = byId.get(task.id);
            return (
              <TableRow key={task.id}>
                <TableCell className="font-mono">{task.key}</TableCell>
                <TableCell>
                  {task.id ? (
                    <button
                      type="button"
                      onClick={() => openTask(task.id)}
                      title={task.title ?? task.id}
                      className="max-w-64 truncate text-left font-medium text-primary underline-offset-4 hover:underline"
                    >
                      {task.title ?? task.id.slice(0, 8)}
                    </button>
                  ) : (
                    task.title ?? t('common.none')
                  )}
                  {task.disposition ? (
                    <Badge variant="outline" className="mt-0.5 ml-1 font-mono text-2xs">
                      {task.disposition.kind}
                    </Badge>
                  ) : null}
                  {task.error ? (
                    <span className="mt-0.5 block font-mono text-2xs text-err break-all">
                      {task.error.code}: {task.error.message}
                    </span>
                  ) : null}
                  {task.rationale ? (
                    <span className="mt-0.5 block text-2xs text-muted-foreground">
                      {task.rationale}
                    </span>
                  ) : null}
                  <MemberBriefLines
                    task={task}
                    stored={directionByKey.get(task.key)}
                  />
                </TableCell>
                <TableCell>
                  {task.state ? <StateBadge state={task.state} /> : t('common.none')}
                </TableCell>
                {hasDirection ? (
                  <TableCell>
                    <PlanMemberDirectionBadges
                      member={directionByKey.get(task.key)}
                    />
                  </TableCell>
                ) : null}
                <TableCell>
                  {r ? (
                    <Badge
                      variant="outline"
                      className={toneClasses(READINESS_TONE[r.status] ?? 'neutral').badge}
                    >
                      {te('plans.readiness', r.status)}
                    </Badge>
                  ) : task.triage ? (
                    <>
                      <Badge variant="outline" className="font-mono">
                        {task.triage}
                      </Badge>
                      {task.triageReason ? (
                        <span className="ml-1 text-xs text-muted-foreground">
                          {task.triageReason}
                        </span>
                      ) : null}
                    </>
                  ) : t('common.none')}
                  {r && r.blockedBy.length > 0 ? (
                    <span className="ml-1 text-xs text-muted-foreground">
                      {r.blockedBy.join(', ')}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="font-mono text-xs">
                  {task.dependsOn.length > 0
                    ? task.dependsOn.join(', ')
                    : t('common.none')}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      {wavesError ? (
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            {t('plans.wavesError')}
          </p>
          <ErrorBox error={wavesError} onRetry={() => detail.reload()} />
        </div>
      ) : null}

      {waves && (waves.waves.length > 0
        || (waves.closed?.length ?? 0) > 0
        || (waves.unscheduled?.length ?? 0) > 0
        || (waves.triaged?.length ?? 0) > 0) ? (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">
            {t('plans.waves')}
          </p>
          {waves.waves.map((w, i) => (
            <div
              key={i}
              className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-1.5 text-xs"
            >
              <Badge variant="secondary" className="font-mono">
                {t('plans.wave')} {w.wave ?? i}
                {w.parallel ? ` · ${t('plans.parallel')}` : ''}
              </Badge>
              {w.lanes && w.lanes.length > 0 ? (
                <span className="font-mono text-muted-foreground">
                  {w.lanes.map((l) => l.lane ?? '—').join(', ')}
                  {w.laneParallelWidth != null ? ` ×${w.laneParallelWidth}` : ''}
                </span>
              ) : null}
              <div className="flex flex-wrap items-center gap-1.5">
                {w.tasks.map((item, idx) => {
                  const key = typeof item === 'string' ? item : item.key;
                  const id = typeof item === 'string' ? undefined : item.id;
                  const state = typeof item === 'string' ? undefined : item.state;
                  return id ? (
                    <button
                      key={`${key}-${idx}`}
                      type="button"
                      onClick={() => openTask(id)}
                      title={id}
                      className="inline-flex items-center gap-1 rounded border bg-muted/40 px-1.5 py-0.5 font-mono text-xs text-primary hover:bg-muted"
                    >
                      <span>{key}</span>
                      {state ? <span className="text-muted-foreground">({state})</span> : null}
                      {typeof item !== 'string' && item.status ? (
                        <span className="text-muted-foreground">· {item.status}</span>
                      ) : null}
                      {typeof item !== 'string' && item.triage ? (
                        <Badge variant="outline" className="font-mono text-2xs">
                          {item.triage}
                        </Badge>
                      ) : null}
                    </button>
                  ) : (
                    <Badge key={`${key}-${idx}`} variant="outline" className="font-mono">
                      {key}
                    </Badge>
                  );
                })}
              </div>
            </div>
          ))}
          {(waves.closed?.length ?? 0) > 0 ? (
            <p className="font-mono text-xs text-muted-foreground">
              {t('plans.readiness.closed')}: {waves.closed!.join(', ')}
            </p>
          ) : null}
          {(waves.unscheduled?.length ?? 0) > 0 ? (
            <p className="font-mono text-xs text-muted-foreground">
              {t('plans.unscheduled')}:{' '}
              {waves.unscheduled!
                .map((u) => (typeof u === 'string' ? u : u.key)).join(', ')}
            </p>
          ) : null}
          {(waves.triaged?.length ?? 0) > 0 ? (
            <div className="space-y-0.5">
              {waves.triaged!.map((tr) => (
                <p key={tr.key} className="font-mono text-xs text-muted-foreground">
                  {tr.key}: {tr.triage}
                  {tr.reason ? ` — ${tr.reason}` : ''}
                </p>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {runState ? (
        <div className="space-y-1.5 rounded-md border bg-muted/30 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-foreground">{t('plans.runTracking')}</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {runState.persisted && runState.run ? (
                <Badge variant="secondary" className="font-mono">
                  {runState.run.checkpoints.length} {t('plans.checkpoints')} · rev {runState.run.revision}
                </Badge>
              ) : null}
              <Badge variant="outline" className="font-mono">
                {runState.resume.complete
                  ? t('plans.allDone')
                  : `${runState.resume.remainingWaves} ${t('plans.remainingWaves')} · ${runState.resume.percent}%`}
              </Badge>
            </div>
          </div>
          {runState.persisted && runState.run ? (
            <div className="space-y-1 text-muted-foreground">
              <p className="font-mono" title={runState.run.updatedAt}>
                {fmtDateTime(runState.run.updatedAt, locale)} · {runState.path}
              </p>
              {runState.resume.completedSinceLastCheckpoint.length > 0 ? (
                <p>
                  {t('plans.sinceCheckpoint')}:{' '}
                  <span className="font-mono text-foreground">
                    {runState.resume.completedSinceLastCheckpoint.join(', ')}
                  </span>
                </p>
              ) : null}
              {runState.run.checkpoints.map((cp, i) => (
                <p key={i} className="font-mono" title={cp.at}>
                  {fmtDateTime(cp.at, locale)} · {cp.percent}% ·{' '}
                  {cp.completedTasks}/{cp.totalTasks} · {t('plans.waves')}{' '}
                  {cp.waveCount}
                  {cp.closed.length > 0
                    ? ` · ${t('plans.checkpointClosed')}: ${cp.closed.join(', ')}` : ''}
                  {cp.remaining.length > 0
                    ? ` · ${t('plans.checkpointRemaining')}: ${cp.remaining.join(', ')}` : ''}
                </p>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground">
              {t('plans.notPersisted')}{' '}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-foreground">
                scopegrain plan run --project . {plan.key} --apply
              </code>
            </p>
          )}
          {runState.resume.remainingTasks.length > 0 ? (
            <p className="text-muted-foreground">
              {t('plans.remainingTasks')}:{' '}
              <span className="font-mono text-foreground">
                {runState.resume.remainingTasks.join(', ')}
              </span>
            </p>
          ) : null}
        </div>
      ) : null}

      {runStateError ? (
        wavesError && wavesError.code === runStateError.code
          && wavesError.message === runStateError.message ? (
          // planRunState derives through planWaves first: identical
          // payloads are one root cause, not a second failure (BC-VI-019).
          <p className="font-mono text-xs text-muted-foreground">
            {t('plans.runStateBlockedByWaves')}
          </p>
        ) : (
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">
              {t('plans.runStateError')}
            </p>
            <ErrorBox error={runStateError} onRetry={() => detail.reload()} />
          </div>
        )
      ) : null}
    </div>
  );
}

function PlanDocDetail({
  name,
  onInternalLink,
}: {
  name: string;
  onInternalLink?: (href: string) => boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const detail = useApi(() => api.planDoc(name), [name], `plan-doc:${name}`);
  if (detail.loading) return <ListSkeleton rows={3} label={t('common.loading')} />;
  if (detail.error) {
    return <ErrorBox error={detail.error} onRetry={detail.reload} />;
  }
  if (!detail.data) return null;
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground" title={detail.data.updatedAt}>
        {detail.data.bytes} B · {fmtDateTime(detail.data.updatedAt, locale)}
        {detail.data.docTruncated ? ` ${t('plans.docTruncated')}` : ''}
      </p>
      <div className="rounded-md border bg-muted/40 p-4">
        <Markdown onInternalLink={onInternalLink}>{detail.data.doc}</Markdown>
      </div>
    </div>
  );
}
