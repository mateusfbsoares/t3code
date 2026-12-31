import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { findAssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import { useHoverModal } from "~/lib/hoverModals";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentThreadDetails } from "../../state/threads";
import { textDirection } from "~/textDirection";
import { composerFloatingLayerProps } from "./composerEventScope";

const HOVER_HIGHLIGHT_NAME = "t3-assistant-citation-hover";
/** Scopes the hover ::highlight rule in index.css to the window that paints it. */
const HOVER_HIGHLIGHT_MARKER = "data-citation-hover-highlights";

type OffscreenPreview = {
  kind: "edge";
  direction: "above" | "below";
  left: number;
  width: number;
  top: number;
  bottom: number;
  maxHeight: number;
};

/** The comment shown beside a source that is on screen, below it or above it when there is no room. */
type InlinePreview = {
  kind: "inline";
  placement: "below" | "above";
  left: number;
  maxWidth: number;
  /** Viewport y of the passage's bottom edge (below) or top edge (above). */
  edge: number;
  maxHeight: number;
};

type HoverPreview = OffscreenPreview | InlinePreview;

const INLINE_GAP = 6;
/** Room below its passage that a comment bubble takes before it considers going above. */
const INLINE_ROOM = 140;
const INLINE_MAX_WIDTH = 520;
/** A longer comment scrolls inside its box, which stops this far short of the chat's edge. */
const EDGE_MARGIN = 8;
const MIN_HEIGHT = 80;
/** Slack around the link, the box and the way between them. */
const HOVER_SLACK = 4;

function findThreadViewport(document: Document, citation: AssistantCitation) {
  const key = scopedThreadKey(scopeThreadRef(citation.environmentId, citation.threadId));
  return [...document.querySelectorAll<HTMLElement>("[data-assistant-citation-viewport]")].find(
    (viewport) => viewport.dataset.threadFindKey === key,
  );
}

/** The timeline virtualizes rows, so an unrendered source is placed by its order in the thread. */
function unrenderedDirection(viewport: HTMLElement, bounds: DOMRect, citation: AssistantCitation) {
  const items = appAtomRegistry.get(
    environmentThreadDetails.quietVisibleTurnItemsAtom(
      scopeThreadRef(citation.environmentId, citation.threadId),
    ),
  );
  const order = (id: string | undefined) => items.findIndex(({ item }) => item.id === id);
  const target = order(citation.messageId);
  if (target < 0) return null;
  for (const row of viewport.querySelectorAll<HTMLElement>("[data-message-id]")) {
    const rect = row.getBoundingClientRect();
    if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) continue;
    const shown = order(row.dataset.messageId);
    if (shown >= 0) return target < shown ? "above" : "below";
  }
  return null;
}

/**
 * While a composer citation is hovered, highlights its source in the timeline, or reports
 * which edge of the timeline it lies beyond so a preview can stand in for it there.
 */
