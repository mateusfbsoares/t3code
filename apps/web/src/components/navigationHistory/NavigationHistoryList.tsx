import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useRouter, type AnyRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useComposerDraftStore } from "../../composerDraftStore";
import { cn } from "../../lib/utils";
import type { HistoryDirection } from "../../navigationHistory";
import { registerCommands } from "../../shortcuts/dispatcher";
import { useQuietThreadShell } from "../../state/entities";
import { resolveThreadRouteTarget } from "../../threadRoutes";
import { textDirection } from "~/textDirection";
import { useUiStateStore } from "../../uiStateStore";
import { useProjectLookups } from "../CommandPaletteLookups";
import { ProjectFavicon } from "../ProjectFavicon";
import { sidebarProviderEntriesAtom } from "../Sidebar";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import {
  RelativeTimeLabel,
  resolveSidebarThreadStatus,
  SidebarProviderSingleIcon,
  ThreadTopStatusLabel,
  useSidebarThreadModel,
  type SidebarProviderEntry,
} from "../sidebar/SidebarThreadRow";
import { useThreadLines } from "../sidebar/threadSummaryStore";
import { Kbd } from "../ui/kbd";

// Shift released this soon after the letter still counts as releasing both together.
const TAP_MS = 200;
const EMPTY_PROVIDER_ENTRIES: ReadonlyMap<string, SidebarProviderEntry> = new Map();

interface HistoryStop {
  /** The native entry that choosing this row goes to. */
  readonly key: string;
  readonly path: string;
}

interface HistoryView {
  /** Newest first. */
  readonly stops: readonly HistoryStop[];
  /** Where the chat is. */
  readonly current: number;
  /** The row that opens on release. */
  readonly selected: number;
  readonly now: string;
}

let stepListener: ((direction: HistoryDirection, event: KeyboardEvent) => boolean) | null = null;

/**
 * Called by the Back and Forward commands. With a Shift shortcut a tap goes one step once both keys
 * are up. Holding Shift instead opens the list on the current page, where further presses pick.
 * False means navigate now.
 */
export function stepHistoryShortcut(direction: HistoryDirection, event: KeyboardEvent): boolean {
  // Forwarded keys are synthetic, and their release never arrives here.
  if (!event.shiftKey || !event.isTrusted) return false;
  return stepListener?.(direction, event) ?? false;
}

