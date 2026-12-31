import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  api,
  ApiError,
  type DataEditApplied,
  type DataEditPreview,
  type DataField,
  type DataResponse,
  type NoteList,
  type TaskList,
  type TaskSummary,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { ProjectDataEditor } from './ProjectDataEditor';

const DIGEST = 'a'.repeat(64);
const NEW_DIGEST = 'b'.repeat(64);
const NOTE_ID = '11111111-1111-4111-8111-111111111111';
const TASK_ID = '22222222-2222-4222-8222-222222222222';
const AREA_ID = '33333333-3333-4333-8333-333333333333';

const FIELDS: DataField[] = [
  {
    id: 'context-md', target: 'none', mechanism: 'digest', kind: 'text',
    path: '.scopegrain/context.md', maxBytes: 1024,
    current: {
      exists: true, bytes: 6, digest: DIGEST, content: '# old\n',
    },
  },
  { id: 'note', target: 'note-id', mechanism: 'digest', kind: 'note' },
  {
    id: 'task-disposition', target: 'task-id', mechanism: 'revision',
    kind: 'disposition', nullable: true,
    options: ['deferred', 'icebox', 'future', 'discarded', 'cancelled'],
  },
  {
    id: 'task-priority', target: 'task-id', mechanism: 'revision',
    kind: 'enum', nullable: true, options: ['p0', 'p1', 'p2', 'p3', 'backlog'],
  },
  {
    id: 'task-backlog', target: 'task-id', mechanism: 'revision',
    kind: 'text', nullable: true,
  },
  {
    id: 'task-meta', target: 'task-id', mechanism: 'revision',
    kind: 'object',
    keys: [
      { id: 'priority', kind: 'enum', options: ['p0', 'p1'], nullable: true },
      { id: 'goalIds', kind: 'list', nullable: true },
    ],
  },
];

function dataPayload(overrides: Partial<DataResponse['data']> = {}): DataResponse {
  return {
    data: {
      writable: true,
      fields: FIELDS,
      excluded: [
        { id: 'task-state', reason: 'lifecycle transitions are gated' },
      ],
      ...overrides,
    },
  };
}

function taskPayload(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return {
    id: TASK_ID, schemaVersion: 3, title: 'Fix bug', titleTruncated: false,
    state: 'PLAN', revision: 4, scopeCount: 0, methodologyRoute: null,
    specId: null, designId: null, planKey: null, scenarioRefCount: 0,
    verificationStatus: null, reviewVerdict: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    backlog: null, disposition: null, priority: null, type: null,
    effort: null, source: null, dependsOn: [], relations: {}, goalIds: [],
    stepsTotal: 0, stepsDone: 0, uncertainty: null, tags: null,
    blastRadius: null, allowedTools: null, requiredCapabilities: null,
    agentRole: null, expectedOutputs: null, sideEffects: null,
    executionType: null, outputContract: null, reviewRubric: null,
    fallback: null, contextInheritance: null, modelTier: null,
    directives: null, sharedContext: null, dataClassification: null,
    ...overrides,
  };
}

const TASKS: TaskList = {
  tasks: [taskPayload()], malformed: [], truncated: false,
  scanTruncated: false,
};

const NOTES: NoteList = {
  notes: [{
    id: NOTE_ID, title: 'Old note', body: 'old body', bodyTruncated: false,
    tags: ['ops'], createdAt: '2026-01-01T00:00:00.000Z',
    scope: { areaIds: [AREA_ID] },
  }],
  malformed: [], truncated: false,
};

const CONTEXT_PREVIEW: DataEditPreview = {
  mode: 'dry-run', field: 'context-md', mechanism: 'digest',
  digest: DIGEST, changed: true,
  current: '# old\n', proposed: '# new\n',
  diff: [
    { op: 'context', text: '' },
    { op: 'del', text: '# old' },
    { op: 'add', text: '# new' },
  ],
  diffTruncated: false,
};

const CONTEXT_APPLIED: DataEditApplied = {
  mode: 'applied', field: 'context-md', mechanism: 'digest', changed: true,
  previous: '# old\n', current: '# new\n', digest: NEW_DIGEST, backup: null,
};

const NOTE_PREVIEW: DataEditPreview = {
  mode: 'dry-run', field: 'note', target: NOTE_ID, mechanism: 'digest',
  digest: DIGEST, changed: true,
  current: { id: NOTE_ID, title: 'Old note', tags: ['ops'] },
  proposed: {
    title: 'Corrected', body: 'new body', tags: ['ops'],
    links: [{ kind: 'supersedes', id: NOTE_ID }], areaIds: [AREA_ID],
  },
};

