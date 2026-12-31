/**
 * Deterministic pointer gesture recognition for the UI context recorder: no AI, only geometry.
 * Samples become strokes split by pauses, and each stroke is classified as circling, scribbling,
 * waving, a sweep or a plain move. Pauses that stay put become dwells, so pointing at empty space
 * ("here", a corner, a gap) is still described by its position and layout region.
 */

import {
  formatHtmlRenderSpot,
  type HtmlRenderPointerSpot,
} from "./uiContextHtmlRender";

export interface PointerSample {
  readonly x: number;
  readonly y: number;
  /** Milliseconds since the recording started. */
  readonly t: number;
  readonly pressed: boolean;
  readonly region: string;
  /** Summary of the labeled element under the pointer, or null for empty space. */
  readonly target: string | null;
  /** Preview-local coordinates and element metadata when pointing inside an `html_render` iframe. */
  readonly preview?: HtmlRenderPointerSpot;
}

export interface LayoutRect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  /** False when the region was seen earlier but is gone at send, like a toast stack. */
  readonly present: boolean;
  readonly note?: string;
}

export type LayoutRegions = ReadonlyMap<string, LayoutRect>;

export interface Viewport {
  readonly width: number;
  readonly height: number;
}

/** Labeled element at a point, used to list what lies inside a circled area. */
export type ElementProbe = (x: number, y: number) => string | null;

const DWELL_RADIUS_PX = 12;
const DWELL_MIN_MS = 700;
const STROKE_PAUSE_MS = 300;
const MIN_STROKE_PATH_PX = 40;
const RESAMPLE_STEP_PX = 10;
const CALM_TURN_RAD = (10 * Math.PI) / 180;
const BUSY_TURN_RAD = (35 * Math.PI) / 180;
const MAX_GESTURE_LINES = 14;

/** Hit-test order: overlays and small regions first, the big conversation area last. */
export const LAYOUT_REGION_ORDER = [
  "toasts",
  "composer",
  "header",
  "right-panel",
  "terminal",
  "sidebar",
  "timeline",
] as const;

const LAYOUT_SELECTORS: Record<(typeof LAYOUT_REGION_ORDER)[number], string> = {
  toasts: '[data-slot="toast-viewport"]',
  composer: '[data-workspace-area="composer"]',
  header: "[data-chat-header]",
  "right-panel": '[data-workspace-area="panel"], [data-workspace-area="details"]',
  terminal: '[data-workspace-area="terminal"]',
  sidebar: '[data-workspace-area="sidebar"], [data-slot="sidebar-container"]',
  timeline: '[data-workspace-area="conversation"], [data-workspace-area="home"]',
};

