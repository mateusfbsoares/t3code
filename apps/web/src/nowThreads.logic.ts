/**
 * How close a "Now" thread's window is to closing, and the short text on its tab. "later" tabs
 * are not shown.
 */
export type NowLevel = "late" | "now" | "soon" | "later";

const NOW_MINUTES = 30;
const LATER_MINUTES = 3 * 24 * 60;

function span(minutes: number): string {
  if (minutes <= 60) return `${minutes}m`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / (24 * 60))}d`;
}

export function nowBadge(
  until: string | null,
  nowMs: number,
): { readonly level: NowLevel; readonly label: string } {
  if (until === null) return { level: "now", label: "now" };
  const minutes = Math.ceil((Date.parse(until) - nowMs) / 60_000);
  if (minutes < 0) return { level: "late", label: `${span(-minutes)} late` };
  if (minutes === 0) return { level: "now", label: "now" };
  const level = minutes <= NOW_MINUTES ? "now" : minutes < LATER_MINUTES ? "soon" : "later";
  return { level, label: span(minutes) };
}

/** A Desk item's right-hand text: calendar days to its "YYYY-MM-DD" date, or "now" without one. */
export function dueLabel(due: string | undefined, nowMs: number): string {
  if (due === undefined) return "now";
  const today = new Date(nowMs);
  const days = Math.round(
    (Date.parse(due) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) /
      86_400_000,
  );
  if (days === 0) return "today";
  return days < 0 ? `${-days}d late` : `${days}d`;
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
