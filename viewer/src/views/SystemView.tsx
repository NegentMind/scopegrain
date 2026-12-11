import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { api } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { useT } from '@/lib/i18n';
import { EmptyBox, ErrorBox, ListSkeleton } from '@/components/StatusBits';
import { MalformedNote, malformedDetail } from '@/components/MalformedNote';
import { ViewSection } from '@/components/ViewSection';
import { LifecycleFunnel, usePoll } from '@/components/viz';
import { toneClasses } from '@/lib/tones';
import { cn } from '@/lib/utils';

export function SystemView() {
  const t = useT();
  const vdb = useApi(() => api.vantadb(), [], 'vantadb');
  const wf = useApi(() => api.workflow(), [], 'workflow');
  const vc = useApi(() => api.verify(), [], 'verify');
  const ws = useApi(() => api.workspace(), [], 'workspace');
  usePoll(() => { vdb.reload(); vc.reload(); ws.reload(); });

  if (vdb.loading || wf.loading || vc.loading || ws.loading) {
    return <ListSkeleton label={t('common.loading')} />;
  }
  if (vdb.error) return <ErrorBox error={vdb.error} onRetry={vdb.reload} />;
  if (wf.error) return <ErrorBox error={wf.error} onRetry={wf.reload} />;
  if (vc.error) return <ErrorBox error={vc.error} onRetry={vc.reload} />;
  if (ws.error) return <ErrorBox error={ws.error} onRetry={ws.reload} />;

  const v = vdb.data?.vantadb;
  const policy = wf.data?.workflow;
  const commands = vc.data?.commands ?? [];
  const verifyMalformedRaw = (
    vc.data as unknown as { malformed?: unknown } | undefined
  )?.malformed;
  const verifyMalformed: unknown[] = Array.isArray(verifyMalformedRaw)
    ? verifyMalformedRaw
    : [];
  const counts = ws.data?.counts.tasksByState ?? {};

  const ownerRows: Array<[string, string]> = [
    ['init', t('system.ownerInit')],
    ['doctor', t('system.ownerDoctor')],
    ['investigate --diff', t('system.ownerDiff')],
    ['structure scan/status', t('system.ownerStructure')],
    ['view', t('system.ownerView')],
    ['verify approve + verify run', t('system.ownerVerify')],
    ['approval answer', t('system.ownerApproval')],
  ];

  return (
    <div className="space-y-4">
      <ViewSection
        title={t('system.owner')}
        description={t('system.ownerDesc')}
      >
        <div className="space-y-3">
          <ul className="space-y-1.5 text-sm">
            {ownerRows.map(([cmd, desc]) => (
              <li key={cmd} className="flex flex-wrap items-baseline gap-x-3">
                <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                  {cmd}
                </code>
                <span className="text-muted-foreground">{desc}</span>
              </li>
            ))}
          </ul>
          <p className="border-t pt-3 text-xs text-muted-foreground">
            {t('system.ownerBounds')}
          </p>
        </div>
      </ViewSection>

      <ViewSection
        title={t('system.lifecycle')}
        description={t('system.lifecycleDesc')}
        refreshing={ws.refreshing}
      >
        {policy && (
          <LifecycleFunnel workflow={policy} counts={counts}
            labels={{ pipeline: t('system.pipeline'), side: t('system.side') }} />
        )}
      </ViewSection>

      <ViewSection
        title={t('system.vantadb')}
        description={t('system.vantadbDesc')}
        refreshing={vdb.refreshing}
      >
        {!v?.configured ? (
          <EmptyBox>{t('system.vantadbOff')}</EmptyBox>
        ) : (
          <div className="space-y-2 text-sm">
            <div className="flex flex-wrap gap-2">
              <Badge variant="outline">v{v.config?.version}</Badge>
              <Badge variant="outline" className={toneClasses(v.binaryPresent ? 'ok' : 'err').badge}>
                {v.binaryPresent ? t('system.binaryOk') : t('system.binaryMissing')}
              </Badge>
              <Badge variant="outline" className={toneClasses(v.storagePresent ? 'ok' : 'err').badge}>
                {v.storagePresent ? t('system.storageOk') : t('system.storageMissing')}
              </Badge>
              <Badge variant="outline">
                {t('system.pending')}: {v.pendingCommittedEvents ?? t('common.none')}{v.pendingTruncated ? '+' : ''}
              </Badge>
            </div>
            {v.pendingTruncated ? (
              <div className="text-xs text-muted-foreground">
                {t('system.pendingTruncated')}
                {v.pendingCommittedEventsCap != null
                  ? ` (${v.pendingCommittedEventsCap})` : ''}
              </div>
            ) : null}
            <div className="font-mono text-xs text-muted-foreground">
              {v.config?.binaryPath}
            </div>
            {(v.warnings ?? []).map((w, i) => (
              <div key={i} className={cn('rounded-md border px-3 py-2 text-xs', toneClasses('warn').badge)}>
                {w.signal}: {w.detail}
              </div>
            ))}
            {v.error && (
              <div className="text-xs text-destructive">
                {v.error.code}: {v.error.message}
              </div>
            )}
          </div>
        )}
      </ViewSection>

      <ViewSection
        title={t('system.verify')}
        description={vc.data?.store}
        refreshing={vc.refreshing}
        truncated={vc.data?.truncated === true}
      >
        <>
        {commands.length === 0 ? (
          <EmptyBox>{t('system.verifyEmpty')}</EmptyBox>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-24">{t('system.approved')}</TableHead>
                <TableHead>{t('system.command')}</TableHead>
                <TableHead className="w-24">{t('system.source')}</TableHead>
                <TableHead className="w-28">{t('system.cwd')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {commands.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <Badge variant="outline" className={toneClasses(c.approved ? 'ok' : 'warn').badge}>
                      {c.approved ? t('common.yes') : t('common.no')}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono text-xs">{c.command}</TableCell>
                  <TableCell className="text-xs">{c.source}</TableCell>
                  <TableCell className="font-mono text-xs">{c.cwd}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <MalformedNote
          count={verifyMalformed.length}
          details={verifyMalformed
            .map(malformedDetail)
            }
          className="mt-3"
        />
        </>
      </ViewSection>
    </div>
  );
}
