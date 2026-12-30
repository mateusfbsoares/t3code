export type Point = { readonly x: number; readonly y: number };

const lastPoints = new WeakMap<Window, Point | null>();

/** Remembers where the mouse is in a window, for keys that act on what it points at. */
export function trackPointer(view: Window) {
  if (lastPoints.has(view)) return;
  lastPoints.set(view, null);
  view.addEventListener(
    "pointermove",
    (event) => lastPoints.set(view, { x: event.clientX, y: event.clientY }),
    { capture: true, passive: true },
  );
}

/** Null until the mouse first moves in the window. */
export const lastPointer = (view: Window): Point | null => lastPoints.get(view) ?? null;

/** How far a point is from a box; 0 inside it. */
export function distanceToRect({ x, y }: Point, rect: DOMRect) {
  return Math.hypot(
    Math.max(rect.left - x, 0, x - rect.right),
    Math.max(rect.top - y, 0, y - rect.bottom),
  );
}
