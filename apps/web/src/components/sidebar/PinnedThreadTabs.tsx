import { isWindowInView, subscribeWindowInView } from "~/lib/documentActivity";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useParams, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { InboxIcon, PinIcon, TriangleAlertIcon, XIcon, ZapIcon } from "lucide-react";
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { readLocalApi } from "~/localApi";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import {
  deskBadge,
  nowBadge,
  type NowEntry,
  type NowLevel,
  sortNowEntries,
} from "../../nowThreads.logic";
import {
  changeNowThread,
  type DeskNowItem,
  useDeskNowItems,
  useNowThreadsPolling,
  useNowThreadsStore,
} from "../../nowThreadsStore";
import { unpinThreadTab, usePinnedThreadTabsStore } from "../../pinnedThreadTabsStore";
import { useQuietThreadShell, useThreadRefs, useThreadShell } from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useUiStateStore } from "../../uiStateStore";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  closeSidebarThreadHoverPreview,
  leaveSidebarThreadHoverPreview,
  openSidebarThreadHoverPreview,
} from "./SidebarThreadHoverPreview";
import { resolveSidebarThreadStatus, TopStatusIcon } from "./SidebarThreadRow";

/** Minimum width per tab when there are several columns. */
const MIN_TAB_WIDTH = 96;
/** A single column may be narrower; below this the whole list becomes one button. */
const MIN_SINGLE_TAB_WIDTH = 48;
const GAP = 2;
const TAB_HEIGHT = 16;
/** The header backdrop fades out below these rows, where white text would be unreadable. */
const BACKDROP_ROWS = 2;

/** Stacks tabs top to bottom first, so each keeps as much width (and title) as possible. */
export function layoutTabs(
  count: number,
  width: number,
  height: number,
): { readonly cols: number; readonly rows: number; readonly visible: number } {
  const rows = Math.max(1, Math.floor((height + GAP) / (TAB_HEIGHT + GAP)));
  const maxCols =
    width < MIN_SINGLE_TAB_WIDTH
      ? 0
      : Math.max(1, Math.floor((width + GAP) / (MIN_TAB_WIDTH + GAP)));
  const capacity = maxCols * rows;
  if (count <= capacity) {
    return { cols: Math.ceil(count / rows), rows: Math.min(rows, count), visible: count };
  }
  // The overflow menu takes the last cell.
  return { cols: maxCols, rows, visible: Math.max(0, capacity - 1) };
}

function useThreadTitle(threadRef: ScopedThreadRef): string {
  return useQuietThreadShell(threadRef)?.title ?? "";
}

/** Colors that differ from the sidebar rows: anything waiting on you is indigo, a wait is faint blue. */
const NEEDS_YOU_CLASS = "text-indigo-600 dark:text-indigo-300";
const TAB_STATUS_CLASS: Partial<Record<string, string>> = {
  approval: NEEDS_YOU_CLASS,
  input: NEEDS_YOU_CLASS,
  action: NEEDS_YOU_CLASS,
  waiting: "text-info-foreground/55",
};

/** The thread's status at the right edge of its tab. Nothing for a read, idle thread. */
function PinnedThreadTabStatus({
  threadRef,
  className,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly className?: string;
}) {
  // The live shell: the quiet one holds recorded opens, so "Done" would outlive reading it.
  const shell = useThreadShell(threadRef);
  const gt = useGT();
  const localLastVisitedAt = useUiStateStore(
    (state) => state.threadLastVisitedAtById[scopedThreadKey(threadRef)],
  );
  if (shell === null) return null;
  const { topStatus } = resolveSidebarThreadStatus(
    shell,
    resolveThreadLastVisitedAt(shell.lastVisitedAt, localLastVisitedAt),
    null,
    gt,
  );
  if (topStatus === null) return null;
  return (
    <span
      role="img"
      aria-label={topStatus.label}
      className={cn(
        "ml-auto flex shrink-0 pl-1",
        TAB_STATUS_CLASS[topStatus.icon] ?? topStatus.className,
        className,
      )}
      data-pinned-tab-status={topStatus.icon}
    >
      <TopStatusIcon
        icon={topStatus.icon}
        className={cn(
          "size-2.5 translate-y-0",
          topStatus.icon === "working" && "animate-spin motion-reduce:animate-none",
        )}
      />
    </span>
  );
}