function observeCitationHover(
  trigger: HTMLElement,
  citation: AssistantCitation,
  onPreview: (preview: HoverPreview | null) => void,
) {
  const { ownerDocument: document } = trigger;
  const view = document.defaultView ?? window;
  // The composer floats over the timeline's bottom, hiding the rows behind it.
  const composer = trigger.closest<HTMLElement>('[data-chat-composer-stack="true"]');
  // A thread pop-out has its own highlight registry.
  const registry = view.CSS?.highlights;
  let highlight: Highlight | null = null;
  let viewport: HTMLElement | undefined;
  let frame: number | null = null;
  const clearHighlight = () => {
    if (highlight && registry?.get(HOVER_HIGHLIGHT_NAME) === highlight) {
      registry.delete(HOVER_HIGHLIGHT_NAME);
      document.body.removeAttribute(HOVER_HIGHLIGHT_MARKER);
    }
    highlight = null;
  };
  const update = () => {
    frame = null;
    const anchor = findAssistantCitationSourceAnchor(document, citation);
    const range = anchor?.range;
    const textRange = range && "getClientRects" in range ? range : undefined;
    const nextViewport = anchor?.viewport ?? findThreadViewport(document, citation);
    if (nextViewport !== viewport) {
      viewport?.removeEventListener("scroll", schedule, { capture: true });
      nextViewport?.addEventListener("scroll", schedule, { capture: true, passive: true });
      viewport = nextViewport;
    }
    clearHighlight();
    if (!viewport) {
      onPreview(null);
      return;
    }
    const viewportRect = viewport.getBoundingClientRect();
    const composerTop = composer?.getBoundingClientRect().top ?? Infinity;
    const bounds = new DOMRect(
      viewportRect.left,
      viewportRect.top,
      viewportRect.width,
      Math.max(0, Math.min(viewportRect.bottom, composerTop) - viewportRect.top),
    );
    const lane = viewport.querySelector<HTMLElement>("[data-timeline-root]");
    const laneRect = lane?.getBoundingClientRect() ?? bounds;
    let direction: OffscreenPreview["direction"] | null;
    let passage: DOMRect | null = null;
    if (anchor) {
      if (textRange && view.Highlight && registry) {
        highlight = new view.Highlight(textRange);
        registry.set(HOVER_HIGHLIGHT_NAME, highlight);
        document.body.setAttribute(HOVER_HIGHLIGHT_MARKER, "");
      }
      const rect = anchor.range.getBoundingClientRect();
      direction = rect.bottom <= bounds.top ? "above" : rect.top >= bounds.bottom ? "below" : null;
      passage = rect;
    } else {
      direction = unrenderedDirection(viewport, bounds, citation);
    }
    const laneLeft = Math.max(laneRect.left, bounds.left);
    const laneRight = Math.min(laneRect.right, bounds.right);
    if (!direction) {
      if (!passage || !citation.comment) {
        onPreview(null);
        return;
      }
      // Starts under the passage's first line, kept inside the lane.
      const firstLine = textRange?.getClientRects()[0] ?? passage;
      const maxWidth = Math.min(INLINE_MAX_WIDTH, laneRight - laneLeft - 16);
      const left = Math.max(laneLeft + 8, Math.min(firstLine.left, laneRight - 8 - maxWidth));
      const roomBelow = bounds.bottom - passage.bottom;
      const below = roomBelow >= INLINE_ROOM || roomBelow >= passage.top - bounds.top;
      onPreview({
        kind: "inline",
        placement: below ? "below" : "above",
        left,
        maxWidth,
        edge: below ? passage.bottom : passage.top,
        maxHeight: Math.max(
          MIN_HEIGHT,
          (below ? roomBelow : passage.top - bounds.top) - INLINE_GAP - EDGE_MARGIN,
        ),
      });
      return;
    }
    const left = laneLeft;
    onPreview({
      kind: "edge",
      direction,
      left,
      width: laneRight - left,
      top: bounds.top,
      bottom: view.innerHeight - bounds.bottom,
      maxHeight: Math.max(MIN_HEIGHT, bounds.height - 2 * EDGE_MARGIN),
    });
  };
  function schedule() {
    if (frame === null) frame = view.requestAnimationFrame(update);
  }
  view.addEventListener("resize", schedule);
  update();
  return () => {
    if (frame !== null) view.cancelAnimationFrame(frame);
    view.removeEventListener("resize", schedule);
    viewport?.removeEventListener("scroll", schedule, { capture: true });
    clearHighlight();
  };
}

type Point = readonly [number, number];

const corners = ({ left, top, right, bottom }: DOMRect): Point[] => [
  [left - HOVER_SLACK, top - HOVER_SLACK],
  [right + HOVER_SLACK, top - HOVER_SLACK],
  [right + HOVER_SLACK, bottom + HOVER_SLACK],
  [left - HOVER_SLACK, bottom + HOVER_SLACK],
];

