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

function readAll(): Record<string, StoredOpenCitationComment> {
  try {
    return JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

export function readOpenCitationComment(draftKey: string): StoredOpenCitationComment | null {
  return readAll()[draftKey] ?? null;
}

export function writeOpenCitationComment(
  draftKey: string,
  record: StoredOpenCitationComment | null,
): void {
  const all = readAll();
  if (record) all[draftKey] = record;
  else if (draftKey in all) delete all[draftKey];
  else return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Full or blocked storage only costs the recovery, never the typing.
  }
}
