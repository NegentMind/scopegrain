import {
  Card,
  CardContent,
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
import {
  api, type OutcomeMetrics, type RetentionSignals, type SessionConsumption,
  type SurfaceUsage, type SurfaceUsageSection, type VerifyRunMetrics,
} from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { useApi } from '@/lib/useApi';
import { pct } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { EmptyBox, ErrorBox, ListSkeleton } from '@/components/StatusBits';
import { MalformedNote, malformedDetail } from '@/components/MalformedNote';

// pct() yields null for a 0 denominator — a 0/0 ratio renders '—', never
// a fake 100.0% (audit P2-11).
function fmtPct(v: number | null, none: string): string {
  return v === null ? none : `${v.toFixed(1)}%`;
}

function ms(v: number | null): string {
  if (v === null) return '—';
  if (v < 60_000) return `${(v / 1000).toFixed(0)}s`;
  if (v < 3_600_000) return `${(v / 60_000).toFixed(1)}m`;
  return `${(v / 3_600_000).toFixed(1)}h`;
}

// Verification-run durations span sub-second checks up to the full suite, so
// keep one decimal below a minute instead of collapsing 400 ms to "0s".
function fmtMs(v: number | null): string {
  if (v === null) return '—';
  if (v < 1000) return `${v} ms`;
  if (v < 60_000) return `${(v / 1000).toFixed(1)} s`;
  if (v < 3_600_000) return `${(v / 60_000).toFixed(1)} min`;
  return `${(v / 3_600_000).toFixed(1)} h`;
}

const VERIFY_BUDGET_VARIANT: Record<
  VerifyRunMetrics['commands'][number]['budget']['status'],
  'default' | 'secondary' | 'destructive' | 'outline'
> = {
  ok: 'secondary',
  regression: 'destructive',
  undeclared: 'outline',
  'no-samples': 'outline',
};

function verifyRunStatusLabel(
  t: (key: string) => string,
  status: VerifyRunMetrics['commands'][number]['budget']['status'],
): string {
  switch (status) {
    case 'ok': return t('metrics.verifyRunStatusOk');
    case 'regression': return t('metrics.verifyRunStatusRegression');
    case 'undeclared': return t('metrics.verifyRunStatusUndeclared');
    default: return t('metrics.verifyRunStatusNoSamples');
  }
}

function VerifyRunsSection({
  t,
  vr,
}: {
  t: (key: string) => string;
  vr: VerifyRunMetrics;
}) {
  const c = vr.coverage;
  const coverage = t('metrics.verifyRunsCoverage')
    .replace('{approved}', String(c.approvedCommands))
    .replace('{withRuns}', String(c.commandsWithRuns))
    .replace('{withoutRuns}', String(c.commandsWithoutRuns))
    .replace('{valid}', String(c.validArtifacts))
    .replace('{malformed}', String(c.malformedArtifacts))
    .replace('{unmatched}', String(c.unmatchedArtifacts));
  return (
    <section aria-label={t('metrics.verifyRuns')} className="space-y-2">
      <h3 className="text-sm font-medium">{t('metrics.verifyRuns')}</h3>
      <p className="text-xs text-muted-foreground">{coverage}</p>
      {c.truncated ? (
        <p className="text-xs text-muted-foreground">
          {t('metrics.verifyRunsTruncated')}
        </p>
      ) : null}
      {vr.commands.length === 0 ? (
        <EmptyBox>{t('metrics.verifyRunsEmpty')}</EmptyBox>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('metrics.verifyRunCommand')}</TableHead>
              <TableHead className="w-16 text-right">
                {t('metrics.verifyRunSamples')}
              </TableHead>
              <TableHead className="w-20 text-right">p50</TableHead>
              <TableHead className="w-20 text-right">p95</TableHead>
              <TableHead className="w-24 text-right">
                {t('metrics.verifyRunLast')}
              </TableHead>
              <TableHead className="w-24 text-right">
                {t('metrics.verifyRunBudget')}
              </TableHead>
              <TableHead>{t('metrics.verifyRunStatus')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {vr.commands.map((cmd) => (
              <TableRow key={cmd.commandId}>
                <TableCell className="font-mono text-xs">
                  <span className="block break-all">{cmd.command}</span>
                  {cmd.cwd && cmd.cwd !== '.' ? (
                    <span className="text-muted-foreground"> @{cmd.cwd}</span>
                  ) : null}
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">
                  {cmd.samples}
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">
                  {fmtMs(cmd.durationMs.p50)}
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">
                  {fmtMs(cmd.durationMs.p95)}
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">
                  {fmtMs(cmd.durationMs.last)}
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums text-xs">
                  {cmd.budget.declared && cmd.budget.thresholdMs !== null
                    ? fmtMs(cmd.budget.thresholdMs)
                    : '—'}
                </TableCell>
                <TableCell>
                  <Badge
                    variant={VERIFY_BUDGET_VARIANT[cmd.budget.status] ?? 'outline'}
                    className="font-mono text-2xs"
                  >
                    {verifyRunStatusLabel(t, cmd.budget.status)}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {vr.undeclaredBudgetCommands > 0 ? (
        <p className="text-xs text-muted-foreground">
          {t('metrics.verifyRunUndeclared')
            .replace('{commands}', String(vr.undeclaredBudgetCommands))}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {t('metrics.verifyRunsBudgetNote')}
      </p>
    </section>
  );
}

// Table headers (660): the label/value tables in this view are data under
// a titled section, so each row's label cell is a real row header
// (th scope=row) — no invented Metric/Value column row and no presentation
// role. The skill-outcomes table below is a true column table and keeps
// TableHead (scope=col by default).
function CountTable({
  title,
  rows,
}: {
  title: string;
  rows: [string, number][];
}) {
  if (rows.length === 0) return null;
  return (
    <section aria-label={title} className="space-y-2">
      <h3 className="text-sm font-medium">{title}</h3>
      <Table>
        <TableBody>
          {rows.map(([k, v]) => (
            <TableRow key={k}>
              <th scope="row" className="p-2 align-middle text-left font-mono text-xs">{k}</th>
              <TableCell className="w-20 text-right font-mono tabular-nums">{v}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

const POSTURE_VARIANT: Record<
  SessionConsumption['posture'],
  'default' | 'secondary' | 'destructive' | 'outline'
> = {
  real: 'default',
  declared: 'secondary',
  estimated: 'outline',
  unavailable: 'destructive',
};

function num(v: number | null | undefined): string {
  return v === null || v === undefined ? '—' : String(v);
}

function SessionConsumptionSection({
  t,
  sc,
}: {
  t: (key: string) => string;
  sc: SessionConsumption;
}) {
  const unavailable = sc.posture === 'unavailable';
  const dash = '—';
  return (
    <section aria-label={t('metrics.sessionConsumption')} className="space-y-2">
      <h3 className="text-sm font-medium">
        {t('metrics.sessionConsumption')}{' '}
        <Badge
          variant={POSTURE_VARIANT[sc.posture] ?? 'outline'}
          data-testid="posture-badge"
        >
          {t(`metrics.posture.${sc.posture}`)}
        </Badge>
      </h3>
      <Table>
        <TableBody>
          <TableRow>
            <th scope="row" className="p-2 align-middle text-left">{t('metrics.acuUsed')}</th>
            <TableCell className="text-right font-mono tabular-nums">
              {unavailable ? dash : num(sc.acu?.used)}
              {!unavailable && sc.sessionsTruncated
                ? t('common.truncatedByApi') : ''}
            </TableCell>
          </TableRow>
          <TableRow>
            <th scope="row" className="p-2 align-middle text-left">{t('metrics.acuLimit')}</th>
            <TableCell className="text-right font-mono tabular-nums">
              {unavailable ? dash : num(sc.acu?.limit)}
            </TableCell>
          </TableRow>
          <TableRow>
            <th scope="row" className="p-2 align-middle text-left">
              {t('metrics.tokens')} ({t('metrics.tokensPrompt')}/
              {t('metrics.tokensCompletion')}/{t('metrics.tokensTotal')})
            </th>
            <TableCell className="text-right font-mono tabular-nums">
              {unavailable || !sc.tokens
                ? dash
                : `${sc.tokens.prompt}/${sc.tokens.completion}/${sc.tokens.total}`}
              {!unavailable && sc.sessionsTruncated
                ? t('common.truncatedByApi') : ''}
            </TableCell>
          </TableRow>
          {sc.sessions !== undefined ? (
            <TableRow>
              <th scope="row" className="p-2 align-middle text-left">{t('metrics.sessions')}</th>
              <TableCell className="text-right font-mono tabular-nums">
                {unavailable ? dash : num(sc.sessions)}
                {!unavailable && sc.sessionsTruncated
                  ? t('common.truncatedByApi') : ''}
              </TableCell>
            </TableRow>
          ) : null}
          {sc.estimator ? (
            <TableRow>
              <th scope="row" className="p-2 align-middle text-left">{t('metrics.estimator')}</th>
              <TableCell className="text-right font-mono text-xs">
                {sc.estimator}
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
    </section>
  );
}

function avg(v: number | null): string {
  return v === null ? '—' : v.toFixed(2);
}

function OutcomesSection({
  t,
  outcomes,
}: {
  t: (key: string) => string;
  outcomes: OutcomeMetrics;
}) {
  const o = outcomes;
  const row = (label: string, value: string, key?: string) => (
    <TableRow key={key}>
      <th scope="row" className="p-2 align-middle text-left">{label}</th>
      <TableCell className="text-right font-mono tabular-nums">{value}</TableCell>
    </TableRow>
  );
  const coveragePct = fmtPct(
    o.tokens.realCoverage === null ? null : o.tokens.realCoverage * 100,
    '—',
  );
  return (
    <section aria-label={t('metrics.outcomes')} className="space-y-2">
      <h3 className="text-sm font-medium">{t('metrics.outcomes')}</h3>
      <Table>
        <TableBody>
          {row(t('metrics.outcomesCount'), String(o.count))}
          {Object.entries(o.byTerminalState)
            .sort((a, b) => b[1] - a[1])
            .map(([state, count]) => (
              <TableRow key={state}>
                <th scope="row" className="p-2 align-middle text-left pl-6 font-mono text-xs">
                  {t('metrics.byTerminalState')}: {state}
                </th>
                <TableCell className="text-right font-mono tabular-nums">
                  {count}
                </TableCell>
              </TableRow>
            ))}
          <TableRow>
            <th scope="row" colSpan={2} className="p-2 align-middle text-left text-muted-foreground">
              {t('metrics.coverage')}
            </th>
          </TableRow>
          {row(t('metrics.covFull'), String(o.coverage.full))}
          {row(t('metrics.covPartial'), String(o.coverage.partial))}
          {row(t('metrics.covUnavailable'), String(o.coverage.unavailable))}
          {row(
            `${t('metrics.transitions')} (${t('metrics.avgPerOutcome')})`,
            `${o.transiciones.total} · ${avg(o.transiciones.media)}`,
          )}
          {row(
            `${t('metrics.reworks')} (${t('metrics.ratePerOutcome')})`,
            `${o.reworks.total} · ${avg(o.reworks.tasa)}`,
          )}
          {(['p50', 'p95', 'p99'] as const).map((p) =>
            row(`${t('metrics.outcomeDuration')} ${p}`, ms(o.duracionMs[p]), p))}
          {row(t('metrics.estTokensTotal'), num(o.estTok.total))}
          {row(t('metrics.estTokensP50'), num(o.estTok.p50))}
          {row(
            `${t('metrics.interventions')} (${t('metrics.avgPerOutcome')})`,
            `${o.intervenciones.total} · ${avg(o.intervenciones.media)}`,
          )}
          {row(t('metrics.realTokens'), num(o.tokens.realTotal))}
          {row(t('metrics.realCoverage'), coveragePct)}
        </TableBody>
      </Table>
      <p className="text-xs text-muted-foreground">
        {t('metrics.estTokensNote')}
      </p>
    </section>
  );
}

const SURFACE_CLASS_VARIANT: Record<
  SurfaceUsageSection['top'][number]['classification'],
  'default' | 'secondary' | 'outline'
> = { core: 'default', occasional: 'secondary', never: 'outline' };

// One surface (CLI or MCP): catalog totals plus the used rows. The never-used
// names are only counted here (the CLI --usage JSON carries the full list);
// the declared-critical ones that were never attributed stay named because
// their low frequency is expected by design, not evidence of dispensability.
function SurfaceUsageTable({
  t,
  title,
  section,
}: {
  t: (key: string) => string;
  title: string;
  section: SurfaceUsageSection;
}) {
  return (
    <section aria-label={title} className="space-y-2">
      <h4 className="text-sm font-medium">{title}</h4>
      <p className="text-xs text-muted-foreground">
        {t('metrics.surfaceCatalog')}: {section.catalogSize} ·{' '}
        {t('metrics.surfaceUsed')}: {section.usedCount} ·{' '}
        {t('metrics.surfaceNever')}: {section.neverCount}
      </p>
      {section.top.length === 0 ? (
        <EmptyBox>{t('metrics.surfaceNoUses')}</EmptyBox>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('metrics.surfaceName')}</TableHead>
              <TableHead>{t('metrics.surfaceClassification')}</TableHead>
              <TableHead className="w-16 text-right">
                {t('metrics.surfaceUses')}
              </TableHead>
              <TableHead className="w-20 text-right">
                {t('metrics.surfaceActiveDays')}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {section.top.map((row) => (
              <TableRow key={row.name}>
                <TableCell className="font-mono text-xs">{row.name}</TableCell>
                <TableCell>
                  <Badge variant={SURFACE_CLASS_VARIANT[row.classification]}>
                    {t(`metrics.surfaceClass.${row.classification}`)}
                  </Badge>
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">
                  {row.uses}
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">
                  {row.activeDays}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {section.criticalNeverUsed.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          {t('metrics.surfaceCriticalNever')}:{' '}
          {section.criticalNeverUsed.join(', ')}
        </p>
      ) : null}
    </section>
  );
}

function windowLabel(t: (key: string) => string, w: SurfaceUsage['window']): string {
  if (w.mode === 'all') return t('metrics.surfaceWindowAll');
  if (w.days !== null) {
    return t('metrics.surfaceWindowDays').replace('{days}', String(w.days));
  }
  return t('metrics.surfaceWindowTail').replace('{tail}', String(w.tail ?? 0));
}

function SurfaceUsageReport({
  t,
  usage,
}: {
  t: (key: string) => string;
  usage: SurfaceUsage;
}) {
  return (
    <section aria-label={t('metrics.surfaceUsage')} className="space-y-4">
      <h3 className="text-sm font-medium">
        {t('metrics.surfaceUsage')}{' '}
        <Badge variant="outline">{windowLabel(t, usage.window)}</Badge>
      </h3>
      <p className="text-xs text-muted-foreground">
        {t('metrics.surfaceUsageNote')}
      </p>
      <SurfaceUsageTable
        t={t}
        title={t('metrics.surfaceCli')}
        section={usage.cli}
      />
      <SurfaceUsageTable
        t={t}
        title={t('metrics.surfaceMcp')}
        section={usage.mcp}
      />
      {usage.unknown.bucketCount > 0 ? (
        <p className="text-xs text-muted-foreground">
          {t('metrics.surfaceUnknown')
            .replace('{n}', String(usage.unknown.bucketCount))}
        </p>
      ) : null}
    </section>
  );
}

function RetentionLimits({
  t,
  codes,
}: {
  t: (key: string) => string;
  codes: string[];
}) {
  if (codes.length === 0) return null;
  return (
    <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
      {codes.map((code) => {
        const key = `metrics.retention.limit.${code}`;
        const label = t(key);
        return <li key={code}>{label === key ? code : label}</li>;
      })}
    </ul>
  );
}

function RetentionRow({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <TableRow>
      <th scope="row" className="p-2 align-middle text-left">{label}</th>
      <TableCell className="text-right font-mono tabular-nums">{value}</TableCell>
    </TableRow>
  );
}

function ConversionSection({
  t,
  c,
}: {
  t: (key: string) => string;
  c: RetentionSignals['conversion'];
}) {
  return (
    <section aria-label={t('metrics.retention.conversion')} className="space-y-2">
      <h4 className="text-sm font-medium">{t('metrics.retention.conversion')}</h4>
      {c.status === 'empty' ? (
        <EmptyBox>{t('metrics.retention.conversionEmpty')}</EmptyBox>
      ) : (
        <Table>
          <TableBody>
            <RetentionRow label={t('metrics.retention.issues')}
              value={String(c.issues)} />
            <RetentionRow label={t('metrics.retention.resultsOk')}
              value={String(c.results)} />
            <RetentionRow label={t('metrics.retention.resultsFail')}
              value={String(c.resultsFail)} />
            <RetentionRow label={t('metrics.retention.inProgress')}
              value={String(c.inProgress)} />
            <RetentionRow label={t('metrics.retention.abandoned')}
              value={String(c.abandoned)} />
            <RetentionRow label={t('metrics.retention.conversionRate')}
              value={fmtPct(c.conversionRate === null
                ? null : c.conversionRate * 100, '—')} />
            <RetentionRow label={t('metrics.retention.outcomeRate')}
              value={fmtPct(c.outcomeRate === null
                ? null : c.outcomeRate * 100, '—')} />
          </TableBody>
        </Table>
      )}
      <RetentionLimits t={t} codes={c.limits} />
    </section>
  );
}

function RepeatedTeamsSection({
  t,
  r,
}: {
  t: (key: string) => string;
  r: RetentionSignals['repeatedTeams'];
}) {
  return (
    <section aria-label={t('metrics.retention.repeatedTeams')} className="space-y-2">
      <h4 className="text-sm font-medium">
        {t('metrics.retention.repeatedTeams')}
      </h4>
      {r.status === 'empty' ? (
        <EmptyBox>{t('metrics.retention.repeatedTeamsEmpty')}</EmptyBox>
      ) : (
        <Table>
          <TableBody>
            <RetentionRow label={t('metrics.retention.contexts')}
              value={String(r.contexts)} />
            <RetentionRow label={t('metrics.retention.recurringContexts')}
              value={String(r.recurringContexts)} />
            <RetentionRow label={t('metrics.retention.repeatRate')}
              value={fmtPct(r.repeatRate === null
                ? null : r.repeatRate * 100, '—')} />
            <RetentionRow label={t('metrics.retention.distinctReviewers')}
              value={String(r.tasksWithDistinctReviewer)} />
          </TableBody>
        </Table>
      )}
      <RetentionLimits t={t} codes={r.limits} />
    </section>
  );
}

function HostsSection({
  t,
  h,
}: {
  t: (key: string) => string;
  h: RetentionSignals['hosts'];
}) {
  const statusLabel = (row: RetentionSignals['hosts']['recorded'][number]) => {
    if (row.decisions === 0) return t('metrics.retention.hostNoActivity');
    if (row.returning) return t('metrics.retention.hostReturning');
    return t('metrics.retention.hostSingleDay');
  };
  return (
    <section aria-label={t('metrics.retention.hosts')} className="space-y-2">
      <h4 className="text-sm font-medium">{t('metrics.retention.hosts')}</h4>
      {h.status === 'empty' ? (
        <EmptyBox>{t('metrics.retention.hostsEmpty')}</EmptyBox>
      ) : null}
      {h.recorded.length > 0 ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('metrics.retention.host')}</TableHead>
              <TableHead>{t('metrics.retention.hostConfigured')}</TableHead>
              <TableHead className="w-24 text-right">
                {t('metrics.retention.hostDecisions')}
              </TableHead>
              <TableHead className="w-24 text-right">
                {t('metrics.retention.hostActiveDays')}
              </TableHead>
              <TableHead>{t('metrics.retention.hostStatus')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {h.recorded.map((row) => (
              <TableRow key={row.host}>
                <TableCell className="font-mono text-xs">{row.host}</TableCell>
                <TableCell>
                  {row.configured
                    ? t('metrics.retention.hostConfiguredYes')
                    : t('metrics.retention.hostConfiguredNo')}
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">
                  {row.decisions}
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">
                  {row.activeDays}
                </TableCell>
                <TableCell>
                  <Badge
                    variant={row.decisions === 0
                      ? 'outline' : row.returning ? 'secondary' : 'default'}
                    className="font-mono text-2xs"
                  >
                    {statusLabel(row)}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : null}
      {h.retentionRate !== null ? (
        <p className="text-xs text-muted-foreground">
          {t('metrics.retention.hostRetentionRate')}:{' '}
          {fmtPct(h.retentionRate * 100, '—')}
        </p>
      ) : null}
      {h.untaggedDecisions > 0 ? (
        <p className="text-xs text-muted-foreground">
          {t('metrics.retention.hostUntagged')
            .replace('{n}', String(h.untaggedDecisions))}
        </p>
      ) : null}
      {h.coverage.truncated ? (
        <p className="text-xs text-muted-foreground">
          {t('metrics.retention.hostTruncated')}
        </p>
      ) : null}
      <RetentionLimits t={t} codes={h.limits} />
    </section>
  );
}

function DefaultCostSection({
  t,
  c,
}: {
  t: (key: string) => string;
  c: RetentionSignals['defaultCost'];
}) {
  return (
    <section aria-label={t('metrics.retention.defaultCost')} className="space-y-2">
      <h4 className="text-sm font-medium">
        {t('metrics.retention.defaultCost')}
      </h4>
      {c.status === 'empty' ? (
        <EmptyBox>{t('metrics.retention.defaultCostEmpty')}</EmptyBox>
      ) : (
        <Table>
          <TableBody>
            <TableRow>
              <th scope="row" className="p-2 align-middle text-left">
                {t('metrics.retention.costPosture')}
              </th>
              <TableCell className="text-right">
                <Badge variant={POSTURE_VARIANT[c.posture] ?? 'outline'}>
                  {t(`metrics.posture.${c.posture}`)}
                </Badge>
              </TableCell>
            </TableRow>
            <RetentionRow
              label={t('metrics.retention.outcomeSnapshotsOutcomes')}
              value={String(c.outcomeSnapshots.outcomes)}
            />
            <RetentionRow
              label={t('metrics.retention.outcomeSnapshotsTotal')}
              value={num(c.outcomeSnapshots.estimatedTokensTotal)}
            />
            <RetentionRow
              label={t('metrics.retention.outcomeSnapshotsP50')}
              value={num(c.outcomeSnapshots.estimatedTokensP50)}
            />
            <RetentionRow
              label={t('metrics.retention.sessionTokensDeclared')}
              value={String(c.sessionTokens.declared.total)}
            />
            <RetentionRow
              label={t('metrics.retention.sessionTokensEstimated')}
              value={String(c.sessionTokens.estimated.total)}
            />
            {c.contextBytes.available ? (
              <RetentionRow
                label={t('metrics.retention.contextBytes')}
                value={`${c.contextBytes.bytesTotal} B (max ${c.contextBytes.bytesMax} B)`}
              />
            ) : null}
          </TableBody>
        </Table>
      )}
      <RetentionLimits t={t} codes={c.limits} />
    </section>
  );
}

function RetentionSignalsSection({
  t,
  s,
}: {
  t: (key: string) => string;
  s: RetentionSignals;
}) {
  return (
    <section aria-label={t('metrics.retentionSignals')} className="space-y-6">
      <h3 className="text-sm font-medium">{t('metrics.retentionSignals')}</h3>
      <p className="text-xs text-muted-foreground">
        {t('metrics.retentionSignalsNote')}
      </p>
      <ConversionSection t={t} c={s.conversion} />
      <RepeatedTeamsSection t={t} r={s.repeatedTeams} />
      <HostsSection t={t} h={s.hosts} />
      <DefaultCostSection t={t} c={s.defaultCost} />
      <RetentionLimits t={t} codes={s.limits} />
    </section>
  );
}

export function MetricsView() {
  const t = useT();
  const { data, loading, error, reload } = useApi(() => api.metrics(), [], 'metrics');

  if (loading) return <ListSkeleton label={t('common.loading')} />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const m = data;
  const passPct = pct(
    m?.verification.checksPassed ?? 0,
    m?.verification.checksTotal ?? 0,
  );
  const firstTryPct = pct(
    m?.verification.firstTryPass ?? 0,
    m?.verification.firstTryTotal ?? 0,
  );

  const malformed = m?.malformed ?? [];
  const sorted = (rec: Record<string, number> | undefined) =>
    Object.entries(rec ?? {}).sort((a, b) => b[1] - a[1]);
  const skills = Object.entries(m?.skillOutcomes ?? {}).sort((a, b) =>
    a[0].localeCompare(b[0]),
  );
  const skillCoverage = m?.outcomes?.skillOutcomeCoverage;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
      <Card>
        {/* No duplicated CardHeader: the view header already titles this
            card; only the derivation caveat stays, as a muted note. */}
        <CardContent className="space-y-6">
          <p className="text-xs text-muted-foreground">{t('metrics.derived')}</p>
          <p className="text-sm">
            {t('metrics.tasksTotal')}:{' '}
            <span className="font-mono font-semibold">
              {m?.tasks.total ?? 0}
            </span>
          </p>
          {/* 366 (6): this section owns its empty state (tasks.empty);
              the skillOutcomes EmptyBox below (memory.empty) must not
              double as the tasks-empty signal. The skillOutcomeCoverage
              counts line further down already renders .malformed (486). */}
          {(m?.tasks.total ?? 0) === 0 ? (
            <EmptyBox hint={t('metrics.emptyHint')}>{t('tasks.empty')}</EmptyBox>
          ) : null}
          <CountTable title={t('metrics.byState')} rows={sorted(m?.tasks.byState)} />
          <CountTable
            title={t('metrics.byDisposition')}
            rows={sorted(m?.tasks.byDisposition)}
          />
          <CountTable
            title={t('metrics.byBacklog')}
            rows={sorted(m?.tasks.byBacklog)}
          />
          <CountTable title={t('metrics.byType')} rows={sorted(m?.tasks.byType)} />
          <CountTable
            title={t('metrics.byPriority')}
            rows={sorted(m?.tasks.byPriority)}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('metrics.verification')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <Table>
            <TableBody>
              <TableRow>
                <th scope="row" className="p-2 align-middle text-left">{t('metrics.passRate')}</th>
                <TableCell className="text-right font-mono tabular-nums">
                  {fmtPct(passPct, t('common.none'))}
                  <span className="ml-2 text-xs text-muted-foreground">
                    {m?.verification.checksPassed ?? 0}/{m?.verification.checksTotal ?? 0}
                  </span>
                </TableCell>
              </TableRow>
              <TableRow>
                <th scope="row" className="p-2 align-middle text-left">{t('metrics.firstTry')}</th>
                <TableCell className="text-right font-mono tabular-nums">
                  {fmtPct(firstTryPct, t('common.none'))}
                  <span className="ml-2 text-xs text-muted-foreground">
                    {m?.verification.firstTryPass ?? 0}/
                    {m?.verification.firstTryTotal ?? 0}
                  </span>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>

          <section aria-label={t('metrics.durations')} className="space-y-2">
            <h3 className="text-sm font-medium">{t('metrics.durations')}</h3>
            <Table>
              <TableBody>
                {(['p50', 'p95', 'p99'] as const).map((p) => (
                  <TableRow key={p}>
                    <th scope="row" className="p-2 align-middle text-left font-mono">{p}</th>
                    <TableCell className="text-right font-mono tabular-nums">
                      {ms(m?.durationMs[p] ?? null)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>

          <section
            aria-label={t('metrics.skillOutcomes')}
            className="space-y-2"
          >
            <h3 className="text-sm font-medium">
              {t('metrics.skillOutcomes')}
              {skillCoverage?.truncated
                ? t('common.truncatedByApi') : ''}
            </h3>
            {skills.length === 0 ? (
              <EmptyBox>{t('memory.empty')}</EmptyBox>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('metrics.skill')}</TableHead>
                    <TableHead className="w-16 text-right">{t('common.ok')}</TableHead>
                    <TableHead className="w-16 text-right">{t('common.fail')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {skills.map(([name, s]) => (
                    <TableRow key={name}>
                      <TableCell className="font-mono text-xs">
                        {name}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {s.ok}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {s.fail}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {skillCoverage ? (
              <p className="text-xs text-muted-foreground">
                {t('metrics.skillOutcomeCoverage')
                  .replace('{entries}', String(skillCoverage.entries))
                  .replace('{skipped}', String(skillCoverage.skipped))
                  .replace('{malformed}', String(skillCoverage.malformed))}
              </p>
            ) : null}
          </section>
          {/* Renders only when the API attaches a sessionConsumption record;
              the field is optional on Metrics (telemetry adapter opt-in). */}
          {m?.sessionConsumption ? (
            <SessionConsumptionSection t={t} sc={m.sessionConsumption} />
          ) : null}
        </CardContent>
      </Card>
      </div>
      {m?.sessionTokens ? (
        <Card>
          <CardContent className="pt-6">
            <section aria-label={t('metrics.sessionTokens')} className="space-y-2">
              <h3 className="text-sm font-medium">
                {t('metrics.sessionTokens')}
              </h3>
              <Table>
                <TableBody>
                  <TableRow>
                    <th scope="row" className="p-2 align-middle text-left">
                      {t('metrics.tokensPrompt')}/{t('metrics.tokensCompletion')}/
                      {t('metrics.tokensTotal')}
                    </th>
                    <TableCell className="text-right font-mono tabular-nums">
                      {m.sessionTokens.prompt}/{m.sessionTokens.completion}/
                      {m.sessionTokens.total}
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </section>
          </CardContent>
        </Card>
      ) : null}
      {m?.outcomes ? (
        <Card>
          <CardContent className="pt-6">
            <OutcomesSection
              t={t}
              outcomes={m.outcomes}
            />
          </CardContent>
        </Card>
      ) : null}
      {m?.retentionSignals ? (
        <Card>
          <CardContent className="pt-6">
            <RetentionSignalsSection t={t} s={m.retentionSignals} />
          </CardContent>
        </Card>
      ) : null}
      {m?.verifyRuns ? (
        <Card>
          <CardContent className="pt-6">
            <VerifyRunsSection t={t} vr={m.verifyRuns} />
          </CardContent>
        </Card>
      ) : null}
      {/* Read-only surface usage: only when the server received the CLI
          catalog. Absent means the section does not render at all. */}
      {m?.surfaceUsage ? (
        <Card>
          <CardContent className="pt-6">
            <SurfaceUsageReport t={t} usage={m.surfaceUsage} />
          </CardContent>
        </Card>
      ) : null}
      <MalformedNote
        count={malformed.length}
        details={malformed.map(malformedDetail)}
        className="mt-0"
      />
    </div>
  );
}
