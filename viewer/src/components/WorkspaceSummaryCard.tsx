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
import type { WorkspaceSummary } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { useLocale, useT } from '@/lib/i18n';
import { EmptyBox } from '@/components/StatusBits';

function artifactTotal(counts: WorkspaceSummary['counts']): {
  total: number;
  partial: boolean;
} {
  let total = 0;
  let partial = false;
  for (const value of Object.values(counts.artifacts)) {
    if (typeof value === 'number') total += value;
    else partial = true;
  }
  return { total, partial };
}

// One ordered project snapshot: identity, enrollment, areas and store
// counts stay together so the workspace tab opens with a single coherent
// answer instead of three disconnected cards.
export function WorkspaceSummaryCard({
  summary,
}: {
  summary: WorkspaceSummary;
}) {
  const t = useT();
  const locale = useLocale();
  const { project, workspace, counts } = summary;
  const artifacts = artifactTotal(counts);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{project.name}</CardTitle>
        <CardDescription>{t('workspace.summaryDesc')}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(16rem,0.75fr)]">
        <section className="space-y-3">
          <h4 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {t('workspace.project')}
          </h4>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">{t('workspace.methodology')}</dt>
            <dd className="font-mono text-xs sm:text-sm">{project.methodology}</dd>
            <dt className="text-muted-foreground">{t('workspace.locale')}</dt>
            <dd className="font-mono text-xs sm:text-sm">{project.locale}</dd>
            <dt className="text-muted-foreground">{t('workspace.config')}</dt>
            <dd className="break-all font-mono text-xs sm:text-sm">
              {project.configPath}
            </dd>
            <dt className="text-muted-foreground">{t('workspace.hosts')}</dt>
            <dd>
              {project.hosts.length === 0 ? (
                <span className="text-muted-foreground">
                  {t('workspace.noHosts')}
                </span>
              ) : (
                <span className="flex flex-wrap gap-1.5">
                  {project.hosts.map((host) => (
                    <Badge key={host} variant="secondary">
                      {host}
                    </Badge>
                  ))}
                </span>
              )}
            </dd>
          </dl>

          <div className="border-t pt-3">
            <h5 className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              {t('workspace.enrollment')}
            </h5>
            {workspace ? (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-muted-foreground">{t('workspace.id')}</dt>
                <dd className="break-all font-mono text-xs">
                  {workspace.workspaceId}
                </dd>
                <dt className="text-muted-foreground">{t('workspace.revision')}</dt>
                <dd className="font-mono tabular-nums text-xs">
                  {workspace.revision}
                </dd>
                <dt className="text-muted-foreground">{t('common.updated')}</dt>
                <dd className="font-mono tabular-nums text-xs">
                  {fmtDateTime(workspace.updatedAt, locale)}
                </dd>
              </dl>
            ) : (
              <p className="text-sm text-muted-foreground">
                {t('workspace.notEnrolled')}
              </p>
            )}
          </div>
        </section>

        <section className="space-y-3">
          <h4 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {t('workspace.storeCounts')}
          </h4>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">{t('workspace.tasks')}</dt>
            <dd className="font-mono tabular-nums">{counts.tasks}</dd>
            <dt className="text-muted-foreground">{t('workspace.plansCount')}</dt>
            <dd className="font-mono tabular-nums">{counts.plans}</dd>
            <dt className="text-muted-foreground">{t('workspace.artifacts')}</dt>
            <dd className="font-mono tabular-nums">
              {artifacts.total}{artifacts.partial ? '+' : ''}
              {artifacts.partial ? (
                <span className="ml-1 text-xs text-warn">
                  {t('workspace.countPartial')}
                </span>
              ) : null}
            </dd>
            <dt className="text-muted-foreground">{t('workspace.captures')}</dt>
            <dd className="font-mono tabular-nums">
              {counts.captures ?? t('common.none')}
            </dd>
            <dt className="text-muted-foreground">{t('workspace.journalOps')}</dt>
            <dd className="font-mono tabular-nums">
              {counts.journalOperations ?? t('common.none')}
            </dd>
            <dt className="text-muted-foreground">{t('workspace.malformedTasks')}</dt>
            <dd className="font-mono tabular-nums">{counts.malformedTasks}</dd>
          </dl>
        </section>

        <section className="space-y-3 lg:col-span-2">
          <div>
            <h4 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              {t('workspace.enrolledAreas')}
            </h4>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t('workspace.enrolledDesc')}
            </p>
          </div>
          {!workspace || workspace.areas.length === 0 ? (
            <EmptyBox>{t('workspace.noAreas')}</EmptyBox>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-32">{t('common.key')}</TableHead>
                  <TableHead>{t('common.name')}</TableHead>
                  <TableHead>{t('workspace.areaId')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {workspace.areas.map((area) => (
                  <TableRow key={area.id}>
                    <TableCell className="font-mono text-xs">{area.key}</TableCell>
                    <TableCell>{area.name}</TableCell>
                    <TableCell className="break-all font-mono text-xs text-muted-foreground">
                      {area.id}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
