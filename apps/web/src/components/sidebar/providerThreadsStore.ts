import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { useEffect } from "react";
import { create } from "zustand";

import type { SnoozePreset } from "../Sidebar.snooze";
import type { SidebarProviderEntry } from "./SidebarThreadRow";

export const PROVIDER_THREAD_GROUPS = ["working", "inbox", "snoozed", "archived"] as const;
export type ProviderThreadGroup = (typeof PROVIDER_THREAD_GROUPS)[number];

export interface ProviderThreadActions {
  projectNameOf: (thread: EnvironmentThreadShell) => string | null;
  environmentLabelOf: (thread: EnvironmentThreadShell) => string | null;
  onOpenThread: (thread: EnvironmentThreadShell) => void;
  onUnarchiveThread: (thread: EnvironmentThreadShell) => void;
  onOpenSideChat: (thread: EnvironmentThreadShell, sideChatId: ThreadId) => void;
  onSnoozeThread: (
    thread: EnvironmentThreadShell,
    preset: Pick<SnoozePreset, "snoozedUntil">,
  ) => void;
  onUnsnoozeThread: (thread: EnvironmentThreadShell) => void;
}

export interface ProviderThreads {
  readonly groups: Readonly<Record<ProviderThreadGroup, ReadonlyArray<EnvironmentThreadShell>>>;
  readonly entriesByEnvironment: ReadonlyMap<string, ReadonlyMap<string, SidebarProviderEntry>>;
  readonly timestampFormat: TimestampFormat;
  readonly actions: ProviderThreadActions;
}

/** The sidebar's thread lists, shared with the usage rows, which also render outside it. */
export const useProviderThreadsStore = create<{ value: ProviderThreads | null }>(() => ({
  value: null,
}));

function sameThreads(
  left: ReadonlyArray<EnvironmentThreadShell>,
  right: ReadonlyArray<EnvironmentThreadShell>,
  archived: boolean,
): boolean {
  return (
    left.length === right.length &&
    left.every((thread, index) => {
      const other = right[index]!;
      // Archived shells are rebuilt on every sidebar render, so compare what the menu shows.
      return archived
        ? thread.id === other.id &&
            thread.environmentId === other.environmentId &&
            thread.updatedAt === other.updatedAt
        : thread === other;
    })
  );
}

/** Publishes the lists, leaving subscribers alone when nothing they show changed. */
export function publishProviderThreads(next: ProviderThreads): void {
  const current = useProviderThreadsStore.getState().value;
  if (current) {
    // Handlers change identity on each render; readers keep one object with the latest of each.
    Object.assign(current.actions, next.actions);
    if (
      current.timestampFormat === next.timestampFormat &&
      current.entriesByEnvironment === next.entriesByEnvironment &&
      PROVIDER_THREAD_GROUPS.every((group) =>
        sameThreads(current.groups[group], next.groups[group], group === "archived"),
      )
    ) {
      return;
    }
    useProviderThreadsStore.setState({ value: { ...next, actions: current.actions } });
    return;
  }
  useProviderThreadsStore.setState({ value: next });
}

export function clearProviderThreads(): void {
  useProviderThreadsStore.setState({ value: null });
}

/** Renders nothing. A component of its own, so publishing does not undo the sidebar's memoization. */
export function ProviderThreadsPublisher({
  working,
  inbox,
  snoozed,
  archived,
  entriesByEnvironment,
  timestampFormat,
  ...actions
}: ProviderThreadActions &
  ProviderThreads["groups"] &
  Pick<ProviderThreads, "entriesByEnvironment" | "timestampFormat">) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the usage rows live outside this tree
  useEffect(() => {
    publishProviderThreads({
      groups: { working, inbox, snoozed, archived },
      entriesByEnvironment,
      timestampFormat,
      actions,
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drop the lists with the sidebar
  useEffect(() => clearProviderThreads, []);
  return null;
}
