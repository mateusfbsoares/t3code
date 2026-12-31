import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { findForMessageMatch, openThreadFindOnQuery } from "./chat/threadFindStore";
import {
  leadFor,
  nextShownOrder,
  type EnvironmentThreadSearchMatch,
  type ShownOrder,
} from "@t3tools/client-runtime/state/thread-search";
import {
  foldSearchQuery,
  isMessageWordMatch,
  PALETTE_MESSAGE_LIMIT,
  pickedQuery,
  rankMessageMatches,
} from "@t3tools/shared/paletteSearch";
import { type EnvironmentId, ThreadId, MessageId } from "@t3tools/contracts/baseSchemas";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";
import { CheckIcon, ClockIcon, MessageSquareIcon, MessagesSquareIcon } from "lucide-react";
import { createContext, use, useState } from "react";
import { T, useGT, useMessages } from "gt-react";

import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  type ProviderInstanceEntry,
} from "../providerInstances";
import { readThreadShell, usePaletteThreadShells } from "../state/entities";
import { useEnvironments } from "../state/environments";
import { environmentPresentations } from "../state/presentation";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { useThreadSearch } from "../state/queries";
import { primaryServerProvidersAtom } from "../state/server";
import { threadEnvironment } from "../state/threads";
import { useStableCallback } from "../hooks/useStableCallback";
import { useAtomCommand } from "../state/use-atom-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { resolveThreadOpenRoute } from "../lib/sideChatPane";
import { isThreadPoppedOut } from "../threadPopoutStore";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import type { SidebarThreadSummary } from "../types";
import { buildThreadActionItems, ITEM_ICON_CLASS } from "./CommandPalette.logic";
import { useEnvironmentLookups, useProjectLookups } from "./CommandPaletteLookups";
import {
  hasManualThreadTitle,
  readThreadSummaryTitle,
  useThreadSummaryShells,
} from "./sidebar/threadSummaryStore";
import { ThreadCommandSubtitle } from "./ThreadCommandSubtitle";
import {
  ThreadRowLeadingStatus,
  ThreadRowTrailingStatus,
  ThreadSearchPullRequestNumber,
} from "./ThreadStatusIndicators";
import { historyMatcher, usePaletteHistory } from "./paletteHistory";
import type { CommandPaletteActionItem } from "./CommandPalette.logic";
import { threadOpens } from "~/state/threadOpens";

type PaletteProviderEntry = Pick<
  ProviderInstanceEntry,
  "driverKind" | "displayName" | "acpRegistryAgentId" | "acpRegistryIconUrl"
>;

function sameProviderEntries(
  left: ReadonlyMap<string, PaletteProviderEntry>,
  right: ReadonlyMap<string, PaletteProviderEntry>,
): boolean {
  if (left.size !== right.size) return false;
  for (const [key, entry] of left) {
    const other = right.get(key);
    if (
      other === undefined ||
      other.driverKind !== entry.driverKind ||
      other.displayName !== entry.displayName ||
      other.acpRegistryAgentId !== entry.acpRegistryAgentId ||
      other.acpRegistryIconUrl !== entry.acpRegistryIconUrl
    ) {
      return false;
    }
  }
  return true;
}

// Only what a thread row shows of its provider, so a status push that leaves those alone
// does not rebuild every row.
const providerEntryByEnvironmentAndInstanceIdAtom = Atom.make((get) => {
  const primaryEnvironmentId = get(primaryEnvironmentIdAtom);
  const providersByEnvironment = get(environmentPresentations.providersByEnvironmentAtom);
  const entries = new Map<string, PaletteProviderEntry>();
  for (const [environmentId, presentation] of get(environmentPresentations.presentationsAtom)) {
    const derived = deriveProviderInstanceEntries(
      providersByEnvironment.get(environmentId) ??
        (environmentId === primaryEnvironmentId ? get(primaryServerProvidersAtom) : []),
    );
    const serverConfig = presentation.serverConfig;
    for (const entry of serverConfig
      ? applyProviderInstanceSettings(derived, serverConfig.settings, null)
      : derived) {
      entries.set(`${environmentId}:${entry.instanceId}`, {
        driverKind: entry.driverKind,
        displayName: entry.displayName,
        acpRegistryAgentId: entry.acpRegistryAgentId,
        acpRegistryIconUrl: entry.acpRegistryIconUrl,
      });
    }
  }
  return entries;
}).pipe(Atom.withEquality(sameProviderEntries), Atom.withLabel("command-palette:provider-entries"));

/**
 * The query thread rows match a pull request number against. A context, so typing re-renders
 * only the number, not every thread row.
 */
export const CommandPaletteThreadQueryContext = createContext("");

