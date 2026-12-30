import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { threadGroupName } from "@t3tools/client-runtime/state/thread-groups";
import { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import { T, useGT } from "gt-react";
import {
  ChevronDownIcon,
  EllipsisIcon,
  FolderInputIcon,
  FolderOutputIcon,
  FolderPlusIcon,
  PencilIcon,
  UngroupIcon,
} from "lucide-react";
import { useLayoutEffect, useState } from "react";

import { isVisibleThread } from "~/lib/threadPlaceholders";
import { cn, randomUUID } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { useScratchProject } from "../../hooks/useScratchProject";
import {
  assignSubgroup,
  commonSubgroup,
  createEmptySubgroup,
  isWithinSubgroup,
  joinSubgroup,
  moveSubgroup,
  removeSubgroup,
  renameSubgroup,
  subgroupLabel,
  subgroupLeaf,
  subgroupNames,
  subgroupOf,
  subgroupParent,
  toggleSubgroup,
  useSubgroupStore,
} from "../../lib/threadSubgroups";
import {
  openSubgroupDialog,
  useSubgroupDialog,
  type SubgroupDialogRequest,
} from "../../lib/threadSubgroupActions";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import {
  readEnvironmentThreadGroupsEnabled,
  readProjects,
  readThreadShells,
} from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { environmentThreadShells } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE, DEFAULT_RUNTIME_MODE } from "../../types";
import { useUiStateStore } from "../../uiStateStore";
import { useSetThreadGroups } from "../ThreadGroupDialog";
import { animateSidebarLayoutChanges } from "../Sidebar.logic";
import { SubgroupTreeLines, subgroupTreeIndent } from "./SubgroupTreeLines";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { toastManager } from "../ui/toast";
import { resolveHeadingStatus } from "./SidebarThreadGroup";
import {
  SIDEBAR_GROUP_DRAG_OFFSET,
  SIDEBAR_SORTABLE_DRAG_DISABLED,
  SIDEBAR_SORTABLE_DRAG_ENABLED,
  TopStatusIcon,
  resolveThreadStatusPresentation,
  type SidebarProviderEntry,
} from "./SidebarThreadRow";
import {
  SidebarDoneHoverPreview,
  resolveCompletionVisitedAt,
  unacknowledgedDoneThreads,
} from "./SidebarDoneHoverPreview";
import { SidebarGroupHoverPreview } from "./SidebarGroupHoverPreview";
import { useMarkThreadVisited } from "../../hooks/useThreadActions";

