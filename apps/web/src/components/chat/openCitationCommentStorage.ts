import type { AssistantCitationOccurrence } from "./assistantCitationCommentDismissal";

// A reload never unmounts React, so nothing saves an open citation comment on the way out. It is
// recorded while open, per composer draft, and dropped as soon as the app closes it itself.
const STORAGE_KEY = "t3code:open-citation-comments:v1";

export type StoredOpenCitationComment = {
  readonly citation: AssistantCitationOccurrence;
  /** Unsaved text in the comment box; absent until the user changes it. */
  readonly comment?: string | undefined;
  /** Set for a just-added citation, which Cancel still removes. */
  readonly removeOnCancel?: { before: boolean; after: boolean } | undefined;
};

type StoredComments = Record<string, StoredOpenCitationComment>;
let raw: string | null | undefined;
let cached: StoredComments = {};
const pending = new Map<string, StoredOpenCitationComment | null>();
let timer: ReturnType<typeof setTimeout> | undefined;

function readAll(): StoredComments {
  try {
    const latest = window.localStorage.getItem(STORAGE_KEY);
    if (latest !== raw) {
      cached = JSON.parse(latest ?? "{}") ?? {};
      raw = latest;
    }
  } catch {
    // A blocked store does not prevent editing this session.
  }
  return cached;
}

function flush() {
  clearTimeout(timer);
  timer = undefined;
  if (pending.size === 0) return;
  const next = { ...readAll() };
  for (const [key, record] of pending) {
    if (record) next[key] = record;
    else delete next[key];
  }
  try {
    const serialized = JSON.stringify(next);
    window.localStorage.setItem(STORAGE_KEY, serialized);
    raw = serialized;
    cached = next;
    pending.clear();
  } catch {
    // Full or blocked storage only costs the recovery, never the typing.
  }
}

if (typeof window !== "undefined") window.addEventListener("pagehide", flush);

export function readOpenCitationComment(draftKey: string): StoredOpenCitationComment | null {
  if (pending.has(draftKey)) return pending.get(draftKey) ?? null;
  return readAll()[draftKey] ?? null;
}

export function writeOpenCitationComment(
  draftKey: string,
  record: StoredOpenCitationComment | null,
): void {
  const previous = readOpenCitationComment(draftKey);
  if (!previous && !record) return;
  pending.set(draftKey, record);
  if (
    previous &&
    record &&
    previous.citation === record.citation &&
    previous.removeOnCancel === record.removeOnCancel
  ) {
    timer ??= setTimeout(flush, 250);
  } else {
    flush();
  }
}
