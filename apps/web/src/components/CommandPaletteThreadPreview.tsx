import {
  findSearchTokenRanges,
  splitSearchText,
  type SearchRange,
} from "@t3tools/shared/paletteSearch";
import * as Option from "effect/Option";
import { T } from "gt-react";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "zustand";
import { cn } from "~/lib/utils";
import { useEnvironmentThread } from "~/state/threads";
import { readThreadShell, useQuietThreadShell } from "~/state/entities";
import { isThreadPoppedOut } from "~/threadPopoutStore";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { markdownProseDirection, textDirection } from "~/textDirection";
import {
  findHighlightedCommandPaletteItem,
  type CommandPaletteActionItem,
  type CommandPaletteGroup,
} from "./CommandPalette.logic";
import type { createPaletteHighlight } from "./CommandPaletteResults";
import { readThreadSummaryTitle, useThreadSummaryTitle } from "./sidebar/threadSummaryStore";

const PREVIEW_MESSAGES = 10;

type PaletteHighlight = ReturnType<typeof createPaletteHighlight>;

function HighlightedPreviewText({
  text,
  ranges,
}: {
  text: string;
  ranges: ReadonlyArray<SearchRange>;
}) {
  if (ranges.length === 0) return <>{text}</>;
  return (
    <>
      {splitSearchText(text, ranges).map((part) =>
        part.highlighted ? (
          <mark
            className="rounded-xs bg-warning/25 px-0.5 font-semibold text-foreground"
            key={part.start}
          >
            {part.text}
          </mark>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

function ThreadPreviewBody({ item, query }: { item: CommandPaletteActionItem; query: string }) {
  const threadRef = item.threadRef!;
  const threadState = useEnvironmentThread(threadRef.environmentId, threadRef.threadId);
  const shell = useQuietThreadShell(threadRef);
  const summaryTitle = useThreadSummaryTitle(threadRef.environmentId, threadRef.threadId);
  const projection = Option.getOrUndefined(threadState.data);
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

  const sourceMessages = projection?.messages;
  const { messages, positionById } = useMemo(() => {
    const messages = (sourceMessages ?? []).filter(
      (message) =>
        (message.role === "user" || message.role === "assistant") && message.text.trim().length > 0,
    );
    return {
      messages,
      positionById: new Map<string, number>(messages.map((message, index) => [message.id, index])),
    };
  }, [sourceMessages]);

  const matchId = item.threadContentMatch?.id;
  const trimmedQuery = query.trim();

  let targetIndex = -1;
  if (matchId) {
    targetIndex = positionById.get(matchId) ?? -1;
  }
  if (targetIndex === -1 && trimmedQuery.length > 0) {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (findSearchTokenRanges(messages[index]!.text, trimmedQuery).length > 0) {
        targetIndex = index;
        break;
      }
    }
  }
  if (targetIndex === -1 && messages.length > 0) {
    targetIndex = messages.length - 1;
  }

  // If the matched message is an agent reply, scroll to the preceding user prompt so both stay in view.
  const scrollIndex =
    targetIndex > 0 &&
    messages[targetIndex]?.role === "assistant" &&
    messages[targetIndex - 1]?.role === "user"
      ? targetIndex - 1
      : targetIndex;

  const scrollKey = `${threadRef.environmentId}:${threadRef.threadId}:${scrollIndex}:${messages.length}`;
  const scrollTargetRef = useRef<HTMLDivElement | null>(null);
  const [expansion, setExpansion] = useState({ key: "", before: 0, after: 0 });
  const expansionKey = `${scrollKey}:${trimmedQuery}`;
  const before = expansion.key === expansionKey ? expansion.before : 0;
  const after = expansion.key === expansionKey ? expansion.after : 0;
  const initialStart = Math.max(0, Math.min(scrollIndex - 3, messages.length - PREVIEW_MESSAGES));
  const start = Math.max(0, initialStart - before);
  const end = Math.min(messages.length, initialStart + PREVIEW_MESSAGES + after);

  useEffect(() => {
    scrollTargetRef.current?.scrollIntoView({
      block: scrollIndex === messages.length - 1 ? "end" : "start",
      behavior: "instant",
    });
  }, [scrollKey, scrollIndex, messages.length]);

  const isLoading = !projection && threadState.status === "empty";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3.5 py-2.5">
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
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3.5 py-3 text-xs leading-relaxed">
        {isLoading ? (
          <div className="py-6 text-center text-muted-foreground">
            <T>Loading thread…</T>
          </div>
        ) : messages.length === 0 ? (
          <div className="py-6 text-center text-muted-foreground">
            <T>No messages to preview.</T>
          </div>
        ) : (
          <>
            {start > 0 ? (
              <button
                type="button"
                className="shrink-0 cursor-pointer text-muted-foreground hover:text-foreground"
                onClick={() =>
                  setExpansion({ key: expansionKey, before: before + PREVIEW_MESSAGES, after })
                }
              >
                <T>Show earlier messages</T>
              </button>
            ) : null}
            {messages.slice(start, end).map((message, offset) => {
              const index = start + offset;
              const isTarget = index === targetIndex;
              const isPairedPrompt = index === scrollIndex && scrollIndex !== targetIndex;
              const ranges =
                trimmedQuery.length > 0 ? findSearchTokenRanges(message.text, trimmedQuery) : [];
              const isUser = message.role === "user";
              return (
                <div
                  key={message.id}
                  ref={index === scrollIndex ? scrollTargetRef : undefined}
                  className={cn(
                    "flex flex-col gap-1 rounded-md px-2.5 py-2",
                    isUser ? "bg-muted/45 border border-border/50" : "bg-transparent",
                    (isTarget || isPairedPrompt) && "ring-1 ring-primary/35 bg-primary/5",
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
                    <HighlightedPreviewText text={message.text} ranges={ranges} />
                  </div>
                </div>
              );
            })}
            {end < messages.length ? (
              <button
                type="button"
                className="shrink-0 cursor-pointer text-muted-foreground hover:text-foreground"
                onClick={() =>
                  setExpansion({ key: expansionKey, before, after: after + PREVIEW_MESSAGES })
                }
              >
                <T>Show later messages</T>
              </button>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

export function CommandPaletteThreadPreview({
  groups,
  highlight,
  highlightsFirstRow,
  firstItemValue,
  query,
}: {
  groups: ReadonlyArray<CommandPaletteGroup>;
  highlight: PaletteHighlight;
  highlightsFirstRow: boolean;
  firstItemValue: string | undefined;
  query: string;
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
  return <ThreadPreviewBody item={item} query={query} />;
}