function useCreateEmptyGroup() {
  const gt = useGT();
  const { scratchEnvironmentId, openScratchProject } = useScratchProject();
  const dispatch = useOrchestrationCommand(orchestrationEnvironment.v2.dispatchCommand, {
    reportFailure: false,
  });
  return async (name: string, groupId: string = randomUUID()) => {
    const scratchEnv = scratchEnvironmentId(null);
    let project =
      scratchEnv !== null && readEnvironmentThreadGroupsEnabled(scratchEnv)
        ? await openScratchProject(scratchEnv, gt`Could not create group`)
        : null;
    if (!project) {
      project =
        readProjects().find(
          (candidate) =>
            candidate.archivedAt === null &&
            readEnvironmentThreadGroupsEnabled(candidate.environmentId),
        ) ?? null;
    }
    if (!project) {
      toastManager.add({
        type: "error",
        title: gt`Could not create group`,
        description: gt`No connected project with thread groups enabled was found.`,
      });
      return false;
    }
    const modelSelection = readThreadShells().find(
      (thread) => thread.environmentId === project.environmentId,
    )?.modelSelection ?? {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4",
    };
    const result = await dispatch({
      environmentId: project.environmentId,
      input: {
        type: "thread.create",
        commandId: CommandId.make(randomUUID()),
        threadId: ThreadId.make(randomUUID()),
        projectId: project.id,
        title: "📌",
        modelSelection,
        runtimeMode: DEFAULT_RUNTIME_MODE,
        interactionMode: DEFAULT_INTERACTION_MODE,
        branch: null,
        worktreePath: null,
        group: { id: groupId, name },
        createdBy: "user",
        creationSource: "web",
      },
    });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not create group`,
      });
      return false;
    }
    return true;
  };
}

export function SidebarSubgroupHeading(props: {
  sortableId: string;
  groupId: string;
  name: string;
  /** The subgroup's threads in this section. */
  members: readonly EnvironmentThreadShell[];
  collapsed: boolean;
  /** Collapsed around the open thread. */
  active: boolean;
  /** One flag per level down to this heading's: whether that level's line goes on below it. */
  tree: string;
  followsGroupDrag: boolean;
  contextDrag: boolean;
  draggable: boolean;
  canEdit: boolean;
  projectNameOf?: ((thread: EnvironmentThreadShell) => string | null) | undefined;
  environmentLabelOf?: ((thread: EnvironmentThreadShell) => string | null) | undefined;
  providerEntriesOf?:
    | ((thread: EnvironmentThreadShell) => ReadonlyMap<string, SidebarProviderEntry>)
    | undefined;
  onOpenThread?: ((thread: EnvironmentThreadShell) => void) | undefined;
  /** Listed when the heading is hovered. */
  previewThreads?: readonly EnvironmentThreadShell[] | undefined;
}) {
  const gt = useGT();
  const { sortableId, groupId, name, collapsed, active, members } = props;
  const label = subgroupLeaf(name);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPoint, setMenuPoint] = useState<{ x: number; y: number } | null>(null);
  const [destinations, setDestinations] = useState<
    readonly { readonly group: ThreadGroup; readonly path: string | null }[]
  >([]);
  const setGroups = useSetThreadGroups();
  const createEmptyGroup = useCreateEmptyGroup();
  const visibleMembers = members.filter(isVisibleThread);
  const localLastVisitedAtById = useUiStateStore((state) =>
    collapsed ? state.threadLastVisitedAtById : null,
  );
  const markThreadVisited = useMarkThreadVisited();
  const headingStatus = localLastVisitedAtById
    ? resolveHeadingStatus(visibleMembers, localLastVisitedAtById)
    : null;
  const doneThreads = localLastVisitedAtById
    ? unacknowledgedDoneThreads(visibleMembers, localLastVisitedAtById)
    : [];
  const acknowledgeDoneThread = (thread: EnvironmentThreadShell) => {
    markThreadVisited(
      scopeThreadRef(thread.environmentId, thread.id),
      resolveCompletionVisitedAt(thread),
    );
  };
  const status = headingStatus
    ? resolveThreadStatusPresentation(gt, { ...headingStatus, woke: false })
    : null;
  // Every member of this subgroup, and of the ones inside it, across all tabs/sections.
  const subgroupMembers = () => {
    const { byThread } = useSubgroupStore.getState();
    return readThreadShells().filter(
      (thread) =>
        thread.archivedAt === null &&
        thread.group?.id === groupId &&
        isWithinSubgroup(subgroupOf(thread, byThread), name),
    );
  };
  const prepareMenu = () => {
    const { byThread, emptyByGroup } = useSubgroupStore.getState();
    const threads = readThreadShells().filter((thread) => thread.archivedAt === null);
    setDestinations(
      appAtomRegistry.get(environmentThreadShells.listedThreadGroupsAtom).flatMap((group) =>
        [null, ...subgroupNames(threads, group.id, byThread, emptyByGroup)].flatMap((path) => {
          // Not where it already is, and not inside itself.
          const taken =
            group.id === groupId &&
            (path === subgroupParent(name) || (path !== null && isWithinSubgroup(path, name)));
          return taken ? [] : [{ group, path }];
        }),
      ),
    );
  };
  const [donePreviewOpen, setDonePreviewOpen] = useState(false);
  const { listeners, node, setNodeRef, transform, transition, isDragging } = useSortable({
    id: sortableId,
    disabled: props.draggable ? SIDEBAR_SORTABLE_DRAG_ENABLED : SIDEBAR_SORTABLE_DRAG_DISABLED,
    animateLayoutChanges: animateSidebarLayoutChanges,
  });
  const dragging = isDragging && !props.contextDrag;
  const offset = dragging ? (transform?.y ?? 0) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the lifted subgroup heading's offset to its member rows
  useLayoutEffect(() => {
    const keys = new Set(
      members.map((t) => scopedThreadKey(scopeThreadRef(t.environmentId, t.id))),
    );
    for (
      let row = node.current?.nextElementSibling;
      row instanceof HTMLElement &&
      (keys.has(row.dataset.threadItem ?? "") ||
        (row.dataset.sidebarSubgroup === groupId &&
          isWithinSubgroup(row.dataset.sidebarSubgroupPath, name)));
      row = row.nextElementSibling
    ) {
      if (offset === null) row.style.removeProperty(SIDEBAR_GROUP_DRAG_OFFSET);
      else row.style.setProperty(SIDEBAR_GROUP_DRAG_OFFSET, `${offset}px`);
    }
  }, [groupId, members, name, node, offset]);
  const moveTo = (target: ThreadGroup, path: string | null) => {
    const threads = subgroupMembers();
    moveSubgroup(groupId, name, target.id, joinSubgroup(path, label));
    if (target.id !== groupId && threads.length > 0) {
      void setGroups(threads.map((thread) => ({ thread, group: target })));
    }
  };
  return (
    <li
      ref={setNodeRef}
      data-sidebar-subgroup={groupId}
      data-sidebar-subgroup-id={sortableId}
      data-sidebar-subgroup-path={name}
      className={cn(
        "group/thread-subgroup relative flex h-8 shrink-0 list-none items-center",
        props.followsGroupDrag && "z-20 bg-sidebar",
        dragging && "z-20 rounded-md bg-sidebar shadow-lg",
      )}
      style={{
        paddingInlineStart: subgroupTreeIndent(props.tree),
        ...(props.followsGroupDrag
          ? { transform: `translate3d(0, var(${SIDEBAR_GROUP_DRAG_OFFSET}, 0px), 0)` }
          : {
              transform: props.contextDrag ? undefined : CSS.Translate.toString(transform),
              transition,
              visibility: !dragging && transform?.scaleY === 0 ? "hidden" : undefined,
            }),
      }}
      onPointerDown={(event) => {
        if (event.currentTarget.contains(event.target as Node)) listeners?.onPointerDown?.(event);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        if (!event.currentTarget.contains(event.target as Node)) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        setMenuPoint(
          event.clientX === 0 && event.clientY === 0
            ? { x: bounds.left, y: bounds.bottom }
            : { x: event.clientX, y: event.clientY },
        );
        prepareMenu();
        setMenuOpen(true);
      }}
    >
      <SubgroupTreeLines tree={props.tree} elbow="h-1/2" className="opacity-20" />
      <SidebarGroupHoverPreview
        name={label}
        previewThreads={props.previewThreads}
        projectNameOf={props.projectNameOf}
        environmentLabelOf={props.environmentLabelOf}
        providerEntriesOf={props.providerEntriesOf}
        onOpenThread={props.onOpenThread}
        suppressed={menuOpen || isDragging || donePreviewOpen}
        onClick={() => toggleSubgroup(groupId, name)}
        trigger={
          <button
            type="button"
            data-sidebar-row={sortableId}
            aria-expanded={!collapsed}
            className={cn(
              "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md ps-1 pe-2.5 any-pointer-coarse:pe-9 text-left text-sm font-medium text-sidebar-foreground/75 outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              active && "bg-primary/10 text-sidebar-foreground hover:bg-primary/15",
            )}
          />
        }
      >
        <ChevronDownIcon
          className={cn("size-3 shrink-0 text-icon-muted", collapsed && "-rotate-90")}
        />
        <span className="min-w-0 flex-1 truncate" dir={textDirection(label)}>
          {label}
        </span>
        {status ? (
          status.icon === "done" && doneThreads.length > 0 ? (
            <SidebarDoneHoverPreview
              groupName={label}
              threads={doneThreads}
              projectNameOf={props.projectNameOf}
              environmentLabelOf={props.environmentLabelOf}
              providerEntriesOf={props.providerEntriesOf}
              onOpenThread={props.onOpenThread}
              onAcknowledgeThread={acknowledgeDoneThread}
              onAcknowledgeAll={() => {
                for (const thread of doneThreads) acknowledgeDoneThread(thread);
              }}
              onOpenChange={setDonePreviewOpen}
              triggerClassName="-m-0.5 rounded-sm p-0.5 hover:bg-success/15"
            >
              <TopStatusIcon icon={status.icon} className={status.className} />
              <span className="sr-only">{status.label}</span>
            </SidebarDoneHoverPreview>
          ) : (
            <span className="flex shrink-0 items-center">
              <TopStatusIcon
                icon={status.icon}
                className={status.icon === "waiting" ? "text-info-foreground" : status.className}
              />
              <span className="sr-only">{status.label}</span>
            </span>
          )
        ) : null}
        <span className="flex min-w-3 justify-center text-xs font-normal text-secondary-label tabular-nums not-any-pointer-coarse:group-any-hover/thread-subgroup:opacity-0">
          {visibleMembers.length}
        </span>
      </SidebarGroupHoverPreview>
      <Menu
        open={menuOpen}
        onOpenChange={(open) => {
          if (open) prepareMenu();
          else setMenuPoint(null);
          setMenuOpen(open);
        }}
      >
        <span
          className={cn(
            "absolute top-0 right-0.5 bottom-0 flex items-center opacity-0 group-any-hover/thread-subgroup:opacity-100 has-[:focus-visible]:opacity-100 any-pointer-coarse:opacity-100 sm:right-1",
            menuOpen && "opacity-100",
          )}
        >
          <MenuTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Subgroup actions for ${{ name: label }}`}
              />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
        </span>
        <MenuPopup
          align={menuPoint ? "start" : "end"}
          {...(menuPoint
            ? {
                anchor: {
                  getBoundingClientRect: () =>
                    DOMRect.fromRect({ ...menuPoint, width: 0, height: 0 }),
                },
              }
            : {})}
        >
          <MenuItem
            onClick={() => openSubgroupDialog({ kind: "new-empty", groupId, parent: name })}
          >
            <FolderPlusIcon />
            <T>New subgroup…</T>
          </MenuItem>
          <MenuItem
            onClick={() =>
              openSubgroupDialog({ kind: "rename", groupId, threads: subgroupMembers(), name })
            }
          >
            <PencilIcon />
            <T>Rename subgroup</T>
          </MenuItem>
          {destinations.length > 0 ? (
            <MenuSub>
              <MenuSubTrigger disabled={!props.canEdit}>
                <FolderInputIcon />
                <T>Move to</T>
              </MenuSubTrigger>
              <MenuSubPopup>
                {destinations.map(({ group, path }) => (
                  <MenuItem key={`${group.id}\u0000${path}`} onClick={() => moveTo(group, path)}>
                    {path === null ? group.name : `${group.name} / ${subgroupLabel(path)}`}
                  </MenuItem>
                ))}
              </MenuSubPopup>
            </MenuSub>
          ) : null}
          <MenuItem
            disabled={!props.canEdit}
            onClick={() => {
              const threads = subgroupMembers();
              if (threads.length > 0) {
                const group = { id: randomUUID(), name: label };
                moveSubgroup(groupId, name, group.id, null);
                void setGroups(threads.map((thread) => ({ thread, group })));
              } else {
                const id = randomUUID();
                void createEmptyGroup(label, id).then((created) => {
                  if (created) moveSubgroup(groupId, name, id, null);
                });
              }
            }}
          >
            <FolderOutputIcon />
            <T>Make it its own group</T>
          </MenuItem>
          <MenuItem onClick={() => removeSubgroup(groupId, name, subgroupMembers())}>
            <UngroupIcon />
            <T>Remove subgroup</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </li>
  );
}