function PaletteThreadPullRequestNumber({ thread }: { thread: SidebarThreadSummary }) {
  return (
    <ThreadSearchPullRequestNumber
      thread={thread}
      query={use(CommandPaletteThreadQueryContext)}
      settled={thread.settledOverride === "settled"}
    />
  );
}

function useConnectedThreadSearch(query: string) {
  const { environments } = useEnvironments();
  const { projectEnvironmentLocationById } = useEnvironmentLookups();
  const environmentIds: ReadonlyArray<EnvironmentId> = environments
    .filter((environment) => environment.connection.phase === "connected")
    .map((environment) => environment.environmentId);
  // The palette matches environment names when there are several; older rows must match the same.
  const environmentLabels =
    environments.length > 1
      ? Object.fromEntries(
          environmentIds.flatMap((environmentId) => {
            const label = projectEnvironmentLocationById.get(environmentId)?.label;
            return label === undefined || label === null ? [] : [[environmentId, label]];
          }),
        )
      : undefined;
  return useThreadSearch(
    environmentIds,
    query,
    environmentLabels === undefined ? {} : { environmentLabels },
  );
}

type PaletteActiveThread = {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
};

// The sidebar says this by where a row sits. Search rows mix every section, so they spell it out.
function PaletteThreadShelf({ thread }: { thread: SidebarThreadSummary }) {
  const [now] = useState(() => new Date().toISOString());
  if (effectiveSnoozed(thread, { now })) return <PaletteShelfLabel shelf="snoozed" />;
  if (thread.settledOverride === "settled") return <PaletteShelfLabel shelf="settled" />;
  return null;
}

function PaletteShelfLabel({ shelf }: { shelf: "settled" | "snoozed" }) {
  const Icon = shelf === "settled" ? CheckIcon : ClockIcon;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-3xs text-muted-foreground">
      <Icon className="size-3" aria-hidden />
      {shelf === "settled" ? <T>Settled</T> : <T>Snoozed</T>}
    </span>
  );
}

/**
 * Every visible thread as a palette item. Its own hook, so the rows are cached on the
 * threads alone and keep their identity while the query changes.
 */
function useThreadActionItems(input: {
  readonly activeThread: PaletteActiveThread | null;
  readonly runThread: (thread: SidebarThreadSummary) => Promise<void>;
}) {
  const { activeThread, runThread } = input;
  const messages = useMessages();
  const gt = useGT();
  const threads = useThreadSummaryShells(usePaletteThreadShells());
  const { projectEnvironmentLocationById } = useEnvironmentLookups();
  const providerEntryByEnvironmentAndInstanceId = useAtomValue(
    providerEntryByEnvironmentAndInstanceIdAtom,
  );
  const { projectByKey, projectIconFallbacksByKey } = useProjectLookups();
  return buildThreadActionItems(
    {
      threads,
      ...(projectEnvironmentLocationById.size > 1
        ? {
            environmentLabelOf: (thread: (typeof threads)[number]) =>
              projectEnvironmentLocationById.get(thread.environmentId)?.label ?? null,
          }
        : {}),
      ...(activeThread ? { activeThread } : {}),
      projectByKey,
      icon: <MessageSquareIcon className={ITEM_ICON_CLASS} />,
      renderIcon: (thread) =>
        thread.lineage.sideChat === true ? (
          <MessagesSquareIcon className={ITEM_ICON_CLASS} />
        ) : (
          <MessageSquareIcon className={ITEM_ICON_CLASS} />
        ),
      renderTrailingContent: (thread) => (
        <>
          <PaletteThreadPullRequestNumber thread={thread} />
          <ThreadRowTrailingStatus thread={thread} />
          <ThreadRowLeadingStatus thread={thread} />
          <PaletteThreadShelf thread={thread} />
        </>
      ),
      renderDescription: (thread, { projectTitle }) => {
        const projectKey = `${thread.environmentId}:${thread.projectId}`;
        const modelInstanceId =
          thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
        const providerEntry =
          providerEntryByEnvironmentAndInstanceId.get(
            `${thread.environmentId}:${modelInstanceId}`,
          ) ?? null;
        const parentTitle =
          thread.lineage.sideChat === true &&
          thread.lineage.parentThreadId !== null &&
          !isThreadPoppedOut(scopeThreadRef(thread.environmentId, thread.id))
            ? (readThreadSummaryTitle(thread.environmentId, thread.lineage.parentThreadId) ??
              readThreadShell(scopeThreadRef(thread.environmentId, thread.lineage.parentThreadId))
                ?.title ??
              null)
            : null;
        return (
          <span className="inline-flex min-w-0 max-w-full items-center gap-1">
            {parentTitle ? (
              <>
                <span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">
                  {parentTitle}
                </span>
                <span aria-hidden className="shrink-0 text-xs text-muted-foreground/50">
                  ·
                </span>
              </>
            ) : null}
            <ThreadCommandSubtitle
              project={projectByKey.get(projectKey) ?? null}
              projectIconFallbacks={projectIconFallbacksByKey.get(projectKey) ?? []}
              projectTitle={projectTitle ?? null}
              environmentLabel={
                projectEnvironmentLocationById.get(thread.environmentId)?.label ??
                gt({ context: "machine location" })`Remote`
              }
              branch={thread.branch}
              worktreePath={thread.worktreePath}
              isCurrent={
                thread.id === activeThread?.id &&
                thread.environmentId === activeThread.environmentId
              }
              driverKind={providerEntry?.driverKind ?? null}
              providerDisplayName={
                thread.runtime?.providerName ?? providerEntry?.displayName ?? modelInstanceId
              }
              acpRegistryAgentId={providerEntry?.acpRegistryAgentId}
              acpRegistryIconUrl={providerEntry?.acpRegistryIconUrl}
            />
          </span>
        );
      },
      runThread,
    },
    messages,
  );
}