// Desktop routes live in the hash, web routes in the pathname.
function entryPath(url: string): string {
  const { hash, pathname } = new URL(url);
  return (hash.startsWith("#/") ? hash.slice(1) : pathname).split(/[?#]/, 1)[0]!;
}

// Stops are newest first, so Back moves down the list.
function step(view: HistoryView, direction: HistoryDirection): HistoryView {
  const selected = view.selected + (direction === "back" ? 1 : -1);
  return { ...view, selected: Math.max(0, Math.min(view.stops.length - 1, selected)) };
}

function readHistory(): HistoryView | null {
  const currentEntry = window.navigation?.currentEntry;
  if (!currentEntry) return null;
  const stops: HistoryStop[] = [];
  let current = 0;
  for (const entry of window.navigation.entries()) {
    if (!entry.url) continue;
    const path = entryPath(entry.url);
    const previous = stops.at(-1);
    // Neighbouring entries of one page (a panel or anchor change) are one row.
    if (previous?.path !== path) stops.push({ key: entry.key, path });
    else if (entry.index <= currentEntry.index) stops[stops.length - 1] = { key: entry.key, path };
    if (entry.index === currentEntry.index) current = stops.length - 1;
  }
  current = stops.length - 1 - current;
  return {
    stops: stops.toReversed(),
    current,
    selected: current,
    now: new Date().toISOString(),
  };
}

/** Shift with Back or Forward picks a history stop, and releasing opens it. */
export function NavigationHistoryList() {
  const router = useRouter();
  const [view, setView] = useState<HistoryView | null>(null);
  const cancelRef = useRef(() => {});

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the window's keys and history
  useEffect(() => {
    let pending: HistoryView | null = null;
    let letter: string | null = null;
    let tapTimer: ReturnType<typeof setTimeout> | undefined;
    // Set while only the first press has happened, which has not moved anything yet.
    let tap: HistoryDirection | null = null;
    let shown = false;
    let releaseKeys: (() => void) | null = null;

    const cancel = () => {
      pending = null;
      letter = null;
      tap = null;
      shown = false;
      clearTimeout(tapTimer);
      tapTimer = undefined;
      releaseKeys?.();
      releaseKeys = null;
      setView(null);
    };
    const update = (next: HistoryView) => {
      pending = next;
      if (shown) setView(next);
    };
    const commit = () => {
      const stop = pending?.stops[pending.selected];
      const moved = pending !== null && pending.selected !== pending.current;
      cancel();
      if (stop && moved) window.navigation.traverseTo(stop.key);
    };
    stepListener = (direction, event) => {
      // Autorepeat of the first press is still that press.
      if (tap && event.repeat) return true;
      const from = pending ?? readHistory();
      if (!from) return false;
      // Capture scopes run newest first, so Escape reaches this before the page's own.
      releaseKeys ??= registerCommands(
        {},
        {
          capture: true,
          onKeyDown: (keyDown) => {
            if (keyDown.key !== "Escape") return false;
            keyDown.preventDefault();
            keyDown.stopImmediatePropagation();
            cancel();
            return true;
          },
        },
      );
      letter = event.code;
      tap = pending ? null : direction;
      update(pending ? step(from, direction) : from);
      return true;
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!pending) return;
      if (event.code === letter) letter = null;
      if (letter !== null) return;
      if (event.shiftKey) {
        shown = true;
        setView(pending);
        if (tap) tapTimer ??= setTimeout(() => (tap = null), TAP_MS);
        return;
      }
      if (tap) pending = step(pending, tap);
      commit();
    };
    // Something else navigated or changed the history while a stop was being picked.
    const refresh = () => {
      const next = pending && readHistory();
      if (!pending || !next) return;
      const key = pending.stops[pending.selected]?.key;
      const selected = next.stops.findIndex((stop) => stop.key === key);
      update({ ...next, selected: selected < 0 ? next.current : selected });
    };
    const onPointerDown = (event: PointerEvent) => {
      if ((event.target as Element | null)?.closest("[data-navigation-history]")) return;
      cancel();
    };

    cancelRef.current = cancel;
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("blur", cancel);
    window.navigation?.addEventListener("currententrychange", refresh);
    return () => {
      stepListener = null;
      cancel();
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("blur", cancel);
      window.navigation?.removeEventListener("currententrychange", refresh);
    };
  }, []);

  return view ? (
    <HistoryPanel view={view} router={router} onChoose={() => cancelRef.current()} />
  ) : null;
}

const scrollToMiddle = (node: HTMLElement | null) => node?.scrollIntoView({ block: "center" });

function HistoryPanel(props: {
  readonly view: HistoryView;
  readonly router: AnyRouter;
  readonly onChoose: () => void;
}) {
  const { view } = props;
  const gt = useGT();
  const projectLookups = useProjectLookups();
  const providerEntriesByEnvironment = useAtomValue(sidebarProviderEntriesAtom);

  return (
    <div
      data-navigation-history
      // Shift is held, so moving the mouse here must not select text.
      className="fixed top-12 left-2 z-[120] flex max-h-[calc(100vh-4rem)] w-[min(70rem,calc(64vw))] min-w-80 select-none flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl [-webkit-app-region:no-drag]"
      // Focus stays where it was.
      onMouseDown={(event) => event.preventDefault()}
    >
      <div className="flex items-center justify-between gap-4 px-4 pt-3 pb-2 text-muted-foreground text-xs">
        <span className="font-medium">
          <T>Navigation history</T>
        </span>
        <span>
          <T>Release Shift to open · Esc to cancel</T>
        </span>
      </div>
      <div
        role="listbox"
        aria-label={gt`Navigation history`}
        className="min-h-0 overflow-y-auto overscroll-contain px-2 pb-2"
      >
        {view.stops.map((stop, index) => (
          <HistoryRow
            key={stop.key}
            path={stop.path}
            router={props.router}
            selected={index === view.selected}
            current={index === view.current}
            // The row the next press selects.
            hint={index === view.selected - 1 ? "⇧K" : index === view.selected + 1 ? "⇧J" : null}
            projectLookups={projectLookups}
            providerEntriesByEnvironment={providerEntriesByEnvironment}
            now={view.now}
            onChoose={() => {
              props.onChoose();
              if (index !== view.current) window.navigation.traverseTo(stop.key);
            }}
          />
        ))}
      </div>
    </div>
  );
}

interface RowFrameProps {
  readonly selected: boolean;
  readonly current: boolean;
  readonly hint: string | null;
  readonly onChoose: () => void;
}

type RowLookups = {
  readonly projectLookups: ReturnType<typeof useProjectLookups>;
  readonly providerEntriesByEnvironment: ReadonlyMap<
    string,
    ReadonlyMap<string, SidebarProviderEntry>
  >;
  readonly now: string;
};

/** The thread or page one history path shows. */
function HistoryRow(
  props: RowFrameProps & RowLookups & { readonly path: string; readonly router: AnyRouter },
) {
  const params: Partial<Record<string, string>> =
    props.router.matchRoutes(props.path).at(-1)?.params ?? {};
  const target = resolveThreadRouteTarget(
    params.linkedThreadId
      ? { environmentId: params.linkedEnvironmentId, threadId: params.linkedThreadId }
      : params,
  );
  const draft = useComposerDraftStore((state) =>
    target?.kind === "draft" ? state.getDraftSession(target.draftId) : null,
  );
  const gt = useGT();
  const ref = target?.kind === "server" ? target.threadRef : (draft?.promotedTo ?? null);
  if (ref !== null) return <ThreadHistoryRow {...props} threadRef={ref} />;

  const page = props.path.split("/")[1];
  const label =
    target?.kind === "draft"
      ? gt`New thread`
      : page === ""
        ? gt`Home`
        : page === "settings"
          ? gt`Settings`
          : page === "usage"
            ? gt`Usage`
            : page === "pull-requests"
              ? gt`Pull requests`
              : page === "issues"
                ? gt`Issues`
                : page === "workflows"
                  ? gt`Workflows`
                  : page === "projects"
                    ? gt`Project`
                    : props.path;
  return (
    <RowFrame {...props}>
      <span className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{label}</span>
    </RowFrame>
  );
}

function ThreadHistoryRow(
  props: RowFrameProps & RowLookups & { readonly threadRef: ScopedThreadRef },
) {
  const thread = useQuietThreadShell(props.threadRef);
  if (thread === null) {
    return (
      <RowFrame {...props}>
        <span className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          <T>Unavailable thread</T>
        </span>
      </RowFrame>
    );
  }
  return <LoadedThreadRow {...props} thread={thread} />;
}

function LoadedThreadRow(
  props: RowFrameProps & RowLookups & { readonly thread: EnvironmentThreadShell },
) {
  const { thread } = props;
  const gt = useGT();
  const threadKey = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
  const localLastVisitedAt = useUiStateStore((state) => state.threadLastVisitedAtById[threadKey]);
  const providerEntries =
    props.providerEntriesByEnvironment.get(thread.environmentId) ?? EMPTY_PROVIDER_ENTRIES;
  const model = useSidebarThreadModel(thread, providerEntries);
  const lines = useThreadLines(thread);
  const title = lines.title ?? thread.title;
  const projectKey = `${thread.environmentId}:${thread.projectId}`;
  const project = props.projectLookups.projectByKey.get(projectKey) ?? null;
  const { status, topStatus } = resolveSidebarThreadStatus(
    thread,
    resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt),
    threadWokeAt(thread, { now: props.now }),
    gt,
  );

  return (
    <RowFrame {...props}>
      {project ? (
        <ProjectFavicon
          project={project}
          fallbackProjects={props.projectLookups.projectIconFallbacksByKey.get(projectKey) ?? []}
          className="size-4 shrink-0"
        />
      ) : (
        <span className="size-4 shrink-0" />
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-3">
          <span className="min-w-0 flex-1 truncate font-medium" dir={textDirection(title)}>
            {title}
          </span>
          <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
            {topStatus ? (
              <ThreadTopStatusLabel topStatus={topStatus} status={status} thread={thread} />
            ) : (
              <RelativeTimeLabel timestamp={resolveThreadActivityTimestamp(thread)} />
            )}
          </span>
        </span>
        <span className="flex min-w-0 items-center gap-3 text-muted-foreground text-xs">
          <span className="min-w-0 flex-1 truncate">{lines.description}</span>
          <span className="flex shrink-0 items-center gap-1.5">
            {project ? <span className="max-w-48 truncate">{project.title}</span> : null}
            <SidebarProviderSingleIcon
              instanceId={model.displayInstanceId}
              providerEntryByInstanceId={providerEntries}
            />
            <span>{model.label}</span>
          </span>
        </span>
      </span>
    </RowFrame>
  );
}

function RowFrame(props: RowFrameProps & { readonly children: React.ReactNode }) {
  return (
    <div
      ref={props.selected ? scrollToMiddle : undefined}
      role="option"
      aria-selected={props.selected}
      onClick={props.onChoose}
      className={cn(
        "flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md border-transparent border-l-2 px-2.5 py-1.5 text-sm hover:bg-accent/50",
        props.selected && "border-primary bg-accent text-accent-foreground hover:bg-accent",
      )}
    >
      {props.children}
      <span className="flex w-16 shrink-0 justify-end text-muted-foreground text-xs">
        {props.current ? <T>Current</T> : null}
        {props.hint ? <Kbd>{props.hint}</Kbd> : null}
      </span>
    </div>
  );
}
