import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_PATCH_SETTINGS,
  PATCH_SETTINGS_STORAGE_KEY,
  readPatchSettings,
  resetPatchSettings,
  updatePatchSettings,
} from "./usePatchSettings";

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

const eventTarget = new EventTarget();
const mockWindow = Object.assign(eventTarget, { localStorage: mockStorage });

describe("usePatchSettings", () => {
  beforeEach(() => {
    storage.clear();
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: mockWindow,
    });
    resetPatchSettings();
  });

  afterEach(() => {
    resetPatchSettings();
    storage.clear();
  });

  it("returns defaults when nothing is stored", () => {
    expect(readPatchSettings()).toEqual(DEFAULT_PATCH_SETTINGS);
  });

  it("persists partial updates and preserves untouched defaults", () => {
    const updated = updatePatchSettings({ showPreviousThreadTitles: false });
    expect(updated).toEqual({
      showPreviousThreadTitles: false,
      showThreadPreviewDetails: true,
    });
    expect(readPatchSettings()).toEqual(updated);
    expect(JSON.parse(mockStorage.getItem(PATCH_SETTINGS_STORAGE_KEY) ?? "{}")).toEqual(updated);
  });

  it("falls back to defaults on malformed storage values", () => {
    mockStorage.setItem(PATCH_SETTINGS_STORAGE_KEY, "{not-json");
    expect(readPatchSettings()).toEqual(DEFAULT_PATCH_SETTINGS);
  });

  it("resets to defaults and clears storage", () => {
    updatePatchSettings({
      showPreviousThreadTitles: false,
      showThreadPreviewDetails: false,
    });
    expect(resetPatchSettings()).toEqual(DEFAULT_PATCH_SETTINGS);
    expect(mockStorage.getItem(PATCH_SETTINGS_STORAGE_KEY)).toBeNull();
  });
});
