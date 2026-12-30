import { findThreadSearchOccurrences } from "@t3tools/shared/threadSearch";

import {
  collectFindRuns,
  findRunRange,
  type FindRun,
} from "~/components/chat/threadFindHighlights";

export const RENDERED_REVEAL_HIGHLIGHT = "t3-file-reference";
export const RENDERED_REVEAL_ATTRIBUTE = "data-file-reference-highlights";

// Long lines match by their start (or end), so a wrapped paragraph's line still finds itself.
const NEEDLE_MAX_CHARS = 80;

export interface RenderedLineTarget {
  /** Source lines of the file, already split. */
  readonly lines: readonly string[];
  /** 0-based index of the first and last referenced line within `lines`. */
  readonly start: number;
  readonly end: number;
}

/** What a source line probably shows once rendered, most faithful guess first. */
export function renderedLineNeedles(line: string, render: (markdown: string) => string): string[] {
  const rendered = render(line)
    .split("\0")
    .map((block) => block.trim())
    .filter(Boolean)
    .join(" ");
  const stripped = line
    .replace(/^\s*>\s?/, "")
    .replace(/^\s*#{1,6}\s+/, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~|]/g, " ")
    .trim();
  const cell = line
    .split("|")
    .map((part) => part.trim())
    .reduce((longest, part) => (part.length > longest.length ? part : longest), "");
  return [...new Set([rendered, line.trim(), stripped, cell])].filter(
    (needle) => /[\p{L}\p{N}]/u.test(needle) && needle.length >= 2,
  );
}

interface Occurrence {
  readonly run: FindRun;
  readonly offset: number;
  readonly length: number;
  /** Position in the row's text, with one separator between runs. */
  readonly global: number;
}

function occurrences(runs: readonly FindRun[], needle: string): Occurrence[] {
  const found: Occurrence[] = [];
  let base = 0;
  for (const run of runs) {
    const lengths: number[] = [];
    const offsets = findThreadSearchOccurrences(run.text, needle, lengths);
    offsets.forEach((offset, index) =>
      found.push({ run, offset, length: lengths[index]!, global: base + offset }),
    );
    base += run.text.length + 1;
  }
  return found;
}

function nearest(
  runs: readonly FindRun[],
  needles: readonly string[],
  expected: number,
  from: number,
  edge: "start" | "end",
): Occurrence | null {
  for (const full of needles) {
    const needle =
      full.length <= NEEDLE_MAX_CHARS
        ? full
        : edge === "start"
          ? full.slice(0, NEEDLE_MAX_CHARS)
          : full.slice(-NEEDLE_MAX_CHARS);
    let best: Occurrence | null = null;
    for (const occurrence of occurrences(runs, needle.trim())) {
      if (occurrence.global < from) continue;
      if (
        best === null ||
        Math.abs(occurrence.global - expected) < Math.abs(best.global - expected)
      ) {
        best = occurrence;
      }
    }
    if (best) return best;
  }
  return null;
}

/** The first line at or after `from` (or before, going back) that shows any text. */
function textLine(
  target: RenderedLineTarget,
  from: number,
  step: 1 | -1,
  render: (markdown: string) => string,
): { index: number; needles: string[] } | null {
  for (
    let index = from;
    index >= 0 && index < target.lines.length && Math.abs(index - from) <= 20;
    index += step
  ) {
    const needles = renderedLineNeedles(target.lines[index]!, render);
    if (needles.length > 0) return { index, needles };
  }
  return null;
}

/**
 * Which of the rendered `rows` shows the target's first line, and where that row's text starts.
 * The parser keeps no source positions, so the line is found by the text it renders to, nearest
 * to where the lines before it end.
 */
export function locateRenderedLine(
  rows: readonly string[],
  target: RenderedLineTarget,
  render: (markdown: string) => string,
): { readonly row: number; readonly rowStart: number } | null {
  if (target.start >= target.lines.length) return null;
  const first = textLine(target, target.start, 1, render);
  if (!first) return null;
  const runs = rows.map((text) => ({ text }) as FindRun);
  const expected = render(target.lines.slice(0, first.index).join("\n")).length;
  const found = nearest(runs, first.needles, expected, 0, "start");
  return found && { row: runs.indexOf(found.run), rowStart: found.global - found.offset };
}

/**
 * A range over the rendered text of the target's lines inside `row`, or null if not found.
 * `rowStart` is where the row's text starts in the file's rendered text.
 */
export function findRenderedLines(
  row: Element,
  target: RenderedLineTarget,
  rowStart: number,
  render: (markdown: string) => string,
): Range | null {
  const runs = collectFindRuns(row, true);
  if (runs.length === 0) return null;
  const first = textLine(target, target.start, 1, render);
  if (!first) return null;
  const expectedAt = (index: number) =>
    render(target.lines.slice(0, index).join("\n")).length - rowStart;
  const start = nearest(runs, first.needles, expectedAt(first.index), 0, "start");
  if (!start) return null;
  const startRange = findRunRange(start.run, start.offset, start.length);
  if (!startRange) return null;
  const last = target.end > first.index ? textLine(target, target.end, -1, render) : null;
  const end =
    last && last.index > first.index
      ? nearest(runs, last.needles, expectedAt(last.index), start.global, "end")
      : null;
  const endRange = end ? findRunRange(end.run, end.offset, end.length) : null;
  const range = new Range();
  range.setStart(startRange.startContainer, startRange.startOffset);
  const close = endRange ?? startRange;
  range.setEnd(close.endContainer, close.endOffset);
  // A one-line reference to a wrapped paragraph line shows the whole line, not just its start.
  if (!endRange && first.needles[0] && first.needles[0].length > NEEDLE_MAX_CHARS) {
    const tail = nearest(runs, first.needles, start.global, start.global, "end");
    const tailRange = tail ? findRunRange(tail.run, tail.offset, tail.length) : null;
    if (tailRange) range.setEnd(tailRange.endContainer, tailRange.endOffset);
  }
  return range;
}

function scrollerOf(element: Element | null, surface: Element): HTMLElement | null {
  for (; element && element !== surface.parentElement; element = element.parentElement) {
    const { overflowY } = getComputedStyle(element);
    if (/auto|scroll/.test(overflowY) && element.scrollHeight > element.clientHeight) {
      return element as HTMLElement;
    }
  }
  return null;
}

/** Puts the range a third of the way down its scroller; returns how far it had to move. */
export function scrollRangeToThird(range: Range, surface: Element): number {
  const scroller = scrollerOf(range.startContainer.parentElement, surface);
  if (!scroller) return 0;
  const rect = range.getBoundingClientRect();
  const box = scroller.getBoundingClientRect();
  const delta = rect.top - box.top - box.height / 3;
  scroller.scrollTop += delta;
  return delta;
}

/** Paints `range` with the reference tint until the returned function clears it. */
export function paintRenderedReveal(range: Range, surface: HTMLElement): () => void {
  const view = surface.ownerDocument.defaultView;
  const highlights = view?.CSS.highlights;
  if (!highlights || !view.Highlight) return () => {};
  const highlight = new view.Highlight(range);
  highlights.set(RENDERED_REVEAL_HIGHLIGHT, highlight);
  surface.setAttribute(RENDERED_REVEAL_ATTRIBUTE, "");
  return () => {
    if (highlights.get(RENDERED_REVEAL_HIGHLIGHT) === highlight) {
      highlights.delete(RENDERED_REVEAL_HIGHLIGHT);
    }
    surface.removeAttribute(RENDERED_REVEAL_ATTRIBUTE);
  };
}

const REVEAL_HOLD_FRAMES = 60;

/**
 * Rows above the range settle their real heights, and the row itself can re-render, for a while
 * after mounting. Keep the lines a third of the way down and painted until the user takes over.
 */
export function holdRevealedRange(
  first: Range,
  surface: HTMLElement,
  locate: () => Range | null,
  paint: (range: Range) => void,
): () => void {
  let range: Range | null = first;
  let frames = REVEAL_HOLD_FRAMES;
  let scrolls = true;
  const view = surface.ownerDocument.defaultView ?? window;
  const stopScrolling = () => {
    scrolls = false;
  };
  const stop = () => {
    frames = 0;
    stopScrolling();
    surface.removeEventListener("wheel", stopScrolling);
    surface.removeEventListener("pointerdown", stop, true);
    view.removeEventListener("keydown", stopScrolling, true);
  };
  surface.addEventListener("wheel", stopScrolling, { passive: true });
  surface.addEventListener("pointerdown", stop, { passive: true, capture: true });
  view.addEventListener("keydown", stopScrolling, true);
  const hold = () => {
    if (frames-- <= 0 || !surface.isConnected) {
      stop();
      return;
    }
    if (!range || range.collapsed || !range.startContainer.isConnected) {
      range = locate();
      if (range) paint(range);
    }
    if (range && scrolls) scrollRangeToThird(range, surface);
    requestAnimationFrame(hold);
  };
  hold();
  return stop;
}

/** Text without whitespace, soft hyphens or block separators, which selections and views vary in. */
export function compactText(text: string): string {
  return text.replace(/[\s\0\u00ad\u200b]+/gu, "");
}

const MIN_PARTIAL_QUOTE_CHARS = 12;

/**
 * The mounted text under `container` that shows `quote`, ignoring whitespace. `from` skips what
 * comes before that element. `partial` accepts the quote's beginning when the rest is not mounted.
 */
export function findQuotedText(
  container: Element,
  quote: string,
  options: { readonly from?: Element | undefined; readonly partial?: boolean } = {},
): Range | null {
  const needle = compactText(quote);
  if (!needle) return null;
  const nodes: { node: Text; start: number }[] = [];
  let text = "";
  let base = options.from ? -1 : 0;
  const walker = container.ownerDocument.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest("script, style, [aria-hidden=true]")) continue;
    if (base < 0 && options.from?.contains(node)) base = text.length;
    const compact = compactText((node as Text).data);
    if (!compact) continue;
    nodes.push({ node: node as Text, start: text.length });
    text += compact;
  }
  if (base < 0) return null;
  let length = needle.length;
  let found = text.indexOf(needle, base);
  while (found < 0 && options.partial && length / 2 >= MIN_PARTIAL_QUOTE_CHARS) {
    length = Math.floor(length / 2);
    found = text.indexOf(needle.slice(0, length), base);
  }
  if (found < 0) return null;
  const pointAt = (position: number) => {
    const entry = nodes.findLast(({ start }) => start <= position)!;
    let left = position - entry.start;
    for (let offset = 0; offset < entry.node.data.length; offset++) {
      if (compactText(entry.node.data[offset]!) && left-- === 0)
        return { node: entry.node, offset };
    }
    return { node: entry.node, offset: entry.node.data.length };
  };
  const start = pointAt(found);
  const end = pointAt(found + length - 1);
  const range = container.ownerDocument.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, Math.min(end.node.data.length, end.offset + 1));
  return range;
}

