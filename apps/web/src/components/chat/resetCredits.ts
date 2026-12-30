import { useSyncExternalStore } from "react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";

import { COMBINED_PROVIDERS } from "./runUsage.logic";

/** A provider's unused limit resets, as last reported. */
export interface KnownResets {
  readonly driver: string;
  readonly name: string;
  readonly count: number;
  readonly labels: ReadonlyArray<string>;
  readonly expiresAt?: string;
  readonly seenAt: number;
}

/** How long a reset without an expiry date is trusted after its last report. */
const UNDATED_TRUST_MS = 24 * 60 * 60_000;

/**
 * Updates `known` from a provider snapshot. A snapshot without credits usually means that one read
 * failed (Claude rate limits it), so the last report stays; a report of zero clears it.
 */
export function rememberResets(
  known: ReadonlyArray<KnownResets>,
  providers: ReadonlyArray<Pick<ServerProvider, "driver" | "enabled" | "usageLimits">>,
  now: number,
): ReadonlyArray<KnownResets> {
  return COMBINED_PROVIDERS.flatMap(({ driver, name }) => {
    const provider = providers.find((entry) => entry.driver === driver && entry.enabled);
    if (!provider) return [];
    const credits = provider.usageLimits?.resetCredits;
    if (!credits) return known.filter((entry) => entry.driver === driver);
    if (credits.availableCount === 0) return [];
    // The next reset to be used is not always the first to expire.
    const [expiresAt] = [credits.nextExpiresAt, ...(credits.options ?? []).map((o) => o.expiresAt)]
      .filter((at) => at !== undefined)
      .toSorted((left, right) => Date.parse(left) - Date.parse(right));
    return [
      {
        driver,
        name,
        count: credits.availableCount,
        labels: (credits.options ?? []).map(({ label }) => label),
        ...(expiresAt === undefined ? {} : { expiresAt }),
        seenAt: now,
      },
    ];
  });
}

export function usableResets(
  known: ReadonlyArray<KnownResets>,
  now: number,
): ReadonlyArray<KnownResets> {
  return known.filter(({ expiresAt, seenAt }) =>
    expiresAt === undefined ? now - seenAt < UNDATED_TRUST_MS : Date.parse(expiresAt) > now,
  );
}

const STORAGE_KEY = "t3code:known-limit-resets:v1";
const NONE: ReadonlyArray<KnownResets> = [];
type Stored = Readonly<Record<string, ReadonlyArray<KnownResets>>>;

function load(): Stored {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    return typeof parsed === "object" && parsed !== null ? (parsed as Stored) : {};
  } catch {
    return {};
  }
}

let stored: Stored | null = null;
const listeners = new Set<() => void>();
const current = () => (stored ??= load());

export function recordResets(
  environmentId: EnvironmentId,
  providers: ReadonlyArray<ServerProvider>,
): void {
  const previous = current()[environmentId] ?? NONE;
  const next = rememberResets(previous, providers, Date.now());
  if (
    next.length === previous.length &&
    next.every((entry, index) => {
      const old = previous[index]!;
      return (
        entry.driver === old.driver &&
        entry.name === old.name &&
        entry.count === old.count &&
        entry.expiresAt === old.expiresAt &&
        (entry.expiresAt !== undefined || entry.seenAt === old.seenAt) &&
        entry.labels.length === old.labels.length &&
        entry.labels.every((label, labelIndex) => label === old.labels[labelIndex])
      );
    })
  )
    return;
  stored = { ...current(), [environmentId]: next };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Storage is full or blocked: this session still shows the resets.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useKnownResets(environmentId: EnvironmentId): ReadonlyArray<KnownResets> {
  return useSyncExternalStore(subscribe, () => current()[environmentId] ?? NONE);
}
