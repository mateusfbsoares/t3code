import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { create } from "zustand";

import { readThreadShells } from "../state/entities";
import { assignSubgroup, subgroupNames, subgroupOf, useSubgroupStore } from "./threadSubgroups";

type Thread = EnvironmentThreadShell;

export type SubgroupDialogRequest =
  | { readonly kind: "new"; readonly threads: readonly Thread[] }
  | { readonly kind: "new-empty"; readonly groupId: string; readonly parent?: string }
  | { readonly kind: "new-group" }
  | {
      readonly kind: "rename";
      readonly groupId: string;
      readonly threads: readonly Thread[];
      readonly name: string;
    };

export const useSubgroupDialog = create<{ request: SubgroupDialogRequest | null }>(() => ({
  request: null,
}));

export function openSubgroupDialog(request: SubgroupDialogRequest) {
  useSubgroupDialog.setState({ request });
}

/** What a thread menu offers, or undefined unless every thread is in one group. */
export function subgroupMenuState(threads: readonly Thread[]) {
  const groupId = threads[0]?.group?.id;
  if (groupId === undefined || threads.some((thread) => thread.group?.id !== groupId)) {
    return undefined;
  }
  const { byThread, emptyByGroup } = useSubgroupStore.getState();
  return {
    names: subgroupNames(
      readThreadShells().filter((thread) => thread.archivedAt === null),
      groupId,
      byThread,
      emptyByGroup,
    ).filter((name) => threads.some((thread) => subgroupOf(thread, byThread) !== name)),
    assigned: threads.some((thread) => subgroupOf(thread, byThread) !== null),
  };
}

/** Runs a subgroup menu item. False for every other menu item. */
export function runSubgroupAction(action: string, threads: readonly Thread[]) {
  if (action === "subgroup-new") useSubgroupDialog.setState({ request: { kind: "new", threads } });
  else if (action === "subgroup-remove") assignSubgroup(threads, null);
  else if (action.startsWith("subgroup:")) {
    assignSubgroup(threads, action.slice("subgroup:".length));
  } else return false;
  return true;
}
