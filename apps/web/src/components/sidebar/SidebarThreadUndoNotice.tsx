import { useAtomValue } from "@effect/atom-react";
import { msg, useMessages, plural, part } from "gt-react";
import { Undo2Icon } from "lucide-react";
import { useState } from "react";

import {
  type ThreadUndoHistoryEntry,
  threadUndoLabel,
  undoLatestThreadAction,
  undoThreadHistoryEntry,
  useThreadUndoNotice,
} from "../../hooks/showThreadUndoNotice";
import { shortcutLabelForCommand } from "../../keybindings";
import { cn } from "../../lib/utils";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { InlineButton } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SidebarMenuItem } from "../ui/sidebar";

const SHORT_SUMMARY = {
  Settled: ({ count }: { count: number }) =>
    msg`${plural(
      { count },
      {
        "=1": "Settled,",
        other: part`Settled ${{ count }},`,
      },
    )}`,
  Snoozed: ({ count }: { count: number }) =>
    msg`${plural(
      { count },
      {
        "=1": "Snoozed,",
        other: part`Snoozed ${{ count }},`,
      },
    )}`,
  Unpinned: ({ count }: { count: number }) =>
    msg`${plural(
      { count },
      {
        "=1": "Unpinned,",
        other: part`Unpinned ${{ count }},`,
      },
    )}`,
  Archived: ({ count }: { count: number }) =>
    msg`${plural(
      { count },
      {
        "=1": "Archived,",
        other: part`Archived ${{ count }},`,
      },
    )}`,
  Discarded: ({ count }: { count: number }) =>
    msg`${plural(
      { count },
      {
        "=1": "Discarded,",
        other: part`Discarded ${{ count }},`,
      },
    )}`,
};

const ACTION_LABEL = {
  Settled: msg("Settled"),
  Snoozed: msg("Snoozed"),
  Unpinned: msg("Unpinned"),
  Archived: msg("Archived"),
  Discarded: msg("Discarded"),
};

function ageLabel(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return "<1 min";
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`;
}

/** Mounted only while the popover is open, so the ages are current. */
function UndoHistory({ history }: { history: ThreadUndoHistoryEntry[] }) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const m = useMessages();
  const shortcut = shortcutLabelForCommand(keybindings, "thread.undo");
  return (
    <ul className="-mx-1 flex max-w-72 flex-col gap-0.5">
      {history.map((entry, index) => (
        <li key={entry.id}>
          <button
            type="button"
            className={cn(
              "flex w-full cursor-pointer justify-between gap-4 rounded-sm px-1 text-start hover:bg-accent hover:text-accent-foreground",
              index > 0 && "text-muted-foreground",
            )}
            onClick={() => undoThreadHistoryEntry(entry.id)}
          >
            <span className="min-w-0 truncate">
              {m(ACTION_LABEL[entry.action])}{" "}
              {entry.count > 1 ? `×${entry.count}` : entry.title && `“${entry.title}”`}
            </span>
            <span className="shrink-0 text-muted-foreground">
              {index === 0 && shortcut ? shortcut : ageLabel(entry.at)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Stays after the notice leaves; hovering it lists the undos, each one clickable. */
function UndoHistoryIndicator() {
  const history = useThreadUndoNotice((state) => state.notice?.history);
  const m = useMessages();
  if (!history) return null;
  return (
    // Takes the free space from whatever follows, so it sits right beside the update button. The
    // footer drags the desktop window, which would swallow the hover without no-drag.
    <SidebarMenuItem className="ms-auto flex shrink-0 [-webkit-app-region:no-drag] [&~li]:ms-0">
      {/* A popover, not a tooltip: screen readers skip tooltips, and these rows are clicked. */}
      <Popover>
        <PopoverTrigger
          openOnHover
          delay={0}
          render={
            <button
              type="button"
              aria-label={m(msg("Undo history"))}
              className="flex h-6 items-center gap-0.5 px-1 text-2xs text-sidebar-muted-foreground"
            />
          }
        >
          <Undo2Icon className="size-3.5" />
          {history.length}
        </PopoverTrigger>
        <PopoverPopup side="top" align="end" tooltipStyle>
          <UndoHistory history={history} />
        </PopoverPopup>
      </Popover>
    </SidebarMenuItem>
  );
}

/** Fills the free space in the sidebar footer's utility row, so it never moves or covers the list. */
export function SidebarThreadUndoNotice() {
  return (
    <>
      <UndoNoticeText />
      <UndoHistoryIndicator />
    </>
  );
}

function UndoNoticeText() {
  const notice = useThreadUndoNotice((state) => state.notice);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const m = useMessages();
  // Short enough to fit beside the utility icons; screen readers hear the full summary.
  const summary = notice?.visible ? m(SHORT_SUMMARY[notice.action]({ count: notice.count })) : null;

  // Keeps the last text on screen while it fades out, then unmounts on transitionend.
  const [shownSummary, setShownSummary] = useState(summary);
  if (summary && summary !== shownSummary) setShownSummary(summary);
  const text = summary ?? shownSummary;
  if (!text) return null;

  return (
    <SidebarMenuItem
      className="@container flex min-w-0 flex-1"
      aria-hidden={!summary}
      inert={!summary}
    >
      <div
        onTransitionEnd={(event) => {
          if (!summary && event.target === event.currentTarget) setShownSummary(null);
        }}
        // Reversed wrap: a summary that does not fit beside the undo button drops to a
        // second line that overflow hides, instead of truncating mid-word. Browse mode
        // reads the button first; the live announcement carries the full sentence.
        className={cn(
          "flex h-6 min-w-0 flex-1 flex-row-reverse flex-wrap gap-x-1 overflow-hidden text-2xs leading-6 whitespace-nowrap text-sidebar-muted-foreground transition-opacity duration-200 ease-out starting:opacity-0",
          !summary && "opacity-0",
        )}
      >
        <InlineButton className="min-w-0 shrink" onClick={undoLatestThreadAction}>
          {/* The icon's negative margin cancels its width, so beside the label it sits in
              clipped space; once the label is too wide it wraps away and the icon shows. */}
          <span className="flex h-6 min-w-0 flex-wrap justify-end overflow-hidden">
            <Undo2Icon className="-ml-4 h-6 w-4 @max-[1rem]:invisible" />
            <span>{threadUndoLabel(keybindings, m)}</span>
          </span>
        </InlineButton>
        <span>{text}</span>
      </div>
    </SidebarMenuItem>
  );
}
