import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../test-fixtures";
import {
  adjacentSubgroupMembers,
  assignSubgroup,
  createEmptySubgroup,
  moveSubgroupToGroup,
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
  useSubgroupStore.setState({ byThread: {}, collapsed: [], emptyByGroup: {} });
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
    expect(parseSubgroups("nonsense")).toEqual({ byThread: {}, collapsed: [], emptyByGroup: {} });
    expect(parseSubgroups('{"byThread":{"x":null},"collapsed":[1],"emptyByGroup":{"g":[1,""]}}')).toEqual({
      byThread: {},
      collapsed: [],
      emptyByGroup: {},
    });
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
    moveSubgroupToGroup("g1", "Renamed", "g2", [t1]);
    expect(useSubgroupStore.getState().emptyByGroup).toEqual({ g2: ["Renamed"] });
    expect(useSubgroupStore.getState().byThread["local:a"]).toEqual({
      groupId: "g2",
      name: "Renamed",
    });
    expect(useSubgroupStore.getState().collapsed).toContain(subgroupCollapseKey("g2", "Renamed"));

    removeSubgroup("g2", "Renamed", [t1]);
    expect(useSubgroupStore.getState()).toEqual({ byThread: {}, collapsed: [], emptyByGroup: {} });
  });
});
