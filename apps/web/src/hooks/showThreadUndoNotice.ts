import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { getMessages, mSource, msg, plural, part, type Msg } from "gt-react";
import { create } from "zustand";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import type { MessageResolver } from "../i18n/messages";
import { shortcutLabelForCommand } from "../keybindings";
import { announce, cancelAnnouncement } from "../lib/announce";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { primaryServerKeybindingsAtom } from "../state/server";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";

type UndoResult =
  | AtomCommandResult<unknown, unknown>
  | { readonly _tag: "Refused"; readonly message: string };

type UndoOptions = {
  action: "Settled" | "Snoozed" | "Unpinned" | "Archived" | "Discarded";
  undo: () => Promise<UndoResult>;
  failureTitle: string;
  claim: ReturnType<typeof ThreadUndo.begin>;
  /** The thread or draft, as the undo history names it. */
  title?: string | undefined;
  commit?: () => void;
  /** Runs after the undo succeeds; in a group, only for the latest entry that did. */
  reveal?: () => void;
};

/** What one press of mod+z, or one click on its row, restores. */
export type ThreadUndoHistoryEntry = {
  id: number;
  action: UndoOptions["action"];
  count: number;
  title: string | undefined;
  at: number;
};

const HISTORY_ROWS = 5;

type UndoNotice = {
  action: UndoOptions["action"];
  count: number;
  visible: boolean;
  /** Newest first. */
  history: ThreadUndoHistoryEntry[];
  undo: () => Promise<void>;
};

export const useThreadUndoNotice = create<{ notice: UndoNotice | null }>(() => ({ notice: null }));

const SUMMARY = {
  Settled: ({ count }: { count: number }) =>
    msg`Settled ${plural(
      { count },
      {
        one: part`${{ count }} thread`,
        other: part`${{ count }} threads`,
      },
    )}`,
  Snoozed: ({ count }: { count: number }) =>
    msg`Snoozed ${plural(
      { count },
      {
        one: part`${{ count }} thread`,
        other: part`${{ count }} threads`,
      },
    )}`,
  Unpinned: ({ count }: { count: number }) =>
    msg`Unpinned ${plural(
      { count },
      {
        one: part`${{ count }} thread`,
        other: part`${{ count }} threads`,
      },
    )}`,
  Archived: ({ count }: { count: number }) =>
    msg`Archived ${plural(
      { count },
      {
        one: part`${{ count }} thread`,
        other: part`${{ count }} threads`,
      },
    )}`,
  Discarded: ({ count }: { count: number }) =>
    msg`Discarded ${plural(
      { count },
      {
        one: part`${{ count }} draft`,
        other: part`${{ count }} drafts`,
      },
    )}`,
} satisfies Record<UndoOptions["action"], (values: { count: number }) => string | Msg>;

const UNDONE = {
  Settled: ({ count }: { count: number }) =>
    msg`Undid settle of ${plural(
      { count },
      {
        one: part`${{ count }} thread`,
        other: part`${{ count }} threads`,
      },
    )}`,
  Snoozed: ({ count }: { count: number }) =>
    msg`Undid snooze of ${plural(
      { count },
      {
        one: part`${{ count }} thread`,
        other: part`${{ count }} threads`,
      },
    )}`,
  Unpinned: ({ count }: { count: number }) =>
    msg`Undid unpin of ${plural(
      { count },
      {
        one: part`${{ count }} thread`,
        other: part`${{ count }} threads`,
      },
    )}`,
  Archived: ({ count }: { count: number }) =>
    msg`Undid archive of ${plural(
      { count },
      {
        one: part`${{ count }} thread`,
        other: part`${{ count }} threads`,
      },
    )}`,
  Discarded: ({ count }: { count: number }) =>
    msg`Undid discard of ${plural(
      { count },
      {
        one: part`${{ count }} draft`,
        other: part`${{ count }} drafts`,
      },
    )}`,
} satisfies Record<UndoOptions["action"], (values: { count: number }) => string | Msg>;

function threadUndoNoticeSummary(
  notice: Pick<UndoNotice, "action" | "count">,
  m: MessageResolver,
): string {
  return m(SUMMARY[notice.action]({ count: notice.count }));
}

/** Components pass `useMessages()` so the label follows a language switch. */
export function threadUndoLabel(
  keybindings: Parameters<typeof shortcutLabelForCommand>[0],
  resolve: MessageResolver = mSource,
) {
  const shortcut = shortcutLabelForCommand(keybindings, "thread.undo");
  return shortcut ? resolve(msg`${{ shortcut }} to undo`) : resolve(msg("Undo"));
}

let announcedSummary: string | null = null;

// A live region that mounts already filled is skipped by screen readers, and settling
// usually moves focus to the next thread at the same moment, so the notice is announced
// separately from the alert that shows it.
function setNotice(notice: UndoNotice | null) {
  useThreadUndoNotice.setState({ notice });
  if (!notice) {
    announcedSummary = null;
    cancelAnnouncement("thread-undo-notice");
    return;
  }
  void getMessages().then((m) => {
    if (useThreadUndoNotice.getState().notice !== notice) return;
    const summary = threadUndoNoticeSummary(notice, m);
    if (summary === announcedSummary) return;
    announcedSummary = summary;
    const label = threadUndoLabel(appAtomRegistry.get(primaryServerKeybindingsAtom), m);
    announce(m(msg`${{ summary }}, ${{ label }}`), "thread-undo-notice");
  });
}

/** How long the notice stays on screen. The actions stay undoable after it hides. */
const NOTICE_MS = 10_000;

// Actions share a batch, and one undo, only while the earlier one's notice is still up.
let liveUndos: (UndoOptions & { batch: number; at: number })[] = [];

