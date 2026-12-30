import type { RunFolds } from "@t3tools/client-runtime/work-log/run-folds";
import {
  AssistantCitation as AssistantCitationSchema,
  type AssistantCitation,
} from "@t3tools/contracts/assistantCitations";
import type { MessageId, RunId, RunAttemptId } from "@t3tools/contracts/baseSchemas";

export interface TimelineRunObservation {
  readonly threadKey: string | null;
  readonly hydrated: boolean;
  readonly runId: RunId | null;
}

export function observeTimelineRun(
  previous: TimelineRunObservation | null,
  input: TimelineRunObservation & {
    readonly queued: boolean;
    readonly messageId: MessageId | null;
  },
): { observation: TimelineRunObservation; anchorMessageId: MessageId | null } {
  const observation = {
    threadKey: input.threadKey,
    hydrated: input.hydrated,
    runId: input.queued ? null : input.runId,
  };
  if (previous?.threadKey !== input.threadKey || !previous.hydrated) {
    return { observation, anchorMessageId: null };
  }
  if (
    !input.hydrated ||
    input.runId === null ||
    input.queued ||
    previous.runId === input.runId ||
    input.messageId === null
  ) {
    return { observation: previous, anchorMessageId: null };
  }
  return { observation, anchorMessageId: input.messageId };
}
import * as Schema from "effect/Schema";

const isAssistantCitation = Schema.is(AssistantCitationSchema);

// Match the titlebar fade inset so draft promotion preserves the first row's position.
export const CHAT_TIMELINE_ANCHOR_OFFSET = 24;

export type TimelineScrollMode = "following-end" | "anchoring-new-turn" | "free-scrolling";

interface TimelineListMeasurementState {
  readonly data: readonly unknown[];
  readonly scroll: number;
  readonly scrollLength: number;
  readonly positionAtIndex: (index: number) => number | undefined;
  readonly sizeAtIndex: (index: number) => number | undefined;
}

function getRowBottom(state: TimelineListMeasurementState, index: number): number | null {
  const top = state.positionAtIndex(index);
  const height = state.sizeAtIndex(index);
  if (
    typeof top !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(top) ||
    !Number.isFinite(height)
  ) {
    return null;
  }

  return top + Math.max(1, height);
}

/**
 * The list's own content length includes the composer inset spacer, so this
 * measures from the last row instead. Unknown row positions or an unmeasured
 * viewport counts as fitting.
 */
export function timelineContentOverflowsViewport(
  state: TimelineListMeasurementState | undefined,
  input: { readonly composerInset: number; readonly anchorOffset: number },
): boolean {
  if (!state || !state.data || state.data.length === 0) {
    return false;
  }
  const scrollLength = state.scrollLength;
  if (typeof scrollLength !== "number" || !Number.isFinite(scrollLength) || scrollLength <= 0) {
    return false;
  }
  const lastIndex = state.data.length - 1;
  // Overflow can use an unmeasured tail's lower bound.
  const lastTop = state.positionAtIndex(lastIndex);
  const lastBottom =
    getRowBottom(state, lastIndex) ??
    (typeof lastTop === "number" && Number.isFinite(lastTop) ? lastTop + 1 : null);
  if (lastBottom === null) {
    return false;
  }
  const visibleScrollLength = Math.max(0, scrollLength - input.composerInset - input.anchorOffset);
  return lastBottom > visibleScrollLength;
}

interface LandedQuote {
  readonly citation: AssistantCitation;
  readonly rowId: string;
  readonly offsetWithinRow: number;
}

export interface RememberedTimelinePosition {
  readonly rowId: string;
  readonly offsetWithinRow: number;
  readonly scrollOffset: number;
  readonly atEnd: boolean;
  /** A sent prompt was held near the top, so `atEnd` only means its reply was short. */
  readonly anchored?: boolean;
  /** The latest prompt then; a newer one means the end moved on unseen. */
  readonly lastPromptRowId?: string | undefined;
  /** The opened quote this position still shows, highlighted again on return. */
  readonly quote?: LandedQuote | undefined;
  /** Read back after a reload or restart, when the row may not be loaded yet. */
  readonly fromStorage?: boolean;
  readonly disclosures?: {
    readonly runs: RunFolds;
    readonly workGroups: ReadonlySet<string>;
    readonly attempts: ReadonlySet<RunAttemptId>;
    readonly workGroupState: {
      scrollPositions: Map<string, { readonly entryId: string; readonly offset: number }>;
      expandedEntries: Set<string>;
    };
  };
}

const STORAGE_KEY = "t3code:timeline-positions:v1";
const STORAGE_WRITE_DELAY_MS = 500;
const STORAGE_MAX_WAIT_MS = 2_000;
/** A smaller scroll away from an opened quote still counts as reading it. */
const QUOTE_POSITION_TOLERANCE_PX = 40;
const MAX_REMEMBERED_POSITIONS = 100;

type StoredPosition = readonly [threadKey: string, position: Record<string, unknown>];

