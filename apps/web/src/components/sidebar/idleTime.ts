// Time this computer spent asleep or with the app closed, so local durations count only awake time.
// Every window marks "awake" in localStorage on a heartbeat; a gap longer than IDLE_GAP_MS between
// two marks becomes an idle span. Storage failures mean nothing is subtracted.

export const HEARTBEAT_MS = 15_000;
export const IDLE_GAP_MS = 60_000;
export const KEEP_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_SPANS = 500;
const STORAGE_KEY = "t3-patches:idle-time:v1";

export type IdleSpan = readonly [start: number, end: number];
export interface IdleState {
  readonly lastMark: number | null;
  readonly spans: readonly IdleSpan[];
}

const EMPTY: IdleState = { lastMark: null, spans: [] };

function mergeSpans(spans: readonly IdleSpan[]): IdleSpan[] {
  const sorted = spans.filter(([s, e]) => e > s).toSorted((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [start, end] of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/** The state after marking "awake" at `now`: a long gap since the last mark becomes idle. */
export function recordAwake(state: IdleState, now: number): IdleState {
  const spans =
    state.lastMark !== null && now - state.lastMark > IDLE_GAP_MS
      ? [...state.spans, [state.lastMark, now] as const]
      : state.spans;
  const kept = mergeSpans(spans.filter(([, end]) => end > now - KEEP_MS)).slice(-MAX_SPANS);
  // A clock set backwards only restarts the marks, so it never invents idle time.
  return { lastMark: now, spans: kept };
}

/** Idle milliseconds inside [from, to], counting a gap still open since `lastMark` as idle. */
export function idleOverlapMs(state: IdleState, from: number, to: number): number {
  if (!(to > from)) return 0;
  const openStart =
    state.lastMark !== null && to - state.lastMark > IDLE_GAP_MS
      ? Math.max(from, state.lastMark)
      : to;
  let total = to - openStart;
  const spans = state.spans.some(
    ([start], index) => index > 0 && start < state.spans[index - 1]![0],
  )
    ? mergeSpans(state.spans)
    : state.spans;
  let coveredUntil = from;
  for (const [start, end] of spans) {
    if (start >= openStart) break;
    const clippedEnd = Math.min(end, openStart);
    total += Math.max(0, clippedEnd - Math.max(start, coveredUntil));
    coveredUntil = Math.max(coveredUntil, clippedEnd);
  }
  return total;
}

function parseState(raw: string | null): IdleState {
  if (raw === null) return EMPTY;
  const value: unknown = JSON.parse(raw);
  if (typeof value !== "object" || value === null) return EMPTY;
  const { lastMark, spans } = value as { lastMark?: unknown; spans?: unknown };
  return {
    lastMark: typeof lastMark === "number" && Number.isFinite(lastMark) ? lastMark : null,
    spans: Array.isArray(spans)
      ? mergeSpans(
          spans.filter(
            (span): span is IdleSpan =>
              Array.isArray(span) &&
              span.length === 2 &&
              span.every((part) => typeof part === "number" && Number.isFinite(part)),
          ),
        )
      : [],
  };
}

let current: IdleState = EMPTY;

function tick(): void {
  try {
    const stored = parseState(window.localStorage.getItem(STORAGE_KEY));
    const now = Date.now();
    const next =
      stored.lastMark !== null && now - stored.lastMark > IDLE_GAP_MS
        ? recordAwake(stored, now)
        : {
            lastMark: now,
            spans: stored.spans.filter(([, end]) => end > now - KEEP_MS).slice(-MAX_SPANS),
          };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    current = next;
  } catch {
    current = EMPTY;
  }
}

/** The idle record as this window last read it. */
export function readIdleState(): IdleState {
  return current;
}

if (typeof window !== "undefined") {
  tick();
  window.setInterval(tick, HEARTBEAT_MS);
  // Waking from sleep shows the window again before the next heartbeat fires.
  window.addEventListener("focus", tick);
  window.document.addEventListener("visibilitychange", tick);
}