interface Point {
  readonly x: number;
  readonly y: number;
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Reads the visible rectangles of the named layout regions. Side chats are skipped. */
export function readLayoutRegions(doc: Document): Map<string, LayoutRect> {
  const regions = new Map<string, LayoutRect>();
  const width = doc.defaultView?.innerWidth ?? Infinity;
  const height = doc.defaultView?.innerHeight ?? Infinity;
  for (const name of LAYOUT_REGION_ORDER) {
    let best: { box: Box; element: Element } | null = null;
    for (const element of doc.querySelectorAll(LAYOUT_SELECTORS[name])) {
      if (name !== "right-panel" && element.closest("[data-side-chat-pane]")) continue;
      const rect = element.getBoundingClientRect();
      const box = {
        x0: Math.max(0, rect.left),
        y0: Math.max(0, rect.top),
        x1: Math.min(width, rect.right),
        y1: Math.min(height, rect.bottom),
      };
      const area = (box.x1 - box.x0) * (box.y1 - box.y0);
      if (box.x1 - box.x0 < 1 || box.y1 - box.y0 < 1) continue;
      if (!best || area > (best.box.x1 - best.box.x0) * (best.box.y1 - best.box.y0)) {
        best = { box, element };
      }
    }
    if (!best) continue;
    const position = name === "toasts" ? best.element.getAttribute("data-position") : null;
    regions.set(name, {
      x0: Math.round(best.box.x0),
      y0: Math.round(best.box.y0),
      x1: Math.round(best.box.x1),
      y1: Math.round(best.box.y1),
      present: true,
      ...(position ? { note: position } : {}),
    });
  }
  return regions;
}

/** Keeps regions that disappeared since, marked as gone, so a dismissed toast stack still counts. */
export function mergeLayoutRegions(
  previous: LayoutRegions,
  current: ReadonlyMap<string, LayoutRect>,
): Map<string, LayoutRect> {
  const merged = new Map<string, LayoutRect>();
  for (const name of LAYOUT_REGION_ORDER) {
    const now = current.get(name);
    const before = previous.get(name);
    if (now) merged.set(name, now);
    else if (before) merged.set(name, { ...before, present: false });
  }
  return merged;
}

export function regionAt(layout: LayoutRegions, x: number, y: number): string {
  for (const name of LAYOUT_REGION_ORDER) {
    const rect = layout.get(name);
    if (rect && x >= rect.x0 && x <= rect.x1 && y >= rect.y0 && y <= rect.y1) return name;
  }
  return "app";
}

function thirds(value: number, start: number, end: number): 0 | 1 | 2 {
  const span = end - start;
  if (span <= 0) return 1;
  const ratio = (value - start) / span;
  return ratio < 1 / 3 ? 0 : ratio < 2 / 3 ? 1 : 2;
}

const PLACES = [
  ["top-left", "top", "top-right"],
  ["left", "center", "right"],
  ["bottom-left", "bottom", "bottom-right"],
] as const;

/** "timeline bottom-right": the region, and where in it, by thirds of its rectangle. */
function placeIn(layout: LayoutRegions, viewport: Viewport, region: string, p: Point): string {
  const rect = layout.get(region) ?? { x0: 0, y0: 0, x1: viewport.width, y1: viewport.height };
  const place = PLACES[thirds(p.y, rect.y0, rect.y1)][thirds(p.x, rect.x0, rect.x1)];
  return `${region} ${place}`;
}

function percent(value: number, total: number): number {
  return total > 0 ? Math.round((value / total) * 100) : 0;
}

function formatPoint(p: Point, viewport: Viewport): string {
  return `${Math.round(p.x)},${Math.round(p.y)} (${percent(p.x, viewport.width)}%,${percent(p.y, viewport.height)}%)`;
}

function formatBox(box: Box, viewport: Viewport): string {
  return (
    `${Math.round(box.x0)}-${Math.round(box.x1)},${Math.round(box.y0)}-${Math.round(box.y1)} ` +
    `(${percent(box.x0, viewport.width)}-${percent(box.x1, viewport.width)}%,` +
    `${percent(box.y0, viewport.height)}-${percent(box.y1, viewport.height)}%)`
  );
}

function seconds(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
}

interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

function boundingBox(points: readonly Point[]): Box {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x0, y0, x1, y1 };
}

function pathLength(points: readonly Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distance(points[i - 1]!, points[i]!);
  return total;
}

function resample(samples: readonly PointerSample[]): PointerSample[] {
  const first = samples[0];
  if (!first) return [];
  const out = [first];
  for (const s of samples) {
    if (distance(out.at(-1)!, s) >= RESAMPLE_STEP_PX) out.push(s);
  }
  const last = samples.at(-1)!;
  if (out.at(-1) !== last && distance(out.at(-1)!, last) > 2) out.push(last);
  return out;
}

function turnAngles(points: readonly Point[]): number[] {
  const turns: number[] = [];
  for (let i = 2; i < points.length; i++) {
    const a = Math.atan2(points[i - 1]!.y - points[i - 2]!.y, points[i - 1]!.x - points[i - 2]!.x);
    const b = Math.atan2(points[i]!.y - points[i - 1]!.y, points[i]!.x - points[i - 1]!.x);
    let diff = b - a;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff <= -Math.PI) diff += 2 * Math.PI;
    turns.push(diff);
  }
  return turns;
}

/** Index where the direction starts changing for good, seen from one end of the turn list. */
function calmUntil(turns: readonly number[], order: readonly number[]): number {
  let total = 0;
  let calm = order[0] ?? 0;
  for (const i of order) {
    total += turns[i]!;
    if (Math.abs(total) < CALM_TURN_RAD) calm = i;
    else if (Math.abs(total) >= BUSY_TURN_RAD) return calm;
  }
  return order[0] ?? 0;
}

