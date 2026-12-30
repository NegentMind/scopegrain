import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  api,
  ApiError,
  type GlobalConfigEditPreview,
  type GlobalConfigResponse,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { GlobalConfigEditor } from './GlobalConfigEditor';

const DIGEST = 'a'.repeat(64);
const PATH = '/home/u/.config/scopegrain/config.json';

function globalConfigPayload(
  overrides: Partial<GlobalConfigResponse['globalConfig']> = {},
): GlobalConfigResponse {
  return {
    globalConfig: {
      path: PATH,
      source: 'env',
      available: true,
      exists: true,
      digest: DIGEST,
      writable: true,
      fields: [
        { id: 'locale', kind: 'enum', options: ['es', 'en'], value: 'es' },
        {
          id: 'hosts', kind: 'list', options: ['devin', 'opencode'],
          value: ['devin'],
        },
        {
          id: 'methodology', kind: 'enum',
          options: ['manual', 'organic-sdd', 'sdd'], value: 'manual',
        },
        { id: 'preferences.style', kind: 'text', value: 'concise' },
        { id: 'preferences.model', kind: 'text', value: null },
      ],
      excluded: [
        {
          id: 'analytics.projects',
          reason: 'cross-project registry; not edited from the viewer',
        },
      ],
      ...overrides,
    },
  };
}

const PREVIEW: GlobalConfigEditPreview = {
  mode: 'dry-run',
  path: PATH,
  field: 'locale',
  current: 'es',
  proposed: 'en',
  value: 'en',
  changed: true,
  digest: DIGEST,
};