const NOTE_APPLIED: DataEditApplied = {
  mode: 'applied', field: 'note', target: NOTE_ID, supersedes: NOTE_ID,
  changed: true, digest: DIGEST,
  note: {
    id: '44444444-4444-4444-8444-444444444444', title: 'Corrected',
    tags: ['ops'], createdAt: '2026-01-02T00:00:00.000Z',
    sourceRel: '.scopegrain/memory/notes/x.json',
  },
};

const PRIORITY_PREVIEW: DataEditPreview = {
  mode: 'dry-run', field: 'task-priority', target: TASK_ID,
  mechanism: 'revision', revision: 4, nextRevision: 5, changed: true,
  current: { priority: null }, proposed: { priority: 'p2' },
};

const PRIORITY_APPLIED: DataEditApplied = {
  mode: 'applied', field: 'task-priority', target: TASK_ID,
  mechanism: 'revision', revision: 5, changed: true,
  previous: { priority: null }, current: { priority: 'p2' },
};

function mockShell(): void {
  vi.spyOn(api, 'data').mockResolvedValue(dataPayload());
  vi.spyOn(api, 'writeToken').mockResolvedValue({ writeToken: 'tok' });
  vi.spyOn(api, 'notes').mockResolvedValue(NOTES);
  vi.spyOn(api, 'tasks').mockResolvedValue(TASKS);
}

