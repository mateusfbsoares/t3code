import { isEditableFocused } from "./editableFocus";
import { isElementOfAnyWindow } from "./ownerWindow";
import type { SelectionPoint } from "./selectionActions";

/** Movement that tells highlighting from a hand resting on the mouse while typing capitals. */
const START_DISTANCE_PX = 8;
/** Holding Shift longer than this without moving is not a tap. */
const TAP_MS = 500;
const UNSELECTABLE_SELECTOR =
  'input, textarea, select, button, [role="button"], [role="textbox"], [role="toolbar"], [contenteditable]:not([contenteditable="false"])';

/** Sent on the document, since no press or release marks where this selection starts and ends. */
export const SHIFT_SELECTION_EVENT = "t3:shift-selection";
export type ShiftSelectionPhase =
  | { readonly phase: "start" }
  /** `release` is where highlighting ended; null when it was undone or a real press took over. */
  | { readonly phase: "end"; readonly release: SelectionPoint | null };

type Caret = { node: Node; offset: number };

/** The deepest element at a point, inside open shadow roots too, and the roots it crossed. */
function hitTest(doc: Document, { x, y }: SelectionPoint) {
  const shadowRoots: ShadowRoot[] = [];
  let element = doc.elementFromPoint(x, y);
  while (element?.shadowRoot) {
    const inner = element.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === element) break;
    shadowRoots.push(element.shadowRoot);
    element = inner;
  }
  return { element, shadowRoots };
}

function selectableCaretAt(view: Window, point: SelectionPoint): Caret | null {
  const { element, shadowRoots } = hitTest(view.document, point);
  if (!element || element.closest(UNSELECTABLE_SELECTOR)) return null;
  const caret = view.document.caretPositionFromPoint(point.x, point.y, { shadowRoots });
  if (!caret) return null;
  const node = caret.offsetNode;
  const owner = isElementOfAnyWindow(node) ? node : node.parentElement;
  if (!owner || owner.closest(UNSELECTABLE_SELECTOR)) return null;
  return view.getComputedStyle(owner).userSelect === "none" ? null : { node, offset: caret.offset };
}

function verticalScrollerAt(view: Window, point: SelectionPoint): Element | null {
  let element = hitTest(view.document, point).element;
  while (element) {
    if (
      element.scrollHeight > element.clientHeight &&
      /auto|scroll/.test(view.getComputedStyle(element).overflowY)
    ) {
      return element;
    }
    const root = element.getRootNode();
    element = element.parentElement ?? ("host" in root ? (root as ShadowRoot).host : null);
  }
  return null;
}

/**
 * Highlights text by moving the mouse with Shift held, without pressing a button. Letting go of
 * Shift, or adding Ctrl, Alt or Cmd for a shortcut, keeps the highlight. Escape, or typing a
 * capital letter, puts back the selection from before. Tapping Shift on its own clears it.
 */
