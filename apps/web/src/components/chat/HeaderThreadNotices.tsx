import { useGT } from "gt-react";
import { CheckCheckIcon, ChevronDownIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { HeaderNoticeHistory } from "~/components/chat/HeaderNoticeHistory";
import { useThreadLines } from "~/components/sidebar/threadSummaryStore";
import { ThreadHoverCard, ThreadHoverCardTrigger } from "~/components/ThreadHoverCard";
import { Button } from "~/components/ui/button";
import {
  headerThreadNotices,
  useHeaderThreadNotices,
  type HeaderThreadNotice,
} from "~/headerThreadNotices";
import { useThreadShell } from "~/state/entities";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

const toneClass: Record<HeaderThreadNotice["tone"], string> = {
  success: "border-success/24 bg-success/8",
  warning: "border-warning/32 bg-warning/10",
  error: "border-destructive/32 bg-destructive/8",
  info: "border-info/24 bg-info/8",
};

function CompletedThreadPreview({
  thread,
}: {
  thread: NonNullable<ReturnType<typeof useThreadShell>>;
}) {
  const { title, description } = useThreadLines(thread);
  return (
    <ThreadHoverCard title={title ?? thread.title}>
      {description ? (
        <p className="min-w-0 wrap-anywhere whitespace-normal" dir={textDirection(description)}>
          {description}
        </p>
      ) : null}
    </ThreadHoverCard>
  );
}

function NoticeRow(props: {
  notice: HeaderThreadNotice;
  className?: string;
  onOpened?: () => void;
}) {
  const gt = useGT();
  const { notice } = props;
  // Read live: a thread can settle itself before this notice shows, or be settled after.
  const shell = useThreadShell(notice.completedThread ?? null);
  const settled = shell?.settledOverride === "settled";
  const open = () => {
    headerThreadNotices.close(notice.id);
    props.onOpened?.();
    notice.open?.();
  };
  const content = (
    <>
      <span className="shrink-0">{notice.icon}</span>
      <span className="min-w-0 truncate font-medium text-foreground">{notice.title}</span>
      {settled ? (
        <span className="flex shrink-0 items-center gap-0.5 rounded-full bg-foreground/10 px-1.5 font-medium text-[11px] text-foreground leading-4">
          <CheckCheckIcon aria-hidden className="size-3" />
          {gt`Settled`}
        </span>
      ) : null}
      {notice.description ? (
        <span className="min-w-0 truncate text-muted-foreground">{notice.description}</span>
      ) : null}
    </>
  );
  const openButton = notice.open ? (
    <button
      type="button"
      className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-left"
      aria-label={`${notice.title}${settled ? `, ${gt`Settled`}` : ""}: ${notice.description}`}
      onClick={open}
    >
      {content}
    </button>
  ) : null;
  return (
    <div
      data-header-thread-notice={notice.tone}
      className={cn(
        "flex h-6 min-w-0 items-center gap-1 rounded-full border pr-1 pl-2 text-xs",
        toneClass[notice.tone],
        props.className,
      )}
    >
      {openButton ? (
        <ThreadHoverCardTrigger
          render={openButton}
          side="bottom"
          align="end"
          delay={0}
          disabled={!notice.completedThread}
          card={
            shell ? (
              <CompletedThreadPreview thread={shell} />
            ) : (
              <ThreadHoverCard title={notice.description} />
            )
          }
        />
      ) : (
        <span
          role="status"
          title={notice.description ? `${notice.title}: ${notice.description}` : notice.title}
          className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden"
        >
          {content}
        </span>
      )}
      {notice.actionProps ? (
        <button
          type="button"
          {...notice.actionProps}
          className={cn(
            "flex h-4.5 shrink-0 cursor-pointer items-center rounded-full px-1.5 font-medium text-[11px] text-foreground/85 transition-colors hover:bg-foreground/10 hover:text-foreground",
            notice.actionProps.className,
          )}
        />
      ) : null}
      <button
        type="button"
        className="flex size-4.5 shrink-0 items-center justify-center rounded-full text-muted-foreground/70 transition-colors hover:bg-foreground/8 hover:text-foreground"
        aria-label={gt`Dismiss`}
        onClick={() => headerThreadNotices.close(notice.id)}
      >
        <XIcon className="size-3" />
      </button>
    </div>
  );
}

/** Thread completions and requests, in the empty part of the chat header instead of a toast. */
export function HeaderThreadNotices(props: { className?: string }) {
  const gt = useGT();
  const notices = useHeaderThreadNotices();
  const [expanded, setExpanded] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- counts mounted headers so the coordinator falls back to toasts when none can show notices
  useEffect(() => headerThreadNotices.registerHost(), []);
  const [newest, ...older] = notices;
  // One tree with or without a notice, so the history stays open when one arrives or goes.
  return (
    <div
      data-slot={newest ? "header-thread-notices" : undefined}
      className={cn(
        "relative flex items-center gap-1 [-webkit-app-region:no-drag]",
        // Everything the title leaves free, and never squeezed out by a long one.
        newest ? "min-w-[min(16rem,35%)] flex-1" : "shrink-0",
        props.className,
      )}
    >
      {newest ? <NoticeRow notice={newest} className="flex-1" /> : null}
      {older.length > 0 ? (
        <div
          className="relative shrink-0"
          onPointerEnter={() => setExpanded(true)}
          onPointerLeave={() => setExpanded(false)}
        >
          <button
            type="button"
            className="flex h-6 shrink-0 items-center gap-0.5 rounded-full border border-border/60 pr-1.5 pl-2 text-muted-foreground text-xs transition-colors hover:bg-foreground/6 hover:text-foreground"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {gt`${older.length} more`}
            <ChevronDownIcon
              className={cn("size-3 transition-transform", expanded && "rotate-180")}
            />
          </button>
          {expanded ? (
            <div className="absolute top-full right-0 z-50 pt-1 [-webkit-app-region:no-drag]">
              <div className="dropdown-glass flex w-max max-w-[28rem] flex-col gap-1 rounded-lg p-1.5 text-popover-foreground shadow-[0_16px_40px_-18px_rgb(0_0_0/55%)] dark:shadow-[0_18px_44px_-18px_rgb(0_0_0/80%)]">
                {older.map((notice) => (
                  <NoticeRow key={notice.id} notice={notice} onOpened={() => setExpanded(false)} />
                ))}
                <Button
                  size="xs"
                  variant="ghost-muted"
                  className="self-end"
                  onClick={() => {
                    setExpanded(false);
                    headerThreadNotices.closeAll();
                  }}
                >
                  {gt`Dismiss all`}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
      <HeaderNoticeHistory current={newest} />
    </div>
  );
}
