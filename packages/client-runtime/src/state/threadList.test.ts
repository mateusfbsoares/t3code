import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import { partitionThreadList } from "./threadList.ts";

function shell(
  id: string,
  snoozedUntil: string | null,
  snoozedAt: string | null = null,
): EnvironmentThreadShell {
  const thread: Partial<EnvironmentThreadShell> = {
    id: ThreadId.make(id),
    environmentId: EnvironmentId.make("env-a"),
    projectId: ProjectId.make("project-a"),
    title: id,
    updatedAt: "2026-04-10T00:00:00.000Z",
    archivedAt: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    snoozedUntil,
    snoozedAt,
  };
  return thread as EnvironmentThreadShell;
}

describe("partitionThreadList", () => {
  it("orders snoozed threads by wake time, missing or invalid wakes first, undated ties in input order", () => {
    const partition = partitionThreadList({
      threads: [
        shell("late", "2026-04-12T09:00:00.000Z"),
        shell("tie-a", "2026-04-11T09:00:00.000Z"),
        shell("invalid", "not a date"),
        shell("early", "2026-04-10T13:00:00.000Z"),
        shell("tie-b", "2026-04-11T09:00:00.000Z"),
        shell("missing", null),
      ],
      now: "2026-04-10T12:00:00.000Z",
      overrideThread: (thread) => ({ section: "snoozed", thread }),
    });

    expect(partition.snoozedThreads.map((thread) => thread.id)).toEqual([
      "invalid",
      "missing",
      "early",
      "tie-a",
      "tie-b",
      "late",
    ]);
  });

  it("orders equal wake times by most recently snoozed first", () => {
    const indefinitely = "9999-12-31T23:59:59.000Z";
    const partition = partitionThreadList({
      threads: [
        shell("forever-old", indefinitely, "2026-04-08T09:00:00.000Z"),
        shell("tie-old", "2026-04-11T09:00:00.000Z", "2026-04-09T09:00:00.000Z"),
        shell("forever-new", indefinitely, "2026-04-10T09:00:00.000Z"),
        shell("tie-unknown", "2026-04-11T09:00:00.000Z"),
        shell("tie-new", "2026-04-11T09:00:00.000Z", "2026-04-10T10:00:00.000Z"),
        shell("forever-mid", indefinitely, "2026-04-09T09:00:00.000Z"),
      ],
      now: "2026-04-10T12:00:00.000Z",
      overrideThread: (thread) => ({ section: "snoozed", thread }),
    });

    expect(partition.snoozedThreads.map((thread) => thread.id)).toEqual([
      "tie-new",
      "tie-old",
      "tie-unknown",
      "forever-new",
      "forever-mid",
      "forever-old",
    ]);
  });

  it("orders finite wakes soonest first, indefinite at the bottom, and most recently snoozed first on ties", () => {
    const indefinite = "9999-12-31T23:59:59.000Z";
    const partition = partitionThreadList({
      threads: [
        shell("indef-old", indefinite, "2026-04-03T12:00:00.000Z"),
        shell("indef-mid", indefinite, "2026-04-05T12:00:00.000Z"),
        shell("late", "2026-04-12T09:00:00.000Z", "2026-04-10T11:00:00.000Z"),
        shell("tie-older", "2026-04-11T09:00:00.000Z", "2026-04-09T09:00:00.000Z"),
        shell("tie-newer", "2026-04-11T09:00:00.000Z", "2026-04-10T09:00:00.000Z"),
        shell("early", "2026-04-10T13:00:00.000Z", "2026-04-08T12:00:00.000Z"),
        shell("indef-recent", indefinite, "2026-04-10T01:00:00.000Z"),
      ],
      now: "2026-04-10T12:00:00.000Z",
    });

    expect(partition.snoozedThreads.map((thread) => thread.id)).toEqual([
      "early",
      "tie-newer",
      "tie-older",
      "late",
      "indef-recent",
      "indef-mid",
      "indef-old",
    ]);
  });
});
