import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { isThreadRunWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useGT } from "gt-react";
import { ArchiveRestoreIcon } from "lucide-react";
import { useState, type ReactElement } from "react";

import { selectQueuedDraftModels, useComposerDraftStore } from "../../composerDraftStore";
import { useHoverPreviewGate } from "~/lib/hoverModals";
import { getModelEffortLabel } from "../chat/modelEffortLabel";
import { antigravityModelPool } from "../chat/runUsage.logic";
import { PreviewCard, PreviewCardPopup, PreviewCardTrigger } from "../ui/preview-card";
import {
  isOnProvider,
  threadsOnProvider,
  type ProviderTarget,
  type ProviderThreadSelection,
} from "./providerThreads.logic";
import {
  PROVIDER_THREAD_GROUPS,
  useProviderThreadsStore,
  type ProviderThreadGroup,
  type ProviderThreads,
} from "./providerThreadsStore";
import { PreviewThread } from "./SidebarThreadTabs";
import { closeSidebarThreadHoverPreview } from "./SidebarThreadHoverPreview";

const PREVIEW_THREAD_COUNT = 10;

const EMPTY_ENTRIES: ProviderThreads["entriesByEnvironment"] extends ReadonlyMap<string, infer V>
  ? V
  : never = new Map();

/** The model each thread is on: the running one while it works, else the one picked next. */
function useThreadSelection(value: ProviderThreads | null) {
  // Picking a model only writes a draft, so follow the drafts too.
  const models = useComposerDraftStore(selectQueuedDraftModels);
  return (thread: EnvironmentThreadShell, includeEffort = true): ProviderThreadSelection | null => {
    const queued =
      models.size && !isThreadRunWorking(thread)
        ? models.get(scopedThreadKey({ environmentId: thread.environmentId, threadId: thread.id }))
        : undefined;
    const selection = queued ?? thread.modelSelection;
    const instanceId =
      queued?.instanceId ?? thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
    const entry = value?.entriesByEnvironment.get(thread.environmentId)?.get(instanceId);
    if (!entry) return null;
    return {
      driver: entry.driverKind,
      instanceId,
      pool:
        entry.driverKind === "antigravity"
          ? (antigravityModelPool(selection.model) ?? "gemini")
          : undefined,
      effort: includeEffort ? getModelEffortLabel(selection, entry.models, entry.driverKind) : null,
    };
  };
}

export type ProviderThreadsOf = (
  target: ProviderTarget,
) => Readonly<Record<ProviderThreadGroup, ReadonlyArray<EnvironmentThreadShell>>> | null;

/** Null until a sidebar has published its lists. */
export function useProviderThreads(): {
  readonly value: ProviderThreads | null;
  readonly threadsOf: ProviderThreadsOf;
  readonly countsOf: (
    targets: readonly ProviderTarget[],
  ) => ReadonlyArray<{ working: number; inbox: number }> | null;
} {
  const value = useProviderThreadsStore((store) => store.value);
  const selectionOf = useThreadSelection(value);
  return {
    value,
    countsOf: (targets) => {
      if (!value) return null;
      const counts = targets.map(() => ({ working: 0, inbox: 0 }));
      for (const group of ["working", "inbox"] as const) {
        for (const thread of value.groups[group]) {
          const selection = selectionOf(thread, false);
          if (!selection) continue;
          for (let index = 0; index < targets.length; index += 1) {
            if (isOnProvider(selection, targets[index]!)) counts[index]![group] += 1;
          }
        }
      }
      return counts;
    },
    threadsOf: (target) => {
      if (!value) return null;
      const on = (group: ProviderThreadGroup) =>
        threadsOnProvider(value.groups[group], selectionOf, target);
      return {
        working: on("working"),
        inbox: on("inbox"),
        snoozed: on("snoozed"),
        archived: on("archived"),
      };
    },
  };
}

