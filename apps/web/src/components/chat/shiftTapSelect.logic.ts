import { MARKDOWN_CHROME_SELECTOR } from "@t3tools/shared/markdownClipboard";

export interface RectLike {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Distance from a point to the nearest point on a rectangle (0 if inside). */
export function distanceToRect(point: Point, rect: RectLike): number {
  const dx = Math.max(rect.left - point.x, 0, point.x - rect.right);
  const dy = Math.max(rect.top - point.y, 0, point.y - rect.bottom);
  return Math.hypot(dx, dy);
}

/** True when a point lies within a rectangle. */
export function pointInRect(point: Point, rect: RectLike): boolean {
  return (
    point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom
  );
}

/** True when two rectangles overlap at all. */
export function rectsIntersect(a: RectLike, b: RectLike): boolean {
  return a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
}

/** Picks the candidate closest to `point` (vertical distance first, then horizontal, then smaller area). */
export function pickClosestCandidate<T>(
  candidates: ReadonlyArray<{ readonly item: T; readonly rect: RectLike }>,
  point: Point,
): T | null {
  let best: {
    readonly item: T;
    readonly dy: number;
    readonly dx: number;
    readonly area: number;
  } | null = null;
  for (const { item, rect } of candidates) {
    if (rect.width <= 0 || rect.height <= 0) continue;
    const dy = Math.max(rect.top - point.y, 0, point.y - rect.bottom);
    const dx = Math.max(rect.left - point.x, 0, point.x - rect.right);
    const area = rect.width * rect.height;
    const better =
      best === null ||
      dy < best.dy - 0.5 ||
      (Math.abs(dy - best.dy) <= 0.5 &&
        (dx < best.dx - 0.5 || (Math.abs(dx - best.dx) <= 0.5 && area < best.area)));
    if (better) {
      best = { item, dy, dx, area };
    }
  }
  return best?.item ?? null;
}

const EXCLUDED_ANCESTOR_SELECTOR = `button, input, textarea, select, [role="button"], [contenteditable="true"], [data-run-usage], ${MARKDOWN_CHROME_SELECTOR}, [hidden], [aria-hidden="true"], svg`;
const MESSAGE_CONTAINER_SELECTOR =
  '[data-assistant-citation-source], [data-message-role="user"] [data-thread-find-text]';
const BLOCK_SELECTOR = "li, p, h1, h2, h3, h4, h5, h6, tr, blockquote, pre, .line";

/**
 * Builds a DOM Range covering the selectable text of a block element.
 * For a list item with nested lists, stops before the first nested `ul`/`ol` so only that bullet
 * point is selected.
 */
export function buildBlockRange(doc: Document, element: HTMLElement): Range | null {
  const range = doc.createRange();
  if (element.tagName === "LI") {
    const nestedList = Array.from(element.children).find(
      (child) => child.tagName === "UL" || child.tagName === "OL",
    );
    if (nestedList) {
      range.setStart(element, 0);
      range.setEndBefore(nestedList);
      return range.toString().trim().length > 0 ? range : null;
    }
  }
  range.selectNodeContents(element);
  return range.toString().trim().length > 0 ? range : null;
}

/** Finds the closest selectable line, paragraph, or bullet point to `point` inside `viewport`. */
export function findClosestBlockRange(viewport: HTMLElement, point: Point): Range | null {
  const doc = viewport.ownerDocument;
  const viewportRect = viewport.getBoundingClientRect();
  if (!pointInRect(point, viewportRect)) return null;

  // Don't select behind a modal, popover, or sidebar covering the pointer.
  const hit = doc.elementFromPoint(point.x, point.y);
  if (hit !== null && !viewport.contains(hit)) return null;

  const containers = viewport.querySelectorAll<HTMLElement>(MESSAGE_CONTAINER_SELECTOR);
  const candidates: Array<{ readonly item: Range; readonly rect: RectLike }> = [];

  for (const container of containers) {
    const containerRect = container.getBoundingClientRect();
    if (!rectsIntersect(containerRect, viewportRect)) continue;

    const blocks = Array.from(container.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)).filter(
      (el) => {
        if (el.closest(EXCLUDED_ANCESTOR_SELECTOR) !== null) return false;
        // Prefer individual paragraphs inside blockquotes or loose list items.
        if (el.tagName === "BLOCKQUOTE" && el.querySelector("p, li") !== null) return false;
        if (el.tagName === "LI" && el.querySelector(":scope > p") !== null) return false;
        // Prefer individual code lines when syntax highlighting renders `.line` spans.
        if (el.tagName === "PRE" && el.querySelector(".line") !== null) return false;
        return true;
      },
    );

    const targets = blocks.length > 0 ? blocks : [container];
    for (const el of targets) {
      const range = buildBlockRange(doc, el);
      if (!range) continue;
      const rect = range.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (!rectsIntersect(rect, viewportRect)) continue;
      candidates.push({ item: range, rect });
    }
  }

  return pickClosestCandidate(candidates, point);
}

/** True when an input or textarea itself has a non-collapsed text selection. */
export function hasEditableInputSelection(doc: Document): boolean {
  const active = doc.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
    return (
      active.selectionStart !== null &&
      active.selectionEnd !== null &&
      active.selectionStart !== active.selectionEnd
    );
  }
  return false;
}
