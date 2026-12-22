/**
 * Viewport-aware one-shot reveal action for data visualizations.
 *
 * Fires `onEnter` after a double requestAnimationFrame once the element enters
 * the viewport so CSS transitions reliably animate from their resting 0% state
 * to their target value (matching Google Health's chart sweep-in on load).
 *
 * Respects `prefers-reduced-motion: reduce` and degrades immediately when
 * `IntersectionObserver` is unavailable.
 */
export interface InViewOptions {
  /** When false, reveals immediately without observing. */
  enabled?: boolean;
  /** Intersection ratio required before revealing (default 0.12). */
  threshold?: number;
  /** Called once when the element becomes visible. */
  onEnter: () => void;
}

export function inView(node: HTMLElement, options: InViewOptions) {
  let active = true;
  let fired = false;
  let observer: IntersectionObserver | null = null;
  let raf1 = 0;
  let raf2 = 0;

  const fireImmediate = () => {
    if (!active || fired) return;
    fired = true;
    options.onEnter();
  };

  const fireNextFrame = () => {
    if (!active || fired) return;
    if (typeof requestAnimationFrame === 'undefined') {
      fireImmediate();
      return;
    }
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        fireImmediate();
      });
    });
  };

  const reduced =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (options.enabled === false || reduced) {
    fireImmediate();
  } else if (typeof IntersectionObserver === 'undefined') {
    fireNextFrame();
  } else {
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          observer?.disconnect();
          observer = null;
          fireNextFrame();
        }
      },
      { threshold: options.threshold ?? 0.12 }
    );
    observer.observe(node);
  }

  return {
    update(next: InViewOptions) {
      options = next;
      if (next.enabled === false && !fired) {
        observer?.disconnect();
        observer = null;
        fireImmediate();
      }
    },
    destroy() {
      active = false;
      observer?.disconnect();
      if (typeof cancelAnimationFrame !== 'undefined') {
        if (raf1) cancelAnimationFrame(raf1);
        if (raf2) cancelAnimationFrame(raf2);
      }
    }
  };
}
