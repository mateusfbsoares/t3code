import { useSyncExternalStore } from "react";

export const PATCH_SETTINGS_STORAGE_KEY = "t3code:patch-settings:v1";
const PATCH_SETTINGS_CHANGE_EVENT = "t3code:patch_settings_change";

export interface PatchSettings {
  readonly showPreviousThreadTitles: boolean;
  /** Sidebar and provider hover previews open only while Ctrl is held. */
  readonly hoverPreviewsNeedCtrl: boolean;
}

export const DEFAULT_PATCH_SETTINGS: PatchSettings = {
  showPreviousThreadTitles: true,
  hoverPreviewsNeedCtrl: true,
};

let cachedRaw: string | null | undefined;
let cachedSettings: PatchSettings = DEFAULT_PATCH_SETTINGS;

function parsePatchSettings(raw: string | null): PatchSettings {
  if (!raw) return DEFAULT_PATCH_SETTINGS;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return DEFAULT_PATCH_SETTINGS;
    const record = parsed as Record<string, unknown>;
    return {
      showPreviousThreadTitles:
        typeof record.showPreviousThreadTitles === "boolean"
          ? record.showPreviousThreadTitles
          : DEFAULT_PATCH_SETTINGS.showPreviousThreadTitles,
      hoverPreviewsNeedCtrl:
        typeof record.hoverPreviewsNeedCtrl === "boolean"
          ? record.hoverPreviewsNeedCtrl
          : DEFAULT_PATCH_SETTINGS.hoverPreviewsNeedCtrl,
    };
  } catch {
    return DEFAULT_PATCH_SETTINGS;
  }
}

export function readPatchSettings(): PatchSettings {
  if (typeof window === "undefined") return DEFAULT_PATCH_SETTINGS;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(PATCH_SETTINGS_STORAGE_KEY);
  } catch {
    return DEFAULT_PATCH_SETTINGS;
  }
  if (raw === cachedRaw) return cachedSettings;
  cachedRaw = raw;
  cachedSettings = parsePatchSettings(raw);
  return cachedSettings;
}

function dispatchPatchSettingsChange() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(PATCH_SETTINGS_CHANGE_EVENT));
}

export function updatePatchSettings(patch: Partial<PatchSettings>): PatchSettings {
  const next: PatchSettings = { ...readPatchSettings(), ...patch };
  const raw = JSON.stringify(next);
  cachedRaw = raw;
  cachedSettings = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(PATCH_SETTINGS_STORAGE_KEY, raw);
    } catch {
      // Keep the in-memory update even if storage is unavailable.
    }
    dispatchPatchSettingsChange();
  }
  return next;
}

export function resetPatchSettings(): PatchSettings {
  cachedRaw = null;
  cachedSettings = DEFAULT_PATCH_SETTINGS;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(PATCH_SETTINGS_STORAGE_KEY);
    } catch {
      // Ignore storage failures.
    }
    dispatchPatchSettingsChange();
  }
  return DEFAULT_PATCH_SETTINGS;
}

function subscribePatchSettings(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onChange = () => listener();
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === PATCH_SETTINGS_STORAGE_KEY) {
      cachedRaw = undefined;
      listener();
    }
  };
  window.addEventListener(PATCH_SETTINGS_CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(PATCH_SETTINGS_CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function usePatchSettings(): PatchSettings {
  return useSyncExternalStore(
    subscribePatchSettings,
    readPatchSettings,
    () => DEFAULT_PATCH_SETTINGS,
  );
}

export function usePatchSetting<Key extends keyof PatchSettings>(key: Key): PatchSettings[Key] {
  return useSyncExternalStore(
    subscribePatchSettings,
    () => readPatchSettings()[key],
    () => DEFAULT_PATCH_SETTINGS[key],
  );
}