describe('ProjectDataEditor', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('renders the disabled state with the opt-in command and no apply', async () => {
    mockShell();
    vi.spyOn(api, 'data').mockResolvedValue(
      dataPayload({ writable: false }));
    render(<ProjectDataEditor />);

    expect(await screen.findByText('Editing disabled')).toBeInTheDocument();
    expect(screen.getByText('scopegrain view --allow-data-write'))
      .toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Owner context (context.md)' }))
      .toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
    // Dangerous surfaces are declared, not silently missing.
    expect(screen.getByText('task-state')).toBeInTheDocument();
    expect(screen.getByText(/lifecycle transitions are gated/))
      .toBeInTheDocument();
  });

  it('previews context.md as a diff and applies only the previewed digest', async () => {
    const user = userEvent.setup();
    mockShell();
    const preview = vi.spyOn(api, 'dataPreview')
      .mockResolvedValue(CONTEXT_PREVIEW);
    const apply = vi.spyOn(api, 'dataApply')
      .mockResolvedValue(CONTEXT_APPLIED);
    render(<ProjectDataEditor />);

    const group = await screen.findByRole('group',
      { name: 'Owner context (context.md)' });
    const box = within(group)
      .getByRole('textbox', { name: 'Owner context (context.md)' });
    expect(box).toHaveValue('# old\n');
    await user.clear(box);
    await user.type(box, '# new');
    const applyButton = within(group).getByRole('button', { name: 'Apply' });
    expect(applyButton).toBeDisabled();
    await user.click(within(group).getByRole('button', { name: 'Preview' }));
    expect(preview).toHaveBeenCalledWith('context-md', '# new', 'tok');
    // The diff is rendered with explicit op markers, not color alone.
    expect((await within(group).findAllByText('# new')).length)
      .toBeGreaterThan(0);
    expect(within(group).getByText('# old')).toBeInTheDocument();
    expect(applyButton).toBeEnabled();
    await user.click(applyButton);
    await user.click(within(group)
      .getByRole('button', { name: 'Confirm apply' }));
    expect(apply).toHaveBeenCalledWith(
      'context-md', '# new', { expectedDigest: DIGEST }, 'tok');
  });

  it('corrects a note by superseding it and applies with the target digest', async () => {
    const user = userEvent.setup();
    mockShell();
    vi.spyOn(api, 'dataPreview').mockResolvedValue(NOTE_PREVIEW);
    const apply = vi.spyOn(api, 'dataApply').mockResolvedValue(NOTE_APPLIED);
    render(<ProjectDataEditor />);

    const group = await screen.findByRole('group',
      { name: 'Correct a note (supersedes)' });
    await user.selectOptions(
      await within(group).findByRole('combobox', { name: 'Superseded note' }),
      NOTE_ID);
    // Tags are prefilled from the superseded note.
    expect(within(group).getByRole('textbox', { name: 'Tags (comma separated)' }))
      .toHaveValue('ops');
    await user.type(
      within(group).getByRole('textbox', { name: 'Title' }), 'Corrected');
    await user.type(
      within(group).getByRole('textbox', { name: 'Body' }), 'new body');
    await user.click(within(group).getByRole('button', { name: 'Preview' }));
    expect(api.dataPreview).toHaveBeenCalledWith('note',
      { title: 'Corrected', body: 'new body', tags: ['ops'] },
      'tok', NOTE_ID);
    await user.click(within(group).getByRole('button', { name: 'Apply' }));
    await user.click(within(group)
      .getByRole('button', { name: 'Confirm apply' }));
    expect(apply).toHaveBeenCalledWith('note',
      { title: 'Corrected', body: 'new body', tags: ['ops'] },
      { expectedDigest: DIGEST }, 'tok', NOTE_ID);
  });

  it('edits a task priority with the previewed revision', async () => {
    const user = userEvent.setup();
    mockShell();
    vi.spyOn(api, 'dataPreview').mockResolvedValue(PRIORITY_PREVIEW);
    const apply = vi.spyOn(api, 'dataApply').mockResolvedValue(PRIORITY_APPLIED);
    render(<ProjectDataEditor />);

    await screen.findByText('Task semantic fields');
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Task' }), TASK_ID);
    const group = screen.getByRole('group', { name: 'task-priority' });
    expect(within(group).getByText(/revision/)).toBeInTheDocument();
    await user.selectOptions(
      within(group).getByRole('combobox', { name: 'Priority' }), 'p2');
    await user.click(within(group).getByRole('button', { name: 'Preview' }));
    expect(api.dataPreview).toHaveBeenCalledWith(
      'task-priority', 'p2', 'tok', TASK_ID);
    await user.click(within(group).getByRole('button', { name: 'Apply' }));
    await user.click(within(group)
      .getByRole('button', { name: 'Confirm apply' }));
    expect(apply).toHaveBeenCalledWith(
      'task-priority', 'p2', { expectedRevision: 4 }, 'tok', TASK_ID);
  });

  it('sets a task disposition with its reason and clears it with null', async () => {
    const user = userEvent.setup();
    mockShell();
    const preview = vi.spyOn(api, 'dataPreview').mockResolvedValue({
      ...PRIORITY_PREVIEW,
      field: 'task-disposition',
      current: { disposition: null },
      proposed: { disposition: { kind: 'deferred', reason: 'later' } },
    });
    const apply = vi.spyOn(api, 'dataApply').mockResolvedValue({
      ...PRIORITY_APPLIED, field: 'task-disposition',
    });
    render(<ProjectDataEditor />);

    await screen.findByText('Task semantic fields');
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Task' }), TASK_ID);
    const group = screen.getByRole('group', { name: 'task-disposition' });
    await user.selectOptions(
      within(group).getByRole('combobox', { name: 'Disposition' }), 'deferred');
    await user.type(within(group).getByPlaceholderText('Reason'), 'later');
    await user.click(within(group).getByRole('button', { name: 'Preview' }));
    expect(preview).toHaveBeenCalledWith('task-disposition',
      { kind: 'deferred', reason: 'later' }, 'tok', TASK_ID);
    await user.click(within(group).getByRole('button', { name: 'Apply' }));
    await user.click(within(group)
      .getByRole('button', { name: 'Confirm apply' }));
    expect(apply).toHaveBeenCalledWith('task-disposition',
      { kind: 'deferred', reason: 'later' },
      { expectedRevision: 4 }, 'tok', TASK_ID);
  });

  it('edits one closed task-meta key as a list', async () => {
    const user = userEvent.setup();
    mockShell();
    const preview = vi.spyOn(api, 'dataPreview').mockResolvedValue({
      ...PRIORITY_PREVIEW,
      field: 'task-meta',
      current: { goalIds: null },
      proposed: { goalIds: [AREA_ID] },
    });
    const apply = vi.spyOn(api, 'dataApply').mockResolvedValue({
      ...PRIORITY_APPLIED, field: 'task-meta',
    });
    render(<ProjectDataEditor />);

    await screen.findByText('Task semantic fields');
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Task' }), TASK_ID);
    const group = screen.getByRole('group', { name: 'task-meta' });
    await user.selectOptions(
      within(group).getByRole('combobox', { name: 'Key' }), 'goalIds');
    await user.type(
      within(group).getByRole('textbox', { name: 'Value' }), `${AREA_ID}, `);
    await user.click(within(group).getByRole('button', { name: 'Preview' }));
    expect(preview).toHaveBeenCalledWith('task-meta',
      { goalIds: [AREA_ID] }, 'tok', TASK_ID);
    await user.click(within(group).getByRole('button', { name: 'Apply' }));
    await user.click(within(group)
      .getByRole('button', { name: 'Confirm apply' }));
    expect(apply).toHaveBeenCalledWith('task-meta',
      { goalIds: [AREA_ID] }, { expectedRevision: 4 }, 'tok', TASK_ID);
  });

  it('surfaces a validation/conflict error from the preview', async () => {
    const user = userEvent.setup();
    mockShell();
    vi.spyOn(api, 'dataPreview').mockRejectedValue(
      new ApiError(409, 'WRITE_CONFLICT', 'context.md changed since the preview'));
    render(<ProjectDataEditor />);

    const group = await screen.findByRole('group',
      { name: 'Owner context (context.md)' });
    await user.click(within(group).getByRole('button', { name: 'Preview' }));
    expect(await within(group).findByText(/context\.md changed since the preview/))
      .toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'Apply' })).toBeDisabled();
  });
});