export function SubgroupDialogHost() {
  const request = useSubgroupDialog((state) => state.request);
  return request ? <SubgroupDialog request={request} /> : null;
}

function SubgroupDialog({ request }: { request: SubgroupDialogRequest }) {
  const gt = useGT();
  const [value, setValue] = useState(
    request.kind === "rename" ? subgroupLeaf(request.name) : "",
  );
  const [busy, setBusy] = useState(false);
  const createEmptyGroup = useCreateEmptyGroup();
  const name = threadGroupName(value);
  const close = () => useSubgroupDialog.setState({ request: null });
  const title =
    request.kind === "rename"
      ? gt`Rename subgroup`
      : request.kind === "new-group"
        ? gt`New group`
        : gt`New subgroup`;
  const submitLabel =
    request.kind === "rename"
      ? gt`Save`
      : request.kind === "new-group"
        ? gt`Create group`
        : gt`Create subgroup`;
  const placeholder = request.kind === "new-group" ? gt`Group name` : gt`Subgroup name`;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (name === null || busy) return;
            if (request.kind === "new") {
              // Inside the subgroup the threads share, if any.
              const { byThread } = useSubgroupStore.getState();
              const shared = request.threads
                .map((thread) => subgroupOf(thread, byThread))
                .reduce((a, b) => commonSubgroup(a, b));
              assignSubgroup(request.threads, joinSubgroup(shared, name));
              close();
            } else if (request.kind === "new-empty") {
              createEmptySubgroup(request.groupId, joinSubgroup(request.parent ?? null, name));
              close();
            } else if (request.kind === "rename") {
              renameSubgroup(request.groupId, request.name, name);
              close();
            } else {
              setBusy(true);
              void createEmptyGroup(name).then((created) => {
                setBusy(false);
                if (created) close();
              });
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <Input
              aria-label={placeholder}
              autoFocus
              placeholder={placeholder}
              value={value}
              maxLength={80}
              onChange={(event) => setValue(event.target.value)}
            />
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={name === null || busy}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