/** A provider row's threads on hover, in the style of the sidebar tabs' previews. */
export function ProviderThreadsPreview({
  name,
  target,
  value,
  threadsOf,
  trigger,
}: {
  readonly name: string;
  readonly target: ProviderTarget;
  readonly value: ProviderThreads;
  readonly threadsOf: ProviderThreadsOf;
  readonly trigger: ReactElement<Record<string, unknown>>;
}) {
  const gt = useGT();
  const [hovered, setHovered] = useState(false);
  // A picker opened from a row lives outside the card, which must stay under it.
  const [pickerOpen, setPickerOpen] = useState(false);
  const [threadPreviewOpen, setThreadPreviewOpen] = useState(false);
  const [expanded, setExpanded] = useState<Partial<Record<ProviderThreadGroup, number>>>({});
  const pinned = pickerOpen || threadPreviewOpen;
  const open = hovered || pinned;
  const gate = useHoverPreviewGate(open);
  const visible = gate.allowed || pinned;
  const groups = visible ? threadsOf(target) : null;
  const labels: Record<ProviderThreadGroup, string> = {
    working: gt({ context: "sidebar section" })`Working`,
    inbox: gt({ context: "sidebar section" })`Inbox`,
    snoozed: gt({ context: "sidebar section" })`Snoozed`,
    archived: gt({ context: "sidebar section" })`Archived`,
  };
  const close = () => {
    closeSidebarThreadHoverPreview();
    setPickerOpen(false);
    setThreadPreviewOpen(false);
    setHovered(false);
  };
  const shown = groups ? PROVIDER_THREAD_GROUPS.filter((group) => groups[group].length > 0) : [];
  const { actions } = value;
  return (
    <PreviewCard open={open} onOpenChange={setHovered} onDismiss={close}>
      <PreviewCardTrigger delay={0} render={trigger} />
      <PreviewCardPopup
        shown={visible}
        side="right"
        align="start"
        onPointerEnter={() => {
          setHovered(true);
          gate.onPopupEnter();
        }}
        onPointerLeave={gate.onPopupLeave}
        className="max-h-(--available-height) w-max max-w-[min(42rem,calc(100vw-2rem))] min-w-72 overflow-y-auto transition-none"
      >
        <div className="p-1 font-normal" data-testid="provider-threads-preview">
          {shown.length === 0 ? (
            <p className="px-2 py-1 text-xs text-muted-foreground">{gt`No threads on ${{ name }}`}</p>
          ) : null}
          {shown.map((group) => {
            const threads = groups![group];
            const limit = expanded[group] ?? PREVIEW_THREAD_COUNT;
            return (
              <section key={group}>
                <p className="px-2 py-1 text-xs font-medium text-muted-foreground">
                  {labels[group]} <span className="tabular-nums">{groups![group].length}</span>
                </p>
                <ul aria-label={labels[group]}>
                  {threads.slice(0, limit).map((thread) => (
                    <li
                      key={`${thread.environmentId}:${thread.id}`}
                      className="flex items-start gap-1 [content-visibility:auto] [contain-intrinsic-size:auto_3rem]"
                    >
                      <PreviewThread
                        thread={thread}
                        projectName={actions.projectNameOf(thread)}
                        environmentLabel={actions.environmentLabelOf(thread)}
                        providerEntryByInstanceId={
                          value.entriesByEnvironment.get(thread.environmentId) ?? EMPTY_ENTRIES
                        }
                        timestampFormat={value.timestampFormat}
                        onSnooze={(preset) => actions.onSnoozeThread(thread, preset)}
                        onUnsnooze={() => actions.onUnsnoozeThread(thread)}
                        onSnoozePickerOpenChange={group === "snoozed" ? setPickerOpen : undefined}
                        onModelPickerOpenChange={setPickerOpen}
                        onHoverPreviewOpenChange={setThreadPreviewOpen}
                        onOpen={() => {
                          close();
                          actions.onOpenThread(thread);
                        }}
                        onOpenSideChat={(sideChatId) => {
                          close();
                          actions.onOpenSideChat(thread, sideChatId);
                        }}
                      />
                      {group === "archived" ? (
                        <button
                          type="button"
                          aria-label={gt`Unarchive`}
                          title={gt`Unarchive without opening`}
                          onClick={() => actions.onUnarchiveThread(thread)}
                          className="mt-1 inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground outline-hidden ring-ring hover:bg-accent hover:text-foreground focus-visible:ring-2"
                        >
                          <ArchiveRestoreIcon aria-hidden className="size-3.5" />
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {threads.length > limit ? (
                  <button
                    type="button"
                    className="cursor-pointer px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
                    onClick={() =>
                      setExpanded({ ...expanded, [group]: limit + PREVIEW_THREAD_COUNT })
                    }
                  >
                    {gt`${{ count: threads.length - limit }} more`}
                  </button>
                ) : null}
              </section>
            );
          })}
        </div>
      </PreviewCardPopup>
    </PreviewCard>
  );
}
