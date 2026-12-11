import { useState } from 'react';
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from '@/components/ui/card';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { api, type ApprovalSummary, type MalformedEntry } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { usePagedList } from '@/lib/usePagedList';
import { fmtRel } from '@/lib/format';
import { useLocale, useT, useTEnum } from '@/lib/i18n';
import { EmptyBox, ErrorBox, ListSkeleton, ShortId } from '@/components/StatusBits';
import { MalformedNote, malformedDetail } from '@/components/MalformedNote';
import { RefreshDot } from '@/components/ViewSection';
import { SelectableRow, useRovingTabindex } from '@/components/SelectableRow';
import { focusRowById } from '@/lib/focusDetail';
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

function ApprovalDetail({
  id,
  regionId,
  onClose,
}: {
  id: string;
  /** DOM id wired to the row's aria-controls. */
  regionId: string;
  onClose: () => void;
}) {
  const t = useT();
  const te = useTEnum();
  const locale = useLocale();
  const { data, loading, error, reload } = useApi(() => api.approval(id), [id], `approval:${id}`);
  if (loading) return <ListSkeleton label={t('common.loading')} />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const a = data?.approval;
  if (!a) return null;
  // The stored record carries answers in `history`: entry 0 is the
  // `created` event, the rest are `answered` (actor/answer/comment).
  // Prefer history so the detail renders even against a payload whose
  // derived `answers` array is absent.
  const history = Array.isArray(a.history) ? a.history : [];
  const answered = history.filter((h) => h.event === 'answered');
  const answers = answered.length > 0 || history.length === 0
    ? answered
    : (Array.isArray(a.answers) ? a.answers : answered);
  return (
    <Card id={regionId} className="mt-4">
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <div>
          <CardTitle className="font-mono text-sm break-all">
            {a.id}
          </CardTitle>
          <CardDescription>
            {t('approvals.target')}: {a.target?.kind ?? t('common.none')}
            {a.specId ? <>{' · '}{t('tasks.spec')} <span className="break-all">{a.specId}</span></> : ''}
          </CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={onClose}>{t('common.close')}</Button>
      </CardHeader>
      <CardContent>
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
      </CardContent>
    </Card>
  );
}

export function ApprovalsView() {
  const t = useT();
  const te = useTEnum();
  const locale = useLocale();
  const list = usePagedList<ApprovalSummary, MalformedEntry>({
    pageSize: 200,
    getKey: (a) => a.id,
    fetchPage: async (limit, offset) => {
      const r = await api.approvals(limit, offset);
      return {
        items: r.approvals, malformed: r.malformed, truncated: r.truncated,
        scanTruncated: r.scanTruncated === true,
      };
    },
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const roving = useRovingTabindex<HTMLTableSectionElement>();
  usePoll(list.reload);

  if (list.loading) return <ListSkeleton label={t('common.loading')} />;
  if (list.error && list.items.length === 0) {
    return <ErrorBox error={list.error} onRetry={list.reload} />;
  }
  const approvals = list.items;
  const malformed = list.malformed;
  const stopIdx = Math.max(0, approvals.findIndex((a) => a.id === openId));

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
          {approvals.length === 0 ? (
            <EmptyBox>{t('approvals.empty')}</EmptyBox>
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
                    aria-expanded={openId === a.id}
                    aria-controls={openId === a.id ? `approval-detail-${a.id}` : undefined}
                    onSelect={() => {
                      if (openId === a.id) {
                        setOpenId(null);
                        focusRowById(`approval-row-${a.id}`);
                      } else {
                        setOpenId(a.id);
                      }
                    }}
                  >
                    <TableCell>
                      <Badge variant="outline" className={cn(toneClasses(TONE[a.status] ?? 'neutral').badge)}>
                        {te('appr', a.status)}
                      </Badge>
                    </TableCell>
                    <TableCell><ShortId id={a.id} /></TableCell>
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
