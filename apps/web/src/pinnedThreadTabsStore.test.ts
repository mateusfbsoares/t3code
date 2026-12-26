import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  isThreadTabPinned,
  pinThreadTab,
  togglePinnedThreadTab,
  unpinThreadTab,
  usePinnedThreadTabsStore,
} from "./pinnedThreadTabsStore";

const envA = EnvironmentId.make("env-a");
const thread1 = scopeThreadRef(envA, ThreadId.make("thread-1"));
const thread2 = scopeThreadRef(envA, ThreadId.make("thread-2"));

const storage = new Map<string, string>();
const mockStorage: Storage = {
  get length() {
    return storage.size;
  },
  clear: () => storage.clear(),
  getItem: (key: string) => storage.get(key) ?? null,
  key: (index: number) => [...storage.keys()][index] ?? null,
  removeItem: (key: string) => {
    storage.delete(key);
  },
  setItem: (key: string, value: string) => {
    storage.set(key, value);
  },
};

beforeEach(() => {
  storage.clear();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: mockStorage,
  });
  usePinnedThreadTabsStore.setState({ tabs: [] });
});

describe("pinnedThreadTabsStore", () => {
  it("pins, deduplicates, toggles, and unpins threads while persisting to localStorage", () => {
    expect(isThreadTabPinned(thread1)).toBe(false);

    pinThreadTab(thread1);
    pinThreadTab(thread1);
    pinThreadTab(thread2);

    expect(usePinnedThreadTabsStore.getState().tabs.map((t) => t.threadRef)).toEqual([
      thread1,
      thread2,
    ]);
    expect(isThreadTabPinned(thread1)).toBe(true);
    expect(JSON.parse(mockStorage.getItem("t3code:pinned-thread-tabs:v1") ?? "[]")).toEqual([
      { environmentId: "env-a", threadId: "thread-1" },
      { environmentId: "env-a", threadId: "thread-2" },
    ]);

    togglePinnedThreadTab(thread1);
    expect(isThreadTabPinned(thread1)).toBe(false);
    expect(usePinnedThreadTabsStore.getState().tabs.map((t) => t.threadRef)).toEqual([thread2]);

    unpinThreadTab(thread2);
    expect(usePinnedThreadTabsStore.getState().tabs).toEqual([]);
  });
});
