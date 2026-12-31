import { MessageSquareTextIcon } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import { getThreadAnnotations, subscribeThreadAnnotations } from "~/lib/threadHighlights";
import { PreviewCard, PreviewCardPopup, PreviewCardTrigger } from "../ui/preview-card";

const OPEN_DELAY_MS = 100;
const CLOSE_DELAY_MS = 180;

/**
 * How many highlights and notes a thread holds: the number on its Thread notes tab. Hovering it
 * lists them beside the card.
 */
export function ThreadNotesCount({
  threadKey,
  onOpenChange,
}: {
  threadKey: string;
  onOpenChange?: ((open: boolean) => void) | undefined;
}) {
  const annotations = useSyncExternalStore(
    subscribeThreadAnnotations,
    () => getThreadAnnotations(threadKey),
    () => getThreadAnnotations(null),
  );
  const [open, setOpen] = useState(false);
  if (annotations.length === 0) return null;
  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };
  return (
    <PreviewCard open={open} onOpenChange={handleOpenChange}>
      <PreviewCardTrigger
        delay={OPEN_DELAY_MS}
        closeDelay={CLOSE_DELAY_MS}
        render={
          <span
            data-testid="sidebar-thread-notes-count"
            className="pointer-events-auto mr-1 inline-flex shrink-0 items-center gap-0.5 text-2xs leading-none font-medium tabular-nums text-warning"
          />
        }
      >
        <MessageSquareTextIcon className="size-3" />
        {annotations.length}
      </PreviewCardTrigger>
      <PreviewCardPopup
        side="right"
        align="start"
        sideOffset={8}
        className="max-h-96 w-72 overflow-y-auto p-2"
        data-testid="sidebar-thread-notes-preview"
        // Portalled, but React still bubbles these to the row, which would open the thread.
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.stopPropagation()}
      >
        <ul className="flex flex-col gap-2 text-left text-xs leading-snug break-words">
          {annotations.map((item) => (
            <li key={item.id}>
              {item.kind === "highlight" ? (
                <p className="line-clamp-4 border-l-2 border-warning pl-1.5 text-muted-foreground">
                  {item.text}
                </p>
              ) : null}
              {item.comment ? <p className="mt-1 whitespace-pre-wrap">{item.comment}</p> : null}
            </li>
          ))}
        </ul>
      </PreviewCardPopup>
    </PreviewCard>
  );
}