const QUOTE_PARTIAL_AFTER_MS = 1_500;
const QUOTE_GIVE_UP_MS = 15_000;

/**
 * Finds a quote in a preview that renders in its own time, such as a PDF's text layer, and keeps
 * it painted through re-renders until a click in the preview. Returns how to stop early.
 */
export function followQuotedText(
  container: HTMLElement,
  quote: { readonly text: string; readonly page?: number | undefined },
  onDone: () => void,
): () => void {
  const view = container.ownerDocument.defaultView ?? window;
  let range: Range | null = null;
  let clearPaint: (() => void) | null = null;
  let frameId = 0;
  let partial = false;
  let stopHold: (() => void) | null = null;
  const locate = () => {
    const from =
      quote.page === undefined
        ? undefined
        : (container.querySelector(`[data-pdf-page="${quote.page}"]`) ?? null);
    return from === null ? null : findQuotedText(container, quote.text, { from, partial });
  };
  const paint = (next: Range) => {
    range = next;
    clearPaint?.();
    clearPaint = paintRenderedReveal(next, container);
  };
  const update = () => {
    frameId = 0;
    if (range && !range.collapsed && range.startContainer.isConnected) return;
    const first = range === null;
    const next = locate();
    if (!next) return;
    paint(next);
    if (!first) return;
    stopHold = holdRevealedRange(next, container, locate, paint);
    onDone();
  };
  const schedule = () => {
    if (frameId === 0) frameId = view.requestAnimationFrame(update);
  };
  const observer = new MutationObserver(schedule);
  const allowPartial = view.setTimeout(() => {
    partial = true;
    schedule();
  }, QUOTE_PARTIAL_AFTER_MS);
  const giveUp = view.setTimeout(() => {
    if (range) return;
    stop();
    onDone();
  }, QUOTE_GIVE_UP_MS);
  const stop = () => {
    stopHold?.();
    observer.disconnect();
    view.cancelAnimationFrame(frameId);
    view.clearTimeout(allowPartial);
    view.clearTimeout(giveUp);
    container.removeEventListener("pointerdown", stop, true);
    clearPaint?.();
    clearPaint = null;
  };
  container.addEventListener("pointerdown", stop, true);
  observer.observe(container, { childList: true, characterData: true, subtree: true });
  schedule();
  return stop;
}

/** The 1-based line of the table row a quote starts in: the one holding most of its cells. */
export function tableQuoteLine(contents: string, quote: string): number | null {
  const cells = quote
    .split(/[\t\n]/)
    .map((cell) => cell.trim())
    .filter(Boolean);
  const first = cells[0];
  if (first === undefined) return null;
  let best = 0;
  let bestLine: number | null = null;
  for (const [index, line] of contents.split(/\r\n|\r|\n/).entries()) {
    if (!line.includes(first)) continue;
    const score = cells.filter((cell) => line.includes(cell)).length;
    if (score > best) {
      best = score;
      bestLine = index + 1;
    }
  }
  return bestLine;
}
