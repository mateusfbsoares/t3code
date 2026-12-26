import { describe, expect, it } from "vite-plus/test";
import { RunAttemptId, RunId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";

import {
  formatRunChange,
  limitsAreStale,
  limitsDue,
  liveProviderRows,
  modelTokenRates,
  runCost,
  runLimitChanges,
  runLimitWindows,
  runTokens,
  splitLimitChanges,
  type RunLimitReadings,
} from "./runUsage.logic";

const runId = RunId.make("run-1");
const attempt = { id: RunAttemptId.make("attempt-1"), runId };
const usage = {
  usageScope: "main_agent",
  usageStatus: "complete",
  hasSubagents: false,
  inputTokens: 1_000,
  cachedInputTokens: 800,
  outputTokens: 50,
  otherUsage: { inputTokens: 200, outputTokens: 10 },
} as const;

describe("runTokens", () => {
  it("adds subagent work and leaves out other runs", () => {
    const tokens = runTokens(
      {
        attempts: [attempt, { id: RunAttemptId.make("attempt-2"), runId: RunId.make("run-2") }],
        providerTurns: [
          { runAttemptId: attempt.id, turnTokenUsage: usage },
          { runAttemptId: RunAttemptId.make("attempt-2"), turnTokenUsage: usage },
        ],
      },
      runId,
    );
    expect(tokens).toMatchObject({ input: 1_200, output: 60, cachedInput: 800, partial: false });
  });

  it("shows nothing when the provider reported no counts", () => {
    expect(
      runTokens({ attempts: [attempt], providerTurns: [{ runAttemptId: attempt.id }] }, runId),
    ).toBeNull();
  });
});

describe("runLimitWindows", () => {
  const window = { kind: "session", label: "Session", usedPercent: 5 } as const;
  const provider = (driver: string, ids: string[]) =>
    ({
      driver,
      usageLimits: {
        checkedAt: "2026-12-22T11:00:00.000Z",
        windows: ids.map((id) => ({ ...window, id })),
      },
    }) as unknown as ServerProvider;

  it("keeps only the pool the model spends", () => {
    const antigravity = provider("antigravity", ["gemini-5h", "3p-5h"]);
    expect(runLimitWindows(antigravity, "gemini-4-neon").map(({ id }) => id)).toEqual([
      "gemini-5h",
    ]);
    expect(runLimitWindows(antigravity, "claude-opus-5-6").map(({ id }) => id)).toEqual(["3p-5h"]);
  });
});

describe("runLimitChanges", () => {
  const at = 0;
  const end = { id: "five_hour", label: "Session", used: 4, resetsAt: "2026-12-22T16:00:00.000Z" };

  it("compares the window before and after", () => {
    expect(runLimitChanges({ at, start: [{ ...end, used: 3 }], end: [end] })[0]?.change).toBe(1);
  });

  it("gives no change without a baseline or across a reset", () => {
    const earlier = { ...end, used: 2, resetsAt: "2026-12-22T11:00:00.000Z" };
    expect(runLimitChanges({ at, end: [end] })[0]?.change).toBeNull();
    expect(runLimitChanges({ at, start: [earlier], end: [end] })[0]?.change).toBeNull();
    expect(
      runLimitChanges({ at, start: [{ ...end, used: 90 }], end: [end] })[0]?.change,
    ).toBeNull();
  });

  it("counts a window that this run opened from zero", () => {
    const unopened = { id: end.id, label: end.label, used: 0 };
    expect(runLimitChanges({ at, start: [unopened], end: [end] })[0]?.change).toBe(4);
  });
});

describe("formatRunChange", () => {
  it("never calls a rounded reading zero", () => {
    expect(formatRunChange({ change: 0, used: 12, shared: false }, "en")).toBe("<1%");
    expect(formatRunChange({ change: 2, used: 12, shared: false }, "en")).toBe("-2%");
    expect(formatRunChange({ change: 0.42, used: 5.3, shared: false }, "en")).toBe("-0.4%");
    expect(formatRunChange({ change: 2, used: 12, shared: true }, "en")).toBe("≤2%");
  });
});

describe("runCost", () => {
  const tokens = {
    input: 1_000,
    cachedInput: 700,
    cacheWrite: 200,
    output: 10,
    otherInput: 0,
    reasoning: 0,
    other: 0,
    partial: false,
  };

  it("prices each kind of token, from the model's own history", () => {
    const totals = {
      uncachedInputTokens: 100,
      cachedInputTokens: 1_000,
      cacheCreationTokens: 100,
      outputTokens: 10,
      reasoningTokens: 0,
    };
    const categoryCostUsd = { input: 400, cacheRead: 200, cacheWrite: 800, output: 200 };
    const buckets = [
      { model: "opus", totals, categoryCostUsd },
      { model: "haiku", totals, categoryCostUsd: { ...categoryCostUsd, input: 1 } },
    ];
    const rates = modelTokenRates(buckets, "opus");
    expect(rates).toEqual({ input: 4, cacheRead: 0.2, cacheWrite: 8, output: 20 });
    expect(runCost(tokens, rates!)).toBeCloseTo(400 + 140 + 1_600 + 200);
    expect(modelTokenRates(buckets, "unknown")).toBeNull();
  });

  it("assumes subagent input is cached like the main agent's", () => {
    const main = runCost({ ...tokens, output: 0 });
    expect(runCost({ ...tokens, output: 0, input: 2_000, otherInput: 1_000 })).toBeCloseTo(
      main * 2,
    );
  });
});

describe("splitLimitChanges", () => {
  const window = (used: number) => [{ id: "five_hour", label: "Session", used }];
  const run = (
    [at, endAt]: [number, number],
    [start, end]: [number, number],
    usd: number,
    overlaps: string[],
  ): RunLimitReadings => ({
    at,
    endAt,
    start: window(start),
    end: window(end),
    shared: true,
    overlaps,
    spend: { model: "opus", weight: usd, usd },
  });
  // a overlaps b, and b overlaps c; together they moved the session from 10% to 20%.
  const readings = {
    a: run([0, 50], [10, 14], 3, ["b"]),
    b: run([40, 90], [13, 19], 5, ["a", "c"]),
    c: run([80, 100], [18, 20], 2, ["b"]),
  };

  it("divides the group's change by cost, adding up to what was measured", () => {
    const parts = ["a", "b", "c"].map((id) => splitLimitChanges(readings, id)?.[0]?.change);
    expect(parts).toEqual([3, 5, 2]);
    expect(splitLimitChanges(readings, "a")?.[0]).toMatchObject({ used: 14, group: 10 });
  });

  it("waits until every overlapping run has settled", () => {
    const { endAt: _endAt, end: _end, ...running } = readings.c;
    expect(splitLimitChanges({ ...readings, c: running }, "a")).toBeNull();
  });

  it("does not compare different models without prices", () => {
    const unpriced = { ...readings.c, spend: { model: "haiku", weight: 2 } };
    expect(splitLimitChanges({ ...readings, c: unpriced }, "a")).toBeNull();
  });

  it("leaves out a run that overlapped nothing", () => {
    expect(splitLimitChanges({ a: { ...readings.a, overlaps: [] } }, "a")).toBeNull();
  });

  it("marks an estimated part", () => {
    const part = { change: 0.42, used: 14, shared: true };
    expect(formatRunChange({ ...part, group: 1 }, "en")).toBe("≈0.4%");
    expect(formatRunChange({ ...part, change: 0, group: 0 }, "en")).toBe("<1%");
  });
});

describe("liveProviderRows", () => {
  const now = Date.parse("2026-12-22T12:00:00.000Z");
  const later = "2026-12-22T16:00:00.000Z";
  const provider = (driver: string, windows: ReadonlyArray<[string, string, number, string?]>) =>
    ({
      driver,
      instanceId: driver,
      enabled: true,
      usageLimits: {
        checkedAt: "2026-12-22T11:59:00.000Z",
        windows: windows.map(([id, kind, usedPercent, resetsAt = later]) => ({
          id,
          kind,
          label: id,
          usedPercent,
          resetsAt,
        })),
      },
    }) as unknown as ServerProvider;
  const providers = [
    provider("claudeAgent", [
      ["five_hour", "session", 99],
      ["seven_day", "weekly", 99],
    ]),
    provider("codex", [
      ["primary", "session", 40, "2026-12-22T11:00:00.000Z"],
      ["secondary", "weekly", 12],
    ]),
    provider("antigravity", [
      ["3p-5h", "session", 90],
      ["gemini-5h", "session", 5],
      ["gemini-weekly", "weekly", 1],
      ["3p-weekly", "weekly", 50],
    ]),
    provider("githubCopilot", [["premium", "session", 80]]),
  ];
  const own = (driver: string, model = "") => ({ driver, name: driver, instanceId: driver, model });

  it("lists what Codex, Claude and Antigravity have left now, in that order", () => {
    expect(liveProviderRows(providers, own("claudeAgent"), now)).toMatchObject([
      // Its session window has reset since its last reading.
      { driver: "codex", name: "Codex", session: 100, weekly: 88, own: false },
      { driver: "claudeAgent", name: "Claude", session: 1, weekly: 1, own: true },
      { driver: "antigravity", pool: "gemini", session: 95, weekly: 99, own: false },
      { driver: "antigravity", pool: "3p", session: 10, weekly: 50, own: false },
    ]);
  });

  it("says when each window refills, unless it already did", () => {
    const [codex, claude] = liveProviderRows(providers, own("claudeAgent"), now);
    expect(claude).toMatchObject({ sessionResetsAt: later, weeklyResetsAt: later });
    expect(codex).not.toHaveProperty("sessionResetsAt");
    expect(codex).toHaveProperty("weeklyResetsAt", later);
  });

  it("keeps both Antigravity readings stable while the selected pool changes", () => {
    const pools = (driver: string, model: string) =>
      liveProviderRows(providers, own(driver, model), now).filter(
        (row) => row.driver === "antigravity",
      );
    expect(pools("codex", "gpt-6.2-sol")).toMatchObject([
      { pool: "gemini", session: 95, weekly: 99, own: false },
      { pool: "3p", session: 10, weekly: 50, own: false },
    ]);
    expect(pools("antigravity", "claude-opus-5-6")).toMatchObject([
      { pool: "gemini", session: 95, weekly: 99, own: false },
      { pool: "3p", session: 10, weekly: 50, own: true },
    ]);
    expect(pools("antigravity", "gemini-4-neon")).toMatchObject([
      { pool: "gemini", session: 95, weekly: 99, own: true },
      { pool: "3p", session: 10, weekly: 50, own: false },
    ]);
  });

  it("adds the selected provider when it is outside the usual list", () => {
    expect(liveProviderRows(providers, own("githubCopilot"), now).at(-1)).toMatchObject({
      driver: "githubCopilot",
      own: true,
    });
  });

  it("lists an enabled GitHub Copilot ACP provider below Antigravity even without limits", () => {
    const copilot = {
      driver: "acpRegistry",
      instanceId: "acpRegistry_github_copilot",
      displayName: "GitHub Copilot",
      enabled: true,
    } as unknown as ServerProvider;
    const rows = liveProviderRows([...providers, copilot], own("codex", "gpt-6.2-sol"), now);
    expect(rows.at(-1)).toMatchObject({
      driver: "acpRegistry",
      name: "GitHub Copilot",
      instanceId: "acpRegistry_github_copilot",
      own: false,
    });
    const disabled = { ...copilot, enabled: false } as unknown as ServerProvider;
    expect(
      liveProviderRows([...providers, disabled], own("codex", "gpt-6.2-sol"), now).some(
        (entry) => entry.instanceId === "acpRegistry_github_copilot",
      ),
    ).toBe(false);
  });

  it("asks again only for old readings, and not again right after a refusal", () => {
    const due = (at: number, asked: ReadonlyMap<string, number> = new Map()) =>
      limitsDue(providers, asked, at).map(({ driver }) => driver);
    const minutes = (count: number) => now + count * 60_000;
    expect(due(minutes(3))).toEqual([]);
    expect(due(minutes(4))).toEqual(["claudeAgent", "codex", "antigravity"]);
    expect(due(minutes(6), new Map([["claudeAgent", minutes(4)]]))).toEqual([
      "codex",
      "antigravity",
    ]);
  });

  it("retries listed providers whose limits are missing after a short cooldown", () => {
    const missing = {
      driver: "antigravity",
      instanceId: "antigravity",
      enabled: true,
      usageLimits: undefined,
    } as unknown as ServerProvider;
    const list = [missing];
    expect(limitsDue(list, new Map(), now).map(({ driver }) => driver)).toEqual(["antigravity"]);
    expect(limitsDue(list, new Map([["antigravity", now]]), now + 30_000)).toEqual([]);
    expect(
      limitsDue(list, new Map([["antigravity", now]]), now + 60_000).map(({ driver }) => driver),
    ).toEqual(["antigravity"]);
  });

  it("marks a reading as stale once another read should have replaced it", () => {
    expect(limitsAreStale("2026-12-22T11:55:00.000Z", now)).toBe(false);
    expect(limitsAreStale("2026-12-22T11:45:00.000Z", now)).toBe(true);
  });
});