/**
 * Drops the roughly straight approach and exit of a stroke, keeping the part where the hand was
 * busy. Signed turning is summed, so hand tremor on the approach cancels out.
 */
function busyCore(points: PointerSample[]): PointerSample[] {
  const turns = turnAngles(points);
  if (turns.length < 2) return points;
  const forward = turns.map((_, i) => i);
  const start = calmUntil(turns, forward);
  const end = calmUntil(turns, forward.toReversed());
  if (start >= end) return points;
  // turns[i] sits at points[i + 1].
  return points.slice(start, end + 3);
}

interface AxisStats {
  readonly major: number;
  readonly minor: number;
  readonly reversals: number;
  readonly lowEnd: Point;
  readonly highEnd: Point;
}

/** Principal axis of the points and how many times the motion reversed along it. */
function axisStats(points: readonly Point[]): AxisStats {
  const n = points.length;
  const mx = points.reduce((sum, p) => sum + p.x, 0) / n;
  const my = points.reduce((sum, p) => sum + p.y, 0) / n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of points) {
    sxx += (p.x - mx) ** 2;
    syy += (p.y - my) ** 2;
    sxy += (p.x - mx) * (p.y - my);
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const ux = Math.cos(theta);
  const uy = Math.sin(theta);
  const along = points.map((p) => (p.x - mx) * ux + (p.y - my) * uy);
  const across = points.map((p) => -(p.x - mx) * uy + (p.y - my) * ux);
  const major = Math.max(...along) - Math.min(...along);
  const minor = Math.max(...across) - Math.min(...across);

  const threshold = Math.max(20, major * 0.3);
  const turningPoints: number[] = [];
  let direction = 0;
  let extremeIndex = 0;
  for (let i = 1; i < n; i++) {
    const delta = along[i]! - along[extremeIndex]!;
    if (direction === 0) {
      if (Math.abs(delta) >= threshold) {
        direction = Math.sign(delta);
        extremeIndex = i;
      }
      continue;
    }
    if (Math.sign(delta) === direction) {
      extremeIndex = i;
    } else if (Math.abs(delta) >= threshold) {
      turningPoints.push(extremeIndex);
      direction = -direction;
      extremeIndex = i;
    }
  }
  const ends = [0, ...turningPoints, n - 1];
  const low = ends.filter((i) => along[i]! < 0);
  const high = ends.filter((i) => along[i]! >= 0);
  const mean = (indices: number[]): Point =>
    indices.length === 0
      ? { x: mx, y: my }
      : {
          x: indices.reduce((sum, i) => sum + points[i]!.x, 0) / indices.length,
          y: indices.reduce((sum, i) => sum + points[i]!.y, 0) / indices.length,
        };
  return { major, minor, reversals: turningPoints.length, lowEnd: mean(low), highEnd: mean(high) };
}

export type GestureKind = "circled" | "scribbled" | "waved" | "swept" | "dragged" | "moved";

export interface PointerGesture {
  readonly kind: GestureKind | "dwelled";
  readonly startMs: number;
  readonly endMs: number;
  readonly text: string;
}

function topTargets(samples: readonly PointerSample[], limit: number): string[] {
  const counts = new Map<string, number>();
  for (const s of samples) {
    if (s.target) counts.set(s.target, (counts.get(s.target) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([target]) => target);
}

function mainRegions(samples: readonly PointerSample[]): string[] {
  const counts = new Map<string, number>();
  for (const s of samples) counts.set(s.region, (counts.get(s.region) ?? 0) + 1);
  return [...counts.entries()]
    .filter(([, count]) => count / samples.length >= 0.15)
    .sort((a, b) => b[1] - a[1])
    .map(([region]) => region);
}

function probeBox(box: Box, probe: ElementProbe | undefined, limit: number): string[] {
  if (!probe) return [];
  const found: string[] = [];
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const x = box.x0 + ((col + 0.5) / 4) * (box.x1 - box.x0);
      const y = box.y0 + ((row + 0.5) / 4) * (box.y1 - box.y0);
      const label = probe(x, y);
      if (label && !found.includes(label)) found.push(label);
      if (found.length >= limit) return found;
    }
  }
  return found;
}

