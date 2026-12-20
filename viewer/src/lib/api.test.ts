import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from './api';

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('api.request contract', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('parses a successful JSON payload', async () => {
    const payload = { status: 'ok', api: 'scopegrain', schemaVersion: 1 };
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, payload)));
    await expect(api.health()).resolves.toEqual(payload);
    expect(fetch).toHaveBeenCalledWith('/api/health', {
      headers: { Accept: 'application/json' },
    });
  });

  it('maps a structured error body to ApiError with code and status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(404, { error: { code: 'TASK_NOT_FOUND', message: 'nope' } }),
      ),
    );
    const err = await api.task('x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('TASK_NOT_FOUND');
    expect((err as ApiError).status).toBe(404);
    expect((err as ApiError).message).toBe('nope');
  });

  it('survives an error response with a non-JSON body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>', { status: 502 })),
    );
    const err = await api.health().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('HTTP_ERROR');
    expect((err as ApiError).status).toBe(502);
  });

  it('encodes path parameters', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, {})));
    await api.task('a/b?c');
    expect(fetch).toHaveBeenCalledWith(
      `/api/tasks/${encodeURIComponent('a/b?c')}`,
      expect.anything(),
    );
  });

  it('plans/planDocs never silently drop an explicit offset (405 P3)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, {})));
    // offset without limit: the offset must reach the server (which then
    // applies its default page limit) instead of being discarded.
    await api.plans(undefined, 5);
    expect(fetch).toHaveBeenCalledWith(
      '/api/plans?offset=5', expect.anything());
    await api.planDocs(undefined, 5);
    expect(fetch).toHaveBeenCalledWith(
      '/api/plan-docs?offset=5', expect.anything());
    // Legacy unpaged calls and explicit paging keep their exact shape.
    await api.plans();
    expect(fetch).toHaveBeenLastCalledWith('/api/plans', expect.anything());
    await api.plans(undefined, 0);
    expect(fetch).toHaveBeenLastCalledWith('/api/plans', expect.anything());
    await api.plans(2, 5);
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/plans?limit=2&offset=5', expect.anything());
    await api.planDocs(2, 5);
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/plan-docs?limit=2&offset=5', expect.anything());
  });

  it('notes() calls the read-only notes route with the bounded limit and q', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, {
      notes: [], malformed: [], truncated: false,
    })));
    await api.notes();
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/notes?limit=50', expect.anything());
    await api.notes('deploy');
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/notes?limit=50&q=deploy', expect.anything());
    // No write verb exists on the notes surface.
    expect(vi.mocked(fetch).mock.calls
      .some(([, init]) => init?.method !== undefined)).toBe(false);
  });

  it('repo() reads the GitHub status route with no write verb', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, {
      available: true, repo: null, pullRequests: [], issues: [],
      workflowRuns: [],
      aggregate: {
        prsOpen: 0, issuesOpen: 0, runsFailing: 0, runsInProgress: 0,
        lastRun: null, limit: 30,
      },
      errors: [],
    })));
    await api.repo();
    expect(fetch).toHaveBeenLastCalledWith('/api/repo', expect.anything());
    expect(vi.mocked(fetch).mock.calls
      .some(([, init]) => init?.method !== undefined)).toBe(false);
  });
});
