import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CircleAlertIcon, CircleCheckIcon, HistoryIcon, InfoIcon } from "lucide-react";
import { useState } from "react";

import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { useHeaderNoticeHistory, type NoticeHistoryEntry } from "~/headerNoticeHistory";
import type { HeaderThreadNotice } from "~/headerThreadNotices";
import { resolveThreadOpenRoute } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import { useThreadShell } from "~/state/entities";
import { textDirection } from "~/textDirection";
import { revealThreadPopout } from "~/threadPopoutStore";

const toneIcon = {
  success: <CircleCheckIcon aria-hidden className="size-3.5 text-success-foreground" />,
  warning: <CircleAlertIcon aria-hidden className="size-3.5 text-warning-foreground" />,
  error: <CircleAlertIcon aria-hidden className="size-3.5 text-destructive-foreground" />,
  info: <InfoIcon aria-hidden className="size-3.5 text-info-foreground" />,
};

/** The time alone for today, with the day for anything older. */
const when = (at: number) => {
  const date = new Date(at);
  const time = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${date.toLocaleDateString(undefined, { day: "numeric", month: "short" })} ${time}`;
};

const rowClass = "flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-1.5 text-left text-xs";

function RowContent({ entry }: { entry: NoticeHistoryEntry }) {
  return (
    <>
      <span className="mt-px shrink-0">{toneIcon[entry.tone]}</span>
      <span className="flex min-w-0 flex-1 flex-col whitespace-normal wrap-anywhere">
        <span className="font-medium text-foreground">{entry.title}</span>
        {entry.description ? (
          <span className="text-muted-foreground" dir={textDirection(entry.description)}>
            {entry.description}
          </span>
        ) : null}
      </span>
      {entry.at ? (
        <span className="shrink-0 text-muted-foreground/70 tabular-nums">{when(entry.at)}</span>
      ) : null}
    </>
  );
}

function ThreadRow(props: {
  entry: NoticeHistoryEntry;
  threadRef: NonNullable<NoticeHistoryEntry["threadRef"]>;
  onOpened: () => void;
}) {
  const { entry, threadRef } = props;
  const router = useRouter();
  const shell = useThreadShell(threadRef);
  // A deleted or disconnected thread has nothing to open.
  if (!shell) {
    return (
      <div className={rowClass}>
        <RowContent entry={entry} />
      </div>
    );
  }
  return (
    <button
      type="button"
      className={cn(rowClass, "cursor-pointer hover:bg-foreground/8")}
      onClick={() => {
        props.onOpened();
        if (revealThreadPopout(threadRef)) return;
        void router.navigate({
          to: "/$environmentId/$threadId",
          params: resolveThreadOpenRoute(threadRef, shell, false),
        });
      }}
    >
      <RowContent entry={entry} />
    </button>
  );
}

/** The notice the header is showing leads the list, so its full text is the first thing to read. */
function withCurrentFirst(
  entries: ReadonlyArray<NoticeHistoryEntry>,
  current: HeaderThreadNotice | undefined,
): ReadonlyArray<NoticeHistoryEntry> {
  if (!current) return entries;
  const index = entries.findIndex(
    (entry) => entry.title === current.title && entry.description === current.description,
  );
  // Ten newer notifications can have pushed it out of the history while it is still up.
  const first = entries[index] ?? {
    title: current.title,
    description: current.description,
    tone: current.tone,
    at: 0,
    ...(current.completedThread ? { threadRef: current.completedThread } : {}),
  };
  return [first, ...entries.filter((_, other) => other !== index)].slice(0, 10);
}

/** A header button that lists the latest notifications on hover, whether or not one is up. */
export function HeaderNoticeHistory(props: { current?: HeaderThreadNotice | undefined }) {
  const gt = useGT();
  const entries = withCurrentFirst(useHeaderNoticeHistory(), props.current);
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        openOnHover
        delay={0}
        data-slot="header-notice-history"
        className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors [-webkit-app-region:no-drag] hover:bg-foreground/6 hover:text-foreground"
        aria-label={gt`Notification history`}
      >
        <HistoryIcon aria-hidden className="size-3.5" />
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="end" padding="none">
        <div className="flex w-[min(48rem,calc(100vw-4rem))] flex-col gap-0.5 p-1.5">
          {entries.length === 0 ? (
            <span className="px-2 py-1.5 text-muted-foreground text-xs">
              {gt`No notifications yet`}
            </span>
          ) : (
            entries.map((entry) =>
              entry.threadRef ? (
                <ThreadRow
                  key={`${entry.at}:${entry.threadRef.threadId}`}
                  entry={entry}
                  threadRef={entry.threadRef}
                  onOpened={() => setOpen(false)}
                />
              ) : (
                <div key={`${entry.at}:${entry.title}`} className={rowClass}>
                  <RowContent entry={entry} />
                </div>
              ),
            )
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
