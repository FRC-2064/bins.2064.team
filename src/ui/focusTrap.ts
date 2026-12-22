/**
 * Accessible focus trap + restore action for modal dialogs and drawers.
 *
 * Moves focus into the dialog on mount, cycles Tab / Shift+Tab within
 * focusable descendants, marks sibling landmarks under `document.body` inert
 * where supported, and restores focus to the previously active element when
 * unmounted.
 */
const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(', ');

function focusablesIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.hasAttribute('inert') && el.offsetParent !== null
  );
}

export function focusTrap(node: HTMLElement) {
  const previouslyFocused =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;

  // Ensure the dialog itself can receive focus if it has no focusable children.
  const hadTabindex = node.hasAttribute('tabindex');
  if (!hadTabindex) node.setAttribute('tabindex', '-1');

  // Focus first meaningful control inside the dialog, falling back to node.
  const targets = focusablesIn(node);
  (targets[0] ?? node).focus({ preventScroll: true });

  // Mark sibling top-level containers inert while open so screen readers and
  // keyboard traversal stay inside the overlay.
  const inerted: HTMLElement[] = [];
  let topAncestor: HTMLElement | null = node;
  while (topAncestor?.parentElement && topAncestor.parentElement !== document.body) {
    topAncestor = topAncestor.parentElement;
  }
  if (topAncestor?.parentElement === document.body) {
    for (const child of Array.from(document.body.children)) {
      if (child instanceof HTMLElement && child !== topAncestor && !child.inert) {
        child.inert = true;
        inerted.push(child);
      }
    }
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key !== 'Tab') return;
    const list = focusablesIn(node);
    if (list.length === 0) {
      e.preventDefault();
      node.focus();
      return;
    }
    const first = list[0];
    const last = list[list.length - 1];
    const active = document.activeElement;

    if (e.shiftKey) {
      if (active === first || active === node || !node.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else {
      if (active === last || !node.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  node.addEventListener('keydown', handleKeydown);

  return {
    destroy() {
      node.removeEventListener('keydown', handleKeydown);
      if (!hadTabindex) node.removeAttribute('tabindex');
      for (const el of inerted) el.inert = false;
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    }
  };
}
