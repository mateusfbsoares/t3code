import { ArrowLeftIcon, ArrowRightIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { cn, isMacPlatform } from "../lib/utils";
import { canNavigateHistory, navigateHistory, type HistoryDirection } from "../navigationHistory";

const SWIPE_TRIGGER_DISTANCE = 120;
// A longer pull on Linux keeps small touchpad movements from arming navigation.
const LINUX_SWIPE_TRIGGER_DISTANCE = 300;
// Movement needed before the gesture picks an axis; first events are often diagonal.
const SWIPE_AXIS_LOCK_DISTANCE = 8;
// Vertical scrolls drift sideways, so a swipe's horizontal travel must clearly dominate once
// it has moved far enough for its direction to be more than noise.
const SWIPE_HORIZONTAL_DOMINANCE = 2;
const SWIPE_DOMINANCE_DISTANCE = 30;
const MOMENTUM_SAMPLE_SIZE = 5;
const WHEEL_NOTCH_DELTA = 120;
// Only lifting the fingers (the desktop's scroll end) navigates. In case that end never
// arrives, a long silence cancels the swipe instead.
const LINUX_SWIPE_ABANDON_DELAY_MS = 1500;
// Some Linux wheel events arrive after the desktop has already reported the scroll end.
const LINUX_MOMENTUM_IDLE_DELAY_MS = 160;

type SwipeBounds = { left: number; top: number; width: number; height: number };
type SwipeGesture =
  | {
      kind: "pending";
      path: EventTarget[];
      sumX: number;
      sumY: number;
      notchesOnly: boolean;
    }
  | {
      kind: "tracking";
      notchesOnly: boolean;
      direction: HistoryDirection;
      distance: number;
      deltas: number[];
      travelX: number;
      travelY: number;
      bounds: SwipeBounds;
    }
  // Not a swipe, or one already decided: the rest of its events are ignored.
  | { kind: "ignored" }
  | { kind: "momentum" };
type SwipeIndicatorState = {
  direction: HistoryDirection;
  progress: number;
  bounds: SwipeBounds;
  tracking: boolean;
};

function readMainContentBounds(): SwipeBounds {
  const main = document.querySelector('[data-slot="sidebar-inset"]');
  if (!main) return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  const { left, top, width, height } = main.getBoundingClientRect();
  return { left, top, width, height };
}

// Electron cannot tell a wheel from a trackpad, but Chromium's legacy wheelDelta counts wheel
// notches in multiples of 120, divided by page zoom and truncated (99 for one notch at 120%).
// A trackpad's pixel deltas can land on a multiple too, but a whole swipe rarely stays on them.
function isMouseWheelNotch(event: WheelEvent): boolean {
  const { wheelDeltaX = 0, wheelDeltaY = 0 } = event as WheelEvent & {
    wheelDeltaX?: number;
    wheelDeltaY?: number;
  };
  const notchDelta = WHEEL_NOTCH_DELTA / (window.desktopBridge?.getWindowZoomFactor() ?? 1);
  const notches = [wheelDeltaX, wheelDeltaY].map((delta) => Math.round(delta / notchDelta));
  return (
    notches.some((count) => count !== 0) &&
    [wheelDeltaX, wheelDeltaY].every(
      (delta, index) => Math.abs(delta - notches[index]! * notchDelta) < 1.5,
    )
  );
}

// `event.target` stops at a shadow host; the composed path also reaches scrollers inside it.
function hasHorizontalScroller(path: readonly EventTarget[]): boolean {
  for (const element of path) {
    if (!(element instanceof Element) || element.scrollWidth <= element.clientWidth) continue;
    const { overflowX } = getComputedStyle(element);
    if (overflowX !== "auto" && overflowX !== "scroll") continue;
    return true;
  }
  return false;
}

function isVerticalScroll(travelX: number, travelY: number): boolean {
  return (
    travelX + travelY >= SWIPE_DOMINANCE_DISTANCE && travelX <= SWIPE_HORIZONTAL_DOMINANCE * travelY
  );
}

function lockSwipeAxis(
  pending: Extract<SwipeGesture, { kind: "pending" }>,
): Exclude<SwipeGesture, { kind: "pending" }> {
  const { path, sumX, sumY, notchesOnly } = pending;
  if (Math.abs(sumX) <= Math.abs(sumY) || isVerticalScroll(Math.abs(sumX), Math.abs(sumY))) {
    return { kind: "ignored" };
  }
  // Preview contents can scroll in another document or on the server, outside this DOM.
  if (
    path.some(
      (node) =>
        node instanceof Element &&
        node.matches(
          '[role="dialog"], [role="alertdialog"], [data-preview-panel-mode], [data-preview-viewport], [data-server-browser-surface]',
        ),
    )
  ) {
    return { kind: "ignored" };
  }
  if (hasHorizontalScroller(path)) return { kind: "ignored" };
  const direction = sumX < 0 ? "back" : "forward";
  if (!canNavigateHistory(direction)) return { kind: "ignored" };
  return {
    kind: "tracking",
    notchesOnly,
    direction,
    distance: Math.abs(sumX),
    deltas: [],
    travelX: Math.abs(sumX),
    travelY: Math.abs(sumY),
    bounds: readMainContentBounds(),
  };
}

/**
 * macOS momentum after the fingers lift decays by a near-constant ratio per
 * event; finger movement is noisier. Deltas are signed along the swipe.
 */
export function isMomentumTail(deltas: readonly number[]): boolean {
  if (deltas.length < MOMENTUM_SAMPLE_SIZE) return false;
  const recent = deltas.slice(-MOMENTUM_SAMPLE_SIZE);
  if (recent.some((delta) => delta <= 0)) return false;
  const ratios = recent.slice(1).map((delta, index) => delta / recent[index]!);
  return (
    ratios.every((ratio) => ratio >= 0.7 && ratio < 1) &&
    Math.max(...ratios) - Math.min(...ratios) < 0.1
  );
}

/**
 * Two-finger horizontal trackpad swipes go back and forward, like a browser.
 * macOS, and the Linux desktop app, whose mouse wheels tick in whole notches that never
 * navigate. Windows tilt wheels look like swipes.
 */
export function HistorySwipeNavigation() {
  const [swipe, setSwipe] = useState<SwipeIndicatorState | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window wheel and desktop gesture listeners track trackpad swipes
  useEffect(() => {
    const linux = /linux/i.test(navigator.platform);
    if (!isMacPlatform(navigator.platform) && !(linux && window.desktopBridge)) return;
    const triggerDistance = linux ? LINUX_SWIPE_TRIGGER_DISTANCE : SWIPE_TRIGGER_DISTANCE;
    let gesture: SwipeGesture | null = null;
    let abandonTimer: ReturnType<typeof setTimeout> | undefined;
    const hideIndicator = () =>
      setSwipe((current) => (current === null ? null : { ...current, tracking: false }));
    const resetSwipe = () => {
      clearTimeout(abandonTimer);
      if (gesture?.kind === "tracking") hideIndicator();
      gesture = null;
    };
    // The fingers lifted: navigate if the swipe went far enough, then ignore its momentum.
    const release = () => {
      if (
        gesture?.kind === "tracking" &&
        !gesture.notchesOnly &&
        gesture.distance >= triggerDistance
      ) {
        navigateHistory(gesture.direction);
      }
      gesture = { kind: "ignored" };
      hideIndicator();
    };
    // Chromium brackets each trackpad scroll, momentum included, with these.
    const unsubscribeScrollBegin = window.desktopBridge?.onTrackpadScrollBegin(() => {
      // A missing scroll end must not carry distance or direction into the next Linux swipe.
      if (linux || gesture?.kind === "ignored") resetSwipe();
    });
    const unsubscribeScrollEnd = window.desktopBridge?.onTrackpadScrollEnd(() => {
      if (gesture?.kind !== "tracking") {
        if (gesture?.kind !== "momentum") resetSwipe();
        return;
      }
      release();
      if (linux) {
        gesture = { kind: "momentum" };
        clearTimeout(abandonTimer);
        abandonTimer = setTimeout(resetSwipe, LINUX_MOMENTUM_IDLE_DELAY_MS);
      } else {
        resetSwipe();
      }
    });
    const onWheel = (event: WheelEvent) => {
      if (linux) {
        clearTimeout(abandonTimer);
        const idleDelay =
          gesture?.kind === "momentum" ? LINUX_MOMENTUM_IDLE_DELAY_MS : LINUX_SWIPE_ABANDON_DELAY_MS;
        abandonTimer = setTimeout(resetSwipe, idleDelay);
      }
      if (gesture?.kind === "momentum") return;
      if (event.shiftKey) {
        if (gesture?.kind === "tracking") hideIndicator();
        gesture = { kind: "ignored" };
        return;
      }
      if (gesture === null) {
        gesture =
          event.ctrlKey || event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL
            ? { kind: "ignored" }
            : {
                kind: "pending",
                path: event.composedPath(),
                sumX: 0,
                sumY: 0,
                notchesOnly: true,
              };
      }
      if (gesture.kind === "ignored") return;
      const moved = event.deltaX !== 0 || event.deltaY !== 0;
      if (gesture.notchesOnly && moved && !isMouseWheelNotch(event)) gesture.notchesOnly = false;
      if (gesture.kind === "pending") {
        gesture.sumX += event.deltaX;
        gesture.sumY += event.deltaY;
        if (Math.abs(gesture.sumX) + Math.abs(gesture.sumY) < SWIPE_AXIS_LOCK_DISTANCE) return;
        gesture = lockSwipeAxis({ ...gesture, path: [...gesture.path, ...event.composedPath()] });
        if (gesture.kind !== "tracking") return;
      } else {
        const delta = gesture.direction === "back" ? -event.deltaX : event.deltaX;
        if (!moved) {
          if (!linux) release();
          return;
        }
        gesture.travelX += Math.abs(event.deltaX);
        gesture.travelY += Math.abs(event.deltaY);
        if (isVerticalScroll(gesture.travelX, gesture.travelY)) {
          gesture = { kind: "ignored" };
          return hideIndicator();
        }
        if (!linux) {
          gesture.deltas = [...gesture.deltas.slice(1 - MOMENTUM_SAMPLE_SIZE), delta];
          if (isMomentumTail(gesture.deltas)) return release();
        }
        gesture.distance = Math.max(0, gesture.distance + delta);
      }
      if (gesture.notchesOnly) return;
      setSwipe({
        direction: gesture.direction,
        progress: Math.min(1, gesture.distance / triggerDistance),
        bounds: gesture.bounds,
        tracking: true,
      });
    };
    window.addEventListener("wheel", onWheel, { capture: true, passive: true });
    return () => {
      clearTimeout(abandonTimer);
      unsubscribeScrollBegin?.();
      unsubscribeScrollEnd?.();
      window.removeEventListener("wheel", onWheel, { capture: true });
    };
  }, []);

  return swipe === null ? null : <SwipeIndicator {...swipe} />;
}

// Like Firefox: a small outlined circle slides in from the edge of the main content,
// vertically centered, growing as it comes, and fills with the accent color inside a soft
// halo once releasing would navigate.
function SwipeIndicator({ direction, progress, bounds, tracking }: SwipeIndicatorState) {
  const armed = progress >= 1;
  const Icon = direction === "back" ? ArrowLeftIcon : ArrowRightIcon;
  // From just out of view to fully in, three rem from the edge.
  const offset = `calc(${(progress - 1) * 100}% + ${progress * 3}rem)`;
  const scale = 0.7 + 0.3 * progress;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed z-100 overflow-hidden"
      style={bounds}
    >
      <div
        className={cn(
          "absolute top-1/2 -mt-5 flex size-10 items-center justify-center rounded-full border",
          armed
            ? "border-primary bg-primary text-primary-foreground ring-8 ring-primary/20"
            : "border-primary/70 bg-popover text-foreground shadow-sm",
          direction === "back" ? "left-0" : "right-0",
          tracking
            ? "transition-[background-color,border-color,color,box-shadow] duration-150"
            : "transition-opacity duration-200 ease-out",
        )}
        style={{
          opacity: tracking ? 1 : 0,
          scale: String(scale),
          translate: direction === "back" ? offset : `calc(-1 * ${offset})`,
        }}
      >
        <Icon
          className={cn("size-4 transition-opacity duration-100", !armed && "opacity-60")}
          strokeWidth={2.5}
        />
      </div>
    </div>
  );
}
