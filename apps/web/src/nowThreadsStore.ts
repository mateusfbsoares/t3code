import { useEffect } from "react";
import { create } from "zustand";

import type { NowEntry } from "./nowThreads.logic";

/** The local Now Threads service. It owns the list, so agents and this app see the same one. */
export const NOW_THREADS_URL = "http://127.0.0.1:47618/now";
const POLL_MS = 3_000;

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
    void request();
    const timer = setInterval(() => void request(), POLL_MS);
    return () => clearInterval(timer);
  }, []);
}
