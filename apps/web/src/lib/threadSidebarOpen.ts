import { isElementOfAnyWindow } from "./ownerWindow";

/**
 * Whether the thread list on the left shows in the window a key event happened in. A thread
 * pop-out has no thread list, so it never shows there.
 */
export function isThreadSidebarOpen(target: EventTarget | null = document.activeElement): boolean {
  const doc = isElementOfAnyWindow(target) ? target.ownerDocument : document;
  if (typeof doc?.querySelector !== "function") return false;
  const sidebar = doc.querySelector("[data-app-sidebar]")?.closest('[data-slot="sidebar"]');
  if (!sidebar) return false;
  // A narrow window shows the thread list as a sheet, open while it is mounted and shown.
  if (sidebar.getAttribute("data-mobile") === "true") return sidebar.hasAttribute("data-open");
  return sidebar.getAttribute("data-state") === "expanded";
}
