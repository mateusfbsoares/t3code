import { describe, expect, it } from "vite-plus/test";
import {
  formatLayout,
  recognizePointerGestures,
  regionAt,
  type LayoutRect,
  type PointerSample,
} from "./uiContextGestures";

const viewport = { width: 1600, height: 900 };
const rect = (x0: number, y0: number, x1: number, y1: number, note?: string): LayoutRect => ({
  x0,
  y0,
  x1,
  y1,
  present: true,
  ...(note ? { note } : {}),
});
const layout = new Map<string, LayoutRect>([
  ["toasts", rect(1240, 600, 1584, 884, "bottom-right")],
  ["composer", rect(520, 760, 1380, 880)],
  ["header", rect(300, 0, 1600, 48)],
  ["sidebar", rect(0, 0, 300, 900)],
  ["timeline", rect(300, 0, 1600, 900)],
]);

/** Samples every 30 ms along a path given as points per sample. */
function track(
  points: Array<[number, number]>,
  options: {
    startMs?: number;
    pressed?: boolean;
    target?: (x: number, y: number) => string | null;
  } = {},
): PointerSample[] {
  const start = options.startMs ?? 0;
  return points.map(([x, y], i) => ({
    x,
    y,
    t: start + i * 30,
    pressed: options.pressed ?? false,
    region: regionAt(layout, x, y),
    target: options.target?.(x, y) ?? null,
  }));
}

function line(
  from: [number, number],
  to: [number, number],
  steps: number,
): Array<[number, number]> {
  return Array.from({ length: steps + 1 }, (_, i) => [
    from[0] + ((to[0] - from[0]) * i) / steps,
    from[1] + ((to[1] - from[1]) * i) / steps,
  ]);
}

describe("uiContextGestures", () => {
  it("finds circling after a straight approach, with its box and what is inside", () => {
    const circle: Array<[number, number]> = Array.from({ length: 49 }, (_, i) => {
      const a = (i / 24) * 2 * Math.PI;
      return [1410 + 60 * Math.cos(a), 760 + 60 * Math.sin(a)];
    });
    const samples = track([...line([700, 400], [1470, 760], 20), ...circle]);
    const gestures = recognizePointerGestures(
      samples,
      samples.at(-1)!.t + 100,
      layout,
      viewport,
      (x, y) => (y > 740 && x > 1400 ? '[toast] toast-popup "Thread completed"' : null),
    );
    expect(gestures).toHaveLength(1);
    expect(gestures[0]!.kind).toBe("circled");
    expect(gestures[0]!.text).toMatch(/circled 2x clockwise over 13[45]\d-14[67]\d,70\d-8[12]\d/);
    expect(gestures[0]!.text).toContain("centered in toasts center");
    expect(gestures[0]!.text).toContain("regions toasts");
    expect(gestures[0]!.text).toContain("under pointer: empty space");
    expect(gestures[0]!.text).toContain('inside at send: [toast] toast-popup "Thread completed"');
  });

  it("finds waving between two spots and names what is under each end", () => {
    const legs = [
      ...line([400, 500], [1000, 500], 12),
      ...line([1000, 500], [400, 505], 12).slice(1),
      ...line([400, 505], [1000, 500], 12).slice(1),
    ];
    const samples = track(legs, {
      target: (x) => (x <= 410 ? '[timeline] Message "Old answer"' : null),
    });
    const [gesture] = recognizePointerGestures(samples, samples.at(-1)!.t + 50, layout, viewport);
    expect(gesture?.kind).toBe("waved");
    expect(gesture?.text).toMatch(
      /waved 3x between 400,50\d \(25%,56%\) timeline left, on \[timeline\] Message "Old answer"/,
    );
    expect(gesture?.text).toMatch(/and 1000,500 \(63%,56%\) timeline (center|right), empty space/);
  });

  it("reports dwelling on empty space and resting until send", () => {
    const jitter: Array<[number, number]> = Array.from({ length: 50 }, (_, i) => [
      1500 + (i % 3),
      24 + (i % 2),
    ]);
    const samples = [
      ...track(jitter),
      ...track(line([1500, 24], [900, 600], 15), { startMs: 1500 }),
    ];
    const gestures = recognizePointerGestures(samples, 4_000, layout, viewport);
    expect(gestures.map((g) => g.kind)).toEqual(["dwelled", "swept", "dwelled"]);
    expect(gestures[0]!.text).toBe(
      "+0.0s dwelled 1.5s at 1500,24 (94%,3%) header right, empty space",
    );
    expect(gestures[1]!.text).toContain("swept left from 14");
    expect(gestures[2]!.text).toMatch(/^\+1\.9s rested until send 2\.\ds at 900,600/);
  });

  it("calls a straight move with a button held a drag, and lists the layout compactly", () => {
    const samples = track(line([100, 300], [1100, 320], 20), { pressed: true });
    const [gesture] = recognizePointerGestures(samples, samples.at(-1)!.t, layout, viewport);
    expect(gesture?.text).toMatch(
      /^\+0\.0s-0\.6s dragged right from 100,300 \(6%,33%\) sidebar center, empty space to 1100,320/,
    );
    expect(gesture?.text).toContain("across timeline, sidebar");
    expect(
      formatLayout(
        new Map([...layout, ["right-panel", { ...rect(1200, 48, 1600, 900), present: false }]]),
        viewport,
      ),
    ).toBe(
      "Layout (window 1600x900, x,y px from top-left): toasts 1240-1584,600-884 (bottom-right) · composer 520-1380,760-880 · header 300-1600,0-48 · right-panel 1200-1600,48-900 (gone at send) · sidebar 0-300,0-900 · timeline 300-1600,0-900",
    );
  });
});
