import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useRouter, type AnyRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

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

type ResolvedStopTarget = ReturnType<typeof resolveThreadRouteTarget>;

interface HistoryStop {
  /** The native entry that choosing this row goes to. */
  readonly key: string;
  readonly path: string;
  readonly target: ResolvedStopTarget;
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

function resolveStopTarget(router: AnyRouter, path: string): ResolvedStopTarget {
  const params: Partial<Record<string, string>> = router.matchRoutes(path).at(-1)?.params ?? {};
  return resolveThreadRouteTarget(
    params.linkedThreadId
      ? { environmentId: params.linkedEnvironmentId, threadId: params.linkedThreadId }
      : params,
  );
}

// Stops are newest first, so Back moves down the list.
function step(view: HistoryView, direction: HistoryDirection): HistoryView {
  const selected = view.selected + (direction === "back" ? 1 : -1);
  return { ...view, selected: Math.max(0, Math.min(view.stops.length - 1, selected)) };
}

function readHistory(router: AnyRouter): HistoryView | null {
  const currentEntry = window.navigation?.currentEntry;
  if (!currentEntry) return null;
  const stops: HistoryStop[] = [];
  let current = 0;
  for (const entry of window.navigation.entries()) {
    if (!entry.url) continue;
    const path = entryPath(entry.url);
    const previous = stops.at(-1);
    // Neighbouring entries of one page (a panel or anchor change) are one row.
    if (previous?.path !== path) {
      stops.push({ key: entry.key, path, target: resolveStopTarget(router, path) });
    } else if (entry.index <= currentEntry.index) {
      stops[stops.length - 1] = { key: entry.key, path, target: previous.target };
    }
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
  const routerRef = useRef(router);
  const [view, setView] = useState<HistoryView | null>(null);
  const cancelRef = useRef(() => {});

  useLayoutEffect(() => {
    routerRef.current = router;
  }, [router]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the window's keys and history
  useEffect(() => {
    let pending: HistoryView | null = null;
    let letter: string | null = null;
    let tapTimer: ReturnType<typeof setTimeout> | undefined;
    // Set while only the first press has happened, which has not moved anything yet.
    let tap: HistoryDirection | null = null;
    let shown = false;
    let listening = false;
    let releaseKeys: (() => void) | null = null;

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
      const next = pending && readHistory(routerRef.current);
      if (!pending || !next) return;
      const key = pending.stops[pending.selected]?.key;
      const selected = next.stops.findIndex((stop) => stop.key === key);
      update({ ...next, selected: selected < 0 ? next.current : selected });
    };
    const onPointerDown = (event: PointerEvent) => {
      if ((event.target as Element | null)?.closest("[data-navigation-history]")) return;
      cancel();
    };
    const detachWindowListeners = () => {
      if (!listening) return;
      listening = false;
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("blur", cancel);
      window.navigation?.removeEventListener("currententrychange", refresh);
    };
    const attachWindowListeners = () => {
      if (listening) return;
      listening = true;
      window.addEventListener("keyup", onKeyUp, true);
      window.addEventListener("pointerdown", onPointerDown, true);
      window.addEventListener("blur", cancel);
      window.navigation?.addEventListener("currententrychange", refresh);
    };

    const cancel = () => {
      pending = null;
      letter = null;
      tap = null;
      shown = false;
      clearTimeout(tapTimer);
      tapTimer = undefined;
      releaseKeys?.();
      releaseKeys = null;
      detachWindowListeners();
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
      const from = pending ?? readHistory(routerRef.current);
      if (!from) return false;
      attachWindowListeners();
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

    cancelRef.current = cancel;
    return () => {
      stepListener = null;
      cancel();
    };
  }, []);

  const handleChoose = useCallback(() => {
    cancelRef.current();
  }, []);

  return view ? <HistoryPanel view={view} onChoose={handleChoose} /> : null;
}

function HistoryPanel(props: { readonly view: HistoryView; readonly onChoose: () => void }) {
  const { view, onChoose } = props;
  const gt = useGT();
  const projectLookups = useProjectLookups();
  const providerEntriesByEnvironment = useAtomValue(sidebarProviderEntriesAtom);
  const listboxRef = useRef<HTMLDivElement | null>(null);
  const currentKeyRef = useRef<string | undefined>(view.stops[view.current]?.key);
  const onChooseRef = useRef(onChoose);

  useLayoutEffect(() => {
    currentKeyRef.current = view.stops[view.current]?.key;
    onChooseRef.current = onChoose;
  }, [view.stops, view.current, onChoose]);

  // Center the current stop once on open; subsequent steps scroll only as needed.
  useLayoutEffect(() => {
    listboxRef.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ block: "center" });
  }, []);

  const handleChooseStop = useCallback((stopKey: string) => {
    onChooseRef.current();
    if (stopKey !== currentKeyRef.current) window.navigation.traverseTo(stopKey);
  }, []);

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
        ref={listboxRef}
        role="listbox"
        aria-label={gt`Navigation history`}
        className="min-h-0 overflow-y-auto overscroll-contain px-2 pb-2"
      >
        {view.stops.map((stop, index) => (
          <MemoHistoryRow
            key={stop.key}
            stop={stop}
            selected={index === view.selected}
            current={index === view.current}
            // The row the next press selects.
            hint={index === view.selected - 1 ? "⇧K" : index === view.selected + 1 ? "⇧J" : null}
            projectLookups={projectLookups}
            providerEntriesByEnvironment={providerEntriesByEnvironment}
            now={view.now}
            onChoose={handleChooseStop}
          />
        ))}
      </div>
    </div>
  );
}

