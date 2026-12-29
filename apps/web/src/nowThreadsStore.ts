import { isWindowInView, subscribeWindowInView } from "./lib/documentActivity";
import { useEffect } from "react";
import { create } from "zustand";

import type { NowEntry } from "./nowThreads.logic";

/** The local Now Threads service. It owns the list, so agents and this app see the same one. */
export const NOW_THREADS_URL = "http://127.0.0.1:47618/now";
const POLL_MS = 3_000;
const DESK_POLL_MS = 15_000;

export interface DeskNowItem {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  /** "YYYY-MM-DD". */
  readonly due?: string;
}

export const useDeskNowItems = create<{ readonly items: ReadonlyArray<DeskNowItem> }>(() => ({
  items: [],
}));

async function refreshDeskNowItems(): Promise<void> {
  let items: ReadonlyArray<DeskNowItem> = [];
  try {
    const response = await fetch(`${NOW_THREADS_URL}/desk`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (response.ok) items = (await response.json()).items;
  } catch {
    // Desk is an optional local source.
  }
  if (
    Array.isArray(items) &&
    JSON.stringify(items) !== JSON.stringify(useDeskNowItems.getState().items)
  ) {
    useDeskNowItems.setState({ items });
  }
}

export const useNowThreadsStore = create<{ readonly entries: ReadonlyArray<NowEntry> }>(() => ({
  entries: [],
}));

export function isNowThread(threadId: string): boolean {
  return useNowThreadsStore.getState().entries.some((entry) => entry.threadId === threadId);
}

function apply(body: unknown): void {
  const entries = (body as { readonly entries?: unknown } | null)?.entries;
  if (!Array.isArray(entries)) return;
  // Most polls change nothing; keep the same array so nothing renders again.
  if (JSON.stringify(entries) === JSON.stringify(useNowThreadsStore.getState().entries)) return;
  useNowThreadsStore.setState({ entries: entries as ReadonlyArray<NowEntry> });
}

async function request(init?: RequestInit): Promise<void> {
  try {
    const response = await fetch(NOW_THREADS_URL, { ...init, signal: AbortSignal.timeout(2_000) });
    if (response.ok) apply(await response.json());
  } catch {
    // Without the service there is no list to show; the next poll tries again.
  }
}

/**
 * "add" and "remove" are the user's word: a removal keeps agents from adding the thread again.
 * "done" only drops it, for a thread that was settled or deleted.
 */
export function changeNowThread(action: "add" | "remove" | "done", threadId: string): void {
  const { entries } = useNowThreadsStore.getState();
  if (action !== "add") {
    apply({ entries: entries.filter((entry) => entry.threadId !== threadId) });
  }
  void request({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, threadId }),
  });
}

export function useNowThreadsPolling(): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the local Now Threads service while mounted
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    let deskTimer: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
      clearInterval(timer);
      clearInterval(deskTimer);
      timer = deskTimer = undefined;
    };
    const sync = () => {
      if (!isWindowInView(window)) {
        stop();
      } else if (timer === undefined) {
        void request();
        timer = setInterval(() => void request(), POLL_MS);
        if (window.desktopBridge) {
          void refreshDeskNowItems();
          deskTimer = setInterval(() => void refreshDeskNowItems(), DESK_POLL_MS);
        }
      }
    };
    const unsubscribe = subscribeWindowInView(sync, window);
    sync();
    return () => {
      stop();
      unsubscribe();
    };
  }, []);
}
