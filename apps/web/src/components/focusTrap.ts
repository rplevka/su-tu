/**
 * Focus trap helpers for modal sheets.
 * Kept free of DOM state so the wrap logic stays unit-testable.
 */

export const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

/** Collect keyboard-focusable elements inside a container, in DOM order. */
export function getTabbableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter(
    (element) =>
      !element.hasAttribute("hidden") &&
      element.getAttribute("aria-hidden") !== "true",
  );
}

/**
 * Next index while cycling focus. `current` is -1 when focus is on the panel
 * itself or outside the trap; forward then starts at 0 and shift starts at
 * the last element. Returns -1 when there is nothing to focus.
 */
export function nextTrapIndex(
  count: number,
  current: number,
  shiftKey: boolean,
): number {
  if (count <= 0) return -1;
  if (shiftKey) return current <= 0 ? count - 1 : current - 1;
  return current >= count - 1 ? 0 : current + 1;
}
