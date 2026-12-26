/** How close a "Now" thread's window is to closing, and the short text on its tab. */
export type NowLevel = "later" | "soon" | "now";

/* oxlint-disable t3code/no-untranslated-copy -- short English countdowns, like other local patches */
export function nowBadge(
  until: string | null,
  nowMs: number,
): { readonly level: NowLevel; readonly label: string } {
  if (until === null) return { level: "now", label: "now" };
  const minutes = Math.ceil((Date.parse(until) - nowMs) / 60_000);
  if (minutes < 0) return { level: "now", label: `${-minutes}m late` };
  if (minutes === 0) return { level: "now", label: "now" };
  if (minutes <= 15) return { level: "now", label: `${minutes}m` };
  if (minutes <= 60) return { level: "soon", label: `${minutes}m` };
  return { level: "later", label: `${Math.floor(minutes / 60)}h` };
}

export interface NowEntry {
  readonly threadId: string;
  readonly until: string | null;
  readonly reason: string;
  readonly addedAt: string;
}

/* oxlint-enable t3code/no-untranslated-copy */

/** Undated first (they mean "right now"), then the window that closes first. */
export function sortNowEntries(entries: ReadonlyArray<NowEntry>): ReadonlyArray<NowEntry> {
  const rank = (entry: NowEntry) => (entry.until === null ? 0 : Date.parse(entry.until));
  return entries.toSorted((a, b) => rank(a) - rank(b) || a.addedAt.localeCompare(b.addedAt));
}
