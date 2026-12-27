import {
  HighlighterIcon,
  MessageSquareTextIcon,
  StickyNoteIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import {
  type Ref,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";

import { useStableCallback } from "~/hooks/useStableCallback";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import { registerCommands } from "~/shortcuts/dispatcher";

import { Button } from "../ui/button";
import { BackgroundThreadContext, HiddenThreadContext } from "./backgroundThread";
import { isSideChatShortcutTarget } from "./useChatShortcuts";
import { placeNoteTab, type NoteTabPlacement } from "./noteTabPlacement";
import {
  addThreadHighlight,
  addThreadNote,
  captureSelectionHighlightAnchor,
  findMessageContainer,
  getThreadAnnotations,
  isPointInsideRange,
  removeThreadAnnotation,
  resolveHighlightRange,
  subscribeThreadAnnotations,
  type HighlightRangeTracker,
  type ResolvedHighlight,
  type ThreadHighlightAnnotation,
  trackHighlightRanges,
  updateThreadAnnotationComment,
} from "~/lib/threadHighlights";

interface ThreadHighlightsLayerProps {
  viewport: HTMLElement | null;
  threadRef: { environmentId: string; threadId: string } | null;
  /** Brings a message the virtualized timeline has not rendered into view. */
  onRevealMessage?: (messageId: string) => void;
}

interface HighlightGeometry {
  highlight: ThreadHighlightAnnotation;
  range: Range;
  anchorTop: number;
  anchorRight: number;
  anchorLeft: number;
  anchorBottom: number;
  inView: boolean;
}

type HighlightRanges = { normal: Range[]; active: Range[] };
const documentLayers = new WeakMap<Document, Map<symbol, HighlightRanges>>();

function updateDocumentHighlights(doc: Document, layer: symbol, ranges: HighlightRanges | null) {
  const owner = doc.defaultView as (Window & typeof globalThis) | null;
  const registry = owner?.CSS?.highlights;
  if (!registry || !owner?.Highlight) return;
  let layers = documentLayers.get(doc);
  if (!layers) {
    if (!ranges) return;
    layers = new Map();
    documentLayers.set(doc, layers);
  }
  if (ranges) layers.set(layer, ranges);
  else if (!layers.delete(layer)) return;
  const paint = (name: string, kind: keyof HighlightRanges) => {
    const combined = new owner.Highlight();
    for (const ranges of layers.values()) {
      for (const range of ranges[kind]) combined.add(range);
    }
    if (combined.size > 0) registry.set(name, combined);
    else registry.delete(name);
  };
  paint("t3-thread-highlight", "normal");
  paint("t3-thread-highlight-active", "active");
}

const NO_RESOLVED_HIGHLIGHTS: readonly ResolvedHighlight[] = [];
const NOTE_SURFACES = "[data-thread-details-card], [data-chat-composer-stack]";

interface MarginCardLayout {
  geometry: HighlightGeometry;
  cardTop: number;
}

const MARGIN_MIN_WIDTH = 210;
const MARGIN_CARD_WIDTH = 216;
const MARGIN_CARD_GAP = 10;
const ESTIMATED_CARD_HEIGHT = 76;
const HIGHLIGHT_TAP_MAX_MS = 900;
const HIGHLIGHT_TAP_MAX_MOVE_PX = 8;

interface CaretPoint {
  node: Node;
  offset: number;
}

function caretPointFromCoordinates(doc: Document, x: number, y: number): CaretPoint | null {
  const docWithCaret = doc as Document & {
    caretPositionFromPoint?: (
      cx: number,
      cy: number,
    ) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (cx: number, cy: number) => Range | null;
  };
  if (typeof docWithCaret.caretPositionFromPoint === "function") {
    const pos = docWithCaret.caretPositionFromPoint(x, y);
    if (pos?.offsetNode) return { node: pos.offsetNode, offset: pos.offset };
  }
  if (typeof docWithCaret.caretRangeFromPoint === "function") {
    const range = docWithCaret.caretRangeFromPoint(x, y);
    if (range) return { node: range.startContainer, offset: range.startOffset };
  }
  return null;
}

function findClosestBlockRangeInMessage(
  doc: Document,
  viewport: HTMLElement,
  x: number,
  y: number,
): Range | null {
  const target = doc.elementFromPoint(x, y);
  if (!target || !viewport.contains(target)) return null;
  const message = findMessageContainer(target, viewport);
  if (!message) return null;

  const block = target.closest("li, p, pre, blockquote, h1, h2, h3, h4, h5, h6, td, th") ?? message;
  const targetEl = message.contains(block) ? block : message;
  const range = doc.createRange();
  range.selectNodeContents(targetEl);
  if (!range.toString().trim()) return null;
  return range;
}

/** Scrolls only the chat's own scroller, centring the passage. */
function centerRange(viewport: HTMLElement, range: Range) {
  const win = viewport.ownerDocument.defaultView;
  let scroller = range.startContainer.parentElement;
  while (scroller && scroller !== viewport) {
    const scrolls = /auto|scroll/.test(win?.getComputedStyle(scroller).overflowY ?? "");
    if (scrolls && scroller.scrollHeight > scroller.clientHeight) break;
    scroller = scroller.parentElement;
  }
  if (!scroller) return;
  const box = scroller.getBoundingClientRect();
  const rect = range.getBoundingClientRect();
  scroller.scrollBy({ top: rect.top + rect.height / 2 - (box.top + box.height / 2) });
}

/** A thread note field, styled like the native citation comment box. */
function NoteEditor(props: {
  id: string;
  inputRef: Ref<HTMLTextAreaElement>;
  value: string;
  onChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      data-thread-note-editor={props.id}
      className="w-60 shrink-0 rounded-xl border border-border bg-popover p-2.5 text-popover-foreground shadow-lg"
    >
      <textarea
        ref={props.inputRef}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            props.onCancel();
          } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            props.onSave();
          }
        }}
        rows={2}
        placeholder="Thread note…"
        className="field-sizing-content block max-h-40 min-h-16 w-full resize-none bg-transparent px-1 py-1.5 text-sm outline-none placeholder:text-muted-foreground"
      />
      <div className="mt-2 flex justify-end gap-1.5">
        <Button type="button" variant="ghost-muted" size="xs" onClick={props.onCancel}>
          Cancel
        </Button>
        <Button type="button" size="xs" onClick={props.onSave}>
          Save
          <span aria-hidden="true" className="hidden text-primary-foreground/70 sm:inline">
            ↵
          </span>
        </Button>
      </div>
    </div>
  );
}