interface RowFrameProps {
  readonly stopKey: string;
  readonly selected: boolean;
  readonly current: boolean;
  readonly hint: string | null;
  readonly onChoose: (stopKey: string) => void;
}

type RowLookups = {
  readonly projectLookups: ReturnType<typeof useProjectLookups>;
  readonly providerEntriesByEnvironment: ReadonlyMap<
    string,
    ReadonlyMap<string, SidebarProviderEntry>
  >;
  readonly now: string;
};

interface HistoryRowProps extends RowLookups {
  readonly stop: HistoryStop;
  readonly selected: boolean;
  readonly current: boolean;
  readonly hint: string | null;
  readonly onChoose: (stopKey: string) => void;
}

/** The thread or page one history path shows. */
const MemoHistoryRow = memo(function HistoryRow(props: HistoryRowProps) {
  const { stop, selected, current, hint, onChoose, projectLookups, providerEntriesByEnvironment, now } =
    props;
  const target = stop.target;
  if (target?.kind === "server") {
    return (
      <ThreadHistoryRow
        stopKey={stop.key}
        selected={selected}
        current={current}
        hint={hint}
        onChoose={onChoose}
        projectLookups={projectLookups}
        providerEntriesByEnvironment={providerEntriesByEnvironment}
        now={now}
        threadRef={target.threadRef}
      />
    );
  }
  if (target?.kind === "draft") {
    return (
      <DraftHistoryRow
        stopKey={stop.key}
        selected={selected}
        current={current}
        hint={hint}
        onChoose={onChoose}
        projectLookups={projectLookups}
        providerEntriesByEnvironment={providerEntriesByEnvironment}
        now={now}
        draftId={target.draftId}
      />
    );
  }
  return (
    <PageHistoryRow
      stopKey={stop.key}
      path={stop.path}
      selected={selected}
      current={current}
      hint={hint}
      onChoose={onChoose}
    />
  );
});

function DraftHistoryRow(
  props: RowFrameProps &
    RowLookups & {
      readonly draftId: Extract<
        NonNullable<ResolvedStopTarget>,
        { readonly kind: "draft" }
      >["draftId"];
    },
) {
  const draft = useComposerDraftStore((state) => state.getDraftSession(props.draftId));
  const gt = useGT();
  if (draft?.promotedTo) {
    return (
      <ThreadHistoryRow
        stopKey={props.stopKey}
        selected={props.selected}
        current={props.current}
        hint={props.hint}
        onChoose={props.onChoose}
        projectLookups={props.projectLookups}
        providerEntriesByEnvironment={props.providerEntriesByEnvironment}
        now={props.now}
        threadRef={draft.promotedTo}
      />
    );
  }
  return (
    <RowFrame
      stopKey={props.stopKey}
      selected={props.selected}
      current={props.current}
      hint={props.hint}
      onChoose={props.onChoose}
    >
      <span className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{gt`New thread`}</span>
    </RowFrame>
  );
}

function PageHistoryRow(props: RowFrameProps & { readonly path: string }) {
  const gt = useGT();
  const page = props.path.split("/")[1];
  const label =
    page === ""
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
    <RowFrame
      stopKey={props.stopKey}
      selected={props.selected}
      current={props.current}
      hint={props.hint}
      onChoose={props.onChoose}
    >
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
      <RowFrame
        stopKey={props.stopKey}
        selected={props.selected}
        current={props.current}
        hint={props.hint}
        onChoose={props.onChoose}
      >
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
    <RowFrame
      stopKey={props.stopKey}
      selected={props.selected}
      current={props.current}
      hint={props.hint}
      onChoose={props.onChoose}
    >
      {project ? (
        <ProjectFavicon
          project={project}
          fallbackProjects={props.projectLookups.projectIconFallbacksByKey.get(projectKey) ?? []}
          className="size-4 shrink-0"
          defer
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
  const rowRef = useRef<HTMLDivElement | null>(null);
  const wasSelectedRef = useRef(props.selected);

  useLayoutEffect(() => {
    const wasSelected = wasSelectedRef.current;
    wasSelectedRef.current = props.selected;
    if (props.selected && !wasSelected) {
      rowRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [props.selected]);

  return (
    <div
      ref={rowRef}
      role="option"
      aria-selected={props.selected}
      onClick={() => props.onChoose(props.stopKey)}
      className={cn(
        "flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md border-transparent border-l-2 px-2.5 py-1.5 text-sm [contain-intrinsic-size:auto_52px] [content-visibility:auto] hover:bg-accent/50",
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
