import { api } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { DaySummary } from '@/components/DaySummary';
import { PlansCard } from '@/components/PlansCard';
import { WorkspaceSummaryCard } from '@/components/WorkspaceSummaryCard';
import { EmptyBox, ErrorBox, ListSkeleton } from '@/components/StatusBits';
import { useT } from '@/lib/i18n';

export function WorkspaceView() {
  const t = useT();
  const workspace = useApi(() => api.workspace(), [], 'workspace');
  // 872: bounded page (same key/shape as before) instead of the unpaged
  // full-plan payload with readiness/members on every landing mount.
  const plans = useApi(() => api.plans(200, 0), [], 'plans');

  if (workspace.loading) {
    return <ListSkeleton rows={4} label={t('common.loading')} />;
  }
  if (workspace.error) {
    return <ErrorBox error={workspace.error} onRetry={workspace.reload} />;
  }
  if (!workspace.data) return <EmptyBox>{t('workspace.noData')}</EmptyBox>;

  return (
    <div className="space-y-6">
      <DaySummary summary={workspace.data} plansQuery={plans} />
      <WorkspaceSummaryCard summary={workspace.data} />
      <PlansCard query={plans} />
    </div>
  );
}
