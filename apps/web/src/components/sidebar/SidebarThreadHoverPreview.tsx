import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T } from "gt-react";
import { lazy, type PointerEvent, type ReactNode, Suspense, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";

import { ComposerHandleContext } from "~/composerHandleContext";
import { usePatchSetting } from "~/hooks/usePatchSettings";
import { trackSafePolygon } from "~/lib/safePolygon";
import { useQuietThreadShell } from "~/state/entities";
import { BackgroundThreadContext } from "../chat/backgroundThread";
import { InlineThreadTitleHistoryContext } from "../ThreadHoverCard";

const ChatView = lazy(() => import("../ChatView"));

export interface SidebarThreadHoverPreviewEntry {
  readonly threadRef: ScopedThreadRef;
  readonly anchorRight: number;
  readonly anchorTop: number;
  readonly onOpenThread: () => void;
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
    closeSidebarThreadHoverPreview();
    return;
  }
  useSidebarThreadHoverPreviewStore.setState({ active: entry });
  entry.keepTabOpen?.(true);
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

export function isSidebarHoverPreviewActive() {
  return useSidebarThreadHoverPreviewStore.getState().active !== null;
}

const loadingThread = (
  <p className="p-4 text-sm text-muted-foreground" role="status">
    <T>Loading thread…</T>
  </p>
);

const CHAT_PREVIEW_DWELL_MS = 125;

function DelayedThreadPreview({ entry }: { entry: SidebarThreadHoverPreviewEntry }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timeout = window.setTimeout(() => setReady(true), CHAT_PREVIEW_DWELL_MS);
    return () => window.clearTimeout(timeout);
  }, []);
  return (
    <div
      data-side-chat-pane
      className="flex min-h-0 min-w-0 flex-1 flex-col [--text-sm:0.8rem] [--text-base:0.9rem] [&_.composer-tiptap]:text-[calc(var(--font-size-prompt,0.875rem)*0.9)]"
    >
      {ready ? <InteractiveThreadPreviewContent entry={entry} /> : loadingThread}
    </div>
  );
}

function InteractiveThreadPreviewContent({ entry }: { entry: SidebarThreadHoverPreviewEntry }) {
  const { threadRef } = entry;
  const shell = useQuietThreadShell(threadRef);
  if (shell === null) return loadingThread;

  const openFull = () => {
    closeSidebarThreadHoverPreview();
    entry.onOpenThread();
  };
  return (
    <Suspense fallback={loadingThread}>
      <BackgroundThreadContext value>
        <ComposerHandleContext value={null}>
          <ChatView
            environmentId={threadRef.environmentId}
            threadId={threadRef.threadId}
            routeKind="server"
            embedded={{ hostRef: threadRef, openToolDiff: openFull, runShellCommand: openFull }}
            hoverPreview
            onCloseTab={closeSidebarThreadHoverPreview}
          />
        </ComposerHandleContext>
      </BackgroundThreadContext>
    </Suspense>
  );
}

export function SidebarThreadHoverPreviewPortal() {
  const active = useSidebarThreadHoverPreviewStore((state) => state.active);
  const showThreadPreviewDetails = usePatchSetting("showThreadPreviewDetails");
  useEffect(() => () => closeSidebarThreadHoverPreview(), []);
  if (!active || typeof document === "undefined") return null;

  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const margin = 12;
  const left = Math.max(margin, active.anchorRight + 8);
  const availableWidth = viewportWidth - left - margin;
  // Never overlap the sidebar if there is no room to its right.
  if (availableWidth < 280) return null;
  const width = Math.min(availableWidth, 960);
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
      }}
      onPointerLeave={(event) => {
        useSidebarThreadHoverPreviewStore.setState({ pointerInside: false });
        leaveSidebarThreadHoverPreview(event, "preview");
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing)
          return;
        event.preventDefault();
        event.stopPropagation();
        closeSidebarThreadHoverPreview();
      }}
      className="z-50 flex flex-col overflow-hidden rounded-xl border border-border bg-background text-foreground shadow-2xl"
    >
      {showThreadPreviewDetails && active.metadataCard ? (
        <div
          data-testid="sidebar-thread-preview-details"
          className="@container max-h-[30%] shrink-0 overflow-y-auto overscroll-contain border-b border-border bg-muted/45 px-3 sm:px-5 [&>[data-thread-hover-card]]:max-w-none [&_[data-thread-hover-metadata]]:@sm:grid-cols-2 [&_[data-thread-hover-metadata]]:@xl:grid-cols-3 [&_[data-thread-preview-description]]:col-span-full"
        >
          <InlineThreadTitleHistoryContext value>
            {active.metadataCard}
          </InlineThreadTitleHistoryContext>
        </div>
      ) : null}
      <DelayedThreadPreview key={scopedThreadKey(active.threadRef)} entry={active} />
    </div>,
    document.body,
  );
}
