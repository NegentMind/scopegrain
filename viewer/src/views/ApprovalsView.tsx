import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from '@/components/ui/card';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  api,
  type ApprovalSummary,
  type ApprovalTelemetry,
  type MalformedEntry,
} from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { usePagedList } from '@/lib/usePagedList';
import { fmtDateTime, fmtRel, shortHash } from '@/lib/format';
import { openTask } from '@/lib/nav';
import { useLocale, useT, useTEnum } from '@/lib/i18n';
import { CopyValue, EmptyBox, ErrorBox, ListSkeleton, ShortId } from '@/components/StatusBits';
import { MalformedNote, malformedDetail } from '@/components/MalformedNote';
import { RefreshDot } from '@/components/ViewSection';
import {
  RowDisclosureButton,
  SelectableRow,
  useRovingTabindex,
} from '@/components/SelectableRow';
import { focusAndScroll, focusRowById } from '@/lib/focusDetail';
import { usePoll } from '@/components/viz';
import { toneClasses, type Tone } from '@/lib/tones';
import { cn } from '@/lib/utils';

// Keyed by the stored record statuses (history entries carry the same
// status after their answer is mapped), not by the answer verbs.
const TONE: Record<string, Tone> = {
  pending: 'warn',
  approved: 'ok',
  rejected: 'err',
  declined: 'neutral',
  'needs-clarification': 'warn',
  revoked: 'neutral',
};

function fmtMs(value: number | null | undefined, none: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return none;
  }
  return `${Math.round(value)} ms`;
}

function fmtRatio(value: number | null | undefined, none: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return none;
  }
  return `${Math.round(value * 1000) / 10}%`;
}

