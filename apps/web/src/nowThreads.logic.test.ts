import { describe, expect, it } from "vite-plus/test";

import { nowBadge, sortNowEntries } from "./nowThreads.logic";

const now = Date.parse("2026-12-26T20:00:00Z");
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();

describe("nowBadge", () => {
  it("escalates as the window closes", () => {
    expect(nowBadge(at(180), now)).toEqual({ level: "later", label: "3h" });
    expect(nowBadge(at(40), now)).toEqual({ level: "soon", label: "40m" });
    expect(nowBadge(at(12), now)).toEqual({ level: "now", label: "12m" });
    expect(nowBadge(at(0), now)).toEqual({ level: "now", label: "now" });
    expect(nowBadge(at(-12), now)).toEqual({ level: "now", label: "12m late" });
    expect(nowBadge(null, now)).toEqual({ level: "now", label: "now" });
  });
});

describe("sortNowEntries", () => {
  it("puts undated entries first, then the earliest window", () => {
    const entry = (threadId: string, until: string | null) => ({
      threadId,
      until,
      reason: "",
      addedAt: at(0),
    });
    const sorted = sortNowEntries([entry("b", at(60)), entry("a", at(5)), entry("c", null)]);
    expect(sorted.map((item) => item.threadId)).toEqual(["c", "a", "b"]);
  });
});
