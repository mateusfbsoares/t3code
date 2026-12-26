import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { RunId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";

import { runLimitChanges, splitLimitChanges } from "./runUsage.logic";
import { readRunLimits } from "./runUsageStore";
import { createRunUsageTracker, type RunUsageSource } from "./runUsageTracker";

const NOW = "2026-12-22T12:00:00.000Z";
const account = { driver: "codex", used: 0, refreshes: 0, checkedAt: "", refused: false };
const source: RunUsageSource = {
  read: () => ({
    driver: ProviderDriverKind.make(account.driver),
    usageLimits: {
      checkedAt: account.checkedAt,
      ...(account.refused ? {} : { resetCredits: { availableCount: 1 } }),
      windows: [{ id: "five_hour", kind: "session", label: "Session", usedPercent: account.used }],
    },
  }),
  refresh: async () => {
    account.refreshes += 1;
    account.checkedAt = DateTime.formatIso(DateTime.makeUnsafe(vi.getMockedSystemTime()!));
  },
  spend: async ({ runId, model }) => ({ model, weight: runId === "second" ? 1 : 3 }),
};

const thread = (id: string, status: string, startedAt = NOW) =>
  ({
    environmentId: "local",
    providerInstanceId: "claudeAgent",
    modelSelection: { model: "claude-opus-5-6" },
    latestRun: { runId: id, status, startedAt, requestedAt: startedAt, completedAt: null },
  }) as unknown as EnvironmentThreadShell;

const settle = () => vi.advanceTimersByTimeAsync(1_000);
const change = (id: string) => runLimitChanges(readRunLimits(RunId.make(id)))[0]?.change;

describe("createRunUsageTracker", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse(NOW) });
    account.driver = "codex";
    account.refused = false;
    account.used = 3;
    account.refreshes = 0;
    account.checkedAt = "2026-12-22T09:00:00.000Z";
  });
  afterEach(() => vi.useRealTimers());

  it("reads the limits before and after a run", async () => {
    const track = createRunUsageTracker(source);
    track([thread("solo", "running")]);
    await settle();
    account.used = 5;
    track([thread("solo", "completed")]);
    await settle();
    expect(change("solo")).toBe(2);
    expect(readRunLimits(RunId.make("solo"))?.shared).toBeUndefined();
    expect(account.refreshes).toBe(2);
  });

  it("marks both runs when they overlap on one account", async () => {
    const track = createRunUsageTracker(source);
    track([thread("first", "running")]);
    track([thread("first", "running"), thread("second", "running")]);
    await settle();
    expect(readRunLimits(RunId.make("first"))?.shared).toBe(true);
    expect(readRunLimits(RunId.make("second"))?.shared).toBe(true);
    account.used = 5;
    track([thread("first", "completed"), thread("second", "running")]);
    await settle();
    account.used = 7;
    track([thread("first", "completed"), thread("second", "completed")]);
    await settle();
    const stored = Object.fromEntries(
      ["first", "second"].map((id) => [id, readRunLimits(RunId.make(id))!]),
    );
    expect(splitLimitChanges(stored, "first")?.[0]?.change).toBe(3);
    expect(splitLimitChanges(stored, "second")?.[0]?.change).toBe(1);
  });

  it("settles a run that a queued follow-up replaced", async () => {
    const track = createRunUsageTracker(source);
    track([thread("before", "running")]);
    await settle();
    account.used = 5;
    track([thread("after", "running")]);
    await settle();
    account.used = 6;
    track([thread("after", "completed")]);
    await settle();
    const stored = Object.fromEntries(
      ["before", "after"].map((id) => [id, readRunLimits(RunId.make(id))!]),
    );
    // No reading separates them, so they split the three points by token cost.
    expect(splitLimitChanges(stored, "before")?.[0]).toMatchObject({ change: 1.5, group: 3 });
    expect(splitLimitChanges(stored, "after")?.[0]).toMatchObject({ change: 1.5, group: 3 });
  });

  it("claims no change for a run that began before the app opened", async () => {
    const track = createRunUsageTracker(source);
    track([thread("old", "running", "2026-12-22T11:00:00.000Z")]);
    await settle();
    track([thread("old", "completed", "2026-12-22T11:00:00.000Z")]);
    await settle();
    expect(change("old")).toBeNull();
  });

  it("starts the next run from the previous run's last reading", async () => {
    const track = createRunUsageTracker(source);
    track([thread("one", "running")]);
    await settle();
    account.used = 5;
    track([thread("one", "completed")]);
    await settle();
    expect(account.refreshes).toBe(2);
    track([thread("two", "running")]);
    await settle();
    expect(account.refreshes).toBe(2);
    account.used = 6;
    track([thread("two", "completed")]);
    await settle();
    expect(account.refreshes).toBe(3);
    expect(change("two")).toBe(1);
  });

  it("keeps Claude reads apart and splits the runs between them", async () => {
    account.driver = "claudeAgent";
    const track = createRunUsageTracker(source);
    track([thread("c1", "running")]);
    await settle();
    expect(account.refreshes).toBe(1);
    track([thread("c1", "completed")]);
    await settle();
    track([thread("c2", "running")]);
    await settle();
    account.used = 7;
    track([thread("c2", "completed")]);
    await settle();
    expect(account.refreshes).toBe(1);
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(account.refreshes).toBe(2);
    const stored = Object.fromEntries(
      ["c1", "c2"].map((id) => [id, readRunLimits(RunId.make(id))!]),
    );
    expect(splitLimitChanges(stored, "c1")?.[0]).toMatchObject({ change: 2, group: 4 });
    expect(splitLimitChanges(stored, "c2")?.[0]).toMatchObject({ change: 2, group: 4 });
  });

  it("slows down while Claude refuses to report resets", async () => {
    account.driver = "claudeAgent";
    account.refused = true;
    const track = createRunUsageTracker(source);
    track([thread("r1", "running")]);
    await settle();
    track([thread("r1", "completed")]);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(account.refreshes).toBe(1);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(account.refreshes).toBe(2);
  });
});
