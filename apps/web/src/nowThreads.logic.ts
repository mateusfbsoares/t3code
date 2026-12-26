/**
 * How close a "Now" thread's window is to closing, and the short text on its tab. "later" tabs
 * are not shown.
 */
export type NowLevel = "late" | "now" | "soon" | "later";

const HOUR = 60;
const DAY = 24 * HOUR;
const LATER_MINUTES = 3 * DAY;

function span(minutes: number): string {
  if (minutes < HOUR) return `${minutes}m`;
  if (minutes < DAY) return `${Math.floor(minutes / HOUR)}h`;
  if (minutes >= 2 * DAY) return `${Math.floor(minutes / DAY)}d`;
  const hours = Math.floor((minutes - DAY) / HOUR);
  return hours === 0 ? "1d" : `1d ${hours}h`;
}

export function nowBadge(
  until: string | null,
  nowMs: number,
): { readonly level: NowLevel; readonly label: string } {
  if (until === null) return { level: "now", label: "now" };
  const minutes = Math.ceil((Date.parse(until) - nowMs) / 60_000);
  if (minutes < 0) return { level: "late", label: `${span(-minutes)} late` };
  if (minutes < HOUR) return { level: "now", label: "now" };
  return { level: minutes < LATER_MINUTES ? "soon" : "later", label: span(minutes) };
}

/** A Desk date ("YYYY-MM-DD") closes when that day ends here. Without one the item is "now". */
export function deskBadge(
  due: string | undefined,
  nowMs: number,
): { readonly level: NowLevel; readonly label: string } {
  if (due === undefined) return nowBadge(null, nowMs);
  const [year, month, day] = due.split("-").map(Number);
  return nowBadge(new Date(year!, month! - 1, day! + 1).toISOString(), nowMs);
}

export interface NowEntry {
  readonly threadId: string;
  readonly until: string | null;
  readonly reason: string;
  readonly addedAt: string;
}

/** Undated first (they mean "right now"), then the window that closes first. */
export function sortNowEntries(entries: ReadonlyArray<NowEntry>): ReadonlyArray<NowEntry> {
  const rank = (entry: NowEntry) => (entry.until === null ? 0 : Date.parse(entry.until));
  return entries.toSorted((a, b) => rank(a) - rank(b) || a.addedAt.localeCompare(b.addedAt));
}