const NOW_TAB_CLASS: Record<Exclude<NowLevel, "later">, string> = {
  late: "bg-destructive font-semibold text-white hover:bg-destructive/90",
  now: "bg-destructive/20 font-semibold text-destructive-foreground ring-1 ring-inset ring-destructive inset-shadow-[3px_0_0_var(--destructive)] hover:bg-destructive/30",
  soon: "bg-destructive/8 font-medium text-destructive-foreground/85 ring-1 ring-inset ring-destructive/40 hover:bg-destructive/15",
};

/** The dot that marks a window closing right now. */
function NowDot() {
  return (
    <span
      aria-hidden
      className="size-1.5 shrink-0 animate-status-pulse rounded-full bg-destructive motion-reduce:animate-none"
    />
  );
}

const CLOCK_STEP_MS = 15_000;
const readClock = () => Math.floor(Date.now() / CLOCK_STEP_MS) * CLOCK_STEP_MS;

function subscribeClock(onTick: () => void) {
  let timer: ReturnType<typeof setInterval> | undefined;
  const sync = () => {
    if (!isWindowInView(window)) {
      clearInterval(timer);
      timer = undefined;
    } else if (timer === undefined) {
      onTick();
      timer = setInterval(onTick, CLOCK_STEP_MS);
    }
  };
  const unsubscribe = subscribeWindowInView(sync, window);
  sync();
  return () => {
    clearInterval(timer);
    unsubscribe();
  };
}

/** Right-click on a "Now" tab: take the thread out. */
async function showNowTabMenu(event: ReactMouseEvent, threadId: string, label: string) {
  event.preventDefault();
  event.stopPropagation();
  const api = readLocalApi();
  if (!api) return;
  const clicked = await api.contextMenu.show([{ id: "unmark-now", label }], {
    x: event.clientX,
    y: event.clientY,
  });
  if (clicked === "unmark-now") changeNowThread("remove", threadId);
}

/** A settled or deleted thread has nothing left to hurry for. */
function NowThreadWatcher({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const shell = useQuietThreadShell(threadRef);
  const settledOrDeleted =
    shell !== null && (shell.settledOverride === "settled" || shell.deletedAt != null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops a thread from Now once it is settled or deleted
  useEffect(() => {
    if (settledOrDeleted) changeNowThread("done", threadRef.threadId);
  }, [settledOrDeleted, threadRef.threadId]);
  return null;
}

function NowThreadTabButton({
  threadRef,
  entry,
  time,
  active,
  onActivate,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly entry: NowEntry;
  readonly time: number;
  readonly active: boolean;
  readonly onActivate: () => void;
}) {
  const title = useThreadTitle(threadRef);
  const gt = useGT();
  const { level, label } = nowBadge(entry.until, time);
  if (level === "later") return null;
  const removeLabel = gt`Remove from Now`;
  // The same preview as a sidebar row, placed beside the sidebar so it does not cover it.
  const openPreview = (event: ReactPointerEvent<HTMLDivElement>) => {
    const tab = event.currentTarget;
    const rect = tab.getBoundingClientRect();
    const sidebar = tab.closest('[data-slot="sidebar-container"]')?.getBoundingClientRect();
    openSidebarThreadHoverPreview({
      threadRef,
      row: tab,
      anchorRight: sidebar?.right ?? rect.right,
      anchorTop: rect.top,
      onOpenThread: onActivate,
    });
  };
  return (
    <div
      onPointerEnter={openPreview}
      onPointerLeave={leaveSidebarThreadHoverPreview}
      className="group/pinned-tab relative flex h-4 min-w-0 items-center [-webkit-app-region:no-drag]"
      data-active={active ? "true" : undefined}
      data-now-thread-tab={level}
    >
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            aria-current={active ? "page" : undefined}
            aria-label={gt`Open Now thread: ${title}`}
            className={cn(
              "flex h-full w-full min-w-0 cursor-pointer items-center gap-1 rounded-sm px-1.5 text-left text-3xs leading-none outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
              NOW_TAB_CLASS[level],
            )}
            onClick={() => {
              closeSidebarThreadHoverPreview();
              onActivate();
            }}
            onContextMenu={(event) => {
              closeSidebarThreadHoverPreview();
              void showNowTabMenu(event, entry.threadId, removeLabel);
            }}
          />
        }
        label={entry.reason ? `${title} · ${entry.reason}` : title}
        side="bottom"
      >
        {level === "late" ? (
          <TriangleAlertIcon aria-hidden className="size-2.5 shrink-0" />
        ) : level === "now" ? (
          <NowDot />
        ) : (
          <ZapIcon aria-hidden className="size-2.5 shrink-0" />
        )}
        <span className="min-w-0 truncate">{title}</span>
        <PinnedThreadTabStatus threadRef={threadRef} />
        <span className="ml-auto shrink-0 pl-1 font-semibold tabular-nums">{label}</span>
      </SharedTooltipTrigger>
    </div>
  );
}

function NowThreadTabMenuItem({
  threadRef,
  entry,
  time,
  onActivate,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly entry: NowEntry;
  readonly time: number;
  readonly onActivate: () => void;
}) {
  const title = useThreadTitle(threadRef);
  const gt = useGT();
  const removeLabel = gt`Remove from Now`;
  return (
    <MenuItem
      onClick={onActivate}
      onContextMenu={(event) => void showNowTabMenu(event, entry.threadId, removeLabel)}
    >
      <ZapIcon className="size-3.5 shrink-0 text-destructive" />
      <span className="min-w-0 flex-1 truncate">{title}</span>
      <span className="shrink-0 text-destructive-foreground">
        {nowBadge(entry.until, time).label}
      </span>
    </MenuItem>
  );
}

function DeskNowTab({
  item,
  time,
  inMenu = false,
}: {
  item: DeskNowItem;
  time: number;
  inMenu?: boolean;
}) {
  const gt = useGT();
  const title = item.title;
  const badge = deskBadge(item.due, time);
  const level = badge.level === "later" ? "soon" : badge.level;
  const due = badge.label;
  const label = gt`Open urgent Desk item: ${{ title }}`;
  const open = () => {
    void readLocalApi()?.shell.openExternal(item.url).catch(console.error);
  };
  if (inMenu) {
    return (
      <MenuItem aria-label={label} onClick={open}>
        <InboxIcon aria-hidden className="size-3.5 shrink-0 text-destructive" />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <span className="shrink-0 text-destructive-foreground">{due}</span>
      </MenuItem>
    );
  }
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          aria-label={label}
          className={cn(
            "flex h-4 min-w-0 cursor-pointer items-center gap-1 rounded-sm px-1.5 text-left text-3xs leading-none outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring [-webkit-app-region:no-drag]",
            NOW_TAB_CLASS[level],
          )}
          data-desk-tab={level}
          onClick={open}
        />
      }
      label={label}
      side="bottom"
    >
      {level === "now" ? <NowDot /> : null}
      <InboxIcon aria-hidden className="size-2.5 shrink-0" />
      <span className="min-w-0 truncate">{title}</span>
      <span className="ml-auto shrink-0 pl-1 font-semibold tabular-nums">{due}</span>
    </SharedTooltipTrigger>
  );
}