describe('GlobalConfigEditor', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('renders the disabled state with the opt-in command and no apply', async () => {
    vi.spyOn(api, 'globalConfig').mockResolvedValue(
      globalConfigPayload({ writable: false }));
    render(<GlobalConfigEditor />);

    expect(await screen.findByText('Editing disabled')).toBeInTheDocument();
    expect(screen.getByText('scopegrain view --allow-global-config-write'))
      .toBeInTheDocument();
    expect(screen.getByText(PATH)).toBeInTheDocument();
    expect(screen.getByText('env')).toBeInTheDocument();
    // The closed catalog renders read-only; no free-form JSON editor.
    expect(screen.getByRole('combobox', { name: 'Language' }))
      .toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'devin' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'Style preference' }))
      .toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
    // Declarations: workspace isolation and non-editable fields.
    expect(screen.getByText(/workspace configs are never read/))
      .toBeInTheDocument();
    expect(screen.getByText('analytics.projects')).toBeInTheDocument();
    expect(screen.getByText(/not edited from the viewer/))
      .toBeInTheDocument();
  });

  it('reports a disabled global config as unavailable and read-only', async () => {
    vi.spyOn(api, 'globalConfig').mockResolvedValue(
      globalConfigPayload({
        available: false, path: null, digest: null, source: 'disabled',
        exists: false, fields: [], writable: true,
      }));
    render(<GlobalConfigEditor />);

    expect(await screen.findAllByText('Global configuration is not available.'))
      .not.toHaveLength(0);
    expect(screen.getByText('(disabled)')).toBeInTheDocument();
    expect(screen.getByText(/fields are shown read-only/))
      .toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
  });

  it('previews a field and enables apply only for the previewed value', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'globalConfig').mockResolvedValue(globalConfigPayload());
    vi.spyOn(api, 'writeToken').mockResolvedValue({ writeToken: 'tok' });
    const preview = vi.spyOn(api, 'globalConfigPreview')
      .mockResolvedValue(PREVIEW);
    render(<GlobalConfigEditor />);

    const group = await screen.findByRole('group', { name: 'Language' });
    const apply = within(group).getByRole('button', { name: 'Apply' });
    expect(apply).toBeDisabled();

    await user.selectOptions(
      within(group).getByRole('combobox', { name: 'Language' }), 'en');
    await user.click(within(group).getByRole('button', { name: 'Preview' }));

    expect(preview).toHaveBeenCalledWith('locale', 'en', 'tok');
    expect(await within(group).findByText('Preview:')).toBeInTheDocument();
    expect(within(group).getByText('en', { selector: 'code' }))
      .toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'Apply' }))
      .toBeEnabled();

    // Editing again invalidates the preview: apply goes back to disabled.
    await user.selectOptions(
      within(group).getByRole('combobox', { name: 'Language' }), 'es');
    expect(within(group).queryByText('Preview:')).toBeNull();
    expect(within(group).getByRole('button', { name: 'Apply' }))
      .toBeDisabled();
  });

  it('applies after an explicit confirmation and reports the backup', async () => {
    const user = userEvent.setup();
    const config = vi.spyOn(api, 'globalConfig')
      .mockResolvedValue(globalConfigPayload());
    vi.spyOn(api, 'writeToken').mockResolvedValue({ writeToken: 'tok' });
    vi.spyOn(api, 'globalConfigPreview').mockResolvedValue(PREVIEW);
    const apply = vi.spyOn(api, 'globalConfigApply').mockResolvedValue({
      mode: 'applied',
      path: PATH,
      field: 'locale',
      previous: 'es',
      current: 'en',
      value: 'en',
      changed: true,
      digest: 'b'.repeat(64),
      backup: '.scopegrain/state/global-config-backups/global-config.2026.json',
    });
    render(<GlobalConfigEditor />);

    const group = await screen.findByRole('group', { name: 'Language' });
    await user.selectOptions(
      within(group).getByRole('combobox', { name: 'Language' }), 'en');
    await user.click(within(group).getByRole('button', { name: 'Preview' }));
    await user.click(await within(group).findByRole(
      'button', { name: 'Apply' }));

    // Nothing is written before the confirmation.
    expect(apply).not.toHaveBeenCalled();
    expect(within(group).getByText(
      'Apply this change to the global user config?')).toBeInTheDocument();
    await user.click(within(group).getByRole(
      'button', { name: 'Confirm apply' }));

    expect(apply).toHaveBeenCalledWith('locale', 'en', DIGEST, 'tok');
    expect(await within(group).findByText(/Applied/)).toBeInTheDocument();
    expect(within(group).getByText(
      '.scopegrain/state/global-config-backups/global-config.2026.json'))
      .toBeInTheDocument();
    // The section reloads its catalog after a successful write.
    expect(config.mock.calls.length).toBeGreaterThan(1);
  });

  it('previews and applies a hosts list from the checkbox group', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'globalConfig').mockResolvedValue(globalConfigPayload());
    vi.spyOn(api, 'writeToken').mockResolvedValue({ writeToken: 'tok' });
    const preview = vi.spyOn(api, 'globalConfigPreview').mockResolvedValue({
      ...PREVIEW,
      field: 'hosts',
      current: ['devin'],
      proposed: ['devin', 'opencode'],
      value: ['devin', 'opencode'],
    });
    const apply = vi.spyOn(api, 'globalConfigApply').mockResolvedValue({
      mode: 'applied',
      path: PATH,
      field: 'hosts',
      previous: ['devin'],
      current: ['devin', 'opencode'],
      value: ['devin', 'opencode'],
      changed: true,
      digest: 'c'.repeat(64),
      backup: null,
    });
    render(<GlobalConfigEditor />);

    const group = await screen.findByRole('group', { name: 'Hosts' });
    const devin = within(group).getByRole('checkbox', { name: 'devin' });
    const opencode = within(group).getByRole('checkbox', { name: 'opencode' });
    expect(devin).toBeChecked();
    expect(opencode).not.toBeChecked();
    await user.click(opencode);
    await user.click(within(group).getByRole('button', { name: 'Preview' }));

    expect(preview).toHaveBeenCalledWith(
      'hosts', ['devin', 'opencode'], 'tok');
    expect(await within(group).findByText('Preview:')).toBeInTheDocument();
    await user.click(within(group).getByRole('button', { name: 'Apply' }));
    await user.click(await within(group).findByRole(
      'button', { name: 'Confirm apply' }));
    expect(apply).toHaveBeenCalledWith(
      'hosts', ['devin', 'opencode'], DIGEST, 'tok');
    expect(await within(group).findByText(/Applied/)).toBeInTheDocument();
  });

  it('previews a text preference and shows unset values explicitly', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'globalConfig').mockResolvedValue(globalConfigPayload());
    vi.spyOn(api, 'writeToken').mockResolvedValue({ writeToken: 'tok' });
    const preview = vi.spyOn(api, 'globalConfigPreview').mockResolvedValue({
      ...PREVIEW,
      field: 'preferences.style',
      current: 'concise',
      proposed: 'detailed',
      value: 'detailed',
    });
    render(<GlobalConfigEditor />);

    const model = await screen.findByRole('group',
      { name: 'Model preference' });
    expect(within(model).getByText('not set')).toBeInTheDocument();

    const group = screen.getByRole('group', { name: 'Style preference' });
    const input = within(group).getByRole('textbox',
      { name: 'Style preference' });
    await user.clear(input);
    await user.type(input, 'detailed');
    await user.click(within(group).getByRole('button', { name: 'Preview' }));

    expect(preview).toHaveBeenCalledWith(
      'preferences.style', 'detailed', 'tok');
    expect(within(group).getByRole('button', { name: 'Apply' }))
      .toBeEnabled();
  });

  it('surfaces a validation rejection and keeps apply disabled', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'globalConfig').mockResolvedValue(globalConfigPayload());
    vi.spyOn(api, 'writeToken').mockResolvedValue({ writeToken: 'tok' });
    vi.spyOn(api, 'globalConfigPreview').mockRejectedValue(
      new ApiError(400, 'INVALID_VALUE', 'locale must be one of: es, en'));
    render(<GlobalConfigEditor />);

    const group = await screen.findByRole('group', { name: 'Language' });
    await user.selectOptions(
      within(group).getByRole('combobox', { name: 'Language' }), 'en');
    await user.click(within(group).getByRole('button', { name: 'Preview' }));

    expect(await within(group).findByText('INVALID_VALUE (HTTP 400)'))
      .toBeInTheDocument();
    expect(within(group).getByText('locale must be one of: es, en'))
      .toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'Apply' }))
      .toBeDisabled();
  });

  it('cancels a pending confirmation without writing', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'globalConfig').mockResolvedValue(globalConfigPayload());
    vi.spyOn(api, 'writeToken').mockResolvedValue({ writeToken: 'tok' });
    vi.spyOn(api, 'globalConfigPreview').mockResolvedValue(PREVIEW);
    const apply = vi.spyOn(api, 'globalConfigApply');
    render(<GlobalConfigEditor />);

    const group = await screen.findByRole('group', { name: 'Language' });
    await user.selectOptions(
      within(group).getByRole('combobox', { name: 'Language' }), 'en');
    await user.click(within(group).getByRole('button', { name: 'Preview' }));
    await user.click(await within(group).findByRole(
      'button', { name: 'Apply' }));
    await user.click(within(group).getByRole('button', { name: 'Cancel' }));

    expect(within(group).queryByText(
      'Apply this change to the global user config?')).toBeNull();
    expect(apply).not.toHaveBeenCalled();
  });
});

