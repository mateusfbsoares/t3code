import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useSyncExternalStore } from "react";

import type { HeaderThreadNoticeTone } from "./headerThreadNotices";

export type NoticeHistoryEntry = {
  title: string;
  description: string;
  tone: HeaderThreadNoticeTone;
  threadRef?: ScopedThreadRef;
  at: number;
};

const STORAGE_KEY = "t3code:notification-history:v1";
const LIMIT = 10;
// Every window announces the same event, so a repeat this close is the same notification.
const SAME_EVENT_MS = 10_000;
const EMPTY: ReadonlyArray<NoticeHistoryEntry> = [];

let cachedRaw: string | null = null;
let cached = EMPTY;
const listeners = new Set<() => void>();

const read = (): ReadonlyArray<NoticeHistoryEntry> => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw !== cachedRaw) {
      cachedRaw = raw;
      const parsed: unknown = raw === null ? [] : JSON.parse(raw);
      cached = Array.isArray(parsed) ? (parsed as NoticeHistoryEntry[]) : EMPTY;
    }
  } catch {
    cached = EMPTY;
  }
  return cached;
};

const isSameEvent = (a: NoticeHistoryEntry, b: NoticeHistoryEntry) =>
  a.title === b.title &&
  a.description === b.description &&
  a.threadRef?.threadId === b.threadRef?.threadId &&
  Math.abs(a.at - b.at) < SAME_EVENT_MS;

/** The latest notifications, newest first, kept across restarts and shared by every window. */
export const headerNoticeHistory = {
  record(notice: Omit<NoticeHistoryEntry, "at">) {
    const entry = { ...notice, at: Date.now() };
    const next = [entry, ...read().filter((other) => !isSameEvent(entry, other))].slice(0, LIMIT);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // History is a convenience; a full or blocked storage must not break the notification.
      return;
    }
    refresh();
  },
  clear() {
    window.localStorage.removeItem(STORAGE_KEY);
    refresh();
  },
};

const refresh = () => {
  const previous = cached;
  if (read() !== previous) for (const listener of listeners) listener();
};

const onStorage = (event: StorageEvent) => {
  if (event.key === STORAGE_KEY || event.key === null) refresh();
};

const subscribe = (listener: () => void) => {
  if (listeners.size === 0) {
    window.addEventListener("storage", onStorage);
    read();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
};

export function useHeaderNoticeHistory(): ReadonlyArray<NoticeHistoryEntry> {
  return useSyncExternalStore(
    subscribe,
    () => cached,
    () => EMPTY,
  );
}
