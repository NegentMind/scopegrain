import { useState } from 'react';
import { api, type ConfigEditApplied, type ConfigEditPreview, type ConfigField } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { useWriteToken } from '@/lib/writeToken';
import { useT } from '@/lib/i18n';
import { ViewSection } from '@/components/ViewSection';
import { EmptyBox, ErrorBox, ListSkeleton } from '@/components/StatusBits';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toneClasses } from '@/lib/tones';
import { cn } from '@/lib/utils';

function asError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}

function errorBits(e: Error): { code?: string; message: string; status?: number } {
  const code = (e as { code?: unknown }).code;
  const status = (e as { status?: unknown }).status;
  return {
    ...(typeof code === 'string' ? { code } : {}),
    message: e.message,
    ...(typeof status === 'number' ? { status } : {}),
  };
}

// One governed form per editable field: pick a value, preview it (dry run
// against the API), then apply the previewed digest after an explicit
// confirmation. There is deliberately no free-form JSON editor.
function ConfigFieldRow({
  field, writable, runWithToken, applied, onApplied,
}: {
  field: ConfigField;
  writable: boolean;
  runWithToken: <T>(fn: (token: string) => Promise<T>) => Promise<T>;
  // 878 (W-06): the applied confirmation lives in the section, not the
  // row - the row remounts when the reloaded field value changes its key.
  applied: ConfigEditApplied | null;
  onApplied: (result: ConfigEditApplied) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState(field.value);
  const [preview, setPreview] = useState<ConfigEditPreview | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const label = field.id === 'locale'
    ? t('system.configLocale')
    : field.id === 'intake.mode'
      ? t('system.configIntake')
      : field.id;

  const reset = () => {
    setPreview(null);
    setConfirming(false);
  };

  const change = (value: string) => {
    setDraft(value);
    // Any edit invalidates the preview: apply is only ever enabled for
    // the exact value that was previewed.
    reset();
  };

  const runPreview = async () => {
    setBusy(true);
    setError(null);
    reset();
    try {
      setPreview(await runWithToken((token) =>
        api.configPreview(field.id, draft, token)));
    } catch (e) {
      setError(asError(e));
    } finally {
      setBusy(false);
    }
  };

  const runApply = async () => {
    if (preview === null) return;
    setBusy(true);
    setError(null);
    try {
      const res = await runWithToken((token) =>
        api.configApply(field.id, draft, preview.digest, token));
      setPreview(null);
      setConfirming(false);
      onApplied(res);
    } catch (e) {
      setError(asError(e));
      // A conflict or validation failure invalidates the preview.
      setPreview(null);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  const controlClass = 'h-8 rounded-md border bg-background px-2 text-xs';
  return (
    <div
      role="group"
      aria-label={label}
      className="space-y-1.5 border-b pb-3 last:border-b-0"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn('text-sm font-medium', field.kind === 'path' && 'font-mono text-xs')}>
          {label}
        </span>
        <span className="text-xs text-muted-foreground">
          {t('system.configCurrent')}: <code>{field.value}</code>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {field.kind === 'enum' ? (
          <select
            aria-label={label}
            value={draft}
            disabled={!writable || busy}
            onChange={(e) => change(e.target.value)}
            className={controlClass}
          >
            {(field.options ?? []).map((o) => (
              <option key={o} value={o}>{o}</option>
            ))}
          </select>
        ) : (
          <Input
            aria-label={label}
            value={draft}
            disabled={!writable || busy}
            onChange={(e) => change(e.target.value)}
            className="h-8 max-w-md font-mono text-xs"
          />
        )}
        {writable ? (
          <>
            <Button
              type="button" size="sm" variant="outline" disabled={busy}
              onClick={runPreview}
            >
              {t('system.configPreview')}
            </Button>
            <Button
              type="button" size="sm"
              disabled={busy || preview === null || confirming}
              onClick={() => setConfirming(true)}
            >
              {t('system.configApply')}
            </Button>
          </>
        ) : null}
      </div>
      {preview !== null ? (
        <div className="rounded-md border bg-muted/40 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground">
              {t('system.configPreviewLabel')}
            </span>
            <code>{preview.current}</code>
            <span aria-hidden>→</span>
            <code>{preview.proposed}</code>
            {preview.changed ? null : (
              <span className="text-muted-foreground">
                ({t('system.configNoChange')})
              </span>
            )}
          </div>
          {confirming ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="font-medium">
                {t('system.configConfirm')}
              </span>
              <Button type="button" size="sm" disabled={busy} onClick={runApply}>
                {t('system.configConfirmYes')}
              </Button>
              <Button
                type="button" size="sm" variant="ghost" disabled={busy}
                onClick={() => setConfirming(false)}
              >
                {t('common.cancel')}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
      {applied !== null ? (
        <div
          role="status"
          className={cn('rounded-md border px-3 py-2 text-xs',
            toneClasses('ok').badge)}
        >
          {t('system.configApplied')}: <code>{applied.previous}</code>
          {' → '}
          <code>{applied.current}</code>
          {applied.backup !== null ? (
            <span className="ml-2 text-muted-foreground">
              {t('system.configBackup')}: <code>{applied.backup}</code>
            </span>
          ) : null}
        </div>
      ) : null}
      {error !== null ? <ErrorBox error={errorBits(error)} /> : null}
    </div>
  );
}

// System-view section (f3-project-settings): governed editing of the safe
// subset of the project config through the opt-in local API. With the
// server started without --allow-config-write every control is disabled and
// the section says how to enable it - it never falls back to a JSON editor.
export function ProjectConfigEditor() {
  const t = useT();
  const cfg = useApi(() => api.config(), [], 'config');
  // One token per mounted section, fetched lazily from the same-origin
  // endpoint the server exposes for the write channel; a stale token after
  // a server restart is refreshed and the PUT retried once (W-05).
  const { runWithToken } = useWriteToken();
  // Persistent confirmation (W-06): survives the row remount caused by
  // the post-apply catalog reload changing its key.
  const [lastApplied, setLastApplied] = useState<{
    field: string;
    result: ConfigEditApplied;
  } | null>(null);

  const data = cfg.data?.config;
  return (
    <ViewSection
      title={t('system.config')}
      description={t('system.configDesc')}
      refreshing={cfg.refreshing}
    >
      {cfg.loading ? (
        <ListSkeleton rows={3} label={t('common.loading')} />
      ) : cfg.error ? (
        <ErrorBox error={cfg.error} onRetry={cfg.reload} />
      ) : data === undefined ? (
        <EmptyBox>{t('system.configUnavailable')}</EmptyBox>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className={toneClasses(data.writable ? 'ok' : 'warn').badge}
            >
              {data.writable
                ? t('system.configEnabled')
                : t('system.configDisabled')}
            </Badge>
            <code className="font-mono text-xs text-muted-foreground">
              {data.path}
            </code>
          </div>
          {data.writable ? null : (
            <p className="text-xs text-muted-foreground">
              {t('system.configDisabledHint')}
              {' '}
              <code>scopegrain view --allow-config-write</code>
            </p>
          )}
          <div className="space-y-3">
            {data.fields.map((field) => (
              <ConfigFieldRow
                key={`${field.id}:${field.value}`}
                field={field}
                writable={data.writable}
                runWithToken={runWithToken}
                applied={lastApplied?.field === field.id
                  ? lastApplied.result : null}
                onApplied={(result) => {
                  setLastApplied({ field: field.id, result });
                  cfg.reload();
                }}
              />
            ))}
          </div>
          <div className="space-y-1 border-t pt-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t('system.configExcluded')}
            </h3>
            <ul className="space-y-1 text-xs text-muted-foreground">
              {data.excluded.map((entry) => (
                <li key={entry.id}>
                  <code className="font-mono">{entry.id}</code>
                  {' — '}
                  {entry.reason}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </ViewSection>
  );
}
