import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { Check, ChevronDown, Circle, Clock, Minus, type LucideIcon } from 'lucide-react';
import {
  api,
  type StepStatus,
  type TaskDetail,
  type TaskMethodology,
} from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { ListSkeleton, StateBadge, TagBadges } from '@/components/StatusBits';
import { cn } from '@/lib/utils';
import { useLocale, useT, useTEnum } from '@/lib/i18n';
import {
  isExternalHref, Markdown, scrollToAnchor,
} from '@/components/Markdown';
import { fmtDateTime, shortHash } from '@/lib/format';
import { toneClasses, STEP_TONE, type Tone } from '@/lib/tones';

// Disposition is an outcome, so it maps onto the shared semantic triad
// (audit E1): deferred→warn, icebox/future→info, discarded→neutral,
// cancelled→err. Consumed by the tasks table and this detail panel.
export const DISPOSITION_TONE: Record<string, Tone> = {
  deferred: 'warn',
  icebox: 'info',
  future: 'info',
  discarded: 'neutral',
  cancelled: 'err',
};

// Step status is never color alone (BC-VD-003 / WCAG 1.4.1): a distinct
// icon shape per status plus the status word in sr-only text preceding
// the step name; the tone map lives in lib/tones.
const STEP_ICON: Record<StepStatus, LucideIcon> = {
  done: Check,
  skipped: Minus,
  pending: Clock,
};

function StepStatusIcon({ status }: { status: string }) {
  const tone = STEP_TONE[status as StepStatus] ?? 'neutral';
  const Icon = STEP_ICON[status as StepStatus] ?? Circle;
  return (
    <Icon
      aria-hidden
      className={cn('size-3.5 shrink-0', toneClasses(tone).text)}
    />
  );
}

export function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={label}>
      <h4 className="mb-1 text-xs font-medium uppercase text-muted-foreground">
        {label}
      </h4>
      {children}
    </section>
  );
}

function KV({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-2">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="break-words">{v}</dd>
    </div>
  );
}

function joinNames(xs: string[] | null | undefined): string | null {
  return Array.isArray(xs) && xs.length > 0 ? xs.join(', ') : null;
}

// Task files have no in-view document destination: anchors scroll,
// externals open normally and relative links are handled inert (the task
// detail stays open; the viewer router hash is never touched).
function taskDocInternalLink(href: string): boolean {
  if (scrollToAnchor(href)) return true;
  if (isExternalHref(href)) return false;
  return true;
}

