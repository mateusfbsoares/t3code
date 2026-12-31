import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { T } from "gt-react";
import { useEffect, useState, type RefObject } from "react";

import { ThreadGroupPath } from "../ThreadGroupPath";

/** The thread row under the target. Group headers, drafts and empty space have none. */
function hoveredThreadKey(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  // A side chat listed inside a row counts as its thread.
  const item = target.closest<HTMLElement>("[data-thread-item]");
  return (
    item?.dataset.threadItem ??
    target.closest<HTMLElement>("[data-sidebar-row]")?.dataset.sidebarRow ??
    null
  );
}

/**
 * Below the tabs: the group and subgroup of the hovered thread, else of the open one. It keeps the
 * hover to itself, so moving over the list renders this line and never the sidebar. Its height never
 * changes, so the list does not move.
 */
export function SidebarThreadPath({
  listRef,
  openThreadKey,
  threadOf,
}: {
  listRef: RefObject<HTMLElement | null>;
  openThreadKey: string | null;
  threadOf: (key: string) => EnvironmentThreadShell | undefined;
}) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const over = (event: PointerEvent) => {
      if (event.pointerType !== "touch") setHoveredKey(hoveredThreadKey(event.target));
    };
    const leave = () => setHoveredKey(null);
    list.addEventListener("pointerover", over);
    list.addEventListener("pointerleave", leave);
    return () => {
      list.removeEventListener("pointerover", over);
      list.removeEventListener("pointerleave", leave);
    };
  }, [listRef]);

  const hovered = hoveredKey === null ? undefined : threadOf(hoveredKey);
  const thread = hovered ?? (openThreadKey === null ? undefined : threadOf(openThreadKey));
  return (
    <div data-testid="sidebar-thread-path" className="mt-1.5 h-4.5 px-1.5 text-xs leading-4.5">
      {thread?.group ? (
        <ThreadGroupPath thread={thread} />
      ) : thread ? (
        <span className="text-sidebar-muted-foreground/60">
          <T>No group</T>
        </span>
      ) : null}
    </div>
  );
}
