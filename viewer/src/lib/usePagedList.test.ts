import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { usePagedList, type PagedPage } from './usePagedList';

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
});
