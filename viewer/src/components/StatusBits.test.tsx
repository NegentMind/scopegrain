import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { setLocale } from '@/lib/i18n';
import { DebouncedLiveRegion, EmptyBox, ListSkeleton } from './StatusBits';
import { ProgressBar } from './ProgressBar';

// BC-VI-021: the default skeleton label follows the active locale
// instead of hardcoding English 'Loading'.
describe('ListSkeleton default label locale', () => {
  afterEach(() => {
    setLocale('en', { persist: false });
  });

  it('announces in Spanish with locale es and no explicit label', () => {
    setLocale('es', { persist: false });
    const { container } = render(<ListSkeleton />);
    expect(container.querySelector('[aria-label="Cargando…"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Loading"]')).toBeNull();
  });

  it('announces in English with locale en and no explicit label', () => {
    setLocale('en', { persist: false });
    const { container } = render(<ListSkeleton />);
    expect(container.querySelector('[aria-label="Loading…"]')).not.toBeNull();
  });

  it('keeps an explicit label untouched in any locale', () => {
    setLocale('es', { persist: false });
    const { container } = render(<ListSkeleton label="Custom" />);
    expect(container.querySelector('[aria-label="Custom"]')).not.toBeNull();
  });
});

// 502 P2-1: filter counters announce through a polite live region that
// settles instead of speaking every keystroke (WCAG 4.1.3).
describe('DebouncedLiveRegion', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stays silent until the message settles, then speaks the final text', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(
      <DebouncedLiveRegion message="5 tasks" />);
    const region = container.querySelector('[role="status"]');
    expect(region).not.toBeNull();
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region?.textContent).toBe('');

    act(() => { vi.advanceTimersByTime(299); });
    expect(region?.textContent).toBe('');
    act(() => { vi.advanceTimersByTime(1); });
    expect(region?.textContent).toBe('5 tasks');

    // A new message replaces the old one only after it settles too.
    rerender(<DebouncedLiveRegion message="4 tasks" />);
    act(() => { vi.advanceTimersByTime(299); });
    expect(region?.textContent).toBe('5 tasks');
    act(() => { vi.advanceTimersByTime(1); });
    expect(region?.textContent).toBe('4 tasks');

    // Clearing the message silences the region after the same debounce.
    rerender(<DebouncedLiveRegion message={null} />);
    act(() => { vi.advanceTimersByTime(300); });
    expect(region?.textContent).toBe('');
  });
});

// 502 P2-1: only filtered-empty states opt into announcing; a plain
// titled prompt (select-a-task hints) stays silent.
describe('EmptyBox announce opt-in', () => {
  it('renders a polite live region only when announce is set', () => {
    const { container, rerender } = render(
      <EmptyBox title="No matches" announce>body</EmptyBox>);
    expect(container.querySelector('[role="status"]')).not.toBeNull();

    rerender(<EmptyBox title="Select a task">body</EmptyBox>);
    expect(container.querySelector('[role="status"]')).toBeNull();

    rerender(<EmptyBox>body</EmptyBox>);
    expect(container.querySelector('[role="status"]')).toBeNull();
  });
});

// BC-VI-025: null progress must not masquerade as 0%, and decorative
// bars inside buttons carry no progressbar role.
describe('ProgressBar semantics', () => {
  afterEach(() => {
    setLocale('en', { persist: false });
  });

  it('announces none without a value when pct is null', () => {
    const { container } = render(<ProgressBar pct={null} label="x" />);
    const bar = container.querySelector('[role="progressbar"]');
    expect(bar).not.toBeNull();
    expect(bar).not.toHaveAttribute('aria-valuenow');
    expect(bar).toHaveAttribute('aria-valuetext', '(no value)');
  });

  it('announces the percentage as value text', () => {
    const { container } = render(<ProgressBar pct={40} label="x" />);
    const bar = container.querySelector('[role="progressbar"]') as HTMLElement;
    expect(bar).toHaveAttribute('aria-valuenow', '40');
    expect(bar).toHaveAttribute('aria-valuetext', '40%');
  });

  it('drops the progressbar role when decorative', () => {
    const { container } = render(<ProgressBar pct={40} decorative />);
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });
});
