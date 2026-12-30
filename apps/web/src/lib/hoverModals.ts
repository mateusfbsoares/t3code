import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";

import { usePatchSetting } from "~/hooks/usePatchSettings";
import { useOwnerWindow } from "~/lib/ownerWindow";

const MODIFIER_KEYS = new Set(["Alt", "AltGraph", "Control", "Meta", "Shift"]);

const openModals = new Set<() => void>();
const heldListeners = new Set<() => void>();

let held = false;
/** Ctrl took part in a shortcut (or closed the modals with Escape), so this hold opens nothing. */
let usedAsShortcut = false;
/** A pointer left resting on the sidebar while typing must not open anything on Ctrl+C. */
let pointerMovedSinceTyping = false;
/** Escape repeats while held; the ones after the modals closed must not leave the thread. */
let escapeTaken = false;

function setHeld(next: boolean) {
  if (held === next) return;
  held = next;
  for (const listener of Array.from(heldListeners)) listener();
}

/** Closes every open hover modal. False when there was none. */
export function closeHoverModals(): boolean {
  if (openModals.size === 0) return false;
  for (const close of Array.from(openModals)) close();
  return true;
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key === "Control") {
    if (!event.repeat && pointerMovedSinceTyping && !usedAsShortcut) setHeld(true);
    return;
  }
  if (MODIFIER_KEYS.has(event.key)) return;
  pointerMovedSinceTyping = false;
  if (event.ctrlKey) {
    usedAsShortcut = true;
    setHeld(false);
  }
  if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
  if (!(event.repeat && escapeTaken)) escapeTaken = closeHoverModals();
  if (!escapeTaken) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}

function onKeyUp(event: KeyboardEvent) {
  if (event.key === "Escape") escapeTaken = false;
  if (event.key !== "Control") return;
  usedAsShortcut = false;
  setHeld(false);
}

function onPointerMove(event: PointerEvent) {
  pointerMovedSinceTyping = true;
  // The keyup is lost when it happens in another window or a frame.
  if (!event.ctrlKey) usedAsShortcut = false;
  setHeld(event.ctrlKey && !usedAsShortcut);
}

function onBlur() {
  usedAsShortcut = false;
  setHeld(false);
}

const watchedWindows = new WeakSet<Window>();

function watchWindow(view: Window) {
  if (watchedWindows.has(view)) return;
  watchedWindows.add(view);
  // On the window in the capture phase, ahead of the dictation, chat and dialog Escape handlers.
  view.addEventListener("keydown", onKeyDown, true);
  view.addEventListener("keyup", onKeyUp, true);
  view.addEventListener("pointermove", onPointerMove, { capture: true, passive: true });
  view.addEventListener("blur", onBlur);
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  watchWindow(window);
}

/** Escape closes a registered modal, with every other open one. Returns the removal. */
export function registerHoverModal(close: () => void, view: Window = window): () => void {
  watchWindow(view);
  openModals.add(close);
  return () => {
    openModals.delete(close);
  };
}

/** While `open`, Escape calls `close`, together with every other open hover modal's. */
export function useHoverModal(open: boolean, close: () => void): void {
  const view = useOwnerWindow();
  const onClose = useEffectEvent(close);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this modal in the module-level set while it is open
  useEffect(() => {
    if (!open) return;
    return registerHoverModal(() => onClose(), view);
  }, [open, view]);
}

export function isPreviewKeyHeld(): boolean {
  return held;
}

export function subscribePreviewKey(listener: () => void): () => void {
  heldListeners.add(listener);
  return () => {
    heldListeners.delete(listener);
  };
}

/**
 * Whether a hover preview shows: always, or only while Ctrl is held when the Patches setting asks
 * for it. Letting go of Ctrl keeps the preview the pointer is in, so it can be used normally.
 */
export function useHoverPreviewGate(hovered: boolean) {
  const needsCtrl = usePatchSetting("hoverPreviewsNeedCtrl");
  const ctrlHeld = useSyncExternalStore(
    needsCtrl && hovered ? subscribePreviewKey : subscribeNothing,
    isPreviewKeyHeld,
    () => false,
  );
  const [inside, setInside] = useState(false);
  // A preview that closes under the pointer sends no pointerleave.
  if (inside && !hovered) setInside(false);
  return {
    allowed: hovered && (!needsCtrl || ctrlHeld || inside),
    onPopupEnter: () => setInside(true),
    onPopupLeave: () => setInside(false),
  };
}

const subscribeNothing = () => () => {};
