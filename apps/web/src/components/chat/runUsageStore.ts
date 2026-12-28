import { useMemo, useSyncExternalStore } from "react";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { RunLimitReadings } from "./runUsage.logic";

const STORAGE_KEY = "t3code:run-limit-readings:v1";
const MAX_RUNS = 1_500;

type Readings = Readonly<Record<string, RunLimitReadings>>;

let loadedRaw: string | null | undefined;
let loadedReadings: Readings = {};

function load(): Readings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === loadedRaw) return loadedReadings;
    const parsed: unknown = JSON.parse(raw ?? "{}");
    const previous = readings ?? loadedReadings;
    const records = typeof parsed === "object" && parsed !== null ? (parsed as Readings) : {};
    loadedReadings = Object.fromEntries(
      Object.entries(records).map(([id, record]) => [
        id,
        JSON.stringify(record) === JSON.stringify(previous[id]) ? previous[id]! : record,
      ]),
    );
    loadedRaw = raw;
    return loadedReadings;
  } catch {
    return {};
  }
}

let readings: Readings | null = null;
const listeners = new Set<() => void>();
const current = () => (readings ??= load());

export function readRunLimits(runId: RunId): RunLimitReadings | undefined {
  return current()[runId];
}

export function markRunsOverlapping(left: RunId, right: RunId): void {
  for (const [runId, other] of [
    [left, right],
    [right, left],
  ] as const) {
    const overlaps = new Set(readRunLimits(runId)?.overlaps);
    updateRunLimits(runId, { shared: true, overlaps: [...overlaps.add(other)] });
  }
}

const pending = new Map<RunId, Partial<RunLimitReadings> & { at: number }>();
let writeTimer: ReturnType<typeof setTimeout> | undefined;

function boundedReadings(merged: Readings): Readings {
  const entries = Object.entries(merged);
  return entries.length <= MAX_RUNS
    ? merged
    : Object.fromEntries(entries.sort(([, a], [, b]) => b.at - a.at).slice(0, MAX_RUNS));
}

function sameReading(left: RunLimitReadings, right: RunLimitReadings): boolean {
  const keys = Object.keys(right) as Array<keyof RunLimitReadings>;
  return (
    keys.length === Object.keys(left).length &&
    keys.every(
      (key) => left[key] === right[key] || JSON.stringify(left[key]) === JSON.stringify(right[key]),
    )
  );
}

function mergePending(latest: Readings): Readings {
  const merged = { ...latest };
  for (const [id, patch] of pending) {
    const previous = latest[id];
    const overlaps = new Set([...(previous?.overlaps ?? []), ...(patch.overlaps ?? [])]);
    const record = {
      ...previous,
      ...patch,
      at: previous?.at ?? patch.at,
      ...(overlaps.size ? { overlaps: [...overlaps] } : {}),
    };
    const optimistic = readings?.[id];
    merged[id] = optimistic && sameReading(optimistic, record) ? optimistic : record;
  }
  return boundedReadings(merged);
}

function replaceReadings(next: Readings) {
  const previous = readings;
  readings = next;
  const keys = Object.keys(next);
  if (
    previous &&
    keys.length === Object.keys(previous).length &&
    keys.every((id) => previous[id] === next[id])
  ) {
    readings = previous;
    return false;
  }
  return true;
}

function flushReadings() {
  clearTimeout(writeTimer);
  writeTimer = undefined;
  if (pending.size === 0) return;
  const changed = replaceReadings(mergePending(load()));
  try {
    const raw = JSON.stringify(current());
    window.localStorage.setItem(STORAGE_KEY, raw);
    loadedRaw = raw;
    loadedReadings = current();
    pending.clear();
  } catch {
    // Keep unsaved readings available in this session.
  }
  if (changed) for (const listener of listeners) listener();
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushReadings);
  window.addEventListener("storage", handleStorage);
}

export function updateRunLimits(runId: RunId, patch: Partial<RunLimitReadings>): void {
  const latest = current();
  const reading = { at: Date.now(), ...latest[runId], ...patch };
  pending.set(runId, { at: reading.at, ...pending.get(runId), ...patch });
  readings = { ...latest, [runId]: reading };
  writeTimer ??= setTimeout(flushReadings, 250);
  for (const listener of listeners) listener();
}

function handleStorage(event: StorageEvent) {
  if (event.key !== null && event.key !== STORAGE_KEY) return;
  if (replaceReadings(pending.size > 0 ? mergePending(load()) : load())) {
    for (const listener of listeners) listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function createRunSnapshot(runId: RunId) {
  let source: Readings | undefined;
  let snapshot: Readings = {};
  return () => {
    const next = current();
    if (next === source) return snapshot;
    source = next;
    const ids = new Set<string>([runId]);
    for (const id of ids) {
      for (const other of next[id]?.overlaps ?? []) ids.add(other);
    }
    const entries = [...ids].filter((id) => next[id] !== undefined);
    if (
      entries.length !== Object.keys(snapshot).length ||
      entries.some((id) => snapshot[id] !== next[id])
    ) {
      snapshot = Object.fromEntries(entries.map((id) => [id, next[id]!]));
    }
    return snapshot;
  };
}

/** This run and the transitive overlaps that affect its share. */
export function useRunLimits(runId: RunId): Readings {
  const snapshot = useMemo(() => createRunSnapshot(runId), [runId]);
  return useSyncExternalStore(subscribe, snapshot);
}
