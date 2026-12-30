import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  api,
  ApiError,
  type ConfigEditPreview,
  type ConfigResponse,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { ProjectConfigEditor } from './ProjectConfigEditor';

const DIGEST = 'a'.repeat(64);

function configPayload(overrides: Partial<ConfigResponse['config']> = {}): ConfigResponse {
  return {
    config: {
      path: '.scopegrain/config.json',
      digest: DIGEST,
      writable: true,
      fields: [
        { id: 'locale', kind: 'enum', options: ['es', 'en'], value: 'es' },
        {
          id: 'intake.mode', kind: 'enum',
          options: ['off', 'capture', 'suggest', 'auto'], value: 'off',
        },
        { id: 'paths.tasks', kind: 'path', value: '.scopegrain/tasks' },
      ],
      excluded: [
        { id: 'hosts', reason: 'host/integration activation is separate' },
      ],
      ...overrides,
    },
  };
}

const PREVIEW: ConfigEditPreview = {
  mode: 'dry-run',
  path: '.scopegrain/config.json',
  field: 'locale',
  current: 'es',
  proposed: 'en',
  value: 'en',
  changed: true,
  digest: DIGEST,
};

describe('ProjectConfigEditor', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('renders the disabled state with the opt-in command and no apply', async () => {
    vi.spyOn(api, 'config').mockResolvedValue(
      configPayload({ writable: false }));
    render(<ProjectConfigEditor />);

    expect(await screen.findByText('Editing disabled')).toBeInTheDocument();
    expect(screen.getByText('scopegrain view --allow-config-write'))
      .toBeInTheDocument();
    // The closed catalog renders, read-only.
    expect(screen.getByRole('combobox', { name: 'Language' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'paths.tasks' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
    // Dangerous fields are declared, not silently missing.
    expect(screen.getByText('hosts')).toBeInTheDocument();
    expect(screen.getByText(/host\/integration activation is separate/))
      .toBeInTheDocument();
  });

  it('previews a field and enables apply only for the previewed value', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'config').mockResolvedValue(configPayload());
    vi.spyOn(api, 'writeToken').mockResolvedValue({ writeToken: 'tok' });
    const preview = vi.spyOn(api, 'configPreview').mockResolvedValue(PREVIEW);
    render(<ProjectConfigEditor />);

    const group = await screen.findByRole('group', { name: 'Language' });
    const apply = within(group).getByRole('button', { name: 'Apply' });
    expect(apply).toBeDisabled();

    await user.selectOptions(within(group).getByRole('combobox', { name: 'Language' }), 'en');
    await user.click(within(group).getByRole('button', { name: 'Preview' }));

    expect(preview).toHaveBeenCalledWith('locale', 'en', 'tok');
    expect(await within(group).findByText('Preview:'))
      .toBeInTheDocument();
    expect(within(group).getByText('en', { selector: 'code' }))
      .toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'Apply' }))
      .toBeEnabled();

    // Editing again invalidates the preview: apply goes back to disabled.
    await user.selectOptions(within(group).getByRole('combobox', { name: 'Language' }), 'es');
    expect(within(group).queryByText('Preview:')).toBeNull();
    expect(within(group).getByRole('button', { name: 'Apply' }))
      .toBeDisabled();
  });

  it('applies after an explicit confirmation and reports the backup', async () => {
    const user = userEvent.setup();
    const config = vi.spyOn(api, 'config').mockResolvedValue(configPayload());
    vi.spyOn(api, 'writeToken').mockResolvedValue({ writeToken: 'tok' });
    vi.spyOn(api, 'configPreview').mockResolvedValue(PREVIEW);
    const apply = vi.spyOn(api, 'configApply').mockResolvedValue({
      mode: 'applied',
      path: '.scopegrain/config.json',
      field: 'locale',
      previous: 'es',
      current: 'en',
      value: 'en',
      changed: true,
      digest: 'b'.repeat(64),
      backup: '.scopegrain/state/config-backups/config.2026.json',
    });
    render(<ProjectConfigEditor />);

    const group = await screen.findByRole('group', { name: 'Language' });
    await user.selectOptions(within(group).getByRole('combobox', { name: 'Language' }), 'en');
    await user.click(within(group).getByRole('button', { name: 'Preview' }));
    await user.click(await within(group).findByRole(
      'button', { name: 'Apply' }));

    // Nothing is written before the confirmation.
    expect(apply).not.toHaveBeenCalled();
    expect(within(group).getByText(/Apply this change/)).toBeInTheDocument();
    await user.click(within(group).getByRole(
      'button', { name: 'Confirm apply' }));

    expect(apply).toHaveBeenCalledWith('locale', 'en', DIGEST, 'tok');
    expect(await within(group).findByText(/Applied/)).toBeInTheDocument();
    expect(within(group).getByText(
      '.scopegrain/state/config-backups/config.2026.json')).toBeInTheDocument();
    // The section reloads its catalog after a successful write.
    expect(config.mock.calls.length).toBeGreaterThan(1);
  });

  it('previews a path field from its validated text input', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'config').mockResolvedValue(configPayload());
    vi.spyOn(api, 'writeToken').mockResolvedValue({ writeToken: 'tok' });
    const preview = vi.spyOn(api, 'configPreview').mockResolvedValue({
      ...PREVIEW,
      field: 'paths.tasks',
      current: '.scopegrain/tasks',
      proposed: 'work/tasks',
      value: 'work/tasks',
    });
    render(<ProjectConfigEditor />);

    const group = await screen.findByRole('group', { name: 'paths.tasks' });
    const input = within(group).getByRole('textbox', { name: 'paths.tasks' });
    await user.clear(input);
    await user.type(input, 'work/tasks');
    await user.click(within(group).getByRole('button', { name: 'Preview' }));

    expect(preview).toHaveBeenCalledWith('paths.tasks', 'work/tasks', 'tok');
    expect(await within(group).findByText('work/tasks', { selector: 'code' }))
      .toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'Apply' }))
      .toBeEnabled();
  });

  it('surfaces a validation rejection and keeps the file untouched', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'config').mockResolvedValue(configPayload());
    vi.spyOn(api, 'writeToken').mockResolvedValue({ writeToken: 'tok' });
    vi.spyOn(api, 'configPreview').mockRejectedValue(
      new ApiError(400, 'INVALID_LOCALE', 'locale must be one of: es, en'));
    render(<ProjectConfigEditor />);

    const group = await screen.findByRole('group', { name: 'Language' });
    await user.selectOptions(within(group).getByRole('combobox', { name: 'Language' }), 'en');
    await user.click(within(group).getByRole('button', { name: 'Preview' }));

    expect(await within(group).findByText('INVALID_LOCALE (HTTP 400)'))
      .toBeInTheDocument();
    expect(within(group).getByText('locale must be one of: es, en'))
      .toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'Apply' }))
      .toBeDisabled();
  });

  it('cancels a pending confirmation without writing', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'config').mockResolvedValue(configPayload());
    vi.spyOn(api, 'writeToken').mockResolvedValue({ writeToken: 'tok' });
    vi.spyOn(api, 'configPreview').mockResolvedValue(PREVIEW);
    const apply = vi.spyOn(api, 'configApply');
    render(<ProjectConfigEditor />);

    const group = await screen.findByRole('group', { name: 'Language' });
    await user.selectOptions(within(group).getByRole('combobox', { name: 'Language' }), 'en');
    await user.click(within(group).getByRole('button', { name: 'Preview' }));
    await user.click(await within(group).findByRole(
      'button', { name: 'Apply' }));
    await user.click(within(group).getByRole('button', { name: 'Cancel' }));

    expect(within(group).queryByText(/Apply this change/)).toBeNull();
    expect(apply).not.toHaveBeenCalled();
  });
});

