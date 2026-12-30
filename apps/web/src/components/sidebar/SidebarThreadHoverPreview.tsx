import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { type PointerEvent, useEffect } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";

import { readPatchSettings } from "~/hooks/usePatchSettings";
import { isPreviewKeyHeld, subscribePreviewKey, useHoverModal } from "~/lib/hoverModals";
import { trackSafePolygon } from "~/lib/safePolygon";
import { ThreadPreviewChat } from "./ThreadPreviewChat";

export interface SidebarThreadHoverPreviewEntry {
  readonly threadRef: ScopedThreadRef;
  readonly row: HTMLElement;
  readonly anchorRight: number;
  readonly anchorTop: number;
  readonly onOpenThread: () => void;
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
/** The hovered row, whose preview opens once Ctrl is held. */
let hoveredEntry: SidebarThreadHoverPreviewEntry | null = null;

function stopPathGuard() {
  pathGuard?.stop();
  pathGuard = null;
}

/** Opens the row's preview, or waits for Ctrl when the Patches setting asks for it. */
export function openSidebarThreadHoverPreview(entry: SidebarThreadHoverPreviewEntry) {
  if (readPatchSettings().hoverPreviewsNeedCtrl && !isPreviewKeyHeld()) {
    closeSidebarThreadHoverPreview();
    hoveredEntry = entry;
    return;
  }
  hoveredEntry = entry;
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

subscribePreviewKey(() => {
  if (!readPatchSettings().hoverPreviewsNeedCtrl) return;
  const { active, pointerInside } = useSidebarThreadHoverPreviewStore.getState();
  const entry = hoveredEntry;
  if (isPreviewKeyHeld()) {
    if (!active && entry?.row.matches(":hover")) openSidebarThreadHoverPreview(entry);
  } else if (active && !pointerInside) {
    closeSidebarThreadHoverPreview();
    // Still on the row: the next Ctrl opens it again.
    hoveredEntry = entry;
  }
});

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
  hoveredEntry = null;
  const state = useSidebarThreadHoverPreviewStore.getState();
  state.active?.keepTabOpen?.(false);
  useSidebarThreadHoverPreviewStore.setState({ active: null, pointerInside: false });
}

/** The details card stands in for the preview, and like it waits for Ctrl. */
export function hidesSidebarDetailsCard() {
  return (
    useSidebarThreadHoverPreviewStore.getState().active !== null ||
    (readPatchSettings().hoverPreviewsNeedCtrl && !isPreviewKeyHeld())
  );
}

export function SidebarThreadHoverPreviewPortal() {
  const active = useSidebarThreadHoverPreviewStore((state) => state.active);
  useEffect(() => () => closeSidebarThreadHoverPreview(), []);
  useHoverModal(active !== null, closeSidebarThreadHoverPreview);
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
      className="z-50 flex flex-col overflow-hidden rounded-xl border border-border bg-background text-foreground shadow-2xl"
    >
      <ThreadPreviewChat
        key={scopedThreadKey(active.threadRef)}
        threadRef={active.threadRef}
        onOpenThread={() => {
          closeSidebarThreadHoverPreview();
          active.onOpenThread();
        }}
        onClose={closeSidebarThreadHoverPreview}
      />
    </div>,
    document.body,
  );
}