export function startShiftSelection(view: Window): () => void {
  const doc = view.document;
  const listening = new AbortController();
  const options = { capture: true, signal: listening.signal };
  let pointer: SelectionPoint | null = null;
  // Where the pointer was when Shift went down; null while Shift is up.
  let origin: SelectionPoint | null = null;
  // When Shift went down; null once anything else happens before it comes up.
  let tapStart: number | null = null;
  let active: { anchor: Caret; undo: () => void; wheel: AbortController } | null = null;

  const announce = (detail: ShiftSelectionPhase) =>
    doc.dispatchEvent(new CustomEvent(SHIFT_SELECTION_EVENT, { detail }));

  const saveSelection = () => {
    const field = doc.activeElement;
    if (field?.matches("input, textarea")) {
      // A field keeps its own caret, which only it can put back.
      const { selectionStart, selectionEnd, selectionDirection } = field as HTMLTextAreaElement;
      return () => {
        view.getSelection()?.removeAllRanges();
        if (selectionStart === null) return;
        (field as HTMLTextAreaElement).setSelectionRange(
          selectionStart,
          selectionEnd,
          selectionDirection,
        );
      };
    }
    const selection = view.getSelection();
    if (!selection?.anchorNode || !selection.focusNode) return () => selection?.removeAllRanges();
    const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
    return () => {
      if (anchorNode.isConnected && focusNode.isConnected) {
        selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
      } else {
        selection.removeAllRanges();
      }
    };
  };

  const stop = (release: SelectionPoint | null) => {
    origin = null;
    if (!active) return;
    active.wheel.abort();
    active = null;
    announce({ phase: "end", release });
  };
  const keep = () => {
    // A mouse selection takes focus from the composer too, so typing starts from there again.
    if (active && isEditableFocused(doc.activeElement)) {
      (doc.activeElement as HTMLElement).blur();
    }
    stop(pointer);
  };
  const undo = () => {
    active?.undo();
    stop(null);
  };

  const clearSelection = () => {
    const field = doc.activeElement;
    if (field?.matches("input, textarea")) {
      const { selectionStart, selectionEnd } = field as HTMLTextAreaElement;
      if (selectionStart !== null && selectionStart !== selectionEnd) {
        (field as HTMLTextAreaElement).setSelectionRange(selectionEnd, selectionEnd);
        return;
      }
    }
    const selection = view.getSelection();
    if (!selection || selection.isCollapsed) return;
    // A composer keeps its caret, after the text that was selected.
    if (isEditableFocused(doc.activeElement) && doc.activeElement?.contains(selection.focusNode)) {
      selection.collapseToEnd();
    } else {
      selection.removeAllRanges();
    }
  };

  const extend = (point: SelectionPoint) => {
    if (!active) return;
    const caret = selectableCaretAt(view, point);
    const { anchor } = active;
    if (!anchor.node.isConnected) return stop(null);
    if (caret) {
      view.getSelection()?.setBaseAndExtent(anchor.node, anchor.offset, caret.node, caret.offset);
    }
  };

  // Shift turns the wheel sideways. While highlighting, it scrolls on to more text instead.
  const onWheel = (event: WheelEvent) => {
    if (!event.shiftKey || event.ctrlKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const point = { x: event.clientX, y: event.clientY };
    const scroller = verticalScrollerAt(view, point);
    if (!scroller) return;
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? scroller.clientHeight
          : 1;
    const deltaY = (event.deltaY || event.deltaX) * unit;
    // Tells the timeline that the user is scrolling, as a plain wheel would.
    event.target?.dispatchEvent(
      new WheelEvent("wheel", {
        bubbles: true,
        composed: true,
        clientX: point.x,
        clientY: point.y,
        deltaY,
      }),
    );
    scroller.scrollTop += deltaY;
    extend(point);
  };

  const start = (from: SelectionPoint) => {
    const anchor = selectableCaretAt(view, from);
    if (!anchor) return false;
    const wheel = new AbortController();
    tapStart = null;
    active = { anchor, undo: saveSelection(), wheel };
    view.addEventListener("wheel", onWheel, {
      capture: true,
      passive: false,
      signal: wheel.signal,
    });
    announce({ phase: "start" });
    return true;
  };

  view.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Shift") {
        if (!event.repeat && !event.ctrlKey && !event.altKey && !event.metaKey) {
          origin ??= pointer;
          tapStart = event.timeStamp;
        }
        return;
      }
      tapStart = null;
      if (!origin) return;
      if (event.ctrlKey || event.altKey || event.metaKey) {
        keep();
        return;
      }
      if (active && event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      undo();
    },
    options,
  );
  view.addEventListener(
    "keyup",
    (event) => {
      if (event.key !== "Shift") return;
      keep();
      if (tapStart !== null && event.timeStamp - tapStart < TAP_MS) clearSelection();
      tapStart = null;
    },
    options,
  );
  view.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType === "touch") return;
      pointer = { x: event.clientX, y: event.clientY };
      if (!origin) return;
      if (event.buttons !== 0) return stop(null);
      // Another window can swallow the release of Shift.
      if (!event.shiftKey) return keep();
      if (!active) {
        if (Math.hypot(pointer.x - origin.x, pointer.y - origin.y) < START_DISTANCE_PX) return;
        if (!start(origin)) {
          // Not over text yet: highlight from where the pointer reaches some.
          origin = pointer;
          return;
        }
      }
      extend(pointer);
    },
    { ...options, passive: true },
  );
  const interrupt = () => {
    tapStart = null;
    stop(null);
  };
  view.addEventListener("pointerdown", interrupt, options);
  view.addEventListener("blur", interrupt, { signal: listening.signal });
  view.addEventListener("wheel", () => (tapStart = null), { ...options, passive: true });

  return () => {
    stop(null);
    listening.abort();
  };
}
