import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { usePagedList, type PagedPage } from './usePagedList';
import { clearApiCache } from './useApi';

interface Row { id: string }
interface Bad { file: string }

function page(rows: Row[], malformed: Bad[], truncated: boolean): PagedPage<Row, Bad> {
  return { items: rows, malformed, truncated };
}

describe('usePagedList', () => {
  it('loads the first page and records the requested offset', async () => {
    const fetchPage = vi.fn(async (_limit: number, offset: number) =>
      offset === 0
        ? page([{ id: 'a' }, { id: 'b' }], [], true)
        : page([{ id: 'c' }], [], false));
    const { result } = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id,
    }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items.map((r) => r.id)).toEqual(['a', 'b']);
    expect(result.current.truncated).toBe(true);
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(fetchPage).toHaveBeenCalledWith(2, 0);
  });

  it('loadMore appends with dedupe by key and dedupes repeated malformed', async () => {
    const bad: Bad = { file: 'broken.json' };
    // Endpoints rescan the whole store per page and repeat the full
    // malformed list; overlapping items can also repeat across pages.
    const fetchPage = vi.fn(async (_limit: number, offset: number) =>
      offset === 0
        ? page([{ id: 'a' }, { id: 'b' }], [bad], true)
        : page([{ id: 'b' }, { id: 'c' }], [bad], false));
    const { result } = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id,
    }));
    await waitFor(() => expect(result.current.items).toHaveLength(2));

    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.truncated).toBe(false));
    await waitFor(() => expect(result.current.loadingMore).toBe(false));
    expect(result.current.items.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(result.current.malformed).toEqual([bad]);
    expect(fetchPage).toHaveBeenCalledWith(2, 2);

    // Exhausted: further loadMore calls must not fetch again.
    act(() => result.current.loadMore());
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('reload refetches every loaded page and replaces (no duplicates)', async () => {
    let version = 1;
    const fetchPage = vi.fn(async (_limit: number, offset: number) =>
      offset === 0
        ? page([{ id: `v${version}-a` }, { id: `v${version}-b` }], [], true)
        : page([{ id: `v${version}-c` }], [], false));
    const { result } = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id,
    }));
    await waitFor(() => expect(result.current.items).toHaveLength(2));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.items).toHaveLength(3));

    version = 2;
    act(() => result.current.reload());
    await waitFor(() =>
      expect(result.current.items.map((r) => r.id))
        .toEqual(['v2-a', 'v2-b', 'v2-c']));
  });

  it('resetKey change restarts at page 0 with the new fetcher', async () => {
    const fetchFor = (prefix: string) =>
      vi.fn(async () =>
        page([{ id: `${prefix}-1` }], [], false));
    const { result, rerender } = renderHook(
      ({ resetKey }: { resetKey: string }) => usePagedList<Row, Bad>({
        fetchPage: fetchFor(resetKey),
        pageSize: 2,
        getKey: (r) => r.id,
        resetKey,
      }),
      { initialProps: { resetKey: 'a' } },
    );
    await waitFor(() =>
      expect(result.current.items.map((r) => r.id)).toEqual(['a-1']));
    rerender({ resetKey: 'b' });
    await waitFor(() =>
      expect(result.current.items.map((r) => r.id)).toEqual(['b-1']));
  });

  it('surfaces a first-page failure and stops loading', async () => {
    const fetchPage = vi.fn(async () => {
      throw new Error('down');
    });
    const { result } = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id,
    }));
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
    expect(result.current.loading).toBe(false);
    expect(result.current.items).toEqual([]);
  });

  it('reload dedupes items when sequential pages overlap (insertion between fetches)', async () => {
    // Review P1-3: the replace path must dedupe just like append. Page 2
    // repeats 'b' from page 1 (an item inserted between fetches shifts the
    // offset window), so the reloaded list must contain it once.
    const fetchPage = vi.fn(async (_limit: number, offset: number) =>
      offset === 0
        ? page([{ id: 'a' }, { id: 'b' }], [], true)
        : page([{ id: 'b' }, { id: 'c' }], [], false));
    const { result } = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id,
    }));
    await waitFor(() => expect(result.current.items).toHaveLength(2));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.items).toHaveLength(3));

    act(() => result.current.reload());
    await waitFor(() =>
      expect(result.current.items.map((r) => r.id)).toEqual(['a', 'b', 'c']));
  });

  it('an empty page claiming truncated stops instead of looping offsets forever', async () => {
    // Review P1-1: past the server scan cap, endpoints used to answer
    // empty pages with truncated:true forever. The hook must exhaust.
    const fetchPage = vi.fn(async (_limit: number, offset: number) =>
      offset === 0
        ? page([{ id: 'a' }], [], true)
        : page([], [], true));
    const { result } = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id,
    }));
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    expect(result.current.truncated).toBe(true);

    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.truncated).toBe(false));
    expect(result.current.items.map((r) => r.id)).toEqual(['a']);

    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.loadingMore).toBe(false));
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('exposes hasLoaded: true after an empty successful load, and keeps it across a failed reload (405 P4)', async () => {
    let fail = false;
    const fetchPage = vi.fn(async () => {
      if (fail) throw new Error('down');
      return page([], [], false);
    });
    const { result } = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id,
    }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.hasLoaded).toBe(true);
    expect(result.current.items).toEqual([]);

    fail = true;
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
    // Loaded-empty + failed reload: views must keep the empty state with
    // an inline error, not swap to a full-section ErrorBox.
    expect(result.current.hasLoaded).toBe(true);
    expect(result.current.items).toEqual([]);
  });

  it('hasLoaded stays false when the first load fails (405 P4)', async () => {
    const fetchPage = vi.fn(async () => {
      throw new Error('down');
    });
    const { result } = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id,
    }));
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
    expect(result.current.hasLoaded).toBe(false);
  });

  it('a failed loadMore keeps loaded items and retries the same offset', async () => {
    let failPage2 = true;
    const fetchPage = vi.fn(async (_limit: number, offset: number) => {
      if (offset === 0) return page([{ id: 'a' }, { id: 'b' }], [], true);
      if (failPage2) throw new Error('flaky');
      return page([{ id: 'c' }], [], false);
    });
    const { result } = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id,
    }));
    await waitFor(() => expect(result.current.items).toHaveLength(2));

    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
    expect(result.current.items.map((r) => r.id)).toEqual(['a', 'b']);
    expect(result.current.truncated).toBe(true);

    failPage2 = false;
    act(() => result.current.loadMore());
    await waitFor(() =>
      expect(result.current.items.map((r) => r.id)).toEqual(['a', 'b', 'c']));
    expect(result.current.error).toBeNull();
    expect(fetchPage).toHaveBeenLastCalledWith(2, 2);
  });

  it('remount with cacheKey restores pages synchronously and revalidates in background (713)', async () => {
    // New semantics (revisión fresca ses_d94194): first render = cached
    // snapshot synchronously (no skeleton, no blocking refetch); then a
    // background revalidation refreshes the loaded pages — page-0 refetch
    // is non-blocking, never a pre-paint gate.
    clearApiCache();
    let version = 1;
    const fetchPage = vi.fn(async (_limit: number, offset: number) =>
      offset === 0
        ? page([{ id: `v${version}-a` }, { id: `v${version}-b` }], [{ file: 'bad-1' }], true)
        : page([{ id: `v${version}-c` }], [{ file: 'bad-1' }], false));
    const first = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id, cacheKey: 'paged:test-remount',
    }));
    await waitFor(() => expect(first.result.current.items).toHaveLength(2));
    act(() => first.result.current.loadMore());
    await waitFor(() => expect(first.result.current.items).toHaveLength(3));
    expect(fetchPage).toHaveBeenCalledTimes(2);
    first.unmount();

    version = 2;
    const second = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id, cacheKey: 'paged:test-remount',
    }));
    // No async wait: accumulated pages replay on the first render (no
    // skeleton / page-0 restart), still showing the cached generation.
    expect(second.result.current.loading).toBe(false);
    expect(second.result.current.hasLoaded).toBe(true);
    expect(second.result.current.items.map((r) => r.id)).toEqual(['v1-a', 'v1-b', 'v1-c']);
    expect(second.result.current.malformed).toEqual([{ file: 'bad-1' }]);
    expect(second.result.current.truncated).toBe(false);
    // Background revalidation refreshes every loaded page (2 initial + 2).
    await waitFor(() =>
      expect(second.result.current.items.map((r) => r.id))
        .toEqual(['v2-a', 'v2-b', 'v2-c']));
    expect(fetchPage).toHaveBeenCalledTimes(4);
    expect(fetchPage).toHaveBeenCalledWith(2, 0);
    expect(second.result.current.loading).toBe(false);
    expect(second.result.current.hasLoaded).toBe(true);
  });

  it('a failed background revalidation after remount keeps the cached snapshot and surfaces the error (713)', async () => {
    clearApiCache();
    let fail = false;
    const fetchPage = vi.fn(async () => {
      if (fail) throw new Error('down');
      return page([{ id: 'a' }], [], false);
    });
    const first = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id, cacheKey: 'paged:test-reval-fail',
    }));
    await waitFor(() => expect(first.result.current.items).toHaveLength(1));
    first.unmount();

    fail = true;
    const second = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id, cacheKey: 'paged:test-reval-fail',
    }));
    expect(second.result.current.loading).toBe(false);
    expect(second.result.current.items.map((r) => r.id)).toEqual(['a']);
    // Revalidation fails in background: snapshot stays on screen (hasLoaded
    // already true, no full ErrorBox swap), error declared in state.
    await waitFor(() => expect(second.result.current.error).toBeInstanceOf(Error));
    expect(second.result.current.items.map((r) => r.id)).toEqual(['a']);
    expect(second.result.current.hasLoaded).toBe(true);
    expect(second.result.current.loading).toBe(false);
  });

  it('without cacheKey a remount refetches page 0 (no-cache behavior preserved, 713)', async () => {
    clearApiCache();
    const fetchPage = vi.fn(async () =>
      page([{ id: 'a' }], [], false));
    const first = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id,
    }));
    await waitFor(() => expect(first.result.current.items).toHaveLength(1));
    first.unmount();
    const second = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id,
    }));
    expect(second.result.current.loading).toBe(true);
    await waitFor(() => expect(second.result.current.items).toHaveLength(1));
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('reload after a cached remount refetches every loaded page and refreshes the cache (713)', async () => {
    clearApiCache();
    let version = 1;
    const fetchPage = vi.fn(async (_limit: number, offset: number) =>
      offset === 0
        ? page([{ id: `v${version}-a` }, { id: `v${version}-b` }], [], true)
        : page([{ id: `v${version}-c` }], [], false));
    const first = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id, cacheKey: 'paged:test-reload',
    }));
    await waitFor(() => expect(first.result.current.items).toHaveLength(2));
    act(() => first.result.current.loadMore());
    await waitFor(() => expect(first.result.current.items).toHaveLength(3));
    first.unmount();

    const second = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id, cacheKey: 'paged:test-reload',
    }));
    // Cached generation replays synchronously; the background revalidation
    // then refetches both pages (still v1 here, so the visible list holds).
    expect(second.result.current.items.map((r) => r.id))
      .toEqual(['v1-a', 'v1-b', 'v1-c']);
    await waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(second.result.current.refreshing).toBe(false));

    version = 2;
    act(() => second.result.current.reload());
    await waitFor(() =>
      expect(second.result.current.items.map((r) => r.id))
        .toEqual(['v2-a', 'v2-b', 'v2-c']));
    // reload() refetched both loaded pages (2 initial + 2 revalidate + 2 reload).
    expect(fetchPage).toHaveBeenCalledTimes(6);
    second.unmount();

    // clearApiCache (the shared store seam) drops the paged snapshot too:
    // the next mount is a cache miss and fetches page 0 again.
    clearApiCache();
    const third = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id, cacheKey: 'paged:test-reload',
    }));
    expect(third.result.current.loading).toBe(true);
    await waitFor(() =>
      expect(third.result.current.items.map((r) => r.id))
        .toEqual(['v2-a', 'v2-b']));
  });

  it('a different cacheKey does not cross-restore another query snapshot (713)', async () => {
    clearApiCache();
    const fetchFor = (id: string) =>
      vi.fn(async () => page([{ id }], [], false));
    const first = renderHook(() => usePagedList<Row, Bad>({
      fetchPage: fetchFor('a-1'), pageSize: 2, getKey: (r) => r.id,
      cacheKey: 'paged:test-a',
    }));
    await waitFor(() => expect(first.result.current.items).toHaveLength(1));
    first.unmount();
    const second = renderHook(() => usePagedList<Row, Bad>({
      fetchPage: fetchFor('b-1'), pageSize: 2, getKey: (r) => r.id,
      cacheKey: 'paged:test-b',
    }));
    expect(second.result.current.loading).toBe(true);
    expect(second.result.current.items).toEqual([]);
    await waitFor(() =>
      expect(second.result.current.items.map((r) => r.id)).toEqual(['b-1']));
  });

  it('resetKey change alone (same cacheKey) is not suppressed by hydration (713)', async () => {
    clearApiCache();
    const { result, rerender } = renderHook(
      ({ resetKey }: { resetKey: string }) => usePagedList<Row, Bad>({
        fetchPage: async () => page([{ id: `${resetKey}-1` }], [], false),
        pageSize: 2,
        getKey: (r) => r.id,
        resetKey,
        cacheKey: 'paged:test-resetonly',
      }),
      { initialProps: { resetKey: 'a' } },
    );
    await waitFor(() =>
      expect(result.current.items.map((r) => r.id)).toEqual(['a-1']));
    rerender({ resetKey: 'b' });
    // The new resetKey query must become visible — not frozen on 'a-1' by
    // the hydratedKey guard (revalidation fetches with the new fetcher).
    await waitFor(() =>
      expect(result.current.items.map((r) => r.id)).toEqual(['b-1']));
  });

  it('an in-flight run from the previous key cannot overwrite or persist under the new key after hydration (713)', async () => {
    clearApiCache();
    let resolveK1: (p: PagedPage<Row, Bad>) => void = () => {};
    const k1Promise = new Promise<PagedPage<Row, Bad>>((res) => {
      resolveK1 = res;
    });
    let currentKey = '';
    const fetchPage = vi.fn(async () => {
      if (currentKey === 'paged:gen-k1') return k1Promise;
      return page([{ id: 'k2-1' }], [], false);
    });
    // Seed the K2 snapshot via a disposable mount.
    currentKey = 'paged:gen-k2';
    const seed = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id, cacheKey: 'paged:gen-k2',
    }));
    await waitFor(() => expect(seed.result.current.items).toHaveLength(1));
    seed.unmount();
    fetchPage.mockClear();

    const main = renderHook(
      ({ ck, rk }: { ck: string; rk: string }) => {
        currentKey = ck;
        return usePagedList<Row, Bad>({
          fetchPage, pageSize: 2, getKey: (r) => r.id, cacheKey: ck, resetKey: rk,
        });
      },
      { initialProps: { ck: 'paged:gen-k1', rk: 'k1' } },
    );
    expect(main.result.current.loading).toBe(true);
    expect(main.result.current.items).toEqual([]);

    // Switch to K2 while the K1 fetch is still in flight: K2 hydrates and
    // its background revalidation completes with k2 data.
    main.rerender({ ck: 'paged:gen-k2', rk: 'k2' });
    await waitFor(() =>
      expect(main.result.current.items.map((r) => r.id)).toEqual(['k2-1']));
    await waitFor(() => expect(main.result.current.refreshing).toBe(false));

    // The stale K1 run resolves late: it must be discarded entirely.
    await act(async () => {
      resolveK1(page([{ id: 'k1-late' }], [], false));
    });
    expect(main.result.current.items.map((r) => r.id)).toEqual(['k2-1']);
    expect(main.result.current.error).toBeNull();
    main.unmount();

    // And it must not have persisted under K2: a fresh K2 mount replays
    // the intact k2-1 snapshot synchronously.
    currentKey = 'paged:gen-k2';
    const fresh = renderHook(() => usePagedList<Row, Bad>({
      fetchPage, pageSize: 2, getKey: (r) => r.id, cacheKey: 'paged:gen-k2',
    }));
    expect(fresh.result.current.loading).toBe(false);
    expect(fresh.result.current.hasLoaded).toBe(true);
    expect(fresh.result.current.items.map((r) => r.id)).toEqual(['k2-1']);
  });
});
