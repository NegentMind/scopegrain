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

  it('catalogDocWrite fetches the write token, then PUTs the CAS envelope', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => (url === '/api/write-token'
        ? jsonResponse(200, { writeToken: 'tok-startup' })
        : jsonResponse(200, {
          kind: 'prompt', id: 'p', path: 'prompts/p.md',
          sha256: 'b'.repeat(64), applied: true,
        }))),
    );
    await api.catalogDocWrite('prompt', 'p', 'body text', 'a'.repeat(64));
    expect(fetch).toHaveBeenCalledWith('/api/write-token', {
      headers: { Accept: 'application/json' },
    });
    expect(fetch).toHaveBeenCalledWith('/api/catalog/prompt/p', {
      method: 'PUT',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Scopegrain-Write-Token': 'tok-startup',
      },
      body: JSON.stringify({
        content: 'body text',
        expectedSha256: 'a'.repeat(64),
      }),
    });
  });
});