/**
 * Every visible thread as a palette item, plus, for a non-empty
 * `threadSearchQuery`, the threads whose messages match, best first.
 */
export function useCommandPaletteThreadItems(input: {
  readonly activeThread: PaletteActiveThread | null;
  readonly threadSearchQuery: string;
  readonly hasInteractedWithResults?: boolean;
  readonly hidingAnywhere: boolean;
  readonly primaryEnvironmentId: EnvironmentId | null;
}) {
  const { activeThread, threadSearchQuery, hasInteractedWithResults = false } = input;
  const messages = useMessages();
  const navigate = useNavigate();
  const messageSearch = useConnectedThreadSearch(threadSearchQuery);
  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  // Ranking is relative to when the palette opened, so rows do not reorder as time passes.
  const [now] = useState(() => Date.now());
  // Rows already shown keep their places when a slower environment answers.
  const [shownOrder, setShownOrder] = useState<ShownOrder | null>(null);
  // Reads the query when picked, so the rows need not be rebuilt on every keystroke.
  const runThread = useStableCallback(async (thread: SidebarThreadSummary) => {
    // A pick sends its open with the query, always, so the server records
    // it; the thread view then skips its own open. The open thread is no pick.
    const isOpen =
      activeThread?.environmentId === thread.environmentId && activeThread.id === thread.id;
    if (threadSearchQuery.trim().length > 0 && !threadSearchQuery.startsWith(">") && !isOpen) {
      threadOpens.claim(thread.environmentId, thread.id, Date.now());
    }
    if (
      threadSearchQuery.trim().length > 0 &&
      !threadSearchQuery.startsWith(">") &&
      thread.lastVisitedAt !== undefined &&
      !isOpen
    ) {
      void visitThread({
        environmentId: thread.environmentId,
        input: {
          threadId: thread.id,
          // The palette's rows hold `updatedAt` through streaming ticks.
          visitedAt:
            readThreadShell(scopeThreadRef(thread.environmentId, thread.id))?.updatedAt ??
            thread.updatedAt,
          opened: true,
          searchQuery: pickedQuery(threadSearchQuery),
        },
      });
    }
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    const routeRef = resolveThreadOpenRoute(ref, thread, false);
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(routeRef),
    });
  });
  const threadItems = useThreadActionItems({ activeThread, runThread });

  const itemByValue = new Map(threadItems.map((item) => [item.value, item]));
  const history = usePaletteHistory(hasInteractedWithResults);
  const matchHistory = history && historyMatcher(threadSearchQuery);
  const historyItems: CommandPaletteActionItem[] = [];
  const environmentId = input.primaryEnvironmentId;
  if (history && matchHistory && environmentId && environmentId === history.environmentId) {
    const hits = [];
    for (const [id, row] of history.rows) {
      const value = `thread:${environmentId}:${id}`;
      const item = itemByValue.get(value);
      // Some settled threads are outside the loaded shelf. Never bypass tag visibility.
      if (!item && (!row.settled || input.hidingAnywhere)) continue;
      const threadId = ThreadId.make(id);
      const title =
        typeof item?.title === "string"
          ? item.title
          : hasManualThreadTitle(environmentId, threadId)
            ? row.title
            : row.generated || row.title;
      const hit = matchHistory(row, title);
      if (!hit) continue;
      hits.push({ item, value, title, threadId, hit, activity: row.activity, row });
    }
    hits.sort((a, b) => b.activity.localeCompare(a.activity));
    for (const { item, value, title, threadId, hit, activity, row } of hits) {
      const ref = scopeThreadRef(environmentId, threadId);
      historyItems.push({
        kind: "action",
        value,
        title,
        threadRef: ref,
        searchTerms: [title],
        icon: row.sideChat ? (
          <MessagesSquareIcon className={ITEM_ICON_CLASS} />
        ) : (
          <MessageSquareIcon className={ITEM_ICON_CLASS} />
        ),
        // Rows without an item are settled threads outside the loaded shelf.
        titleTrailingContent: <PaletteShelfLabel shelf="settled" />,
        ...item,
        timestamp: formatRelativeTimeLabel(activity, messages),
        activityAt: activity,
        ...(hit.source === "current" ? {} : { threadContentMatch: hit }),
        run: async () => {
          if (item) await item.run();
          else {
            const shell =
              readThreadShell(ref) ??
              (row.sideChat && row.parentThreadId
                ? {
                    lineage: {
                      parentThreadId: ThreadId.make(row.parentThreadId),
                      rootThreadId: ThreadId.make(row.parentThreadId),
                      relationshipToParent: "fork" as const,
                      sideChat: true,
                    },
                  }
                : null);
            await navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(resolveThreadOpenRoute(ref, shell, false)),
            });
          }
          if (hit.source !== "current" && hit.id) {
            openThreadFindOnQuery(
              scopedThreadKey(ref),
              findForMessageMatch(
                {
                  messageId: MessageId.make(hit.id),
                  snippet: hit.snippet,
                },
                hit.query,
              ),
            );
          }
        },
      });
    }
  }
  const itemForMatch = (match: EnvironmentThreadSearchMatch) =>
    itemByValue.get(`thread:${match.environmentId}:${match.threadId}`);
  const rankedMessageItems = rankMessageMatches(
    messageSearch.matches,
    (match) => itemForMatch(match)?.threadSearch,
    foldSearchQuery(threadSearchQuery),
    now,
    { withoutTitleMatches: true },
  ).flatMap((match) => {
    const item = itemForMatch(match);
    if (!item) return [];
    // The snippet replaces the project line, so a message row is as tall as a title row.
    const { description: _description, ...rest } = item;
    let prompt: string | undefined;
    if (match.source === "assistant" && history && match.environmentId === history.environmentId) {
      const rowMessages = history.rows.get(match.threadId)?.messages;
      if (rowMessages) {
        const idx = rowMessages.findIndex((m) => m.id === match.messageId);
        const found = idx >= 0 ? rowMessages[idx] : undefined;
        prompt =
          found?.prompt ??
          (idx >= 0
            ? rowMessages.slice(idx + 1).find((m) => m.source === "user")?.text
            : undefined);
        if (prompt) prompt = prompt.replace(/\s+/g, " ").trim().slice(0, 180);
      }
    }
    return [
      {
        ...rest,
        // When the matching message was written, not when the thread last moved.
        ...(match.messageCreatedAt
          ? {
              timestamp: formatRelativeTimeLabel(match.messageCreatedAt, messages),
              activityAt: match.messageCreatedAt,
            }
          : {}),
        threadContentMatch: {
          source: match.source,
          snippet: match.snippet,
          query: messageSearch.query,
          quality: match.quality,
          id: match.messageId,
          ...(prompt ? { prompt } : {}),
        },
        // Opens the thread with find on the word at the matched message, so it is in view.
        run: async () => {
          await item.run();
          openThreadFindOnQuery(
            scopedThreadKey(scopeThreadRef(match.environmentId, match.threadId)),
            findForMessageMatch(match, messageSearch.query),
          );
        },
      },
    ];
  });

  const messageItemByValue = new Map(rankedMessageItems.map((item) => [item.value, item]));
  const order = nextShownOrder(
    shownOrder,
    messageSearch.query,
    rankedMessageItems.map((item) => item.value),
    PALETTE_MESSAGE_LIMIT,
    {
      locked: hasInteractedWithResults || messageSearch.isSettled,
      canLead: (value) => {
        const item = messageItemByValue.get(value);
        return !item?.secondary && isMessageWordMatch(item?.threadContentMatch.quality);
      },
    },
  );
  if (order !== shownOrder) setShownOrder(order);
  const threadMessageItems = order.keys
    .slice(0, order.shown)
    .flatMap((value) => messageItemByValue.get(value) ?? []);

  return {
    threadItems,
    historyItems,
    threadMessageItems,
    leadingMessageValue: leadFor(order, threadSearchQuery),
    now,
    holdSearchOrder: messageSearch.holdOrder,
    isSearchPending: messageSearch.isPending,
    isSearchFailed: messageSearch.failed,
  };
}