/** Automatically unpins a tab when its thread is settled or deleted. */
function PinnedThreadTabWatcher({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const shell = useQuietThreadShell(threadRef);
  const settledOrDeleted =
    shell !== null && (shell.settledOverride === "settled" || shell.deletedAt != null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- unpins a tab automatically once its thread is settled or deleted
  useEffect(() => {
    if (settledOrDeleted) unpinThreadTab(threadRef);
  }, [settledOrDeleted, threadRef]);
  return null;
}

function PinnedThreadTabButton({
  threadRef,
  active,
  onBackdrop,
  onActivate,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly active: boolean;
  readonly onBackdrop: boolean;
  readonly onActivate: () => void;
}) {
  const title = useThreadTitle(threadRef);
  const gt = useGT();
  return (
    <div
      className={cn(
        "group/pinned-tab relative flex min-w-0 items-center [-webkit-app-region:no-drag]",
        "h-4",
      )}
      data-active={active ? "true" : undefined}
      data-pinned-thread-tab
    >
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            aria-current={active ? "page" : undefined}
            aria-label={gt`Open pinned tab: ${title}`}
            className={cn(
              "flex h-full w-full min-w-0 cursor-pointer items-center rounded-sm px-1.5 text-left text-3xs leading-none transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring group-hover/pinned-tab:pr-4",
              onBackdrop
                ? active
                  ? "bg-white/22 font-medium text-white hover:bg-white/28"
                  : "bg-white/6 text-white/80 hover:bg-white/15 hover:text-white"
                : active
                  ? "bg-accent font-medium text-accent-foreground"
                  : "bg-muted/50 text-muted-foreground hover:bg-accent/70 hover:text-foreground",
            )}
            onAuxClick={(event) => {
              if (event.button !== 1) return;
              event.preventDefault();
              unpinThreadTab(threadRef);
            }}
            onClick={onActivate}
            onMouseDown={(event) => {
              if (event.button === 1) event.preventDefault();
            }}
          />
        }
        label={title}
        side="bottom"
      >
        <span className="min-w-0 truncate">{title}</span>
        {/* The close button takes this place on hover. */}
        <PinnedThreadTabStatus threadRef={threadRef} className="group-hover/pinned-tab:hidden" />
      </SharedTooltipTrigger>
      <button
        type="button"
        aria-label={gt`Unpin tab: ${title}`}
        className={cn(
          "absolute right-0.5 flex size-3 cursor-pointer items-center justify-center rounded-xs opacity-0 transition-opacity focus-visible:opacity-100 group-hover/pinned-tab:opacity-100",
          onBackdrop
            ? "text-white/75 hover:bg-white/25 hover:text-white"
            : "text-muted-foreground hover:bg-accent hover:text-foreground",
        )}
        onClick={(event) => {
          event.stopPropagation();
          unpinThreadTab(threadRef);
        }}
      >
        <XIcon className="size-2" />
      </button>
    </div>
  );
}

function PinnedThreadTabMenuItem({
  threadRef,
  active,
  onActivate,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly active: boolean;
  readonly onActivate: () => void;
}) {
  const title = useThreadTitle(threadRef);
  return (
    <MenuItem
      aria-current={active ? "page" : undefined}
      onAuxClick={(event) => {
        if (event.button !== 1) return;
        event.preventDefault();
        unpinThreadTab(threadRef);
      }}
      onClick={onActivate}
    >
      <PinIcon className="size-3.5 shrink-0 opacity-70" />
      <span className="min-w-0 flex-1 truncate">{title}</span>
      <PinnedThreadTabStatus threadRef={threadRef} />
    </MenuItem>
  );
}

/** Pinned thread tabs shown next to Back/Forward in the main window header. */
export function PinnedThreadTabs({ onBackdrop }: { readonly onBackdrop: boolean }) {
  const tabs = usePinnedThreadTabsStore((state) => state.tabs);
  const params = useParams({ strict: false });
  const router = useRouter();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const gt = useGT();
  const returnTargetRef = useRef<{
    readonly forKey: string;
    readonly threadRef: ScopedThreadRef;
  } | null>(null);
  const currentThreadRef =
    params.environmentId && params.threadId
      ? scopeThreadRef(EnvironmentId.make(params.environmentId), ThreadId.make(params.threadId))
      : null;
  const currentKey = currentThreadRef ? scopedThreadKey(currentThreadRef) : null;
  useNowThreadsPolling();
  const nowEntries = useNowThreadsStore((state) => state.entries);
  const deskItems = useDeskNowItems((state) => state.items);
  const threadRefs = useThreadRefs(nowEntries.length > 0);
  // The clock the countdowns follow.
  const time = useSyncExternalStore(subscribeClock, readClock);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the return target once the user leaves the pinned tab they jumped to
  useEffect(() => {
    if (returnTargetRef.current && currentKey !== returnTargetRef.current.forKey) {
      returnTargetRef.current = null;
    }
  }, [currentKey]);
  const nowTabs = sortNowEntries(nowEntries).flatMap((entry) => {
    const threadRef = threadRefs.find((ref) => ref.threadId === entry.threadId);
    return threadRef ? [{ key: scopedThreadKey(threadRef), threadRef, entry }] : [];
  });
  // A window three days or more away waits out of sight until it gets closer.
  const shownNowTabs = nowTabs.filter(({ entry }) => nowBadge(entry.until, time).level !== "later");
  // "Now" comes first, and a pinned thread that is also "Now" shows only there.
  const threadTabs: ReadonlyArray<{
    readonly key: string;
    readonly threadRef: ScopedThreadRef;
    readonly entry?: NowEntry;
  }> = [...shownNowTabs, ...tabs.filter((tab) => !shownNowTabs.some((now) => now.key === tab.key))];
  const allTabs = [
    ...deskItems.map((item) => ({ key: `desk:${item.id}`, deskItem: item })),
    ...threadTabs,
  ];
  // With nothing to show, the watchers below still run.
  if (allTabs.length === 0 && nowTabs.length === 0) return null;
  const { cols, rows, visible } = layoutTabs(allTabs.length, size.width, size.height);
  const rest = allTabs.slice(visible);
  const hiddenDeskLevels = rest.flatMap((tab) =>
    "deskItem" in tab ? [deskBadge(tab.deskItem.due, time).level] : [],
  );
  const hasDeskOverflow = hiddenDeskLevels.length > 0;
  const deskOverflowLevel =
    (["late", "now"] as const).find((level) => hiddenDeskLevels.includes(level)) ?? "soon";
  const menuLabel = hasDeskOverflow
    ? gt`More Now and pinned tabs`
    : visible === 0
      ? gt`Pinned tabs`
      : gt`More pinned tabs`;
  const isActive = (threadRef: ScopedThreadRef) =>
    params.environmentId === threadRef.environmentId && params.threadId === threadRef.threadId;
  const activateTab = (key: string, threadRef: ScopedThreadRef) => {
    if (isActive(threadRef)) {
      const returnTarget = returnTargetRef.current;
      if (returnTarget?.forKey === key) {
        returnTargetRef.current = null;
        void router.navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(returnTarget.threadRef),
        });
      }
      return;
    }
    returnTargetRef.current = currentThreadRef
      ? { forKey: key, threadRef: currentThreadRef }
      : null;
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  };
  const onBackdropAt = (index: number) => onBackdrop && index % rows < BACKDROP_ROWS;
  const menu =
    rest.length > 0 ? (
      <Menu>
        <SharedTooltipTrigger
          render={
            <MenuTrigger
              render={
                <button
                  type="button"
                  aria-label={menuLabel}
                  className={cn(
                    "flex h-4 min-w-6 cursor-pointer items-center justify-center gap-0.5 rounded-sm text-3xs leading-none transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring [-webkit-app-region:no-drag]",
                    hasDeskOverflow
                      ? NOW_TAB_CLASS[deskOverflowLevel]
                      : onBackdropAt(visible)
                        ? "bg-white/6 text-white/80 hover:bg-white/15 hover:text-white"
                        : "bg-muted/50 text-muted-foreground hover:bg-accent/70 hover:text-foreground",
                  )}
                />
              }
            />
          }
          label={menuLabel}
          side="bottom"
        >
          {hasDeskOverflow ? (
            <InboxIcon aria-hidden className="size-2.5" />
          ) : visible === 0 ? (
            <PinIcon className="size-2.5" />
          ) : null}
          {visible === 0 ? rest.length : `+${rest.length}`}
        </SharedTooltipTrigger>
        <MenuPopup align="start" className="max-w-80">
          {rest.map((tab) =>
            "deskItem" in tab ? (
              <DeskNowTab key={tab.key} item={tab.deskItem} time={time} inMenu />
            ) : tab.entry ? (
              <NowThreadTabMenuItem
                key={tab.key}
                threadRef={tab.threadRef}
                entry={tab.entry}
                time={time}
                onActivate={() => activateTab(tab.key, tab.threadRef)}
              />
            ) : (
              <PinnedThreadTabMenuItem
                key={tab.key}
                threadRef={tab.threadRef}
                active={isActive(tab.threadRef)}
                onActivate={() => activateTab(tab.key, tab.threadRef)}
              />
            ),
          )}
        </MenuPopup>
      </Menu>
    ) : null;
  return (
    <div
      className="flex min-h-0 min-w-6 flex-1 basis-0 items-start gap-0.5 overflow-hidden"
      data-pinned-thread-tabs
      ref={(element) => {
        if (!element) return;
        return observeResize(element, ([entry]) => {
          if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
        });
      }}
    >
      {tabs.map(({ key, threadRef }) => (
        <PinnedThreadTabWatcher key={key} threadRef={threadRef} />
      ))}
      {nowTabs.map(({ key, threadRef }) => (
        <NowThreadWatcher key={key} threadRef={threadRef} />
      ))}
      {visible > 0 ? (
        <div
          className="grid min-w-0 flex-1 grid-flow-col gap-0.5"
          style={{
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${rows}, ${TAB_HEIGHT}px)`,
          }}
        >
          {allTabs
            .slice(0, visible)
            .map((tab, index) =>
              "deskItem" in tab ? (
                <DeskNowTab key={tab.key} item={tab.deskItem} time={time} />
              ) : tab.entry ? (
                <NowThreadTabButton
                  key={tab.key}
                  threadRef={tab.threadRef}
                  entry={tab.entry}
                  time={time}
                  active={isActive(tab.threadRef)}
                  onActivate={() => activateTab(tab.key, tab.threadRef)}
                />
              ) : (
                <PinnedThreadTabButton
                  key={tab.key}
                  threadRef={tab.threadRef}
                  active={isActive(tab.threadRef)}
                  onBackdrop={onBackdropAt(index)}
                  onActivate={() => activateTab(tab.key, tab.threadRef)}
                />
              ),
            )}
          {menu}
        </div>
      ) : (
        menu
      )}
    </div>
  );
}
