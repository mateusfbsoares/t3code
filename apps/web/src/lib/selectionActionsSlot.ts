const SLOT_SELECTOR = "[data-selection-actions-slot]";

/**
 * The place beside a thread's title where its chat shows the selection actions: in the chat's own
 * header, or in the header of the side chat pane around it. Null where no header has one.
 */
export function findSelectionActionsSlot(viewport: HTMLElement): HTMLElement | null {
  for (let element = viewport.parentElement; element; element = element.parentElement) {
    const slot = element.querySelector<HTMLElement>(SLOT_SELECTOR);
    if (slot) return slot;
  }
  return null;
}

export const isInSelectionActionsSlot = (element: Element) =>
  element.closest(SLOT_SELECTOR) !== null;
