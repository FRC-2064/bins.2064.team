/**
 * Keeps a `.segmented-indicator` sitting under whichever `.segmented-item`
 * is active inside `seg`.
 *
 * CSS cannot animate a background from one sibling to another, so the active
 * fill is a separate absolutely-positioned element whose offset and width are
 * measured here and written as custom properties. Everything else -- the
 * easing, the rounding, the colour -- is CSS.
 *
 * Call it from an `$effect` that reads whatever makes the active item change,
 * and return the cleanup:
 *
 *     $effect(() => {
 *       value; options.length;
 *       if (!segEl || !indEl) return;
 *       return trackPill(segEl, indEl, (ready) => (indReady = ready));
 *     });
 */
export function trackPill(
  seg: HTMLElement,
  ind: HTMLElement,
  setReady: (ready: boolean) => void
): () => void {
  const sync = () => {
    const active = seg.querySelector<HTMLElement>('.segmented-item.is-active');
    // Zero width means the control is display:none. Leave the pill hidden
    // until it has real geometry to sit on, rather than parking a 0px sliver
    // at the origin.
    if (!active || active.offsetWidth === 0) {
      setReady(false);
      return;
    }
    ind.style.setProperty('--ind-x', `${active.offsetLeft}px`);
    ind.style.setProperty('--ind-w', `${active.offsetWidth}px`);
    // `.is-ready` is what carries the transition, so granting it a frame after
    // the offsets land keeps the pill from sliding in from the left edge on
    // first paint.
    requestAnimationFrame(() => setReady(true));
  };

  sync();

  // Covers viewport resizes, a tab appearing, and late webfont loads reflowing
  // the labels -- all of which move the target out from under it.
  const ro = new ResizeObserver(sync);
  ro.observe(seg);
  return () => ro.disconnect();
}
