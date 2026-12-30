import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { MessageId } from "@t3tools/contracts/baseSchemas";
import { T } from "gt-react";
import { useDeferredValue, useState } from "react";
import { useStore } from "zustand";

import { readThreadShell, useQuietThreadShell } from "~/state/entities";
import { textDirection } from "~/textDirection";
import { isThreadPoppedOut } from "~/threadPopoutStore";
import {
  findHighlightedCommandPaletteItem,
  type CommandPaletteActionItem,
  type CommandPaletteGroup,
} from "./CommandPalette.logic";
import type { createPaletteHighlight } from "./CommandPaletteResults";
import {
  createPreviewThreadFind,
  findForMessageMatch,
  PreviewThreadFindContext,
} from "./chat/threadFindStore";
import { ThreadPreviewChat } from "./sidebar/ThreadPreviewChat";
import { readThreadSummaryTitle, useThreadSummaryTitle } from "./sidebar/threadSummaryStore";

type PaletteHighlight = ReturnType<typeof createPaletteHighlight>;

/** Shows at once; the conversation below it loads after a short dwell. */
function ThreadPreviewTitle({ item }: { item: CommandPaletteActionItem }) {
  const threadRef = item.threadRef!;
  const shell = useQuietThreadShell(threadRef);
  const summaryTitle = useThreadSummaryTitle(threadRef.environmentId, threadRef.threadId);
  const title =
    summaryTitle ?? (typeof item.title === "string" ? item.title : (item.searchTitle ?? "Thread"));
  const parentThreadId =
    shell?.lineage.sideChat === true && !isThreadPoppedOut(threadRef)
      ? shell.lineage.parentThreadId
      : null;
  const parentTitle =
    parentThreadId !== null
      ? (readThreadSummaryTitle(threadRef.environmentId, parentThreadId) ??
        readThreadShell(scopeThreadRef(threadRef.environmentId, parentThreadId))?.title ??
        null)
      : null;
  return (
    <div
      data-testid="command-palette-preview-title"
      className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3.5 py-2.5"
    >
      <span className="flex min-w-0 items-center gap-1.5">
        {parentTitle ? (
          <>
            <span
              className="max-w-[40%] shrink-0 truncate text-3xs text-muted-foreground"
              title={parentTitle}
              dir={textDirection(parentTitle)}
            >
              {parentTitle}
            </span>
            <span aria-hidden className="shrink-0 text-3xs text-muted-foreground/50">
              /
            </span>
          </>
        ) : null}
        <span
          className="min-w-0 truncate text-xs font-medium text-foreground"
          dir={textDirection(title)}
        >
          {title}
        </span>
      </span>
      <span className="shrink-0 text-3xs text-muted-foreground">
        <T>Enter to open</T>
      </span>
    </div>
  );
}

/** Starts the preview on the message a search matched, highlighted, as opening the result does. */
function MatchedThreadPreviewChat({
  item,
  onOpen,
  onClose,
}: {
  item: CommandPaletteActionItem;
  onOpen: () => void;
  onClose: () => void;
}) {
  const threadRef = item.threadRef!;
  const match = item.threadContentMatch;
  const [find] = useState(() =>
    match?.id
      ? createPreviewThreadFind(
          scopedThreadKey(threadRef),
          findForMessageMatch(
            {
              snippet: match.snippet,
              messageId: MessageId.make(match.id),
              ...(match.quality === undefined ? {} : { quality: match.quality }),
            },
            match.query,
          ),
        )
      : null,
  );
  return (
    <PreviewThreadFindContext value={find}>
      <ThreadPreviewChat threadRef={threadRef} onOpenThread={onOpen} onClose={onClose} />
    </PreviewThreadFindContext>
  );
}

export function CommandPaletteThreadPreview({
  groups,
  highlight,
  highlightsFirstRow,
  firstItemValue,
  onOpenItem,
  onClose,
}: {
  groups: ReadonlyArray<CommandPaletteGroup>;
  highlight: PaletteHighlight;
  highlightsFirstRow: boolean;
  firstItemValue: string | undefined;
  onOpenItem: (item: CommandPaletteActionItem) => void;
  onClose: () => void;
}) {
  const highlightedValue = useStore(highlight, ({ value }) =>
    value === null && highlightsFirstRow ? (firstItemValue ?? null) : value,
  );
  const previewValue = useDeferredValue(highlightedValue);
  const item = findHighlightedCommandPaletteItem(groups, previewValue);
  if (!item || item.kind !== "action" || !item.threadRef) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-xs text-muted-foreground">
        <T>Highlight a thread to preview it.</T>
      </div>
    );
  }
  const match = item.threadContentMatch;
  return (
    <div data-testid="command-palette-thread-preview" className="flex min-h-0 flex-1 flex-col">
      <ThreadPreviewTitle item={item} />
      <MatchedThreadPreviewChat
        // Remounts per thread and match, which restarts the dwell.
        key={JSON.stringify([scopedThreadKey(item.threadRef), match?.id, match?.id && match.query])}
        item={item}
        onOpen={() => onOpenItem(item)}
        onClose={onClose}
      />
    </div>
  );
}
