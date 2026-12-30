import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../test-fixtures";
import {
  adjacentSubgroupMembers,
  assignSubgroup,
  createEmptySubgroup,
  joinSubgroup,
  moveSubgroup,
  nestGroup,
  orderSubgroups,
  sortSubgroupNames,
  parseSubgroups,
  removeSubgroup,
  renameSubgroup,
  subgroupCollapseKey,
  subgroupNames,
  subgroupOf,
  toggleSubgroup,
  useSubgroupStore,
  type SubgroupAssignments,
} from "./threadSubgroups";

const thread = (id: string, groupId?: string) =>
  makeThreadFixture({
    environmentId: EnvironmentId.make("local"),
    projectId: ProjectId.make("project"),
    id: ThreadId.make(id),
    ...(groupId ? { group: { id: groupId, name: groupId } } : {}),
  });
const assignments = (entries: Record<string, [string, string]>): SubgroupAssignments =>
  Object.fromEntries(
    Object.entries(entries).map(([id, [groupId, name]]) => [`local:${id}`, { groupId, name }]),
  );

beforeEach(() => {
  useSubgroupStore.setState({ byThread: {}, collapsed: [], emptyByGroup: {}, orderByGroup: {} });
});

describe("thread subgroups", () => {
  it("lists each subgroup's members together and leaves the rest in place", () => {
    const threads = [thread("a", "t3"), thread("b", "t3"), thread("c", "t3"), thread("d")];
    const byThread = assignments({ a: ["t3", "patches"], c: ["t3", "patches"] });
    expect(adjacentSubgroupMembers(threads, byThread).map((t) => t.id)).toEqual([
      "a",
      "c",
      "b",
      "d",
    ]);
    expect(adjacentSubgroupMembers(threads, {})).toBe(threads);
  });

  it("forgets a subgroup once the thread leaves its group", () => {
    const byThread = assignments({ a: ["t3", "patches"] });
    expect(subgroupOf(thread("a", "t3"), byThread)).toBe("patches");
    expect(subgroupOf(thread("a", "other"), byThread)).toBeNull();
    expect(subgroupOf(thread("a"), byThread)).toBeNull();
    expect(subgroupNames([thread("a", "other")], "other", byThread, {})).toEqual([]);
  });

  it("ignores a damaged saved value", () => {
    expect(parseSubgroups("nonsense")).toEqual({ byThread: {}, collapsed: [], emptyByGroup: {}, orderByGroup: {} });
    expect(parseSubgroups('{"byThread":{"x":null},"collapsed":[1],"emptyByGroup":{"g":[1,""]}}')).toEqual({
      byThread: {},
      collapsed: [],
      emptyByGroup: {},
      orderByGroup: {},
    });
  });

  it("deals a group's subgroups into their places in the saved order", () => {
    const threads = [thread("a", "t3"), thread("b", "t3"), thread("c", "t3")];
    const byThread = assignments({ a: ["t3", "one"], c: ["t3", "two"] });
    expect(
      adjacentSubgroupMembers(threads, byThread, { t3: ["two", "one"] }).map((t) => t.id),
    ).toEqual(["c", "b", "a"]);
  });

  it("saves a dragged order and keeps it through rename, move, and remove", () => {
    createEmptySubgroup("g1", "a");
    orderSubgroups("g1", ["c", "a", "b"]);
    orderSubgroups("g1", ["b", "a"]);
    expect(useSubgroupStore.getState().orderByGroup.g1).toEqual(["b", "a", "c"]);
    expect(sortSubgroupNames(["a", "new", "b"], ["b", "a"])).toEqual(["b", "a", "new"]);
    renameSubgroup("g1", "a", "z");
    moveSubgroup("g1", "b", "g2", "b");
    removeSubgroup("g1", "c");
    expect(useSubgroupStore.getState().orderByGroup.g1).toEqual(["z"]);
  });

  it("persists empty subgroups and supports rename, move, and remove", () => {
    const t1 = thread("a", "g1");
    createEmptySubgroup("g1", "Empty");
    expect(subgroupNames([], "g1", {}, useSubgroupStore.getState().emptyByGroup)).toEqual(["Empty"]);

    toggleSubgroup("g1", "Empty");
    expect(useSubgroupStore.getState().collapsed).toContain(subgroupCollapseKey("g1", "Empty"));

    renameSubgroup("g1", "Empty", "Renamed");
    expect(useSubgroupStore.getState().emptyByGroup).toEqual({ g1: ["Renamed"] });
    expect(useSubgroupStore.getState().collapsed).toContain(subgroupCollapseKey("g1", "Renamed"));

    assignSubgroup([t1], "Renamed");
    moveSubgroup("g1", "Renamed", "g2", "Renamed");
    expect(useSubgroupStore.getState().emptyByGroup).toEqual({ g2: ["Renamed"] });
    expect(useSubgroupStore.getState().byThread["local:a"]).toEqual({
      groupId: "g2",
      name: "Renamed",
    });
    expect(useSubgroupStore.getState().collapsed).toContain(subgroupCollapseKey("g2", "Renamed"));

    removeSubgroup("g2", "Renamed", [t1]);
    expect(useSubgroupStore.getState()).toEqual({ byThread: {}, collapsed: [], emptyByGroup: {}, orderByGroup: {} });
  });

  it("nests subgroups at any depth and carries what is inside them", () => {
    const [a, b, c] = [thread("a", "g1"), thread("b", "g1"), thread("c", "g1")];
    const deep = joinSubgroup(joinSubgroup("x", "y"), "z");
    assignSubgroup([a], deep);
    assignSubgroup([c], "x");
    const { byThread } = useSubgroupStore.getState();
    expect(subgroupNames([a, b, c], "g1", byThread, {})).toEqual([
      "x",
      joinSubgroup("x", "y"),
      deep,
    ]);
    expect(adjacentSubgroupMembers([a, b, c], byThread).map((t) => t.id)).toEqual(["a", "c", "b"]);

    createEmptySubgroup("g1", joinSubgroup(deep, "empty"));
    toggleSubgroup("g1", deep);
    renameSubgroup("g1", "x", "w");
    const renamed = joinSubgroup(joinSubgroup("w", "y"), "z");
    expect(subgroupOf(a, useSubgroupStore.getState().byThread)).toBe(renamed);
    expect(useSubgroupStore.getState().collapsed).toEqual([subgroupCollapseKey("g1", renamed)]);

    // A subgroup cannot move inside itself.
    moveSubgroup("g1", "w", "g1", joinSubgroup(renamed, "w"));
    expect(subgroupOf(c, useSubgroupStore.getState().byThread)).toBe("w");

    // Removing a middle level lifts what was inside it by one.
    removeSubgroup("g1", joinSubgroup("w", "y"));
    expect(subgroupOf(a, useSubgroupStore.getState().byThread)).toBe(joinSubgroup("w", "z"));
    expect(useSubgroupStore.getState().emptyByGroup.g1).toEqual([
      joinSubgroup(joinSubgroup("w", "z"), "empty"),
    ]);

    nestGroup([a, b, c], "g1", "g2", "old");
    const nested = useSubgroupStore.getState();
    expect(nested.byThread["local:a"]!.name).toBe(joinSubgroup(joinSubgroup("old", "w"), "z"));
    expect(nested.byThread["local:b"]!.name).toBe("old");
    expect(Object.keys(nested.emptyByGroup)).toEqual(["g2"]);
  });
});