const cross = (o: Point, a: Point, b: Point) =>
  (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Whether the point is within the convex hull of the rectangles: on one, or on the way across. */
function withinHull(point: Point, rects: DOMRect[]) {
  const points = rects.flatMap(corners).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const chain = (ordered: Point[]) => {
    const hull: Point[] = [];
    for (const next of ordered) {
      while (hull.length > 1 && cross(hull.at(-2)!, hull.at(-1)!, next) <= 0) hull.pop();
      hull.push(next);
    }
    return hull.slice(0, -1);
  };
  const hull = [...chain(points), ...chain(points.toReversed())];
  return hull.every((from, index) => cross(from, hull[(index + 1) % hull.length]!, point) >= 0);
}

const flat = (text: string) => text.replace(/\s+/g, " ");

function CommentLabel({ comment }: { comment: string }) {
  const gt = useGT();
  return (
    <span data-citation-hover-comment-block className="flex items-baseline gap-1.5" dir="ltr">
      <span className="shrink-0 text-2xs leading-5 font-semibold tracking-wide text-primary uppercase">
        {gt`You:`}
      </span>
      <span
        data-citation-hover-comment
        className="min-w-0 wrap-anywhere whitespace-pre-wrap text-foreground"
        dir={textDirection(comment)}
      >
        {comment}
      </span>
    </span>
  );
}

/**
 * Highlights a hovered composer citation's source and shows your comment beside it, or
 * previews the quote and comment at the timeline's edge when the source is out of view.
 */
export function AssistantCitationHoverPreview({
  trigger,
  citation,
  onLeave,
}: {
  /** The hovered citation link, or null when nothing is hovered. */
  trigger: HTMLElement | null;
  citation: AssistantCitation;
  /** The pointer left the link, the preview and the way between them. */
  onLeave: () => void;
}) {
  const [box, setBox] = useState<HTMLElement | null>(null);
  const [preview, setPreview] = useState<HoverPreview | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- paints a CSS highlight on the timeline DOM and tracks its scroll while the citation is hovered
  useEffect(() => {
    if (!trigger) return;
    const stop = observeCitationHover(trigger, citation, setPreview);
    return () => {
      stop();
      setPreview(null);
    };
  }, [citation, trigger]);
  useEffect(() => {
    if (!trigger) return;
    const { ownerDocument } = trigger;
    const move = (event: PointerEvent) => {
      const rects = [trigger, box].flatMap((element) =>
        element?.isConnected ? [element.getBoundingClientRect()] : [],
      );
      if (!withinHull([event.clientX, event.clientY], rects)) onLeave();
    };
    ownerDocument.addEventListener("pointermove", move, true);
    ownerDocument.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      ownerDocument.removeEventListener("pointermove", move, true);
      ownerDocument.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, [box, onLeave, trigger]);
  useHoverModal(trigger !== null && preview !== null, onLeave);
  if (!trigger || !preview) return null;
  if (preview.kind === "inline") {
    const { innerHeight } = trigger.ownerDocument.defaultView ?? window;
    return createPortal(
      <div
        {...composerFloatingLayerProps}
        ref={setBox}
        aria-hidden="true"
        data-citation-hover-preview="inline"
        className="fixed z-50 overflow-y-auto overscroll-contain rounded-xl border bg-popover px-3 py-2 text-sm shadow-lg"
        style={{
          left: preview.left,
          maxWidth: preview.maxWidth,
          maxHeight: preview.maxHeight,
          ...(preview.placement === "below"
            ? { top: preview.edge + INLINE_GAP }
            : { bottom: innerHeight - preview.edge + INLINE_GAP }),
        }}
      >
        <CommentLabel comment={citation.comment ?? ""} />
      </div>,
      trigger.ownerDocument.body,
    );
  }
  const Arrow = preview.direction === "above" ? ArrowUpIcon : ArrowDownIcon;
  return createPortal(
    <div
      aria-hidden="true"
      data-citation-hover-preview={preview.direction}
      className="pointer-events-none fixed z-50 px-4"
      style={{
        left: preview.left,
        width: preview.width,
        ...(preview.direction === "above"
          ? { top: preview.top + 8 }
          : { bottom: preview.bottom + 8 }),
      }}
    >
      <div
        {...composerFloatingLayerProps}
        ref={setBox}
        className="pointer-events-auto mx-auto flex max-w-3xl items-start gap-2 overflow-y-auto overscroll-contain rounded-xl border bg-popover px-3 py-2 text-sm shadow-lg"
        style={{ maxHeight: preview.maxHeight }}
      >
        <Arrow className="mt-0.5 size-4 shrink-0 text-foreground/70" />
        <span className="min-w-0">
          <span className="line-clamp-3 text-foreground" dir={textDirection(citation.text)}>
            <mark className="rounded-sm bg-primary/25 px-0.5 text-foreground">
              {flat(citation.text)}
            </mark>
          </span>
          {citation.comment ? (
            <span className="mt-2 block border-t pt-1.5">
              <CommentLabel comment={citation.comment} />
            </span>
          ) : null}
        </span>
      </div>
    </div>,
    trigger.ownerDocument.body,
  );
}