function readStoredPositions(): StoredPosition[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

function encodePosition(position: RememberedTimelinePosition): Record<string, unknown> {
  const { disclosures, fromStorage: _, ...rest } = position;
  if (!disclosures) return rest;
  return {
    ...rest,
    runs: [...disclosures.runs.expandedRunIds],
    autoExpandedRun: disclosures.runs.autoExpandedRunId,
    workGroups: [...disclosures.workGroups],
    attempts: [...disclosures.attempts],
    workGroupScroll: [...disclosures.workGroupState.scrollPositions],
    workGroupExpanded: [...disclosures.workGroupState.expandedEntries],
  };
}

function decodePosition(stored: Record<string, unknown>): RememberedTimelinePosition | null {
  const { rowId, offsetWithinRow, scrollOffset, atEnd, anchored, lastPromptRowId } = stored;
  const quote = stored.quote as LandedQuote | undefined;
  if (
    typeof rowId !== "string" ||
    typeof offsetWithinRow !== "number" ||
    typeof scrollOffset !== "number" ||
    typeof atEnd !== "boolean"
  ) {
    return null;
  }
  const list = <T>(value: unknown) => (Array.isArray(value) ? (value as T[]) : []);
  return {
    rowId,
    offsetWithinRow,
    scrollOffset,
    atEnd,
    anchored: anchored === true,
    lastPromptRowId: typeof lastPromptRowId === "string" ? lastPromptRowId : undefined,
    ...(isAssistantCitation(quote?.citation) ? { quote } : {}),
    fromStorage: true,
    disclosures: {
      runs: {
        expandedRunIds: new Set(list<RunId>(stored.runs)),
        autoExpandedRunId:
          typeof stored.autoExpandedRun === "string" ? (stored.autoExpandedRun as RunId) : null,
      },
      workGroups: new Set(list<string>(stored.workGroups)),
      attempts: new Set(list<RunAttemptId>(stored.attempts)),
      workGroupState: {
        scrollPositions: new Map(
          list<[string, { readonly entryId: string; readonly offset: number }]>(
            stored.workGroupScroll,
          ),
        ),
        expandedEntries: new Set(list<string>(stored.workGroupExpanded)),
      },
    },
  };
}

function loadStoredPositions() {
  const positions = new Map<string, RememberedTimelinePosition>();
  for (const entry of readStoredPositions()) {
    if (!Array.isArray(entry) || typeof entry[0] !== "string" || !entry[1]) continue;
    const position = decodePosition(entry[1]);
    if (position) positions.set(entry[0], position);
  }
  return positions;
}

const rememberedTimelinePositions = loadStoredPositions();
const unsavedThreadKeys = new Set<string>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let maxWaitTimer: ReturnType<typeof setTimeout> | null = null;

/** Writes only the threads this window moved, so another tab's positions survive. */
export function saveTimelinePositions() {
  if (saveTimer !== null) clearTimeout(saveTimer);
  if (maxWaitTimer !== null) clearTimeout(maxWaitTimer);
  saveTimer = null;
  maxWaitTimer = null;
  if (unsavedThreadKeys.size === 0) return;
  const stored = new Map(readStoredPositions());
  for (const threadKey of unsavedThreadKeys) {
    const position = rememberedTimelinePositions.get(threadKey);
    if (!position) continue;
    stored.delete(threadKey);
    stored.set(threadKey, encodePosition(position));
  }
  unsavedThreadKeys.clear();
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...stored].slice(-MAX_REMEMBERED_POSITIONS)));
  } catch {
    // Full or blocked storage only costs the position after a restart.
  }
}

if (typeof window !== "undefined") window.addEventListener("pagehide", saveTimelinePositions);

export function readTimelinePosition(threadKey: string) {
  return rememberedTimelinePositions.get(threadKey);
}

/** The end also moves when the composer resizes, so staying there keeps the quote too. */
function showsSameQuote(previous: RememberedTimelinePosition, next: RememberedTimelinePosition) {
  const quote = previous.quote;
  if (!quote || previous.lastPromptRowId !== next.lastPromptRowId) return false;
  return (
    (previous.atEnd && next.atEnd) ||
    (quote.rowId === next.rowId &&
      Math.abs(quote.offsetWithinRow - next.offsetWithinRow) <= QUOTE_POSITION_TOLERANCE_PX)
  );
}

/** Marks the thread's remembered position as showing a quote; saved now, as the app may close next. */
export function rememberLandedQuote(threadKey: string, citation: AssistantCitation) {
  const position = rememberedTimelinePositions.get(threadKey);
  if (!position) return;
  const { rowId, offsetWithinRow } = position;
  rememberedTimelinePositions.set(threadKey, {
    ...position,
    quote: { citation, rowId, offsetWithinRow },
  });
  unsavedThreadKeys.add(threadKey);
  saveTimelinePositions();
}

export function rememberTimelinePosition(
  threadKey: string,
  position: RememberedTimelinePosition,
  liveFollowEnabled: boolean,
) {
  const previous = rememberedTimelinePositions.get(threadKey);
  rememberedTimelinePositions.delete(threadKey);
  rememberedTimelinePositions.set(threadKey, {
    ...position,
    quote: previous && showsSameQuote(previous, position) ? previous.quote : undefined,
    atEnd: liveFollowEnabled || position.atEnd,
  });
  if (rememberedTimelinePositions.size > MAX_REMEMBERED_POSITIONS) {
    const oldest = rememberedTimelinePositions.keys().next().value;
    if (oldest !== undefined) rememberedTimelinePositions.delete(oldest);
  }
  unsavedThreadKeys.add(threadKey);
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(saveTimelinePositions, STORAGE_WRITE_DELAY_MS);
  maxWaitTimer ??= setTimeout(saveTimelinePositions, STORAGE_MAX_WAIT_MS);
}