export function ThreadHighlightsLayer({
  viewport,
  threadRef,
  onRevealMessage,
}: ThreadHighlightsLayerProps) {
  const threadKey = threadRef ? `${threadRef.environmentId}:${threadRef.threadId}` : null;

  const annotations = useSyncExternalStore(
    subscribeThreadAnnotations,
    () => getThreadAnnotations(threadKey),
    () => getThreadAnnotations(null),
  );

  const highlights = useMemo(
    () =>
      annotations.filter((item): item is ThreadHighlightAnnotation => item.kind === "highlight"),
    [annotations],
  );

  const [geometries, setGeometries] = useState<HighlightGeometry[]>([]);
  const [marginLeft, setMarginLeft] = useState<number | null>(null);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [editingHighlightId, setEditingHighlightId] = useState<string | null>(null);
  const [editingHighlightIsNew, setEditingHighlightIsNew] = useState(false);
  const [draftComment, setDraftComment] = useState("");

  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [addingNote, setAddingNote] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  useEffect(() => setNotesOpen(false), [threadKey]);
  const [draftNote, setDraftNote] = useState("");

  const view = useOwnerWindow();
  const embedded = use(BackgroundThreadContext);
  const hiddenThread = use(HiddenThreadContext);

  useEffect(() => {
    if (hiddenThread || !threadKey) return;
    return registerCommands(
      {
        "thread.addNote": (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (event.repeat) return;
          setNotesOpen(true);
          setAddingNote(true);
          setEditingNoteId(null);
          setDraftNote("");
        },
      },
      {
        view,
        when: (event) => isSideChatShortcutTarget(event.target) === embedded,
      },
    );
  }, [embedded, hiddenThread, threadKey, view]);

  const geometriesRef = useRef<HighlightGeometry[]>([]);
  useLayoutEffect(() => {
    geometriesRef.current = geometries;
  }, [geometries]);

  const editInputRef = useRef<HTMLTextAreaElement | null>(null);
  const noteInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (editingHighlightId) {
      editInputRef.current?.focus();
    }
  }, [editingHighlightId]);

  // The box is drawn only after the new highlight is measured, so it takes focus as it mounts.
  const attachEditInput = useCallback((node: HTMLTextAreaElement | null) => {
    editInputRef.current = node;
    node?.focus({ preventScroll: true });
  }, []);

  // With the box open and focus elsewhere, Escape returns to it rather than leaving it behind.
  useEffect(() => {
    const win = viewport?.ownerDocument.defaultView;
    if (!win || !editingHighlightId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const input = editInputRef.current;
      if (event.key !== "Escape" || !input || event.target === input) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      input.focus({ preventScroll: true });
    };
    win.addEventListener("keydown", onKeyDown, true);
    return () => win.removeEventListener("keydown", onKeyDown, true);
  }, [viewport, editingHighlightId]);

  useEffect(() => {
    if (addingNote || editingNoteId) {
      noteInputRef.current?.focus();
    }
  }, [addingNote, editingNoteId]);

  const noteTabRef = useRef<HTMLButtonElement | null>(null);
  const [noteTab, setNoteTab] = useState<NoteTabPlacement | null>(null);

  // The details card and composer may mount outside the timeline.
  useLayoutEffect(() => {
    if (!viewport) return;
    const doc = viewport.ownerDocument;
    const owner = doc.defaultView;
    if (!owner) return;
    let rafId = 0;
    const measure = () => {
      rafId = 0;
      const chat = viewport.getBoundingClientRect();
      const boxes = (selector: string) =>
        Array.from(doc.querySelectorAll<HTMLElement>(selector), (element) =>
          element.getBoundingClientRect(),
        ).filter((box) => box.width > 0 && box.right > chat.left && box.left < chat.right);
      const button = noteTabRef.current;
      const next = placeNoteTab({
        chat,
        columnRight:
          viewport.querySelector("[data-timeline-root]")?.getBoundingClientRect().right ?? null,
        cards: boxes("[data-thread-details-card]"),
        composerTop: Math.min(
          chat.bottom,
          ...boxes("[data-chat-composer-stack]").map((box) => box.top),
        ),
        tab: { width: button?.offsetWidth || 36, height: button?.offsetHeight || 32 },
      });
      setNoteTab((current) =>
        current &&
        current.top === next.top &&
        current.right === next.right &&
        current.maxHeight === next.maxHeight
          ? current
          : next,
      );
    };
    const schedule = () => {
      rafId ||= owner.requestAnimationFrame(measure);
    };
    measure();
    const resizeObserver = new ResizeObserver(schedule);
    const styles = new MutationObserver(schedule);
    const observeSurfaces = () => {
      resizeObserver.disconnect();
      styles.disconnect();
      resizeObserver.observe(viewport);
      for (const element of doc.querySelectorAll(NOTE_SURFACES)) {
        resizeObserver.observe(element);
        styles.observe(element, { attributes: true, attributeFilter: ["style", "class"] });
      }
    };
    observeSurfaces();
    const hasSurface = (node: Node) => {
      if (node.nodeType !== Node.ELEMENT_NODE) return false;
      const element = node as Element;
      return element.matches(NOTE_SURFACES) || element.querySelector(NOTE_SURFACES) !== null;
    };
    // Watches everything around the timeline but not the timeline, whose rows change on every
    // streamed update and never hold a surface: each ancestor's children, and siblings in full.
    const observeStructure = () => {
      structure.disconnect();
      let inside: Element = viewport;
      while (inside !== doc.body && inside.parentElement) {
        const parent = inside.parentElement;
        structure.observe(parent, { childList: true });
        for (const sibling of parent.children) {
          if (sibling !== inside) structure.observe(sibling, { childList: true, subtree: true });
        }
        inside = parent;
      }
    };
    const structure = new MutationObserver((records) => {
      if (records.some((record) => record.target.contains(viewport))) observeStructure();
      if (
        records.some(
          (record) =>
            Array.from(record.addedNodes).some(hasSurface) ||
            Array.from(record.removedNodes).some(hasSurface),
        )
      ) {
        observeSurfaces();
        schedule();
      }
    });
    observeStructure();
    const onMotionEnd = (event: Event) => {
      const target = event.target as Element | null;
      if (target?.closest?.(NOTE_SURFACES)) schedule();
    };
    doc.addEventListener("transitionend", onMotionEnd, true);
    doc.addEventListener("animationend", onMotionEnd, true);
    return () => {
      if (rafId) owner.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      styles.disconnect();
      structure.disconnect();
      doc.removeEventListener("transitionend", onMotionEnd, true);
      doc.removeEventListener("animationend", onMotionEnd, true);
    };
  }, [viewport, threadKey, annotations.length]);

  const trackerRef = useRef<HighlightRangeTracker | null>(null);
  const [resolved, setResolved] = useState(NO_RESOLVED_HIGHLIGHTS);
  const [layer] = useState(() => Symbol());
  const recomputeLayout = useCallback(() => {
    const tracker = trackerRef.current;
    if (!viewport || !tracker || highlights.length === 0) {
      setResolved(NO_RESOLVED_HIGHLIGHTS);
      setGeometries((current) => (current.length === 0 ? current : []));
      setMarginLeft(null);
      return;
    }

    const vpRect = viewport.getBoundingClientRect();
    setViewportSize((current) =>
      current.width === vpRect.width && current.height === vpRect.height
        ? current
        : { width: vpRect.width, height: vpRect.height },
    );

    const lane = viewport.querySelector<HTMLElement>("[data-timeline-root]");
    if (lane) {
      const laneRect = lane.getBoundingClientRect();
      const rightSpace = vpRect.right - laneRect.right;
      if (rightSpace >= MARGIN_MIN_WIDTH) {
        setMarginLeft(laneRect.right - vpRect.left + 16);
      } else {
        setMarginLeft(null);
      }
    } else {
      setMarginLeft(null);
    }

    const nextGeometries: HighlightGeometry[] = [];
    const ranges = tracker.resolve(highlights);
    setResolved(ranges);
    for (const { highlight, range } of ranges) {
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      const anchorTop = rect.top - vpRect.top;
      const anchorBottom = rect.bottom - vpRect.top;
      const anchorLeft = rect.left - vpRect.left;
      const anchorRight = rect.right - vpRect.left;
      const inView = anchorBottom >= 0 && anchorTop <= vpRect.height;
      nextGeometries.push({
        highlight,
        range,
        anchorTop,
        anchorBottom,
        anchorLeft,
        anchorRight,
        inView,
      });
    }
    setGeometries((current) =>
      current.length === nextGeometries.length &&
      current.every((item, index) => {
        const next = nextGeometries[index]!;
        return (
          item.highlight === next.highlight &&
          item.range === next.range &&
          item.anchorTop === next.anchorTop &&
          item.anchorBottom === next.anchorBottom &&
          item.anchorLeft === next.anchorLeft &&
          item.anchorRight === next.anchorRight &&
          item.inView === next.inView
        );
      })
        ? current
        : nextGeometries,
    );
  }, [viewport, highlights]);

  const recomputeLatestLayout = useStableCallback(recomputeLayout);
  const hasHighlights = highlights.length > 0;
  // Declared before the effect below, which needs the tracker on its first run.
  useLayoutEffect(() => {
    const owner = viewport?.ownerDocument.defaultView;
    if (!viewport || !owner || !hasHighlights) return;
    let rafId = 0;
    const schedule = () => {
      rafId ||= owner.requestAnimationFrame(() => {
        rafId = 0;
        recomputeLatestLayout();
      });
    };
    const tracker = trackHighlightRanges(viewport, schedule);
    trackerRef.current = tracker;
    viewport.addEventListener("scroll", schedule, { passive: true, capture: true });
    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(viewport);

    return () => {
      if (rafId) owner.cancelAnimationFrame(rafId);
      viewport.removeEventListener("scroll", schedule, true);
      resizeObserver.disconnect();
      tracker.disconnect();
      trackerRef.current = null;
    };
  }, [viewport, hasHighlights, recomputeLatestLayout]);

  useLayoutEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- measures the DOM this commit produced
    recomputeLayout();
  }, [recomputeLayout]);

  useEffect(() => {
    if (!viewport) return;
    return () => {
      viewport.removeAttribute("data-thread-highlights");
      updateDocumentHighlights(viewport.ownerDocument, layer, null);
    };
  }, [viewport, layer]);

  useEffect(() => {
    if (!viewport) return;
    viewport.toggleAttribute("data-thread-highlights", resolved.length > 0);
    if (resolved.length === 0) {
      updateDocumentHighlights(viewport.ownerDocument, layer, null);
      return;
    }
    const activeId = editingHighlightId ?? hoveredId;
    const normal: Range[] = [];
    const active: Range[] = [];
    for (const { highlight, range } of resolved) {
      (highlight.id === activeId ? active : normal).push(range);
    }
    updateDocumentHighlights(viewport.ownerDocument, layer, { normal, active });
  }, [viewport, layer, resolved, hoveredId, editingHighlightId]);

  const highlightCurrentSelection = useCallback(
    (openComment: boolean) => {
      if (!viewport || !threadKey) return false;
      const win = viewport.ownerDocument.defaultView;
      const selection = win?.getSelection() ?? null;
      const anchor = captureSelectionHighlightAnchor(viewport, selection);
      if (!anchor) return false;

      const created = addThreadHighlight(threadKey, anchor, "");
      selection?.removeAllRanges();
      if (openComment) {
        setEditingHighlightId(created.id);
        setEditingHighlightIsNew(true);
        setDraftComment("");
      }
      return true;
    },
    [viewport, threadKey],
  );

  // Shift+Alt hover-select & tap-select (like Shift select/cite, but for Highlight & Comment):
  // - Hold Shift+Alt + move mouse over text in a message -> selects from anchor to pointer; release -> highlight & open comment box.
  // - Tap Shift+Alt over a message block -> selects that block, highlights it, and opens the comment box.
  // - Pressing OK with an empty comment leaves it as a plain pastel-yellow highlight.
  // Alt alone is left to the desktop app, which opens its menu.
  useEffect(() => {
    if (!viewport || !threadKey) return;
    const doc = viewport.ownerDocument;
    const win = doc.defaultView;
    if (!win) return;

    let pointer = { x: 0, y: 0, valid: false };
    let gestureDownAt = 0;
    let gestureStartPoint = { x: 0, y: 0 };
    let gestureAnchor: CaretPoint | null = null;
    let gestureMessage: HTMLElement | null = null;
    let gestureActive = false;
    let gestureDragged = false;
    let gestureChorded = false;
    // Which of the two keys are physically down; Linux reports unreliable modifier flags for them.
    const held = new Set<"shift" | "alt">();

    const resetGesture = () => {
      gestureActive = false;
      gestureDragged = false;
      gestureChorded = false;
      gestureAnchor = null;
      gestureMessage = null;
      gestureDownAt = 0;
    };

    const onPointerMove = (event: PointerEvent) => {
      pointer = { x: event.clientX, y: event.clientY, valid: true };
      if (!gestureActive || gestureChorded) return;

      const dist = Math.hypot(
        event.clientX - gestureStartPoint.x,
        event.clientY - gestureStartPoint.y,
      );
      if (dist >= HIGHLIGHT_TAP_MAX_MOVE_PX) {
        gestureDragged = true;
      }

      if (!gestureDragged) return;

      const currentPoint = caretPointFromCoordinates(doc, event.clientX, event.clientY);
      if (!currentPoint) return;
      const currentMsg = findMessageContainer(currentPoint.node, viewport);
      if (!currentMsg) return;

      if (!gestureAnchor || !gestureMessage) {
        gestureAnchor = currentPoint;
        gestureMessage = currentMsg;
        return;
      }
      if (currentMsg !== gestureMessage) return;

      const selection = win.getSelection();
      if (!selection) return;
      try {
        selection.setBaseAndExtent(
          gestureAnchor.node,
          gestureAnchor.offset,
          currentPoint.node,
          currentPoint.offset,
        );
      } catch {
        // Ignore transient DOM offset errors while hovering.
      }
    };

    // With Shift held, Linux names the Alt key "Meta" and may flag it as Super, so go by the
    // physical key.
    const isAlt = (event: KeyboardEvent) =>
      event.code.startsWith("Alt") && event.key !== "AltGraph";

    const onKeyDown = (event: KeyboardEvent) => {
      if (isAlt(event) || event.key === "Shift") {
        const alt = isAlt(event);
        held.add(alt ? "alt" : "shift");
        const bothHeld = alt
          ? event.shiftKey || held.has("shift")
          : event.altKey || held.has("alt");
        if (!bothHeld || gestureActive || event.repeat || event.ctrlKey) return;
        if (!pointer.valid) return;
        const underPointer = doc.elementFromPoint(pointer.x, pointer.y);
        if (!underPointer || !viewport.contains(underPointer)) return;
        const msg = findMessageContainer(underPointer, viewport);
        if (!msg) return;

        gestureActive = true;
        gestureDragged = false;
        gestureChorded = false;
        gestureDownAt = Date.now();
        gestureStartPoint = { x: pointer.x, y: pointer.y };
        gestureAnchor = caretPointFromCoordinates(doc, pointer.x, pointer.y);
        gestureMessage = msg;
        return;
      }

      if (gestureActive) {
        // Any other key pressed while Shift+Alt is held makes it a chord, not a highlight gesture.
        gestureChorded = true;
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (!(isAlt(event) || event.key === "Shift")) return;
      held.delete(isAlt(event) ? "alt" : "shift");
      if (!gestureActive) return;
      const wasDragged = gestureDragged;
      const wasChorded = gestureChorded;
      const elapsed = Date.now() - gestureDownAt;
      const tapPoint = { ...pointer };
      resetGesture();

      if (wasChorded) return;

      if (wasDragged) {
        if (highlightCurrentSelection(true)) {
          event.preventDefault();
        }
        return;
      }

      if (elapsed <= HIGHLIGHT_TAP_MAX_MS && tapPoint.valid) {
        const range = findClosestBlockRangeInMessage(doc, viewport, tapPoint.x, tapPoint.y);
        if (!range) return;
        const selection = win.getSelection();
        if (!selection) return;
        selection.removeAllRanges();
        selection.addRange(range);
        if (highlightCurrentSelection(true)) {
          event.preventDefault();
        }
      }
    };

    const onBlur = () => {
      held.clear();
      resetGesture();
    };

    win.addEventListener("pointermove", onPointerMove, { passive: true });
    win.addEventListener("keydown", onKeyDown, true);
    win.addEventListener("keyup", onKeyUp, true);
    win.addEventListener("blur", onBlur);
    return () => {
      win.removeEventListener("pointermove", onPointerMove);
      win.removeEventListener("keydown", onKeyDown, true);
      win.removeEventListener("keyup", onKeyUp, true);
      win.removeEventListener("blur", onBlur);
    };
  }, [viewport, threadKey, highlightCurrentSelection]);

  // Click on an existing highlight to open its comment editor.
  useEffect(() => {
    if (!viewport) return;
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-thread-highlight-ui]")) return;
      if (target?.closest("a, button, input, textarea, [role='button']")) return;

      const selection = viewport.ownerDocument.defaultView?.getSelection();
      if (selection && !selection.isCollapsed) return;

      for (const item of geometriesRef.current) {
        if (isPointInsideRange(item.range, event.clientX, event.clientY)) {
          setEditingHighlightId(item.highlight.id);
          setEditingHighlightIsNew(false);
          setDraftComment(item.highlight.comment);
          return;
        }
      }
    };

    viewport.addEventListener("click", onClick);
    return () => {
      viewport.removeEventListener("click", onClick);
    };
  }, [viewport]);

  // Compute non-overlapping margin card vertical positions.
  const marginCards = useMemo<MarginCardLayout[]>(() => {
    if (marginLeft === null) return [];
    const commented = geometries
      .filter((item) => item.inView && item.highlight.comment.length > 0)
      .sort((a, b) => a.anchorTop - b.anchorTop);

    const layouts: MarginCardLayout[] = [];
    // Cards start below the note tab.
    let nextAvailableTop = 40;
    for (const geometry of commented) {
      const desiredTop = Math.max(12, geometry.anchorTop - 4);
      const cardTop = Math.max(desiredTop, nextAvailableTop);
      layouts.push({ geometry, cardTop });
      nextAvailableTop = cardTop + ESTIMATED_CARD_HEIGHT + MARGIN_CARD_GAP;
    }
    return layouts;
  }, [geometries, marginLeft]);

  const editingGeometry = useMemo(
    () => geometries.find((g) => g.highlight.id === editingHighlightId) ?? null,
    [geometries, editingHighlightId],
  );

  const saveHighlightComment = () => {
    if (!threadKey || !editingHighlightId) return;
    updateThreadAnnotationComment(threadKey, editingHighlightId, draftComment);
    setEditingHighlightId(null);
    setEditingHighlightIsNew(false);
    setDraftComment("");
  };

  const cancelHighlightEditor = () => {
    if (threadKey && editingHighlightId && editingHighlightIsNew) {
      removeThreadAnnotation(threadKey, editingHighlightId);
    }
    setEditingHighlightId(null);
    setEditingHighlightIsNew(false);
    setDraftComment("");
  };

  const deleteHighlight = (id: string) => {
    if (!threadKey) return;
    removeThreadAnnotation(threadKey, id);
    if (editingHighlightId === id) {
      setEditingHighlightId(null);
      setEditingHighlightIsNew(false);
      setDraftComment("");
    }
    if (hoveredId === id) {
      setHoveredId(null);
    }
  };

  const showHighlight = (highlight: ThreadHighlightAnnotation) => {
    if (!viewport) return;
    const range = resolveHighlightRange(viewport, highlight);
    if (range) centerRange(viewport, range);
    else onRevealMessage?.(highlight.messageId);
  };

  const saveNote = () => {
    if (!threadKey) return;
    const trimmed = draftNote.trim();
    if (editingNoteId) {
      if (trimmed) {
        updateThreadAnnotationComment(threadKey, editingNoteId, trimmed);
      } else {
        removeThreadAnnotation(threadKey, editingNoteId);
      }
      setEditingNoteId(null);
    } else if (trimmed) {
      addThreadNote(threadKey, trimmed);
    }
    setAddingNote(false);
    setDraftNote("");
    setNotesOpen(false);
  };

  if (!viewport || !threadKey) return null;

  const showMarginMode = marginLeft !== null;
  const showNotes = notesOpen || addingNote || editingNoteId !== null;

  return createPortal(
    <div
      data-thread-highlight-ui="true"
      className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
    >
      {/* Faint SVG connecting lines in wide margin mode */}
      {showMarginMode && marginCards.length > 0 && viewportSize.width > 0 ? (
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full"
          width={viewportSize.width}
          height={viewportSize.height}
          aria-hidden="true"
        >
          {marginCards.map(({ geometry, cardTop }) => {
            const isActive =
              hoveredId === geometry.highlight.id || editingHighlightId === geometry.highlight.id;
            const startX = geometry.anchorRight + 4;
            const startY = (geometry.anchorTop + geometry.anchorBottom) / 2;
            const endX = marginLeft;
            const endY = cardTop + 16;
            const midX = startX + (endX - startX) * 0.5;
            return (
              <path
                key={geometry.highlight.id}
                d={`M ${startX} ${startY} C ${midX} ${startY}, ${midX} ${endY}, ${endX} ${endY}`}
                fill="none"
                stroke="var(--thread-highlight-line)"
                strokeWidth={isActive ? 1.5 : 1}
                strokeOpacity={isActive ? 0.85 : 0.38}
                strokeDasharray={isActive ? undefined : "3 3"}
              />
            );
          })}
        </svg>
      ) : null}

      {/* Wide mode: margin comment cards */}
      {showMarginMode
        ? marginCards.map(({ geometry, cardTop }) => {
            const { highlight } = geometry;
            return (
              <div
                key={highlight.id}
                data-thread-highlight-card={highlight.id}
                className="pointer-events-auto absolute rounded-xl border border-border bg-popover text-popover-foreground shadow-lg p-2.5 text-xs"
                style={{
                  top: cardTop,
                  left: marginLeft,
                  width: MARGIN_CARD_WIDTH,
                }}
                onMouseEnter={() => setHoveredId(highlight.id)}
                onMouseLeave={() => setHoveredId((prev) => (prev === highlight.id ? null : prev))}
              >
                <div className="flex items-start justify-between gap-1.5">
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left leading-snug whitespace-pre-wrap break-words hover:opacity-85"
                    onClick={() => {
                      setEditingHighlightId(highlight.id);
                      setEditingHighlightIsNew(false);
                      setDraftComment(highlight.comment);
                    }}
                  >
                    {highlight.comment}
                  </button>
                  <button
                    type="button"
                    aria-label="Remove highlight"
                    className="shrink-0 rounded p-0.5 text-muted-foreground/70 hover:bg-accent hover:text-foreground"
                    onClick={() => deleteHighlight(highlight.id)}
                  >
                    <XIcon className="size-3" />
                  </button>
                </div>
              </div>
            );
          })
        : null}

      {/* Narrow mode: compact pastel yellow comment icon + hover preview */}
      {!showMarginMode
        ? geometries
            .filter((g) => g.inView && g.highlight.comment.length > 0)
            .map((geometry) => {
              const { highlight } = geometry;
              const isHovered = hoveredId === highlight.id;
              return (
                <div
                  key={highlight.id}
                  data-thread-highlight-badge={highlight.id}
                  className="pointer-events-auto absolute"
                  style={{
                    top: Math.max(4, geometry.anchorTop - 2),
                    left: Math.min(viewportSize.width - 28, geometry.anchorRight + 4),
                  }}
                  onMouseEnter={() => setHoveredId(highlight.id)}
                  onMouseLeave={() => setHoveredId((prev) => (prev === highlight.id ? null : prev))}
                >
                  <button
                    type="button"
                    aria-label="View or edit highlight comment"
                    className="flex size-5 items-center justify-center rounded-full border border-border bg-popover text-muted-foreground shadow-xs hover:text-foreground"
                    onClick={() => {
                      setEditingHighlightId(highlight.id);
                      setEditingHighlightIsNew(false);
                      setDraftComment(highlight.comment);
                    }}
                  >
                    <MessageSquareTextIcon className="size-3" />
                  </button>
                  {isHovered && editingHighlightId !== highlight.id ? (
                    <div
                      data-thread-highlight-hover-card={highlight.id}
                      className="absolute right-0 top-6 z-30 w-56 rounded-xl border border-border bg-popover text-popover-foreground shadow-lg p-2.5 text-xs whitespace-pre-wrap break-words"
                    >
                      {highlight.comment}
                    </div>
                  ) : null}
                </div>
              );
            })
        : null}

      {/* Inline comment editor popover styled like the native citation comment box */}
      {editingGeometry ? (
        <div
          data-thread-highlight-editor={editingGeometry.highlight.id}
          className="pointer-events-auto absolute z-30 w-80 max-w-[calc(100%-24px)] rounded-xl border border-border bg-popover p-2.5 text-popover-foreground shadow-lg"
          style={{
            top: Math.max(
              12,
              Math.min(viewportSize.height - 170, editingGeometry.anchorBottom + 6),
            ),
            left: Math.max(
              12,
              Math.min(
                viewportSize.width - 332,
                showMarginMode ? marginLeft : editingGeometry.anchorLeft,
              ),
            ),
          }}
        >
          <textarea
            ref={attachEditInput}
            value={draftComment}
            onChange={(event) => setDraftComment(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                cancelHighlightEditor();
              } else if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.altKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                saveHighlightComment();
              }
            }}
            rows={2}
            placeholder="Add an optional comment..."
            className="field-sizing-content block max-h-40 min-h-16 w-full resize-none bg-transparent px-1 py-1.5 text-base outline-none placeholder:text-muted-foreground sm:text-sm"
          />
          <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5">
            {!editingHighlightIsNew ? (
              <Button
                type="button"
                variant="ghost-muted"
                size="xs"
                aria-label="Remove highlight"
                className="me-auto text-muted-foreground hover:text-destructive"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => deleteHighlight(editingGeometry.highlight.id)}
              >
                <Trash2Icon className="size-3.5" />
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost-muted"
              size="xs"
              tabIndex={-1}
              onPointerDown={(event) => event.preventDefault()}
              onClick={cancelHighlightEditor}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="xs"
              data-thread-highlight-ok="true"
              onPointerDown={(event) => event.preventDefault()}
              onClick={saveHighlightComment}
            >
              OK
              <span aria-hidden="true" className="hidden text-primary-foreground/70 sm:inline">
                ↵
              </span>
            </Button>
          </div>
        </div>
      ) : null}

      {/* Standalone thread notes: a tab in the gap beside the chat column, under the header */}
      <div
        data-thread-notes-container="true"
        className="pointer-events-auto absolute flex max-w-64 flex-col items-end gap-1.5"
        style={noteTab ?? { top: 0, right: 4 }}
        onMouseEnter={() => setNotesOpen(true)}
        onMouseLeave={() => setNotesOpen(false)}
      >
        <button
          type="button"
          ref={noteTabRef}
          data-thread-note-tab="true"
          aria-label="Thread notes"
          aria-expanded={showNotes}
          className={cn(
            "flex shrink-0 items-center gap-1 border border-border/25 bg-popover/30 px-2.5 pt-1.5 pb-2 text-2xs font-medium text-primary/35 hover:text-primary/60",
            // It hangs from the header, and is a whole chip once it moves below the card.
            noteTab?.top ? "rounded-xl" : "rounded-b-xl border-t-0",
          )}
          onClick={() => {
            setNotesOpen(true);
            if (annotations.length > 0) return;
            setAddingNote(true);
            setEditingNoteId(null);
            setDraftNote("");
          }}
        >
          <MessageSquareTextIcon className="size-4" />
          {annotations.length > 0 ? <span>{annotations.length}</span> : null}
        </button>
        {showNotes ? (
          <div className="flex min-h-0 flex-col items-end gap-1.5 overflow-y-auto">
            {annotations.map((note) =>
              note.kind === "highlight" ? (
                <div
                  key={note.id}
                  data-thread-note-highlight={note.id}
                  className="flex w-60 shrink-0 items-start gap-1.5 rounded-xl border border-border bg-popover text-popover-foreground shadow-lg p-2.5 text-xs"
                >
                  <HighlighterIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left leading-snug break-words hover:opacity-85"
                    onClick={() => showHighlight(note)}
                  >
                    <span className="line-clamp-3 border-l-2 border-[var(--thread-highlight-line)] pl-1.5 text-muted-foreground">
                      {note.text}
                    </span>
                    {note.comment ? (
                      <span className="mt-1 block whitespace-pre-wrap">{note.comment}</span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    aria-label="Remove highlight"
                    className="shrink-0 rounded p-0.5 text-muted-foreground/70 hover:bg-accent hover:text-foreground"
                    onClick={() => deleteHighlight(note.id)}
                  >
                    <XIcon className="size-3" />
                  </button>
                </div>
              ) : editingNoteId === note.id ? (
                <NoteEditor
                  key={note.id}
                  id={note.id}
                  inputRef={noteInputRef}
                  value={draftNote}
                  onChange={setDraftNote}
                  onSave={saveNote}
                  onCancel={() => setEditingNoteId(null)}
                />
              ) : (
                <div
                  key={note.id}
                  data-thread-note-card={note.id}
                  className="flex w-60 shrink-0 items-start gap-1.5 rounded-xl border border-border bg-popover text-popover-foreground shadow-lg p-2.5 text-xs"
                >
                  <StickyNoteIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left leading-snug whitespace-pre-wrap break-words hover:opacity-85"
                    onClick={() => {
                      setEditingNoteId(note.id);
                      setAddingNote(false);
                      setDraftNote(note.comment);
                    }}
                  >
                    {note.comment}
                  </button>
                  <button
                    type="button"
                    aria-label="Delete thread note"
                    className="shrink-0 rounded p-0.5 text-muted-foreground/70 hover:bg-accent hover:text-foreground"
                    onClick={() => removeThreadAnnotation(threadKey, note.id)}
                  >
                    <XIcon className="size-3" />
                  </button>
                </div>
              ),
            )}

            {addingNote ? (
              <NoteEditor
                id="new"
                inputRef={noteInputRef}
                value={draftNote}
                onChange={setDraftNote}
                onSave={saveNote}
                onCancel={() => {
                  setAddingNote(false);
                  setDraftNote("");
                }}
              />
            ) : (
              <button
                type="button"
                data-thread-note-add="true"
                className="shrink-0 rounded-full border border-border bg-popover px-2.5 py-1 text-2xs text-muted-foreground shadow-lg hover:text-foreground"
                onClick={() => {
                  setAddingNote(true);
                  setEditingNoteId(null);
                  setDraftNote("");
                }}
              >
                + New note
              </button>
            )}
          </div>
        ) : null}
      </div>
    </div>,
    viewport,
  );
}
