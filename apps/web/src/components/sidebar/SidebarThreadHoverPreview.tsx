import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { DEFAULT_INTERACTION_MODE, DEFAULT_RUNTIME_MODE } from "../../types";
import * as Option from "effect/Option";
import { T, useGT, useMessages } from "gt-react";
import { SendHorizontalIcon } from "lucide-react";
import { type PointerEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";

import { trackSafePolygon } from "~/lib/safePolygon";
import { cn, newMessageId } from "~/lib/utils";
import { useQuietThreadShell } from "~/state/entities";
import { readEnvironmentScope } from "~/state/session";
import { threadEnvironment, useEnvironmentThread } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { markdownProseDirection, textDirection } from "~/textDirection";
import { toastManager } from "../ui/toast";
import { useThreadSummaryTitle } from "./threadSummaryStore";

export interface SidebarThreadHoverPreviewEntry {
  readonly threadRef: ScopedThreadRef;
  readonly anchorRight: number;
  readonly anchorTop: number;
  readonly metadataCard?: ReactNode;
  readonly keepTabOpen?: ((open: boolean) => void) | undefined;
}

interface SidebarThreadHoverPreviewState {
  active: SidebarThreadHoverPreviewEntry | null;
  pointerInside: boolean;
}

const useSidebarThreadHoverPreviewStore = create<SidebarThreadHoverPreviewState>(() => ({
  active: null,
  pointerInside: false,
}));

let pathGuard: { stop: () => void } | null = null;
let lastRow: HTMLElement | null = null;

function stopPathGuard() {
  pathGuard?.stop();
  pathGuard = null;
}

export function openSidebarThreadHoverPreview(entry: SidebarThreadHoverPreviewEntry) {
  stopPathGuard();
  const prev = useSidebarThreadHoverPreviewStore.getState().active;
  if (prev?.keepTabOpen && prev.keepTabOpen !== entry.keepTabOpen) {
    prev.keepTabOpen(false);
  }
  if (typeof window !== "undefined" && window.innerWidth - entry.anchorRight - 20 < 280) {
    useSidebarThreadHoverPreviewStore.setState({ active: null });
    return;
  }
  useSidebarThreadHoverPreviewStore.setState({ active: entry });
}

/** Closes at once, unless the pointer is on its way from a row to the preview or back. */
export function leaveSidebarThreadHoverPreview(
  event: PointerEvent<HTMLElement>,
  from: "row" | "preview" = "row",
) {
  stopPathGuard();
  if (from === "row") lastRow = event.currentTarget;
  const preview = document.querySelector<HTMLElement>(
    "[data-testid='sidebar-thread-hover-preview']",
  );
  const floating = from === "row" ? preview : lastRow;
  if (!floating?.isConnected) return closeSidebarThreadHoverPreview();
  const tracker = trackSafePolygon({
    reference: event.currentTarget,
    floating,
    side: from === "row" ? "right" : "left",
    origin: { x: event.clientX, y: event.clientY },
    leaveEvent: {
      type: event.type,
      clientX: event.clientX,
      clientY: event.clientY,
      target: event.target,
      relatedTarget: event.relatedTarget,
    },
    onLand: () => {
      pathGuard = null;
    },
    onClose: () => {
      pathGuard = null;
      closeSidebarThreadHoverPreview();
    },
  });
  if (tracker.active) pathGuard = tracker;
}

export function closeSidebarThreadHoverPreview() {
  stopPathGuard();
  const state = useSidebarThreadHoverPreviewStore.getState();
  state.active?.keepTabOpen?.(false);
  useSidebarThreadHoverPreviewStore.setState({ active: null, pointerInside: false });
}

export function useIsSidebarHoverPreviewActive() {
  return useSidebarThreadHoverPreviewStore((state) => state.active !== null);
}

function InteractiveThreadPreviewContent({ entry }: { entry: SidebarThreadHoverPreviewEntry }) {
  const { threadRef } = entry;
  const gt = useGT();
  const m = useMessages();
  const threadState = useEnvironmentThread(threadRef.environmentId, threadRef.threadId);
  const shell = useQuietThreadShell(threadRef);
  const summaryTitle = useThreadSummaryTitle(threadRef.environmentId, threadRef.threadId);
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });

  const projection = Option.getOrUndefined(threadState.data);
  const title = summaryTitle ?? shell?.title ?? projection?.thread.title ?? gt`Thread`;

  const messages = (projection?.messages ?? []).filter(
    (message) =>
      (message.role === "user" || message.role === "assistant") && message.text.trim().length > 0,
  );

  let lastUserIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]!.role === "user") {
      lastUserIndex = index;
      break;
    }
  }
  const pinIndex = lastUserIndex >= 0 ? lastUserIndex : messages.length - 1;

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pinnedMessageRef = useRef<HTMLDivElement | null>(null);
  const scrollKey = `${threadRef.environmentId}:${threadRef.threadId}:${pinIndex}:${messages.length}`;

  useEffect(() => {
    const container = scrollContainerRef.current;
    const pinned = pinnedMessageRef.current;
    if (!container || !pinned) return;
    // Pin the last user prompt to the top of the viewport so prompt + answer are immediately visible.
    container.scrollTop = Math.max(0, pinned.offsetTop - 12);
  }, [scrollKey]);

  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);

  const canOperate = readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);

  const handleSend = async () => {
    const trimmed = draft.trim();
    if (!trimmed || sending || !canOperate) return;
    setSending(true);
    const result = await startThreadTurn({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        ...(shell?.modelSelection ? { modelSelection: shell.modelSelection } : {}),
        message: {
          messageId: newMessageId(),
          role: "user",
          text: trimmed,
          attachments: [],
        },
        runtimeMode: shell?.runtimeMode ?? DEFAULT_RUNTIME_MODE,
        interactionMode: shell?.interactionMode ?? DEFAULT_INTERACTION_MODE,
        dispatchMode: "start",
      },
    });
    setSending(false);
    if (result._tag === "Success") {
      setDraft("");
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt`Failed to send message`,
        description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
      });
    }
  };

  const isLoading = !projection && threadState.status === "empty";

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3.5 py-2">
        <span
          className="min-w-0 truncate text-xs font-medium text-foreground"
          dir={textDirection(title)}
        >
          {title}
        </span>
        <span className="shrink-0 text-3xs text-muted-foreground">
          <T>Hover preview</T>
        </span>
      </div>
      <div
        ref={scrollContainerRef}
        className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3.5 py-3 text-xs leading-relaxed"
      >
        {isLoading ? (
          <div className="py-8 text-center text-muted-foreground">
            <T>Loading thread…</T>
          </div>
        ) : messages.length === 0 ? (
          <div className="py-8 text-center text-muted-foreground">
            <T>No messages yet.</T>
          </div>
        ) : (
          messages.map((message, index) => {
            const isUser = message.role === "user";
            const isPinned = index === pinIndex;
            return (
              <div
                key={message.id}
                ref={isPinned ? pinnedMessageRef : undefined}
                className={cn(
                  "flex flex-col gap-1 rounded-md px-2.5 py-2",
                  isUser ? "border border-border/50 bg-muted/45" : "bg-transparent",
                  isPinned && isUser && "ring-1 ring-primary/30",
                )}
              >
                <span
                  className={cn(
                    "text-3xs font-medium",
                    isUser ? "text-info-foreground" : "text-muted-foreground/70",
                  )}
                >
                  {isUser ? <T>You</T> : <T>Agent</T>}
                </span>
                <div
                  className="wrap-break-word whitespace-pre-wrap text-foreground/90"
                  dir={markdownProseDirection(message.text)}
                >
                  {message.text}
                </div>
              </div>
            );
          })
        )}
      </div>
      {canOperate ? (
        <div className="flex shrink-0 items-end gap-2 border-t border-border/70 bg-muted/20 px-3 py-2">
          <textarea
            rows={2}
            value={draft}
            disabled={sending}
            placeholder={gt`Reply without opening thread… (Enter to send)`}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                closeSidebarThreadHoverPreview();
                return;
              }
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void handleSend();
              }
            }}
            className="min-h-9 max-h-28 min-w-0 flex-1 resize-none rounded-md border border-border/70 bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:border-ring"
          />
          <button
            type="button"
            aria-label={gt`Send message`}
            disabled={sending || draft.trim().length === 0}
            onClick={() => void handleSend()}
            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <SendHorizontalIcon className="size-3.5" />
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function SidebarThreadHoverPreviewPortal() {
  const active = useSidebarThreadHoverPreviewStore((state) => state.active);
  useEffect(() => () => closeSidebarThreadHoverPreview(), []);
  if (!active || typeof document === "undefined") return null;

  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const margin = 12;
  const left = Math.max(margin, active.anchorRight + 8);
  const availableWidth = viewportWidth - left - margin;
  // Never overlap the sidebar if there is no room to its right.
  if (availableWidth < 280) return null;
  const showMetadata = Boolean(active.metadataCard);
  const width = Math.min(availableWidth, showMetadata ? 960 : 720);
  const height = Math.min(Math.round(viewportHeight * 0.84), 820);
  const top = Math.min(
    Math.max(margin, active.anchorTop - 40),
    Math.max(margin, viewportHeight - height - margin),
  );

  return createPortal(
    <div
      data-testid="sidebar-thread-hover-preview"
      style={{ position: "fixed", left, top, width, height }}
      onPointerEnter={() => {
        stopPathGuard();
        useSidebarThreadHoverPreviewStore.setState({ pointerInside: true });
        active.keepTabOpen?.(true);
      }}
      onPointerLeave={(event) => {
        useSidebarThreadHoverPreviewStore.setState({ pointerInside: false });
        leaveSidebarThreadHoverPreview(event, "preview");
      }}
      className="z-50 flex overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl"
    >
      {showMetadata ? (
        <div className="w-56 shrink-0 overflow-y-auto overscroll-contain border-r border-border/70 px-3 py-2 lg:w-64">
          {active.metadataCard}
        </div>
      ) : null}
      <InteractiveThreadPreviewContent entry={active} />
    </div>,
    document.body,
  );
}
