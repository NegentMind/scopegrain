import type { ReactNode } from 'react';
import { ExternalLink as ExternalLinkIcon, RefreshCw } from 'lucide-react';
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  api,
  type RepoIssue,
  type RepoPullRequest,
  type RepoStatus,
  type RepoStatusError,
  type RepoWorkflowRun,
} from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { useLocale, useT, useTEnum } from '@/lib/i18n';
import { fmtDateTime, fmtRel } from '@/lib/format';
import {
  EmptyBox,
  ErrorBox,
  ListSkeleton,
  TagBadges,
} from '@/components/StatusBits';
import { toneClasses, type Tone } from '@/lib/tones';
import { cn } from '@/lib/utils';

// GitHub's own enum values drive the semantic tone; color is reinforcement
// only (every badge carries the localized word too).
const PR_STATE_TONE: Record<string, Tone> = {
  OPEN: 'neutral',
  MERGED: 'ok',
  CLOSED: 'err',
};
const ISSUE_STATE_TONE: Record<string, Tone> = {
  OPEN: 'neutral',
  CLOSED: 'ok',
};
const RUN_TONE: Record<string, Tone> = {
  success: 'ok',
  failure: 'err',
  cancelled: 'err',
  timed_out: 'err',
  startup_failure: 'err',
  action_required: 'warn',
  stale: 'warn',
  in_progress: 'warn',
  queued: 'warn',
  requested: 'warn',
  waiting: 'warn',
  pending: 'warn',
  skipped: 'neutral',
  neutral: 'neutral',
  completed: 'neutral',
};

function runKey(run: RepoWorkflowRun): string {
  return run.conclusion ?? run.status;
}

function EnumBadge({
  prefix,
  value,
  tone,
}: {
  prefix: string;
  value: string | null;
  tone: Tone;
}) {
  const te = useTEnum();
  if (!value) return null;
  return (
    <Badge
      variant="outline"
      className={cn('font-mono', toneClasses(tone).badge)}
    >
      {te(prefix, value)}
    </Badge>
  );
}