function describeSpot(
  p: Point,
  target: string | null,
  layout: LayoutRegions,
  viewport: Viewport,
  preview?: HtmlRenderPointerSpot,
): string {
  const where = placeIn(layout, viewport, regionAt(layout, p.x, p.y), p);
  const previewDetail = preview ? formatHtmlRenderSpot(preview) : "";
  const suffix = previewDetail ? ` (${previewDetail})` : "";
  return `${formatPoint(p, viewport)} ${where}, ${target ? `on ${target}${suffix}` : "empty space"}`;
}

function formatPreviewBox(samples: readonly PointerSample[]): string | null {
  const withPreview = samples.filter(
    (s): s is PointerSample & { readonly preview: HtmlRenderPointerSpot } =>
      s.preview !== undefined,
  );
  if (withPreview.length === 0) return null;
  const counts = new Map<string, number>();
  for (const s of withPreview) {
    counts.set(s.preview.title, (counts.get(s.preview.title) ?? 0) + 1);
  }
  const topTitle = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!topTitle) return null;
  const samePreview = withPreview.filter((s) => s.preview.title === topTitle);
  const last = samePreview.at(-1)!.preview;
  let fx0 = Infinity;
  let fy0 = Infinity;
  let fx1 = -Infinity;
  let fy1 = -Infinity;
  for (const s of samePreview) {
    fx0 = Math.min(fx0, s.preview.x);
    fy0 = Math.min(fy0, s.preview.y);
    fx1 = Math.max(fx1, s.preview.x);
    fy1 = Math.max(fy1, s.preview.y);
  }
  const parts: string[] = [];
  if (last.width > 0 && last.height > 0) {
    parts.push(
      `frame ${Math.round(fx0)}-${Math.round(fx1)},${Math.round(fy0)}-${Math.round(fy1)} ` +
        `(${percent(fx0, last.width)}-${percent(fx1, last.width)}%,${percent(fy0, last.height)}-${percent(fy1, last.height)}%)`,
    );
  }
  const elCounts = new Map<string, number>();
  for (const s of samePreview) {
    const label = s.preview.element?.label;
    if (label) elCounts.set(label, (elCounts.get(label) ?? 0) + 1);
  }
  const topElLabel = [...elCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (topElLabel) {
    const sameEl = samePreview.filter((s) => s.preview.element?.label === topElLabel);
    const elRef = sameEl.at(-1)!.preview.element!;
    let ex0 = Infinity;
    let ey0 = Infinity;
    let ex1 = -Infinity;
    let ey1 = -Infinity;
    let nx0 = Infinity;
    let ny0 = Infinity;
    let nx1 = -Infinity;
    let ny1 = -Infinity;
    let sx0 = Infinity;
    let sy0 = Infinity;
    let sx1 = -Infinity;
    let sy1 = -Infinity;
    for (const s of sameEl) {
      const el = s.preview.element!;
      ex0 = Math.min(ex0, el.x);
      ey0 = Math.min(ey0, el.y);
      ex1 = Math.max(ex1, el.x);
      ey1 = Math.max(ey1, el.y);
      if (el.naturalX !== undefined && el.naturalY !== undefined) {
        nx0 = Math.min(nx0, el.naturalX);
        ny0 = Math.min(ny0, el.naturalY);
        nx1 = Math.max(nx1, el.naturalX);
        ny1 = Math.max(ny1, el.naturalY);
      }
      if (el.svgX !== undefined && el.svgY !== undefined) {
        sx0 = Math.min(sx0, el.svgX);
        sy0 = Math.min(sy0, el.svgY);
        sx1 = Math.max(sx1, el.svgX);
        sy1 = Math.max(sy1, el.svgY);
      }
    }
    if (elRef.width > 0 && elRef.height > 0) {
      parts.push(
        `el ${percent(ex0, elRef.width)}-${percent(ex1, elRef.width)}%,${percent(ey0, elRef.height)}-${percent(ey1, elRef.height)}%`,
      );
    }
    if (
      elRef.naturalWidth !== undefined &&
      elRef.naturalHeight !== undefined &&
      Number.isFinite(nx0)
    ) {
      parts.push(
        `img ${Math.round(nx0)}-${Math.round(nx1)},${Math.round(ny0)}-${Math.round(ny1)} of ${elRef.naturalWidth}x${elRef.naturalHeight}px`,
      );
    } else if (
      elRef.svgWidth !== undefined &&
      elRef.svgHeight !== undefined &&
      Number.isFinite(sx0)
    ) {
      parts.push(
        `svg ${Math.round(sx0)}-${Math.round(sx1)},${Math.round(sy0)}-${Math.round(sy1)} of ${elRef.svgWidth}x${elRef.svgHeight}`,
      );
    }
  }
  return parts.length > 0 ? parts.join("; ") : null;
}

