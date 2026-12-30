import { describe, expect, it } from "vite-plus/test";

import {
  distanceToRect,
  pickClosestCandidate,
  pointInRect,
  rectsIntersect,
} from "./shiftTapSelect.logic";

const rect = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
  width,
  height,
});

describe("shiftTapSelect.logic", () => {
  it("computes zero distance inside a rect and Euclidean distance outside", () => {
    const r = rect(10, 20, 100, 30);
    expect(distanceToRect({ x: 50, y: 30 }, r)).toBe(0);
    expect(distanceToRect({ x: 50, y: 60 }, r)).toBe(10);
    expect(distanceToRect({ x: 7, y: 16 }, r)).toBe(5);
  });

  it("picks the closest block and prefers the smaller nested block when inside both", () => {
    const outer = rect(0, 0, 400, 120);
    const innerA = rect(20, 10, 300, 24);
    const innerB = rect(20, 60, 300, 24);

    expect(
      pickClosestCandidate(
        [
          { item: "outer", rect: outer },
          { item: "innerA", rect: innerA },
          { item: "innerB", rect: innerB },
        ],
        { x: 50, y: 20 },
      ),
    ).toBe("innerA");

    expect(
      pickClosestCandidate(
        [
          { item: "innerA", rect: innerA },
          { item: "innerB", rect: innerB },
        ],
        { x: 50, y: 55 },
      ),
    ).toBe("innerB");
  });

  it("checks point containment and rect intersection", () => {
    const viewport = rect(0, 0, 500, 500);
    expect(pointInRect({ x: 100, y: 100 }, viewport)).toBe(true);
    expect(pointInRect({ x: 600, y: 100 }, viewport)).toBe(false);
    expect(rectsIntersect(rect(10, 490, 100, 30), viewport)).toBe(true);
    expect(rectsIntersect(rect(10, 510, 100, 30), viewport)).toBe(false);
  });
});
