import { Tabs } from "@base-ui/react/tabs";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CheckCheckIcon,
  CircleDashedIcon,
  ClockIcon,
  FolderPlusIcon,
  InboxIcon,
} from "lucide-react";
import { useState } from "react";

import { useHoverPreviewGate } from "~/lib/hoverModals";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import type { SnoozePreset } from "../Sidebar.snooze";
import { Menu, MenuItem, MenuPopup } from "../ui/menu";
import { PreviewCard, PreviewCardPopup, PreviewCardTrigger } from "../ui/preview-card";
import {
  closeSidebarThreadHoverPreview,
  openSidebarThreadHoverPreview,
  leaveSidebarThreadHoverPreview,
} from "./SidebarThreadHoverPreview";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  resolveSideChatsStatusPresentation,
  resolveThreadStatusPresentation,
  SidebarProviderSingleIcon,
  SidebarProviderStack,
  ThreadStateTime,
  TopStatusIcon,
  useSidebarThreadModel,
  WorkingSideChatList,
  type SidebarProviderEntry,
} from "./SidebarThreadRow";
import { SnoozeHoverPicker } from "./SnoozeHoverPicker";
import { SidebarThreadModelControls } from "./SidebarThreadModelPicker";
import { useThreadLines } from "./threadSummaryStore";

export const SidebarTabSchema = Schema.Literals([
  "inbox",
  "working",
  "snoozed",
  "archived",
  "settled",
]);
export type SidebarTab = typeof SidebarTabSchema.Type;

const PREVIEW_THREAD_COUNT = 10;
const EMPTY_PROVIDER_ENTRIES: ReadonlyMap<string, SidebarProviderEntry> = new Map();

interface SidebarTabContent {
  /** Can be more than `threads`, which holds the loaded ones only. */
  readonly count: number;
  readonly threads: readonly EnvironmentThreadShell[];
}

