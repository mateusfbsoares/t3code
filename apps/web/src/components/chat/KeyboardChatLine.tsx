import { useSyncExternalStore } from "react";

import { isElementOfAnyWindow, useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "../../lib/utils";
import { focusedSideChatPane } from "./useChatShortcuts";

const FOCUS_EVENTS = ["focusin", "focusout", "pointerdown", "pointerup", "keydown"] as const;
/** How long a click on a thread row may take to open that thread. */
const OPEN_THREAD_MS = 500;

/**
 * Pressing a thread row focuses it before the click opens that thread. Until then the line stays
 * on the chat it marked, instead of jumping to the main one for the length of the press.
 */
let press: { readonly doc: Document; readonly sideThreadId: string | null } | null = null;

const isInThreadRow = (target: EventTarget | null) =>
  isElementOfAnyWindow(target) && target.closest("[data-sidebar-row]") !== null;

/** The marked side chat's thread id, or null for the main chat. */
function markedSideThreadId(doc: Document): string | null {
  if (press?.doc === doc && (doc.activeElement === doc.body || isInThreadRow(doc.activeElement)))
    return press.sideThreadId;
  return focusedSideChatPane(doc)?.getAttribute("data-side-chat-pane") ?? null;
}

function subscribeToMarkedChat(doc: Document, onChange: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const release = () => {
    clearTimeout(timer);
    if (press?.doc === doc) press = null;
  };
  const onEvent = (event: Event) => {
    if (event.type === "pointerdown") {
      const sideThreadId = markedSideThreadId(doc);
      release();
      if (isInThreadRow(event.target)) press = { doc, sideThreadId };
    } else if (event.type === "pointerup") {
      clearTimeout(timer);
      timer = setTimeout(() => {
        release();
        onChange();
      }, OPEN_THREAD_MS);
    } else if (event.type === "keydown") {
      // Keys go to the main chat from a row. This also catches a focused element that was removed,
      // which fires no focus event.
      release();
    }
    onChange();
  };
  for (const type of FOCUS_EVENTS) doc.addEventListener(type, onEvent, true);
  return () => {
    release();
    for (const type of FOCUS_EVENTS) doc.removeEventListener(type, onEvent, true);
  };
}

/**
 * Marks the chat that receives keyboard shortcuts while a side thread shows beside the main one.
 * Without `sideThreadId` it stands for the main chat, which takes every key no side pane owns.
 */
export function KeyboardChatLine(props: { readonly sideThreadId?: string }) {
  const view = useOwnerWindow();
  const active = useSyncExternalStore(
    (onChange) => subscribeToMarkedChat(view.document, onChange),
    () => markedSideThreadId(view.document) === (props.sideThreadId ?? null),
  );
  return (
    <span
      aria-hidden
      data-keyboard-chat={props.sideThreadId === undefined ? "main" : "side"}
      data-active={active}
      className={cn(
        "pointer-events-none absolute inset-x-0 z-20 h-px bg-ring/40",
        // Under the main header, level with the side chat's line under the panel tabs.
        props.sideThreadId === undefined ? "top-(--chat-header-height)" : "top-0",
        !active && "invisible",
      )}
    />
  );
}
