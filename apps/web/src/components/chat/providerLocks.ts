import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { useSyncExternalStore } from "react";

const STORAGE_KEY = "t3code:provider-locks:v1";

/** The provider each locked thread keeps, by thread id, which a new chat keeps once it is sent. */
type ProviderLocks = Readonly<Record<string, ProviderDriverKind>>;

function load(): ProviderLocks {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    return typeof parsed === "object" && parsed !== null ? (parsed as ProviderLocks) : {};
  } catch {
    return {};
  }
}

let locks: ProviderLocks | null = null;
const listeners = new Set<() => void>();

export const readProviderLocks = (): ProviderLocks => (locks ??= load());

/** Locks the thread to `driver`, or unlocks it with null. */
export function setProviderLock(threadId: ThreadId, driver: ProviderDriverKind | null): void {
  // Read again: another window may have changed a different thread's lock.
  const { [threadId]: _previous, ...others } = load();
  locks = driver === null ? others : { ...others, [threadId]: driver };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(locks));
  } catch {
    // Storage is full or blocked: the lock lasts for this session.
  }
  for (const listener of listeners) listener();
}

function onStorage(event: StorageEvent) {
  if (event.key !== STORAGE_KEY) return;
  locks = null;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

export function useProviderLock(threadId: ThreadId | null): ProviderDriverKind | null {
  return useSyncExternalStore(subscribe, () =>
    threadId === null ? null : (readProviderLocks()[threadId] ?? null),
  );
}
