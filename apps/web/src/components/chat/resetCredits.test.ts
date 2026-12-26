import { describe, expect, it } from "vite-plus/test";
import type { ServerProvider } from "@t3tools/contracts/server";

import { rememberResets, usableResets } from "./resetCredits";

const now = Date.parse("2026-12-22T13:00:00.000Z");
const claude = (resetCredits?: { availableCount: number; nextExpiresAt?: string }) =>
  [
    { driver: "claudeAgent", enabled: true, usageLimits: { resetCredits } },
  ] as unknown as ReadonlyArray<ServerProvider>;
const reset = { availableCount: 1, nextExpiresAt: "2026-12-25T07:59:00.000Z" };

describe("rememberResets", () => {
  it("keeps the last report when a read brings none, and clears it on zero", () => {
    const known = rememberResets([], claude(reset), now);
    expect(known).toMatchObject([{ name: "Claude", count: 1, expiresAt: reset.nextExpiresAt }]);
    expect(rememberResets(known, claude(), now)).toEqual(known);
    expect(rememberResets(known, claude({ availableCount: 0 }), now)).toEqual([]);
  });

  it("drops a remembered reset once it expires", () => {
    const known = rememberResets([], claude(reset), now);
    expect(usableResets(known, now)).toHaveLength(1);
    expect(usableResets(known, Date.parse(reset.nextExpiresAt))).toHaveLength(0);
  });

  it("keeps the earliest expiry when there are several", () => {
    const provider = {
      driver: "claudeAgent",
      enabled: true,
      usageLimits: {
        checkedAt: "2026-12-22T12:00:00.000Z",
        windows: [],
        resetCredits: {
          availableCount: 2,
          nextExpiresAt: "2026-12-30T00:00:00.000Z",
          options: [
            { label: "Full reset", expiresAt: "2026-12-30T00:00:00.000Z" },
            { label: "5-hour reset", expiresAt: "2026-12-25T00:00:00.000Z" },
          ],
        },
      },
    } as unknown as Parameters<typeof rememberResets>[1][number];
    expect(rememberResets([], [provider], 0)).toMatchObject([
      { count: 2, expiresAt: "2026-12-25T00:00:00.000Z" },
    ]);
  });
});
