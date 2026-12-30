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

export type SubgroupOrderByGroup = Readonly<Record<string, readonly string[]>>;

interface SubgroupState {
  readonly byThread: SubgroupAssignments;
  /** `collapseKey`s of closed subgroups. */
  readonly collapsed: readonly string[];
  /** Subgroups kept visible in a group even when empty. */
  readonly emptyByGroup: EmptySubgroupsByGroup;
  /** Subgroup names by group, in the order they were dragged into. Unlisted ones follow. */
  readonly orderByGroup: SubgroupOrderByGroup;
}

type Thread = Pick<EnvironmentThreadShell, "environmentId" | "id" | "group">;

/*
 * Subgroups nest at any depth. A subgroup's name, everywhere it is stored or passed around, is its
 * path inside the group: the segments joined by a character nobody types. A top-level subgroup is
 * just its own name, so what was saved before nesting still reads the same.
 */
export const SUBGROUP_SEPARATOR = "\u001f";

export const subgroupSegments = (path: string) => path.split(SUBGROUP_SEPARATOR);
export const subgroupDepth = (path: string | null) =>
  path === null ? 0 : subgroupSegments(path).length;
export const subgroupLeaf = (path: string) => subgroupSegments(path).at(-1)!;
export const joinSubgroup = (parent: string | null, name: string) =>
  parent === null ? name : `${parent}${SUBGROUP_SEPARATOR}${name}`;
export function subgroupParent(path: string): string | null {
  const at = path.lastIndexOf(SUBGROUP_SEPARATOR);
  return at < 0 ? null : path.slice(0, at);
}
/** The path and every subgroup above it, outermost first. */
export function subgroupLineage(path: string): string[] {
  const segments = subgroupSegments(path);
  return segments.map((_, index) => segments.slice(0, index + 1).join(SUBGROUP_SEPARATOR));
}
/** Whether `path` is `ancestor` or lists somewhere inside it. */
export const isWithinSubgroup = (path: string | null | undefined, ancestor: string) =>
  path === ancestor || (path?.startsWith(ancestor + SUBGROUP_SEPARATOR) ?? false);
/** The innermost subgroup holding both, or null when only the group does. */
export function commonSubgroup(a: string | null, b: string | null): string | null {
  if (a === null || b === null) return null;
  return subgroupLineage(a).findLast((path) => isWithinSubgroup(b, path)) ?? null;
}
export const subgroupLabel = (path: string, separator = " / ") =>
  subgroupSegments(path).join(separator);
/** Whether the subgroup, or one above it, is closed. */
export const isSubgroupClosed = (
  groupId: string,
  path: string,
  collapsed: readonly string[],
) => subgroupLineage(path).some((p) => collapsed.includes(subgroupCollapseKey(groupId, p)));

const compareSubgroups = (a: string, b: string) => {
  const left = subgroupSegments(a);
  const right = subgroupSegments(b);
  for (let i = 0; i < left.length && i < right.length; i += 1) {
    const order = left[i]!.localeCompare(right[i]!);
    if (order !== 0) return order;
  }
  return left.length - right.length;
};

const keyOf = (thread: Thread) => scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

export const subgroupCollapseKey = (groupId: string, name: string) => `${groupId}\u0000${name}`;
export const subgroupItemKey = (section: string, groupId: string, name: string) =>
  `subgroup:${section}:${groupId}:${name}`;

const EMPTY: SubgroupState = { byThread: {}, collapsed: [], emptyByGroup: {}, orderByGroup: {} };

function parseNameLists(value: unknown): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  if (!value || typeof value !== "object") return result;
  for (const [groupId, list] of Object.entries(value)) {
    if (!Array.isArray(list)) continue;
    const unique = [...new Set(list.filter((n): n is string => typeof n === "string" && n.length > 0))];
    if (unique.length > 0) result[groupId] = unique;
  }
  return result;
}

