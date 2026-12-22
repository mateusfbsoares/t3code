import { use, useEffect } from "react";

import { useOwnerWindow } from "~/lib/ownerWindow";
import { BackgroundThreadContext, HiddenThreadContext } from "./backgroundThread";
import {
  findClosestBlockRange,
  hasEditableInputSelection,
  type Point,
} from "./shiftTapSelect.logic";

const MAX_TAP_MS = 450;
const MAX_TAP_POINTER_MOVE_PX = 8;

/**
 * Tapping Shift alone selects the line, paragraph, or bullet point closest to the mouse pointer in
 * this thread. Pressing Escape clears the current thread selection.
 */
export function ShiftTapSelect({ viewport }: { readonly viewport: HTMLElement | null }) {
  const backgroundThread = use(BackgroundThreadContext);
  const hiddenThread = use(HiddenThreadContext);
  const ownerWindow = useOwnerWindow();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to window pointer and keyboard events for Shift-tap select and Escape clear
  useEffect(() => {
    if (!viewport || backgroundThread || hiddenThread) return;
    const doc = viewport.ownerDocument;
    let pointer: Point | null = null;
    let shiftDownAt: number | null = null;
    let shiftDownPoint: Point | null = null;
    let shiftDirty = false;

    const onPointerMove = (event: PointerEvent) => {
      const next = { x: event.clientX, y: event.clientY };
      pointer = next;
      if (shiftDownAt !== null) {
        if (shiftDownPoint === null) {
          shiftDownPoint = next;
        } else if (
          Math.hypot(next.x - shiftDownPoint.x, next.y - shiftDownPoint.y) >=
          MAX_TAP_POINTER_MOVE_PX
        ) {
          shiftDirty = true;
        }
      }
    };

    const onPointerDown = () => {
      if (shiftDownAt !== null) shiftDirty = true;
    };

    const onWheel = () => {
      if (shiftDownAt !== null) shiftDirty = true;
    };

    // Highlighting by moving the mouse with Shift held, when that is installed too, is not a tap.
    const onShiftHighlight = () => {
      if (shiftDownAt !== null) shiftDirty = true;
    };

    const onBlur = () => {
      shiftDownAt = null;
      shiftDownPoint = null;
      shiftDirty = false;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (shiftDownAt !== null) shiftDirty = true;
        if (
          event.defaultPrevented ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          event.shiftKey ||
          event.isComposing
        ) {
          return;
        }
        if (hasEditableInputSelection(doc)) return;
        const selection = doc.getSelection();
        if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) {
          const anchorInViewport =
            selection.anchorNode !== null && viewport.contains(selection.anchorNode);
          const focusInViewport =
            selection.focusNode !== null && viewport.contains(selection.focusNode);
          if (anchorInViewport || focusInViewport) {
            event.preventDefault();
            event.stopPropagation();
            selection.removeAllRanges();
          }
        }
        return;
      }

      if (event.key === "Shift") {
        if (
          !event.repeat &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          !event.isComposing
        ) {
          shiftDownAt = performance.now();
          shiftDownPoint = pointer;
          shiftDirty = false;
        } else {
          shiftDirty = true;
        }
        return;
      }
      if (shiftDownAt !== null) shiftDirty = true;
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key !== "Shift" || shiftDownAt === null) return;
      const elapsed = performance.now() - shiftDownAt;
      const clean =
        !shiftDirty &&
        elapsed <= MAX_TAP_MS &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.isComposing;
      shiftDownAt = null;
      shiftDownPoint = null;
      shiftDirty = false;
      if (!clean) return;
      if (hasEditableInputSelection(doc)) return;

      const selection = doc.getSelection();
      if (!pointer || !selection) return;
      const range = findClosestBlockRange(viewport, pointer);
      if (!range) return;
      selection.removeAllRanges();
      selection.addRange(range);
    };

    ownerWindow.addEventListener("pointermove", onPointerMove, { passive: true });
    ownerWindow.addEventListener("pointerdown", onPointerDown, true);
    ownerWindow.addEventListener("wheel", onWheel, { passive: true });
    ownerWindow.addEventListener("blur", onBlur);
    doc.addEventListener("t3:shift-selection", onShiftHighlight);
    ownerWindow.addEventListener("keydown", onKeyDown, true);
    ownerWindow.addEventListener("keyup", onKeyUp, true);

    return () => {
      ownerWindow.removeEventListener("pointermove", onPointerMove);
      ownerWindow.removeEventListener("pointerdown", onPointerDown, true);
      ownerWindow.removeEventListener("wheel", onWheel);
      ownerWindow.removeEventListener("blur", onBlur);
      doc.removeEventListener("t3:shift-selection", onShiftHighlight);
      ownerWindow.removeEventListener("keydown", onKeyDown, true);
      ownerWindow.removeEventListener("keyup", onKeyUp, true);
    };
  }, [viewport, backgroundThread, hiddenThread, ownerWindow]);

  return null;
}
