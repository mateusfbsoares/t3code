import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { T, useGT } from "gt-react";
import { CheckCheckIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useHoverPreviewGate } from "~/lib/hoverModals";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { PreviewCard, PreviewCardPopup, PreviewCardTrigger } from "../ui/preview-card";
import { SidebarThreadModelControls } from "./SidebarThreadModelPicker";
import {
  SidebarProviderSingleIcon,
  SidebarProviderStack,
  TopStatusIcon,
  useSidebarThreadModel,
  type SidebarProviderEntry,
} from "./SidebarThreadRow";
import { useThreadLines } from "./threadSummaryStore";

const OPEN_DELAY_MS = 0;
const CLOSE_DELAY_MS = 200;
const EMPTY_PROVIDER_ENTRIES: ReadonlyMap<string, SidebarProviderEntry> = new Map();

/** Timestamp at or after a thread's latest completion so marking it visited clears its Done state. */
export function resolveCompletionVisitedAt(
  thread: Pick<EnvironmentThreadShell, "latestRun" | "updatedAt" | "source">,
): string {
  const candidates = [
    thread.latestRun?.completedAt,
    thread.source?.latestRunQuiet === true && thread.source.lastResultAt
      ? new Date(thread.source.lastResultAt.epochMilliseconds).toISOString()
      : undefined,
    thread.updatedAt,
  ];
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const candidate of candidates) {
    if (!candidate) continue;
    const ms = Date.parse(candidate);
    if (!Number.isNaN(ms) && ms > bestMs) {
      bestMs = ms;
      best = candidate;
    }
  }
  return best ?? new Date().toISOString();
}

function completionTimestampMs(
  thread: Pick<EnvironmentThreadShell, "latestRun" | "updatedAt" | "source">,
): number {
  if (thread.source?.latestRunQuiet === true && thread.source.lastResultAt) {
    return thread.source.lastResultAt.epochMilliseconds;
  }
  const completedMs = Date.parse(thread.latestRun?.completedAt ?? "");
  if (!Number.isNaN(completedMs)) return completedMs;
  const updatedMs = Date.parse(thread.updatedAt);
  return Number.isNaN(updatedMs) ? 0 : updatedMs;
}