function ApprovalDetail({
  id,
  regionId,
  focusOnOpen,
  onClose,
}: {
  id: string;
  /** DOM id wired to the row's aria-controls. */
  regionId: string;
  /** Fresh-open gate (BC-VI-009, as in Sessions): focus the region
   * only when the detail opened from closed, never when switching
   * approvals with the detail already open. */
  focusOnOpen?: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const te = useTEnum();
  const locale = useLocale();
  const { data, loading, error, reload } = useApi(() => api.approval(id), [id], `approval:${id}`);
  const a = data?.approval;
  const cardRef = useRef<HTMLDivElement>(null);
  const focusedRef = useRef(false);
  // Freeze the parent's fresh-open decision at mount: the parent's
  // prev-value state flips right after this first render, before the
  // approval payload has loaded.
  const autoFocusRef = useRef(focusOnOpen === true);
  useEffect(() => {
    if (autoFocusRef.current && a && !focusedRef.current) {
      focusedRef.current = true;
      focusAndScroll(cardRef.current);
    }
  }, [a]);
  // The panel container must exist in every state (345, as in Sessions):
  // the selected row's aria-controls references the region id from the
  // moment of selection, before the payload resolves and even if it
  // fails, so the reference never dangles at an absent element.
  const stateCard = (body: ReactNode) => (
    <Card
      id={regionId}
      role="region"
      aria-label={id}
      ref={cardRef}
      tabIndex={-1}
      className="mt-4 outline-none"
    >
      <CardContent>{body}</CardContent>
    </Card>
  );
  if (loading) return stateCard(<ListSkeleton label={t('common.loading')} />);
  if (error) return stateCard(<ErrorBox error={error} onRetry={reload} />);
  if (!a) return stateCard(<EmptyBox>{t('common.none')}</EmptyBox>);
  // The stored record carries answers in `history`: entry 0 is the
  // `created` event, the rest are `answered` (actor/answer/comment).
  // History answered entries win when present; otherwise fall back to
  // the API-derived `answers` array only when it really is an array —
  // the detail never fabricates answers the API did not return.
  const history = Array.isArray(a.history) ? a.history : [];
  const answered = history.filter((h) => h.event === 'answered');
  const answers = answered.length > 0
    ? answered
    : (Array.isArray(a.answers) ? a.answers : answered);
  // Read-only decision checkpoint projection: the owner is the last declared
  // answering actor (or unassigned); confidence is not present in the stored
  // record schema, so the UI states that explicitly instead of inventing one.
  const ownerActor = answers.length > 0
    ? answers[answers.length - 1].actor : null;
  const firstAnswer = answers.length > 0 ? answers[0] : null;
  const createdMs = Date.parse(a.createdAt ?? '');
  const firstMs = firstAnswer ? Date.parse(firstAnswer.at ?? '') : NaN;
  const firstResponseMs = Number.isFinite(createdMs)
    && Number.isFinite(firstMs) && firstMs >= createdMs
    ? firstMs - createdMs : null;
  return (
    <Card
      id={regionId}
      role="region"
      aria-labelledby={`${regionId}-title`}
      ref={cardRef}
      tabIndex={-1}
      className="mt-4 outline-none"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <div className="min-w-0">
          <CardTitle id={`${regionId}-title`} className="font-mono text-sm break-all">
            {a.id}
          </CardTitle>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge
              variant="outline"
              className={cn(toneClasses(TONE[a.status] ?? 'neutral').badge)}
            >
              {te('appr', a.status)}
            </Badge>
            <span className="text-xs text-muted-foreground" title={a.updatedAt}>
              {fmtDateTime(a.updatedAt, locale)}
            </span>
          </div>
          <CardDescription className="mt-1">
            {t('approvals.target')}: {a.target?.kind ?? t('common.none')}
            {a.target?.artifactKind ? ` · ${a.target.artifactKind}` : ''}
            {a.target?.id ? (
              a.target.kind === 'task' ? (
                <>
                  {' · '}
                  <button
                    type="button"
                    onClick={() => openTask(a.target!.id)}
                    aria-label={`${t('approvals.openTask')}: ${a.target.id}`}
                    title={a.target.id}
                    className="font-mono break-all text-primary underline-offset-4 hover:underline"
                  >
                    {a.target.id}
                  </button>
                </>
              ) : (
                <span className="font-mono break-all"> · {a.target.id}</span>
              )
            ) : null}
            {a.specId ? <>{' · '}{t('tasks.spec')} <span className="break-all">{a.specId}</span></> : <>{' · '}{t('tasks.spec')} <span>{t('common.none')}</span></>}
          </CardDescription>
          {a.target?.digest ? (
            <p className="mt-1 flex items-center gap-1 font-mono text-xs text-muted-foreground">
              <span title={a.target.digest}>
                {t('approvals.digest')}: {shortHash(a.target.digest, 12)}
                {a.target.digest.length > 12 ? '…' : ''}
              </span>
              <CopyValue
                key={a.target.digest}
                value={a.target.digest}
                objectLabel={t('approvals.digest')}
              />
            </p>
          ) : null}
          <p className="mt-1 flex items-center gap-1 font-mono text-xs text-muted-foreground">
            <span className="break-all">
              scopegrain approval show {a.id}
            </span>
            <CopyValue
              key={a.id}
              value={`scopegrain approval show ${a.id}`}
              objectLabel={t('approvals.command')}
            />
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onClose}>{t('common.close')}</Button>
      </CardHeader>
      <CardContent>
        {a.question ? (
          <div className="mb-3">
            <p className="text-xs font-medium text-muted-foreground">
              {t('approvals.question')}
            </p>
            <p className="mt-0.5 whitespace-pre-wrap break-words text-sm">
              {a.question}
            </p>
          </div>
        ) : null}
        {a.notice ? (
          <p className="mb-3 text-xs text-muted-foreground">
            {t('approvals.notice')}: {a.notice}
          </p>
        ) : null}
        <section
          aria-label={t('approvals.checkpoint')}
          className="mb-3 rounded-md border border-border/60 p-3 text-xs"
        >
          <p className="mb-1 font-medium text-muted-foreground">
            {t('approvals.checkpoint')}
          </p>
          <p>
            <span className="font-medium">{t('approvals.owner')}:</span>{' '}
            {ownerActor
              ? `${ownerActor} (${t('approvals.ownerDeclaredNote')})`
              : t('approvals.ownerUnassigned')}
          </p>
          <p>
            <span className="font-medium">{t('approvals.evidence')}:</span>{' '}
            {t('approvals.evidenceDigestBound')}
          </p>
          <p>
            <span className="font-medium">{t('approvals.confidence')}:</span>{' '}
            {t('approvals.confidenceNotRecorded')}
          </p>
          {firstResponseMs !== null ? (
            <p>
              <span className="font-medium">{t('approvals.firstResponse')}:</span>{' '}
              {fmtMs(firstResponseMs, t('common.none'))}
            </p>
          ) : null}
        </section>
        {a.options && a.options.length > 0 ? (
          <div className="mb-3 space-y-1">
            <p className="text-xs font-medium text-muted-foreground">
              {t('approvals.options')}
            </p>
            <ul className="space-y-0.5 text-sm">
              {a.options.map((o) => (
                <li key={o.id} className="flex flex-wrap items-baseline gap-2">
                  <Badge variant="outline" className="font-mono text-2xs">
                    {o.id}
                  </Badge>
                  <span className="font-medium">{o.label}</span>
                  {o.description ? (
                    <span className="text-xs text-muted-foreground">
                      {o.description}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="mb-3 font-mono text-xs text-muted-foreground">
          {t('approvals.revision')}: rev {a.revision} ·{' '}
          {fmtDateTime(a.createdAt, locale)}
        </p>
        {answers.length === 0 ? (
          <EmptyBox>{t('approvals.noAnswers')}</EmptyBox>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('approvals.answer')}</TableHead>
                <TableHead>{t('approvals.actor')}</TableHead>
                <TableHead>{t('common.at')}</TableHead>
                <TableHead>{t('approvals.rationale')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {answers.map((an, i) => (
                <TableRow key={an.revision ?? i}>
                  <TableCell>
                    <Badge variant="outline" className={cn(toneClasses(TONE[an.status ?? ''] ?? 'neutral').badge)}>
                      {an.answer ? te('appr', an.answer) : t('common.none')}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs">{an.actor ?? t('common.none')}</TableCell>
                  <TableCell className="font-mono text-xs" title={an.at}>
                    {an.at ? fmtRel(an.at, locale) : t('common.none')}
                  </TableCell>
                  <TableCell className="text-xs">{an.comment ?? t('common.none')}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {a.scope?.paths && a.scope.paths.length > 0 && (
          <div className="mt-3 text-xs text-muted-foreground">
            {t('approvals.scope')}: {a.scope.paths.join(', ')}
          </div>
        )}
        {a.scope?.effects && a.scope.effects.length > 0 && (
          <div className="mt-1 text-xs text-muted-foreground">
            {t('approvals.effects')}:{' '}
            <span className="font-mono break-all">
              {a.scope.effects.join(', ')}
            </span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function ApprovalsView() {
  const t = useT();
  const te = useTEnum();
  const locale = useLocale();
  const list = usePagedList<ApprovalSummary, MalformedEntry, ApprovalTelemetry>({
    pageSize: 200,
    getKey: (a) => a.id,
    cacheKey: 'paged:approvals',
    fetchPage: async (limit, offset) => {
      const r = await api.approvals(limit, offset);
      return {
        items: r.approvals, malformed: r.malformed, truncated: r.truncated,
        scanTruncated: r.scanTruncated === true,
        meta: r.telemetry,
      };
    },
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const [prevOpenId, setPrevOpenId] = useState<string | null>(null);
  useEffect(() => {
    setPrevOpenId(openId);
  }, [openId]);
  const roving = useRovingTabindex<HTMLTableSectionElement>();
  usePoll(list.reload);

  if (list.loading) return <ListSkeleton label={t('common.loading')} />;
  if (list.error && list.items.length === 0) {
    return <ErrorBox error={list.error} onRetry={list.reload} />;
  }
  const approvals = list.items;
  const malformed = list.malformed;
  const telemetry = list.meta;
  const volume = telemetry?.volume;
  const latency = telemetry?.latencyMs;
  const fatigue = telemetry?.fatigue;
  const stopIdx = Math.max(0, approvals.findIndex((a) => a.id === openId));
  const toggleApproval = (id: string) => {
    if (openId === id) {
      setOpenId(null);
      focusRowById(`approval-row-${id}`);
    } else {
      setOpenId(id);
    }
  };

  return (
    <div>
      <Card>
        {/* No duplicated CardHeader (audit P2-07): the view header above
            already shows title + description. */}
        <CardContent>
          <div className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
            <RefreshDot active={list.refreshing} />
            {(list.truncated || list.scanTruncated) ? t('common.truncatedByApi').trim() : null}
          </div>
          {volume && latency && fatigue ? (
            <section
              aria-label={t('approvals.telemetry')}
              className="mb-4 rounded-md border border-border/60 p-3"
            >
              <p className="text-xs font-medium text-muted-foreground">
                {t('approvals.telemetry')}
              </p>
              <p className="mt-0.5 text-2xs text-muted-foreground">
                {t('approvals.telemetryNote')}
              </p>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
                <div>
                  <dt className="text-muted-foreground">{t('approvals.telemetryTotal')}</dt>
                  <dd className="tabular-nums">{volume.total}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t('approvals.telemetryPending')}</dt>
                  <dd className="tabular-nums">{volume.byStatus.pending ?? 0}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t('approvals.telemetryAnswers')}</dt>
                  <dd className="tabular-nums">{volume.answers}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t('approvals.telemetryReAnswers')}</dt>
                  <dd className="tabular-nums">{volume.reAnswers}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t('approvals.telemetryBacklog')}</dt>
                  <dd className="tabular-nums">{fatigue.pendingBacklog}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t('approvals.telemetryReAnswerRatio')}</dt>
                  <dd className="tabular-nums">{fmtRatio(fatigue.reAnswerRatio, t('common.none'))}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t('approvals.telemetryFirstResponseP50')}</dt>
                  <dd className="tabular-nums">{fmtMs(latency.firstResponseP50, t('common.none'))}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t('approvals.telemetryFirstResponseP95')}</dt>
                  <dd className="tabular-nums">{fmtMs(latency.firstResponseP95, t('common.none'))}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t('approvals.telemetryPendingP50')}</dt>
                  <dd className="tabular-nums">{fmtMs(latency.pendingP50, t('common.none'))}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t('approvals.telemetryDecisionsPerDay')}</dt>
                  <dd className="tabular-nums">
                    {fatigue.decisionsPerDay === null
                      ? t('common.none') : fatigue.decisionsPerDay}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t('approvals.telemetryPeakDay')}</dt>
                  <dd className="tabular-nums">
                    {fatigue.peakDayDecisions
                      ? `${fatigue.peakDayDecisions.date} (${fatigue.peakDayDecisions.decisions})`
                      : t('common.none')}
                  </dd>
                </div>
              </dl>
            </section>
          ) : null}
          {approvals.length === 0 ? (
            <EmptyBox hint={t('approvals.emptyHint')}>{t('approvals.empty')}</EmptyBox>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-28">{t('approvals.status')}</TableHead>
                  <TableHead>{t('common.id')}</TableHead>
                  <TableHead>{t('approvals.target')}</TableHead>
                  <TableHead>{t('approvals.answers')}</TableHead>
                  <TableHead>{t('common.updatedAt')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody {...roving}>
                {approvals.map((a, i) => (
                  <SelectableRow
                    key={a.id}
                    id={`approval-row-${a.id}`}
                    selected={openId === a.id}
                    tabIndex={i === stopIdx ? 0 : -1}
                    onSelect={() => toggleApproval(a.id)}
                  >
                    <TableCell>
                      <Badge variant="outline" className={cn(toneClasses(TONE[a.status] ?? 'neutral').badge)}>
                        {te('appr', a.status)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {/* 734: disclosure on a real button, not on the <tr>
                          (axe aria-conditional-attr); tabIndex -1 keeps
                          the 448 roving stop on the row. */}
                      <RowDisclosureButton
                        expanded={openId === a.id}
                        controls={openId === a.id ? `approval-detail-${a.id}` : undefined}
                        label={`${a.id.slice(0, 8)} — ${t('approvals.title')}`}
                        onToggle={() => toggleApproval(a.id)}
                      >
                        <ShortId id={a.id} />
                      </RowDisclosureButton>
                    </TableCell>
                    <TableCell className="text-xs">{a.target?.kind ?? t('common.none')}</TableCell>
                    <TableCell className="tabular-nums">{a.answersCount ?? a.answers}</TableCell>
                    <TableCell className="text-xs text-muted-foreground" title={a.updatedAt}>
                      {fmtRel(a.updatedAt, locale)}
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
                  : `${t('common.loadMore')} (${approvals.length})`}
              </Button>
            </div>
          ) : null}
          {list.error && approvals.length > 0 ? (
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
        <ApprovalDetail
          id={openId}
          regionId={`approval-detail-${openId}`}
          focusOnOpen={prevOpenId === null}
          onClose={() => {
            const closing = openId;
            setOpenId(null);
            focusRowById(`approval-row-${closing}`);
          }}
        />
      )}
    </div>
  );
}
