/**
 * Moves the focus to the first of these elements that exists, if the control that had it is gone. Waits for the next
 * frame, because a closing dialog keeps the page behind it from taking the focus.
 */
export function focusIfLost(...ids: string[]): void {
  requestAnimationFrame(() => {
    const { activeElement } = document;
    if (activeElement && activeElement !== document.body) return;
    const target = ids.map((id) => document.getElementById(id)).find(Boolean);
    (target ?? document.querySelector<HTMLElement>("[role=tab][aria-selected=true]"))?.focus();
  });
}
