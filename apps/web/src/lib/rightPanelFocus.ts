import { isElementOfAnyWindow } from "./ownerWindow";

// Every right panel surface (side chat, files, diff, browser, pull request) renders in this shell.
const RIGHT_PANEL_SELECTOR =
  '[data-preview-panel-mode], [data-workspace-area="panel"], [data-side-chat-pane]';

/** Whether a key event's target, or the focused element, sits in the right panel. */
export function isRightPanelFocused(target: EventTarget | null = document.activeElement): boolean {
  return isElementOfAnyWindow(target) && target.closest(RIGHT_PANEL_SELECTOR) !== null;
}