/** True when a thread is ready and still carries an unseen completion (green check). */
export function isUnacknowledgedDoneThread(
  thread: EnvironmentThreadShell,
  localLastVisitedAtById: Readonly<Record<string, string>>,
): boolean {
  const lastVisitedAt = resolveThreadLastVisitedAt(
    thread.lastVisitedAt,
    localLastVisitedAtById[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
  );
  const row = { ...thread, lastVisitedAt };
  return resolveThreadListRowStatus(row) === "ready" && hasUnseenCompletion(row);
}

/** Unacknowledged finished threads from `members`, newest completion first. */
export function unacknowledgedDoneThreads(
  members: readonly EnvironmentThreadShell[],
  localLastVisitedAtById: Readonly<Record<string, string>>,
): EnvironmentThreadShell[] {
  return members
    .filter((thread) => isUnacknowledgedDoneThread(thread, localLastVisitedAtById))
    .toSorted((a, b) => completionTimestampMs(b) - completionTimestampMs(a));
}

export function SidebarDoneHoverPreview({
  groupName,
  threads,
  projectNameOf,
  environmentLabelOf,
  providerEntriesOf,
  onOpenThread,
  onAcknowledgeThread,
  onAcknowledgeAll,
  triggerClassName,
  onOpenChange,
  children,
}: {
  groupName: string;
  threads: readonly EnvironmentThreadShell[];
  projectNameOf?: ((thread: EnvironmentThreadShell) => string | null) | undefined;
  environmentLabelOf?: ((thread: EnvironmentThreadShell) => string | null) | undefined;
  providerEntriesOf?:
    | ((thread: EnvironmentThreadShell) => ReadonlyMap<string, SidebarProviderEntry>)
    | undefined;
  onOpenThread?: ((thread: EnvironmentThreadShell) => void) | undefined;
  onAcknowledgeThread: (thread: EnvironmentThreadShell) => void;
  onAcknowledgeAll: () => void;
  triggerClassName?: string | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  children: ReactNode;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);

  const isOpen = threads.length > 0 && (open || modelPickerOpen);
  const gate = useHoverPreviewGate(isOpen);
  const shown = isOpen && (gate.allowed || modelPickerOpen);
  const close = () => {
    setModelPickerOpen(false);
    setOpen(false);
    onOpenChange?.(false);
  };

  return (
    <PreviewCard
      open={isOpen}
      onDismiss={close}
      onOpenChange={(next) => {
        if (!next && modelPickerOpen) return;
        setOpen(next);
        onOpenChange?.(next);
      }}
    >
      <PreviewCardTrigger
        delay={OPEN_DELAY_MS}
        closeDelay={CLOSE_DELAY_MS}
        render={
          <span
            data-testid="sidebar-group-done-trigger"
            className={cn("inline-flex shrink-0 items-center", triggerClassName)}
          />
        }
      >
        {children}
      </PreviewCardTrigger>
      <PreviewCardPopup
        shown={shown}
        side="right"
        align="start"
        sideOffset={8}
        onPointerEnter={() => {
          setOpen(true);
          gate.onPopupEnter();
        }}
        onPointerLeave={gate.onPopupLeave}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
        className="max-h-(--available-height) w-max max-w-[min(42rem,calc(100vw-2rem))] min-w-72 overflow-y-auto"
      >
        <div className="p-1">
          <div className="flex items-center justify-between gap-3 px-2 py-1">
            <p className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <span className="truncate text-foreground" dir={textDirection(groupName) ?? "auto"}>
                {groupName}
              </span>
              <span aria-hidden>·</span>
              <span className="shrink-0">
                <T>Done</T> <span className="tabular-nums">{threads.length}</span>
              </span>
            </p>
            <button
              type="button"
              data-testid="sidebar-done-preview-ack-all"
              onClick={(event) => {
                event.stopPropagation();
                close();
                onAcknowledgeAll();
              }}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs font-medium text-success-foreground outline-hidden ring-ring transition-colors hover:bg-success/15 focus-visible:ring-2"
            >
              <CheckCheckIcon aria-hidden className="size-3.5" />
              <T>Acknowledge all</T>
            </button>
          </div>
          <ul aria-label={gt`Finished threads`} data-testid="sidebar-done-preview">
            {threads.map((thread) => (
              <li key={`${thread.environmentId}:${thread.id}`} className="flex items-start gap-1">
                <DonePreviewThread
                  thread={thread}
                  projectName={projectNameOf?.(thread) ?? null}
                  environmentLabel={environmentLabelOf?.(thread) ?? null}
                  providerEntryByInstanceId={providerEntriesOf?.(thread) ?? EMPTY_PROVIDER_ENTRIES}
                  onModelPickerOpenChange={setModelPickerOpen}
                  onOpen={() => {
                    close();
                    onOpenThread?.(thread);
                  }}
                />
                <button
                  type="button"
                  data-testid="sidebar-done-preview-ack"
                  aria-label={gt`Acknowledge`}
                  title={gt`Acknowledge without opening`}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (threads.length <= 1) {
                      close();
                    }
                    onAcknowledgeThread(thread);
                  }}
                  className="mt-1 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-sm text-success-foreground outline-hidden ring-ring transition-colors hover:bg-success/15 focus-visible:ring-2"
                >
                  <CheckCheckIcon aria-hidden className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      </PreviewCardPopup>
    </PreviewCard>
  );
}

function DonePreviewThread({
  thread,
  projectName,
  environmentLabel,
  providerEntryByInstanceId,
  onModelPickerOpenChange,
  onOpen,
}: {
  thread: EnvironmentThreadShell;
  projectName: string | null;
  environmentLabel: string | null;
  providerEntryByInstanceId: ReadonlyMap<string, SidebarProviderEntry>;
  onModelPickerOpenChange: (open: boolean) => void;
  onOpen: () => void;
}) {
  const gt = useGT();
  const lines = useThreadLines(thread);
  const displayTitle = lines.title ?? thread.title;
  const resolvedModel = useSidebarThreadModel(thread, providerEntryByInstanceId);
  const hasProvider = providerEntryByInstanceId.has(resolvedModel.displayInstanceId);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
      className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 rounded-md px-2 py-1.5 text-left text-xs outline-hidden ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
    >
      <span className="flex w-full items-start gap-2">
        <span
          role="img"
          aria-label={gt({ context: "thread status" })`Done`}
          className="text-success-foreground"
        >
          <TopStatusIcon icon="done" />
        </span>
        <span className="min-w-0 wrap-break-word" dir={textDirection(displayTitle) ?? "auto"}>
          {displayTitle}
        </span>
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
            testId="sidebar-done-preview-model"
            className="ml-auto text-2xs text-muted-foreground/80"
            onOpenChange={onModelPickerOpenChange}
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
          data-testid="sidebar-done-preview-description"
          className="w-full wrap-break-word text-muted-foreground/75"
          dir={textDirection(lines.description) ?? "auto"}
        >
          {lines.description}
        </span>
      ) : null}
    </div>
  );
}
