import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";

const STORAGE_KEY = "t3code:pinned-thread-tabs:v1";

export interface PinnedThreadTab {
  readonly key: string;
  readonly threadRef: ScopedThreadRef;
}

interface StoredPinnedThreadTab {
  readonly environmentId: string;
  readonly threadId: string;
}

function isStoredEntry(value: unknown): value is StoredPinnedThreadTab {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.environmentId === "string" &&
    candidate.environmentId.length > 0 &&
    typeof candidate.threadId === "string" &&
    candidate.threadId.length > 0
  );
}

function readStoredTabs(): ReadonlyArray<PinnedThreadTab> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const tabs: PinnedThreadTab[] = [];
    for (const item of parsed) {
      if (!isStoredEntry(item)) continue;
      const threadRef: ScopedThreadRef = {
        environmentId: EnvironmentId.make(item.environmentId),
        threadId: ThreadId.make(item.threadId),
      };
      const key = scopedThreadKey(threadRef);
      if (seen.has(key)) continue;
      seen.add(key);
      tabs.push({ key, threadRef });
    }
    return tabs;
  } catch {
    return [];
  }
}

function writeStoredTabs(tabs: ReadonlyArray<PinnedThreadTab>): void {
  try {
    const serialized: ReadonlyArray<StoredPinnedThreadTab> = tabs.map(({ threadRef }) => ({
      environmentId: threadRef.environmentId,
      threadId: threadRef.threadId,
    }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(serialized));
  } catch {
    // Ignore storage errors (private mode / quota).
  }
}

export const usePinnedThreadTabsStore = create<{
  readonly tabs: ReadonlyArray<PinnedThreadTab>;
}>(() => ({ tabs: readStoredTabs() }));

export function pinThreadTab(threadRef: ScopedThreadRef): void {
  const key = scopedThreadKey(threadRef);
  usePinnedThreadTabsStore.setState((state) => {
    if (state.tabs.some((tab) => tab.key === key)) return state;
    const tabs = [...state.tabs, { key, threadRef }];
    writeStoredTabs(tabs);
    return { tabs };
  });
}

export function unpinThreadTab(threadRef: ScopedThreadRef): void {
  const key = scopedThreadKey(threadRef);
  usePinnedThreadTabsStore.setState((state) => {
    if (!state.tabs.some((tab) => tab.key === key)) return state;
    const tabs = state.tabs.filter((tab) => tab.key !== key);
    writeStoredTabs(tabs);
    return { tabs };
  });
}

export function togglePinnedThreadTab(threadRef: ScopedThreadRef): void {
  if (isThreadTabPinned(threadRef)) unpinThreadTab(threadRef);
  else pinThreadTab(threadRef);
}

export function isThreadTabPinned(threadRef: ScopedThreadRef): boolean {
  const key = scopedThreadKey(threadRef);
  return usePinnedThreadTabsStore.getState().tabs.some((tab) => tab.key === key);
}