function nearestSample(samples: readonly PointerSample[], p: Point): PointerSample {
  let best = samples[0]!;
  for (const s of samples) if (distance(s, p) < distance(best, p)) best = s;
  return best;
}

function classifyStroke(
  stroke: PointerSample[],
  layout: LayoutRegions,
  viewport: Viewport,
  probe: ElementProbe | undefined,
): PointerGesture | null {
  const raw = pathLength(stroke);
  if (stroke.length < 3 || raw < MIN_STROKE_PATH_PX) return null;
  const startMs = stroke[0]!.t;
  const endMs = stroke.at(-1)!.t;
  const span = `+${seconds(startMs)}-${seconds(endMs)}`;
  const points = resample(stroke);
  const core = points.length >= 4 ? busyCore(points) : points;
  const turns = turnAngles(core);
  const signed = turns.reduce((sum, a) => sum + a, 0);
  const absolute = turns.reduce((sum, a) => sum + Math.abs(a), 0);
  const whole = axisStats(points);
  const axis = axisStats(core);
  const ratio = axis.major > 0 ? axis.minor / axis.major : 0;
  const box = boundingBox(core);
  const regions = mainRegions(core).join(", ");
  const center = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
  const area = () => {
    const under = topTargets(core, 3);
    const inside = probeBox(box, probe, 5).filter((label) => !under.includes(label));
    const previewBox = formatPreviewBox(core);
    const parts = [
      `over ${formatBox(box, viewport)}, centered in ${placeIn(layout, viewport, regionAt(layout, center.x, center.y), center)}`,
    ];
    if (regions) parts.push(`regions ${regions}`);
    parts.push(
      under.length > 0 ? `under pointer: ${under.join("; ")}` : "under pointer: empty space",
    );
    if (previewBox) parts.push(`preview box: ${previewBox}`);
    if (inside.length > 0) parts.push(`inside at send: ${inside.join("; ")}`);
    return parts.join("; ");
  };

  const steady = Math.abs(signed) >= 0.5 * absolute;
  if (Math.abs(signed) >= 1.6 * Math.PI && steady && ratio >= 0.3 && axis.major >= 24) {
    const loops = Math.max(1, Math.round(Math.abs(signed) / Math.PI) / 2);
    // Screen y grows downward, so a positive turn is clockwise on screen.
    const direction = signed > 0 ? "clockwise" : "counterclockwise";
    return {
      kind: "circled",
      startMs,
      endMs,
      text: `${span} circled ${loops}x ${direction} ${area()}`,
    };
  }
  // Waving's first swing looks like an approach, so try the whole stroke before its busy core.
  const wave = [whole, axis].find(
    (stats) => stats.reversals >= 2 && stats.major >= 40 && stats.minor / stats.major < 0.45,
  );
  if (wave) {
    const a = nearestSample(points, wave.lowEnd);
    const b = nearestSample(points, wave.highEnd);
    const [first, second] = a.t <= b.t ? [wave.lowEnd, wave.highEnd] : [wave.highEnd, wave.lowEnd];
    const [firstSample, secondSample] = a.t <= b.t ? [a, b] : [b, a];
    return {
      kind: "waved",
      startMs,
      endMs,
      text:
        `${span} waved ${wave.reversals + 1}x between ${describeSpot(first, firstSample.target, layout, viewport, firstSample.preview)}` +
        ` and ${describeSpot(second, secondSample.target, layout, viewport, secondSample.preview)}`,
    };
  }
  if (absolute >= 4 * Math.PI || (axis.reversals >= 3 && ratio >= 0.45)) {
    return { kind: "scribbled", startMs, endMs, text: `${span} scribbled ${area()}` };
  }
  const first = stroke[0]!;
  const last = stroke.at(-1)!;
  const net = distance(first, last);
  const allRegions = mainRegions(stroke).join(", ");
  const path = `from ${describeSpot(first, first.target, layout, viewport, first.preview)} to ${describeSpot(last, last.target, layout, viewport, last.preview)}`;
  if (net >= 100 && net / raw >= 0.75) {
    const pressedShare = stroke.filter((s) => s.pressed).length / stroke.length;
    const kind = pressedShare >= 0.6 ? "dragged" : "swept";
    const heading =
      Math.abs(last.x - first.x) >= Math.abs(last.y - first.y)
        ? last.x > first.x
          ? "right"
          : "left"
        : last.y > first.y
          ? "down"
          : "up";
    return {
      kind,
      startMs,
      endMs,
      text: `${span} ${kind} ${heading} ${path}${allRegions ? ` across ${allRegions}` : ""}`,
    };
  }
  return { kind: "moved", startMs, endMs, text: `${span} moved ${path}` };
}

