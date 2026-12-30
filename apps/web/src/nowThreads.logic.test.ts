import { describe, expect, it } from "vite-plus/test";

import { deskBadge, nowBadge, sortNowEntries } from "./nowThreads.logic";

const now = Date.parse("2026-12-26T20:00:00Z");
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();

describe("nowBadge", () => {
  it("escalates as the window closes", () => {
    const badge = (minutes: number) => {
      const { level, label } = nowBadge(at(minutes), now);
      return `${level} ${label}`;
    };
    expect(badge(3 * 1440)).toBe("later 3d");
    expect(badge(2 * 1440)).toBe("soon 2d");
    expect(badge(2 * 1440 - 1)).toBe("soon 1d 23h");
    expect(badge(1440)).toBe("soon 1d");
    expect(badge(1439)).toBe("soon 23h");
    expect(badge(60)).toBe("soon 1h");
    expect(badge(59)).toBe("now now");
    expect(badge(0)).toBe("now now");
    expect(badge(-12)).toBe("late 12m late");
    expect(badge(-1500)).toBe("late 1d 1h late");
    expect(nowBadge(null, now)).toEqual({ level: "now", label: "now" });
  });
});

describe("deskBadge", () => {
  it("counts down to the end of the date", () => {
    const evening = new Date(2026, 11, 26, 20).getTime();
    expect(deskBadge("2026-12-28", evening)).toEqual({ level: "soon", label: "2d" });
    expect(deskBadge("2026-12-27", evening)).toEqual({ level: "soon", label: "1d 4h" });
    expect(deskBadge("2026-12-26", evening)).toEqual({ level: "soon", label: "4h" });
    expect(deskBadge("2026-12-25", evening)).toEqual({ level: "late", label: "20h late" });
    expect(deskBadge(undefined, evening)).toEqual({ level: "now", label: "now" });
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
