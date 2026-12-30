import { useEffect, useRef, useState } from 'react';

function observerAvailable(): boolean {
  return typeof IntersectionObserver === 'function';
}

// Viewport visibility gate for lazy sections (872): stays false until the
// element intersects the viewport, then latches true (one observation is
// enough - content stays mounted thereafter). Environments without
// IntersectionObserver (jsdom tests, very old browsers) fall back to eager
// visibility so content is never hidden behind an unavailable API.
export function useInView<T extends Element>(rootMargin = '0px') {
  const ref = useRef<T | null>(null);
  const [visible, setVisible] = useState<boolean>(() => !observerAvailable());

  useEffect(() => {
    if (visible) return;
    const el = ref.current;
    if (!el || !observerAvailable()) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible, rootMargin]);

  return { ref, visible };
}
