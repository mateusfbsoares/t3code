import { describe, expect, it } from "vite-plus/test";

import { HEARTBEAT_MS, idleOverlapMs, IDLE_GAP_MS, KEEP_MS, recordAwake } from "./idleTime";

const MIN = 60_000;
const HOUR = 60 * MIN;

describe("recordAwake", () => {
  it("records no idle time on the first mark or between regular heartbeats", () => {
    let state = recordAwake({ lastMark: null, spans: [] }, 0);
    for (let now = HEARTBEAT_MS; now <= 10 * MIN; now += HEARTBEAT_MS) {
      state = recordAwake(state, now);
    }
    expect(state).toEqual({ lastMark: 10 * MIN, spans: [] });
  });

  it("turns a gap longer than the threshold into an idle span", () => {
    const state = recordAwake({ lastMark: 1000, spans: [] }, 1000 + 8 * HOUR);
    expect(state.spans).toEqual([[1000, 1000 + 8 * HOUR]]);
    expect(recordAwake({ lastMark: 0, spans: [] }, IDLE_GAP_MS).spans).toEqual([]);
  });

  it("merges the same gap recorded by two windows", () => {
    const before = { lastMark: 0, spans: [] };
    const first = recordAwake(before, 2 * HOUR);
    const second = recordAwake({ ...first, lastMark: 0 }, 2 * HOUR + 5_000);
    expect(second.spans).toEqual([[0, 2 * HOUR + 5_000]]);
  });

  it("drops spans older than the retention window", () => {
    const now = KEEP_MS + 10 * HOUR;
    const state = recordAwake(
      {
        lastMark: now - HEARTBEAT_MS,
        spans: [
          [0, HOUR],
          [KEEP_MS + HOUR, KEEP_MS + 2 * HOUR],
        ],
      },
      now,
    );
    expect(state.spans).toEqual([[KEEP_MS + HOUR, KEEP_MS + 2 * HOUR]]);
  });

  it("never invents idle time when the clock goes backwards", () => {
    const state = recordAwake({ lastMark: 10 * HOUR, spans: [] }, 2 * HOUR);
    expect(state).toEqual({ lastMark: 2 * HOUR, spans: [] });
    expect(recordAwake(state, 2 * HOUR + HEARTBEAT_MS).spans).toEqual([]);
  });

  it("ignores malformed spans", () => {
    expect(
      recordAwake(
        {
          lastMark: null,
          spans: [
            [5, 5],
            [9, 3],
          ],
        },
        10,
      ).spans,
    ).toEqual([]);
  });
});

describe("idleOverlapMs", () => {
  const night = { lastMark: 12 * HOUR, spans: [[2 * HOUR, 10 * HOUR] as const] };

  it("subtracts a span fully inside the interval", () => {
    expect(idleOverlapMs(night, HOUR, 12 * HOUR)).toBe(8 * HOUR);
  });

  it("counts only the part of a span after the start", () => {
    expect(idleOverlapMs(night, 6 * HOUR, 12 * HOUR)).toBe(4 * HOUR);
  });

  it("counts only the part of a span before the end", () => {
    expect(idleOverlapMs(night, 0, 5 * HOUR)).toBe(3 * HOUR);
  });

  it("counts nothing outside the interval or for an empty interval", () => {
    expect(idleOverlapMs(night, 10 * HOUR, 12 * HOUR)).toBe(0);
    expect(idleOverlapMs(night, 5 * HOUR, 5 * HOUR)).toBe(0);
    expect(idleOverlapMs(night, 6 * HOUR, 3 * HOUR)).toBe(0);
  });

  it("counts overlapping spans once and adds separate ones", () => {
    const state = {
      lastMark: 20 * HOUR,
      spans: [
        [HOUR, 3 * HOUR],
        [2 * HOUR, 4 * HOUR],
        [6 * HOUR, 7 * HOUR],
      ] as const,
    };
    expect(idleOverlapMs(state, 0, 20 * HOUR)).toBe(4 * HOUR);
  });

  it("counts a gap still open since the last mark, but not a short one", () => {
    expect(idleOverlapMs({ lastMark: HOUR, spans: [] }, 0, 3 * HOUR)).toBe(2 * HOUR);
    expect(idleOverlapMs({ lastMark: HOUR, spans: [] }, 0, HOUR + HEARTBEAT_MS)).toBe(0);
  });
});