/**
 * Splits the samples into dwells and strokes and describes each one. `endMs` is the send time,
 * so a pointer resting until then counts as a dwell that lasts until send.
 */
export function recognizePointerGestures(
  samples: readonly PointerSample[],
  endMs: number,
  layout: LayoutRegions,
  viewport: Viewport,
  probe?: ElementProbe,
): PointerGesture[] {
  const gestures: PointerGesture[] = [];
  let strokeStart = 0;

  const flushStroke = (end: number) => {
    // Split the movement between dwells further at shorter pauses.
    let from = strokeStart;
    for (let i = strokeStart + 1; i <= end; i++) {
      if (samples[i]!.t - samples[i - 1]!.t >= STROKE_PAUSE_MS) {
        const gesture = classifyStroke(samples.slice(from, i), layout, viewport, probe);
        if (gesture) gestures.push(gesture);
        from = i;
      }
    }
    if (end >= from) {
      const gesture = classifyStroke(samples.slice(from, end + 1), layout, viewport, probe);
      if (gesture) gestures.push(gesture);
    }
  };

  let i = 0;
  while (i < samples.length) {
    const anchor = samples[i]!;
    let j = i;
    while (j + 1 < samples.length && distance(samples[j + 1]!, anchor) <= DWELL_RADIUS_PX) j++;
    const leftAt = j + 1 < samples.length ? samples[j + 1]!.t : endMs;
    const stay = leftAt - anchor.t;
    if (stay >= DWELL_MIN_MS) {
      if (i > strokeStart) flushStroke(i);
      const group = samples.slice(i, j + 1);
      const target = topTargets(group, 1)[0] ?? null;
      const preview = group.findLast((s) => s.preview !== undefined)?.preview;
      const untilSend = j + 1 >= samples.length;
      gestures.push({
        kind: "dwelled",
        startMs: anchor.t,
        endMs: leftAt,
        text:
          `+${seconds(anchor.t)} ${untilSend ? "rested until send" : "dwelled"} ${seconds(stay)} at ` +
          describeSpot(anchor, target, layout, viewport, preview),
      });
      i = j + 1;
      strokeStart = j + 1;
      continue;
    }
    i++;
  }
  if (strokeStart < samples.length) flushStroke(samples.length - 1);

  // Keep the newest lines; plain moves give way first.
  let kept = gestures;
  while (kept.length > MAX_GESTURE_LINES) {
    const oldestMove = kept.findIndex((g) => g.kind === "moved");
    kept = oldestMove >= 0 ? kept.filter((_, idx) => idx !== oldestMove) : kept.slice(1);
  }
  return kept;
}

export function formatLayout(layout: LayoutRegions, viewport: Viewport): string {
  const parts: string[] = [];
  for (const name of LAYOUT_REGION_ORDER) {
    const rect = layout.get(name);
    if (!rect) continue;
    const notes = [rect.note, rect.present ? "" : "gone at send"].filter(Boolean).join(", ");
    parts.push(`${name} ${rect.x0}-${rect.x1},${rect.y0}-${rect.y1}${notes ? ` (${notes})` : ""}`);
  }
  return `Layout (window ${Math.round(viewport.width)}x${Math.round(viewport.height)}, x,y px from top-left): ${parts.length > 0 ? parts.join(" · ") : "-"}`;
}
