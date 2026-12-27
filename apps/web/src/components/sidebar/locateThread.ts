export const LOCATE_SIDEBAR_THREAD_EVENT = "t3code:locate-sidebar-thread";
export const RESTORE_SIDEBAR_VISIBILITY_EVENT = "t3code:restore-sidebar-visibility";

let sidebarOpenedByLocate = false;

let locateWhenOpened: string | null = null;

/** Locates the thread with this key in the sidebar as soon as it is the open one. */
export function locateSidebarThreadWhenOpened(key: string): void {
  locateWhenOpened = key;
}

export function consumeLocateWhenOpened(key: string | null): boolean {
  if (key === null || key !== locateWhenOpened) return false;
  locateWhenOpened = null;
  return true;
}

export function markSidebarOpenedByLocate(opened: boolean): void {
  sidebarOpenedByLocate = opened;
}

export function consumeSidebarOpenedByLocate(): boolean {
  const opened = sidebarOpenedByLocate;
  sidebarOpenedByLocate = false;
  return opened;
}

export type LocateSidebarThreadResult = "scrolled" | "visible" | false;

export function clearSidebarThreadHighlight(content: HTMLElement): void {
  for (const row of content.querySelectorAll("[data-sidebar-row]")) {
    for (const animation of row.getAnimations()) {
      if (animation.id === "sidebar-thread-location") animation.cancel();
    }
  }
}

export function locateSidebarThread(
  content: HTMLElement,
  rowKeys: readonly [string, ...string[]],
): LocateSidebarThreadResult {
  const findRow = (key: string) =>
    content.querySelector<HTMLElement>(`[data-sidebar-row="${CSS.escape(key)}"]`);
  const row = findRow(rowKeys[0]);
  const viewport = content.closest<HTMLElement>("[data-slot=scroll-area-viewport]");
  if (!row || !viewport?.clientHeight) return false;

  const bounds = row.getBoundingClientRect();
  const visible = viewport.getBoundingClientRect();
  const margin = 8;
  const delta =
    bounds.top < visible.top
      ? bounds.top - visible.top - margin
      : bounds.bottom > visible.bottom
        ? bounds.bottom - visible.bottom + margin
        : 0;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (delta !== 0) {
    // Move only the sidebar, and avoid animating long trips through the list.
    viewport.scrollBy({
      top: delta,
      behavior: reducedMotion || Math.abs(delta) > viewport.clientHeight / 2 ? "instant" : "smooth",
    });
  }

  for (const [index, key] of rowKeys.entries()) {
    const target = index === 0 ? row : findRow(key);
    if (!target) continue;
    for (const animation of target.getAnimations()) {
      if (animation.id === "sidebar-thread-location") animation.cancel();
    }
    const color = `color-mix(in srgb, var(--ring) ${index === 0 ? 65 : 35}%, transparent)`;
    const ring = `inset 0 0 0 2px ${color}`;
    const animation = target.animate(
      reducedMotion
        ? [{ boxShadow: ring }, { boxShadow: ring }]
        : [
            { boxShadow: ring },
            { boxShadow: ring, offset: 0.65 },
            { boxShadow: "inset 0 0 0 2px transparent" },
          ],
      { duration: 1500, easing: "ease-out" },
    );
    animation.id = "sidebar-thread-location";
  }
  return delta !== 0 ? "scrolled" : "visible";
}
