import { useSyncExternalStore } from "react";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { RunLimitReadings } from "./runUsage.logic";

const STORAGE_KEY = "t3code:run-limit-readings:v1";
const MAX_RUNS = 1_500;

type Readings = Readonly<Record<string, RunLimitReadings>>;

function load(): Readings {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    return typeof parsed === "object" && parsed !== null ? (parsed as Readings) : {};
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

export function updateRunLimits(runId: RunId, patch: Partial<RunLimitReadings>): void {
  // Another window may have written since; keep its runs.
  const latest = { ...current(), ...load() };
  const merged = { ...latest, [runId]: { at: Date.now(), ...latest[runId], ...patch } };
  const entries = Object.entries(merged);
  readings =
    entries.length <= MAX_RUNS
      ? merged
      : Object.fromEntries(
          entries.sort(([, left], [, right]) => right.at - left.at).slice(0, MAX_RUNS),
        );
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(readings));
  } catch {
    // Storage is full or blocked: this session still shows the readings.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return;
    readings = null;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Every stored run: an overlapping run's share depends on the runs it overlapped. */
export function useRunLimits(): Readings {
  return useSyncExternalStore(subscribe, current);
}
