import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react";
import { ArchiveRestoreIcon, CheckIcon, ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";

import { textDirection } from "~/textDirection";
import { cn } from "~/lib/utils";
import {
  isWithinSubgroup,
  subgroupCollapseKey,
  subgroupDepth,
  subgroupLeaf,
  subgroupLineage,
  subgroupOf,
  toggleSubgroup,
  useSubgroupStore,
} from "../../lib/threadSubgroups";
import { ThreadGroupIcon } from "../ProjectFavicon";
import { RelativeTime } from "../RelativeTime";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  SidebarGroupHoverPreview,
  type SidebarGroupPreviewSource,
} from "./SidebarGroupHoverPreview";
import { SubgroupTreeLines, subgroupTreeIndent } from "./SubgroupTreeLines";
import {
  closeSidebarThreadHoverPreview,
  leaveSidebarThreadHoverPreview,
  openSidebarThreadHoverPreview,
} from "./SidebarThreadHoverPreview";
import {
  COMPACT_ROW_CLASS_NAME,
  COMPACT_ROW_DETAIL_CLASS_NAME,
  COMPACT_ROW_TIME_CLASS_NAME,
} from "./compactThreadRow";
import { useArchivedGroups } from "./SidebarThreadGroup";
import { useThreadLines } from "./threadSummaryStore";

type Entry =
  | { readonly thread: EnvironmentThreadShell }
  | { readonly path: string; readonly threads: EnvironmentThreadShell[] };

/** The threads and subgroups directly under `parent`, each subgroup where its newest thread is. */
function entriesUnder(
  threads: readonly EnvironmentThreadShell[],
  parent: string | null,
  pathOf: (thread: EnvironmentThreadShell) => string | null,
): Entry[] {
  const entries: Entry[] = [];
  const subgroups = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of threads) {
    const path = pathOf(thread);
    if (path === null || path === parent) {
      entries.push({ thread });
      continue;
    }
    const child = subgroupLineage(path)[subgroupDepth(parent)]!;
    const members = subgroups.get(child);
    if (members) members.push(thread);
    else {
      const first = [thread];
      subgroups.set(child, first);
      entries.push({ path: child, threads: first });
    }
  }
  return entries;
}

/**
 * Archived threads, newest first, under their groups and subgroups. A group lists where its newest
 * thread is. Opening a thread leaves it archived.
 */