describe('GlobalConfigEditor token refresh and persistent confirmation (878)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('refreshes the write token and retries once on WRITE_TOKEN_INVALID (W-05)', async () => {
    vi.spyOn(api, 'globalConfig').mockResolvedValue(globalConfigPayload());
    const tokenSpy = vi.spyOn(api, 'writeToken')
      .mockResolvedValueOnce({ writeToken: 'old-tok' })
      .mockResolvedValueOnce({ writeToken: 'new-tok' });
    const preview = vi.spyOn(api, 'globalConfigPreview')
      .mockRejectedValueOnce(new ApiError(403, 'WRITE_TOKEN_INVALID', 'stale token'))
      .mockResolvedValueOnce(PREVIEW);
    const user = userEvent.setup();
    render(<GlobalConfigEditor />);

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
    const cfgSpy = vi.spyOn(api, 'globalConfig')
      .mockResolvedValueOnce(globalConfigPayload())
      .mockResolvedValue(globalConfigPayload({
        fields: globalConfigPayload().globalConfig.fields.map((field) => (
          field.id === 'locale' ? { ...field, value: 'en' } : field
        )),
      }));
    vi.spyOn(api, 'writeToken').mockResolvedValue({ writeToken: 'tok' });
    vi.spyOn(api, 'globalConfigPreview').mockResolvedValue(PREVIEW);
    vi.spyOn(api, 'globalConfigApply').mockResolvedValue({
      mode: 'applied',
      path: PATH,
      field: 'locale',
      previous: 'es',
      current: 'en',
      value: 'en',
      changed: true,
      digest: 'b'.repeat(64),
      backup: null,
    });
    const user = userEvent.setup();
    render(<GlobalConfigEditor />);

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
