import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { create } from "zustand";

/**
 * Subgroups are a view of this app only. A thread keeps its real group, so the server and every
 * other client, mobile included, list one flat group.
 */
export const SUBGROUPS_STORAGE_KEY = "t3code:sidebar:subgroups";

export interface SubgroupAssignment {
  /** The assignment holds only while the thread stays in this group. */
  readonly groupId: string;
  readonly name: string;
}

export type SubgroupAssignments = Readonly<Record<string, SubgroupAssignment>>;
export type EmptySubgroupsByGroup = Readonly<Record<string, readonly string[]>>;

interface SubgroupState {
  readonly byThread: SubgroupAssignments;
  /** `collapseKey`s of closed subgroups. */
  readonly collapsed: readonly string[];
  /** Subgroups kept visible in a group even when empty. */
  readonly emptyByGroup: EmptySubgroupsByGroup;
}

type Thread = Pick<EnvironmentThreadShell, "environmentId" | "id" | "group">;

const keyOf = (thread: Thread) => scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

export const subgroupCollapseKey = (groupId: string, name: string) => `${groupId}\u0000${name}`;
export const subgroupItemKey = (section: string, groupId: string, name: string) =>
  `subgroup:${section}:${groupId}:${name}`;

const EMPTY: SubgroupState = { byThread: {}, collapsed: [], emptyByGroup: {} };

export function parseSubgroups(raw: string | null): SubgroupState {
  if (raw === null) return EMPTY;
  try {
    const value = JSON.parse(raw) as {
      byThread?: unknown;
      collapsed?: unknown;
      emptyByGroup?: unknown;
    };
    const byThread: Record<string, SubgroupAssignment> = {};
    for (const [key, entry] of Object.entries(value.byThread ?? {})) {
      const { groupId, name } = (entry ?? {}) as Partial<SubgroupAssignment>;
      if (typeof groupId === "string" && typeof name === "string")
        byThread[key] = { groupId, name };
    }
    const collapsed = Array.isArray(value.collapsed)
      ? value.collapsed.filter((id): id is string => typeof id === "string")
      : [];
    const emptyByGroup: Record<string, string[]> = {};
    if (value.emptyByGroup && typeof value.emptyByGroup === "object") {
      for (const [groupId, list] of Object.entries(value.emptyByGroup)) {
        if (!Array.isArray(list)) continue;
        const unique = [...new Set(list.filter((n): n is string => typeof n === "string" && n.length > 0))];
        if (unique.length > 0) emptyByGroup[groupId] = unique;
      }
    }
    return { byThread, collapsed, emptyByGroup };
  } catch {
    return EMPTY;
  }
}

const readStored = () => {
  try {
    return parseSubgroups(window.localStorage.getItem(SUBGROUPS_STORAGE_KEY));
  } catch {
    return EMPTY;
  }
};

export const useSubgroupStore = create<SubgroupState>(() => readStored());

if (typeof window !== "undefined") {
  // Another window of the app changed them.
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === SUBGROUPS_STORAGE_KEY) {
      useSubgroupStore.setState(readStored());
    }
  });
}

function save(state: Partial<SubgroupState>) {
  useSubgroupStore.setState(state);
  const { byThread, collapsed, emptyByGroup } = useSubgroupStore.getState();
  try {
    window.localStorage.setItem(
      SUBGROUPS_STORAGE_KEY,
      JSON.stringify({ byThread, collapsed, emptyByGroup }),
    );
  } catch {
    // A full or blocked store keeps the change until the app closes.
  }
}

/** The subgroup the thread lists under, or null. */
export function subgroupOf(thread: Thread, byThread: SubgroupAssignments) {
  if (!thread.group) return null;
  const assignment = byThread[keyOf(thread)];
  return assignment?.groupId === thread.group.id ? assignment.name : null;
}

