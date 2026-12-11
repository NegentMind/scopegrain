// Shared master-detail focus helpers (BC-VI-009): moving focus into a
// freshly opened detail panel, and back to its originating row on close.

export function focusAndScroll(el: HTMLElement | null): void {
  if (!el) return;
  el.focus({ preventScroll: true });
  if (typeof el.scrollIntoView !== 'function') return;
  const reduced = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({
    block: 'start',
    behavior: reduced ? 'auto' : 'smooth',
  });
}

export function focusRowById(id: string): void {
  // Defer to after the closing commit: the re-render rewrites row
  // tabIndex from props (first row becomes the stop), and a sync focus
  // would be overwritten — worse, re-focusing an already-focused row
  // in rAF is a no-op that never re-dispatches focus for the roving
  // handler. Post-commit focus dispatches once, letting the roving
  // onFocus restore the stop to this row. Guarded so a user who moved
  // focus somewhere else in the interval is not overridden; blur+
  // refocus when the row somehow already holds focus so the roving
  // handler still runs.
  const activeAtCall = document.activeElement;
  const run = () => {
    const el = document.getElementById(id);
    if (!el) return;
    const active = document.activeElement;
    if (active === el) {
      el.blur();
      el.focus({ preventScroll: true });
      return;
    }
    if (active && active !== document.body && active !== activeAtCall) return;
    el.focus({ preventScroll: true });
  };
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(run);
  } else {
    run();
  }
}