// External GitHub link: the API is the only local surface; every jump out is
// a new tab with rel noopener.
function GhLink({
  href,
  label,
  title,
}: {
  href: string;
  label: string;
  title?: string;
}) {
  const t = useT();
  if (!href) {
    return <span className="font-mono text-xs text-muted-foreground">{label}</span>;
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${t('repo.openOnGitHub')}: ${title ?? label}`}
      className="inline-flex items-center gap-1 font-mono text-xs text-primary underline-offset-2 hover:underline"
    >
      {label}
      <ExternalLinkIcon className="size-3" aria-hidden />
    </a>
  );
}

function StatTile({
  label,
  value,
  tone = 'neutral',
}: {
  label: string;
  value: number;
  tone?: Tone;
}) {
  return (
    <div className={cn('rounded-lg border px-3 py-2', toneClasses(tone).border)}>
      <div className={cn('text-xl font-semibold tabular-nums', toneClasses(tone).text)}>
        {value}
      </div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}

function SectionCard({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {title}
          {count === undefined ? null : (
            <Badge variant="secondary" className="font-mono tabular-nums">
              {count}
            </Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

// Declared, non-fatal failures from the reader (gh without auth, no remote,
// malformed JSON): the view keeps working and shows code plus redacted detail.
function ErrorNotes({ errors }: { errors: RepoStatusError[] }) {
  const t = useT();
  if (errors.length === 0) return null;
  return (
    <div className="space-y-1.5">
      <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
        {t('repo.errors')}
      </h3>
      <ul className="space-y-1">
        {errors.map((e, i) => (
          <li key={`${e.code}:${i}`} className="text-xs text-warn">
            <span className="font-mono">{e.code}</span>
            {e.detail ? (
              <span className="text-muted-foreground"> — {e.detail}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function SummaryCard({ data }: { data: RepoStatus }) {
  const t = useT();
  const locale = useLocale();
  const agg = data.aggregate;
  return (
    <SectionCard title={t('repo.summary')}>
      <div className="space-y-4">
        {data.repo ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-medium">
              {data.repo.nameWithOwner}
            </span>
            <Badge variant="outline" className="font-mono text-2xs">
              {t('repo.defaultBranch')}:{' '}
              {data.repo.defaultBranch || t('common.unknown')}
            </Badge>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t('repo.noRemoteHint')}
          </p>
        )}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <StatTile label={t('repo.prsOpen')} value={agg.prsOpen} />
          <StatTile label={t('repo.issuesOpen')} value={agg.issuesOpen} />
          <StatTile
            label={t('repo.runsFailing')}
            value={agg.runsFailing}
            tone={agg.runsFailing > 0 ? 'err' : 'neutral'}
          />
          <StatTile
            label={t('repo.runsInProgress')}
            value={agg.runsInProgress}
            tone={agg.runsInProgress > 0 ? 'warn' : 'neutral'}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          {t('repo.window').replace('{n}', String(agg.limit))}
        </p>
        {agg.lastRun ? (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">{t('repo.lastRun')}:</span>
            <span className="font-mono">
              {agg.lastRun.workflowName || agg.lastRun.name}
            </span>
            <EnumBadge
              prefix="repo.run"
              value={runKey(agg.lastRun)}
              tone={RUN_TONE[runKey(agg.lastRun)] ?? 'neutral'}
            />
            <span
              className="font-mono text-muted-foreground"
              title={fmtDateTime(agg.lastRun.createdAt, locale)}
            >
              {fmtRel(agg.lastRun.createdAt, locale)}
            </span>
          </div>
        ) : null}
        <ErrorNotes errors={data.errors} />
      </div>
    </SectionCard>
  );
}

function PullRequestsCard({ items }: { items: RepoPullRequest[] }) {
  const t = useT();
  const locale = useLocale();
  return (
    <SectionCard title={t('repo.pullRequests')} count={items.length}>
      {items.length === 0 ? (
        <EmptyBox>{t('repo.emptyPullRequests')}</EmptyBox>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('repo.number')}</TableHead>
              <TableHead>{t('common.title')}</TableHead>
              <TableHead>{t('common.state')}</TableHead>
              <TableHead>{t('repo.author')}</TableHead>
              <TableHead>{t('repo.branch')}</TableHead>
              <TableHead>{t('repo.updated')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((pr, i) => (
              <TableRow key={pr.number ?? `pr-${i}`}>
                <TableCell>
                  <GhLink
                    href={pr.url}
                    label={pr.number === null ? '#' : `#${pr.number}`}
                    title={pr.title}
                  />
                </TableCell>
                <TableCell className="max-w-80 truncate" title={pr.title}>
                  {pr.title}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-1">
                    <EnumBadge
                      prefix="repo.state"
                      value={pr.state ? pr.state.toLowerCase() : null}
                      tone={PR_STATE_TONE[pr.state] ?? 'neutral'}
                    />
                    {pr.isDraft ? (
                      <Badge variant="outline" className="font-mono text-2xs">
                        {t('repo.draft')}
                      </Badge>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell className="font-mono text-xs">
                  {pr.author || t('common.none')}
                </TableCell>
                <TableCell className="font-mono text-xs">
                  {pr.headRefName || '?'} → {pr.baseRefName || '?'}
                </TableCell>
                <TableCell
                  className="whitespace-nowrap font-mono text-xs text-muted-foreground"
                  title={pr.updatedAt || undefined}
                >
                  {pr.updatedAt ? fmtDateTime(pr.updatedAt, locale) : t('common.none')}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </SectionCard>
  );
}

function IssuesCard({ items }: { items: RepoIssue[] }) {
  const t = useT();
  const locale = useLocale();
  return (
    <SectionCard title={t('repo.issues')} count={items.length}>
      {items.length === 0 ? (
        <EmptyBox>{t('repo.emptyIssues')}</EmptyBox>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('repo.number')}</TableHead>
              <TableHead>{t('common.title')}</TableHead>
              <TableHead>{t('common.state')}</TableHead>
              <TableHead>{t('repo.labels')}</TableHead>
              <TableHead>{t('repo.author')}</TableHead>
              <TableHead>{t('repo.updated')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((issue, i) => (
              <TableRow key={issue.number ?? `issue-${i}`}>
                <TableCell>
                  <GhLink
                    href={issue.url}
                    label={issue.number === null ? '#' : `#${issue.number}`}
                    title={issue.title}
                  />
                </TableCell>
                <TableCell className="max-w-80 truncate" title={issue.title}>
                  {issue.title}
                </TableCell>
                <TableCell>
                  <EnumBadge
                    prefix="repo.state"
                    value={issue.state ? issue.state.toLowerCase() : null}
                    tone={ISSUE_STATE_TONE[issue.state] ?? 'neutral'}
                  />
                </TableCell>
                <TableCell>
                  {issue.labels.length > 0 ? (
                    <TagBadges tags={issue.labels} limit={5} />
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {t('common.none')}
                    </span>
                  )}
                </TableCell>
                <TableCell className="font-mono text-xs">
                  {issue.author || t('common.none')}
                </TableCell>
                <TableCell
                  className="whitespace-nowrap font-mono text-xs text-muted-foreground"
                  title={issue.updatedAt || undefined}
                >
                  {issue.updatedAt ? fmtDateTime(issue.updatedAt, locale) : t('common.none')}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </SectionCard>
  );
}

function WorkflowRunsCard({ items }: { items: RepoWorkflowRun[] }) {
  const t = useT();
  const locale = useLocale();
  return (
    <SectionCard title={t('repo.workflows')} count={items.length}>
      {items.length === 0 ? (
        <EmptyBox>{t('repo.emptyWorkflowRuns')}</EmptyBox>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('repo.workflow')}</TableHead>
              <TableHead>{t('common.state')}</TableHead>
              <TableHead>{t('repo.branch')}</TableHead>
              <TableHead>{t('repo.event')}</TableHead>
              <TableHead>{t('repo.created')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((run, i) => (
              <TableRow key={run.databaseId ?? `run-${i}`}>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <span className="max-w-60 truncate" title={run.name}>
                      {run.workflowName || run.name || t('common.unknown')}
                    </span>
                    <GhLink
                      href={run.url}
                      label={run.databaseId === null
                        ? '#' : `#${run.databaseId}`}
                      title={run.workflowName || run.name}
                    />
                  </div>
                </TableCell>
                <TableCell>
                  <EnumBadge
                    prefix="repo.run"
                    value={runKey(run) || null}
                    tone={RUN_TONE[runKey(run)] ?? 'neutral'}
                  />
                </TableCell>
                <TableCell className="font-mono text-xs">
                  {run.headBranch || t('common.none')}
                </TableCell>
                <TableCell className="font-mono text-xs">
                  {run.event || t('common.none')}
                </TableCell>
                <TableCell
                  className="whitespace-nowrap font-mono text-xs text-muted-foreground"
                  title={run.createdAt || undefined}
                >
                  {run.createdAt ? fmtDateTime(run.createdAt, locale) : t('common.none')}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </SectionCard>
  );
}

export function RepoView() {
  const t = useT();
  const status = useApi(() => api.repo(), [], 'repo');
  const data = status.data;

  const toolbar = (
    <div className="mb-3 flex items-center justify-end gap-2">
      {status.refreshing ? (
        <span role="status" className="text-xs text-muted-foreground">
          {t('common.refreshing')}
        </span>
      ) : null}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={status.reload}
        disabled={status.refreshing}
      >
        <RefreshCw aria-hidden />
        {t('repo.reload')}
      </Button>
    </div>
  );

  if (status.loading && !data) return <ListSkeleton />;
  if (status.error && !data) {
    return <ErrorBox error={status.error} onRetry={status.reload} />;
  }
  if (!data) return null;

  const notice = (
    <div
      role="note"
      className="mb-3 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn"
    >
      {t('repo.experimentalNotice')}
    </div>
  );

  if (!data.available) {
    return (
      <div>
        {notice}
        {toolbar}
        <EmptyBox
          title={t('repo.ghUnavailable')}
          hint={t('repo.ghUnavailableHint')}
          announce
        >
          {t('repo.ghUnavailableBody')}
        </EmptyBox>
        <div className="pt-3">
          <ErrorNotes errors={data.errors} />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {notice}
      {toolbar}
      <SummaryCard data={data} />
      <PullRequestsCard items={data.pullRequests} />
      <IssuesCard items={data.issues} />
      <WorkflowRunsCard items={data.workflowRuns} />
    </div>
  );
}
