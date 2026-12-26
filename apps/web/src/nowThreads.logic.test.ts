import { describe, expect, it } from "vite-plus/test";

import { dueLabel, nowBadge, sortNowEntries } from "./nowThreads.logic";

const now = Date.parse("2026-12-26T20:00:00Z");
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();

describe("nowBadge", () => {
  it("escalates as the window closes", () => {
    expect(nowBadge(at(3 * 1440), now)).toEqual({ level: "later", label: "3d" });
    expect(nowBadge(at(3 * 1440 - 1), now)).toEqual({ level: "soon", label: "2d" });
    expect(nowBadge(at(180), now)).toEqual({ level: "soon", label: "3h" });
    expect(nowBadge(at(31), now)).toEqual({ level: "soon", label: "31m" });
    expect(nowBadge(at(30), now)).toEqual({ level: "now", label: "30m" });
    expect(nowBadge(at(0), now)).toEqual({ level: "now", label: "now" });
    expect(nowBadge(at(-12), now)).toEqual({ level: "late", label: "12m late" });
    expect(nowBadge(at(-200), now)).toEqual({ level: "late", label: "3h late" });
    expect(nowBadge(null, now)).toEqual({ level: "now", label: "now" });
  });
});

describe("dueLabel", () => {
  it("counts calendar days to the date", () => {
    const noon = new Date(2026, 11, 26, 12).getTime();
    expect(dueLabel("2026-12-28", noon)).toBe("2d");
    expect(dueLabel("2026-12-26", noon)).toBe("today");
    expect(dueLabel("2026-12-25", noon)).toBe("1d late");
    expect(dueLabel(undefined, noon)).toBe("now");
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