function TaskDocSection({ id }: { id: string }) {
  const t = useT();
  const locale = useLocale();
  const doc = useApi(() => api.taskDoc(id), [id], `task-doc:${id}`);
  if (doc.loading) return <ListSkeleton rows={2} />;
  if (doc.error) return null;
  if (!doc.data?.doc) {
    return <p className="text-xs text-muted-foreground">{t('tasks.docMissing')}</p>;
  }
  return (
    <Collapsible>
      <CollapsibleTrigger
        className="group flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <ChevronDown className="size-3.5 transition-transform group-data-[state=closed]:-rotate-90" />
        <span className="sr-only">{t('tasks.doc')}: </span>
        {doc.data.bytes} B ·{' '}
        {doc.data.updatedAt ? fmtDateTime(doc.data.updatedAt, locale) : ''}
        {doc.data.docTruncated ? t('common.truncatedByApi') : ''}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-2 max-h-[36rem] overflow-auto rounded-md border bg-muted/40 p-3">
          <Markdown onInternalLink={taskDocInternalLink}>{doc.data.doc}</Markdown>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function TaskDetailPanel({
  task,
  onSelect,
}: {
  task: TaskDetail;
  onSelect: (id: string) => void;
}) {
  const t = useT();
  const te = useTEnum();
  const locale = useLocale();
  const relEntries = Object.entries(task.relations ?? {})
    .filter(([, ids]) => ids.length > 0);
  const analysis = task.analysis ?? null;
  const analysisFields = analysis
    ? (['blastRadius', 'impact', 'debt', 'debugEvidence', 'security',
        'performance'] as const).filter((k) => analysis[k])
    : [];
  const m: TaskMethodology | null = task.methodology ?? null;
  const verification = task.verification;
  const review = task.review;
  const uncertainty = task.uncertainty;
  const uncertaintyObj = uncertainty !== null && typeof uncertainty === 'object'
    ? uncertainty : null;
  const hasExecution = task.agentRole != null
    || joinNames(task.allowedTools) !== null
    || joinNames(task.requiredCapabilities) !== null
    || (Array.isArray(task.expectedOutputs) && task.expectedOutputs.length > 0)
    || joinNames(task.directives) !== null
    || (task.sharedContext != null
      && typeof task.sharedContext === 'object'
      && !Array.isArray(task.sharedContext)
      && Object.keys(task.sharedContext).length > 0)
    || task.dataClassification != null
    || task.sideEffects != null || task.executionType != null
    || task.outputContract != null || task.reviewRubric != null
    || task.fallback != null || task.contextInheritance != null
    || task.modelTier != null
    || (task.budget != null && Object.keys(task.budget).length > 0);
  const KNOWN_ANALYSIS_KEYS = [
    'blastRadius', 'impact', 'invariants', 'debt', 'debugEvidence',
    'security', 'performance',
  ];
  const otherAnalysisEntries = analysis
    ? Object.entries(analysis).filter(([k]) => !KNOWN_ANALYSIS_KEYS.includes(k))
    : [];
  return (
    <div className="space-y-4 text-sm">
      <div>
        <h3 className="text-base font-semibold">
          {task.title}
          {task.titleTruncated ? t('common.truncatedByApi') : ''}
        </h3>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <StateBadge state={task.state} />
          <Badge variant="secondary">rev {task.revision}</Badge>
          <Badge variant="secondary">v{task.schemaVersion}</Badge>
          {task.priority && <Badge variant="outline" className="font-mono">{task.priority}</Badge>}
          {task.severity && <Badge variant="outline">{te('sev', task.severity)}</Badge>}
          {task.type && <Badge variant="outline">{te('type', task.type)}</Badge>}
          {task.effort && <Badge variant="outline">{task.effort}</Badge>}
          {task.disposition && (
            <Badge variant="outline"
              className={cn(toneClasses(DISPOSITION_TONE[task.disposition.kind] ?? 'neutral').badge)}>
              {t(`disp.${task.disposition.kind}`)}
            </Badge>
          )}
          {task.backlog && <Badge variant="secondary" className="font-mono">{task.backlog}</Badge>}
          <TagBadges tags={task.tags} />
          {uncertaintyObj && (
            <Badge variant="outline" className={cn(toneClasses('warn').badge)}>
              {t('tasks.uncertainty')}: {uncertaintyObj.uphill ?? 0}↑ {uncertaintyObj.downhill ?? 0}↓
            </Badge>
          )}
          {typeof uncertainty === 'string' && uncertainty && (
            <Badge variant="outline" className={cn(toneClasses('warn').badge)}>
              {t('tasks.uncertainty')}: {uncertainty}
            </Badge>
          )}
        </div>
      </div>

      <Field label={t('tasks.context')}>
        <dl className="space-y-1 text-xs">
          <KV k={t('common.id')} v={<span className="font-mono break-all">{task.id}</span>} />
          {task.createdAt ? <KV k={t('tasks.created')} v={fmtDateTime(task.createdAt, locale)} /> : null}
          {task.updatedAt ? <KV k={t('common.updatedAt')} v={fmtDateTime(task.updatedAt, locale)} /> : null}
          {task.slug ? <KV k="slug" v={<span className="font-mono">{task.slug}</span>} /> : null}
          <KV k={t('tasks.route')} v={task.methodologyRoute ?? m?.preferredRoute ?? t('common.none')} />
          {task.planKey ? <KV k={t('tasks.plan')} v={<span className="font-mono">{task.planKey}</span>} /> : null}
          {(task.scope?.length ?? 0) > 0 ? <KV k="scopeCount" v={String(task.scope!.length)} /> : null}
          {(task.scenarioRefs?.length ?? 0) > 0 ? <KV k="scenarioRefCount" v={String(task.scenarioRefs!.length)} /> : null}
          {task.specId ? <KV k={t('tasks.spec')} v={<span className="font-mono break-all">{task.specId}</span>} /> : null}
          {task.designId ? <KV k={t('tasks.design')} v={<span className="font-mono break-all">{task.designId}</span>} /> : null}
          {task.source ? <KV k={t('tasks.source')} v={task.source} /> : null}
          {task.estimate ? (
            <KV k={t('tasks.estimate')} v={
              [
                task.estimate.turns !== undefined ? `${task.estimate.turns} ${t('tasks.turns')}` : null,
                task.estimate.appetite ? `${t('tasks.appetite')}: ${task.estimate.appetite}` : null,
              ].filter(Boolean).join(' · ')
            } />
          ) : null}
          {(task.scenarioRefs?.length ?? 0) > 0 ? (
            <KV k={t('tasks.scenarios')} v={
              task.scenarioRefs!.map((s) => `${s.requirementId}/${s.scenarioId}`).join(', ')
            } />
          ) : null}
        </dl>
      </Field>

      {m && (
        <Field label={t('tasks.contextMethodology')}>
          <dl className="space-y-1 text-xs">
            {m.request ? <KV k={t('tasks.request')} v={m.request} /> : null}
            {m.intent ? <KV k={t('tasks.intent')} v={m.intent} /> : null}
            {m.authorization ? (
              <KV k={t('tasks.authorization')} v={
                [m.authorization.status, m.authorization.actor, m.authorization.reference]
                  .filter(Boolean).join(' · ')
              } />
            ) : null}
            {m.understanding ? <KV k={t('tasks.understanding')} v={m.understanding} /> : null}
            {m.uncertainty ? <KV k={t('tasks.uncertainty')} v={m.uncertainty} /> : null}
            {m.risk ? <KV k={t('tasks.risk')} v={
              [m.risk, ...(m.riskCategories ?? [])].filter(Boolean).join(' · ')
            } /> : null}
            {m.continuity ? <KV k={t('tasks.continuity')} v={m.continuity} /> : null}
            {(m.evidence?.length ?? 0) > 0 ? (
              <KV k={t('tasks.evidence')} v={
                <ul className="list-inside list-disc">
                  {m.evidence!.map((e, i) => <li key={i}>{e}</li>)}
                </ul>
              } />
            ) : null}
          </dl>
        </Field>
      )}

      {task.disposition && (
        <Field label={t('tasks.disposition')}>
          <p className="text-xs text-muted-foreground">
            {task.disposition.reason ?? ''}
            {task.disposition.by ? ` · ${task.disposition.by}` : ''}
            {task.disposition.at
              ? ` · ${fmtDateTime(task.disposition.at, locale)}`
              : ''}
          </p>
        </Field>
      )}

      {hasExecution ? (
        <Field label={t('tasks.execution')}>
          <dl className="space-y-1 text-xs">
            {task.agentRole ? <KV k="agentRole" v={task.agentRole} /> : null}
            {joinNames(task.allowedTools) ? <KV k="allowedTools" v={<span className="font-mono">{joinNames(task.allowedTools)}</span>} /> : null}
            {joinNames(task.requiredCapabilities) ? <KV k="requiredCapabilities" v={<span className="font-mono">{joinNames(task.requiredCapabilities)}</span>} /> : null}
              {task.modelTier ? <KV k="modelTier" v={task.modelTier} /> : null}
              {task.executionType ? <KV k="executionType" v={task.executionType} /> : null}
              {task.sideEffects ? <KV k="sideEffects" v={task.sideEffects} /> : null}
              {task.dataClassification ? <KV k="dataClassification" v={task.dataClassification} /> : null}
              {task.contextInheritance ? <KV k="contextInheritance" v={task.contextInheritance} /> : null}
              {(Array.isArray(task.expectedOutputs) && task.expectedOutputs.length > 0) ? (
                <KV k="expectedOutputs" v={
                  <ul className="list-inside list-disc font-mono">
                    {task.expectedOutputs!.map((o, i) => (
                      <li key={i}>
                        {o.path}
                        {o.mustExist ? ' (mustExist)' : ''}
                        {o.mustBeNonEmpty ? ' (mustBeNonEmpty)' : ''}
                      </li>
                    ))}
                  </ul>
                } />
              ) : null}
              {joinNames(task.directives) ? <KV k="directives" v={joinNames(task.directives)} /> : null}
              {task.sharedContext && typeof task.sharedContext === 'object'
                && !Array.isArray(task.sharedContext)
                && Object.keys(task.sharedContext).length > 0 ? (
                <KV k="sharedContext" v={
                  <span className="font-mono">
                    {Object.entries(task.sharedContext)
                      .map(([k, v]) => `${k}: ${v}`).join(' · ')}
                  </span>
                } />
              ) : null}
              {task.outputContract ? <KV k="outputContract" v={task.outputContract} /> : null}
              {task.reviewRubric ? <KV k="reviewRubric" v={task.reviewRubric} /> : null}
              {task.fallback ? (
                <KV k="fallback" v={`${task.fallback.onFail ?? '—'}${task.fallback.note ? ` — ${task.fallback.note}` : ''}`} />
              ) : null}
              {task.budget ? (
                <KV k="budget" v={
                  <pre className="max-h-64 overflow-auto rounded-md border bg-muted/50 p-2 font-mono text-2xs whitespace-pre-wrap break-all">
                    {JSON.stringify(task.budget, null, 2)}
                  </pre>
                } />
              ) : null}
          </dl>
        </Field>
      ) : null}

      <Field label={t('tasks.contract')}>
        <p className="whitespace-pre-wrap break-words">{task.contract}</p>
        {task.contractTruncated ? (
          <p className="text-xs text-muted-foreground">{t('common.truncatedByApi')}</p>
        ) : null}
      </Field>

      {task.blastRadius ? (
        <Field label={t('tasks.blastRadius')}>
          <div className="space-y-2 text-xs">
            <p className="whitespace-pre-wrap break-words">{task.blastRadius.summary}</p>
            {task.blastRadius.affectedPaths.length > 0 ? (
              <div>
                <h5 className="mb-1 font-medium text-muted-foreground">
                  {t('tasks.affectedPaths')}
                </h5>
                <ul className="list-inside list-disc font-mono">
                  {task.blastRadius.affectedPaths.map((p, i) => (
                    <li key={`${p}:${i}`}>{p}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {task.blastRadius.riskNote ? (
              <div>
                <h5 className="mb-1 font-medium text-muted-foreground">
                  {t('tasks.riskNote')}
                </h5>
                <p className="whitespace-pre-wrap break-words text-muted-foreground">
                  {task.blastRadius.riskNote}
                </p>
              </div>
            ) : null}
          </div>
        </Field>
      ) : null}

      {(task.dependsOn?.length ?? 0) > 0 && (
        <Field label={t('tasks.dependsOn')}>
          <div className="flex flex-wrap gap-1">
            {task.dependsOn!.map((id) => (
              <Button key={id} variant="outline" size="sm"
                className="h-6 px-1.5 font-mono text-xs"
                aria-label={id}
                onClick={() => onSelect(id)}>
                {shortHash(id)}
              </Button>
            ))}
          </div>
        </Field>
      )}

      {relEntries.length > 0 && (
        <Field label={t('tasks.relations')}>
          <div className="space-y-1">
            {relEntries.map(([kind, ids]) => (
              <div key={kind} className="flex flex-wrap items-center gap-1">
                <Badge variant="secondary" className="font-mono text-2xs">{kind}</Badge>
                {ids.map((id) => (
                  <Button key={id} variant="outline" size="sm"
                    className="h-6 px-1.5 font-mono text-xs"
                    aria-label={id}
                    onClick={() => onSelect(id)}>
                    {shortHash(id)}
                  </Button>
                ))}
              </div>
            ))}
          </div>
        </Field>
      )}

      {(task.goalIds?.length ?? 0) > 0 && (
        <Field label={t('tasks.goals')}>
          <div className="flex flex-wrap gap-1">
            {task.goalIds!.map((id) => (
              <Badge key={id} variant="outline" className="font-mono h-auto whitespace-normal break-all">{id}</Badge>
            ))}
          </div>
        </Field>
      )}

      {(task.steps?.length ?? 0) > 0 && (
        <Field label={t('tasks.steps')}>
          <ol className="space-y-1.5">
            {task.steps!.map((s, i) => (
              <li key={i} className="text-xs">
                <div className="flex items-center gap-2">
                  <StepStatusIcon status={s.status} />
                  <span className={cn(s.status === 'skipped' && 'line-through')}>
                    <span className="sr-only">({te('step', s.status)}) </span>
                    {s.name ?? s.text}
                  </span>
                </div>
                {(s.action || s.verify || (s.files?.length ?? 0) > 0) && (
                  <dl className="ml-4 mt-0.5 space-y-0.5 text-2xs text-muted-foreground">
                    {s.action ? <KV k={t('tasks.stepAction')} v={s.action} /> : null}
                    {s.verify ? <KV k={t('tasks.stepVerify')} v={<span className="font-mono">{s.verify}</span>} /> : null}
                    {(s.files?.length ?? 0) > 0 ? (
                      <KV k={t('tasks.stepFiles')} v={
                        <span className="font-mono">{s.files!.join(', ')}</span>
                      } />
                    ) : null}
                  </dl>
                )}
              </li>
            ))}
          </ol>
        </Field>
      )}

      {(verification
        && ((verification.checks?.length ?? 0) > 0
          || (verification.coverage?.length ?? 0) > 0
          || verification.outcomeEvidenceId)) && (
        <Field label={t('tasks.verification')}>
          <ul className="space-y-1.5 text-xs">
            {(verification.checks ?? []).map((c, i) => (
              <li key={i}>
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className={cn(
                    'font-mono text-2xs',
                    c.status === 'pass'
                      ? toneClasses('ok').badge
                      : toneClasses('err').badge,
                  )}>{te('check', c.status)}</Badge>
                  <span className="font-mono">{c.command}</span>
                  {c.cwd ? (
                    <span className="font-mono text-2xs text-muted-foreground">
                      @{c.cwd}
                    </span>
                  ) : null}
                </div>
                {c.evidence ? (
                  <p className="ml-1 mt-0.5 text-2xs text-muted-foreground">{c.evidence}</p>
                ) : null}
                {c.verifyRun ? (
                  <span className="ml-1 mt-0.5 block space-y-0.5 font-mono text-2xs break-all text-muted-foreground">
                    <span className="block">
                      verifyRun: {c.verifyRun.commandId} · {c.verifyRun.runId}
                    </span>
                    <span className="block">
                      operationId: {c.verifyRun.operationId}
                    </span>
                    <span className="block">
                      eventId: {c.verifyRun.eventId}
                    </span>
                    <span className="block">
                      sourceHash: {c.verifyRun.sourceHash}
                    </span>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          {(verification.coverage?.length ?? 0) > 0 ? (
            <ul className="mt-1.5 space-y-0.5 text-2xs text-muted-foreground">
              {verification.coverage!.map((cov, i) => (
                <li key={i} className="font-mono">
                  {cov.requirementId}/{cov.scenarioId} → [
                  {cov.checkIndexes.join(', ')}]
                </li>
              ))}
            </ul>
          ) : null}
          {verification.schemaVersion ? (
            <p className="font-mono text-2xs text-muted-foreground">
              schemaVersion: {verification.schemaVersion}
            </p>
          ) : null}
          {verification.outcomeEvidenceId ? (
            <p className="mt-1 font-mono text-2xs break-all text-muted-foreground">
              outcomeEvidenceId: {verification.outcomeEvidenceId}
            </p>
          ) : null}
        </Field>
      )}

      {review && (
        <Field label={t('tasks.review')}>
          <dl className="space-y-1 text-xs">
            {review.schemaVersion ? <KV k="schemaVersion" v={String(review.schemaVersion)} /> : null}
            {review.verdict ? <KV k={t('tasks.verdict')} v={review.verdict} /> : null}
            {review.mode ? <KV k={t('tasks.mode')} v={review.mode} /> : null}
            {review.reviewer ? <KV k={t('tasks.reviewer')} v={review.reviewer} /> : null}
            {review.authorContext ? <KV k={t('tasks.authorContext')} v={review.authorContext} /> : null}
            {review.reviewerContext ? <KV k={t('tasks.reviewerContext')} v={review.reviewerContext} /> : null}
            {review.authorContextId ? (
              <KV k="authorContextId" v={<span className="font-mono break-all">{review.authorContextId}</span>} />
            ) : null}
            {review.reviewerContextId ? (
              <KV k="reviewerContextId" v={<span className="font-mono break-all">{review.reviewerContextId}</span>} />
            ) : null}
            {review.owner ? <KV k={t('tasks.owner')} v={review.owner} /> : null}
            {review.reference ? <KV k={t('tasks.reference')} v={review.reference} /> : null}
            {review.reason ? <KV k={t('tasks.reason')} v={review.reason} /> : null}
          </dl>
        </Field>
      )}

      {(analysisFields.length > 0 || otherAnalysisEntries.length > 0
        || (Array.isArray(analysis?.invariants) && analysis.invariants.length > 0)) && (
        <Field label={t('tasks.analysis')}>
          <dl className="space-y-1 text-xs">
            {analysisFields.map((k) => (
              <div key={k}>
                <dt className="font-mono text-muted-foreground">{k}</dt>
                <dd className="whitespace-pre-wrap break-words">{String(analysis![k])}</dd>
              </div>
            ))}
            {Array.isArray(analysis!.invariants) && analysis!.invariants.length > 0 && (
              <div>
                <dt className="font-mono text-muted-foreground">invariants</dt>
                <dd><ul className="list-inside list-disc">
                  {analysis!.invariants.map((iv, i) => <li key={i}>{iv}</li>)}
                </ul></dd>
              </div>
            )}
            {otherAnalysisEntries.map(([k, v]) => (
              <div key={k}>
                <dt className="font-mono text-muted-foreground">{k}</dt>
                <dd className="whitespace-pre-wrap break-words">
                  {typeof v === 'string' ? v : JSON.stringify(v)}
                </dd>
              </div>
            ))}
          </dl>
        </Field>
      )}

      {(task.skills?.length ?? 0) > 0 && (
        <Field label={t('tasks.skills')}>
          <div className="flex flex-wrap gap-1">
            {task.skills!.map((s) => (
              <Badge key={s} variant="secondary" className="font-mono text-2xs">{s}</Badge>
            ))}
          </div>
        </Field>
      )}

      {(task.notes?.length ?? 0) > 0 && (
        <Field label={t('tasks.notes')}>
          <ul className="space-y-0.5 text-xs">
            {task.notes!.map((n, i) => {
              const note = typeof n === 'string' ? { text: n } : n;
              return (
                <li key={i}>
                  {typeof note.at === 'string' && (
                    <span className="font-mono tabular-nums text-muted-foreground">
                      {fmtDateTime(note.at, locale)}{' '}
                    </span>
                  )}
                  {typeof note.by === 'string' && (
                    <span className="text-muted-foreground">[{note.by}] </span>
                  )}
                  {note.text}
                </li>
              );
            })}
          </ul>
        </Field>
      )}

      <Field label={t('tasks.authorContext')}>
        <p className="whitespace-pre-wrap break-words">{task.authorContext}</p>
        {task.authorContextTruncated ? (
          <p className="text-xs text-muted-foreground">{t('common.truncatedByApi')}</p>
        ) : null}
      </Field>

      {task.scope.length > 0 ? (
        <Field label={t('tasks.files')}>
          <ul className="list-inside list-disc font-mono text-xs">
            {task.scope.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </Field>
      ) : null}

      <Field label={t('tasks.doc')}>
        <TaskDocSection id={task.id} />
      </Field>

      <Field label={t('tasks.history')}>
        <ol className="space-y-1 border-l-2 border-border pl-3">
          {task.history.map((h, i) => (
            <li key={i} className="text-xs">
              <span className="font-mono tabular-nums text-muted-foreground">
                {fmtDateTime(h.at, locale)}
              </span>{' '}
              {te('ev', h.event)}
              {h.revision != null ? (
                <span className="ml-1 font-mono text-2xs tabular-nums text-muted-foreground">
                  rev {h.revision}
                </span>
              ) : null}
              {h.event === 'reassessed' ? (
                // from/to are methodology ROUTES here (light|sdd|blocked,
                // null-from on pre-methodology records), not lifecycle
                // states: a labelled neutral badge, never a StateBadge.
                // riskFrom/riskTo ride next to the route pair (task 263).
                <>
                  {' '}
                  <Badge variant="secondary" className="font-mono text-2xs">
                    {t('tasks.route')}: {h.from ?? '—'} → {h.to ?? '—'}
                  </Badge>
                  {(h.riskFrom != null || h.riskTo != null) ? (
                    <Badge variant="secondary" className="ml-1 font-mono text-2xs">
                      {t('tasks.risk')}: {h.riskFrom ?? '—'} → {h.riskTo ?? '—'}
                    </Badge>
                  ) : null}
                </>
              ) : h.from || h.to ? (
                <>
                  {' '}
                  {h.from ? <StateBadge state={h.from} /> : null}
                  {' → '}
                  {h.to ? <StateBadge state={h.to} /> : null}
                </>
              ) : h.state ? (
                <> <StateBadge state={h.state} /></>
              ) : null}
              {(h.fields?.length ?? 0) > 0 ? (
                <span className="ml-1 font-mono text-2xs text-muted-foreground">
                  fields: {h.fields!.join(', ')}
                </span>
              ) : null}
              {h.actor ? (
                <span className="ml-1 text-muted-foreground"> · {h.actor}</span>
              ) : null}
              {h.reference ? (
                <span className="ml-1 font-mono text-2xs text-muted-foreground">
                  reference: {h.reference}
                </span>
              ) : null}
              {h.reason ? (
                <span className="ml-1 text-muted-foreground"> — {h.reason}</span>
              ) : null}
              {h.stallClearance ? (
                <span className="ml-1 font-mono text-2xs text-muted-foreground">
                  stallClearance: {h.stallClearance.by} — {h.stallClearance.reason}
                </span>
              ) : null}
              {h.runId ? (
                <span className="block font-mono text-2xs break-all text-muted-foreground">
                  runId: {h.runId}
                </span>
              ) : null}
              {(h.migrationKey || h.artifactId || h.artifactDigest
                || h.approvalId || h.methodologyChange
                || h.beforeStaticDigest || h.afterStaticDigest
                || (h.journalOperationId && h.journalOperationId !== h.runId)) ? (
                // formal-binding-migration lineage (migrations.mjs): the
                // approved artifact/approval identity behind the binding.
                <span className="block font-mono text-2xs break-all text-muted-foreground">
                  {h.migrationKey ? (
                    <span className="block">migrationKey: {h.migrationKey}</span>
                  ) : null}
                  {h.artifactId ? (
                    <span className="block">artifactId: {h.artifactId}</span>
                  ) : null}
                  {h.artifactDigest ? (
                    <span className="block">artifactDigest: {h.artifactDigest}</span>
                  ) : null}
                  {h.approvalId ? (
                    <span className="block">approvalId: {h.approvalId}</span>
                  ) : null}
                  {h.methodologyChange ? (
                    <span className="block">methodologyChange: {h.methodologyChange}</span>
                  ) : null}
                  {h.beforeStaticDigest ? (
                    <span className="block">beforeStaticDigest: {h.beforeStaticDigest}</span>
                  ) : null}
                  {h.afterStaticDigest ? (
                    <span className="block">afterStaticDigest: {h.afterStaticDigest}</span>
                  ) : null}
                  {(h.journalOperationId && h.journalOperationId !== h.runId) ? (
                    <span className="block">journalOperationId: {h.journalOperationId}</span>
                  ) : null}
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      </Field>
    </div>
  );
}