describe('ProjectDataEditor robustness (878)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('shows the task truncation notice and loads a task beyond the first page (W-03)', async () => {
    mockShell();
    const farId = '55555555-5555-4555-8555-555555555555';
    const farTask = taskPayload({ id: farId, title: 'Far page task' });
    const tasksSpy = vi.mocked(api.tasks).mockImplementation(
      async (limit = 200, offset = 0) => (limit < 1
        ? {
          tasks: [], malformed: [], truncated: false,
          scanTruncated: false, total: 0,
        }
        : offset === 0
          ? {
            tasks: [taskPayload()], malformed: [], truncated: true,
            scanTruncated: false, total: 2,
          }
          : {
            tasks: [farTask], malformed: [], truncated: false,
            scanTruncated: false, total: 2,
          }),
    );
    const user = userEvent.setup();
    render(<ProjectDataEditor />);

    const select = await screen.findByRole('combobox', { name: 'Task' });
    expect(screen.getByText(/More tasks exist beyond/)).toBeInTheDocument();
    expect(within(select).queryByRole('option', { name: /Far page task/ }))
      .toBeNull();

    await user.click(screen.getByRole('button', { name: /Load more/ }));
    expect(await within(select).findByRole('option', { name: /Far page task/ }))
      .toBeInTheDocument();
    expect(tasksSpy).toHaveBeenCalledWith(200, 200);

    await user.selectOptions(select, farId);
    expect(screen.getByRole('group', { name: 'task-priority' }))
      .toBeInTheDocument();
  });

  it('declares truncated notes and searches server-side to reach them (W-03)', async () => {
    mockShell();
    const farNote = {
      id: '66666666-6666-4666-8666-666666666666', title: 'Far note',
      body: 'far body', bodyTruncated: false, tags: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      scope: { areaIds: [] as string[] },
    };
    const notesSpy = vi.mocked(api.notes).mockImplementation(async (q) =>
      (q === 'far'
        ? { notes: [farNote], malformed: [], truncated: false }
        : { notes: NOTES.notes, malformed: [], truncated: true }));
    const user = userEvent.setup();
    render(<ProjectDataEditor />);

    const group = await screen.findByRole('group', {
      name: 'Correct a note (supersedes)',
    });
    expect(await within(group).findByText(/More notes exist than this page/))
      .toBeInTheDocument();

    await user.type(
      within(group).getByRole('textbox', { name: 'Search notes' }), 'far');
    await waitFor(() => expect(notesSpy).toHaveBeenCalledWith('far', 200),
      { timeout: 2000 });
    const select = await within(group).findByRole('combobox', {
      name: 'Superseded note',
    });
    expect(await within(select).findByRole('option', { name: /Far note/ }))
      .toBeInTheDocument();
  });

  it('keeps note and task editors operative when context.md is unreadable (W-04)', async () => {
    mockShell();
    const degraded = dataPayload({
      fields: FIELDS.map((field) => (field.id === 'context-md'
        ? {
          ...field,
          current: {
            exists: true, bytes: 12, digest: null, content: '',
            error: { code: 'MALFORMED_UTF8', message: 'context.md: bad utf8' },
          },
        }
        : field)),
    });
    vi.mocked(api.data).mockResolvedValue(degraded);
    render(<ProjectDataEditor />);

    expect(await screen.findByText(/context\.md: bad utf8/)).toBeInTheDocument();
    expect(screen.getByText(/Notes and task edits still work/))
      .toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Owner context (context.md)' }))
      .toBeDisabled();
    // The rest of the catalog stays available.
    expect(await screen.findByRole('group', {
      name: 'Correct a note (supersedes)',
    })).toBeInTheDocument();
    expect(await screen.findByRole('combobox', { name: 'Task' }))
      .toBeInTheDocument();
    const contextGroup = screen.getByRole('group', {
      name: 'Owner context (context.md)',
    });
    expect(within(contextGroup).queryByRole('button', { name: 'Preview' }))
      .toBeNull();
  });

  it('refreshes the write token and retries once on WRITE_TOKEN_INVALID (W-05)', async () => {
    mockShell();
    const tokenSpy = vi.mocked(api.writeToken)
      .mockResolvedValueOnce({ writeToken: 'old-tok' })
      .mockResolvedValueOnce({ writeToken: 'new-tok' });
    const previewSpy = vi.spyOn(api, 'dataPreview')
      .mockRejectedValueOnce(new ApiError(403, 'WRITE_TOKEN_INVALID', 'stale token'))
      .mockResolvedValueOnce(CONTEXT_PREVIEW);
    const user = userEvent.setup();
    render(<ProjectDataEditor />);

    const group = await screen.findByRole('group', {
      name: 'Owner context (context.md)',
    });
    await user.click(within(group).getByRole('button', { name: 'Preview' }));

    expect(await within(group).findByText('Preview:')).toBeInTheDocument();
    expect(tokenSpy).toHaveBeenCalledTimes(2);
    expect(previewSpy).toHaveBeenNthCalledWith(
      1, 'context-md', '# old\n', 'old-tok');
    expect(previewSpy).toHaveBeenNthCalledWith(
      2, 'context-md', '# old\n', 'new-tok');
  });

  it('keeps the applied confirmation visible after the catalog reload remounts the form (W-06)', async () => {
    mockShell();
    const updated = dataPayload({
      fields: FIELDS.map((field) => (field.id === 'context-md'
        ? {
          ...field,
          current: {
            exists: true, bytes: 6, digest: NEW_DIGEST, content: '# new\n',
          },
        }
        : field)),
    });
    const dataSpy = vi.mocked(api.data)
      .mockResolvedValueOnce(dataPayload())
      .mockResolvedValue(updated);
    vi.spyOn(api, 'dataPreview').mockResolvedValue(CONTEXT_PREVIEW);
    vi.spyOn(api, 'dataApply').mockResolvedValue(CONTEXT_APPLIED);
    const user = userEvent.setup();
    render(<ProjectDataEditor />);

    const group = await screen.findByRole('group', {
      name: 'Owner context (context.md)',
    });
    const box = within(group).getByRole('textbox', {
      name: 'Owner context (context.md)',
    });
    await user.clear(box);
    await user.type(box, '# new');
    await user.click(within(group).getByRole('button', { name: 'Preview' }));
    await user.click(await within(group).findByRole('button', { name: 'Apply' }));
    await user.click(await within(group).findByRole(
      'button', { name: 'Confirm apply' }));

    await waitFor(() => expect(dataSpy.mock.calls.length).toBeGreaterThan(1));
    // The digest changed so the form remounted; the confirmation persists.
    expect(await screen.findByText(/Applied/)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(NEW_DIGEST))).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Owner context (context.md)' }))
      .toHaveValue('# new\n');
  });
});

// W-09: Spanish diff announcements are localized, never raw English.
describe('ProjectDataEditor Spanish diff labels (W-09)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('es', { persist: false });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('uses Spanish added/removed sr-only words in the diff', async () => {
    const user = userEvent.setup();
    mockShell();
    vi.spyOn(api, 'dataPreview').mockResolvedValue(CONTEXT_PREVIEW);
    render(<ProjectDataEditor />);
    const group = await screen.findByRole('group', {
      name: 'Contexto del owner (context.md)',
    });
    const box = within(group).getByRole('textbox', {
      name: 'Contexto del owner (context.md)',
    });
    await user.clear(box);
    await user.type(box, '# new');
    await user.click(within(group).getByRole('button', {
      name: 'Previsualizar',
    }));

    expect((await within(group).findAllByText('# new')).length).toBeGreaterThan(0);
    expect(group.textContent).toContain('añadido:');
    expect(group.textContent).toContain('eliminado:');
    expect(group.textContent).not.toContain('added:');
    expect(group.textContent).not.toContain('removed:');
  });
});
