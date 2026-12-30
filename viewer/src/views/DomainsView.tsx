import { api } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { WorkspaceDomainGrid } from '@/components/WorkspaceDomainGrid';
import { EmptyBox, ErrorBox, ListSkeleton } from '@/components/StatusBits';
import { useT } from '@/lib/i18n';

// Dominios (cockpit split, owner decision 2026-12-17): the domain
// overview moved out of the Resumen landing so the day cockpit keeps only
// its four cards, activity and plans. This view owns the per-domain
// queries; the landing no longer fires them on every open.
export function DomainsView() {
  const t = useT();
  const workspace = useApi(() => api.workspace(), [], 'workspace');
  const plans = useApi(() => api.plans(200, 0), [], 'plans');

  if (workspace.loading) {
    return <ListSkeleton rows={4} label={t('common.loading')} />;
  }
  if (workspace.error) {
    return <ErrorBox error={workspace.error} onRetry={workspace.reload} />;
  }
  if (!workspace.data) return <EmptyBox>{t('workspace.noData')}</EmptyBox>;

  return (
    <WorkspaceDomainGrid summary={workspace.data} plansQuery={plans} />
  );
}
