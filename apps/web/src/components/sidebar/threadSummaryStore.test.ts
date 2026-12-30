import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

import {
  hasManualThreadTitle,
  lockManualThreadTitle,
  parseThreadSummaries,
  unlockManualThreadTitle,
  withSummaryTitles,
} from "./threadSummaryStore";

const file = (threads: unknown) => JSON.stringify({ version: 1, environmentId: "env", threads });

describe("parseThreadSummaries", () => {
  it("keys summaries by environment and keeps unchanged ones identical", () => {
    const first = parseThreadSummaries(
      file({ a: { title: "A", description: "One" }, b: { title: "B", description: "Two" } }),
      new Map(),
    );
    const second = parseThreadSummaries(
      file({ a: { title: "A", description: "One" }, b: { title: "B2", description: "Two" } }),
      first ?? new Map(),
    );
    expect(second?.get("env:a")).toBe(first?.get("env:a"));
    expect(second?.get("env:b")).toEqual({ title: "B2", description: "Two" });
  });

  it("also accepts legacy subtitle entries as title", () => {
    const parsed = parseThreadSummaries(
      file({ a: { subtitle: "Old subtitle", description: "One" } }),
      new Map(),
    );
    expect(parsed?.get("env:a")).toEqual({ title: "Old subtitle", description: "One" });
  });

  it("rejects a page served instead of the file and skips malformed entries", () => {
    expect(parseThreadSummaries("<!doctype html>", new Map())).toBeNull();
    expect(parseThreadSummaries(file({ a: { title: 1 } }), new Map())?.size).toBe(0);
  });

  it("renames listed threads that have a generated title", () => {
    const environmentId = "env" as EnvironmentId;
    const shells = ["a", "b"].map((id) => ({ environmentId, id: id as ThreadId, title: "Old" }));
    const renamed = withSummaryTitles(
      shells,
      new Map([["env:a", { title: "New", description: "One" }]]),
    );
    expect(renamed.map((shell) => shell.title)).toEqual(["New", "Old"]);
    expect(renamed[1]).toBe(shells[1]);
    const again = withSummaryTitles(
      shells,
      new Map([["env:a", { title: "New", description: "Two" }]]),
    );
    expect(again[0]).toBe(renamed[0]);
  });

  it("keeps manual titles on locked threads and resumes generated titles once unlocked", () => {
    const environmentId = "env" as EnvironmentId;
    const threadId = "manual" as ThreadId;
    const shells = [
      { environmentId, id: threadId, title: "Manual name" },
      { environmentId, id: "auto" as ThreadId, title: "Old auto" },
    ];
    const titles = new Map([
      ["env:manual", { title: "Generated manual", description: "Desc 1" }],
      ["env:auto", { title: "Generated auto", description: "Desc 2" }],
    ]);

    expect(hasManualThreadTitle(environmentId, threadId)).toBe(false);
    lockManualThreadTitle(environmentId, threadId);
    expect(hasManualThreadTitle(environmentId, threadId)).toBe(true);

    const locked = withSummaryTitles(shells, titles, new Set(["env:manual"]));
    expect(locked.map((shell) => shell.title)).toEqual(["Manual name", "Generated auto"]);
    expect(locked[0]).toBe(shells[0]);

    unlockManualThreadTitle(environmentId, threadId);
    expect(hasManualThreadTitle(environmentId, threadId)).toBe(false);
    const unlocked = withSummaryTitles(shells, titles, new Set());
    expect(unlocked.map((shell) => shell.title)).toEqual(["Generated manual", "Generated auto"]);
  });
});