describe('ProjectConfigEditor token refresh and persistent confirmation (878)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('refreshes the write token and retries once on WRITE_TOKEN_INVALID (W-05)', async () => {
    vi.spyOn(api, 'config').mockResolvedValue(configPayload());
    const tokenSpy = vi.spyOn(api, 'writeToken')
      .mockResolvedValueOnce({ writeToken: 'old-tok' })
      .mockResolvedValueOnce({ writeToken: 'new-tok' });
    const preview = vi.spyOn(api, 'configPreview')
      .mockRejectedValueOnce(new ApiError(403, 'WRITE_TOKEN_INVALID', 'stale token'))
      .mockResolvedValueOnce(PREVIEW);
    const user = userEvent.setup();
    render(<ProjectConfigEditor />);

    const group = await screen.findByRole('group', { name: 'Language' });
    await user.selectOptions(
      within(group).getByRole('combobox', { name: 'Language' }), 'en');
    await user.click(within(group).getByRole('button', { name: 'Preview' }));

    expect(await within(group).findByText('Preview:')).toBeInTheDocument();
    expect(tokenSpy).toHaveBeenCalledTimes(2);
    expect(preview).toHaveBeenNthCalledWith(1, 'locale', 'en', 'old-tok');
    expect(preview).toHaveBeenNthCalledWith(2, 'locale', 'en', 'new-tok');
  });

  it('keeps the applied confirmation after the catalog reload remounts the row (W-06)', async () => {
    const cfgSpy = vi.spyOn(api, 'config')
      .mockResolvedValueOnce(configPayload())
      .mockResolvedValue(configPayload({
        fields: configPayload().config.fields.map((field) => (
          field.id === 'locale' ? { ...field, value: 'en' } : field
        )),
      }));
    vi.spyOn(api, 'writeToken').mockResolvedValue({ writeToken: 'tok' });
    vi.spyOn(api, 'configPreview').mockResolvedValue(PREVIEW);
    vi.spyOn(api, 'configApply').mockResolvedValue({
      mode: 'applied',
      path: '.scopegrain/config.json',
      field: 'locale',
      previous: 'es',
      current: 'en',
      value: 'en',
      changed: true,
      digest: 'b'.repeat(64),
      backup: null,
    });
    const user = userEvent.setup();
    render(<ProjectConfigEditor />);

    const group = await screen.findByRole('group', { name: 'Language' });
    await user.selectOptions(
      within(group).getByRole('combobox', { name: 'Language' }), 'en');
    await user.click(within(group).getByRole('button', { name: 'Preview' }));
    await user.click(await within(group).findByRole('button', { name: 'Apply' }));
    await user.click(await within(group).findByRole(
      'button', { name: 'Confirm apply' }));

    await waitFor(() => expect(cfgSpy.mock.calls.length).toBeGreaterThan(1));
    expect(screen.getByRole('combobox', { name: 'Language' })).toHaveValue('en');
    expect(screen.getByText(/Applied/)).toBeInTheDocument();
  });
});
