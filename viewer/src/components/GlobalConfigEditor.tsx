import { useState } from 'react';
import {
  api,
  type GlobalConfigEditApplied,
  type GlobalConfigEditPreview,
  type GlobalConfigField,
  type GlobalConfigValue,
} from '@/lib/api';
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

function fieldLabel(t: ReturnType<typeof useT>, id: string): string {
  switch (id) {
    case 'locale': return t('system.globalConfigLocale');
    case 'hosts': return t('system.globalConfigHosts');
    case 'methodology': return t('system.globalConfigMethodology');
    case 'preferences.style': return t('system.globalConfigStyle');
    case 'preferences.model': return t('system.globalConfigModel');
    default: return id;
  }
}

function displayValue(t: ReturnType<typeof useT>, value: GlobalConfigValue): string {
  if (value === null) return t('system.globalConfigUnset');
  if (Array.isArray(value)) {
    return value.length === 0
      ? t('system.globalConfigUnset')
      : value.join(', ');
  }
  return value;
}

// One governed form per editable global-config field. As in the project
// config editor there is deliberately no free-form JSON editor: pick a
// value, preview it (dry run against the API) and apply the previewed
// digest only after an explicit confirmation.
function GlobalConfigFieldRow({
  field, writable, runWithToken, applied, onApplied,
}: {
  field: GlobalConfigField;
  writable: boolean;
  runWithToken: <T>(fn: (token: string) => Promise<T>) => Promise<T>;
  applied: GlobalConfigEditApplied | null;
  onApplied: (result: GlobalConfigEditApplied) => void;
}) {
  const t = useT();
  const initialDraft: GlobalConfigValue = field.kind === 'list'
    ? (Array.isArray(field.value) ? [...field.value] : [])
    : (typeof field.value === 'string' ? field.value : '');
  const [draft, setDraft] = useState<GlobalConfigValue>(initialDraft);
  const [preview, setPreview] = useState<GlobalConfigEditPreview | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const label = fieldLabel(t, field.id);

  const reset = () => {
    setPreview(null);
    setConfirming(false);
  };

  const change = (value: GlobalConfigValue) => {
    setDraft(value);
    // Any edit invalidates the preview: apply is only ever enabled for
    // the exact value that was previewed.
    reset();
  };

  const toggleHost = (host: string, checked: boolean) => {
    const current = Array.isArray(draft) ? draft : [];
    const next = checked
      ? [...current.filter((h) => h !== host), host]
      : current.filter((h) => h !== host);
    change(next);
  };

  const runPreview = async () => {
    setBusy(true);
    setError(null);
    reset();
    try {
      setPreview(await runWithToken((token) =>
        api.globalConfigPreview(field.id, draft, token)));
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
        api.globalConfigApply(field.id, draft, preview.digest, token));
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
        <span className="text-sm font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">
          {t('system.configCurrent')}:{' '}
          <code>{displayValue(t, field.value)}</code>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {field.kind === 'enum' ? (
          <select
            aria-label={label}
            value={typeof draft === 'string' ? draft : ''}
            disabled={!writable || busy}
            onChange={(e) => change(e.target.value)}
            className={controlClass}
          >
            <option value="">{t('system.globalConfigUnset')}</option>
            {(field.options ?? []).map((o) => (
              <option key={o} value={o}>{o}</option>
            ))}
          </select>
        ) : field.kind === 'list' ? (
          <div className="flex flex-wrap gap-2">
            {(field.options ?? []).map((option) => (
              <label
                key={option}
                className="flex items-center gap-1 text-xs"
              >
                <input
                  type="checkbox"
                  checked={Array.isArray(draft) && draft.includes(option)}
                  disabled={!writable || busy}
                  onChange={(e) => toggleHost(option, e.target.checked)}
                />
                <span>{option}</span>
              </label>
            ))}
          </div>
        ) : (
          <Input
            aria-label={label}
            value={typeof draft === 'string' ? draft : ''}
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
            <code>{displayValue(t, preview.current)}</code>
            <span aria-hidden>{'->'}</span>
            <code>{displayValue(t, preview.proposed)}</code>
            {preview.changed ? null : (
              <span className="text-muted-foreground">
                ({t('system.configNoChange')})
              </span>
            )}
          </div>
          {confirming ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="font-medium">
                {t('system.globalConfigConfirm')}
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
          {t('system.configApplied')}:{' '}
          <code>{displayValue(t, applied.previous)}</code>
          {' -> '}
          <code>{displayValue(t, applied.current)}</code>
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

// System-view section (f3-global-settings): the global user configuration
// (onboarding defaults only). Visible and editable only where the
// user-config contract allows it; the closed catalog comes from
// src/core/global-config-edit.mjs and never touches workspace configs.
export function GlobalConfigEditor() {
  const t = useT();
  const cfg = useApi(() => api.globalConfig(), [], 'globalConfig');
  const { runWithToken } = useWriteToken();
  // Persistent confirmation (W-06): section-level so the post-apply
  // reload/remount of a field row cannot drop it.
  const [lastApplied, setLastApplied] = useState<{
    field: string;
    result: GlobalConfigEditApplied;
  } | null>(null);

  const data = cfg.data?.globalConfig;
  const editable = data !== undefined && data.writable && data.available;
  return (
    <ViewSection
      title={t('system.globalConfig')}
      description={t('system.globalConfigDesc')}
      refreshing={cfg.refreshing}
    >
      {cfg.loading ? (
        <ListSkeleton rows={3} label={t('common.loading')} />
      ) : cfg.error ? (
        <ErrorBox error={cfg.error} onRetry={cfg.reload} />
      ) : data === undefined ? (
        <EmptyBox>{t('system.globalConfigUnavailable')}</EmptyBox>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className={toneClasses(editable ? 'ok' : 'warn').badge}
            >
              {!data.available
                ? t('system.globalConfigUnavailable')
                : data.writable
                  ? t('system.configEnabled')
                  : t('system.configDisabled')}
            </Badge>
            <code className="font-mono text-xs text-muted-foreground">
              {data.path ?? t('system.globalConfigDisabledPath')}
            </code>
            <Badge variant="outline">{data.source}</Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            {t('system.globalConfigIsolation')}
          </p>
          {!data.available ? (
            <p className="text-xs text-muted-foreground">
              {t('system.globalConfigUnavailableHint')}
            </p>
          ) : data.writable ? null : (
            <p className="text-xs text-muted-foreground">
              {t('system.globalConfigDisabledHint')}{' '}
              <code>scopegrain view --allow-global-config-write</code>
            </p>
          )}
          <div className="space-y-3">
            {data.fields.map((field) => (
              <GlobalConfigFieldRow
                key={`${field.id}:${JSON.stringify(field.value)}`}
                field={field}
                writable={editable}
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
              {t('system.globalConfigExcluded')}
            </h3>
            <ul className="space-y-1 text-xs text-muted-foreground">
              {data.excluded.map((entry) => (
                <li key={entry.id}>
                  <code className="font-mono">{entry.id}</code>
                  {' - '}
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