export function parseSubgroups(raw: string | null): SubgroupState {
  if (raw === null) return EMPTY;
  try {
    const value = JSON.parse(raw) as {
      byThread?: unknown;
      collapsed?: unknown;
      emptyByGroup?: unknown;
      orderByGroup?: unknown;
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
    return {
      byThread,
      collapsed,
      emptyByGroup: parseNameLists(value.emptyByGroup),
      orderByGroup: parseNameLists(value.orderByGroup),
    };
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
  const { byThread, collapsed, emptyByGroup, orderByGroup } = useSubgroupStore.getState();
  try {
    window.localStorage.setItem(
      SUBGROUPS_STORAGE_KEY,
      JSON.stringify({ byThread, collapsed, emptyByGroup, orderByGroup }),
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

/** Every subgroup of the group that `threads` or an empty one use, parents before children. */
export function subgroupNames(
  threads: readonly Thread[],
  groupId: string,
  byThread: SubgroupAssignments,
  emptyByGroup: EmptySubgroupsByGroup = useSubgroupStore.getState().emptyByGroup,
) {
  const names = new Set<string>();
  const add = (path: string) => {
    for (const each of subgroupLineage(path)) names.add(each);
  };
  for (const path of emptyByGroup[groupId] ?? []) add(path);
  for (const thread of threads) {
    if (thread.group?.id !== groupId) continue;
    const path = subgroupOf(thread, byThread);
    if (path !== null) add(path);
  }
  return [...names].sort(compareSubgroups);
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

/**
 * Moves a subgroup and all inside it to the path `to` of `toGroupId`. With `to` null it dissolves
 * into that group: its own threads take no subgroup and the ones inside it move up a level.
 */
export function moveSubgroup(
  fromGroupId: string,
  from: string,
  toGroupId: string,
  to: string | null,
) {
  if (fromGroupId === toGroupId && (from === to || isWithinSubgroup(to, from))) return;
  /** The new path, null for no subgroup, or undefined for a path outside the moved one. */
  const moved = (path: string): string | null | undefined => {
    if (path === from) return to;
    if (!isWithinSubgroup(path, from)) return undefined;
    return joinSubgroup(to, path.slice(from.length + 1));
  };
  const state = useSubgroupStore.getState();
  const byThread = { ...state.byThread };
  for (const [key, entry] of Object.entries(byThread)) {
    const path = entry.groupId === fromGroupId ? moved(entry.name) : undefined;
    if (path === null) delete byThread[key];
    else if (path !== undefined) byThread[key] = { groupId: toGroupId, name: path };
  }
  const carry = (lists: Readonly<Record<string, readonly string[]>>) => {
    const kept: string[] = [];
    const carried: string[] = [];
    for (const path of lists[fromGroupId] ?? []) {
      const next = moved(path);
      if (next === undefined) kept.push(path);
      else if (next !== null) carried.push(next);
    }
    const result: Record<string, readonly string[]> = { ...lists, [fromGroupId]: kept };
    result[toGroupId] = [...new Set([...(result[toGroupId] ?? []), ...carried])];
    for (const groupId of new Set([fromGroupId, toGroupId])) {
      if (result[groupId]!.length === 0) delete result[groupId];
    }
    return result;
  };
  const collapsed = [
    ...new Set(
      state.collapsed.flatMap((id) => {
        const [groupId, path = ""] = id.split("\u0000");
        const next = groupId === fromGroupId ? moved(path) : undefined;
        if (next === undefined) return [id];
        return next === null ? [] : [subgroupCollapseKey(toGroupId, next)];
      }),
    ),
  ];
  save({
    byThread,
    collapsed,
    emptyByGroup: carry(state.emptyByGroup),
    orderByGroup: carry(state.orderByGroup),
  });
}

/** Removes a subgroup, leaving its threads and subgroups one level up. */
export function removeSubgroup(groupId: string, path: string, threads: readonly Thread[] = []) {
  const parent = subgroupParent(path);
  const state = useSubgroupStore.getState();
  const byThread = { ...state.byThread };
  for (const thread of threads) {
    if (parent === null && byThread[keyOf(thread)]?.name === path) delete byThread[keyOf(thread)];
  }
  const without = (lists: Readonly<Record<string, readonly string[]>>) => {
    const result: Record<string, readonly string[]> = { ...lists };
    const kept = (result[groupId] ?? []).filter((each) => each !== path);
    if (kept.length > 0) result[groupId] = kept;
    else delete result[groupId];
    return result;
  };
  // Its own records go first, so they are not handed on to the parent.
  save({
    byThread,
    emptyByGroup: without(state.emptyByGroup),
    orderByGroup: without(state.orderByGroup),
    collapsed: state.collapsed.filter((id) => id !== subgroupCollapseKey(groupId, path)),
  });
  moveSubgroup(groupId, path, groupId, parent);
}

/** Renames a subgroup's last segment, keeping what is inside it. */
export function renameSubgroup(groupId: string, path: string, name: string) {
  moveSubgroup(groupId, path, groupId, joinSubgroup(subgroupParent(path), name));
}

/** Records a whole group becoming the subgroup `name` of another, its subgroups inside it. */
export function nestGroup(
  threads: readonly Thread[],
  fromGroupId: string,
  toGroupId: string,
  name: string,
) {
  const state = useSubgroupStore.getState();
  const byThread = { ...state.byThread };
  for (const thread of threads) {
    const path = subgroupOf(thread, state.byThread);
    byThread[keyOf(thread)] = {
      groupId: toGroupId,
      name: path === null ? name : joinSubgroup(name, path),
    };
  }
  const nest = (lists: Readonly<Record<string, readonly string[]>>) => {
    const { [fromGroupId]: from = [], ...rest } = lists;
    if (from.length === 0) return rest;
    const nested = from.map((path) => joinSubgroup(name, path));
    return { ...rest, [toGroupId]: [...new Set([...(rest[toGroupId] ?? []), ...nested])] };
  };
  save({
    byThread,
    emptyByGroup: nest(state.emptyByGroup),
    orderByGroup: nest(state.orderByGroup),
    collapsed: state.collapsed.map((id) => {
      const [groupId, path = ""] = id.split("\u0000");
      return groupId === fromGroupId
        ? subgroupCollapseKey(toGroupId, joinSubgroup(name, path))
        : id;
    }),
  });
}

function editOrder(
  orderByGroup: SubgroupOrderByGroup,
  groupId: string,
  edit: (names: readonly string[]) => readonly string[],
): SubgroupOrderByGroup {
  const names = orderByGroup[groupId];
  if (!names) return orderByGroup;
  return { ...orderByGroup, [groupId]: edit(names) };
}

/** Saves the order of a group's subgroups. Ones the list does not show now keep their turn last. */
export function orderSubgroups(groupId: string, names: readonly string[]) {
  const { orderByGroup } = useSubgroupStore.getState();
  const hidden = (orderByGroup[groupId] ?? []).filter((name) => !names.includes(name));
  save({ orderByGroup: { ...orderByGroup, [groupId]: [...names, ...hidden] } });
}

/** Sorts names by the saved order. Unsaved ones follow, as given. */
export function sortSubgroupNames(
  names: readonly string[],
  saved: readonly string[] = [],
): string[] {
  const rank = (name: string) => {
    const index = saved.indexOf(name);
    return index < 0 ? saved.length : index;
  };
  return names.toSorted((a, b) => rank(a) - rank(b));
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
 * Lists the members of each subgroup together, inside their group's block and their parent's. A
 * subgroup takes the place of its first member, and threads directly in a parent keep theirs. A
 * saved order then deals sibling subgroups into those places. The same array comes back when
 * nothing moves.
 */
export function adjacentSubgroupMembers<T extends Thread>(
  threads: T[],
  byThread: SubgroupAssignments,
  orderByGroup: SubgroupOrderByGroup = {},
): T[] {
  const arrange = (list: readonly T[], depth: number): readonly T[] => {
    const blocks = new Map<string, T[]>();
    const order: (string | T)[] = [];
    for (const thread of list) {
      const path = subgroupOf(thread, byThread);
      if (path === null || subgroupDepth(path) <= depth) {
        order.push(thread);
        continue;
      }
      const child = subgroupSegments(path)
        .slice(0, depth + 1)
        .join(SUBGROUP_SEPARATOR);
      const key = subgroupCollapseKey(thread.group!.id, child);
      const block = blocks.get(key);
      if (block) block.push(thread);
      else {
        blocks.set(key, [thread]);
        order.push(key);
      }
    }
    if (blocks.size === 0) return list;
    for (const [groupId, saved] of Object.entries(orderByGroup)) {
      const prefix = subgroupCollapseKey(groupId, "");
      const places = order.flatMap((entry, index) =>
        typeof entry === "string" && entry.startsWith(prefix) ? [index] : [],
      );
      const names = places.map((index) => (order[index] as string).slice(prefix.length));
      for (const [turn, name] of sortSubgroupNames(names, saved).entries()) {
        order[places[turn]!] = prefix + name;
      }
    }
    return order.flatMap((entry) =>
      typeof entry === "string" ? arrange(blocks.get(entry)!, depth + 1) : entry,
    );
  };
  const result = arrange(threads, 0);
  return result.every((thread, index) => thread === threads[index]) ? threads : [...result];
}