/** The subgroup names that `threads` use (or empty subgroups persisted) inside the group, by name. */
export function subgroupNames(
  threads: readonly Thread[],
  groupId: string,
  byThread: SubgroupAssignments,
  emptyByGroup: EmptySubgroupsByGroup = useSubgroupStore.getState().emptyByGroup,
) {
  const names = new Set<string>(emptyByGroup[groupId] ?? []);
  for (const thread of threads) {
    if (thread.group?.id !== groupId) continue;
    const name = subgroupOf(thread, byThread);
    if (name !== null) names.add(name);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** Persists an empty subgroup inside `groupId`. */
export function createEmptySubgroup(groupId: string, name: string) {
  const { emptyByGroup } = useSubgroupStore.getState();
  const existing = emptyByGroup[groupId] ?? [];
  if (existing.includes(name)) return;
  save({
    emptyByGroup: {
      ...emptyByGroup,
      [groupId]: [...existing, name],
    },
  });
}

/** Puts grouped threads in a subgroup of their current group, or with null takes them out. */
export function assignSubgroup(threads: readonly Thread[], name: string | null) {
  const byThread = { ...useSubgroupStore.getState().byThread };
  for (const thread of threads) {
    if (name === null || !thread.group) delete byThread[keyOf(thread)];
    else byThread[keyOf(thread)] = { groupId: thread.group.id, name };
  }
  save({ byThread });
}

/** Records the subgroup before the thread's move to `groupId` lands, or clears it with null. */
export function assignSubgroupIn(
  threads: readonly Thread[],
  groupId: string,
  name: string | null,
) {
  const byThread = { ...useSubgroupStore.getState().byThread };
  for (const thread of threads) {
    if (name === null) delete byThread[keyOf(thread)];
    else byThread[keyOf(thread)] = { groupId, name };
  }
  save({ byThread });
}

/** Removes a subgroup from `groupId`, leaving its threads in the parent group. */
export function removeSubgroup(groupId: string, name: string, threads: readonly Thread[] = []) {
  const state = useSubgroupStore.getState();
  const byThread = { ...state.byThread };
  for (const thread of threads) delete byThread[keyOf(thread)];
  for (const [key, entry] of Object.entries(byThread)) {
    if (entry.groupId === groupId && entry.name === name) delete byThread[key];
  }
  const emptyByGroup = { ...state.emptyByGroup };
  const remaining = (emptyByGroup[groupId] ?? []).filter((n) => n !== name);
  if (remaining.length > 0) emptyByGroup[groupId] = remaining;
  else delete emptyByGroup[groupId];
  const collapseKey = subgroupCollapseKey(groupId, name);
  const collapsed = state.collapsed.filter((id) => id !== collapseKey);
  save({ byThread, emptyByGroup, collapsed });
}

/** Renames a subgroup inside `groupId`, updating thread assignments, empty record, and collapse state. */
export function renameSubgroup(groupId: string, oldName: string, newName: string) {
  if (oldName === newName) return;
  const state = useSubgroupStore.getState();
  const byThread = { ...state.byThread };
  for (const [key, entry] of Object.entries(byThread)) {
    if (entry.groupId === groupId && entry.name === oldName) {
      byThread[key] = { groupId, name: newName };
    }
  }
  const emptyByGroup = { ...state.emptyByGroup };
  const existing = emptyByGroup[groupId];
  if (existing && existing.includes(oldName)) {
    emptyByGroup[groupId] = [...new Set(existing.map((n) => (n === oldName ? newName : n)))];
  }
  const oldKey = subgroupCollapseKey(groupId, oldName);
  const newKey = subgroupCollapseKey(groupId, newName);
  const collapsed = state.collapsed.includes(oldKey)
    ? [...new Set(state.collapsed.map((id) => (id === oldKey ? newKey : id)))]
    : state.collapsed;
  save({ byThread, emptyByGroup, collapsed });
}

/** Moves a subgroup (its threads, empty persistence, and collapse state) to `toGroupId`. */
export function moveSubgroupToGroup(
  fromGroupId: string,
  name: string,
  toGroupId: string,
  threads: readonly Thread[],
) {
  if (fromGroupId === toGroupId) return;
  const state = useSubgroupStore.getState();
  const byThread = { ...state.byThread };
  for (const thread of threads) byThread[keyOf(thread)] = { groupId: toGroupId, name };
  for (const [key, entry] of Object.entries(byThread)) {
    if (entry.groupId === fromGroupId && entry.name === name) {
      byThread[key] = { groupId: toGroupId, name };
    }
  }
  const emptyByGroup = { ...state.emptyByGroup };
  const fromEmpty = emptyByGroup[fromGroupId];
  if (fromEmpty && fromEmpty.includes(name)) {
    const remaining = fromEmpty.filter((n) => n !== name);
    if (remaining.length > 0) emptyByGroup[fromGroupId] = remaining;
    else delete emptyByGroup[fromGroupId];
    const toEmpty = emptyByGroup[toGroupId] ?? [];
    if (!toEmpty.includes(name)) emptyByGroup[toGroupId] = [...toEmpty, name];
  }
  const oldKey = subgroupCollapseKey(fromGroupId, name);
  const newKey = subgroupCollapseKey(toGroupId, name);
  const collapsed = state.collapsed.includes(oldKey)
    ? [...new Set(state.collapsed.map((id) => (id === oldKey ? newKey : id)))]
    : state.collapsed;
  save({ byThread, emptyByGroup, collapsed });
}

export function toggleSubgroup(groupId: string, name: string) {
  const key = subgroupCollapseKey(groupId, name);
  const { collapsed } = useSubgroupStore.getState();
  save({
    collapsed: collapsed.includes(key)
      ? collapsed.filter((id) => id !== key)
      : [...collapsed, key].slice(-200),
  });
}

/**
 * Lists the members of each subgroup together, inside their group's block. A subgroup takes the
 * place of its first member, and threads in no subgroup keep theirs. The same array comes back
 * when nothing moves.
 */
export function adjacentSubgroupMembers<T extends Thread>(
  threads: T[],
  byThread: SubgroupAssignments,
): T[] {
  const blocks = new Map<string, T[]>();
  const order: (string | T)[] = [];
  for (const thread of threads) {
    const name = subgroupOf(thread, byThread);
    if (name === null) {
      order.push(thread);
      continue;
    }
    const key = subgroupCollapseKey(thread.group!.id, name);
    const block = blocks.get(key);
    if (block) block.push(thread);
    else {
      blocks.set(key, [thread]);
      order.push(key);
    }
  }
  if (blocks.size === 0) return threads;
  const result = order.flatMap((entry) => (typeof entry === "string" ? blocks.get(entry)! : entry));
  return result.every((thread, index) => thread === threads[index]) ? threads : result;
}
