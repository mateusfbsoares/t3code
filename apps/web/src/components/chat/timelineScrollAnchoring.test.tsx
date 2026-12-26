import { EnvironmentId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { observeTimelineRun } from "./timelineScrollAnchoring";

describe("observeTimelineRun", () => {
  const existing = {
    threadKey: "environment:thread",
    hydrated: true,
    runId: RunId.make("existing-run"),
    queued: false,
    messageId: MessageId.make("existing-message"),
  };
  const next = {
    ...existing,
    runId: RunId.make("new-run"),
    messageId: MessageId.make("new-message"),
  };

  it("does not mistake delayed hydration for a newly started turn", () => {
    const loading = { ...existing, hydrated: false, runId: null, messageId: null };
    const opened = observeTimelineRun(null, loading);
    const stillLoading = observeTimelineRun(opened.observation, loading);
    const hydrated = observeTimelineRun(stillLoading.observation, existing);
    expect(hydrated.anchorMessageId).toBeNull();
    expect(observeTimelineRun(hydrated.observation, next).anchorMessageId).toBe(next.messageId);
  });

  it("waits for a new run's user message and frames it only once", () => {
    const opened = observeTimelineRun(null, existing);
    const waiting = observeTimelineRun(opened.observation, { ...next, messageId: null });
    expect(waiting.anchorMessageId).toBeNull();
    const ready = observeTimelineRun(waiting.observation, next);
    expect(ready.anchorMessageId).toBe(next.messageId);
    expect(observeTimelineRun(ready.observation, next).anchorMessageId).toBeNull();
  });

  it("waits for a queued run to start before framing it", () => {
    const opened = observeTimelineRun(null, { ...existing, queued: true });
    expect(opened.anchorMessageId).toBeNull();
    expect(observeTimelineRun(opened.observation, existing).anchorMessageId).toBe(
      existing.messageId,
    );
  });
});

it("keeps reading positions and open folds across a reload", async () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  });
  try {
    vi.resetModules();
    const before = await import("./timelineScrollAnchoring");
    before.rememberTimelinePosition(
      "environment:thread",
      {
        rowId: "row-4",
        offsetWithinRow: 37,
        scrollOffset: 900,
        atEnd: false,
        disclosures: {
          runs: { expandedRunIds: new Set([RunId.make("run")]), autoExpandedRunId: null },
          workGroups: new Set(),
          attempts: new Set(),
          workGroupState: {
            scrollPositions: new Map([["group", { entryId: "entry", offset: 5 }]]),
            expandedEntries: new Set(["entry"]),
          },
        },
      },
      false,
    );
    const citation = {
      version: 1 as const,
      environmentId: EnvironmentId.make("environment"),
      threadId: ThreadId.make("thread"),
      messageId: MessageId.make("row-4"),
      text: "quoted",
      start: 0,
      end: 6,
      prefix: "",
      suffix: "",
    };
    before.rememberLandedQuote("environment:thread", citation);
    vi.resetModules();
    const after = await import("./timelineScrollAnchoring");
    expect(after.readTimelinePosition("environment:thread")).toMatchObject({
      rowId: "row-4",
      offsetWithinRow: 37,
      atEnd: false,
      fromStorage: true,
      quote: { citation, rowId: "row-4", offsetWithinRow: 37 },
      disclosures: {
        runs: { expandedRunIds: new Set(["run"]), autoExpandedRunId: null },
        workGroupState: {
          scrollPositions: new Map([["group", { entryId: "entry", offset: 5 }]]),
          expandedEntries: new Set(["entry"]),
        },
      },
    });
    const move = (offsetWithinRow: number) => {
      const position = { rowId: "row-4", offsetWithinRow, scrollOffset: 900, atEnd: false };
      after.rememberTimelinePosition("environment:thread", position, false);
      return after.readTimelinePosition("environment:thread")?.quote?.citation;
    };
    expect(move(50)).toEqual(citation);
    expect(move(300)).toBeUndefined();
    expect(move(37)).toBeUndefined();
    after.saveTimelinePositions();
    values.set("t3code:timeline-positions:v1", "{broken");
    vi.resetModules();
    const broken = await import("./timelineScrollAnchoring");
    expect(broken.readTimelinePosition("environment:thread")).toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});