export function SidebarArchivedThreads({
  threads,
  loadedThreads,
  activeKey,
  projectNameOf,
  environmentLabelOf,
  providerEntriesOf,
  onOpen,
  onUnarchive,
  onSettle,
}: Omit<SidebarGroupPreviewSource, "previewThreads" | "projectNameOf" | "onOpenThread"> & {
  threads: readonly EnvironmentThreadShell[];
  /** Every live thread, so a heading finds its group's icon. */
  loadedThreads: readonly EnvironmentThreadShell[];
  /** The open thread's row key. */
  activeKey: string | null;
  projectNameOf: (thread: EnvironmentThreadShell) => string | null;
  onOpen: (thread: EnvironmentThreadShell) => void;
  onUnarchive: (thread: EnvironmentThreadShell) => void;
  onSettle: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const groups = useArchivedGroups();
  const byThread = useSubgroupStore((store) => store.byThread);
  const closed = useSubgroupStore((store) => store.collapsed);
  const pathOf = (thread: EnvironmentThreadShell) => subgroupOf(thread, byThread);
  const keyOf = (thread: EnvironmentThreadShell) =>
    scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

  const byGroup = Map.groupBy(threads, (thread) => thread.group?.id ?? null);

  const row = (thread: EnvironmentThreadShell, tree?: string) => (
    <li
      key={keyOf(thread)}
      className="relative"
      style={tree ? { paddingInlineStart: subgroupTreeIndent(tree) } : undefined}
    >
      {tree ? <SubgroupTreeLines tree={tree} elbow="h-1/2" className="opacity-20" /> : null}
      <ArchivedThreadRow
        thread={thread}
        projectName={projectNameOf(thread)}
        onOpen={() => onOpen(thread)}
        onUnarchive={() => onUnarchive(thread)}
        onSettle={() => onSettle(thread)}
      />
    </li>
  );

  const heading = (input: {
    key: string;
    name: string;
    members: readonly EnvironmentThreadShell[];
    open: boolean;
    icon?: ReactNode;
    tree?: string;
    onToggle: () => void;
  }) => (
    <li
      key={input.key}
      className="relative flex h-9 shrink-0 items-center pt-1"
      style={input.tree ? { paddingInlineStart: subgroupTreeIndent(input.tree) } : undefined}
    >
      {input.tree ? (
        <SubgroupTreeLines
          tree={input.tree}
          elbow="h-[calc(--spacing(4.5)+1px)]"
          className="opacity-20"
        />
      ) : null}
      <SidebarGroupHoverPreview
        name={input.name}
        previewThreads={input.members}
        projectNameOf={projectNameOf}
        environmentLabelOf={environmentLabelOf}
        providerEntriesOf={providerEntriesOf}
        onOpenThread={onOpen}
        onClick={input.onToggle}
        trigger={
          <button
            type="button"
            data-sidebar-row={input.key}
            aria-expanded={input.open}
            className={cn(
              "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md ps-1.5 pe-2.5 text-left text-sm font-medium text-sidebar-foreground/75 outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              // Closed, the open thread has no row, so its heading says where it is.
              !input.open &&
                input.members.some((thread) => keyOf(thread) === activeKey) &&
                "bg-primary/10 text-sidebar-foreground hover:bg-primary/15",
            )}
          />
        }
      >
        <ChevronDownIcon
          className={cn("size-3 shrink-0 text-icon-muted", !input.open && "-rotate-90")}
        />
        {input.icon}
        <span className="min-w-0 flex-1 truncate" dir={textDirection(input.name)}>
          {input.name}
        </span>
        <span className="flex min-w-3 justify-center text-xs font-normal text-secondary-label tabular-nums">
          {input.members.length}
        </span>
      </SidebarGroupHoverPreview>
    </li>
  );

  /** The rows under a group or subgroup. `above` flags the levels that list more further down. */
  const walk = (
    groupId: string,
    members: readonly EnvironmentThreadShell[],
    parent: string | null,
    above: string,
  ): ReactNode[] => {
    const entries = entriesUnder(members, parent, pathOf);
    return entries.flatMap((entry, index) => {
      const more = index < entries.length - 1 ? "1" : "0";
      const tree = above + more;
      if ("thread" in entry) return [row(entry.thread, tree)];
      const collapseKey = subgroupCollapseKey(groupId, entry.path);
      const open = !closed.includes(collapseKey);
      return [
        heading({
          key: `subgroup:archived:${groupId}:${entry.path}`,
          name: subgroupLeaf(entry.path),
          members: entry.threads.filter((thread) => isWithinSubgroup(pathOf(thread), entry.path)),
          open,
          tree,
          onToggle: () => toggleSubgroup(groupId, entry.path),
        }),
        ...(open ? walk(groupId, entry.threads, entry.path, tree) : []),
      ];
    });
  };

  const listed = new Set<string>();
  return (
    <ul aria-label={gt({ context: "sidebar section" })`Archived`} data-testid="sidebar-archived">
      {threads.flatMap((thread) => {
        const group = thread.group;
        if (!group) return [row(thread)];
        if (listed.has(group.id)) return [];
        listed.add(group.id);
        const members = byGroup.get(group.id)!;
        const icon =
          loadedThreads.find((other) => other.group?.id === group.id && other.group.icon)?.group
            ?.icon ?? members.find((member) => member.group?.icon)?.group?.icon;
        const open = groups.isOpen(group.id);
        return [
          heading({
            key: `group:archived:${group.id}`,
            name: group.name,
            members,
            open,
            icon: icon ? <ThreadGroupIcon icon={icon} className="size-4 shrink-0" /> : null,
            onToggle: () => groups.setOpen(group.id, !open),
          }),
          ...(open ? walk(group.id, members, null, "") : []),
        ];
      })}
    </ul>
  );
}

function ArchivedThreadRow({
  thread,
  projectName,
  onOpen,
  onUnarchive,
  onSettle,
}: {
  thread: EnvironmentThreadShell;
  projectName: string | null;
  onOpen: () => void;
  onUnarchive: () => void;
  onSettle: () => void;
}) {
  const gt = useGT();
  const lines = useThreadLines(thread);
  const title = lines.title ?? thread.title;
  const unarchiveLabel = gt`Unarchive without opening`;
  const settleLabel = gt`Unarchive and settle`;
  // Every way out of the row drops its preview, which would otherwise outlive it.
  const leaveFor = (action: () => void) => {
    closeSidebarThreadHoverPreview();
    action();
  };
  return (
    <div
      role="button"
      data-sidebar-row={scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
      tabIndex={0}
      onClick={() => leaveFor(onOpen)}
      onPointerEnter={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        openSidebarThreadHoverPreview({
          threadRef: scopeThreadRef(thread.environmentId, thread.id),
          row: event.currentTarget,
          anchorRight: rect.right,
          anchorTop: rect.top,
          onOpenThread: onOpen,
        });
      }}
      onPointerLeave={leaveSidebarThreadHoverPreview}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          leaveFor(onOpen);
        }
      }}
      className={cn(
        COMPACT_ROW_CLASS_NAME,
        "group/archived w-full cursor-pointer rounded-md text-left outline-hidden ring-ring hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset",
      )}
    >
      <span className="flex w-full min-w-0 items-center gap-2">
        <span
          className="min-w-0 flex-1 truncate text-sidebar-foreground"
          dir={textDirection(title) ?? "auto"}
        >
          {title}
        </span>
        <span
          className={cn("shrink-0 group-any-hover/archived:hidden", COMPACT_ROW_TIME_CLASS_NAME)}
        >
          {thread.archivedAt ? <RelativeTime timestamp={thread.archivedAt} /> : null}
        </span>
        <SharedTooltipTrigger
          label={unarchiveLabel}
          render={
            <button
              type="button"
              aria-label={unarchiveLabel}
              onClick={(event) => {
                event.stopPropagation();
                leaveFor(onUnarchive);
              }}
              className="hidden size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-sidebar-muted-foreground hover:text-sidebar-foreground group-any-hover/archived:inline-flex focus-visible:inline-flex"
            />
          }
        >
          <ArchiveRestoreIcon aria-hidden className="size-3.5" />
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          label={settleLabel}
          render={
            <button
              type="button"
              aria-label={settleLabel}
              onClick={(event) => {
                event.stopPropagation();
                leaveFor(onSettle);
              }}
              className="hidden size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-sidebar-muted-foreground hover:text-sidebar-foreground group-any-hover/archived:inline-flex focus-visible:inline-flex"
            />
          }
        >
          <CheckIcon aria-hidden className="size-3.5" />
        </SharedTooltipTrigger>
      </span>
      {lines.description || projectName ? (
        <span
          className={COMPACT_ROW_DETAIL_CLASS_NAME}
          dir={textDirection(lines.description ?? projectName ?? "") ?? "auto"}
        >
          {lines.description ?? projectName}
        </span>
      ) : null}
    </div>
  );
}