/** Which part of the thread list shows, with a live count on each tab and its threads on hover. */
export function SidebarThreadTabs({
  tab,
  tabs,
  projectNameOf,
  environmentLabelOf,
  providerEntriesOf,
  timestampFormat,
  onSelect,
  onOpenThread,
  onUnarchiveThread,
  onOpenSideChat,
  onSnoozeThread,
  onUnsnoozeThread,
  onCreateGroup,
}: {
  tab: SidebarTab;
  tabs: Readonly<Record<SidebarTab, SidebarTabContent>>;
  projectNameOf: (thread: EnvironmentThreadShell) => string | null;
  environmentLabelOf: (thread: EnvironmentThreadShell) => string | null;
  providerEntriesOf?: (thread: EnvironmentThreadShell) => ReadonlyMap<string, SidebarProviderEntry>;
  timestampFormat?: TimestampFormat;
  onSelect: (tab: SidebarTab) => void;
  onOpenThread: (thread: EnvironmentThreadShell) => void;
  onUnarchiveThread: (thread: EnvironmentThreadShell) => void;
  onOpenSideChat?: (thread: EnvironmentThreadShell, sideChatId: ThreadId) => void;
  onSnoozeThread?: (
    thread: EnvironmentThreadShell,
    preset: Pick<SnoozePreset, "snoozedUntil">,
  ) => void;
  onUnsnoozeThread?: (thread: EnvironmentThreadShell) => void;
  onCreateGroup?: () => void;
}) {
  const gt = useGT();
  const [previewed, setPreviewed] = useState<SidebarTab | null>(null);
  const [snoozePickerOpen, setSnoozePickerOpen] = useState(false);
  const [inboxMenuPoint, setInboxMenuPoint] = useState<{ x: number; y: number } | null>(null);
  const [modelPickerTab, setModelPickerTab] = useState<SidebarTab | null>(null);
  const [hoverPreviewTab, setHoverPreviewTab] = useState<SidebarTab | null>(null);
  const gate = useHoverPreviewGate(previewed !== null);
  const dismissPreview = () => {
    closeSidebarThreadHoverPreview();
    setSnoozePickerOpen(false);
    setModelPickerTab(null);
    setHoverPreviewTab(null);
    setPreviewed(null);
  };
  // As the sidebar narrows, labels give way to icons one by one. Counts and Working always show.
  const entries = [
    {
      value: "inbox",
      label: gt({ context: "sidebar section" })`Inbox`,
      Icon: InboxIcon,
      iconClass: "@max-[25rem]:hidden @max-[18rem]:block",
      labelClass: "@max-[18rem]:hidden",
      faint: false,
    },
    {
      value: "working",
      label: gt({ context: "sidebar section" })`Working`,
      Icon: CircleDashedIcon,
      iconClass: "@max-[15.5rem]:hidden",
      labelClass: "",
      faint: false,
    },
    {
      value: "snoozed",
      label: gt({ context: "sidebar section" })`Snoozed`,
      Icon: ClockIcon,
      iconClass: "",
      labelClass: "@max-[21.5rem]:hidden",
      faint: true,
    },
    {
      value: "archived",
      label: gt({ context: "sidebar section" })`Archived`,
      Icon: ArchiveIcon,
      iconClass: "",
      labelClass: "@max-[25rem]:hidden",
      faint: true,
    },
    {
      value: "settled",
      label: gt({ context: "sidebar section" })`Settled`,
      Icon: CheckCheckIcon,
      iconClass: "@max-[25rem]:hidden @max-[23.5rem]:block",
      labelClass: "@max-[23.5rem]:hidden",
      faint: true,
    },
  ] as const;
  return (
    <Tabs.Root className="@container mt-2" value={tab}>
      <Tabs.List aria-label={gt`Threads`} className="flex items-center justify-between">
        {entries.map(({ value, label, Icon, iconClass, labelClass, faint }) => {
          const { count, threads } = tabs[value];
          const isWorkingActive = value === "working" && count > 0;
          const showIcon = value !== "working" || isWorkingActive;
          // The open tab's threads are already listed right below.
          const canPreview = value !== tab && threads.length > 0;
          const keepOpenForPicker =
            (value === "snoozed" && snoozePickerOpen) ||
            modelPickerTab === value ||
            hoverPreviewTab === value;
          const open = canPreview && (previewed === value || keepOpenForPicker);
          return (
            <PreviewCard
              key={value}
              open={open}
              onDismiss={dismissPreview}
              onOpenChange={(open) =>
                setPreviewed((current) => (open ? value : current === value ? null : current))
              }
            >
              <PreviewCardTrigger
                delay={0}
                render={
                  <Tabs.Tab
                    value={value}
                    aria-label={`${label} ${count}`}
                    onClick={() => {
                      closeSidebarThreadHoverPreview();
                      setModelPickerTab(null);
                      setHoverPreviewTab(null);
                      setPreviewed(null);
                      onSelect(value);
                    }}
                    onContextMenu={
                      value === "inbox" && onCreateGroup
                        ? (event) => {
                            event.preventDefault();
                            setPreviewed(null);
                            const bounds = event.currentTarget.getBoundingClientRect();
                            setInboxMenuPoint(
                              event.clientX === 0 && event.clientY === 0
                                ? { x: bounds.left, y: bounds.bottom }
                                : { x: event.clientX, y: event.clientY },
                            );
                          }
                        : undefined
                    }
                    data-testid={`sidebar-tab-${value}`}
                    className={cn(
                      "flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs font-medium outline-hidden ring-ring focus-visible:ring-2 focus-visible:ring-inset @max-[18rem]:gap-0.5 @max-[18rem]:px-1 @max-[13rem]:gap-px @max-[13rem]:px-0.5",
                      "text-[0.6875rem] @max-[28rem]:gap-0.5 @max-[28rem]:px-1",
                      value === tab
                        ? "bg-sidebar-row-active text-sidebar-foreground"
                        : faint
                          ? "text-sidebar-muted-foreground/60 hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                          : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
                      isWorkingActive && "text-info-foreground hover:text-info-foreground",
                    )}
                  />
                }
              >
                {showIcon ? (
                  <Icon aria-hidden className={cn("size-3 shrink-0 -translate-y-px", iconClass)} />
                ) : null}
                <span className={labelClass}>{label}</span>
                <span
                  className={cn(
                    "tabular-nums",
                    // The narrowest sidebar has no room for an archive count; hovering shows it.
                    value === "archived" && "@max-[13rem]:hidden",
                  )}
                >
                  {count}
                </span>
              </PreviewCardTrigger>
              <PreviewCardPopup
                shown={open && (gate.allowed || keepOpenForPicker)}
                side="bottom"
                onPointerEnter={() => {
                  setPreviewed(value);
                  gate.onPopupEnter();
                }}
                onPointerLeave={gate.onPopupLeave}
                className="max-h-(--available-height) w-max max-w-[min(42rem,calc(100vw-2rem))] min-w-72 overflow-y-auto"
              >
                <div className="p-1">
                  <p className="px-2 py-1 text-xs font-medium text-muted-foreground">
                    {label} <span className="tabular-nums">{count}</span>
                  </p>
                  <ul aria-label={label} data-testid="sidebar-tab-preview">
                    {threads.slice(0, PREVIEW_THREAD_COUNT).map((thread) => (
                      <li
                        key={`${thread.environmentId}:${thread.id}`}
                        className={value === "archived" ? "flex items-start gap-1" : undefined}
                      >
                        <PreviewThread
                          thread={thread}
                          projectName={projectNameOf(thread)}
                          environmentLabel={environmentLabelOf(thread)}
                          providerEntryByInstanceId={
                            providerEntriesOf?.(thread) ?? EMPTY_PROVIDER_ENTRIES
                          }
                          timestampFormat={timestampFormat}
                          onSnooze={
                            onSnoozeThread ? (preset) => onSnoozeThread(thread, preset) : undefined
                          }
                          onUnsnooze={onUnsnoozeThread ? () => onUnsnoozeThread(thread) : undefined}
                          onSnoozePickerOpenChange={
                            value === "snoozed" ? setSnoozePickerOpen : undefined
                          }
                          onModelPickerOpenChange={(open) =>
                            setModelPickerTab((current) =>
                              open ? value : current === value ? null : current,
                            )
                          }
                          onHoverPreviewOpenChange={(open) =>
                            setHoverPreviewTab((current) =>
                              open ? value : current === value ? null : current,
                            )
                          }
                          onOpen={() => {
                            dismissPreview();
                            onOpenThread(thread);
                          }}
                          onOpenSideChat={
                            onOpenSideChat
                              ? (sideChatId) => {
                                  setPreviewed(null);
                                  onOpenSideChat(thread, sideChatId);
                                }
                              : undefined
                          }
                        />
                        {value === "archived" ? (
                          <button
                            type="button"
                            aria-label={gt`Unarchive`}
                            title={gt`Unarchive without opening`}
                            onClick={() => onUnarchiveThread(thread)}
                            className="mt-1 inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground outline-hidden ring-ring hover:bg-accent hover:text-foreground focus-visible:ring-2"
                          >
                            <ArchiveRestoreIcon aria-hidden className="size-3.5" />
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  {count > PREVIEW_THREAD_COUNT ? (
                    <p className="px-2 py-1 text-xs text-muted-foreground">
                      {gt`${{ count: count - PREVIEW_THREAD_COUNT }} more`}
                    </p>
                  ) : null}
                </div>
              </PreviewCardPopup>
            </PreviewCard>
          );
        })}
      </Tabs.List>
      {onCreateGroup ? (
        <Menu
          open={inboxMenuPoint !== null}
          onOpenChange={(open) => {
            if (!open) setInboxMenuPoint(null);
          }}
        >
          <MenuPopup
            align="start"
            {...(inboxMenuPoint
              ? {
                  anchor: {
                    getBoundingClientRect: () =>
                      DOMRect.fromRect({ ...inboxMenuPoint, width: 0, height: 0 }),
                  },
                }
              : {})}
          >
            <MenuItem
              onClick={() => {
                setInboxMenuPoint(null);
                onCreateGroup();
              }}
            >
              <FolderPlusIcon />
              <T>New group…</T>
            </MenuItem>
          </MenuPopup>
        </Menu>
      ) : null}
    </Tabs.Root>
  );
}

export function PreviewThread({
  thread,
  projectName,
  environmentLabel,
  providerEntryByInstanceId,
  timestampFormat,
  onSnooze,
  onUnsnooze,
  onSnoozePickerOpenChange,
  onModelPickerOpenChange,
  onHoverPreviewOpenChange,
  onOpen,
  onOpenSideChat,
}: {
  thread: EnvironmentThreadShell;
  projectName: string | null;
  environmentLabel: string | null;
  providerEntryByInstanceId: ReadonlyMap<string, SidebarProviderEntry>;
  timestampFormat?: TimestampFormat | undefined;
  onSnooze?: ((preset: Pick<SnoozePreset, "snoozedUntil">) => void) | undefined;
  onUnsnooze?: (() => void) | undefined;
  onSnoozePickerOpenChange?: ((open: boolean) => void) | undefined;
  onModelPickerOpenChange?: ((open: boolean) => void) | undefined;
  onHoverPreviewOpenChange?: ((open: boolean) => void) | undefined;
  onOpen: () => void;
  onOpenSideChat?: ((sideChatId: ThreadId) => void) | undefined;
}) {
  const gt = useGT();
  const status =
    resolveThreadStatusPresentation(gt, {
      status: resolveThreadListRowStatus(thread),
      goal: thread.goal?.status === "active",
      woke: false,
      unread: false,
    }) ?? resolveSideChatsStatusPresentation(gt, thread.workingSideChats?.length ?? 0);
  const lines = useThreadLines(thread);
  const displayTitle = lines.title ?? thread.title;
  const resolvedModel = useSidebarThreadModel(thread, providerEntryByInstanceId);
  const hasProvider = providerEntryByInstanceId.has(resolvedModel.displayInstanceId);
  const canEditSnooze =
    thread.snoozedUntil != null &&
    onSnooze != null &&
    onUnsnooze != null &&
    timestampFormat != null &&
    Date.parse(thread.snoozedUntil) > Date.now();
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onPointerEnter={(event) => {
        const popup = event.currentTarget.closest<HTMLElement>(
          "[data-testid='sidebar-tab-preview'], [data-testid='sidebar-group-preview'], [data-testid='provider-threads-preview']",
        );
        const anchorRect = (popup ?? event.currentTarget).getBoundingClientRect();
        const rowRect = event.currentTarget.getBoundingClientRect();
        const threadRef = scopeThreadRef(thread.environmentId, thread.id);
        openSidebarThreadHoverPreview({
          threadRef,
          row: event.currentTarget,
          anchorRight: anchorRect.right,
          anchorTop: rowRect.top,
          onOpenThread: onOpen,
          keepTabOpen: onHoverPreviewOpenChange,
        });
      }}
      onPointerLeave={leaveSidebarThreadHoverPreview}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
      className="flex w-full cursor-pointer flex-col gap-0.5 rounded-md px-2 py-1.5 text-left text-xs outline-hidden ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
    >
      {/* Details wrap below the title instead of squeezing it into a narrow column. */}
      <span className="flex w-full flex-wrap items-start gap-x-2 gap-y-0.5">
        <span className="flex max-w-full min-w-0 items-start gap-2">
          {status ? (
            <span role="img" aria-label={status.label} className={status.className}>
              <TopStatusIcon icon={status.icon} />
            </span>
          ) : null}
          <span
            data-testid="sidebar-tab-preview-title"
            className="min-w-0 wrap-break-word"
            dir={textDirection(displayTitle) ?? "auto"}
          >
            {displayTitle}
          </span>
        </span>
        {canEditSnooze ? (
          <SnoozeHoverPicker
            snoozedUntil={thread.snoozedUntil!}
            environmentId={thread.environmentId}
            timestampFormat={timestampFormat}
            onSnooze={onSnooze}
            onUnsnooze={onUnsnooze}
            onOpenChange={(open) => {
              // The picker opens where the thread preview would sit.
              if (open) closeSidebarThreadHoverPreview();
              onSnoozePickerOpenChange?.(open);
            }}
            side="right"
            align="start"
            sideOffset={10}
            className="-mx-1 px-1 transition-colors hover:bg-info/15"
          >
            <ThreadStateTime thread={thread} />
          </SnoozeHoverPicker>
        ) : (
          <ThreadStateTime thread={thread} />
        )}
        {environmentLabel ? (
          <span
            className="max-w-36 shrink-0 truncate text-muted-foreground/60"
            dir={textDirection(environmentLabel) ?? "auto"}
          >
            {environmentLabel}
          </span>
        ) : null}
        {projectName ? (
          <span className="max-w-48 shrink-0 truncate text-muted-foreground">{projectName}</span>
        ) : null}
        {hasProvider || resolvedModel.label ? (
          <SidebarThreadModelControls
            thread={thread}
            resolvedModel={resolvedModel}
            providerEntryByInstanceId={providerEntryByInstanceId}
            testId="sidebar-tab-preview-model"
            className="ml-auto text-2xs text-muted-foreground/80"
            onOpenChange={(open) => {
              if (open) closeSidebarThreadHoverPreview();
              onModelPickerOpenChange?.(open);
            }}
          >
            <SidebarProviderStack
              thread={thread}
              providerEntryByInstanceId={providerEntryByInstanceId}
              overrideInstanceId={resolvedModel.displayInstanceId}
            />
            {resolvedModel.currentLabel ? (
              <span className="max-w-36 truncate leading-none font-normal">
                {resolvedModel.currentLabel}
              </span>
            ) : null}
            {resolvedModel.currentEffort ? (
              <span className="shrink-0 leading-none font-normal text-muted-foreground/60">
                {resolvedModel.currentEffort}
              </span>
            ) : null}
            {resolvedModel.nextLabel ? (
              <>
                <span className="shrink-0 leading-none text-muted-foreground/60">→</span>
                {resolvedModel.nextInstanceId &&
                resolvedModel.nextInstanceId !== resolvedModel.displayInstanceId ? (
                  <SidebarProviderSingleIcon
                    instanceId={resolvedModel.nextInstanceId}
                    providerEntryByInstanceId={providerEntryByInstanceId}
                  />
                ) : null}
                <span className="max-w-36 truncate leading-none font-normal">
                  {resolvedModel.nextLabel}
                </span>
                {resolvedModel.nextEffort ? (
                  <span className="shrink-0 leading-none font-normal text-muted-foreground/60">
                    {resolvedModel.nextEffort}
                  </span>
                ) : null}
              </>
            ) : null}
          </SidebarThreadModelControls>
        ) : null}
      </span>
      {lines.description ? (
        <span
          data-testid="sidebar-tab-preview-description"
          className="w-full wrap-break-word text-muted-foreground/75"
          dir={textDirection(lines.description) ?? "auto"}
        >
          {lines.description}
        </span>
      ) : null}
      {onOpenSideChat ? (
        <WorkingSideChatList thread={thread} onOpen={onOpenSideChat} className="ms-3 -me-1.5" />
      ) : null}
    </div>
  );
}
