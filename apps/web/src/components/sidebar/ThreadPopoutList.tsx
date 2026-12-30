import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { AppWindowIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useState } from "react";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { useQuietThreadShell } from "../../state/entities";
import { revealThreadPopout, useThreadPopoutStore } from "../../threadPopoutStore";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useThreadSummaryTitle } from "./threadSummaryStore";

/** The narrowest a title may get before its window moves to the menu. */
const MIN_TITLE_WIDTH = 88;
const MENU_BUTTON_WIDTH = 44;
const GAP = 4;

function visibleCount(count: number, width: number): number {
  const fitting = (room: number) => Math.max(0, Math.floor((room + GAP) / (MIN_TITLE_WIDTH + GAP)));
  return fitting(width) >= count ? count : fitting(width - MENU_BUTTON_WIDTH - GAP);
}

function useThreadTitle(threadRef: ScopedThreadRef): string {
  const title = useQuietThreadShell(threadRef)?.title ?? "";
  return useThreadSummaryTitle(threadRef.environmentId, threadRef.threadId) ?? title;
}

function ThreadPopoutButton({
  threadRef,
  onBackdrop,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly onBackdrop: boolean;
}) {
  const title = useThreadTitle(threadRef);
  const gt = useGT();
  return (
    <SharedTooltipTrigger
      render={
        <Button
          aria-label={gt`Show window: ${title}`}
          className={cn(
            "min-w-0 max-w-48 flex-1 shrink [-webkit-app-region:no-drag]",
            onBackdrop && "relative top-auto translate-y-0",
          )}
          onClick={() => revealThreadPopout(threadRef)}
          size="compact"
          variant={onBackdrop ? "media-navigation" : "ghost"}
        />
      }
      label={title}
      side="bottom"
    >
      <AppWindowIcon />
      <span className="min-w-0 truncate">{title}</span>
    </SharedTooltipTrigger>
  );
}

function ThreadPopoutMenuItem({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const title = useThreadTitle(threadRef);
  return (
    <MenuItem onClick={() => revealThreadPopout(threadRef)}>
      <AppWindowIcon />
      <span className="min-w-0 truncate">{title}</span>
    </MenuItem>
  );
}

/** The threads that are open in their own windows. Choosing one brings its window forward. */
export function ThreadPopoutList({ onBackdrop }: { readonly onBackdrop: boolean }) {
  const popouts = useThreadPopoutStore((state) => state.popouts);
  const [width, setWidth] = useState(0);
  const gt = useGT();
  if (popouts.length === 0) return null;
  const visible = visibleCount(popouts.length, width);
  const rest = popouts.slice(visible);
  const menuLabel = visible === 0 ? gt`Open thread windows` : gt`More open thread windows`;
  return (
    <div
      className="flex h-7 min-w-11 flex-1 basis-0 items-center gap-1"
      data-thread-popout-list
      ref={(element) => {
        if (!element) return;
        return observeResize(element, ([entry]) => {
          if (entry) setWidth(entry.contentRect.width);
        });
      }}
    >
      {popouts.slice(0, visible).map(({ key, threadRef }) => (
        <ThreadPopoutButton key={key} threadRef={threadRef} onBackdrop={onBackdrop} />
      ))}
      {rest.length > 0 ? (
        <Menu>
          <SharedTooltipTrigger
            render={
              <MenuTrigger
                render={
                  <Button
                    aria-label={menuLabel}
                    className={cn(
                      "w-11 [-webkit-app-region:no-drag]",
                      onBackdrop && "relative top-auto translate-y-0",
                    )}
                    size="compact"
                    variant={onBackdrop ? "media-navigation" : "ghost"}
                  />
                }
              />
            }
            label={menuLabel}
            side="bottom"
          >
            {visible === 0 ? <AppWindowIcon /> : null}
            {visible === 0 ? rest.length : `+${rest.length}`}
          </SharedTooltipTrigger>
          <MenuPopup align="start" className="max-w-80">
            {rest.map(({ key, threadRef }) => (
              <ThreadPopoutMenuItem key={key} threadRef={threadRef} />
            ))}
          </MenuPopup>
        </Menu>
      ) : null}
    </div>
  );
}