function undoHistory(): ThreadUndoHistoryEntry[] {
  const rows: ThreadUndoHistoryEntry[] = [];
  for (let index = liveUndos.length - 1; index >= 0; index--) {
    const { batch: id, action, title, at } = liveUndos[index]!;
    const row = rows.at(-1);
    if (row?.id === id) row.count++;
    else if (rows.length === HISTORY_ROWS) break;
    else rows.push({ id, action, title, at, count: 1 });
  }
  return rows;
}
let batch = 0;
let noticeVisible = false;
let expiry: ReturnType<typeof setTimeout> | undefined;
// Text fields edited since the last action keep mod+z as their own undo.
let editedFields = new WeakSet<EventTarget>();

function scheduleExpiry() {
  clearTimeout(expiry);
  noticeVisible = true;
  expiry = setTimeout(() => {
    noticeVisible = false;
    refreshNotice();
  }, NOTICE_MS);
}

/** The actions restored together, newest first. */
function undoGroup(id: number): typeof liveUndos {
  return liveUndos.filter((entry) => entry.batch === id).reverse();
}

async function undoEntries(group: typeof liveUndos) {
  const current = group.filter((entry) => liveUndos.includes(entry) && entry.claim.isCurrent());
  if (current.length === 0) return;
  // Remove before awaiting to prevent repeated actions restoring a group twice.
  liveUndos = liveUndos.filter((entry) => !group.includes(entry));
  refreshNotice();
  let undone = 0;
  const refused: typeof liveUndos = [];
  const restored = new Set<UndoOptions>();
  await Promise.all(
    current.map(async (entry) => {
      const { undo, failureTitle, claim } = entry;
      const m = await getMessages();
      const reportFailure = (error: unknown) => {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: m(failureTitle),
            description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
          }),
        );
      };
      try {
        const result = await undo();
        if (result._tag === "Refused") {
          reportFailure(new Error(result.message));
          if (claim.isCurrent()) {
            refused.push(entry);
          } else {
            entry.commit?.();
          }
          return;
        }
        claim.finish();
        if (result._tag === "Success") {
          undone++;
          restored.add(entry);
        } else if (!isAtomCommandInterrupted(result)) {
          reportFailure(squashAtomCommandFailure(result));
        }
      } catch (error) {
        claim.finish();
        reportFailure(error);
      }
    }),
  );
  // `current` is newest first, whatever order the replies arrived in.
  current.find((entry) => restored.has(entry) && entry.reveal)?.reveal?.();
  if (refused.length > 0) {
    const stillCurrent: typeof liveUndos = [];
    for (const entry of refused) {
      if (entry.claim.isCurrent()) {
        stillCurrent.push(entry);
      } else {
        entry.commit?.();
      }
    }
    if (stillCurrent.length > 0) {
      liveUndos.push(...stillCurrent.reverse());
      // Back where they were: a refused older row must not become the next mod+z.
      liveUndos.sort((left, right) => left.batch - right.batch);
      refreshNotice();
      scheduleExpiry();
    }
  }
  // Failures already raise a toast, so only what was actually restored is spoken.
  if (undone > 0) {
    announce((await getMessages())(UNDONE[current[0]!.action]({ count: undone })));
  }
}

function refreshNotice() {
  const stale = liveUndos.filter(({ claim }) => !claim.isCurrent());
  liveUndos = liveUndos.filter((entry) => !stale.includes(entry));
  for (const entry of stale) entry.commit?.();
  const latest = liveUndos.at(-1);
  if (!latest) {
    clearTimeout(expiry);
    noticeVisible = false;
    setNotice(null);
    return;
  }
  const group = undoGroup(latest.batch);
  setNotice({
    action: latest.action,
    count: group.length,
    visible: noticeVisible,
    history: undoHistory(),
    undo: () => undoEntries(group),
  });
}

ThreadUndo.subscribe(refreshNotice);

export function undoLatestThreadAction(): boolean {
  const notice = useThreadUndoNotice.getState().notice;
  if (!notice) return false;
  void notice.undo();
  return true;
}

/** Undoes one history row, leaving the ones before and after it undoable. */
export function undoThreadHistoryEntry(id: number): void {
  void undoEntries(undoGroup(id));
}

/** Whether mod+z should undo the latest action although this text field is focused. */
export function threadUndoClaimsShortcut(field: EventTarget | null): boolean {
  return (
    useThreadUndoNotice.getState().notice !== null && field !== null && !editedFields.has(field)
  );
}

/** Called when a field's text is edited; its mod+z is then its own undo. */
export function noteThreadUndoFieldEdit(field: EventTarget) {
  editedFields.add(field);
}

/** Called on navigation, where the same field element starts over with other text. */
export function forgetThreadUndoFieldEdits() {
  editedFields = new WeakSet();
}

/** Shows one compact confirmation for the currently undoable thread actions. */
export function showThreadUndoNotice(options: UndoOptions) {
  if (!options.claim.isCurrent()) return;
  const latest = liveUndos.at(-1);
  if (!noticeVisible || latest?.action !== options.action) batch++;
  liveUndos.push({ ...options, batch, at: Date.now() });
  const oldestVisibleBatch = undoHistory().at(-1)?.id ?? batch;
  const evicted = liveUndos.filter((entry) => entry.batch < oldestVisibleBatch);
  if (evicted.length > 0) {
    liveUndos = liveUndos.filter((entry) => entry.batch >= oldestVisibleBatch);
    for (const entry of evicted) {
      entry.claim.finish();
      entry.commit?.();
    }
  }
  forgetThreadUndoFieldEdits();
  scheduleExpiry();
  refreshNotice();
}
